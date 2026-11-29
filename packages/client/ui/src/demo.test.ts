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
    expect(seen).toEqual([
      "join", "lobby", "lobby", "vote", "hud", "hud", "hud", "hud", "hud", "hud", "hud", "results", "matchEnd", "join",
    ]);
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
    expect(root.querySelector("[data-cb=status]")!.textContent).toMatch(/Ring/);
    demo.stop();
  });

  it("cycles the seven Phase 4 mode HUD shapes", () => {
    const root = document.createElement("div");
    const demo = runDemo(root, { autoAdvance: false, ui: { storage: null } });
    while (demo.ui.screen !== "hud") demo.next();
    const q = (sel: string) => root.querySelector<HTMLElement>(sel)!;
    const seen: string[] = [];
    for (let k = 0; k < 7; k++) {
      vi.advanceTimersByTime(1_500);
      seen.push(demo.ui.state.round!.modeId);
      const board = q("[data-cb=scoreboard]");
      const step = demo.stepNames[demo.step]!;
      expect(step).toContain(demo.ui.state.round!.modeId);
      expect(q("[data-cb=status]").hidden).toBe(false);
      if (k === 1) {
        expect(board.hidden).toBe(false);
        expect(q("[data-cb=score-target]").textContent).toBe("to 30");
      }
      if (k === 2) expect(board.querySelector("[data-player=p1].cb-me")).not.toBeNull();
      if (k === 3) {
        vi.advanceTimersByTime(300);
        const hazard = q("[data-cb=hazard]");
        expect(hazard.hidden).toBe(false);
        expect(hazard.textContent).toContain("incoming!");
      }
      if (k === 4) {
        expect(q("[data-cb=fuse]").hidden).toBe(false);
        expect(q("[data-cb=highlight]").textContent).toContain("Toast has the potato!");
      }
      if (k === 5) {
        expect(board.hidden).toBe(true);
        expect(q("[data-cb=teamboard]").hidden).toBe(false);
        expect(q("[data-cb=my-team]").textContent).toBe("YOU: Blue");
      }
      if (k === 6) {
        expect(q("[data-cb=inventory]").hidden).toBe(false);
        expect(q("[data-cb=inventory-count]").textContent).toMatch(/^\d+$/);
      }
      if (k < 4 || k === 6) expect(q("[data-cb=fuse]").hidden).toBe(true);
      if (k !== 5) expect(q("[data-cb=teamboard]").hidden).toBe(true);
      if (k !== 6) expect(q("[data-cb=inventory]").hidden).toBe(true);
      demo.next();
    }
    expect(seen).toEqual([
      "last-block-standing", "king-of-the-hill", "dig-down", "meteor-shower", "hot-potato", "bridge-rush", "builder-panic",
    ]);
    expect(demo.ui.screen).toBe("results");
    demo.stop();
    expect(vi.getTimerCount()).toBe(0);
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
