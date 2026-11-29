/**
 * Socket-level tests: a real Colyseus server on a random free port, real @colyseus/sdk clients.
 * One server for the whole file; every test leaves its clients in afterEach.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { matchMaker } from "@colyseus/core";
import { BlockType, CRUMBLE_MS, SNAPSHOT_RATE,
  TICK_RATE, emptyInput } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import type { BrawlRoom } from "./BrawlRoom.js";
import { isValidRoomCode } from "./roomCode.js";
import { startBrawlServer, type BrawlServer } from "./server.js";
import { StubWorld } from "./testing/StubWorld.js";
import { TestClient, waitFor } from "./testing/netClient.js";
import { diffWorlds, mirrorFromWorldInit } from "./testing/worldCompare.js";

let srv: BrawlServer;
let endpoint: string;
let worldsCreated = 0;
const clients: TestClient[] = [];

async function host(name = "Host"): Promise<TestClient> {
  const c = await TestClient.create(endpoint);
  clients.push(c);
  await c.joinGame(name);
  return c;
}

async function guest(code: string, name = "Guest"): Promise<TestClient> {
  const c = await TestClient.join(endpoint, code);
  clients.push(c);
  await c.joinGame(name);
  return c;
}

function serverRoom(c: TestClient): BrawlRoom {
  return matchMaker.getLocalRoomById(c.room.roomId) as unknown as BrawlRoom;
}

beforeAll(async () => {
  srv = await startBrawlServer({
    port: 0,
    host: "127.0.0.1",
    codeSeed: 1234,
    // Injected world factory: the real VoxelWorld drops in here.
    createWorld: () => (worldsCreated++, new StubWorld()),
  });
  endpoint = `ws://127.0.0.1:${srv.port}`;
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.leave()));
});

afterAll(async () => {
  await srv?.close();
});

describe("BrawlRoom over sockets", () => {
  it("listens on a random port and uses the injected world factory", async () => {
    expect(srv.port).toBeGreaterThan(0);
    const before = worldsCreated;
    await host();
    expect(worldsCreated).toBe(before + 1);
  });

  it("same-code joins share a room; different hosts get different codes", async () => {
    const a = await host("A");
    const code = a.of("welcome")[0]!.roomCode;
    expect(isValidRoomCode(code)).toBe(true);

    const b = await guest(code, "B");
    const c = await guest(code, "C");
    expect(b.room.roomId).toBe(a.room.roomId);
    expect(c.room.roomId).toBe(a.room.roomId);
    expect(b.of("welcome")[0]!.roomCode).toBe(code);

    const lobby = await a.waitFor(() => a.of("lobby").find((l) => l.players.length === 3));
    expect(lobby.players.map((p) => p.name)).toEqual(["A", "B", "C"]);
    expect(lobby.hostId).toBe(a.of("welcome")[0]!.playerId);

    const other = await host("Other");
    expect(other.room.roomId).not.toBe(a.room.roomId);
    expect(other.of("welcome")[0]!.roomCode).not.toBe(code);

    // Wrong code: no such room. Codeless join into an existing room: rejected.
    await expect(TestClient.join(endpoint, "ZZZZ")).rejects.toThrow();
    const sdk = await import("@colyseus/sdk");
    await expect(new sdk.Client(endpoint).join("brawl", {})).rejects.toThrow();
  });

  it("sends welcome → worldInit → lobby on join, and lobby + host handover on leave", async () => {
    const a = await host("A");
    const b = await guest(a.of("welcome")[0]!.roomCode, "B");
    await b.waitFor(() => b.received.length >= 3);
    expect(b.types().slice(0, 3)).toEqual(["welcome", "worldInit", "lobby"]);
    expect(a.types().slice(0, 3)).toEqual(["welcome", "worldInit", "lobby"]);
    const init = b.of("worldInit")[0]!;
    expect(init.islandId).toBe("sample");
    expect(init.island.rle).toEqual(makeSampleIsland().rle);

    const bId = b.of("welcome")[0]!.playerId;
    await a.leave();
    const lobby = await b.waitFor(() => b.of("lobby").find((l) => l.players.length === 1));
    expect(lobby.hostId).toBe(bId);
  });

  it("drops malformed messages without crashing or disconnecting", async () => {
    const a = await host("A");
    const room = serverRoom(a);
    const before = room.match.stats.droppedInvalid;
    const junk: Array<[string, unknown]> = [
      ["input", { t: "input", seq: "x" }],
      ["input", { t: "input", ...emptyInput(1), move: [9, 9] }],
      ["input", null],
      ["input", 42],
      ["input", [1, 2, 3]],
      ["ready", { t: "ready", ready: "yes" }],
      ["join", { t: "join", name: "" }],
      ["teleport", { t: "teleport", to: [0, 1e9, 0] }],
      ["vote", { t: "input", ...emptyInput(2) }],
    ];
    for (const [t, m] of junk) a.sendRaw(t, m);
    // A valid message after the junk still works.
    a.send({ t: "ready", ready: true });
    await a.waitFor(() => a.of("lobby").some((l) => l.players[0]?.ready));
    expect(room.match.stats.droppedInvalid - before).toBe(junk.length);
    expect(a.room.connection.isOpen).toBe(true);
    const snaps = a.of("snapshot").length;
    await a.waitFor(() => a.of("snapshot").length > snaps + 2);
  });

  it(`snapshot rate is ${SNAPSHOT_RATE} per ${TICK_RATE} ticks (wall clock within -40%/+25%) over 2 s, with per-client ackSeq`, async () => {
    const a = await host("A");
    const b = await guest(a.of("welcome")[0]!.roomCode, "B");
    await a.waitFor(() => a.of("snapshot").length > 0);

    // A streams inputs at ~30 Hz; B sends none.
    let seq = 0;
    const timer = setInterval(() => a.send({ t: "input", ...emptyInput(++seq), move: [-1, 0] }), 1000 / 30); // toward the centre
    try {
      const start = performance.now();
      const from = a.received.length;
      await new Promise((r) => setTimeout(r, 2000));
      const end = performance.now();
      const n = a.received.slice(from).filter((r) => r.msg.t === "snapshot" && r.at <= end).length;
      const hz = n / ((end - start) / 1000);
      console.info(`[netcode] measured snapshot rate: ${hz.toFixed(2)} Hz (${n} in ${(end - start).toFixed(0)} ms)`);
      // Exact, load-independent check: snapshots per server tick (20 per 30 ticks).
      const window = a.received.slice(from).filter((r) => r.msg.t === "snapshot").map((r) => (r.msg as { tick: number }).tick);
      const ticks = window.at(-1)! - window[0]!;
      const perTick = (window.length - 1) / ticks;
      expect(perTick).toBeCloseTo(SNAPSHOT_RATE / TICK_RATE, 1);
      // Wall-clock rate: loose bound, because the whole suite shares the CPU (was flaky at ±10%).
      expect(hz).toBeGreaterThanOrEqual(SNAPSHOT_RATE * 0.6);
      expect(hz).toBeLessThanOrEqual(SNAPSHOT_RATE * 1.25);
    } finally {
      clearInterval(timer);
    }

    const lastA = a.of("snapshot").at(-1)!;
    expect(lastA.ackSeq).toBeGreaterThan(30);
    expect(lastA.ackSeq).toBeLessThanOrEqual(seq);
    expect(b.of("snapshot").at(-1)!.ackSeq).toBe(-1);
    const aId = a.of("welcome")[0]!.playerId;
    const moved = lastA.players.find((p) => p.id === aId)!;
    expect(moved.pos[0]).toBeLessThan(makeSampleIsland().spawns[0]![0] - 5);
  });

  it("a late joiner's worldInit matches the server world and the early client's mirror", async () => {
    const a = await host("A");
    const room = serverRoom(a);
    const island = makeSampleIsland();
    const mirrorA = mirrorFromWorldInit(a.of("worldInit")[0]!);
    let applied = 0;
    const syncA = () => {
      const ds = a.of("blockDelta");
      for (; applied < ds.length; applied++) mirrorA.applyDeltas(ds[applied]!.changes);
    };

    // Damage the world on the server: cracks, crumbles and a TNT chain.
    const w = room.match.world;
    w.hit(10, 5, 10, 1, { kind: "mode" });
    w.hit(14, 5, 14, 2, { kind: "mode" });
    w.hit(8, 4, 8, 1, { kind: "mode" });
    w.setBlock(3, 7, 3, BlockType.Glass);
    // Wait until the TNT has gone off (Air at its position on A's mirror).
    await a.waitFor(() => (syncA(), mirrorA.getBlock(8, 4, 8) === BlockType.Air && mirrorA.getBlock(14, 5, 14) === BlockType.Air));
    // Then until the blast's crumbles have settled (no blockDelta for > CRUMBLE_MS).
    await a.waitFor(() => {
      const last = a.received.filter((r) => r.msg.t === "blockDelta").at(-1);
      return last !== undefined && performance.now() - last.at > CRUMBLE_MS + 150;
    }, 5000);
    // Leave something mid-lifecycle for the late joiner: a fresh crack.
    w.hit(15, 5, 13, 1, { kind: "mode" });

    const b = await guest(a.of("welcome")[0]!.roomCode, "Late");
    const init = b.of("worldInit")[0]!;
    expect(init.deltas.length).toBeGreaterThan(5);
    const mirrorB = mirrorFromWorldInit(init);
    await new Promise((r) => setTimeout(r, 150)); // let any in-flight blockDelta land
    syncA();
    for (const m of b.of("blockDelta")) mirrorB.applyDeltas(m.changes);

    expect(diffWorlds(island, w, mirrorB)).toEqual([]);
    expect(diffWorlds(island, w, mirrorA)).toEqual([]);
    expect(diffWorlds(island, mirrorA, mirrorB)).toEqual([]);
  });
});

describe("room customization (N-6)", () => {
  const codeOf = (c: TestClient) => c.of("welcome")[0]!.roomCode;
  const idOf = (c: TestClient) => c.of("welcome")[0]!.playerId;
  /** Wait until the server has counted `n` more unauthorized drops than `before`. */
  const waitDropped = (c: TestClient, before: number, n = 1) =>
    waitFor(() => serverRoom(c).match.stats.droppedUnauthorized >= before + n);

  it("every lobby carries settings; a non-host's roomSettings is ignored and counted", async () => {
    const a = await host("A");
    const b = await guest(codeOf(a), "B");
    const lobby = await b.waitFor(() => b.of("lobby").find((l) => l.players.length === 2));
    expect(lobby.settings).toMatchObject({ rounds: 5, roundLength: "normal", selection: "vote", maxPlayers: 8, locked: false, hostCanStart: true });
    const room = serverRoom(a);
    const before = room.match.stats.droppedUnauthorized;
    const lobbies = a.of("lobby").length;
    b.send({ t: "roomSettings", settings: { rounds: 3, locked: true } });
    await waitDropped(a, before);
    expect(room.match.settings.rounds).toBe(5);
    expect(room.match.settings.locked).toBe(false);
    expect(a.of("lobby").length).toBe(lobbies);
  });

  it("the host's change is sanitized and broadcast to everyone", async () => {
    const a = await host("A");
    const b = await guest(codeOf(a), "B");
    const pool = serverRoom(a).match.settings.modePool;
    expect(pool.length).toBeGreaterThan(1);
    a.sendRaw("roomSettings", {
      t: "roomSettings",
      settings: { rounds: 3, roundLength: "short", maxPlayers: 99, modePool: ["nope", pool[1]], selection: "host", locked: "yes" },
    });
    for (const c of [a, b]) {
      const l = await c.waitFor(() => c.of("lobby").find((m) => m.settings?.rounds === 3));
      expect(l.settings).toMatchObject({ rounds: 3, roundLength: "short", maxPlayers: 16, modePool: [pool[1]], selection: "host", locked: false });
    }
    // maxPlayers can't drop below the players already in the room.
    a.send({ t: "roomSettings", settings: { maxPlayers: 1 } });
    const l = await a.waitFor(() => a.of("lobby").find((m) => m.settings?.maxPlayers === 2));
    expect(l.settings?.maxPlayers).toBe(2);
  });

  it(`joining a locked room fails with "Room is locked"`, async () => {
    const a = await host("A");
    a.send({ t: "roomSettings", settings: { locked: true } });
    await a.waitFor(() => a.of("lobby").find((l) => l.settings?.locked));
    const err = await TestClient.join(endpoint, codeOf(a)).then(
      () => null,
      (e: unknown) => e as { code?: number; message: string },
    );
    expect(err).not.toBeNull();
    expect(err!.message).toBe("Room is locked");
    expect(err!.code).toBe(525); // ErrorCode.AUTH_FAILED
    expect(serverRoom(a).match.sessionCount).toBe(1);
  });

  it(`joining a full room (maxPlayers 2, 2 players) fails with "Room is full"`, async () => {
    const a = await host("A");
    await guest(codeOf(a), "B");
    a.send({ t: "roomSettings", settings: { maxPlayers: 2 } });
    await a.waitFor(() => a.of("lobby").find((l) => l.settings?.maxPlayers === 2));
    await expect(TestClient.join(endpoint, codeOf(a))).rejects.toThrow("Room is full");
    // Raise it and a third player gets in.
    a.send({ t: "roomSettings", settings: { maxPlayers: 3 } });
    await a.waitFor(() => a.of("lobby").find((l) => l.settings?.maxPlayers === 3));
    await guest(codeOf(a), "C");
    expect(serverRoom(a).match.playerCount).toBe(3);
  });

  it("kick: the target gets the announce and is disconnected; the others see the lobby without them", async () => {
    const a = await host("A");
    const b = await guest(codeOf(a), "B");
    const c = await guest(codeOf(a), "C");
    await a.waitFor(() => a.of("lobby").find((l) => l.players.length === 3));
    const room = serverRoom(a);

    // Non-hosts can't kick; the host can't kick themself.
    const before = room.match.stats.droppedUnauthorized;
    c.send({ t: "kick", playerId: idOf(b) });
    await waitDropped(a, before);
    const invalid = room.match.stats.droppedInvalid;
    a.send({ t: "kick", playerId: idOf(a) });
    await waitFor(() => room.match.stats.droppedInvalid > invalid);
    expect(room.match.playerCount).toBe(3);

    let closeCode: number | undefined;
    b.room.onLeave((code: number) => {
      closeCode = code;
    });
    const seen = [a.of("lobby").length, c.of("lobby").length];
    a.send({ t: "kick", playerId: idOf(b) });
    await b.waitFor(() => closeCode !== undefined);
    expect(closeCode).toBe(4000); // CloseCode.CONSENTED: the SDK does not try to reconnect
    expect(b.of("event").some((e) => e.event.kind === "announce" && e.event.text === "You were kicked by the host")).toBe(true);
    for (const [i, o] of [a, c].entries()) {
      const l = await o.waitFor(() => o.of("lobby").slice(seen[i]).find((m) => m.players.length === 2));
      expect(l.players.map((p) => p.name)).toEqual(["A", "C"]);
    }
    expect(room.match.playerCount).toBe(2);
  });

  it("host start begins voting without everyone ready; refused when hostCanStart is off", async () => {
    const a = await host("A");
    const b = await guest(codeOf(a), "B");
    const room = serverRoom(a);

    a.send({ t: "roomSettings", settings: { hostCanStart: false } });
    await a.waitFor(() => a.of("lobby").find((l) => l.settings?.hostCanStart === false));
    const before = room.match.stats.droppedUnauthorized;
    a.send({ t: "start" });
    await waitDropped(a, before);
    expect(room.match.flow.phase).toBe("lobby");

    a.send({ t: "roomSettings", settings: { hostCanStart: true } });
    await a.waitFor(() => a.of("lobby").find((l) => l.settings?.hostCanStart === true));
    b.send({ t: "start" }); // not the host
    await waitDropped(a, before, 2);
    expect(room.match.flow.phase).toBe("lobby");

    a.send({ t: "start" }); // nobody is ready
    await b.waitFor(() => b.of("voteOptions")[0]);
    await b.waitFor(() => b.of("lobby").find((l) => l.phase === "voting"));
    expect(room.match.flow.phase).toBe("voting");

    // Settings are lobby-only.
    a.send({ t: "roomSettings", settings: { rounds: 1 } });
    await waitDropped(a, before, 3);
    expect(room.match.settings.rounds).toBe(5);
  });

  it("profile changes show up in lobby; invalid skins are ignored (and replaced on join)", async () => {
    const a = await host("A");
    const c = await TestClient.join(endpoint, codeOf(a));
    clients.push(c);
    c.send({ t: "join", name: "B", skin: "99:jetpack" });
    await c.waitFor(() => c.of("welcome")[0]);
    const lobby = await a.waitFor(() => a.of("lobby").find((l) => l.players.length === 2));
    expect(lobby.players[1]!.skin).toBe("2:none"); // formatSkin(playerNum 2)

    c.send({ t: "profile", name: "  Bobby  ", skin: "3:crown" });
    const l1 = await a.waitFor(() => a.of("lobby").find((l) => l.players[1]?.name === "Bobby"));
    expect(l1.players[1]!.skin).toBe("3:crown");

    const n = a.of("lobby").length;
    c.send({ t: "profile", skin: "42:crown" });
    await a.waitFor(() => a.of("lobby").length > n);
    expect(a.of("lobby").at(-1)!.players[1]).toMatchObject({ name: "Bobby", skin: "3:crown" });
  });
});

describe("cleanup", () => {
  it("rooms dispose once everyone leaves", async () => {
    const a = await host("A");
    const id = a.room.roomId;
    await a.leave();
    await waitFor(() => !matchMaker.getLocalRoomById(id), 3000);
  });
});
