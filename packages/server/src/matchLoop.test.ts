/**
 * N-4 / N-5 integration: the server Match running real gameplay (Sim) and rounds (MatchFlow).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { FALL_Y, emptyInput, isWireSnapshot, unpackSnapshot, type ServerMsg, type ServerMsgOf, type WireSnapshot } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { initPhysics } from "@cb/gameplay";
import { VoxelWorld } from "@cb/world";
import { Match } from "./Match.js";

beforeAll(() => initPhysics());

function setup() {
  const inbox = new Map<string, ServerMsg[]>();
  const wire: WireSnapshot[] = [];
  const match = new Match({
    roomCode: "ABCD",
    island: makeSampleIsland(),
    world: new VoxelWorld(),
    seed: 5,
    flow: { voteDurationMs: 300, countdownMs: 300, resultsDurationMs: 300, matchEndDurationMs: 300, roundsPerMatch: 1 },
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
    expect(match.flow.phase).toBe("voting");
    const opts = of("a", "voteOptions").at(-1)!;
    match.handleMessage("a", "vote", { t: "vote", modeId: opts.modeIds[0]! });
    match.handleMessage("b", "vote", { t: "vote", modeId: opts.modeIds[0]! });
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
});
