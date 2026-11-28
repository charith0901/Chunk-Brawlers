// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MatchPhase } from "@cb/shared";
import { fakeLobby, fakeSnapshots, take } from "@cb/shared/mocks";
import { setup } from "./testUtils.js";
import { ANNOUNCE_MS, createUI } from "./ui.js";

describe("createUI routing", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stays on join until welcome, then follows the lobby phase", () => {
    const t = setup();
    t.ui.handleServerMsg(fakeLobby());
    expect(t.ui.screen).toBe("join");
    t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
    expect(t.ui.screen).toBe("lobby");
    expect(t.ui.state.roomCode).toBe("ABCD");

    const phases: Array<[MatchPhase, string]> = [["voting", "vote"], ["countdown", "hud"], ["round", "hud"], ["lobby", "lobby"]];
    for (const [phase, screen] of phases) {
      t.ui.handleServerMsg({ ...fakeLobby(), phase });
      expect(t.ui.screen).toBe(screen);
    }
  });

  it("runs a full round cycle from messages alone", () => {
    const t = setup();
    t.ui.handleServerMsg({ t: "welcome", playerId: "p0", tick: 0, roomCode: "ABCD" });
    t.ui.handleServerMsg(fakeLobby());
    t.ui.handleServerMsg({ t: "voteOptions", modeIds: ["a", "b", "c"], endsAt: t.now() + 10_000 });
    expect(t.ui.screen).toBe("vote");
    t.ui.handleServerMsg({ t: "roundStart", modeId: "a", islandId: "i", startsAt: t.now(), endsAt: t.now() + 1000 });
    expect(t.ui.screen).toBe("hud");
    // "results" phase before roundEnd arrives keeps the HUD up.
    t.ui.handleServerMsg({ ...fakeLobby(), phase: "results", round: 1 });
    expect(t.ui.screen).toBe("hud");
    t.ui.handleServerMsg({ t: "roundEnd", placements: ["p0"], points: { p0: 10 } });
    expect(t.ui.screen).toBe("results");
    t.ui.handleServerMsg({ t: "matchEnd", standings: [{ id: "p0", points: 50 }] });
    expect(t.ui.screen).toBe("matchEnd");
    t.ui.handleServerMsg({ ...fakeLobby(), phase: "matchEnd", round: 5 });
    expect(t.ui.screen).toBe("matchEnd");
    t.ui.handleServerMsg({ ...fakeLobby(), phase: "lobby", round: 0 });
    expect(t.ui.screen).toBe("lobby");
    expect(t.ui.state.matchEnd).toBeUndefined();
  });

  it("new voteOptions reset the previous vote", () => {
    const t = setup();
    t.ui.handleServerMsg({ t: "welcome", playerId: "p0", tick: 0, roomCode: "ABCD" });
    t.ui.handleServerMsg({ t: "voteOptions", modeIds: ["a", "b", "c"], endsAt: 0 });
    (t.$("[data-mode=a]") as HTMLElement).click();
    t.ui.handleServerMsg({ t: "voteTally", votes: { a: 1 } });
    t.ui.handleServerMsg({ t: "voteOptions", modeIds: ["d", "e", "f"], endsAt: 0 });
    expect(t.ui.state.myVote).toBeUndefined();
    expect(t.ui.state.voteTally).toEqual({});
    expect(t.$$(".cb-selected")).toHaveLength(0);
  });

  it("learns names from snapshots for players not in the lobby", () => {
    const t = setup();
    t.ui.handleServerMsg({ t: "welcome", playerId: "p0", tick: 0, roomCode: "ABCD" });
    t.ui.handleServerMsg(take(fakeSnapshots(2), 1)[0]!);
    expect(t.ui.state.names.get("p1")).toBe("Bot 1");
  });

  it("shows announcements on any screen and expires them", () => {
    const t = setup();
    t.ui.handleServerMsg({ t: "event", event: { kind: "announce", text: "Sudden death!" } });
    const ann = t.$("[data-cb=announcer]")!;
    expect(ann.textContent).toBe("Sudden death!");
    for (let i = 0; i < 5; i++) t.ui.announce(`a${i}`);
    expect(ann.children).toHaveLength(3);
    t.advance(ANNOUNCE_MS);
    expect(ann.children).toHaveLength(0);
  });

  it("announces your own knockout outside the HUD (lobby brawls)", () => {
    const t = setup();
    t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
    t.ui.handleServerMsg(fakeLobby());
    t.ui.handleServerMsg({ t: "event", event: { kind: "knockout", victimId: "p1", byId: "p0", cause: "punch" } });
    expect(t.$("[data-cb=announcer]")!.textContent).toBe("Toast punched Blocky off");
  });

  it("showError off the join screen shows a toast", () => {
    const t = setup();
    t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
    t.ui.showError("Disconnected");
    expect(t.$(".cb-toast-error")!.textContent).toBe("Disconnected");
    t.advance(6_000);
    expect(t.$(".cb-toast-error")).toBeNull();
  });

  it("syncs ?room= into the address bar when enabled", () => {
    history.replaceState(null, "", "/play?foo=1");
    const root = document.createElement("div");
    const ui = createUI(root, {}, { storage: null });
    ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "QWER" });
    const url = new URL(location.href);
    expect(url.pathname).toBe("/play");
    expect(url.searchParams.get("room")).toBe("QWER");
    expect(url.searchParams.get("foo")).toBe("1");
    ui.destroy();
  });

  it("destroy removes everything and ignores later messages", () => {
    const t = setup();
    t.ui.handleServerMsg({ t: "welcome", playerId: "p1", tick: 0, roomCode: "ABCD" });
    t.ui.handleServerMsg({ t: "roundStart", modeId: "a", islandId: "i", startsAt: 0, endsAt: 1 });
    t.ui.announce("bye");
    t.ui.destroy();
    expect(t.root.children).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    t.ui.handleServerMsg(fakeLobby());
    expect(t.root.children).toHaveLength(0);
  });
});
