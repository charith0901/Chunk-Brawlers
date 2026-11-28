/**
 * Remote-player interpolation (R-4). Pure.
 * Snapshots are buffered with the time they arrived; remote players are drawn `delayMs` in the past,
 * lerping position and yaw (shortest arc) between the two bracketing snapshots.
 * The local player (predicted by client-app) is always drawn from the newest state, un-delayed.
 */
import type { PlayerState, Vec3 } from "@cb/shared";

export interface InterpolatedPlayer {
  /** Newest discrete state (anim, status, holding, name, ...). */
  state: PlayerState;
  pos: Vec3;
  yaw: number;
}

interface Frame {
  time: number;
  players: Map<string, PlayerState>;
}

const TAU = Math.PI * 2;

export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return a + d * t;
}

export class PlayerInterpolator {
  private frames: Frame[] = [];

  constructor(public delayMs = 100, private readonly maxFrames = 12) {}

  push(players: readonly PlayerState[], timeMs: number): void {
    const map = new Map<string, PlayerState>();
    for (const p of players) map.set(p.id, p);
    const last = this.frames[this.frames.length - 1];
    if (last && timeMs <= last.time) {
      last.players = map; // same-instant update (e.g. local prediction each frame): replace
      return;
    }
    this.frames.push({ time: timeMs, players: map });
    if (this.frames.length > this.maxFrames) this.frames.shift();
  }

  clear(): void {
    this.frames.length = 0;
  }

  /** Players present in the newest snapshot, with interpolated pose. */
  sample(timeMs: number, localId: string | null): InterpolatedPlayer[] {
    const newest = this.frames[this.frames.length - 1];
    if (!newest) return [];
    const renderT = timeMs - this.delayMs;
    // Find frames a (≤ renderT) and b (> renderT).
    let a: Frame | undefined;
    let b: Frame | undefined;
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.time <= renderT) {
        a = f;
        b = this.frames[i + 1];
        break;
      }
    }
    const out: InterpolatedPlayer[] = [];
    for (const [id, latest] of newest.players) {
      if (id === localId || !a) {
        // Local player, or not enough history yet: draw the oldest known state for remotes (keeps the delay), newest for local.
        const src = id === localId ? latest : (this.frames[0]!.players.get(id) ?? latest);
        out.push({ state: latest, pos: [src.pos[0], src.pos[1], src.pos[2]], yaw: src.yaw });
        continue;
      }
      const pa = a.players.get(id);
      const pb = b?.players.get(id);
      if (!pa) {
        const src = pb ?? latest;
        out.push({ state: latest, pos: [src.pos[0], src.pos[1], src.pos[2]], yaw: src.yaw });
        continue;
      }
      if (!b || !pb) {
        out.push({ state: latest, pos: [pa.pos[0], pa.pos[1], pa.pos[2]], yaw: pa.yaw });
        continue;
      }
      const t = Math.max(0, Math.min(1, (renderT - a.time) / (b.time - a.time)));
      out.push({
        state: latest,
        pos: [
          pa.pos[0] + (pb.pos[0] - pa.pos[0]) * t,
          pa.pos[1] + (pb.pos[1] - pa.pos[1]) * t,
          pa.pos[2] + (pb.pos[2] - pa.pos[2]) * t,
        ],
        yaw: lerpAngle(pa.yaw, pb.yaw, t),
      });
    }
    return out;
  }
}
