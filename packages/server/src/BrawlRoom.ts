/**
 * Colyseus adapter around Match. All game logic lives in Match; this class only
 * maps Colyseus lifecycle/messages onto it and drives its clock.
 *
 * Room codes: register with `.filterBy(["code"])` (see server.ts).
 *   host:    client.create(ROOM_NAME, {})            → server picks a code (sent in welcome)
 *   friends: client.join(ROOM_NAME, { code: "ABCD" }) (or joinOrCreate with a code)
 * Every joiner except the first must present the room's code, so a codeless
 * joinOrCreate cannot drop a stranger into a private room.
 *
 * N-6: joins are also refused when the room is locked or full (settings.maxPlayers). onAuth throws a
 * ServerError(ErrorCode.AUTH_FAILED = 525, "Room is locked" | "Room is full"); @colyseus/sdk rejects
 * create/join with a ServerError carrying that code and message.
 */
import { CloseCode, ErrorCode, Room, ServerError, type Client, type Delayed } from "@colyseus/core";
import { MAX_PLAYERS, TICK_MS, type IWorld, type IslandJson } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { Match, type OutMsg } from "./Match.js";
import { RoomCodeRegistry } from "./roomCode.js";
import { VoxelWorld } from "@cb/world";

/** Builds a fresh world for a room. Default: the real VoxelWorld from @cb/world (tests may inject StubWorld). */
export type WorldFactory = () => IWorld;

/** Server-side dependencies, injected through the room definition's default options. */
export interface BrawlRoomDeps {
  createWorld: WorldFactory;
  /** Island for a newly created room. */
  island: () => IslandJson;
  codes: RoomCodeRegistry;
  /** Per-room seed; called once per room. */
  seed: () => number;
  /** Kick a connection that has not sent `join` within this many ms. */
  joinTimeoutMs: number;
  /** How often the simulation interval fires (Match accumulates into fixed TICK_MS steps). */
  loopIntervalMs: number;
}

export interface BrawlRoomCreateOptions {
  code?: string;
  /** Provided by the server's room definition (handler options override client options). */
  deps?: BrawlRoomDeps;
}

export interface BrawlRoomJoinOptions {
  code?: string;
}

let fallbackCodes: RoomCodeRegistry | undefined;

export function defaultRoomDeps(overrides: Partial<BrawlRoomDeps> = {}): BrawlRoomDeps {
  let seedCounter = 0;
  return {
    createWorld: () => new VoxelWorld(),
    island: makeSampleIsland,
    codes: overrides.codes ?? new RoomCodeRegistry(Date.now() >>> 0),
    seed: () => ++seedCounter,
    joinTimeoutMs: 10_000,
    loopIntervalMs: TICK_MS / 2,
    ...overrides,
  };
}

function isDeps(v: unknown): v is BrawlRoomDeps {
  const d = v as Partial<BrawlRoomDeps> | undefined;
  return (
    typeof d === "object" && d !== null &&
    typeof d.createWorld === "function" && typeof d.island === "function" &&
    d.codes instanceof RoomCodeRegistry && typeof d.seed === "function"
  );
}

export class BrawlRoom extends Room<{ metadata: { code: string } }> {
  /** Hard cap; the host's settings.maxPlayers (≤ this) is enforced in onAuth. */
  override maxClients = MAX_PLAYERS;
  /** No Colyseus schema state: everything is explicit JSON messages. */
  override patchRate: number | null = null;
  /** Coarse flood guard (Colyseus disconnects above this). Inputs are limited far lower by Match. */
  override maxMessagesPerSecond = 240;

  match!: Match;
  code = "";
  private deps!: BrawlRoomDeps;
  private joinTimers = new Map<string, Delayed>();

  override onCreate(options: BrawlRoomCreateOptions = {}): void {
    // Client JSON can't carry functions, so only server-provided deps pass isDeps.
    this.deps = isDeps(options.deps) ? options.deps : defaultRoomDeps({ codes: (fallbackCodes ??= new RoomCodeRegistry(Date.now() >>> 0)) });
    this.code = this.deps.codes.claim(options.code);
    this.metadata = { code: this.code };

    const clients = this.clients;
    this.match = new Match({
      roomCode: this.code,
      island: this.deps.island(),
      world: this.deps.createWorld(),
      seed: this.deps.seed(),
      sink: {
        send(sessionId: string, msg: OutMsg) {
          clients.get(sessionId)?.send(msg.t, msg);
        },
        kick(sessionId: string) {
          // Close with CONSENTED: a bare close (1005) makes @colyseus/sdk try to reconnect. onLeave then runs the normal disconnect path.
          clients.get(sessionId)?.leave(CloseCode.CONSENTED);
        },
      },
    });

    this.onMessage("*", (client: Client, type: string | number, message: unknown) => {
      this.match.handleMessage(client.sessionId, type, message);
      if (this.match.isJoined(client.sessionId)) this.clearJoinTimer(client.sessionId);
    });
    // Measure elapsed time ourselves: the room clock is also ticked by Colyseus internals,
    // so its deltaTime is not the time between our callbacks.
    let last = performance.now();
    this.setTimestep(() => {
      const now = performance.now();
      this.match.update(now - last);
      last = now;
    }, this.deps.loopIntervalMs);
  }

  /**
   * The first connection (the creator) may omit the code and always gets in; everyone else must
   * present it, and is refused while the room is locked or full.
   */
  override onAuth(_client: Client, options: BrawlRoomJoinOptions | undefined): boolean {
    if (this.match.sessionCount === 0) return true;
    if (options?.code !== this.code) return false;
    const admit = this.match.canAdmit();
    if (!admit.ok) throw new ServerError(ErrorCode.AUTH_FAILED, admit.message);
    return true;
  }

  override onJoin(client: Client): void {
    this.match.connect(client.sessionId);
    this.joinTimers.set(
      client.sessionId,
      this.clock.setTimeout(() => {
        this.joinTimers.delete(client.sessionId);
        if (!this.match.isJoined(client.sessionId)) client.leave(CloseCode.CONSENTED); // no SDK auto-reconnect
      }, this.deps.joinTimeoutMs),
    );
  }

  override onLeave(client: Client): void {
    this.clearJoinTimer(client.sessionId);
    this.match.disconnect(client.sessionId);
  }

  override onDispose(): void {
    for (const t of this.joinTimers.values()) t.clear();
    this.joinTimers.clear();
    this.match?.dispose();
    if (this.code) this.deps.codes.release(this.code);
  }

  private clearJoinTimer(sessionId: string): void {
    const t = this.joinTimers.get(sessionId);
    if (t) {
      t.clear();
      this.joinTimers.delete(sessionId);
    }
  }
}
