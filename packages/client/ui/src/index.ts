/**
 * OWNER: UI agent. See docs/briefs/ui.md.
 * @cb/ui: plain-DOM overlay screens (join, lobby, vote, HUD, results, match end).
 * Importing the package is enough; CSS is injected by createUI().
 */
export { createUI, TOUCH_ROOT_CLASS, TOUCH_LAYOUT_CLASS, type UI, type UIOptions, type ScreenName } from "./ui.js";
export { runDemo, type Demo, type DemoOptions } from "./demo.js";
export type { JoinRequest, UICallbacks, UIEnv, UIState, Screen, UIContext } from "./context.js";
export { createContext, initialState } from "./context.js";
export { JoinScreen } from "./screens/join.js";
export { LobbyScreen } from "./screens/lobby.js";
export { VoteScreen } from "./screens/vote.js";
export { HudScreen, parseModeHud, type ParsedModeHud } from "./screens/hud.js";
export { ResultsScreen, MatchEndScreen } from "./screens/results.js";
export { injectStyles, STYLE_ID } from "./styles.js";
export {
  NAME_MAX, NAME_STORAGE_KEY, MODE_INFO,
  cleanName, cleanRoomCode, roomCodeFromUrl, inviteLink,
  formatClock, formatScore, dangerLevel, knockbackColor, modeName, knockoutText,
} from "./format.js";
