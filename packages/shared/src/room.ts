/**
 * Room settings the host can change in the lobby (customization phase).
 * DEPENDED ON BY: server (stores + applies), modes (MatchFlow.configure), ui (lobby editor), client-app.
 */
import { MAX_PLAYERS } from "./constants.js";

export const ROUND_COUNTS = [1, 3, 5, 7, 10] as const;
export type RoundCount = (typeof ROUND_COUNTS)[number];

export type RoundLength = "short" | "normal" | "long";
/** Multiplier applied to every mode's timings (duration cap, ring, fuse, lava, meteor gaps...). */
export const ROUND_LENGTH_SCALE: Readonly<Record<RoundLength, number>> = { short: 0.6, normal: 1, long: 1.5 };

/**
 * How the next mode is chosen:
 *  - vote:   players vote between MATCH.voteOptionCount random modes from the pool (default)
 *  - host:   the whole pool is offered and only the host's vote counts
 *  - random: no vote; a seeded random mode from the pool, avoiding repeats when possible
 */
export type ModeSelection = "vote" | "host" | "random";

export const MIN_ROOM_PLAYERS = 2;

export interface RoomSettings {
  rounds: RoundCount;
  roundLength: RoundLength;
  /** Allowed mode ids (≥ 1). */
  modePool: string[];
  selection: ModeSelection;
  /** 2..MAX_PLAYERS. Never below the number of players already in the room (the server enforces this). */
  maxPlayers: number;
  /** No new players may join. */
  locked: boolean;
  /** The host may start the match without everyone being ready. */
  hostCanStart: boolean;
}

export function defaultRoomSettings(allModes: readonly string[]): RoomSettings {
  return {
    rounds: 5,
    roundLength: "normal",
    modePool: [...allModes],
    selection: "vote",
    maxPlayers: 8,
    locked: false,
    hostCanStart: true,
  };
}

/**
 * Merge a (possibly hostile) partial update into the current settings.
 * Invalid fields are ignored; numbers are clamped; unknown mode ids are dropped; an empty pool is ignored.
 * `minPlayers` = players currently in the room (maxPlayers can't go below it).
 */
export function sanitizeRoomSettings(
  update: unknown,
  current: RoomSettings,
  knownModes: readonly string[],
  minPlayers = 0,
): RoomSettings {
  const next: RoomSettings = { ...current, modePool: [...current.modePool] };
  if (typeof update !== "object" || update === null) return next;
  const u = update as Record<string, unknown>;

  if (typeof u.rounds === "number" && (ROUND_COUNTS as readonly number[]).includes(u.rounds)) next.rounds = u.rounds as RoundCount;
  if (u.roundLength === "short" || u.roundLength === "normal" || u.roundLength === "long") next.roundLength = u.roundLength;
  if (u.selection === "vote" || u.selection === "host" || u.selection === "random") next.selection = u.selection;
  if (Array.isArray(u.modePool)) {
    const pool = knownModes.filter((id) => (u.modePool as unknown[]).includes(id)); // known order, no dupes
    if (pool.length > 0) next.modePool = pool;
  }
  if (typeof u.maxPlayers === "number" && Number.isFinite(u.maxPlayers)) {
    const lo = Math.max(MIN_ROOM_PLAYERS, minPlayers);
    next.maxPlayers = Math.min(MAX_PLAYERS, Math.max(lo, Math.round(u.maxPlayers)));
  }
  if (typeof u.locked === "boolean") next.locked = u.locked;
  if (typeof u.hostCanStart === "boolean") next.hostCanStart = u.hostCanStart;
  return next;
}
