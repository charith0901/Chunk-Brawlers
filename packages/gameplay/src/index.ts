/**
 * @cb/gameplay: player simulation shared by the authoritative server and client prediction.
 * OWNER: Gameplay agent. See docs/briefs/gameplay.md.
 *
 *   await initPhysics();
 *   const sim = createSim(world);                 // server (authoritative)
 *   const st = sim.addPlayer("p1", spawn, { name, skin });   // live PlayerState
 *   sim.applyInput("p1", frame);                  // at most one per tick; persists until replaced
 *   const events = sim.step(TICK_MS);             // then world.tick(TICK_MS)
 */
export { initPhysics, isPhysicsReady } from "./physics.js";
export { Sim, createSim, clonePlayerState } from "./sim.js";
export { Predictor, MAX_PREDICTION_HISTORY } from "./predictor.js";
export { TerrainColliders } from "./terrain.js";
export {
  TUNING,
  type AddPlayerOptions,
  type GrabTarget,
  type KnockoutCause,
  type PlayerMeta,
  type PlayerSnapshot,
  type Projectile,
  type ReleaseReason,
  type SimEvent,
  type SimEvents,
  type SimOptions,
} from "./types.js";
