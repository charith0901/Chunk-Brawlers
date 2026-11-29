/**
 * M-11: every mode honours configure({ timeScale }). durationMs and the key schedule points scale;
 * scoring targets do not; islands are untouched.
 */
import { describe, expect, it } from "vitest";
import { TICK_MS, type GameEvent, type GameMode } from "@cb/shared";
import { validateIsland } from "./islands/validate.js";
import { BRIDGE_DEFAULTS, createBridgeRush } from "./modes/bridgeRush.js";
import { BUILDER_DEFAULTS, createBuilderPanic } from "./modes/builderPanic.js";
import { DIG_DEFAULTS, createDigDown } from "./modes/digDown.js";
import { POTATO_DEFAULTS, createHotPotato } from "./modes/hotPotato.js";
import { KOTH_DEFAULTS, createKingOfTheHill } from "./modes/kingOfTheHill.js";
import { LBS_DEFAULTS, createLastBlockStanding } from "./modes/lastBlockStanding.js";
import { METEOR_DEFAULTS, createMeteorShower } from "./modes/meteorShower.js";
import { MODE_REGISTRY } from "./registry.js";
import { FakeModeContext } from "./testing.js";
import { isScalableMode } from "./types.js";

const SCALES = [0.6, 1.5] as const;
const ms = (v: number, s: number) => Math.round(v * s);

/** Set up `mode` on its own island with `n` players at the spawns, recording every world.hit by round time. */
function start(mode: GameMode, n = 0, seed = 3) {
  const island = mode.island();
  const ctx = new FakeModeContext(island, seed);
  for (let i = 0; i < n; i++) ctx.addPlayer(`p${i + 1}`, island.spawns[i % island.spawns.length]!);
  const hits: number[] = [];
  const world = ctx.world;
  const hit = world.hit.bind(world);
  world.hit = (x, y, z, power, cause) => {
    hits.push(ctx.elapsed);
    return hit(x, y, z, power, cause);
  };
  mode.setup(ctx);
  return { ctx, hits };
}

/** Advance until `cond` holds (or `maxMs`); returns ctx.elapsed at that point. */
function runUntil(ctx: FakeModeContext, mode: GameMode, cond: () => boolean, maxMs: number): number {
  while (!cond() && ctx.elapsed < maxMs) {
    ctx.elapsed += TICK_MS;
    ctx.now += TICK_MS;
    mode.onTick(ctx, TICK_MS);
    ctx.world.tick(TICK_MS);
  }
  return ctx.elapsed;
}

describe("M-11 every registry mode scales durationMs and keeps a valid island", () => {
  for (const [id, factory] of Object.entries(MODE_REGISTRY)) {
    for (const s of SCALES) {
      it(`${id} at ${s}`, () => {
        const base = factory();
        const m = factory();
        expect(isScalableMode(m)).toBe(true);
        if (!isScalableMode(m)) return;
        m.configure({ timeScale: s });
        expect(m.durationMs).toBe(ms(base.durationMs, s));
        expect(validateIsland(m.island())).toEqual([]);
        expect(m.island()).toEqual(base.island());
        // Setting up and running a few seconds works with the scaled schedule.
        const { ctx } = start(m, 4);
        runUntil(ctx, m, () => false, 3_000);
        expect(m.isFinished(ctx)).toBe(false);
      });
    }
  }

  it("configure is relative to the constructor options, not cumulative; bad scales mean 1", () => {
    const m = createLastBlockStanding();
    m.configure({ timeScale: 0.6 });
    m.configure({ timeScale: 1.5 });
    expect(m.durationMs).toBe(180_000);
    m.configure({ timeScale: Number.NaN });
    expect(m.durationMs).toBe(LBS_DEFAULTS.durationMs);
    const custom = createLastBlockStanding({ durationMs: 60_000, ringDelayMs: 10_000, ringEndMs: 50_000 });
    custom.configure({ timeScale: 0.5 });
    expect([custom.durationMs, custom.ringDelayMs, custom.ringEndMs]).toEqual([30_000, 5_000, 25_000]);
  });
});

describe("M-11 schedule points per mode", () => {
  for (const s of SCALES) {
    describe(`timeScale ${s}`, () => {
      it("Last Block Standing: ring delay and end scale; the first crumble lands at the scaled delay", () => {
        const m = createLastBlockStanding();
        m.configure({ timeScale: s });
        expect(m.ringDelayMs).toBe(ms(LBS_DEFAULTS.ringDelayMs, s));
        expect(m.ringEndMs).toBe(ms(LBS_DEFAULTS.ringEndMs, s));
        const { ctx, hits } = start(m, 2);
        expect(m.radiusAt(m.ringDelayMs)).toBe(m.startRadius);
        expect(m.radiusAt(m.ringEndMs)).toBe(0);
        const at = runUntil(ctx, m, () => hits.length > 0, 200_000);
        expect(at).toBeGreaterThanOrEqual(m.ringDelayMs);
        expect(at).toBeLessThan(m.ringDelayMs + 2 * TICK_MS);
      });

      it("King of the Hill: erosion start scales, the 30 s target does not", () => {
        const m = createKingOfTheHill();
        m.configure({ timeScale: s });
        expect(m.summitCrackDelayMs).toBe(ms(KOTH_DEFAULTS.summitCrackDelayMs, s));
        expect(m.scoreTarget).toBe(KOTH_DEFAULTS.scoreTarget);
        const { ctx, hits } = start(m, 0);
        const at = runUntil(ctx, m, () => hits.length > 0, 200_000);
        expect(at).toBeGreaterThanOrEqual(m.summitCrackDelayMs);
        expect(at).toBeLessThan(m.summitCrackDelayMs + 2 * TICK_MS);
      });

      it("Meteor Shower: first meteor, gaps and ramp scale; warning leads do not", () => {
        const m = createMeteorShower();
        m.configure({ timeScale: s });
        const o = m.opts;
        expect(o.firstMeteorMs).toBe(ms(METEOR_DEFAULTS.firstMeteorMs, s));
        expect(o.rampMs).toBe(ms(METEOR_DEFAULTS.rampMs, s));
        expect(m.intervalAt(0)).toBe(ms(METEOR_DEFAULTS.intervalStartMs, s));
        expect(m.intervalAt(o.rampMs)).toBe(ms(METEOR_DEFAULTS.intervalEndMs, s));
        expect(m.intensityAt(o.rampMs / 2)).toBeCloseTo(0.5);
        expect([o.warnMinMs, o.warnMaxMs]).toEqual([METEOR_DEFAULTS.warnMinMs, METEOR_DEFAULTS.warnMaxMs]);
        const { ctx } = start(m, 2);
        const warned = () => ctx.events.some((e: GameEvent) => e.kind === "hazardWarning");
        const at = runUntil(ctx, m, warned, 200_000);
        expect(at).toBeGreaterThanOrEqual(o.firstMeteorMs);
        expect(at).toBeLessThan(o.firstMeteorMs + 2 * TICK_MS);
        // No meteor lands after the scaled cap.
        runUntil(ctx, m, () => false, m.durationMs);
        for (const met of m.history) expect(met.impactElapsed).toBeLessThanOrEqual(m.durationMs - 500);
      });

      it("Dig Down: the assist starts at the scaled time", () => {
        const m = createDigDown();
        m.configure({ timeScale: s });
        expect(m.assistDelayMs).toBe(ms(DIG_DEFAULTS.assistDelayMs, s));
        expect(m.assistEveryMs).toBe(DIG_DEFAULTS.assistEveryMs);
        const { ctx, hits } = start(m, 0);
        const at = runUntil(ctx, m, () => hits.length > 0, 200_000);
        expect(at).toBeGreaterThanOrEqual(m.assistDelayMs);
        expect(at).toBeLessThan(m.assistDelayMs + 2 * TICK_MS);
      });

      it("Hot Potato: the fuse range scales; the first potato's fuse is in the scaled range", () => {
        const m = createHotPotato();
        m.configure({ timeScale: s });
        expect(m.fuseFor(0, 0)).toBe(ms(POTATO_DEFAULTS.fuseStartMs, s));
        expect(m.fuseFor(0, 1)).toBe(ms(POTATO_DEFAULTS.fuseStartMs - POTATO_DEFAULTS.fuseJitterMs, s));
        expect(m.fuseFor(1, 0)).toBe(ms(POTATO_DEFAULTS.fuseStartMs - POTATO_DEFAULTS.fuseStepMs, s));
        expect(m.fuseFor(50, 0)).toBe(ms(POTATO_DEFAULTS.fuseMinMs, s));
        const { ctx } = start(m, 3);
        runUntil(ctx, m, () => m.potatoes > 0, 10_000);
        expect(m.fuseMs).toBeLessThanOrEqual(ms(POTATO_DEFAULTS.fuseStartMs, s));
        expect(m.fuseMs).toBeGreaterThanOrEqual(ms(POTATO_DEFAULTS.fuseStartMs - POTATO_DEFAULTS.fuseJitterMs, s) - 1e-6);
      });

      it("Bridge Rush: erosion start scales, 3 captures to win does not", () => {
        const m = createBridgeRush();
        m.configure({ timeScale: s });
        expect(m.opts.crackStartMs).toBe(ms(BRIDGE_DEFAULTS.crackStartMs, s));
        expect(m.opts.capturesToWin).toBe(BRIDGE_DEFAULTS.capturesToWin);
        const { ctx, hits } = start(m, 0);
        const at = runUntil(ctx, m, () => hits.length > 0, 200_000);
        expect(at).toBeGreaterThanOrEqual(m.opts.crackStartMs);
        expect(at).toBeLessThan(m.opts.crackStartMs + 2 * TICK_MS);
      });

      it("Builder Panic: the lava curve is time-compressed; grace and refills scale", () => {
        const ref = createBuilderPanic();
        const m = createBuilderPanic();
        m.configure({ timeScale: s });
        expect(m.opts.lavaGraceMs).toBe(ms(BUILDER_DEFAULTS.lavaGraceMs, s));
        expect(m.opts.refillEveryMs).toBe(ms(BUILDER_DEFAULTS.refillEveryMs, s));
        start(ref, 0);
        const { ctx } = start(m, 2);
        for (const t of [0, 10_000, 40_000, 99_000, 160_000, 180_000]) expect(m.lavaAt(t * s)).toBeCloseTo(ref.lavaAt(t), 6);
        expect(m.lavaAt(m.opts.lavaGraceMs)).toBeCloseTo(m.lavaAt(0), 9);
        // The first refill (+4) lands at the scaled interval.
        const before = m.inventoryOf(ctx, "p1");
        const at = runUntil(ctx, m, () => m.inventoryOf(ctx, "p1") > before, 200_000);
        expect(at).toBeGreaterThanOrEqual(m.opts.refillEveryMs);
        expect(at).toBeLessThan(m.opts.refillEveryMs + 2 * TICK_MS);
        expect(m.inventoryOf(ctx, "p1")).toBe(before + BUILDER_DEFAULTS.refillBlocks);
      });
    });
  }
});
