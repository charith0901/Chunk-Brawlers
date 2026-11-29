/**
 * Bridge Rush (M-9): two teams, one long bridge, capture the flag. Played on Long Bridge.
 *
 * Rules (defaults):
 *   - Teams: Red (0xe74c3c) and Blue (0x3498db). Participants alternate by join order (ctx.players
 *     order): 1st Red, 2nd Blue, 3rd Red... Anyone joining later (countdown joiners) goes to the
 *     smaller team (Red on a tie). At setup everyone is teleported to their own base.
 *   - Flags sit at their home (markers flag0/flag1). An alive player touching the ENEMY flag
 *     (horizontal distance ≤ 1.25, |dy| ≤ 2) picks it up; it follows the carrier.
 *   - Capture: a carrier within 2 blocks (horizontal, |dy| ≤ 2.5) of their OWN flag's home, while
 *     their own flag is home (not carried), scores 1 team point; the enemy flag goes home.
 *     announce "Red captured the flag! (2-1)".
 *   - A carrier who falls, leaves or stops being alive drops the flag, which returns home at once.
 *   - Falling never eliminates: 2 s later you are teleported to one of your base's spawn points
 *     (round-robin per team). Nobody is ever eliminated.
 *   - Erosion: punches erode the bridge naturally. From 45 s the mode also cracks one random
 *     surface block of the middle third of the bridge (power 1, cause "mode") every 3 s.
 *   - First team to 3 captures wins; otherwise the round ends at 180 s.
 *   - Round length (M-11, configure({ timeScale })): durationMs and the erosion start scale (0.6:
 *     108 s cap, erosion from 27 s). 3 captures to win does NOT scale: a capture run is ~15-25 s,
 *     so 3 still fit in 108 s, and a timeout ranks by captures (or a draw). The crack interval
 *     and respawn delay stay.
 *   - Placements: winning team as one tier, then the other team; a draw is one tier for all.
 *
 * modeHud (sent whenever anything changes; carried flags move with their carrier):
 *   { visuals: { teams: { byPlayer, colors, names }, flags: [{ team, pos, home, carrierId? }] },
 *     teamScores: [red, blue], scoreTarget: 3, status }
 *   flag pos is rounded to 0.1 block; status: "Capture the enemy flag!" or "<Team> has your flag!".
 */
import {
  BLOCK_DEFS,
  type GameMode,
  type GameModeFactory,
  type IslandJson,
  type ModeContext,
  type ModeHudData,
  type ModeVisuals,
  type Vec3,
} from "@cb/shared";
import { BRIDGE_FLAGS, BRIDGE_TOP_Y, BRIDGE_WIDTH_Z, BRIDGE_X0, BRIDGE_X1, makeLongBridgeIsland } from "../islands/longBridge.js";
import type { ModeConfig, ScalableGameMode, TieredGameMode } from "../types.js";
import { distXZ, participantIds, sameJson, scaleMs, stripUndefined, validTimeScale } from "./common.js";

export const BRIDGE_ID = "bridge-rush";

export interface BridgeRushOptions {
  durationMs?: number;
  capturesToWin?: number;
  respawnDelayMs?: number;
  pickupRadius?: number;
  captureRadius?: number;
  /** Mode erosion of the bridge's middle third; 0 disables it. */
  crackIntervalMs?: number;
  crackStartMs?: number;
  island?: () => IslandJson;
}

export const BRIDGE_DEFAULTS = {
  durationMs: 180_000,
  capturesToWin: 3,
  respawnDelayMs: 2_000,
  pickupRadius: 1.25,
  captureRadius: 2,
  crackIntervalMs: 3_000,
  crackStartMs: 45_000,
} as const;

export const BRIDGE_TEAM_NAMES: readonly string[] = ["Red", "Blue"];
export const BRIDGE_TEAM_COLORS: readonly number[] = [0xe74c3c, 0x3498db];

interface Flag {
  team: number;
  home: Vec3;
  carrierId?: string;
}

export class BridgeRush implements TieredGameMode, ScalableGameMode {
  readonly id = BRIDGE_ID;
  readonly name = "Bridge Rush";
  readonly description = "Two teams, one crumbling bridge. Grab the enemy flag and bring it home. First to 3 wins.";
  durationMs: number;
  /** Effective options (after configure's timeScale). */
  opts: Required<Omit<BridgeRushOptions, "island">>;
  timeScale = 1;
  private readonly base: Required<Omit<BridgeRushOptions, "island">>;
  private readonly islandFn: () => IslandJson;

  /** player id → team index. */
  readonly teamOf = new Map<string, number>();
  readonly teamScores = [0, 0];
  readonly flags: Flag[] = [];
  /** Spawn points per team (from the island, split by side). */
  private teamSpawns: Vec3[][] = [[], []];
  private spawnCursor = [0, 0];
  private readonly respawnAt = new Map<string, number>();
  private nextCrackAt = 0;
  private midX0 = 0;
  private midX1 = 0;
  private surfaceY = BRIDGE_TOP_Y;
  private originZ = 0;
  private lastHud: ModeHudData | null = null;

  constructor(opts: BridgeRushOptions = {}) {
    const { island, ...rest } = opts;
    this.opts = { ...BRIDGE_DEFAULTS, ...stripUndefined(rest) };
    this.base = { ...this.opts };
    this.durationMs = this.opts.durationMs;
    this.islandFn = island ?? (() => makeLongBridgeIsland());
  }

  /** M-11: scale the schedule (relative to the constructor options). Call before setup. */
  configure(opts: ModeConfig): void {
    const s = validTimeScale(opts.timeScale);
    const b = this.base;
    this.timeScale = s;
    this.opts = { ...b, durationMs: scaleMs(b.durationMs, s), crackStartMs: scaleMs(b.crackStartMs, s) };
    this.durationMs = this.opts.durationMs;
  }

  island(): IslandJson {
    return this.islandFn();
  }

  setup(ctx: ModeContext): void {
    const island = this.island();
    const homes: Vec3[] = [0, 1].map((t) => {
      const m = island.markers?.[`flag${t}`] ?? BRIDGE_FLAGS[t]!;
      return [m[0], m[1], m[2]] as Vec3;
    });
    this.flags.length = 0;
    for (let t = 0; t < 2; t++) this.flags.push({ team: t, home: homes[t]! });
    // Spawns go to the team whose home they're closer to.
    this.teamSpawns = [[], []];
    for (const s of island.spawns) {
      const t = distXZ(s, homes[0]!) <= distXZ(s, homes[1]!) ? 0 : 1;
      this.teamSpawns[t]!.push([s[0], s[1], s[2]]);
    }
    for (let t = 0; t < 2; t++) if (this.teamSpawns[t]!.length === 0) this.teamSpawns[t]!.push([homes[t]![0], homes[t]![1] + 1, homes[t]![2]]);
    this.spawnCursor = [0, 0];
    this.teamScores[0] = 0;
    this.teamScores[1] = 0;
    this.teamOf.clear();
    this.respawnAt.clear();
    const len = BRIDGE_X1 - BRIDGE_X0;
    this.midX0 = island.origin[0] + BRIDGE_X0 + len / 3;
    this.midX1 = island.origin[0] + BRIDGE_X1 - len / 3;
    this.surfaceY = island.origin[1] + BRIDGE_TOP_Y;
    this.originZ = island.origin[2];
    this.nextCrackAt = this.opts.crackStartMs;
    this.lastHud = null;
    participantIds(ctx).forEach((id, i) => {
      this.teamOf.set(id, i % 2);
      ctx.teleport(id, this.nextSpawn(i % 2));
    });
    this.pushHud(ctx);
  }

  /** Team sizes among present players. */
  private sizes(ctx: ModeContext): [number, number] {
    const n: [number, number] = [0, 0];
    for (const [id, t] of this.teamOf) if (ctx.players.has(id)) n[t as 0 | 1]++;
    return n;
  }

  private nextSpawn(team: number): Vec3 {
    const list = this.teamSpawns[team]!;
    const s = list[this.spawnCursor[team]!++ % list.length]!;
    return [s[0], s[1], s[2]];
  }

  onTick(ctx: ModeContext, _dtMs: number): void {
    // Late joiners (countdown) join the smaller team.
    for (const id of participantIds(ctx)) {
      if (this.teamOf.has(id)) continue;
      const [a, b] = this.sizes(ctx);
      const t = b < a ? 1 : 0;
      this.teamOf.set(id, t);
      ctx.teleport(id, this.nextSpawn(t));
    }
    // Respawns.
    for (const [id, at] of this.respawnAt) {
      if (ctx.elapsed < at) continue;
      this.respawnAt.delete(id);
      const t = this.teamOf.get(id);
      if (t !== undefined && ctx.players.has(id)) ctx.teleport(id, this.nextSpawn(t));
    }
    // Flags.
    for (const f of this.flags) {
      if (f.carrierId !== undefined && !this.active(ctx, f.carrierId)) f.carrierId = undefined;
    }
    for (const [id, team] of this.teamOf) {
      if (!this.active(ctx, id)) continue;
      const pos = ctx.players.get(id)!.pos;
      const enemy = this.flags[1 - team]!;
      if (enemy.carrierId === undefined && distXZ(pos, enemy.home) <= this.opts.pickupRadius && Math.abs(pos[1] - enemy.home[1]) <= 2) {
        enemy.carrierId = id;
        ctx.announce(`${id} took the ${BRIDGE_TEAM_NAMES[enemy.team]} flag!`);
      }
      const own = this.flags[team]!;
      if (enemy.carrierId === id && own.carrierId === undefined && distXZ(pos, own.home) <= this.opts.captureRadius && Math.abs(pos[1] - own.home[1]) <= 2.5) {
        enemy.carrierId = undefined;
        this.teamScores[team]!++;
        ctx.addScore(id, 1);
        ctx.announce(`${BRIDGE_TEAM_NAMES[team]} captured the flag! (${this.teamScores[0]}-${this.teamScores[1]})`);
      }
    }
    this.erode(ctx);
    this.pushHud(ctx);
  }

  /** Alive, present, on a team, and not waiting to respawn. */
  private active(ctx: ModeContext, id: string): boolean {
    const p = ctx.players.get(id);
    return !!p && p.status === "alive" && this.teamOf.has(id) && !this.respawnAt.has(id);
  }

  private erode(ctx: ModeContext): void {
    if (this.opts.crackIntervalMs <= 0) return;
    while (ctx.elapsed >= this.nextCrackAt) {
      this.nextCrackAt += this.opts.crackIntervalMs;
      const x = Math.floor(this.midX0 + ctx.rng() * (this.midX1 - this.midX0));
      // The bridge surface at column x (its width varies): pick among solid surface blocks.
      const zs: number[] = [];
      for (let z = this.originZ; z < this.originZ + BRIDGE_WIDTH_Z; z++) {
        const def = BLOCK_DEFS[ctx.world.getBlock(x, this.surfaceY, z)];
        if (def.solid && Number.isFinite(def.hitsToBreak)) zs.push(z);
      }
      const z = zs.length > 0 ? zs[Math.floor(ctx.rng() * zs.length)]! : undefined;
      if (z !== undefined) ctx.world.hit(x, this.surfaceY, z, 1, { kind: "mode" });
    }
  }

  onPlayerFell(ctx: ModeContext, playerId: string): void {
    if (!this.teamOf.has(playerId) || this.respawnAt.has(playerId)) return;
    for (const f of this.flags) if (f.carrierId === playerId) f.carrierId = undefined;
    this.respawnAt.set(playerId, ctx.elapsed + this.opts.respawnDelayMs);
    this.pushHud(ctx);
  }

  /** 0 or 1 once a team has enough captures, else -1. */
  winner(): number {
    const n = this.opts.capturesToWin;
    return this.teamScores[0]! >= n ? 0 : this.teamScores[1]! >= n ? 1 : -1;
  }

  isFinished(_ctx: ModeContext): boolean {
    return this.winner() >= 0;
  }

  getPlacementTiers(ctx: ModeContext): string[][] {
    const members = (t: number) => [...this.teamOf].filter(([id, team]) => team === t && ctx.players.has(id)).map(([id]) => id);
    const [a, b] = this.teamScores as [number, number];
    if (a === b) return [[...members(0), ...members(1)]].filter((t) => t.length > 0);
    const first = a > b ? 0 : 1;
    return [members(first), members(1 - first)].filter((t) => t.length > 0);
  }

  getPlacements(ctx: ModeContext): string[] {
    return this.getPlacementTiers(ctx).flat();
  }

  private flagPos(ctx: ModeContext, f: Flag): Vec3 {
    const p = f.carrierId !== undefined ? ctx.players.get(f.carrierId)?.pos : undefined;
    const src = p ?? f.home;
    return [round1(src[0]), round1(src[1]), round1(src[2])];
  }

  private pushHud(ctx: ModeContext): void {
    const byPlayer: Record<string, number> = {};
    for (const [id, t] of this.teamOf) if (ctx.players.has(id)) byPlayer[id] = t;
    const flags: NonNullable<ModeVisuals["flags"]> = this.flags.map((f) => {
      const o: NonNullable<ModeVisuals["flags"]>[number] = { team: f.team, pos: this.flagPos(ctx, f), home: [f.home[0], f.home[1], f.home[2]] };
      if (f.carrierId !== undefined) o.carrierId = f.carrierId;
      return o;
    });
    const taken = this.flags.find((f) => f.carrierId !== undefined);
    const status = taken
      ? `${BRIDGE_TEAM_NAMES[1 - taken.team]} has the ${BRIDGE_TEAM_NAMES[taken.team]} flag!`
      : "Capture the enemy flag!";
    const hud: ModeHudData = {
      visuals: {
        teams: { byPlayer, colors: [...BRIDGE_TEAM_COLORS], names: [...BRIDGE_TEAM_NAMES] },
        flags,
      },
      teamScores: [this.teamScores[0]!, this.teamScores[1]!],
      scoreTarget: this.opts.capturesToWin,
      status,
    };
    if (this.lastHud && sameJson(hud, this.lastHud)) return;
    this.lastHud = hud;
    ctx.setHud(hud);
  }
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export const bridgeRush: GameModeFactory = (): GameMode => new BridgeRush();

export function createBridgeRush(opts: BridgeRushOptions = {}): BridgeRush {
  return new BridgeRush(opts);
}
