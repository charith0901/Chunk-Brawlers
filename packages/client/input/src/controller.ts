/**
 * Keyboard + mouse → InputFrame sampler (tasks I-1, I-2).
 *
 * - Buttons are "held this frame". A press that starts and ends between two samples is
 *   latched, so it still shows up as held in exactly one frame.
 * - All held input clears on window blur, on the tab going hidden, and (for mouse buttons)
 *   when pointer lock is lost.
 * - Mouse look works only while the target holds pointer lock. A click on the target
 *   requests the lock, and that click is not counted as a punch.
 * - `place` (F / Q / middle mouse, task I-4) uses the same latch. Every frame carries
 *   `place: true|false`; the server ignores it unless the mode gave the player an inventory.
 * - The controller never sends anything. client-app sends `{ t: "input", ...frame }`.
 */
import type { InputFrame } from "@cb/shared";
import { type Action, type Bindings, ACTIONS, makeBindings, mouseCode } from "./bindings.js";
import { resolveMove, wrapAngle, yawFromDir } from "./move.js";
import type { InputSource } from "./types.js";

export interface InputOptions {
  /** Per-action overrides of DEFAULT_BINDINGS. */
  bindings?: Partial<Record<Action, readonly string[]>>;
  /** Mouse look speed in radians per pixel. Default 0.0025. */
  sensitivity?: number;
  /** Invert vertical mouse look. Default false. */
  invertY?: boolean;
  /** Request pointer lock when the target is clicked. Default true. With false, mouse
   *  buttons always count and mouse look is off (use setLook). */
  pointerLock?: boolean;
  /** Pitch is clamped to ±maxPitch radians. Default 1.4 (about 80°). */
  maxPitch?: number;
  /** First seq to emit. Default 1, so it is always above the initial ackSeq of 0. */
  startSeq?: number;
  /** Initial camera look. */
  initialLook?: { yaw: number; pitch: number };
}

export interface InputController extends InputSource {
  /** Live, mutable bindings. Edits take effect immediately. */
  readonly bindings: Bindings;
  /** Overwrite the camera look, e.g. for an auto-follow camera or a respawn. */
  setLook(yaw: number, pitch: number): void;
  /** True while the target holds pointer lock. */
  isLocked(): boolean;
  /** Drop every held and latched input. Also runs on blur and visibility change. */
  clear(): void;
}

const BUTTONS = ["jump", "punch", "grab", "dive", "place"] as const satisfies readonly Action[];

/** Don't steal keys typed into the name field, chat and so on. */
function isTextEntry(t: EventTarget | null): boolean {
  if (!t || typeof (t as Element).tagName !== "string") return false;
  const el = t as HTMLElement;
  const tag = el.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

export function createInput(target: HTMLElement, opts: InputOptions = {}): InputController {
  const doc = target.ownerDocument;
  const win = doc.defaultView ?? window;
  const sensitivity = opts.sensitivity ?? 0.0025;
  const invertY = opts.invertY ?? false;
  const usePointerLock = opts.pointerLock ?? true;
  const maxPitch = opts.maxPitch ?? 1.4;

  const bindings = makeBindings(opts.bindings);
  /** Codes physically down right now. */
  const down = new Set<string>();
  /** Codes pressed since the last sample. Kept until sampled, even if already released. */
  const latched = new Set<string>();

  let seq = opts.startSeq ?? 1;
  let lookYaw = wrapAngle(opts.initialLook?.yaw ?? 0);
  let lookPitch = clampPitch(opts.initialLook?.pitch ?? 0);
  let facing: number | null = null;

  function clampPitch(p: number): number {
    if (!Number.isFinite(p)) return 0;
    return Math.max(-maxPitch, Math.min(maxPitch, p));
  }

  const isLocked = (): boolean => doc.pointerLockElement === target;

  const isBound = (code: string): boolean => ACTIONS.some((a) => bindings[a].includes(code));

  function press(code: string): void {
    down.add(code);
    latched.add(code);
  }

  function clear(): void {
    down.clear();
    latched.clear();
  }

  function clearMouse(): void {
    for (const c of [...down]) if (c.startsWith("Mouse")) down.delete(c);
    for (const c of [...latched]) if (c.startsWith("Mouse")) latched.delete(c);
  }

  // ── listeners ──
  const onKeyDown = (e: KeyboardEvent): void => {
    if (isTextEntry(e.target) || !isBound(e.code)) return;
    e.preventDefault(); // Space scrolling, arrow scrolling
    if (e.repeat && down.has(e.code)) return;
    press(e.code);
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    down.delete(e.code);
  };
  const onMouseDown = (e: MouseEvent): void => {
    if (usePointerLock && !isLocked()) return; // this click only grabs the pointer
    const code = mouseCode(e.button);
    if (!isBound(code)) return;
    e.preventDefault();
    press(code);
  };
  const onMouseUp = (e: MouseEvent): void => {
    down.delete(mouseCode(e.button));
  };
  const onClick = (): void => {
    if (!usePointerLock || isLocked()) return;
    const req = target.requestPointerLock as (() => unknown) | undefined;
    if (typeof req !== "function") return;
    try {
      const p = req.call(target) as Promise<void> | undefined;
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      /* lock refused, e.g. no user gesture: ignore */
    }
  };
  const onMouseMove = (e: MouseEvent): void => {
    if (!usePointerLock || !isLocked()) return;
    const dx = Number.isFinite(e.movementX) ? e.movementX : 0;
    const dy = Number.isFinite(e.movementY) ? e.movementY : 0;
    lookYaw = wrapAngle(lookYaw - dx * sensitivity);
    lookPitch = clampPitch(lookPitch + (invertY ? dy : -dy) * sensitivity);
  };
  const onContextMenu = (e: Event): void => e.preventDefault();
  /** Middle click would start autoscroll (Windows) or paste (Linux); it is "place" here. */
  const onAuxClick = (e: MouseEvent): void => {
    if (e.button === 1) e.preventDefault();
  };
  const onBlur = (): void => clear();
  const onVisibility = (): void => {
    if (doc.visibilityState === "hidden") clear();
  };
  const onLockChange = (): void => {
    if (!isLocked()) clearMouse();
  };

  win.addEventListener("keydown", onKeyDown);
  win.addEventListener("keyup", onKeyUp);
  win.addEventListener("mouseup", onMouseUp);
  win.addEventListener("blur", onBlur);
  doc.addEventListener("visibilitychange", onVisibility);
  doc.addEventListener("pointerlockchange", onLockChange);
  doc.addEventListener("mousemove", onMouseMove);
  target.addEventListener("mousedown", onMouseDown);
  target.addEventListener("click", onClick);
  target.addEventListener("contextmenu", onContextMenu);
  target.addEventListener("auxclick", onAuxClick);

  function active(action: Action): boolean {
    for (const code of bindings[action]) if (down.has(code) || latched.has(code)) return true;
    return false;
  }

  function sample(cameraYaw: number): InputFrame {
    const camYaw = Number.isFinite(cameraYaw) ? cameraYaw : lookYaw;
    const strafe = (active("right") ? 1 : 0) - (active("left") ? 1 : 0);
    const forward = (active("forward") ? 1 : 0) - (active("back") ? 1 : 0);
    const move = resolveMove(strafe, forward, camYaw);

    if (move[0] !== 0 || move[1] !== 0) facing = yawFromDir(move[0], move[1]);
    else if (facing === null) facing = wrapAngle(camYaw);

    const frame: InputFrame = {
      seq: seq++,
      move,
      yaw: facing,
      jump: false,
      punch: false,
      grab: false,
      dive: false,
      place: false,
    };
    for (const b of BUTTONS) frame[b] = active(b);
    latched.clear();
    return frame;
  }

  return {
    bindings,
    sample,
    getLook: () => ({ yaw: lookYaw, pitch: lookPitch }),
    setLook(yaw: number, pitch: number) {
      lookYaw = wrapAngle(yaw);
      lookPitch = clampPitch(pitch);
    },
    isLocked,
    clear,
    dispose() {
      win.removeEventListener("keydown", onKeyDown);
      win.removeEventListener("keyup", onKeyUp);
      win.removeEventListener("mouseup", onMouseUp);
      win.removeEventListener("blur", onBlur);
      doc.removeEventListener("visibilitychange", onVisibility);
      doc.removeEventListener("pointerlockchange", onLockChange);
      doc.removeEventListener("mousemove", onMouseMove);
      target.removeEventListener("mousedown", onMouseDown);
      target.removeEventListener("click", onClick);
      target.removeEventListener("contextmenu", onContextMenu);
      target.removeEventListener("auxclick", onAuxClick);
      if (isLocked()) doc.exitPointerLock?.();
      clear();
    },
  };
}
