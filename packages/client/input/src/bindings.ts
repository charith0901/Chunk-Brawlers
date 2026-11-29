/**
 * Action → physical input bindings.
 * Keys use `KeyboardEvent.code` (layout-independent, e.g. "KeyW" stays put on AZERTY).
 * Mouse buttons use "Mouse<button>": "Mouse0" = left, "Mouse1" = middle, "Mouse2" = right.
 * Mouse buttons only count while the canvas holds pointer lock (see controller.ts).
 *
 * Defaults:
 *   move     W A S D / arrow keys
 *   jump     Space
 *   punch    left mouse, J
 *   grab     right mouse, E, K
 *   dive     Shift, L
 *   place    F, Q, middle mouse (I-4: places a block when the mode gave you an inventory)
 */

export type Action = "forward" | "back" | "left" | "right" | "jump" | "punch" | "grab" | "dive" | "place";

export const ACTIONS: readonly Action[] = ["forward", "back", "left", "right", "jump", "punch", "grab", "dive", "place"];

export type Bindings = Record<Action, string[]>;

export const DEFAULT_BINDINGS: Readonly<Record<Action, readonly string[]>> = {
  forward: ["KeyW", "ArrowUp"],
  back: ["KeyS", "ArrowDown"],
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  jump: ["Space"],
  punch: ["Mouse0", "KeyJ"],
  grab: ["Mouse2", "KeyE", "KeyK"],
  dive: ["ShiftLeft", "ShiftRight", "KeyL"],
  place: ["KeyF", "KeyQ", "Mouse1"],
};

/** Fresh, mutable copy of the defaults with optional per-action overrides. */
export function makeBindings(overrides: Partial<Record<Action, readonly string[]>> = {}): Bindings {
  const out = {} as Bindings;
  for (const a of ACTIONS) out[a] = [...(overrides[a] ?? DEFAULT_BINDINGS[a])];
  return out;
}

export const mouseCode = (button: number): string => `Mouse${button}`;
