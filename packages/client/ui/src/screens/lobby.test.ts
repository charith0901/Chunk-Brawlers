// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { fakeLobby } from "@cb/shared/mocks";
import { click, setup } from "../testUtils.js";

function joined(playerId = "p1") {
  const t = setup();
  t.ui.handleServerMsg({ t: "welcome", playerId, tick: 0, roomCode: "ABCD" });
  return t;
}

describe("LobbyScreen (U-2)", () => {
  it("renders players, ready state, host crown and you", () => {
    const t = joined();
    t.ui.handleServerMsg(fakeLobby(5));
    expect(t.ui.screen).toBe("lobby");
    const rows = t.$$("[data-player]");
    expect(rows.map((r) => r.querySelector(".cb-player-name")!.textContent)).toEqual([
      "Toast", "Blocky (you)", "Crumbs", "Pebble", "Glassjaw",
    ]);
    // fakeLobby: even indices are ready.
    expect(rows.map((r) => r.querySelector("[data-ready]")!.getAttribute("data-ready"))).toEqual([
      "true", "false", "true", "false", "true",
    ]);
    expect(t.$$("[data-cb=host]")).toHaveLength(1);
    expect(t.$("[data-player=p0] [data-cb=host]")).not.toBeNull();
    expect(t.$("[data-player=p1]")!.classList.contains("cb-me")).toBe(true);
    expect(t.$("[data-cb=count]")!.textContent).toBe("3/5 ready");
  });

  it("shows round x/5 once the match has started", () => {
    const t = joined();
    t.ui.handleServerMsg(fakeLobby());
    expect(t.$("[data-cb=round]")!.textContent).toBe("Best of 5 rounds");
    t.ui.handleServerMsg({ ...fakeLobby(), round: 2 });
    expect(t.$("[data-cb=round]")!.textContent).toBe("Round 2/5");
  });

  it("shows and copies the invite link", async () => {
    const t = joined();
    t.ui.handleServerMsg(fakeLobby());
    expect(t.$("[data-cb=invite]")!.textContent).toBe("https://brawl.test/play?room=ABCD");
    click(t.$("[data-screen=lobby] [data-cb=copy]"));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.copied).toEqual(["https://brawl.test/play?room=ABCD"]);
    expect(t.$("[data-screen=lobby] [data-cb=copy]")!.textContent).toBe("Copied!");
  });

  it("Ready button toggles from the server's view of you", () => {
    const t = joined("p1"); // p1 starts not ready
    const lobby = fakeLobby();
    t.ui.handleServerMsg(lobby);
    const btn = t.$<HTMLButtonElement>("[data-cb=ready]")!;
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    click(btn);
    expect(t.callbacks.onReady).toHaveBeenLastCalledWith(true);
    t.ui.handleServerMsg({ ...lobby, players: lobby.players.map((p) => (p.id === "p1" ? { ...p, ready: true } : p)) });
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.textContent).toBe("Ready!");
    click(btn);
    expect(t.callbacks.onReady).toHaveBeenLastCalledWith(false);
  });

  it("escapes player names", () => {
    const t = joined();
    const lobby = fakeLobby(2);
    lobby.players[0]!.name = "<img src=x onerror=alert(1)>";
    t.ui.handleServerMsg(lobby);
    expect(t.$("img")).toBeNull();
    expect(t.$("[data-player=p0] .cb-player-name")!.textContent).toBe("<img src=x onerror=alert(1)>");
  });

  it("only interactive parts take pointer events", () => {
    const t = joined();
    t.ui.handleServerMsg(fakeLobby());
    expect(t.$("[data-cb=ui]")!.classList.contains("cb-ui")).toBe(true);
    expect(t.$("[data-screen=lobby] .cb-card")!.classList.contains("cb-interactive")).toBe(true);
    const css = document.getElementById("cb-ui-styles")!.textContent!;
    expect(css).toMatch(/\.cb-ui \{[^}]*pointer-events: none/);
    expect(css).toMatch(/\.cb-interactive \{ pointer-events: auto; \}/);
  });
});
