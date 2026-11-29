// @vitest-environment happy-dom
/** U-6: team scoreboard, inventory counter and fuse countdown (Phase 4 batch 2 modes). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModeHudData } from "@cb/shared";
import { fakeLobby } from "@cb/shared/mocks";
import { MODE_INFO, formatFuse, hexColor, knockoutParts, knockoutText } from "../format.js";
import { bridgeRushHud, builderPanicHud, hotPotatoHud, MOCK_FUSE_MS } from "../mockHud.js";
import { setup } from "../testUtils.js";
import { FUSE_YOU_TEXT, PLACE_HINT, parseModeHud } from "./hud.js";

type T = ReturnType<typeof setup>;

function inRound(modeId: string, opts: Parameters<typeof setup>[0] = {}): T {
  const t = setup(opts);
  t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
  t.ui.handleServerMsg(fakeLobby(6));
  t.ui.handleServerMsg({ t: "roundStart", modeId, islandId: "i", startsAt: t.now(), endsAt: t.now() + 90_000 });
  return t;
}
const hud = (t: T, data: ModeHudData) => t.ui.handleServerMsg({ t: "modeHud", data });

const TEAMS = { names: ["Red", "Blue"], colors: [0xff0000, 0x0000ff], byPlayer: { p0: 0, p2: 0, p1: 1, p3: 1 } };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("team scoreboard (U-6)", () => {
  it("shows team names, colours and scores big in the top-centre stack, replacing the per-player board", () => {
    const t = inRound("bridge-rush");
    hud(t, { visuals: { teams: TEAMS }, teamScores: [2, 1], scores: { p0: 5, p1: 3 }, scoreTarget: 3 });
    const board = t.$("[data-cb=teamboard]")!;
    expect(board.hidden).toBe(false);
    expect(board.closest("[data-zone]")!.getAttribute("data-zone")).toBe("top-centre");
    const cards = t.$$("[data-cb=teamboard] [data-team].cb-team");
    expect(cards.map((c) => c.querySelector("[data-cb=team-name]")!.textContent)).toEqual(["Red", "Blue"]);
    expect(cards.map((c) => c.querySelector("[data-cb=team-score]")!.textContent)).toEqual(["2", "1"]);
    expect(cards.map((c) => c.getAttribute("data-color"))).toEqual(["#ff0000", "#0000ff"]);
    expect(cards[0]!.style.getPropertyValue("--cb-team")).toBe("#ff0000");
    expect(t.$("[data-cb=team-target]")!.textContent).toBe("first to 3");
    // Per-player scoreboard is replaced.
    expect(t.$("[data-cb=scoreboard]")!.hidden).toBe(true);
  });

  it("shows your own team badge and marks your team card", () => {
    const t = inRound("bridge-rush");
    hud(t, { visuals: { teams: TEAMS }, teamScores: [0, 0] });
    const badge = t.$("[data-cb=my-team]")!;
    expect(badge.textContent).toBe("YOU: Blue");
    expect(badge.getAttribute("data-team")).toBe("1");
    expect(badge.style.getPropertyValue("--cb-team")).toBe("#0000ff");
    expect(t.$("[data-team='1'].cb-team")!.classList.contains("cb-me")).toBe(true);
    expect(t.$("[data-team='0'].cb-team")!.classList.contains("cb-me")).toBe(false);
    // Not on a team (spectator / late join): no badge.
    hud(t, { visuals: { teams: { ...TEAMS, byPlayer: { p0: 0 } } }, teamScores: [0, 0] });
    expect(t.$("[data-cb=my-team]")).toBeNull();
  });

  it("team-colours names in the killfeed", () => {
    const t = inRound("bridge-rush");
    hud(t, { visuals: { teams: TEAMS }, teamScores: [0, 0] });
    t.ui.handleServerMsg({ t: "event", event: { kind: "knockout", victimId: "p0", byId: "p1", cause: "punch" } });
    const kill = t.$("[data-cb=killfeed] .cb-kill")!;
    expect(kill.textContent).toBe("Blocky punched Toast off");
    const names = [...kill.querySelectorAll<HTMLElement>(".cb-kill-name")];
    expect(names.map((n) => [n.textContent, n.getAttribute("data-team"), n.style.color])).toEqual([
      ["Blocky", "1", "#0000ff"],
      ["Toast", "0", "#ff0000"],
    ]);
    // Without teams, names are plain.
    hud(t, { status: "no teams" });
    t.ui.handleServerMsg({ t: "event", event: { kind: "knockout", victimId: "p2", cause: "fall" } });
    const plain = t.$("[data-cb=killfeed] .cb-kill")!;
    expect(plain.textContent).toBe("Crumbs fell into the clouds");
    expect(plain.querySelector<HTMLElement>(".cb-kill-name")!.style.color).toBe("");
  });

  it("is hidden without visuals.teams and tolerates bad payloads", () => {
    const t = inRound("bridge-rush");
    hud(t, { scores: { p0: 1 } });
    expect(t.$("[data-cb=teamboard]")!.hidden).toBe(true);
    expect(t.$("[data-cb=scoreboard]")!.hidden).toBe(false);
    const p = parseModeHud({ visuals: { teams: { names: ["A", 7, "C"], colors: [0x123456], byPlayer: { x: 9, y: 1, z: "1" } } }, teamScores: [1, "x"] });
    expect(p.teams!.list.map((x) => [x.name, x.color, x.score])).toEqual([
      ["A", "#123456", 1], ["Team 2", "#4cc9f0", undefined], ["C", "#7bd94b", undefined],
    ]);
    expect(p.teams!.byPlayer).toEqual({ y: 1 });
    expect(parseModeHud({ visuals: { teams: { names: [] } } }).teams).toBeUndefined();
    expect(parseModeHud({ teamScores: [1, 2], inventory: {}, fuseMs: 5 }).extras).toEqual({});
  });

  it("renders the Bridge Rush mock through a whole round", () => {
    const t = inRound("bridge-rush");
    for (let f = 0; f < 800; f += 9) hud(t, bridgeRushHud(f));
    expect(t.$$("[data-cb=teamboard] .cb-team")).toHaveLength(2);
    expect(t.$$("[data-cb=team-score]").map((e) => e.textContent)).toEqual(["3", "3"]);
  });
});

describe("inventory counter (U-6)", () => {
  it("shows your own block count with a block icon next to the knockback %", () => {
    const t = inRound("builder-panic");
    hud(t, { inventory: { p0: 9, p1: 5 } });
    const inv = t.$("[data-cb=inventory]")!;
    expect(inv.hidden).toBe(false);
    expect(inv.closest(".cb-hud-kb")).not.toBeNull();
    expect(inv.querySelector(".cb-block-icon")).not.toBeNull();
    expect(t.$("[data-cb=inventory-count]")!.textContent).toBe("5");
    expect(inv.classList.contains("cb-empty")).toBe(false);
  });

  it("pulses on change and not on repeats", () => {
    const t = inRound("builder-panic");
    hud(t, { inventory: { p1: 5 } });
    const inv = t.$("[data-cb=inventory]")!;
    expect(inv.classList.contains("cb-pulse")).toBe(false);
    hud(t, { inventory: { p1: 5 } });
    expect(inv.getAttribute("data-pulse")).toBeNull();
    hud(t, { inventory: { p1: 4 } });
    expect(inv.classList.contains("cb-pulse")).toBe(true);
    expect(inv.getAttribute("data-pulse")).toBe("1");
    hud(t, { inventory: { p1: 6 } });
    expect(inv.getAttribute("data-pulse")).toBe("2");
  });

  it("turns red at 0 (also when you have no entry)", () => {
    const t = inRound("builder-panic");
    hud(t, { inventory: { p1: 0 } });
    const inv = t.$("[data-cb=inventory]")!;
    expect(t.$("[data-cb=inventory-count]")!.textContent).toBe("0");
    expect(inv.classList.contains("cb-empty")).toBe(true);
    expect(inv.getAttribute("data-count")).toBe("0");
    hud(t, { inventory: { p1: 2 } });
    expect(inv.classList.contains("cb-empty")).toBe(false);
    hud(t, { inventory: { p0: 3 } });
    expect(t.$("[data-cb=inventory-count]")!.textContent).toBe("0");
    expect(inv.classList.contains("cb-empty")).toBe(true);
    // No inventory at all: hidden.
    hud(t, { status: "x" });
    expect(inv.hidden).toBe(true);
  });

  it("shows the F / Q hint on desktop and nothing on touch", () => {
    const desk = inRound("builder-panic");
    hud(desk, builderPanicHud(0));
    const hint = desk.$("[data-cb=inventory-hint]")!;
    expect(hint.textContent).toBe(PLACE_HINT);
    expect(PLACE_HINT).toBe("F / Q to place");
    expect(hint.hidden).toBe(false);

    const touch = inRound("builder-panic", { touch: true });
    hud(touch, builderPanicHud(0));
    expect(touch.$("[data-cb=inventory]")!.hidden).toBe(false);
    expect(touch.$("[data-cb=inventory-hint]")!.hidden).toBe(true);
  });

  it("runs the Builder Panic mock down to the empty state", () => {
    const t = inRound("builder-panic");
    for (let f = 0; f <= 200; f += 4) hud(t, builderPanicHud(f));
    expect(t.$("[data-cb=inventory-count]")!.textContent).toBe("0");
    expect(t.$("[data-cb=inventory]")!.classList.contains("cb-empty")).toBe(true);
  });
});

describe("fuse countdown (U-6)", () => {
  it("shows whole seconds, then one decimal and urgent under 3 s, counting down locally", () => {
    const t = inRound("hot-potato");
    hud(t, { fuseMs: 5_400, highlightId: "p0" });
    const fuse = t.$("[data-cb=fuse]")!;
    const value = t.$("[data-cb=fuse-value]")!;
    expect(fuse.hidden).toBe(false);
    expect(fuse.closest("[data-zone]")!.getAttribute("data-zone")).toBe("top-centre");
    expect(value.textContent).toBe("6");
    expect(fuse.classList.contains("cb-urgent")).toBe(false);
    t.advance(2_400); // 3000 left: still calm
    expect(value.textContent).toBe("3");
    expect(fuse.getAttribute("data-urgent")).toBe("false");
    t.advance(100); // 2900 left
    expect(value.textContent).toBe("2.9");
    expect(fuse.classList.contains("cb-urgent")).toBe(true);
    expect(fuse.getAttribute("data-urgent")).toBe("true");
    // A fresh server value resyncs.
    hud(t, { fuseMs: 1_250, highlightId: "p0" });
    expect(value.textContent).toBe("1.2");
    t.advance(5_000);
    expect(value.textContent).toBe("0.0");
  });

  it("someone else holding: the highlight reads 'Toast has the potato!'", () => {
    const t = inRound("hot-potato");
    hud(t, hotPotatoHud(0));
    const hl = t.$("[data-cb=highlight]")!;
    expect(hl.textContent).toContain("Toast has the potato!");
    expect(hl.classList.contains("cb-loud")).toBe(false);
    expect(t.$("[data-cb=fuse]")!.classList.contains("cb-me")).toBe(false);
    // Without a server label the MODE_INFO wording is the same.
    hud(t, { fuseMs: 4_000, highlightId: "p0" });
    expect(hl.textContent).toContain("Toast has the potato!");
  });

  it("you holding: extra loud 'YOU HAVE THE POTATO — THROW IT!'", () => {
    const t = inRound("hot-potato");
    const frame = MOCK_FUSE_MS / 50 + 10; // second fuse: p1 (you) holds it
    hud(t, hotPotatoHud(frame));
    const hl = t.$("[data-cb=highlight]")!;
    expect(hl.querySelector(".cb-hud-highlight-text")!.textContent).toBe("YOU HAVE THE POTATO — THROW IT!");
    expect(hl.classList.contains("cb-loud")).toBe(true);
    expect(hl.classList.contains("cb-me")).toBe(true);
    expect(t.$("[data-cb=fuse]")!.classList.contains("cb-me")).toBe(true);
    // Any mode with a fuse in your hands gets the loud line too.
    const other = inRound("some-new-mode");
    hud(other, { fuseMs: 2_000, highlightId: "p1" });
    expect(other.$("[data-cb=highlight] .cb-hud-highlight-text")!.textContent).toBe(FUSE_YOU_TEXT);
    // ...but a KotH king without a fuse keeps the normal line.
    const koth = inRound("king-of-the-hill");
    hud(koth, { highlightId: "p1" });
    expect(koth.$("[data-cb=highlight]")!.textContent).toBe("♛ Blocky is King");
    expect(koth.$("[data-cb=highlight]")!.classList.contains("cb-loud")).toBe(false);
  });

  it("hides and stops its timer when the fuse goes away or the HUD unmounts", () => {
    const t = inRound("hot-potato");
    const base = vi.getTimerCount();
    hud(t, { fuseMs: 6_000 });
    expect(vi.getTimerCount()).toBe(base + 1);
    hud(t, { fuseMs: 5_000 }); // no second timer
    expect(vi.getTimerCount()).toBe(base + 1);
    hud(t, { status: "boom" });
    expect(t.$("[data-cb=fuse]")!.hidden).toBe(true);
    expect(vi.getTimerCount()).toBe(base);
    hud(t, { fuseMs: 6_000 });
    t.ui.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("touch layout still respected (U-6)", () => {
  it("team board, fuse and inventory live inside existing top zones; nothing new in the band", () => {
    const t = inRound("bridge-rush", { touch: true });
    hud(t, { ...bridgeRushHud(0), inventory: { p1: 3 }, fuseMs: 2_000, highlightId: "p1" });
    const band = t.$("[data-cb=band]")!;
    const zones = [...band.children].map((c) => c.getAttribute("data-zone"));
    expect(zones).toEqual(["top-left", "top-centre", "top-right", "top-left", "top-left"]);
    for (const sel of ["teamboard", "fuse", "inventory", "my-team"]) {
      const el = t.$(`[data-cb=${sel}]`)!;
      expect(band.contains(el)).toBe(true);
      expect(el.closest("[data-zone]")!.getAttribute("data-zone")).toMatch(/^top-/);
    }
    // Still click-through.
    expect(t.$("[data-screen=hud] .cb-interactive")).toBeNull();
  });
});

describe("format helpers (U-6)", () => {
  it("hexColor and formatFuse", () => {
    expect(hexColor(0xff5a5f)).toBe("#ff5a5f");
    expect(hexColor(0x00ff)).toBe("#0000ff");
    expect(hexColor(Number.NaN)).toBe("#000000");
    expect(hexColor(0x1ffffff)).toBe("#ffffff");
    expect(formatFuse(10_000)).toBe("10");
    expect(formatFuse(3_001)).toBe("4");
    expect(formatFuse(3_000)).toBe("3");
    expect(formatFuse(2_999)).toBe("2.9");
    expect(formatFuse(50)).toBe("0.0");
    expect(formatFuse(-5)).toBe("0.0");
  });

  it("knockoutParts matches knockoutText and marks the player parts", () => {
    const name = (id: string) => ({ a: "Ann", b: "Bob" })[id] ?? id;
    for (const cause of ["punch", "thrown", "pound", "explosion", "fall"] as const) {
      for (const byId of ["b", undefined, "a"]) {
        const ev = { kind: "knockout" as const, victimId: "a", byId, cause };
        expect(knockoutParts(ev, name).map((p) => p.text).join("")).toBe(knockoutText(ev, name));
      }
    }
    expect(knockoutParts({ kind: "knockout", victimId: "a", byId: "b", cause: "thrown" }, name)).toEqual([
      { text: "Bob", id: "b" }, { text: " yeeted " }, { text: "Ann", id: "a" },
    ]);
  });

  it("MODE_INFO has the three batch 2 modes with blurbs and highlight wording", () => {
    for (const id of ["hot-potato", "bridge-rush", "builder-panic"]) {
      expect(MODE_INFO[id]!.name.length).toBeGreaterThan(0);
      expect(MODE_INFO[id]!.description.length).toBeGreaterThan(10);
      expect(MODE_INFO[id]!.highlight).toBeTruthy();
    }
    expect(MODE_INFO["hot-potato"]!.highlight).toBe("has the potato!");
    expect(MODE_INFO["hot-potato"]!.highlightYou).toBe("YOU HAVE THE POTATO — THROW IT!");
  });
});
