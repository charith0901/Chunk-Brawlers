import { describe, expect, it } from "vitest";
import { BlockType, CrackStage, type ModeHudData, type Vec3 } from "@cb/shared";
import { CAKE_TOP_FEET_Y, DIG_GOAL } from "./islands/layerCake.js";
import { DIG_DEFAULTS, createDigDown, type DigDown, type DigDownOptions } from "./modes/digDown.js";
import { FakeModeContext } from "./testing.js";

function start(ids: string[], opts: DigDownOptions = {}): { ctx: FakeModeContext; mode: DigDown } {
  const mode = createDigDown(opts);
  const ctx = new FakeModeContext(mode.island());
  ids.forEach((id, i) => ctx.addPlayer(id, mode.island().spawns[i]!));
  mode.setup(ctx);
  return { ctx, mode };
}
const put = (ctx: FakeModeContext, id: string, p: Vec3) => {
  ctx.players.get(id)!.pos = [p[0], p[1], p[2]];
};
const G = DIG_GOAL.center;
/** Move a player down through the bottom plane at (x, z) over two ticks. */
function dropThrough(ctx: FakeModeContext, mode: DigDown, id: string, x: number, z: number) {
  put(ctx, id, [x, 0.4, z]);
  ctx.advance(mode, 34);
  put(ctx, id, [x, -0.6, z]);
}
const hud = (ctx: FakeModeContext) => ctx.lastHud as ModeHudData;

describe("M-5 Dig Down: finishing", () => {
  it("defaults and HUD: goal visual, depth scores, status", () => {
    const { ctx, mode } = start(["a", "b"]);
    expect(mode.id).toBe("dig-down");
    expect(mode.durationMs).toBe(DIG_DEFAULTS.durationMs);
    expect(hud(ctx)).toMatchObject({
      visuals: { goal: { center: G, radius: DIG_GOAL.radius } },
      scores: { a: 0, b: 0 },
      scoreLabel: "Depth",
      scoreTarget: 12,
      status: "Dig down to the portal!",
    });
    put(ctx, "a", [G[0] + 0.5, CAKE_TOP_FEET_Y - 5, G[2]]);
    ctx.advance(mode, 100);
    expect(hud(ctx).scores).toEqual({ a: 5, b: 0 });
    expect(hud(ctx).highlightId).toBe("a");
    // Off the side at the same height: not "in" the cake.
    put(ctx, "a", [G[0] + 12, CAKE_TOP_FEET_Y - 5, G[2]]);
    ctx.advance(mode, 100);
    expect(hud(ctx).scores!.a).toBe(0);
  });

  it("dropping out of the bottom inside the goal finishes: 1st, then 2nd; finishers become ghosts above", () => {
    const { ctx, mode } = start(["a", "b", "c", "d"]);
    expect(mode.finishTarget).toBe(3);
    dropThrough(ctx, mode, "b", G[0] + 1, G[2] - 1);
    ctx.advance(mode, 34);
    expect([...mode.finished]).toEqual(["b"]);
    expect(ctx.players.get("b")!.status).toBe("ghost");
    expect(ctx.teleports.at(-1)).toMatchObject({ id: "b" });
    expect(ctx.teleports.at(-1)!.pos[1]).toBeGreaterThan(CAKE_TOP_FEET_Y);
    expect(ctx.announcements.at(-1)).toMatch(/#1/);
    expect(hud(ctx).status).toBe("1/3 through the portal!");
    expect(hud(ctx).scores!.b).toBe(12);
    expect(mode.isFinished(ctx)).toBe(false);
    dropThrough(ctx, mode, "d", G[0], G[2] + 2);
    ctx.advance(mode, 34);
    put(ctx, "a", [G[0], CAKE_TOP_FEET_Y - 3, G[2]]);
    put(ctx, "c", [G[0] + 6, CAKE_TOP_FEET_Y - 1, G[2]]);
    ctx.advance(mode, 34);
    expect(mode.getPlacementTiers(ctx)).toEqual([["b"], ["d"], ["a"], ["c"]]);
    // A late fall event for a finisher changes nothing.
    ctx.fall(mode, "b");
    expect(mode.finishedCount).toBe(2);
  });

  it("players crossing on the same tick tie; 3 finishers end a 4+ player round", () => {
    const { ctx, mode } = start(["a", "b", "c", "d"]);
    put(ctx, "a", [G[0], 0.3, G[2]]);
    put(ctx, "c", [G[0] + 1, 0.3, G[2]]);
    ctx.advance(mode, 34);
    put(ctx, "a", [G[0], -0.7, G[2]]);
    put(ctx, "c", [G[0] + 1, -0.7, G[2]]);
    ctx.advance(mode, 34);
    expect(mode.isFinished(ctx)).toBe(false);
    dropThrough(ctx, mode, "d", G[0], G[2]);
    expect(ctx.advance(mode, 34)).toBe(true);
    expect(mode.getPlacementTiers(ctx)).toEqual([["a", "c"], ["d"], ["b"]]);
  });

  it("in a 2-player round the first finisher ends it; solo rounds end on their finish", () => {
    const two = start(["a", "b"]);
    expect(two.mode.finishTarget).toBe(1);
    dropThrough(two.ctx, two.mode, "b", G[0], G[2]);
    expect(two.ctx.advance(two.mode, 34)).toBe(true);
    expect(two.mode.getPlacements(two.ctx)).toEqual(["b", "a"]);
    const solo = start(["a"]);
    dropThrough(solo.ctx, solo.mode, "a", G[0], G[2]);
    expect(solo.ctx.advance(solo.mode, 34)).toBe(true);
  });

  it("a fall caught only by the fall event still counts if it crossed inside the goal", () => {
    const { ctx, mode } = start(["a", "b"]);
    put(ctx, "a", [G[0], 0.5, G[2]]);
    ctx.advance(mode, 34);
    put(ctx, "a", [G[0], -20.5, G[2]]); // one huge step: the sim reports "fell" before the mode ticks
    ctx.fall(mode, "a");
    expect([...mode.finished]).toEqual(["a"]);
  });
});

describe("M-5 Dig Down: falling off", () => {
  it("off the side (or through a hole outside the goal) respawns on top after 1.5 s, never eliminated", () => {
    const { ctx, mode } = start(["a", "b"]);
    // Through the bottom far from the goal: no finish.
    dropThrough(ctx, mode, "a", G[0] + 7, G[2]);
    ctx.advance(mode, 34);
    expect(mode.finishedCount).toBe(0);
    put(ctx, "a", [G[0] + 7, -21, G[2]]);
    ctx.fall(mode, "a");
    // Off the side.
    put(ctx, "b", [G[0] + 13, -21, G[2]]);
    ctx.fall(mode, "b");
    expect(ctx.eliminated).toEqual([]);
    expect(hud(ctx).scores).toEqual({ a: 0, b: 0 });
    ctx.advance(mode, 1_400);
    expect(ctx.teleports).toHaveLength(0);
    ctx.advance(mode, 200);
    expect(ctx.teleports.map((t) => t.id).sort()).toEqual(["a", "b"]);
    const spawns = mode.island().spawns.map((s) => JSON.stringify(s));
    for (const t of ctx.teleports) {
      expect(spawns).toContain(JSON.stringify(t.pos));
      expect(t.pos[1]).toBe(CAKE_TOP_FEET_Y);
    }
    expect(ctx.players.get("a")!.status).toBe("alive");
    // Teleporting back up is not a crossing.
    ctx.advance(mode, 500);
    expect(mode.finishedCount).toBe(0);
  });

  it("at the timeout unfinished players are ranked by depth; equal depths tie", () => {
    const { ctx, mode } = start(["a", "b", "c"], { durationMs: 5_000 });
    put(ctx, "a", [G[0], CAKE_TOP_FEET_Y - 4, G[2]]);
    put(ctx, "b", [G[0] + 1, CAKE_TOP_FEET_Y - 7, G[2]]);
    put(ctx, "c", [G[0] - 1, CAKE_TOP_FEET_Y - 4, G[2]]);
    expect(ctx.advance(mode, 5_000)).toBe(false);
    expect(mode.getPlacementTiers(ctx)).toEqual([["b"], ["a", "c"]]);
  });
});

describe("M-5 Dig Down: assist", () => {
  function goalLayerStats(ctx: FakeModeContext, y: number) {
    let cracked = 0, solid = 0, glassCracked = 0;
    for (let z = 7; z <= 17; z++)
      for (let x = 7; x <= 17; x++) {
        if (Math.hypot(x + 0.5 - G[0], z + 0.5 - G[2]) > DIG_GOAL.radius) continue;
        const t = ctx.world.getBlock(x, y, z);
        if (t === BlockType.Air) continue;
        const st = ctx.world.getStage(x, y, z);
        if (t === BlockType.Glass) {
          if (st !== CrackStage.Solid) glassCracked++;
          continue;
        }
        solid++;
        if (st === CrackStage.Cracked) cracked++;
      }
    return { cracked, solid, glassCracked };
  }

  it("from 60 s a crack descends one layer per 3 s through the goal column (power 1, Glass skipped)", () => {
    const { ctx, mode } = start(["a"]);
    ctx.advance(mode, 59_900);
    expect(goalLayerStats(ctx, 11).cracked).toBe(0);
    ctx.advance(mode, 200);
    const top = goalLayerStats(ctx, 11);
    expect(top.cracked).toBe(top.solid);
    expect(goalLayerStats(ctx, 10).cracked).toBe(0);
    expect(ctx.lastHud?.status).toMatch(/softening/);
    ctx.advance(mode, 3_000);
    const l10 = goalLayerStats(ctx, 10);
    expect(l10.cracked).toBe(l10.solid);
    expect(l10.glassCracked).toBe(0);
    // Mild: nothing is removed by the assist alone (Dirt/Stone need ≥ 2 hits).
    ctx.advance(mode, 40_000);
    expect(mode.assistLayer).toBeLessThan(0);
    for (let y = 0; y < 12; y++) {
      const s = goalLayerStats(ctx, y);
      expect(s.glassCracked).toBe(0);
      expect(s.solid).toBeGreaterThan(0);
    }
  });

  it("can be turned off", () => {
    const { ctx, mode } = start(["a"], { assistEveryMs: 0 });
    ctx.advance(mode, 60_000);
    expect(goalLayerStats(ctx, 11).cracked).toBe(0);
  });
});
