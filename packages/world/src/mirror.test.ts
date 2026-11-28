import { describe, expect, it } from "vitest";
import { BlockType, CRUMBLE_MS, CrackStage, TICK_MS, createRng, type BlockDelta, type HitCause } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { createWorld, type VoxelWorld } from "./index.js";

const punch: HitCause = { kind: "punch", playerId: "p1" };

function snapshot(w: VoxelWorld): Map<string, [number[], number[]]> {
  const out = new Map<string, [number[], number[]]>();
  for (const key of w.chunkKeys()) {
    const [cx, cy, cz] = key.split(",").map(Number) as [number, number, number];
    out.set(key, [Array.from(w.getChunkBlocks(cx, cy, cz)!), Array.from(w.getChunkStages(cx, cy, cz)!)]);
  }
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Drive a server world with seeded random hits; returns every delta it produced, in order. */
function simulate(server: VoxelWorld, seed: number, hits: number, onBatch?: (d: BlockDelta[]) => void): BlockDelta[] {
  const rng = createRng(seed);
  const all: BlockDelta[] = [];
  const push = (d: BlockDelta[]) => {
    all.push(...d);
    onBatch?.(d);
  };
  for (let i = 0; i < hits; i++) {
    const x = Math.floor(rng() * 26) - 1;
    const y = Math.floor(rng() * 10) - 1;
    const z = Math.floor(rng() * 26) - 1;
    const power = 1 + Math.floor(rng() * 3);
    push(server.hit(x, y, z, power, punch));
    if (i % 5 === 4) push(server.tick(TICK_MS));
  }
  for (let i = 0; i < 200; i++) push(server.tick(TICK_MS)); // let everything settle
  return all;
}

describe("V-4 client mirror", () => {
  it("a client fed only applyDeltas ends byte-identical to the server after 1,000 random hits", () => {
    const server = createWorld(makeSampleIsland());
    const client = createWorld(makeSampleIsland());
    let checkpoints = 0;
    simulate(server, 1234, 1000, (d) => {
      client.applyDeltas(d);
      if (++checkpoints % 100 === 0) expect(snapshot(client)).toEqual(snapshot(server));
    });
    expect(server.pendingCrumbles).toBe(0);
    expect(snapshot(client)).toEqual(snapshot(server));
    expect(client.serialize()).toEqual(server.serialize());
    // the client never schedules anything of its own
    expect(client.pendingCrumbles).toBe(0);
    expect(client.tick(10_000)).toEqual([]);
  });

  it("is deterministic: same island + same calls → same deltas", () => {
    const a = simulate(createWorld(makeSampleIsland()), 99, 1000);
    const b = simulate(createWorld(makeSampleIsland()), 99, 1000);
    expect(a.length).toBeGreaterThan(100);
    expect(b).toEqual(a);
  });

  it("a late joiner gets the same world from serialize() + the non-Solid stages", () => {
    const server = createWorld(makeSampleIsland());
    const rng = createRng(5);
    for (let i = 0; i < 300; i++) server.hit(Math.floor(rng() * 24), Math.floor(rng() * 8), Math.floor(rng() * 24), 1, punch);
    server.tick(CRUMBLE_MS);
    const late = createWorld(server.serialize());
    const stageDeltas: BlockDelta[] = [];
    for (const [key, [blocks, stages]] of snapshot(server)) {
      const [cx, cy, cz] = key.split(",").map(Number) as [number, number, number];
      stages.forEach((s, i) => {
        if (s === CrackStage.Solid) return;
        stageDeltas.push([cx * 16 + (i % 16), cy * 16 + (i >> 8), cz * 16 + ((i >> 4) % 16), blocks[i]!, s]);
      });
    }
    late.applyDeltas(stageDeltas);
    expect(snapshot(late)).toEqual(snapshot(server));
  });

  it("applyDeltas sets type and stage, creates/drops chunks, and never schedules", () => {
    const w = createWorld();
    w.applyDeltas([[-3, 20, 7, BlockType.Glass, CrackStage.Crumbling]]);
    expect(w.getBlock(-3, 20, 7)).toBe(BlockType.Glass);
    expect(w.getStage(-3, 20, 7)).toBe(CrackStage.Crumbling);
    expect([...w.chunkKeys()]).toEqual(["-1,1,0"]);
    expect(w.tick(10_000)).toEqual([]);
    expect(w.getBlock(-3, 20, 7)).toBe(BlockType.Glass);
    w.applyDeltas([[-3, 20, 7, BlockType.Air, CrackStage.Solid]]);
    expect(w.getBlock(-3, 20, 7)).toBe(BlockType.Air);
    expect([...w.chunkKeys()]).toEqual([]);
  });

  it("a cracked mirror block keeps breaking correctly if hit locally", () => {
    const w = createWorld();
    w.applyDeltas([[0, 0, 0, BlockType.Stone, CrackStage.Cracked]]);
    expect(w.hit(0, 0, 0, 2, punch)).toEqual([[0, 0, 0, BlockType.Stone, CrackStage.Crumbling]]);
  });
});

describe("V-4 onDelta", () => {
  it("fires once per call for emitted and applied deltas, and unsubscribes", () => {
    const w = createWorld();
    const batches: (readonly BlockDelta[])[] = [];
    const off = w.onDelta((d) => batches.push(d));

    w.setBlock(0, 0, 0, BlockType.TNT);
    w.setBlock(1, 0, 0, BlockType.Dirt);
    expect(batches.length).toBe(2);

    const hitOut = w.hit(0, 0, 0, 1, punch);
    expect(batches.length).toBe(3);
    expect(batches[2]).toEqual(hitOut);

    expect(w.tick(CRUMBLE_MS - 1)).toEqual([]);
    expect(batches.length).toBe(3); // nothing emitted → no call

    const tickOut = w.tick(1); // TNT → Air + explosion cracks the dirt: one batch
    expect(tickOut.length).toBe(2);
    expect(batches.length).toBe(4);
    expect(batches[3]).toEqual(tickOut);

    w.hit(5, 5, 5, 1, punch); // air: nothing
    w.setBlock(1, 1, 1, BlockType.Air); // unchanged: nothing
    expect(batches.length).toBe(4);

    const applied: BlockDelta[] = [[9, 9, 9, BlockType.Stone, CrackStage.Solid], [9, 9, 8, BlockType.Stone, CrackStage.Cracked]];
    w.applyDeltas(applied);
    expect(batches.length).toBe(5);
    expect(batches[4]).toEqual(applied);
    w.applyDeltas([]);
    expect(batches.length).toBe(5);

    off();
    w.setBlock(2, 2, 2, BlockType.Dirt);
    expect(batches.length).toBe(5);
  });

  it("supports multiple listeners and unsubscribing during a callback", () => {
    const w = createWorld();
    let a = 0, b = 0;
    const offA = w.onDelta(() => {
      a++;
      offA();
    });
    w.onDelta(() => b++);
    w.setBlock(0, 0, 0, BlockType.Dirt);
    w.setBlock(1, 0, 0, BlockType.Dirt);
    expect([a, b]).toEqual([1, 2]);
  });
});
