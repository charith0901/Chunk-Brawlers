/**
 * Procedural brawler animation (R-4). Pure: AnimState + time → joint angles.
 *
 * Angle conventions (three.js rotation, model faces -Z):
 * - arm/leg `X`: 0 = hanging down, +π/2 = pointing forward (-Z), π = pointing up.
 * - arm `Z`: outward spread, positive = away from the body on either side.
 * - `lean`: whole-body forward tilt (rad). `flip`: extra forward rotation (front flips).
 */
import type { AnimState } from "@cb/shared";

export interface Pose {
  /** Vertical offset of the whole body (blocks). */
  bob: number;
  lean: number;
  flip: number;
  roll: number;
  /** Torso twist around Y. */
  twist: number;
  headYaw: number;
  armLX: number;
  armLZ: number;
  armRX: number;
  armRZ: number;
  legLX: number;
  legRX: number;
  /** Vertical squash/stretch scale. */
  squash: number;
}

export function neutralPose(): Pose {
  return { bob: 0, lean: 0, flip: 0, roll: 0, twist: 0, headYaw: 0, armLX: 0, armLZ: 0.08, armRX: 0, armRZ: 0.08, legLX: 0, legRX: 0, squash: 1 };
}

const ease = (t: number) => (t >= 1 ? 1 : t <= 0 ? 0 : 1 - (1 - t) * (1 - t));

/**
 * @param anim  current AnimState
 * @param t     seconds since this anim state started
 * @param phase run-cycle phase (radians), advanced by the caller from ground speed
 * @param out   pose to write into (returned)
 */
export function computePose(anim: AnimState, t: number, phase: number, out: Pose = neutralPose()): Pose {
  Object.assign(out, neutralPose());
  switch (anim) {
    case "idle": {
      out.bob = Math.sin(t * 2.2) * 0.02;
      out.armLZ = out.armRZ = 0.1 + Math.sin(t * 2.2) * 0.04;
      out.squash = 1 + Math.sin(t * 2.2) * 0.015;
      break;
    }
    case "run": {
      const s = Math.sin(phase);
      out.legLX = s * 0.9;
      out.legRX = -s * 0.9;
      out.armLX = -s * 0.8;
      out.armRX = s * 0.8;
      out.bob = Math.abs(Math.cos(phase)) * 0.08;
      out.lean = 0.15;
      out.twist = s * 0.12;
      break;
    }
    case "jump": {
      out.armLX = out.armRX = -0.3;
      out.armLZ = out.armRZ = 0.9;
      out.legLX = 0.6;
      out.legRX = -0.25;
      out.squash = 1 + 0.08 * (1 - ease(t / 0.25));
      break;
    }
    case "doubleJump": {
      out.flip = -Math.PI * 2 * ease(t / 0.4);
      out.legLX = out.legRX = 1.3;
      out.armLX = out.armRX = 1.0;
      break;
    }
    case "fall": {
      out.armLX = Math.PI * 0.85 + Math.sin(t * 18) * 0.25;
      out.armRX = Math.PI * 0.85 - Math.sin(t * 18) * 0.25;
      out.armLZ = out.armRZ = 0.4;
      out.legLX = Math.sin(t * 12) * 0.4;
      out.legRX = -Math.sin(t * 12) * 0.4;
      break;
    }
    case "punch": {
      const k = ease(t / 0.08);
      out.armRX = Math.PI / 2 * k;
      out.armLX = -0.5 * k;
      out.twist = -0.35 * k;
      out.lean = 0.12 * k;
      break;
    }
    case "grab": {
      const k = ease(t / 0.12);
      out.armLX = out.armRX = Math.PI / 2 * k;
      out.armLZ = out.armRZ = -0.15 * k;
      out.lean = 0.1;
      break;
    }
    case "carry": {
      out.armLX = out.armRX = Math.PI;
      out.armLZ = out.armRZ = 0.15;
      out.bob = Math.sin(t * 3) * 0.02;
      break;
    }
    case "throw": {
      const k = ease(t / 0.15);
      out.armLX = out.armRX = Math.PI - (Math.PI * 2 / 3) * k;
      out.lean = 0.25 * k;
      break;
    }
    case "pound": {
      out.flip = -Math.PI * 2 * ease(t / 0.22);
      out.legLX = out.legRX = 1.4;
      out.armLX = out.armRX = Math.PI * 0.9;
      out.squash = 0.9;
      break;
    }
    case "dive": {
      out.lean = Math.PI / 2 * 0.95 * ease(t / 0.1);
      out.armLX = out.armRX = Math.PI;
      out.legLX = out.legRX = -0.15;
      break;
    }
    case "stunned": {
      out.roll = Math.sin(t * 8) * 0.2;
      out.headYaw = Math.sin(t * 5) * 0.5;
      out.armLZ = out.armRZ = 0.6 + Math.sin(t * 9) * 0.2;
      out.squash = 0.96;
      break;
    }
    case "ghost":
      break;
  }
  return out;
}
