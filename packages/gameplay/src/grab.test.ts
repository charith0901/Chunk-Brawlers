import { beforeAll, describe, expect, it } from "vitest";
import { BlockType, COMBAT, CrackStage } from "@cb/shared";
import { initPhysics } from "./physics.js";
import { flatIsland, input, run, settle, setup, tap, yawTo } from "./testUtil.js";
import { TUNING, type SimEvent } from "./types.js";

beforeAll(() => initPhysics());

const ofKind = <K extends SimEvent["kind"]>(evs: SimEvent[], kind: K) =>
  evs.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === kind);

function pair() {
  const env = setup(flatIsland(48, 32, BlockType.Bedrock));
  const a = env.sim.addPlayer("p1", [10, 1.1, 16]);
  const b = env.sim.addPlayer("p2", [11, 1.1, 16]);
  settle(env.sim, env.world);
  return { ...env, a, b, face: yawTo(1, 0) };
}

describe("G-4 grab & throw", () => {
  it("rising edge grabs the nearest player; carried player follows; second edge throws", () => {
    const { sim, world, a, b, face } = pair();
    const g = tap(sim, world, "p1", "grab", { yaw: face });
    expect(ofKind(g, "grabbed")).toEqual([{ kind: "grabbed", playerId: "p1", target: { kind: "player", playerId: "p2" } }]);
    expect(a.holding).toEqual({ kind: "player", playerId: "p2" });
    expect(b.heldBy).toBe("p1");

    // Carrier walks, target follows overhead.
    sim.applyInput("p1", input({ move: [0, 1], yaw: face }));
    run(sim, world, 20);
    expect(a.holding.kind).toBe("player");
    expect(b.pos[0]).toBeCloseTo(a.pos[0], 9);
    expect(b.pos[2]).toBeCloseTo(a.pos[2], 9);
    expect(b.pos[1]).toBeCloseTo(a.pos[1] + TUNING.carryOffsetY, 9);
    expect(a.anim).toBe("carry");
    expect(b.anim).toBe("stunned");

    // Press again → throw.
    const t = tap(sim, world, "p1", "grab", { yaw: face });
    const [thrown] = ofKind(t, "thrown");
    expect(thrown).toMatchObject({ playerId: "p1", target: { kind: "player", playerId: "p2" } });
    expect(Math.hypot(thrown!.vel[0], thrown!.vel[2])).toBeCloseTo(COMBAT.throwSpeed, 9);
    expect(a.holding.kind).toBe("none");
    expect(b.heldBy).toBeUndefined();
    expect(b.vel[0]).toBeGreaterThan(COMBAT.throwSpeed * 0.8);
  });

  it("thrown player who falls off is credited to the thrower", () => {
    const { sim, world } = setup(flatIsland(6, 6, BlockType.Bedrock));
    sim.addPlayer("p1", [3, 1.1, 3]);
    sim.addPlayer("p2", [3.8, 1.1, 3]);
    settle(sim, world);
    const face = yawTo(1, 0);
    tap(sim, world, "p1", "grab", { yaw: face });
    const evs = [...tap(sim, world, "p1", "grab", { yaw: face }), ...run(sim, world, 150)];
    expect(ofKind(evs, "fell")).toEqual([{ kind: "fell", playerId: "p2", byId: "p1", cause: "thrown" }]);
  });

  it("a carried player can mash to escape", () => {
    const { sim, world, a, b, face } = pair();
    tap(sim, world, "p1", "grab", { yaw: face });
    expect(b.heldBy).toBe("p1");
    const evs: SimEvent[] = [];
    for (let i = 0; i < TUNING.escapePresses; i++) evs.push(...tap(sim, world, "p2", i % 2 ? "jump" : "punch"));
    expect(ofKind(evs, "released")).toEqual([{ kind: "released", playerId: "p1", targetId: "p2", reason: "escaped" }]);
    expect(b.heldBy).toBeUndefined();
    expect(a.holding.kind).toBe("none");
    run(sim, world, 60);
    expect(b.grounded).toBe(true);
  });

  it("carry times out", () => {
    const { sim, world, b, face } = pair();
    tap(sim, world, "p1", "grab", { yaw: face });
    const evs = run(sim, world, Math.ceil(TUNING.maxCarryMs / (1000 / 30)) + 2);
    expect(ofKind(evs, "released")[0]?.reason).toBe("timeout");
    expect(b.heldBy).toBeUndefined();
  });

  it("solid (unhit) blocks cannot be grabbed; a cracked block can", () => {
    const { sim, world } = setup(flatIsland(24, 24, BlockType.Dirt));
    const s = sim.addPlayer("p1", [10.5, 1.1, 10.5]);
    settle(sim, world);
    world.setBlock(11, 1, 10, BlockType.Stone); // block in front, at feet level
    const face = yawTo(1, 0);
    expect(ofKind(tap(sim, world, "p1", "grab", { yaw: face }), "grabbed")).toHaveLength(0);
    world.hit(11, 1, 10, 1, { kind: "mode" });
    expect(world.getStage(11, 1, 10)).toBe(CrackStage.Cracked);
    const [g] = ofKind(tap(sim, world, "p1", "grab", { yaw: face }), "grabbed");
    expect(g!.target).toEqual({ kind: "block", blockType: BlockType.Stone, pos: [11, 1, 10] });
    expect(world.getBlock(11, 1, 10)).toBe(BlockType.Air);
    expect(s.holding).toEqual({ kind: "block", blockType: BlockType.Stone });
  });

  it("a thrown block cracks its landing spot (cause thrown)", () => {
    const { sim, world } = setup(flatIsland(48, 24, BlockType.Dirt));
    const s = sim.addPlayer("p1", [10.5, 1.1, 10.5]);
    settle(sim, world);
    world.setBlock(11, 1, 10, BlockType.Stone);
    world.hit(11, 1, 10, 1, { kind: "mode" });
    const face = yawTo(1, 0);
    tap(sim, world, "p1", "grab", { yaw: face });
    expect(s.holding.kind).toBe("block");

    const evs = [...tap(sim, world, "p1", "grab", { yaw: face }), ...run(sim, world, 60)];
    const [thrown] = ofKind(evs, "thrown");
    expect(thrown!.target).toMatchObject({ kind: "block", blockType: BlockType.Stone });
    expect(sim.projectiles()).toHaveLength(0);
    const hits = ofKind(evs, "blockHit");
    expect(hits).toHaveLength(1);
    const h = hits[0]!;
    expect(h.cause).toEqual({ kind: "thrown", playerId: "p1" });
    expect(h.pos[1]).toBe(0); // landed on the floor
    expect(h.pos[0]).toBeGreaterThan(13); // some distance away
    // Dirt (2 hits) + thrownBlockPower 2 → Crumbling, then gone after CRUMBLE_MS.
    expect(h.deltas).toEqual([[h.pos[0], 0, h.pos[2], BlockType.Dirt, CrackStage.Crumbling]]);
    expect(world.getBlock(h.pos[0], 0, h.pos[2])).toBe(BlockType.Air);
    expect(ofKind(evs, "projectileEnd")).toHaveLength(1);
  });

  it("a thrown block hitting a player knocks them back", () => {
    const { sim, world } = setup(flatIsland(48, 24, BlockType.Bedrock));
    const s = sim.addPlayer("p1", [10.5, 1.1, 10.5]);
    const v = sim.addPlayer("p2", [13.5, 1.1, 10.5]);
    settle(sim, world);
    // Hand p1 a block directly (Bedrock floor can't be grabbed).
    sim.setState("p1", { ...sim.getSnapshot("p1").state, holding: { kind: "block", blockType: BlockType.Dirt } });
    const evs = [...tap(sim, world, "p1", "grab", { yaw: yawTo(1, 0) }), ...run(sim, world, 30)];
    const [hit] = ofKind(evs, "punchHit");
    expect(hit).toMatchObject({ attackerId: "p1", targetId: "p2", source: "thrownBlock" });
    expect(v.knockback).toBe(COMBAT.punchDamagePercent);
    expect(s.knockback).toBe(0);
  });

  it("getting punched while carrying drops the carried player", () => {
    const env = setup(flatIsland(48, 32, BlockType.Bedrock));
    const { sim, world } = env;
    sim.addPlayer("p1", [10, 1.1, 16]);
    const b = sim.addPlayer("p2", [11, 1.1, 16]);
    sim.addPlayer("p3", [8.8, 1.1, 16]);
    settle(sim, world);
    tap(sim, world, "p1", "grab", { yaw: yawTo(1, 0) });
    expect(b.heldBy).toBe("p1");
    const evs = tap(sim, world, "p3", "punch", { yaw: yawTo(1, 0) });
    expect(ofKind(evs, "punchHit")[0]).toMatchObject({ attackerId: "p3", targetId: "p1" });
    expect(ofKind(evs, "released")[0]).toMatchObject({ playerId: "p1", targetId: "p2", reason: "hit" });
    expect(b.heldBy).toBeUndefined();
  });

  it("non-authoritative sims never touch the world or other players", () => {
    const { sim, world } = setup(flatIsland(24, 24, BlockType.Dirt), { authoritative: false });
    const a = sim.addPlayer("p1", [10.5, 1.1, 10.5]);
    const b = sim.addPlayer("p2", [11.5, 1.1, 10.5]);
    settle(sim, world);
    world.hit(11, 0, 10, 1, { kind: "mode" });
    const face = yawTo(1, 0);
    const evs = [...tap(sim, world, "p1", "punch", { yaw: face }), ...tap(sim, world, "p1", "grab", { yaw: face })];
    expect(evs).toEqual([]);
    expect(b.knockback).toBe(0);
    expect(b.heldBy).toBeUndefined();
    expect(a.holding.kind).toBe("none");
    expect(world.getStage(11, 0, 10)).toBe(CrackStage.Cracked);
  });
});
