import { describe, expect, it } from "vitest";
import { BlockType, CHUNK_SIZE, CrackStage, chunkKey } from "@cb/shared";
import { fakeBlockDeltaStream, makeSampleIsland, take } from "@cb/shared/mocks";
import { createWorld } from "@cb/world";
import { meshChunk } from "./mesher.js";
import { WorldChangeTracker } from "./tracker.js";

const N = CHUNK_SIZE;

describe("WorldChangeTracker", () => {
  it("marks every chunk dirty on construction", () => {
    const w = createWorld(makeSampleIsland());
    const t = new WorldChangeTracker(w);
    expect(new Set(t.takeDirty())).toEqual(new Set(w.chunkKeys()));
    expect(t.dirty.size).toBe(0);
  });

  it("a delta inside a chunk dirties only that chunk", () => {
    const w = createWorld();
    for (let x = 0; x < 3 * N; x++) w.setBlock(x, 0, 0, BlockType.Stone);
    const t = new WorldChangeTracker(w);
    t.takeDirty();
    w.applyDeltas([[N + 5, 0, 0, BlockType.Stone, CrackStage.Cracked]]);
    expect(t.takeDirty()).toEqual([chunkKey(1, 0, 0)]);
  });

  it("a delta on a chunk border also dirties the neighbour (only if it has blocks)", () => {
    const w = createWorld();
    for (let x = 0; x < 3 * N; x++) w.setBlock(x, 0, 0, BlockType.Stone);
    const t = new WorldChangeTracker(w);
    t.takeDirty();
    w.applyDeltas([[N, 0, 0, BlockType.Air, CrackStage.Solid]]);
    expect(new Set(t.takeDirty())).toEqual(new Set([chunkKey(1, 0, 0), chunkKey(0, 0, 0)]));
    w.applyDeltas([[2 * N - 1, 5, 7, BlockType.Dirt, CrackStage.Solid]]);
    expect(new Set(t.takeDirty())).toEqual(new Set([chunkKey(1, 0, 0), chunkKey(2, 0, 0)]));
  });

  it("remesh after a delta changes only the affected chunks", () => {
    const w = createWorld();
    for (let x = 0; x < 3 * N; x++) for (let z = 0; z < N; z++) w.setBlock(x, 0, z, BlockType.Dirt);
    const t = new WorldChangeTracker(w);
    const meshes = new Map<string, number>();
    const remesh = () => {
      for (const k of t.takeDirty()) {
        const [cx, cy, cz] = k.split(",").map(Number) as [number, number, number];
        meshes.set(k, meshChunk(w, cx, cy, cz)?.opaque.faceCount ?? 0);
      }
    };
    remesh();
    const before = new Map(meshes);
    w.applyDeltas([[N + 4, 0, 4, BlockType.Air, CrackStage.Solid]]); // a hole in the middle chunk
    const dirty = [...t.dirty];
    expect(dirty).toEqual([chunkKey(1, 0, 0)]);
    remesh();
    expect(meshes.get(chunkKey(0, 0, 0))).toBe(before.get(chunkKey(0, 0, 0)));
    expect(meshes.get(chunkKey(2, 0, 0))).toBe(before.get(chunkKey(2, 0, 0)));
    // Removing an interior top-layer block: -2 (its top/bottom) + 4 new side faces of neighbours = +2.
    expect(meshes.get(chunkKey(1, 0, 0))).toBe(before.get(chunkKey(1, 0, 0))! + 2);
  });

  it("reports previous block type for changes and tracks crumbling blocks", () => {
    const w = createWorld();
    w.setBlock(1, 1, 1, BlockType.TNT);
    w.setBlock(2, 1, 1, BlockType.Stone);
    const t = new WorldChangeTracker(w);
    w.hit(1, 1, 1, 1, { kind: "mode" });
    expect(t.crumbling.size).toBe(1);
    expect([...t.crumbling.values()][0]).toMatchObject({ x: 1, y: 1, z: 1, type: BlockType.TNT });
    t.drainChanges();
    w.tick(1000); // TNT → Air and explodes (cracks the stone)
    const changes = t.drainChanges();
    const tnt = changes.find((c) => c.x === 1)!;
    expect(tnt).toMatchObject({ prevType: BlockType.TNT, type: BlockType.Air });
    expect(changes.some((c) => c.x === 2 && c.type === BlockType.Stone && c.stage !== CrackStage.Solid)).toBe(true);
    expect([...t.crumbling.values()].some((c) => c.x === 1)).toBe(false);
  });

  it("reset() re-reads the world and dirties vanished chunks", () => {
    const w = createWorld();
    w.setBlock(100, 0, 0, BlockType.Stone);
    const t = new WorldChangeTracker(w);
    t.takeDirty();
    w.loadIsland(makeSampleIsland());
    t.reset();
    const dirty = new Set(t.takeDirty());
    expect(dirty.has(chunkKey(6, 0, 0))).toBe(true);
    for (const k of w.chunkKeys()) expect(dirty.has(k)).toBe(true);
  });

  it("stays consistent with the world under the fake delta stream", () => {
    const island = makeSampleIsland();
    const w = createWorld(island);
    const t = new WorldChangeTracker(w);
    for (const m of take(fakeBlockDeltaStream(island, 3), 400)) w.applyDeltas(m.changes);
    for (const c of t.crumbling.values()) {
      expect(w.getStage(c.x, c.y, c.z)).toBe(CrackStage.Crumbling);
      expect(w.getBlock(c.x, c.y, c.z)).toBe(c.type);
    }
    const breaks = t.drainChanges().filter((c) => c.type === BlockType.Air);
    expect(breaks.length).toBeGreaterThan(0);
    expect(breaks.every((c) => c.prevType !== BlockType.Air)).toBe(true);
  });

  it("dispose unsubscribes", () => {
    const w = createWorld();
    const t = new WorldChangeTracker(w);
    t.dispose();
    w.setBlock(0, 0, 0, BlockType.Stone);
    expect(t.dirty.size).toBe(0);
  });
});
