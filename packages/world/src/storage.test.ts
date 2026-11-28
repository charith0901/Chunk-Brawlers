import { describe, expect, it } from "vitest";
import {
  BlockType,
  CHUNK_VOLUME,
  CrackStage,
  chunkKey,
  decodeIslandRle,
  encodeIslandRle,
  localIndex,
  worldToChunk,
  worldToLocal,
  type IslandJson,
} from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { VoxelWorld, createWorld } from "./index.js";

function boxIsland(
  origin: [number, number, number],
  size: [number, number, number],
  fill: (x: number, y: number, z: number) => BlockType,
): IslandJson {
  const flat: number[] = [];
  for (let y = 0; y < size[1]; y++)
    for (let z = 0; z < size[2]; z++)
      for (let x = 0; x < size[0]; x++) flat.push(fill(x, y, z));
  return { version: 1, id: "box", name: "Box", theme: "grass", size, origin, rle: encodeIslandRle(flat), spawns: [[0, 0, 0]] };
}

describe("V-1 chunked storage", () => {
  it("loads the sample island and round-trips through serialize", () => {
    const island = makeSampleIsland();
    const w = createWorld(island);
    expect(w).toBeInstanceOf(VoxelWorld);
    expect(w.islandId).toBe("sample");
    const out = w.serialize();
    expect(out).toEqual(island);
    expect(decodeIslandRle(out)).toEqual(decodeIslandRle(island));
  });

  it("serialize returns a copy, not internal state", () => {
    const island = makeSampleIsland();
    const w = createWorld(island);
    const out = w.serialize();
    out.spawns[0]![0] = 999;
    expect(w.serialize().spawns[0]![0]).toBe(island.spawns[0]![0]);
  });

  it("respects origin, including negative origins across chunk boundaries", () => {
    const pattern = (x: number, y: number, z: number) => ((x + 2 * y + 3 * z) % 6) as BlockType;
    const island = boxIsland([-20, -3, -17], [40, 6, 35], pattern);
    const w = createWorld(island);
    let mismatches = 0;
    for (let y = 0; y < 6; y++)
      for (let z = 0; z < 35; z++)
        for (let x = 0; x < 40; x++) if (w.getBlock(-20 + x, -3 + y, -17 + z) !== pattern(x, y, z)) mismatches++;
    expect(mismatches).toBe(0);
    expect(w.getBlock(-21, 0, 0)).toBe(BlockType.Air);
    expect(w.serialize()).toEqual(island);
  });

  it("returns Air / Solid / not solid out of bounds", () => {
    const w = createWorld(makeSampleIsland());
    expect(w.getBlock(-1, 0, 0)).toBe(BlockType.Air);
    expect(w.getBlock(1000, -1000, 5)).toBe(BlockType.Air);
    expect(w.getStage(-1, 0, 0)).toBe(CrackStage.Solid);
    expect(w.isSolid(-1, 0, 0)).toBe(false);
    expect(w.isSolid(12, 0, 12)).toBe(true); // bedrock pillar
  });

  it("uses the coords.localIndex layout and chunkKey for chunk accessors", () => {
    const w = createWorld();
    const pts: [number, number, number][] = [
      [0, 0, 0], [15, 15, 15], [16, 0, 0], [-1, 0, 0], [-16, -17, 31], [-1, -1, -1], [5, -33, 47],
    ];
    pts.forEach(([x, y, z], n) => w.setBlock(x, y, z, (n % 5) + 1));
    pts.forEach(([x, y, z], n) => {
      const [cx, cy, cz] = worldToChunk(x, y, z);
      const [lx, ly, lz] = worldToLocal(x, y, z);
      const blocks = w.getChunkBlocks(cx, cy, cz)!;
      expect(blocks.length).toBe(CHUNK_VOLUME);
      expect(blocks[localIndex(lx, ly, lz)]).toBe((n % 5) + 1);
      expect(w.getChunkStages(cx, cy, cz)!.length).toBe(CHUNK_VOLUME);
      expect([...w.chunkKeys()]).toContain(chunkKey(cx, cy, cz));
      expect(w.getBlock(x, y, z)).toBe((n % 5) + 1);
    });
    expect(w.getChunkBlocks(-1, 0, 0)).not.toBe(w.getChunkBlocks(0, 0, 0));
    expect(w.getBlock(-2, 0, 0)).toBe(BlockType.Air);
  });

  it("drops chunks that become empty", () => {
    const w = createWorld();
    w.setBlock(-1, 0, 0, BlockType.Dirt);
    w.setBlock(-2, 0, 0, BlockType.Dirt);
    expect([...w.chunkKeys()]).toEqual(["-1,0,0"]);
    w.setBlock(-1, 0, 0, BlockType.Air);
    expect([...w.chunkKeys()]).toEqual(["-1,0,0"]);
    w.setBlock(-2, 0, 0, BlockType.Air);
    expect([...w.chunkKeys()]).toEqual([]);
    expect(w.getChunkBlocks(-1, 0, 0)).toBeUndefined();
    expect(w.getChunkStages(-1, 0, 0)).toBeUndefined();
  });

  it("only lists chunks that contain blocks", () => {
    const w = createWorld(makeSampleIsland());
    for (const key of w.chunkKeys()) {
      const [cx, cy, cz] = key.split(",").map(Number) as [number, number, number];
      expect(w.getChunkBlocks(cx, cy, cz)!.some((b) => b !== 0)).toBe(true);
    }
    // 24×8×24 at the origin spans chunks x∈{0,1}, y=0, z∈{0,1}
    expect([...w.chunkKeys()].sort()).toEqual(["0,0,0", "0,0,1", "1,0,0", "1,0,1"]);
  });

  it("setBlock returns null when unchanged and serialize grows the box to fit", () => {
    const w = createWorld(makeSampleIsland());
    expect(w.setBlock(12, 0, 12, BlockType.Bedrock)).toBeNull();
    expect(w.setBlock(30, 9, -2, BlockType.Stone)).toEqual([30, 9, -2, BlockType.Stone, CrackStage.Solid]);
    const out = w.serialize();
    expect(out.origin).toEqual([0, 0, -2]);
    expect(out.size).toEqual([31, 10, 26]);
    const w2 = createWorld(out);
    expect(w2.getBlock(30, 9, -2)).toBe(BlockType.Stone);
    expect(w2.getBlock(12, 0, 12)).toBe(BlockType.Bedrock);
  });

  it("loadIsland replaces all state", () => {
    const w = createWorld();
    w.setBlock(100, 100, 100, BlockType.Dirt);
    w.loadIsland(makeSampleIsland());
    expect(w.getBlock(100, 100, 100)).toBe(BlockType.Air);
    expect(w.serialize()).toEqual(makeSampleIsland());
  });

  it("rejects unknown block types", () => {
    const bad = boxIsland([0, 0, 0], [1, 1, 1], () => 9 as BlockType);
    expect(() => createWorld(bad)).toThrow(/unknown block type/);
  });

  it("an empty world serializes to an empty box", () => {
    const out = createWorld().serialize();
    expect(out.size).toEqual([0, 0, 0]);
    expect(out.rle).toEqual([]);
  });
});
