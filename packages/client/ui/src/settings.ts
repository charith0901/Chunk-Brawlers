/**
 * U-7 local player settings (profile + graphics), persisted in localStorage `cb.settings`:
 *   { name, skin, graphics: { quality, screenShake } }
 * The old `cb.name` key (U-1) is migrated on first load.
 */
import { SKIN_COLORS, formatSkin, isValidSkin } from "@cb/shared";
import type { UIEnv } from "./context.js";
import { NAME_STORAGE_KEY, cleanName } from "./format.js";

export const SETTINGS_STORAGE_KEY = "cb.settings";

export type GraphicsQuality = "low" | "medium" | "high";
export const GRAPHICS_QUALITIES: readonly GraphicsQuality[] = ["low", "medium", "high"];

export interface GraphicsSettings {
  quality: GraphicsQuality;
  screenShake: boolean;
}

export interface UserSettings {
  /** Cleaned display name ("" until the player picks one). */
  name: string;
  /** shared/skins.ts format, e.g. "3:crown". */
  skin: string;
  graphics: GraphicsSettings;
}

/** Defaults: random colour, no accessory; quality "high" ("medium" on touch devices); shake on. */
export function defaultSettings(touch: boolean, random: () => number = Math.random): UserSettings {
  const colour = Math.floor(random() * SKIN_COLORS.length) % SKIN_COLORS.length;
  return {
    name: "",
    skin: formatSkin(colour, "none"),
    graphics: { quality: touch ? "medium" : "high", screenShake: true },
  };
}

function read(storage: UIEnv["storage"], key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null; // storage blocked
  }
}

/** Loads (and validates) saved settings, falling back field by field to the defaults. */
export function loadSettings(storage: UIEnv["storage"], touch: boolean, random: () => number = Math.random): UserSettings {
  const out = defaultSettings(touch, random);
  let saved: Record<string, unknown> | undefined;
  const raw = read(storage, SETTINGS_STORAGE_KEY);
  if (raw) {
    try {
      const v: unknown = JSON.parse(raw);
      if (typeof v === "object" && v !== null) saved = v as Record<string, unknown>;
    } catch {
      /* corrupt: use defaults */
    }
  }
  if (saved) {
    if (typeof saved.name === "string") out.name = cleanName(saved.name);
    if (isValidSkin(saved.skin)) out.skin = saved.skin;
    const g = saved.graphics as Record<string, unknown> | undefined;
    if (typeof g === "object" && g !== null) {
      if ((GRAPHICS_QUALITIES as readonly unknown[]).includes(g.quality)) out.graphics.quality = g.quality as GraphicsQuality;
      if (typeof g.screenShake === "boolean") out.graphics.screenShake = g.screenShake;
    }
  }
  if (!out.name) {
    const legacy = read(storage, NAME_STORAGE_KEY);
    if (legacy) out.name = cleanName(legacy);
  }
  return out;
}

export function saveSettings(storage: UIEnv["storage"], s: UserSettings): void {
  try {
    storage?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* storage blocked or full */
  }
}

export function cloneSettings(s: UserSettings): UserSettings {
  return { name: s.name, skin: s.skin, graphics: { ...s.graphics } };
}
