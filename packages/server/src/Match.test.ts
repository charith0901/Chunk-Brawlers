import { beforeAll, describe, expect, it, vi } from "vitest";
import { BlockType, CRUMBLE_MS, ROUND_LENGTH_SCALE, TICK_MS, TICK_RATE, emptyInput, isWireSnapshot, unpackSnapshot, type ServerMsg, type ServerMsgOf } from "@cb/shared";
import { initPhysics } from "@cb/gameplay";
import { makeSampleIsland } from "@cb/shared/mocks";
import { INPUT_RATE_LIMIT, JOIN_ERRORS, Match, type FlowSettings } from "./Match.js";
import { StubWorld } from "./testing/StubWorld.js";
import { diffWorlds, mirrorFromWorldInit } from "./testing/worldCompare.js";

function setup() {
  const inbox = new Map<string, ServerMsg[]>();
  let clock = 0;
  const island = makeSampleIsland();
  const match = new Match({
    roomCode: "ABCD",
    island,
    world: new StubWorld(),
    seed: 7,
    now: () => clock,
    sink: { send: (s, m) => void (inbox.get(s) ?? inbox.set(s, []).get(s)!).push(isWireSnapshot(m) ? unpackSnapshot(m) : m) },
  });
  const msgs = (s: string) => inbox.get(s) ?? [];
  const ofType = <T extends ServerMsg["t"]>(s: string, t: T) =>
    msgs(s).filter((m): m is ServerMsgOf<T> => m.t === t);
  const join = (s: string, name = s) => {
    match.connect(s);
    match.handleMessage(s, "join", { t: "join", name });
  };
  const input = (s: string, seq: number, move: [number, number] = [1, 0]) =>
    match.handleMessage(s, "input", { t: "input", ...emptyInput(seq), move });
  return { match, island, inbox, msgs, ofType, join, input, advance: (ms: number) => (clock += ms) };
}

beforeAll(() => initPhysics());

describe("Match (pure)", () => {
  it("join sends welcome, worldInit, then lobby; others get lobby", () => {
    const { match, msgs, ofType, join } = setup();
    join("a", "Alice");
    join("b", "Bob");
    expect(msgs("b").map((m) => m.t)).toEqual(["welcome", "worldInit", "lobby"]);
    expect(msgs("a").map((m) => m.t)).toEqual(["welcome", "worldInit", "lobby", "lobby"]);
    const welcome = ofType("b", "welcome")[0]!;
    expect(welcome).toMatchObject({ playerId: "p2", roomCode: "ABCD" });
    const lobby = ofType("a", "lobby").at(-1)!;
    expect(lobby.players.map((p) => p.name)).toEqual(["Alice", "Bob"]);
    expect(lobby.hostId).toBe("p1");
    expect(match.playerCount).toBe(2);
  });

  it("hands host to the next player on leave", () => {
    const { match, ofType, join } = setup();
    join("a");
    join("b");
    join("c");
    match.disconnect("a");
    expect(ofType("b", "lobby").at(-1)).toMatchObject({ hostId: "p2" });
    match.disconnect("b");
    expect(ofType("c", "lobby").at(-1)).toMatchObject({ hostId: "p3", players: [{ id: "p3" }] });
    match.disconnect("c");
    expect(match.hostId).toBe("");
  });

  it("drops and counts malformed messages without throwing", () => {
    const { match, msgs, join } = setup();
    match.connect("x");
    match.handleMessage("x", "input", { t: "input", ...emptyInput(1) }); // not joined yet
    join("a");
    const before = msgs("a").length;
    const bad: Array<[string | number, unknown]> = [
      ["input", null],
      ["input", "hello"],
      ["input", { t: "input", seq: 1 }],
      ["input", { t: "input", ...emptyInput(1), move: [5, 5] }],
      ["input", { t: "input", ...emptyInput(1), yaw: NaN }],
      ["ready", { t: "input", ...emptyInput(1) }], // type/tag mismatch
      ["hax", { t: "hax" }],
      [7, { t: "ready", ready: true }],
      ["join", { t: "join", name: "   " }],
      ["join", { t: "join", name: "a".repeat(100) }],
    ];
    for (const [t, m] of bad) expect(() => match.handleMessage("a", t, m)).not.toThrow();
    match.handleMessage("nobody", "ready", { t: "ready", ready: true });
    expect(match.stats.droppedInvalid).toBe(bad.length + 2);
    expect(msgs("a").length).toBe(before);
    match.handleMessage("a", "join", { t: "join", name: "again" }); // duplicate join ignored
    expect(match.playerCount).toBe(1);
  });

  it("ready updates the lobby; when everyone is ready the match starts with a vote", () => {
    const { match, ofType, join } = setup();
    join("a");
    join("b");
    match.handleMessage("a", "ready", { t: "ready", ready: true });
    expect(ofType("b", "lobby").at(-1)!.players.map((p) => p.ready)).toEqual([true, false]);
    expect(match.flow.phase).toBe("lobby");
    match.handleMessage("b", "ready", { t: "ready", ready: true });
    expect(match.flow.phase).toBe("voting");
    const opts = ofType("a", "voteOptions").at(-1)!;
    expect(opts.modes?.[0]?.name).toBeTruthy();
    expect(ofType("a", "lobby").at(-1)).toMatchObject({ phase: "voting", round: 1 });
    expect(ofType("a", "lobby").at(-1)!.players.every((p) => !p.ready)).toBe(true);
  });

  it("runs fixed steps from accumulated time and sends 20 snapshots per 30 ticks", () => {
    const { match, ofType, join } = setup();
    join("a");
    for (let i = 0; i < 100; i++) match.update(10); // 1000 ms in uneven chunks
    expect(match.tick).toBe(Math.floor(1000 / TICK_MS));
    for (let i = match.tick; i < 3 * TICK_RATE; i++) match.step();
    expect(ofType("a", "snapshot")).toHaveLength(60);
    // Long stall: capped, no spiral.
    const t = match.tick;
    match.update(10_000);
    expect(match.tick - t).toBeLessThanOrEqual(5);
  });

  it("gameplay movement consumes one input per tick and acks its seq", () => {
    const { match, ofType, join, input } = setup();
    join("a");
    join("b");
    for (let i = 0; i < 10; i++) match.step(); // land on the island
    const start = match.playerStates()[0]!.pos[0];
    for (let seq = 1; seq <= 6; seq++) input("a", seq, [-1, 0]); // toward the island centre
    input("a", 3); // stale
    expect(match.stats.droppedStale).toBe(1);
    for (let i = 0; i < 6; i++) match.step();
    const a = match.playerStates()[0]!;
    expect(a.pos[0]).toBeLessThan(start - 0.2);
    expect(a.status).toBe("alive");
    for (let i = 0; i < 3; i++) match.step(); // make sure a snapshot went out after the last input
    expect(ofType("a", "snapshot").at(-1)!.ackSeq).toBe(6);
    expect(ofType("b", "snapshot").at(-1)!.ackSeq).toBe(-1);
  });

  it("rate-limits input to ~2x INPUT_RATE", () => {
    const { match, join, input, advance } = setup();
    join("a");
    let seq = 0;
    // Flood 300 inputs over 1 s (300 Hz): roughly burst + 2×INPUT_RATE get through.
    for (let i = 0; i < 300; i++) {
      advance(1000 / 300);
      input("a", ++seq);
      if (i % 4 === 0) match.step(); // keep the queue from overflowing
    }
    const accepted = 300 - match.stats.droppedRateLimited;
    expect(accepted).toBeGreaterThanOrEqual(INPUT_RATE_LIMIT);
    expect(accepted).toBeLessThanOrEqual(INPUT_RATE_LIMIT + 31);
  });

  it("broadcasts blockDelta only on ticks with changes", () => {
    const { match, ofType, join } = setup();
    join("a");
    match.step();
    expect(ofType("a", "blockDelta")).toHaveLength(0);
    match.world.hit(12, 5, 8, 2, { kind: "mode" }); // dirt → Crumbling
    match.step();
    expect(ofType("a", "blockDelta")).toHaveLength(1);
    for (let i = 0; i < 5; i++) match.step();
    expect(ofType("a", "blockDelta")).toHaveLength(1);
    for (let i = 0; i < Math.ceil(CRUMBLE_MS / TICK_MS); i++) match.step();
    const deltas = ofType("a", "blockDelta");
    expect(deltas).toHaveLength(2);
    expect(deltas[1]!.changes).toContainEqual([12, 5, 8, BlockType.Air, 0]);
  });

  it("a late joiner's worldInit reproduces the current world exactly", () => {
    const { match, island, ofType, join } = setup();
    join("a");
    const mirrorA = mirrorFromWorldInit(ofType("a", "worldInit")[0]!);
    // Cracks, crumbles and a TNT chain.
    match.world.hit(10, 5, 10, 1, { kind: "mode" });
    match.world.hit(14, 5, 14, 2, { kind: "mode" });
    match.world.hit(8, 4, 8, 1, { kind: "mode" });
    match.world.setBlock(0, 7, 0, BlockType.Stone);
    for (let i = 0; i < 40; i++) match.step();
    match.world.hit(15, 5, 9, 1, { kind: "mode" }); // pending, not yet flushed
    for (const m of ofType("a", "blockDelta")) mirrorA.applyDeltas(m.changes);

    join("late");
    const init = ofType("late", "worldInit")[0]!;
    expect(init.deltas.length).toBeGreaterThan(5);
    const mirrorLate = mirrorFromWorldInit(init);
    expect(diffWorlds(island, match.world, mirrorLate)).toEqual([]);
    match.step();
    for (const m of ofType("a", "blockDelta").slice(-1)) mirrorA.applyDeltas(m.changes);
    expect(diffWorlds(island, match.world, mirrorA)).toEqual([]);
  });
});

describe("Match room settings (N-6, pure)", () => {
  it("applyFlowSettings calls flow.configure when present: on host changes and before start", () => {
    const { match, join } = setup();
    join("a");
    join("b");
    // Without configure (older MatchFlow) it is a no-op.
    const flow = match.flow as unknown as { configure?: (s: FlowSettings) => void };
    if (flow.configure === undefined) expect(match.applyFlowSettings()).toBe(false);
    // Inject a fake.
    const configure = vi.fn<(s: FlowSettings) => void>();
    flow.configure = configure;
    expect(match.applyFlowSettings()).toBe(true);
    expect(configure).toHaveBeenLastCalledWith({ roundsPerMatch: 5, modePool: match.settings.modePool, selection: "vote", timeScale: 1 });

    const pool = match.settings.modePool;
    match.handleMessage("a", "roomSettings", { t: "roomSettings", settings: { rounds: 3, roundLength: "long", selection: "random", modePool: [pool[0]] } });
    expect(configure).toHaveBeenLastCalledWith({ roundsPerMatch: 3, modePool: [pool[0]], selection: "random", timeScale: ROUND_LENGTH_SCALE.long });

    configure.mockClear();
    match.handleMessage("b", "roomSettings", { t: "roomSettings", settings: { rounds: 1 } }); // not the host
    expect(configure).not.toHaveBeenCalled();
    expect(match.stats.droppedUnauthorized).toBe(1);

    match.handleMessage("a", "start", { t: "start" });
    expect(configure).toHaveBeenCalledTimes(1);
    expect(match.flow.phase).toBe("voting");
  });

  it("initial settings: overrides in MatchOptions, rounds seeded from flow.roundsPerMatch, lobby carries them", () => {
    const inbox: ServerMsg[] = [];
    const match = new Match({
      roomCode: "ABCD",
      island: makeSampleIsland(),
      world: new StubWorld(),
      flow: { roundsPerMatch: 3 },
      settings: { maxPlayers: 4, locked: true },
      sink: { send: (_s, m) => void (isWireSnapshot(m) || inbox.push(m)) },
    });
    expect(match.settings).toMatchObject({ rounds: 3, maxPlayers: 4, locked: true });
    expect(match.canAdmit()).toEqual({ ok: true }); // the creator always gets in
    match.connect("a");
    match.handleMessage("a", "join", { t: "join", name: "A" });
    expect(match.canAdmit()).toMatchObject({ ok: false, message: JOIN_ERRORS.locked });
    const lobby = inbox.filter((m): m is ServerMsgOf<"lobby"> => m.t === "lobby").at(-1)!;
    expect(lobby.settings).toMatchObject({ rounds: 3, maxPlayers: 4, locked: true });
  });

  it("kick without a transport kick disconnects directly; profile is refused mid-round", () => {
    const { match, ofType, join } = setup();
    join("a");
    join("b");
    match.handleMessage("a", "kick", { t: "kick", playerId: "p2" });
    expect(ofType("b", "event").at(-1)!.event).toEqual({ kind: "announce", text: "You were kicked by the host" });
    expect(match.playerCount).toBe(1);
    expect(ofType("a", "lobby").at(-1)!.players.map((p) => p.id)).toEqual(["p1"]);

    match.handleMessage("a", "profile", { t: "profile", name: " Ace ", skin: "4:halo" });
    expect(ofType("a", "lobby").at(-1)!.players[0]).toMatchObject({ name: "Ace", skin: "4:halo" });
    // Pretend a round is running.
    Object.defineProperty(match.flow, "phase", { get: () => "round", configurable: true });
    match.handleMessage("a", "profile", { t: "profile", name: "Nope" });
    expect(match.playerStates()[0]!.name).toBe("Ace");
    expect(match.stats.droppedUnauthorized).toBe(1);
  });
});
