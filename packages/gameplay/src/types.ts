/**
 * Public types of the gameplay simulation: options, events, snapshots and local tuning.
 */
import type { AnimState, BlockDelta, BlockType, GameEvent, HitCause, InputFrame, PlayerState, Vec3 } from "@cb/shared";

/** Same vocabulary as `GameEvent.knockout.cause`, so the server can forward it unchanged. */
export type KnockoutCause = Extract<GameEvent, { kind: "knockout" }>["cause"];

export type GrabTarget =
  | { kind: "player"; playerId: string }
  | { kind: "block"; blockType: BlockType; pos: Vec3 };

export type ReleaseReason = "escaped" | "timeout" | "hit" | "grabbed" | "removed" | "status" | "reset";

export type SimEvent =
  /** A player was hit by a punch or a thrown block. `knockback` is the victim's new %. */
  | { kind: "punchHit"; attackerId: string; targetId: string; source: "punch" | "thrownBlock"; force: number; knockback: number }
  /** A player was caught in an explosion passed to `applyExplosion`. */
  | { kind: "blastHit"; targetId: string; byId?: string; force: number; knockback: number }
  /** A block was hit by a player action. `deltas` are what `world.hit` returned (may be empty). */
  | { kind: "blockHit"; playerId: string; pos: Vec3; cause: HitCause; deltas: BlockDelta[] }
  | { kind: "grabbed"; playerId: string; target: GrabTarget }
  /** `pos`/`vel` are the launch state, so clients can draw the arc of a thrown block. */
  | { kind: "thrown"; playerId: string; target: GrabTarget; pos: Vec3; vel: Vec3 }
  /** A carried player got free (or was dropped). `playerId` is the carrier. */
  | { kind: "released"; playerId: string; targetId: string; reason: ReleaseReason }
  /** Ground pound landed at `pos` (feet). */
  | { kind: "pound"; playerId: string; pos: Vec3 }
  /** Thrown block ended its flight (hit terrain, hit a player or fell out of the world). */
  | { kind: "projectileEnd"; projectileId: number; pos: Vec3 }
  /** Player dropped below FALL_Y. `byId` is the last attacker within the credit window. Emitted once per fall. */
  | { kind: "fell"; playerId: string; byId?: string; cause: KnockoutCause };

/** Events from one step, in deterministic order. */
export type SimEvents = SimEvent[];

export interface SimOptions {
  /**
   * true (default) on the server: the sim hits blocks, resolves player-vs-player combat,
   * grabs/throws and emits events. false for client prediction: only the player's own
   * movement/cooldowns run; the world and other players are never modified and no events are emitted.
   */
  authoritative?: boolean;
}

export interface AddPlayerOptions {
  name?: string;
  skin?: string;
}

/** A thrown block in flight. */
export interface Projectile {
  readonly id: number;
  readonly blockType: BlockType;
  readonly throwerId: string;
  readonly pos: Vec3;
  readonly vel: Vec3;
  readonly ageMs: number;
}

/** Hidden per-player simulation state that is not part of PlayerState. */
export interface PlayerMeta {
  /** Jumps used since last grounded (0, 1 = ground jump, 2 = double jump used). */
  jumps: number;
  airMs: number;
  punchCdMs: number;
  diveCdMs: number;
  diveMs: number;
  stunMs: number;
  actionMs: number;
  /** Animation shown while actionMs > 0 (punch / grab / throw / pound). */
  action: AnimState;
  pounding: boolean;
  /** Rising-edge mashes while carried. */
  escapePresses: number;
  heldMs: number;
  lastHitBy: string | null;
  lastHitCause: KnockoutCause;
  lastHitAtMs: number;
  fallen: boolean;
  prevJump: boolean;
  prevPunch: boolean;
  prevGrab: boolean;
  prevDive: boolean;
}

/** Exact copy of a player's full sim state (public + hidden + current input). */
export interface PlayerSnapshot {
  state: PlayerState;
  meta: PlayerMeta;
  input: InputFrame;
}

/**
 * Gameplay-local tuning not (yet) in shared PHYSICS/COMBAT. Server and client import the same
 * module, so prediction still matches.
 */
export const TUNING = {
  /** Ground acceleration toward the target velocity (blocks/s²). Glass multiplies by PHYSICS.glassFriction. */
  groundAccel: 80,
  /** Grace time after walking off a ledge during which a ground jump still works. */
  coyoteMs: 90,
  terminalVelocity: -40,
  /** Upward launch added to punch knockback: lift = punchLiftBase + force * punchLiftScale. */
  punchLiftBase: 3,
  punchLiftScale: 0.4,
  stunBaseMs: 250,
  stunPerForceMs: 20,
  /** Ground friction while stunned, as a fraction of groundAccel. */
  stunFriction: 0.5,
  /** Vertical tolerance (feet-to-feet) for player hits/grabs. */
  hitHeight: 1.2,
  punchAnimMs: 200,
  grabAnimMs: 200,
  throwAnimMs: 250,
  poundAnimMs: 250,
  diveMs: 350,
  diveLift: 3,
  /** Carried player's feet sit this far above the carrier's feet. */
  carryOffsetY: 1.3,
  escapePresses: 6,
  maxCarryMs: 4000,
  escapeHopVelocity: 6,
  /** Throw launch: vel = facing * throwSpeed + up * throwSpeed * throwLiftRatio. */
  throwLiftRatio: 0.3,
  thrownStunMs: 700,
  projectileMaxMs: 6000,
  projectileRadius: 0.35,
  /** A fall is credited to the last attacker if they hit you within this window. */
  creditWindowMs: 8000,
  /** Soft player-vs-player separation strength (fraction of overlap resolved per tick). */
  separation: 0.5,
  /** Explosion knockback: force = (explosionBase + % * knockbackScaling) * falloff. */
  explosionBase: 8,
  explosionDamagePercent: 12,
  ghostSpeed: 8,
  /** Below FALL_Y - this, a fallen player is frozen (keeps numbers bounded). */
  freezeBelow: 40,
  /** Gap kept between the player box and terrain by the move-and-slide sweeps. */
  skin: 0.01,
} as const;
