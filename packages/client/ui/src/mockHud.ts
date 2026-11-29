/**
 * Mock `ModeHudData` payloads, one shape per Phase 4 mode. Used by runDemo (so the HUD can be eyeballed
 * in a browser) and by the HUD tests. `frame` is a counter that makes the numbers move.
 * Player ids match fakeLobby(): p0 Toast, p1 Blocky (the demo's "me"), p2 Crumbs, p3 Pebble, p4 Glassjaw, p5 Kaboom.
 */
import type { ModeHudData } from "@cb/shared";

export type MockHudMode = "last-block-standing" | "king-of-the-hill" | "dig-down" | "meteor-shower";
export const MOCK_HUD_MODES: readonly MockHudMode[] = ["last-block-standing", "king-of-the-hill", "dig-down", "meteor-shower"];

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

export const MOCK_HUD: Record<MockHudMode, (frame: number) => ModeHudData> = {
  "last-block-standing": lbsHud,
  "king-of-the-hill": kothHud,
  "dig-down": digDownHud,
  "meteor-shower": meteorHud,
};
