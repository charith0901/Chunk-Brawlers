// @vitest-environment happy-dom
/** U-7: room settings editor / summary, kick, Start, host-picks vote, join errors, settings panel + storage. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultRoomSettings, isValidSkin, type RoomSettings, type ServerMsgOf } from "@cb/shared";
import { fakeLobby } from "@cb/shared/mocks";
import { NAME_STORAGE_KEY } from "../format.js";
import { SETTINGS_STORAGE_KEY } from "../settings.js";
import { CSS } from "../styles.js";
import { click, input, memoryStorage, setup } from "../testUtils.js";
import { TOUCH_ROOT_CLASS } from "../ui.js";
import { ROOM_MODE_IDS } from "./roomSettings.js";

const MODES = [...ROOM_MODE_IDS];

function lobbyMsg(count = 3, settings: Partial<RoomSettings> = {}, hostId = "p0"): ServerMsgOf<"lobby"> {
  return { ...fakeLobby(count), hostId, settings: { ...defaultRoomSettings(MODES), ...settings } };
}

function inLobby(me: string, lobby: ServerMsgOf<"lobby">, opts: Parameters<typeof setup>[0] = {}) {
  const t = setup(opts);
  t.ui.handleServerMsg({ t: "welcome", playerId: me, tick: 0, roomCode: "ABCD" });
  t.ui.handleServerMsg(lobby);
  return t;
}

function change(el: HTMLInputElement | null, checked: boolean): void {
  if (!el) throw new Error("change: element not found");
  el.checked = checked;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function rulesFor(selector: string): string[] {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(CSS); m; m = re.exec(CSS)) {
    const sel = m[1]!.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (sel.split(",").map((s) => s.trim()).includes(selector)) out.push(m[2]!);
  }
  return out;
}

describe("lobby room settings (U-7)", () => {
  it("is hidden when the lobby has no settings", () => {
    const t = inLobby("p0", fakeLobby(3));
    expect(t.$("[data-cb=room-settings]")!.hidden).toBe(true);
  });

  it("host editor emits one-field partials", () => {
    const t = inLobby("p0", lobbyMsg(3));
    const s = t.$("[data-cb=room-settings]")!;
    expect(s.hidden).toBe(false);
    expect(t.$("[data-cb=settings-editor]")!.hidden).toBe(false);
    expect(t.$("[data-cb=settings-summary]")!.hidden).toBe(true);
    const cb = t.callbacks.onRoomSettings;

    // Rounds segment: 1/3/5/7/10, current one pressed.
    const rounds = t.$$("[data-set=rounds] button");
    expect(rounds.map((b) => b.textContent)).toEqual(["1", "3", "5", "7", "10"]);
    expect(t.$("[data-set=rounds] [data-value='5']")!.getAttribute("aria-pressed")).toBe("true");
    click(t.$("[data-set=rounds] [data-value='7']"));
    expect(cb).toHaveBeenLastCalledWith({ rounds: 7 });
    expect(t.$("[data-set=rounds] [data-value='7']")!.getAttribute("aria-pressed")).toBe("true");

    expect(t.$$("[data-set=roundLength] button").map((b) => b.textContent)).toEqual(["Short", "Normal", "Long"]);
    click(t.$("[data-set=roundLength] [data-value=long]"));
    expect(cb).toHaveBeenLastCalledWith({ roundLength: "long" });

    expect(t.$$("[data-set=selection] button").map((b) => b.textContent)).toEqual(["Vote", "Host picks", "Random"]);
    click(t.$("[data-set=selection] [data-value=host]"));
    expect(cb).toHaveBeenLastCalledWith({ selection: "host" });

    // Mode pool: names from MODE_INFO, unchecking sends the remaining pool in registry order.
    const labels = t.$$("[data-set=modePool] label").map((l) => l.textContent);
    expect(labels).toContain("King of the Hill");
    expect(labels).toHaveLength(7);
    change(t.$("[data-set=modePool] [data-mode=dig-down]"), false);
    expect(cb).toHaveBeenLastCalledWith({ modePool: MODES.filter((m) => m !== "dig-down") });
    change(t.$("[data-set=modePool] [data-mode=dig-down]"), true);
    expect(cb).toHaveBeenLastCalledWith({ modePool: MODES });

    click(t.$("[data-cb=max-up]"));
    expect(cb).toHaveBeenLastCalledWith({ maxPlayers: 9 });
    click(t.$("[data-cb=max-down]"));
    expect(cb).toHaveBeenLastCalledWith({ maxPlayers: 8 });

    change(t.$<HTMLInputElement>("[data-set=locked]"), true);
    expect(cb).toHaveBeenLastCalledWith({ locked: true });
    change(t.$<HTMLInputElement>("[data-set=hostCanStart]"), false);
    expect(cb).toHaveBeenLastCalledWith({ hostCanStart: false });

    // The server's next broadcast is the source of truth.
    t.ui.handleServerMsg(lobbyMsg(3, { rounds: 10 }));
    expect(t.$("[data-set=rounds] [data-value='10']")!.getAttribute("aria-pressed")).toBe("true");
    expect(t.$("[data-set=rounds] [data-value='7']")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("the last checked mode can't be unchecked", () => {
    const t = inLobby("p0", lobbyMsg(3, { modePool: ["dig-down", "hot-potato"] }));
    const dig = t.$<HTMLInputElement>("[data-set=modePool] [data-mode=dig-down]")!;
    const potato = t.$<HTMLInputElement>("[data-set=modePool] [data-mode=hot-potato]")!;
    expect(dig.checked && potato.checked).toBe(true);
    expect(dig.disabled).toBe(false);
    change(potato, false);
    expect(t.callbacks.onRoomSettings).toHaveBeenLastCalledWith({ modePool: ["dig-down"] });
    expect(dig.disabled).toBe(true);
    const calls = t.callbacks.onRoomSettings.mock.calls.length;
    change(dig, false); // forced (e.g. a stale click)
    expect(dig.checked).toBe(true);
    expect(t.callbacks.onRoomSettings).toHaveBeenCalledTimes(calls);
    // Same from a server broadcast with a one-mode pool.
    t.ui.handleServerMsg(lobbyMsg(3, { modePool: ["hot-potato"] }));
    expect(t.$<HTMLInputElement>("[data-set=modePool] [data-mode=hot-potato]")!.disabled).toBe(true);
    expect(t.$<HTMLInputElement>("[data-set=modePool] [data-mode=dig-down]")!.disabled).toBe(false);
  });

  it("max players: lower bound is max(2, current players), upper bound 16", () => {
    const t = inLobby("p0", lobbyMsg(5, { maxPlayers: 6 }));
    const down = t.$<HTMLButtonElement>("[data-cb=max-down]")!;
    const up = t.$<HTMLButtonElement>("[data-cb=max-up]")!;
    expect(t.$("[data-cb=max-value]")!.textContent).toBe("6");
    click(down);
    expect(t.callbacks.onRoomSettings).toHaveBeenLastCalledWith({ maxPlayers: 5 });
    expect(down.disabled).toBe(true);
    click(down);
    expect(t.callbacks.onRoomSettings).toHaveBeenCalledTimes(1);

    t.ui.handleServerMsg(lobbyMsg(1, { maxPlayers: 2 }));
    expect(t.$<HTMLButtonElement>("[data-cb=max-down]")!.disabled).toBe(true); // never below 2

    t.ui.handleServerMsg(lobbyMsg(3, { maxPlayers: 16 }));
    expect(up.disabled).toBe(true);
    expect(down.disabled).toBe(false);
  });

  it("non-hosts get a read-only summary", () => {
    const t = inLobby("p1", lobbyMsg(3, { rounds: 5, locked: true, modePool: MODES.slice(0, 4) }));
    expect(t.$("[data-cb=settings-editor]")!.hidden).toBe(true);
    const sum = t.$("[data-cb=settings-summary]")!;
    expect(sum.hidden).toBe(false);
    expect(sum.textContent).toBe("5 rounds · Normal · Vote · 4 modes · 3/8 · 🔒");
    expect(t.$$("[data-cb=kick]")).toHaveLength(0);
    expect(t.$("[data-cb=start]")!.hidden).toBe(true);
    t.ui.handleServerMsg(lobbyMsg(2, { rounds: 1, roundLength: "short", selection: "random", modePool: ["dig-down"], maxPlayers: 4 }));
    expect(sum.textContent).toBe("1 round · Short · Random · 1 mode · 2/4");
    // Host hand-over turns the editor on.
    t.ui.handleServerMsg(lobbyMsg(2, {}, "p1"));
    expect(t.$("[data-cb=settings-editor]")!.hidden).toBe(false);
    expect(sum.hidden).toBe(true);
  });

  it("host kick: ✕ on other rows, inline confirm, then onKick", () => {
    const t = inLobby("p0", lobbyMsg(3));
    expect(t.$("[data-player=p0] [data-cb=kick]")).toBeNull();
    const kick = t.$("[data-player=p1] [data-cb=kick]")!;
    expect(kick.getAttribute("aria-label")).toBe("Kick Blocky");
    expect(t.$$("[data-cb=kick]")).toHaveLength(2);
    click(kick);
    expect(t.$("[data-player=p1] [data-cb=kick-question]")!.textContent).toBe("Kick Blocky?");
    expect(t.callbacks.onKick).not.toHaveBeenCalled();
    // Cancel restores the row.
    click(t.$("[data-player=p1] [data-cb=kick-no]"));
    expect(t.$("[data-player=p1] [data-cb=kick-question]")).toBeNull();
    // Confirm survives a lobby broadcast, then sends.
    click(t.$("[data-player=p2] [data-cb=kick]"));
    t.ui.handleServerMsg(lobbyMsg(3));
    expect(t.$("[data-player=p2] [data-cb=kick-question]")!.textContent).toBe("Kick Crumbs?");
    click(t.$("[data-player=p2] [data-cb=kick-yes]"));
    expect(t.callbacks.onKick).toHaveBeenCalledWith("p2");
    expect(t.$("[data-cb=kick-question]")).toBeNull();
  });

  it("kick confirm closes on Escape without kicking", () => {
    const t = inLobby("p0", lobbyMsg(3));
    click(t.$("[data-player=p1] [data-cb=kick]"));
    t.$("[data-player=p1] [data-cb=kick-no]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(t.$("[data-cb=kick-question]")).toBeNull();
    expect(t.callbacks.onKick).not.toHaveBeenCalled();
  });

  it("Start shows only for the host with hostCanStart", () => {
    const t = inLobby("p0", lobbyMsg(3, { hostCanStart: true }));
    const start = t.$("[data-cb=start]")!;
    expect(start.hidden).toBe(false);
    expect(start.parentElement!.querySelector("[data-cb=ready]")).not.toBeNull(); // next to Ready
    click(start);
    expect(t.callbacks.onStart).toHaveBeenCalledTimes(1);
    t.ui.handleServerMsg(lobbyMsg(3, { hostCanStart: false }));
    expect(start.hidden).toBe(true);
    t.ui.handleServerMsg(fakeLobby(3)); // no settings at all
    expect(start.hidden).toBe(true);
  });
});

describe("host-picks vote (U-7)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const OPTS = ["dig-down", "hot-potato", "bridge-rush"];

  function voting(me: string) {
    const t = inLobby(me, { ...lobbyMsg(3, { selection: "host" }), phase: "voting" });
    t.ui.handleServerMsg({ t: "voteOptions", modeIds: OPTS, endsAt: t.now() + 300_000, hostPicks: true });
    return t;
  }

  it("guests see the note, can't click, and see the host's pick", () => {
    const t = voting("p1");
    expect(t.$("[data-cb=vote-note]")!.textContent).toBe("The host picks the next game");
    const card = t.$<HTMLButtonElement>("[data-mode=hot-potato]")!;
    expect(card.disabled).toBe(true);
    click(card);
    expect(t.callbacks.onVote).not.toHaveBeenCalled();
    expect(t.$("[data-cb=timer]")!.textContent).toBe(""); // far-away deadline hidden
    t.ui.handleServerMsg({ t: "voteTally", votes: { "bridge-rush": 1 } });
    expect(t.$("[data-mode=bridge-rush]")!.classList.contains("cb-host-pick")).toBe(true);
    expect(t.$("[data-mode=bridge-rush] [data-cb=votes]")!.textContent).toBe("HOST'S PICK");
    expect(t.$$(".cb-host-pick")).toHaveLength(1);
  });

  it("the host's cards are clickable", () => {
    const t = voting("p0");
    expect(t.$("[data-cb=vote-note]")!.textContent).toContain("The host picks the next game");
    const card = t.$<HTMLButtonElement>("[data-mode=dig-down]")!;
    expect(card.disabled).toBe(false);
    click(card);
    expect(t.callbacks.onVote).toHaveBeenCalledWith("dig-down");
    expect(card.classList.contains("cb-host-pick")).toBe(true);
  });

  it("normal votes are unchanged", () => {
    const t = inLobby("p1", { ...lobbyMsg(3), phase: "voting" });
    t.ui.handleServerMsg({ t: "voteOptions", modeIds: OPTS, endsAt: t.now() + 10_000 });
    expect(t.$("[data-cb=vote-note]")!.hidden).toBe(true);
    expect(t.$<HTMLButtonElement>("[data-mode=dig-down]")!.disabled).toBe(false);
    expect(t.$("[data-cb=timer]")!.textContent).toBe("10");
  });
});

describe("join errors (U-7)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("showJoinError shows friendly texts on the join screen", () => {
    const t = setup();
    const err = () => t.$("[data-screen=join] [data-cb=error]")!.textContent;
    t.ui.showJoinError("full", "ABCD");
    expect(err()).toBe("Room ABCD is full. Try again in a bit, or create your own room.");
    t.ui.showJoinError("locked", "ABCD");
    expect(err()).toBe("Room ABCD is locked. Ask the host to unlock it.");
    t.ui.showJoinError("notFound", "ZZZZ");
    expect(err()).toBe("Couldn't find room ZZZZ. Check the code and try again.");
    t.ui.showJoinError("unreachable");
    expect(err()).toBe("Can't reach the game server. Check your connection and try again.");
    t.ui.showJoinError("full");
    expect(err()).toBe("That room is full. Try again in a bit, or create your own room.");
  });

  it("returns to the join screen from a room and re-enables the buttons", () => {
    const t = inLobby("p1", lobbyMsg(3));
    expect(t.ui.screen).toBe("lobby");
    t.ui.showJoinError("locked", "ABCD");
    expect(t.ui.screen).toBe("join");
    expect(t.ui.state.playerId).toBeUndefined();
    expect(t.$<HTMLInputElement>("[data-cb=room]")!.value).toBe("ABCD");
    // Stale lobby traffic doesn't pull us back before a new welcome.
    t.ui.handleServerMsg(lobbyMsg(3));
    expect(t.ui.screen).toBe("join");
  });

  it("a kick announce shows the join screen with that message", () => {
    const t = inLobby("p1", lobbyMsg(3));
    t.ui.handleServerMsg({ t: "event", event: { kind: "announce", text: "You were kicked by the host." } });
    expect(t.ui.screen).toBe("join");
    expect(t.$("[data-cb=error]")!.textContent).toBe("You were kicked by the host.");
    expect(t.$("[data-cb=announcer]")!.textContent).toBe("");
    // client-app's disconnect handler also calls showScreen("join"): harmless, message stays.
    t.ui.showScreen("join");
    expect(t.$("[data-cb=error]")!.textContent).toBe("You were kicked by the host.");
  });

  it("showScreen('join') after a disconnect forgets the session", () => {
    const t = inLobby("p1", lobbyMsg(3));
    t.ui.showScreen("join");
    expect(t.ui.screen).toBe("join");
    expect(t.ui.state.playerId).toBeUndefined();
    t.ui.handleServerMsg({ t: "welcome", playerId: "p9", tick: 0, roomCode: "WXYZ" });
    expect(t.ui.screen).toBe("lobby");
  });
});

describe("settings panel + storage (U-7)", () => {
  beforeEach(() => document.documentElement.classList.remove(TOUCH_ROOT_CLASS));
  afterEach(() => document.documentElement.classList.remove(TOUCH_ROOT_CLASS));

  const saved = (t: ReturnType<typeof setup>) => JSON.parse(t.storage!.getItem(SETTINGS_STORAGE_KEY)!);

  it("defaults: random colour, no accessory, high quality, shake on; persisted once", () => {
    const t = setup({ random: () => 0.5 });
    expect(t.ui.settings).toEqual({ name: "", skin: "6:none", graphics: { quality: "high", screenShake: true } });
    expect(saved(t)).toEqual(t.ui.settings);
  });

  it("defaults to medium quality on touch devices", () => {
    const t = setup({ touch: true });
    expect(t.ui.settings.graphics.quality).toBe("medium");
    expect(isValidSkin(t.ui.settings.skin)).toBe(true);
  });

  it("migrates the old cb.name key and prefills the join form", () => {
    const storage = memoryStorage({ [NAME_STORAGE_KEY]: "Pebble" });
    const t = setup({ storage });
    expect(t.ui.settings.name).toBe("Pebble");
    expect(JSON.parse(storage!.getItem(SETTINGS_STORAGE_KEY)!).name).toBe("Pebble");
    expect(t.$<HTMLInputElement>("[data-cb=name]")!.value).toBe("Pebble");
  });

  it("loads saved settings (ignoring invalid fields) and prefers them over cb.name", () => {
    const storage = memoryStorage({
      [NAME_STORAGE_KEY]: "Old",
      [SETTINGS_STORAGE_KEY]: JSON.stringify({ name: "Toast", skin: "3:crown", graphics: { quality: "low", screenShake: false } }),
    });
    const t = setup({ storage });
    expect(t.ui.settings).toEqual({ name: "Toast", skin: "3:crown", graphics: { quality: "low", screenShake: false } });
    expect(t.$<HTMLInputElement>("[data-cb=name]")!.value).toBe("Toast");

    const bad = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ name: 5, skin: "99:wings", graphics: { quality: "ultra" } }) });
    const t2 = setup({ storage: bad, random: () => 0 });
    expect(t2.ui.settings).toEqual({ name: "", skin: "0:none", graphics: { quality: "high", screenShake: true } });
    const corrupt = setup({ storage: memoryStorage({ [SETTINGS_STORAGE_KEY]: "{nope" }), random: () => 0 });
    expect(corrupt.ui.settings.skin).toBe("0:none");
  });

  it("works without storage", () => {
    const t = setup({ storage: null, random: () => 0 });
    expect(t.ui.settings.skin).toBe("0:none");
  });

  it("gear opens a labelled dialog with Profile / Graphics tabs; Escape closes it", () => {
    const t = setup();
    const gear = t.$<HTMLButtonElement>("[data-cb=gear]")!;
    expect(gear.getAttribute("aria-label")).toBe("Settings");
    expect(gear.getAttribute("aria-expanded")).toBe("false");
    click(gear);
    const dialog = t.$("[data-cb=settings]")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(t.$(`#${dialog.getAttribute("aria-labelledby")}`)!.textContent).toBe("Settings");
    expect(gear.getAttribute("aria-expanded")).toBe("true");
    const tabs = t.$$("[role=tab]");
    expect(tabs.map((x) => x.textContent)).toEqual(["Profile", "Graphics"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(t.$("[data-tabpanel=graphics]")!.hidden).toBe(true);
    // Arrow keys switch tabs.
    tabs[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(t.$("[data-tabpanel=graphics]")!.hidden).toBe(false);
    expect(document.activeElement).toBe(tabs[1]);
    // Every swatch / accessory / quality button is a labelled radio.
    for (const el of t.$$("[role=radio]")) expect(el.getAttribute("aria-label") || el.textContent).toBeTruthy();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(t.$("[data-cb=settings]")).toBeNull();
    expect(gear.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(gear);
  });

  it("the gear is there on every screen", () => {
    const t = inLobby("p1", lobbyMsg(3));
    expect(t.$("[data-cb=gear]")).not.toBeNull();
    t.ui.handleServerMsg({ t: "roundStart", modeId: "dig-down", islandId: "i", startsAt: t.now(), endsAt: t.now() + 1000 });
    expect(t.ui.screen).toBe("hud");
    expect(t.$("[data-cb=gear]")!.classList.contains("cb-interactive")).toBe(true);
    expect(t.$("[data-screen=hud] .cb-interactive")).toBeNull(); // HUD itself stays click-through
  });

  it("profile: 12 named swatches, accessories, preview, Save → onProfile with a valid skin + storage", () => {
    const t = setup({ random: () => 0 });
    t.ui.openSettings("profile");
    const swatches = t.$$("[data-cb=colors] [data-color]");
    expect(swatches).toHaveLength(12);
    expect(swatches[3]!.getAttribute("title")).toBe("Lime");
    expect(t.$$("[data-cb=accessories] button").map((b) => b.textContent)).toEqual(["None", "Cap", "Crown", "Visor", "Horns", "Halo"]);
    const preview = t.$("[data-cb=preview]")!;
    expect(preview.getAttribute("data-color")).toBe("0");

    click(swatches[8]!);
    click(t.$("[data-cb=accessories] [data-accessory=halo]"));
    expect(swatches[8]!.getAttribute("aria-checked")).toBe("true");
    expect(preview.getAttribute("data-color")).toBe("8");
    expect(preview.getAttribute("data-accessory")).toBe("halo");
    expect(preview.style.getPropertyValue("--cb-skin")).toBe("#9b59b6");
    expect(preview.getAttribute("aria-label")).toBe("Preview: Purple brawler with halo");
    expect(t.callbacks.onProfile).not.toHaveBeenCalled(); // nothing until Save

    const name = t.$<HTMLInputElement>("[data-cb=profile-name]")!;
    expect(name.maxLength).toBe(24);
    input(name, "   ");
    click(t.$("[data-cb=profile-save]"));
    expect(t.callbacks.onProfile).not.toHaveBeenCalled();
    expect(t.$("[data-cb=profile-status]")!.textContent).toBe("Pick a name first!");

    input(name, "  Captain   Crumb  ");
    click(t.$("[data-cb=profile-save]"));
    expect(t.callbacks.onProfile).toHaveBeenCalledWith({ name: "Captain Crumb", skin: "8:halo" });
    const skin = t.callbacks.onProfile.mock.calls[0]![0].skin;
    expect(isValidSkin(skin)).toBe(true);
    expect(saved(t)).toMatchObject({ name: "Captain Crumb", skin: "8:halo" });
    expect(t.ui.settings.skin).toBe("8:halo");
    // Mirrored into the join form behind the panel.
    expect(t.$<HTMLInputElement>("[data-cb=name]")!.value).toBe("Captain Crumb");

    // Reload: comes back from storage.
    const again = setup({ storage: t.storage });
    expect(again.ui.settings).toMatchObject({ name: "Captain Crumb", skin: "8:halo" });
    again.ui.openSettings();
    expect(again.$("[data-cb=colors] [data-color='8']")!.getAttribute("aria-checked")).toBe("true");
    expect(again.$<HTMLInputElement>("[data-cb=profile-name]")!.value).toBe("Captain Crumb");
  });

  it("graphics: changes call onGraphics immediately and persist", () => {
    const t = setup();
    t.ui.openSettings("graphics");
    expect(t.$$("[data-cb=quality] button").map((b) => b.textContent)).toEqual(["Low", "Medium", "High"]);
    expect(t.$("[data-quality=high]")!.getAttribute("aria-checked")).toBe("true");
    click(t.$("[data-quality=low]"));
    expect(t.callbacks.onGraphics).toHaveBeenLastCalledWith({ quality: "low", screenShake: true });
    expect(t.$("[data-quality=low]")!.getAttribute("aria-checked")).toBe("true");
    change(t.$<HTMLInputElement>("[data-cb=shake]"), false);
    expect(t.callbacks.onGraphics).toHaveBeenLastCalledWith({ quality: "low", screenShake: false });
    expect(saved(t).graphics).toEqual({ quality: "low", screenShake: false });
    expect(t.ui.settings.graphics).toEqual({ quality: "low", screenShake: false });
    // ui.settings is a copy.
    (t.ui.settings.graphics as { quality: string }).quality = "high";
    expect(t.ui.settings.graphics.quality).toBe("low");
  });

  it("join uses the saved name and stores a new one in cb.settings", () => {
    const t = setup();
    input(t.$<HTMLInputElement>("[data-cb=name]")!, "Glassjaw");
    click(t.$("[data-cb=create]"));
    expect(saved(t).name).toBe("Glassjaw");
    expect(t.ui.settings.name).toBe("Glassjaw");
  });

  it("the gear stays top-right, out of the touch zones", () => {
    document.documentElement.classList.add(TOUCH_ROOT_CLASS);
    const t = setup();
    expect(t.ui.layout).toBe("touch");
    const gear = t.$("[data-cb=gear]")!;
    expect(gear.getAttribute("data-zone")).toBe("top-right");
    expect(gear.parentElement!.getAttribute("data-cb")).toBe("ui"); // not inside a screen
    const base = rulesFor(".cb-gear").join(";");
    expect(base).toMatch(/top: var\(--cb-safe-t\)/);
    expect(base).toMatch(/right: var\(--cb-safe-r\)/);
    const touch = rulesFor(".cb-layout-touch .cb-gear").join(";");
    expect(touch).toMatch(/top: var\(--cb-safe-t\)/);
    expect(touch).toMatch(/bottom: auto/);
    expect(touch).not.toMatch(/bottom: (?!auto)/);
    // Top-right content moves below the gear in both layouts.
    expect(rulesFor(".cb-layout-touch .cb-killfeed").join(";")).toMatch(/margin-top: 52px/);
    expect(rulesFor(".cb-lobby").join(";")).toMatch(/padding-top: calc\(var\(--cb-safe-t\) \+ 52px\)/);
  });
});
