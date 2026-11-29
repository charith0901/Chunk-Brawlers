// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InputFrame } from "@cb/shared";
import { isClientMsg } from "@cb/shared";
import { TOUCH_ZONES, TouchControls, type TouchControlsOptions, isTouchDevice, stickVector } from "./touch.js";
import { createInputForDevice } from "./device.js";
import { resolveMove, wrapAngle } from "./move.js";

let canvas: HTMLElement;
let overlay: HTMLElement;
let tc: TouchControls;
let clock = 0;

const R = 50; // stick radius used in tests
const DZ = 0.2;

function make(opts: TouchControlsOptions = {}): TouchControls {
  tc = new TouchControls(canvas, overlay, { stickRadius: R, deadZone: DZ, now: () => clock, ...opts });
  return tc;
}

/** Every frame must be a valid wire message. */
function sample(yaw = 0): InputFrame {
  const f = tc.sample(yaw);
  expect(isClientMsg({ t: "input", ...f })).toBe(true);
  return f;
}

type Kind = "touchstart" | "touchmove" | "touchend" | "touchcancel";
function fire(type: Kind, id: number, el: Element, x = 0, y = 0): TouchEvent {
  const t = new Touch({ identifier: id, target: el, clientX: x, clientY: y });
  const ev = new TouchEvent(type, {
    bubbles: true,
    cancelable: true,
    touches: type === "touchend" || type === "touchcancel" ? [] : [t],
    targetTouches: [t],
    changedTouches: [t],
  });
  el.dispatchEvent(ev);
  return ev;
}

const stickZone = (): HTMLElement => tc.root.querySelector<HTMLElement>('[data-cb-touch="stick"]')!;
const btn = (b: string): HTMLElement => tc.root.querySelector<HTMLElement>(`[data-cb-btn="${b}"]`)!;

/** Put a thumb on the stick at (100, 600) and drag it by (dx, dy). */
function stick(id: number, dx: number, dy: number): void {
  fire("touchstart", id, stickZone(), 100, 600);
  fire("touchmove", id, stickZone(), 100 + dx, 600 + dy);
}

beforeEach(() => {
  clock = 0;
  canvas = document.createElement("canvas");
  overlay = document.createElement("div");
  document.body.append(canvas, overlay);
});

afterEach(() => {
  tc?.dispose();
  canvas.remove();
  overlay.remove();
});

describe("stickVector", () => {
  it("is zero inside the dead zone", () => {
    expect(stickVector(0, 0, R, DZ)).toEqual([0, 0]);
    expect(stickVector(R * DZ * 0.99, 0, R, DZ)).toEqual([0, 0]);
    expect(stickVector(0, -R * DZ, R, DZ)).toEqual([0, 0]);
  });

  it("ramps magnitude from 0 at the dead zone to 1 at the radius", () => {
    const half = R * (DZ + (1 - DZ) / 2);
    const [s, f] = stickVector(0, -half, R, DZ); // up = forward
    expect(s).toBe(0);
    expect(f).toBeCloseTo(0.5, 9);
    expect(stickVector(R, 0, R, DZ)[0]).toBeCloseTo(1, 9);
  });

  it("clamps length to 1 beyond the radius, keeping direction", () => {
    const [s, f] = stickVector(300, 300, R, DZ);
    expect(Math.hypot(s, f)).toBeCloseTo(1, 9);
    expect(s).toBeCloseTo(Math.SQRT1_2, 9);
    expect(f).toBeCloseTo(-Math.SQRT1_2, 9); // down = back
  });

  it("rejects non-finite input", () => {
    expect(stickVector(NaN, 1, R, DZ)).toEqual([0, 0]);
    expect(stickVector(1, 1, 0, DZ)).toEqual([0, 0]);
  });
});

describe("TouchControls DOM", () => {
  it("builds a data-cb=touch root with four buttons inside the container, and removes it on dispose", () => {
    make();
    expect(overlay.querySelector('[data-cb="touch"]')).toBe(tc.root);
    for (const b of ["jump", "punch", "grab", "dive"]) expect(btn(b)).toBeTruthy();
    expect(tc.root.querySelector("style")?.textContent).toContain(".cbt-jump");
    tc.dispose();
    expect(overlay.querySelector('[data-cb="touch"]')).toBeNull();
  });

  it("exports the layout zones as viewport fractions (bottom-left / bottom-right, 40% × 45%)", () => {
    expect(TOUCH_ZONES.joystick).toEqual({ x: 0, y: 0.55, w: 0.4, h: 0.45 });
    expect(TOUCH_ZONES.buttons).toEqual({ x: 0.6, y: 0.55, w: 0.4, h: 0.45 });
    make();
    expect(stickZone().style.left).toBe("0%");
    expect(stickZone().style.width).toBe("40%");
  });
});

describe("joystick", () => {
  it("is idle with a thumb resting in the dead zone", () => {
    make();
    stick(1, R * DZ * 0.5, 0);
    expect(sample().move).toEqual([0, 0]);
  });

  it("outputs analog magnitude and clamps to length 1", () => {
    make();
    stick(1, 0, -R * (DZ + (1 - DZ) / 2));
    const half = sample().move;
    expect(Math.hypot(...half)).toBeCloseTo(0.5, 9);
    fire("touchmove", 1, stickZone(), 100 + 400, 600 - 400);
    const full = sample().move;
    expect(Math.hypot(...full)).toBeLessThanOrEqual(1);
    expect(Math.hypot(...full)).toBeCloseTo(1, 9);
  });

  it("is camera-relative, exactly like the keyboard path", () => {
    make();
    stick(1, 0, -R); // full forward
    expect(sample(0).move).toEqual([0, -1]); // yaw 0 looks -Z
    expect(sample(Math.PI / 2).move).toEqual([-1, 0]); // yaw π/2 looks -X
    expect(sample(Math.PI).move).toEqual([0, 1]);
    fire("touchmove", 1, stickZone(), 100 + R, 600); // full right
    expect(sample(0).move).toEqual([1, 0]);
    fire("touchmove", 1, stickZone(), 100 + 30, 600 - 30);
    const [s, f] = stickVector(30, -30, R, DZ);
    expect(sample(0.7).move).toEqual(resolveMove(s, f, 0.7));
  });

  it("stops when the thumb lifts, and faces the last move direction", () => {
    make();
    stick(1, R, 0);
    const moving = sample(0);
    fire("touchend", 1, stickZone(), 100 + R, 600);
    const idle = sample(0);
    expect(idle.move).toEqual([0, 0]);
    expect(idle.yaw).toBeCloseTo(moving.yaw, 12);
    expect(idle.yaw).toBeCloseTo(-Math.PI / 2, 12);
  });

  it("prevents default scrolling on the touches it takes", () => {
    make();
    expect(fire("touchstart", 1, stickZone(), 100, 600).defaultPrevented).toBe(true);
  });
});

describe("buttons", () => {
  it("hold while touched", () => {
    make();
    fire("touchstart", 5, btn("jump"));
    expect(sample().jump).toBe(true);
    expect(sample().jump).toBe(true);
    fire("touchend", 5, btn("jump"));
    expect(sample().jump).toBe(false);
  });

  it("latch a tap shorter than one sample for exactly one frame", () => {
    make();
    for (const b of ["jump", "punch", "grab", "dive"] as const) {
      fire("touchstart", 9, btn(b));
      fire("touchend", 9, btn(b));
      const f = sample();
      expect(f[b]).toBe(true);
      expect(sample()[b]).toBe(false);
    }
  });

  it("show a pressed state", () => {
    make();
    fire("touchstart", 2, btn("punch"));
    expect(btn("punch").classList.contains("is-down")).toBe(true);
    fire("touchend", 2, btn("punch"));
    expect(btn("punch").classList.contains("is-down")).toBe(false);
  });
});

describe("Build button (I-4)", () => {
  const zoneOf = (el: Element) => el.parentElement!;

  it("lives in the button zone and is hidden by default", () => {
    make();
    const b = btn("place");
    expect(b).toBeTruthy();
    expect(b.textContent).toContain("BUILD");
    expect(zoneOf(b).classList.contains("cbt-btn-zone")).toBe(true);
    expect(zoneOf(b)).toBe(zoneOf(btn("jump")));
    expect(b.hidden).toBe(true);
    expect(tc.buildVisible).toBe(false);
    expect(tc.root.querySelector("style")!.textContent).toContain(".cbt-place");
  });

  it("keeps the TOUCH_ZONES layout intact", () => {
    make();
    tc.setBuildVisible(true);
    expect(TOUCH_ZONES.buttons).toEqual({ x: 0.6, y: 0.55, w: 0.4, h: 0.45 });
    const zone = zoneOf(btn("place")) as HTMLElement;
    const pct = (v: string) => parseFloat(v);
    expect(pct(zone.style.left)).toBeCloseTo(60, 9);
    expect(pct(zone.style.top)).toBeCloseTo(55, 9);
    expect(pct(zone.style.width)).toBeCloseTo(40, 9);
    expect(pct(zone.style.height)).toBeCloseTo(45, 9);
    expect(tc.root.querySelectorAll(".cbt-zone")).toHaveLength(2);
  });

  it("a hidden Build button ignores touches", () => {
    make();
    fire("touchstart", 3, btn("place"));
    fire("touchend", 3, btn("place"));
    expect(sample().place).toBe(false);
  });

  it("setBuildVisible shows it; a press holds and a tap latches place, every frame carries the field", () => {
    make();
    expect(sample()).toHaveProperty("place", false);
    tc.setBuildVisible(true);
    expect(btn("place").hidden).toBe(false);
    expect(tc.buildVisible).toBe(true);
    fire("touchstart", 4, btn("place"));
    expect(btn("place").classList.contains("is-down")).toBe(true);
    const f = sample();
    expect(f.place).toBe(true);
    expect(f).toMatchObject({ jump: false, punch: false, grab: false, dive: false });
    expect(sample().place).toBe(true); // held
    fire("touchend", 4, btn("place"));
    expect(sample().place).toBe(false);
    fire("touchstart", 5, btn("place"));
    fire("touchend", 5, btn("place"));
    expect(sample().place).toBe(true); // tap latched for one frame
    expect(sample().place).toBe(false);
  });

  it("hiding while pressed releases it and drops the latch", () => {
    make();
    tc.setBuildVisible(true);
    fire("touchstart", 6, btn("place"));
    tc.setBuildVisible(false);
    expect(btn("place").classList.contains("is-down")).toBe(false);
    expect(sample().place).toBe(false);
    fire("touchend", 6, btn("place"));
    expect(sample().place).toBe(false);
  });

  it("setInventory shows the button with a count badge while > 0", () => {
    make();
    const badge = () => tc.root.querySelector("[data-cb=build-count]")!.textContent;
    tc.setInventory(12);
    expect(tc.buildVisible).toBe(true);
    expect(badge()).toBe("12");
    // Touching the badge still counts as the button.
    fire("touchstart", 7, tc.root.querySelector("[data-cb=build-count]")!);
    expect(sample().place).toBe(true);
    fire("touchend", 7, btn("place"));
    tc.setInventory(0);
    expect(tc.buildVisible).toBe(false);
    expect(badge()).toBe("");
    tc.setInventory(undefined);
    expect(tc.buildVisible).toBe(false);
    tc.setInventory(Number.NaN);
    expect(tc.buildVisible).toBe(false);
    tc.setInventory(2.7);
    expect(badge()).toBe("2");
  });
});

describe("look", () => {
  it("one-finger drag on the canvas rotates yaw and pitch", () => {
    make({ lookSensitivity: 0.01 });
    fire("touchstart", 3, canvas, 500, 300);
    fire("touchmove", 3, canvas, 520, 290); // right 20, up 10
    const { yaw, pitch } = tc.getLook();
    expect(yaw).toBeCloseTo(-0.2, 9); // drag right turns right (negative yaw)
    expect(pitch).toBeCloseTo(0.1, 9); // drag up looks up
  });

  it("clamps pitch and ignores a second look finger", () => {
    make({ lookSensitivity: 0.01, maxPitch: 1 });
    fire("touchstart", 3, canvas, 500, 300);
    fire("touchstart", 4, canvas, 600, 300);
    fire("touchmove", 4, canvas, 900, 300);
    expect(tc.getLook().yaw).toBe(0);
    fire("touchmove", 3, canvas, 500, -5000);
    expect(tc.getLook().pitch).toBe(1);
  });

  it("does not look from touches outside the canvas (e.g. UI)", () => {
    make();
    const ui = document.createElement("button");
    overlay.appendChild(ui);
    fire("touchstart", 3, ui, 500, 300);
    fire("touchmove", 3, ui, 700, 300);
    expect(tc.getLook()).toEqual({ yaw: 0, pitch: 0 });
  });
});

describe("multi-touch", () => {
  it("moves, looks and presses at the same time, each tracked by identifier", () => {
    make({ lookSensitivity: 0.01, autoFollow: false });
    fire("touchstart", 11, stickZone(), 100, 600);
    fire("touchstart", 22, canvas, 500, 300);
    fire("touchstart", 33, btn("jump"));
    fire("touchmove", 11, stickZone(), 100, 600 - R); // forward
    fire("touchmove", 22, canvas, 510, 300); // look right
    let f = sample(0);
    expect(f.move).toEqual([0, -1]);
    expect(f.jump).toBe(true);
    expect(tc.getLook().yaw).toBeCloseTo(-0.1, 9);

    // Lifting the jump finger leaves stick and look untouched.
    fire("touchend", 33, btn("jump"));
    fire("touchmove", 22, canvas, 520, 300);
    f = sample(0);
    expect(f.move).toEqual([0, -1]);
    expect(f.jump).toBe(false);
    expect(tc.getLook().yaw).toBeCloseTo(-0.2, 9);

    // Lifting the stick finger keeps look working.
    fire("touchend", 11, stickZone());
    fire("touchmove", 22, canvas, 530, 300);
    expect(sample(0).move).toEqual([0, 0]);
    expect(tc.getLook().yaw).toBeCloseTo(-0.3, 9);
  });

  it("two fingers on two buttons release independently", () => {
    make();
    fire("touchstart", 1, btn("punch"));
    fire("touchstart", 2, btn("grab"));
    fire("touchend", 1, btn("punch"));
    sample(); // flush latches
    const f = sample();
    expect(f.punch).toBe(false);
    expect(f.grab).toBe(true);
  });
});

describe("clearing", () => {
  function holdEverything(): void {
    stick(1, 0, -R);
    fire("touchstart", 2, btn("jump"));
    fire("touchstart", 3, btn("dive"));
    fire("touchend", 3, btn("dive")); // latched only
    fire("touchstart", 4, canvas, 500, 300);
  }
  const expectIdle = (f: InputFrame) =>
    expect(f).toMatchObject({ move: [0, 0], jump: false, punch: false, grab: false, dive: false });

  it("touchcancel clears everything", () => {
    make();
    holdEverything();
    fire("touchcancel", 2, btn("jump"));
    expectIdle(sample());
    fire("touchmove", 4, canvas, 900, 300); // the look finger is forgotten too
    expect(tc.getLook().yaw).toBe(0);
  });

  it("window blur clears everything", () => {
    make();
    holdEverything();
    window.dispatchEvent(new Event("blur"));
    expectIdle(sample());
    expect(stickZone().isConnected).toBe(true);
  });

  it("the tab going hidden clears everything", () => {
    make();
    holdEverything();
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      expectIdle(sample());
    } finally {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    }
  });

  it("setVisible(false) hides, clears and ignores new touches", () => {
    make();
    holdEverything();
    tc.setVisible(false);
    expect(tc.root.hidden).toBe(true);
    fire("touchstart", 8, btn("punch"));
    expectIdle(sample());
  });

  it("dispose removes listeners", () => {
    make();
    tc.dispose();
    fire("touchstart", 8, canvas, 0, 0);
    fire("touchmove", 8, canvas, 300, 0);
    expect(tc.getLook().yaw).toBe(0);
  });
});

describe("auto-follow", () => {
  /** Hold the stick full right (camera-relative strafe) and sample `n` times, 100 ms apart. */
  function strafe(n: number): number[] {
    const yaws: number[] = [];
    for (let i = 0; i < n; i++) {
      clock += 100;
      sample(tc.getLook().yaw);
      yaws.push(tc.getLook().yaw);
    }
    return yaws;
  }

  it("eases camera yaw toward the movement direction, never overshooting", () => {
    make({ followRate: 2 });
    sample(0); // establish the clock
    fire("touchstart", 1, stickZone(), 100, 600);
    fire("touchmove", 1, stickZone(), 100, 600 - R); // forward: already aligned
    strafe(3);
    expect(tc.getLook().yaw).toBe(0);

    // Diagonal forward-right: the camera turns right (negative yaw) a step at a time.
    fire("touchmove", 1, stickZone(), 100 + R, 600 - R);
    clock += 100;
    const before = tc.getLook().yaw;
    const f = sample(before);
    const after = tc.getLook().yaw;
    const alpha = 1 - Math.exp(-2 * 0.1);
    expect(after).toBeCloseTo(before + wrapAngle(f.yaw - before) * alpha, 9);
    const yaws = strafe(20);
    for (let i = 1; i < yaws.length; i++) expect(yaws[i]!).toBeLessThan(yaws[i - 1]!);
  });

  it("waits ~1 s after manual look before following", () => {
    make({ followDelayMs: 1000 });
    sample(0);
    fire("touchstart", 2, canvas, 500, 300);
    fire("touchend", 2, canvas, 500, 300); // manual look at t=0
    stick(1, R, -R);
    strafe(9); // t = 100..900 ms
    expect(tc.getLook().yaw).toBe(0);
    strafe(2); // t = 1000, 1100 ms
    expect(tc.getLook().yaw).toBeLessThan(0);
  });

  it("does not follow while a look finger is down", () => {
    make({ followDelayMs: 0 });
    sample(0);
    fire("touchstart", 2, canvas, 500, 300);
    stick(1, R, 0);
    strafe(5);
    expect(tc.getLook().yaw).toBe(0);
  });

  it("does not spin the camera when running toward it", () => {
    make({ followDelayMs: 0 });
    sample(0);
    stick(1, 0, R); // straight back
    strafe(5);
    expect(tc.getLook().yaw).toBe(0);
  });

  it("can be turned off", () => {
    make({ autoFollow: false, followDelayMs: 0 });
    sample(0);
    stick(1, R, 0);
    strafe(5);
    expect(tc.getLook().yaw).toBe(0);
  });
});

describe("frames", () => {
  it("seq is monotonic from startSeq and every frame is a valid client message", () => {
    make({ startSeq: 7 });
    const seqs: number[] = [];
    stick(1, 999, -999);
    fire("touchstart", 2, btn("grab"));
    for (let i = 0; i < 20; i++) {
      clock += 33;
      seqs.push(sample(i * 0.9 - 5).seq);
    }
    fire("touchmove", 1, stickZone(), NaN, NaN);
    seqs.push(sample(NaN).seq);
    expect(seqs).toEqual(seqs.map((_, i) => 7 + i));
  });

  it("idle frame faces the camera, like the keyboard path", () => {
    make();
    const f = sample(0.4);
    expect(f).toMatchObject({ seq: 1, move: [0, 0], jump: false, punch: false, grab: false, dive: false });
    expect(f.yaw).toBeCloseTo(0.4, 12);
  });
});

describe("device selection", () => {
  function fakeWin(coarse: boolean, touch: boolean): Window {
    return {
      matchMedia: (q: string) => ({ matches: coarse && q.includes("coarse") }),
      navigator: { maxTouchPoints: touch ? 5 : 0 },
    } as unknown as Window;
  }

  it("isTouchDevice needs a coarse pointer and touch support", () => {
    expect(isTouchDevice(fakeWin(true, true))).toBe(true);
    expect(isTouchDevice(fakeWin(false, true))).toBe(false); // touch laptop with a mouse
    expect(isTouchDevice(fakeWin(true, false))).toBe(false);
  });

  it("createInputForDevice returns keyboard on desktop and touch when forced", () => {
    const kb = createInputForDevice(canvas, overlay);
    expect(kb).not.toBeInstanceOf(TouchControls);
    expect(overlay.querySelector('[data-cb="touch"]')).toBeNull();
    kb.dispose();

    const t = createInputForDevice(canvas, overlay, { mode: "touch" });
    expect(t).toBeInstanceOf(TouchControls);
    expect(overlay.querySelector('[data-cb="touch"]')).not.toBeNull();
    expect(isClientMsg({ t: "input", ...t.sample(0) })).toBe(true);
    t.dispose();
  });
});
