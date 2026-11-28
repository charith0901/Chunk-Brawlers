import { beforeAll, describe, expect, it } from "vitest";
import { BlockType, COMBAT, CrackStage, TICK_MS } from "@cb/shared";
import { initPhysics } from "./physics.js";
import { flatIsland, input, makeIsland, run, settle, setup, tap, yawTo } from "./testUtil.js";
import type { SimEvent } from "./types.js";

beforeAll(() => initPhysics());

/** p1 at (10,·,16) facing +X, p2 one block in front. */
function duel(type: BlockType = BlockType.Bedrock) {
  const env = setup(flatIsland(48, 32, type));
  const a = env.sim.addPlayer("p1", [10, 1.1, 16]);
  const b = env.sim.addPlayer("p2", [11.2, 1.1, 16]);
  settle(env.sim, env.world);
  return { ...env, a, b, face: yawTo(1, 0) };
}

const ofKind = <K extends SimEvent["kind"]>(evs: SimEvent[], kind: K) =>
  evs.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === kind);

describe("G-3 punch", () => {
  it("hits the player in front: knockback in facing direction with lift, damage added", () => {
    const { sim, world, a, b, face } = duel();
    const evs = tap(sim, world, "p1", "punch", { yaw: face });
    const hits = ofKind(evs, "punchHit");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ attackerId: "p1", targetId: "p2", source: "punch", force: COMBAT.punchBaseKnockback, knockback: COMBAT.punchDamagePercent });
    expect(b.knockback).toBe(COMBAT.punchDamagePercent);
    expect(b.vel[0]).toBeGreaterThan(0);
    expect(b.anim).toBe("stunned");
    expect(b.grounded).toBe(false);
    expect(a.knockback).toBe(0);
    // no block was hit when a player was
    expect(ofKind(evs, "blockHit")).toHaveLength(0);
  });

  it("knockback grows with accumulated %", () => {
    const distanceAt = (pct: number) => {
      const { sim, world, b, face } = duel();
      b.knockback = pct;
      const x0 = b.pos[0];
      tap(sim, world, "p1", "punch", { yaw: face });
      run(sim, world, 60);
      return b.pos[0] - x0;
    };
    const d0 = distanceAt(0);
    const d50 = distanceAt(50);
    const d150 = distanceAt(150);
    expect(d0).toBeGreaterThan(0.3);
    expect(d50).toBeGreaterThan(d0 * 1.3);
    expect(d150).toBeGreaterThan(d50 * 1.3);
    // force formula
    const { sim, world, b, face } = duel();
    b.knockback = 100;
    const [hit] = ofKind(tap(sim, world, "p1", "punch", { yaw: face }), "punchHit");
    expect(hit!.force).toBeCloseTo(COMBAT.punchBaseKnockback + 100 * COMBAT.knockbackScaling, 9);
    expect(hit!.knockback).toBe(100 + COMBAT.punchDamagePercent);
  });

  it("auto-aim snaps to a target inside the cone, ignores ones outside", () => {
    const { sim, world, a, b } = duel();
    // Target is at +X; facing 0.3 rad off still hits and snaps yaw.
    const aimAt = yawTo(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
    sim.applyInput("p1", input({ punch: true, yaw: yawTo(1, 0) + 0.3 }));
    const evs = run(sim, world, 1);
    expect(ofKind(evs, "punchHit")).toHaveLength(1);
    expect(a.yaw).toBeCloseTo(aimAt, 6);
    expect(b.vel[2]).toBeCloseTo(0, 6); // knocked straight along the snapped direction

    const d = duel();
    const miss = tap(d.sim, d.world, "p1", "punch", { yaw: yawTo(0, -1) }); // facing -Z, 90° off
    expect(ofKind(miss, "punchHit")).toHaveLength(0);
  });

  it("respects the cooldown", () => {
    const { sim, world, face } = duel();
    const n = (evs: SimEvent[]) => ofKind(evs, "punchHit").length;
    expect(n(tap(sim, world, "p1", "punch", { yaw: face }))).toBe(1);
    expect(n(tap(sim, world, "p1", "punch", { yaw: face }))).toBe(0);
    run(sim, world, Math.ceil(COMBAT.punchCooldownMs / TICK_MS));
    // p2 flew away; bring it back in front
    sim.teleport("p2", [11.2, 1.05, 16]);
    run(sim, world, 5);
    expect(n(tap(sim, world, "p1", "punch", { yaw: face }))).toBe(1);
  });

  it("with nobody in reach, cracks the block in front (cause punch)", () => {
    // Floor y=0, a wall at x=12 (y=1..2).
    const island = makeIsland([24, 4, 24], (x, y) => (y === 0 || (x === 12 && y <= 2) ? BlockType.Stone : BlockType.Air));
    const { sim, world } = setup(island);
    sim.addPlayer("p1", [11, 1.1, 10.5]);
    settle(sim, world);
    const evs = tap(sim, world, "p1", "punch", { yaw: yawTo(1, 0) });
    const [bh] = ofKind(evs, "blockHit");
    expect(bh).toMatchObject({ playerId: "p1", pos: [12, 1, 10], cause: { kind: "punch", playerId: "p1" } });
    expect(bh!.deltas).toEqual([[12, 1, 10, BlockType.Stone, CrackStage.Cracked]]);
    expect(world.getStage(12, 1, 10)).toBe(CrackStage.Cracked);
  });

  it("with no wall, the punch cracks the floor just ahead", () => {
    const { sim, world } = setup(flatIsland(24, 24, BlockType.Dirt));
    sim.addPlayer("p1", [10.5, 1.1, 10.5]);
    settle(sim, world);
    const [bh] = ofKind(tap(sim, world, "p1", "punch", { yaw: yawTo(1, 0) }), "blockHit");
    expect(bh!.pos[1]).toBe(0);
    expect(bh!.pos[0]).toBeGreaterThanOrEqual(11);
    expect(world.getStage(bh!.pos[0], 0, bh!.pos[2])).toBe(CrackStage.Cracked);
  });

  it("punch while airborne is a ground pound that cracks a small crater", () => {
    const { sim, world } = setup(flatIsland(24, 24, BlockType.Dirt));
    const s = sim.addPlayer("p1", [10.5, 1.1, 10.5]);
    settle(sim, world);
    tap(sim, world, "p1", "jump");
    run(sim, world, 5);
    sim.applyInput("p1", input({ punch: true }));
    run(sim, world, 1);
    expect(s.anim).toBe("pound");
    const evs = run(sim, world, 30);
    const pound = ofKind(evs, "pound");
    expect(pound).toHaveLength(1);
    const hits = ofKind(evs, "blockHit");
    expect(hits.length).toBeGreaterThanOrEqual(1);
    for (const h of hits) expect(h.cause).toEqual({ kind: "pound", playerId: "p1" });
    expect(hits.map((h) => h.pos)).toContainEqual([10, 0, 10]);
    expect(world.getStage(10, 0, 10)).toBe(CrackStage.Cracked);
  });

  it("knocked off the island: fell event credits the attacker", () => {
    // Small platform; p2 at the edge.
    const { sim, world } = setup(flatIsland(6, 6, BlockType.Bedrock));
    sim.addPlayer("p1", [4, 1.1, 3]);
    const b = sim.addPlayer("p2", [5.2, 1.1, 3]);
    settle(sim, world);
    b.knockback = 200;
    const evs = [...tap(sim, world, "p1", "punch", { yaw: yawTo(1, 0) }), ...run(sim, world, 150)];
    expect(ofKind(evs, "fell")).toEqual([{ kind: "fell", playerId: "p2", byId: "p1", cause: "punch" }]);
  });

  it("explosions knock players back and are credited", () => {
    const { sim, world } = setup(flatIsland(24, 24, BlockType.Bedrock));
    const s = sim.addPlayer("p2", [12, 1.1, 12]);
    settle(sim, world);
    const evs = sim.applyExplosion({ pos: [10.5, 1.5, 12.5], radius: 2, cause: { kind: "explosion", sourcePlayerId: "p1" } });
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ kind: "blastHit", targetId: "p2", byId: "p1" });
    expect(s.vel[0]).toBeGreaterThan(0);
    expect(s.knockback).toBeGreaterThan(0);
  });
});
