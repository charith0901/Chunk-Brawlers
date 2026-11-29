/**
 * M-11: MatchFlow.configure (rounds, pool, selection vote/host/random, timeScale).
 */
import { describe, expect, it } from "vitest";
import { MATCH, TICK_MS, type GameMode, type ModeContext, type ServerMsg, type ServerMsgOf } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { DEFAULT_COUNTDOWN_MS, HOST_PICK_TIMEOUT_MS, MatchFlow } from "./MatchFlow.js";
import { LBS_ID } from "./modes/lastBlockStanding.js";
import { MODE_REGISTRY, buildRegistry } from "./registry.js";
import { FakeMatchHost } from "./testing.js";
import { isScalableMode, type FlowOutput, type MatchFlowOptions, type ModeConfig } from "./types.js";

const lobbyIsland = { ...makeSampleIsland(), id: "lobby" };
const IDS = ["a", "b", "c", "d", "e", "f", "g"];

/** A scripted mode that ends after 1 s (placements in join order) and records configure calls. */
const configured: Array<{ id: string; timeScale: number; beforeSetup: boolean }> = [];
function scripted(id: string): () => GameMode {
  return () => {
    let didSetup = false;
    const m: GameMode & { configure(o: ModeConfig): void } = {
      id,
      name: `Mode ${id}`,
      description: `desc ${id}`,
      durationMs: 60_000,
      island: () => ({ ...makeSampleIsland(), id: `isle-${id}` }),
      configure(o: ModeConfig) {
        configured.push({ id, timeScale: o.timeScale, beforeSetup: !didSetup });
        m.durationMs = Math.round(60_000 * o.timeScale);
      },
      setup: () => {
        didSetup = true;
      },
      onTick: () => {},
      onPlayerFell: (ctx: ModeContext, pid: string) => ctx.eliminate(pid),
      isFinished: (ctx: ModeContext) => ctx.elapsed >= 1_000,
      getPlacements: (ctx: ModeContext) => [...ctx.players.keys()],
    };
    return m;
  };
}
const registry = buildRegistry(IDS.map(scripted));

function harness(players: string[], opts: Partial<MatchFlowOptions> = {}, seed = 42) {
  const host = new FakeMatchHost();
  host.loadIsland(lobbyIsland);
  for (const p of players) host.addPlayer(p);
  let clock = 1_700_000_000_000;
  const flow = new MatchFlow({ host, seed, clock: () => clock, lobbyIsland, registry, ...opts });
  const log: FlowOutput[] = [];
  const tick = (ms: number) => {
    for (let t = 0; t < ms - 1e-9; t += TICK_MS) {
      clock += TICK_MS;
      flow.tick(TICK_MS);
      log.push(...flow.drain());
    }
  };
  const flush = () => log.push(...flow.drain());
  const msgs = <T extends ServerMsg["t"]>(t: T): ServerMsgOf<T>[] =>
    log.flatMap((o) => (o.kind === "broadcast" && o.msg.t === t ? [o.msg as ServerMsgOf<T>] : []));
  const until = (phase: string, maxMs = 400_000) => {
    let n = 0;
    while (flow.phase !== phase && n < maxMs) {
      tick(TICK_MS);
      n += TICK_MS;
    }
    expect(flow.phase).toBe(phase);
  };
  return { host, flow, log, tick, flush, msgs, until, now: () => clock };
}

describe("M-11 MatchFlow.configure", () => {
  it("applies in the lobby only; elsewhere it is refused and changes nothing", () => {
    const h = harness(["p1", "p2"]);
    expect(h.flow.configure({ roundsPerMatch: 2, modePool: ["a", "b"], selection: "vote", timeScale: 0.6 })).toBe(true);
    expect(h.flow.totalRounds).toBe(2);
    expect(h.flow.modePool).toEqual(["a", "b"]);
    expect(h.flow.timeScale).toBe(0.6);
    h.flow.start();
    for (const phase of ["voting", "countdown", "round", "results"]) {
      h.until(phase);
      expect(h.flow.configure({ roundsPerMatch: 7, modePool: ["c"], selection: "random", timeScale: 1.5 })).toBe(false);
    }
    expect(h.flow.totalRounds).toBe(2);
    expect(h.flow.modePool).toEqual(["a", "b"]);
    expect(h.flow.selection).toBe("vote");
    expect(h.flow.timeScale).toBe(0.6);
    h.until("matchEnd");
    expect(h.flow.configure({ roundsPerMatch: 7 })).toBe(false);
    h.until("lobby");
    expect(h.flow.configure({ roundsPerMatch: 7 })).toBe(true);
    expect(h.flow.totalRounds).toBe(7);
  });

  it("drops unknown mode ids, ignores an empty pool and invalid fields, keeps registry order", () => {
    const h = harness(["p1"]);
    h.flow.configure({ modePool: ["zzz", "c", "a", "c"] });
    expect(h.flow.modePool).toEqual(["a", "c"]);
    h.flow.configure({ modePool: ["nope"] });
    expect(h.flow.modePool).toEqual(["a", "c"]);
    h.flow.configure({ modePool: [] });
    expect(h.flow.modePool).toEqual(["a", "c"]);
    h.flow.configure({ roundsPerMatch: 0, timeScale: -1, selection: "bogus" as never });
    h.flow.configure({ roundsPerMatch: Number.NaN, timeScale: Number.POSITIVE_INFINITY });
    expect(h.flow.totalRounds).toBe(MATCH.roundsPerMatch);
    expect(h.flow.timeScale).toBe(1);
    expect(h.flow.selection).toBe("vote");
  });
});

describe("M-11 selection: vote", () => {
  it("offers voteOptionCount modes drawn from the pool, every round", () => {
    const h = harness(["p1", "p2"]);
    h.flow.configure({ roundsPerMatch: 5, modePool: ["b", "c", "e", "f", "g"] });
    h.flow.start();
    h.flush();
    h.until("matchEnd");
    const opts = h.msgs("voteOptions");
    expect(opts).toHaveLength(5);
    for (const o of opts) {
      expect(o.modeIds).toHaveLength(MATCH.voteOptionCount);
      for (const id of o.modeIds) expect(["b", "c", "e", "f", "g"]).toContain(id);
      expect(o.hostPicks).toBeUndefined();
    }
    for (const r of h.msgs("roundStart")) expect(["b", "c", "e", "f", "g"]).toContain(r.modeId);
  });

  it("offers the whole pool when it has fewer modes than voteOptionCount", () => {
    const h = harness(["p1", "p2"]);
    h.flow.configure({ modePool: ["d", "a"] });
    h.flow.start();
    h.flush();
    expect(h.msgs("voteOptions")[0]!.modeIds.slice().sort()).toEqual(["a", "d"]);
    expect(h.flow.vote("p1", "d")).toBe(true);
    expect(h.flow.vote("p2", "d")).toBe(true);
    expect(h.flow.vote("p2", "b")).toBe(false); // not in the pool
    h.until("countdown");
    expect(h.msgs("roundStart")[0]!.modeId).toBe("d");
  });
});

describe("M-11 selection: host", () => {
  it("offers the whole pool with hostPicks; only the host's vote counts and it ends the vote", () => {
    const h = harness(["p1", "p2", "p3"]);
    h.host.hostId = "p2";
    h.flow.configure({ selection: "host", modePool: ["a", "c", "e", "g"] });
    h.flow.start();
    h.flush();
    const o = h.msgs("voteOptions")[0]!;
    expect(o.modeIds).toEqual(["a", "c", "e", "g"]);
    expect(o.hostPicks).toBe(true);
    expect(o.endsAt - h.now()).toBe(HOST_PICK_TIMEOUT_MS);

    expect(h.flow.vote("p1", "a")).toBe(false);
    expect(h.flow.vote("p3", "a")).toBe(false);
    h.flush();
    expect(h.msgs("voteTally")).toHaveLength(0);
    h.tick(5_000);
    expect(h.flow.phase).toBe("voting"); // others voting never ends it
    expect(h.flow.vote("p2", "e")).toBe(true);
    h.flush();
    expect(h.msgs("voteTally").at(-1)!.votes).toEqual({ a: 0, c: 0, e: 1, g: 0 });
    h.tick(TICK_MS);
    expect(h.flow.phase).toBe("countdown");
    expect(h.msgs("roundStart")[0]!.modeId).toBe("e");
  });

  it("falls back to the first player when the host has no hostId", () => {
    const h = harness(["p1", "p2"]);
    h.flow.configure({ selection: "host", modePool: ["a", "b", "c"] });
    h.flow.start();
    expect(h.flow.hostId).toBe("p1");
    expect(h.flow.vote("p2", "b")).toBe(false);
    expect(h.flow.vote("p1", "c")).toBe(true);
    h.tick(TICK_MS);
    h.flush();
    expect(h.msgs("roundStart")[0]!.modeId).toBe("c");
  });

  it("picks a seeded random pool mode after the 60 s fallback when the host never votes", () => {
    const run = () => {
      const h = harness(["p1", "p2"]);
      h.host.hostId = "p1";
      h.flow.configure({ selection: "host", modePool: ["b", "d", "f"] });
      h.flow.start();
      h.flow.vote("p2", "b"); // ignored
      h.tick(HOST_PICK_TIMEOUT_MS - 1_000);
      expect(h.flow.phase).toBe("voting"); // well past the normal 10 s vote
      h.tick(1_000 + TICK_MS);
      expect(h.flow.phase).toBe("countdown");
      return h.msgs("roundStart")[0]!.modeId;
    };
    const a = run();
    expect(["b", "d", "f"]).toContain(a);
    expect(run()).toBe(a);
  });
});

describe("M-11 selection: random", () => {
  it("skips voting: lobby and results go straight to countdown with roundStart, no immediate repeats", () => {
    const pool = ["a", "c", "f"];
    const h = harness(["p1", "p2"]);
    h.flow.configure({ selection: "random", modePool: pool, roundsPerMatch: 10 });
    h.flow.start();
    h.flush();
    expect(h.flow.phase).toBe("countdown");
    expect(h.msgs("roundStart")).toHaveLength(1);
    expect(h.log.some((o) => o.kind === "lobby")).toBe(true);
    const seen: string[] = [];
    let n = 0;
    while (h.flow.phase !== "matchEnd" && n++ < 20_000) {
      h.tick(TICK_MS);
      expect(h.flow.phase).not.toBe("voting");
    }
    expect(h.msgs("voteOptions")).toHaveLength(0);
    const starts = h.msgs("roundStart").map((r) => r.modeId);
    expect(starts).toHaveLength(10);
    for (let i = 0; i < starts.length; i++) {
      expect(pool).toContain(starts[i]);
      if (i > 0) expect(starts[i]).not.toBe(starts[i - 1]);
      seen.push(starts[i]!);
    }
    expect(new Set(seen).size).toBeGreaterThan(1);
    // Each round's results → countdown also refreshes the lobby.
    const lobbies = h.log.filter((o) => o.kind === "lobby").length;
    expect(lobbies).toBeGreaterThanOrEqual(10 * 3);
  });

  it("is reproducible from the seed", () => {
    const run = () => {
      const h = harness(["p1", "p2"], {}, 7);
      h.flow.configure({ selection: "random", roundsPerMatch: 5 });
      h.flow.start();
      h.until("matchEnd");
      return h.msgs("roundStart").map((r) => r.modeId);
    };
    expect(run()).toEqual(run());
  });
});

describe("M-11 a one-mode pool skips voting in every selection", () => {
  for (const selection of ["vote", "host", "random"] as const) {
    it(`selection ${selection}`, () => {
      const h = harness(["p1", "p2"]);
      h.flow.configure({ selection, modePool: ["e"], roundsPerMatch: 3 });
      h.flow.start();
      h.flush();
      expect(h.flow.phase).toBe("countdown");
      let n = 0;
      while (h.flow.phase !== "matchEnd" && n++ < 20_000) {
        h.tick(TICK_MS);
        expect(h.flow.phase).not.toBe("voting");
      }
      expect(h.msgs("voteOptions")).toHaveLength(0);
      expect(h.msgs("roundStart").map((r) => r.modeId)).toEqual(["e", "e", "e"]);
    });
  }
});

describe("M-11 rounds", () => {
  for (const rounds of [1, 3, 7]) {
    it(`plays exactly ${rounds} round(s) over a full match`, () => {
      const h = harness(["p1", "p2", "p3"], { roundsPerMatch: 5 });
      h.flow.configure({ roundsPerMatch: rounds });
      expect(h.flow.totalRounds).toBe(rounds);
      h.flow.start();
      h.flush();
      let n = 0;
      while (h.flow.phase !== "matchEnd" && n++ < 50_000) {
        if (h.flow.phase === "voting") for (const p of ["p1", "p2", "p3"]) h.flow.vote(p, h.flow.voteOptionIds[0]!);
        h.tick(TICK_MS);
      }
      expect(h.flow.phase).toBe("matchEnd");
      expect(h.msgs("roundEnd")).toHaveLength(rounds);
      expect(h.flow.round).toBe(rounds);
      // 3 players: 1st/2nd/3rd every round in join order.
      expect(h.flow.pointsOf("p1")).toBe(rounds * MATCH.placementPoints[0]!);
      h.until("lobby");
      expect(h.flow.totalRounds).toBe(rounds);
    });
  }
});

describe("M-11 timeScale reaches each mode before setup", () => {
  it("scripted modes: configure is called once per new instance, before setup; roundStart uses the scaled duration", () => {
    configured.length = 0;
    const h = harness(["p1", "p2"]);
    h.flow.configure({ selection: "random", timeScale: 0.6, roundsPerMatch: 2 });
    h.flow.start();
    h.until("matchEnd");
    expect(configured).toHaveLength(2);
    for (const c of configured) {
      expect(c.timeScale).toBe(0.6);
      expect(c.beforeSetup).toBe(true);
    }
    for (const r of h.msgs("roundStart")) expect(r.endsAt - r.startsAt).toBe(36_000);
  });

  it("real registry: every mode is scalable, and countdown / results / vote timings are not scaled", () => {
    for (const f of Object.values(MODE_REGISTRY)) expect(isScalableMode(f())).toBe(true);
    const h = harness(["p1", "p2"], { registry: MODE_REGISTRY, resultsDurationMs: 2_000 });
    h.flow.configure({ timeScale: 1.5, modePool: [LBS_ID, "king-of-the-hill"] });
    h.flow.start();
    h.flush();
    const vo = h.msgs("voteOptions")[0]!;
    expect(vo.endsAt - h.now()).toBe(MATCH.voteDurationMs);
    h.flow.vote("p1", LBS_ID);
    h.flow.vote("p2", LBS_ID);
    h.tick(TICK_MS);
    const rs = h.msgs("roundStart")[0]!;
    expect(rs.modeId).toBe(LBS_ID);
    expect(rs.startsAt - h.now()).toBe(DEFAULT_COUNTDOWN_MS);
    expect(rs.endsAt - rs.startsAt).toBe(180_000);
    expect(h.flow.currentMode!.durationMs).toBe(180_000);
  });
});
