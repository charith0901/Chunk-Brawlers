import { FALL_Y, PHYSICS } from "@cb/shared";
import { describe, expect, it } from "vitest";
import {
  METEOR_HEIGHT, PROJECTILE_TIMEOUT_MS, ZONE_CONTEST, ZONE_GOLD, approach, arcPosition, meteorPosition,
  projectileExpired, warningDecalScale, warningProgress, warningStale, zoneColor,
} from "./modefx.js";

describe("arcPosition (R-7)", () => {
  it("matches pos + vel·t + ½·g·t² with PHYSICS.gravity on y only", () => {
    const out: [number, number, number] = [0, 0, 0];
    const pos = [1, 5, -2], vel = [4, 10, -3];
    for (const t of [0, 0.1, 0.5, 1.25]) {
      arcPosition(out, pos, vel, t);
      expect(out[0]).toBeCloseTo(1 + 4 * t, 10);
      expect(out[1]).toBeCloseTo(5 + 10 * t + 0.5 * PHYSICS.gravity * t * t, 10);
      expect(out[2]).toBeCloseTo(-2 - 3 * t, 10);
    }
  });

  it("peaks when vertical velocity reaches zero", () => {
    const out = [0, 0, 0];
    const vy = 12;
    const tPeak = -vy / PHYSICS.gravity;
    arcPosition(out, [0, 0, 0], [0, vy, 0], tPeak);
    const peak = out[1]!;
    arcPosition(out, [0, 0, 0], [0, vy, 0], tPeak - 0.05);
    expect(out[1]!).toBeLessThan(peak);
    arcPosition(out, [0, 0, 0], [0, vy, 0], tPeak + 0.05);
    expect(out[1]!).toBeLessThan(peak);
    expect(peak).toBeCloseTo((vy * vy) / (-2 * PHYSICS.gravity), 10);
  });

  it("writes into the given array without allocating a new one", () => {
    const out = new Float32Array(3);
    arcPosition(out, [0, 0, 0], [1, 0, 0], 2, 0);
    expect(Array.from(out)).toEqual([2, 0, 0]);
  });
});

describe("projectileExpired (R-7)", () => {
  it("times out after 3 s or below FALL_Y", () => {
    expect(projectileExpired(0, 10)).toBe(false);
    expect(projectileExpired(PROJECTILE_TIMEOUT_MS - 1, 10)).toBe(false);
    expect(projectileExpired(PROJECTILE_TIMEOUT_MS, 10)).toBe(true);
    expect(projectileExpired(100, FALL_Y - 0.01)).toBe(true);
    expect(projectileExpired(100, FALL_Y + 0.01)).toBe(false);
  });
});

describe("hazard warning timing (R-5)", () => {
  it("progress runs 0 → 1 from arrival to impactAt, clamped", () => {
    expect(warningProgress(1000, 1000, 3000)).toBe(0);
    expect(warningProgress(2000, 1000, 3000)).toBeCloseTo(0.5);
    expect(warningProgress(3000, 1000, 3000)).toBe(1);
    expect(warningProgress(9000, 1000, 3000)).toBe(1);
    expect(warningProgress(500, 1000, 3000)).toBe(0);
  });

  it("a late warning (impactAt already passed) is fully grown", () => {
    expect(warningProgress(5000, 5000, 4000)).toBe(1);
    expect(warningProgress(5000, 5000, 5000)).toBe(1);
  });

  it("is stale only after impactAt + grace", () => {
    expect(warningStale(3000, 3000)).toBe(false);
    expect(warningStale(4400, 3000)).toBe(false);
    expect(warningStale(4600, 3000)).toBe(true);
  });

  it("meteor starts high, falls monotonically and lands exactly on the target", () => {
    const target = [10, 4, -6];
    const out = [0, 0, 0];
    meteorPosition(out, target, 0, 0.6, 0.8);
    expect(out[1]).toBeCloseTo(4 + METEOR_HEIGHT);
    let prev = Infinity;
    for (let p = 0; p <= 1.0001; p += 0.1) {
      meteorPosition(out, target, p, 0.6, 0.8);
      expect(out[1]!).toBeLessThanOrEqual(prev);
      prev = out[1]!;
    }
    meteorPosition(out, target, 1, 0.6, 0.8);
    expect(out).toEqual([10, 4, -6]);
  });

  it("decal grows from a quarter to the full radius", () => {
    expect(warningDecalScale(0)).toBeCloseTo(0.25);
    expect(warningDecalScale(1)).toBe(1);
    expect(warningDecalScale(2)).toBe(1);
    expect(warningDecalScale(0.5)).toBeGreaterThan(0.25);
  });
});

describe("zoneColor (R-5)", () => {
  it("gold when free, owner colour when owned, flashing when contested", () => {
    expect(zoneColor(null, false, 0)).toBe(ZONE_GOLD);
    expect(zoneColor(0x123456, false, 0)).toBe(0x123456);
    const seen = new Set<number>();
    for (let t = 0; t < 1000; t += 50) seen.add(zoneColor(0x123456, true, t));
    expect(seen).toEqual(new Set([ZONE_GOLD, ZONE_CONTEST]));
  });
});

describe("approach", () => {
  it("moves toward the target independent of frame rate", () => {
    let a = 0, b = 0;
    for (let i = 0; i < 60; i++) a = approach(a, 10, 5, 1000 / 60);
    for (let i = 0; i < 30; i++) b = approach(b, 10, 5, 1000 / 30);
    expect(a).toBeCloseTo(b, 6);
    expect(a).toBeGreaterThan(9.9);
    expect(approach(3, 3, 5, 16)).toBe(3);
  });
});
