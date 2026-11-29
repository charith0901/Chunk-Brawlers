/**
 * Chunk mesher (R-2). Pure: chunk data (+ the six face-neighbour chunks) in, typed arrays out.
 * No three.js and no DOM, so it unit-tests in plain Node.
 *
 * Rules
 * - One quad per visible block face. Positions are local to the chunk origin (0..CHUNK_SIZE).
 * - Opaque faces are culled against opaque neighbours, also across chunk borders.
 * - Glass goes into a separate (transparent) mesh. Glass↔Glass faces are culled; glass faces
 *   touching an opaque block are culled; opaque faces next to glass are kept (you see them through it).
 * - Crumbling blocks are NOT meshed and do NOT occlude: the scene draws them as separate
 *   jittering cubes, and their neighbours already have the faces that appear when they turn to Air.
 * - Vertex colour = BLOCK_DEFS colour (linear) × per-face shade × small per-block variation × stage tint.
 * - UV selects a tile of the crack atlas: tile 0 = clean, tile 1 = Cracked, tile 2 = Crumbling.
 */
import { BLOCK_DEFS, BlockType, CHUNK_SIZE, CrackStage } from "@cb/shared";
import { BLOCK_LINEAR } from "./palette.js";

/** The slice of IWorld the mesher needs. */
export interface ChunkSource {
  getChunkBlocks(cx: number, cy: number, cz: number): Readonly<Uint8Array> | undefined;
  getChunkStages(cx: number, cy: number, cz: number): Readonly<Uint8Array> | undefined;
}

/**
 * Compact vertex data (13 bytes/vertex) so remeshing stays well under 2 ms.
 * Upload as three.js BufferAttributes with the `normalized` flags noted below.
 */
export interface MeshArrays {
  /** xyz per vertex, chunk-local integers 0..CHUNK_SIZE. normalized: false. */
  positions: Uint8Array;
  /** Unit normals as -127..127. normalized: true. */
  normals: Int8Array;
  /** Linear rgb, 0..255. normalized: true. */
  colors: Uint8Array;
  /** Crack-atlas uv, 0..65535. normalized: true. */
  uvs: Uint16Array;
  indices: Uint16Array | Uint32Array;
  faceCount: number;
}

export interface ChunkMeshData {
  opaque: MeshArrays;
  glass: MeshArrays;
}

/** Number of tiles laid out horizontally in the crack atlas. */
export const CRACK_ATLAS_TILES = 3;
/** Half-texel-ish inset so nearest sampling never bleeds into the neighbouring tile. */
const UV_INSET = 0.02;

/** Per-face shading multipliers (stylised, on top of scene lighting). */
const SHADE_TOP = 1.0, SHADE_BOTTOM = 0.62, SHADE_X = 0.86, SHADE_Z = 0.76;
const CRACKED_TINT = 0.86;

const N = CHUNK_SIZE;
const P = N + 2;
const PP = P * P;

/** Block classes in the padded neighbourhood. */
const EMPTY = 0, OPAQUE = 1, GLASS = 2;

interface Face {
  /** Neighbour offset in the padded array. */
  off: number;
  normal: [number, number, number];
  /** 4 corners (CCW seen from outside), each xyz in {0,1}. */
  corners: number[];
  shade: number;
}

const FACES: readonly Face[] = [
  { off: 1, normal: [1, 0, 0], corners: [1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1], shade: SHADE_X },
  { off: -1, normal: [-1, 0, 0], corners: [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 0, 0], shade: SHADE_X },
  { off: PP, normal: [0, 1, 0], corners: [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0], shade: SHADE_TOP },
  { off: -PP, normal: [0, -1, 0], corners: [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1], shade: SHADE_BOTTOM },
  { off: P, normal: [0, 0, 1], corners: [1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 0, 1], shade: SHADE_Z },
  { off: -P, normal: [0, 0, -1], corners: [0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0], shade: SHADE_Z },
];
/** Exposed for tests (winding check). */
export const FACE_TABLE = FACES;

const CORNER_UV = [0, 0, 0, 1, 1, 1, 1, 0];

const cls = new Uint8Array(P * P * P);

/** Padded index for local coords in [-1, N]. */
function pidx(x: number, y: number, z: number): number {
  return x + 1 + (z + 1) * P + (y + 1) * PP;
}

/** Class per block type (index = BlockType); unknown types are EMPTY. */
const CLASS_BY_TYPE = (() => {
  const t = new Uint8Array(256);
  for (const def of Object.values(BLOCK_DEFS)) {
    if (def.type === BlockType.Air || !def.solid) continue;
    t[def.type] = def.type === BlockType.Glass ? GLASS : OPAQUE;
  }
  return t;
})();

function classify(type: number, stage: number): number {
  return stage === CrackStage.Crumbling ? EMPTY : CLASS_BY_TYPE[type]!;
}

/** Small deterministic per-block brightness variation in [0.95, 1.05]. */
function variation(x: number, y: number, z: number): number {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return 0.95 + ((h >>> 0) % 1000) / 10000;
}

/** Copy one border slab of a neighbour chunk into the padded class array. */
function fillBorder(
  src: ChunkSource, ncx: number, ncy: number, ncz: number,
  axis: 0 | 1 | 2, srcLocal: number, dstLocal: number,
): void {
  const blocks = src.getChunkBlocks(ncx, ncy, ncz);
  if (!blocks) return;
  const stages = src.getChunkStages(ncx, ncy, ncz);
  for (let a = 0; a < N; a++) {
    for (let b = 0; b < N; b++) {
      let sx: number, sy: number, sz: number, dx: number, dy: number, dz: number;
      if (axis === 0) { sx = srcLocal; dx = dstLocal; sy = dy = a; sz = dz = b; }
      else if (axis === 1) { sy = srcLocal; dy = dstLocal; sx = dx = a; sz = dz = b; }
      else { sz = srcLocal; dz = dstLocal; sx = dx = a; sy = dy = b; }
      const si = sx + sz * N + sy * N * N;
      cls[pidx(dx, dy, dz)] = classify(blocks[si]!, stages ? stages[si]! : 0);
    }
  }
}

/** Blocks with at least one visible face (local index) and their face bitmask (bit f = FACES[f]). */
const visible = new Uint16Array(N * N * N);
const masks = new Uint8Array(N * N * N);
if (N !== 16) throw new Error("mesher bit tricks assume CHUNK_SIZE = 16");
const BITS = new Uint8Array(64);
for (let m = 0; m < 64; m++) BITS[m] = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1) + ((m >> 4) & 1) + ((m >> 5) & 1);

/** Shared index templates: quad i → [4i, 4i+1, 4i+2, 4i, 4i+2, 4i+3]. Sliced per mesh (a memcpy). */
const MAX_FACES = N * N * N * 6;
let index16: Uint16Array | undefined;
let index32: Uint32Array | undefined;
function fillIndices<T extends Uint16Array | Uint32Array>(a: T): T {
  for (let v = 0, o = 0; o < a.length; v += 4, o += 6) {
    a[o] = v; a[o + 1] = v + 1; a[o + 2] = v + 2; a[o + 3] = v; a[o + 4] = v + 2; a[o + 5] = v + 3;
  }
  return a;
}
function indicesFor(faces: number): Uint16Array | Uint32Array {
  if (faces * 4 <= 0x10000) {
    index16 ??= fillIndices(new Uint16Array((0x10000 / 4) * 6));
    return index16.slice(0, faces * 6);
  }
  index32 ??= fillIndices(new Uint32Array(MAX_FACES * 6));
  return index32.slice(0, faces * 6);
}

function alloc(faces: number): MeshArrays {
  return {
    positions: new Uint8Array(faces * 12),
    normals: new Int8Array(faces * 12),
    colors: new Uint8Array(faces * 12),
    uvs: new Uint16Array(faces * 8),
    indices: indicesFor(faces),
    faceCount: faces,
  };
}

/** Flattened per-face tables for the write loop. */
const F_CORNERS = new Uint8Array(FACES.flatMap((f) => f.corners));
const F_NORMALS = new Int8Array(FACES.flatMap((f) => f.normal.map((n) => n * 127)));
const F_SHADE = new Float32Array(FACES.map((f) => f.shade));

function writeFaces(
  out: MeshArrays, faceStart: number, mask: number, x: number, y: number, z: number,
  r: number, g: number, b: number, tile: number,
): number {
  const pos = out.positions, nrm = out.normals, col = out.colors, uv = out.uvs;
  const U = 65535;
  const u0 = ((tile + UV_INSET) / CRACK_ATLAS_TILES) * U;
  const uw = ((1 - 2 * UV_INSET) / CRACK_ATLAS_TILES) * U;
  const v0 = UV_INSET * U, vw = (1 - 2 * UV_INSET) * U;
  let face = faceStart;
  for (let f = 0; f < 6; f++) {
    if (!(mask & (1 << f))) continue;
    const s = F_SHADE[f]!;
    // Uint8Array stores truncate and Uint8 does not clamp, so clamp + round here.
    const cr = Math.min(255, r * s * 255 + 0.5), cg = Math.min(255, g * s * 255 + 0.5), cb = Math.min(255, b * s * 255 + 0.5);
    const nx = F_NORMALS[f * 3]!, ny = F_NORMALS[f * 3 + 1]!, nz = F_NORMALS[f * 3 + 2]!;
    let p3 = face * 12, p2 = face * 8;
    const c0 = f * 12;
    for (let k = 0; k < 4; k++, p3 += 3, p2 += 2) {
      pos[p3] = x + F_CORNERS[c0 + k * 3]!;
      pos[p3 + 1] = y + F_CORNERS[c0 + k * 3 + 1]!;
      pos[p3 + 2] = z + F_CORNERS[c0 + k * 3 + 2]!;
      nrm[p3] = nx; nrm[p3 + 1] = ny; nrm[p3 + 2] = nz;
      col[p3] = cr; col[p3 + 1] = cg; col[p3 + 2] = cb;
      uv[p2] = u0 + CORNER_UV[k * 2]! * uw;
      uv[p2 + 1] = v0 + CORNER_UV[k * 2 + 1]! * vw;
    }
    face++;
  }
  return face;
}

/**
 * Mesh one chunk. Returns null if the chunk has no blocks at all.
 * Two passes: (1) visible-face masks and counts, (2) write straight into exactly-sized output arrays.
 * Allocates only the returned arrays (scratch buffers are module-level and reused).
 * `palette` = linear block colours (BLOCK_LINEAR layout); pass themeBlockLinear(theme) for island themes (R-6).
 */
export function meshChunk(src: ChunkSource, cx: number, cy: number, cz: number, palette: Float32Array = BLOCK_LINEAR): ChunkMeshData | null {
  const blocks = src.getChunkBlocks(cx, cy, cz);
  if (!blocks) return null;
  const stages = src.getChunkStages(cx, cy, cz);

  cls.fill(EMPTY);
  for (let y = 0; y < N; y++) {
    for (let z = 0; z < N; z++) {
      let i = z * N + y * N * N;
      let p = pidx(0, y, z);
      if (stages) for (let x = 0; x < N; x++, i++, p++) cls[p] = classify(blocks[i]!, stages[i]!);
      else for (let x = 0; x < N; x++, i++, p++) cls[p] = CLASS_BY_TYPE[blocks[i]!]!;
    }
  }
  fillBorder(src, cx - 1, cy, cz, 0, N - 1, -1);
  fillBorder(src, cx + 1, cy, cz, 0, 0, N);
  fillBorder(src, cx, cy - 1, cz, 1, N - 1, -1);
  fillBorder(src, cx, cy + 1, cz, 1, 0, N);
  fillBorder(src, cx, cy, cz - 1, 2, N - 1, -1);
  fillBorder(src, cx, cy, cz + 1, 2, 0, N);

  // Pass 1: visible-face masks and counts; remember which blocks emit anything.
  let nOpaque = 0, nGlass = 0, nVisible = 0;
  for (let y = 0, i = 0; y < N; y++) {
    for (let z = 0; z < N; z++) {
      let p = pidx(0, y, z);
      for (let x = 0; x < N; x++, p++, i++) {
        const c = cls[p]!;
        if (c === EMPTY) continue;
        let m = 0;
        if (c === OPAQUE) {
          if (cls[p + 1] !== OPAQUE) m |= 1;
          if (cls[p - 1] !== OPAQUE) m |= 2;
          if (cls[p + PP] !== OPAQUE) m |= 4;
          if (cls[p - PP] !== OPAQUE) m |= 8;
          if (cls[p + P] !== OPAQUE) m |= 16;
          if (cls[p - P] !== OPAQUE) m |= 32;
          nOpaque += BITS[m]!;
        } else {
          if (cls[p + 1] === EMPTY) m |= 1;
          if (cls[p - 1] === EMPTY) m |= 2;
          if (cls[p + PP] === EMPTY) m |= 4;
          if (cls[p - PP] === EMPTY) m |= 8;
          if (cls[p + P] === EMPTY) m |= 16;
          if (cls[p - P] === EMPTY) m |= 32;
          nGlass += BITS[m]!;
        }
        if (m !== 0) {
          masks[nVisible] = m;
          visible[nVisible++] = i;
        }
      }
    }
  }

  // Pass 2: write faces into exactly-sized arrays.
  const opaque = alloc(nOpaque);
  const glass = alloc(nGlass);
  let fo = 0, fg = 0;
  const wx = cx * N, wy = cy * N, wz = cz * N;
  for (let v = 0; v < nVisible; v++) {
    const i = visible[v]!, m = masks[v]!;
    const x = i & (N - 1), z = (i >> 4) & (N - 1), y = i >> 8;
    const t = blocks[i]!;
    const cracked = stages !== undefined && stages[i] === CrackStage.Cracked;
    const k = (cracked ? CRACKED_TINT : 1) * variation(wx + x, wy + y, wz + z);
    const r = palette[t * 3]! * k, g = palette[t * 3 + 1]! * k, b = palette[t * 3 + 2]! * k;
    if (cls[pidx(x, y, z)] === OPAQUE) fo = writeFaces(opaque, fo, m, x, y, z, r, g, b, cracked ? 1 : 0);
    else fg = writeFaces(glass, fg, m, x, y, z, r, g, b, cracked ? 1 : 0);
  }
  return { opaque, glass };
}
