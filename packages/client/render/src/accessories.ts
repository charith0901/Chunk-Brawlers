/**
 * Voxel accessory models (R-9), as plain box lists in head space. Pure (no three.js): the scene turns
 * each (accessory, material) group into one shared merged geometry, so every brawler reuses them.
 *
 * Head space: origin at the bottom-centre of the head box, head is 0.55 cube (y 0..0.55, x/z ±0.275),
 * the face (eyes) looks toward −Z.
 */
import type { Accessory } from "@cb/shared";

/** Which shared material a box uses. "accent" is per brawler (a darker shade of the skin colour). */
export type AccessoryMaterial = "accent" | "gold" | "gem" | "glass" | "horn";

/** Axis-aligned box: centre (x, y, z) and size (w, h, d). */
export interface VoxelBox {
  x: number; y: number; z: number;
  w: number; h: number; d: number;
  mat: AccessoryMaterial;
}

export interface AccessoryModel {
  boxes: readonly VoxelBox[];
  /** Halo: the model floats and bobs (the scene animates its group). */
  bob: boolean;
}

const HEAD = 0.55;
const TOP = HEAD;
const FRONT = -HEAD / 2;
const box = (x: number, y: number, z: number, w: number, h: number, d: number, mat: AccessoryMaterial): VoxelBox => ({ x, y, z, w, h, d, mat });

/** A ring of `n` flat blocks (voxel halo) of radius r at height y. */
function voxelRing(n: number, r: number, y: number, size: number, mat: AccessoryMaterial): VoxelBox[] {
  const out: VoxelBox[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push(box(Math.cos(a) * r, y, Math.sin(a) * r, size, size * 0.5, size, mat));
  }
  return out;
}

/** One curved horn: three blocks stepping out, up and finally inward (side = −1 left, +1 right). */
function horn(side: number): VoxelBox[] {
  return [
    box(side * 0.2, TOP + 0.04, -0.04, 0.12, 0.1, 0.12, "horn"),
    box(side * 0.27, TOP + 0.12, -0.02, 0.1, 0.1, 0.1, "horn"),
    box(side * 0.29, TOP + 0.21, 0.03, 0.08, 0.1, 0.08, "horn"),
    box(side * 0.26, TOP + 0.29, 0.07, 0.06, 0.08, 0.06, "horn"),
  ];
}

export const ACCESSORY_MODELS: Readonly<Record<Accessory, AccessoryModel>> = {
  none: { boxes: [], bob: false },
  // Peaked cap: a dome slightly wider than the head, a brim out the front, a button on top.
  cap: {
    bob: false,
    boxes: [
      box(0, TOP + 0.06, 0, 0.6, 0.14, 0.6, "accent"),
      box(0, TOP - 0.03, 0, 0.6, 0.06, 0.6, "accent"),
      box(0, TOP - 0.02, FRONT - 0.11, 0.5, 0.04, 0.24, "accent"),
      box(0, TOP + 0.15, 0, 0.1, 0.04, 0.1, "accent"),
    ],
  },
  // Gold crown: band round the top of the head, 4 corner points and a gem on the front.
  crown: {
    bob: false,
    boxes: [
      box(0, TOP + 0.04, 0, 0.5, 0.1, 0.5, "gold"),
      box(-0.2, TOP + 0.14, -0.2, 0.1, 0.12, 0.1, "gold"),
      box(0.2, TOP + 0.14, -0.2, 0.1, 0.12, 0.1, "gold"),
      box(-0.2, TOP + 0.14, 0.2, 0.1, 0.12, 0.1, "gold"),
      box(0.2, TOP + 0.14, 0.2, 0.1, 0.12, 0.1, "gold"),
      box(0, TOP + 0.04, -0.26, 0.1, 0.07, 0.03, "gem"),
    ],
  },
  // Dark glass band over the eyes (covers them), with thin side straps round the head.
  visor: {
    bob: false,
    boxes: [
      box(0, HEAD * 0.55, FRONT - 0.03, 0.62, 0.15, 0.05, "glass"),
      box(-0.29, HEAD * 0.55, 0.02, 0.03, 0.08, 0.55, "glass"),
      box(0.29, HEAD * 0.55, 0.02, 0.03, 0.08, 0.55, "glass"),
    ],
  },
  horns: { bob: false, boxes: [...horn(-1), ...horn(1)] },
  // Floating gold ring above the head (the scene bobs it).
  halo: { bob: true, boxes: voxelRing(10, 0.24, TOP + 0.24, 0.1, "gold") },
};

export const ACCESSORY_MATERIALS: readonly AccessoryMaterial[] = ["accent", "gold", "gem", "glass", "horn"];

/** Halo bob offset (blocks) at time t (s): a gentle ±0.04 float. */
export function haloBob(t: number): number {
  return Math.sin(t * 2.4) * 0.04;
}

export interface BoxArrays {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array;
}

/** Faces: normal axis, sign; each lists 4 corners as (u, v) signs on the two other axes. */
const FACES: ReadonlyArray<readonly [axis: 0 | 1 | 2, sign: 1 | -1]> = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];

/** Merge boxes into flat-shaded arrays (24 verts, 36 indices per box, CCW outward). */
export function boxesToArrays(boxes: readonly VoxelBox[]): BoxArrays {
  const n = boxes.length;
  const positions = new Float32Array(n * 24 * 3);
  const normals = new Float32Array(n * 24 * 3);
  const indices = new Uint16Array(n * 36);
  let v = 0, ix = 0;
  for (const b of boxes) {
    const c = [b.x, b.y, b.z], hs = [b.w / 2, b.h / 2, b.d / 2];
    for (const [axis, sign] of FACES) {
      const ua = ((axis + 1) % 3) as 0 | 1 | 2, va = ((axis + 2) % 3) as 0 | 1 | 2;
      const base = v;
      // Corners in (u, v) order that winds CCW when seen from outside for sign = +1.
      const corners = sign > 0 ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : [[-1, -1], [-1, 1], [1, 1], [1, -1]];
      for (const [su, sv] of corners) {
        const p = [0, 0, 0];
        p[axis] = c[axis]! + sign * hs[axis]!;
        p[ua] = c[ua]! + su! * hs[ua]!;
        p[va] = c[va]! + sv! * hs[va]!;
        positions[v * 3] = p[0]!; positions[v * 3 + 1] = p[1]!; positions[v * 3 + 2] = p[2]!;
        normals[v * 3 + axis] = sign;
        v++;
      }
      indices[ix++] = base; indices[ix++] = base + 1; indices[ix++] = base + 2;
      indices[ix++] = base; indices[ix++] = base + 2; indices[ix++] = base + 3;
    }
  }
  return { positions, normals, indices };
}
