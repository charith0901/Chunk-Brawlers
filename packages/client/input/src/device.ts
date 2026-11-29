/**
 * Pick the right InputSource for the device (task I-3): touch controls on phones/tablets,
 * keyboard + mouse everywhere else.
 */
import { createInput, type InputController, type InputOptions } from "./controller.js";
import { TouchControls, isTouchDevice, type TouchControlsOptions } from "./touch.js";

export interface DeviceInputOptions {
  /** "auto" (default) uses isTouchDevice(); the others force a source (debugging, settings). */
  mode?: "auto" | "keyboard" | "touch";
  keyboard?: InputOptions;
  touch?: TouchControlsOptions;
}

/** Both sources share sample/getLook/setLook/clear/dispose. Use `instanceof TouchControls` to tell them apart. */
export type DeviceInput = InputController | TouchControls;

/**
 * @param target the game canvas (pointer lock on desktop, drag-to-look on touch)
 * @param overlayRoot container for the touch control DOM (unused on desktop)
 */
export function createInputForDevice(
  target: HTMLElement,
  overlayRoot: HTMLElement,
  opts: DeviceInputOptions = {},
): DeviceInput {
  const mode = opts.mode ?? "auto";
  const win = target.ownerDocument.defaultView ?? window;
  const touch = mode === "touch" || (mode === "auto" && isTouchDevice(win));
  return touch ? new TouchControls(target, overlayRoot, opts.touch) : createInput(target, opts.keyboard);
}
