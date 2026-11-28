// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeLobby } from "@cb/shared/mocks";
import { click, setup } from "../testUtils.js";

const MODES = ["last-block-standing", "king-of-the-hill", "mystery-mode"];

function voting() {
  const t = setup();
  t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
  t.ui.handleServerMsg(fakeLobby());
  t.ui.handleServerMsg({ t: "voteOptions", modeIds: MODES, endsAt: t.now() + 10_000 });
  return t;
}

describe("VoteScreen", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("renders one card per option with names", () => {
    const t = voting();
    expect(t.ui.screen).toBe("vote");
    const cards = t.$$("[data-mode]");
    expect(cards.map((c) => c.getAttribute("data-mode"))).toEqual(MODES);
    expect(cards.map((c) => c.querySelector(".cb-mode-name")!.textContent)).toEqual([
      "Last Block Standing", "King of the Hill", "Mystery Mode",
    ]);
  });

  it("counts down to endsAt", () => {
    const t = voting();
    const timer = t.$("[data-cb=timer]")!;
    expect(timer.textContent).toBe("10");
    t.advance(3_500);
    expect(timer.textContent).toBe("7");
    t.advance(20_000);
    expect(timer.textContent).toBe("0");
  });

  it("clicking a card votes and highlights it", () => {
    const t = voting();
    click(t.$("[data-mode=king-of-the-hill]"));
    expect(t.callbacks.onVote).toHaveBeenCalledWith("king-of-the-hill");
    expect(t.$("[data-mode=king-of-the-hill]")!.classList.contains("cb-selected")).toBe(true);
    click(t.$("[data-mode=mystery-mode]"));
    expect(t.$("[data-mode=king-of-the-hill]")!.classList.contains("cb-selected")).toBe(false);
    expect(t.$$(".cb-selected")).toHaveLength(1);
  });

  it("shows the live tally", () => {
    const t = voting();
    t.ui.handleServerMsg({ t: "voteTally", votes: { "last-block-standing": 3, "king-of-the-hill": 1 } });
    const votes = t.$$("[data-mode] [data-cb=votes]").map((v) => v.textContent);
    expect(votes).toEqual(["3 votes", "1 vote", "0 votes"]);
    const bar = t.$<HTMLElement>("[data-mode=last-block-standing] .cb-vote-bar > div")!;
    expect(bar.style.width).toBe("75%");
  });

  it("stops its timer when unmounted", () => {
    const t = voting();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    t.ui.handleServerMsg({ t: "roundStart", modeId: MODES[0]!, islandId: "i", startsAt: t.now(), endsAt: t.now() + 1000 });
    expect(t.$("[data-screen=vote]")).toBeNull();
    t.ui.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
