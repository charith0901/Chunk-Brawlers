// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runDemo } from "./demo.js";
import type { ScreenName } from "./ui.js";

describe("runDemo", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.replaceChildren();
  });
  afterEach(() => vi.useRealTimers());

  it("auto-cycles through every screen and loops", () => {
    const root = document.createElement("div");
    document.body.append(root);
    const demo = runDemo(root, { stepMs: 1000, ui: { storage: null } });
    const seen: ScreenName[] = [demo.ui.screen];
    for (let i = 0; i < demo.stepNames.length; i++) {
      vi.advanceTimersByTime(1000);
      seen.push(demo.ui.screen);
    }
    expect(seen).toEqual(["join", "lobby", "lobby", "vote", "hud", "results", "matchEnd", "join"]);
    demo.stop();
    expect(root.children).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("streams HUD data during the round step", () => {
    const root = document.createElement("div");
    const demo = runDemo(root, { autoAdvance: false, ui: { storage: null } });
    while (demo.ui.screen !== "hud") demo.next();
    vi.advanceTimersByTime(2_000);
    expect(root.querySelector("[data-cb=knockback]")!.textContent).toMatch(/^\d+%$/);
    expect(root.querySelector("[data-cb=killfeed]")!.children.length).toBeGreaterThan(0);
    expect(root.querySelector("[data-cb=modehud]")!.children.length).toBe(1);
    demo.stop();
  });

  it("echoes interactions like a fake server", () => {
    const root = document.createElement("div");
    const demo = runDemo(root, { autoAdvance: false, ui: { storage: null } });
    const name = root.querySelector<HTMLInputElement>("[data-cb=name]")!;
    name.value = "Me";
    name.dispatchEvent(new Event("input"));
    root.querySelector<HTMLButtonElement>("[data-cb=create]")!.click();
    expect(demo.ui.screen).toBe("lobby");

    const ready = root.querySelector<HTMLButtonElement>("[data-cb=ready]")!;
    ready.click();
    expect(ready.getAttribute("aria-pressed")).toBe("true");

    demo.next();
    demo.next();
    expect(demo.ui.screen).toBe("vote");
    root.querySelector<HTMLElement>("[data-mode=dig-down]")!.click();
    expect(root.querySelector("[data-mode=dig-down] [data-cb=votes]")!.textContent).toBe("1 vote");
    demo.stop();
  });
});
