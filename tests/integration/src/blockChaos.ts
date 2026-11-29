/**
 * Test-only block destruction, standing in for gameplay until N-4 wires real punches.
 *
 * Runs inside the wrapped Match.step (see serverHarness.ts), before the real step, on the server's
 * own world. Every action goes through the public IWorld API the gameplay layer will use
 * (hit / setBlock) or Match.loadIsland (what a round start does), so the deltas travel the real
 * path: world.onDelta → Match delta log → blockDelta broadcast → bot applyDeltas.
 *
 * Determinism: the only inputs are the seed and the tick number, so the server world's history is
 * a pure function of the seed (bots cannot affect blocks while movement is a stub).
 */
import { BlockType, createRng, type HitCause, type IWorld, type IslandJson } from "@cb/shared";
import type { Match } from "@cb/server";
import { qaIsland } from "./qaIsland.js";

export interface ChaosOptions {
  seed: number;
  island: IslandJson;
  /** Multiplies every per-tick probability. 0 disables actions (resets still run). */
  intensity: number;
  /** Reload a fresh island (round start) every this many ticks. 0 = never. */
  resetEveryTicks: number;
}

export interface ChaosStats {
  punches: number;
  thrown: number;
  pounds: number;
  tntStrikes: number;
  placements: number;
  removals: number;
  resets: number;
}

const PLACE_TYPES = [BlockType.Dirt, BlockType.Dirt, BlockType.Dirt, BlockType.Stone, BlockType.Glass, BlockType.TNT] as const;

export class BlockChaos {
  readonly stats: ChaosStats = { punches: 0, thrown: 0, pounds: 0, tntStrikes: 0, placements: 0, removals: 0, resets: 0 };
  readonly errors: string[] = [];
  enabled = true;
  private readonly rng: () => number;
  private readonly opts: ChaosOptions;

  constructor(opts: Partial<ChaosOptions> & Pick<ChaosOptions, "seed" | "island">) {
    this.opts = { intensity: 1, resetEveryTicks: 0, ...opts };
    this.rng = createRng(this.opts.seed);
  }

  /** First reset tick strictly after `tick`, or Infinity. */
  nextResetTick(tick: number): number {
    const n = this.opts.resetEveryTicks;
    if (!this.enabled || n <= 0) return Infinity;
    return (Math.floor(tick / n) + 1) * n;
  }

  /** Called before the real step that will be numbered `tick`. */
  beforeStep(match: Match, world: IWorld, tick: number, mayReset: boolean): void {
    if (!this.enabled) return;
    const n = this.opts.resetEveryTicks;
    if (n > 0 && tick % n === 0) {
      // A harness bug if it happens (the session schedules checkpoints around resets); fail the run.
      if (!mayReset) this.errors.push(`chaos: reset at tick ${tick} collided with a pending checkpoint`);
      this.stats.resets++;
      match.loadIsland(qaIsland(this.opts.seed + this.stats.resets));
      return;
    }
    const r = this.rng;
    const k = this.opts.intensity;
    const who = (): string => `p${1 + Math.floor(r() * 8)}`;
    if (r() < 0.5 * k && this.surfaceHit(world, 1, { kind: "punch", playerId: who() })) this.stats.punches++;
    if (r() < 0.05 * k && this.surfaceHit(world, 2, { kind: "thrown", playerId: who() })) this.stats.thrown++;
    if (r() < 0.03 * k) {
      const s = this.surface(world);
      if (s) {
        const cause: HitCause = { kind: "pound", playerId: who() };
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) world.hit(s[0] + dx, s[1], s[2] + dz, 1, cause);
        this.stats.pounds++;
      }
    }
    if (r() < 0.01 * k) {
      const tnt = this.findTnt(world);
      if (tnt) {
        world.hit(tnt[0], tnt[1], tnt[2], 1, { kind: "punch", playerId: who() });
        this.stats.tntStrikes++;
      }
    }
    if (r() < 0.3 * k) {
      const s = this.surface(world);
      const top = this.opts.island.origin[1] + this.opts.island.size[1];
      const type = PLACE_TYPES[Math.floor(r() * PLACE_TYPES.length)]!;
      if (s && s[1] + 1 < top && world.setBlock(s[0], s[1] + 1, s[2], type)) this.stats.placements++;
    }
    if (r() < 0.01 * k) {
      const s = this.surface(world);
      if (s && world.getBlock(s[0], s[1], s[2]) !== BlockType.Bedrock && world.setBlock(s[0], s[1], s[2], BlockType.Air)) {
        this.stats.removals++;
      }
    }
  }

  private surfaceHit(world: IWorld, power: number, cause: HitCause): boolean {
    const s = this.surface(world);
    if (!s) return false;
    world.hit(s[0], s[1], s[2], power, cause);
    return true;
  }

  /** Top non-Air block of a random column of the island box (always consumes 2 rng draws). */
  private surface(world: IWorld): [number, number, number] | null {
    const { origin: [ox, oy, oz], size: [sx, sy, sz] } = this.opts.island;
    const x = ox + Math.floor(this.rng() * sx);
    const z = oz + Math.floor(this.rng() * sz);
    for (let y = oy + sy - 1; y >= oy; y--) if (world.getBlock(x, y, z) !== BlockType.Air) return [x, y, z];
    return null;
  }

  /** A random TNT block still in the world (always consumes 1 rng draw). */
  private findTnt(world: IWorld): [number, number, number] | null {
    const pick = this.rng();
    const { origin: [ox, oy, oz], size: [sx, sy, sz] } = this.opts.island;
    const found: Array<[number, number, number]> = [];
    for (let y = oy; y < oy + sy; y++)
      for (let z = oz; z < oz + sz; z++)
        for (let x = ox; x < ox + sx; x++) if (world.getBlock(x, y, z) === BlockType.TNT) found.push([x, y, z]);
    return found.length === 0 ? null : found[Math.floor(pick * found.length)]!;
  }
}
