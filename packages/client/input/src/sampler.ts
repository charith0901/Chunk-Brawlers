/**
 * Fixed-rate sampling loop. Calls `source.sample(getCameraYaw())` every 1000/rateHz ms and
 * hands each frame to `onFrame`. client-app turns frames into `{ t: "input", ...frame }`.
 */
import type { InputFrame } from "@cb/shared";
import { INPUT_RATE } from "@cb/shared";
import type { InputSource } from "./types.js";

export function startSampling(
  source: InputSource,
  getCameraYaw: () => number,
  onFrame: (frame: InputFrame) => void,
  rateHz: number = INPUT_RATE,
): () => void {
  const id = setInterval(() => onFrame(source.sample(getCameraYaw())), 1000 / rateHz);
  return () => clearInterval(id);
}
