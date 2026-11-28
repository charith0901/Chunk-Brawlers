/**
 * Third-person follow camera maths (R-1). Pure.
 *
 * Look convention matches @cb/input and PlayerState.yaw: yaw 0 looks toward -Z, positive yaw turns left;
 * pitch > 0 looks up. The camera sits behind the target along the look direction, raised by a base
 * elevation so pitch 0 still looks slightly down at the brawler.
 */
import type { Vec3 } from "@cb/shared";

export interface FollowCameraOptions {
  /** Distance from the target (blocks). */
  distance: number;
  /** Extra downward tilt at pitch 0 (rad). */
  baseElevation: number;
  minElevation: number;
  maxElevation: number;
  /** Target smoothing rate (1/s). Higher = snappier. */
  followRate: number;
  /** Height above the feet the camera aims at. */
  targetHeight: number;
}

export const DEFAULT_FOLLOW: FollowCameraOptions = {
  distance: 7.5,
  baseElevation: 0.35,
  minElevation: -0.25,
  maxElevation: 1.35,
  followRate: 10,
  targetHeight: 1.2,
};

/** Camera position relative to its target for a given look. */
export function followOffset(yaw: number, pitch: number, o: FollowCameraOptions = DEFAULT_FOLLOW): Vec3 {
  const el = Math.max(o.minElevation, Math.min(o.maxElevation, o.baseElevation - pitch));
  const h = Math.cos(el) * o.distance;
  return [Math.sin(yaw) * h, Math.sin(el) * o.distance, Math.cos(yaw) * h];
}

/** Frame-rate independent exponential smoothing factor. */
export function smoothFactor(rate: number, dtMs: number): number {
  return 1 - Math.exp(-rate * (dtMs / 1000));
}
