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
export { isTieredMode, type FlowOutput, type MatchFlowOptions, type MatchHost, type TieredGameMode } from "./types.js";
export { FakeMatchHost, FakeModeContext, makePlayer } from "./testing.js";
