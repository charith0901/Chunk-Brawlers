/**
 * Touch controls stub (Phase 4). It has the same `sample()` shape as the keyboard controller,
 * so client-app can swap sources without other changes. There is no UI yet, so it always
 * reports idle input.
 */
import type { InputFrame } from "@cb/shared";
import { emptyInput } from "@cb/shared";
import type { InputSource } from "./types.js";

export interface TouchControlsOptions {
  /** First seq to emit. Default 1. */
  startSeq?: number;
}

export class TouchControls implements InputSource {
  private seq: number;
  private yaw = 0;

  constructor(_target: HTMLElement, opts: TouchControlsOptions = {}) {
    this.seq = opts.startSeq ?? 1;
  }

  sample(cameraYaw: number): InputFrame {
    if (Number.isFinite(cameraYaw)) this.yaw = cameraYaw;
    const frame = emptyInput(this.seq++);
    frame.yaw = this.yaw;
    return frame;
  }

  getLook(): { yaw: number; pitch: number } {
    return { yaw: this.yaw, pitch: 0 };
  }

  dispose(): void {}
}
