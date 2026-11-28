/**
 * Camera-relative movement resolution.
 *
 * Yaw convention matches `PlayerState.yaw` and three.js `rotation.y`:
 * yaw 0 looks toward -Z, and positive yaw turns left (counter-clockwise seen from above),
 * so yaw π/2 looks toward -X and yaw π looks toward +Z.
 */

/** Clamp a 2D vector to length ≤ 1. Returns a fresh tuple. */
export function clampLength(x: number, z: number): [number, number] {
  const len = Math.hypot(x, z);
  if (len > 1) {
    x /= len;
    z /= len;
  }
  return [x + 0, z + 0]; // +0 turns -0 into 0
}

/**
 * Turn local stick/key input into a world-space [x, z] move vector of length ≤ 1.
 * @param strafe  -1 = left, +1 = right
 * @param forward -1 = back, +1 = forward
 * @param cameraYaw camera yaw in radians
 */
export function resolveMove(strafe: number, forward: number, cameraYaw: number): [number, number] {
  if (!Number.isFinite(strafe) || !Number.isFinite(forward) || !Number.isFinite(cameraYaw)) return [0, 0];
  const [s, f] = clampLength(strafe, forward);
  const sin = Math.sin(cameraYaw);
  const cos = Math.cos(cameraYaw);
  // forward basis = (-sin, -cos), right basis = (cos, -sin)
  const x = s * cos - f * sin;
  const z = -s * sin - f * cos;
  // Rotation preserves length, but clamp again so float error can never push it past 1.
  return clampLength(snap(x), snap(z));
}

/** Facing yaw (0 = -Z) for a world-space direction. */
export function yawFromDir(x: number, z: number): number {
  return Math.atan2(-x, -z);
}

/** Wrap an angle into (-π, π]. Non-finite input becomes 0. */
export function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  const t = Math.PI * 2;
  let r = ((a % t) + t) % t; // [0, 2π)
  if (r > Math.PI) r -= t;
  return r;
}

/** Remove float dust like 1.2e-16 from sin(π) so axis-aligned moves stay exact. */
const snap = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : v);
