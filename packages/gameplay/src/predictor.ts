/**
 * Client-side prediction + reconciliation for the local player (docs/contracts.md "Prediction").
 *
 *   const sim = createSim(mirrorWorld, { authoritative: false });
 *   const pred = new Predictor(sim, myId, spawn);
 *   every tick:      pred.predict(frame)                 // the frame you also send to the server
 *   on snapshot:     pred.reconcile(myServerState, ackSeq)
 *   render:          pred.state
 *
 * Hidden state (cooldowns, jumps used, previous buttons for edge detection) is not in snapshots,
 * so the predictor keeps its own per-seq history and rewinds to the hidden state it had predicted
 * at `ackSeq`, overlaid with the server's public state.
 */
import { TICK_MS, type InputFrame, type PlayerState, type Vec3 } from "@cb/shared";
import type { Sim } from "./sim.js";
import type { PlayerSnapshot } from "./types.js";

interface Entry {
  frame: InputFrame;
  /** Full snapshot after this frame was simulated. */
  after: PlayerSnapshot;
}

/** Max unacknowledged frames kept (~2 s at 30 Hz). Older ones are dropped. */
export const MAX_PREDICTION_HISTORY = 64;

export class Predictor {
  private history: Entry[] = [];

  constructor(
    readonly sim: Sim,
    readonly playerId: string,
    spawn?: Vec3,
  ) {
    if (!sim.hasPlayer(playerId)) sim.addPlayer(playerId, spawn ?? [0, 0, 0]);
  }

  /** The predicted live state of the local player. */
  get state(): PlayerState {
    return this.sim.getState(this.playerId);
  }

  get pendingCount(): number {
    return this.history.length;
  }

  /** Apply one local input and advance the sim one tick. */
  predict(frame: InputFrame): PlayerState {
    this.sim.applyInput(this.playerId, frame);
    this.sim.step(TICK_MS);
    this.history.push({ frame, after: this.sim.getSnapshot(this.playerId) });
    if (this.history.length > MAX_PREDICTION_HISTORY) this.history.shift();
    return this.state;
  }

  /**
   * Rewind to the server's state for `ackSeq` (-1 = no input processed yet) and replay the
   * unacknowledged inputs. Returns the corrected predicted state.
   * `inventory`: the server's placeable-block count (e.g. from modeHud `inventory`), if known. It
   * overrides the predicted count before the replay, so the local count can't drift (G-6).
   */
  reconcile(server: PlayerState, ackSeq: number, inventory?: number): PlayerState {
    const id = this.playerId;
    let base: PlayerSnapshot | undefined;
    let i = 0;
    while (i < this.history.length && this.history[i]!.frame.seq <= ackSeq) {
      base = this.history[i]!.after;
      i++;
    }
    const pending = this.history.slice(i);
    this.history = [];
    if (base) this.sim.restoreSnapshot(id, base);
    this.sim.setState(id, server);
    if (inventory !== undefined) this.sim.setInventory(id, inventory, this.sim.getInventoryType(id));
    for (const e of pending) this.predict(e.frame);
    return this.state;
  }
}
