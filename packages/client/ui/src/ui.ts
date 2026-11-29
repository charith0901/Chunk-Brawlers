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
import { VoteScreen } from "./screens/vote.js";
import { injectStyles } from "./styles.js";

export type ScreenName = "join" | "lobby" | "vote" | "hud" | "results" | "matchEnd";

export const ANNOUNCE_MS = 2_500;
export const ANNOUNCE_MAX = 3;
export const ERROR_MS = 5_000;

export interface UIOptions extends Partial<UIEnv> {
  /** Rewrite the address bar to `?room=CODE` after `welcome`, so the URL itself is the invite. Default true. */
  syncUrl?: boolean;
  /**
   * Force the touch layout on/off. Default: follow the document root's `cb-touch` class
   * (client-app sets it on touch devices), re-checked whenever that class changes.
   */
  touch?: boolean;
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
  };
  const ctx: UIContext = createContext(cbs, env);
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

  const docRoot = root.ownerDocument.documentElement;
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
        if (ev.kind === "announce") announce(ev.text);
        else if (ev.kind === "knockout" && ev.victimId === ctx.state.playerId && current !== "hud") {
          announce(knockoutText(ev, ctx.name));
        }
      }
      // Stay on the join screen until the server has welcomed us.
      if (target && (current !== "join" || ctx.state.playerId !== undefined)) show(target);
      screens[current].update(msg);
    },
    showScreen: show,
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
      screens[current].unmount();
      for (const id of timeouts) clearTimeout(id);
      timeouts.clear();
      container.remove();
      destroyed = true;
    },
  };
}
