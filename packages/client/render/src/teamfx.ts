/**
 * Pure helpers for R-8: team colours, flag placement on a carrier, held-TNT detection and
 * block-placement detection from world deltas. No three.js, no DOM.
 */
import { BlockType, CrackStage, type Holding, type ModeVisuals } from "@cb/shared";
import type { BlockChange } from "./tracker.js";

/** Used when a mode sends a team index without a matching entry in `colors`. */
export const FALLBACK_TEAM_COLORS: readonly number[] = [0xe84545, 0x3d7bff, 0x3ccf6a, 0xffc23d, 0xb25cff, 0x2fd6d0];

/** Colour (sRGB hex) of a team index, falling back to a fixed palette when `colors` lacks it. */
export function teamColor(teams: NonNullable<ModeVisuals["teams"]>, team: number): number {
  const c = teams.colors[team];
  if (typeof c === "number" && Number.isFinite(c)) return c;
  const n = FALLBACK_TEAM_COLORS.length;
  return FALLBACK_TEAM_COLORS[((Math.floor(team) % n) + n) % n]!;
}

/** Team colour of a player, or null when there are no teams or the player has none. */
export function playerTeamColor(teams: ModeVisuals["teams"] | null | undefined, playerId: string): number | null {
  if (!teams) return null;
  const t = teams.byPlayer[playerId];
  if (typeof t !== "number" || !Number.isFinite(t) || t < 0) return null;
  return teamColor(teams, t);
}

/** Flag pole base offset on the carrier: behind the back, at shoulder-blade height. */
export const FLAG_BACK_OFFSET = 0.32;
export const FLAG_BACK_HEIGHT = 0.75;

/**
 * Where a carried flag's pole base sits, written into `out` (no allocation): `feet` plus an offset
 * behind the player. Yaw 0 faces −Z, so "behind" is +Z rotated by yaw: (sin yaw, 0, cos yaw).
 */
export function flagOnCarrier(
  out: [number, number, number] | number[] | Float32Array,
  feet: readonly number[], yaw: number,
  back = FLAG_BACK_OFFSET, height = FLAG_BACK_HEIGHT,
): void {
  out[0] = (feet[0] ?? 0) + Math.sin(yaw) * back;
  out[1] = (feet[1] ?? 0) + height;
  out[2] = (feet[2] ?? 0) + Math.cos(yaw) * back;
}

/** Is this a lit TNT block being carried (Hot Potato)? */
export function holdsTnt(h: Holding): boolean {
  return h.kind === "block" && h.blockType === BlockType.TNT;
}

/** A single drain with more placements than this is a bulk rebuild (round reset), not players building. */
export const BULK_PLACEMENT_LIMIT = 64;

/** Air → solid block at stage Solid: a block was placed (or appeared) where there was air. */
export function isPlacement(c: BlockChange): boolean {
  return c.prevType === BlockType.Air && c.type !== BlockType.Air && c.stage === CrackStage.Solid;
}

/**
 * Collect placement changes into `out` (reused; cleared first), up to `max`. Returns how many.
 * If the batch has more than `bulkLimit` placements it is treated as a bulk rebuild and nothing is returned.
 */
export function detectPlacements(
  changes: readonly BlockChange[], out: BlockChange[], max = 24, bulkLimit = BULK_PLACEMENT_LIMIT,
): number {
  out.length = 0;
  let total = 0;
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i]!;
    if (!isPlacement(c)) continue;
    total++;
    if (total > bulkLimit) {
      out.length = 0;
      return 0;
    }
    if (out.length < max) out.push(c);
  }
  return out.length;
}

/** Duration of the placement pop. */
export const POP_MS = 240;

/**
 * Overlay cube scale for the placement pop at `t` = age / POP_MS: grows from 0.35 past full size
 * (≈1.16 overshoot), then settles to 1.02 so it never z-fights the real block. ≤0 → 0.35, ≥1 → 1.02.
 */
export function popScale(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  // easeOutBack from 0.35 to 1.02.
  const c1 = 2.2, c3 = c1 + 1;
  const e = 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
  return 0.35 + (1.02 - 0.35) * e;
}

/** Waving offset (along the flag's normal) of a flag cloth column at distance `u` (0 = pole, 1 = tip). */
export function flagWave(u: number, timeSec: number, phase = 0): number {
  return Math.sin(timeSec * 4.2 - u * 3.6 + phase) * 0.16 * u;
}
