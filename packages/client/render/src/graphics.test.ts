import { describe, expect, it } from "vitest";
import {
  DEFAULT_BASE, DEFAULT_GRAPHICS, GRAPHICS_QUALITIES, QUALITY_PRESETS, addShakeTrauma, resolveBudgets, resolveGraphics, scaleCap,
} from "./graphics.js";

describe("quality presets (R-9)", () => {
  it("high is today's defaults", () => {
    const b = resolveBudgets("high", DEFAULT_BASE, 3);
    expect(b).toMatchObject({
      shadows: true, shadowMapSize: 2048, pixelRatio: 2, maxRemeshPerFrame: 4,
      maxPuffsPerFrame: 48, maxPopsPerFrame: 24, maxParticles: 1500, effectScale: 1, cloudFraction: 1,
    });
    expect(resolveBudgets("high", DEFAULT_BASE, 1.25).pixelRatio).toBe(1.25);
  });

  it("medium: shadows on with a smaller map, pixel ratio ≤ 1.5, ~70% caps", () => {
    const b = resolveBudgets("medium", DEFAULT_BASE, 3);
    expect(b.shadows).toBe(true);
    expect(b.shadowMapSize).toBeLessThan(2048);
    expect(b.pixelRatio).toBe(1.5);
    expect(resolveBudgets("medium", DEFAULT_BASE, 1).pixelRatio).toBe(1);
    expect(b.maxParticles).toBe(1050);
    expect(b.maxPuffsPerFrame).toBe(34);
    expect(b.maxPopsPerFrame).toBe(17);
  });

  it("low: no shadows, pixel ratio 1, ~35% caps, 2 remeshes, fewer clouds/debris", () => {
    const b = resolveBudgets("low", DEFAULT_BASE, 3);
    expect(b.shadows).toBe(false);
    expect(b.pixelRatio).toBe(1);
    expect(b.maxRemeshPerFrame).toBe(2);
    expect(b.maxParticles).toBe(525);
    expect(b.maxPuffsPerFrame).toBe(17);
    expect(b.maxPopsPerFrame).toBe(8);
    expect(b.effectScale).toBeCloseTo(0.35);
    expect(b.cloudFraction).toBeLessThan(0.5);
  });

  it("presets are monotonic low ≤ medium ≤ high", () => {
    const [lo, me, hi] = GRAPHICS_QUALITIES.map((q) => QUALITY_PRESETS[q]);
    for (const k of ["shadowMapSize", "pixelRatioCap", "effectScale", "maxRemeshPerFrame", "cloudFraction"] as const) {
      expect(lo![k]).toBeLessThanOrEqual(me![k]);
      expect(me![k]).toBeLessThanOrEqual(hi![k]);
    }
  });

  it("creation options are the high values; explicit shadows:false and pixelRatio always win", () => {
    const base = { ...DEFAULT_BASE, shadows: false, pixelRatio: 1.75, maxRemeshPerFrame: 1, maxPuffsPerFrame: 10 };
    const hi = resolveBudgets("high", base, 3);
    expect(hi.shadows).toBe(false);
    expect(hi.pixelRatio).toBe(1.75);
    expect(hi.maxRemeshPerFrame).toBe(1);
    expect(resolveBudgets("low", base, 3).maxPuffsPerFrame).toBe(4);
    expect(resolveBudgets("low", base, 3).pixelRatio).toBe(1.75);
    expect(resolveBudgets("high", { ...DEFAULT_BASE, maxRemeshPerFrame: 9 }, 1).maxRemeshPerFrame).toBe(9);
    expect(resolveBudgets("low", { ...DEFAULT_BASE, maxRemeshPerFrame: 9 }, 1).maxRemeshPerFrame).toBe(2);
  });

  it("bad device pixel ratios fall back to 1; caps never hit 0", () => {
    expect(resolveBudgets("high", DEFAULT_BASE, NaN).pixelRatio).toBe(1);
    expect(resolveBudgets("high", DEFAULT_BASE, 0).pixelRatio).toBe(1);
    expect(scaleCap(1, 0.35)).toBe(1);
    expect(scaleCap(100, 0.35)).toBe(35);
  });
});

describe("resolveGraphics", () => {
  it("defaults to high with shake, merges partial options, ignores junk", () => {
    expect(DEFAULT_GRAPHICS).toEqual({ quality: "high", screenShake: true });
    expect(resolveGraphics(DEFAULT_GRAPHICS, undefined)).toEqual(DEFAULT_GRAPHICS);
    expect(resolveGraphics(DEFAULT_GRAPHICS, { quality: "low" })).toEqual({ quality: "low", screenShake: true });
    expect(resolveGraphics({ quality: "low", screenShake: true }, { screenShake: false })).toEqual({ quality: "low", screenShake: false });
    expect(resolveGraphics(DEFAULT_GRAPHICS, { quality: "ultra" as never, screenShake: "no" as never })).toEqual(DEFAULT_GRAPHICS);
  });
  it("returns a fresh object (callers can't mutate the defaults)", () => {
    expect(resolveGraphics(DEFAULT_GRAPHICS, {})).not.toBe(DEFAULT_GRAPHICS);
  });
});

describe("screen-shake gate", () => {
  it("adds trauma with falloff, clamped to 0..1", () => {
    expect(addShakeTrauma(0, 0.7, 1, true)).toBeCloseTo(0.7);
    expect(addShakeTrauma(0.2, 0.4, 0.5, true)).toBeCloseTo(0.4);
    expect(addShakeTrauma(0.9, 0.9, 1, true)).toBe(1);
    expect(addShakeTrauma(0, 1, -3, true)).toBe(0);
  });
  it("disabled: every source leaves trauma at 0", () => {
    for (const [cur, amt, f] of [[0, 0.7, 1], [0.5, 0.9, 1], [1, 0.25, 0.3]] as const) expect(addShakeTrauma(cur, amt, f, false)).toBe(0);
  });
});
