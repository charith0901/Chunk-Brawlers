// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InputFrame } from "@cb/shared";
import { isClientMsg } from "@cb/shared";
import { createInput, type InputController, type InputOptions } from "./controller.js";
import { DEFAULT_BINDINGS } from "./bindings.js";
import { startSampling } from "./sampler.js";

let target: HTMLElement;
let input: InputController;

const key = (type: "keydown" | "keyup", code: string, init: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init }));
const down = (code: string, init?: KeyboardEventInit) => key("keydown", code, init);
const up = (code: string) => key("keyup", code);
const mouse = (type: "mousedown" | "mouseup", button: number) =>
  (type === "mousedown" ? target : window).dispatchEvent(
    new MouseEvent(type, { button, bubbles: true, cancelable: true }),
  );

function setLocked(el: Element | null): void {
  Object.defineProperty(document, "pointerLockElement", { configurable: true, get: () => el });
  document.dispatchEvent(new Event("pointerlockchange"));
}

function make(opts: InputOptions = {}): InputController {
  input = createInput(target, { pointerLock: false, ...opts });
  return input;
}

/** Every frame must be a valid wire message. */
function sample(yaw = 0): InputFrame {
  const f = input.sample(yaw);
  expect(isClientMsg({ t: "input", ...f })).toBe(true);
  return f;
}

beforeEach(() => {
  target = document.createElement("div");
  document.body.appendChild(target);
});
afterEach(() => {
  input?.dispose();
  target.remove();
  setLocked(null);
});

describe("bindings", () => {
  it("defaults match the brief", () => {
    make();
    expect(input.bindings).toEqual({
      forward: ["KeyW", "ArrowUp"],
      back: ["KeyS", "ArrowDown"],
      left: ["KeyA", "ArrowLeft"],
      right: ["KeyD", "ArrowRight"],
      jump: ["Space"],
      punch: ["Mouse0", "KeyJ"],
      grab: ["Mouse2", "KeyE", "KeyK"],
      dive: ["ShiftLeft", "ShiftRight", "KeyL"],
      place: ["KeyF", "KeyQ", "Mouse1"],
    });
    expect(input.bindings.jump).not.toBe(DEFAULT_BINDINGS.jump); // a copy, safe to mutate
  });

  it.each([
    ["Space", "jump"], ["KeyJ", "punch"], ["KeyE", "grab"], ["KeyK", "grab"],
    ["ShiftLeft", "dive"], ["ShiftRight", "dive"], ["KeyL", "dive"],
    ["KeyF", "place"], ["KeyQ", "place"],
  ] as const)("%s holds %s", (code, action) => {
    make();
    down(code);
    const f = sample();
    expect(f[action]).toBe(true);
    for (const other of ["jump", "punch", "grab", "dive", "place"] as const) if (other !== action) expect(f[other]).toBe(false);
    expect(sample()[action]).toBe(true); // still held
    up(code);
    expect(sample()[action]).toBe(false);
  });

  it.each([
    ["KeyW", 0, -1], ["ArrowUp", 0, -1], ["KeyS", 0, 1], ["ArrowDown", 0, 1],
    ["KeyA", -1, 0], ["ArrowLeft", -1, 0], ["KeyD", 1, 0], ["ArrowRight", 1, 0],
  ] as const)("%s moves toward [%d, %d] at yaw 0", (code, x, z) => {
    make();
    down(code);
    const f = sample(0);
    expect(f.move[0]).toBeCloseTo(x);
    expect(f.move[1]).toBeCloseTo(z);
  });

  it("left mouse punches and right mouse grabs", () => {
    make();
    mouse("mousedown", 0);
    expect(sample().punch).toBe(true);
    mouse("mouseup", 0);
    mouse("mousedown", 2);
    const f = sample();
    expect(f.punch).toBe(false);
    expect(f.grab).toBe(true);
    mouse("mouseup", 2);
    expect(sample().grab).toBe(false);
  });

  it("custom bindings and live edits apply", () => {
    make({ bindings: { jump: ["KeyX"] } });
    down("Space");
    expect(sample().jump).toBe(false);
    down("KeyX");
    expect(sample().jump).toBe(true);
    up("KeyX");
    input.bindings.punch.push("KeyP");
    down("KeyP");
    expect(sample().punch).toBe(true);
  });

  it("two keys on one action: releasing one keeps it held", () => {
    make();
    down("KeyE");
    down("KeyK");
    up("KeyE");
    expect(sample().grab).toBe(true);
    up("KeyK");
    expect(sample().grab).toBe(false);
  });

  it("ignores keys typed into text fields and unbound keys", () => {
    make();
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", bubbles: true }));
    expect(sample().jump).toBe(false);
    field.remove();
    down("KeyZ");
    expect(sample()).toMatchObject({ move: [0, 0], jump: false, punch: false, grab: false, dive: false });
  });

  it("prevents default for bound keys only (no Space page scroll)", () => {
    make();
    const space = new KeyboardEvent("keydown", { code: "Space", cancelable: true });
    window.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(true);
    const tab = new KeyboardEvent("keydown", { code: "Tab", cancelable: true });
    window.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
  });
});

describe("tap latch", () => {
  it("a key pressed and released between samples shows for exactly one frame", () => {
    make();
    down("Space");
    up("Space");
    expect(sample().jump).toBe(true);
    expect(sample().jump).toBe(false);
  });

  it("works for mouse taps and movement taps", () => {
    make();
    mouse("mousedown", 0);
    mouse("mouseup", 0);
    down("KeyW");
    up("KeyW");
    const f = sample(0);
    expect(f.punch).toBe(true);
    expect(f.move[1]).toBeCloseTo(-1);
    const g = sample(0);
    expect(g.punch).toBe(false);
    expect(g.move).toEqual([0, 0]);
  });

  it("auto-repeat keydowns do not re-latch after release", () => {
    make();
    down("KeyJ");
    down("KeyJ", { repeat: true });
    expect(sample().punch).toBe(true);
    up("KeyJ");
    expect(sample().punch).toBe(false);
  });
});

describe("place (I-4)", () => {
  it("every frame carries place: false when idle", () => {
    make();
    const f = sample();
    expect(f).toHaveProperty("place", false);
    expect(Object.keys(f)).toContain("place");
  });

  it("F and Q are latched like the other buttons: a quick tap shows for exactly one frame", () => {
    make();
    for (const code of ["KeyF", "KeyQ"]) {
      down(code);
      up(code);
      expect(sample().place).toBe(true);
      expect(sample().place).toBe(false);
    }
  });

  it("F/Q prevent default and auto-repeat does not re-latch after release", () => {
    make();
    const ev = new KeyboardEvent("keydown", { code: "KeyF", cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    down("KeyF", { repeat: true });
    up("KeyF");
    expect(sample().place).toBe(true);
    expect(sample().place).toBe(false);
  });

  it("place does not leak into the other buttons, and blur clears it", () => {
    make();
    down("KeyQ");
    expect(sample()).toMatchObject({ place: true, jump: false, punch: false, grab: false, dive: false });
    window.dispatchEvent(new Event("blur"));
    expect(sample().place).toBe(false);
  });

  it("middle mouse places while pointer-locked, and is latched", () => {
    make({ pointerLock: true });
    setLocked(target);
    mouse("mousedown", 1);
    mouse("mouseup", 1);
    const f = sample();
    expect(f.place).toBe(true);
    expect(f.punch).toBe(false);
    expect(f.grab).toBe(false);
    expect(sample().place).toBe(false);
    mouse("mousedown", 1);
    expect(sample().place).toBe(true);
    setLocked(null); // losing the lock releases it
    expect(sample().place).toBe(false);
  });

  it("middle mouse does nothing before pointer lock", () => {
    make({ pointerLock: true });
    mouse("mousedown", 1);
    mouse("mouseup", 1);
    expect(sample().place).toBe(false);
  });

  it("middle click's default (autoscroll / paste) is prevented", () => {
    make({ pointerLock: true });
    setLocked(target);
    const md = new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true });
    target.dispatchEvent(md);
    expect(md.defaultPrevented).toBe(true);
    const aux = new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true });
    target.dispatchEvent(aux);
    expect(aux.defaultPrevented).toBe(true);
  });

  it("place can be rebound like any action", () => {
    make({ bindings: { place: ["KeyR"] } });
    down("KeyF");
    expect(sample().place).toBe(false);
    down("KeyR");
    expect(sample().place).toBe(true);
  });
});

describe("clearing", () => {
  it("window blur clears held and latched input", () => {
    make();
    down("KeyW");
    down("Space");
    up("Space");
    window.dispatchEvent(new Event("blur"));
    expect(sample()).toMatchObject({ move: [0, 0], jump: false });
  });

  it("tab going hidden clears held input", () => {
    make();
    down("KeyD");
    mouse("mousedown", 0);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    expect(sample()).toMatchObject({ move: [0, 0], punch: false });
  });

  it("visibilitychange to visible keeps input", () => {
    make();
    down("KeyD");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(sample().move[0]).toBeCloseTo(1);
  });

  it("dispose removes all listeners", () => {
    make();
    input.dispose();
    down("Space");
    expect(sample().jump).toBe(false);
  });
});

describe("camera-relative move", () => {
  it.each([
    [0, 0, -1],
    [Math.PI / 2, -1, 0],
    [Math.PI, 0, 1],
  ])("W at yaw %d resolves to [%d, %d]", (yaw, x, z) => {
    make();
    down("KeyW");
    const f = sample(yaw);
    expect(f.move[0]).toBeCloseTo(x, 9);
    expect(f.move[1]).toBeCloseTo(z, 9);
  });

  it("D at yaw π/2 is -Z and at π is -X", () => {
    make();
    down("KeyD");
    let f = sample(Math.PI / 2);
    expect(f.move[0]).toBeCloseTo(0, 9);
    expect(f.move[1]).toBeCloseTo(-1, 9);
    f = sample(Math.PI);
    expect(f.move[0]).toBeCloseTo(-1, 9);
    expect(f.move[1]).toBeCloseTo(0, 9);
  });

  it("diagonals are clamped to length 1 and pass isClientMsg", () => {
    make();
    down("KeyW");
    down("KeyD");
    for (const yaw of [0, 0.3, Math.PI / 4, Math.PI / 2, 2.5, Math.PI, -1.9, 100]) {
      const f = sample(yaw);
      expect(Math.hypot(...f.move)).toBeLessThanOrEqual(1);
      expect(Math.hypot(...f.move)).toBeCloseTo(1, 9);
    }
  });

  it("opposite keys cancel", () => {
    make();
    down("KeyW");
    down("KeyS");
    down("KeyA");
    down("KeyD");
    expect(sample(1.2).move).toEqual([0, 0]);
  });

  it("facing follows movement and is kept while idle", () => {
    make();
    expect(sample(0.5).yaw).toBeCloseTo(0.5); // idle first frame faces the camera
    down("KeyA"); // left at yaw 0 = -X, facing π/2
    expect(sample(0).yaw).toBeCloseTo(Math.PI / 2);
    up("KeyA");
    expect(sample(2).yaw).toBeCloseTo(Math.PI / 2);
  });

  it("non-finite camera yaw falls back to look yaw and stays valid", () => {
    make({ initialLook: { yaw: Math.PI, pitch: 0 } });
    down("KeyW");
    const f = sample(NaN);
    expect(f.move[1]).toBeCloseTo(1);
  });
});

describe("seq", () => {
  it("starts at 1 and increases by 1 every sample", () => {
    make();
    let prev = 0;
    for (let i = 0; i < 50; i++) {
      const f = sample();
      expect(Number.isInteger(f.seq)).toBe(true);
      expect(f.seq).toBe(prev + 1);
      prev = f.seq;
    }
  });

  it("honours startSeq", () => {
    make({ startSeq: 42 });
    expect(sample().seq).toBe(42);
    expect(sample().seq).toBe(43);
  });
});

describe("pointer lock look", () => {
  const move = (movementX: number, movementY: number) =>
    target.dispatchEvent(new MouseEvent("mousemove", { movementX, movementY, bubbles: true }));

  it("clicking requests pointer lock and that click is not a punch", () => {
    make({ pointerLock: true });
    const req = vi.fn();
    (target as unknown as { requestPointerLock: () => void }).requestPointerLock = req;
    mouse("mousedown", 0);
    mouse("mouseup", 0);
    target.dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true }));
    expect(req).toHaveBeenCalledOnce();
    expect(sample().punch).toBe(false);
  });

  it("while locked, mouse buttons punch and mouse movement turns the camera", () => {
    make({ pointerLock: true, sensitivity: 0.01 });
    setLocked(target);
    expect(input.isLocked()).toBe(true);
    mouse("mousedown", 0);
    expect(sample().punch).toBe(true);
    move(10, 0); // right → yaw decreases
    move(0, -20); // up → pitch increases
    const look = input.getLook();
    expect(look.yaw).toBeCloseTo(-0.1);
    expect(look.pitch).toBeCloseTo(0.2);
  });

  it("clamps pitch and supports invertY", () => {
    make({ pointerLock: true, sensitivity: 0.01, maxPitch: 1, invertY: true });
    setLocked(target);
    move(0, 1000);
    expect(input.getLook().pitch).toBe(1);
  });

  it("ignores mouse movement when not locked", () => {
    make({ pointerLock: true });
    move(500, 500);
    expect(input.getLook()).toEqual({ yaw: 0, pitch: 0 });
  });

  it("losing the lock releases held mouse buttons", () => {
    make({ pointerLock: true });
    setLocked(target);
    mouse("mousedown", 2);
    down("KeyW");
    setLocked(null);
    const f = sample(0);
    expect(f.grab).toBe(false);
    expect(f.move[1]).toBeCloseTo(-1);
  });

  it("setLook wraps yaw and clamps pitch", () => {
    make({ maxPitch: 1 });
    input.setLook(3 * Math.PI, 5);
    expect(input.getLook().yaw).toBeCloseTo(Math.PI);
    expect(input.getLook().pitch).toBe(1);
  });
});

describe("startSampling", () => {
  it("samples at INPUT_RATE and stops", () => {
    vi.useFakeTimers();
    try {
      make();
      const frames: InputFrame[] = [];
      const stop = startSampling(input, () => 0, (f) => frames.push(f));
      vi.advanceTimersByTime(1000);
      expect(frames.length).toBeGreaterThanOrEqual(29);
      expect(frames.length).toBeLessThanOrEqual(30);
      stop();
      vi.advanceTimersByTime(1000);
      expect(frames.length).toBeLessThanOrEqual(30);
      frames.forEach((f, i) => expect(f.seq).toBe(i + 1));
    } finally {
      vi.useRealTimers();
    }
  });
});
