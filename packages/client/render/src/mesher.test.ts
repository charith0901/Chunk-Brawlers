import { describe, expect, it } from "vitest";
import { BlockType, CHUNK_SIZE, CrackStage } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { createWorld } from "@cb/world";
import { FACE_TABLE, meshChunk, type ChunkSource } from "./mesher.js";

const world = (...blocks: Array<[number, number, number, BlockType]>) => {
  const w = createWorld();
  for (const [x, y, z, t] of blocks) w.setBlock(x, y, z, t);
  return w;
};
const faces = (src: ChunkSource, cx = 0, cy = 0, cz = 0) => {
  const m = meshChunk(src, cx, cy, cz);
  return { opaque: m?.opaque.faceCount ?? 0, glass: m?.glass.faceCount ?? 0 };
};

describe("meshChunk", () => {
  it("returns null for an empty chunk", () => {
    expect(meshChunk(createWorld(), 0, 0, 0)).toBeNull();
  });

  it("single block has 6 faces, with consistent array sizes", () => {
    const w = world([3, 4, 5, BlockType.Stone]);
    const m = meshChunk(w, 0, 0, 0)!;
    expect(m.opaque.faceCount).toBe(6);
    expect(m.glass.faceCount).toBe(0);
    expect(m.opaque.positions.length).toBe(6 * 4 * 3);
    expect(m.opaque.normals.length).toBe(6 * 4 * 3);
    expect(m.opaque.colors.length).toBe(6 * 4 * 3);
    expect(m.opaque.uvs.length).toBe(6 * 4 * 2);
    expect(m.opaque.indices.length).toBe(6 * 6);
    expect(m.opaque.indices).toBeInstanceOf(Uint16Array);
    // Positions are chunk-local and bound the block.
    const xs = m.opaque.positions.filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBe(3);
    expect(Math.max(...xs)).toBe(4);
  });

  it("two adjacent blocks share no inner faces (10 faces)", () => {
    expect(faces(world([3, 4, 5, BlockType.Stone], [4, 4, 5, BlockType.Dirt])).opaque).toBe(10);
    expect(faces(world([3, 4, 5, BlockType.Stone], [3, 5, 5, BlockType.Dirt])).opaque).toBe(10);
    expect(faces(world([3, 4, 5, BlockType.Stone], [3, 4, 6, BlockType.Dirt])).opaque).toBe(10);
  });

  it("culls faces across a chunk border (5 + 5 faces)", () => {
    const w = world([CHUNK_SIZE - 1, 2, 2, BlockType.Stone], [CHUNK_SIZE, 2, 2, BlockType.Stone]);
    expect(faces(w, 0, 0, 0).opaque).toBe(5);
    expect(faces(w, 1, 0, 0).opaque).toBe(5);
    // Also on Y and negative coords.
    const w2 = world([0, -1, 0, BlockType.Dirt], [0, 0, 0, BlockType.Dirt]);
    expect(faces(w2, 0, -1, 0).opaque).toBe(5);
    expect(faces(w2, 0, 0, 0).opaque).toBe(5);
  });

  it("puts glass in its own mesh; glass-glass faces culled, opaque faces behind glass kept", () => {
    const w = world([1, 1, 1, BlockType.Glass], [2, 1, 1, BlockType.Glass], [3, 1, 1, BlockType.Stone]);
    const f = faces(w);
    expect(f.glass).toBe(6 + 6 - 2 - 1); // two glass blocks, shared face culled, face against stone culled
    expect(f.opaque).toBe(6); // stone keeps the face that looks into the glass
  });

  it("crumbling blocks are not meshed and do not occlude", () => {
    const w = world([1, 1, 1, BlockType.Stone], [2, 1, 1, BlockType.Stone]);
    w.applyDeltas([[2, 1, 1, BlockType.Stone, CrackStage.Crumbling]]);
    expect(faces(w).opaque).toBe(6);
  });

  it("cracked blocks use the cracked atlas tile and a darker colour", () => {
    const w = world([1, 1, 1, BlockType.Stone]);
    const solid = meshChunk(w, 0, 0, 0)!.opaque;
    w.applyDeltas([[1, 1, 1, BlockType.Stone, CrackStage.Cracked]]);
    const cracked = meshChunk(w, 0, 0, 0)!.opaque;
    expect(Math.max(...solid.uvs.filter((_, i) => i % 2 === 0))).toBeLessThan(65535 / 3);
    const us = [...cracked.uvs.filter((_, i) => i % 2 === 0)].map((u) => u / 65535);
    expect(Math.min(...us)).toBeGreaterThan(1 / 3);
    expect(Math.max(...us)).toBeLessThan(2 / 3);
    expect(cracked.colors[0]!).toBeLessThan(solid.colors[0]!);
  });

  it("face winding is counter-clockwise seen from outside (matches the normal)", () => {
    for (const f of FACE_TABLE) {
      const c = f.corners;
      const v = (k: number) => [c[k * 3]!, c[k * 3 + 1]!, c[k * 3 + 2]!];
      const [a, b, d] = [v(0), v(1), v(2)];
      const e1 = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
      const e2 = [d[0]! - a[0]!, d[1]! - a[1]!, d[2]! - a[2]!];
      const cross = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
      expect(cross.map((n) => n + 0)).toEqual(f.normal);
    }
  });

  it("meshes the sample island without errors", () => {
    const w = createWorld(makeSampleIsland());
    let total = 0;
    for (const key of w.chunkKeys()) {
      const [cx, cy, cz] = key.split(",").map(Number) as [number, number, number];
      const m = meshChunk(w, cx, cy, cz)!;
      total += m.opaque.faceCount + m.glass.faceCount;
      expect(m.glass.faceCount).toBeGreaterThanOrEqual(0);
    }
    expect(total).toBeGreaterThan(500);
  });

  it("remeshes a full chunk in < 2 ms", () => {
    const full = createWorld();
    for (let y = 0; y < CHUNK_SIZE; y++)
      for (let z = 0; z < CHUNK_SIZE; z++)
        for (let x = 0; x < CHUNK_SIZE; x++) full.setBlock(x, y, z, (x + y + z) % 7 === 0 ? BlockType.Dirt : BlockType.Stone);
    // Worst case: 3D checkerboard (every block exposes all 6 faces).
    const checker = createWorld();
    for (let y = 0; y < CHUNK_SIZE; y++)
      for (let z = 0; z < CHUNK_SIZE; z++)
        for (let x = 0; x < CHUNK_SIZE; x++) if ((x + y + z) % 2 === 0) checker.setBlock(x, y, z, BlockType.Stone);

    // Best of 3 medians: robust against other test files hogging the CPU in parallel.
    const median = (src: ChunkSource) => {
      for (let i = 0; i < 100; i++) meshChunk(src, 0, 0, 0); // warm-up (JIT)
      let best = Infinity;
      for (let round = 0; round < 3; round++) {
        const times: number[] = [];
        for (let i = 0; i < 40; i++) {
          const t0 = performance.now();
          meshChunk(src, 0, 0, 0);
          times.push(performance.now() - t0);
        }
        times.sort((a, b) => a - b);
        best = Math.min(best, times[times.length >> 1]!);
      }
      return best;
    };
    const tFull = median(full);
    const tChecker = median(checker);
    expect(faces(full).opaque).toBe(6 * CHUNK_SIZE * CHUNK_SIZE);
    expect(faces(checker).opaque).toBe(6 * (CHUNK_SIZE ** 3) / 2);
    console.info(`[render perf] full chunk remesh: ${tFull.toFixed(3)} ms, checkerboard (worst case): ${tChecker.toFixed(3)} ms`);
    expect(tFull).toBeLessThan(2);
  });
});
