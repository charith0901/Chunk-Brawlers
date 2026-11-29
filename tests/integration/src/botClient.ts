/**
 * Q-1: a headless bot client.
 *
 * - Connects with @colyseus/sdk and follows the contracts.md handshake: connect, register handlers,
 *   send `join`, then expect `welcome` → `worldInit` → `lobby`.
 * - Mirrors the world: a real `VoxelWorld` loaded from `worldInit`, updated only via `applyDeltas`
 *   (the mirror is never ticked, exactly like a client).
 * - Sends random but plausible inputs at INPUT_RATE from a seeded `createRng`: a heading that drifts,
 *   occasional stops, a steer back toward the island centre when far out, rare button presses.
 * - Counts wire bytes per message type by wrapping the SDK connection's `onmessage` (each WebSocket
 *   frame carries exactly one Colyseus message, dispatched synchronously).
 * - Answers desync checkpoints: `captureAt(tick)` captures the mirror as of server tick `tick`, i.e.
 *   right before the first message that belongs to a later tick (or right after snapshot `tick`).
 */
import { Client, type Room } from "@colyseus/sdk";
import {
  INPUT_RATE,
  ROOM_NAME,
  createRng,
  isServerMsg,
  isWireSnapshot,
  unpackSnapshot,
  type ClientMsg,
  type ServerMsg,
  type ServerMsgOf,
  type Vec3,
} from "@cb/shared";
import { VoxelWorld } from "@cb/world";
import { captureWorld, type Box, type WorldCapture } from "./worldHash.js";

export interface TrafficCounter {
  count: number;
  bytes: number;
}

export interface BotOptions {
  endpoint: string;
  name: string;
  seed: number;
  /** Room code to join. Omit to create (host). */
  code?: string;
  /** Centre the bot steers back to when it wanders off. */
  home?: [x: number, z: number];
  /** Distance from `home` beyond which the bot turns back. */
  leash?: number;
}

interface PendingCapture {
  tick: number;
  box: Box;
  resolve: (c: WorldCapture | "missed") => void;
}

export class BotClient {
  readonly name: string;
  readonly rng: () => number;
  /** Bytes/count per server message type (`_protocol` = non-message frames such as pings). */
  readonly inbound = new Map<string, TrafficCounter>();
  readonly outbound = new Map<string, TrafficCounter>();
  /** Protocol/contract violations seen by this bot. The run fails if any are present. */
  readonly errors: string[] = [];

  world: VoxelWorld | null = null;
  welcome: ServerMsgOf<"welcome"> | null = null;
  worldInits = 0;
  lastTick = -1;
  lastAckSeq = -1;
  seq = 0;
  selfPos: Vec3 | null = null;
  connectedAt = 0;
  disconnectedAt = 0;

  private frameBytes = 0;
  private inputTimer: ReturnType<typeof setInterval> | undefined;
  private captures: PendingCapture[] = [];
  private leaving = false;
  private heading: number;
  private stopFrames = 0;
  private readonly home: [number, number];
  private readonly leash: number;

  private constructor(readonly room: Room, opts: BotOptions) {
    this.name = opts.name;
    this.rng = createRng(opts.seed);
    this.heading = this.rng() * Math.PI * 2;
    this.home = opts.home ?? [0, 0];
    this.leash = opts.leash ?? 10;
    this.connectedAt = performance.now();
    this.instrument();
    room.onMessage("*", (type: string | number, payload: unknown) => this.onMessage(String(type), payload));
    room.onLeave((code: number) => {
      this.disconnectedAt = performance.now();
      this.stopInputs();
      if (!this.leaving) this.errors.push(`unexpected leave (code ${code})`);
      for (const c of this.captures.splice(0)) c.resolve("missed");
    });
  }

  static async connect(opts: BotOptions): Promise<BotClient> {
    const client = new Client(opts.endpoint);
    const room = opts.code === undefined ? await client.create(ROOM_NAME, {}) : await client.join(ROOM_NAME, { code: opts.code });
    return new BotClient(room, opts);
  }

  get playerId(): string | undefined {
    return this.welcome?.playerId;
  }

  get roomCode(): string | undefined {
    return this.welcome?.roomCode;
  }

  /** Send `join`, wait for welcome + worldInit, then start sending inputs. */
  async join(timeoutMs = 5000): Promise<ServerMsgOf<"welcome">> {
    this.send({ t: "join", name: this.name });
    await waitUntil(() => this.welcome !== null && this.world !== null, timeoutMs, `${this.name}: welcome/worldInit`);
    this.send({ t: "ready", ready: true });
    // Catch-up pacing: timers are coarse (~15.6 ms on Windows), so a plain 33 ms interval runs at
    // ~23 Hz. Poll every 10 ms and send however many frames are due to average exactly INPUT_RATE
    // (at most 2 back to back, well within the server's 2× rate limit).
    const start = performance.now();
    let sent = 0;
    this.inputTimer = setInterval(() => {
      const due = Math.floor(((performance.now() - start) / 1000) * INPUT_RATE);
      if (due - sent > 2) sent = due - 2; // after a stall, don't flood
      while (sent < due) {
        sent++;
        this.sendInput();
      }
    }, 10);
    return this.welcome!;
  }

  async leave(): Promise<void> {
    this.leaving = true;
    this.stopInputs();
    if (this.room.connection.isOpen) await this.room.leave(true);
  }

  /**
   * Capture the mirror as it stands after all messages of server tick `tick`. Resolves "missed"
   * if this bot has already processed a later tick (the checkpoint was registered too late).
   */
  captureAt(tick: number, box: Box): Promise<WorldCapture | "missed"> {
    if (this.lastTick > tick || this.world === null) return Promise.resolve("missed");
    return new Promise((resolve) => this.captures.push({ tick, box, resolve }));
  }

  totalInboundBytes(): number {
    let n = 0;
    for (const c of this.inbound.values()) n += c.bytes;
    return n;
  }

  totalOutboundBytes(): number {
    let n = 0;
    for (const c of this.outbound.values()) n += c.bytes;
    return n;
  }

  // ───────── internals ─────────

  private send(msg: ClientMsg): void {
    this.outboundType = msg.t;
    this.room.send(msg.t, msg);
  }

  /** Wrap the SDK connection to see raw frame sizes in both directions. */
  private instrument(): void {
    const conn = this.room.connection;
    const events = conn.events;
    const origOnMessage = events.onmessage;
    events.onmessage = (ev: MessageEvent) => {
      const data = ev.data as ArrayBuffer | Uint8Array;
      this.frameBytes = data.byteLength;
      origOnMessage?.(ev);
      if (this.frameBytes > 0) bump(this.inbound, "_protocol", this.frameBytes);
      this.frameBytes = 0;
    };
    const origSend = conn.send.bind(conn);
    conn.send = (data: Buffer | Uint8Array) => {
      bump(this.outbound, this.outboundType, data.byteLength);
      this.outboundType = "_protocol";
      origSend(data);
    };
  }

  private outboundType = "_protocol";

  private onMessage(type: string, payload: unknown): void {
    bump(this.inbound, type, this.frameBytes);
    this.frameBytes = 0;
    // Snapshots travel packed since N-5; decode to the logical message.
    if (type === "snapshot" && isWireSnapshot(payload)) payload = unpackSnapshot(payload);
    if (!isServerMsg(payload) || payload.t !== type) {
      this.errors.push(`bad server message under type ${type}`);
      return;
    }
    this.handle(payload);
  }

  private handle(msg: ServerMsg): void {
    // Checkpoints: anything from a later tick (or a world reload) means the checkpoint tick is complete.
    if (this.captures.length > 0) {
      // worldInit.tick = last tick fully simulated before the reload (older servers: unknown → Infinity).
      const t = msg.t === "blockDelta" ? msg.tick - 1 : msg.t === "snapshot" ? msg.tick - 1 : msg.t === "worldInit" ? (msg.tick ?? Infinity) : -Infinity;
      this.resolveCaptures(t);
    }

    switch (msg.t) {
      case "welcome":
        if (this.welcome) this.errors.push("second welcome");
        this.welcome = msg;
        this.lastTick = msg.tick;
        break;
      case "worldInit":
        if (!this.welcome) this.errors.push("worldInit before welcome");
        this.worldInits++;
        if (!this.world) this.world = new VoxelWorld();
        this.world.loadIsland(msg.island);
        this.world.applyDeltas(msg.deltas);
        break;
      case "blockDelta":
        if (!this.world) {
          this.errors.push(`blockDelta@${msg.tick} before worldInit`);
          break;
        }
        this.noteTick(msg.tick, "blockDelta");
        this.world.applyDeltas(msg.changes);
        break;
      case "snapshot": {
        this.noteTick(msg.tick, "snapshot");
        if (msg.ackSeq < this.lastAckSeq) this.errors.push(`ackSeq went back ${this.lastAckSeq} → ${msg.ackSeq}`);
        if (msg.ackSeq > this.seq) this.errors.push(`ackSeq ${msg.ackSeq} > last sent seq ${this.seq}`);
        this.lastAckSeq = msg.ackSeq;
        const me = msg.players.find((p) => p.id === this.playerId);
        if (!me) this.errors.push(`snapshot@${msg.tick} lacks own player ${this.playerId}`);
        else this.selfPos = me.pos;
        // A snapshot is the last message of its tick: captures for exactly this tick can resolve now.
        if (this.captures.length > 0) this.resolveCaptures(msg.tick);
        break;
      }
      default:
        break;
    }
  }

  private noteTick(tick: number, what: string): void {
    // Snapshots and blockDeltas of the same tick may share a number; going backwards is a bug.
    if (tick < this.lastTick) this.errors.push(`${what} tick went back ${this.lastTick} → ${tick}`);
    this.lastTick = Math.max(this.lastTick, tick);
  }

  /** Resolve every pending capture whose tick is ≤ `completeThrough`. */
  private resolveCaptures(completeThrough: number): void {
    if (!this.world) return;
    const keep: PendingCapture[] = [];
    for (const c of this.captures) {
      if (c.tick <= completeThrough) c.resolve(captureWorld(this.world, c.box));
      else keep.push(c);
    }
    this.captures = keep;
  }

  private stopInputs(): void {
    if (this.inputTimer) clearInterval(this.inputTimer);
    this.inputTimer = undefined;
  }

  private sendInput(): void {
    if (!this.room.connection.isOpen) return;
    const r = this.rng;
    // Wander: drift the heading, sometimes pick a new one, sometimes stand still for a bit.
    this.heading += (r() - 0.5) * 0.5;
    if (r() < 0.02) this.heading = r() * Math.PI * 2;
    if (this.stopFrames > 0) this.stopFrames--;
    else if (r() < 0.01) this.stopFrames = 10 + Math.floor(r() * 30);
    if (this.selfPos) {
      const dx = this.home[0] - this.selfPos[0];
      const dz = this.home[1] - this.selfPos[2];
      if (Math.hypot(dx, dz) > this.leash) this.heading = Math.atan2(-dx, -dz);
    }
    const mag = this.stopFrames > 0 ? 0 : 0.5 + r() * 0.499;
    // yaw 0 faces -Z, so forward = (-sin yaw, -cos yaw).
    const move: [number, number] = [-Math.sin(this.heading) * mag, -Math.cos(this.heading) * mag];
    this.send({
      t: "input",
      seq: ++this.seq,
      move,
      yaw: this.heading,
      jump: r() < 0.04,
      punch: r() < 0.08,
      grab: r() < 0.02,
      dive: r() < 0.01,
    });
  }
}

function bump(m: Map<string, TrafficCounter>, key: string, bytes: number): void {
  let c = m.get(key);
  if (!c) m.set(key, (c = { count: 0, bytes: 0 }));
  c.count++;
  c.bytes += bytes;
}

export async function waitUntil(pred: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!pred()) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
