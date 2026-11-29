/** Test helpers (not exported from the package). */
import { vi } from "vitest";
import type { UIEnv } from "./context.js";
import { createUI, type UIOptions } from "./ui.js";

export function memoryStorage(init: Record<string, string> = {}): UIEnv["storage"] & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

export function setup(opts: UIOptions & { href?: () => string } = {}) {
  document.body.replaceChildren();
  const root = document.createElement("div");
  document.body.append(root);
  let clock = 1_000_000;
  const storage = opts.storage !== undefined ? opts.storage : memoryStorage();
  const copied: string[] = [];
  const callbacks = {
    onJoin: vi.fn(), onReady: vi.fn(), onVote: vi.fn(),
    onRoomSettings: vi.fn(), onKick: vi.fn(), onStart: vi.fn(), onProfile: vi.fn(), onGraphics: vi.fn(),
  };
  const ui = createUI(root, callbacks, {
    now: () => clock,
    href: () => "https://brawl.test/play?foo=1",
    storage,
    copy: async (t) => {
      copied.push(t);
      return true;
    },
    syncUrl: false,
    ...opts,
  });
  return {
    root,
    ui,
    callbacks,
    storage,
    copied,
    now: () => clock,
    advance(ms: number) {
      clock += ms;
      vi.advanceTimersByTime(ms);
    },
    $: <E extends Element = HTMLElement>(sel: string) => root.querySelector<E>(sel),
    $$: <E extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<E>(sel)],
  };
}

export function input(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export function click(el: Element | null): void {
  if (!el) throw new Error("click: element not found");
  (el as HTMLElement).click();
}
