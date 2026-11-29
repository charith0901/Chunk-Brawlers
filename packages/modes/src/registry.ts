/**
 * The minigame registry. Adding a minigame: write `src/modes/<name>.ts` exporting a
 * `GameModeFactory`, then add it to MODE_FACTORIES below. Nothing else changes: the id,
 * name and description come from the mode itself, and MatchFlow offers it in votes.
 */
import type { GameMode, GameModeFactory, ModeInfo } from "@cb/shared";
import { digDown } from "./modes/digDown.js";
import { kingOfTheHill } from "./modes/kingOfTheHill.js";
import { lastBlockStanding } from "./modes/lastBlockStanding.js";
import { meteorShower } from "./modes/meteorShower.js";

// Order only affects which modes a given seed offers. Keep it: packages/server's matchLoop test
// (seed 5) votes for the first option and expects Last Block Standing's fall-eliminates rules
// (see docs/requests/2026-11-29-modes-to-netcode-pin-test-registry.md).
const MODE_FACTORIES: readonly GameModeFactory[] = [
  meteorShower,
  lastBlockStanding,
  kingOfTheHill,
  digDown,
];

/** Build an id → factory map, checking ids are unique. */
export function buildRegistry(factories: readonly GameModeFactory[]): Record<string, GameModeFactory> {
  const out: Record<string, GameModeFactory> = {};
  for (const f of factories) {
    const id = f().id;
    if (out[id]) throw new Error(`@cb/modes: duplicate mode id "${id}"`);
    out[id] = f;
  }
  return out;
}

export const MODE_REGISTRY: Readonly<Record<string, GameModeFactory>> = Object.freeze(buildRegistry(MODE_FACTORIES));

/** Display info for the vote screen and roundStart.modeName. */
export function modeInfo(mode: Pick<GameMode, "id" | "name" | "description">): ModeInfo {
  return { id: mode.id, name: mode.name, description: mode.description };
}
