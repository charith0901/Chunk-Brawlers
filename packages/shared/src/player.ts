/**
 * Player state as broadcast in snapshots, and the per-tick input frame.
 * DEPENDED ON BY: gameplay, server, render, input, ui, modes, qa.
 */
import type { BlockType } from "./blocks.js";
import type { Vec3 } from "./coords.js";

export type PlayerStatus = "alive" | "ghost" | "spectating";

export type AnimState =
  | "idle" | "run" | "jump" | "doubleJump" | "fall"
  | "punch" | "grab" | "carry" | "throw" | "pound" | "dive" | "stunned" | "ghost";

export type Holding =
  | { kind: "none" }
  | { kind: "player"; playerId: string }
  | { kind: "block"; blockType: BlockType };

export interface PlayerState {
  id: string;
  name: string;
  /** Feet position, continuous world coords. */
  pos: Vec3;
  vel: Vec3;
  /** Facing angle around +Y in radians. 0 = facing -Z. */
  yaw: number;
  status: PlayerStatus;
  /** Accumulated damage %, scales knockback taken. Resets each round. */
  knockback: number;
  holding: Holding;
  /** Set when another player is carrying this one. */
  heldBy?: string;
  anim: AnimState;
  grounded: boolean;
  /** Cosmetic skin id (MVP: procedural colour seed). */
  skin: string;
}

/** One sampled input. Sent inside ClientMsg.input. Buttons are "held this frame" booleans. */
export interface InputFrame {
  /** Monotonic per-client sequence number, for prediction reconciliation. */
  seq: number;
  /** Movement on the ground plane, camera-relative already resolved to world: [x, z], length ≤ 1. */
  move: [x: number, z: number];
  /** Desired facing (radians). */
  yaw: number;
  jump: boolean;
  punch: boolean;
  grab: boolean;
  dive: boolean;
  /**
   * Place a block (Builder Panic; Phase 4 batch 2). Optional for backward compatibility; absent = false.
   * Only does anything when the mode gave the player an inventory (ModeContext.setInventory).
   */
  place?: boolean;
}

export function emptyInput(seq = 0): InputFrame {
  return { seq, move: [0, 0], yaw: 0, jump: false, punch: false, grab: false, dive: false };
}
