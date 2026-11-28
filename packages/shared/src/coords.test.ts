import { describe, expect, it } from "vitest";
import { CHUNK_SIZE, CHUNK_VOLUME } from "./constants.js";
import { chunkKey, chunkToWorld, indexToLocal, localIndex, parseChunkKey, worldToChunk, worldToLocal } from "./coords.js";

describe("coords", () => {
  it("round-trips world → chunk+local → world, including negatives", () => {
    for (const [x, y, z] of [[0, 0, 0], [15, 16, 17], [-1, -16, -17], [100, -3, 31]] as const) {
      const [cx, cy, cz] = worldToChunk(x, y, z);
      const [lx, ly, lz] = worldToLocal(x, y, z);
      for (const l of [lx, ly, lz]) expect(l).toBeGreaterThanOrEqual(0), expect(l).toBeLessThan(CHUNK_SIZE);
      expect(chunkToWorld(cx, cy, cz, lx, ly, lz)).toEqual([x, y, z]);
    }
  });

  it("localIndex and indexToLocal are inverses over the whole chunk", () => {
    const seen = new Set<number>();
    for (let i = 0; i < CHUNK_VOLUME; i++) {
      const [lx, ly, lz] = indexToLocal(i);
      expect(localIndex(lx, ly, lz)).toBe(i);
      seen.add(i);
    }
    expect(seen.size).toBe(CHUNK_VOLUME);
  });

  it("chunk keys round-trip and reject garbage", () => {
    expect(parseChunkKey(chunkKey(-2, 0, 7))).toEqual([-2, 0, 7]);
    expect(() => parseChunkKey("1,2")).toThrow();
    expect(() => parseChunkKey("a,b,c")).toThrow();
  });
});
