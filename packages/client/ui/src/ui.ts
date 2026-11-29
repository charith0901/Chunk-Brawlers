/**
 * createUI(root, callbacks): the one entry point client-app uses.
 * Feed every ServerMsg into handleServerMsg(); the facade updates shared state, picks the screen
 * from the message / lobby phase, and forwards the message to the active screen.
 */
import type { MatchPhase, ServerMsg } from "@cb/shared";
import {
  createContext, defaultCopy, defaultStorage,
  type Screen, type UICallbacks, type UIContext, type UIEnv, type UIState,
} from "./context.js";
import { h } from "./dom.js";
import { knockoutText } from "./format.js";
import { HudScreen } from "./screens/hud.js";
import { JoinScreen } from "./screens/join.js";
import { LobbyScreen } from "./screens/lobby.js";
import { MatchEndScreen, ResultsScreen } from "./screens/results.js";
import { SettingsPanel, type SettingsTab } from "./screens/settingsPanel.js";
import { VoteScreen } from "./screens/vote.js";
import { cloneSettings, loadSettings, type UserSettings } from "./settings.js";
import { injectStyles } from "./styles.js";

export type ScreenName = "join" | "lobby" | "vote" | "hud" | "results" | "matchEnd";

export const ANNOUNCE_MS = 2_500;
export const ANNOUNCE_MAX = 3;
export const ERROR_MS = 5_000;

export type JoinErrorKind = "full" | "locked" | "notFound" | "unreachable";

/** Friendly join-failure text (U-7). `code` = the room code the player tried, if any. */
export function joinErrorText(kind: JoinErrorKind, code?: string): string {
  const room = code ? `Room ${code}` : "That room";
  switch (kind) {
    case "full": return `${room} is full. Try again in a bit, or create your own room.`;
    case "locked": return `${room} is locked. Ask the host to unlock it.`;
    case "notFound": return code ? `Couldn't find room ${code}. Check the code and try again.` : "Couldn't find that room. Check the code and try again.";
    case "unreachable": return "Can't reach the game server. Check your connection and try again.";
  }
}

/** Server announce text that means we were removed from the room. */
export const KICKED_RE = /^you were kicked/i;

export interface UIOptions extends Partial<UIEnv> {
  /** Rewrite the address bar to `?room=CODE` after `welcome`, so the URL itself is the invite. Default true. */
  syncUrl?: boolean;
  /**
   * Force the touch layout on/off. Default: follow the document root's `cb-touch` class
   * (client-app sets it on touch devices), re-checked whenever that class changes.
   */
  touch?: boolean;
  /** Random source for the default skin colour (tests). Default Math.random. */
  random?: () => number;
}

/** Class client-app puts on <html> for touch devices. */
export const TOUCH_ROOT_CLASS = "cb-touch";
/** Class the UI container gets while the touch layout is active (styles.ts keys off it). */
export const TOUCH_LAYOUT_CLASS = "cb-layout-touch";

export interface UI {
  /** Feed every message from the server here. */
  handleServerMsg(msg: ServerMsg): void;
  /** Force a screen (demo / disconnect handling). */
  showScreen(name: ScreenName): void;
  /** Show an error. On the join screen it appears under the form and re-enables the buttons. */
  showError(text: string): void;
  /** Local big-text announcement (same style as server `announce` events). */
  announce(text: string): void;
  /** U-7: back to the join screen with a friendly join-failure message. */
  showJoinError(kind: JoinErrorKind, code?: string): void;
  /** U-7: open the settings panel (the gear does this too). */
  openSettings(tab?: SettingsTab): void;
  closeSettings(): void;
  /** U-7: saved profile + graphics (a copy). Read `skin` when joining and `graphics` at startup. */
  readonly settings: UserSettings;
  readonly screen: ScreenName;
  /** "touch" while the touch layout is active (keeps the HUD out of the touch-control zones). */
  readonly layout: "touch" | "pointer";
  readonly state: Readonly<UIState>;
  /** Remove all DOM and timers. */
  destroy(): void;
}

function phaseScreen(phase: MatchPhase, state: UIState): ScreenName | undefined {
  switch (phase) {
    case "lobby": return "lobby";
    case "voting": return "vote";
    case "countdown":
    case "round": return "hud";
    case "results": return state.roundEnd ? "results" : undefined;
    case "matchEnd": return state.matchEnd ? "matchEnd" : undefined;
  }
}

/** Updates state for one message and returns the screen it implies (if any). */
function reduce(state: UIState, msg: ServerMsg): ScreenName | undefined {
  switch (msg.t) {
    case "welcome":
      state.playerId = msg.playerId;
      state.roomCode = msg.roomCode;
      return "lobby";
    case "lobby": {
      const wasMatchEnd = state.lobby?.phase === "matchEnd";
      state.lobby = msg;
      for (const p of msg.players) state.names.set(p.id, p.name);
      if (msg.phase === "lobby" && (wasMatchEnd || msg.round === 0)) {
        state.roundEnd = undefined;
        state.matchEnd = undefined;
      }
      return phaseScreen(msg.phase, state);
    }
    case "voteOptions":
      state.voteOptions = msg;
      state.voteTally = {};
      state.myVote = undefined;
      return "vote";
    case "voteTally":
      state.voteTally = { ...msg.votes };
      return undefined;
    case "roundStart":
      state.round = msg;
      state.modeHud = {};
      state.myKnockback = 0;
      state.roundEnd = undefined;
      return "hud";
    case "modeHud":
      state.modeHud = msg.data;
      return undefined;
    case "snapshot": {
      for (const p of msg.players) {
        if (!state.names.has(p.id)) state.names.set(p.id, p.name);
        if (p.id === state.playerId) state.myKnockback = p.knockback;
      }
      return undefined;
    }
    case "roundEnd":
      state.roundEnd = msg;
      return "results";
    case "matchEnd":
      state.matchEnd = msg;
      return "matchEnd";
    default:
      return undefined;
  }
}

export function createUI(root: HTMLElement, callbacks: Partial<UICallbacks> = {}, options: UIOptions = {}): UI {
  injectStyles(root.ownerDocument);

  const env: UIEnv = {
    now: options.now ?? (() => Date.now()),
    href: options.href ?? (() => (typeof location !== "undefined" ? location.href : "http://localhost/")),
    storage: options.storage !== undefined ? options.storage : defaultStorage(),
    copy: options.copy ?? defaultCopy,
  };
  const cbs: UICallbacks = {
    onJoin: callbacks.onJoin ?? (() => {}),
    onReady: callbacks.onReady ?? (() => {}),
    onVote: callbacks.onVote ?? (() => {}),
    onRoomSettings: callbacks.onRoomSettings ?? (() => {}),
    onKick: callbacks.onKick ?? (() => {}),
    onStart: callbacks.onStart ?? (() => {}),
    onProfile: callbacks.onProfile ?? (() => {}),
    onGraphics: callbacks.onGraphics ?? (() => {}),
  };
  const docRoot = root.ownerDocument.documentElement;
  const touchDevice = options.touch ?? (docRoot.classList.contains(TOUCH_ROOT_CLASS) || coarsePointer());
  const settings = loadSettings(env.storage, touchDevice, options.random);
  const ctx: UIContext = createContext(cbs, env, undefined, settings);
  ctx.persist(); // writes defaults / the migrated cb.name once, so the random colour sticks
  const syncUrl = options.syncUrl ?? true;

  const container = h("div", { class: "cb-ui", attrs: { "data-cb": "ui" } });
  const screenLayer = h("div", { attrs: { "data-cb": "screens" } });
  const announcer = h("div", { class: "cb-announcer", attrs: { "data-cb": "announcer", "aria-live": "polite" } });
  container.append(screenLayer, announcer);
  root.append(container);

  const join = new JoinScreen(ctx);
  const screens: Record<ScreenName, Screen> = {
    join,
    lobby: new LobbyScreen(ctx),
    vote: new VoteScreen(ctx),
    hud: new HudScreen(ctx),
    results: new ResultsScreen(ctx),
    matchEnd: new MatchEndScreen(ctx),
  };

  let current: ScreenName = "join";
  const panel = new SettingsPanel(ctx, container, (name) => join.setName(name));
  function applyLayout(): void {
    const touch = options.touch ?? docRoot.classList.contains(TOUCH_ROOT_CLASS);
    const changed = touch !== ctx.state.touch;
    ctx.state.touch = touch;
    container.classList.toggle(TOUCH_LAYOUT_CLASS, touch);
    container.setAttribute("data-layout", touch ? "touch" : "pointer");
    if (changed) screens[current].layoutChanged?.();
  }
  applyLayout();
  let observer: MutationObserver | undefined;
  if (options.touch === undefined && typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => applyLayout());
    observer.observe(docRoot, { attributes: true, attributeFilter: ["class"] });
  }

  screens.join.mount(screenLayer);
  const timeouts = new Set<ReturnType<typeof setTimeout>>();
  let destroyed = false;

  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timeouts.delete(id);
      fn();
    }, ms);
    timeouts.add(id);
  };

  /** Forget the room session (kicked / disconnected), keeping the room code for the join form. */
  function resetSession(): void {
    const s = ctx.state;
    s.playerId = undefined;
    s.lobby = undefined;
    s.voteOptions = undefined;
    s.voteTally = {};
    s.myVote = undefined;
    s.round = undefined;
    s.modeHud = {};
    s.myKnockback = 0;
    s.roundEnd = undefined;
    s.matchEnd = undefined;
  }

  function showJoin(error?: string): void {
    if (destroyed) return;
    resetSession();
    show("join");
    if (error !== undefined) join.showError(error);
  }

  function show(name: ScreenName): void {
    if (destroyed || name === current) return;
    screens[current].unmount();
    current = name;
    screens[name].mount(screenLayer);
  }

  function announce(text: string): void {
    if (destroyed) return;
    const el = h("div", { class: "cb-announce", text });
    announcer.append(el);
    while (announcer.childElementCount > ANNOUNCE_MAX) announcer.firstElementChild?.remove();
    later(() => el.remove(), ANNOUNCE_MS);
  }

  function syncAddressBar(code: string): void {
    if (!syncUrl || typeof history === "undefined" || typeof location === "undefined") return;
    try {
      const url = new URL(location.href);
      if (url.searchParams.get("room") === code) return;
      url.searchParams.set("room", code);
      history.replaceState(history.state, "", url.toString());
    } catch {
      /* about:blank, sandboxed iframes, etc. */
    }
  }

  return {
    handleServerMsg(msg: ServerMsg): void {
      if (destroyed) return;
      const target = reduce(ctx.state, msg);
      if (msg.t === "welcome") syncAddressBar(msg.roomCode);
      if (msg.t === "event") {
        const ev = msg.event;
        if (ev.kind === "announce" && KICKED_RE.test(ev.text)) {
          showJoin(ev.text);
          return;
        } else if (ev.kind === "announce") announce(ev.text);
        else if (ev.kind === "knockout" && ev.victimId === ctx.state.playerId && current !== "hud") {
          announce(knockoutText(ev, ctx.name));
        }
      }
      // Stay on the join screen until the server has welcomed us.
      if (target && (current !== "join" || ctx.state.playerId !== undefined)) show(target);
      screens[current].update(msg);
    },
    showScreen(name: ScreenName): void {
      if (name === "join") showJoin();
      else show(name);
    },
    showJoinError(kind: JoinErrorKind, code?: string): void {
      showJoin(joinErrorText(kind, code));
    },
    openSettings(tab?: SettingsTab): void {
      if (!destroyed) panel.open(tab);
    },
    closeSettings(): void {
      panel.close();
    },
    get settings() {
      return cloneSettings(ctx.settings);
    },
    showError(text: string): void {
      if (destroyed) return;
      if (current === "join") {
        join.showError(text);
        return;
      }
      const el = h("div", { class: "cb-toast-error", text, attrs: { role: "alert" } });
      container.append(el);
      later(() => el.remove(), ERROR_MS);
    },
    announce,
    get screen() {
      return current;
    },
    get state() {
      return ctx.state;
    },
    get layout() {
      return ctx.state.touch ? "touch" : "pointer";
    },
    destroy(): void {
      if (destroyed) return;
      observer?.disconnect();
      panel.destroy();
      screens[current].unmount();
      for (const id of timeouts) clearTimeout(id);
      timeouts.clear();
      container.remove();
      destroyed = true;
    },
  };
}

function coarsePointer(): boolean {
  try {
    return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}
