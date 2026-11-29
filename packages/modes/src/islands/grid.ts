/**
 * Tiny helper for writing deterministic island generators: a block grid over the island box
 * (box-local coords) that encodes to IslandJson.
 */
import { BLOCK_DEFS, BlockType, encodeIslandRle, islandIndex, type IslandJson, type Vec3 } from "@cb/shared";

export class IslandGrid {
  readonly blocks: Uint8Array;

  constructor(
    readonly size: Vec3,
    readonly origin: Vec3 = [0, 0, 0],
  ) {
    this.blocks = new Uint8Array(size[0] * size[1] * size[2]);
  }

  inBox(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.size[0] && y < this.size[1] && z < this.size[2];
  }

  get(x: number, y: number, z: number): BlockType {
    return this.inBox(x, y, z) ? (this.blocks[islandIndex(this, x, y, z)]! as BlockType) : BlockType.Air;
  }

  set(x: number, y: number, z: number, type: BlockType): void {
    if (this.inBox(x, y, z)) this.blocks[islandIndex(this, x, y, z)] = type;
  }

  /** Highest solid local y in column (x, z), or -1 if the column is empty. */
  top(x: number, z: number): number {
    for (let y = this.size[1] - 1; y >= 0; y--) if (BLOCK_DEFS[this.get(x, y, z)].solid) return y;
    return -1;
  }

  /** World-space feet position standing on top of column (x, z) (box-local x, z). */
  standOn(x: number, z: number): Vec3 {
    const [ox, oy, oz] = this.origin;
    return [ox + x + 0.5, oy + this.top(x, z) + 1, oz + z + 0.5];
  }

  toIsland(meta: Pick<IslandJson, "id" | "name" | "theme" | "spawns" | "markers">): IslandJson {
    return {
      version: 1,
      id: meta.id,
      name: meta.name,
      theme: meta.theme,
      size: [this.size[0], this.size[1], this.size[2]],
      origin: [this.origin[0], this.origin[1], this.origin[2]],
      rle: encodeIslandRle(this.blocks),
      spawns: meta.spawns,
      ...(meta.markers ? { markers: meta.markers } : {}),
    };
  }
}

/** `n` points on a circle of radius `r` around (cx, cz), snapped to block centres (box-local). */
export function ringColumns(cx: number, cz: number, r: number, n: number, phase = 0): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    out.push([Math.floor(cx + Math.cos(a) * r), Math.floor(cz + Math.sin(a) * r)]);
  }
  return out;
}
