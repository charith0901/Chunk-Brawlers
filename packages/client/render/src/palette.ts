/**
 * Colour helpers shared by the mesher and the scene. Pure (no three.js, no DOM).
 * Vertex/instance colours in three.js are linear, while BLOCK_DEFS colours are sRGB hex,
 * so everything here converts sRGB → linear once.
 */
import { BLOCK_DEFS, BLOCK_TYPES, BlockType } from "@cb/shared";

export type RGB = [r: number, g: number, b: number];

/** sRGB channel (0..1) → linear. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** 0xRRGGBB (sRGB) → linear RGB triple. */
export function hexToLinear(hex: number): RGB {
  return [
    srgbToLinear(((hex >> 16) & 255) / 255),
    srgbToLinear(((hex >> 8) & 255) / 255),
    srgbToLinear((hex & 255) / 255),
  ];
}

/** Linear colours per block type, flat [r,g,b, r,g,b, ...] indexed by BlockType. */
export const BLOCK_LINEAR: Float32Array = (() => {
  const max = Math.max(...BLOCK_TYPES);
  const out = new Float32Array((max + 1) * 3);
  for (const t of BLOCK_TYPES) {
    const [r, g, b] = hexToLinear(BLOCK_DEFS[t].color);
    out[t * 3] = r;
    out[t * 3 + 1] = g;
    out[t * 3 + 2] = b;
  }
  return out;
})();

export function blockLinear(type: BlockType): RGB {
  return [BLOCK_LINEAR[type * 3] ?? 0, BLOCK_LINEAR[type * 3 + 1] ?? 0, BLOCK_LINEAR[type * 3 + 2] ?? 0];
}

/** HSL (all 0..1) → 0xRRGGBB. */
export function hslToHex(h: number, s: number, l: number): number {
  h = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  const to = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return (to(f(0)) << 16) | (to(f(8)) << 8) | to(f(4));
}

/** FNV-1a 32-bit string hash. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface SkinColors {
  body: number;
  limbs: number;
  head: number;
}

/** Deterministic brawler colours from a skin id. Distinct, saturated, never too dark. */
export function skinColors(skin: string): SkinColors {
  // FNV alone barely changes the low bits for "skin-1"/"skin-2"; add a murmur3 finalizer for avalanche.
  let h = hashString(skin);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  const hue = (h & 0xffff) / 0x10000;
  const sat = 0.55 + ((h >>> 16) & 0xff) / 255 * 0.3;
  return {
    body: hslToHex(hue, sat, 0.55),
    limbs: hslToHex(hue + 0.04, sat, 0.4),
    head: hslToHex(hue + 0.08 * (((h >>> 24) & 1) ? 1 : -1), sat * 0.6, 0.78),
  };
}
