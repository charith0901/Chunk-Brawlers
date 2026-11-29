/**
 * Last Block Standing (MVP minigame): free-for-all on one island. Falling off eliminates you.
 * After `ringDelayMs` a ring centred on the island shrinks to radius 0 by `ringEndMs`, and every
 * breakable block outside it is hit with cause {kind:"mode"}, so the island crumbles inward
 * (whole columns, top to bottom). Blocks just inside the ring are cracked first as a warning.
 *
 * Defaults (durationMs 120 s, within the GDD's 2–4 min):
 *   0–30 s    brawl on the full island (brief: ring starts after 30 s)
 *   30–95 s   ring shrinks linearly from the outermost block to 0. On the 24-wide sample island
 *             that is ~12 blocks in 65 s, about one block every 5.4 s: slow enough to read and
 *             react to (blocks crack warnWidth = 2 blocks ahead, then crumble for CRUMBLE_MS),
 *             fast enough that hiding at the edge never works.
 *   95–120 s  only unbreakable blocks remain (the sample's 1×1 bedrock pillar: the literal last
 *             block standing). A timeout ties every survivor for first.
 * Round length (M-11, configure({ timeScale })): durationMs, ringDelayMs and ringEndMs scale; the
 * warning band, announcement lead and HUD step do not (at 0.6 the ring starts at 18 s and closes by 57 s).
 * Placements: survivors first (tied), then the rest in reverse elimination order; players
 * eliminated on the same tick tie.
 *
 * modeHud (ModeHudData, M-6), sent only when the quantised radius or the status changes:
 *   { visuals: { ring: { center: [x, y, z], radius } }, status }
 */
import { BLOCK_DEFS, BlockType, type GameMode, type GameModeFactory, type IslandJson, type ModeContext, type ModeHudData } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import type { ModeConfig, ScalableGameMode, TieredGameMode } from "../types.js";
import { scaleMs, validTimeScale } from "./common.js";

export const LBS_ID = "last-block-standing";

export interface LastBlockStandingOptions {
  durationMs?: number;
  /** Ring starts shrinking at this round time. */
  ringDelayMs?: number;
  /** Ring radius reaches 0 at this round time. Must be ≤ durationMs. */
  ringEndMs?: number;
  /** Blocks within this many blocks inside the ring are cracked (power 1) as a warning. */
  warnWidth?: number;
  /** "Ring starts in N s" announcement lead time. */
  announceLeadMs?: number;
  /** HUD ringRadius is quantised to this step (blocks) so modeHud is not sent every tick. */
  hudStep?: number;
  island?: () => IslandJson;
}

export const LBS_DEFAULTS = {
  durationMs: 120_000,
  ringDelayMs: 30_000,
  ringEndMs: 95_000,
  warnWidth: 2,
  announceLeadMs: 5_000,
  hudStep: 0.25,
} as const;

/** Power that takes any breakable block straight to Crumbling (world caps damage at 255). */
const CRUMBLE_POWER = 255;

export class LastBlockStanding implements TieredGameMode, ScalableGameMode {
  readonly id = LBS_ID;
  readonly name = "Last Block Standing";
  readonly description = "Knock everyone off. The island crumbles inward from the edges, so nobody can hide forever.";
  durationMs: number;

  ringDelayMs: number;
  ringEndMs: number;
  timeScale = 1;
  private readonly base: { durationMs: number; ringDelayMs: number; ringEndMs: number };
  readonly warnWidth: number;
  private readonly announceLeadMs: number;
  private readonly hudStep: number;
  private readonly islandFn: () => IslandJson;

  /** Ring centre (x, z) and the radius it starts at. */
  center: [number, number] = [0, 0];
  startRadius = 0;
  /** Top of the island box (y), for the ghost spectator position. */
  topY = 0;
  /** Ring centre height for visuals.ring (the island's center marker y, else the box top). */
  centerY = 0;
  /** Breakable blocks sorted by horizontal distance from the centre, farthest first (x,y,z triples). */
  private blocks: Int32Array = new Int32Array(0);
  private dists: Float64Array = new Float64Array(0);
  private crumbleCursor = 0;
  private warnCursor = 0;

  /** Elimination groups in order; each group fell on the same tick. */
  private eliminations: Array<{ at: number; ids: string[] }> = [];
  private readonly out = new Set<string>();
  private maxAlive = 0;
  private lastHudRadius = NaN;
  private lastHudStatus = "";
  private announcedLead = false;
  private announcedStart = false;

  constructor(opts: LastBlockStandingOptions = {}) {
    this.durationMs = opts.durationMs ?? LBS_DEFAULTS.durationMs;
    this.ringDelayMs = opts.ringDelayMs ?? LBS_DEFAULTS.ringDelayMs;
    this.ringEndMs = Math.min(opts.ringEndMs ?? LBS_DEFAULTS.ringEndMs, this.durationMs);
    if (this.ringEndMs <= this.ringDelayMs) throw new Error("LastBlockStanding: ringEndMs must be after ringDelayMs");
    this.base = { durationMs: this.durationMs, ringDelayMs: this.ringDelayMs, ringEndMs: this.ringEndMs };
    this.warnWidth = opts.warnWidth ?? LBS_DEFAULTS.warnWidth;
    this.announceLeadMs = opts.announceLeadMs ?? LBS_DEFAULTS.announceLeadMs;
    this.hudStep = opts.hudStep ?? LBS_DEFAULTS.hudStep;
    this.islandFn = opts.island ?? makeSampleIsland;
  }

  island(): IslandJson {
    return this.islandFn();
  }

  /** M-11: scale the schedule (relative to the constructor options). Call before setup. */
  configure(opts: ModeConfig): void {
    const s = validTimeScale(opts.timeScale);
    this.timeScale = s;
    this.durationMs = scaleMs(this.base.durationMs, s);
    this.ringDelayMs = scaleMs(this.base.ringDelayMs, s);
    this.ringEndMs = Math.min(scaleMs(this.base.ringEndMs, s), this.durationMs);
  }

  // ───────── ring ─────────

  /** Ring radius at a given round time (blocks). Outside the ring everything breakable is crumbled. */
  radiusAt(elapsedMs: number): number {
    if (elapsedMs <= this.ringDelayMs) return this.startRadius;
    const t = Math.min(1, (elapsedMs - this.ringDelayMs) / (this.ringEndMs - this.ringDelayMs));
    return this.startRadius * (1 - t);
  }

  /** Number of breakable blocks the ring has crumbled so far. */
  get crumbledCount(): number {
    return this.crumbleCursor;
  }

  setup(ctx: ModeContext): void {
    const island = this.island();
    const [ox, oy, oz] = island.origin;
    const [sx, sy, sz] = island.size;
    const c = island.markers?.center;
    this.center = c ? [c[0], c[2]] : [ox + sx / 2, oz + sz / 2];
    const [cx, cz] = this.center;
    this.topY = oy + sy;
    this.centerY = c ? c[1] : this.topY;

    // Scan the island box once for breakable blocks.
    const found: Array<{ d: number; x: number; y: number; z: number }> = [];
    for (let z = oz; z < oz + sz; z++) {
      for (let x = ox; x < ox + sx; x++) {
        const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
        for (let y = oy + sy - 1; y >= oy; y--) {
          const def = BLOCK_DEFS[ctx.world.getBlock(x, y, z)];
          if (def.type !== BlockType.Air && Number.isFinite(def.hitsToBreak)) found.push({ d, x, y, z });
        }
      }
    }
    found.sort((a, b) => b.d - a.d); // stable: ties keep scan order
    this.blocks = new Int32Array(found.length * 3);
    this.dists = new Float64Array(found.length);
    let maxD = 0;
    found.forEach((b, i) => {
      this.blocks[i * 3] = b.x;
      this.blocks[i * 3 + 1] = b.y;
      this.blocks[i * 3 + 2] = b.z;
      this.dists[i] = b.d;
      if (b.d > maxD) maxD = b.d;
    });
    // Start just outside the outermost block: the outer edge starts crumbling the moment the ring
    // starts, and the first warning band (warnWidth deep) cracks at the same time.
    this.startRadius = found.length > 0 ? maxD + 0.01 : 0;
    this.crumbleCursor = 0;
    this.warnCursor = 0;
    this.eliminations = [];
    this.out.clear();
    this.maxAlive = this.aliveCount(ctx);
    this.lastHudRadius = NaN;
    this.lastHudStatus = "";
    this.announcedLead = false;
    this.announcedStart = false;
    this.pushHud(ctx, this.startRadius, false);
  }

  onTick(ctx: ModeContext, _dtMs: number): void {
    const alive = this.aliveCount(ctx);
    if (alive > this.maxAlive) this.maxAlive = alive;

    const t = ctx.elapsed;
    if (!this.announcedLead && t >= this.ringDelayMs - this.announceLeadMs && t < this.ringDelayMs) {
      this.announcedLead = true;
      ctx.announce(`The island starts crumbling in ${Math.round(this.announceLeadMs / 1000)} seconds!`);
    }
    if (t < this.ringDelayMs) return;
    if (!this.announcedStart) {
      this.announcedStart = true;
      this.announcedLead = true;
      ctx.announce("The ring is closing in!");
    }

    const r = this.radiusAt(t);
    const n = this.dists.length;
    const world = ctx.world;
    const cause = { kind: "mode" } as const;
    // Warning band: crack blocks about to go (only those needing > 1 hit, so glass/TNT are not destroyed early).
    while (this.warnCursor < n && this.dists[this.warnCursor]! >= r - this.warnWidth) {
      const i = this.warnCursor++ * 3;
      const x = this.blocks[i]!, y = this.blocks[i + 1]!, z = this.blocks[i + 2]!;
      if (BLOCK_DEFS[world.getBlock(x, y, z)].hitsToBreak > 1) world.hit(x, y, z, 1, cause);
    }
    while (this.crumbleCursor < n && this.dists[this.crumbleCursor]! >= r) {
      const i = this.crumbleCursor++ * 3;
      world.hit(this.blocks[i]!, this.blocks[i + 1]!, this.blocks[i + 2]!, CRUMBLE_POWER, cause);
    }
    this.pushHud(ctx, r, true);
  }

  private pushHud(ctx: ModeContext, r: number, active: boolean): void {
    const q = Math.max(0, Math.round(r / this.hudStep) * this.hudStep);
    const status = !active
      ? `Brawl! The ring closes at ${Math.round(this.ringDelayMs / 1000)} s`
      : q > 0
        ? "Ring closing!"
        : "Last block standing!";
    if (q === this.lastHudRadius && status === this.lastHudStatus) return;
    this.lastHudRadius = q;
    this.lastHudStatus = status;
    const hud: ModeHudData = {
      visuals: { ring: { center: [this.center[0], this.centerY, this.center[1]], radius: q } },
      status,
    };
    ctx.setHud(hud);
  }

  // ───────── players ─────────

  private aliveCount(ctx: ModeContext): number {
    let n = 0;
    for (const p of ctx.players.values()) if (p.status === "alive" && !this.out.has(p.id)) n++;
    return n;
  }

  onPlayerFell(ctx: ModeContext, playerId: string): void {
    const p = ctx.players.get(playerId);
    if (!p || this.out.has(playerId) || p.status !== "alive") return;
    this.out.add(playerId);
    ctx.eliminate(playerId);
    const last = this.eliminations[this.eliminations.length - 1];
    if (last && last.at === ctx.elapsed) last.ids.push(playerId);
    else this.eliminations.push({ at: ctx.elapsed, ids: [playerId] });
    // Bring the ghost back above the island so it can spectate (ghosts fly).
    ctx.teleport(playerId, [this.center[0], this.topY + 8, this.center[1]]);
  }

  isFinished(ctx: ModeContext): boolean {
    // With 2+ players the last one standing wins; a solo round (testing) runs until they fall.
    return this.aliveCount(ctx) <= (this.maxAlive >= 2 ? 1 : 0);
  }

  getPlacementTiers(ctx: ModeContext): string[][] {
    const survivors: string[] = [];
    for (const p of ctx.players.values()) if (p.status === "alive" && !this.out.has(p.id)) survivors.push(p.id);
    const tiers: string[][] = [];
    if (survivors.length > 0) tiers.push(survivors);
    for (let i = this.eliminations.length - 1; i >= 0; i--) tiers.push([...this.eliminations[i]!.ids]);
    return tiers;
  }

  getPlacements(ctx: ModeContext): string[] {
    return this.getPlacementTiers(ctx).flat();
  }
}

export const lastBlockStanding: GameModeFactory = (): GameMode => new LastBlockStanding();

export function createLastBlockStanding(opts: LastBlockStandingOptions = {}): LastBlockStanding {
  return new LastBlockStanding(opts);
}
