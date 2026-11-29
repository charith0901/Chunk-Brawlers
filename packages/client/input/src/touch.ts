/**
 * Mobile touch controls (task I-3). Same `InputSource` shape as the keyboard controller, so
 * client-app can swap sources without other changes.
 *
 * - Virtual joystick: dynamic, it appears where the thumb lands inside `TOUCH_ZONES.joystick`.
 *   Dead zone + analog magnitude (length ≤ 1), resolved camera-relative with `resolveMove`.
 * - Buttons in `TOUCH_ZONES.buttons`: Jump (large), Punch, Grab, Dive. Ground pound is Punch
 *   while airborne (gameplay decides), so it has no button. Taps are latched until sampled,
 *   exactly like the keyboard path.
 * - Build button (task I-4), also in the button zone: sends `place`. Hidden by default; client-app
 *   shows it with `setBuildVisible(true)` or `setInventory(count)` while the player has blocks.
 * - Look: a one-finger drag that starts on the game target (outside stick zone and buttons)
 *   rotates yaw/pitch. Optional auto-follow eases yaw toward the movement direction after
 *   `followDelayMs` without manual look.
 * - Every finger is tracked by `Touch.identifier`, so move, look and press are independent.
 *   `touchcancel`, window blur and the tab going hidden clear everything.
 *
 * Implementation uses TouchEvents (not PointerEvents) because the brief asks for synthetic
 * TouchEvent tests and because `Touch.identifier` gives stable per-finger ids on iOS Safari,
 * where pointer capture across overlapping elements is less reliable.
 */
import type { InputFrame } from "@cb/shared";
import { resolveMove, wrapAngle, yawFromDir } from "./move.js";
import type { InputSource } from "./types.js";

/** A rectangle in viewport fractions (0..1). `x`,`y` are the top-left corner. */
export interface ZoneRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Screen areas owned by the touch controls on touch devices. The UI must keep these free
 * (task U-5). Fractions of the viewport: joystick = left 40% × bottom 45%, buttons = right
 * 40% × bottom 45%.
 */
export const TOUCH_ZONES: Readonly<{ joystick: ZoneRect; buttons: ZoneRect }> = Object.freeze({
  joystick: Object.freeze({ x: 0, y: 0.55, w: 0.4, h: 0.45 }),
  buttons: Object.freeze({ x: 0.6, y: 0.55, w: 0.4, h: 0.45 }),
});

export type TouchButton = "jump" | "punch" | "grab" | "dive" | "place";
const BUTTONS: readonly TouchButton[] = ["jump", "punch", "grab", "dive", "place"];
const LABELS: Readonly<Record<TouchButton, string>> = {
  jump: "JUMP", punch: "PUNCH", grab: "GRAB", dive: "DIVE", place: "BUILD",
};

export interface TouchControlsOptions {
  /** First seq to emit. Default 1. */
  startSeq?: number;
  /** Initial camera look. */
  initialLook?: { yaw: number; pitch: number };
  /** Joystick radius in CSS px: a drag this far is full speed. Default 56. */
  stickRadius?: number;
  /** Dead zone as a fraction of the radius. Default 0.15. */
  deadZone?: number;
  /** Drag-to-look speed in radians per CSS px. Default 0.006. */
  lookSensitivity?: number;
  /** Invert vertical drag-look. Default false. */
  invertY?: boolean;
  /** Pitch is clamped to ±maxPitch radians. Default 1.4. */
  maxPitch?: number;
  /** Ease camera yaw toward the movement direction when not looking manually. Default true. */
  autoFollow?: boolean;
  /** Time without manual look before auto-follow kicks in (ms). Default 1000. */
  followDelayMs?: number;
  /** Auto-follow easing rate (1/s): fraction closed per second is 1 - e^(-rate·t). Default 2.5. */
  followRate?: number;
  /** Don't follow when moving further than this from camera forward (rad), so running toward
   *  the camera doesn't spin it around. Default 3π/4. */
  followMaxAngle?: number;
  /** Clock in ms (tests inject one). Default performance.now. */
  now?: () => number;
}

/**
 * Stick offset in px (screen space, +y down) → local [strafe, forward], length ≤ 1.
 * Inside the dead zone it is [0, 0]; beyond it the magnitude ramps linearly from 0 to 1 at
 * the radius and clamps there.
 */
export function stickVector(dx: number, dy: number, radius: number, deadZone: number): [number, number] {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !(radius > 0)) return [0, 0];
  const px = Math.hypot(dx, dy);
  const dz = Math.min(Math.max(deadZone, 0), 0.99);
  const len = px / radius;
  if (len <= dz || px === 0) return [0, 0];
  const mag = Math.min(1, (len - dz) / (1 - dz));
  return [(dx / px) * mag + 0, (-dy / px) * mag + 0];
}

/** Coarse primary pointer plus touch support: phones and tablets, not touch laptops with a mouse. */
export function isTouchDevice(win: Window = window): boolean {
  const coarse = typeof win.matchMedia === "function" && win.matchMedia("(pointer: coarse)").matches;
  const touch = "ontouchstart" in win || (win.navigator?.maxTouchPoints ?? 0) > 0;
  return coarse && touch;
}

interface StickTouch {
  id: number;
  ox: number;
  oy: number;
  x: number;
  y: number;
}
interface LookTouch {
  id: number;
  x: number;
  y: number;
}

const CSS = `
[data-cb="touch"]{position:fixed;inset:0;pointer-events:none;z-index:20;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
[data-cb="touch"][hidden]{display:none}
[data-cb="touch"] .cbt-zone{position:absolute;pointer-events:none;touch-action:none}
[data-cb="touch"] .cbt-stick-zone{pointer-events:auto}
[data-cb="touch"] .cbt-base{position:fixed;border-radius:50%;background:rgba(255,255,255,.18);border:5px solid rgba(255,255,255,.55);box-shadow:0 4px 0 rgba(0,0,0,.25);display:none}
[data-cb="touch"] .cbt-base.is-on{display:block}
[data-cb="touch"] .cbt-knob{position:absolute;left:50%;top:50%;width:46%;height:46%;margin:-23% 0 0 -23%;border-radius:50%;background:rgba(255,214,51,.85);border:4px solid rgba(255,255,255,.9);box-shadow:0 4px 0 rgba(0,0,0,.3)}
[data-cb="touch"] .cbt-hint{position:absolute;left:calc(14% + env(safe-area-inset-left,0px));bottom:calc(14% + env(safe-area-inset-bottom,0px));width:96px;height:96px;border-radius:50%;border:4px dashed rgba(255,255,255,.35)}
[data-cb="touch"] .cbt-btn{position:absolute;pointer-events:auto;touch-action:none;display:flex;align-items:center;justify-content:center;border-radius:50%;border:4px solid rgba(255,255,255,.85);color:#fff;font-weight:900;letter-spacing:.04em;text-shadow:0 2px 0 rgba(0,0,0,.35);box-shadow:0 6px 0 rgba(0,0,0,.28);opacity:.82;transition:transform 60ms ease-out}
[data-cb="touch"] .cbt-btn.is-down{transform:translateY(4px) scale(.94);box-shadow:0 2px 0 rgba(0,0,0,.28);opacity:1}
[data-cb="touch"] .cbt-jump{width:96px;height:96px;font-size:18px;background:rgba(61,201,92,.78);right:calc(22px + env(safe-area-inset-right,0px));bottom:calc(26px + env(safe-area-inset-bottom,0px))}
[data-cb="touch"] .cbt-punch{width:64px;height:64px;font-size:12px;background:rgba(255,92,72,.78);right:calc(130px + env(safe-area-inset-right,0px));bottom:calc(30px + env(safe-area-inset-bottom,0px))}
[data-cb="touch"] .cbt-grab{width:64px;height:64px;font-size:12px;background:rgba(66,153,255,.78);right:calc(112px + env(safe-area-inset-right,0px));bottom:calc(110px + env(safe-area-inset-bottom,0px))}
[data-cb="touch"] .cbt-place{width:64px;height:64px;font-size:12px;background:rgba(255,170,40,.85);right:calc(204px + env(safe-area-inset-right,0px));bottom:calc(40px + env(safe-area-inset-bottom,0px))}
[data-cb="touch"] .cbt-place[hidden]{display:none}
[data-cb="touch"] .cbt-count{position:absolute;top:-8px;right:-8px;min-width:24px;height:24px;padding:0 5px;border-radius:12px;background:#fff;color:#2b2140;border:3px solid #2b2140;font-size:12px;line-height:18px;text-align:center;text-shadow:none}
[data-cb="touch"] .cbt-count:empty{display:none}
[data-cb="touch"] .cbt-dive{width:64px;height:64px;font-size:12px;background:rgba(176,102,255,.78);right:calc(36px + env(safe-area-inset-right,0px));bottom:calc(136px + env(safe-area-inset-bottom,0px))}
`;

const pct = (f: number): string => `${f * 100}%`;

export class TouchControls implements InputSource {
  /** Root element, marked `data-cb="touch"`. */
  readonly root: HTMLElement;

  private readonly target: HTMLElement;
  private readonly doc: Document;
  private readonly win: Window;
  private readonly now: () => number;
  private readonly radius: number;
  private readonly deadZone: number;
  private readonly sensitivity: number;
  private readonly invertY: boolean;
  private readonly maxPitch: number;
  private readonly followDelayMs: number;
  private readonly followRate: number;
  private readonly followMaxAngle: number;
  /** Auto-follow on/off; can be toggled live (e.g. from a settings menu). */
  autoFollow: boolean;

  private seq: number;
  private lookYaw: number;
  private lookPitch: number;
  private facing: number | null = null;
  private stick: StickTouch | null = null;
  private look: LookTouch | null = null;
  /** identifier → button held by that finger. */
  private readonly held = new Map<number, TouchButton>();
  /** Buttons pressed since the last sample, kept until sampled even if already released. */
  private readonly latched = new Set<TouchButton>();
  private lastManualLook = -Infinity;
  private lastSample: number | null = null;

  private readonly stickZone: HTMLElement;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly buttonEls = new Map<TouchButton, HTMLElement>();
  private readonly buildCount: HTMLElement;
  private disposed = false;

  /**
   * @param target the game surface (canvas). Drags that start on it become look.
   * @param container where the control DOM is created (e.g. the UI overlay root).
   */
  constructor(target: HTMLElement, container: HTMLElement, opts: TouchControlsOptions = {}) {
    this.target = target;
    this.doc = target.ownerDocument;
    this.win = this.doc.defaultView ?? window;
    this.now = opts.now ?? (() => this.win.performance.now());
    this.radius = opts.stickRadius ?? 56;
    this.deadZone = opts.deadZone ?? 0.15;
    this.sensitivity = opts.lookSensitivity ?? 0.006;
    this.invertY = opts.invertY ?? false;
    this.maxPitch = opts.maxPitch ?? 1.4;
    this.autoFollow = opts.autoFollow ?? true;
    this.followDelayMs = opts.followDelayMs ?? 1000;
    this.followRate = opts.followRate ?? 2.5;
    this.followMaxAngle = opts.followMaxAngle ?? (3 * Math.PI) / 4;
    this.seq = opts.startSeq ?? 1;
    this.lookYaw = wrapAngle(opts.initialLook?.yaw ?? 0);
    this.lookPitch = this.clampPitch(opts.initialLook?.pitch ?? 0);

    // ── DOM ──
    const d = this.doc;
    const root = d.createElement("div");
    root.dataset.cb = "touch";
    const style = d.createElement("style");
    style.textContent = CSS;
    root.appendChild(style);

    const zone = (cls: string, r: ZoneRect): HTMLElement => {
      const z = d.createElement("div");
      z.className = `cbt-zone ${cls}`;
      Object.assign(z.style, { left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) });
      root.appendChild(z);
      return z;
    };
    this.stickZone = zone("cbt-stick-zone", TOUCH_ZONES.joystick);
    this.stickZone.dataset.cbTouch = "stick";
    this.hint = d.createElement("div");
    this.hint.className = "cbt-hint";
    this.stickZone.appendChild(this.hint);

    const btnZone = zone("cbt-btn-zone", TOUCH_ZONES.buttons);
    for (const b of BUTTONS) {
      const el = d.createElement("div");
      el.className = `cbt-btn cbt-${b}`;
      el.dataset.cbBtn = b;
      el.textContent = LABELS[b];
      btnZone.appendChild(el);
      this.buttonEls.set(b, el);
    }
    const build = this.buttonEls.get("place")!;
    build.hidden = true;
    this.buildCount = d.createElement("span");
    this.buildCount.className = "cbt-count";
    this.buildCount.dataset.cb = "build-count";
    build.appendChild(this.buildCount);

    this.base = d.createElement("div");
    this.base.className = "cbt-base";
    Object.assign(this.base.style, { width: `${this.radius * 2}px`, height: `${this.radius * 2}px` });
    this.knob = d.createElement("div");
    this.knob.className = "cbt-knob";
    this.base.appendChild(this.knob);
    root.appendChild(this.base);

    container.appendChild(root);
    this.root = root;

    // ── listeners (window, so fingers that slide off their element keep tracking) ──
    const nonPassive: AddEventListenerOptions = { passive: false };
    this.win.addEventListener("touchstart", this.onStart, nonPassive);
    this.win.addEventListener("touchmove", this.onMove, nonPassive);
    this.win.addEventListener("touchend", this.onEnd, nonPassive);
    this.win.addEventListener("touchcancel", this.onCancel);
    this.win.addEventListener("blur", this.onBlur);
    this.doc.addEventListener("visibilitychange", this.onVisibility);
    this.target.addEventListener("contextmenu", this.onContextMenu);
  }

  // ── public API ──

  sample(cameraYaw: number): InputFrame {
    const now = this.now();
    const dtMs = this.lastSample === null ? 0 : Math.min(Math.max(now - this.lastSample, 0), 250);
    this.lastSample = now;

    const camYaw = Number.isFinite(cameraYaw) ? cameraYaw : this.lookYaw;
    const [strafe, forward] = this.stick
      ? stickVector(this.stick.x - this.stick.ox, this.stick.y - this.stick.oy, this.radius, this.deadZone)
      : [0, 0];
    const move = resolveMove(strafe, forward, camYaw);
    const moving = move[0] !== 0 || move[1] !== 0;

    if (moving) this.facing = yawFromDir(move[0], move[1]);
    else if (this.facing === null) this.facing = wrapAngle(camYaw);

    if (
      moving && this.autoFollow && this.look === null && dtMs > 0 &&
      now - this.lastManualLook >= this.followDelayMs
    ) {
      const diff = wrapAngle(this.facing - this.lookYaw);
      if (Math.abs(diff) <= this.followMaxAngle) {
        const alpha = 1 - Math.exp((-this.followRate * dtMs) / 1000);
        this.lookYaw = wrapAngle(this.lookYaw + diff * alpha);
      }
    }

    const frame: InputFrame = {
      seq: this.seq++,
      move,
      yaw: this.facing,
      jump: false,
      punch: false,
      grab: false,
      dive: false,
      place: false,
    };
    for (const b of BUTTONS) frame[b] = this.isActive(b);
    this.latched.clear();
    return frame;
  }

  getLook(): { yaw: number; pitch: number } {
    return { yaw: this.lookYaw, pitch: this.lookPitch };
  }

  /** Overwrite the camera look, e.g. on respawn. */
  setLook(yaw: number, pitch: number): void {
    this.lookYaw = wrapAngle(yaw);
    this.lookPitch = this.clampPitch(pitch);
  }

  /** Show or hide the controls (e.g. hide on the join screen). Hiding also clears input. */
  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
    if (!visible) this.clear();
  }

  /** True while the Build button is shown. */
  get buildVisible(): boolean {
    return !this.buttonEls.get("place")!.hidden;
  }

  /**
   * Show or hide the Build (place) button. Hiding it also releases a finger on it and drops a
   * latched tap, so no `place` leaks out after the inventory runs dry.
   */
  setBuildVisible(visible: boolean): void {
    const el = this.buttonEls.get("place")!;
    el.hidden = !visible;
    if (visible) return;
    for (const [id, b] of [...this.held]) if (b === "place") this.held.delete(id);
    this.latched.delete("place");
    el.classList.remove("is-down");
  }

  /**
   * Convenience for `modeHud.inventory[myId]`: shows the Build button with a count badge while
   * `count > 0`, hides it otherwise (0, undefined, not a number).
   */
  setInventory(count: number | undefined): void {
    const n = typeof count === "number" && Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    this.buildCount.textContent = n > 0 ? String(n) : "";
    this.setBuildVisible(n > 0);
  }

  /** Drop every tracked finger, held and latched button. */
  clear(): void {
    this.stick = null;
    this.look = null;
    this.held.clear();
    this.latched.clear();
    this.base.classList.remove("is-on");
    this.hint.style.visibility = "";
    for (const el of this.buttonEls.values()) el.classList.remove("is-down");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.win.removeEventListener("touchstart", this.onStart);
    this.win.removeEventListener("touchmove", this.onMove);
    this.win.removeEventListener("touchend", this.onEnd);
    this.win.removeEventListener("touchcancel", this.onCancel);
    this.win.removeEventListener("blur", this.onBlur);
    this.doc.removeEventListener("visibilitychange", this.onVisibility);
    this.target.removeEventListener("contextmenu", this.onContextMenu);
    this.clear();
    this.root.remove();
  }

  // ── internals ──

  private clampPitch(p: number): number {
    if (!Number.isFinite(p)) return 0;
    return Math.max(-this.maxPitch, Math.min(this.maxPitch, p));
  }

  private isActive(b: TouchButton): boolean {
    if (this.latched.has(b)) return true;
    for (const h of this.held.values()) if (h === b) return true;
    return false;
  }

  private isTracked(id: number): boolean {
    return this.stick?.id === id || this.look?.id === id || this.held.has(id);
  }

  private releaseButton(id: number): void {
    const b = this.held.get(id);
    if (!b) return;
    this.held.delete(id);
    if (!this.isHeldByOther(b)) this.buttonEls.get(b)?.classList.remove("is-down");
  }

  private isHeldByOther(b: TouchButton): boolean {
    for (const h of this.held.values()) if (h === b) return true;
    return false;
  }

  private placeKnob(): void {
    const s = this.stick;
    if (!s) return;
    let dx = s.x - s.ox;
    let dy = s.y - s.oy;
    const len = Math.hypot(dx, dy);
    if (len > this.radius) {
      dx = (dx / len) * this.radius;
      dy = (dy / len) * this.radius;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  private readonly onStart = (e: TouchEvent): void => {
    if (this.root.hidden) return;
    let took = false;
    for (const t of Array.from(e.changedTouches)) {
      if (this.isTracked(t.identifier)) continue;
      const el = (t.target ?? e.target) as Node | null;
      const elem = el && (el as Element).closest ? (el as Element) : null;
      const btnEl = elem?.closest<HTMLElement>("[data-cb-btn]");
      if (btnEl && this.root.contains(btnEl) && !btnEl.hidden) {
        const b = btnEl.dataset.cbBtn as TouchButton;
        this.held.set(t.identifier, b);
        this.latched.add(b);
        btnEl.classList.add("is-down");
        took = true;
      } else if (elem && this.stickZone.contains(elem)) {
        if (this.stick) continue; // one stick; extra fingers in the zone are ignored
        this.stick = { id: t.identifier, ox: t.clientX, oy: t.clientY, x: t.clientX, y: t.clientY };
        Object.assign(this.base.style, { left: `${t.clientX - this.radius}px`, top: `${t.clientY - this.radius}px` });
        this.knob.style.transform = "translate(0px, 0px)";
        this.base.classList.add("is-on");
        this.hint.style.visibility = "hidden";
        took = true;
      } else if (el && this.target.contains(el)) {
        if (this.look) continue; // one-finger look
        this.look = { id: t.identifier, x: t.clientX, y: t.clientY };
        this.lastManualLook = this.now();
        took = true;
      }
    }
    if (took && e.cancelable) e.preventDefault(); // no scroll, zoom or synthetic mouse events
  };

  private readonly onMove = (e: TouchEvent): void => {
    let took = false;
    for (const t of Array.from(e.changedTouches)) {
      const id = t.identifier;
      if (this.stick?.id === id) {
        this.stick.x = t.clientX;
        this.stick.y = t.clientY;
        this.placeKnob();
        took = true;
      } else if (this.look?.id === id) {
        const dx = t.clientX - this.look.x;
        const dy = t.clientY - this.look.y;
        this.look.x = t.clientX;
        this.look.y = t.clientY;
        if (Number.isFinite(dx) && Number.isFinite(dy) && (dx !== 0 || dy !== 0)) {
          this.lookYaw = wrapAngle(this.lookYaw - dx * this.sensitivity);
          this.lookPitch = this.clampPitch(this.lookPitch + (this.invertY ? dy : -dy) * this.sensitivity);
        }
        this.lastManualLook = this.now();
        took = true;
      } else if (this.held.has(id)) {
        took = true;
      }
    }
    if (took && e.cancelable) e.preventDefault();
  };

  private readonly onEnd = (e: TouchEvent): void => {
    let took = false;
    for (const t of Array.from(e.changedTouches)) {
      const id = t.identifier;
      if (this.stick?.id === id) {
        this.stick = null;
        this.base.classList.remove("is-on");
        this.hint.style.visibility = "";
        took = true;
      } else if (this.look?.id === id) {
        this.look = null;
        this.lastManualLook = this.now();
        took = true;
      } else if (this.held.has(id)) {
        this.releaseButton(id);
        took = true;
      }
    }
    if (took && e.cancelable) e.preventDefault();
  };

  private readonly onCancel = (): void => this.clear();
  private readonly onBlur = (): void => this.clear();
  private readonly onVisibility = (): void => {
    if (this.doc.visibilityState === "hidden") this.clear();
  };
  private readonly onContextMenu = (e: Event): void => e.preventDefault();
}
