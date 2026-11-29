import { describe, expect, it } from "vitest";
import { emptyInput } from "./player.js";
import { isClientMsg, isServerMsg } from "./protocol.js";

describe("isClientMsg", () => {
  it("accepts valid messages", () => {
    expect(isClientMsg({ t: "join", name: "Toast" })).toBe(true);
    expect(isClientMsg({ t: "input", ...emptyInput(5), move: [0.6, 0.8] })).toBe(true);
    expect(isClientMsg({ t: "vote", modeId: "last-block-standing" })).toBe(true);
    expect(isClientMsg({ t: "ready", ready: true })).toBe(true);
  });

  it("rejects malformed or malicious messages", () => {
    expect(isClientMsg(null)).toBe(false);
    expect(isClientMsg({ t: "nope" })).toBe(false);
    expect(isClientMsg({ t: "join", name: "" })).toBe(false);
    expect(isClientMsg({ t: "join", name: "x".repeat(100) })).toBe(false);
    expect(isClientMsg({ t: "input", ...emptyInput(1), move: [5, 0] })).toBe(false); // speed hack
    expect(isClientMsg({ t: "input", ...emptyInput(1), move: [NaN, 0] })).toBe(false);
    expect(isClientMsg({ t: "input", ...emptyInput(-1) })).toBe(false);
    expect(isClientMsg({ t: "input", ...emptyInput(1), jump: "yes" })).toBe(false);
  });
});

describe("InputFrame.place (Phase 4 batch 2)", () => {
  it("is optional and must be boolean when present", () => {
    expect(isClientMsg({ t: "input", ...emptyInput(1) })).toBe(true);
    expect(isClientMsg({ t: "input", ...emptyInput(1), place: true })).toBe(true);
    expect(isClientMsg({ t: "input", ...emptyInput(1), place: 1 })).toBe(false);
  });
});

describe("isServerMsg", () => {
  it("checks the tag", () => {
    expect(isServerMsg({ t: "snapshot", tick: 1, ackSeq: 0, players: [] })).toBe(true);
    expect(isServerMsg({ t: "join" })).toBe(false);
  });
});
