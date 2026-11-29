/** Unit tests for the QA harness pieces, plus a negative control proving the desync check bites. */
import { afterEach, describe, expect, it } from "vitest";
import { BlockType, CrackStage, type IslandJson } from "@cb/shared";
import { VoxelWorld } from "@cb/world";
import type { Match } from "@cb/server";
import { BlockChaos } from "./blockChaos.js";
import { overlapsGc, percentiles, renderMarkdown } from "./metrics.js";
import { qaIsland } from "./qaIsland.js";
import { Session, someSolidBlock, type SessionConfig } from "./session.js";
import { captureWorld, firstDiff, islandBox } from "./worldHash.js";

describe("world capture + diff", () => {
  const island = qaIsland(1);
  const box = islandBox(island, 1);

  it("identical worlds hash equal and have no diff", () => {
    const a = new VoxelWorld(island), b = new VoxelWorld(island);
    const ca = captureWorld(a, box), cb = captureWorld(b, box);
    expect(ca.hash).toBe(cb.hash);
    expect(firstDiff(ca, cb)).toBeNull();
  });

  it("reports the first differing block with both sides' type and stage", () => {
    const a = new VoxelWorld(island), b = new VoxelWorld(island);
    b.applyDeltas([[5, 5, 12, BlockType.Dirt, CrackStage.Cracked], [6, 5, 12, BlockType.Air, CrackStage.Solid]]);
    const d = firstDiff(captureWorld(a, box), captureWorld(b, box));
    expect(d).not.toBeNull();
    expect(d!.pos).toEqual([5, 5, 12]);
    expect(d!.a).toEqual({ type: a.getBlock(5, 5, 12), stage: CrackStage.Solid });
    expect(d!.b).toEqual({ type: BlockType.Dirt, stage: CrackStage.Cracked });
  });

  it("stage alone counts as a difference", () => {
    const a = new VoxelWorld(island), b = new VoxelWorld(island);
    a.hit(6, 5, 12, 1, { kind: "mode" });
    expect(firstDiff(captureWorld(a, box), captureWorld(b, box))?.pos).toEqual([6, 5, 12]);
  });
});

describe("metrics", () => {
  it("nearest-rank percentiles", () => {
    const p = percentiles(Array.from({ length: 100 }, (_, i) => i + 1));
    expect([p.p50, p.p95, p.p99, p.max]).toEqual([50, 95, 99, 100]);
    expect(percentiles([]).count).toBe(0);
  });

  it("flags steps that overlap a GC pause", () => {
    const gc = [{ start: 12, duration: 2 }, { start: 40, duration: 1 }];
    expect(overlapsGc([0, 10, 20, 30, 39.5], [1, 3, 1, 1, 1], gc)).toEqual([false, true, false, false, true]);
  });
});

describe("determinism", () => {
  it("qaIsland is a pure function of the seed", () => {
    expect(qaIsland(7)).toEqual(qaIsland(7));
    expect(qaIsland(7).rle).not.toEqual(qaIsland(8).rle);
  });

  it("block chaos produces the same world history for the same seed", () => {
    const run = (seed: number) => {
      const island = qaIsland(seed);
      const world = new VoxelWorld(island);
      const fakeMatch = { loadIsland: (i: IslandJson) => world.loadIsland(i) } as unknown as Match;
      const chaos = new BlockChaos({ seed, island, resetEveryTicks: 200 });
      for (let t = 1; t <= 400; t++) {
        chaos.beforeStep(fakeMatch, world, t, true);
        world.tick(1000 / 30);
      }
      return { hash: captureWorld(world, islandBox(island)).hash, stats: chaos.stats };
    };
    const a = run(42), b = run(42), c = run(43);
    expect(a).toEqual(b);
    expect(a.stats.resets).toBe(2);
    expect(a.stats.punches).toBeGreaterThan(100);
    expect(c.hash).not.toBe(a.hash);
  });
});

describe("desync checker negative control", () => {
  let s: Session | undefined;
  afterEach(async () => {
    await Promise.allSettled(s?.bots.map((b) => b.leave()) ?? []);
    await s?.harness?.close();
    s = undefined;
  });

  it("flags a corrupted bot mirror at the exact block", async () => {
    const cfg: SessionConfig = {
      label: "negative-control", seed: 99, bots: 2, durationMs: 0, checkpointEveryMs: 1000,
      resetEveryTicks: 0, chaosIntensity: 0, lateJoinAtMs: 0, churnEveryMs: 0,
    };
    s = new Session(cfg);
    await s.start();
    await s.checkpoint();
    expect(s.comparisons).toBe(2);
    expect(s.desyncs).toEqual([]);

    const pos = someSolidBlock(s)!;
    const victim = s.bots[1]!;
    victim.world!.applyDeltas([[pos[0], pos[1], pos[2], BlockType.Air, CrackStage.Solid]]);
    await s.checkpoint();
    expect(s.desyncs).toHaveLength(1);
    const d = s.desyncs[0]!;
    expect(d.bot).toBe(victim.name);
    expect(d.differingBlocks).toBe(1);
    expect(d.first.pos).toEqual(pos);
    expect(d.first.b.type).toBe(BlockType.Air);
    expect(d.first.a.type).not.toBe(BlockType.Air);

    const report = await s.finish();
    s = undefined;
    expect(report.passed).toBe(false);
    expect(renderMarkdown(report)).toContain(`first at (${pos.join(",")})`);
  }, 20_000);
});
