/**
 * OWNER: Input agent. See docs/briefs/input.md.
 * Keyboard/mouse (and later touch) → InputFrame. Never sends network messages.
 */
export { createInput } from "./controller.js";
export type { InputController, InputOptions } from "./controller.js";
export { ACTIONS, DEFAULT_BINDINGS, makeBindings } from "./bindings.js";
export type { Action, Bindings } from "./bindings.js";
export { clampLength, resolveMove, wrapAngle, yawFromDir } from "./move.js";
export { startSampling } from "./sampler.js";
export { TouchControls } from "./touch.js";
export type { TouchControlsOptions } from "./touch.js";
export type { InputSource } from "./types.js";
