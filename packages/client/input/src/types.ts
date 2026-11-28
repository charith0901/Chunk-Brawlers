import type { InputFrame } from "@cb/shared";

/** Anything that can produce input frames: keyboard/mouse now, touch later. */
export interface InputSource {
  /** Sample the current input. Each call returns the next `seq`. */
  sample(cameraYaw: number): InputFrame;
  /** Current camera look angles (radians). yaw 0 = -Z, pitch > 0 = looking up. */
  getLook(): { yaw: number; pitch: number };
  dispose(): void;
}
