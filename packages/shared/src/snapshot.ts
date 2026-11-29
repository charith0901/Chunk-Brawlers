/**
 * Compact wire encoding for snapshots (N-5). The logical message stays `ServerMsg` "snapshot" with
 * `players: PlayerState[]`; on the wire the server sends `WireSnapshot` instead, and clients decode it
 * with `unpackSnapshot` before handing it to render/ui/prediction.
 *
 * Savings vs. raw PlayerState (QA soak, 8 players: ~151 B/player → ~30 B/player):
 *  - name/skin are static → they live in `lobby` only; the decoder fills them from a lookup.
 *  - floats are quantised to integers (msgpack encodes small ints in 1–3 bytes instead of 9):
 *    position in mm, velocity in cm/s, yaw in milliradians.
 *  - enums become small indices; `holding` becomes 0 | playerId | blockType.
 *
 * DEPENDED ON BY: server (packs), client-app and qa (unpack).
 */
import type { BlockType } from "./blocks.js";
import type { AnimState, Holding, PlayerState, PlayerStatus } from "./player.js";
import type { ServerMsgOf } from "./protocol.js";

export const POS_SCALE = 1000;
export const VEL_SCALE = 100;
export const YAW_SCALE = 1000;

export const STATUS_CODES: readonly PlayerStatus[] = ["alive", "ghost", "spectating"];
export const ANIM_CODES: readonly AnimState[] = [
  "idle", "run", "jump", "doubleJump", "fall", "punch", "grab", "carry", "throw", "pound", "dive", "stunned", "ghost",
];

/**
 * [id, x, y, z, vx, vy, vz, yaw, status, knockback, anim, grounded, holding, heldBy]
 * holding: 0 = none, string = carried player id, number > 0 = carried BlockType. heldBy: 0 = nobody.
 */
export type PackedPlayer = [
  id: string,
  x: number, y: number, z: number,
  vx: number, vy: number, vz: number,
  yaw: number,
  status: number,
  knockback: number,
  anim: number,
  grounded: 0 | 1,
  holding: 0 | string | number,
  heldBy: 0 | string,
];

/** What actually travels on the wire under message type "snapshot". */
export interface WireSnapshot {
  t: "snapshot";
  tick: number;
  ackSeq: number;
  serverTime?: number;
  p: PackedPlayer[];
}

export function isWireSnapshot(v: unknown): v is WireSnapshot {
  return typeof v === "object" && v !== null && (v as { t?: unknown }).t === "snapshot" && Array.isArray((v as { p?: unknown }).p);
}

const q = (v: number, scale: number) => Math.round(v * scale);
/** Wrap yaw to (-π, π] before quantising so it stays small. */
const wrapYaw = (y: number) => Math.atan2(Math.sin(y), Math.cos(y));

export function packPlayer(s: PlayerState): PackedPlayer {
  const h: Holding = s.holding;
  const holding: 0 | string | number = h.kind === "player" ? h.playerId : h.kind === "block" ? h.blockType : 0;
  return [
    s.id,
    q(s.pos[0], POS_SCALE), q(s.pos[1], POS_SCALE), q(s.pos[2], POS_SCALE),
    q(s.vel[0], VEL_SCALE), q(s.vel[1], VEL_SCALE), q(s.vel[2], VEL_SCALE),
    q(wrapYaw(s.yaw), YAW_SCALE),
    Math.max(0, STATUS_CODES.indexOf(s.status)),
    Math.round(s.knockback),
    Math.max(0, ANIM_CODES.indexOf(s.anim)),
    s.grounded ? 1 : 0,
    holding,
    s.heldBy ?? 0,
  ];
}

/** Static per-player info that isn't sent in snapshots (comes from `lobby`). */
export type PlayerMetaLookup = (id: string) => { name: string; skin: string } | undefined;

export function unpackPlayer(p: PackedPlayer, meta: PlayerMetaLookup = () => undefined): PlayerState {
  const [id, x, y, z, vx, vy, vz, yaw, status, knockback, anim, grounded, holding, heldBy] = p;
  const m = meta(id);
  const state: PlayerState = {
    id,
    name: m?.name ?? id,
    pos: [x / POS_SCALE, y / POS_SCALE, z / POS_SCALE],
    vel: [vx / VEL_SCALE, vy / VEL_SCALE, vz / VEL_SCALE],
    yaw: yaw / YAW_SCALE,
    status: STATUS_CODES[status] ?? "alive",
    knockback,
    holding:
      typeof holding === "string" ? { kind: "player", playerId: holding }
      : holding ? { kind: "block", blockType: holding as BlockType }
      : { kind: "none" },
    anim: ANIM_CODES[anim] ?? "idle",
    grounded: grounded === 1,
    skin: m?.skin ?? id,
  };
  if (heldBy) state.heldBy = heldBy;
  return state;
}

export function packSnapshot(msg: ServerMsgOf<"snapshot">): WireSnapshot {
  const out: WireSnapshot = { t: "snapshot", tick: msg.tick, ackSeq: msg.ackSeq, p: msg.players.map(packPlayer) };
  if (msg.serverTime !== undefined) out.serverTime = msg.serverTime;
  return out;
}

export function unpackSnapshot(w: WireSnapshot, meta?: PlayerMetaLookup): ServerMsgOf<"snapshot"> {
  const out: ServerMsgOf<"snapshot"> = { t: "snapshot", tick: w.tick, ackSeq: w.ackSeq, players: w.p.map((p) => unpackPlayer(p, meta)) };
  if (w.serverTime !== undefined) out.serverTime = w.serverTime;
  return out;
}
