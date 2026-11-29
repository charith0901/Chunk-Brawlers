/**
 * Pure helpers for mode visuals, hazards and thrown things (R-5, R-7). No three.js, no DOM.
 */
import { FALL_Y, PHYSICS } from "@cb/shared";
import { hslToHex } from "./palette.js";

/** A thrown block gives up after this long without a projectileEnd. */
export const PROJECTILE_TIMEOUT_MS = 3000;
/** Height above the target a meteor starts falling from. */
export const METEOR_HEIGHT = 70;
/** Horizontal drift of the meteor's path (per unit of height) so the fall reads as diagonal. */
export const METEOR_SLANT = 0.35;
/** Drop a warning this long after impactAt if no hazardImpact ever arrives. */
export const WARNING_GRACE_MS = 1500;

/**
 * Ballistic arc, written into `out` (no allocation): pos + vel·t + ½·g·t² (gravity on y only).
 * `tSec` in seconds, `g` defaults to PHYSICS.gravity (negative = down).
 */
export function arcPosition(
  out: [number, number, number] | Float32Array | number[],
  pos: readonly number[], vel: readonly number[], tSec: number, g: number = PHYSICS.gravity,
): void {
  out[0] = (pos[0] ?? 0) + (vel[0] ?? 0) * tSec;
  out[1] = (pos[1] ?? 0) + (vel[1] ?? 0) * tSec + 0.5 * g * tSec * tSec;
  out[2] = (pos[2] ?? 0) + (vel[2] ?? 0) * tSec;
}

/** Should a locally simulated projectile be removed (no projectileEnd yet)? */
export function projectileExpired(ageMs: number, y: number, timeoutMs = PROJECTILE_TIMEOUT_MS, fallY = FALL_Y): boolean {
  return ageMs >= timeoutMs || y < fallY;
}

/**
 * Hazard warning progress 0..1 in server time: 0 when the warning arrived (`startServerMs`),
 * 1 at `impactAt`. A warning that arrives late (impactAt ≤ start) is already at 1.
 */
export function warningProgress(nowServerMs: number, startServerMs: number, impactAt: number): number {
  const lead = impactAt - startServerMs;
  if (!(lead > 0)) return 1;
  const p = (nowServerMs - startServerMs) / lead;
  return p <= 0 ? 0 : p >= 1 ? 1 : p;
}

/** Has a warning outlived its impact time plus grace (the hazardImpact never came)? */
export function warningStale(nowServerMs: number, impactAt: number, graceMs = WARNING_GRACE_MS): boolean {
  return nowServerMs > impactAt + graceMs;
}

/**
 * Meteor position for a warning at `progress` (0..1), into `out`. It falls along a slanted line from
 * METEOR_HEIGHT above the target and lands exactly on it at progress 1. Accelerates (progress²) so
 * it lingers high up early and slams in at the end. `slantDir` = horizontal unit-ish direction (x, z).
 */
export function meteorPosition(
  out: [number, number, number] | number[],
  target: readonly number[], progress: number, slantX = 0.6, slantZ = 0.8, height = METEOR_HEIGHT,
): void {
  const p = progress <= 0 ? 0 : progress >= 1 ? 1 : progress;
  const remain = 1 - p * p;
  const h = height * remain;
  out[0] = (target[0] ?? 0) + slantX * METEOR_SLANT * h;
  out[1] = (target[1] ?? 0) + h;
  out[2] = (target[2] ?? 0) + slantZ * METEOR_SLANT * h;
}

/** Target-decal scale (fraction of the hazard radius) for a warning progress: grows from 0.25 to 1. */
export function warningDecalScale(progress: number): number {
  const p = progress <= 0 ? 0 : progress >= 1 ? 1 : progress;
  return 0.25 + 0.75 * p;
}

export const ZONE_GOLD = 0xffc93c;
export const ZONE_CONTEST = 0xff3b3b;

/**
 * KotH zone colour (sRGB hex): gold when free, the owner's skin colour when owned, and flashing
 * between gold and red (4 Hz) when contested.
 */
export function zoneColor(ownerHex: number | null, contested: boolean, timeMs: number): number {
  if (contested) return Math.floor(timeMs / 125) % 2 === 0 ? ZONE_CONTEST : ZONE_GOLD;
  return ownerHex ?? ZONE_GOLD;
}

/** Frame-rate independent approach of `current` toward `target` (rate per second). */
export function approach(current: number, target: number, rate: number, dtMs: number): number {
  const k = 1 - Math.exp(-rate * dtMs / 1000);
  return current + (target - current) * k;
}

/** Meteor glow colour (hex) heating up as it nears impact. */
export function meteorGlow(progress: number): number {
  const p = progress <= 0 ? 0 : progress >= 1 ? 1 : progress;
  return hslToHex(0.08 - 0.05 * p, 1, 0.5 + 0.15 * p);
}
