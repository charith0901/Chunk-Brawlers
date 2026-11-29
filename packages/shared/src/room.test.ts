import { describe, expect, it } from "vitest";
import { MAX_PLAYERS } from "./constants.js";
import { isClientMsg } from "./protocol.js";
import { defaultRoomSettings, sanitizeRoomSettings } from "./room.js";
import { ACCESSORIES, SKIN_COLORS, formatSkin, isValidSkin, parseSkin } from "./skins.js";

const MODES = ["last-block-standing", "king-of-the-hill", "meteor-shower"];

describe("room settings", () => {
  it("defaults allow every mode", () => {
    expect(defaultRoomSettings(MODES)).toMatchObject({ rounds: 5, roundLength: "normal", selection: "vote", maxPlayers: 8, modePool: MODES });
  });

  it("sanitizes hostile updates", () => {
    const cur = defaultRoomSettings(MODES);
    const s = sanitizeRoomSettings(
      { rounds: 4, roundLength: "huge", selection: "host", modePool: ["nope", "meteor-shower", "meteor-shower"], maxPlayers: 99, locked: "yes", hostCanStart: false },
      cur, MODES,
    );
    expect(s.rounds).toBe(5); // 4 isn't allowed
    expect(s.roundLength).toBe("normal");
    expect(s.selection).toBe("host");
    expect(s.modePool).toEqual(["meteor-shower"]);
    expect(s.maxPlayers).toBe(MAX_PLAYERS);
    expect(s.locked).toBe(false);
    expect(s.hostCanStart).toBe(false);
    expect(sanitizeRoomSettings({ modePool: [] }, cur, MODES).modePool).toEqual(MODES); // empty pool ignored
    expect(sanitizeRoomSettings({ maxPlayers: 2 }, cur, MODES, 5).maxPlayers).toBe(5); // not below current players
    expect(sanitizeRoomSettings(null, cur, MODES)).toEqual(cur);
  });
});

describe("skins", () => {
  it("formats, validates and parses", () => {
    expect(formatSkin(3, "crown")).toBe("3:crown");
    expect(formatSkin(-1)).toBe(`${SKIN_COLORS.length - 1}:none`);
    expect(isValidSkin("3:crown")).toBe(true);
    expect(isValidSkin("12:crown")).toBe(false);
    expect(isValidSkin("3:jetpack")).toBe(false);
    expect(parseSkin("6:halo")).toEqual({ colorIndex: 6, color: SKIN_COLORS[6], accessory: "halo" });
    for (const a of ACCESSORIES) expect(parseSkin(formatSkin(0, a)).accessory).toBe(a);
  });

  it("old free-form skins get a stable colour and no accessory", () => {
    const a = parseSkin("skin-4");
    expect(a).toEqual(parseSkin("skin-4"));
    expect(a.accessory).toBe("none");
    expect(parseSkin(undefined).colorIndex).toBeGreaterThanOrEqual(0);
  });
});

describe("customization client messages", () => {
  it("validates", () => {
    expect(isClientMsg({ t: "roomSettings", settings: { rounds: 3 } })).toBe(true);
    expect(isClientMsg({ t: "roomSettings", settings: "x" })).toBe(false);
    expect(isClientMsg({ t: "kick", playerId: "p2" })).toBe(true);
    expect(isClientMsg({ t: "start" })).toBe(true);
    expect(isClientMsg({ t: "profile", skin: "3:cap" })).toBe(true);
    expect(isClientMsg({ t: "profile", name: "  " })).toBe(false);
    expect(isClientMsg({ t: "profile" })).toBe(false);
  });
});
