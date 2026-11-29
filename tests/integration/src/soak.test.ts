/**
 * Soak run (Q-1…Q-3 DONE WHEN): 8 bots for 5 minutes. Opt-in: SOAK=1.
 *   SOAK=1 pnpm vitest run --project @cb/integration-tests
 * Optional: SEED=<n>, SOAK_MS=<duration ms> for shorter local runs.
 * Asserts 0 desyncs, < 20 KB/s inbound per client and server tick p95 < 8 ms.
 */
import { describe, expect, it } from "vitest";
import { runSession, seedFromEnv } from "./session.js";

const SOAK = process.env.SOAK === "1" || process.env.SOAK === "true";
const durationMs = Number(process.env.SOAK_MS) > 0 ? Number(process.env.SOAK_MS) : 5 * 60_000;

describe.skipIf(!SOAK)("integration soak (8 bots)", () => {
  it("8 bots, 0 desyncs, bandwidth and tick budgets", async () => {
    const seed = seedFromEnv(80500);
    const { report, paths } = await runSession(
      {
        label: "soak",
        seed,
        bots: 8,
        durationMs,
        checkpointEveryMs: 1_000,
        resetEveryTicks: 1_800,
        chaosIntensity: 1,
        lateJoinAtMs: 5_000,
        churnEveryMs: 45_000,
        maxKBpsPerClient: 20,
        maxTickP95Ms: 8,
      },
      "soak",
    );
    console.log(`soak report: ${paths.md}`);
    expect(report.failures, `see ${paths.md}`).toEqual([]);
    expect(report.desync.desyncs).toEqual([]);
  }, durationMs + 120_000);
});
