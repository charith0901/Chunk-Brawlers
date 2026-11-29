/**
 * OWNER: QA agent. See docs/briefs/qa.md (Q-1…Q-3).
 * Headless bot clients, a desync checker against the in-process server world, and a metrics report.
 */
export { BotClient, waitUntil, type BotOptions, type TrafficCounter } from "./botClient.js";
export { BlockChaos, type ChaosOptions, type ChaosStats } from "./blockChaos.js";
export { qaIsland } from "./qaIsland.js";
export { startHarness, RoomProbe, type Harness, type HarnessOptions } from "./serverHarness.js";
export { Session, runSession, seedFromEnv, type SessionConfig } from "./session.js";
export { percentiles, renderMarkdown, writeReport, REPORTS_DIR, type Report } from "./metrics.js";
export { captureWorld, firstDiff, countDiffs, fnv1a, islandBox, type Box, type WorldCapture, type BlockDiff } from "./worldHash.js";
