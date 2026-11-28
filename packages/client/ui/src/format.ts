/** Pure formatting helpers (no DOM), unit-tested in format.test.ts. */
import type { GameEvent } from "@cb/shared";

export const NAME_MAX = 24;
export const NAME_STORAGE_KEY = "cb.name";

/** Trim, collapse whitespace and cap at NAME_MAX chars. */
export function cleanName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim();
}

/** Room codes are upper-case alphanumerics (max 12). Returns undefined when nothing usable is left. */
export function cleanRoomCode(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  return code.length > 0 ? code : undefined;
}

/** Reads `?room=CODE` from a URL. */
export function roomCodeFromUrl(href: string): string | undefined {
  try {
    return cleanRoomCode(new URL(href).searchParams.get("room"));
  } catch {
    return undefined;
  }
}

/** `https://host/path?room=CODE` built from the current page URL (other params and hash dropped). */
export function inviteLink(href: string, roomCode: string): string {
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("room", roomCode);
  return url.toString();
}

/** ms → "m:ss" (rounded up, never negative). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** ms → whole seconds left, rounded up, never negative. */
export function secondsLeft(ms: number): number {
  return Math.max(0, Math.ceil(ms / 1000));
}

export type DangerLevel = "safe" | "warm" | "hot" | "critical";

/** Knockback % buckets. Higher % = flies further, so colour escalates. */
export function dangerLevel(pct: number): DangerLevel {
  if (pct >= 150) return "critical";
  if (pct >= 100) return "hot";
  if (pct >= 50) return "warm";
  return "safe";
}

/** Smooth white → yellow → orange → red ramp over 0..150 %. */
export function knockbackColor(pct: number): string {
  const t = Math.min(1, Math.max(0, pct / 150));
  // hue 60 (yellow) → 0 (red); saturation ramps up from white-ish.
  const hue = Math.round(60 * (1 - t));
  const sat = Math.round(30 + 70 * Math.min(1, t * 2));
  const light = Math.round(96 - 46 * t);
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

/** Known mode display names. Unknown ids are prettified ("king-of-the-hill" → "King Of The Hill"). */
export const MODE_INFO: Record<string, { name: string; description: string }> = {
  "last-block-standing": { name: "Last Block Standing", description: "The island crumbles. Be the last one on it." },
  "king-of-the-hill": { name: "King of the Hill", description: "Hold the peak to score. Shove everyone else off." },
  "dig-down": { name: "Dig Down", description: "Punch through the layers. First to the bottom wins." },
  "hot-potato": { name: "Hot Potato", description: "Don't be holding the TNT when it blows." },
  "tnt-rain": { name: "TNT Rain", description: "It's raining TNT. Keep moving." },
};

export function prettifyId(id: string): string {
  return id
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

export function modeName(id: string): string {
  return MODE_INFO[id]?.name ?? prettifyId(id);
}

export function modeDescription(id: string): string {
  return MODE_INFO[id]?.description ?? "";
}

/** "1st", "2nd", "3rd", "4th"… from a 0-based placement index. */
export function ordinal(index: number): string {
  const n = index + 1;
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/** Stable swatch colour for a skin id (MVP skins are procedural colour seeds). */
export function skinColor(skin: string): string {
  let hash = 2166136261;
  for (let i = 0; i < skin.length; i++) hash = Math.imul(hash ^ skin.charCodeAt(i), 16777619);
  const hue = (hash >>> 0) % 360;
  return `hsl(${hue}, 75%, 60%)`;
}

export const CROWN = "♛";

type Knockout =Extract<GameEvent, { kind: "knockout" }>;

/** Killfeed line for a knockout. `name` resolves ids to display names. */
export function knockoutText(ev: Knockout, name: (id: string) => string): string {
  const victim = name(ev.victimId);
  const by = ev.byId !== undefined && ev.byId !== ev.victimId ? name(ev.byId) : undefined;
  if (!by) {
    switch (ev.cause) {
      case "explosion": return `${victim} went kaboom`;
      case "fall": return `${victim} fell into the clouds`;
      default: return `${victim} is out`;
    }
  }
  switch (ev.cause) {
    case "punch": return `${by} punched ${victim} off`;
    case "thrown": return `${by} yeeted ${victim}`;
    case "pound": return `${by} pounded ${victim}`;
    case "explosion": return `${by} blew up ${victim}`;
    case "fall": return `${by} sent ${victim} into the clouds`;
  }
}
