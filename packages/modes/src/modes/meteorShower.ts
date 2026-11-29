/**
 * Meteor Shower (M-4): last one standing on Ember Flats while telegraphed meteors carve holes.
 * Punch others into the shadows. Falling eliminates you (like Last Block Standing).
 *
 * Schedule (defaults, all from ctx.rng so a round seed replays exactly):
 *   - First meteor 4 s into the round. The gap between spawns shrinks linearly from 2.6 s to
 *     0.65 s over the first 100 s (each gap jittered ×0.75–1.25). From intensity 0 to 1 the
 *     chance of a double strike rises to 60% and the crater radius from 1.5 to 2.75 (+0–0.5).
 *   - 35% of meteors aim at a random alive player's position at warning time, the rest at a
 *     uniform point on the island disc.
 *   - Each meteor emits hazardWarning 1.5–2.5 s before impact (pos = surface feet height at the
 *     target, impactAt in ModeContext.now ms; MatchFlow puts it on the wire as epoch ms), then
 *     hazardImpact with the same id when it lands. No meteor lands after durationMs − 0.5 s.
 *   - Impact: every breakable block in a deep bowl under the impact point (|d| ≤ radius, vertical
 *     axis weighted ×0.5, so about 2·radius deep: most meteors punch through the 2-4 layer island) is hit with power 255 (Crumbling, gone after CRUMBLE_MS); the next
 *     block shell is hit with power 1 (cracked rim). Cause {kind:"mode"}.
 *   - Knockback (M-7): with ctx.blast the impact calls blast(impact pos, crater radius + 1.5) on
 *     the impact tick (no block damage, no TNT). Fallback for hosts without blast: the meteor
 *     leaves a "hot core": the top block under the impact turns into TNT and is lit (power 255).
 *     It explodes CRUMBLE_MS later, exactly when the crater opens, and the server's normal
 *     explosion path (world explosions → sim.applyExplosion) blasts nearby players.
 *     Disable both with `knockback: false`.
 * Round length (M-11, configure({ timeScale })): durationMs, the first meteor, both spawn gaps and
 * the ramp scale together, so the whole shower is time-compressed (0.6: 72 s, gaps 1.56 s → 0.39 s
 * over 60 s; about the same number of meteors). Warning leads and crater sizes do not scale: the
 * time to react to a shadow stays 1.5–2.5 s.
 * Round: 120 s. Placements: survivors tie for first, then reverse elimination order.
 *
 * modeHud: { status, alive }   status: "Meteors incoming!" then "Meteor shower: level N/5".
 */
import {
  BLOCK_DEFS,
  BlockType,
  type GameMode,
  type GameModeFactory,
  type IslandJson,
  type ModeContext,
  type ModeHudData,
  type Vec3,
} from "@cb/shared";
import { makeEmberFlatsIsland } from "../islands/emberFlats.js";
import type { ModeConfig, ScalableGameMode, TieredGameMode } from "../types.js";
import { EliminationLog, sameJson, scaleMs, validTimeScale } from "./common.js";

export const METEOR_ID = "meteor-shower";

export interface MeteorShowerOptions {
  durationMs?: number;
  firstMeteorMs?: number;
  intervalStartMs?: number;
  intervalEndMs?: number;
  /** Time over which intensity ramps from 0 to 1. */
  rampMs?: number;
  warnMinMs?: number;
  warnMaxMs?: number;
  radiusMin?: number;
  radiusMax?: number;
  targetPlayerChance?: number;
  /** Explosive core for knockback (see header). */
  knockback?: boolean;
  island?: () => IslandJson;
}

export const METEOR_DEFAULTS = {
  durationMs: 120_000,
  firstMeteorMs: 4_000,
  intervalStartMs: 2_600,
  intervalEndMs: 650,
  rampMs: 100_000,
  warnMinMs: 1_500,
  warnMaxMs: 2_500,
  radiusMin: 1.5,
  radiusMax: 2.75,
  targetPlayerChance: 0.35,
  knockback: true,
} as const;

const CRUMBLE_POWER = 255;
/** < 1 stretches the crater downward: a meteor of radius R digs about 2R deep. */
const VERTICAL_WEIGHT = 0.5;
/** ctx.blast radius = crater radius + this. */
const BLAST_EXTRA_RADIUS = 1.5;

export interface Meteor {
  id: number;
  pos: Vec3;
  radius: number;
  /** Round time (ctx.elapsed) of impact. */
  impactElapsed: number;
}

export class MeteorShower implements TieredGameMode, ScalableGameMode {
  readonly id = METEOR_ID;
  readonly name = "Meteor Shower";
  readonly description = "Meteors carve holes in the island. Watch the shadows, and punch your friends into them.";
  durationMs: number;
  /** Effective options (after configure's timeScale). */
  opts: Required<Omit<MeteorShowerOptions, "island">>;
  timeScale = 1;
  private readonly base: Required<Omit<MeteorShowerOptions, "island">>;
  private readonly islandFn: () => IslandJson;

  center: Vec3 = [0, 0, 0];
  discRadius = 0;
  private boxTop = 0;
  private boxBottom = 0;
  readonly pending: Meteor[] = [];
  /** Every meteor scheduled this round (tests, replays). */
  readonly history: Meteor[] = [];
  private nextId = 1;
  private nextSpawnAt = 0;
  private readonly elim = new EliminationLog();
  private lastHud: ModeHudData | null = null;

  constructor(opts: MeteorShowerOptions = {}) {
    const { island, ...rest } = opts;
    this.opts = { ...METEOR_DEFAULTS, ...stripUndefined(rest) };
    this.base = { ...this.opts };
    this.durationMs = this.opts.durationMs;
    this.islandFn = island ?? (() => makeEmberFlatsIsland());
  }

  /** M-11: scale the schedule (relative to the constructor options). Call before setup. */
  configure(opts: ModeConfig): void {
    const s = validTimeScale(opts.timeScale);
    const b = this.base;
    this.timeScale = s;
    this.opts = {
      ...b,
      durationMs: scaleMs(b.durationMs, s),
      firstMeteorMs: scaleMs(b.firstMeteorMs, s),
      intervalStartMs: scaleMs(b.intervalStartMs, s),
      intervalEndMs: scaleMs(b.intervalEndMs, s),
      rampMs: scaleMs(b.rampMs, s),
    };
    this.durationMs = this.opts.durationMs;
  }

  island(): IslandJson {
    return this.islandFn();
  }

  /** 0 → 1 over rampMs. */
  intensityAt(elapsed: number): number {
    return Math.max(0, Math.min(1, elapsed / this.opts.rampMs));
  }

  intervalAt(elapsed: number): number {
    const t = this.intensityAt(elapsed);
    return this.opts.intervalStartMs + (this.opts.intervalEndMs - this.opts.intervalStartMs) * t;
  }

  setup(ctx: ModeContext): void {
    const island = this.island();
    const [ox, oy, oz] = island.origin;
    const [sx, sy, sz] = island.size;
    const c = island.markers?.center;
    this.center = c ? [c[0], c[1], c[2]] : [ox + sx / 2, oy + sy, oz + sz / 2];
    this.discRadius = Math.max(1, Math.min(sx, sz) / 2 - 1.5);
    this.boxTop = oy + sy;
    this.boxBottom = oy;
    this.pending.length = 0;
    this.history.length = 0;
    this.nextId = 1;
    this.nextSpawnAt = this.opts.firstMeteorMs;
    this.elim.clear();
    this.elim.track(ctx);
    this.lastHud = null;
    this.pushHud(ctx);
  }

  onTick(ctx: ModeContext, _dtMs: number): void {
    this.elim.track(ctx);
    const t = ctx.elapsed;
    while (t >= this.nextSpawnAt) {
      const at = this.nextSpawnAt;
      this.spawnWave(ctx, at);
      this.nextSpawnAt = at + this.intervalAt(at) * (0.75 + 0.5 * ctx.rng());
    }
    // Impacts, in schedule order.
    for (let i = 0; i < this.pending.length; ) {
      const m = this.pending[i]!;
      if (m.impactElapsed > t) {
        i++;
        continue;
      }
      this.pending.splice(i, 1);
      this.impact(ctx, m);
    }
    this.pushHud(ctx);
  }

  private spawnWave(ctx: ModeContext, at: number): void {
    const intensity = this.intensityAt(at);
    const count = ctx.rng() < intensity * 0.6 ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const lead = this.opts.warnMinMs + ctx.rng() * (this.opts.warnMaxMs - this.opts.warnMinMs);
      const impactElapsed = ctx.elapsed + lead;
      const radius = this.opts.radiusMin + (this.opts.radiusMax - this.opts.radiusMin) * intensity + ctx.rng() * 0.5;
      let x: number, z: number;
      const alive = this.elim.aliveIds(ctx);
      if (alive.length > 0 && ctx.rng() < this.opts.targetPlayerChance) {
        const p = ctx.players.get(alive[Math.floor(ctx.rng() * alive.length)]!)!;
        x = p.pos[0];
        z = p.pos[2];
      } else {
        const r = this.discRadius * Math.sqrt(ctx.rng());
        const a = ctx.rng() * Math.PI * 2;
        x = this.center[0] + Math.cos(a) * r;
        z = this.center[2] + Math.sin(a) * r;
      }
      if (impactElapsed > this.durationMs - 500) continue;
      const pos: Vec3 = [round2(x), this.surfaceFeetY(ctx, x, z), round2(z)];
      const m: Meteor = { id: this.nextId++, pos, radius: round2(radius), impactElapsed };
      this.pending.push(m);
      this.history.push(m);
      ctx.emitEvent?.({
        kind: "hazardWarning",
        id: m.id,
        hazard: "meteor",
        pos: [pos[0], pos[1], pos[2]],
        radius: m.radius,
        impactAt: ctx.now + lead,
      });
    }
  }

  /** Feet height on the highest solid block in the column, or the island centre height over a hole. */
  surfaceFeetY(ctx: ModeContext, x: number, z: number): number {
    const bx = Math.floor(x), bz = Math.floor(z);
    for (let y = this.boxTop - 1; y >= this.boxBottom; y--) if (ctx.world.isSolid(bx, y, bz)) return y + 1;
    return this.center[1];
  }

  private impact(ctx: ModeContext, m: Meteor): void {
    ctx.emitEvent?.({ kind: "hazardImpact", id: m.id, hazard: "meteor", pos: [m.pos[0], m.pos[1], m.pos[2]], radius: m.radius });
    const world = ctx.world;
    const cause = { kind: "mode" } as const;
    const [px, py, pz] = m.pos;
    const R = m.radius;
    const reach = Math.ceil(R + 1);
    const depth = Math.ceil((R + 1) / VERTICAL_WEIGHT);
    for (let y = Math.floor(py) - 1; y >= Math.floor(py) - depth; y--) {
      for (let z = Math.floor(pz - reach); z <= Math.floor(pz + reach); z++) {
        for (let x = Math.floor(px - reach); x <= Math.floor(px + reach); x++) {
          const def = BLOCK_DEFS[world.getBlock(x, y, z)];
          if (!def.solid || !Number.isFinite(def.hitsToBreak)) continue;
          const d = Math.hypot(x + 0.5 - px, (y + 0.5 - py) * VERTICAL_WEIGHT, z + 0.5 - pz);
          if (d <= R) world.hit(x, y, z, CRUMBLE_POWER, cause);
          else if (d <= R + 1) world.hit(x, y, z, 1, cause);
        }
      }
    }
    if (!this.opts.knockback) return;
    if (ctx.blast) {
      // M-7: a real blast at the impact point, no TNT.
      ctx.blast([px, py, pz], round2(R + BLAST_EXTRA_RADIUS));
      return;
    }
    // Fallback for hosts without blast: the TNT "hot core".
    const bx = Math.floor(px), bz = Math.floor(pz);
    for (let y = Math.floor(py) - 1; y >= this.boxBottom; y--) {
      const t = world.getBlock(bx, y, bz);
      if (t === BlockType.Air) continue;
      if (!Number.isFinite(BLOCK_DEFS[t].hitsToBreak)) break;
      world.setBlock(bx, y, bz, BlockType.TNT);
      world.hit(bx, y, bz, CRUMBLE_POWER, cause);
      break;
    }
  }

  private pushHud(ctx: ModeContext): void {
    const t = ctx.elapsed;
    const status =
      this.history.length === 0
        ? "Meteors incoming!"
        : `Meteor shower: level ${1 + Math.min(4, Math.floor(this.intensityAt(t) * 5))}/5`;
    const hud: ModeHudData = { status, alive: this.elim.aliveIds(ctx).length };
    if (this.lastHud && sameJson(hud, this.lastHud)) return;
    this.lastHud = hud;
    ctx.setHud(hud);
  }

  onPlayerFell(ctx: ModeContext, playerId: string): void {
    if (!this.elim.eliminate(ctx, playerId)) return;
    ctx.teleport(playerId, [this.center[0], this.boxTop + 8, this.center[2]]);
  }

  isFinished(ctx: ModeContext): boolean {
    return this.elim.finished(ctx);
  }

  getPlacementTiers(ctx: ModeContext): string[][] {
    return this.elim.tiers(ctx);
  }

  getPlacements(ctx: ModeContext): string[] {
    return this.getPlacementTiers(ctx).flat();
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

export const meteorShower: GameModeFactory = (): GameMode => new MeteorShower();

export function createMeteorShower(opts: MeteorShowerOptions = {}): MeteorShower {
  return new MeteorShower(opts);
}
