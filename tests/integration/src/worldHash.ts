/**
 * World capture + hash for the desync check (Q-2).
 *
 * A capture is two bytes per block (type, stage) over a box, iterated x fastest, then z, then y
 * (same order as island RLE). The hash is FNV-1a 32 over those bytes. It only uses the IWorld
 * read API, so it works the same on the server's world and on a bot's mirror.
 */
import type { BlockType, CrackStage, IWorld, IslandJson, Vec3 } from "@cb/shared";

export interface Box {
  min: Vec3;
  /** Exclusive. */
  max: Vec3;
}

export interface WorldCapture {
  box: Box;
  /** [type0, stage0, type1, stage1, …] */
  bytes: Uint8Array;
  hash: number;
}

export interface BlockDiff {
  pos: Vec3;
  a: { type: BlockType; stage: CrackStage };
  b: { type: BlockType; stage: CrackStage };
}

/** The island's bounding box padded by `pad` blocks on every side. */
export function islandBox(island: Pick<IslandJson, "origin" | "size">, pad = 1): Box {
  const [ox, oy, oz] = island.origin;
  const [sx, sy, sz] = island.size;
  return { min: [ox - pad, oy - pad, oz - pad], max: [ox + sx + pad, oy + sy + pad, oz + sz + pad] };
}

export function boxVolume(box: Box): number {
  return (box.max[0] - box.min[0]) * (box.max[1] - box.min[1]) * (box.max[2] - box.min[2]);
}

export function fnv1a(bytes: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function captureWorld(world: IWorld, box: Box): WorldCapture {
  const bytes = new Uint8Array(boxVolume(box) * 2);
  let i = 0;
  for (let y = box.min[1]; y < box.max[1]; y++)
    for (let z = box.min[2]; z < box.max[2]; z++)
      for (let x = box.min[0]; x < box.max[0]; x++) {
        bytes[i++] = world.getBlock(x, y, z);
        bytes[i++] = world.getStage(x, y, z);
      }
  return { box, bytes, hash: fnv1a(bytes) };
}

function posOf(box: Box, blockIndex: number): Vec3 {
  const sx = box.max[0] - box.min[0];
  const sz = box.max[2] - box.min[2];
  const x = blockIndex % sx;
  const z = Math.floor(blockIndex / sx) % sz;
  const y = Math.floor(blockIndex / (sx * sz));
  return [box.min[0] + x, box.min[1] + y, box.min[2] + z];
}

/** First differing block (in capture order), or null when identical. Captures must share a box. */
export function firstDiff(a: WorldCapture, b: WorldCapture): BlockDiff | null {
  if (a.hash === b.hash && a.bytes.length === b.bytes.length) {
    // Hash equality is overwhelmingly likely to mean equality, but confirm: it's cheap.
    let same = true;
    for (let i = 0; i < a.bytes.length; i++) if (a.bytes[i] !== b.bytes[i]) { same = false; break; }
    if (same) return null;
  }
  if (a.bytes.length !== b.bytes.length) throw new Error("firstDiff: captures use different boxes");
  for (let i = 0; i < a.bytes.length; i += 2) {
    if (a.bytes[i] !== b.bytes[i] || a.bytes[i + 1] !== b.bytes[i + 1]) {
      return {
        pos: posOf(a.box, i / 2),
        a: { type: a.bytes[i]! as BlockType, stage: a.bytes[i + 1]! as CrackStage },
        b: { type: b.bytes[i]! as BlockType, stage: b.bytes[i + 1]! as CrackStage },
      };
    }
  }
  return null;
}

/** Number of differing blocks (for the report). */
export function countDiffs(a: WorldCapture, b: WorldCapture): number {
  let n = 0;
  for (let i = 0; i < a.bytes.length; i += 2) if (a.bytes[i] !== b.bytes[i] || a.bytes[i + 1] !== b.bytes[i + 1]) n++;
  return n;
}
