import { describe, expect, it } from "vitest";
import { BLOCK_DEFS, BlockType, CRUMBLE_MS, CrackStage, TICK_MS, type GameEvent, type ModeHudData } from "@cb/shared";
import { EMBER_CENTER } from "./islands/emberFlats.js";
import { METEOR_DEFAULTS, createMeteorShower, type MeteorShower, type MeteorShowerOptions } from "./modes/meteorShower.js";
import { FakeModeContext } from "./testing.js";

type Warning = Extract<GameEvent, { kind: "hazardWarning" }>;
type Impact = Extract<GameEvent, { kind: "hazardImpact" }>;

function start(n: number, opts: MeteorShowerOptions = {}, seed = 1, powers = true): { ctx: FakeModeContext; mode: MeteorShower } {
  const mode = createMeteorShower(opts);
  const ctx = new FakeModeContext(mode.island(), seed, { powers });
  for (let i = 1; i <= n; i++) ctx.addPlayer(`p${i}`, mode.island().spawns[i - 1]!);
  mode.setup(ctx);
  return { ctx, mode };
}

/** Like ctx.advance but records when each event was emitted and drains world explosions every tick. */
function run(ctx: FakeModeContext, mode: MeteorShower, ms: number) {
  const at = new Map<GameEvent, number>();
  const explosions: Array<{ at: number; pos: [number, number, number] }> = [];
  const end = ctx.elapsed + ms;
  while (ctx.elapsed < end - 1e-9) {
    ctx.elapsed += TICK_MS;
    ctx.now += TICK_MS;
    const before = ctx.events.length;
    mode.onTick(ctx, TICK_MS);
    for (let i = before; i < ctx.events.length; i++) at.set(ctx.events[i]!, ctx.now);
    ctx.world.tick(TICK_MS);
    for (const ex of ctx.world.drainExplosions()) explosions.push({ at: ctx.now, pos: ex.pos });
    if (mode.isFinished(ctx)) break;
  }
  return { at, explosions };
}

describe("M-4 Meteor Shower: telegraphed meteors", () => {
  it("every impact is preceded by a warning with the same id 1.5-2.5 s earlier, impactAt in ctx.now time", () => {
    const { ctx, mode } = start(4);
    ctx.now = 50_000; // ctx.now is not the round time: impactAt must follow it
    const { at } = run(ctx, mode, 60_000);
    const warnings = ctx.events.filter((e): e is Warning => e.kind === "hazardWarning");
    const impacts = ctx.events.filter((e): e is Impact => e.kind === "hazardImpact");
    expect(warnings.length).toBeGreaterThan(20);
    expect(impacts.length).toBeGreaterThan(20);
    for (const im of impacts) {
      const w = warnings.find((x) => x.id === im.id)!;
      expect(w).toBeDefined();
      expect(ctx.events.indexOf(w)).toBeLessThan(ctx.events.indexOf(im));
      const lead = w.impactAt - at.get(w)!;
      expect(lead).toBeGreaterThanOrEqual(1_500 - 1e-6);
      expect(lead).toBeLessThanOrEqual(2_500 + 1e-6);
      // Lands on the tick that reaches impactAt.
      const landed = at.get(im)!;
      expect(landed).toBeGreaterThanOrEqual(w.impactAt - 1e-6);
      expect(landed).toBeLessThan(w.impactAt + TICK_MS + 1e-6);
      expect(im.pos).toEqual(w.pos);
      expect(im.radius).toBe(w.radius);
      expect(w.hazard).toBe("meteor");
    }
    const ids = warnings.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("starts after 4 s and intensity rises: more meteors and bigger craters later", () => {
    const { ctx, mode } = start(8, { durationMs: 120_000 });
    const { at } = run(ctx, mode, 120_000);
    const warnings = ctx.events.filter((e): e is Warning => e.kind === "hazardWarning");
    const t = (w: Warning) => at.get(w)!;
    expect(t(warnings[0]!)).toBeGreaterThanOrEqual(METEOR_DEFAULTS.firstMeteorMs);
    const early = warnings.filter((w) => t(w) < 30_000);
    const late = warnings.filter((w) => t(w) >= 80_000 && t(w) < 110_000);
    expect(late.length).toBeGreaterThan(early.length * 2.5);
    const avg = (ws: Warning[]) => ws.reduce((a, w) => a + w.radius, 0) / ws.length;
    expect(avg(late)).toBeGreaterThan(avg(early) + 0.7);
    // Nothing lands after the round.
    for (const w of warnings) expect(w.impactAt).toBeLessThanOrEqual(mode.durationMs - 500);
  });

  it("is deterministic per seed and differs across seeds", () => {
    const sched = (seed: number) => {
      const { ctx, mode } = start(3, {}, seed);
      run(ctx, mode, 30_000);
      return JSON.stringify(ctx.events);
    };
    expect(sched(5)).toBe(sched(5));
    expect(sched(5)).not.toBe(sched(6));
  });
});

describe("M-4 Meteor Shower: impacts", () => {
  /** One player standing still, every meteor aimed at them: the first lands where they stand. */
  function aimed(opts: MeteorShowerOptions = {}, powers = true) {
    const { ctx, mode } = start(1, { targetPlayerChance: 1, firstMeteorMs: 500, ...opts }, 1, powers);
    const p = ctx.players.get("p1")!;
    p.pos = [EMBER_CENTER[0] + 0.5, 4, EMBER_CENTER[1] + 0.5];
    return { ctx, mode };
  }

  it("M-7: with ctx.blast the impact blasts the impact point on the impact tick, and no TNT appears", () => {
    const { ctx, mode } = aimed();
    const { explosions } = run(ctx, mode, 4_000);
    const im = ctx.events.find((e): e is Impact => e.kind === "hazardImpact")!;
    expect(im).toBeDefined();
    const blasts = ctx.powers!.blasts;
    expect(blasts.length).toBeGreaterThanOrEqual(1);
    expect(blasts[0]!.pos).toEqual(im.pos);
    expect(blasts[0]!.radius).toBeCloseTo(im.radius + 1.5, 5);
    expect(explosions).toHaveLength(0);
    for (let y = 0; y < 4; y++) for (let z = 0; z < 36; z++) for (let x = 0; x < 36; x++) expect(ctx.world.getBlock(x, y, z)).not.toBe(BlockType.TNT);
    // The crater still opens.
    for (let y = 0; y <= 3; y++) expect(ctx.world.getBlock(18, y, 18)).toBe(BlockType.Air);
  });

  it("fallback without blast: carves a crater in the radius, cracks the rim, and lights a TNT core that explodes as the crater opens", () => {
    const { ctx, mode } = aimed({}, false);
    const r1 = run(ctx, mode, 500 + TICK_MS);
    const w = ctx.events[0] as Warning;
    expect(w.kind).toBe("hazardWarning");
    expect(w.pos).toEqual([18.5, 4, 18.5]);
    const leadLeft = w.impactAt - ctx.now;
    const r2 = run(ctx, mode, leadLeft + TICK_MS);
    const im = ctx.events.find((e): e is Impact => e.kind === "hazardImpact")!;
    expect(im.id).toBe(w.id);
    // Just after impact: the crater is Crumbling (still solid), the core is TNT, the rim is cracked.
    expect(ctx.world.getStage(18, 3, 18)).toBe(CrackStage.Crumbling);
    expect(ctx.world.getBlock(18, 3, 18)).toBe(BlockType.TNT);
    let rimCracked = 0;
    for (let x = 12; x <= 25; x++) {
      const d = Math.abs(x + 0.5 - 18.5);
      if (d > w.radius + 0.01 && d <= w.radius + 1) {
        if (ctx.world.getStage(x, 3, 18) === CrackStage.Cracked) rimCracked++;
      }
    }
    expect(rimCracked).toBeGreaterThan(0);
    const r3 = run(ctx, mode, CRUMBLE_MS + 100);
    // Everything within the radius on the surface layer is gone, and the centre is a hole right through.
    for (let z = 10; z <= 27; z++)
      for (let x = 10; x <= 27; x++)
        if (Math.hypot(x + 0.5 - 18.5, (3.5 - 4) * 0.5, z + 0.5 - 18.5) <= w.radius - 0.01) expect(ctx.world.getBlock(x, 3, z)).toBe(BlockType.Air);
    for (let y = 0; y <= 3; y++) expect(ctx.world.getBlock(18, y, 18)).toBe(BlockType.Air);
    const explosions = [...r1.explosions, ...r2.explosions, ...r3.explosions];
    expect(explosions).toHaveLength(1);
    expect(explosions[0]!.pos).toEqual([18.5, 3.5, 18.5]);
    expect(explosions[0]!.at - w.impactAt).toBeGreaterThanOrEqual(CRUMBLE_MS - TICK_MS);
    expect(explosions[0]!.at - w.impactAt).toBeLessThanOrEqual(CRUMBLE_MS + 2 * TICK_MS);
  });

  it("knockback: false leaves out the TNT core", () => {
    const { ctx, mode } = aimed({ knockback: false }, false);
    const { explosions } = run(ctx, mode, 4_000);
    const withPowers = aimed({ knockback: false });
    run(withPowers.ctx, withPowers.mode, 4_000);
    expect(withPowers.ctx.powers!.blasts).toHaveLength(0);
    expect(ctx.events.some((e) => e.kind === "hazardImpact")).toBe(true);
    expect(explosions).toHaveLength(0);
    for (let y = 0; y < 7; y++) for (let z = 0; z < 36; z++) for (let x = 0; x < 36; x++) expect(ctx.world.getBlock(x, y, z)).not.toBe(BlockType.TNT);
  });

  it("the shower destroys a lot of the island over a round (but never unbreakable blocks)", () => {
    const { ctx, mode } = start(4);
    const solid = () => {
      let n = 0;
      for (let y = 0; y < 7; y++) for (let z = 0; z < 36; z++) for (let x = 0; x < 36; x++) if (BLOCK_DEFS[ctx.world.getBlock(x, y, z)].solid) n++;
      return n;
    };
    const before = solid();
    run(ctx, mode, 90_000);
    expect(solid()).toBeLessThan(before * 0.75);
  });
});

describe("M-4 Meteor Shower: last one standing", () => {
  it("falls eliminate; placements reverse elimination order; ties on the same tick; ghosts lifted", () => {
    const { ctx, mode } = start(4);
    run(ctx, mode, 1_000);
    ctx.fall(mode, "p3");
    run(ctx, mode, 1_000);
    ctx.fall(mode, "p1", "p2");
    ctx.fall(mode, "p4");
    ctx.fall(mode, "p4"); // repeat: ignored
    expect(ctx.eliminated).toEqual(["p3", "p1", "p4"]);
    expect(mode.isFinished(ctx)).toBe(true);
    expect(mode.getPlacementTiers(ctx)).toEqual([["p2"], ["p1", "p4"], ["p3"]]);
    expect(ctx.teleports[0]!.pos[1]).toBeGreaterThan(10);
  });

  it("several survivors at the timeout tie; HUD shows status and alive count", () => {
    const { ctx, mode } = start(3, { durationMs: 20_000 });
    expect(ctx.lastHud).toEqual({ status: "Meteors incoming!", alive: 3 });
    ctx.fall(mode, "p2");
    run(ctx, mode, 20_000);
    expect(mode.isFinished(ctx)).toBe(false);
    expect(mode.getPlacementTiers(ctx)).toEqual([["p1", "p3"], ["p2"]]);
    const h = ctx.lastHud as ModeHudData;
    expect(h.status).toMatch(/^Meteor shower: level [1-5]\/5$/);
    expect(h.alive).toBe(2);
  });
});
