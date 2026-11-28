/**
 * VoxelWorld: the authoritative (server) and mirrored (client) implementation of IWorld.
 * OWNER: Voxel agent. See docs/briefs/voxel.md (tasks V-1…V-4).
 *
 * Storage: sparse map of 16³ chunks, each holding block types, visible stages and hidden damage
 * in the coords.localIndex layout (x fastest, then z, then y). Chunks with no non-Air block are dropped.
 *
 * Timing: the world keeps its own clock (`timeMs`, advanced only by tick()). A block that reaches
 * Crumbling at time t turns to Air at t + CRUMBLE_MS. Hits from explosions are timestamped with the
 * explosion's own due time (not the end of the tick), so the result does not depend on how the
 * caller slices time into ticks: tick(800) and tick(400)+tick(400) produce the same deltas.
 */
import {
  BLOCK_DEFS,
  BlockType,
  CHUNK_SIZE,
  CHUNK_VOLUME,
  CRUMBLE_MS,
  CrackStage,
  chunkKey,
  decodeIslandRle,
  encodeIslandRle,
  stageForDamage,
  type BlockDelta,
  type ExplosionEvent,
  type HitCause,
  type IWorld,
  type IslandJson,
  type Vec3,
} from "@cb/shared";

interface Chunk {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly blocks: Uint8Array;
  readonly stages: Uint8Array;
  /** Hidden accumulated damage (saturates at 255). */
  readonly damage: Uint8Array;
  /** Number of non-Air blocks; the chunk is dropped when this reaches 0. */
  count: number;
}

interface CrumbleEntry {
  due: number;
  x: number;
  y: number;
  z: number;
  key: number;
  cause: HitCause;
}

const SHIFT = 4; // log2(CHUNK_SIZE)
const MASK = CHUNK_SIZE - 1;
const MAX_BLOCK_TYPE = BlockType.Bedrock;

// Chunk coords packed into one number for fast Map lookup (±1024 chunks = ±16k blocks per axis).
const CK_OFF = 1024;
const CK_SPAN = 2048;
const packChunk = (cx: number, cy: number, cz: number) =>
  ((cx + CK_OFF) * CK_SPAN + (cy + CK_OFF)) * CK_SPAN + (cz + CK_OFF);

// Block coords packed into one number (±65536 per axis, < 2^53).
const BK_OFF = 65536;
const BK_SPAN = 131072;
const packBlock = (x: number, y: number, z: number) =>
  ((x + BK_OFF) * BK_SPAN + (y + BK_OFF)) * BK_SPAN + (z + BK_OFF);

const offsetCache = new Map<number, Int32Array>();
/** Integer offsets within a Euclidean radius (block centres), excluding the origin. Order: y, z, x. */
function explosionOffsets(radius: number): Int32Array {
  let cached = offsetCache.get(radius);
  if (cached) return cached;
  const r = Math.floor(radius);
  const r2 = radius * radius;
  const out: number[] = [];
  for (let dy = -r; dy <= r; dy++)
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        if (dx * dx + dy * dy + dz * dz <= r2) out.push(dx, dy, dz);
      }
  cached = Int32Array.from(out);
  offsetCache.set(radius, cached);
  return cached;
}

/** Turn whatever cracked a TNT block into the cause carried by its explosion. */
function explosionCause(cause: HitCause): HitCause {
  if (cause.kind === "explosion") return cause;
  if ("playerId" in cause) return { kind: "explosion", sourcePlayerId: cause.playerId };
  return { kind: "explosion" };
}

const EMPTY_ISLAND: IslandJson = {
  version: 1,
  id: "empty",
  name: "Empty",
  theme: "grass",
  size: [0, 0, 0],
  origin: [0, 0, 0],
  rle: [],
  spawns: [],
};

export class VoxelWorld implements IWorld {
  private chunks = new Map<number, Chunk>();
  private meta: IslandJson = EMPTY_ISLAND;
  private lastChunk: Chunk | undefined;
  private lastChunkKey = -1;

  private timeMs = 0;
  private queue: CrumbleEntry[] = [];
  private queueHead = 0;
  private pending = new Map<number, CrumbleEntry>();
  private explosions: ExplosionEvent[] = [];
  private listeners: Array<(deltas: readonly BlockDelta[]) => void> = [];

  constructor(island?: IslandJson) {
    if (island) this.loadIsland(island);
  }

  get islandId(): string {
    return this.meta.id;
  }

  /** World clock in ms (sum of all tick() dt values since the last loadIsland). */
  get now(): number {
    return this.timeMs;
  }

  /** Number of blocks currently Crumbling and waiting to turn to Air. */
  get pendingCrumbles(): number {
    return this.pending.size;
  }

  // ---------------------------------------------------------------- storage

  private chunkAt(cx: number, cy: number, cz: number): Chunk | undefined {
    const k = packChunk(cx, cy, cz);
    if (k === this.lastChunkKey) return this.lastChunk;
    const c = this.chunks.get(k);
    if (c) {
      this.lastChunkKey = k;
      this.lastChunk = c;
    }
    return c;
  }

  private chunkFor(x: number, y: number, z: number): Chunk | undefined {
    return this.chunkAt(x >> SHIFT, y >> SHIFT, z >> SHIFT);
  }

  private createChunk(cx: number, cy: number, cz: number): Chunk {
    const c: Chunk = {
      key: chunkKey(cx, cy, cz),
      cx,
      cy,
      cz,
      blocks: new Uint8Array(CHUNK_VOLUME),
      stages: new Uint8Array(CHUNK_VOLUME),
      damage: new Uint8Array(CHUNK_VOLUME),
      count: 0,
    };
    this.chunks.set(packChunk(cx, cy, cz), c);
    return c;
  }

  private dropChunk(c: Chunk): void {
    const k = packChunk(c.cx, c.cy, c.cz);
    this.chunks.delete(k);
    if (this.lastChunkKey === k) {
      this.lastChunkKey = -1;
      this.lastChunk = undefined;
    }
  }

  /** Low-level write: type + stage + damage. Creates/drops chunks as needed. */
  private write(x: number, y: number, z: number, type: BlockType, stage: CrackStage, damage: number): void {
    const cx = x >> SHIFT, cy = y >> SHIFT, cz = z >> SHIFT;
    let c = this.chunkAt(cx, cy, cz);
    if (!c) {
      if (type === BlockType.Air) return;
      c = this.createChunk(cx, cy, cz);
    }
    const i = (x & MASK) + (z & MASK) * CHUNK_SIZE + (y & MASK) * CHUNK_SIZE * CHUNK_SIZE;
    const old = c.blocks[i]!;
    if (old === BlockType.Air && type !== BlockType.Air) c.count++;
    else if (old !== BlockType.Air && type === BlockType.Air) c.count--;
    c.blocks[i] = type;
    c.stages[i] = type === BlockType.Air ? CrackStage.Solid : stage;
    c.damage[i] = type === BlockType.Air ? 0 : damage;
    if (c.count === 0) this.dropChunk(c);
  }

  getBlock(x: number, y: number, z: number): BlockType {
    const c = this.chunkFor(x, y, z);
    if (!c) return BlockType.Air;
    return c.blocks[(x & MASK) + (z & MASK) * CHUNK_SIZE + (y & MASK) * CHUNK_SIZE * CHUNK_SIZE]! as BlockType;
  }

  getStage(x: number, y: number, z: number): CrackStage {
    const c = this.chunkFor(x, y, z);
    if (!c) return CrackStage.Solid;
    return c.stages[(x & MASK) + (z & MASK) * CHUNK_SIZE + (y & MASK) * CHUNK_SIZE * CHUNK_SIZE]! as CrackStage;
  }

  /** Hidden accumulated damage at a block (0 for Air/out-of-bounds). Exposed for tests/debugging. */
  getDamage(x: number, y: number, z: number): number {
    const c = this.chunkFor(x, y, z);
    if (!c) return 0;
    return c.damage[(x & MASK) + (z & MASK) * CHUNK_SIZE + (y & MASK) * CHUNK_SIZE * CHUNK_SIZE]!;
  }

  isSolid(x: number, y: number, z: number): boolean {
    return BLOCK_DEFS[this.getBlock(x, y, z)].solid;
  }

  *chunkKeys(): Iterable<string> {
    for (const c of this.chunks.values()) yield c.key;
  }

  getChunkBlocks(cx: number, cy: number, cz: number): Readonly<Uint8Array> | undefined {
    return this.chunks.get(packChunk(cx, cy, cz))?.blocks;
  }

  getChunkStages(cx: number, cy: number, cz: number): Readonly<Uint8Array> | undefined {
    return this.chunks.get(packChunk(cx, cy, cz))?.stages;
  }

  // ---------------------------------------------------------------- island I/O

  loadIsland(island: IslandJson): void {
    const flat = decodeIslandRle(island);
    this.chunks.clear();
    this.lastChunk = undefined;
    this.lastChunkKey = -1;
    this.queue = [];
    this.queueHead = 0;
    this.pending.clear();
    this.explosions = [];
    this.timeMs = 0;
    this.meta = structuredCloneIsland(island);

    const [sx, sy, sz] = island.size;
    const [ox, oy, oz] = island.origin;
    let i = 0;
    for (let y = 0; y < sy; y++)
      for (let z = 0; z < sz; z++)
        for (let x = 0; x < sx; x++, i++) {
          const t = flat[i]!;
          if (t === BlockType.Air) continue;
          if (t > MAX_BLOCK_TYPE) throw new Error(`Island ${island.id}: unknown block type ${t}`);
          this.write(ox + x, oy + y, oz + z, t, CrackStage.Solid, 0);
        }
  }

  serialize(): IslandJson {
    // Bounding box: the loaded island's box, grown to cover any block placed outside it.
    let [minX, minY, minZ] = this.meta.origin;
    let maxX = minX + this.meta.size[0], maxY = minY + this.meta.size[1], maxZ = minZ + this.meta.size[2];
    const hasBox = this.meta.size[0] > 0 && this.meta.size[1] > 0 && this.meta.size[2] > 0;
    if (!hasBox) {
      minX = minY = minZ = Infinity;
      maxX = maxY = maxZ = -Infinity;
    }
    for (const c of this.chunks.values()) {
      const bx = c.cx * CHUNK_SIZE, by = c.cy * CHUNK_SIZE, bz = c.cz * CHUNK_SIZE;
      if (bx >= minX && by >= minY && bz >= minZ &&
          bx + CHUNK_SIZE <= maxX && by + CHUNK_SIZE <= maxY && bz + CHUNK_SIZE <= maxZ) continue;
      for (let i = 0; i < CHUNK_VOLUME; i++) {
        if (c.blocks[i] === BlockType.Air) continue;
        const x = bx + (i & MASK), z = bz + ((i >> SHIFT) & MASK), y = by + (i >> (2 * SHIFT));
        if (x < minX) minX = x; if (x + 1 > maxX) maxX = x + 1;
        if (y < minY) minY = y; if (y + 1 > maxY) maxY = y + 1;
        if (z < minZ) minZ = z; if (z + 1 > maxZ) maxZ = z + 1;
      }
    }
    if (minX === Infinity) {
      minX = minY = minZ = 0;
      maxX = maxY = maxZ = 0;
    }
    const size: Vec3 = [maxX - minX, maxY - minY, maxZ - minZ];
    const flat = new Uint8Array(size[0] * size[1] * size[2]);
    let i = 0;
    for (let y = minY; y < maxY; y++)
      for (let z = minZ; z < maxZ; z++)
        for (let x = minX; x < maxX; x++, i++) flat[i] = this.getBlock(x, y, z);

    const out = structuredCloneIsland(this.meta);
    out.size = size;
    out.origin = [minX, minY, minZ];
    out.rle = encodeIslandRle(flat);
    return out;
  }

  // ---------------------------------------------------------------- destruction

  hit(x: number, y: number, z: number, power: number, cause: HitCause): BlockDelta[] {
    const out: BlockDelta[] = [];
    this.applyHit(x, y, z, power, cause, this.timeMs, out);
    this.emit(out);
    return out;
  }

  /** Core hit: adds damage, pushes a delta on stage change, schedules Crumbling → Air at `atMs + CRUMBLE_MS`. */
  private applyHit(x: number, y: number, z: number, power: number, cause: HitCause, atMs: number, out: BlockDelta[]): void {
    if (!(power > 0)) return;
    const c = this.chunkFor(x, y, z);
    if (!c) return;
    const i = (x & MASK) + (z & MASK) * CHUNK_SIZE + (y & MASK) * CHUNK_SIZE * CHUNK_SIZE;
    const type = c.blocks[i]! as BlockType;
    if (type === BlockType.Air || !Number.isFinite(BLOCK_DEFS[type].hitsToBreak)) return;
    const oldStage = c.stages[i]! as CrackStage;
    if (oldStage === CrackStage.Crumbling) return;
    const damage = Math.min(255, c.damage[i]! + power);
    c.damage[i] = damage;
    const stage = stageForDamage(type, damage);
    if (stage === oldStage) return;
    c.stages[i] = stage;
    out.push([x, y, z, type, stage]);
    if (stage === CrackStage.Crumbling) {
      const key = packBlock(x, y, z);
      const entry: CrumbleEntry = { due: atMs + CRUMBLE_MS, x, y, z, key, cause };
      this.pending.set(key, entry);
      this.queue.push(entry);
    }
  }

  setBlock(x: number, y: number, z: number, type: BlockType): BlockDelta | null {
    const c = this.chunkFor(x, y, z);
    let oldType: BlockType = BlockType.Air;
    let oldStage: CrackStage = CrackStage.Solid;
    if (c) {
      const i = (x & MASK) + (z & MASK) * CHUNK_SIZE + (y & MASK) * CHUNK_SIZE * CHUNK_SIZE;
      oldType = c.blocks[i]! as BlockType;
      oldStage = c.stages[i]! as CrackStage;
    }
    this.pending.delete(packBlock(x, y, z));
    this.write(x, y, z, type, CrackStage.Solid, 0);
    if (oldType === type && oldStage === CrackStage.Solid) return null;
    const delta: BlockDelta = [x, y, z, type, CrackStage.Solid];
    this.emit([delta]);
    return delta;
  }

  tick(dtMs: number): BlockDelta[] {
    this.explosions = [];
    if (dtMs > 0) this.timeMs += dtMs;
    const out: BlockDelta[] = [];
    const q = this.queue;
    // Entries are appended in non-decreasing `due` order (see header), so a FIFO is a priority queue.
    // Every entry is a block that just became Crumbling, and a block becomes Crumbling at most once
    // before it is Air, so this loop always terminates.
    while (this.queueHead < q.length) {
      const e = q[this.queueHead]!;
      if (e.due > this.timeMs) break;
      this.queueHead++;
      if (this.pending.get(e.key) !== e) continue; // cancelled by setBlock/applyDeltas
      this.pending.delete(e.key);
      const type = this.getBlock(e.x, e.y, e.z);
      this.write(e.x, e.y, e.z, BlockType.Air, CrackStage.Solid, 0);
      out.push([e.x, e.y, e.z, BlockType.Air, CrackStage.Solid]);
      const def = BLOCK_DEFS[type];
      if (def.explodeRadius > 0) this.explode(e, def.explodeRadius, def.explodePower, out);
    }
    if (this.queueHead > 1024 && this.queueHead * 2 > q.length) {
      q.splice(0, this.queueHead);
      this.queueHead = 0;
    }
    this.emit(out);
    return out;
  }

  private explode(e: CrumbleEntry, radius: number, power: number, out: BlockDelta[]): void {
    const cause = explosionCause(e.cause);
    this.explosions.push({ pos: [e.x + 0.5, e.y + 0.5, e.z + 0.5], radius, cause });
    const offs = explosionOffsets(radius);
    for (let j = 0; j < offs.length; j += 3) {
      this.applyHit(e.x + offs[j]!, e.y + offs[j + 1]!, e.z + offs[j + 2]!, power, cause, e.due, out);
    }
  }

  drainExplosions(): ExplosionEvent[] {
    const ex = this.explosions;
    this.explosions = [];
    return ex;
  }

  // ---------------------------------------------------------------- mirroring

  applyDeltas(deltas: readonly BlockDelta[]): void {
    for (const [x, y, z, type, stage] of deltas) {
      const key = packBlock(x, y, z);
      if (this.pending.size > 0 && (type === BlockType.Air || stage !== CrackStage.Crumbling)) this.pending.delete(key);
      // Keep hidden damage consistent with the stage so a promoted mirror behaves sensibly.
      const hits = BLOCK_DEFS[type]?.hitsToBreak ?? 0;
      let damage = 0;
      if (Number.isFinite(hits)) {
        if (stage === CrackStage.Crumbling) damage = hits;
        else if (stage === CrackStage.Cracked) {
          const prev = this.getBlock(x, y, z) === type ? this.getDamage(x, y, z) : 0;
          damage = prev >= 1 && prev < hits ? prev : 1;
        }
      }
      this.write(x, y, z, type, stage, damage);
    }
    if (deltas.length > 0) this.emit(deltas);
  }

  onDelta(listener: (deltas: readonly BlockDelta[]) => void): () => void {
    this.listeners.push(listener);
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  private emit(deltas: readonly BlockDelta[]): void {
    if (deltas.length === 0 || this.listeners.length === 0) return;
    for (const l of this.listeners.slice()) l(deltas);
  }
}

function structuredCloneIsland(island: IslandJson): IslandJson {
  const out: IslandJson = {
    version: island.version,
    id: island.id,
    name: island.name,
    theme: island.theme,
    size: [...island.size],
    origin: [...island.origin],
    rle: island.rle.slice(),
    spawns: island.spawns.map((s) => [...s] as Vec3),
  };
  if (island.markers) {
    out.markers = {};
    for (const [k, v] of Object.entries(island.markers)) out.markers[k] = [...v] as Vec3;
  }
  return out;
}

/** Create a world, optionally loaded with an island. */
export function createWorld(island?: IslandJson): VoxelWorld {
  return new VoxelWorld(island);
}
