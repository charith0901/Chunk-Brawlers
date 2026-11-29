import { beforeAll, describe, expect, it } from "vitest";
import { BlockType, PHYSICS, TICK_MS } from "@cb/shared";
import { initPhysics } from "./physics.js";
import { flatIsland, input, makeIsland, run, settle, setup, tap } from "./testUtil.js";

beforeAll(() => initPhysics());

describe("G-2 movement", () => {
  it("lands and stands on the ground", () => {
    const { sim, world } = setup(flatIsland());
    const s = sim.addPlayer("p1", [16, 3, 16]);
    settle(sim, world, 40);
    expect(s.grounded).toBe(true);
    expect(s.pos[1]).toBeGreaterThanOrEqual(1);
    expect(s.pos[1]).toBeLessThan(1.05);
    expect(s.vel[1]).toBe(0);
    expect(s.anim).toBe("idle");
  });

  it("walks at moveSpeed in the input direction", () => {
    const { sim, world } = setup(flatIsland(64, 64));
    const s = sim.addPlayer("p1", [10, 1.1, 32]);
    settle(sim, world);
    sim.applyInput("p1", input({ move: [1, 0], yaw: -Math.PI / 2 }));
    run(sim, world, 30);
    const x0 = s.pos[0];
    run(sim, world, 30); // 1 s at full speed
    expect(s.pos[0] - x0).toBeCloseTo(PHYSICS.moveSpeed, 1);
    expect(s.vel[0]).toBeCloseTo(PHYSICS.moveSpeed, 5);
    expect(Math.abs(s.pos[2] - 32)).toBeLessThan(0.01);
    expect(s.anim).toBe("run");
    expect(s.grounded).toBe(true);
  });

  it("jump apex matches jumpVelocity²/2g, double jump adds doubleJumpVelocity²/2g", () => {
    const { sim, world } = setup(flatIsland());
    const s = sim.addPlayer("p1", [16, 1.1, 16]);
    settle(sim, world);
    const ground = s.pos[1];
    const g = -PHYSICS.gravity;

    sim.applyInput("p1", input({ jump: true }));
    let peak = ground;
    let wasAirborne = false;
    for (let i = 0; i < 60; i++) {
      run(sim, world, 1);
      peak = Math.max(peak, s.pos[1]);
      if (!s.grounded) wasAirborne = true;
      if (wasAirborne && s.grounded) break;
    }
    const single = PHYSICS.jumpVelocity ** 2 / (2 * g);
    expect(peak - ground).toBeGreaterThan(single - 0.05);
    expect(peak - ground).toBeLessThanOrEqual(single + 1e-6);
    expect(s.grounded).toBe(true);

    // Jump, wait for the apex, then double jump.
    sim.applyInput("p1", input({}));
    run(sim, world, 1);
    sim.applyInput("p1", input({ jump: true }));
    run(sim, world, 1);
    sim.applyInput("p1", input({}));
    while (s.vel[1] > 0) run(sim, world, 1);
    const apex1 = s.pos[1];
    sim.applyInput("p1", input({ jump: true }));
    peak = apex1;
    for (let i = 0; i < 60; i++) {
      run(sim, world, 1);
      peak = Math.max(peak, s.pos[1]);
      if (s.grounded) break;
    }
    const dbl = PHYSICS.doubleJumpVelocity ** 2 / (2 * g);
    expect(peak - apex1).toBeGreaterThan(dbl - 0.05);
    expect(peak - apex1).toBeLessThanOrEqual(dbl + 1e-6);
  });

  it("allows only one double jump and needs a fresh press each time", () => {
    const { sim, world } = setup(flatIsland());
    const s = sim.addPlayer("p1", [16, 1.1, 16]);
    settle(sim, world);
    // Holding jump does not re-trigger.
    sim.applyInput("p1", input({ jump: true }));
    run(sim, world, 6);
    expect(s.vel[1]).toBeLessThan(PHYSICS.jumpVelocity - 2);
    expect(s.anim).toBe("jump");
    tap(sim, world, "p1", "jump"); // still held → no edge
    expect(s.anim).not.toBe("doubleJump");
    tap(sim, world, "p1", "jump"); // released in between → double jump
    expect(s.anim).toBe("doubleJump");
    const vAfterDouble = s.vel[1];
    tap(sim, world, "p1", "jump"); // third press: ignored
    expect(s.vel[1]).toBeLessThan(vAfterDouble);
  });

  it("Glass is slippery: longer stopping distance than stone", () => {
    const stop = (type: BlockType) => {
      const { sim, world } = setup(flatIsland(64, 64, type));
      const s = sim.addPlayer("p1", [10, 1.1, 32]);
      settle(sim, world);
      sim.applyInput("p1", input({ move: [1, 0] }));
      run(sim, world, 45);
      sim.applyInput("p1", input({}));
      const x0 = s.pos[0];
      run(sim, world, 60);
      return { dist: s.pos[0] - x0, vel: s.vel[0] };
    };
    const stone = stop(BlockType.Stone);
    const glass = stop(BlockType.Glass);
    expect(stone.vel).toBe(0);
    expect(glass.vel).toBe(0);
    // v²/2a: deceleration on glass is scaled by glassFriction, so the slide is ≥ 1/glassFriction longer.
    expect(glass.dist).toBeGreaterThan(stone.dist / PHYSICS.glassFriction);
    expect(glass.dist).toBeGreaterThan(1.2);
  });

  it("air control is weaker than ground control", () => {
    const accelTicks = (airborne: boolean) => {
      const { sim, world } = setup(flatIsland(64, 64));
      const s = sim.addPlayer("p1", [10, airborne ? 30 : 1.1, 32]);
      if (!airborne) settle(sim, world);
      sim.applyInput("p1", input({ move: [1, 0] }));
      let n = 0;
      while (s.vel[0] < PHYSICS.moveSpeed && n < 100) {
        run(sim, world, 1);
        n++;
      }
      return n;
    };
    expect(accelTicks(true)).toBeGreaterThan(accelTicks(false));
  });

  it("walls stop horizontal motion", () => {
    const island = makeIsland([16, 4, 16], (x, y) => (y === 0 || (x === 10 && y <= 2) ? BlockType.Stone : BlockType.Air));
    const { sim, world } = setup(island);
    const s = sim.addPlayer("p1", [5, 1.1, 8]);
    settle(sim, world);
    sim.applyInput("p1", input({ move: [1, 0] }));
    run(sim, world, 90);
    expect(s.pos[0]).toBeLessThan(10 - PHYSICS.playerRadius + 0.01);
    expect(s.pos[0]).toBeGreaterThan(10 - PHYSICS.playerRadius - 0.1);
    expect(s.vel[0]).toBeLessThan(0.5);
  });

  it("a one-block step blocks walking but can be jumped onto", () => {
    const island = makeIsland([16, 4, 16], (x, y) => (y === 0 || (x >= 8 && y === 1) ? BlockType.Stone : BlockType.Air));
    const { sim, world } = setup(island);
    const s = sim.addPlayer("p1", [5, 1.1, 8]);
    settle(sim, world);
    sim.applyInput("p1", input({ move: [1, 0] }));
    run(sim, world, 45);
    expect(s.pos[0]).toBeLessThan(8);
    expect(s.pos[1]).toBeLessThan(1.1);
    sim.applyInput("p1", input({ move: [1, 0], jump: true }));
    run(sim, world, 30);
    expect(s.pos[0]).toBeGreaterThan(8.5);
    expect(s.pos[1]).toBeCloseTo(2, 1);
    expect(s.grounded).toBe(true);
  });

  it("walks across chunk boundaries without snagging", () => {
    const { sim, world } = setup(flatIsland(48, 8));
    const s = sim.addPlayer("p1", [2, 1.1, 4]);
    settle(sim, world);
    expect(sim.terrainStats.chunks).toBe(3);
    sim.applyInput("p1", input({ move: [1, 0] }));
    let minV = Infinity;
    for (let i = 0; i < 200 && s.pos[0] < 44; i++) {
      run(sim, world, 1);
      if (i > 10) minV = Math.min(minV, s.vel[0]);
      expect(s.grounded).toBe(true);
    }
    expect(s.pos[0]).toBeGreaterThan(40);
    expect(minV).toBeCloseTo(PHYSICS.moveSpeed, 3);
  });

  it("dive lunges forward and has a cooldown", () => {
    const { sim, world } = setup(flatIsland(64, 64));
    const s = sim.addPlayer("p1", [32, 1.1, 50]);
    settle(sim, world);
    tap(sim, world, "p1", "dive", { yaw: 0 }); // facing -Z
    expect(s.anim).toBe("dive");
    expect(s.vel[2]).toBeCloseTo(-PHYSICS.diveSpeed, 5);
    run(sim, world, 15);
    const z = s.pos[2];
    expect(50 - z).toBeGreaterThan(3);
    tap(sim, world, "p1", "dive", { yaw: 0 }); // still cooling down
    expect(s.anim).not.toBe("dive");
    run(sim, world, Math.ceil(PHYSICS.diveCooldownMs / TICK_MS));
    tap(sim, world, "p1", "dive", { yaw: 0 });
    expect(s.anim).toBe("dive");
  });

  it("fell event fires once below FALL_Y with no attacker", () => {
    const { sim, world } = setup(flatIsland(8, 8));
    sim.addPlayer("p1", [20, 5, 20]); // off the island
    const evs = run(sim, world, 120).filter((e) => e.kind === "fell");
    expect(evs).toEqual([{ kind: "fell", playerId: "p1", cause: "fall" }]);
    sim.teleport("p1", [4, 2, 4]);
    run(sim, world, 30);
    expect(sim.getState("p1").grounded).toBe(true);
  });
});

describe("spawning flush on a block top (N-4 regression)", () => {
  it("a player spawned exactly on the surface can walk across block edges", async () => {
    const { initPhysics, createSim } = await import("./index.js");
    const { VoxelWorld } = await import("@cb/world");
    const { makeSampleIsland } = await import("@cb/shared/mocks");
    const { emptyInput } = await import("@cb/shared");
    await initPhysics();
    const w = new VoxelWorld();
    w.loadIsland(makeSampleIsland());
    const sim = createSim(w);
    // Sample island spawns sit exactly on the dirt top (y = 6).
    const s = sim.addPlayer("p1", [18, 6, 12]);
    for (let i = 1; i <= 30; i++) {
      sim.applyInput("p1", { ...emptyInput(i), move: [-1, 0] });
      sim.step();
    }
    expect(s.pos[0]).toBeLessThan(14); // walked ~5 blocks, not stuck at the first edge (17.41)
    expect(s.grounded).toBe(true);
    sim.teleport("p1", [18, 6, 10.5]);
    const x0 = s.pos[0];
    for (let i = 31; i <= 60; i++) {
      sim.applyInput("p1", { ...emptyInput(i), move: [-1, 0] });
      sim.step();
    }
    expect(s.pos[0]).toBeLessThan(x0 - 3);
    sim.dispose();
  });
});
