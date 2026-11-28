/** U-3 HUD: round timer, own knockback %, killfeed from knockout events, generic modeHud panel. */
import type { ServerMsg } from "@cb/shared";
import type { Screen, UIContext } from "../context.js";
import { h, setChildren, setText } from "../dom.js";
import { dangerLevel, formatClock, knockbackColor, knockoutText, modeName, prettifyId, secondsLeft } from "../format.js";

export const KILLFEED_MAX = 5;
export const KILLFEED_MS = 6_000;
export const HUD_INTERVAL_MS = 200;
/** Timer turns red under this many ms. */
export const LOW_TIME_MS = 10_000;

/** Turns one modeHud value into display nodes. Player ids are shown as names. */
function hudValue(ctx: UIContext, value: unknown, depth = 0): Node | string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string") return ctx.state.names.has(value) ? ctx.name(value) : value;
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(1);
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

export class HudScreen implements Screen {
  private el?: HTMLElement;
  private modeEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private countdownEl!: HTMLElement;
  private kbEl!: HTMLElement;
  private feedEl!: HTMLElement;
  private modeHudEl!: HTMLElement;
  private timer?: ReturnType<typeof setInterval>;
  private feed: Array<{ el: HTMLElement; at: number }> = [];
  private lastKb = -1;

  constructor(private readonly ctx: UIContext) {}

  mount(root: HTMLElement): void {
    this.modeEl = h("div", { class: "cb-hud-mode", attrs: { "data-cb": "mode" } });
    this.timerEl = h("div", { class: "cb-hud-timer", attrs: { "data-cb": "timer" } });
    this.countdownEl = h("div", { class: "cb-hud-countdown", attrs: { "data-cb": "countdown" } });
    this.kbEl = h("div", { class: "cb-hud-kb-value", attrs: { "data-cb": "knockback" } });
    this.feedEl = h("div", { class: "cb-killfeed", attrs: { "data-cb": "killfeed" } });
    this.modeHudEl = h("div", { class: "cb-modehud", attrs: { "data-cb": "modehud" } });
    this.el = h("div", { class: "cb-screen cb-hud", attrs: { "data-screen": "hud" } }, [
      h("div", { class: "cb-hud-top" }, [this.modeEl, this.timerEl]),
      this.countdownEl,
      this.modeHudEl,
      this.feedEl,
      h("div", { class: "cb-hud-kb" }, [h("div", { class: "cb-hud-kb-label", text: "KNOCKBACK" }), this.kbEl]),
    ]);
    root.append(this.el);
    this.feed = [];
    this.lastKb = -1;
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
        this.renderRound();
        this.renderKnockback();
        this.renderModeHud();
        this.tick();
        break;
      case "modeHud":
        this.renderModeHud();
        break;
      case "event":
        if (msg.event.kind === "knockout") this.addKill(msg.event);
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
  }

  private renderRound(): void {
    const round = this.ctx.state.round;
    setText(this.modeEl, round ? modeName(round.modeId) : "");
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
    const data = this.ctx.state.modeHud;
    setChildren(this.modeHudEl, Object.keys(data).length ? [hudList(this.ctx, data)] : []);
  }

  private addKill(ev: Extract<Extract<ServerMsg, { t: "event" }>["event"], { kind: "knockout" }>): void {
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
  }
}
