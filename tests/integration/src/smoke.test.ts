/**
 * Default smoke run (part of `pnpm test`): 2 bots, ~12 s of play on the real server + VoxelWorld,
 * with test-injected block chaos, one late join, one leave/rejoin, two island reloads and a desync
 * checkpoint every 500 ms. Correctness is asserted; bandwidth and tick time are reported only
 * (shared CI machines make them noisy at this length). Override the seed with SEED=<n>.
 */
import { describe, expect, it } from "vitest";
import { runSession, seedFromEnv } from "./session.js";

describe("integration smoke (2 bots)", () => {
  it("bots stay in sync with the server world", async () => {
    const seed = seedFromEnv(20261129);
    const { report, paths } = await runSession(
      {
        label: "smoke",
        seed,
        bots: 2,
        durationMs: 12_000,
        checkpointEveryMs: 500,
        resetEveryTicks: 150,
        chaosIntensity: 1,
        lateJoinAtMs: 2_000,
        churnEveryMs: 7_000,
      },
      "smoke",
    );
    expect(report.failures, `see ${paths.md}`).toEqual([]);
    expect(report.desync.desyncs).toEqual([]);
    expect(report.desync.comparisons).toBeGreaterThan(20);
    expect(report.chaos.resets).toBeGreaterThanOrEqual(1);
    expect(report.messages.blockDelta ?? 0).toBeGreaterThan(50);
    expect(report.messages.worldInit ?? 0).toBeGreaterThanOrEqual(3);
    expect(report.messages.snapshot ?? 0).toBeGreaterThan(100);
  }, 40_000);
});
