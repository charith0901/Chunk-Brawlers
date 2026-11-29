/**
 * Architect integration test (Phase 1 wrap-up): Match running on the real @cb/world VoxelWorld.
 * Clients mirror the world using VoxelWorld.applyDeltas, exactly as client-app will.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { BlockType, CRUMBLE_MS, TICK_MS, createRng, decodeIslandRle, isWireSnapshot, unpackSnapshot, type ServerMsg, type ServerMsgOf } from "@cb/shared";
import { initPhysics } from "@cb/gameplay";
import { makeSampleIsland } from "@cb/shared/mocks";
import { VoxelWorld } from "@cb/world";
import { Match } from "./Match.js";
import { defaultRoomDeps } from "./BrawlRoom.js";

beforeAll(() => initPhysics());

describe("Match + VoxelWorld", () => {
  it("defaults to the real VoxelWorld", () => {
    expect(defaultRoomDeps().createWorld()).toBeInstanceOf(VoxelWorld);
  });

  it("an early client and a late joiner both mirror the server world exactly", () => {
    const inbox = new Map<string, ServerMsg[]>();
    const island = makeSampleIsland();
    const match = new Match({
      roomCode: "ABCD", island, world: new VoxelWorld(), seed: 3, now: () => 0,
      sink: { send: (s, m) => void (inbox.get(s) ?? inbox.set(s, []).get(s)!).push(isWireSnapshot(m) ? unpackSnapshot(m) : m) },
    });
    const of = <T extends ServerMsg["t"]>(s: string, t: T) =>
      (inbox.get(s) ?? []).filter((m): m is ServerMsgOf<T> => m.t === t);
    const join = (s: string) => { match.connect(s); match.handleMessage(s, "join", { t: "join", name: s }); };

    const mirror = (s: string) => {
      const init = of(s, "worldInit")[0]!;
      const w = new VoxelWorld();
      w.loadIsland(init.island);
      w.applyDeltas(init.deltas);
      for (const d of of(s, "blockDelta")) w.applyDeltas(d.changes);
      return w;
    };

    join("early");
    const rng = createRng(11);
    const [sx, sy, sz] = island.size;
    const blocks = decodeIslandRle(island);
    let welcome = of("early", "welcome")[0]!;
    expect(typeof welcome.serverTime).toBe("number");

    // Crack the island, including TNT chains, over ~3 s of ticks.
    for (let t = 0; t < 90; t++) {
      for (let k = 0; k < 20; k++) {
        const x = Math.floor(rng() * sx), y = Math.floor(rng() * sy), z = Math.floor(rng() * sz);
        if (blocks[x + z * sx + y * sx * sz] !== BlockType.Air) match.world.hit(x, y, z, 1, { kind: "mode" });
      }
      match.step();
      if (t === 45) join("late");
    }
    // Let every crumble and chain finish.
    for (let t = 0; t < Math.ceil((CRUMBLE_MS * 8) / TICK_MS); t++) match.step();
    match.flushBlockDeltas();

    const server = match.world.serialize();
    for (const who of ["early", "late"]) {
      const w = mirror(who);
      expect(w.serialize().rle, `${who} blocks`).toEqual(server.rle);
      for (const key of match.world.chunkKeys()) {
        const [cx, cy, cz] = key.split(",").map(Number) as [number, number, number];
        expect(w.getChunkStages(cx, cy, cz), `${who} stages ${key}`).toEqual(match.world.getChunkStages(cx, cy, cz));
      }
    }
    expect(of("early", "blockDelta").length).toBeGreaterThan(0);
    expect(of("early", "snapshot").at(-1)!.serverTime).toBeTypeOf("number");
    welcome = of("late", "welcome")[0]!;
    expect(welcome.roomCode).toBe("ABCD");
    match.dispose();
  });
});
