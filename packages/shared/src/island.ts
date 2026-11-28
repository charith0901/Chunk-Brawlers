/**
 * Island file format (JSON). Loaded by world.loadIsland(), sent to clients in ServerMsg.worldInit.
 * DEPENDED ON BY: world, server, render (indirectly), modes, qa.
 */
import type { BlockType } from "./blocks.js";
import type { Vec3 } from "./coords.js";

export interface IslandJson {
  /** Format version, bump on breaking change. */
  version: 1;
  id: string;
  name: string;
  theme: "grass" | "ice" | "candy" | "lava" | "junkyard";
  /** Bounding box size in blocks. Blocks live in [origin, origin+size). */
  size: Vec3;
  origin: Vec3;
  /**
   * Run-length encoded blocks over the bounding box, iterating x fastest, then z, then y
   * (same order as coords.localIndex but over the whole box).
   * Pairs of [count, BlockType]: e.g. [100, 0, 20, 1] = 100 Air then 20 Dirt. Total count must equal size product.
   */
  rle: number[];
  /** Player spawn points (feet position, continuous coords). */
  spawns: Vec3[];
  /** Highlighted points of interest for modes, e.g. "peak" for King of the Hill. */
  markers?: Record<string, Vec3>;
}

/** Decode RLE into a flat array of BlockType over the island's bounding box. */
export function decodeIslandRle(island: IslandJson): Uint8Array {
  const [sx, sy, sz] = island.size;
  const out = new Uint8Array(sx * sy * sz);
  let i = 0;
  for (let p = 0; p < island.rle.length; p += 2) {
    const count = island.rle[p]!;
    const type = island.rle[p + 1]!;
    out.fill(type, i, i + count);
    i += count;
  }
  if (i !== out.length) throw new Error(`Island ${island.id}: RLE covers ${i} blocks, expected ${out.length}`);
  return out;
}

/** Encode a flat block array (x fastest, then z, then y) into RLE pairs. */
export function encodeIslandRle(blocks: ArrayLike<BlockType | number>): number[] {
  const rle: number[] = [];
  let i = 0;
  while (i < blocks.length) {
    const t = blocks[i]!;
    let n = 1;
    while (i + n < blocks.length && blocks[i + n] === t) n++;
    rle.push(n, t);
    i += n;
  }
  return rle;
}

/** Index into a decoded island array for box-local coords. */
export function islandIndex(island: Pick<IslandJson, "size">, x: number, y: number, z: number): number {
  const [sx, , sz] = island.size;
  return x + z * sx + y * sx * sz;
}
