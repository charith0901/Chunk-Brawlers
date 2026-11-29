import { describe, expect, it } from "vitest";
import {
  cleanName, cleanRoomCode, dangerLevel, formatClock, inviteLink, knockbackColor, knockoutText,
  formatScore, MODE_INFO, modeName, ordinal, prettifyId, roomCodeFromUrl, secondsLeft, skinColor,
} from "./format.js";

describe("format", () => {
  it("cleans names to ≤ 24 chars", () => {
    expect(cleanName("  Toast   the  Great ")).toBe("Toast the Great");
    expect(cleanName("x".repeat(40))).toHaveLength(24);
    expect(cleanName("   ")).toBe("");
  });

  it("parses room codes from URLs", () => {
    expect(roomCodeFromUrl("https://a.test/?room=abcd")).toBe("ABCD");
    expect(roomCodeFromUrl("https://a.test/?room=ab-c d!")).toBe("ABCD");
    expect(roomCodeFromUrl("https://a.test/")).toBeUndefined();
    expect(roomCodeFromUrl("not a url")).toBeUndefined();
    expect(cleanRoomCode("!!")).toBeUndefined();
  });

  it("builds invite links that keep the path but drop other params", () => {
    expect(inviteLink("https://a.test/play?foo=1#x", "ZZ9")).toBe("https://a.test/play?room=ZZ9");
  });

  it("formats clocks", () => {
    expect(formatClock(90_000)).toBe("1:30");
    expect(formatClock(4_001)).toBe("0:05");
    expect(formatClock(-5)).toBe("0:00");
    expect(secondsLeft(9_100)).toBe(10);
    expect(secondsLeft(-1)).toBe(0);
  });

  it("escalates knockback danger", () => {
    expect(dangerLevel(0)).toBe("safe");
    expect(dangerLevel(50)).toBe("warm");
    expect(dangerLevel(100)).toBe("hot");
    expect(dangerLevel(200)).toBe("critical");
    expect(knockbackColor(0)).not.toBe(knockbackColor(150));
    expect(knockbackColor(150)).toBe(knockbackColor(999));
    expect(knockbackColor(150)).toMatch(/^hsl\(0,/);
  });

  it("names modes", () => {
    expect(modeName("last-block-standing")).toBe("Last Block Standing");
    expect(modeName("super-secret_mode")).toBe("Super Secret Mode");
    expect(prettifyId("")).toBe("");
  });

  it("knows the Phase 4 modes, each with a short blurb", () => {
    for (const id of ["last-block-standing", "king-of-the-hill", "meteor-shower", "dig-down"]) {
      expect(MODE_INFO[id]?.name).toBeTruthy();
      expect(MODE_INFO[id]!.description.length).toBeGreaterThan(10);
      expect(MODE_INFO[id]!.description.length).toBeLessThanOrEqual(60);
    }
    expect(modeName("meteor-shower")).toBe("Meteor Shower");
    expect(formatScore(3)).toBe("3");
    expect(formatScore(7.26)).toBe("7.3");
  });

  it("ordinals", () => {
    expect([0, 1, 2, 3, 10, 11, 12, 20].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st"]);
  });

  it("writes killfeed lines", () => {
    const n = (id: string) => ({ a: "Toast", b: "Blocky" })[id] ?? id;
    expect(knockoutText({ kind: "knockout", victimId: "b", byId: "a", cause: "punch" }, n)).toBe("Toast punched Blocky off");
    expect(knockoutText({ kind: "knockout", victimId: "b", cause: "fall" }, n)).toBe("Blocky fell into the clouds");
    expect(knockoutText({ kind: "knockout", victimId: "b", byId: "b", cause: "explosion" }, n)).toBe("Blocky went kaboom");
  });

  it("gives stable skin colours", () => {
    expect(skinColor("skin-1")).toBe(skinColor("skin-1"));
    expect(skinColor("skin-1")).toMatch(/^hsl\(\d+, 75%, 60%\)$/);
  });
});
