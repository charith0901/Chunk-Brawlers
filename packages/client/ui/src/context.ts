/** Shared state + environment handed to every screen. The facade (ui.ts) keeps `state` up to date. */
import type { RoomSettings, ServerMsg, ServerMsgOf } from "@cb/shared";
import { modeDescription, modeName } from "./format.js";
import { defaultSettings, saveSettings, type GraphicsSettings, type UserSettings } from "./settings.js";

export interface JoinRequest {
  name: string;
  /** Absent = create a new room. */
  roomCode?: string;
}

export interface UICallbacks {
  onJoin(req: JoinRequest): void;
  onReady(ready: boolean): void;
  onVote(modeId: string): void;
  /** U-7, host only: a room-settings change (only the changed field(s)). Send as `roomSettings`. */
  onRoomSettings(partial: Partial<RoomSettings>): void;
  /** U-7, host only: kick a player (after the inline confirm). Send as `kick`. */
  onKick(playerId: string): void;
  /** U-7, host only, when settings.hostCanStart: start now. Send as `start`. */
  onStart(): void;
  /** U-7: profile saved in the settings panel. skin is shared/skins.ts format. Send as `profile`. */
  onProfile(profile: { name: string; skin: string }): void;
  /** U-7: graphics settings changed (fires on every change, and is already persisted). */
  onGraphics(graphics: GraphicsSettings): void;
}

/** A Screen is one full-screen layer. mount → update* → unmount, and may be mounted again later. */
export interface Screen {
  mount(root: HTMLElement): void;
  update(msg: ServerMsg): void;
  unmount(): void;
  /** Optional: `state.touch` flipped while mounted (U-5 touch layout). */
  layoutChanged?(): void;
}

export interface UIState {
  playerId?: string;
  roomCode?: string;
  lobby?: ServerMsgOf<"lobby">;
  voteOptions?: ServerMsgOf<"voteOptions">;
  voteTally: Record<string, number>;
  myVote?: string;
  round?: ServerMsgOf<"roundStart">;
  modeHud: Record<string, unknown>;
  myKnockback: number;
  roundEnd?: ServerMsgOf<"roundEnd">;
  matchEnd?: ServerMsgOf<"matchEnd">;
  /** id → display name, from lobby and snapshot messages. */
  names: Map<string, string>;
  /** Touch layout active (document root has class `cb-touch`, or UIOptions.touch). Not server state. */
  touch: boolean;
}

export function initialState(): UIState {
  return { voteTally: {}, modeHud: {}, myKnockback: 0, names: new Map(), touch: false };
}

export interface UIEnv {
  /** Clock used for countdowns. Must be on the same base as the server's endsAt/startsAt. */
  now(): number;
  /** Page URL, used for `?room=` and invite links. */
  href(): string;
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  /** Copy text to the clipboard; resolves true on success. */
  copy(text: string): Promise<boolean>;
}

export interface UIContext {
  state: UIState;
  callbacks: UICallbacks;
  env: UIEnv;
  /** Display name for a player id (falls back to the id). */
  name(id: string): string;
  /** Mode display name: server-sent (roundStart.modeName, voteOptions.modes) first, then MODE_INFO, then the prettified id. */
  modeName(id: string): string;
  /** Mode blurb: voteOptions.modes first, then MODE_INFO, else "". */
  modeDescription(id: string): string;
  /** U-7 local settings (profile + graphics). Mutate, then call persist(). */
  settings: UserSettings;
  /** Save `settings` to storage (`cb.settings`). */
  persist(): void;
}

export function createContext(
  callbacks: UICallbacks,
  env: UIEnv,
  state: UIState = initialState(),
  settings: UserSettings = defaultSettings(state.touch),
): UIContext {
  const serverInfo = (id: string) => state.voteOptions?.modes?.find((m) => m.id === id);
  return {
    state,
    callbacks,
    env,
    name: (id) => state.names.get(id) ?? id,
    modeName(id) {
      if (state.round?.modeId === id && state.round.modeName) return state.round.modeName;
      return serverInfo(id)?.name || modeName(id);
    },
    modeDescription: (id) => serverInfo(id)?.description || modeDescription(id),
    settings,
    persist() {
      saveSettings(env.storage, this.settings);
    },
  };
}

export async function defaultCopy(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  return false;
}

export function defaultStorage(): UIEnv["storage"] {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}
