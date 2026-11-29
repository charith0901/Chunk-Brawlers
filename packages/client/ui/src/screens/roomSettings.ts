/**
 * U-7 "Room settings" section of the lobby panel. The host gets live controls (every change calls
 * onRoomSettings with just that field); everyone else gets a one-line summary.
 * Controls are built once and updated in place, so keyboard focus survives lobby broadcasts.
 */
import {
  MAX_PLAYERS, MIN_ROOM_PLAYERS, ROUND_COUNTS,
  type ModeSelection, type RoomSettings, type RoundLength,
} from "@cb/shared";
import type { UIContext } from "../context.js";
import { h, setText } from "../dom.js";

/** Modes offered as pool checkboxes (the server registry); ids only in modePool are appended. */
export const ROOM_MODE_IDS: readonly string[] = [
  "last-block-standing", "king-of-the-hill", "dig-down", "meteor-shower", "hot-potato", "bridge-rush", "builder-panic",
];

export const ROUND_LENGTH_LABELS: Readonly<Record<RoundLength, string>> = { short: "Short", normal: "Normal", long: "Long" };
export const SELECTION_LABELS: Readonly<Record<ModeSelection, string>> = { vote: "Vote", host: "Host picks", random: "Random" };
export const LOCK_GLYPH = "🔒";

/** "5 rounds · Normal · Vote · 4 modes · 3/8 · 🔒" */
export function settingsSummary(s: RoomSettings, players: number): string {
  const parts = [
    `${s.rounds} round${s.rounds === 1 ? "" : "s"}`,
    ROUND_LENGTH_LABELS[s.roundLength],
    SELECTION_LABELS[s.selection],
    `${s.modePool.length} mode${s.modePool.length === 1 ? "" : "s"}`,
    `${players}/${s.maxPlayers}`,
  ];
  if (s.locked) parts.push(LOCK_GLYPH);
  return parts.join(" · ");
}

interface Segment<T> {
  el: HTMLElement;
  set(value: T): void;
}

function segmented<T extends string | number>(
  label: string, key: string, options: ReadonlyArray<{ value: T; text: string }>, pick: (v: T) => void,
): Segment<T> {
  const buttons = options.map((o) =>
    h("button", {
      class: "cb-seg-btn", text: o.text,
      attrs: { type: "button", "data-value": String(o.value), "aria-pressed": "false" },
      on: { click: () => pick(o.value) },
    }),
  );
  const el = h("div", { class: "cb-set-row" }, [
    h("span", { class: "cb-set-label", text: label, attrs: { id: `cb-set-${key}` } }),
    h("div", { class: "cb-seg", attrs: { role: "group", "aria-labelledby": `cb-set-${key}`, "data-set": key } }, buttons),
  ]);
  return {
    el,
    set(value) {
      buttons.forEach((b, i) => {
        const on = options[i]!.value === value;
        b.setAttribute("aria-pressed", String(on));
        b.classList.toggle("cb-on", on);
      });
    },
  };
}

function toggle(label: string, key: string, change: (on: boolean) => void): { el: HTMLElement; box: HTMLInputElement } {
  const box = h("input", { attrs: { type: "checkbox", "data-set": key } });
  box.addEventListener("change", () => change(box.checked));
  return { el: h("label", { class: "cb-check" }, [box, h("span", { text: label })]), box };
}

export class RoomSettingsSection {
  readonly el: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly editor: HTMLElement;
  private readonly rounds: Segment<number>;
  private readonly length: Segment<RoundLength>;
  private readonly selection: Segment<ModeSelection>;
  private readonly poolEl: HTMLElement;
  private readonly pool = new Map<string, HTMLInputElement>();
  private readonly maxValue: HTMLElement;
  private readonly maxDown: HTMLButtonElement;
  private readonly maxUp: HTMLButtonElement;
  private readonly locked: HTMLInputElement;
  private readonly hostCanStart: HTMLInputElement;
  /** Last known settings, with this client's own changes applied optimistically. */
  private current?: RoomSettings;
  private players = 0;

  constructor(private readonly ctx: UIContext) {
    this.summary = h("p", { class: "cb-set-summary", attrs: { "data-cb": "settings-summary" } });

    this.rounds = segmented("Rounds", "rounds", ROUND_COUNTS.map((n) => ({ value: n as number, text: String(n) })), (v) =>
      this.change({ rounds: v as RoomSettings["rounds"] }));
    this.length = segmented("Round length", "roundLength",
      (Object.keys(ROUND_LENGTH_LABELS) as RoundLength[]).map((v) => ({ value: v, text: ROUND_LENGTH_LABELS[v] })),
      (v) => this.change({ roundLength: v }));
    this.selection = segmented("Selection", "selection",
      (Object.keys(SELECTION_LABELS) as ModeSelection[]).map((v) => ({ value: v, text: SELECTION_LABELS[v] })),
      (v) => this.change({ selection: v }));

    this.poolEl = h("div", { class: "cb-pool", attrs: { role: "group", "aria-labelledby": "cb-set-pool", "data-set": "modePool" } });

    this.maxDown = h("button", {
      class: "cb-seg-btn cb-step-btn", text: "−", attrs: { type: "button", "aria-label": "Fewer players", "data-cb": "max-down" },
      on: { click: () => this.stepMax(-1) },
    });
    this.maxUp = h("button", {
      class: "cb-seg-btn cb-step-btn", text: "+", attrs: { type: "button", "aria-label": "More players", "data-cb": "max-up" },
      on: { click: () => this.stepMax(1) },
    });
    this.maxValue = h("span", { class: "cb-step-value", attrs: { "data-cb": "max-value", "aria-live": "polite" } });

    const lock = toggle("Lock room", "locked", (on) => this.change({ locked: on }));
    const start = toggle("Host can start", "hostCanStart", (on) => this.change({ hostCanStart: on }));
    this.locked = lock.box;
    this.hostCanStart = start.box;

    this.editor = h("div", { class: "cb-set-editor", attrs: { "data-cb": "settings-editor" } }, [
      this.rounds.el,
      this.length.el,
      h("div", { class: "cb-set-row cb-set-col" }, [h("span", { class: "cb-set-label", text: "Mode pool", attrs: { id: "cb-set-pool" } }), this.poolEl]),
      this.selection.el,
      h("div", { class: "cb-set-row" }, [
        h("span", { class: "cb-set-label", text: "Max players", attrs: { id: "cb-set-max" } }),
        h("div", { class: "cb-seg", attrs: { role: "group", "aria-labelledby": "cb-set-max", "data-set": "maxPlayers" } }, [
          this.maxDown, this.maxValue, this.maxUp,
        ]),
      ]),
      h("div", { class: "cb-row" }, [lock.el, start.el]),
    ]);

    this.el = h("section", { class: "cb-room-settings", attrs: { "data-cb": "room-settings", "aria-labelledby": "cb-set-title" } }, [
      h("h3", { class: "cb-set-title", text: "Room settings", attrs: { id: "cb-set-title" } }),
      this.summary,
      this.editor,
    ]);
  }

  /** Re-sync from the latest lobby message. Hidden when the server sends no settings. */
  render(): void {
    const { lobby, playerId } = this.ctx.state;
    const s = lobby?.settings;
    this.el.hidden = !s;
    if (!s || !lobby) return;
    this.current = { ...s, modePool: [...s.modePool] };
    this.players = lobby.players.length;
    const host = playerId !== undefined && lobby.hostId === playerId;
    this.summary.hidden = host;
    this.editor.hidden = !host;
    setText(this.summary, settingsSummary(s, this.players));
    if (host) this.renderEditor();
  }

  private minPlayers(): number {
    return Math.max(MIN_ROOM_PLAYERS, this.players);
  }

  private renderEditor(): void {
    const s = this.current;
    if (!s) return;
    this.rounds.set(s.rounds);
    this.length.set(s.roundLength);
    this.selection.set(s.selection);

    const ids = [...ROOM_MODE_IDS, ...s.modePool.filter((id) => !ROOM_MODE_IDS.includes(id))];
    if (ids.some((id) => !this.pool.has(id))) {
      this.pool.clear();
      this.poolEl.replaceChildren(
        ...ids.map((id) => {
          const box = h("input", { attrs: { type: "checkbox", "data-mode": id } });
          box.addEventListener("change", () => this.toggleMode(id, box));
          this.pool.set(id, box);
          return h("label", { class: "cb-check" }, [box, h("span", { text: this.ctx.modeName(id) })]);
        }),
      );
    }
    const checked = s.modePool.length;
    for (const [id, box] of this.pool) {
      box.checked = s.modePool.includes(id);
      const last = box.checked && checked <= 1;
      box.disabled = last;
      if (last) box.title = "At least one mode must stay on";
      else box.removeAttribute("title");
    }

    setText(this.maxValue, String(s.maxPlayers));
    this.maxDown.disabled = s.maxPlayers <= this.minPlayers();
    this.maxUp.disabled = s.maxPlayers >= MAX_PLAYERS;
    this.locked.checked = s.locked;
    this.hostCanStart.checked = s.hostCanStart;
  }

  private change(partial: Partial<RoomSettings>): void {
    if (!this.current) return;
    this.current = { ...this.current, ...partial };
    this.renderEditor();
    this.ctx.callbacks.onRoomSettings(partial);
  }

  private toggleMode(id: string, box: HTMLInputElement): void {
    if (!this.current) return;
    const pool = this.current.modePool;
    if (!box.checked && pool.length <= 1 && pool.includes(id)) {
      box.checked = true; // the last mode can't be switched off
      return;
    }
    const wanted = new Set(box.checked ? [...pool, id] : pool.filter((m) => m !== id));
    const order = [...this.pool.keys()];
    this.change({ modePool: order.filter((m) => wanted.has(m)) });
  }

  private stepMax(delta: number): void {
    if (!this.current) return;
    const next = Math.min(MAX_PLAYERS, Math.max(this.minPlayers(), this.current.maxPlayers + delta));
    if (next !== this.current.maxPlayers) this.change({ maxPlayers: next });
  }
}
