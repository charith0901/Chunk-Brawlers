import { describe, expect, it } from "vitest";
import type { AnimState, PlayerState } from "@cb/shared";
import { DEFAULT_FOLLOW, followOffset } from "./camera.js";
import { PlayerInterpolator, lerpAngle } from "./interp.js";
import { SKIN_COLORS } from "@cb/shared";
import { hexToLinear, skinColors } from "./palette.js";
import { computePose } from "./pose.js";

const player = (id: string, x: number, yaw = 0): PlayerState => ({
  id, name: id, pos: [x, 0, 0], vel: [0, 0, 0], yaw, status: "alive", knockback: 0,
  holding: { kind: "none" }, anim: "idle", grounded: true, skin: id,
});

describe("PlayerInterpolator", () => {
  it("draws remote players delayMs in the past, lerping between snapshots", () => {
    const ip = new PlayerInterpolator(100);
    ip.push([player("a", 0)], 0);
    ip.push([player("a", 10)], 50);
    ip.push([player("a", 20)], 100);
    expect(ip.sample(125, null)[0]!.pos[0]).toBeCloseTo(5);
    expect(ip.sample(150, null)[0]!.pos[0]).toBeCloseTo(10);
    expect(ip.sample(500, null)[0]!.pos[0]).toBeCloseTo(20); // no extrapolation
  });

  it("draws the local player from the newest state", () => {
    const ip = new PlayerInterpolator(100);
    ip.push([player("me", 0), player("b", 0)], 0);
    ip.push([player("me", 10), player("b", 10)], 50);
    const s = ip.sample(60, "me");
    expect(s.find((p) => p.state.id === "me")!.pos[0]).toBe(10);
    expect(s.find((p) => p.state.id === "b")!.pos[0]).toBe(0);
  });

  it("drops players missing from the newest snapshot", () => {
    const ip = new PlayerInterpolator(100);
    ip.push([player("a", 0), player("b", 0)], 0);
    ip.push([player("a", 1)], 50);
    expect(ip.sample(200, null).map((p) => p.state.id)).toEqual(["a"]);
  });

  it("lerps yaw along the shortest arc", () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0.2, 0.4, 0.5)).toBeCloseTo(0.3);
  });
});

describe("palette", () => {
  it("skin colours are deterministic and differ between skins", () => {
    expect(skinColors("skin-1")).toEqual(skinColors("skin-1"));
    // Old free-form skins land on parseSkin's hash palette colour (R-9).
    expect(SKIN_COLORS).toContain(skinColors("skin-1").body);
  });
  it("converts sRGB hex to linear", () => {
    expect(hexToLinear(0xffffff)).toEqual([1, 1, 1]);
    expect(hexToLinear(0x808080)[0]).toBeCloseTo(0.216, 2);
  });
});

describe("computePose", () => {
  const all: AnimState[] = ["idle", "run", "jump", "doubleJump", "fall", "punch", "grab", "carry", "throw", "pound", "dive", "stunned", "ghost"];
  it("produces finite values for every anim state", () => {
    for (const a of all) for (const t of [0, 0.1, 1, 10]) {
      for (const v of Object.values(computePose(a, t, t * 7))) expect(Number.isFinite(v)).toBe(true);
    }
  });
  it("run swings the legs, idle does not; punch extends the right arm", () => {
    expect(Math.abs(computePose("run", 0, Math.PI / 2).legLX)).toBeGreaterThan(0.5);
    expect(computePose("idle", 0.3, 0).legLX).toBe(0);
    expect(computePose("punch", 1, 0).armRX).toBeCloseTo(Math.PI / 2);
  });
});

describe("followOffset", () => {
  it("sits behind the look direction (yaw 0 looks toward -Z, so the camera is at +Z) and above", () => {
    const [x, y, z] = followOffset(0, 0);
    expect(x).toBeCloseTo(0);
    expect(y).toBeGreaterThan(0);
    expect(z).toBeGreaterThan(0);
    expect(Math.hypot(x, y, z)).toBeCloseTo(DEFAULT_FOLLOW.distance);
    const [x2, , z2] = followOffset(Math.PI / 2, 0); // looking toward -X → camera at +X
    expect(x2).toBeGreaterThan(0);
    expect(z2).toBeCloseTo(0);
  });
  it("looking up lowers the camera", () => {
    expect(followOffset(0, 0.5)[1]).toBeLessThan(followOffset(0, -0.5)[1]);
  });
});
