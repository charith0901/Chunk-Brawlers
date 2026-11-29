/**
 * Builder Panic (M-10): the lava is rising. Everyone gets blocks to build up with; stay above
 * the lava. Last one standing wins. Played on Magma Shelf.
 *
 * Rules (defaults):
 *   - Inventory: setInventory(id, 12) for every participant at setup; every 15 s each alive
 *     participant gets +4 (capped at 20). The sim spends one per placement (InputFrame.place).
 *     Eliminated players are set to 0.
 *   - Lava (visuals.hazardLevel, kind "lava") starts at world y −3 (3 below the island's
 *     bottom). After a 10 s grace it rises at 0.03 block/s, speeding up linearly to 0.15 block/s
 *     over 150 s, then steady:
 *       y(τ) = −3 + 0.03τ + 0.0004τ²  (τ = s after the grace, τ ≤ 150), then +0.15/s.
 *     It reaches the island surface (feet y 3) about 99 s in and is ~10 blocks above it at 180 s.
 *   - An alive player whose feet are below lava y + 0.2 is eliminated (checked every tick).
 *     Falling off (below FALL_Y) also eliminates. Ghosts are parked high above the island.
 *   - Lava eats blocks: once the lava is a whole block over a layer y (lava ≥ y + 1), every
 *     breakable block of that layer in the island's footprint (± 8 blocks for built-out towers)
 *     is hit with power 255 (cause "mode"). One scan per layer, so it stays cheap.
 *   - Round: 180 s cap. Last one standing wins. At the timeout the survivors are placed by
 *     height (whole blocks of feet y, higher first, equal heights share a tier), then the
 *     eliminated in reverse order (same-tick eliminations tie).
 *   - Round length (M-11, configure({ timeScale = s })): the lava curve is time-compressed:
 *     grace, ramp and refill interval x s, both rise speeds / s, durationMs x s. So lavaAt(t*s) at
 *     scale s equals lavaAt(t) at scale 1 (0.6: grace 6 s, surface at ~59 s, cap 108 s), and the
 *     same number of refills arrive before the lava reaches each height. Block counts stay.
 *   - Without setInventory (a host with no powers) nobody can build; the lava still rises.
 *
 * modeHud: { visuals: { hazardLevel: { y, kind: "lava" } }, inventory: { [id]: n }, status, alive }
 *   lava y rounded to 0.05; inventory covers every participant (0 for the eliminated); status:
 *   "Build up! Lava in N s" during the grace, then "Lava rising! +4 blocks in N s".
 */
import {
  BLOCK_DEFS,
  BlockType,
  type GameMode,
  type GameModeFactory,
  type IslandJson,
  type ModeContext,
  type ModeHudData,
  type ModeSimEvent,
  type Vec3,
} from "@cb/shared";
import { makeMagmaShelfIsland } from "../islands/magmaShelf.js";
import type { ModeConfig, ScalableGameMode, TieredGameMode } from "../types.js";
import { EliminationLog, participantIds, sameJson, scaleMs, stripUndefined, tiersByScore, validTimeScale } from "./common.js";

export const BUILDER_ID = "builder-panic";

export interface BuilderPanicOptions {
  durationMs?: number;
  startBlocks?: number;
  refillBlocks?: number;
  refillEveryMs?: number;
  maxBlocks?: number;
  /** Lava start height relative to the island box bottom. */
  lavaStartOffset?: number;
  lavaGraceMs?: number;
  /** Rise speeds in blocks per second. */
  lavaSpeedStart?: number;
  lavaSpeedEnd?: number;
  lavaRampMs?: number;
  /** Feet below lava + this are eliminated. */
  lavaMargin?: number;
  lavaEatsBlocks?: boolean;
  island?: () => IslandJson;
}

export const BUILDER_DEFAULTS = {
  durationMs: 180_000,
  startBlocks: 12,
  refillBlocks: 4,
  refillEveryMs: 15_000,
  maxBlocks: 20,
  lavaStartOffset: -3,
  lavaGraceMs: 10_000,
  lavaSpeedStart: 0.03,
  lavaSpeedEnd: 0.15,
  lavaRampMs: 150_000,
  lavaMargin: 0.2,
  lavaEatsBlocks: true,
} as const;

const EAT_MARGIN = 8;

export class BuilderPanic implements TieredGameMode, ScalableGameMode {
  readonly id = BUILDER_ID;
  readonly name = "Builder Panic";
  readonly description = "The lava is rising! Build up with your blocks and be the last one above it.";
  durationMs: number;
  /** Effective options (after configure's timeScale). */
  opts: Required<Omit<BuilderPanicOptions, "island">>;
  timeScale = 1;
  private readonly base: Required<Omit<BuilderPanicOptions, "island">>;
  private readonly islandFn: () => IslandJson;

  /** Current lava surface (world y). */
  lavaY = 0;
  private lavaStartY = 0;
  private center: Vec3 = [0, 0, 0];
  private box = { x0: 0, x1: 0, z0: 0, z1: 0, top: 0 };
  /** Lowest layer not eaten yet. */
  private nextEatY = 0;
  private nextRefillAt = 0;
  /** Participants of the round (for the inventory HUD). */
  private readonly members: string[] = [];
  /** Local inventory mirror, used when the host has setInventory but no getInventory. */
  private readonly local = new Map<string, number>();
  private readonly elim = new EliminationLog();
  private lastHud: ModeHudData | null = null;

  constructor(opts: BuilderPanicOptions = {}) {
    const { island, ...rest } = opts;
    this.opts = { ...BUILDER_DEFAULTS, ...stripUndefined(rest) };
    this.base = { ...this.opts };
    this.durationMs = this.opts.durationMs;
    this.islandFn = island ?? (() => makeMagmaShelfIsland());
  }

  /** M-11: time-compress the lava curve and refills (relative to the constructor options). Call before setup. */
  configure(opts: ModeConfig): void {
    const s = validTimeScale(opts.timeScale);
    const b = this.base;
    this.timeScale = s;
    this.opts = {
      ...b,
      durationMs: scaleMs(b.durationMs, s),
      lavaGraceMs: scaleMs(b.lavaGraceMs, s),
      lavaRampMs: scaleMs(b.lavaRampMs, s),
      refillEveryMs: scaleMs(b.refillEveryMs, s),
      lavaSpeedStart: b.lavaSpeedStart / s,
      lavaSpeedEnd: b.lavaSpeedEnd / s,
    };
    this.durationMs = this.opts.durationMs;
  }

  island(): IslandJson {
    return this.islandFn();
  }

  /** Lava height `elapsed` ms into the round. */
  lavaAt(elapsed: number): number {
    const o = this.opts;
    const tau = Math.max(0, elapsed - o.lavaGraceMs) / 1000;
    const ramp = o.lavaRampMs / 1000;
    const acc = (o.lavaSpeedEnd - o.lavaSpeedStart) / ramp;
    const t1 = Math.min(tau, ramp);
    let y = this.lavaStartY + o.lavaSpeedStart * t1 + 0.5 * acc * t1 * t1;
    if (tau > ramp) y += o.lavaSpeedEnd * (tau - ramp);
    return y;
  }

  setup(ctx: ModeContext): void {
    const island = this.island();
    const [ox, oy, oz] = island.origin;
    const [sx, sy, sz] = island.size;
    const c = island.markers?.center;
    this.center = c ? [c[0], c[1], c[2]] : [ox + sx / 2, oy + sy, oz + sz / 2];
    this.box = { x0: ox - EAT_MARGIN, x1: ox + sx + EAT_MARGIN, z0: oz - EAT_MARGIN, z1: oz + sz + EAT_MARGIN, top: oy + sy };
    this.lavaStartY = oy + this.opts.lavaStartOffset;
    this.lavaY = this.lavaStartY;
    this.nextEatY = Math.floor(this.lavaStartY);
    this.nextRefillAt = this.opts.refillEveryMs;
    this.elim.clear();
    this.elim.track(ctx);
    this.members.length = 0;
    this.local.clear();
    for (const id of participantIds(ctx)) this.join(ctx, id);
    this.lastHud = null;
    this.pushHud(ctx);
  }

  private join(ctx: ModeContext, id: string): void {
    this.members.push(id);
    this.setInv(ctx, id, this.opts.startBlocks);
  }

  private setInv(ctx: ModeContext, id: string, n: number): void {
    this.local.set(id, n);
    ctx.setInventory?.(id, n, BlockType.Dirt);
  }

  inventoryOf(ctx: ModeContext, id: string): number {
    if (!ctx.setInventory) return 0;
    return ctx.getInventory ? ctx.getInventory(id) : (this.local.get(id) ?? 0);
  }

  onTick(ctx: ModeContext, _dtMs: number): void {
    this.elim.track(ctx);
    for (const id of participantIds(ctx)) if (!this.members.includes(id)) this.join(ctx, id); // countdown joiners
    this.lavaY = this.lavaAt(ctx.elapsed);
    // Below-lava eliminations.
    const limit = this.lavaY + this.opts.lavaMargin;
    for (const id of this.elim.aliveIds(ctx)) if (ctx.players.get(id)!.pos[1] < limit) this.out(ctx, id);
    // Refills.
    while (ctx.elapsed >= this.nextRefillAt) {
      this.nextRefillAt += this.opts.refillEveryMs;
      for (const id of this.elim.aliveIds(ctx)) {
        if (!this.members.includes(id)) continue;
        this.setInv(ctx, id, Math.min(this.opts.maxBlocks, this.inventoryOf(ctx, id) + this.opts.refillBlocks));
      }
    }
    if (this.opts.lavaEatsBlocks) this.eat(ctx);
    this.pushHud(ctx);
  }

  private eat(ctx: ModeContext): void {
    const b = this.box;
    while (this.lavaY >= this.nextEatY + 1) {
      const y = this.nextEatY++;
      for (let z = b.z0; z < b.z1; z++)
        for (let x = b.x0; x < b.x1; x++) {
          const t = ctx.world.getBlock(x, y, z);
          if (t === BlockType.Air) continue;
          const def = BLOCK_DEFS[t];
          if (def.solid && Number.isFinite(def.hitsToBreak)) ctx.world.hit(x, y, z, 255, { kind: "mode" });
        }
    }
  }

  onSimEvent(_ctx: ModeContext, ev: ModeSimEvent): void {
    // Keep the local mirror right when the host can't report inventories.
    if (ev.kind === "placed") {
      const n = this.local.get(ev.playerId);
      if (n !== undefined) this.local.set(ev.playerId, Math.max(0, n - 1));
    }
  }

  private out(ctx: ModeContext, id: string): void {
    if (!this.elim.eliminate(ctx, id)) return;
    this.setInv(ctx, id, 0);
    ctx.teleport(id, [this.center[0], Math.max(this.box.top, this.lavaY) + 30, this.center[2]]);
  }

  onPlayerFell(ctx: ModeContext, playerId: string): void {
    this.out(ctx, playerId);
  }

  isFinished(ctx: ModeContext): boolean {
    return this.elim.finished(ctx);
  }

  getPlacementTiers(ctx: ModeContext): string[][] {
    const survivors = this.elim.aliveIds(ctx);
    const rest = this.elim.tiers(ctx);
    if (survivors.length === 0) return rest;
    const byHeight = tiersByScore(survivors, (id) => Math.floor(ctx.players.get(id)!.pos[1] + 1e-6));
    return [...byHeight, ...rest.slice(1)];
  }

  getPlacements(ctx: ModeContext): string[] {
    return this.getPlacementTiers(ctx).flat();
  }

  private pushHud(ctx: ModeContext): void {
    const o = this.opts;
    const inventory: Record<string, number> = {};
    for (const id of this.members) if (ctx.players.has(id)) inventory[id] = this.elim.out.has(id) ? 0 : this.inventoryOf(ctx, id);
    const status =
      ctx.elapsed < o.lavaGraceMs
        ? `Build up! Lava in ${Math.ceil((o.lavaGraceMs - ctx.elapsed) / 1000)} s`
        : `Lava rising! +${o.refillBlocks} blocks in ${Math.ceil((this.nextRefillAt - ctx.elapsed) / 1000)} s`;
    const hud: ModeHudData = {
      visuals: { hazardLevel: { y: Math.round(this.lavaY * 20) / 20, kind: "lava" } },
      inventory,
      status,
      alive: this.elim.aliveIds(ctx).length,
    };
    if (this.lastHud && sameJson(hud, this.lastHud)) return;
    this.lastHud = hud;
    ctx.setHud(hud);
  }
}

export const builderPanic: GameModeFactory = (): GameMode => new BuilderPanic();

export function createBuilderPanic(opts: BuilderPanicOptions = {}): BuilderPanic {
  return new BuilderPanic(opts);
}
