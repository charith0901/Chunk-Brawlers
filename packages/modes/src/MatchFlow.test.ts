import { describe, expect, it } from "vitest";
import { BlockType, MATCH, TICK_MS, type GameMode, type ModeContext, type ModeHudData, type ModeSimEvent, type ServerMsg, type ServerMsgOf } from "@cb/shared";
import { createBridgeRush } from "./modes/bridgeRush.js";
import { createBuilderPanic } from "./modes/builderPanic.js";
import { createHotPotato } from "./modes/hotPotato.js";
import { makeSampleIsland } from "@cb/shared/mocks";
import { DEFAULT_COUNTDOWN_MS, MatchFlow } from "./MatchFlow.js";
import { createDigDown } from "./modes/digDown.js";
import { createKingOfTheHill } from "./modes/kingOfTheHill.js";
import { LBS_ID, createLastBlockStanding } from "./modes/lastBlockStanding.js";
import { createMeteorShower } from "./modes/meteorShower.js";
import { MODE_REGISTRY, buildRegistry } from "./registry.js";
import { FakeMatchHost } from "./testing.js";
import type { FlowOutput, MatchFlowOptions } from "./types.js";

const lobbyIsland = { ...makeSampleIsland(), id: "lobby" };

/** A scripted mode: ends after `endAfterMs` with placements from `script()` (called at round end). */
function scripted(id: string, script: () => string[], endAfterMs = 5_000): () => GameMode {
  return () => ({
    id,
    name: `Mode ${id}`,
    description: `desc ${id}`,
    durationMs: 60_000,
    island: () => ({ ...makeSampleIsland(), id: `isle-${id}` }),
    setup: (ctx: ModeContext) => ctx.setHud({ mode: id }),
    onTick: () => {},
    onPlayerFell: (ctx: ModeContext, pid: string) => ctx.eliminate(pid),
    isFinished: (ctx: ModeContext) => ctx.elapsed >= endAfterMs,
    getPlacements: () => script(),
  });
}

function harness(players: string[], opts: Partial<MatchFlowOptions> = {}) {
  const host = new FakeMatchHost();
  host.loadIsland(lobbyIsland);
  for (const p of players) host.addPlayer(p);
  let clock = 1_700_000_000_000;
  const flow = new MatchFlow({ host, seed: 42, clock: () => clock, lobbyIsland, ...opts });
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
  /** Tick until the phase changes (bounded). */
  const until = (phase: string, maxMs = 200_000) => {
    let n = 0;
    while (flow.phase !== phase && n < maxMs) {
      tick(TICK_MS);
      n += TICK_MS;
    }
    expect(flow.phase).toBe(phase);
  };
  return { host, flow, log, tick, flush, msgs, until, now: () => clock };
}

describe("M-1 MatchFlow: full match", () => {
  it("plays 5 rounds with scripted votes, awards placement points, ends with standings, returns to lobby", () => {
    const players = ["p1", "p2", "p3", "p4"];
    // Round-by-round placements (best first).
    const plan = [
      ["p1", "p2", "p3", "p4"],
      ["p2", "p1", "p4", "p3"],
      ["p3", "p1", "p2", "p4"],
      ["p1", "p4", "p2", "p3"],
      ["p4", "p3", "p2", "p1"],
    ];
    let roundIdx = 0;
    const registry = buildRegistry(
      ["alpha", "beta", "gamma", "delta"].map((id) => scripted(id, () => plan[roundIdx]!)),
    );
    const h = harness(players, { registry });
    const { flow } = h;

    expect(flow.phase).toBe("lobby");
    expect(flow.start()).toBe(true);
    expect(flow.start()).toBe(false); // already running
    h.flush();

    const expected = new Map(players.map((p) => [p, 0]));
    const played: string[] = [];
    for (let r = 1; r <= MATCH.roundsPerMatch; r++) {
      roundIdx = r - 1;
      expect(flow.phase).toBe("voting");
      expect(flow.round).toBe(r);
      const opt = h.msgs("voteOptions")[r - 1]!;
      expect(opt.modeIds).toHaveLength(MATCH.voteOptionCount);
      expect(new Set(opt.modeIds).size).toBe(MATCH.voteOptionCount);
      expect(opt.modes!.map((m) => m.id)).toEqual(opt.modeIds);
      expect(opt.modes![0]!.name).toBe(`Mode ${opt.modeIds[0]}`);
      expect(opt.modes![0]!.description).toBe(`desc ${opt.modeIds[0]}`);
      expect(opt.endsAt).toBe(h.now() + MATCH.voteDurationMs);

      // Scripted votes: three for option[1], one for option[0], plus junk.
      const want = opt.modeIds[1]!;
      expect(flow.vote("p1", want)).toBe(true);
      expect(flow.vote("p2", opt.modeIds[0]!)).toBe(true);
      expect(flow.vote("p2", want)).toBe(true); // changed mind
      expect(flow.vote("p3", want)).toBe(true);
      expect(flow.vote("p9", want)).toBe(false); // not a player
      expect(flow.vote("p4", "nope")).toBe(false); // not offered
      h.tick(1_000); // p4 never votes: the vote runs its full duration
      expect(flow.phase).toBe("voting");
      flow.vote("p4", opt.modeIds[0]!);
      h.flush();
      const tally = h.msgs("voteTally").at(-1)!;
      expect(tally.votes[want]).toBe(3);
      expect(tally.votes[opt.modeIds[0]!]).toBe(1);

      h.until("countdown"); // everyone voted → resolves on the next tick
      expect(flow.inputEnabled).toBe(false);
      const rs = h.msgs("roundStart")[r - 1]!;
      expect(rs.modeId).toBe(want);
      expect(rs.modeName).toBe(`Mode ${want}`);
      expect(rs.islandId).toBe(`isle-${want}`);
      expect(rs.startsAt).toBe(h.now() + DEFAULT_COUNTDOWN_MS);
      expect(rs.endsAt).toBe(rs.startsAt + 60_000);
      expect(h.host.loads.at(-1)).toBe(`isle-${want}`);
      expect(h.host.world.islandId).toBe(`isle-${want}`);
      played.push(want);

      h.until("round");
      expect(flow.inputEnabled).toBe(true);
      h.until("results");
      const re = h.msgs("roundEnd")[r - 1]!;
      expect(re.placements).toEqual(plan[r - 1]);
      plan[r - 1]!.forEach((p, i) => {
        expect(re.points[p]).toBe(MATCH.placementPoints[i]);
        expected.set(p, expected.get(p)! + MATCH.placementPoints[i]!);
      });
      for (const p of players) expect(flow.pointsOf(p)).toBe(expected.get(p));
      if (r < MATCH.roundsPerMatch) h.until("voting");
    }

    h.until("matchEnd");
    const end = h.msgs("matchEnd");
    expect(end).toHaveLength(1);
    // p1: 10+7+7+10+3=37, p2: 7+10+5+5+5=32, p3: 5+3+10+3+7=28, p4: 3+5+3+7+10=28
    expect(end[0]!.standings).toEqual([
      { id: "p1", points: 37 },
      { id: "p2", points: 32 },
      { id: "p3", points: 28 },
      { id: "p4", points: 28 },
    ]);
    expect(h.msgs("roundStart")).toHaveLength(5);
    expect(played).toHaveLength(5);

    h.until("lobby");
    expect(flow.round).toBe(0);
    expect(flow.pointsOf("p1")).toBe(0);
    expect(h.host.world.islandId).toBe("lobby");
    // Lobby rebroadcasts were requested at each phase change.
    expect(h.log.filter((o) => o.kind === "lobby").length).toBeGreaterThanOrEqual(5 * 4 + 2);
  });

  it("the phase sequence of one round is voting → countdown → round → results", () => {
    const h = harness(["p1", "p2"], { registry: buildRegistry([scripted("a", () => ["p1", "p2"])]), roundsPerMatch: 1 });
    const seen: string[] = [h.flow.phase];
    h.flow.start();
    for (let i = 0; i < 2_000 && h.flow.phase !== "lobby"; i++) {
      h.tick(TICK_MS);
      if (seen.at(-1) !== h.flow.phase) seen.push(h.flow.phase);
    }
    expect(seen).toEqual(["lobby", "voting", "countdown", "round", "results", "matchEnd", "lobby"]);
  });
});

describe("M-1 MatchFlow: voting", () => {
  it("the default registry has the 7 modes; a vote offers 3 random distinct ones and loads the winner's island", () => {
    expect(Object.keys(MODE_REGISTRY).sort()).toEqual([
      "bridge-rush",
      "builder-panic",
      "dig-down",
      "hot-potato",
      "king-of-the-hill",
      LBS_ID,
      "meteor-shower",
    ]);
    const seen = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const h = harness(["p1", "p2"], { seed });
      h.flow.start();
      h.flush();
      const opt = h.msgs("voteOptions")[0]!;
      expect(opt.modeIds).toHaveLength(3);
      expect(new Set(opt.modeIds).size).toBe(3);
      expect(opt.modes!.map((m) => m.id)).toEqual(opt.modeIds);
      for (const id of opt.modeIds) seen.add(id);
      h.flow.vote("p1", opt.modeIds[1]!);
      h.flow.vote("p2", opt.modeIds[1]!);
      h.until("countdown");
      const chosen = MODE_REGISTRY[opt.modeIds[1]!]!();
      expect(h.msgs("roundStart")[0]).toMatchObject({ modeId: chosen.id, modeName: chosen.name, islandId: chosen.island().id });
      expect(h.host.loads.at(-1)).toBe(chosen.island().id);
    }
    expect(seen.size).toBe(7);
  });

  it("breaks ties with the seeded RNG (deterministic per seed, varies across seeds)", () => {
    const registry = buildRegistry(["a", "b", "c"].map((id) => scripted(id, () => [])));
    const pick = (seed: number) => {
      const h = harness(["p1", "p2"], { registry, seed });
      h.flow.start();
      h.flush();
      const ids = h.msgs("voteOptions")[0]!.modeIds;
      h.flow.vote("p1", ids[0]!);
      h.flow.vote("p2", ids[1]!); // 1–1 tie
      h.until("countdown");
      const chosen = h.msgs("roundStart")[0]!.modeId;
      expect([ids[0], ids[1]]).toContain(chosen);
      return `${ids.join(",")}→${chosen}`;
    };
    expect(pick(7)).toBe(pick(7));
    const outcomes = new Set(Array.from({ length: 12 }, (_, i) => pick(i + 1).split("→")[1]));
    expect(outcomes.size).toBeGreaterThan(1);
  });

  it("can't start with no players; a vote with zero votes still resolves", () => {
    const h = harness([]);
    expect(h.flow.start()).toBe(false);
    h.host.addPlayer("p1");
    h.flow.playerJoined("p1");
    expect(h.flow.start()).toBe(true);
    h.until("countdown");
  });
});

describe("M-1 + M-2: Last Block Standing through MatchFlow", () => {
  const fastLbs = () => createLastBlockStanding({ durationMs: 6_000, ringDelayMs: 1_000, ringEndMs: 5_000 });

  it("ends at durationMs when several survive (timeout): survivors tie for first", () => {
    const h = harness(["p1", "p2", "p3"], { registry: buildRegistry([fastLbs]), roundsPerMatch: 1 });
    h.flow.start();
    h.until("round");
    h.tick(500);
    h.flow.playerFell("p2", "p1");
    h.until("results");
    expect(h.flow.context).toBeNull();
    const re = h.msgs("roundEnd")[0]!;
    expect(re.placements).toEqual(["p1", "p3", "p2"]);
    expect(re.points).toEqual({ p1: 10, p3: 10, p2: 5 });
    expect(h.host.players.get("p2")!.status).toBe("ghost");
    // The ring crumbled the island and reported via modeHud.
    const huds = h.msgs("modeHud");
    expect(huds.some((m) => m.data.status === "Ring closing!")).toBe(true);
    expect((huds.at(-1)!.data as ModeHudData).visuals?.ring?.radius).toBe(0);
    expect(h.msgs("event").map((e) => e.event.kind)).toContain("announce");
  });

  it("ends as soon as one is left; the winner gets 10", () => {
    const h = harness(["p1", "p2", "p3"], { registry: buildRegistry([fastLbs]), roundsPerMatch: 1 });
    h.flow.start();
    h.until("round");
    h.flow.playerFell("p3");
    h.tick(TICK_MS);
    expect(h.flow.phase).toBe("round");
    h.tick(1_000);
    h.flow.playerFell("p1", "p2");
    h.tick(TICK_MS);
    expect(h.flow.phase).toBe("results");
    expect(h.flow.lastPlacements).toEqual(["p2", "p1", "p3"]);
    expect(h.flow.lastRoundPoints).toEqual({ p2: 10, p1: 7, p3: 5 });
  });

  it("a simultaneous fall with 0 alive ties the last players on points", () => {
    const h = harness(["p1", "p2", "p3"], { registry: buildRegistry([fastLbs]), roundsPerMatch: 1 });
    h.flow.start();
    h.until("round");
    h.flow.playerFell("p1");
    h.tick(500);
    h.flow.playerFell("p2");
    h.flow.playerFell("p3"); // same tick
    h.tick(TICK_MS);
    expect(h.flow.phase).toBe("results");
    const re = h.msgs("roundEnd")[0]!;
    expect(re.placements).toEqual(["p2", "p3", "p1"]);
    expect(re.points).toEqual({ p2: 10, p3: 10, p1: 5 });
  });

  it("falls outside a round respawn the player; inputs freeze only in the countdown", () => {
    const h = harness(["p1", "p2"], { registry: buildRegistry([fastLbs]) });
    h.flow.playerFell("p1"); // lobby brawl
    expect(h.host.spawns.at(-1)!.id).toBe("p1");
    expect(h.host.players.get("p1")!.status).toBe("alive");
    h.flow.start();
    h.until("countdown");
    const n = h.host.spawns.length;
    h.flow.playerFell("p2");
    expect(h.host.spawns.length).toBe(n + 1);
    h.until("round");
    h.flow.playerFell("p2");
    expect(h.host.players.get("p2")!.status).toBe("ghost");
    expect(h.host.spawns.length).toBe(n + 1);
  });
});

describe("M-1 MatchFlow: joins and leaves", () => {
  it("mid-round joiners spectate and score nothing; leavers are dropped from placements", () => {
    const h = harness(["p1", "p2", "p3"], {
      registry: buildRegistry([() => createLastBlockStanding({ durationMs: 4_000, ringDelayMs: 1_000, ringEndMs: 3_000 })]),
    });
    h.flow.start();
    h.until("round");
    h.host.addPlayer("p4");
    h.flow.playerJoined("p4");
    expect(h.host.players.get("p4")!.status).toBe("spectating");
    h.host.removePlayer("p3");
    h.flow.playerLeft("p3");
    h.until("results");
    expect(h.flow.lastPlacements).toEqual(["p1", "p2"]);
    expect(h.flow.pointsOf("p4")).toBe(0);
    // Next round the joiner plays.
    h.until("countdown");
    expect(h.host.players.get("p4")!.status).toBe("alive");
  });

  it("joiners during the countdown play the round; everyone leaving resets to the lobby", () => {
    const h = harness(["p1"], { registry: buildRegistry([scripted("a", () => ["p2", "p1"])]) });
    h.flow.start();
    h.until("countdown");
    h.host.addPlayer("p2");
    h.flow.playerJoined("p2");
    h.until("results");
    expect(h.flow.lastRoundPoints).toEqual({ p2: 10, p1: 7 });
    h.host.removePlayer("p1");
    h.flow.playerLeft("p1");
    h.host.removePlayer("p2");
    h.flow.playerLeft("p2");
    expect(h.flow.phase).toBe("lobby");
    expect(h.flow.round).toBe(0);
  });

  it("is deterministic for a given seed", () => {
    const run = () => {
      const h = harness(["p1", "p2", "p3"], { registry: buildRegistry([() => createLastBlockStanding({ durationMs: 3_000, ringDelayMs: 500, ringEndMs: 2_500 })]) });
      h.flow.start();
      h.until("round");
      h.flow.playerFell("p2");
      h.until("matchEnd", 500_000);
      return JSON.stringify(h.log) + JSON.stringify(h.host.spawns);
    };
    expect(run()).toBe(run());
  });
});

describe("M-6 ModeContext.emitEvent", () => {
  it("comes out of drain() as a broadcast event in order; hazardWarning.impactAt is converted to epoch ms", () => {
    let sent = false;
    const mode = (): GameMode => ({
      id: "ev",
      name: "Ev",
      description: "",
      durationMs: 3_000,
      island: () => ({ ...makeSampleIsland(), id: "isle-ev" }),
      setup: () => {},
      onTick: (ctx) => {
        if (sent || ctx.elapsed < 1_000) return;
        sent = true;
        ctx.emitEvent!({ kind: "hazardWarning", id: 7, hazard: "meteor", pos: [1, 2, 3], radius: 2, impactAt: ctx.now + 2_000 });
        ctx.announce("after");
        ctx.emitEvent!({ kind: "hazardImpact", id: 7, hazard: "meteor", pos: [1, 2, 3], radius: 2 });
      },
      onPlayerFell: () => {},
      isFinished: () => false,
      getPlacements: () => [],
    });
    const h = harness(["p1"], { registry: buildRegistry([mode]), roundsPerMatch: 1 });
    h.flow.start();
    h.until("round");
    let epochAtEmit = 0;
    while (!sent) {
      h.tick(TICK_MS);
      epochAtEmit = h.now();
    }
    const evs = h.msgs("event").map((m) => m.event).filter((e) => e.kind !== "announce" || e.text === "after");
    expect(evs.map((e) => e.kind)).toEqual(["hazardWarning", "announce", "hazardImpact"]);
    const w = evs[0] as Extract<(typeof evs)[number], { kind: "hazardWarning" }>;
    expect(w.impactAt).toBe(Math.round(epochAtEmit + 2_000));
    expect(w).toMatchObject({ id: 7, hazard: "meteor", pos: [1, 2, 3], radius: 2 });
    h.until("results");
    expect(h.flow.context).toBeNull();
  });
});

describe("M-3/M-4/M-5 through MatchFlow", () => {
  it("Meteor Shower: warnings go out with epoch impactAt and the matching impact arrives at that time", () => {
    const h = harness(["p1", "p2"], { registry: buildRegistry([() => createMeteorShower({ durationMs: 15_000 })]), roundsPerMatch: 1 });
    h.flow.start();
    h.until("round");
    const impactSeenAt = new Map<number, number>();
    for (let t = 0; t < 14_000; t += TICK_MS) {
      const before = h.log.length;
      h.tick(TICK_MS);
      for (const o of h.log.slice(before))
        if (o.kind === "broadcast" && o.msg.t === "event" && o.msg.event.kind === "hazardImpact") impactSeenAt.set(o.msg.event.id, h.now());
    }
    const warnings = h.msgs("event").flatMap((m) => (m.event.kind === "hazardWarning" ? [m.event] : []));
    expect(warnings.length).toBeGreaterThan(3);
    for (const w of warnings) {
      const seen = impactSeenAt.get(w.id);
      if (seen === undefined) continue;
      expect(Math.abs(seen - w.impactAt)).toBeLessThanOrEqual(TICK_MS + 1);
    }
    expect(impactSeenAt.size).toBeGreaterThan(3);
  });

  it("King of the Hill: no eliminations, modeHud carries visuals.zone, placements by hill time", () => {
    const h = harness(["p1", "p2"], { registry: buildRegistry([() => createKingOfTheHill({ durationMs: 5_000 })]), roundsPerMatch: 1 });
    h.flow.start();
    h.until("round");
    const peak = h.host.players.get("p1")!;
    peak.pos = [14, 13, 14];
    h.flow.playerFell("p2");
    h.until("results");
    expect(h.host.players.get("p2")!.status).toBe("alive");
    expect(h.msgs("roundEnd")[0]!.placements).toEqual(["p1", "p2"]);
    const last = h.msgs("modeHud").at(-1)!.data as ModeHudData;
    expect(last.visuals?.zone?.center).toEqual([14, 13, 14]);
    expect(last.scoreLabel).toBe("Hill time");
  });

  it("Dig Down: a finisher wins and gets the 1st-place points", () => {
    const h = harness(["p1", "p2"], { registry: buildRegistry([() => createDigDown()]), roundsPerMatch: 1 });
    h.flow.start();
    h.until("round");
    const p = h.host.players.get("p2")!;
    p.pos = [12, 0.5, 12];
    h.tick(TICK_MS);
    p.pos = [12, -0.5, 12];
    h.until("results");
    expect(h.msgs("roundEnd")[0]).toMatchObject({ placements: ["p2", "p1"], points: { p2: 10, p1: 7 } });
    expect((h.msgs("modeHud").at(-1)!.data as ModeHudData).visuals?.goal).toEqual({ center: [12, -3, 12], radius: 3.5 });
  });
});

describe("Batch 2: mode powers and simEvent through MatchFlow", () => {
  type Seen = { ctx?: ModeContext; events: ModeSimEvent[] };
  function powered(seen: Seen): () => GameMode {
    return () => ({
      ...scripted("p", () => ["p1", "p2"], 1_000)(),
      setup: (ctx: ModeContext) => {
        seen.ctx = ctx;
        ctx.setCatchable?.([BlockType.TNT]);
        ctx.setInventory?.("p1", 12);
        ctx.giveBlock?.("p2", BlockType.TNT);
      },
      onSimEvent: (_ctx: ModeContext, ev: ModeSimEvent) => void seen.events.push(ev),
    });
  }
  function run(powers: boolean) {
    const host = new FakeMatchHost({ powers });
    host.loadIsland(lobbyIsland);
    host.addPlayer("p1");
    host.addPlayer("p2");
    const seen: Seen = { events: [] };
    const flow = new MatchFlow({ host, seed: 1, clock: () => 0, lobbyIsland, registry: buildRegistry([powered(seen)]), roundsPerMatch: 1 });
    const tickUntil = (phase: string) => {
      for (let i = 0; i < 10_000 && flow.phase !== phase; i++) flow.tick(TICK_MS);
      expect(flow.phase).toBe(phase);
    };
    flow.start();
    return { host, flow, seen, tickUntil };
  }
  const ev: ModeSimEvent = { kind: "punchHit", attackerId: "p1", victimId: "p2" };
  const POWERS = ["blast", "giveBlock", "clearHolding", "setInventory", "getInventory", "setCatchable"] as const;

  it("exposes exactly the host's powers; simEvent reaches the mode only during the round", () => {
    const { host, flow, seen, tickUntil } = run(true);
    flow.simEvent(ev); // voting: dropped
    tickUntil("countdown");
    const ctx = seen.ctx!;
    for (const k of POWERS) expect(typeof ctx[k]).toBe("function");
    expect(host.powers!.catchable).toEqual([BlockType.TNT]);
    expect(ctx.getInventory!("p1")).toBe(12);
    expect(host.players.get("p2")!.holding).toEqual({ kind: "block", blockType: BlockType.TNT });
    flow.simEvent(ev); // countdown: dropped
    tickUntil("round");
    ctx.blast!([1, 2, 3], 4, { byId: "p1" });
    expect(host.powers!.blasts).toEqual([{ pos: [1, 2, 3], radius: 4, opts: { byId: "p1" } }]);
    flow.simEvent(ev);
    expect(seen.events).toEqual([ev]);
    tickUntil("results");
    flow.simEvent(ev);
    expect(seen.events).toHaveLength(1);
  });

  it("round end resets catchable types, inventories and holdings; powers are dead after the round", () => {
    const { host, seen, tickUntil } = run(true);
    tickUntil("results");
    expect(host.powers!.catchable).toEqual([]);
    expect(host.powers!.getInventory("p1")).toBe(0);
    expect(host.powers!.getInventory("p2")).toBe(0);
    expect(host.players.get("p2")!.holding).toEqual({ kind: "none" });
    const n = host.powers!.calls.length;
    seen.ctx!.blast!([0, 0, 0], 3);
    seen.ctx!.giveBlock!("p1", BlockType.TNT);
    seen.ctx!.setCatchable!([BlockType.TNT]);
    expect(host.powers!.calls).toHaveLength(n);
  });

  it("aborting a round resets them too", () => {
    const { host, flow, tickUntil } = run(true);
    tickUntil("round");
    flow.abort();
    expect(host.powers!.catchable).toEqual([]);
    expect(host.powers!.getInventory("p1")).toBe(0);
  });

  it("a host without powers gives a ModeContext without them (modes degrade)", () => {
    const { seen, tickUntil } = run(false);
    tickUntil("round");
    for (const k of POWERS) expect(seen.ctx![k]).toBeUndefined();
    tickUntil("results");
  });

  it("each new mode plays a round through MatchFlow on the fake host", () => {
    for (const make of [() => createHotPotato({ durationMs: 8_000 }), () => createBridgeRush({ durationMs: 8_000 }), () => createBuilderPanic({ durationMs: 8_000 })]) {
      const h = harness(["p1", "p2", "p3"], { registry: buildRegistry([make]), roundsPerMatch: 1 });
      h.flow.start();
      h.until("results");
      expect(h.msgs("roundEnd")[0]!.placements.sort()).toEqual(["p1", "p2", "p3"]);
      expect(h.msgs("modeHud").length).toBeGreaterThan(0);
    }
  });
});
