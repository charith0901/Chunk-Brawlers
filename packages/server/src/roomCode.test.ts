import { describe, expect, it } from "vitest";
import { ROOM_CODE_ALPHABET, RoomCodeRegistry, isValidRoomCode } from "./roomCode.js";

describe("room codes", () => {
  it("alphabet has no ambiguous letters", () => {
    for (const c of "ILO01") expect(ROOM_CODE_ALPHABET).not.toContain(c);
  });

  it("generates valid, unique, seeded codes", () => {
    const a = new RoomCodeRegistry(42);
    const b = new RoomCodeRegistry(42);
    const codesA = Array.from({ length: 200 }, () => a.claim());
    const codesB = Array.from({ length: 200 }, () => b.claim());
    expect(codesA).toEqual(codesB); // deterministic
    expect(new Set(codesA).size).toBe(200); // unique while active
    for (const c of codesA) expect(isValidRoomCode(c)).toBe(true);
  });

  it("claims requested codes, rejecting bad or taken ones; release frees them", () => {
    const r = new RoomCodeRegistry(1);
    expect(r.claim("ABCD")).toBe("ABCD");
    expect(() => r.claim("ABCD")).toThrow();
    expect(() => r.claim("abcd")).toThrow();
    expect(() => r.claim("ABIO")).toThrow();
    expect(() => r.claim("ABCDE")).toThrow();
    expect(() => r.claim(1234)).toThrow();
    r.release("ABCD");
    expect(r.has("ABCD")).toBe(false);
    expect(r.claim("ABCD")).toBe("ABCD");
  });
});
