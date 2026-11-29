/**
 * Colour helpers shared by the mesher and the scene. Pure (no three.js, no DOM).
 * Vertex/instance colours in three.js are linear, while BLOCK_DEFS colours are sRGB hex,
 * so everything here converts sRGB → linear once.
 */
import { BLOCK_DEFS, BLOCK_TYPES, BlockType, parseSkin, type Accessory, type IslandJson } from "@cb/shared";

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

/** 0xRRGGBB → HSL (all 0..1). */
export function hexToHsl(hex: number): [h: number, s: number, l: number] {
  const r = ((hex >> 16) & 255) / 255, g = ((hex >> 8) & 255) / 255, b = (hex & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

export interface SkinColors {
  /** Torso: the palette colour itself (parseSkin(skin).color). */
  body: number;
  /** Arms and legs: a darker shade of the body. */
  limbs: number;
  /** Head: a lighter, softer tint of the body. */
  head: number;
  /** Accessory accent (cap): darker still. */
  accent: number;
  accessory: Accessory;
}

/** Body colour → limb/head/accent shades (R-9). Pure; same hue family, never too dark. */
export function skinShades(body: number): Omit<SkinColors, "accessory"> {
  const [h, s, l] = hexToHsl(body);
  return {
    body,
    limbs: hslToHex(h + 0.015, Math.min(1, s * 1.05), Math.max(0.16, l * 0.72)),
    head: hslToHex(h, s * 0.6, Math.min(0.9, l + (1 - l) * 0.5)),
    accent: hslToHex(h, Math.min(1, s * 1.1), Math.max(0.12, l * 0.5)),
  };
}

/**
 * Brawler colours + accessory from a skin string (R-9): "<colourIndex>:<accessory>" via parseSkin.
 * Old free-form skins ("skin-4") fall back to parseSkin's stable hash colour and no accessory.
 */
export function skinColors(skin: string | undefined | null): SkinColors {
  const p = parseSkin(skin);
  return { ...skinShades(p.color), accessory: p.accessory };
}

// ───────── island themes (R-6) ─────────

export type IslandTheme = IslandJson["theme"];
export const ISLAND_THEMES: readonly IslandTheme[] = ["grass", "ice", "candy", "lava", "junkyard"];

/** Everything a theme changes. All colours are sRGB 0xRRGGBB. */
export interface ThemeSpec {
  theme: IslandTheme;
  /** Block colour overrides (missing = BLOCK_DEFS colour). */
  blocks: Partial<Record<BlockType, number>>;
  skyTop: number;
  skyHorizon: number;
  skyBottom: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  cloud: number;
  cloudShade: number;
  hemiSky: number;
  /** Hemisphere ground colour: lights down-facing faces (the lava theme's red-orange underglow). */
  hemiGround: number;
  hemiIntensity: number;
  sun: number;
  sunIntensity: number;
  glassOpacity: number;
  glassEmissive: number;
  glassEmissiveIntensity: number;
}

const GRASS: ThemeSpec = {
  theme: "grass", blocks: {},
  skyTop: 0x3f8cff, skyHorizon: 0xc4e8ff, skyBottom: 0xeef8ff, fog: 0xc4e8ff, fogNear: 60, fogFar: 320,
  cloud: 0xffffff, cloudShade: 0xb9cfe8, hemiSky: 0xdaf0ff, hemiGround: 0x9a8a6e, hemiIntensity: 1.6,
  sun: 0xfff1d8, sunIntensity: 2.4, glassOpacity: 0.5, glassEmissive: 0x88bbdd, glassEmissiveIntensity: 0.15,
};

export const THEMES: Readonly<Record<IslandTheme, ThemeSpec>> = {
  grass: GRASS,
  ice: {
    ...GRASS, theme: "ice",
    blocks: { [BlockType.Dirt]: 0xe4f3fb, [BlockType.Stone]: 0x8fb4cc, [BlockType.Glass]: 0xa9e4ff, [BlockType.Bedrock]: 0x2c3e57 },
    skyTop: 0x6fa8dc, skyHorizon: 0xe2f1fb, skyBottom: 0xf4fbff, fog: 0xdcebf7, fogNear: 50, fogFar: 280,
    cloud: 0xf6fbff, cloudShade: 0xb5cde3, hemiSky: 0xe6f4ff, hemiGround: 0x7f9fbf, hemiIntensity: 1.7,
    sun: 0xf2f8ff, sunIntensity: 2.2, glassOpacity: 0.72, glassEmissive: 0xbfe9ff, glassEmissiveIntensity: 0.35,
  },
  candy: {
    ...GRASS, theme: "candy",
    blocks: { [BlockType.Dirt]: 0xf6a5c8, [BlockType.Stone]: 0x9fe3c5, [BlockType.Glass]: 0xffd6f0, [BlockType.TNT]: 0xff5f8f, [BlockType.Bedrock]: 0x6b4a7a },
    skyTop: 0xb48ce8, skyHorizon: 0xffd9ec, skyBottom: 0xfff0f7, fog: 0xffdcef, fogNear: 60, fogFar: 300,
    cloud: 0xfff4fa, cloudShade: 0xf2c2dc, hemiSky: 0xffe8f4, hemiGround: 0xb47fa0, hemiIntensity: 1.65,
    sun: 0xfff0f5, sunIntensity: 2.3, glassOpacity: 0.55, glassEmissive: 0xffb3dd, glassEmissiveIntensity: 0.2,
  },
  lava: {
    ...GRASS, theme: "lava",
    blocks: { [BlockType.Dirt]: 0x4a3a36, [BlockType.Stone]: 0x2f2a2c, [BlockType.Glass]: 0xffb070, [BlockType.TNT]: 0xff4a1f, [BlockType.Bedrock]: 0x140f12 },
    skyTop: 0x2a1418, skyHorizon: 0xb4492a, skyBottom: 0xff6a2a, fog: 0x7a3022, fogNear: 40, fogFar: 260,
    cloud: 0xff7a30, cloudShade: 0x6a1a10, hemiSky: 0xffb08a, hemiGround: 0xff4a12, hemiIntensity: 1.9,
    sun: 0xffc59a, sunIntensity: 1.8, glassOpacity: 0.6, glassEmissive: 0xff7a30, glassEmissiveIntensity: 0.4,
  },
  junkyard: {
    ...GRASS, theme: "junkyard",
    blocks: { [BlockType.Dirt]: 0x8a6a4a, [BlockType.Stone]: 0x6e6a62, [BlockType.Glass]: 0xa8b8a0, [BlockType.TNT]: 0xb5502c, [BlockType.Bedrock]: 0x2e2a26 },
    skyTop: 0x7c8a94, skyHorizon: 0xd2c6ae, skyBottom: 0xe0d6c2, fog: 0xc9bca2, fogNear: 45, fogFar: 270,
    cloud: 0xd8cfbf, cloudShade: 0x9c9384, hemiSky: 0xe6dccb, hemiGround: 0x7a6248, hemiIntensity: 1.5,
    sun: 0xffe2b8, sunIntensity: 2.1, glassOpacity: 0.45, glassEmissive: 0x8a9a80, glassEmissiveIntensity: 0.1,
  },
};

/** Theme spec for a theme name; unknown names fall back to grass. */
export function themeSpec(theme: string | undefined): ThemeSpec {
  return (theme && (THEMES as Record<string, ThemeSpec | undefined>)[theme]) || GRASS;
}

const themeLinearCache = new Map<IslandTheme, Float32Array>();

/** Linear block colours for a theme, same layout as BLOCK_LINEAR. Grass returns BLOCK_LINEAR itself. Cached. */
export function themeBlockLinear(theme: string | undefined): Float32Array {
  const spec = themeSpec(theme);
  if (spec.theme === "grass") return BLOCK_LINEAR;
  let out = themeLinearCache.get(spec.theme);
  if (out) return out;
  out = BLOCK_LINEAR.slice();
  for (const t of BLOCK_TYPES) {
    const hex = spec.blocks[t];
    if (hex === undefined) continue;
    const [r, g, b] = hexToLinear(hex);
    out[t * 3] = r;
    out[t * 3 + 1] = g;
    out[t * 3 + 2] = b;
  }
  themeLinearCache.set(spec.theme, out);
  return out;
}
