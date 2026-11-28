/**
 * Global tuning constants.
 * DEPENDED ON BY: everyone. Changing a value here changes game feel or the wire format,
 * so note affected agents in the commit message (see AGENTS.md).
 */

/** Blocks per chunk edge. One chunk = 16³ blocks = one render mesh. */
export const CHUNK_SIZE = 16;
export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * CHUNK_SIZE;

/** Server simulation rate (Hz). */
export const TICK_RATE = 30;
export const TICK_MS = 1000 / TICK_RATE;
/** How often the server broadcasts player snapshots (Hz). */
export const SNAPSHOT_RATE = 20;
/** How often clients send input frames (Hz). */
export const INPUT_RATE = 30;

export const MAX_PLAYERS = 16;
export const MVP_MAX_PLAYERS = 8;

/** Time a Crumbling block survives before becoming Air. This is the "moment to react". */
export const CRUMBLE_MS = 400;

/** Y below which a player counts as fallen into the cloud sea. */
export const FALL_Y = -20;

/** Default room/server port. */
export const SERVER_PORT = 2567;

/** Player physics tuning (world units = blocks, seconds). Owned by Gameplay, stored here so client prediction matches server. */
export const PHYSICS = {
  gravity: -30,
  moveSpeed: 6,
  airControl: 0.6,
  jumpVelocity: 10,
  doubleJumpVelocity: 8,
  diveSpeed: 14,
  diveCooldownMs: 900,
  playerRadius: 0.4,
  playerHeight: 1.6,
  /** Slipperiness multiplier on Glass (lower = less friction). */
  glassFriction: 0.15,
} as const;

/** Combat tuning. Knockback grows with the target's accumulated `knockback` %. */
export const COMBAT = {
  punchRange: 1.4,
  punchCooldownMs: 350,
  punchBaseKnockback: 4,
  /** Extra knockback per 1% accumulated damage. */
  knockbackScaling: 0.05,
  punchDamagePercent: 8,
  /** Damage power applied to the block a punch hits. */
  punchBlockPower: 1,
  groundPoundRadius: 1,
  groundPoundPower: 1,
  throwSpeed: 16,
  thrownBlockPower: 2,
  grabRange: 1.4,
  /** Mild auto-aim cone half-angle (radians) for snapping punches to the nearest player. */
  autoAimCone: 0.45,
} as const;

/** Match flow. */
export const MATCH = {
  roundsPerMatch: 5,
  voteDurationMs: 10_000,
  voteOptionCount: 3,
  resultsDurationMs: 8_000,
  /** Points by placement index (0 = winner). Players past the array get the last value. */
  placementPoints: [10, 7, 5, 3, 2, 1, 0],
} as const;
