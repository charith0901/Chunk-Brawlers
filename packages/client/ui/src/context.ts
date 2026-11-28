/** Shared state + environment handed to every screen. The facade (ui.ts) keeps `state` up to date. */
import type { ServerMsg, ServerMsgOf } from "@cb/shared";

export interface JoinRequest {
  name: string;
  /** Absent = create a new room. */
  roomCode?: string;
}

export interface UICallbacks {
  onJoin(req: JoinRequest): void;
  onReady(ready: boolean): void;
  onVote(modeId: string): void;
}

/** A Screen is one full-screen layer. mount → update* → unmount, and may be mounted again later. */
export interface Screen {
  mount(root: HTMLElement): void;
  update(msg: ServerMsg): void;
  unmount(): void;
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
}

export function initialState(): UIState {
  return { voteTally: {}, modeHud: {}, myKnockback: 0, names: new Map() };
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
}

export function createContext(callbacks: UICallbacks, env: UIEnv, state: UIState = initialState()): UIContext {
  return {
    state,
    callbacks,
    env,
    name: (id) => state.names.get(id) ?? id,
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
