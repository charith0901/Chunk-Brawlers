/** G-5: Sim API for modes (giveBlock, clearHolding, setCatchable, blast) and the extended events. */
import { beforeAll, describe, expect, it } from "vitest";
import { BlockType } from "@cb/shared";
import { initPhysics } from "./physics.js";
import { flatIsland, input, run, settle, setup, tap, yawTo } from "./testUtil.js";
import type { SimEvent } from "./types.js";

beforeAll(() => initPhysics());

const ofKind = <K extends SimEvent["kind"]>(evs: SimEvent[], kind: K) =>
  evs.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === kind);

function pair(gap = 3) {
  const env = setup(flatIsland(48, 32, BlockType.Bedrock));
  const a = env.sim.addPlayer("p1", [10, 1, 16]);
  const b = env.sim.addPlayer("p2", [10 + gap, 1, 16]);
  settle(env.sim, env.world);
  return { ...env, a, b, face: yawTo(1, 0) };
}

describe("G-5 giveBlock / clearHolding", () => {
  it("giveBlock puts a block in empty hands, then replaces it (old block drops)", () => {
    const { sim, world, a } = pair();
    sim.giveBlock("p1", BlockType.TNT);
    expect(a.holding).toEqual({ kind: "block", blockType: BlockType.TNT });
    sim.giveBlock("p1", BlockType.Stone);
    expect(a.holding).toEqual({ kind: "block", blockType: BlockType.Stone });
    expect(sim.projectiles().map((p) => p.blockType)).toEqual([BlockType.TNT]); // the old one dropped
    run(sim, world, 1);
    expect(a.anim).toBe("carry");
  });

  it("giveBlock releases a carried player", () => {
    const { sim, world, a, b, face } = pair(1);
    tap(sim, world, "p1", "grab", { yaw: face });
    expect(b.heldBy).toBe("p1");
    sim.giveBlock("p1", BlockType.TNT);
    expect(b.heldBy).toBeUndefined();
    expect(a.holding).toEqual({ kind: "block", blockType: BlockType.TNT });
  });

  it("clearHolding deletes a held block (no projectile) and releases a carried player", () => {
    const { sim, world, a, b, face } = pair(1);
    sim.giveBlock("p1", BlockType.TNT);
    sim.clearHolding("p1");
    expect(a.holding).toEqual({ kind: "none" });
    expect(sim.projectiles()).toEqual([]);

    tap(sim, world, "p1", "grab", { yaw: face });
    expect(b.heldBy).toBe("p1");
    sim.clearHolding("p1");
    expect(a.holding).toEqual({ kind: "none" });
    expect(b.heldBy).toBeUndefined();
    sim.clearHolding("p1"); // no-op
  });

  it("thrown events carry the projectile id", () => {
    const { sim, world, face } = pair();
    sim.giveBlock("p1", BlockType.Stone);
    const evs = tap(sim, world, "p1", "grab", { yaw: face });
    const [thrown] = ofKind(evs, "thrown");
    const [proj] = sim.projectiles();
    expect(proj).toBeDefined();
    expect(thrown!.projectileId).toBe(proj!.id);
  });
});

describe("G-5 catchable blocks", () => {
  it("a catchable block is caught: holding transfers, caught event with attribution, no damage", () => {
    const { sim, world, a, b, face } = pair(3);
    sim.setCatchable([BlockType.TNT]);
    sim.giveBlock("p1", BlockType.TNT);
    const evs = [...tap(sim, world, "p1", "grab", { yaw: face }), ...run(sim, world, 30)];
    const projId = ofKind(evs, "thrown")[0]!.projectileId!;
    expect(ofKind(evs, "caught")).toEqual([{ kind: "caught", playerId: "p2", throwerId: "p1", blockType: BlockType.TNT, projectileId: projId }]);
    const [end] = ofKind(evs, "projectileEnd");
    expect(end).toMatchObject({ projectileId: projId, blockType: BlockType.TNT, throwerId: "p1", caught: true });
    expect(ofKind(evs, "punchHit")).toEqual([]);
    expect(ofKind(evs, "blockHit")).toEqual([]);
    expect(b.knockback).toBe(0);
    expect(Math.abs(b.vel[0])).toBeLessThan(1e-9);
    expect(b.holding).toEqual({ kind: "block", blockType: BlockType.TNT });
    expect(a.holding).toEqual({ kind: "none" });
    expect(sim.projectiles()).toEqual([]);

    // Pass it back.
    const back = [...tap(sim, world, "p2", "grab", { yaw: yawTo(-1, 0) }), ...run(sim, world, 30)];
    expect(ofKind(back, "caught")).toMatchObject([{ playerId: "p1", throwerId: "p2" }]);
    expect(a.holding).toEqual({ kind: "block", blockType: BlockType.TNT });
  });

  it("non-catchable blocks still smash and knock back; projectileEnd says not caught", () => {
    const { sim, world, b, face } = pair(3);
    sim.setCatchable([BlockType.TNT]);
    sim.giveBlock("p1", BlockType.Stone);
    const evs = [...tap(sim, world, "p1", "grab", { yaw: face }), ...run(sim, world, 30)];
    expect(ofKind(evs, "caught")).toEqual([]);
    expect(ofKind(evs, "punchHit")).toMatchObject([{ attackerId: "p1", targetId: "p2", source: "thrownBlock" }]);
    expect(ofKind(evs, "projectileEnd")[0]).toMatchObject({ blockType: BlockType.Stone, throwerId: "p1", caught: false });
    expect(b.knockback).toBeGreaterThan(0);
    expect(b.holding.kind).toBe("none");
  });

  it("a catchable block landing on terrain behaves as before (blockHit, not caught)", () => {
    const { sim, world, face } = pair(30); // p2 far out of the way
    sim.setCatchable([BlockType.TNT]);
    sim.giveBlock("p1", BlockType.TNT);
    const evs = [...tap(sim, world, "p1", "grab", { yaw: face }), ...run(sim, world, 60)];
    expect(ofKind(evs, "caught")).toEqual([]);
    expect(ofKind(evs, "blockHit").length).toBe(1);
    expect(ofKind(evs, "projectileEnd")[0]).toMatchObject({ blockType: BlockType.TNT, caught: false });
  });

  it("the thrower can't catch their own block at once, but can after ~150 ms", () => {
    const { sim, world, a } = pair(30);
    sim.setCatchable([BlockType.TNT]);
    // Dropped from overhead with no velocity: it falls through the thrower's own body.
    sim.giveBlock("p1", BlockType.TNT);
    sim.giveBlock("p1", BlockType.Stone); // TNT drops at feet + 1, inside p1's box
    sim.clearHolding("p1");
    const evs = run(sim, world, 2); // < 150 ms: no self-catch
    expect(ofKind(evs, "caught")).toEqual([]);
    const later = run(sim, world, 20);
    expect(ofKind(later, "caught")).toMatchObject([{ playerId: "p1", throwerId: "p1" }]);
    expect(a.holding).toEqual({ kind: "block", blockType: BlockType.TNT });
  });

  it("setCatchable([]) turns catching off again", () => {
    const { sim, world, b, face } = pair(3);
    sim.setCatchable([BlockType.TNT]);
    sim.setCatchable([]);
    sim.giveBlock("p1", BlockType.TNT);
    const evs = [...tap(sim, world, "p1", "grab", { yaw: face }), ...run(sim, world, 30)];
    expect(ofKind(evs, "caught")).toEqual([]);
    expect(b.knockback).toBeGreaterThan(0);
  });
});

describe("G-5 blast", () => {
  it("knocks back nearby players with credit and scales with power, without touching blocks", () => {
    const one = pair(20);
    const evs = one.sim.blast([12, 1.5, 16], 2, { byId: "p9" });
    expect(evs).toMatchObject([{ kind: "blastHit", targetId: "p1", byId: "p9" }]);
    const f1 = (evs[0] as Extract<SimEvent, { kind: "blastHit" }>).force;
    expect(one.a.vel[0]).toBeLessThan(0);

    const two = pair(20);
    const strong = two.sim.blast([12, 1.5, 16], 2, { power: 2 });
    expect((strong[0] as Extract<SimEvent, { kind: "blastHit" }>).force).toBeCloseTo(f1 * 2, 9);
    expect(strong[0]).not.toHaveProperty("byId");
    expect(two.world.getBlock(12, 0, 16)).toBe(BlockType.Bedrock);
  });

  it("is a no-op on the non-authoritative sim", () => {
    const { sim } = setup(flatIsland(), { authoritative: false });
    const a = sim.addPlayer("p1", [10, 1, 10]);
    expect(sim.blast([10, 1.5, 10], 3)).toEqual([]);
    expect(a.vel).toEqual([0, 0, 0]);
    sim.applyInput("p1", input());
  });
});
