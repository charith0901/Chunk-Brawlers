/**
 * MatchFlow: the round manager. A pure state machine; no sockets, timers or wall clock.
 *
 *   lobby ──start()──▶ voting ──voteDurationMs (or all voted)──▶ countdown ──countdownMs──▶ round
 *     ▲                  ▲                                                                   │
 *     │                  └──────────── results ◀── isFinished / endRound / durationMs ───────┘
 *     │                                   │ (after roundsPerMatch rounds)
 *     └──── matchEndDurationMs ──── matchEnd
 *
 * The owner drives it with `tick(dtMs)` and the event methods, applies side effects through
 * the injected `MatchHost`, and turns `drain()` outputs into ServerMsgs (most already are).
 *
 * ModeContext.emitEvent(event) comes out of drain() as {kind:"broadcast", msg:{t:"event", event}},
 * in order with the other outputs. Time base: modes only know ModeContext.now (flow time), so a
 * mode gives `hazardWarning.impactAt` in ModeContext.now ms and MatchFlow converts it to server
 * epoch ms with its clock (impactAt + clock() - now) before it goes on the wire.
 *
 * Customization (M-11): `configure({ roundsPerMatch, modePool, selection, timeScale })`, lobby only.
 * Selection "vote" offers voteOptionCount random pool modes; "host" offers the whole pool and only
 * MatchHost.hostId's vote counts (ends on the host's vote, else a seeded pick after
 * HOST_PICK_TIMEOUT_MS); "random" skips voting (results/lobby → countdown with a seeded pick,
 * no immediate repeat). A one-mode pool (set by configure) skips voting in every selection. timeScale reaches each
 * mode through ScalableGameMode.configure before setup; countdown/results/vote timings are not scaled.
 *
 * Batch 2 mode powers: each optional MatchHost power (blast, giveBlock, clearHolding,
 * setInventory, getInventory, setCatchable) the host has shows up on the round's ModeContext
 * (calls are dropped once the round is over). The server forwards gameplay events with
 * `flow.simEvent(ev)`; during a round they reach the mode's onSimEvent. When a round ends or is
 * aborted MatchFlow resets per-round sim state: setCatchable([]), then setInventory(id, 0) and
 * clearHolding(id) for every present participant.
 */
import {
  MATCH,
  createRng,
  type BlockType,
  type GameEvent,
  type GameMode,
  type IslandJson,
  type MatchPhase,
  type ModeContext,
  type ModeSelection,
  type ModeSimEvent,
  type PlayerState,
  type Vec3,
} from "@cb/shared";
import { MODE_REGISTRY, modeInfo } from "./registry.js";
import { isScalableMode, isTieredMode, type FlowOutput, type MatchFlowConfig, type MatchHost, type MatchFlowOptions } from "./types.js";

/** Pre-round freeze on the new island. Not in shared MATCH, so it lives here. */
export const DEFAULT_COUNTDOWN_MS = 3_000;
/** How long final standings stay up before the lobby returns. */
export const DEFAULT_MATCH_END_MS = 10_000;
/** Selection "host": if the host never votes, a seeded random pool mode is picked after this. */
export const HOST_PICK_TIMEOUT_MS = 60_000;
/** configure({ timeScale }) is clamped to this range. */
export const MIN_TIME_SCALE = 0.25;
export const MAX_TIME_SCALE = 4;

type GameModeFactoryLike = () => GameMode;

/** The ModeContext handed to the active mode. One per round. */
class RoundContext implements ModeContext {
  elapsed = 0;
  endRequested = false;
  active = true;
  readonly scores = new Map<string, number>();
  readonly eliminated = new Set<string>();
  pendingHud: Record<string, unknown> | null = null;

  blast?: ModeContext["blast"];
  giveBlock?: ModeContext["giveBlock"];
  clearHolding?: ModeContext["clearHolding"];
  setInventory?: ModeContext["setInventory"];
  getInventory?: ModeContext["getInventory"];
  setCatchable?: ModeContext["setCatchable"];

  constructor(
    private readonly flow: MatchFlow,
    private readonly host: MatchHost,
    private readonly isParticipant: (id: string) => boolean,
    readonly rng: () => number,
  ) {
    // Expose only the powers the host has; each one is a no-op once the round is over.
    if (host.blast) {
      const f = host.blast.bind(host);
      this.blast = (pos, radius, opts) => {
        if (this.active) f([pos[0], pos[1], pos[2]], radius, opts);
      };
    }
    if (host.giveBlock) {
      const f = host.giveBlock.bind(host);
      this.giveBlock = (id: string, t: BlockType) => {
        if (this.active && host.players.has(id)) f(id, t);
      };
    }
    if (host.clearHolding) {
      const f = host.clearHolding.bind(host);
      this.clearHolding = (id: string) => {
        if (this.active && host.players.has(id)) f(id);
      };
    }
    if (host.setInventory) {
      const f = host.setInventory.bind(host);
      this.setInventory = (id: string, count: number, t?: BlockType) => {
        if (!this.active || !host.players.has(id)) return;
        if (t === undefined) f(id, count);
        else f(id, count, t);
      };
    }
    if (host.getInventory) {
      const f = host.getInventory.bind(host);
      this.getInventory = (id: string) => (host.players.has(id) ? f(id) : 0);
    }
    if (host.setCatchable) {
      const f = host.setCatchable.bind(host);
      this.setCatchable = (types: readonly BlockType[]) => {
        if (this.active) f([...types]);
      };
    }
  }

  get world() {
    return this.host.world;
  }
  get players(): ReadonlyMap<string, Readonly<PlayerState>> {
    return this.host.players;
  }
  get now(): number {
    return this.flow.timeMs;
  }

  eliminate(playerId: string): void {
    if (!this.active || this.eliminated.has(playerId)) return;
    if (!this.host.players.has(playerId) || !this.isParticipant(playerId)) return;
    this.eliminated.add(playerId);
    this.host.setStatus(playerId, "ghost");
  }
  teleport(playerId: string, pos: [number, number, number]): void {
    if (!this.active || !this.host.players.has(playerId)) return;
    this.host.teleport(playerId, [pos[0], pos[1], pos[2]]);
  }
  addScore(playerId: string, amount: number): void {
    if (!this.active) return;
    this.scores.set(playerId, (this.scores.get(playerId) ?? 0) + amount);
  }
  getScore(playerId: string): number {
    return this.scores.get(playerId) ?? 0;
  }
  setHud(data: Record<string, unknown>): void {
    if (!this.active) return;
    // Coalesced: one modeHud per tick at most, later keys win.
    this.pendingHud = Object.assign(this.pendingHud ?? {}, data);
  }
  emitEvent(event: GameEvent): void {
    if (!this.active) return;
    this.flow.emitModeEvent(event);
  }
  announce(text: string): void {
    if (!this.active) return;
    this.flow.emitAnnounce(text);
  }
  endRound(): void {
    if (this.active) this.endRequested = true;
  }
}

export class MatchFlow {
  /** Monotonic flow time in ms (sum of tick dt). This is ModeContext.now; it never goes on the wire. */
  timeMs = 0;

  private _phase: MatchPhase = "lobby";
  private _round = 0;
  private timerMs = 0;

  private readonly host: MatchHost;
  private readonly clock: () => number;
  private readonly rng: () => number;
  private readonly registry: Readonly<Record<string, GameModeFactoryLike>>;
  private readonly lobbyIsland: IslandJson;
  private readonly cfg: {
    roundsPerMatch: number;
    /** Allowed mode ids in registry order (configure modePool); defaults to the whole registry. */
    pool: string[];
    /** True once configure set modePool: only then does a one-mode pool skip voting (see nextRound). */
    poolConfigured: boolean;
    selection: ModeSelection;
    timeScale: number;
    voteDurationMs: number;
    voteOptionCount: number;
    countdownMs: number;
    resultsDurationMs: number;
    matchEndDurationMs: number;
    placementPoints: readonly number[];
    endVoteWhenAllVoted: boolean;
  };

  private out: FlowOutput[] = [];
  private readonly points = new Map<string, number>();
  private options: string[] = [];
  private readonly votes = new Map<string, string>();
  private mode: GameMode | null = null;
  private ctx: RoundContext | null = null;
  private participants: string[] = [];
  private island: IslandJson;
  private spawnCursor = 0;
  /** Mode of the previous round (selection "random" avoids repeating it). */
  private lastModeId: string | undefined;

  /** Results of the last finished round (for tests, replays and logs). */
  lastPlacements: string[] = [];
  lastRoundPoints: Record<string, number> = {};

  constructor(opts: MatchFlowOptions) {
    this.host = opts.host;
    this.clock = opts.clock;
    this.rng = createRng(opts.seed);
    this.registry = opts.registry ?? MODE_REGISTRY;
    if (Object.keys(this.registry).length === 0) throw new Error("@cb/modes: MatchFlow needs at least one mode");
    this.lobbyIsland = opts.lobbyIsland;
    this.island = opts.lobbyIsland;
    this.cfg = {
      roundsPerMatch: opts.roundsPerMatch ?? MATCH.roundsPerMatch,
      pool: Object.keys(this.registry),
      poolConfigured: false,
      selection: "vote",
      timeScale: 1,
      voteDurationMs: opts.voteDurationMs ?? MATCH.voteDurationMs,
      voteOptionCount: opts.voteOptionCount ?? MATCH.voteOptionCount,
      countdownMs: opts.countdownMs ?? DEFAULT_COUNTDOWN_MS,
      resultsDurationMs: opts.resultsDurationMs ?? MATCH.resultsDurationMs,
      matchEndDurationMs: opts.matchEndDurationMs ?? DEFAULT_MATCH_END_MS,
      placementPoints: opts.placementPoints ?? MATCH.placementPoints,
      endVoteWhenAllVoted: opts.endVoteWhenAllVoted ?? true,
    };
  }

  // ───────── queries ─────────

  get phase(): MatchPhase {
    return this._phase;
  }
  /** 1-based number of the round being voted on, played or shown; 0 in the lobby. Use for lobby.round. */
  get round(): number {
    return this._round;
  }
  get totalRounds(): number {
    return this.cfg.roundsPerMatch;
  }
  /** False during the pre-round countdown: the server should not apply movement inputs. */
  get inputEnabled(): boolean {
    return this._phase !== "countdown";
  }
  /** The active mode (countdown, round and results), else null. */
  get currentMode(): GameMode | null {
    return this.mode;
  }
  /** The active round's ModeContext (countdown and round), else null. */
  get context(): ModeContext | null {
    return this.ctx?.active ? this.ctx : null;
  }
  /** Allowed mode ids (configure modePool), registry order. */
  get modePool(): readonly string[] {
    return this.cfg.pool;
  }
  get selection(): ModeSelection {
    return this.cfg.selection;
  }
  get timeScale(): number {
    return this.cfg.timeScale;
  }
  /** Whose vote counts under selection "host": MatchHost.hostId if present, else the first player. */
  get hostId(): string | undefined {
    const h = this.host.hostId;
    if (h !== undefined && this.host.players.has(h)) return h;
    for (const id of this.host.players.keys()) return id;
    return undefined;
  }
  /** Mode ids offered in the current (or last) vote. */
  get voteOptionIds(): readonly string[] {
    return this.options;
  }
  /** ms left in the current timed phase (0 in lobby / round). */
  get phaseRemainingMs(): number {
    return this._phase === "round" || this._phase === "lobby" ? 0 : Math.max(0, this.timerMs);
  }
  /** Total match points for lobby.players[].points. */
  pointsOf(playerId: string): number {
    return this.points.get(playerId) ?? 0;
  }
  /** Present players by points, best first (ties keep join order). */
  standings(): Array<{ id: string; points: number }> {
    return [...this.host.players.keys()]
      .map((id) => ({ id, points: this.pointsOf(id) }))
      .sort((a, b) => b.points - a.points);
  }

  /** Outputs since the last drain, in order. */
  drain(): FlowOutput[] {
    const o = this.out;
    this.out = [];
    return o;
  }

  // ───────── commands / events from the server ─────────

  /**
   * Room settings (M-11). Lobby phase only: anywhere else nothing changes and it returns false.
   * Only the given fields change. roundsPerMatch: integer ≥ 1. modePool: unknown ids are dropped,
   * an empty pool is ignored. selection: "vote" | "host" | "random". timeScale: finite > 0,
   * clamped to [MIN_TIME_SCALE, MAX_TIME_SCALE]. Invalid fields are ignored.
   */
  configure(opts: MatchFlowConfig): boolean {
    if (this._phase !== "lobby") return false;
    if (typeof opts !== "object" || opts === null) return true;
    const { roundsPerMatch, modePool, selection, timeScale } = opts;
    if (typeof roundsPerMatch === "number" && Number.isFinite(roundsPerMatch) && roundsPerMatch >= 1)
      this.cfg.roundsPerMatch = Math.floor(roundsPerMatch);
    if (Array.isArray(modePool)) {
      const pool = Object.keys(this.registry).filter((id) => modePool.includes(id));
      if (pool.length > 0) {
        this.cfg.pool = pool;
        this.cfg.poolConfigured = true;
      }
    }
    if (selection === "vote" || selection === "host" || selection === "random") this.cfg.selection = selection;
    if (typeof timeScale === "number" && Number.isFinite(timeScale) && timeScale > 0)
      this.cfg.timeScale = Math.min(MAX_TIME_SCALE, Math.max(MIN_TIME_SCALE, timeScale));
    return true;
  }

  /** Start a match from the lobby (host pressed start / everyone ready). False if not possible. */
  start(): boolean {
    if (this._phase !== "lobby" || this.host.players.size === 0) return false;
    this.points.clear();
    for (const id of this.host.players.keys()) this.points.set(id, 0);
    this._round = 0;
    this.nextRound();
    return true;
  }

  /** A ClientMsg vote. Re-voting replaces the old vote. False if ignored (under "host": anyone but the host). */
  vote(playerId: string, modeId: string): boolean {
    if (this._phase !== "voting" || !this.host.players.has(playerId) || !this.options.includes(modeId)) return false;
    if (this.cfg.selection === "host" && playerId !== this.hostId) return false;
    this.votes.set(playerId, modeId);
    this.emit({ t: "voteTally", votes: this.tally() });
    return true;
  }

  /** Call right after a player joins (after adding them to host.players). */
  playerJoined(playerId: string): void {
    if (!this.points.has(playerId)) this.points.set(playerId, 0);
    if (this._phase === "countdown") {
      this.participants.push(playerId);
      this.host.spawnPlayer(playerId, this.nextSpawn());
    } else if (this._phase === "round") {
      this.host.setStatus(playerId, "spectating");
    }
    this.lobbyChanged();
  }

  /** Call right after a player leaves (after removing them from host.players). */
  playerLeft(playerId: string): void {
    this.points.delete(playerId);
    if (this.votes.delete(playerId) && this._phase === "voting") this.emit({ t: "voteTally", votes: this.tally() });
    if (this.host.players.size === 0) {
      this.resetToLobby(false);
      return;
    }
    if (this._phase === "voting") this.maybeEndVoteEarly();
  }

  /**
   * A player dropped below FALL_Y (gameplay SimEvent "fell"). During a round the mode decides;
   * otherwise (lobby, voting, countdown, results, matchEnd) the player is respawned on the current island.
   */
  playerFell(playerId: string, byId?: string): void {
    if (!this.host.players.has(playerId)) return;
    if (this._phase === "round" && this.mode && this.ctx) {
      this.mode.onKnockout?.(this.ctx, playerId, byId);
      this.mode.onPlayerFell(this.ctx, playerId);
      return;
    }
    this.host.spawnPlayer(playerId, this.nextSpawn());
  }

  /**
   * A gameplay event for the mode (caught, projectileEnd, placed, punchHit), in sim order.
   * Forwarded to the active mode's onSimEvent during a round; ignored in every other phase.
   */
  simEvent(ev: ModeSimEvent): void {
    if (this._phase === "round" && this.mode && this.ctx?.active) this.mode.onSimEvent?.(this.ctx, ev);
  }

  /** Abort whatever is running and go back to the lobby island (e.g. host cancelled). */
  abort(): void {
    if (this._phase !== "lobby") this.resetToLobby(true);
  }

  /** Advance the flow by dtMs (call once per server tick). */
  tick(dtMs: number): void {
    if (!(dtMs > 0)) return;
    this.timeMs += dtMs;
    switch (this._phase) {
      case "lobby":
        return;
      case "voting":
        this.timerMs -= dtMs;
        if (this.timerMs <= 0) this.resolveVote();
        return;
      case "countdown":
        this.timerMs -= dtMs;
        this.flushHud();
        if (this.timerMs <= 0) {
          this._phase = "round";
          this.timerMs = 0;
          this.lobbyChanged();
        }
        return;
      case "round": {
        const mode = this.mode!;
        const ctx = this.ctx!;
        ctx.elapsed += dtMs;
        mode.onTick(ctx, dtMs);
        this.flushHud();
        if (ctx.endRequested || mode.isFinished(ctx) || ctx.elapsed >= mode.durationMs) this.finishRound();
        return;
      }
      case "results":
        this.timerMs -= dtMs;
        if (this.timerMs <= 0) {
          if (this._round >= this.cfg.roundsPerMatch) this.beginMatchEnd();
          else this.nextRound();
        }
        return;
      case "matchEnd":
        this.timerMs -= dtMs;
        if (this.timerMs <= 0) this.resetToLobby(true);
        return;
    }
  }

  /** @internal used by RoundContext.emitEvent. Converts flow-time timestamps to epoch ms (see header). */
  emitModeEvent(event: GameEvent): void {
    let ev: GameEvent = event;
    if (ev.kind === "hazardWarning") ev = { ...ev, impactAt: Math.round(ev.impactAt - this.timeMs + this.clock()) };
    this.emit({ t: "event", event: ev });
  }

  /** @internal used by RoundContext.announce */
  emitAnnounce(text: string): void {
    this.emit({ t: "event", event: { kind: "announce", text } });
  }

  // ───────── phases ─────────

  /** The next round: a vote, or (selection "random" / a one-mode pool) straight to the countdown. */
  private nextRound(): void {
    this._round++;
    this.mode = null;
    this.ctx = null;
    this.votes.clear();
    const pool = this.cfg.pool;
    // A one-mode pool chosen in the room settings has nothing to vote on. (An unconfigured flow
    // with a one-mode registry still votes: tests pin a single mode and expect the vote phase.)
    if ((pool.length === 1 && this.cfg.poolConfigured) || this.cfg.selection === "random") {
      const prev = this.lastModeId;
      const choices = pool.length > 1 && prev !== undefined && pool.includes(prev) ? pool.filter((id) => id !== prev) : pool;
      const chosen = choices.length === 1 ? choices[0]! : choices[Math.floor(this.rng() * choices.length)]!;
      this.options = [];
      this.beginCountdown(chosen);
      return;
    }
    const hostPicks = this.cfg.selection === "host";
    this.options = hostPicks ? [...pool] : this.pickOptions(pool);
    this._phase = "voting";
    const duration = hostPicks ? HOST_PICK_TIMEOUT_MS : this.cfg.voteDurationMs;
    this.timerMs = duration;
    const modes = this.options.map((id) => modeInfo(this.registry[id]!()));
    const msg: Extract<FlowOutput, { kind: "broadcast" }>["msg"] = hostPicks
      ? { t: "voteOptions", modeIds: [...this.options], endsAt: this.clock() + duration, modes, hostPicks: true }
      : { t: "voteOptions", modeIds: [...this.options], endsAt: this.clock() + duration, modes };
    this.emit(msg);
    this.lobbyChanged();
  }

  private pickOptions(pool: readonly string[]): string[] {
    const ids = [...pool];
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    }
    return ids.slice(0, Math.max(1, this.cfg.voteOptionCount));
  }

  private tally(): Record<string, number> {
    const t: Record<string, number> = {};
    for (const id of this.options) t[id] = 0;
    for (const v of this.votes.values()) t[v] = (t[v] ?? 0) + 1;
    return t;
  }

  private maybeEndVoteEarly(): void {
    if (this.cfg.selection === "host") {
      // Only the host's vote counts, and it ends the vote (next tick, after its voteTally).
      const h = this.hostId;
      if (h !== undefined && this.votes.has(h)) this.timerMs = Math.min(this.timerMs, 0);
      return;
    }
    if (!this.cfg.endVoteWhenAllVoted || this.host.players.size === 0) return;
    for (const id of this.host.players.keys()) if (!this.votes.has(id)) return;
    // Resolved on the next tick so the last voteTally goes out first and the flow stays tick-driven.
    this.timerMs = Math.min(this.timerMs, 0);
  }

  private resolveVote(): void {
    const t = this.tally();
    let best = -1;
    let tied: string[] = [];
    for (const id of this.options) {
      const n = t[id] ?? 0;
      if (n > best) {
        best = n;
        tied = [id];
      } else if (n === best) tied.push(id);
    }
    const chosen = tied.length === 1 ? tied[0]! : tied[Math.floor(this.rng() * tied.length)]!;
    this.beginCountdown(chosen);
  }

  private beginCountdown(modeId: string): void {
    const mode = this.registry[modeId]!();
    if (isScalableMode(mode)) mode.configure({ timeScale: this.cfg.timeScale });
    this.mode = mode;
    this.lastModeId = modeId;
    this.island = mode.island();
    this.host.loadIsland(this.island);
    this.participants = [...this.host.players.keys()];
    this.spawnCursor = this.island.spawns.length > 0 ? Math.floor(this.rng() * this.island.spawns.length) : 0;
    for (const id of this.participants) this.host.spawnPlayer(id, this.nextSpawn());

    const roundSeed = Math.floor(this.rng() * 0x1_0000_0000) >>> 0;
    // Reads the live list: late joiners during the countdown become participants too.
    const parts = this.participants;
    this.ctx = new RoundContext(this, this.host, (id) => parts.includes(id), createRng(roundSeed));

    this._phase = "countdown";
    this.timerMs = this.cfg.countdownMs;
    const startsAt = this.clock() + this.cfg.countdownMs;
    this.emit({
      t: "roundStart",
      modeId: mode.id,
      modeName: mode.name,
      islandId: this.island.id,
      startsAt,
      endsAt: startsAt + mode.durationMs,
    });
    this.lobbyChanged();
    mode.setup(this.ctx);
    this.flushHud();
  }

  private finishRound(): void {
    const mode = this.mode!;
    const ctx = this.ctx!;
    this.flushHud();
    const present = (id: string) => this.host.players.has(id) && this.participants.includes(id);

    const raw = isTieredMode(mode) ? mode.getPlacementTiers(ctx) : mode.getPlacements(ctx).map((id) => [id]);
    const seen = new Set<string>();
    const tiers: string[][] = [];
    for (const tier of raw) {
      const t = tier.filter((id) => present(id) && !seen.has(id));
      for (const id of t) seen.add(id);
      if (t.length > 0) tiers.push(t);
    }
    const missing = this.participants.filter((id) => present(id) && !seen.has(id));
    if (missing.length > 0) tiers.push(missing);

    const placements: string[] = [];
    const roundPoints: Record<string, number> = {};
    const table = this.cfg.placementPoints;
    for (const tier of tiers) {
      const idx = placements.length;
      const pts = table[Math.min(idx, table.length - 1)] ?? 0;
      for (const id of tier) {
        placements.push(id);
        roundPoints[id] = pts;
        this.points.set(id, this.pointsOf(id) + pts);
      }
    }
    ctx.active = false;
    this.resetRoundPowers();
    this.lastPlacements = placements;
    this.lastRoundPoints = roundPoints;
    this._phase = "results";
    this.timerMs = this.cfg.resultsDurationMs;
    this.emit({ t: "roundEnd", placements, points: roundPoints });
    this.lobbyChanged();
  }

  private beginMatchEnd(): void {
    this._phase = "matchEnd";
    this.timerMs = this.cfg.matchEndDurationMs;
    this.emit({ t: "matchEnd", standings: this.standings() });
    this.lobbyChanged();
  }

  /** Undo per-round sim state the mode may have set through its powers. */
  private resetRoundPowers(): void {
    const h = this.host;
    h.setCatchable?.([]);
    for (const id of this.participants) {
      if (!h.players.has(id)) continue;
      h.setInventory?.(id, 0);
      h.clearHolding?.(id);
    }
  }

  private resetToLobby(reload: boolean): void {
    if (this.ctx?.active) {
      this.ctx.active = false;
      this.resetRoundPowers();
    }
    if (this.ctx) this.ctx.active = false;
    this.mode = null;
    this.ctx = null;
    this.options = [];
    this.votes.clear();
    this.participants = [];
    this._phase = "lobby";
    this._round = 0;
    this.timerMs = 0;
    for (const id of this.host.players.keys()) this.points.set(id, 0);
    this.island = this.lobbyIsland;
    if (reload) {
      this.host.loadIsland(this.lobbyIsland);
      this.spawnCursor = 0;
      for (const id of this.host.players.keys()) this.host.spawnPlayer(id, this.nextSpawn());
    }
    this.lobbyChanged();
  }

  // ───────── helpers ─────────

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

  private flushHud(): void {
    const ctx = this.ctx;
    if (!ctx || !ctx.pendingHud) return;
    const data = ctx.pendingHud;
    ctx.pendingHud = null;
    this.emit({ t: "modeHud", data });
  }

  private emit(msg: Extract<FlowOutput, { kind: "broadcast" }>["msg"]): void {
    this.out.push({ kind: "broadcast", msg });
    if (msg.t === "voteTally") this.maybeEndVoteEarly();
  }

  private lobbyChanged(): void {
    this.out.push({ kind: "lobby" });
  }
}
