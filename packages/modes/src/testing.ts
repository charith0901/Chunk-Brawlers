/**
 * Test harnesses on a real @cb/world VoxelWorld. Exported so server/QA tests can reuse them.
 *  - FakeModeContext: drive one GameMode directly (setup / onTick / onPlayerFell) without MatchFlow.
 *  - FakeMatchHost:   the MatchHost a MatchFlow needs, standing in for the server's Match.
 */
import { TICK_MS, type GameEvent, type GameMode, type IslandJson, type ModeContext, type PlayerState, type PlayerStatus, type Vec3 } from "@cb/shared";
import { createRng } from "@cb/shared";
import { VoxelWorld } from "@cb/world";
import type { MatchHost } from "./types.js";

export function makePlayer(id: string, pos: Vec3 = [0, 0, 0]): PlayerState {
  return {
    id,
    name: id,
    pos: [pos[0], pos[1], pos[2]],
    vel: [0, 0, 0],
    yaw: 0,
    status: "alive",
    knockback: 0,
    holding: { kind: "none" },
    anim: "idle",
    grounded: true,
    skin: id,
  };
}

export class FakeModeContext implements ModeContext {
  readonly world: VoxelWorld;
  readonly players = new Map<string, PlayerState>();
  now = 0;
  elapsed = 0;
  readonly rng: () => number;

  readonly eliminated: string[] = [];
  readonly teleports: Array<{ id: string; pos: [number, number, number] }> = [];
  readonly huds: Array<Record<string, unknown>> = [];
  readonly announcements: string[] = [];
  /** Every ctx.emitEvent call, in order (timestamps stay in ModeContext.now time). */
  readonly events: GameEvent[] = [];
  readonly scores = new Map<string, number>();
  endRequested = false;

  constructor(island: IslandJson, seed = 1) {
    this.world = new VoxelWorld(island);
    this.rng = createRng(seed);
  }

  addPlayer(id: string, pos: Vec3 = [0, 0, 0]): PlayerState {
    const p = makePlayer(id, pos);
    this.players.set(id, p);
    return p;
  }

  eliminate(playerId: string): void {
    const p = this.players.get(playerId);
    if (!p || p.status === "ghost") return;
    p.status = "ghost";
    this.eliminated.push(playerId);
  }
  teleport(playerId: string, pos: [number, number, number]): void {
    const p = this.players.get(playerId);
    if (p) {
      p.pos[0] = pos[0];
      p.pos[1] = pos[1];
      p.pos[2] = pos[2];
    }
    this.teleports.push({ id: playerId, pos: [pos[0], pos[1], pos[2]] });
  }
  addScore(playerId: string, amount: number): void {
    this.scores.set(playerId, this.getScore(playerId) + amount);
  }
  getScore(playerId: string): number {
    return this.scores.get(playerId) ?? 0;
  }
  setHud(data: Record<string, unknown>): void {
    this.huds.push({ ...data });
  }
  emitEvent(event: GameEvent): void {
    this.events.push(event);
  }
  announce(text: string): void {
    this.announcements.push(text);
  }
  endRound(): void {
    this.endRequested = true;
  }

  get lastHud(): Record<string, unknown> | undefined {
    return this.huds[this.huds.length - 1];
  }

  /**
   * Run `mode` for `ms` in fixed steps like the server: mode.onTick, then world.tick.
   * Stops early (returning true) once the mode is finished or asked to end.
   */
  advance(mode: GameMode, ms: number, stepMs = TICK_MS): boolean {
    const end = this.elapsed + ms;
    while (this.elapsed < end - 1e-9) {
      this.elapsed += stepMs;
      this.now += stepMs;
      mode.onTick(this, stepMs);
      this.world.tick(stepMs);
      if (this.endRequested || mode.isFinished(this)) return true;
    }
    return false;
  }

  /** The server saw `playerId` drop below FALL_Y. */
  fall(mode: GameMode, playerId: string, byId?: string): void {
    mode.onKnockout?.(this, playerId, byId);
    mode.onPlayerFell(this, playerId);
  }
}

/** A MatchHost backed by a real VoxelWorld and a plain player map. Records every call. */
export class FakeMatchHost implements MatchHost {
  readonly world = new VoxelWorld();
  readonly players = new Map<string, PlayerState>();
  readonly loads: string[] = [];
  readonly spawns: Array<{ id: string; pos: Vec3 }> = [];

  addPlayer(id: string): PlayerState {
    const p = makePlayer(id);
    this.players.set(id, p);
    return p;
  }
  removePlayer(id: string): void {
    this.players.delete(id);
  }

  loadIsland(island: IslandJson): void {
    this.world.loadIsland(island);
    this.loads.push(island.id);
  }
  spawnPlayer(playerId: string, pos: Vec3): void {
    const p = this.players.get(playerId);
    if (!p) return;
    p.pos = [pos[0], pos[1], pos[2]];
    p.vel = [0, 0, 0];
    p.knockback = 0;
    p.status = "alive";
    this.spawns.push({ id: playerId, pos: [pos[0], pos[1], pos[2]] });
  }
  teleport(playerId: string, pos: Vec3): void {
    const p = this.players.get(playerId);
    if (p) {
      p.pos[0] = pos[0];
      p.pos[1] = pos[1];
      p.pos[2] = pos[2];
    }
  }
  setStatus(playerId: string, status: PlayerStatus): void {
    const p = this.players.get(playerId);
    if (p) p.status = status;
  }
}
