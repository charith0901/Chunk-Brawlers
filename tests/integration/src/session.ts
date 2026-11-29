/**
 * A QA session: one in-process server, N bots in one room, block chaos on the server world,
 * periodic desync checkpoints, and a metrics report at the end.
 */
import { BlockType } from "@cb/shared";
import { BotClient } from "./botClient.js";
import {
  overlapsGc,
  percentiles,
  trafficByType,
  writeReport,
  type ClientTraffic,
  type DesyncRecord,
  type Report,
} from "./metrics.js";
import { startHarness, type Harness, type RoomProbe } from "./serverHarness.js";
import { countDiffs, firstDiff, islandBox, type Box, type WorldCapture } from "./worldHash.js";

export interface SessionConfig {
  label: string;
  seed: number;
  bots: number;
  durationMs: number;
  checkpointEveryMs: number;
  /** Island reload (round start) every N ticks; 0 = never. */
  resetEveryTicks: number;
  chaosIntensity: number;
  /** The last bot joins this long after the others (late joiner gets worldInit + delta log). 0 = no late joiner. */
  lateJoinAtMs: number;
  /** Every N ms the oldest guest leaves and a fresh bot joins. 0 = no churn. */
  churnEveryMs: number;
  /** Thresholds checked at the end (undefined = report only). */
  maxKBpsPerClient?: number;
  maxTickP95Ms?: number;
}

/** Checkpoints are registered this many ticks ahead of the server. */
const CHECKPOINT_LEAD_TICKS = 6;
const CHECKPOINT_TIMEOUT_MS = 3000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hex = (n: number) => n.toString(16).padStart(8, "0");

export class Session {
  harness!: Harness;
  probe!: RoomProbe;
  box!: Box;
  code = "";
  readonly bots: BotClient[] = [];
  readonly retired: ClientTraffic[] = [];
  readonly errors: string[] = [];
  readonly desyncs: DesyncRecord[] = [];
  checkpoints = 0;
  comparisons = 0;
  missed = 0;
  timeouts = 0;
  private botCounter = 0;
  private startedAt = new Date();
  private t0 = 0;
  private retiredErrors: string[] = [];

  constructor(readonly cfg: SessionConfig) {}

  async start(): Promise<void> {
    const { cfg } = this;
    this.startedAt = new Date();
    this.t0 = performance.now();
    this.harness = await startHarness({
      seed: cfg.seed,
      chaos: { intensity: cfg.chaosIntensity, resetEveryTicks: cfg.resetEveryTicks },
    });
    this.box = islandBox(this.harness.island, 1);
    const host = await this.addBot();
    this.code = host.roomCode!;
    this.probe = this.harness.probes[0]!;
    const initial = cfg.lateJoinAtMs > 0 ? cfg.bots - 1 : cfg.bots;
    for (let i = 1; i < initial; i++) await this.addBot();
  }

  async addBot(): Promise<BotClient> {
    const n = ++this.botCounter;
    const isl = this.harness.island;
    const bot = await BotClient.connect({
      endpoint: this.harness.endpoint,
      name: `bot${n}`,
      seed: (this.cfg.seed * 1000 + n) >>> 0,
      ...(this.code ? { code: this.code } : {}),
      home: [isl.origin[0] + isl.size[0] / 2, isl.origin[2] + isl.size[2] / 2],
      leash: 10,
    });
    this.bots.push(bot);
    await bot.join();
    return bot;
  }

  async removeBot(bot: BotClient): Promise<void> {
    const i = this.bots.indexOf(bot);
    if (i >= 0) this.bots.splice(i, 1);
    await bot.leave();
    this.retired.push(trafficOf(bot));
    this.retiredErrors.push(...bot.errors.map((e) => `${bot.name}: ${e}`));
  }

  /** One desync checkpoint across the server and every joined bot. */
  async checkpoint(): Promise<void> {
    const probe = this.probe;
    const now = probe.tick;
    let T = now + CHECKPOINT_LEAD_TICKS;
    const reset = probe.chaos.nextResetTick(now);
    if (reset <= T) {
      if (reset - 1 >= now + 3) T = reset - 1;
      else return; // too close to a round reset; the next checkpoint will catch it
    }
    const box = this.box;
    const bots = this.bots.filter((b) => b.world !== null);
    const server = probe.captureAt(T, box);
    const caps = bots.map((b) => b.captureAt(T, box));
    const timeout = sleep(CHECKPOINT_TIMEOUT_MS).then(() => "timeout" as const);
    const s = await Promise.race([server, timeout]);
    if (s === "timeout") {
      this.timeouts++;
      this.errors.push(`checkpoint tick ${T}: server capture timed out`);
      return;
    }
    this.checkpoints++;
    const results = await Promise.all(caps.map((c) => Promise.race([c, timeout])));
    results.forEach((res, i) => {
      const bot = bots[i]!;
      if (res === "missed") return void this.missed++;
      if (res === "timeout") {
        this.timeouts++;
        this.errors.push(`checkpoint tick ${T}: ${bot.name} capture timed out (last tick ${bot.lastTick})`);
        return;
      }
      this.comparisons++;
      this.compare(T, bot.name, s, res);
    });
  }

  compare(tick: number, botName: string, server: WorldCapture, bot: WorldCapture): void {
    const d = firstDiff(server, bot);
    if (!d) return;
    this.desyncs.push({
      tick,
      bot: botName,
      serverHash: hex(server.hash),
      botHash: hex(bot.hash),
      differingBlocks: countDiffs(server, bot),
      first: d,
    });
  }

  /** Play for cfg.durationMs: checkpoints, a late joiner and churn run on their own clocks. */
  async run(): Promise<void> {
    const { cfg } = this;
    const end = performance.now() + cfg.durationMs;
    const begin = performance.now();
    let lateJoined = cfg.lateJoinAtMs <= 0;
    let nextChurn = cfg.churnEveryMs > 0 ? begin + cfg.churnEveryMs : Infinity;
    let nextCheckpoint = begin + cfg.checkpointEveryMs;
    while (performance.now() < end) {
      const t = performance.now();
      if (!lateJoined && t - begin >= cfg.lateJoinAtMs) {
        lateJoined = true;
        await this.addBot();
      }
      if (t >= nextChurn) {
        nextChurn += cfg.churnEveryMs;
        const guest = this.bots.find((b) => b.playerId !== "p1");
        if (guest) await this.removeBot(guest);
        await this.addBot();
      }
      if (t >= nextCheckpoint) {
        nextCheckpoint += cfg.checkpointEveryMs;
        await this.checkpoint();
      }
      await sleep(20);
    }
  }

  /** Stop the chaos, let crumbles/TNT chains settle, take a final checkpoint, then tear down. */
  async finish(): Promise<Report> {
    this.probe.chaos.enabled = false;
    const settleDeadline = performance.now() + 5000;
    while (this.probe.world.pendingCrumbles > 0 && performance.now() < settleDeadline) await sleep(50);
    await sleep(200);
    await this.checkpoint();
    const endT = performance.now();
    const live = this.bots.map(trafficOf);
    const liveErrors = this.bots.flatMap((b) => b.errors.map((e) => `${b.name}: ${e}`));
    const stats = { ...this.probe.match!.stats };
    await Promise.all(this.bots.map((b) => b.leave()));
    await this.harness.close();
    return this.buildReport([...this.retired, ...live], [...this.retiredErrors, ...liveErrors], stats, (endT - this.t0) / 1000);
  }

  private buildReport(clients: ClientTraffic[], botErrors: string[], serverStats: Record<string, number>, durationS: number): Report {
    const { cfg, probe } = this;
    const errors = [...this.errors, ...probe.chaos.errors, ...botErrors];
    const messages: Record<string, number> = {};
    for (const c of clients) for (const [t, v] of Object.entries(c.inbound)) messages[t] = (messages[t] ?? 0) + v.count;
    const measured = clients.filter((c) => c.seconds >= 1);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const inK = measured.map((c) => c.inKBps);
    const outK = measured.map((c) => c.outKBps);
    const tp = percentiles(probe.tickTimes);
    const overlapped = overlapsGc(probe.tickStarts, probe.tickTimes, this.harness.gc);
    const gcFree = probe.tickTimes.filter((_, i) => !overlapped[i]);
    const gcSpan = this.harness.gc.filter((p) => p.start >= probe.firstStepAt && p.start <= probe.lastStepAt);
    const stepSpanS = (probe.lastStepAt - probe.firstStepAt) / 1000;

    const report: Report = {
      label: cfg.label,
      seed: cfg.seed,
      startedAt: this.startedAt.toISOString(),
      config: { ...cfg },
      durationS,
      passed: false,
      failures: [],
      desync: { checkpoints: this.checkpoints, comparisons: this.comparisons, desyncs: this.desyncs, missed: this.missed, timeouts: this.timeouts },
      bandwidth: {
        perClientInKBps: { avg: avg(inK), max: Math.max(0, ...inK) },
        perClientOutKBps: { avg: avg(outK), max: Math.max(0, ...outK) },
        inboundByType: trafficByType(measured, "inbound"),
        outboundByType: trafficByType(measured, "outbound"),
        clients,
      },
      tick: {
        ...tp,
        rateHz: stepSpanS > 0 ? (tp.count - 1) / stepSpanS : 0,
        over8ms: probe.tickTimes.filter((x) => x > 8).length,
        withoutGc: percentiles(gcFree),
        gc: {
          pauses: gcSpan.length,
          totalMs: gcSpan.reduce((a, p) => a + p.duration, 0),
          maxMs: Math.max(0, ...gcSpan.map((p) => p.duration)),
          stepsOverlapped: overlapped.filter(Boolean).length,
        },
      },
      messages,
      chaos: { ...probe.chaos.stats },
      serverStats,
      errors,
    };

    const fail = report.failures;
    if (this.desyncs.length > 0) fail.push(`${this.desyncs.length} desync(s); first at tick ${this.desyncs[0]!.tick} (${this.desyncs[0]!.bot})`);
    if (this.comparisons === 0) fail.push("no bot/server comparisons were made");
    if (errors.length > 0) fail.push(`${errors.length} protocol/harness error(s); first: ${errors[0]}`);
    if (serverStats.droppedInvalid) fail.push(`server dropped ${serverStats.droppedInvalid} bot message(s) as invalid`);
    if (cfg.maxKBpsPerClient !== undefined && report.bandwidth.perClientInKBps.max > cfg.maxKBpsPerClient) {
      fail.push(`inbound bandwidth ${report.bandwidth.perClientInKBps.max.toFixed(2)} KB/s/client > ${cfg.maxKBpsPerClient}`);
    }
    if (cfg.maxTickP95Ms !== undefined && tp.p95 > cfg.maxTickP95Ms) fail.push(`tick p95 ${tp.p95.toFixed(3)} ms > ${cfg.maxTickP95Ms}`);
    report.passed = fail.length === 0;
    return report;
  }
}

function trafficOf(bot: BotClient): ClientTraffic {
  const end = bot.disconnectedAt || performance.now();
  const seconds = (end - bot.connectedAt) / 1000;
  return {
    name: bot.name,
    playerId: bot.playerId ?? "",
    seconds,
    inKBps: seconds > 0 ? bot.totalInboundBytes() / seconds / 1024 : 0,
    outKBps: seconds > 0 ? bot.totalOutboundBytes() / seconds / 1024 : 0,
    inbound: Object.fromEntries(bot.inbound),
    outbound: Object.fromEntries(bot.outbound),
  };
}

/** Run a whole session and write its report. Always tears down, even on error. */
export async function runSession(cfg: SessionConfig, reportName: string): Promise<{ report: Report; paths: { json: string; md: string } }> {
  const s = new Session(cfg);
  try {
    await s.start();
    await s.run();
    const report = await s.finish();
    return { report, paths: writeReport(reportName, report) };
  } catch (e) {
    await Promise.allSettled(s.bots.map((b) => b.leave()));
    await s.harness?.close();
    throw e;
  }
}

/** Seed from the SEED env var, else the given default. */
export function seedFromEnv(fallback: number): number {
  const v = process.env.SEED;
  const n = v === undefined ? NaN : Number(v);
  return Number.isInteger(n) ? n >>> 0 : fallback;
}

/** A solid, non-bedrock block of the server world near the island's top (for negative controls). */
export function someSolidBlock(s: Session): [number, number, number] | null {
  const w = s.probe.world;
  const { min, max } = s.box;
  for (let y = max[1] - 1; y >= min[1]; y--)
    for (let z = min[2]; z < max[2]; z++)
      for (let x = min[0]; x < max[0]; x++) {
        const t = w.getBlock(x, y, z);
        if (t !== BlockType.Air && t !== BlockType.Bedrock) return [x, y, z];
      }
  return null;
}
