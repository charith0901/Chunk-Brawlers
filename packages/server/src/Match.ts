/**
 * Pure match logic. No Colyseus, no sockets, no timers: the owner (BrawlRoom, or a test)
 * feeds it connections, raw messages and elapsed time, and it writes ServerMsgs to a sink.
 *
 * Connection lifecycle:
 *   connect(session)            seat taken (Colyseus onJoin), not yet a player
 *   message {t:"join"}          becomes a player: welcome → worldInit to them, lobby to all
 *   disconnect(session)         lobby to all, host handed to the next player
 *
 * Phase 1 movement is a stub (move × PHYSICS.moveSpeed); N-4 replaces stepPlayer with @cb/gameplay.
 */
import {
  MATCH,
  PHYSICS,
  SNAPSHOT_RATE,
  TICK_MS,
  TICK_RATE,
  INPUT_RATE,
  createRng,
  isClientMsg,
  type BlockDelta,
  type ClientMsg,
  type ClientMsgOf,
  type IWorld,
  type InputFrame,
  type IslandJson,
  type LobbyPlayer,
  type MatchPhase,
  type PlayerState,
  type ServerMsg,
  type Vec3,
} from "@cb/shared";
import { TokenBucket } from "./rateLimit.js";

/** Where the match writes outgoing messages. `sessionId` is the transport-level connection id. */
export interface MatchSink {
  send(sessionId: string, msg: ServerMsg): void;
}

export interface MatchOptions {
  roomCode: string;
  /** Island to load into `world`. worldInit always sends this plus the accumulated deltas. */
  island: IslandJson;
  /** Any IWorld implementation (VoxelWorld in production, StubWorld in some tests). Match calls loadIsland on it. */
  world: IWorld;
  sink: MatchSink;
  /** Seed for match-level randomness. */
  seed?: number;
  /** Wall clock in ms, used only for input rate limiting. Defaults to performance.now. */
  now?: () => number;
}

export interface MatchStats {
  /** Messages failing isClientMsg / type mismatch / from unknown or not-yet-joined sessions. */
  droppedInvalid: number;
  /** Input messages over the rate limit. */
  droppedRateLimited: number;
  /** Input frames with seq ≤ the last accepted seq, or overflowing the queue. */
  droppedStale: number;
}

interface Player {
  sessionId: string;
  state: PlayerState;
  ready: boolean;
  points: number;
  inputs: InputFrame[];
  lastSeq: number;
  ackSeq: number;
  bucket: TokenBucket;
}

/** Inputs are rate-limited to ~2× INPUT_RATE. */
export const INPUT_RATE_LIMIT = INPUT_RATE * 2;
/** Max queued (unprocessed) input frames per player; oldest are dropped beyond this. */
export const MAX_INPUT_QUEUE = 8;
/** Cap on fixed steps per update() call, so a long stall does not spiral. */
export const MAX_STEPS_PER_UPDATE = 5;

export class Match {
  readonly roomCode: string;
  readonly world: IWorld;
  readonly stats: MatchStats = { droppedInvalid: 0, droppedRateLimited: 0, droppedStale: 0 };
  readonly rng: () => number;

  private readonly sink: MatchSink;
  private readonly now: () => number;
  private island: IslandJson;

  /** Connected sessions (players or not). */
  private readonly sessions = new Set<string>();
  /** Joined players in join order (Map preserves insertion order → host succession). */
  private readonly players = new Map<string, Player>();
  private nextPlayerNum = 1;
  private spawnCursor = 0;
  private hostSession: string | null = null;
  private phase: MatchPhase = "lobby";

  private tickNum = 0;
  private accumulator = 0;
  /** Counts in units of 1/(TICK_RATE·SNAPSHOT_RATE) s so the 30→20 Hz ratio stays exact. */
  private snapshotAccum = 0;

  /** Latest delta per block since the island was loaded: what a late joiner needs. */
  private readonly deltaLog = new Map<string, BlockDelta>();
  /** Deltas produced since the last blockDelta broadcast. */
  private pending: BlockDelta[] = [];
  private unsubscribeWorld: () => void;

  constructor(opts: MatchOptions) {
    this.roomCode = opts.roomCode;
    this.world = opts.world;
    this.sink = opts.sink;
    this.now = opts.now ?? (() => performance.now());
    this.rng = createRng(opts.seed ?? 1);
    this.island = opts.island;
    this.world.loadIsland(this.island);
    this.unsubscribeWorld = this.world.onDelta((ds) => this.recordDeltas(ds));
  }

  // ───────── queries ─────────

  get tick(): number {
    return this.tickNum;
  }

  get hostId(): string {
    return this.hostSession ? (this.players.get(this.hostSession)?.state.id ?? "") : "";
  }

  /** Connected sessions, joined or not. */
  get sessionCount(): number {
    return this.sessions.size;
  }

  get playerCount(): number {
    return this.players.size;
  }

  isJoined(sessionId: string): boolean {
    return this.players.has(sessionId);
  }

  playerIdOf(sessionId: string): string | undefined {
    return this.players.get(sessionId)?.state.id;
  }

  playerStates(): PlayerState[] {
    return [...this.players.values()].map((p) => p.state);
  }

  /** The worldInit message a client joining right now would receive. */
  worldInitMsg(): ServerMsg {
    return { t: "worldInit", islandId: this.island.id, island: this.island, deltas: [...this.deltaLog.values()] };
  }

  lobbyMsg(): ServerMsg {
    const players: LobbyPlayer[] = [...this.players.values()].map((p) => ({
      id: p.state.id,
      name: p.state.name,
      skin: p.state.skin,
      ready: p.ready,
      points: p.points,
    }));
    return { t: "lobby", phase: this.phase, players, hostId: this.hostId, round: 0, totalRounds: MATCH.roundsPerMatch };
  }

  // ───────── connection lifecycle ─────────

  connect(sessionId: string): void {
    this.sessions.add(sessionId);
  }

  disconnect(sessionId: string): void {
    this.sessions.delete(sessionId);
    const p = this.players.get(sessionId);
    if (!p) return;
    this.players.delete(sessionId);
    if (this.hostSession === sessionId) {
      const next = this.players.keys().next();
      this.hostSession = next.done ? null : next.value;
    }
    this.broadcast(this.lobbyMsg());
  }

  /** Route one raw message from the transport. `type` is the Colyseus message type. */
  handleMessage(sessionId: string, type: string | number, raw: unknown): void {
    if (!this.sessions.has(sessionId) || !isClientMsg(raw) || raw.t !== type) {
      this.stats.droppedInvalid++;
      return;
    }
    const msg: ClientMsg = raw;
    if (msg.t === "join") {
      this.onJoinMsg(sessionId, msg);
      return;
    }
    const p = this.players.get(sessionId);
    if (!p) {
      this.stats.droppedInvalid++;
      return;
    }
    switch (msg.t) {
      case "input":
        this.onInput(p, msg);
        break;
      case "ready":
        if (p.ready !== msg.ready) {
          p.ready = msg.ready;
          this.broadcast(this.lobbyMsg());
        }
        break;
      case "vote":
        // Voting belongs to the round manager (N-4). Accepted and ignored in Phase 1.
        break;
    }
  }

  private onJoinMsg(sessionId: string, msg: ClientMsgOf<"join">): void {
    if (this.players.has(sessionId)) {
      // Repeated join: ignore (identity is fixed for the connection).
      this.stats.droppedInvalid++;
      return;
    }
    const num = this.nextPlayerNum++;
    const id = `p${num}`;
    const state: PlayerState = {
      id,
      name: msg.name.trim(),
      pos: this.nextSpawn(),
      vel: [0, 0, 0],
      yaw: 0,
      status: "alive",
      knockback: 0,
      holding: { kind: "none" },
      anim: "idle",
      grounded: true,
      skin: msg.skin ?? String(num),
    };
    const p: Player = {
      sessionId,
      state,
      ready: false,
      points: 0,
      inputs: [],
      lastSeq: -1,
      ackSeq: -1,
      bucket: new TokenBucket(INPUT_RATE_LIMIT, INPUT_RATE, this.now()),
    };
    this.players.set(sessionId, p);
    if (!this.hostSession) this.hostSession = sessionId;

    this.sink.send(sessionId, { t: "welcome", playerId: id, tick: this.tickNum, roomCode: this.roomCode, serverTime: Date.now() });
    this.sink.send(sessionId, this.worldInitMsg());
    this.broadcast(this.lobbyMsg());
  }

  private onInput(p: Player, frame: ClientMsgOf<"input">): void {
    if (!p.bucket.take(this.now())) {
      this.stats.droppedRateLimited++;
      return;
    }
    if (frame.seq <= p.lastSeq) {
      this.stats.droppedStale++;
      return;
    }
    p.lastSeq = frame.seq;
    // Copy only the known fields (never keep the client's object).
    p.inputs.push({
      seq: frame.seq,
      move: [frame.move[0], frame.move[1]],
      yaw: frame.yaw,
      jump: frame.jump,
      punch: frame.punch,
      grab: frame.grab,
      dive: frame.dive,
    });
    while (p.inputs.length > MAX_INPUT_QUEUE) {
      p.inputs.shift();
      this.stats.droppedStale++;
    }
  }

  private nextSpawn(): Vec3 {
    const spawns = this.island.spawns;
    if (spawns.length === 0) {
      const [sx, sy, sz] = this.island.size;
      const [ox, oy, oz] = this.island.origin;
      return [ox + sx / 2, oy + sy + 1, oz + sz / 2];
    }
    const s = spawns[this.spawnCursor++ % spawns.length]!;
    return [s[0], s[1], s[2]];
  }

  // ───────── simulation ─────────

  /** Advance by measured wall time; runs whole fixed steps of TICK_MS. */
  update(elapsedMs: number): void {
    if (!(elapsedMs > 0)) return;
    this.accumulator += elapsedMs;
    let steps = 0;
    while (this.accumulator >= TICK_MS) {
      this.accumulator -= TICK_MS;
      this.step();
      if (++steps >= MAX_STEPS_PER_UPDATE) {
        // Drop the backlog instead of spiralling.
        this.accumulator = Math.min(this.accumulator, TICK_MS);
        break;
      }
    }
  }

  /** One fixed simulation step. Public so tests can drive ticks directly. */
  step(): void {
    this.tickNum++;
    for (const p of this.players.values()) this.stepPlayer(p);

    this.world.tick(TICK_MS); // deltas arrive through onDelta → recordDeltas
    for (const ex of this.world.drainExplosions()) {
      this.broadcast({ t: "event", event: { kind: "explosion", pos: ex.pos, radius: ex.radius } });
    }
    this.flushBlockDeltas();

    this.snapshotAccum += SNAPSHOT_RATE;
    if (this.snapshotAccum >= TICK_RATE) {
      this.snapshotAccum -= TICK_RATE;
      this.sendSnapshots();
    }
  }

  /** Phase 1 stub movement: consume one input per tick and integrate move × moveSpeed. */
  private stepPlayer(p: Player): void {
    const s = p.state;
    const input = p.inputs.shift();
    if (!input) {
      s.vel[0] = 0;
      s.vel[2] = 0;
      s.anim = "idle";
      return;
    }
    p.ackSeq = input.seq;
    const dt = TICK_MS / 1000;
    const vx = input.move[0] * PHYSICS.moveSpeed;
    const vz = input.move[1] * PHYSICS.moveSpeed;
    s.vel[0] = vx;
    s.vel[1] = 0;
    s.vel[2] = vz;
    s.pos[0] += vx * dt;
    s.pos[2] += vz * dt;
    s.yaw = Math.atan2(Math.sin(input.yaw), Math.cos(input.yaw));
    s.anim = vx !== 0 || vz !== 0 ? "run" : "idle";
  }

  private sendSnapshots(): void {
    const players = this.playerStates();
    for (const p of this.players.values()) {
      this.sink.send(p.sessionId, { t: "snapshot", tick: this.tickNum, ackSeq: p.ackSeq, players, serverTime: Date.now() });
    }
  }

  // ───────── world ─────────

  private recordDeltas(deltas: readonly BlockDelta[]): void {
    for (const d of deltas) {
      const copy: BlockDelta = [d[0], d[1], d[2], d[3], d[4]];
      const key = `${d[0]},${d[1]},${d[2]}`;
      // Delete first so the log keeps chronological order of last change.
      this.deltaLog.delete(key);
      this.deltaLog.set(key, copy);
      this.pending.push(copy);
    }
  }

  /** Broadcast blockDelta if anything changed since the last flush. Called at the end of every step. */
  flushBlockDeltas(): void {
    if (this.pending.length === 0) return;
    const changes = this.pending;
    this.pending = [];
    this.broadcast({ t: "blockDelta", tick: this.tickNum, changes });
  }

  /** Replace the island (e.g. round start): resets the delta log and re-sends worldInit to everyone. */
  loadIsland(island: IslandJson): void {
    this.island = island;
    this.unsubscribeWorld();
    this.world.loadIsland(island);
    this.deltaLog.clear();
    this.pending = [];
    this.unsubscribeWorld = this.world.onDelta((ds) => this.recordDeltas(ds));
    this.broadcast(this.worldInitMsg());
  }

  dispose(): void {
    this.unsubscribeWorld();
    this.players.clear();
    this.sessions.clear();
  }

  private broadcast(msg: ServerMsg): void {
    for (const p of this.players.values()) this.sink.send(p.sessionId, msg);
  }
}
