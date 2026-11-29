/**
 * Pure match logic. No Colyseus, no sockets, no timers: the owner (BrawlRoom, or a test)
 * feeds it connections, raw messages and elapsed time, and it writes messages to a sink.
 *
 * Connection lifecycle:
 *   connect(session)            seat taken (Colyseus onJoin), not yet a player
 *   message {t:"join"}          becomes a player: welcome → worldInit to them, lobby to all
 *   disconnect(session)         lobby to all, host handed to the next player
 *
 * N-4: players are simulated by @cb/gameplay's authoritative Sim, and rounds are run by
 * @cb/modes' MatchFlow (Match implements its MatchHost). `await initPhysics()` before constructing.
 * N-5: snapshots go out packed (shared/snapshot.ts); name/skin travel only in `lobby`.
 * N-6: room settings (host only, lobby only), kick, host start and profile changes. Every `lobby`
 * carries `settings`; maxPlayers/locked are enforced by BrawlRoom.onAuth (see canAdmit).
 */
import {
  INPUT_RATE,
  SNAPSHOT_RATE,
  TICK_MS,
  TICK_RATE,
  createRng,
  ROUND_LENGTH_SCALE,
  defaultRoomSettings,
  emptyInput,
  formatSkin,
  isClientMsg,
  isValidSkin,
  sanitizeRoomSettings,
  packPlayer,
  type BlockDelta,
  type ClientMsg,
  type ClientMsgOf,
  type GameEvent,
  type IWorld,
  type InputFrame,
  type IslandJson,
  type LobbyPlayer,
  type PackedPlayer,
  type PlayerState,
  type PlayerStatus,
  type ModeSelection,
  type RoomSettings,
  type ServerMsg,
  type Vec3,
  type WireSnapshot,
} from "@cb/shared";
import { createSim, type Sim, type SimEvent } from "@cb/gameplay";
import { MODE_REGISTRY, MatchFlow, type MatchFlowOptions, type MatchHost } from "@cb/modes";
import { TokenBucket } from "./rateLimit.js";

/** Anything the match sends: a logical ServerMsg, or a packed snapshot. */
export type OutMsg = ServerMsg | WireSnapshot;

/** Where the match writes outgoing messages. `sessionId` is the transport-level connection id. */
export interface MatchSink {
  send(sessionId: string, msg: OutMsg): void;
  /**
   * Disconnect a session (host kick). The transport must then report it through `Match.disconnect`.
   * Optional: without it, Match runs `disconnect` itself.
   */
  kick?(sessionId: string): void;
}

/** What `MatchFlow.configure` takes (added by the Modes agent, M-11). Feature-detected, see applyFlowSettings. */
export interface FlowSettings {
  roundsPerMatch: number;
  modePool: string[];
  selection: ModeSelection;
  timeScale: number;
}

/** Why a join is refused by `Match.canAdmit` (BrawlRoom turns these into Colyseus join errors). */
export const JOIN_ERRORS = { locked: "Room is locked", full: "Room is full" } as const;

export interface MatchOptions {
  roomCode: string;
  /** Lobby island, loaded into `world` now and again between matches. */
  island: IslandJson;
  /** Any IWorld implementation (VoxelWorld in production, StubWorld in some tests). Match calls loadIsland on it. */
  world: IWorld;
  sink: MatchSink;
  /** Seed for match-level randomness. */
  seed?: number;
  /** Monotonic ms, used only for input rate limiting. Defaults to performance.now. */
  now?: () => number;
  /** Epoch ms for wire timestamps (serverTime, endsAt). Defaults to Date.now. */
  clock?: () => number;
  /** MatchFlow overrides (shorter rounds in tests, custom registry...). */
  flow?: Partial<Omit<MatchFlowOptions, "host" | "seed" | "clock" | "lobbyIsland">>;
  /** Players needed (all ready) before a match starts. Default 1, so you can practise alone. */
  minPlayersToStart?: number;
  /** Initial room settings over the defaults (sanitized). `flow.roundsPerMatch` also seeds `rounds` when valid. */
  settings?: Partial<RoomSettings>;
}

export interface MatchStats {
  /** Messages failing isClientMsg / type mismatch / from unknown or not-yet-joined sessions. */
  droppedInvalid: number;
  /** Input messages over the rate limit. */
  droppedRateLimited: number;
  /** Input frames with seq ≤ the last accepted seq, or overflowing the queue. */
  droppedStale: number;
  /** Valid messages the sender may not send now: non-host settings/kick/start, wrong phase, start while hostCanStart is off. */
  droppedUnauthorized: number;
}

interface Player {
  sessionId: string;
  /** The Sim's LIVE state object (mutated in place by the sim). */
  state: PlayerState;
  ready: boolean;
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
  readonly sim: Sim;
  readonly flow: MatchFlow;
  readonly stats: MatchStats = { droppedInvalid: 0, droppedRateLimited: 0, droppedStale: 0, droppedUnauthorized: 0 };
  readonly rng: () => number;

  private readonly sink: MatchSink;
  private readonly now: () => number;
  private readonly clock: () => number;
  private readonly minPlayersToStart: number;
  private island: IslandJson;
  private _settings: RoomSettings;
  /** Mode ids settings may name (the flow's registry). */
  private readonly knownModes: readonly string[];

  /** Connected sessions (players or not). */
  private readonly sessions = new Set<string>();
  /** Joined players in join order (Map preserves insertion order → host succession). */
  private readonly players = new Map<string, Player>();
  /** playerId → live state, for MatchFlow (MatchHost.players). */
  private readonly statesById = new Map<string, PlayerState>();
  private nextPlayerNum = 1;
  private spawnCursor = 0;
  private hostSession: string | null = null;

  private tickNum = 0;
  /** Last tick whose step finished (tickNum - 1 while a step is running). */
  private completedTick = 0;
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
    this.clock = opts.clock ?? (() => Date.now());
    this.minPlayersToStart = Math.max(1, opts.minPlayersToStart ?? 1);
    this.rng = createRng(opts.seed ?? 1);
    this.island = opts.island;
    this.world.loadIsland(this.island);
    this.unsubscribeWorld = this.world.onDelta((ds) => this.recordDeltas(ds));
    this.sim = createSim(this.world);

    const self = this;
    const host: MatchHost = {
      get world() {
        return self.world;
      },
      get players() {
        return self.statesById;
      },
      /** Room host's player id (MatchFlow "host picks" selection). */
      get hostId() {
        return self.hostId || undefined;
      },
      loadIsland: (island) => this.loadIsland(island),
      spawnPlayer: (id, pos) => {
        if (!this.sim.hasPlayer(id)) return;
        this.sim.teleport(id, pos);
        this.sim.resetKnockback(id);
        this.sim.getState(id).status = "alive";
      },
      teleport: (id, pos) => {
        if (this.sim.hasPlayer(id)) this.sim.teleport(id, pos);
      },
      setStatus: (id, status: PlayerStatus) => {
        if (this.sim.hasPlayer(id)) this.sim.getState(id).status = status;
      },
      // Phase 4 batch 2 mode powers, on top of the authoritative Sim.
      blast: (pos, radius, o) => {
        const opts: { power?: number; byId?: string } = {};
        if (o?.power !== undefined) opts.power = o.power;
        if (o?.byId !== undefined) opts.byId = o.byId;
        for (const ev of this.sim.blast(pos, radius, opts)) this.onSimEvent(ev);
      },
      giveBlock: (id, t) => {
        if (this.sim.hasPlayer(id)) this.sim.giveBlock(id, t);
      },
      clearHolding: (id) => {
        if (this.sim.hasPlayer(id)) this.sim.clearHolding(id);
      },
      setInventory: (id, n, t) => {
        if (this.sim.hasPlayer(id)) this.sim.setInventory(id, n, t);
      },
      getInventory: (id) => (this.sim.hasPlayer(id) ? this.sim.getInventory(id) : 0),
      setCatchable: (types) => this.sim.setCatchable(types),
    };
    this.flow = new MatchFlow({ ...opts.flow, host, seed: opts.seed ?? 1, clock: this.clock, lobbyIsland: opts.island });

    this.knownModes = Object.keys(opts.flow?.registry ?? MODE_REGISTRY);
    const initial: Record<string, unknown> = {};
    if (opts.flow?.roundsPerMatch !== undefined) initial.rounds = opts.flow.roundsPerMatch;
    this._settings = sanitizeRoomSettings({ ...initial, ...opts.settings }, defaultRoomSettings(this.knownModes), this.knownModes);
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

  /** Current room settings (a copy). */
  get settings(): RoomSettings {
    return { ...this._settings, modePool: [...this._settings.modePool] };
  }

  /**
   * May a new connection take a seat? The first connection (the room's creator) always may.
   * Otherwise refused when locked or when connected sessions ≥ settings.maxPlayers.
   */
  canAdmit(): { ok: true } | { ok: false; reason: keyof typeof JOIN_ERRORS; message: string } {
    if (this.sessions.size === 0) return { ok: true };
    if (this._settings.locked) return { ok: false, reason: "locked", message: JOIN_ERRORS.locked };
    if (this.sessions.size >= this._settings.maxPlayers) return { ok: false, reason: "full", message: JOIN_ERRORS.full };
    return { ok: true };
  }

  /** Push the room settings into MatchFlow.configure, if this MatchFlow has it (M-11). True if it was called. */
  applyFlowSettings(): boolean {
    const flow = this.flow as unknown as { configure?: (s: FlowSettings) => void };
    if (typeof flow.configure !== "function") return false;
    const s = this._settings;
    flow.configure({
      roundsPerMatch: s.rounds,
      modePool: [...s.modePool],
      selection: s.selection,
      timeScale: ROUND_LENGTH_SCALE[s.roundLength],
    });
    return true;
  }

  isJoined(sessionId: string): boolean {
    return this.players.has(sessionId);
  }

  playerIdOf(sessionId: string): string | undefined {
    return this.players.get(sessionId)?.state.id;
  }

  /** Live player states in join order. */
  playerStates(): PlayerState[] {
    return [...this.players.values()].map((p) => p.state);
  }

  /** The worldInit message a client joining right now would receive. */
  worldInitMsg(): ServerMsg {
    return { t: "worldInit", islandId: this.island.id, island: this.island, deltas: [...this.deltaLog.values()], tick: this.completedTick };
  }

  lobbyMsg(): ServerMsg {
    const players: LobbyPlayer[] = [...this.players.values()].map((p) => ({
      id: p.state.id,
      name: p.state.name,
      skin: p.state.skin,
      ready: p.ready,
      points: this.flow.pointsOf(p.state.id),
    }));
    return {
      t: "lobby",
      phase: this.flow.phase,
      players,
      hostId: this.hostId,
      round: this.flow.round,
      totalRounds: this.flow.totalRounds,
      settings: this.settings,
    };
  }

  // ───────── connection lifecycle ─────────

  connect(sessionId: string): void {
    this.sessions.add(sessionId);
  }

  disconnect(sessionId: string): void {
    this.sessions.delete(sessionId);
    const p = this.players.get(sessionId);
    if (!p) return;
    const id = p.state.id;
    this.players.delete(sessionId);
    this.statesById.delete(id);
    this.sim.removePlayer(id);
    if (this.hostSession === sessionId) {
      const next = this.players.keys().next();
      this.hostSession = next.done ? null : next.value;
    }
    this.flow.playerLeft(id);
    this.drainFlow(true);
    this.broadcast(this.lobbyMsg());
    this.maybeStart();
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
        if (this.flow.phase !== "lobby") break; // ready only matters between matches
        if (p.ready !== msg.ready) {
          p.ready = msg.ready;
          this.broadcast(this.lobbyMsg());
          this.maybeStart();
        }
        break;
      case "vote":
        this.flow.vote(p.state.id, msg.modeId);
        this.drainFlow();
        break;
      case "roomSettings":
        this.onRoomSettings(p, msg);
        break;
      case "kick":
        this.onKick(p, msg);
        break;
      case "start":
        this.onHostStart(p);
        break;
      case "profile":
        this.onProfile(p, msg);
        break;
    }
  }

  private isHost(p: Player): boolean {
    return this.hostSession === p.sessionId;
  }

  private onRoomSettings(p: Player, msg: ClientMsgOf<"roomSettings">): void {
    if (!this.isHost(p) || this.flow.phase !== "lobby") {
      this.stats.droppedUnauthorized++;
      return;
    }
    this._settings = sanitizeRoomSettings(msg.settings, this._settings, this.knownModes, this.players.size);
    this.applyFlowSettings();
    this.broadcast(this.lobbyMsg());
  }

  private onKick(p: Player, msg: ClientMsgOf<"kick">): void {
    if (!this.isHost(p)) {
      this.stats.droppedUnauthorized++;
      return;
    }
    let target: Player | undefined;
    for (const q of this.players.values()) if (q.state.id === msg.playerId) target = q;
    if (!target || target === p) {
      this.stats.droppedInvalid++;
      return;
    }
    this.sink.send(target.sessionId, { t: "event", event: { kind: "announce", text: "You were kicked by the host" } });
    // The normal disconnect path (lobby, host handover, flow.playerLeft) follows from the transport.
    if (this.sink.kick) this.sink.kick(target.sessionId);
    else this.disconnect(target.sessionId);
  }

  private onHostStart(p: Player): void {
    if (!this.isHost(p) || this.flow.phase !== "lobby" || !this._settings.hostCanStart || this.players.size < 1) {
      this.stats.droppedUnauthorized++;
      return;
    }
    this.startMatch();
  }

  private onProfile(p: Player, msg: ClientMsgOf<"profile">): void {
    const phase = this.flow.phase;
    if (phase === "countdown" || phase === "round") {
      this.stats.droppedUnauthorized++;
      return;
    }
    if (msg.name !== undefined) {
      const name = msg.name.trim();
      if (name.length > 0) p.state.name = name;
    }
    if (msg.skin !== undefined && isValidSkin(msg.skin)) p.state.skin = msg.skin;
    this.broadcast(this.lobbyMsg());
  }

  private onJoinMsg(sessionId: string, msg: ClientMsgOf<"join">): void {
    if (this.players.has(sessionId)) {
      // Repeated join: ignore (identity is fixed for the connection).
      this.stats.droppedInvalid++;
      return;
    }
    const num = this.nextPlayerNum++;
    const id = `p${num}`;
    const state = this.sim.addPlayer(id, this.nextSpawn(), { name: msg.name.trim(), skin: isValidSkin(msg.skin) ? msg.skin : formatSkin(num) });
    const p: Player = {
      sessionId,
      state,
      ready: false,
      inputs: [],
      lastSeq: -1,
      ackSeq: -1,
      bucket: new TokenBucket(INPUT_RATE_LIMIT, INPUT_RATE, this.now()),
    };
    this.players.set(sessionId, p);
    this.statesById.set(id, state);
    if (!this.hostSession) this.hostSession = sessionId;

    this.sink.send(sessionId, { t: "welcome", playerId: id, tick: this.tickNum, roomCode: this.roomCode, serverTime: this.clock() });
    this.sink.send(sessionId, this.worldInitMsg());
    this.flow.playerJoined(id); // mid-round joiners become spectators
    this.drainFlow(true);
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
      place: frame.place === true,
    });
    while (p.inputs.length > MAX_INPUT_QUEUE) {
      p.inputs.shift();
      this.stats.droppedStale++;
    }
  }

  /** Start a match once enough players are in the lobby and all of them are ready. */
  private maybeStart(): void {
    if (this.flow.phase !== "lobby" || this.players.size < this.minPlayersToStart) return;
    for (const p of this.players.values()) if (!p.ready) return;
    this.startMatch();
  }

  private startMatch(): void {
    this.applyFlowSettings();
    if (this.flow.start()) this.drainFlow();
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

    // 1. Inputs: one frame per player per tick. During the pre-round countdown movement is frozen,
    //    but frames are still consumed and acked (clients zero their own input then too).
    const frozen = !this.flow.inputEnabled;
    for (const p of this.players.values()) {
      const input = p.inputs.shift();
      if (input) p.ackSeq = input.seq;
      if (frozen) this.sim.applyInput(p.state.id, { ...emptyInput(p.ackSeq < 0 ? 0 : p.ackSeq), yaw: p.state.yaw });
      else if (input) this.sim.applyInput(p.state.id, input); // otherwise the last input stays in effect
    }

    // 2. Players (punches/throws/pounds hit blocks here), then the round (the ring hits blocks),
    //    then the world (crumble → Air, TNT), then explosions push players.
    for (const ev of this.sim.step(TICK_MS)) this.onSimEvent(ev);
    this.flow.tick(TICK_MS);
    this.world.tick(TICK_MS); // deltas arrive through onDelta → recordDeltas
    for (const ex of this.world.drainExplosions()) {
      this.broadcast({ t: "event", event: { kind: "explosion", pos: ex.pos, radius: ex.radius } });
      for (const ev of this.sim.applyExplosion(ex)) this.onSimEvent(ev);
    }
    this.drainFlow();
    this.flushBlockDeltas();

    this.snapshotAccum += SNAPSHOT_RATE;
    if (this.snapshotAccum >= TICK_RATE) {
      this.snapshotAccum -= TICK_RATE;
      this.sendSnapshots();
    }
    this.completedTick = this.tickNum;
  }

  /** Turn gameplay events into round logic and client-facing GameEvents. */
  private onSimEvent(ev: SimEvent): void {
    let event: GameEvent | undefined;
    switch (ev.kind) {
      case "punchHit":
        event = { kind: "punchHit", attackerId: ev.attackerId, victimId: ev.targetId };
        this.flow.simEvent({ kind: "punchHit", attackerId: ev.attackerId, victimId: ev.targetId });
        break;
      case "thrown": {
        const e: Extract<GameEvent, { kind: "thrown" }> = { kind: "thrown", playerId: ev.playerId, pos: [...ev.pos], vel: [...ev.vel] };
        if (ev.target.kind === "player") e.targetId = ev.target.playerId;
        else {
          e.blockType = ev.target.blockType;
          if (ev.projectileId !== undefined) e.projectileId = ev.projectileId;
        }
        event = e;
        break;
      }
      case "projectileEnd":
        event = { kind: "projectileEnd", projectileId: ev.projectileId, pos: [...ev.pos] };
        if (!ev.caught) this.flow.simEvent({ kind: "projectileEnd", throwerId: ev.throwerId, blockType: ev.blockType, pos: [...ev.pos] });
        break;
      case "caught":
        this.flow.simEvent({ kind: "caught", playerId: ev.playerId, throwerId: ev.throwerId, blockType: ev.blockType });
        break;
      case "placed":
        this.flow.simEvent({ kind: "placed", playerId: ev.playerId, pos: [...ev.pos], blockType: ev.blockType });
        break;
      case "fell": {
        const ko: Extract<GameEvent, { kind: "knockout" }> = { kind: "knockout", victimId: ev.playerId, cause: ev.cause };
        if (ev.byId) ko.byId = ev.byId;
        event = ko;
        this.flow.playerFell(ev.playerId, ev.byId); // eliminate in a round, respawn otherwise
        break;
      }
      default:
        break; // blastHit, blockHit, grabbed, released, pound: visible through snapshots/blockDelta
    }
    if (event) this.broadcast({ t: "event", event });
  }

  /**
   * Forward MatchFlow output (vote/round/results messages, lobby refreshes) in order.
   * `lobbyFollows`: the caller broadcasts a lobby right after, so skip the flow's lobby refreshes.
   */
  private drainFlow(lobbyFollows = false): void {
    // A match is running: ready flags only mean something in the lobby (clear before any lobby goes out).
    if (this.flow.phase !== "lobby") for (const p of this.players.values()) p.ready = false;
    for (const o of this.flow.drain()) {
      if (o.kind === "broadcast") this.broadcast(o.msg);
      else if (!lobbyFollows) this.broadcast(this.lobbyMsg());
    }
  }

  private sendSnapshots(): void {
    // Pack once per snapshot; only ackSeq differs per client.
    const packed: PackedPlayer[] = [];
    for (const p of this.players.values()) packed.push(packPlayer(p.state));
    const serverTime = this.clock();
    for (const p of this.players.values()) {
      this.sink.send(p.sessionId, { t: "snapshot", tick: this.tickNum, ackSeq: p.ackSeq, serverTime, p: packed });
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

  /** Replace the island (round start / back to lobby): resets the delta log, rebuilds physics, re-sends worldInit. */
  loadIsland(island: IslandJson): void {
    this.island = island;
    this.spawnCursor = 0;
    this.unsubscribeWorld();
    this.world.loadIsland(island);
    this.deltaLog.clear();
    this.pending = [];
    this.unsubscribeWorld = this.world.onDelta((ds) => this.recordDeltas(ds));
    this.sim.rebuildTerrain();
    this.broadcast(this.worldInitMsg());
  }

  dispose(): void {
    this.unsubscribeWorld();
    this.sim.dispose();
    this.players.clear();
    this.statesById.clear();
    this.sessions.clear();
  }

  private broadcast(msg: ServerMsg): void {
    for (const p of this.players.values()) this.sink.send(p.sessionId, msg);
  }
}
