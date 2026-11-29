/**
 * Wire protocol. JSON messages over Colyseus room.send / onMessage.
 * The message *type* string passed to room.send is the `t` field.
 * DEPENDED ON BY: server, client-app, input, ui, render, qa.
 *
 * CLOCK: every wire timestamp (endsAt, startsAt, serverTime) is server epoch ms (Date.now() on the server).
 * Clients estimate offset = serverTime - Date.now() from welcome/snapshot and compare against Date.now() + offset.
 * (ModeContext.now / elapsed are internal sim clocks and never go on the wire.)
 *
 * 2026-11-29: added welcome.serverTime?, snapshot.serverTime?, voteOptions.modes?, roundStart.modeName?
 *   (all optional, additive). Affects: server (should fill them), ui (consumes). Request: ui-to-architect-vote-meta-and-clock.
 * 2026-11-29: Customization: ClientMsg roomSettings/kick/start/profile, lobby.settings?, voteOptions.hostPicks?
 *   (additive). Affects: server, modes, ui, client-app. See shared/room.ts and shared/skins.ts.
 * 2026-11-29: Phase 4 batch 2: optional InputFrame.place (Builder Panic). Affects: input, gameplay, server.
 * 2026-11-29: added GameEvent hazardWarning/hazardImpact (additive; Phase 4 Meteor Shower). Affects: modes, render.
 *   modeHud data conventions: see ModeHudData / ModeVisuals in mode.ts.
 * 2026-11-29: added worldInit.tick? (additive). Affects: server (fills), qa (orders reloads vs checkpoints).
 * 2026-11-29: added GameEvent "thrown" and "projectileEnd" (additive). Affects: server (forward from
 *   @cb/gameplay SimEvents in N-4), render (draw arcs), ui (killfeed). Request: gameplay-to-architect-throw-events-and-tuning.
 */
import type { BlockType } from "./blocks.js";
import type { Vec3 } from "./coords.js";
import type { IslandJson } from "./island.js";
import type { RoomSettings } from "./room.js";
import type { InputFrame, PlayerState } from "./player.js";
import type { BlockDelta } from "./world.js";

// ───────── Client → Server ─────────

export type ClientMsg =
  | { t: "join"; name: string; skin?: string }
  | ({ t: "input" } & InputFrame)
  | { t: "vote"; modeId: string }
  | { t: "ready"; ready: boolean }
  /** Host only, lobby phase only. Any subset; the server sanitizes (shared/room.ts sanitizeRoomSettings). */
  | { t: "roomSettings"; settings: Partial<RoomSettings> }
  /** Host only: remove a player from the room. */
  | { t: "kick"; playerId: string }
  /** Host only, lobby phase, when settings.hostCanStart: start the match even if not everyone is ready. */
  | { t: "start" }
  /** Change your name and/or look (lobby/voting/results only, not mid-round). skin: shared/skins.ts format. */
  | { t: "profile"; name?: string; skin?: string };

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

/** Display info for a mode, copied from GameMode.name/description. */
export interface ModeInfo {
  id: string;
  name: string;
  description: string;
}

export type GameEvent =
  | { kind: "knockout"; victimId: string; byId?: string; cause: "punch" | "thrown" | "pound" | "explosion" | "fall" }
  | { kind: "explosion"; pos: [number, number, number]; radius: number }
  | { kind: "punchHit"; attackerId: string; victimId: string }
  /** Something left a player's hands. Clients animate the arc: pos + vel·t + ½·PHYSICS.gravity·t² (y only).
   *  projectileId is set for thrown blocks and matches the later projectileEnd. (@cb/gameplay's SimEvent "thrown" lacks it today; see N-4.) */
  | { kind: "thrown"; playerId: string; projectileId?: number; blockType?: BlockType; targetId?: string; pos: Vec3; vel: Vec3 }
  /**
   * A telegraphed hazard (Meteor Shower) will hit `pos` at `impactAt` (server epoch ms).
   * Clients draw a growing shadow/target. `id` matches the later hazardImpact.
   */
  | { kind: "hazardWarning"; id: number; hazard: "meteor"; pos: Vec3; radius: number; impactAt: number }
  /** The hazard landed: VFX (its block damage arrives as blockDelta). */
  | { kind: "hazardImpact"; id: number; hazard: "meteor"; pos: Vec3; radius: number }
  /** A thrown block landed (its impact damage arrives as blockDelta). */
  | { kind: "projectileEnd"; projectileId: number; pos: Vec3 }
  | { kind: "announce"; text: string };

export type ServerMsg =
  /** First message after join. */
  | { t: "welcome"; playerId: string; tick: number; roomCode: string; serverTime?: number }
  /**
   * Full world state, sent on join and at each round start.
   * tick = the last server tick fully simulated before this island state (added for N-4 / QA desync checks).
   */
  | { t: "worldInit"; islandId: string; island: IslandJson; deltas: BlockDelta[]; tick?: number }
  /** Incremental block changes. Small: only what changed this tick. */
  | { t: "blockDelta"; tick: number; changes: BlockDelta[] }
  /** Player states. ackSeq = last input seq processed for the *receiving* client. */
  | { t: "snapshot"; tick: number; ackSeq: number; players: PlayerState[]; serverTime?: number }
  /** settings: always sent by the server since the customization phase (optional only for older servers). */
  | { t: "lobby"; phase: MatchPhase; players: LobbyPlayer[]; hostId: string; round: number; totalRounds: number; settings?: RoomSettings }
  /** hostPicks: selection "host" (only the host's vote counts; endsAt may be far away). */
  | { t: "voteOptions"; modeIds: string[]; endsAt: number; modes?: ModeInfo[]; hostPicks?: boolean }
  | { t: "voteTally"; votes: Record<string, number> }
  | { t: "roundStart"; modeId: string; modeName?: string; islandId: string; startsAt: number; endsAt: number }
  /** Mode-specific HUD info, e.g. { ringRadius: 12 } or { kingId: "p3", scores: {...} }. */
  | { t: "modeHud"; data: Record<string, unknown> }
  /** points = points awarded THIS round (not running totals; totals arrive in lobby.players[].points). */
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
        isBool(v.jump) && isBool(v.punch) && isBool(v.grab) && isBool(v.dive) &&
        (v.place === undefined || isBool(v.place))
      );
    }
    case "vote":
      return isStr(v.modeId, 32);
    case "ready":
      return isBool(v.ready);
    case "roomSettings":
      return isObj(v.settings) && JSON.stringify(v.settings).length <= 2048; // fields are sanitized by the server
    case "kick":
      return isStr(v.playerId, 32);
    case "start":
      return true;
    case "profile":
      return (
        (v.name === undefined || (isStr(v.name, 24) && v.name.trim().length > 0)) &&
        (v.skin === undefined || isStr(v.skin, 32)) &&
        (v.name !== undefined || v.skin !== undefined)
      );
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
