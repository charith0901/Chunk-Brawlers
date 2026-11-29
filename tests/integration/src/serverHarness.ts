/**
 * In-process server harness: the real `startBrawlServer` on a random port, the real VoxelWorld,
 * plus test-only probes that need NO server changes:
 *
 * - `createWorld` is injected (a supported BrawlRoomDeps hook) and records every world it builds,
 *   so the test holds the exact IWorld instance each room's Match simulates.
 * - `Match.prototype.step` (the fixed-step entry point BrawlRoom drives via `update`) is wrapped for
 *   the lifetime of the harness. Around each real step it:
 *     before: runs the block chaos for this tick (world.hit / setBlock / Match.loadIsland), so the
 *             resulting deltas are flushed by the very step they belong to;
 *     during: times the original step (simulation + message encoding + socket writes);
 *     after:  serves world captures for desync checkpoints. After a step the Match has flushed every
 *             pending delta, so the server world equals "island + every blockDelta with tick ≤ now".
 */
import { PerformanceObserver, type PerformanceEntry } from "node:perf_hooks";
import { Match, startBrawlServer, type BrawlServer } from "@cb/server";
import type { IWorld, IslandJson } from "@cb/shared";
import { VoxelWorld } from "@cb/world";
import { BlockChaos, type ChaosOptions } from "./blockChaos.js";
import { qaIsland } from "./qaIsland.js";
import { captureWorld, type Box, type WorldCapture } from "./worldHash.js";

export interface HarnessOptions {
  seed: number;
  chaos?: Partial<ChaosOptions>;
}

interface PendingServerCapture {
  tick: number;
  box: Box;
  resolve: (c: WorldCapture) => void;
}

/** Everything the test can see about one room's simulation. */
export class RoomProbe {
  match: Match | null = null;
  /** Duration of each real Match.step (ms), in order. */
  readonly tickTimes: number[] = [];
  /** performance.now() at the start of each real Match.step (parallel to tickTimes). */
  readonly tickStarts: number[] = [];
  firstStepAt = 0;
  lastStepAt = 0;
  private captures: PendingServerCapture[] = [];

  constructor(readonly world: VoxelWorld, readonly chaos: BlockChaos) {}

  get tick(): number {
    return this.match?.tick ?? 0;
  }

  get hasPendingCaptures(): boolean {
    return this.captures.length > 0;
  }

  /** Capture the server world right after step `tick` completes. */
  captureAt(tick: number, box: Box): Promise<WorldCapture> {
    if (this.match && this.match.tick >= tick) throw new Error(`server already past tick ${tick}`);
    return new Promise((resolve) => this.captures.push({ tick, box, resolve }));
  }

  /** @internal called by the step wrapper. */
  beforeStep(match: Match): void {
    if (!this.match) {
      this.match = match;
      this.firstStepAt = performance.now();
    }
    // Never reload the island while a checkpoint is outstanding (it would land mid-checkpoint).
    this.chaos.beforeStep(match, this.world, this.match.tick + 1, !this.hasPendingCaptures);
  }

  /** @internal */
  afterStep(match: Match, startMs: number, durationMs: number): void {
    this.tickStarts.push(startMs);
    this.tickTimes.push(durationMs);
    this.lastStepAt = performance.now();
    if (this.captures.length === 0) return;
    const keep: PendingServerCapture[] = [];
    for (const c of this.captures) {
      if (match.tick >= c.tick) c.resolve(captureWorld(this.world, c.box));
      else keep.push(c);
    }
    this.captures = keep;
  }
}

export interface Harness {
  server: BrawlServer;
  endpoint: string;
  probes: RoomProbe[];
  island: IslandJson;
  /** Every GC pause in this process while the harness ran (bots share the heap, see session.ts). */
  gc: GcPause[];
  close(): Promise<void>;
}

export interface GcPause {
  start: number;
  duration: number;
}

let active = false;

export async function startHarness(opts: HarnessOptions): Promise<Harness> {
  if (active) throw new Error("only one harness per process (it wraps Match.prototype.step)");
  active = true;

  const probes: RoomProbe[] = [];
  const byWorld = new Map<IWorld, RoomProbe>();
  const island = qaIsland(opts.seed);
  const gc: GcPause[] = [];
  const gcObserver = new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceEntry[]) gc.push({ start: e.startTime, duration: e.duration });
  });
  gcObserver.observe({ entryTypes: ["gc"] });

  const origStep = Match.prototype.step;
  Match.prototype.step = function wrappedStep(this: Match): void {
    const probe = byWorld.get(this.world);
    if (!probe) return origStep.call(this);
    probe.beforeStep(this);
    const t0 = performance.now();
    origStep.call(this);
    probe.afterStep(this, t0, performance.now() - t0);
  };

  let roomN = 0;
  let server: BrawlServer;
  try {
    server = await startBrawlServer({
      port: 0,
      host: "127.0.0.1",
      codeSeed: opts.seed,
      seed: () => opts.seed + roomN,
      island: () => island,
      createWorld: () => {
        const world = new VoxelWorld();
        const probe = new RoomProbe(world, new BlockChaos({ seed: (opts.seed * 7919 + roomN++) >>> 0, island, ...opts.chaos }));
        probes.push(probe);
        byWorld.set(world, probe);
        return world;
      },
    });
  } catch (e) {
    Match.prototype.step = origStep;
    gcObserver.disconnect();
    active = false;
    throw e;
  }

  let closed: Promise<void> | undefined;
  return {
    server,
    endpoint: `ws://127.0.0.1:${server.port}`,
    probes,
    island,
    gc,
    close() {
      closed ??= server.close().finally(() => {
        gcObserver.disconnect();
        Match.prototype.step = origStep;
        active = false;
      });
      return closed;
    },
  };
}
