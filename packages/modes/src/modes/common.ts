/**
 * Small pieces shared by the Phase 4 modes.
 */
import type { ModeContext, Vec3 } from "@cb/shared";

/** Players taking part in the round: everyone present except mid-round "spectating" joiners. */
export function participantIds(ctx: ModeContext): string[] {
  const out: string[] = [];
  for (const p of ctx.players.values()) if (p.status !== "spectating") out.push(p.id);
  return out;
}

/** Group ids into tiers of equal `key`, highest key first. Stable within a tier. */
export function tiersByScore(ids: readonly string[], key: (id: string) => number): string[][] {
  const sorted = ids.map((id, i) => ({ id, i, k: key(id) })).sort((a, b) => b.k - a.k || a.i - b.i);
  const tiers: string[][] = [];
  let last = NaN;
  for (const e of sorted) {
    if (tiers.length > 0 && e.k === last) tiers[tiers.length - 1]!.push(e.id);
    else tiers.push([e.id]);
    last = e.k;
  }
  return tiers;
}

/**
 * Delayed respawns at the island's spawn points (round-robin from an rng-chosen start).
 * A player waiting here is "respawning": modes should ignore them for scoring.
 */
export class RespawnQueue {
  private readonly due = new Map<string, number>();
  private cursor = -1;

  constructor(
    private readonly spawns: readonly Vec3[],
    readonly delayMs: number,
  ) {}

  clear(): void {
    this.due.clear();
    this.cursor = -1;
  }

  has(id: string): boolean {
    return this.due.has(id);
  }

  schedule(ctx: ModeContext, id: string): void {
    if (!this.due.has(id)) this.due.set(id, ctx.elapsed + this.delayMs);
  }

  cancel(id: string): void {
    this.due.delete(id);
  }

  /** Teleport everyone whose delay is over. Returns their ids. */
  tick(ctx: ModeContext): string[] {
    const done: string[] = [];
    for (const [id, at] of this.due) {
      if (ctx.elapsed < at) continue;
      this.due.delete(id);
      if (!ctx.players.has(id)) continue;
      ctx.teleport(id, this.next(ctx));
      done.push(id);
    }
    return done;
  }

  next(ctx: ModeContext): [number, number, number] {
    if (this.spawns.length === 0) return [0, 10, 0];
    if (this.cursor < 0) this.cursor = Math.floor(ctx.rng() * this.spawns.length);
    const s = this.spawns[this.cursor++ % this.spawns.length]!;
    return [s[0], s[1], s[2]];
  }
}

/**
 * Last-one-standing bookkeeping (same rules as Last Block Standing): survivors tie for first,
 * then the eliminated in reverse order; players eliminated on the same tick tie.
 */
export class EliminationLog {
  private groups: Array<{ at: number; ids: string[] }> = [];
  readonly out = new Set<string>();
  maxAlive = 0;

  clear(): void {
    this.groups = [];
    this.out.clear();
    this.maxAlive = 0;
  }

  aliveIds(ctx: ModeContext): string[] {
    const ids: string[] = [];
    for (const p of ctx.players.values()) if (p.status === "alive" && !this.out.has(p.id)) ids.push(p.id);
    return ids;
  }

  /** Call every tick (and at setup) so a solo round is told apart from a 2+ player one. */
  track(ctx: ModeContext): number {
    const n = this.aliveIds(ctx).length;
    if (n > this.maxAlive) this.maxAlive = n;
    return n;
  }

  /** Eliminate an alive player. False if they were not alive (repeat fall, ghost...). */
  eliminate(ctx: ModeContext, id: string): boolean {
    const p = ctx.players.get(id);
    if (!p || this.out.has(id) || p.status !== "alive") return false;
    this.out.add(id);
    ctx.eliminate(id);
    const last = this.groups[this.groups.length - 1];
    if (last && last.at === ctx.elapsed) last.ids.push(id);
    else this.groups.push({ at: ctx.elapsed, ids: [id] });
    return true;
  }

  /** With 2+ players the last one standing wins; a solo round runs until they fall. */
  finished(ctx: ModeContext): boolean {
    return this.aliveIds(ctx).length <= (this.maxAlive >= 2 ? 1 : 0);
  }

  tiers(ctx: ModeContext): string[][] {
    const survivors = this.aliveIds(ctx);
    const tiers: string[][] = survivors.length > 0 ? [survivors] : [];
    for (let i = this.groups.length - 1; i >= 0; i--) tiers.push([...this.groups[i]!.ids]);
    return tiers;
  }
}

/** Copy of `o` without its undefined values (so option spreads keep the defaults). */
export function stripUndefined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

/** A usable round-length multiplier (M-11): finite and > 0, else 1. */
export function validTimeScale(s: unknown): number {
  return typeof s === "number" && Number.isFinite(s) && s > 0 ? s : 1;
}

/** Scale a duration in ms (rounded to whole ms). */
export function scaleMs(ms: number, s: number): number {
  return Math.round(ms * s);
}

/** Horizontal (x/z) distance. */
export function distXZ(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
}

/** Shallow structural equality for HUD payloads (numbers, strings, arrays, plain objects). */
export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
