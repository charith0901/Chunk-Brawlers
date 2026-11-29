/**
 * @cb/modes: the round manager (MatchFlow) and the minigames.
 * OWNER: Modes agent. See docs/briefs/modes.md.
 *
 *   const flow = new MatchFlow({ host, seed, clock: () => Date.now(), lobbyIsland });
 *   flow.start(); flow.vote(pid, modeId); flow.playerFell(pid, byId);
 *   flow.tick(TICK_MS); for (const o of flow.drain()) ...   // broadcast msg / rebroadcast lobby
 */
export { MatchFlow, DEFAULT_COUNTDOWN_MS, DEFAULT_MATCH_END_MS } from "./MatchFlow.js";
export { MODE_REGISTRY, buildRegistry, modeInfo } from "./registry.js";
export {
  LastBlockStanding,
  LBS_DEFAULTS,
  LBS_ID,
  createLastBlockStanding,
  lastBlockStanding,
  type LastBlockStandingOptions,
} from "./modes/lastBlockStanding.js";
export {
  KingOfTheHill,
  KOTH_DEFAULTS,
  KOTH_ID,
  createKingOfTheHill,
  kingOfTheHill,
  type KingOfTheHillOptions,
} from "./modes/kingOfTheHill.js";
export {
  MeteorShower,
  METEOR_DEFAULTS,
  METEOR_ID,
  createMeteorShower,
  meteorShower,
  type Meteor,
  type MeteorShowerOptions,
} from "./modes/meteorShower.js";
export { DigDown, DIG_DEFAULTS, DIG_ID, createDigDown, digDown, type DigDownOptions } from "./modes/digDown.js";
export { makeHillIsland, HILL_ISLAND_ID } from "./islands/hill.js";
export { makeEmberFlatsIsland, EMBER_ISLAND_ID } from "./islands/emberFlats.js";
export { makeLayerCakeIsland, CAKE_ISLAND_ID, DIG_GOAL } from "./islands/layerCake.js";
export { validateIsland } from "./islands/validate.js";
export { isTieredMode, type FlowOutput, type MatchFlowOptions, type MatchHost, type TieredGameMode } from "./types.js";
export { FakeMatchHost, FakeModeContext, makePlayer } from "./testing.js";
