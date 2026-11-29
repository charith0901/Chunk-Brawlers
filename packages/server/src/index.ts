/**
 * OWNER: Netcode agent. See docs/briefs/netcode.md.
 * Public API of @cb/server: the pure Match (for Modes/QA tests without sockets),
 * the Colyseus room adapter, and the server bootstrap.
 */
export { Match, INPUT_RATE_LIMIT, MAX_INPUT_QUEUE, type MatchOptions, type MatchSink, type MatchStats, type OutMsg } from "./Match.js";
export { BrawlRoom, defaultRoomDeps, type BrawlRoomDeps, type BrawlRoomCreateOptions, type BrawlRoomJoinOptions, type WorldFactory } from "./BrawlRoom.js";
export { startBrawlServer, type BrawlServer, type BrawlServerOptions } from "./server.js";
export { RoomCodeRegistry, isValidRoomCode, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "./roomCode.js";
export { StubWorld } from "./testing/StubWorld.js";
