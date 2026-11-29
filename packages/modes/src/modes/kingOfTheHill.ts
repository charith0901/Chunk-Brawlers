/**
 * King of the Crumbling Hill (M-3). Stand on the summit to earn hill time while everyone tears
 * the hill apart beneath you.
 *
 * Rules (defaults):
 *   - The zone is a vertical cylinder around markers.peak: radius 3.5 blocks, from 5 blocks below
 *     the peak (feet y) to 4 above. As the summit erodes, a pit inside the radius still counts.
 *   - Exactly one alive player in the zone scores hill time (1 point per second). Two or more:
 *     contested, nobody scores.
 *   - Falling never eliminates: after 2 s you are teleported to a spawn point on the third terrace
 *     (knockback % is kept). While waiting you cannot score.
 *   - Erosion: players punch/pound the hill (gameplay cracks blocks). From 20 s the mode also
 *     cracks one random summit block (power 1, cause "mode") every 2.5 s, so an undefended summit
 *     slowly sinks.
 *   - First to 30 s of hill time wins; otherwise the round ends at 150 s.
 *   - Round length (M-11, configure({ timeScale })): durationMs and the erosion start scale (0.6:
 *     90 s round, erosion from 12 s). The 30 s hill-time target does NOT: at 90 s it is still
 *     reachable by a dominant king, and a timeout ranks by hill time anyway. The crack interval,
 *     respawn delay and zone are physical tuning and stay as they are.
 *   - Placements by whole seconds of hill time, best first; equal seconds share a tier.
 *
 * modeHud (sent whenever any value changes; whole-second scores keep it to ~1 Hz):
 *   { visuals: { zone: { center, radius, ownerId?, contested } }, scores, scoreLabel: "Hill time",
 *     scoreTarget: 30, status, highlightId? }   (highlightId = the player currently scoring)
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
import { makeHillIsland } from "../islands/hill.js";
import type { ModeConfig, ScalableGameMode, TieredGameMode } from "../types.js";
import { RespawnQueue, participantIds, sameJson, scaleMs, tiersByScore, validTimeScale } from "./common.js";

export const KOTH_ID = "king-of-the-hill";

export interface KingOfTheHillOptions {
  durationMs?: number;
  /** Hill time (seconds) that wins the round. */
  scoreTarget?: number;
  zoneRadius?: number;
  /** Zone extends this far below / above the peak marker (feet y). */
  zoneBelow?: number;
  zoneAbove?: number;
  respawnDelayMs?: number;
  /** When the mode starts cracking the summit, and how often (ms). summitCrackEveryMs 0 = off. */
  summitCrackDelayMs?: number;
  summitCrackEveryMs?: number;
  island?: () => IslandJson;
}

export const KOTH_DEFAULTS = {
  durationMs: 150_000,
  scoreTarget: 30,
  zoneRadius: 3.5,
  zoneBelow: 5,
  zoneAbove: 4,
  respawnDelayMs: 2_000,
  summitCrackDelayMs: 20_000,
  summitCrackEveryMs: 2_500,
} as const;

export class KingOfTheHill implements TieredGameMode, ScalableGameMode {
  readonly id = KOTH_ID;
  readonly name = "King of the Crumbling Hill";
  readonly description = "Hold the summit alone to score. Everyone else is busy tearing the hill apart under your feet.";
  durationMs: number;
  timeScale = 1;
  readonly scoreTarget: number;
  readonly zoneRadius: number;
  readonly respawnDelayMs: number;
  private readonly zoneBelow: number;
  private readonly zoneAbove: number;
  private crackDelayMs: number;
  private readonly base: { durationMs: number; crackDelayMs: number };
  private readonly crackEveryMs: number;
  private readonly islandFn: () => IslandJson;

  peak: Vec3 = [0, 0, 0];
  /** ms of hill time per player. */
  readonly hillMs = new Map<string, number>();
  ownerId: string | undefined;
  contested = false;
  private respawns = new RespawnQueue([], 0);
  private crackColumns: Array<[number, number]> = [];
  private nextCrackAt = 0;
  private lastHud: ModeHudData | null = null;

  constructor(opts: KingOfTheHillOptions = {}) {
    this.durationMs = opts.durationMs ?? KOTH_DEFAULTS.durationMs;
    this.scoreTarget = opts.scoreTarget ?? KOTH_DEFAULTS.scoreTarget;
    this.zoneRadius = opts.zoneRadius ?? KOTH_DEFAULTS.zoneRadius;
    this.zoneBelow = opts.zoneBelow ?? KOTH_DEFAULTS.zoneBelow;
    this.zoneAbove = opts.zoneAbove ?? KOTH_DEFAULTS.zoneAbove;
    this.respawnDelayMs = opts.respawnDelayMs ?? KOTH_DEFAULTS.respawnDelayMs;
    this.crackDelayMs = opts.summitCrackDelayMs ?? KOTH_DEFAULTS.summitCrackDelayMs;
    this.crackEveryMs = opts.summitCrackEveryMs ?? KOTH_DEFAULTS.summitCrackEveryMs;
    this.islandFn = opts.island ?? (() => makeHillIsland());
    this.base = { durationMs: this.durationMs, crackDelayMs: this.crackDelayMs };
  }

  /** M-11: scale the schedule (relative to the constructor options). Call before setup. */
  configure(opts: ModeConfig): void {
    const s = validTimeScale(opts.timeScale);
    this.timeScale = s;
    this.durationMs = scaleMs(this.base.durationMs, s);
    this.crackDelayMs = scaleMs(this.base.crackDelayMs, s);
  }

  /** When the mode starts cracking the summit (round ms, after scaling). */
  get summitCrackDelayMs(): number {
    return this.crackDelayMs;
  }

  island(): IslandJson {
    return this.islandFn();
  }

  setup(ctx: ModeContext): void {
    const island = this.island();
    const p = island.markers?.peak ?? island.markers?.center;
    const [ox, oy, oz] = island.origin;
    const [sx, sy, sz] = island.size;
    this.peak = p ? [p[0], p[1], p[2]] : [ox + sx / 2, oy + sy, oz + sz / 2];
    this.hillMs.clear();
    this.ownerId = undefined;
    this.contested = false;
    this.respawns = new RespawnQueue(island.spawns, this.respawnDelayMs);
    this.crackColumns = [];
    const r = this.zoneRadius + 1;
    for (let z = Math.floor(this.peak[2] - r); z <= Math.floor(this.peak[2] + r); z++)
      for (let x = Math.floor(this.peak[0] - r); x <= Math.floor(this.peak[0] + r); x++)
        if (Math.hypot(x + 0.5 - this.peak[0], z + 0.5 - this.peak[2]) <= r) this.crackColumns.push([x, z]);
    this.nextCrackAt = this.crackDelayMs;
    this.lastHud = null;
    this.pushHud(ctx);
  }

  /** Is this position inside the scoring cylinder? */
  inZone(pos: Readonly<Vec3>): boolean {
    const dy = pos[1] - this.peak[1];
    if (dy < -this.zoneBelow || dy > this.zoneAbove) return false;
    return Math.hypot(pos[0] - this.peak[0], pos[2] - this.peak[2]) <= this.zoneRadius;
  }

  hillSeconds(id: string): number {
    return Math.floor(((this.hillMs.get(id) ?? 0) + 1e-6) / 1000); // tick sums of 33.33 ms
  }

  onTick(ctx: ModeContext, dtMs: number): void {
    this.respawns.tick(ctx);

    let first: string | undefined;
    let count = 0;
    for (const p of ctx.players.values()) {
      if (p.status !== "alive" || this.respawns.has(p.id) || !this.inZone(p.pos)) continue;
      if (count === 0) first = p.id;
      count++;
    }
    this.contested = count >= 2;
    this.ownerId = count === 1 ? first : undefined;
    if (this.ownerId) {
      this.hillMs.set(this.ownerId, (this.hillMs.get(this.ownerId) ?? 0) + dtMs);
      ctx.addScore(this.ownerId, dtMs / 1000);
    }

    if (this.crackEveryMs > 0 && ctx.elapsed >= this.nextCrackAt) {
      this.nextCrackAt += this.crackEveryMs;
      this.crackSummit(ctx);
    }
    this.pushHud(ctx);
  }

  /** Crack the highest block of a random summit column (a few tries if the column is gone). */
  private crackSummit(ctx: ModeContext): void {
    if (this.crackColumns.length === 0) return;
    const yTop = Math.floor(this.peak[1]) - 1;
    for (let attempt = 0; attempt < 4; attempt++) {
      const [x, z] = this.crackColumns[Math.floor(ctx.rng() * this.crackColumns.length)]!;
      for (let y = yTop; y >= yTop - this.zoneBelow; y--) {
        const t = ctx.world.getBlock(x, y, z);
        if (!BLOCK_DEFS[t].solid) continue;
        if (!Number.isFinite(BLOCK_DEFS[t].hitsToBreak)) break;
        ctx.world.hit(x, y, z, 1, { kind: "mode" });
        return;
      }
    }
  }

  private pushHud(ctx: ModeContext): void {
    const scores: Record<string, number> = {};
    for (const id of participantIds(ctx)) scores[id] = this.hillSeconds(id);
    const zone: NonNullable<ModeVisuals["zone"]> = {
      center: [this.peak[0], this.peak[1], this.peak[2]],
      radius: this.zoneRadius,
      contested: this.contested,
    };
    if (this.ownerId) zone.ownerId = this.ownerId;
    const status = this.contested
      ? "Hill contested!"
      : this.ownerId
        ? "The hill has a king!"
        : ctx.elapsed >= this.crackDelayMs && this.crackEveryMs > 0
          ? "Take the hill before it crumbles!"
          : "Take the hill!";
    const hud: ModeHudData = {
      visuals: { zone },
      scores,
      scoreLabel: "Hill time",
      scoreTarget: this.scoreTarget,
      status,
    };
    if (this.ownerId) hud.highlightId = this.ownerId;
    if (this.lastHud && sameJson(hud, this.lastHud)) return;
    this.lastHud = hud;
    ctx.setHud(hud);
  }

  onPlayerFell(ctx: ModeContext, playerId: string): void {
    const p = ctx.players.get(playerId);
    if (!p || p.status !== "alive") return;
    this.respawns.schedule(ctx, playerId);
  }

  isFinished(ctx: ModeContext): boolean {
    for (const id of this.hillMs.keys()) if (this.hillSeconds(id) >= this.scoreTarget && ctx.players.has(id)) return true;
    return false;
  }

  getPlacementTiers(ctx: ModeContext): string[][] {
    return tiersByScore(participantIds(ctx), (id) => this.hillSeconds(id));
  }

  getPlacements(ctx: ModeContext): string[] {
    return this.getPlacementTiers(ctx).flat();
  }
}

export const kingOfTheHill: GameModeFactory = (): GameMode => new KingOfTheHill();

export function createKingOfTheHill(opts: KingOfTheHillOptions = {}): KingOfTheHill {
  return new KingOfTheHill(opts);
}
