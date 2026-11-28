import { beforeAll, describe, expect, it } from "vitest";
import { BlockType, TICK_MS, createRng, type InputFrame, type Vec3 } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { VoxelWorld } from "@cb/world";
import { initPhysics } from "./physics.js";
import { Predictor } from "./predictor.js";
import { createSim, type Sim } from "./sim.js";
import { flatIsland, input } from "./testUtil.js";
import type { SimEvent } from "./types.js";

// The package compiles with `types: []`, so declare the two globals the perf test uses.
declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

beforeAll(() => initPhysics());

/** Scripted, seeded, chaotic inputs: players run around, jump, punch, grab, dive. */
function scriptedInputs(seed: number, ids: string[], ticks: number): Map<string, InputFrame[]> {
  const rng = createRng(seed);
  const out = new Map<string, InputFrame[]>();
  for (const id of ids) {
    const frames: InputFrame[] = [];
    let yaw = rng() * Math.PI * 2;
    let mx = 0, mz = 0;
    for (let t = 0; t < ticks; t++) {
      if (t % 15 === 0) {
        yaw = rng() * Math.PI * 2 - Math.PI;
        const moving = rng() < 0.8;
        mx = moving ? -Math.sin(yaw) : 0;
        mz = moving ? -Math.cos(yaw) : 0;
      }
      frames.push({
        seq: t + 1,
        move: [mx, mz],
        yaw,
        jump: rng() < 0.08,
        punch: rng() < 0.15,
        grab: rng() < 0.06,
        dive: rng() < 0.02,
      });
    }
    out.set(id, frames);
  }
  return out;
}

function makeMatch(n: number): { world: VoxelWorld; sim: Sim; ids: string[] } {
  const island = makeSampleIsland();
  const world = new VoxelWorld(island);
  const sim = createSim(world);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = `p${i + 1}`;
    const sp = island.spawns[i % island.spawns.length]!;
    sim.addPlayer(id, [sp[0], sp[1], sp[2]] as Vec3);
    ids.push(id);
  }
  return { world, sim, ids };
}

function stepMatch(m: { world: VoxelWorld; sim: Sim; ids: string[] }, inputs: Map<string, InputFrame[]>, t: number): SimEvent[] {
  for (const id of m.ids) m.sim.applyInput(id, inputs.get(id)![t]!);
  const evs = m.sim.step(TICK_MS);
  m.world.tick(TICK_MS);
  for (const ex of m.world.drainExplosions()) evs.push(...m.sim.applyExplosion(ex));
  return evs;
}

const fingerprint = (m: { world: VoxelWorld; sim: Sim }) =>
  JSON.stringify({ p: m.sim.players(), j: m.sim.projectiles(), w: m.world.serialize().rle });

describe("determinism", () => {
  it("two sims fed identical inputs stay identical for 600 steps", () => {
    const A = makeMatch(6);
    const B = makeMatch(6);
    const inputs = scriptedInputs(1234, A.ids, 600);
    const counts: Record<string, number> = {};
    for (let t = 0; t < 600; t++) {
      const ea = stepMatch(A, inputs, t);
      const eb = stepMatch(B, inputs, t);
      expect(JSON.stringify(eb)).toBe(JSON.stringify(ea));
      for (const e of ea) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
      if (t % 10 === 9) expect(fingerprint(B)).toBe(fingerprint(A));
    }
    expect(fingerprint(B)).toBe(fingerprint(A));
    // The script really exercised the sim.
    expect(counts.blockHit ?? 0).toBeGreaterThan(10);
    expect((counts.punchHit ?? 0) + (counts.grabbed ?? 0)).toBeGreaterThan(0);
  });

  it("insertion order of players does not matter", () => {
    const island = flatIsland(32, 32, BlockType.Stone);
    const run = (order: string[]) => {
      const world = new VoxelWorld(island);
      const sim = createSim(world);
      const spawn: Record<string, Vec3> = { p1: [10, 1.1, 10], p2: [10.6, 1.1, 10], p3: [11, 1.1, 10.5] };
      for (const id of order) sim.addPlayer(id, spawn[id]!);
      const inputs = scriptedInputs(99, ["p1", "p2", "p3"], 200);
      for (let t = 0; t < 200; t++) {
        for (const id of ["p1", "p2", "p3"]) sim.applyInput(id, inputs.get(id)![t]!);
        sim.step(TICK_MS);
        world.tick(TICK_MS);
      }
      return JSON.stringify(sim.players());
    };
    expect(run(["p3", "p1", "p2"])).toBe(run(["p1", "p2", "p3"]));
  });

  it("getSnapshot/restoreSnapshot rewinds exactly", () => {
    const world = new VoxelWorld(flatIsland(32, 32, BlockType.Bedrock));
    const sim = createSim(world);
    sim.addPlayer("p1", [10, 1.1, 10]);
    const inputs = scriptedInputs(5, ["p1"], 120).get("p1")!;
    for (let t = 0; t < 60; t++) {
      sim.applyInput("p1", inputs[t]!);
      sim.step();
    }
    const snap = sim.getSnapshot("p1");
    const replay = () => {
      for (let t = 60; t < 120; t++) {
        sim.applyInput("p1", inputs[t]!);
        sim.step();
      }
      return JSON.stringify(sim.getState("p1"));
    };
    const first = replay();
    sim.restoreSnapshot("p1", snap);
    expect(replay()).toBe(first);
  });
});

describe("client prediction", () => {
  it("a predictor fed the same inputs matches the server exactly", () => {
    const island = makeSampleIsland();
    const serverWorld = new VoxelWorld(island);
    const clientWorld = new VoxelWorld(island);
    const server = createSim(serverWorld);
    const client = createSim(clientWorld, { authoritative: false });
    const spawn = island.spawns[0]!;
    server.addPlayer("p1", [...spawn] as Vec3);
    const pred = new Predictor(client, "p1", [...spawn] as Vec3);
    // Movement-only inputs (combat is the server's job; no other players or world changes here).
    const frames = scriptedInputs(7, ["p1"], 300).get("p1")!.map((f) => ({ ...f, punch: false, grab: false }));
    let ack = -1;
    for (let t = 0; t < frames.length; t++) {
      pred.predict(frames[t]!);
      // The server processes inputs 3 ticks late, and snapshots every few ticks.
      if (t >= 3) {
        server.applyInput("p1", frames[t - 3]!);
        server.step();
        ack = frames[t - 3]!.seq;
      }
      if (t % 3 === 0 && ack > 0) {
        const before = JSON.stringify(pred.state);
        pred.reconcile(server.getSnapshot("p1").state, ack);
        expect(JSON.stringify(pred.state)).toBe(before); // no correction needed
      }
    }
    expect(pred.pendingCount).toBeLessThanOrEqual(6);
  });

  it("reconcile corrects a mispredicted position and replays pending inputs", () => {
    const world = new VoxelWorld(flatIsland(48, 48, BlockType.Bedrock));
    const client = createSim(world, { authoritative: false });
    const pred = new Predictor(client, "p1", [10, 1.1, 10]);
    for (let s = 1; s <= 30; s++) pred.predict(input({ move: [0, 0] }, s));
    for (let s = 31; s <= 40; s++) pred.predict(input({ move: [1, 0] }, s));
    // Server says: at seq 35 we were 5 blocks further along z (e.g. got punched).
    const server = { ...client.getSnapshot("p1").state };
    server.pos = [10.3, 1.01, 15];
    server.vel = [6, 0, 0];
    server.grounded = true;
    pred.reconcile(server, 35);
    expect(pred.state.pos[2]).toBeCloseTo(15, 6);
    // 5 pending frames replayed at full speed.
    expect(pred.state.pos[0]).toBeCloseTo(10.3 + (5 * 6) / 30, 6);
    expect(pred.pendingCount).toBe(5);
  });
});

describe("performance", () => {
  it("8 players on the sample island step quickly", () => {
    const m = makeMatch(8);
    const inputs = scriptedInputs(42, m.ids, 900);
    for (let t = 0; t < 60; t++) stepMatch(m, inputs, t); // warm-up
    const t0 = performance.now();
    const n = 840;
    for (let t = 60; t < 60 + n; t++) stepMatch(m, inputs, t);
    const avg = (performance.now() - t0) / n;
    console.log(`[gameplay perf] 8 players, sample island: ${avg.toFixed(3)} ms/step (sim + world.tick), terrain rebuilds=${m.sim.terrainStats.rebuilds}`);
    expect(avg).toBeLessThan(TICK_MS / 4);
  });
});
