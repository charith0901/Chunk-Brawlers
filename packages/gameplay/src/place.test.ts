/** G-6: block placing from a per-player inventory. */
import { beforeAll, describe, expect, it } from "vitest";
import { BlockType, TICK_MS, createRng, type InputFrame, type Vec3 } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { VoxelWorld } from "@cb/world";
import { initPhysics } from "./physics.js";
import { Predictor } from "./predictor.js";
import { clonePlayerState, createSim, type Sim } from "./sim.js";
import { flatIsland, input, makeIsland, run, settle, setup, yawTo } from "./testUtil.js";
import { TUNING, type SimEvent } from "./types.js";

beforeAll(() => initPhysics());

const ofKind = <K extends SimEvent["kind"]>(evs: SimEvent[], kind: K) =>
  evs.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === kind);

const EAST = yawTo(1, 0);

/** Press place for one tick (keeping `extra`), then release for one tick. */
function placeTap(sim: Sim, world: VoxelWorld | null, id: string, extra: Partial<InputFrame> = {}): SimEvent[] {
  sim.applyInput(id, input({ ...extra, place: true }));
  const a = run(sim, world, 1);
  sim.applyInput(id, input({ ...extra }));
  return [...a, ...run(sim, world, 1)];
}

/** Wait out the place cooldown. */
const cool = (sim: Sim, world: VoxelWorld) => run(sim, world, Math.ceil(TUNING.placeCooldownMs / TICK_MS) + 1);

function onFlat(pos: Vec3 = [10.5, 1, 10.5]) {
  const env = setup(flatIsland(32, 32, BlockType.Stone));
  const a = env.sim.addPlayer("p1", pos);
  settle(env.sim, env.world);
  return { ...env, a };
}

describe("G-6 inventory", () => {
  it("defaults to 0 Dirt; setInventory/getInventory; nothing happens without inventory", () => {
    const { sim, world } = onFlat();
    expect(sim.getInventory("p1")).toBe(0);
    expect(sim.getInventoryType("p1")).toBe(BlockType.Dirt);
    expect(ofKind(placeTap(sim, world, "p1", { yaw: EAST }), "placed")).toEqual([]);
    sim.setInventory("p1", 3, BlockType.Glass);
    expect(sim.getInventory("p1")).toBe(3);
    expect(sim.getInventoryType("p1")).toBe(BlockType.Glass);
    sim.setInventory("p1", -2);
    expect(sim.getInventory("p1")).toBe(0);
    expect(sim.getInventoryType("p1")).toBe(BlockType.Dirt);
  });

  it("place without inventory leaves the world alone", () => {
    const { sim, world } = onFlat();
    placeTap(sim, world, "p1", { yaw: EAST });
    expect(world.getBlock(11, 1, 10)).toBe(BlockType.Air);
  });
});

describe("G-6 grounded placement", () => {
  it("front at feet level, then stairs on top, then nothing; inventory spent; colliders fresh", () => {
    const { sim, world, a } = onFlat();
    sim.setInventory("p1", 5, BlockType.Stone);

    const e1 = placeTap(sim, world, "p1", { yaw: EAST });
    expect(ofKind(e1, "placed")).toEqual([{ kind: "placed", playerId: "p1", pos: [11, 1, 10], blockType: BlockType.Stone }]);
    expect(world.getBlock(11, 1, 10)).toBe(BlockType.Stone);
    expect(sim.getInventory("p1")).toBe(4);
    expect(sim.terrainStats.dirty).toBe(0); // collider rebuilt at once

    cool(sim, world);
    const e2 = placeTap(sim, world, "p1", { yaw: EAST });
    expect(ofKind(e2, "placed")).toMatchObject([{ pos: [11, 2, 10] }]); // stairs: on top of the front block
    expect(sim.getInventory("p1")).toBe(3);

    cool(sim, world);
    expect(ofKind(placeTap(sim, world, "p1", { yaw: EAST }), "placed")).toEqual([]); // front + above full
    expect(sim.getInventory("p1")).toBe(3);

    // Facing north (-Z) picks that direction instead.
    cool(sim, world);
    expect(ofKind(placeTap(sim, world, "p1", { yaw: yawTo(0, -1) }), "placed")).toMatchObject([{ pos: [10, 1, 9] }]);
    expect(a.grounded).toBe(true);
  });

  it("a block placed in front can be climbed (stairs up)", () => {
    const { sim, world, a } = onFlat();
    sim.setInventory("p1", 2);
    for (let y = 1; y <= 4; y++) world.setBlock(12, y, 10, BlockType.Stone); // a wall behind, so the jump can't overshoot
    placeTap(sim, world, "p1", { yaw: EAST });
    // Jump forward onto it.
    sim.applyInput("p1", input({ yaw: EAST, move: [1, 0], jump: true }));
    run(sim, world, 12);
    sim.applyInput("p1", input({ yaw: EAST }));
    run(sim, world, 30);
    expect(a.grounded).toBe(true);
    expect(a.pos[1]).toBeCloseTo(2, 1);
    expect(Math.floor(a.pos[0])).toBe(11);
  });

  it("cooldown: a second press inside ~150 ms does nothing", () => {
    const { sim, world } = onFlat();
    sim.setInventory("p1", 5);
    placeTap(sim, world, "p1", { yaw: EAST }); // 2 ticks
    expect(sim.getInventory("p1")).toBe(4);
    // Third tick: rising edge again, but only ~67 ms have passed.
    expect(ofKind(placeTap(sim, world, "p1", { yaw: yawTo(0, -1) }), "placed")).toEqual([]);
    expect(sim.getInventory("p1")).toBe(4);
    cool(sim, world);
    expect(ofKind(placeTap(sim, world, "p1", { yaw: yawTo(0, -1) }), "placed").length).toBe(1);
  });

  it("holding place does not repeat (rising edge only)", () => {
    const { sim, world } = onFlat();
    sim.setInventory("p1", 5);
    sim.applyInput("p1", input({ yaw: EAST, place: true }));
    const evs = run(sim, world, 30);
    expect(ofKind(evs, "placed").length).toBe(1);
    expect(sim.getInventory("p1")).toBe(4);
  });

  it("never places inside a player", () => {
    const env = setup(flatIsland(32, 32, BlockType.Stone));
    const { sim, world } = env;
    sim.addPlayer("p1", [10.5, 1, 10.5]);
    sim.addPlayer("p2", [11.6, 1, 10.5]); // standing in the front column (and the cell above it)
    settle(sim, world);
    sim.setInventory("p1", 5);
    // Keep p2 in place (separation pushes it east a bit, still inside column 11).
    expect(Math.floor(sim.getState("p2").pos[0])).toBe(11);
    const evs = placeTap(sim, world, "p1", { yaw: EAST });
    expect(ofKind(evs, "placed")).toEqual([]);
    expect(world.getBlock(11, 1, 10)).toBe(BlockType.Air);
    expect(world.getBlock(11, 2, 10)).toBe(BlockType.Air);
    expect(sim.getInventory("p1")).toBe(5);
  });

  it("hugging the next column places one further on, never into your own body", () => {
    const { sim, world } = onFlat([11.9, 1, 10.5]); // body reaches into column 12
    sim.setInventory("p1", 1);
    const evs = placeTap(sim, world, "p1", { yaw: EAST });
    expect(ofKind(evs, "placed")).toMatchObject([{ pos: [13, 1, 10] }]);
  });
});

describe("G-6 bridging", () => {
  /** A 6×1×5 strip: ground x 0..5, nothing beyond. */
  function onEdge() {
    const env = setup(makeIsland([6, 1, 5], () => BlockType.Stone));
    const a = env.sim.addPlayer("p1", [5.5, 1, 2.5]);
    settle(env.sim, env.world);
    return { ...env, a };
  }

  it("at an edge the block goes one below the feet in front", () => {
    const { sim, world } = onEdge();
    sim.setInventory("p1", 1);
    const evs = placeTap(sim, world, "p1", { yaw: EAST });
    expect(ofKind(evs, "placed")).toMatchObject([{ pos: [6, 0, 2] }]);
    expect(world.getBlock(6, 0, 2)).toBe(BlockType.Dirt);
  });

  it("walk-and-place bridges out over the void", () => {
    const { sim, world, a } = onEdge();
    const N = 6;
    sim.setInventory("p1", N);
    for (let i = 0; i < N; i++) {
      const evs = placeTap(sim, world, "p1", { yaw: EAST });
      expect(ofKind(evs, "placed")).toMatchObject([{ pos: [6 + i, 0, 2] }]);
      // Walk to the middle of the new block, then stop.
      const target = 6 + i + 0.5;
      for (let t = 0; t < 60 && a.pos[0] < target - 0.15; t++) {
        sim.applyInput("p1", input({ yaw: EAST, move: [1, 0] }));
        run(sim, world, 1);
      }
      sim.applyInput("p1", input({ yaw: EAST }));
      run(sim, world, 8);
      expect(a.grounded).toBe(true);
    }
    expect(sim.getInventory("p1")).toBe(0);
    expect(a.pos[0]).toBeGreaterThan(6 + N - 1);
    expect(a.pos[1]).toBeCloseTo(1, 1);
    expect(a.grounded).toBe(true);
  });
});

describe("G-6 airborne placement (pillar up)", () => {
  it("jump + place at the apex puts a block under the feet; repeating gains height", () => {
    const { sim, world, a } = onFlat();
    const N = 4;
    sim.setInventory("p1", N);
    const placed: SimEvent[] = [];
    for (let i = 0; i < N; i++) {
      sim.applyInput("p1", input({ jump: true }));
      run(sim, world, 1);
      sim.applyInput("p1", input());
      for (let t = 0; t < 30 && a.vel[1] > 0; t++) run(sim, world, 1);
      placed.push(...placeTap(sim, world, "p1"));
      run(sim, world, 30);
      expect(a.grounded).toBe(true);
      expect(a.pos[1]).toBeCloseTo(1 + i + 1, 1);
    }
    expect(ofKind(placed, "placed").map((e) => e.pos)).toEqual([
      [10, 1, 10],
      [10, 2, 10],
      [10, 3, 10],
      [10, 4, 10],
    ]);
    expect(sim.getInventory("p1")).toBe(0);
  });

  it("airborne with a solid cell under the feet (just took off) places nothing", () => {
    const { sim, world } = onFlat();
    sim.setInventory("p1", 1);
    sim.applyInput("p1", input({ jump: true }));
    run(sim, world, 1); // feet ~0.3 above the ground: the cell under them is the ground itself
    const evs = placeTap(sim, world, "p1");
    expect(ofKind(evs, "placed")).toEqual([]);
    expect(sim.getInventory("p1")).toBe(1);
  });

  it("does not place under the feet when another player's body is in that cell", () => {
    const env = setup(flatIsland(32, 32, BlockType.Stone));
    const { sim, world } = env;
    const a = sim.addPlayer("p1", [10.5, 1, 10.5]);
    settle(sim, world);
    sim.setInventory("p1", 1);
    sim.applyInput("p1", input({ jump: true }));
    run(sim, world, 1);
    sim.applyInput("p1", input());
    for (let t = 0; t < 30 && a.vel[1] > 0; t++) run(sim, world, 1);
    // A second player appears right next to p1, overlapping column 10 at ground level.
    sim.addPlayer("p2", [11.2, 1, 10.5]);
    expect(ofKind(placeTap(sim, null, "p1"), "placed")).toEqual([]);
    expect(sim.getInventory("p1")).toBe(1);
  });
});

describe("G-6 prediction", () => {
  it("non-authoritative sim spends inventory with the same rules but never writes the world", () => {
    const island = flatIsland(32, 32, BlockType.Stone);
    const sw = new VoxelWorld(island);
    const cw = new VoxelWorld(island);
    const server = createSim(sw);
    const client = createSim(cw, { authoritative: false });
    for (const s of [server, client]) {
      s.addPlayer("p1", [10.5, 1, 10.5]);
      s.setInventory("p1", 3);
    }
    settle(server, sw);
    settle(client, cw);
    const se = placeTap(server, sw, "p1", { yaw: EAST });
    const ce = placeTap(client, cw, "p1", { yaw: EAST });
    expect(ofKind(se, "placed").length).toBe(1);
    expect(ce).toEqual([]);
    expect(client.getInventory("p1")).toBe(2);
    expect(server.getInventory("p1")).toBe(2);
    expect(cw.getBlock(11, 1, 10)).toBe(BlockType.Air);
    expect(sw.getBlock(11, 1, 10)).toBe(BlockType.Dirt);
  });

  it("snapshot/restore includes inventory, its type, cooldown and the place edge", () => {
    const { sim, world } = onFlat();
    sim.setInventory("p1", 4, BlockType.Glass);
    sim.applyInput("p1", input({ yaw: EAST, place: true }));
    run(sim, world, 1);
    const snap = sim.getSnapshot("p1");
    expect(snap.meta.inventory).toBe(3);
    expect(snap.meta.inventoryType).toBe(BlockType.Glass);
    expect(snap.meta.placeCdMs).toBeGreaterThan(0);
    expect(snap.meta.prevPlace).toBe(true);
    expect(snap.input.place).toBe(true);
    sim.setInventory("p1", 9);
    sim.restoreSnapshot("p1", snap);
    expect(sim.getInventory("p1")).toBe(3);
    expect(sim.getInventoryType("p1")).toBe(BlockType.Glass);
    expect(sim.getSnapshot("p1")).toEqual(snap);
  });

  it("predictor replays placements exactly and accepts the server's inventory", () => {
    const island = flatIsland(32, 32, BlockType.Stone);
    const cw = new VoxelWorld(island);
    const client = createSim(cw, { authoritative: false });
    const pred = new Predictor(client, "p1", [10.5, 1, 10.5]);
    client.setInventory("p1", 5);
    for (let i = 1; i <= 20; i++) pred.predict(input({ yaw: EAST, place: i === 5 || i === 12 || i === 19 }, i));
    expect(client.getInventory("p1")).toBe(2); // the client world never changes: every press finds the same front cell
    const ackState = clonePlayerState(pred.state);
    // Ack everything: nothing replays, the count stays.
    pred.reconcile(ackState, 20);
    expect(client.getInventory("p1")).toBe(2);
    // The mode refilled to 10 on the server.
    for (let i = 21; i <= 25; i++) pred.predict(input({ yaw: EAST, place: i === 24 }, i));
    expect(client.getInventory("p1")).toBe(1);
    pred.reconcile(ackState, 20, 10); // seq 21..25 replay on top of 10 → 9
    expect(client.getInventory("p1")).toBe(9);
  });

  it("determinism: two identical runs with placing agree exactly", () => {
    function runOnce(): string {
      const island = makeSampleIsland();
      const world = new VoxelWorld(island);
      const sim = createSim(world);
      const ids = ["p1", "p2", "p3"];
      ids.forEach((id, i) => {
        const sp = island.spawns[i % island.spawns.length]!;
        sim.addPlayer(id, [sp[0], sp[1], sp[2]]);
        sim.setInventory(id, 20, BlockType.Dirt);
      });
      sim.setCatchable([BlockType.TNT]);
      const rng = createRng(1234);
      const log: unknown[] = [];
      for (let t = 0; t < 300; t++) {
        for (const id of ids) {
          const yaw = rng() * Math.PI * 2 - Math.PI;
          sim.applyInput(id, {
            seq: t + 1,
            move: rng() < 0.7 ? [-Math.sin(yaw), -Math.cos(yaw)] : [0, 0],
            yaw,
            jump: rng() < 0.1,
            punch: rng() < 0.1,
            grab: rng() < 0.05,
            dive: rng() < 0.02,
            place: rng() < 0.3,
          });
        }
        log.push(sim.step(TICK_MS));
        world.tick(TICK_MS);
      }
      log.push(ids.map((id) => sim.getSnapshot(id)), world.serialize());
      return JSON.stringify(log);
    }
    const a = runOnce();
    expect(a).toContain('"placed"');
    expect(runOnce()).toBe(a);
  });
});
