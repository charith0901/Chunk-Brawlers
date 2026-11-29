/**
 * @cb/modes: the round manager (MatchFlow) and the minigames.
 * OWNER: Modes agent. See docs/briefs/modes.md.
 *
 *   const flow = new MatchFlow({ host, seed, clock: () => Date.now(), lobbyIsland });
 *   flow.start(); flow.vote(pid, modeId); flow.playerFell(pid, byId);
 *   flow.tick(TICK_MS); for (const o of flow.drain()) ...   // broadcast msg / rebroadcast lobby
 */
export { MatchFlow, DEFAULT_COUNTDOWN_MS, DEFAULT_MATCH_END_MS, HOST_PICK_TIMEOUT_MS, MAX_TIME_SCALE, MIN_TIME_SCALE } from "./MatchFlow.js";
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
export { HotPotato, POTATO_DEFAULTS, POTATO_ID, createHotPotato, hotPotato, type HotPotatoOptions, type PotatoState } from "./modes/hotPotato.js";
export {
  BridgeRush,
  BRIDGE_DEFAULTS,
  BRIDGE_ID,
  BRIDGE_TEAM_COLORS,
  BRIDGE_TEAM_NAMES,
  bridgeRush,
  createBridgeRush,
  type BridgeRushOptions,
} from "./modes/bridgeRush.js";
export { BuilderPanic, BUILDER_DEFAULTS, BUILDER_ID, builderPanic, createBuilderPanic, type BuilderPanicOptions } from "./modes/builderPanic.js";
export { makeHillIsland, HILL_ISLAND_ID } from "./islands/hill.js";
export { makeEmberFlatsIsland, EMBER_ISLAND_ID } from "./islands/emberFlats.js";
export { makeLayerCakeIsland, CAKE_ISLAND_ID, DIG_GOAL } from "./islands/layerCake.js";
export { makePotatoPitIsland, POTATO_ISLAND_ID } from "./islands/potatoPit.js";
export { makeLongBridgeIsland, BRIDGE_ISLAND_ID, BRIDGE_FLAGS } from "./islands/longBridge.js";
export { makeMagmaShelfIsland, MAGMA_ISLAND_ID } from "./islands/magmaShelf.js";
export { validateIsland } from "./islands/validate.js";
export {
  isScalableMode,
  isTieredMode,
  type FlowOutput,
  type MatchFlowConfig,
  type MatchFlowOptions,
  type MatchHost,
  type ModeConfig,
  type ScalableGameMode,
  type TieredGameMode,
} from "./types.js";
export { FakeMatchHost, FakeModeContext, FakePowers, makePlayer, type FakeBlast, type FakeOptions, type FakePowerCall } from "./testing.js";
