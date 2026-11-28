// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { fakeLobby } from "@cb/shared/mocks";
import { setup } from "../testUtils.js";

function joined() {
  const t = setup();
  t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
  t.ui.handleServerMsg({ ...fakeLobby(), phase: "round", round: 2 });
  t.ui.handleServerMsg({ t: "roundStart", modeId: "last-block-standing", islandId: "i", startsAt: 0, endsAt: 1 });
  return t;
}

describe("ResultsScreen", () => {
  it("lists placements with points gained", () => {
    const t = joined();
    t.ui.handleServerMsg({ t: "roundEnd", placements: ["p2", "p1", "p0"], points: { p2: 10, p1: 7, p0: 5 } });
    expect(t.ui.screen).toBe("results");
    expect(t.$("[data-cb=subtitle]")!.textContent).toBe("Last Block Standing - Round 2/5");
    const rows = t.$$("[data-screen=results] [data-player]");
    expect(rows.map((r) => r.textContent)).toEqual(["1stCrumbs+10", "2ndBlocky+7", "3rdToast+5"]);
    expect(rows[1]!.classList.contains("cb-me")).toBe(true);
  });
});

describe("MatchEndScreen", () => {
  it("shows a podium with a crown for the winner and full standings", () => {
    const t = joined();
    t.ui.handleServerMsg({ t: "matchEnd", standings: [
      { id: "p3", points: 20 }, { id: "p0", points: 41 }, { id: "p1", points: 33 }, { id: "p2", points: 5 },
    ] });
    expect(t.ui.screen).toBe("matchEnd");
    expect(t.$("[data-cb=winner]")!.textContent).toBe("Toast wins the crown!");
    const steps = t.$$("[data-cb=podium] [data-place]");
    // Visual order 2nd, 1st, 3rd.
    expect(steps.map((s) => s.getAttribute("data-place"))).toEqual(["2", "1", "3"]);
    expect(steps.map((s) => s.getAttribute("data-player"))).toEqual(["p1", "p0", "p3"]);
    expect(t.$$("[data-cb=crown]")).toHaveLength(1);
    expect(t.$("[data-place='1'] [data-cb=crown]")).not.toBeNull();
    const rows = t.$$("[data-screen=matchEnd] .cb-placements [data-player]");
    expect(rows.map((r) => r.getAttribute("data-player"))).toEqual(["p0", "p1", "p3", "p2"]);
  });

  it("handles a podium with fewer than 3 players", () => {
    const t = joined();
    t.ui.handleServerMsg({ t: "matchEnd", standings: [{ id: "p0", points: 3 }] });
    expect(t.$$("[data-cb=podium] [data-place]")).toHaveLength(1);
  });
});
