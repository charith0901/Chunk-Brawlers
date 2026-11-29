/**
 * U-3 / U-4 HUD: round timer, own knockback %, killfeed, and the mode HUD driven by `ModeHudData`
 * (status line, highlighted player, live mini scoreboard). `visuals` belong to the renderer and are
 * never shown. Other keys are hidden unless the page URL has `?debug=hud`.
 *
 * Layout (U-5): every part sits in `.cb-hud-band` with a `data-zone` saying where it is placed.
 * On desktop the band is `display: contents` and the parts are pinned to corners. With the touch
 * layout (`.cb-layout-touch`, see ui.ts) the band becomes a grid in the top 55% of the screen, so
 * nothing covers the joystick / button zones. See styles.ts "Touch layout".
 */
import type { GameEvent, ServerMsg } from "@cb/shared";
import type { Screen, UIContext } from "../context.js";
import { h, setChildren, setText } from "../dom.js";
import {
  CROWN, HAZARD_GLYPH, MODE_INFO, dangerLevel, formatClock, formatScore, knockbackColor, knockoutText,
  prettifyId, secondsLeft,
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
export const HUD_KEYS: ReadonlySet<string> = new Set(["visuals", "scores", "scoreLabel", "scoreTarget", "status", "highlightId", "highlightLabel"]);

export interface ParsedModeHud {
  status?: string;
  /** Sorted best first (ties: id order, so rows don't jump around). */
  scores: Array<{ id: string; score: number }>;
  scoreLabel?: string;
  scoreTarget?: number;
  highlightId?: string;
  /** Words after the name, e.g. "is King" (ModeHudData.highlightLabel; overrides MODE_INFO). */
  highlightLabel?: string;
  extras: Record<string, unknown>;
}

const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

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
  private timer?: ReturnType<typeof setInterval>;
  private feed: Array<{ el: HTMLElement; at: number }> = [];
  /** Active hazard warnings: id → time they stop showing. */
  private hazards = new Map<number, number>();
  private lastKb = -1;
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
    this.kbWrapEl = h("div", { class: "cb-hud-kb" }, [h("div", { class: "cb-hud-kb-label", text: "KNOCKBACK" }), this.kbEl]);
    this.feedEl = h("div", { class: "cb-killfeed", attrs: { "data-cb": "killfeed" } });
    this.boardEl = h("div", { class: "cb-scoreboard", attrs: { "data-cb": "scoreboard", hidden: "" } });
    this.debugEl = h("div", { class: "cb-modehud", attrs: { "data-cb": "modehud-debug", hidden: "" } });
    this.bandEl = h("div", { class: "cb-hud-band", attrs: { "data-cb": "band" } }, [
      this.kbWrapEl,
      h("div", { class: "cb-hud-top", attrs: { "data-zone": "top-centre" } }, [
        this.modeEl, this.timerEl, this.statusEl, this.highlightEl, this.hazardEl,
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
    this.renderHighlight(hud.highlightId, hud.highlightLabel);
    this.renderScoreboard(hud);
    const showDebug = this.debug && Object.keys(hud.extras).length > 0;
    setChildren(this.debugEl, showDebug ? [hudList(this.ctx, hud.extras)] : []);
    this.debugEl.hidden = !showDebug;
  }

  private renderHighlight(id: string | undefined, label?: string): void {
    this.highlightEl.hidden = id === undefined;
    this.highlightEl.classList.toggle("cb-me", id !== undefined && id === this.ctx.state.playerId);
    if (id === undefined) {
      setChildren(this.highlightEl, []);
      this.highlightEl.removeAttribute("data-player");
      return;
    }
    const modeId = this.ctx.state.round?.modeId;
    const verb = label ?? (modeId !== undefined ? MODE_INFO[modeId]?.highlight : undefined);
    this.highlightEl.setAttribute("data-player", id);
    setChildren(this.highlightEl, [
      h("span", { class: "cb-crown", text: CROWN, attrs: { "aria-hidden": "true" } }),
      " ",
      h("span", { class: "cb-hud-highlight-text", text: verb ? `${this.ctx.name(id)} ${verb}` : this.ctx.name(id) }),
    ]);
  }

  private renderScoreboard(hud: ParsedModeHud): void {
    const { scores, scoreTarget, highlightId } = hud;
    this.boardEl.hidden = scores.length === 0;
    if (scores.length === 0) {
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
    const el = h("div", { class: `cb-kill${involved ? " cb-me" : ""}`, text: knockoutText(ev, this.ctx.name) });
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
