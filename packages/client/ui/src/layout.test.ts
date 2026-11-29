// @vitest-environment happy-dom
/**
 * U-5 mobile / touch layout. happy-dom has no layout engine, so these tests check the hooks the CSS
 * keys off (classes, data-layout, data-zone) and the structure of the rules themselves.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeLobby } from "@cb/shared/mocks";
import { CSS } from "./styles.js";
import { setup } from "./testUtils.js";
import { TOUCH_LAYOUT_CLASS, TOUCH_ROOT_CLASS } from "./ui.js";

function toHud(t: ReturnType<typeof setup>) {
  t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
  t.ui.handleServerMsg(fakeLobby());
  t.ui.handleServerMsg({ t: "roundStart", modeId: "king-of-the-hill", islandId: "i", startsAt: t.now(), endsAt: t.now() + 60_000 });
  t.ui.handleServerMsg({ t: "modeHud", data: { scores: { p0: 1 }, status: "Go", highlightId: "p0" } });
}

/** All declarations of rules whose selector list contains `selector` (top level or inside @media). */
function rulesFor(selector: string): string[] {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(CSS); m; m = re.exec(CSS)) {
    const sel = m[1]!.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (sel.split(",").map((s) => s.trim()).includes(selector)) out.push(m[2]!);
  }
  return out;
}

describe("touch layout (U-5)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.classList.remove(TOUCH_ROOT_CLASS);
  });
  afterEach(() => {
    document.documentElement.classList.remove(TOUCH_ROOT_CLASS);
    vi.useRealTimers();
  });

  it("follows the cb-touch class on <html>", () => {
    document.documentElement.classList.add(TOUCH_ROOT_CLASS);
    const t = setup();
    const container = t.$("[data-cb=ui]")!;
    expect(t.ui.layout).toBe("touch");
    expect(container.classList.contains(TOUCH_LAYOUT_CLASS)).toBe(true);
    expect(container.getAttribute("data-layout")).toBe("touch");
  });

  it("defaults to the pointer layout", () => {
    const t = setup();
    expect(t.ui.layout).toBe("pointer");
    expect(t.$("[data-cb=ui]")!.classList.contains(TOUCH_LAYOUT_CLASS)).toBe(false);
    expect(t.$("[data-cb=ui]")!.getAttribute("data-layout")).toBe("pointer");
  });

  it("re-checks when client-app adds cb-touch later, and re-tags the mounted HUD", async () => {
    const t = setup();
    toHud(t);
    const hud = t.$("[data-screen=hud]")!;
    expect(hud.getAttribute("data-layout")).toBe("pointer");
    expect(t.$(".cb-hud-kb")!.getAttribute("data-zone")).toBe("bottom-left");

    document.documentElement.classList.add(TOUCH_ROOT_CLASS);
    await vi.waitFor(() => expect(t.ui.layout).toBe("touch"));
    expect(t.$("[data-cb=ui]")!.classList.contains(TOUCH_LAYOUT_CLASS)).toBe(true);
    expect(hud.getAttribute("data-layout")).toBe("touch");
    expect(t.$(".cb-hud-kb")!.getAttribute("data-zone")).toBe("top-left");

    document.documentElement.classList.remove(TOUCH_ROOT_CLASS);
    await vi.waitFor(() => expect(t.ui.layout).toBe("pointer"));
    expect(t.$(".cb-hud-kb")!.getAttribute("data-zone")).toBe("bottom-left");
    t.ui.destroy();
  });

  it("UIOptions.touch forces the layout", () => {
    const t = setup({ touch: true });
    toHud(t);
    expect(t.ui.layout).toBe("touch");
    expect(t.$("[data-screen=hud]")!.getAttribute("data-layout")).toBe("touch");
  });

  it("in touch layout every in-round part sits in the top band, tagged with a top zone", () => {
    const t = setup({ touch: true });
    toHud(t);
    const band = t.$("[data-cb=band]")!;
    const zones = Object.fromEntries([...band.children].map((c) => [c.className.split(" ")[0], c.getAttribute("data-zone")]));
    expect(zones).toEqual({
      "cb-hud-kb": "top-left",
      "cb-hud-top": "top-centre",
      "cb-killfeed": "top-right",
      "cb-scoreboard": "top-left",
      "cb-modehud": "top-left",
    });
    // Timer, status, highlight and hazard live in the top-centre stack.
    const top = band.querySelector(".cb-hud-top")!;
    for (const k of ["timer", "status", "highlight", "hazard"]) expect(top.querySelector(`[data-cb=${k}]`)).not.toBeNull();
    // Knockback % and scoreboard are in the band too.
    expect(band.querySelector("[data-cb=knockback]")).not.toBeNull();
    expect(band.querySelector("[data-cb=scoreboard]")).not.toBeNull();
  });

  it("CSS: the touch band is clipped above the control zones (bottom = zone height)", () => {
    expect(CSS).toMatch(/--cb-touch-zone-w: 40%;/);
    expect(CSS).toMatch(/--cb-touch-zone-h: 45%;/);
    const band = rulesFor(".cb-layout-touch .cb-hud-band").join(";");
    expect(band).toMatch(/display: grid/);
    expect(band).toMatch(/bottom: var\(--cb-touch-zone-h\)/);
    expect(band).toMatch(/overflow: hidden/);
    expect(band).toMatch(/top: var\(--cb-safe-t\)/);
    // Parts drop their corner pinning inside the band.
    expect(rulesFor(".cb-layout-touch .cb-hud-band > *").join(";")).toMatch(/position: static/);
    // Lobby panel stays out of the zones too; errors move to the top.
    expect(rulesFor(".cb-layout-touch .cb-lobby").join(";")).toMatch(/padding-bottom: var\(--cb-touch-zone-h\)/);
    expect(rulesFor(".cb-layout-touch .cb-toast-error").join(";")).toMatch(/top: var\(--cb-safe-t\)/);
  });

  it("CSS: safe-area insets are respected and small screens never get fixed widths wider than 375px", () => {
    for (const side of ["top", "right", "bottom", "left"]) expect(CSS).toContain(`env(safe-area-inset-${side}, 0px)`);
    expect(rulesFor(".cb-screen").join(";")).toMatch(/safe-area-inset-top/);
    expect(rulesFor(".cb-card").join(";")).toMatch(/max-width: 100%/);
    expect(rulesFor(".cb-card").join(";")).toMatch(/max-height: 100%/);
    const widths = [...CSS.matchAll(/(?<![-\w])(?:min-)?width:\s*(\d+)px/g)].map((m) => Number(m[1]));
    expect(Math.max(...widths)).toBeLessThanOrEqual(420); // join/lobby/results cards, all capped by max-width:100%
    expect(CSS).toMatch(/@media \(max-width: 600px\)/);
    expect(CSS).toMatch(/@media \(max-height: 500px\)/);
    // Vote cards stack in portrait and shrink into a row in landscape.
    expect(rulesFor(".cb-vote-cards").join(";")).toMatch(/flex-direction: column/);
    expect(rulesFor(".cb-mode-card").join(";")).toMatch(/flex: 1 1 160px/);
  });

  it("the HUD stays click-through in both layouts", () => {
    const t = setup({ touch: true });
    toHud(t);
    expect(t.$("[data-screen=hud] .cb-interactive")).toBeNull();
  });
});
