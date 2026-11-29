/**
 * Player look (profile customization). A skin travels as a short string "<colourIndex>:<accessory>",
 * e.g. "3:crown". Old free-form skins (e.g. "skin-4", "2") still work: they map to a stable hash colour, no accessory.
 * DEPENDED ON BY: render (draws it), ui (picker + preview), server (validates), client-app.
 */

/** 12 bright body colours (0xRRGGBB). Index = colourIndex. */
export const SKIN_COLORS: readonly number[] = [
  0xe74c3c, // red
  0xf39c12, // orange
  0xf1c40f, // yellow
  0x7bd34f, // lime
  0x27ae60, // green
  0x1abc9c, // teal
  0x3498db, // blue
  0x2c4fd8, // indigo
  0x9b59b6, // purple
  0xe056b5, // pink
  0x8d6e63, // brown
  0xecf0f1, // white
];

export const SKIN_COLOR_NAMES: readonly string[] = [
  "Red", "Orange", "Yellow", "Lime", "Green", "Teal", "Blue", "Indigo", "Purple", "Pink", "Brown", "White",
];

export const ACCESSORIES = ["none", "cap", "crown", "visor", "horns", "halo"] as const;
export type Accessory = (typeof ACCESSORIES)[number];

export interface ParsedSkin {
  colorIndex: number;
  color: number;
  accessory: Accessory;
}

const SKIN_RE = /^(\d{1,2}):([a-z]+)$/;

export function formatSkin(colorIndex: number, accessory: Accessory = "none"): string {
  const i = ((Math.round(colorIndex) % SKIN_COLORS.length) + SKIN_COLORS.length) % SKIN_COLORS.length;
  return `${i}:${accessory}`;
}

/** True for the "<index>:<accessory>" form with a valid index and accessory. */
export function isValidSkin(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = SKIN_RE.exec(s);
  if (!m) return false;
  const i = Number(m[1]);
  return i >= 0 && i < SKIN_COLORS.length && (ACCESSORIES as readonly string[]).includes(m[2]!);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Never throws: anything that isn't a valid skin gets a stable hash colour and no accessory. */
export function parseSkin(s: string | undefined | null): ParsedSkin {
  if (isValidSkin(s)) {
    const [i, a] = s.split(":") as [string, Accessory];
    const colorIndex = Number(i);
    return { colorIndex, color: SKIN_COLORS[colorIndex]!, accessory: a };
  }
  const colorIndex = hash(String(s ?? "")) % SKIN_COLORS.length;
  return { colorIndex, color: SKIN_COLORS[colorIndex]!, accessory: "none" };
}
