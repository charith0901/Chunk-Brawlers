// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModeHudData } from "@cb/shared";
import { fakeLobby } from "@cb/shared/mocks";
import { digDownHud, kothHud, lbsHud, meteorHud } from "../mockHud.js";
import { setup } from "../testUtils.js";
import { HAZARD_MAX_MS, hudDebugEnabled, parseModeHud, SCOREBOARD_TOP } from "./hud.js";

type T = ReturnType<typeof setup>;

function inRound(modeId: string, opts: Parameters<typeof setup>[0] = {}): T {
  const t = setup(opts);
  t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
  t.ui.handleServerMsg(fakeLobby(6));
  t.ui.handleServerMsg({ t: "roundStart", modeId, islandId: "i", startsAt: t.now(), endsAt: t.now() + 90_000 });
  return t;
}

const hud = (t: T, data: ModeHudData) => t.ui.handleServerMsg({ t: "modeHud", data });
const rows = (t: T) => t.$$("[data-cb=scoreboard] [data-player]").map((r) => ({
  id: r.getAttribute("data-player"),
  rank: r.getAttribute("data-rank"),
  me: r.classList.contains("cb-me"),
  name: r.querySelector(".cb-score-name")!.textContent,
  score: r.querySelector("[data-cb=score]")!.textContent,
}));

describe("mode HUD from ModeHudData (U-4)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("LBS: status line under the timer; visuals and legacy raw keys are not shown", () => {
    const t = inRound("last-block-standing");
    hud(t, lbsHud(0));
    const status = t.$("[data-cb=status]")!;
    expect(status.hidden).toBe(false);
    expect(status.textContent).toBe("Ring closes in 10s");
    // It sits right after the timer in the top-centre stack.
    expect(t.$("[data-cb=timer]")!.nextElementSibling).toBe(status);
    hud(t, lbsHud(400));
    expect(status.textContent).toBe("Ring closing!");

    const text = t.$("[data-screen=hud]")!.textContent!;
    expect(text).not.toMatch(/Ring Delay|Ring End|30000|visuals|radius/i);
    expect(t.$("[data-cb=modehud-debug]")!.hidden).toBe(true);
    expect(t.$("[data-cb=scoreboard]")!.hidden).toBe(true);
    expect(t.$("[data-cb=highlight]")!.hidden).toBe(true);
  });

  it("LBS (pre-Phase-4 payload): ringActive alone still gives a tidy status", () => {
    const t = inRound("last-block-standing");
    hud(t, { ringRadius: 12, ringCenter: [0, 0], ringActive: true, ringDelayMs: 30_000, ringEndMs: 80_000 });
    expect(t.$("[data-cb=status]")!.textContent).toBe("Ring closing!");
    expect(t.$("[data-screen=hud]")!.textContent).not.toMatch(/Ring Delay Ms/);
    hud(t, { ringRadius: 20, ringActive: false });
    expect(t.$("[data-cb=status]")!.hidden).toBe(true);
  });

  it("KotH: live scoreboard with label, target, progress bars, your row and the king", () => {
    const t = inRound("king-of-the-hill");
    hud(t, { scores: { p0: 12, p1: 7.5, p2: 3, p3: 1, p4: 0, p5: 20 }, scoreLabel: "Hill time", scoreTarget: 30, highlightId: "p5", status: "Hold the hill!" });
    const board = t.$("[data-cb=scoreboard]")!;
    expect(board.hidden).toBe(false);
    expect(t.$("[data-cb=score-label]")!.textContent).toBe("Hill timeto 30");
    expect(rows(t)).toEqual([
      { id: "p5", rank: "1", me: false, name: "♛ Kaboom", score: "20" },
      { id: "p0", rank: "2", me: false, name: "Toast", score: "12" },
      { id: "p1", rank: "3", me: true, name: "Blocky", score: "7.5" },
      { id: "p2", rank: "4", me: false, name: "Crumbs", score: "3" },
    ]);
    const bars = t.$$<HTMLElement>("[data-cb=score-bar] > div").map((b) => b.style.width);
    expect(bars).toEqual(["67%", "40%", "25%", "10%"]);

    const hl = t.$("[data-cb=highlight]")!;
    expect(hl.hidden).toBe(false);
    expect(hl.textContent).toBe("♛ Kaboom is King");
    expect(hl.getAttribute("data-player")).toBe("p5");
    expect(hl.querySelector(".cb-crown")!.getAttribute("aria-hidden")).toBe("true");
    expect(hl.classList.contains("cb-me")).toBe(false);

    // Live: the next update re-sorts, and you become king.
    hud(t, { ...kothHud(0), scores: { p1: 25, p5: 21 }, highlightId: "p1" });
    expect(rows(t).map((r) => r.id)).toEqual(["p1", "p5"]);
    expect(hl.classList.contains("cb-me")).toBe(true);
    expect(hl.textContent).toBe("♛ Blocky is King");
    // Scores above the target cap the bar at 100%.
    hud(t, { scores: { p1: 45 }, scoreTarget: 30 });
    expect(t.$<HTMLElement>("[data-cb=score-bar] > div")!.style.width).toBe("100%");
    expect(hl.hidden).toBe(true);
  });

  it("KotH mock data renders without errors through a whole round", () => {
    const t = inRound("king-of-the-hill");
    for (let f = 0; f < 400; f += 7) hud(t, kothHud(f));
    expect(rows(t).length).toBeLessThanOrEqual(SCOREBOARD_TOP + 1);
  });

  it("Dig Down: depth scores, top 4 plus your own row when you are further down", () => {
    const t = inRound("dig-down");
    hud(t, digDownHud(0));
    expect(t.$("[data-cb=score-label]")!.textContent).toBe("Depth");
    expect(t.$("[data-cb=score-target]")).toBeNull();
    expect(t.$("[data-cb=score-bar]")).toBeNull();
    const r = rows(t);
    expect(r.map((x) => x.id)).toEqual(["p2", "p4", "p0", "p3", "p1"]);
    expect(r[4]).toMatchObject({ id: "p1", rank: "6", me: true, name: "Blocky", score: "1" });
    expect(t.$("[data-player=p1]")!.classList.contains("cb-score-gap")).toBe(true);
    expect(t.$("[data-cb=status]")!.textContent).toBe("Dig down to the portal!");
  });

  it("Meteor Shower: status line plus a subtle hazard indicator from hazardWarning events", () => {
    const t = inRound("meteor-shower");
    hud(t, meteorHud(0));
    expect(t.$("[data-cb=status]")!.textContent).toBe("Meteors incoming");
    expect(t.$("[data-cb=scoreboard]")!.hidden).toBe(true);
    const hazard = t.$("[data-cb=hazard]")!;
    expect(hazard.hidden).toBe(true);

    const warn = (id: number, inMs: number) => t.ui.handleServerMsg({
      t: "event", event: { kind: "hazardWarning", id, hazard: "meteor", pos: [0, 0, 0], radius: 2, impactAt: t.now() + inMs },
    });
    warn(1, 1_000);
    expect(hazard.hidden).toBe(false);
    expect(hazard.textContent).toBe("☄ incoming!");
    warn(2, 3_000);
    expect(hazard.textContent).toBe("☄ incoming! x2");
    t.ui.handleServerMsg({ t: "event", event: { kind: "hazardImpact", id: 1, hazard: "meteor", pos: [0, 0, 0], radius: 2 } });
    expect(hazard.getAttribute("data-count")).toBe("1");
    // A warning whose impact never arrives expires at impactAt.
    t.advance(3_200);
    expect(hazard.hidden).toBe(true);
    // Absurd impactAt values are capped.
    warn(3, 60_000);
    t.advance(HAZARD_MAX_MS + 400);
    expect(hazard.hidden).toBe(true);
    // Hazards never reach the killfeed.
    expect(t.$("[data-cb=killfeed]")!.children).toHaveLength(0);
  });

  it("ignores other and unknown event kinds gracefully", () => {
    const t = inRound("meteor-shower");
    const send = (event: unknown) => t.ui.handleServerMsg({ t: "event", event } as never);
    expect(() => {
      send({ kind: "thrown", playerId: "p0", pos: [0, 0, 0], vel: [1, 1, 1] });
      send({ kind: "projectileEnd", projectileId: 3, pos: [0, 0, 0] });
      send({ kind: "someFutureKind", whatever: 1 });
    }).not.toThrow();
    expect(t.$("[data-cb=killfeed]")!.children).toHaveLength(0);
    expect(t.$("[data-cb=hazard]")!.hidden).toBe(true);
  });

  it("without a mode verb the highlight is just the crown and the name", () => {
    const t = inRound("some-new-mode");
    hud(t, { highlightId: "p3" });
    expect(t.$("[data-cb=highlight]")!.textContent).toBe("♛ Pebble");
    hud(t, { highlightId: "stranger" });
    expect(t.$("[data-cb=highlight]")!.textContent).toBe("♛ stranger");
  });

  it("unknown extra keys are hidden unless ?debug=hud", () => {
    const data: ModeHudData = { status: "Go", ringRadius: 12.25, kingId: "p3", overtime: true, visuals: { ring: { center: [0, 0, 0], radius: 3 } } };
    const plain = inRound("last-block-standing");
    hud(plain, data);
    expect(plain.$("[data-cb=modehud-debug]")!.hidden).toBe(true);
    expect(plain.$("[data-cb=modehud-debug]")!.children).toHaveLength(0);

    const t = inRound("last-block-standing", { href: () => "https://brawl.test/play?debug=hud" });
    hud(t, data);
    const panel = t.$("[data-cb=modehud-debug]")!;
    expect(panel.hidden).toBe(false);
    const dts = [...panel.querySelectorAll(":scope > dl > dt")].map((d) => d.textContent);
    expect(dts).toEqual(["Ring Radius", "King Id", "Overtime"]); // known keys and visuals excluded
    const dds = [...panel.querySelectorAll(":scope > dl > dd")].map((d) => d.textContent);
    expect(dds).toEqual(["12.3", "Pebble", "yes"]);
    hud(t, { status: "only known keys" });
    expect(panel.hidden).toBe(true);
  });

  it("parseModeHud validates the loose payload", () => {
    const p = parseModeHud({
      scores: { a: 1, b: "x", c: Number.NaN, d: 3, e: 1 }, scoreTarget: -5, scoreLabel: 7,
      status: `  ${"s".repeat(200)}  `, highlightId: "", extra: 1,
    });
    expect(p.scores).toEqual([{ id: "d", score: 3 }, { id: "a", score: 1 }, { id: "e", score: 1 }]);
    expect(p.scoreTarget).toBeUndefined();
    expect(p.scoreLabel).toBeUndefined();
    expect(p.status).toHaveLength(80);
    expect(p.highlightId).toBeUndefined();
    expect(p.extras).toEqual({ extra: 1 });
    expect(parseModeHud({ scores: [1, 2] }).scores).toEqual([]);
  });

  it("hudDebugEnabled reads ?debug=hud (comma lists too)", () => {
    expect(hudDebugEnabled("https://a.test/?debug=hud")).toBe(true);
    expect(hudDebugEnabled("https://a.test/?debug=net,hud")).toBe(true);
    expect(hudDebugEnabled("https://a.test/?debug=net")).toBe(false);
    expect(hudDebugEnabled("nope")).toBe(false);
  });

  it("mode names prefer what the server sent, then MODE_INFO, then the prettified id", () => {
    const t = setup();
    t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
    t.ui.handleServerMsg(fakeLobby());
    t.ui.handleServerMsg({
      t: "voteOptions", modeIds: ["meteor-shower", "king-of-the-hill", "brand-new"], endsAt: t.now() + 10_000,
      modes: [{ id: "king-of-the-hill", name: "King of the Crumbling Hill", description: "Server blurb" }],
    });
    const names = t.$$("[data-cb=cards] .cb-mode-name").map((e) => e.textContent);
    expect(names).toEqual(["Meteor Shower", "King of the Crumbling Hill", "Brand New"]);
    expect(t.$("[data-mode=king-of-the-hill] .cb-mode-desc")!.textContent).toBe("Server blurb");
    expect(t.$("[data-mode=meteor-shower] .cb-mode-desc")!.textContent).not.toBe("");
    t.ui.handleServerMsg({ t: "roundStart", modeId: "dig-down", modeName: "Dig Down Deluxe", islandId: "i", startsAt: t.now(), endsAt: t.now() + 1000 });
    expect(t.$("[data-cb=mode]")!.textContent).toBe("Dig Down Deluxe");
  });
});

describe("highlightLabel (Architect, from the U-4 request)", () => {
  it("parseModeHud keeps a short highlightLabel and doesn't treat it as an extra", async () => {
    const { parseModeHud } = await import("./hud.js");
    const hud = parseModeHud({ highlightId: "p1", highlightLabel: "has the potato" });
    expect(hud.highlightLabel).toBe("has the potato");
    expect(hud.extras).toEqual({});
  });
});
