/**
 * Hot Potato TNT (M-8): a lit TNT goes to one player. Throw it at someone before the fuse runs
 * out. When it blows, the holder is out. Last one standing wins. Played on Potato Pit.
 *
 * Rules (defaults, all randomness from ctx.rng):
 *   - setup: setCatchable([TNT]). The first potato is handed out 3 s into the round (round
 *     time), later ones 2.5 s after each explosion, to a random alive player (giveBlock(TNT)).
 *   - Fuse of potato k (0-based): 20 s − 2 s·k, minus 0–2 s jitter, never under 12 s; so
 *     18–20 s, 16–18 s, 14–16 s, 12–14 s, then 12 s.
 *   - The fuse burns while someone holds the potato, and pauses while it's in flight: the mode
 *     sees the holder's `holding` stop being TNT (a throw) and waits for the sim:
 *       caught {blockType TNT}           → the catcher holds it.
 *       projectileEnd {blockType TNT}    → a miss: the nearest alive player within 4 blocks of
 *                                          the landing spot gets it (giveBlock), else the thrower,
 *                                          else a random alive player.
 *     A flight with no outcome after 5 s counts as a miss at the thrower.
 *   - Fuse out: crater under the holder (breakable blocks with |d| ≤ 1.75 around the feet,
 *     vertical ×0.75: power 255; the next 1-block shell: power 1; cause "mode"), blast(holder
 *     pos, 3.5, { power: 1.25 }), an `explosion` GameEvent for VFX, clearHolding, the holder is
 *     eliminated (ghost, parked above the island). announce "<id> exploded!".
 *   - Falling eliminates you (like Last Block Standing). A holder who falls, leaves or is
 *     otherwise not alive passes the potato to a random alive player with the fuse left,
 *     but at least 5 s.
 *   - Without giveBlock (a host with no powers) the potato is virtual: it moves on punchHit
 *     (the holder punches someone), never flies, and the HUD still shows it.
 * Round length (M-11, configure({ timeScale })): durationMs and the whole fuse range (start, step,
 * jitter, minimum) scale (0.6: 108 s cap, fuses 10.8-12 s down to 7.2 s). The hand-out delays, the
 * flight timeout and the hand-off minimum do not: they are about throwing, not about round pace.
 * Round: 180 s cap. Placements: survivors tie for first, then reverse elimination order.
 *
 * modeHud: { status, alive, highlightId?, highlightLabel?: "has the potato!", fuseMs? }
 *   highlightId/Label while someone holds it; fuseMs (rounded up to 100 ms) whenever a potato is
 *   live (held or in flight); status: "Get ready...", "<n> s: pass it on!", "Potato in the air!",
 *   "New potato incoming...".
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
import { makePotatoPitIsland } from "../islands/potatoPit.js";
import type { ModeConfig, ScalableGameMode, TieredGameMode } from "../types.js";
import { EliminationLog, sameJson, scaleMs, stripUndefined, validTimeScale } from "./common.js";

export const POTATO_ID = "hot-potato";

export interface HotPotatoOptions {
  durationMs?: number;
  firstPotatoMs?: number;
  /** Delay between an explosion and the next potato. */
  nextPotatoMs?: number;
  fuseStartMs?: number;
  fuseStepMs?: number;
  fuseJitterMs?: number;
  fuseMinMs?: number;
  /** A miss goes to the nearest alive player within this distance of the landing spot. */
  missRadius?: number;
  /** Flights longer than this are treated as a miss at the thrower. */
  flightTimeoutMs?: number;
  /** Minimum fuse left when a dropped potato (holder fell/left) moves on. */
  handoffMinFuseMs?: number;
  craterRadius?: number;
  blastRadius?: number;
  blastPower?: number;
  island?: () => IslandJson;
}

export const POTATO_DEFAULTS = {
  durationMs: 180_000,
  firstPotatoMs: 3_000,
  nextPotatoMs: 2_500,
  fuseStartMs: 20_000,
  fuseStepMs: 2_000,
  fuseJitterMs: 2_000,
  fuseMinMs: 12_000,
  missRadius: 4,
  flightTimeoutMs: 5_000,
  handoffMinFuseMs: 5_000,
  craterRadius: 1.75,
  blastRadius: 3.5,
  blastPower: 1.25,
} as const;

const TNT = BlockType.TNT;
const CRATER_VERTICAL = 0.75;
/** giveBlock again if the holder's state still doesn't show the TNT after this long. */
const REGIVE_MS = 500;

export type PotatoState =
  | { kind: "waiting"; at: number }
  /** `seen`: the holder's PlayerState has shown the TNT in hand since `since` (hand-over landed). */
  | { kind: "held"; holderId: string; since: number; seen: boolean }
  | { kind: "flight"; throwerId: string; since: number };

export class HotPotato implements TieredGameMode, ScalableGameMode {
  readonly id = POTATO_ID;
  readonly name = "Hot Potato TNT";
  readonly description = "A lit TNT is passed around. Throw it at someone before it blows up in your hands!";
  durationMs: number;
  /** Effective options (after configure's timeScale). */
  opts: Required<Omit<HotPotatoOptions, "island">>;
  timeScale = 1;
  private readonly base: Required<Omit<HotPotatoOptions, "island">>;
  private readonly islandFn: () => IslandJson;

  state: PotatoState = { kind: "waiting", at: 0 };
  /** Fuse left on the live potato (ms). */
  fuseMs = 0;
  /** Potatoes handed out so far. */
  potatoes = 0;
  /** Every explosion (tests, replays). */
  readonly explosions: Array<{ holderId: string; pos: Vec3; elapsed: number }> = [];
  private center: Vec3 = [0, 0, 0];
  private boxTop = 0;
  private readonly elim = new EliminationLog();
  private lastHud: ModeHudData | null = null;

  constructor(opts: HotPotatoOptions = {}) {
    const { island, ...rest } = opts;
    this.opts = { ...POTATO_DEFAULTS, ...stripUndefined(rest) };
    this.base = { ...this.opts };
    this.durationMs = this.opts.durationMs;
    this.islandFn = island ?? (() => makePotatoPitIsland());
  }

  /** M-11: scale the schedule (relative to the constructor options). Call before setup. */
  configure(opts: ModeConfig): void {
    const s = validTimeScale(opts.timeScale);
    const b = this.base;
    this.timeScale = s;
    this.opts = {
      ...b,
      durationMs: scaleMs(b.durationMs, s),
      fuseStartMs: scaleMs(b.fuseStartMs, s),
      fuseStepMs: scaleMs(b.fuseStepMs, s),
      fuseJitterMs: scaleMs(b.fuseJitterMs, s),
      fuseMinMs: scaleMs(b.fuseMinMs, s),
    };
    this.durationMs = this.opts.durationMs;
  }

  island(): IslandJson {
    return this.islandFn();
  }

  /** The fuse of potato number k (0-based), consuming one rng draw. */
  fuseFor(k: number, r: number): number {
    const o = this.opts;
    return Math.max(o.fuseMinMs, o.fuseStartMs - o.fuseStepMs * k - o.fuseJitterMs * r);
  }

  get holderId(): string | undefined {
    return this.state.kind === "held" ? this.state.holderId : undefined;
  }

  setup(ctx: ModeContext): void {
    const island = this.island();
    const [ox, oy, oz] = island.origin;
    const [sx, sy, sz] = island.size;
    const c = island.markers?.center;
    this.center = c ? [c[0], c[1], c[2]] : [ox + sx / 2, oy + sy, oz + sz / 2];
    this.boxTop = oy + sy;
    this.state = { kind: "waiting", at: this.opts.firstPotatoMs };
    this.fuseMs = 0;
    this.potatoes = 0;
    this.explosions.length = 0;
    this.elim.clear();
    this.elim.track(ctx);
    this.lastHud = null;
    ctx.setCatchable?.([TNT]);
    this.pushHud(ctx);
  }

  onTick(ctx: ModeContext, dtMs: number): void {
    this.elim.track(ctx);
    const s = this.state;
    if (s.kind === "waiting") {
      if (ctx.elapsed >= s.at && this.elim.aliveIds(ctx).length > 0) this.newPotato(ctx);
    } else if (s.kind === "held") {
      const holder = ctx.players.get(s.holderId);
      if (!this.isAlive(ctx, s.holderId)) {
        this.handOff(ctx, s.holderId);
      } else if (ctx.giveBlock && !(holder!.holding.kind === "block" && holder!.holding.blockType === TNT)) {
        if (s.seen) {
          // Thrown (or otherwise let go): in flight, the fuse pauses.
          this.state = { kind: "flight", throwerId: s.holderId, since: ctx.elapsed };
        } else {
          // The hand-over hasn't shown up in the holder's state yet: the fuse burns, and the
          // block is given again if it still hasn't after a moment.
          this.fuseMs -= dtMs;
          if (ctx.elapsed - s.since >= REGIVE_MS) this.give(ctx, s.holderId);
          if (this.fuseMs <= 0) this.explode(ctx, s.holderId);
        }
      } else {
        if (ctx.giveBlock) s.seen = true;
        this.fuseMs -= dtMs;
        if (this.fuseMs <= 0) this.explode(ctx, s.holderId);
      }
    } else if (ctx.elapsed - s.since >= this.opts.flightTimeoutMs) {
      this.miss(ctx, s.throwerId, ctx.players.get(s.throwerId)?.pos);
    }
    this.pushHud(ctx);
  }

  onSimEvent(ctx: ModeContext, ev: ModeSimEvent): void {
    const s = this.state;
    if (s.kind === "waiting") return;
    if (ev.kind === "caught" && ev.blockType === TNT) {
      const from = s.kind === "flight" ? s.throwerId : s.holderId;
      if (ev.throwerId !== from || !this.isAlive(ctx, ev.playerId)) return;
      this.state = { kind: "held", holderId: ev.playerId, since: ctx.elapsed, seen: false };
      this.pushHud(ctx);
    } else if (ev.kind === "projectileEnd" && ev.blockType === TNT) {
      if (s.kind === "flight" ? ev.throwerId !== s.throwerId : ev.throwerId !== s.holderId) return;
      this.miss(ctx, ev.throwerId, ev.pos);
      this.pushHud(ctx);
    } else if (ev.kind === "punchHit" && !ctx.giveBlock && s.kind === "held" && ev.attackerId === s.holderId) {
      if (this.isAlive(ctx, ev.victimId)) this.state = { kind: "held", holderId: ev.victimId, since: ctx.elapsed, seen: false };
      this.pushHud(ctx);
    }
  }

  onPlayerFell(ctx: ModeContext, playerId: string): void {
    if (!this.elim.eliminate(ctx, playerId)) return;
    this.park(ctx, playerId);
    if (this.holderId === playerId) this.handOff(ctx, playerId);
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

  // ───────── potato moves ─────────

  private isAlive(ctx: ModeContext, id: string): boolean {
    const p = ctx.players.get(id);
    return !!p && p.status === "alive" && !this.elim.out.has(id);
  }

  private randomAlive(ctx: ModeContext, exclude?: string): string | undefined {
    const ids = this.elim.aliveIds(ctx).filter((id) => id !== exclude);
    return ids.length > 0 ? ids[Math.floor(ctx.rng() * ids.length)] : undefined;
  }

  private give(ctx: ModeContext, id: string): void {
    this.state = { kind: "held", holderId: id, since: ctx.elapsed, seen: false };
    ctx.giveBlock?.(id, TNT);
  }

  private newPotato(ctx: ModeContext): void {
    const id = this.randomAlive(ctx);
    if (!id) return;
    this.fuseMs = this.fuseFor(this.potatoes, ctx.rng());
    this.potatoes++;
    this.give(ctx, id);
    ctx.announce(`${id} has the potato!`);
  }

  /** The holder is gone (fell, left, ghost): pass it on with the fuse left (at least handoffMinFuseMs). */
  private handOff(ctx: ModeContext, fromId: string): void {
    ctx.clearHolding?.(fromId);
    const id = this.randomAlive(ctx, fromId);
    if (!id) {
      this.state = { kind: "waiting", at: ctx.elapsed + this.opts.nextPotatoMs };
      return;
    }
    this.fuseMs = Math.max(this.fuseMs, this.opts.handoffMinFuseMs);
    this.give(ctx, id);
  }

  /** A throw that wasn't caught ended at `pos`. */
  private miss(ctx: ModeContext, throwerId: string, pos: readonly number[] | undefined): void {
    let best: string | undefined;
    if (pos) {
      let bestD = this.opts.missRadius;
      for (const id of this.elim.aliveIds(ctx)) {
        const p = ctx.players.get(id)!.pos;
        const d = Math.hypot(p[0] - pos[0]!, p[1] - pos[1]!, p[2] - pos[2]!);
        if (d <= bestD) {
          bestD = d;
          best = id;
        }
      }
    }
    if (!best && this.isAlive(ctx, throwerId)) best = throwerId;
    best ??= this.randomAlive(ctx);
    if (!best) {
      this.state = { kind: "waiting", at: ctx.elapsed + this.opts.nextPotatoMs };
      return;
    }
    this.give(ctx, best);
  }

  private explode(ctx: ModeContext, holderId: string): void {
    const p = ctx.players.get(holderId)!;
    const pos: Vec3 = [p.pos[0], p.pos[1], p.pos[2]];
    this.explosions.push({ holderId, pos, elapsed: ctx.elapsed });
    this.crater(ctx, pos);
    ctx.blast?.([pos[0], pos[1] + 0.5, pos[2]], this.opts.blastRadius, { power: this.opts.blastPower });
    ctx.clearHolding?.(holderId);
    // VFX: the crater's block damage goes out as blockDeltas; blast() itself makes no event.
    ctx.emitEvent?.({ kind: "explosion", pos: [pos[0], pos[1] + 0.5, pos[2]], radius: this.opts.blastRadius });
    this.fuseMs = 0;
    this.state = { kind: "waiting", at: ctx.elapsed + this.opts.nextPotatoMs };
    if (this.elim.eliminate(ctx, holderId)) this.park(ctx, holderId);
    ctx.announce(`${holderId} exploded!`);
  }

  private crater(ctx: ModeContext, pos: Vec3): void {
    const R = this.opts.craterRadius;
    const reach = Math.ceil(R + 1);
    const cause = { kind: "mode" } as const;
    const [px, py, pz] = pos;
    for (let y = Math.floor(py) - reach; y <= Math.floor(py) + 1; y++)
      for (let z = Math.floor(pz) - reach; z <= Math.floor(pz) + reach; z++)
        for (let x = Math.floor(px) - reach; x <= Math.floor(px) + reach; x++) {
          const def = BLOCK_DEFS[ctx.world.getBlock(x, y, z)];
          if (!def.solid || !Number.isFinite(def.hitsToBreak)) continue;
          const d = Math.hypot(x + 0.5 - px, (y + 0.5 - py) * CRATER_VERTICAL, z + 0.5 - pz);
          if (d <= R) ctx.world.hit(x, y, z, 255, cause);
          else if (d <= R + 1) ctx.world.hit(x, y, z, 1, cause);
        }
  }

  private park(ctx: ModeContext, id: string): void {
    ctx.teleport(id, [this.center[0], this.boxTop + 8, this.center[2]]);
  }

  private pushHud(ctx: ModeContext): void {
    const s = this.state;
    const hud: ModeHudData = { status: "", alive: this.elim.aliveIds(ctx).length };
    if (s.kind === "waiting") {
      hud.status = this.potatoes === 0 ? "Get ready..." : "New potato incoming...";
    } else {
      hud.fuseMs = Math.max(0, Math.ceil(this.fuseMs / 100) * 100);
      if (s.kind === "held") {
        hud.highlightId = s.holderId;
        hud.highlightLabel = "has the potato!";
        hud.status = `${Math.ceil(this.fuseMs / 1000)} s: pass it on!`;
      } else hud.status = "Potato in the air!";
    }
    if (this.lastHud && sameJson(hud, this.lastHud)) return;
    this.lastHud = hud;
    ctx.setHud(hud);
  }
}

export const hotPotato: GameModeFactory = (): GameMode => new HotPotato();

export function createHotPotato(opts: HotPotatoOptions = {}): HotPotato {
  return new HotPotato(opts);
}
