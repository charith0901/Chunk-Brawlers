/**
 * U-3 / U-4 HUD: round timer, own knockback %, killfeed, and the mode HUD driven by `ModeHudData`
 * (status line, highlighted player, live mini scoreboard). `visuals` belong to the renderer and are
 * never shown. Other keys are hidden unless the page URL has `?debug=hud`.
 *
 * Layout (U-5): every part sits in `.cb-hud-band` with a `data-zone` saying where it is placed.
 * On desktop the band is `display: contents` and the parts are pinned to corners. With the touch
 * layout (`.cb-layout-touch`, see ui.ts) the band becomes a grid in the top 55% of the screen, so
 * nothing covers the joystick / button zones. See styles.ts "Touch layout".
 *
 * U-6 (batch 2 modes), all inside existing zones so the touch rules still hold:
 * - Teams (`visuals.teams` + `teamScores`): a big team scoreboard at the top of the top-centre
 *   stack, replacing the per-player board, with your team badge. Killfeed names get team colours.
 * - Inventory (`inventory[me]`): a chunky block counter next to the knockback %, pulsing on change,
 *   red at 0, with a "F / Q to place" hint on desktop only.
 * - Fuse (`fuseMs`): a big countdown in the top-centre stack, urgent (red, shaking) under 3 s, counted
 *   down locally between updates. When the highlighted holder is you the highlight line gets loud.
 */
import type { GameEvent, ServerMsg } from "@cb/shared";
import type { Screen, UIContext } from "../context.js";
import { h, setChildren, setText } from "../dom.js";
import {
  CROWN, HAZARD_GLYPH, MODE_INFO, dangerLevel, formatClock, formatFuse, formatScore, hexColor, knockbackColor,
  knockoutParts, prettifyId, secondsLeft,
} from "../format.js";

export const KILLFEED_MAX = 5;
export const KILLFEED_MS = 6_000;
export const HUD_INTERVAL_MS = 200;
/** Timer turns red under this many ms. */
export const LOW_TIME_MS = 10_000;
/** Mini scoreboard shows this many leaders, plus your own row if you are not among them. */
export const SCOREBOARD_TOP = 4;
export const STATUS_MAX = 80;
/** A hazard warning is dropped after this long even if its impact never arrives. */
export const HAZARD_MAX_MS = 10_000;
/** Keys of `ModeHudData` the HUD understands. Everything else is "extra" (debug panel only). */
export const HUD_KEYS: ReadonlySet<string> = new Set([
  "visuals", "scores", "scoreLabel", "scoreTarget", "status", "highlightId", "highlightLabel",
  "teamScores", "inventory", "fuseMs",
]);
/** The fuse turns urgent (red, shaking, one decimal) below this. */
export const FUSE_URGENT_MS = 3_000;
/** Local fuse countdown refresh between server updates. */
export const FUSE_INTERVAL_MS = 100;
/** Desktop hint under the inventory counter (touch players get the Build button instead). */
export const PLACE_HINT = "F / Q to place";
/** Highlight line when you hold the fuse and the mode has no `highlightYou` wording. */
export const FUSE_YOU_TEXT = "YOU HAVE THE POTATO — THROW IT!";
/** Fallback team colours when `visuals.teams.colors` is short. */
const TEAM_FALLBACK = [0xff5a5f, 0x4cc9f0, 0x7bd94b, 0xffd23f];

export interface ParsedTeam {
  index: number;
  name: string;
  /** CSS colour, "#rrggbb". */
  color: string;
  score?: number;
}

export interface ParsedModeHud {
  status?: string;
  /** Sorted best first (ties: id order, so rows don't jump around). */
  scores: Array<{ id: string; score: number }>;
  scoreLabel?: string;
  scoreTarget?: number;
  highlightId?: string;
  /** Words after the name, e.g. "is King" (ModeHudData.highlightLabel; overrides MODE_INFO). */
  highlightLabel?: string;
  /** Teams from `visuals.teams` (names + colours) with `teamScores` folded in. */
  teams?: { list: ParsedTeam[]; byPlayer: Record<string, number> };
  /** Placeable blocks per player. */
  inventory?: Record<string, number>;
  fuseMs?: number;
  extras: Record<string, unknown>;
}

const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parseTeams(visuals: unknown, scores: unknown): ParsedModeHud["teams"] {
  if (!isRecord(visuals) || !isRecord(visuals.teams)) return undefined;
  const t = visuals.teams;
  if (!Array.isArray(t.names) || t.names.length === 0) return undefined;
  const colors: unknown[] = Array.isArray(t.colors) ? t.colors : [];
  const sc: unknown[] = Array.isArray(scores) ? scores : [];
  const list: ParsedTeam[] = (t.names as unknown[]).slice(0, 8).map((n, i) => {
    const c = colors[i];
    const score = sc[i];
    return {
      index: i,
      name: str(n, 16) ?? `Team ${i + 1}`,
      color: hexColor(isNum(c) ? c : TEAM_FALLBACK[i % TEAM_FALLBACK.length]!),
      score: isNum(score) ? score : undefined,
    };
  });
  const byPlayer: Record<string, number> = {};
  if (isRecord(t.byPlayer)) {
    for (const [id, v] of Object.entries(t.byPlayer)) if (isNum(v) && v >= 0 && v < list.length) byPlayer[id] = Math.floor(v);
  }
  return { list, byPlayer };
}

function parseInventory(v: unknown): Record<string, number> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(v)) if (isNum(n)) out[id] = Math.max(0, Math.floor(n));
  return out;
}

/** Validates the loosely typed modeHud payload (it is `Record<string, unknown>` on the wire). */
export function parseModeHud(data: Record<string, unknown>): ParsedModeHud {
  const scores: ParsedModeHud["scores"] = [];
  if (typeof data.scores === "object" && data.scores !== null && !Array.isArray(data.scores)) {
    for (const [id, v] of Object.entries(data.scores as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) scores.push({ id, score: v });
    }
  }
  scores.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const target = data.scoreTarget;
  const extras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (!HUD_KEYS.has(k)) extras[k] = v;
  let status = str(data.status, STATUS_MAX);
  // Shim for the pre-Phase-4 Last Block Standing payload ({ ringActive, ringRadius, ... } and no status).
  if (status === undefined && data.ringActive === true) status = "Ring closing!";
  return {
    status,
    scores,
    scoreLabel: str(data.scoreLabel, 24),
    scoreTarget: typeof target === "number" && Number.isFinite(target) && target > 0 ? target : undefined,
    highlightId: str(data.highlightId, 64),
    highlightLabel: str(data.highlightLabel, 32),
    teams: parseTeams(data.visuals, data.teamScores),
    inventory: parseInventory(data.inventory),
    fuseMs: isNum(data.fuseMs) ? Math.max(0, data.fuseMs) : undefined,
    extras,
  };
}

/** True when the page URL asks for the raw modeHud panel: `?debug=hud` (also `?debug=hud,net`). */
export function hudDebugEnabled(href: string): boolean {
  try {
    return new URL(href).searchParams.getAll("debug").some((v) => v.split(",").map((s) => s.trim()).includes("hud"));
  } catch {
    return false;
  }
}

/** Turns one modeHud value into display nodes (debug panel). Player ids are shown as names. */
function hudValue(ctx: UIContext, value: unknown, depth = 0): Node | string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string") return ctx.state.names.has(value) ? ctx.name(value) : value;
  if (typeof value === "number") return formatScore(value);
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) return value.map((v) => { const r = hudValue(ctx, v, depth + 1); return typeof r === "string" ? r : r.textContent ?? ""; }).join(", ");
  if (typeof value === "object" && depth < 2) return hudList(ctx, value as Record<string, unknown>, depth + 1);
  return JSON.stringify(value);
}

function hudList(ctx: UIContext, data: Record<string, unknown>, depth = 0): HTMLElement {
  const items: Node[] = [];
  for (const [k, v] of Object.entries(data)) {
    const label = ctx.state.names.has(k) ? ctx.name(k) : prettifyId(k.replace(/([a-z])([A-Z])/g, "$1 $2"));
    items.push(h("dt", { text: label, attrs: { "data-key": k } }), h("dd", {}, [hudValue(ctx, v, depth)]));
  }
  return h("dl", {}, items);
}

type Knockout = Extract<GameEvent, { kind: "knockout" }>;

export class HudScreen implements Screen {
  private el?: HTMLElement;
  private bandEl!: HTMLElement;
  private modeEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private highlightEl!: HTMLElement;
  private hazardEl!: HTMLElement;
  private countdownEl!: HTMLElement;
  private kbWrapEl!: HTMLElement;
  private kbEl!: HTMLElement;
  private feedEl!: HTMLElement;
  private boardEl!: HTMLElement;
  private debugEl!: HTMLElement;
  private teamsEl!: HTMLElement;
  private fuseEl!: HTMLElement;
  private fuseValueEl!: HTMLElement;
  private invEl!: HTMLElement;
  private invCountEl!: HTMLElement;
  private invHintEl!: HTMLElement;
  private fuseTimer?: ReturnType<typeof setInterval>;
  /** Fuse as last sent, and when it arrived (local countdown in between). */
  private fuse?: { ms: number; at: number };
  private lastInv: number | undefined;
  /** Teams as last parsed, kept for killfeed colours. */
  private teams?: ParsedModeHud["teams"];
  private timer?: ReturnType<typeof setInterval>;
  private feed: Array<{ el: HTMLElement; at: number }> = [];
  /** Active hazard warnings: id → time they stop showing. */
  private hazards = new Map<number, number>();
  private lastKb = -1;
  private highlightMine = false;
  private debug = false;

  constructor(private readonly ctx: UIContext) {}

  mount(root: HTMLElement): void {
    this.debug = hudDebugEnabled(this.ctx.env.href());
    this.modeEl = h("div", { class: "cb-hud-mode", attrs: { "data-cb": "mode" } });
    this.timerEl = h("div", { class: "cb-hud-timer", attrs: { "data-cb": "timer" } });
    this.statusEl = h("div", { class: "cb-hud-status", attrs: { "data-cb": "status", hidden: "" } });
    this.highlightEl = h("div", { class: "cb-hud-highlight", attrs: { "data-cb": "highlight", hidden: "" } });
    this.hazardEl = h("div", { class: "cb-hud-hazard", attrs: { "data-cb": "hazard", hidden: "", role: "status" } });
    this.countdownEl = h("div", { class: "cb-hud-countdown", attrs: { "data-cb": "countdown" } });
    this.kbEl = h("div", { class: "cb-hud-kb-value", attrs: { "data-cb": "knockback" } });
    this.invCountEl = h("span", { class: "cb-hud-inv-count", attrs: { "data-cb": "inventory-count" } });
    this.invHintEl = h("div", { class: "cb-hud-inv-hint", text: PLACE_HINT, attrs: { "data-cb": "inventory-hint" } });
    this.invEl = h("div", { class: "cb-hud-inv", attrs: { "data-cb": "inventory", hidden: "" } }, [
      h("div", { class: "cb-hud-inv-row" }, [
        h("span", { class: "cb-block-icon", attrs: { "aria-hidden": "true" } }),
        h("span", { class: "cb-hud-inv-x", text: "x", attrs: { "aria-hidden": "true" } }),
        this.invCountEl,
      ]),
      this.invHintEl,
    ]);
    this.kbWrapEl = h("div", { class: "cb-hud-kb" }, [
      h("div", { class: "cb-hud-kb-label", text: "KNOCKBACK" }), this.kbEl, this.invEl,
    ]);
    this.teamsEl = h("div", { class: "cb-teamboard", attrs: { "data-cb": "teamboard", hidden: "" } });
    this.fuseValueEl = h("span", { class: "cb-fuse-value", attrs: { "data-cb": "fuse-value" } });
    this.fuseEl = h("div", { class: "cb-fuse", attrs: { "data-cb": "fuse", hidden: "", role: "timer" } }, [
      h("span", { class: "cb-fuse-label", text: "FUSE" }), this.fuseValueEl,
    ]);
    this.feedEl = h("div", { class: "cb-killfeed", attrs: { "data-cb": "killfeed" } });
    this.boardEl = h("div", { class: "cb-scoreboard", attrs: { "data-cb": "scoreboard", hidden: "" } });
    this.debugEl = h("div", { class: "cb-modehud", attrs: { "data-cb": "modehud-debug", hidden: "" } });
    this.bandEl = h("div", { class: "cb-hud-band", attrs: { "data-cb": "band" } }, [
      this.kbWrapEl,
      h("div", { class: "cb-hud-top", attrs: { "data-zone": "top-centre" } }, [
        this.teamsEl, this.modeEl, this.timerEl, this.statusEl, this.highlightEl, this.fuseEl, this.hazardEl,
      ]),
      this.feedEl,
      this.boardEl,
      this.debugEl,
    ]);
    this.el = h("div", { class: "cb-screen cb-hud", attrs: { "data-screen": "hud" } }, [this.bandEl, this.countdownEl]);
    root.append(this.el);
    this.feed = [];
    this.hazards.clear();
    this.lastKb = -1;
    this.lastInv = undefined;
    this.fuse = undefined;
    this.teams = undefined;
    this.layoutChanged();
    this.renderRound();
    this.renderKnockback();
    this.renderModeHud();
    this.tick();
    this.timer = setInterval(() => this.tick(), HUD_INTERVAL_MS);
  }

  update(msg: ServerMsg): void {
    if (!this.el) return;
    switch (msg.t) {
      case "snapshot":
        this.renderKnockback();
        break;
      case "roundStart":
        setChildren(this.feedEl, []);
        this.feed = [];
        this.hazards.clear();
        this.renderRound();
        this.renderKnockback();
        this.renderModeHud();
        this.tick();
        break;
      case "modeHud":
        this.renderModeHud();
        break;
      case "event":
        this.onEvent(msg.event);
        break;
      case "lobby":
        this.renderModeHud(); // names may have changed
        break;
    }
  }

  unmount(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    this.stopFuseTimer();
    this.fuse = undefined;
    this.el?.remove();
    this.el = undefined;
    this.feed = [];
    this.hazards.clear();
  }

  /** Re-tags the parts with the zone they occupy for the current layout (touch vs pointer). */
  layoutChanged(): void {
    if (!this.el) return;
    const touch = this.ctx.state.touch;
    this.el.setAttribute("data-layout", touch ? "touch" : "pointer");
    this.kbWrapEl.setAttribute("data-zone", touch ? "top-left" : "bottom-left");
    this.boardEl.setAttribute("data-zone", "top-left");
    this.feedEl.setAttribute("data-zone", "top-right");
    this.debugEl.setAttribute("data-zone", touch ? "top-left" : "left");
    this.invHintEl.hidden = touch; // touch players get the Build button instead
  }

  private onEvent(ev: GameEvent): void {
    switch (ev.kind) {
      case "knockout":
        this.addKill(ev);
        break;
      case "hazardWarning": {
        const now = this.ctx.env.now();
        const until = Number.isFinite(ev.impactAt) ? Math.min(ev.impactAt, now + HAZARD_MAX_MS) : now + HAZARD_MAX_MS;
        if (until > now) this.hazards.set(ev.id, until);
        this.renderHazard();
        break;
      }
      case "hazardImpact":
        this.hazards.delete(ev.id);
        this.renderHazard();
        break;
      default:
        break; // other kinds (punchHit, thrown, ...) are for the renderer
    }
  }

  private renderRound(): void {
    const round = this.ctx.state.round;
    setText(this.modeEl, round ? this.ctx.modeName(round.modeId) : "");
  }

  private renderKnockback(): void {
    const kb = Math.max(0, Math.round(this.ctx.state.myKnockback));
    if (kb === this.lastKb) return;
    this.lastKb = kb;
    setText(this.kbEl, `${kb}%`);
    this.kbEl.style.color = knockbackColor(kb);
    const level = dangerLevel(kb);
    this.kbEl.className = `cb-hud-kb-value cb-danger-${level}`;
    this.kbEl.setAttribute("data-danger", level);
  }

  private renderModeHud(): void {
    const hud = parseModeHud(this.ctx.state.modeHud);
    setText(this.statusEl, hud.status ?? "");
    this.statusEl.hidden = hud.status === undefined;
    this.renderHighlight(hud.highlightId, hud.highlightLabel, hud.fuseMs !== undefined);
    this.teams = hud.teams;
    this.renderTeams(hud);
    this.renderScoreboard(hud);
    this.renderInventory(hud.inventory);
    this.setFuse(hud.fuseMs);
    const showDebug = this.debug && Object.keys(hud.extras).length > 0;
    setChildren(this.debugEl, showDebug ? [hudList(this.ctx, hud.extras)] : []);
    this.debugEl.hidden = !showDebug;
  }

  private renderHighlight(id: string | undefined, label: string | undefined, fuse: boolean): void {
    const mine = id !== undefined && id === this.ctx.state.playerId;
    const modeId = this.ctx.state.round?.modeId;
    const info = modeId !== undefined ? MODE_INFO[modeId] : undefined;
    // Loud "it's you" line: the mode has wording for it, or a fuse is ticking in your hands.
    const loudText = mine ? (info?.highlightYou ?? (fuse ? FUSE_YOU_TEXT : undefined)) : undefined;
    this.highlightMine = mine;
    this.highlightEl.hidden = id === undefined;
    this.highlightEl.classList.toggle("cb-me", mine);
    this.highlightEl.classList.toggle("cb-loud", loudText !== undefined);
    if (id === undefined) {
      setChildren(this.highlightEl, []);
      this.highlightEl.removeAttribute("data-player");
      return;
    }
    const verb = label ?? info?.highlight;
    this.highlightEl.setAttribute("data-player", id);
    const text = loudText ?? (verb ? `${this.ctx.name(id)} ${verb}` : this.ctx.name(id));
    setChildren(this.highlightEl, [
      h("span", { class: "cb-crown", text: info?.glyph ?? CROWN, attrs: { "aria-hidden": "true" } }),
      " ",
      h("span", { class: "cb-hud-highlight-text", text }),
    ]);
  }

  private renderTeams(hud: ParsedModeHud): void {
    const teams = hud.teams;
    this.teamsEl.hidden = teams === undefined;
    if (!teams) {
      setChildren(this.teamsEl, []);
      return;
    }
    const me = this.ctx.state.playerId;
    const myTeam = me !== undefined ? teams.byPlayer[me] : undefined;
    const cards = teams.list.map((t) => {
      const card = h("div", {
        class: `cb-team${t.index === myTeam ? " cb-me" : ""}`,
        attrs: { "data-team": String(t.index), "data-color": t.color },
      }, [
        h("span", { class: "cb-team-name", text: t.name, attrs: { "data-cb": "team-name" } }),
        h("span", { class: "cb-team-score", text: formatScore(t.score ?? 0), attrs: { "data-cb": "team-score" } }),
      ]);
      card.style.setProperty("--cb-team", t.color);
      return card;
    });
    const parts: Node[] = [h("div", { class: "cb-team-row" }, cards)];
    if (hud.scoreTarget !== undefined) {
      parts.push(h("div", { class: "cb-team-target", text: `first to ${formatScore(hud.scoreTarget)}`, attrs: { "data-cb": "team-target" } }));
    }
    const mine = myTeam !== undefined ? teams.list[myTeam] : undefined;
    if (mine) {
      const badge = h("div", { class: "cb-team-badge", attrs: { "data-cb": "my-team", "data-team": String(mine.index) } }, [
        "YOU: ", h("span", { class: "cb-team-badge-name", text: mine.name }),
      ]);
      badge.style.setProperty("--cb-team", mine.color);
      parts.push(badge);
    }
    setChildren(this.teamsEl, parts);
  }

  private renderInventory(inv: Record<string, number> | undefined): void {
    const me = this.ctx.state.playerId;
    if (!inv || me === undefined) {
      this.invEl.hidden = true;
      this.lastInv = undefined;
      return;
    }
    const n = inv[me] ?? 0;
    this.invEl.hidden = false;
    setText(this.invCountEl, String(n));
    this.invEl.classList.toggle("cb-empty", n === 0);
    this.invEl.setAttribute("data-count", String(n));
    if (this.lastInv !== undefined && n !== this.lastInv) {
      // Restart the pulse animation on every change (reflow between remove and add).
      this.invEl.classList.remove("cb-pulse");
      void this.invEl.offsetWidth;
      this.invEl.classList.add("cb-pulse");
      this.invEl.setAttribute("data-pulse", String(Number(this.invEl.getAttribute("data-pulse") ?? "0") + 1));
    }
    this.lastInv = n;
  }

  private setFuse(ms: number | undefined): void {
    if (ms === undefined) {
      this.fuse = undefined;
      this.stopFuseTimer();
      this.fuseEl.hidden = true;
      return;
    }
    this.fuse = { ms, at: this.ctx.env.now() };
    this.renderFuse();
    if (this.fuseTimer === undefined && ms > 0) this.fuseTimer = setInterval(() => this.renderFuse(), FUSE_INTERVAL_MS);
  }

  private stopFuseTimer(): void {
    if (this.fuseTimer !== undefined) clearInterval(this.fuseTimer);
    this.fuseTimer = undefined;
  }

  private renderFuse(): void {
    if (!this.fuse) return;
    const left = Math.max(0, this.fuse.ms - (this.ctx.env.now() - this.fuse.at));
    const urgent = left < FUSE_URGENT_MS;
    this.fuseEl.hidden = false;
    setText(this.fuseValueEl, formatFuse(left));
    this.fuseEl.classList.toggle("cb-urgent", urgent);
    this.fuseEl.classList.toggle("cb-me", this.highlightMine);
    this.fuseEl.setAttribute("data-urgent", urgent ? "true" : "false");
    if (left <= 0) this.stopFuseTimer();
  }

  private renderScoreboard(hud: ParsedModeHud): void {
    const { scores, scoreTarget, highlightId } = hud;
    // The team scoreboard replaces the per-player one.
    const show = scores.length > 0 && hud.teams === undefined;
    this.boardEl.hidden = !show;
    if (!show) {
      setChildren(this.boardEl, []);
      return;
    }
    const me = this.ctx.state.playerId;
    const rows = scores.slice(0, SCOREBOARD_TOP).map((s, i) => ({ ...s, rank: i }));
    const myRank = me === undefined ? -1 : scores.findIndex((s) => s.id === me);
    if (myRank >= SCOREBOARD_TOP) rows.push({ ...scores[myRank]!, rank: myRank });

    const label = hud.scoreLabel ?? "Score";
    const head = h("div", { class: "cb-score-head", attrs: { "data-cb": "score-label" } }, [
      h("span", { text: label }),
      scoreTarget !== undefined ? h("span", { class: "cb-score-target", text: `to ${formatScore(scoreTarget)}`, attrs: { "data-cb": "score-target" } }) : null,
    ]);
    const list = h("ol", { class: "cb-score-rows" }, rows.map((r) => {
      const mine = r.id === me;
      const row = h("li", {
        class: `cb-score-row${mine ? " cb-me" : ""}${r.rank >= SCOREBOARD_TOP ? " cb-score-gap" : ""}`,
        attrs: { "data-player": r.id, "data-rank": String(r.rank + 1) },
      }, [
        h("span", { class: "cb-score-rank", text: String(r.rank + 1) }),
        h("span", { class: "cb-score-name" }, [
          r.id === highlightId ? h("span", { class: "cb-crown", text: `${CROWN} `, attrs: { "aria-hidden": "true" } }) : null,
          this.ctx.name(r.id),
        ]),
        h("span", { class: "cb-score-value", text: formatScore(r.score), attrs: { "data-cb": "score" } }),
      ]);
      if (scoreTarget !== undefined) {
        const fill = h("div");
        fill.style.width = `${Math.round(Math.min(1, Math.max(0, r.score / scoreTarget)) * 100)}%`;
        row.append(h("div", { class: "cb-score-bar", attrs: { "data-cb": "score-bar" } }, [fill]));
      }
      return row;
    }));
    setChildren(this.boardEl, [head, list]);
  }

  private renderHazard(): void {
    const n = this.hazards.size;
    this.hazardEl.hidden = n === 0;
    this.hazardEl.setAttribute("data-count", String(n));
    setText(this.hazardEl, n === 0 ? "" : `${HAZARD_GLYPH} incoming!${n > 1 ? ` x${n}` : ""}`);
  }

  private addKill(ev: Knockout): void {
    const me = this.ctx.state.playerId;
    const involved = me !== undefined && (ev.victimId === me || ev.byId === me);
    const teams = this.teams;
    const parts = knockoutParts(ev, this.ctx.name).map((p) => {
      if (p.id === undefined) return p.text;
      const team = teams?.byPlayer[p.id];
      const info = team !== undefined ? teams?.list[team] : undefined;
      const span = h("span", { class: "cb-kill-name", text: p.text, attrs: { "data-player": p.id } });
      if (info) {
        span.style.color = info.color;
        span.setAttribute("data-team", String(info.index));
      }
      return span;
    });
    const el = h("div", { class: `cb-kill${involved ? " cb-me" : ""}` }, parts);
    this.feedEl.prepend(el);
    this.feed.unshift({ el, at: this.ctx.env.now() });
    while (this.feed.length > KILLFEED_MAX) this.feed.pop()!.el.remove();
  }

  private tick(): void {
    const now = this.ctx.env.now();
    const round = this.ctx.state.round;
    if (round) {
      const toStart = round.startsAt - now;
      if (toStart > 0) {
        setText(this.countdownEl, String(secondsLeft(toStart)));
        setText(this.timerEl, formatClock(round.endsAt - round.startsAt));
      } else {
        setText(this.countdownEl, toStart > -800 ? "GO!" : "");
        const left = round.endsAt - now;
        setText(this.timerEl, formatClock(left));
        this.timerEl.classList.toggle("cb-low", left <= LOW_TIME_MS);
      }
    } else {
      setText(this.timerEl, "");
      setText(this.countdownEl, "");
    }
    while (this.feed.length && now - this.feed[this.feed.length - 1]!.at >= KILLFEED_MS) this.feed.pop()!.el.remove();
    if (this.hazards.size) {
      let changed = false;
      for (const [id, until] of this.hazards) if (now >= until) changed = this.hazards.delete(id) || changed;
      if (changed) this.renderHazard();
    }
  }
}
