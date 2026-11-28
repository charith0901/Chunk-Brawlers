// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerMsgOf } from "@cb/shared";
import { fakeLobby, fakeSnapshots, take } from "@cb/shared/mocks";
import { setup } from "../testUtils.js";
import { KILLFEED_MAX, KILLFEED_MS } from "./hud.js";

function inRound(startIn = 3_000, length = 90_000) {
  const t = setup();
  t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
  t.ui.handleServerMsg(fakeLobby());
  t.ui.handleServerMsg({
    t: "roundStart", modeId: "last-block-standing", islandId: "sample",
    startsAt: t.now() + startIn, endsAt: t.now() + startIn + length,
  });
  return t;
}

function snapshotWithKb(kb: number): ServerMsgOf<"snapshot"> {
  const s = take(fakeSnapshots(3), 1)[0]!;
  s.players[1]!.knockback = kb;
  return s;
}

describe("HudScreen (U-3)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows mode name, pre-round countdown, then the round timer", () => {
    const t = inRound();
    expect(t.ui.screen).toBe("hud");
    expect(t.$("[data-cb=mode]")!.textContent).toBe("Last Block Standing");
    expect(t.$("[data-cb=countdown]")!.textContent).toBe("3");
    expect(t.$("[data-cb=timer]")!.textContent).toBe("1:30");
    t.advance(3_000);
    expect(t.$("[data-cb=countdown]")!.textContent).toBe("GO!");
    t.advance(1_000);
    expect(t.$("[data-cb=countdown]")!.textContent).toBe("");
    expect(t.$("[data-cb=timer]")!.textContent).toBe("1:29");
    t.advance(85_000);
    expect(t.$("[data-cb=timer]")!.classList.contains("cb-low")).toBe(true);
  });

  it("shows your knockback %, coloured by danger", () => {
    const t = inRound(0);
    const kb = t.$<HTMLElement>("[data-cb=knockback]")!;
    expect(kb.textContent).toBe("0%");
    expect(kb.getAttribute("data-danger")).toBe("safe");
    t.ui.handleServerMsg(snapshotWithKb(57.6));
    expect(kb.textContent).toBe("58%");
    expect(kb.getAttribute("data-danger")).toBe("warm");
    const warmColor = kb.style.color;
    t.ui.handleServerMsg(snapshotWithKb(160));
    expect(kb.getAttribute("data-danger")).toBe("critical");
    expect(kb.style.color).not.toBe(warmColor);
  });

  it("tracks the local player from the fakeSnapshots stream", () => {
    const t = inRound(0);
    const snaps = take(fakeSnapshots(4), 5);
    for (const s of snaps) t.ui.handleServerMsg(s);
    const mine = snaps[4]!.players.find((p) => p.id === "p1")!;
    expect(t.$("[data-cb=knockback]")!.textContent).toBe(`${Math.round(mine.knockback)}%`);
  });

  it("builds a killfeed from knockout events, capped and expiring", () => {
    const t = inRound(0);
    t.ui.handleServerMsg({ t: "event", event: { kind: "knockout", victimId: "p2", byId: "p0", cause: "punch" } });
    const feed = t.$("[data-cb=killfeed]")!;
    expect(feed.textContent).toBe("Toast punched Crumbs off");
    expect(feed.firstElementChild!.classList.contains("cb-me")).toBe(false);

    t.ui.handleServerMsg({ t: "event", event: { kind: "knockout", victimId: "p1", cause: "fall" } });
    expect(feed.firstElementChild!.textContent).toBe("Blocky fell into the clouds");
    expect(feed.firstElementChild!.classList.contains("cb-me")).toBe(true);

    for (let i = 0; i < 10; i++) t.ui.handleServerMsg({ t: "event", event: { kind: "knockout", victimId: "p3", cause: "explosion" } });
    expect(feed.children).toHaveLength(KILLFEED_MAX);

    t.advance(KILLFEED_MS + 500);
    expect(feed.children).toHaveLength(0);
  });

  it("ignores non-knockout events in the killfeed", () => {
    const t = inRound(0);
    t.ui.handleServerMsg({ t: "event", event: { kind: "punchHit", attackerId: "p0", victimId: "p1" } });
    t.ui.handleServerMsg({ t: "event", event: { kind: "explosion", pos: [0, 0, 0], radius: 2 } });
    expect(t.$("[data-cb=killfeed]")!.children).toHaveLength(0);
  });

  it("renders modeHud data as a key/value panel with player names", () => {
    const t = inRound(0);
    t.ui.handleServerMsg({ t: "modeHud", data: { ringRadius: 12.25, kingId: "p3", scores: { p0: 4, p1: 2 }, overtime: true } });
    const panel = t.$("[data-cb=modehud]")!;
    const dts = [...panel.querySelectorAll(":scope > dl > dt")].map((d) => d.textContent);
    expect(dts).toEqual(["Ring Radius", "King Id", "Scores", "Overtime"]);
    const dds = [...panel.querySelectorAll(":scope > dl > dd")].map((d) => d.textContent);
    expect(dds[0]).toBe("12.3");
    expect(dds[1]).toBe("Pebble");
    expect(dds[2]).toBe("Toast4Blocky2");
    expect(dds[3]).toBe("yes");
    t.ui.handleServerMsg({ t: "modeHud", data: {} });
    expect(panel.children).toHaveLength(0);
  });

  it("resets per-round state on a new roundStart", () => {
    const t = inRound(0);
    t.ui.handleServerMsg(snapshotWithKb(120));
    t.ui.handleServerMsg({ t: "modeHud", data: { a: 1 } });
    t.ui.handleServerMsg({ t: "event", event: { kind: "knockout", victimId: "p2", cause: "fall" } });
    t.ui.handleServerMsg({ t: "roundStart", modeId: "dig-down", islandId: "x", startsAt: t.now(), endsAt: t.now() + 60_000 });
    expect(t.$("[data-cb=knockback]")!.textContent).toBe("0%");
    expect(t.$("[data-cb=modehud]")!.children).toHaveLength(0);
    expect(t.$("[data-cb=killfeed]")!.children).toHaveLength(0);
    expect(t.$("[data-cb=mode]")!.textContent).toBe("Dig Down");
  });

  it("the HUD has no interactive parts", () => {
    const t = inRound(0);
    expect(t.$("[data-screen=hud] .cb-interactive")).toBeNull();
  });
});
