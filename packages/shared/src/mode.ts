/**
 * Minigame interface. Each minigame is one GameMode implementation in @cb/modes.
 * The server's round manager calls these hooks; modes never touch networking directly.
 * DEPENDED ON BY: modes (implements), server (calls), qa.
 */
import type { IslandJson } from "./island.js";
import type { PlayerState } from "./player.js";
import type { IWorld } from "./world.js";

export interface ModeContext {
  readonly world: IWorld;
  /** Live player states (read-only for modes; mutate via the helpers below). */
  readonly players: ReadonlyMap<string, Readonly<PlayerState>>;
  /** Server time in ms (monotonic). */
  readonly now: number;
  /** Elapsed ms since round start. */
  readonly elapsed: number;
  /** Seeded RNG in [0,1) — use this, never Math.random, so rounds are reproducible in tests. */
  rng(): number;

  /** Mark a player out (becomes a ghost). Idempotent. */
  eliminate(playerId: string): void;
  /** Teleport a player (respawn, Dig Down reset, etc.). */
  teleport(playerId: string, pos: [number, number, number]): void;
  /** Add mode-local score (King of the Hill, etc.). */
  addScore(playerId: string, amount: number): void;
  getScore(playerId: string): number;
  /** Send mode-specific HUD data to all clients (ServerMsg.modeHud). Throttled by the server. */
  setHud(data: Record<string, unknown>): void;
  /** Broadcast a short text announcement. */
  announce(text: string): void;
  /** Ask the round manager to end the round after this tick. */
  endRound(): void;
}

export interface GameMode {
  /** Stable id, used in voting and roundStart. e.g. "last-block-standing". */
  id: string;
  /** Display name for the vote screen. */
  name: string;
  description: string;
  /** Round length cap in ms (round ends at this time even if isFinished is false). */
  durationMs: number;
  /** Island this mode is played on. */
  island(): IslandJson;

  setup(ctx: ModeContext): void;
  onTick(ctx: ModeContext, dtMs: number): void;
  /** Called when a player falls below FALL_Y. Mode decides: eliminate, respawn, score... */
  onPlayerFell(ctx: ModeContext, playerId: string): void;
  /** Optional: a player was hit/knocked by another (for credit-based scoring). */
  onKnockout?(ctx: ModeContext, victimId: string, byId: string | undefined): void;
  isFinished(ctx: ModeContext): boolean;
  /** Player ids, best first. Ties: earlier index wins (unless getPlacementTiers is provided). */
  getPlacements(ctx: ModeContext): string[];
  /**
   * Optional: placements grouped into tiers, best first. Players in one tier tied and share
   * the points of that tier's best index (e.g. two simultaneous winners both get 1st-place points).
   * Added 2026-11-29 (Modes request placement-ties). Affects: modes, server.
   */
  getPlacementTiers?(ctx: ModeContext): string[][];
}

export type GameModeFactory = () => GameMode;
