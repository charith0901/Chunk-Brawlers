/**
 * Rapier WASM bootstrap. `await initPhysics()` once (server start / client boot) before createSim().
 */
import RAPIER from "@dimforge/rapier3d-compat";

let ready = false;
let pending: Promise<void> | null = null;

/** Initialise the Rapier WASM module. Idempotent and safe to call concurrently. */
export function initPhysics(): Promise<void> {
  if (ready) return Promise.resolve();
  pending ??= RAPIER.init().then(() => {
    ready = true;
  });
  return pending;
}

export function isPhysicsReady(): boolean {
  return ready;
}

export { RAPIER };
