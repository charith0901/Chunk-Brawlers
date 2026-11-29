/**
 * U-7 settings panel: a gear button (top-right on every screen) opening a modal with two tabs.
 *  - Profile: name, 12 colour swatches, accessory, CSS voxel preview. Save → onProfile + storage.
 *  - Graphics: quality Low/Medium/High and screen shake. Every change → onGraphics + storage.
 * Keyboard: Tab through controls, arrow keys switch tabs, Escape closes and returns focus to the gear.
 */
import {
  ACCESSORIES, SKIN_COLORS, SKIN_COLOR_NAMES, formatSkin, parseSkin,
  type Accessory,
} from "@cb/shared";
import type { UIContext } from "../context.js";
import { h, setText } from "../dom.js";
import { NAME_MAX, cleanName, hexColor } from "../format.js";
import { GRAPHICS_QUALITIES, type GraphicsQuality, type GraphicsSettings } from "../settings.js";

export type SettingsTab = "profile" | "graphics";

export const ACCESSORY_LABELS: Readonly<Record<Accessory, string>> = {
  none: "None", cap: "Cap", crown: "Crown", visor: "Visor", horns: "Horns", halo: "Halo",
};
const QUALITY_LABELS: Readonly<Record<GraphicsQuality, string>> = { low: "Low", medium: "Medium", high: "High" };
export const GEAR_GLYPH = "⚙";

/** Head + body + accessory, drawn with CSS. Shared by the panel; exported for reuse. */
export function avatarPreview(): { el: HTMLElement; set(colorIndex: number, accessory: Accessory): void } {
  const acc = h("div", { class: "cb-av-acc" });
  const el = h("div", { class: "cb-avatar", attrs: { "data-cb": "preview", role: "img" } }, [
    h("div", { class: "cb-av-head" }, [h("span", { class: "cb-av-eye" }), h("span", { class: "cb-av-eye" }), acc]),
    h("div", { class: "cb-av-body" }, [h("span", { class: "cb-av-arm" }), h("span", { class: "cb-av-arm" })]),
  ]);
  return {
    el,
    set(colorIndex, accessory) {
      el.style.setProperty("--cb-skin", hexColor(SKIN_COLORS[colorIndex] ?? 0));
      el.setAttribute("data-color", String(colorIndex));
      el.setAttribute("data-accessory", accessory);
      acc.className = `cb-av-acc cb-acc-${accessory}`;
      const name = SKIN_COLOR_NAMES[colorIndex] ?? "";
      el.setAttribute("aria-label", `Preview: ${name} brawler${accessory === "none" ? "" : ` with ${ACCESSORY_LABELS[accessory].toLowerCase()}`}`);
    },
  };
}

export class SettingsPanel {
  readonly gear: HTMLButtonElement;
  private modal?: HTMLElement;
  private tab: SettingsTab = "profile";
  private tabs = new Map<SettingsTab, { tab: HTMLButtonElement; panel: HTMLElement }>();
  private draft = { colorIndex: 0, accessory: "none" as Accessory };
  private nameInput?: HTMLInputElement;
  private swatches: HTMLButtonElement[] = [];
  private accButtons: HTMLButtonElement[] = [];
  private qualityButtons: HTMLButtonElement[] = [];
  private shakeBox?: HTMLInputElement;
  private preview = avatarPreview();
  private statusEl?: HTMLElement;
  private readonly onDocKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      this.close();
    }
  };

  constructor(
    private readonly ctx: UIContext,
    private readonly host: HTMLElement,
    /** Called after a profile save (e.g. to mirror the name into the join form). */
    private readonly onSaved: (name: string) => void = () => {},
  ) {
    this.gear = h("button", {
      class: "cb-gear cb-interactive", text: GEAR_GLYPH,
      attrs: {
        type: "button", "data-cb": "gear", "data-zone": "top-right",
        "aria-label": "Settings", title: "Settings", "aria-haspopup": "dialog", "aria-expanded": "false",
      },
      on: { click: () => (this.modal ? this.close() : this.open()) },
    });
    host.append(this.gear);
  }

  get isOpen(): boolean {
    return this.modal !== undefined;
  }

  open(tab: SettingsTab = this.tab): void {
    if (this.modal) {
      this.select(tab);
      return;
    }
    const skin = parseSkin(this.ctx.settings.skin);
    this.draft = { colorIndex: skin.colorIndex, accessory: skin.accessory };
    this.tabs.clear();

    const tabList = h("div", { class: "cb-tabs", attrs: { role: "tablist", "aria-label": "Settings sections" } });
    const body = h("div", { class: "cb-tab-panels" });
    for (const [key, label, build] of [
      ["profile", "Profile", () => this.buildProfile()],
      ["graphics", "Graphics", () => this.buildGraphics()],
    ] as const) {
      const tabBtn = h("button", {
        class: "cb-tab", text: label,
        attrs: { type: "button", role: "tab", id: `cb-tab-${key}`, "aria-controls": `cb-tabpanel-${key}`, "data-tab": key },
        on: { click: () => this.select(key), keydown: (e) => this.tabKey(e) },
      });
      const panel = h("div", {
        class: "cb-tabpanel",
        attrs: { role: "tabpanel", id: `cb-tabpanel-${key}`, "aria-labelledby": `cb-tab-${key}`, "data-tabpanel": key },
      }, build());
      tabList.append(tabBtn);
      body.append(panel);
      this.tabs.set(key, { tab: tabBtn, panel });
    }

    const closeBtn = h("button", {
      class: "cb-btn cb-btn-small cb-close", text: "✕",
      attrs: { type: "button", "aria-label": "Close settings", "data-cb": "settings-close" },
      on: { click: () => this.close() },
    });
    const dialog = h("div", {
      class: "cb-card cb-settings",
      attrs: { role: "dialog", "aria-modal": "true", "aria-labelledby": "cb-settings-title", "data-cb": "settings", tabindex: "-1" },
    }, [
      h("div", { class: "cb-settings-head" }, [h("h2", { class: "cb-set-title", text: "Settings", attrs: { id: "cb-settings-title" } }), closeBtn]),
      tabList,
      body,
    ]);
    this.modal = h("div", {
      class: "cb-modal cb-interactive", attrs: { "data-cb": "settings-modal" },
      on: { click: (e) => { if (e.target === this.modal) this.close(); } },
    }, [dialog]);
    this.host.append(this.modal);
    this.host.ownerDocument.addEventListener("keydown", this.onDocKey);
    this.gear.setAttribute("aria-expanded", "true");
    this.select(tab);
    this.renderProfile();
    this.renderGraphics();
    this.tabs.get(tab)?.tab.focus();
  }

  close(): void {
    if (!this.modal) return;
    const doc = this.host.ownerDocument;
    const active = doc.activeElement;
    const hadFocus = active === null || active === doc.body || this.modal.contains(active);
    doc.removeEventListener("keydown", this.onDocKey);
    this.modal.remove();
    this.modal = undefined;
    this.gear.setAttribute("aria-expanded", "false");
    if (hadFocus) this.gear.focus();
  }

  destroy(): void {
    if (this.modal) {
      this.host.ownerDocument.removeEventListener("keydown", this.onDocKey);
      this.modal.remove();
      this.modal = undefined;
    }
    this.gear.remove();
  }

  private select(tab: SettingsTab): void {
    this.tab = tab;
    for (const [key, { tab: btn, panel }] of this.tabs) {
      const on = key === tab;
      btn.setAttribute("aria-selected", String(on));
      btn.tabIndex = on ? 0 : -1;
      btn.classList.toggle("cb-on", on);
      panel.hidden = !on;
    }
  }

  private tabKey(e: KeyboardEvent): void {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: SettingsTab = this.tab === "profile" ? "graphics" : "profile";
    this.select(next);
    this.tabs.get(next)?.tab.focus();
  }

  // ───── Profile ─────

  private buildProfile(): HTMLElement[] {
    this.nameInput = h("input", {
      class: "cb-input",
      attrs: { type: "text", maxlength: String(NAME_MAX), placeholder: "Your brawler name", autocomplete: "nickname", "data-cb": "profile-name" },
      on: { keydown: (e) => { if (e.key === "Enter") { e.preventDefault(); this.save(); } } },
    });
    this.nameInput.value = this.ctx.settings.name;

    this.swatches = SKIN_COLORS.map((c, i) =>
      h("button", {
        class: "cb-color", attrs: {
          type: "button", role: "radio", "data-color": String(i), title: SKIN_COLOR_NAMES[i] ?? "",
          "aria-label": SKIN_COLOR_NAMES[i] ?? `Colour ${i + 1}`, style: `background:${hexColor(c)}`,
        },
        on: { click: () => this.pickColor(i) },
      }));
    this.accButtons = ACCESSORIES.map((a) =>
      h("button", {
        class: "cb-seg-btn", text: ACCESSORY_LABELS[a],
        attrs: { type: "button", role: "radio", "data-accessory": a },
        on: { click: () => this.pickAccessory(a) },
      }));
    this.statusEl = h("p", { class: "cb-status", attrs: { "data-cb": "profile-status", role: "status" } });

    return [
      h("div", { class: "cb-profile" }, [
        this.preview.el,
        h("div", { class: "cb-profile-fields" }, [
          h("label", { class: "cb-field" }, ["Name", this.nameInput]),
          h("span", { class: "cb-set-label", text: "Colour", attrs: { id: "cb-colour-label" } }),
          h("div", { class: "cb-colors", attrs: { role: "radiogroup", "aria-labelledby": "cb-colour-label", "data-cb": "colors" } }, this.swatches),
        ]),
      ]),
      h("span", { class: "cb-set-label", text: "Accessory", attrs: { id: "cb-acc-label" } }),
      h("div", { class: "cb-seg cb-seg-wrap", attrs: { role: "radiogroup", "aria-labelledby": "cb-acc-label", "data-cb": "accessories" } }, this.accButtons),
      h("div", { class: "cb-row", attrs: { style: "margin-top:12px" } }, [
        h("button", {
          class: "cb-btn cb-btn-go cb-grow", text: "Save",
          attrs: { type: "button", "data-cb": "profile-save" }, on: { click: () => this.save() },
        }),
      ]),
      this.statusEl,
    ];
  }

  private renderProfile(): void {
    const { colorIndex, accessory } = this.draft;
    this.swatches.forEach((b, i) => {
      b.setAttribute("aria-checked", String(i === colorIndex));
      b.classList.toggle("cb-on", i === colorIndex);
    });
    this.accButtons.forEach((b, i) => {
      const on = ACCESSORIES[i] === accessory;
      b.setAttribute("aria-checked", String(on));
      b.classList.toggle("cb-on", on);
    });
    this.preview.set(colorIndex, accessory);
  }

  private pickColor(i: number): void {
    this.draft.colorIndex = i;
    this.renderProfile();
  }

  private pickAccessory(a: Accessory): void {
    this.draft.accessory = a;
    this.renderProfile();
  }

  private save(): void {
    if (!this.nameInput || !this.statusEl) return;
    const name = cleanName(this.nameInput.value);
    if (!name) {
      setText(this.statusEl, "Pick a name first!");
      this.statusEl.classList.add("cb-error");
      this.nameInput.focus();
      return;
    }
    this.nameInput.value = name;
    const skin = formatSkin(this.draft.colorIndex, this.draft.accessory);
    this.ctx.settings.name = name;
    this.ctx.settings.skin = skin;
    this.ctx.persist();
    this.statusEl.classList.remove("cb-error");
    setText(this.statusEl, "Saved!");
    this.ctx.callbacks.onProfile({ name, skin });
    this.onSaved(name);
  }

  // ───── Graphics ─────

  private buildGraphics(): HTMLElement[] {
    this.qualityButtons = GRAPHICS_QUALITIES.map((q) =>
      h("button", {
        class: "cb-seg-btn", text: QUALITY_LABELS[q],
        attrs: { type: "button", role: "radio", "data-quality": q },
        on: { click: () => this.setGraphics({ quality: q }) },
      }));
    this.shakeBox = h("input", { attrs: { type: "checkbox", "data-cb": "shake" } });
    this.shakeBox.addEventListener("change", () => this.setGraphics({ screenShake: this.shakeBox!.checked }));
    return [
      h("span", { class: "cb-set-label", text: "Quality", attrs: { id: "cb-quality-label" } }),
      h("div", { class: "cb-seg", attrs: { role: "radiogroup", "aria-labelledby": "cb-quality-label", "data-cb": "quality" } }, this.qualityButtons),
      h("label", { class: "cb-check", attrs: { style: "margin-top:12px" } }, [this.shakeBox, h("span", { text: "Screen shake" })]),
    ];
  }

  private renderGraphics(): void {
    const g = this.ctx.settings.graphics;
    this.qualityButtons.forEach((b, i) => {
      const on = GRAPHICS_QUALITIES[i] === g.quality;
      b.setAttribute("aria-checked", String(on));
      b.classList.toggle("cb-on", on);
    });
    if (this.shakeBox) this.shakeBox.checked = g.screenShake;
  }

  private setGraphics(patch: Partial<GraphicsSettings>): void {
    const g = { ...this.ctx.settings.graphics, ...patch };
    this.ctx.settings.graphics = g;
    this.ctx.persist();
    this.renderGraphics();
    this.ctx.callbacks.onGraphics({ ...g });
  }
}
