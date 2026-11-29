/**
 * Dig Down (M-5): be the first to tunnel through Layer Cake and drop out of the bottom into the
 * goal portal hanging under it.
 *
 * Rules (defaults):
 *   - A player finishes the moment their feet cross the island's underside (y = bottom) while
 *     horizontally within the goal radius (3.5 blocks around the centre column). The goal sits
 *     inside the footprint, so you can only get there by digging. 1st, 2nd... in finishing
 *     order; players crossing on the same tick tie. Finishers become ghosts lifted above the
 *     island to spectate.
 *   - Falling any other way (off the side, or through a hole outside the goal) respawns you on
 *     top after 1.5 s. Nobody is eliminated.
 *   - Digging is the normal moveset: ground pound (radius 1, power 1) and punches crack blocks.
 *     Measured with the real Sim (modesSim.test.ts) a lone, unbothered pounder (jump, pound on
 *     the way down, repeat) gets through all 12 layers in ~14 s, about 1.2 s per layer. So
 *     natural digging is fast enough and needs no help. The mode only keeps a MILD late-round
 *     fallback for crowded rounds where everybody keeps pulling each other out of the shaft:
 *     from 60 s a crack descends through the goal column one layer every 3 s, hitting each
 *     Dirt/Stone block within the goal radius with power 1 (Glass is skipped, so the assist
 *     never opens a hole by itself). It only saves one hit per block; you still have to dig.
 *   - The round ends when min(3, players − 1) players have finished (1 in a solo round), when
 *     nobody unfinished is left, or at the 120 s cap. Unfinished players are ranked by current depth;
 *     equal depths share a tier.
 *
 * Round length (M-11, configure({ timeScale })): durationMs and the assist start scale (0.6: 72 s
 * cap, assist from 36 s). The assist step (one layer per 3 s) and the finisher count do not: digging
 * speed is set by the moveset, and ~14 s for a clean dig still fits a 72 s round.
 *
 * modeHud: { visuals: { goal: { center, radius } }, scores (depth in blocks below the top,
 *   finished = full depth), scoreLabel: "Depth", scoreTarget: layers, status, highlightId? }
 *   (highlightId = the deepest unfinished digger)
 */
import {
  BLOCK_DEFS,
  type GameMode,
  type GameModeFactory,
  type IslandJson,
  type ModeContext,
  type ModeHudData,
  type Vec3,
} from "@cb/shared";
import { makeLayerCakeIsland } from "../islands/layerCake.js";
import type { ModeConfig, ScalableGameMode, TieredGameMode } from "../types.js";
import { RespawnQueue, participantIds, sameJson, scaleMs, tiersByScore, validTimeScale } from "./common.js";

export const DIG_ID = "dig-down";

export interface DigDownOptions {
  durationMs?: number;
  respawnDelayMs?: number;
  /** Descending-crack assist start and step (ms). assistEveryMs 0 = off. */
  assistDelayMs?: number;
  assistEveryMs?: number;
  maxFinishers?: number;
  /** Goal portal. Default: 3 below the island bottom, radius 3.5, under markers.center. */
  goal?: { center: Vec3; radius: number };
  island?: () => IslandJson;
}

export const DIG_DEFAULTS = {
  durationMs: 120_000,
  respawnDelayMs: 1_500,
  assistDelayMs: 60_000,
  assistEveryMs: 3_000,
  maxFinishers: 3,
} as const;

export class DigDown implements TieredGameMode, ScalableGameMode {
  readonly id = DIG_ID;
  readonly name = "Dig Down";
  readonly description = "Tunnel through the island and drop into the portal below. Pull your rivals back up if you can.";
  durationMs: number;
  timeScale = 1;
  readonly respawnDelayMs: number;
  assistDelayMs: number;
  private readonly base: { durationMs: number; assistDelayMs: number };
  readonly assistEveryMs: number;
  readonly maxFinishers: number;
  private readonly goalOpt: { center: Vec3; radius: number } | undefined;
  private readonly islandFn: () => IslandJson;

  goal: { center: Vec3; radius: number } = { center: [0, 0, 0], radius: 0 };
  center: [number, number] = [0, 0];
  bottomY = 0;
  topFeetY = 0;
  layers = 0;
  footprintRadius = 0;
  /** Next layer (block y) the assist cracks. */
  assistLayer = 0;
  private nextAssistAt = 0;
  private assistColumns: Array<[number, number]> = [];

  private readonly prevY = new Map<string, number>();
  private finishGroups: Array<{ at: number; ids: string[] }> = [];
  readonly finished = new Set<string>();
  private maxPlayers = 0;
  private respawns = new RespawnQueue([], 0);
  private lastHud: ModeHudData | null = null;

  constructor(opts: DigDownOptions = {}) {
    this.durationMs = opts.durationMs ?? DIG_DEFAULTS.durationMs;
    this.respawnDelayMs = opts.respawnDelayMs ?? DIG_DEFAULTS.respawnDelayMs;
    this.assistDelayMs = opts.assistDelayMs ?? DIG_DEFAULTS.assistDelayMs;
    this.assistEveryMs = opts.assistEveryMs ?? DIG_DEFAULTS.assistEveryMs;
    this.maxFinishers = opts.maxFinishers ?? DIG_DEFAULTS.maxFinishers;
    this.goalOpt = opts.goal;
    this.islandFn = opts.island ?? (() => makeLayerCakeIsland());
    this.base = { durationMs: this.durationMs, assistDelayMs: this.assistDelayMs };
  }

  /** M-11: scale the schedule (relative to the constructor options). Call before setup. */
  configure(opts: ModeConfig): void {
    const s = validTimeScale(opts.timeScale);
    this.timeScale = s;
    this.durationMs = scaleMs(this.base.durationMs, s);
    this.assistDelayMs = scaleMs(this.base.assistDelayMs, s);
  }

  island(): IslandJson {
    return this.islandFn();
  }

  setup(ctx: ModeContext): void {
    const island = this.island();
    const [ox, oy, oz] = island.origin;
    const [sx, sy, sz] = island.size;
    const c = island.markers?.center;
    this.center = c ? [c[0], c[2]] : [ox + sx / 2, oz + sz / 2];
    this.bottomY = oy;
    this.topFeetY = oy + sy;
    this.layers = sy;
    this.footprintRadius = Math.min(sx, sz) / 2 - 0.5;
    this.goal = this.goalOpt
      ? { center: [...this.goalOpt.center] as Vec3, radius: this.goalOpt.radius }
      : { center: [this.center[0], oy - 3, this.center[1]], radius: 3.5 };
    this.assistColumns = [];
    const g = this.goal;
    const r = g.radius;
    for (let z = Math.floor(g.center[2] - r); z <= Math.floor(g.center[2] + r); z++)
      for (let x = Math.floor(g.center[0] - r); x <= Math.floor(g.center[0] + r); x++)
        if (Math.hypot(x + 0.5 - g.center[0], z + 0.5 - g.center[2]) <= r) this.assistColumns.push([x, z]);
    this.assistLayer = this.topFeetY - 1;
    this.nextAssistAt = this.assistDelayMs;
    this.prevY.clear();
    this.finishGroups = [];
    this.finished.clear();
    this.respawns = new RespawnQueue(island.spawns, this.respawnDelayMs);
    this.maxPlayers = participantIds(ctx).length;
    for (const p of ctx.players.values()) this.prevY.set(p.id, p.pos[1]);
    this.lastHud = null;
    this.pushHud(ctx);
  }

  get finishedCount(): number {
    return this.finished.size;
  }

  /** How many finishers end the round. */
  get finishTarget(): number {
    return this.maxPlayers >= 2 ? Math.max(1, Math.min(this.maxFinishers, this.maxPlayers - 1)) : 1;
  }

  private inGoal(pos: Readonly<Vec3>): boolean {
    return Math.hypot(pos[0] - this.goal.center[0], pos[2] - this.goal.center[2]) <= this.goal.radius;
  }

  /** Blocks below the top surface, 0 outside the footprint / below the island / respawning. */
  depthOf(ctx: ModeContext, id: string): number {
    if (this.finished.has(id)) return this.layers;
    const p = ctx.players.get(id);
    if (!p || p.status !== "alive" || this.respawns.has(id)) return 0;
    if (p.pos[1] < this.bottomY) return 0;
    if (Math.hypot(p.pos[0] - this.center[0], p.pos[2] - this.center[1]) > this.footprintRadius) return 0;
    return Math.max(0, Math.min(this.layers, Math.floor(this.topFeetY - p.pos[1] + 1e-6)));
  }

  /** Did this player just drop through the bottom inside the goal? Updates prevY. */
  private checkCrossing(ctx: ModeContext, id: string): boolean {
    const p = ctx.players.get(id);
    if (!p) return false;
    const y = p.pos[1];
    const prev = this.prevY.get(id) ?? y;
    this.prevY.set(id, y);
    if (p.status !== "alive" || this.finished.has(id) || this.respawns.has(id)) return false;
    if (!(prev >= this.bottomY && y < this.bottomY && this.inGoal(p.pos))) return false;
    this.finish(ctx, id);
    return true;
  }

  private finish(ctx: ModeContext, id: string): void {
    this.finished.add(id);
    const last = this.finishGroups[this.finishGroups.length - 1];
    if (last && last.at === ctx.elapsed) last.ids.push(id);
    else this.finishGroups.push({ at: ctx.elapsed, ids: [id] });
    const place = this.finished.size;
    ctx.announce(`${ctx.players.get(id)?.name ?? id} made it through! (#${place})`);
    ctx.eliminate(id);
    ctx.teleport(id, [this.center[0], this.topFeetY + 8, this.center[1]]);
    this.prevY.set(id, this.topFeetY + 8);
  }

  onTick(ctx: ModeContext, _dtMs: number): void {
    const n = participantIds(ctx).length;
    if (n > this.maxPlayers) this.maxPlayers = n;
    for (const id of this.respawns.tick(ctx)) this.prevY.set(id, ctx.players.get(id)!.pos[1]);
    for (const id of ctx.players.keys()) this.checkCrossing(ctx, id);

    if (this.assistEveryMs > 0 && ctx.elapsed >= this.nextAssistAt && this.assistLayer >= this.bottomY) {
      this.nextAssistAt += this.assistEveryMs;
      const y = this.assistLayer--;
      for (const [x, z] of this.assistColumns) {
        if (BLOCK_DEFS[ctx.world.getBlock(x, y, z)].hitsToBreak > 1) ctx.world.hit(x, y, z, 1, { kind: "mode" });
      }
    }
    this.pushHud(ctx);
  }

  private pushHud(ctx: ModeContext): void {
    const ids = participantIds(ctx);
    const scores: Record<string, number> = {};
    let best: string | undefined;
    let bestDepth = 0;
    for (const id of ids) {
      const d = this.depthOf(ctx, id);
      scores[id] = d;
      if (!this.finished.has(id) && d > bestDepth) {
        bestDepth = d;
        best = id;
      }
    }
    const status =
      this.finished.size > 0
        ? `${this.finished.size}/${this.finishTarget} through the portal!`
        : this.assistEveryMs > 0 && ctx.elapsed >= this.assistDelayMs
          ? "The cake is softening. Keep digging!"
          : "Dig down to the portal!";
    const hud: ModeHudData = {
      visuals: { goal: { center: [this.goal.center[0], this.goal.center[1], this.goal.center[2]], radius: this.goal.radius } },
      scores,
      scoreLabel: "Depth",
      scoreTarget: this.layers,
      status,
    };
    if (best) hud.highlightId = best;
    if (this.lastHud && sameJson(hud, this.lastHud)) return;
    this.lastHud = hud;
    ctx.setHud(hud);
  }

  onPlayerFell(ctx: ModeContext, playerId: string): void {
    if (this.finished.has(playerId)) return;
    if (this.checkCrossing(ctx, playerId)) return;
    const p = ctx.players.get(playerId);
    if (!p || p.status !== "alive") return;
    this.respawns.schedule(ctx, playerId);
  }

  isFinished(ctx: ModeContext): boolean {
    if (this.finished.size === 0) return false;
    if (this.finished.size >= this.finishTarget) return true;
    for (const id of participantIds(ctx)) if (!this.finished.has(id)) return false;
    return true;
  }

  getPlacementTiers(ctx: ModeContext): string[][] {
    const tiers: string[][] = this.finishGroups.map((g) => [...g.ids]);
    const rest = participantIds(ctx).filter((id) => !this.finished.has(id));
    return [...tiers, ...tiersByScore(rest, (id) => this.depthOf(ctx, id))];
  }

  getPlacements(ctx: ModeContext): string[] {
    return this.getPlacementTiers(ctx).flat();
  }
}

export const digDown: GameModeFactory = (): GameMode => new DigDown();

export function createDigDown(opts: DigDownOptions = {}): DigDown {
  return new DigDown(opts);
}
