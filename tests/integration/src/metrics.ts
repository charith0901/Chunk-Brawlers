/**
 * Q-3: metrics summary and report writer (JSON + Markdown in tests/integration/reports/).
 * KB = 1024 bytes. Byte counts are WebSocket message payloads (Colyseus header + msgpack body);
 * WebSocket/TCP/IP framing is not included.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { TrafficCounter } from "./botClient.js";
import type { BlockDiff } from "./worldHash.js";

export interface Percentiles {
  count: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/** Nearest-rank percentiles. */
export function percentiles(values: readonly number[]): Percentiles {
  if (values.length === 0) return { count: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const s = [...values].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return { count: s.length, mean, p50: at(50), p95: at(95), p99: at(99), max: s[s.length - 1]! };
}

/** For each step [start, start+duration]: does any pause overlap it? */
export function overlapsGc(
  starts: readonly number[],
  durations: readonly number[],
  gc: ReadonlyArray<{ start: number; duration: number }>,
): boolean[] {
  const pauses = [...gc].sort((a, b) => a.start - b.start);
  const out: boolean[] = [];
  let j = 0;
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i]!, e = s + durations[i]!;
    while (j < pauses.length && pauses[j]!.start + pauses[j]!.duration < s) j++;
    let hit = false;
    for (let k = j; k < pauses.length && pauses[k]!.start <= e; k++) {
      if (pauses[k]!.start + pauses[k]!.duration >= s) { hit = true; break; }
    }
    out.push(hit);
  }
  return out;
}

export interface ClientTraffic {
  name: string;
  playerId: string;
  seconds: number;
  inKBps: number;
  outKBps: number;
  inbound: Record<string, TrafficCounter>;
  outbound: Record<string, TrafficCounter>;
}

export interface TypeTraffic {
  /** Mean over clients of (bytes of this type / client's connected seconds) / 1024. */
  avgKBpsPerClient: number;
  maxKBpsPerClient: number;
  msgsPerSecPerClient: number;
  avgBytesPerMsg: number;
  totalMsgs: number;
}

export interface DesyncRecord {
  tick: number;
  bot: string;
  serverHash: string;
  botHash: string;
  differingBlocks: number;
  /** First differing block in capture order (x fastest, then z, then y). a = server, b = bot. */
  first: BlockDiff;
}

export interface Report {
  label: string;
  seed: number;
  startedAt: string;
  config: Record<string, unknown>;
  durationS: number;
  passed: boolean;
  failures: string[];
  desync: {
    checkpoints: number;
    comparisons: number;
    desyncs: DesyncRecord[];
    missed: number;
    timeouts: number;
  };
  bandwidth: {
    perClientInKBps: { avg: number; max: number };
    perClientOutKBps: { avg: number; max: number };
    inboundByType: Record<string, TypeTraffic>;
    outboundByType: Record<string, TypeTraffic>;
    clients: ClientTraffic[];
  };
  tick: Percentiles & {
    rateHz: number;
    over8ms: number;
    /** Same stats over the steps no GC pause overlapped (bots share the server's heap in-process). */
    withoutGc: Percentiles;
    gc: { pauses: number; totalMs: number; maxMs: number; stepsOverlapped: number };
  };
  messages: Record<string, number>;
  chaos: Record<string, number>;
  serverStats: Record<string, number>;
  errors: string[];
}

export function trafficByType(clients: readonly ClientTraffic[], dir: "inbound" | "outbound"): Record<string, TypeTraffic> {
  const types = new Set<string>();
  for (const c of clients) for (const t of Object.keys(c[dir])) types.add(t);
  const out: Record<string, TypeTraffic> = {};
  for (const t of [...types].sort()) {
    let kbpsSum = 0, kbpsMax = 0, rateSum = 0, msgs = 0, bytes = 0;
    for (const c of clients) {
      const ctr = c[dir][t];
      if (!ctr || c.seconds <= 0) continue;
      const kbps = ctr.bytes / c.seconds / 1024;
      kbpsSum += kbps;
      kbpsMax = Math.max(kbpsMax, kbps);
      rateSum += ctr.count / c.seconds;
      msgs += ctr.count;
      bytes += ctr.bytes;
    }
    const n = Math.max(1, clients.length);
    out[t] = {
      avgKBpsPerClient: kbpsSum / n,
      maxKBpsPerClient: kbpsMax,
      msgsPerSecPerClient: rateSum / n,
      avgBytesPerMsg: msgs > 0 ? bytes / msgs : 0,
      totalMsgs: msgs,
    };
  }
  return out;
}

const f = (n: number, d = 2) => n.toFixed(d);

export function renderMarkdown(r: Report): string {
  const L: string[] = [];
  L.push(`# Integration report: ${r.label}`, "");
  L.push(`- Result: **${r.passed ? "PASS" : "FAIL"}**`);
  L.push(`- Seed: \`${r.seed}\` (rerun with \`SEED=${r.seed}\`)`);
  L.push(`- Started: ${r.startedAt}, duration ${f(r.durationS, 1)} s`);
  L.push(`- Config: \`${JSON.stringify(r.config)}\``);
  if (r.failures.length) {
    L.push("", "## Failures", "");
    for (const x of r.failures) L.push(`- ${x}`);
  }
  L.push("", "## Desync check", "");
  L.push(`| checkpoints | bot comparisons | desyncs | missed | timeouts |`, `|---|---|---|---|---|`);
  L.push(`| ${r.desync.checkpoints} | ${r.desync.comparisons} | ${r.desync.desyncs.length} | ${r.desync.missed} | ${r.desync.timeouts} |`);
  for (const d of r.desync.desyncs.slice(0, 20)) {
    const p = d.first.pos;
    L.push(`- tick ${d.tick}, ${d.bot}: ${d.differingBlocks} blocks differ; first at (${p.join(",")}) server ${d.first.a.type}/${d.first.a.stage} vs bot ${d.first.b.type}/${d.first.b.stage} (type/stage)`);
  }
  L.push("", "## Bandwidth per client (KB/s, KB = 1024 B)", "");
  L.push(`- Inbound (server → client): avg **${f(r.bandwidth.perClientInKBps.avg)}**, max ${f(r.bandwidth.perClientInKBps.max)}`);
  L.push(`- Outbound (client → server): avg ${f(r.bandwidth.perClientOutKBps.avg)}, max ${f(r.bandwidth.perClientOutKBps.max)}`);
  for (const [title, by] of [["Inbound by type", r.bandwidth.inboundByType], ["Outbound by type", r.bandwidth.outboundByType]] as const) {
    L.push("", `### ${title}`, "", "| type | avg KB/s | max KB/s | msgs/s | avg bytes/msg | total msgs |", "|---|---|---|---|---|---|");
    for (const [t, v] of Object.entries(by)) {
      L.push(`| ${t} | ${f(v.avgKBpsPerClient, 3)} | ${f(v.maxKBpsPerClient, 3)} | ${f(v.msgsPerSecPerClient)} | ${f(v.avgBytesPerMsg, 1)} | ${v.totalMsgs} |`);
    }
  }
  L.push("", "## Server tick time (Match.step, ms)", "");
  L.push("| ticks | rate Hz | mean | p50 | p95 | p99 | max | > 8 ms |", "|---|---|---|---|---|---|---|---|");
  const t = r.tick;
  L.push(`| ${t.count} | ${f(t.rateHz, 1)} | ${f(t.mean, 3)} | ${f(t.p50, 3)} | ${f(t.p95, 3)} | ${f(t.p99, 3)} | ${f(t.max, 3)} | ${t.over8ms} |`);
  const g = t.withoutGc;
  L.push(`| ${g.count} (no GC overlap) | | ${f(g.mean, 3)} | ${f(g.p50, 3)} | ${f(g.p95, 3)} | ${f(g.p99, 3)} | ${f(g.max, 3)} | |`);
  L.push("", `GC (whole process, bots included): ${t.gc.pauses} pauses, ${f(t.gc.totalMs, 1)} ms total, max ${f(t.gc.maxMs, 2)} ms; ${t.gc.stepsOverlapped} steps overlapped a pause.`);
  L.push("", "## Messages received (all clients)", "", "| type | count |", "|---|---|");
  for (const [k, v] of Object.entries(r.messages)) L.push(`| ${k} | ${v} |`);
  L.push("", "## Block chaos (test-injected on the server world)", "", "| action | count |", "|---|---|");
  for (const [k, v] of Object.entries(r.chaos)) L.push(`| ${k} | ${v} |`);
  L.push("", "## Server Match.stats", "", "| stat | count |", "|---|---|");
  for (const [k, v] of Object.entries(r.serverStats)) L.push(`| ${k} | ${v} |`);
  if (r.errors.length) {
    L.push("", "## Errors", "");
    for (const e of r.errors.slice(0, 50)) L.push(`- ${e}`);
  }
  L.push("");
  return L.join("\n");
}

export const REPORTS_DIR = fileURLToPath(new URL("../reports/", import.meta.url));

/** Writes `<name>.json` and `<name>.md`; returns their paths. */
export function writeReport(name: string, r: Report): { json: string; md: string } {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const json = `${REPORTS_DIR}${name}.json`;
  const md = `${REPORTS_DIR}${name}.md`;
  writeFileSync(json, JSON.stringify(r, null, 2));
  writeFileSync(md, renderMarkdown(r));
  return { json, md };
}
