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
  /** Send mode-specific HUD data to all clients (ServerMsg.modeHud). Throttled by the server. Use the ModeHudData keys below. */
  setHud(data: Record<string, unknown>): void;
  /**
   * Broadcast a game event (e.g. hazardWarning/hazardImpact) to every client. Added Phase 4.
   * Time base: modes only know `now` (flow time). Pass `impactAt` in `now` ms; MatchFlow converts it
   * to server epoch ms before it goes on the wire.
   */
  emitEvent?(event: import("./protocol.js").GameEvent): void;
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

// ───────── modeHud conventions (Phase 4) ─────────
// ServerMsg "modeHud" carries `data: Record<string, unknown>`. Modes SHOULD use these keys so the
// renderer and the UI can show any mode without mode-specific code. Unknown extra keys are allowed
// (the UI may show them in a generic panel). Added 2026-11-29. Affects: modes, render, ui, client-app.

/** World-space overlays the renderer draws for the current mode. Never shown as text. */
export interface ModeVisuals {
  /** Safe area that shrinks over time (Last Block Standing). Outside it the island crumbles. */
  ring?: { center: [number, number, number]; radius: number };
  /** Scoring zone (King of the Crumbling Hill). `ownerId` = player currently scoring. */
  zone?: { center: [number, number, number]; radius: number; ownerId?: string; contested?: boolean };
  /** Goal portal players must reach (Dig Down: below the island). */
  goal?: { center: [number, number, number]; radius: number };
  /** A rising hazard plane, e.g. lava (Builder Panic, later). */
  hazardLevel?: { y: number; kind: "lava" };
}

export interface ModeHudData {
  /** For the renderer only. */
  visuals?: ModeVisuals;
  /** Per-player mode score, shown as a mini scoreboard (KotH seconds on the hill, Dig Down depth...). */
  scores?: Record<string, number>;
  /** Label for `scores`, e.g. "Hill time" or "Depth". */
  scoreLabel?: string;
  /** Optional score needed to win, shown next to the label (e.g. 30 for "first to 30 s"). */
  scoreTarget?: number;
  /** One short status line, e.g. "Ring closing!" or "Meteors incoming". */
  status?: string;
  /** A highlighted player (KotH king, Hot Potato holder). */
  highlightId?: string;
  /** Words after the highlighted player's name, e.g. "is King" or "has the potato". Optional. */
  highlightLabel?: string;
  [key: string]: unknown;
}
