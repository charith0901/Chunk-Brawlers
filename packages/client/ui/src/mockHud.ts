/**
 * Mock `ModeHudData` payloads, one shape per Phase 4 mode. Used by runDemo (so the HUD can be eyeballed
 * in a browser) and by the HUD tests. `frame` is a counter that makes the numbers move.
 * Player ids match fakeLobby(): p0 Toast, p1 Blocky (the demo's "me"), p2 Crumbs, p3 Pebble, p4 Glassjaw, p5 Kaboom.
 */
import type { ModeHudData } from "@cb/shared";

export type MockHudMode =
  | "last-block-standing" | "king-of-the-hill" | "dig-down" | "meteor-shower"
  | "hot-potato" | "bridge-rush" | "builder-panic";
export const MOCK_HUD_MODES: readonly MockHudMode[] = [
  "last-block-standing", "king-of-the-hill", "dig-down", "meteor-shower",
  "hot-potato", "bridge-rush", "builder-panic",
];

/** LBS: shrinking ring (renderer) + a countdown / "Ring closing!" status, plus legacy raw keys that must stay hidden. */
export function lbsHud(frame: number): ModeHudData {
  const delayLeft = Math.max(0, 10 - Math.floor(frame / 20));
  return {
    visuals: { ring: { center: [0, 8, 0], radius: Math.max(4, 20 - frame * 0.05) } },
    status: delayLeft > 0 ? `Ring closes in ${delayLeft}s` : "Ring closing!",
    ringDelayMs: 30_000,
    ringEndMs: 80_000,
  };
}

/** KotH: hill-time scores to a target, the current king highlighted, "Contested!" now and then. */
export function kothHud(frame: number): ModeHudData {
  const king = Math.floor(frame / 60) % 2 === 0 ? "p0" : "p1";
  const t = frame / 20;
  const contested = frame % 60 > 45;
  return {
    visuals: { zone: { center: [0, 12, 0], radius: 3, ownerId: contested ? undefined : king, contested } },
    scores: {
      p0: Math.min(30, Math.round(t * 0.6 * 10) / 10),
      p1: Math.min(30, Math.round(t * 0.45 * 10) / 10),
      p2: 3.5, p3: 1, p4: 0, p5: 0.5,
    },
    scoreLabel: "Hill time",
    scoreTarget: 30,
    highlightId: contested ? undefined : king,
    status: contested ? "Hill contested!" : "Hold the hill!",
  };
}

/** Dig Down: depth scores (you, p1, are 6th so the "+ you" row shows), a goal portal for the renderer. */
export function digDownHud(frame: number): ModeHudData {
  const d = Math.floor(frame / 10);
  return {
    visuals: { goal: { center: [0, -24, 0], radius: 2 } },
    scores: { p0: 4 + d, p2: 6 + d, p3: 3 + d, p4: 5 + d, p5: 2 + d, p1: 1 + Math.floor(d / 2) },
    scoreLabel: "Depth",
    status: "Dig down to the portal!",
  };
}

/** Meteor Shower: just a status line; the hazards themselves arrive as hazardWarning / hazardImpact events. */
export function meteorHud(frame: number): ModeHudData {
  return { status: frame % 80 < 40 ? "Meteors incoming" : "Watch the shadows!", visuals: {} };
}

/** Mock frames advance 50 ms each (the demo streams at 20 Hz). */
const FRAME_MS = 50;
/** Hot Potato fuse length in the mock. */
export const MOCK_FUSE_MS = 8_000;

/**
 * Hot Potato (batch 2): the holder is highlighted and the fuse counts down. The potato goes
 * p0 → p1 (you) → p3 → p5, one holder per fuse, so the "you" variant and the urgent state both show.
 */
export function hotPotatoHud(frame: number): ModeHudData {
  const holders = ["p0", "p1", "p3", "p5"];
  const t = frame * FRAME_MS;
  const holder = holders[Math.floor(t / MOCK_FUSE_MS) % holders.length]!;
  return {
    highlightId: holder,
    highlightLabel: "has the potato!",
    fuseMs: MOCK_FUSE_MS - (t % MOCK_FUSE_MS),
    status: "Pass the TNT!",
    visuals: {},
  };
}

/** Bridge Rush (batch 2): two teams (you, p1, are Blue), team scores to 3, a flag carrier. */
export function bridgeRushHud(frame: number): ModeHudData {
  const carrying = frame % 160 < 100;
  return {
    visuals: {
      teams: {
        names: ["Red", "Blue"],
        colors: [0xff5a5f, 0x4cc9f0],
        byPlayer: { p0: 0, p2: 0, p4: 0, p1: 1, p3: 1, p5: 1 },
      },
      flags: [
        { team: 0, pos: [0, 8, -30], home: [0, 8, -30] },
        { team: 1, pos: [0, 8, 30], home: [0, 8, 30], carrierId: carrying ? "p2" : undefined },
      ],
    },
    teamScores: [Math.min(3, Math.floor(frame / 160)), Math.min(3, Math.floor(frame / 240))],
    scoreTarget: 3,
    highlightId: carrying ? "p2" : undefined,
    highlightLabel: "has the flag!",
    status: carrying ? "Stop the flag carrier!" : "Grab the enemy flag!",
  };
}

/** Builder Panic (batch 2): your block count drops as you build and runs dry at 0; the lava rises. */
export function builderPanicHud(frame: number): ModeHudData {
  const mine = Math.max(0, 12 - Math.floor(frame / 12));
  return {
    visuals: { hazardLevel: { y: -4 + frame * 0.02, kind: "lava" } },
    inventory: { p0: 9, p1: mine, p2: 4, p3: 0, p4: 7, p5: 11 },
    status: mine > 0 ? "Lava rising! Build up!" : "Out of blocks: hold on!",
  };
}

export const MOCK_HUD: Record<MockHudMode, (frame: number) => ModeHudData> = {
  "last-block-standing": lbsHud,
  "king-of-the-hill": kothHud,
  "dig-down": digDownHud,
  "meteor-shower": meteorHud,
  "hot-potato": hotPotatoHud,
  "bridge-rush": bridgeRushHud,
  "builder-panic": builderPanicHud,
};
