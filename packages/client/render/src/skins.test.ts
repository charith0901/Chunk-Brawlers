import { describe, expect, it } from "vitest";
import { ACCESSORIES, SKIN_COLORS, formatSkin, parseSkin } from "@cb/shared";
import { ACCESSORY_MODELS, boxesToArrays, haloBob } from "./accessories.js";
import { hexToHsl, hslToHex, skinColors, skinShades } from "./palette.js";

const lum = (hex: number) => hexToHsl(hex)[2];

describe("skin colours (R-9)", () => {
  it("body is the palette colour for every index and accessory", () => {
    SKIN_COLORS.forEach((c, i) => {
      for (const a of ACCESSORIES) {
        const sc = skinColors(formatSkin(i, a));
        expect(sc.body).toBe(c);
        expect(sc.accessory).toBe(a);
      }
    });
  });

  it("limbs and accent are darker, head lighter, all in the 24-bit range", () => {
    for (const c of SKIN_COLORS) {
      const s = skinShades(c);
      expect(lum(s.limbs)).toBeLessThan(lum(c));
      expect(lum(s.accent)).toBeLessThan(lum(s.limbs));
      if (lum(c) < 0.85) expect(lum(s.head)).toBeGreaterThan(lum(c));
      for (const v of [s.limbs, s.head, s.accent]) {
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(0xffffff);
      }
      expect(lum(s.accent)).toBeGreaterThan(0.1); // never black
    }
  });

  it("shades keep the body hue (saturated colours)", () => {
    for (const c of SKIN_COLORS) {
      const [h, sat] = hexToHsl(c);
      if (sat < 0.3) continue;
      const hue = (x: number) => hexToHsl(x)[0];
      const near = (a: number, b: number) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b));
      expect(near(hue(skinShades(c).accent), h)).toBeLessThan(0.03);
      expect(near(hue(skinShades(c).head), h)).toBeLessThan(0.03);
    }
  });

  it("old free-form skins still work via parseSkin's hash fallback", () => {
    for (const old of ["skin-4", "2", "", "showcase", "99:crown", "3:tophat"]) {
      const sc = skinColors(old);
      expect(sc.body).toBe(parseSkin(old).color);
      expect(sc.accessory).toBe("none");
      expect(skinColors(old)).toEqual(sc);
    }
    expect(skinColors(undefined).accessory).toBe("none");
  });

  it("hexToHsl round-trips through hslToHex", () => {
    for (const c of [...SKIN_COLORS, 0x000000, 0xffffff, 0x808080]) {
      const [h, s, l] = hexToHsl(c);
      const back = hslToHex(h, s, l);
      for (const sh of [16, 8, 0]) expect(Math.abs(((back >> sh) & 255) - ((c >> sh) & 255))).toBeLessThanOrEqual(1);
    }
  });
});

describe("accessory models (R-9)", () => {
  it("none is empty, every other accessory has boxes above or on the head", () => {
    expect(ACCESSORY_MODELS.none.boxes).toHaveLength(0);
    for (const a of ACCESSORIES) {
      if (a === "none") continue;
      const boxes = ACCESSORY_MODELS[a].boxes;
      expect(boxes.length).toBeGreaterThan(0);
      for (const b of boxes) {
        expect(b.y + b.h / 2).toBeGreaterThan(0.2);
        expect(Math.abs(b.x)).toBeLessThan(0.45);
        expect(Math.abs(b.z)).toBeLessThan(0.5);
      }
    }
  });

  it("matches the brief: crown gold with 3-4 points, cap in the accent shade, visor glass over the eyes, two horns, halo bobs", () => {
    const crown = ACCESSORY_MODELS.crown.boxes;
    const points = crown.filter((b) => b.mat === "gold" && b.y > crown[0]!.y);
    expect(points.length).toBeGreaterThanOrEqual(3);
    expect(points.length).toBeLessThanOrEqual(4);
    expect(ACCESSORY_MODELS.cap.boxes.every((b) => b.mat === "accent")).toBe(true);
    const visor = ACCESSORY_MODELS.visor.boxes;
    expect(visor.every((b) => b.mat === "glass")).toBe(true);
    // Front band covers the eyes (eyes at y ≈ 0.30, z ≈ -0.286, ±0.13 x).
    const front = visor.reduce((m, b) => (b.z < m.z ? b : m));
    expect(front.z + front.d / 2).toBeGreaterThan(-0.296);
    expect(front.z - front.d / 2).toBeLessThan(-0.296);
    expect(Math.abs(front.y - 0.3)).toBeLessThan(front.h / 2);
    expect(front.w / 2).toBeGreaterThan(0.18);
    const horns = ACCESSORY_MODELS.horns.boxes;
    expect(horns.filter((b) => b.x < 0)).toHaveLength(horns.filter((b) => b.x > 0).length);
    expect(ACCESSORY_MODELS.halo.bob).toBe(true);
    expect(ACCESSORY_MODELS.halo.boxes.every((b) => b.mat === "gold" && b.y > 0.7)).toBe(true);
    expect(ACCESSORIES.filter((a) => ACCESSORY_MODELS[a].bob)).toEqual(["halo"]);
  });

  it("halo bobs a little", () => {
    let min = Infinity, max = -Infinity;
    for (let t = 0; t < 5; t += 0.05) {
      min = Math.min(min, haloBob(t));
      max = Math.max(max, haloBob(t));
    }
    expect(max - min).toBeGreaterThan(0.04);
    expect(max - min).toBeLessThan(0.15);
  });

  it("boxesToArrays builds closed boxes with outward CCW faces", () => {
    const arr = boxesToArrays([{ x: 1, y: 2, z: 3, w: 0.2, h: 0.4, d: 0.6, mat: "gold" }, { x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, mat: "gold" }]);
    expect(arr.positions.length).toBe(2 * 24 * 3);
    expect(arr.indices.length).toBe(2 * 36);
    const P = (i: number) => [arr.positions[i * 3]!, arr.positions[i * 3 + 1]!, arr.positions[i * 3 + 2]!];
    for (let t = 0; t < arr.indices.length; t += 3) {
      const [a, b, c] = [P(arr.indices[t]!), P(arr.indices[t + 1]!), P(arr.indices[t + 2]!)];
      const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const i = arr.indices[t]!;
      const nn = [arr.normals[i * 3]!, arr.normals[i * 3 + 1]!, arr.normals[i * 3 + 2]!];
      expect(n[0]! * nn[0]! + n[1]! * nn[1]! + n[2]! * nn[2]!).toBeGreaterThan(0);
    }
    // First box spans its centre ± half size.
    const xs = Array.from({ length: 24 }, (_, i) => P(i)[0]!);
    expect(Math.min(...xs)).toBeCloseTo(0.9);
    expect(Math.max(...xs)).toBeCloseTo(1.1);
  });
});
