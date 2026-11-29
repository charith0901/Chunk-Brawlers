/**
 * N-4 / N-5 integration: the server Match running real gameplay (Sim) and rounds (MatchFlow).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { FALL_Y, emptyInput, isWireSnapshot, unpackSnapshot, type ServerMsg, type ServerMsgOf, type WireSnapshot } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { initPhysics } from "@cb/gameplay";
import { VoxelWorld } from "@cb/world";
import { LBS_ID, bridgeRush, builderPanic, digDown, hotPotato, kingOfTheHill, lastBlockStanding, meteorShower } from "@cb/modes";
import type { GameModeFactory } from "@cb/shared";
import { Match } from "./Match.js";

beforeAll(() => initPhysics());

/** Pinned to one mode so tests don't depend on registry order or vote RNG (Modes request pin-test-registry). */
function setup(registry: Record<string, GameModeFactory> = { [LBS_ID]: lastBlockStanding }) {
  const inbox = new Map<string, ServerMsg[]>();
  const wire: WireSnapshot[] = [];
  const match = new Match({
    roomCode: "ABCD",
    island: makeSampleIsland(),
    world: new VoxelWorld(),
    seed: 5,
    flow: { voteDurationMs: 300, countdownMs: 300, resultsDurationMs: 300, matchEndDurationMs: 300, roundsPerMatch: 1, registry },
    sink: {
      send: (s, m) => {
        if (isWireSnapshot(m)) wire.push(m);
        (inbox.get(s) ?? inbox.set(s, []).get(s)!).push(isWireSnapshot(m) ? unpackSnapshot(m) : m);
      },
    },
  });
  const of = <T extends ServerMsg["t"]>(s: string, t: T) =>
    (inbox.get(s) ?? []).filter((m): m is ServerMsgOf<T> => m.t === t);
  const join = (s: string, name: string) => {
    match.connect(s);
    match.handleMessage(s, "join", { t: "join", name });
    return match.playerIdOf(s)!;
  };
  const steps = (n: number) => {
    for (let i = 0; i < n; i++) match.step();
  };
  return { match, of, join, steps, wire };
}

describe("Match running gameplay + MatchFlow", () => {
  it("plays a full one-round match: ready → vote → countdown → round → knockout → results → lobby", () => {
    const { match, of, join, steps } = setup();
    const a = join("a", "Alice");
    const b = join("b", "Bob");
    steps(15); // land

    match.handleMessage("a", "ready", { t: "ready", ready: true });
    match.handleMessage("b", "ready", { t: "ready", ready: true });
    // The pinned registry has one mode, so the room's pool has one mode: no vote, straight to countdown.
    expect(match.flow.phase).toBe("countdown");
    expect(of("a", "voteOptions")).toHaveLength(0);
    steps(2);
    expect(match.flow.phase).toBe("countdown");
    const start = of("b", "roundStart").at(-1)!;
    expect(start.modeName).toBeTruthy();
    expect(start.endsAt).toBeGreaterThan(Date.now() - 1000); // epoch ms on the wire
    expect(of("a", "worldInit").length).toBeGreaterThanOrEqual(2); // round island sent

    // Movement is frozen during the countdown even with inputs arriving.
    const before = match.sim.getState(a).pos.slice();
    for (let seq = 1; seq <= 5; seq++) match.handleMessage("a", "input", { t: "input", ...emptyInput(seq), move: [-1, 0] });
    steps(5);
    expect(Math.hypot(match.sim.getState(a).pos[0] - before[0]!, match.sim.getState(a).pos[2] - before[2]!)).toBeLessThan(0.05);

    steps(15);
    expect(match.flow.phase).toBe("round");

    // Bob falls into the cloud sea → knockout event, eliminated, Alice wins the round.
    match.sim.teleport(b, [12, FALL_Y - 5, 12]);
    steps(3);
    const ko = of("a", "event").map((e) => e.event).find((e) => e.kind === "knockout");
    expect(ko).toMatchObject({ kind: "knockout", victimId: b });
    expect(match.sim.getState(b).status).toBe("ghost");
    steps(2);
    const end = of("a", "roundEnd").at(-1)!;
    expect(end.placements).toEqual([a, b]);
    expect(end.points[a]!).toBeGreaterThan(end.points[b] ?? 0);

    steps(30); // results → matchEnd → lobby
    expect(of("a", "matchEnd").at(-1)!.standings[0]!.id).toBe(a);
    steps(30);
    expect(match.flow.phase).toBe("lobby");
    expect(match.sim.getState(b).status).toBe("alive");
  });

  it("falling outside a round respawns you (lobby brawl)", () => {
    const { match, of, join, steps } = setup();
    const a = join("a", "Alice");
    steps(10);
    match.sim.teleport(a, [12, FALL_Y - 5, 12]);
    steps(3);
    expect(of("a", "event").some((e) => e.event.kind === "knockout")).toBe(true);
    const s = match.sim.getState(a);
    expect(s.status).toBe("alive");
    expect(s.pos[1]).toBeGreaterThan(0);
  });

  it("punches reach the world and other players through the authoritative sim", () => {
    const { match, of, join, steps } = setup();
    const a = join("a", "Alice");
    const b = join("b", "Bob");
    // Face each other, 1 block apart, near the centre.
    match.sim.teleport(a, [10.5, 6, 12.5]);
    match.sim.teleport(b, [11.5, 6, 12.5]);
    steps(10);
    let seq = 0;
    for (let i = 0; i < 6; i++) {
      const punch = i % 2 === 0;
      match.handleMessage("a", "input", { t: "input", ...emptyInput(++seq), yaw: -Math.PI / 2, punch });
      steps(12); // wait out the punch cooldown
    }
    const hits = of("b", "event").filter((e) => e.event.kind === "punchHit");
    expect(hits.length).toBeGreaterThan(0);
    expect(match.sim.getState(b).knockback).toBeGreaterThan(0);
  });

  it("N-5: packed snapshots are small and carry no names", () => {
    const { join, steps, wire } = setup();
    for (let i = 0; i < 8; i++) join(`s${i}`, `Longname Player ${i}`);
    steps(30);
    const last = wire.at(-1)!;
    expect(last.p).toHaveLength(8);
    expect(JSON.stringify(last.p)).not.toContain("Longname");
    const perPlayer = JSON.stringify(last.p).length / 8;
    console.info(`[n-5] packed snapshot: ${perPlayer.toFixed(1)} JSON bytes/player`);
    expect(perPlayer).toBeLessThan(70); // was ~250 as JSON (~151 B msgpack) before N-5
    // One packed array shared by every client's snapshot in a tick.
    const sameTick = wire.filter((w) => w.tick === last.tick);
    expect(sameTick).toHaveLength(8);
    expect(new Set(sameTick.map((w) => w.p)).size).toBe(1);
  });

  describe("Phase 4 modes run on the real server Match", () => {
    const cases: Array<[string, GameModeFactory, (hud: Record<string, unknown>[], events: string[]) => void]> = [
      ["king-of-the-hill", kingOfTheHill, (hud) => expect(hud.some((d) => (d.visuals as { zone?: unknown } | undefined)?.zone)).toBe(true)],
      ["meteor-shower", meteorShower, (_hud, events) => {
        expect(events).toContain("hazardWarning");
        expect(events).toContain("hazardImpact");
      }],
      ["dig-down", digDown, (hud) => expect(hud.some((d) => (d.visuals as { goal?: unknown } | undefined)?.goal)).toBe(true)],
      ["hot-potato", hotPotato, (hud) => {
        expect(hud.some((d) => typeof d.fuseMs === "number" && typeof d.highlightId === "string")).toBe(true);
      }],
      ["bridge-rush", bridgeRush, (hud) => {
        const v = hud.map((d) => d.visuals as { teams?: unknown; flags?: unknown[] } | undefined).find((x) => x?.teams);
        expect(v?.flags?.length).toBe(2);
        expect(hud.some((d) => Array.isArray(d.teamScores))).toBe(true);
      }],
      ["builder-panic", builderPanic, (hud) => {
        expect(hud.some((d) => (d.visuals as { hazardLevel?: unknown } | undefined)?.hazardLevel)).toBe(true);
        expect(hud.some((d) => typeof d.inventory === "object")).toBe(true);
      }],
    ];
    for (const [id, factory, check] of cases) {
      it(`${id}: starts, sends its HUD/visuals and runs 12 s without errors`, () => {
        const { match, of, join, steps } = setup({ [id]: factory });
        join("a", "Alice");
        join("b", "Bob");
        match.handleMessage("a", "ready", { t: "ready", ready: true });
        match.handleMessage("b", "ready", { t: "ready", ready: true });
        steps(40); // vote (300 ms) + countdown (300 ms)
        expect(match.flow.phase).toBe("round");
        expect(of("a", "roundStart").at(-1)!.modeId).toBe(id);
        const theme = of("a", "worldInit").at(-1)!.island.theme;
        expect(theme).toBeTruthy();
        let seq = 0;
        for (let t = 0; t < 12 * 30; t++) {
          if (t % 3 === 0) match.handleMessage("a", "input", { t: "input", ...emptyInput(++seq), move: [0.3, -0.3], punch: t % 9 === 0, jump: t % 30 === 0 });
          match.step();
        }
        const hud = of("a", "modeHud").map((m) => m.data);
        expect(hud.length).toBeGreaterThan(0);
        expect(hud.every((d) => typeof d.status === "string" || d.status === undefined)).toBe(true);
        const events = of("a", "event").map((e) => e.event.kind);
        check(hud, events);
      });
    }
  });

  it("hot potato: the server really puts lit TNT in someone's hands", () => {
    const { match, join, steps } = setup({ "hot-potato": hotPotato });
    join("a", "Alice");
    join("b", "Bob");
    match.handleMessage("a", "ready", { t: "ready", ready: true });
    match.handleMessage("b", "ready", { t: "ready", ready: true });
    steps(40 + 5 * 30); // vote + countdown + ~5 s of round (first potato at 3 s)
    const holders = match.playerStates().filter((p) => p.holding.kind === "block" && p.holding.blockType === 4);
    expect(holders).toHaveLength(1);
  });

  it("builder panic: pressing place spends inventory and puts a block in the world", () => {
    const { match, of, join, steps } = setup({ "builder-panic": builderPanic });
    const a = join("a", "Alice");
    join("b", "Bob");
    match.handleMessage("a", "ready", { t: "ready", ready: true });
    match.handleMessage("b", "ready", { t: "ready", ready: true });
    steps(60); // into the round, landed
    const before = match.sim.getInventory(a);
    expect(before).toBeGreaterThan(0);
    const deltasBefore = of("a", "blockDelta").length;
    // Jump, then press place near the apex: pillar up.
    let seq = 1000;
    match.handleMessage("a", "input", { t: "input", ...emptyInput(++seq), jump: true });
    steps(1);
    match.handleMessage("a", "input", { t: "input", ...emptyInput(++seq) });
    steps(6);
    match.handleMessage("a", "input", { t: "input", ...emptyInput(++seq), place: true });
    steps(1);
    match.handleMessage("a", "input", { t: "input", ...emptyInput(++seq), place: false });
    steps(10);
    expect(match.sim.getInventory(a)).toBe(before - 1);
    const placed = of("a", "blockDelta").slice(deltasBefore).flatMap((d) => d.changes).filter((c) => c[3] !== 0);
    expect(placed.length).toBeGreaterThan(0);
  });

  it("room settings reach the flow: host picks, only the host's vote counts", () => {
    const { match, of, join } = setup({ "king-of-the-hill": kingOfTheHill, "dig-down": digDown });
    join("a", "Alice");
    join("b", "Bob");
    match.handleMessage("a", "roomSettings", { t: "roomSettings", settings: { selection: "host", rounds: 3, roundLength: "short" } });
    expect(of("b", "lobby").at(-1)!.settings).toMatchObject({ selection: "host", rounds: 3, roundLength: "short" });
    match.handleMessage("a", "start", { t: "start" }); // host starts without anyone ready
    expect(match.flow.phase).toBe("voting");
    const opts = of("b", "voteOptions").at(-1)!;
    expect(opts.hostPicks).toBe(true);
    expect(match.flow.totalRounds).toBe(3);
    match.handleMessage("b", "vote", { t: "vote", modeId: "dig-down" }); // guest: ignored
    match.step();
    expect(match.flow.phase).toBe("voting");
    match.handleMessage("a", "vote", { t: "vote", modeId: "king-of-the-hill" });
    match.step();
    expect(of("b", "roundStart").at(-1)!.modeId).toBe("king-of-the-hill");
    // Short rounds: King of the Hill's 150 s cap scaled by 0.6.
    const rs = of("b", "roundStart").at(-1)!;
    expect(Math.round((rs.endsAt - rs.startsAt) / 1000)).toBe(90);
  });
});

