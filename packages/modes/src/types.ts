/**
 * Public types of the round manager (MatchFlow) and its host interface.
 */
import type { BlockType, GameMode, IWorld, IslandJson, MatchPhase, ModeContext, ModeSelection, PlayerState, PlayerStatus, ServerMsg, Vec3 } from "@cb/shared";

/**
 * What MatchFlow needs from its owner (the server `Match` in N-4, or a test fake).
 * Every method is synchronous and applies immediately, because modes read `players`
 * right after calling `eliminate`/`teleport`.
 */
export interface MatchHost {
  /** The authoritative world. MatchFlow only reads it and passes it to modes. */
  readonly world: IWorld;
  /** Every joined player (alive, ghost or spectating), live. MatchFlow never mutates these objects. */
  readonly players: ReadonlyMap<string, Readonly<PlayerState>>;
  /**
   * Replace the island: world.loadIsland + sim.rebuildTerrain + broadcast worldInit
   * (the server's `Match.loadIsland` already does the first and last).
   */
  loadIsland(island: IslandJson): void;
  /** Put a player back in play: teleport to `pos`, reset knockback %, status "alive". */
  spawnPlayer(playerId: string, pos: Vec3): void;
  /** Teleport only (ModeContext.teleport). Status and knockback are kept. */
  teleport(playerId: string, pos: Vec3): void;
  /** Set a player's status ("ghost" on elimination, "spectating" for mid-round joiners). */
  setStatus(playerId: string, status: PlayerStatus): void;
  /**
   * The room host (M-11, selection "host": only this player's vote counts). Optional: when it is
   * missing (or names nobody present) MatchFlow uses the first player in `players`.
   */
  readonly hostId?: string;

  // ───── Phase 4 batch 2 mode powers (all optional) ─────
  // Each power the host provides shows up on the round's ModeContext under the same name (calls
  // are dropped once the round is over); a missing one stays undefined there and modes degrade.
  // When a round ends or is aborted MatchFlow calls setCatchable([]), and setInventory(id, 0) +
  // clearHolding(id) for every present participant.

  /** Knock back players near `pos` like an explosion, no block damage (ModeContext.blast). */
  blast?(pos: [number, number, number], radius: number, opts?: { power?: number; byId?: string }): void;
  /** Put a block in a player's hands, replacing what they hold (Hot Potato's lit TNT). */
  giveBlock?(playerId: string, blockType: BlockType): void;
  /** Empty a player's hands (drops a carried player, deletes a carried block). */
  clearHolding?(playerId: string): void;
  /** Placeable block count for a player (Builder Panic). 0 = can't place. The sim spends one per placement. */
  setInventory?(playerId: string, count: number, blockType?: BlockType): void;
  /** Current placeable count, as spent by the sim. */
  getInventory?(playerId: string): number;
  /** Thrown blocks of these types are caught by the player they hit instead of smashing. */
  setCatchable?(blockTypes: readonly BlockType[]): void;
}

/**
 * Outputs, in the order they happened. `broadcast` is a ready-made ServerMsg for every client.
 * `lobby` means phase, round or points changed: the server should broadcast its lobby message
 * (built with `flow.phase`, `flow.round`, `flow.pointsOf(id)`) at this point in the sequence.
 */
export type FlowOutput =
  | { kind: "broadcast"; msg: ServerMsg }
  | { kind: "lobby" };

export interface MatchFlowOptions {
  host: MatchHost;
  /** Seed for votes, tie-breaks and each round's ModeContext.rng. */
  seed: number;
  /** Server epoch ms (Date.now() in production). Used ONLY for wire timestamps (endsAt/startsAt). */
  clock: () => number;
  /** Island loaded between matches (the lobby hub). Loaded again when a match ends. */
  lobbyIsland: IslandJson;
  /** Modes offered in votes. Defaults to MODE_REGISTRY. */
  registry?: Readonly<Record<string, () => GameMode>>;
  roundsPerMatch?: number;
  voteDurationMs?: number;
  voteOptionCount?: number;
  /** Frozen pre-round countdown on the new island. */
  countdownMs?: number;
  resultsDurationMs?: number;
  /** How long the final standings stay up before returning to the lobby. */
  matchEndDurationMs?: number;
  placementPoints?: readonly number[];
  /** End voting early once every player has voted. Default true. */
  endVoteWhenAllVoted?: boolean;
}

/**
 * MatchFlow.configure options (M-11). Every field is optional; only the given ones change.
 *   roundsPerMatch: integer ≥ 1 (replaces MatchFlowOptions.roundsPerMatch)
 *   modePool:       allowed mode ids; unknown ids are dropped, an empty result is ignored
 *   selection:      "vote" | "host" | "random" (shared/room.ts ModeSelection)
 *   timeScale:      multiplier for every mode's schedule and durationMs (ROUND_LENGTH_SCALE)
 */
export interface MatchFlowConfig {
  roundsPerMatch?: number;
  modePool?: string[];
  selection?: ModeSelection;
  timeScale?: number;
}

/** Options MatchFlow passes to ScalableGameMode.configure, once, before setup. */
export interface ModeConfig {
  /** Round length multiplier (0.6 short, 1 normal, 1.5 long). Scoring targets are not scaled. */
  timeScale: number;
}

/**
 * Optional extension of GameMode (M-11): MatchFlow calls configure on each new mode instance
 * before setup (and before it reads durationMs for roundStart).
 */
export interface ScalableGameMode extends GameMode {
  configure(opts: ModeConfig): void;
}

export function isScalableMode(m: GameMode): m is ScalableGameMode {
  return typeof (m as Partial<ScalableGameMode>).configure === "function";
}

/**
 * Optional extension of GameMode: placements as tiers of tied players, best first.
 * MatchFlow gives every player in a tier the points of the tier's best index
 * (two players falling on the same tick share the place). See docs/requests (modes tiers).
 */
export interface TieredGameMode extends GameMode {
  getPlacementTiers(ctx: ModeContext): string[][];
}

export function isTieredMode(m: GameMode): m is TieredGameMode {
  return typeof (m as Partial<TieredGameMode>).getPlacementTiers === "function";
}

export type { MatchPhase };
