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

/**
 * Known mode display info. The server also sends names in `voteOptions.modes` / `roundStart.modeName`
 * and those win (see UIContext.modeName); this table is the fallback, and unknown ids are prettified
 * ("king-of-the-hill" → "King Of The Hill"). `highlight` words the `ModeHudData.highlightId` line,
 * e.g. "Toast is King"; without it the line is just the crown and the name.
 */
export interface ModeInfo {
  name: string;
  description: string;
  /** Words after the highlighted player's name ("is King"). */
  highlight?: string;
  /** Replaces the whole highlight line when the highlighted player is you (U-6, Hot Potato). */
  highlightYou?: string;
  /** Glyph before the highlight line. Default CROWN. */
  glyph?: string;
}

export const MODE_INFO: Record<string, ModeInfo> = {
  "last-block-standing": { name: "Last Block Standing", description: "The island crumbles. Be the last one on it." },
  "king-of-the-hill": {
    name: "King of the Hill", description: "Hold the hill to score. Shove everyone else off.", highlight: "is King",
  },
  "meteor-shower": { name: "Meteor Shower", description: "Watch the sky. Dodge the shadows before they land." },
  "dig-down": { name: "Dig Down", description: "Punch through the layers. First to the bottom wins." },
  "hot-potato": {
    name: "Hot Potato TNT", description: "Someone is holding a lit TNT. Throw it at someone else before it blows!",
    highlight: "has the potato!", highlightYou: "YOU HAVE THE POTATO — THROW IT!", glyph: "✸",
  },
  "bridge-rush": {
    name: "Bridge Rush",
    description: "Teams race over a long bridge to steal the flag. Smash the bridge behind you, but you still have to get home.",
    highlight: "has the flag!", glyph: "⚑",
  },
  "builder-panic": {
    name: "Builder Panic", description: "Lava is rising! Stack your blocks to stay above it and knock down everyone else's towers.",
    highlight: "is on top",
  },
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

/** Text glyphs (not emoji), so they render in the UI font everywhere. Labels never depend on them. */
export const CROWN = "♛";
export const HAZARD_GLYPH = "☄";

/** 0xRRGGBB → "#rrggbb" (team colours arrive as numbers, like three.js colours). */
export function hexColor(n: number): string {
  const v = Number.isFinite(n) ? Math.max(0, Math.min(0xffffff, Math.floor(n))) : 0;
  return `#${v.toString(16).padStart(6, "0")}`;
}

/** Fuse countdown text: whole seconds (rounded up) from 3 s up, one decimal (rounded down) below 3 s. */
export function formatFuse(ms: number): string {
  const v = Math.max(0, Number.isFinite(ms) ? ms : 0);
  if (v >= 3000) return String(Math.ceil(v / 1000));
  return (Math.floor(v / 100) / 10).toFixed(1);
}

/** Mode score for the mini scoreboard: integers as-is, otherwise one decimal. */
export function formatScore(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

type Knockout =Extract<GameEvent, { kind: "knockout" }>;

const MARK = "\u0000";

/**
 * Killfeed line split into plain text and player parts (`id` set), so the UI can colour names
 * (team colours). Joining every `text` gives exactly knockoutText().
 */
export function knockoutParts(ev: Knockout, name: (id: string) => string): Array<{ text: string; id?: string }> {
  const raw = knockoutText(ev, (id) => `${MARK}${id}${MARK}`);
  const out: Array<{ text: string; id?: string }> = [];
  raw.split(MARK).forEach((seg, i) => {
    if (i % 2 === 1) out.push({ text: name(seg), id: seg });
    else if (seg) out.push({ text: seg });
  });
  return out;
}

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
