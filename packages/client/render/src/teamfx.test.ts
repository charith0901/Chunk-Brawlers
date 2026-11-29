import { describe, expect, it } from "vitest";
import { BlockType, CrackStage, type ModeVisuals } from "@cb/shared";
import {
  FALLBACK_TEAM_COLORS, FLAG_BACK_HEIGHT, detectPlacements, flagOnCarrier, flagWave, holdsTnt, isPlacement,
  playerTeamColor, popScale, teamColor,
} from "./teamfx.js";
import type { BlockChange } from "./tracker.js";

const teams: NonNullable<ModeVisuals["teams"]> = {
  byPlayer: { a: 0, b: 1, c: 0, d: 3 },
  colors: [0xff0000, 0x0000ff],
  names: ["Red", "Blue"],
};

const change = (prevType: BlockType, type: BlockType, stage = CrackStage.Solid, x = 0): BlockChange =>
  ({ x, y: 0, z: 0, prevType, prevStage: CrackStage.Solid, type, stage });

describe("team colours", () => {
  it("maps players to their team's colour", () => {
    expect(playerTeamColor(teams, "a")).toBe(0xff0000);
    expect(playerTeamColor(teams, "b")).toBe(0x0000ff);
    expect(playerTeamColor(teams, "c")).toBe(0xff0000);
  });
  it("returns null without teams or for unassigned players", () => {
    expect(playerTeamColor(undefined, "a")).toBeNull();
    expect(playerTeamColor(null, "a")).toBeNull();
    expect(playerTeamColor(teams, "zz")).toBeNull();
    expect(playerTeamColor({ ...teams, byPlayer: { x: -1 } }, "x")).toBeNull();
  });
  it("falls back to a fixed palette when colors lacks the index", () => {
    expect(playerTeamColor(teams, "d")).toBe(FALLBACK_TEAM_COLORS[3]);
    expect(teamColor(teams, FALLBACK_TEAM_COLORS.length + 1)).toBe(FALLBACK_TEAM_COLORS[1]);
  });
});

describe("flag on carrier", () => {
  it("sits behind the player: +Z at yaw 0 (player faces -Z)", () => {
    const out = [0, 0, 0];
    flagOnCarrier(out, [10, 5, 10], 0, 0.5);
    expect(out[0]).toBeCloseTo(10);
    expect(out[1]).toBeCloseTo(5 + FLAG_BACK_HEIGHT);
    expect(out[2]).toBeCloseTo(10.5);
  });
  it("rotates with yaw", () => {
    const out = [0, 0, 0];
    flagOnCarrier(out, [0, 0, 0], Math.PI / 2, 0.5);
    expect(out[0]).toBeCloseTo(0.5);
    expect(out[2]).toBeCloseTo(0);
    flagOnCarrier(out, [0, 0, 0], Math.PI, 0.5);
    expect(out[2]).toBeCloseTo(-0.5);
  });
});

describe("held TNT", () => {
  it("detects only a carried TNT block", () => {
    expect(holdsTnt({ kind: "block", blockType: BlockType.TNT })).toBe(true);
    expect(holdsTnt({ kind: "block", blockType: BlockType.Stone })).toBe(false);
    expect(holdsTnt({ kind: "none" })).toBe(false);
    expect(holdsTnt({ kind: "player", playerId: "x" })).toBe(false);
  });
});

describe("placement detection", () => {
  it("is Air → solid at stage Solid", () => {
    expect(isPlacement(change(BlockType.Air, BlockType.Stone))).toBe(true);
    expect(isPlacement(change(BlockType.Air, BlockType.Stone, CrackStage.Cracked))).toBe(false);
    expect(isPlacement(change(BlockType.Stone, BlockType.Air))).toBe(false);
    expect(isPlacement(change(BlockType.Dirt, BlockType.Stone))).toBe(false);
  });
  it("collects placements up to max into a reused array", () => {
    const out: BlockChange[] = [{ ...change(BlockType.Air, BlockType.Dirt), x: 99 }];
    const changes = [
      change(BlockType.Air, BlockType.Dirt, CrackStage.Solid, 1),
      change(BlockType.Stone, BlockType.Air, CrackStage.Solid, 2),
      change(BlockType.Air, BlockType.Stone, CrackStage.Solid, 3),
      change(BlockType.Air, BlockType.Glass, CrackStage.Solid, 4),
    ];
    expect(detectPlacements(changes, out, 2)).toBe(2);
    expect(out.map((c) => c.x)).toEqual([1, 3]);
  });
  it("skips bulk rebuilds", () => {
    const out: BlockChange[] = [];
    const many = Array.from({ length: 10 }, (_, i) => change(BlockType.Air, BlockType.Dirt, CrackStage.Solid, i));
    expect(detectPlacements(many, out, 24, 9)).toBe(0);
    expect(out).toEqual([]);
    expect(detectPlacements(many, out, 24, 10)).toBe(10);
  });
});

describe("pop & wave curves", () => {
  it("pop starts small, overshoots, settles just above full size", () => {
    expect(popScale(0)).toBeCloseTo(0.35);
    expect(popScale(-1)).toBeCloseTo(0.35);
    expect(popScale(1)).toBeCloseTo(1.02);
    expect(popScale(2)).toBeCloseTo(1.02);
    let peak = 0;
    for (let t = 0; t <= 1; t += 0.01) peak = Math.max(peak, popScale(t));
    expect(peak).toBeGreaterThan(1.08);
    expect(peak).toBeLessThan(1.3);
  });
  it("flag is pinned at the pole and waves at the tip", () => {
    expect(Math.abs(flagWave(0, 1.3))).toBe(0);
    let max = 0;
    for (let t = 0; t < 3; t += 0.05) max = Math.max(max, Math.abs(flagWave(1, t)));
    expect(max).toBeGreaterThan(0.1);
  });
});
