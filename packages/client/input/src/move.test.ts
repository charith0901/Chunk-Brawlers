import { describe, expect, it } from "vitest";
import { isClientMsg } from "@cb/shared";
import { clampLength, resolveMove, wrapAngle, yawFromDir } from "./move.js";

const asMsg = (move: [number, number]) => ({
  t: "input", seq: 1, move, yaw: 0, jump: false, punch: false, grab: false, dive: false,
});

function close(v: [number, number], x: number, z: number): void {
  expect(v[0]).toBeCloseTo(x, 9);
  expect(v[1]).toBeCloseTo(z, 9);
}

describe("resolveMove", () => {
  it("yaw 0: forward is -Z, right is +X", () => {
    close(resolveMove(0, 1, 0), 0, -1);
    close(resolveMove(1, 0, 0), 1, 0);
    close(resolveMove(0, -1, 0), 0, 1);
    close(resolveMove(-1, 0, 0), -1, 0);
  });

  it("yaw π/2: forward is -X, right is -Z", () => {
    close(resolveMove(0, 1, Math.PI / 2), -1, 0);
    close(resolveMove(1, 0, Math.PI / 2), 0, -1);
  });

  it("yaw π: forward is +Z, right is -X", () => {
    close(resolveMove(0, 1, Math.PI), 0, 1);
    close(resolveMove(1, 0, Math.PI), -1, 0);
  });

  it("clamps diagonals to unit length at many yaws", () => {
    for (let i = 0; i < 64; i++) {
      const yaw = (i / 64) * Math.PI * 4 - Math.PI * 2;
      for (const [s, f] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
        const m = resolveMove(s, f, yaw);
        expect(Math.hypot(m[0], m[1])).toBeLessThanOrEqual(1);
        expect(Math.hypot(m[0], m[1])).toBeCloseTo(1, 9);
        expect(isClientMsg(asMsg(m))).toBe(true);
      }
    }
  });

  it("keeps the diagonal direction", () => {
    const m = resolveMove(1, 1, 0);
    close(m, Math.SQRT1_2, -Math.SQRT1_2);
  });

  it("rejects non-finite input as no movement", () => {
    expect(resolveMove(NaN, 1, 0)).toEqual([0, 0]);
    expect(resolveMove(1, 1, Infinity)).toEqual([0, 0]);
  });

  it("does not grow short analog input", () => {
    close(resolveMove(0, 0.5, 0), 0, -0.5);
  });
});

describe("helpers", () => {
  it("clampLength leaves short vectors alone and shrinks long ones", () => {
    expect(clampLength(0.3, 0.4)).toEqual([0.3, 0.4]);
    const [x, z] = clampLength(3, 4);
    expect(x).toBeCloseTo(0.6);
    expect(z).toBeCloseTo(0.8);
  });

  it("yawFromDir inverts the forward basis", () => {
    for (const yaw of [0, 0.7, Math.PI / 2, -2]) {
      const f = resolveMove(0, 1, yaw);
      expect(wrapAngle(yawFromDir(f[0], f[1]) - yaw)).toBeCloseTo(0, 9);
    }
  });

  it("wrapAngle maps into (-π, π]", () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI / 2 - 4 * Math.PI)).toBeCloseTo(-Math.PI / 2);
    expect(wrapAngle(NaN)).toBe(0);
  });
});
