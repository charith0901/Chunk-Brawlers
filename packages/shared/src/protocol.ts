/**
 * Wire protocol. JSON messages over Colyseus room.send / onMessage.
 * The message *type* string passed to room.send is the `t` field.
 * DEPENDED ON BY: server, client-app, input, ui, render, qa.
 */
import type { IslandJson } from "./island.js";
import type { InputFrame, PlayerState } from "./player.js";
import type { BlockDelta } from "./world.js";

// ───────── Client → Server ─────────

export type ClientMsg =
  | { t: "join"; name: string; skin?: string }
  | ({ t: "input" } & InputFrame)
  | { t: "vote"; modeId: string }
  | { t: "ready"; ready: boolean };

// ───────── Server → Client ─────────

export type MatchPhase = "lobby" | "voting" | "countdown" | "round" | "results" | "matchEnd";

export interface LobbyPlayer {
  id: string;
  name: string;
  skin: string;
  ready: boolean;
  /** Total match points so far. */
  points: number;
}

export type GameEvent =
  | { kind: "knockout"; victimId: string; byId?: string; cause: "punch" | "thrown" | "pound" | "explosion" | "fall" }
  | { kind: "explosion"; pos: [number, number, number]; radius: number }
  | { kind: "punchHit"; attackerId: string; victimId: string }
  | { kind: "announce"; text: string };

export type ServerMsg =
  /** First message after join. */
  | { t: "welcome"; playerId: string; tick: number; roomCode: string }
  /** Full world state, sent on join and at each round start. */
  | { t: "worldInit"; islandId: string; island: IslandJson; deltas: BlockDelta[] }
  /** Incremental block changes. Small: only what changed this tick. */
  | { t: "blockDelta"; tick: number; changes: BlockDelta[] }
  /** Player states. ackSeq = last input seq processed for the *receiving* client. */
  | { t: "snapshot"; tick: number; ackSeq: number; players: PlayerState[] }
  | { t: "lobby"; phase: MatchPhase; players: LobbyPlayer[]; hostId: string; round: number; totalRounds: number }
  | { t: "voteOptions"; modeIds: string[]; endsAt: number }
  | { t: "voteTally"; votes: Record<string, number> }
  | { t: "roundStart"; modeId: string; islandId: string; startsAt: number; endsAt: number }
  /** Mode-specific HUD info, e.g. { ringRadius: 12 } or { kingId: "p3", scores: {...} }. */
  | { t: "modeHud"; data: Record<string, unknown> }
  | { t: "roundEnd"; placements: string[]; points: Record<string, number> }
  | { t: "matchEnd"; standings: Array<{ id: string; points: number }> }
  | { t: "event"; event: GameEvent };

export type ClientMsgType = ClientMsg["t"];
export type ServerMsgType = ServerMsg["t"];
export type ClientMsgOf<T extends ClientMsgType> = Extract<ClientMsg, { t: T }>;
export type ServerMsgOf<T extends ServerMsgType> = Extract<ServerMsg, { t: T }>;

// ───────── Runtime guards (server must validate everything a client sends) ─────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isStr = (v: unknown, max = 64): v is string => typeof v === "string" && v.length <= max;

export function isClientMsg(v: unknown): v is ClientMsg {
  if (!isObj(v) || typeof v.t !== "string") return false;
  switch (v.t) {
    case "join":
      return isStr(v.name, 24) && v.name.trim().length > 0 && (v.skin === undefined || isStr(v.skin, 32));
    case "input": {
      const m = v.move;
      return (
        Number.isInteger(v.seq) && (v.seq as number) >= 0 &&
        Array.isArray(m) && m.length === 2 && isFiniteNum(m[0]) && isFiniteNum(m[1]) &&
        Math.hypot(m[0], m[1]) <= 1.0001 &&
        isFiniteNum(v.yaw) &&
        isBool(v.jump) && isBool(v.punch) && isBool(v.grab) && isBool(v.dive)
      );
    }
    case "vote":
      return isStr(v.modeId, 32);
    case "ready":
      return isBool(v.ready);
    default:
      return false;
  }
}

/** Light check for client-side debugging / QA bots. Validates the tag only. */
const SERVER_TYPES: ReadonlySet<string> = new Set<ServerMsgType>([
  "welcome", "worldInit", "blockDelta", "snapshot", "lobby", "voteOptions", "voteTally",
  "roundStart", "modeHud", "roundEnd", "matchEnd", "event",
]);
export function isServerMsg(v: unknown): v is ServerMsg {
  return isObj(v) && typeof v.t === "string" && SERVER_TYPES.has(v.t);
}

/** Colyseus room name registered by the server. */
export const ROOM_NAME = "brawl";
