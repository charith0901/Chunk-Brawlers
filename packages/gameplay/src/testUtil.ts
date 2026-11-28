/** Test helpers (not exported from the package index). */
import { BlockType, TICK_MS, emptyInput, encodeIslandRle, islandIndex, type InputFrame, type IslandJson, type Vec3 } from "@cb/shared";
import { VoxelWorld } from "@cb/world";
import { createSim, type Sim } from "./sim.js";
import type { SimEvent, SimOptions } from "./types.js";

/** Island box at origin [0,0,0]; `fill(x,y,z)` returns the block type. */
export function makeIsland(size: Vec3, fill: (x: number, y: number, z: number) => BlockType, id = "test"): IslandJson {
  const blocks = new Uint8Array(size[0] * size[1] * size[2]);
  for (let y = 0; y < size[1]; y++)
    for (let z = 0; z < size[2]; z++)
      for (let x = 0; x < size[0]; x++) blocks[islandIndex({ size }, x, y, z)] = fill(x, y, z);
  return { version: 1, id, name: id, theme: "grass", size, origin: [0, 0, 0], rle: encodeIslandRle(blocks), spawns: [] };
}

/** A flat slab one block thick at y=0 (top surface at y=1). */
export function flatIsland(w = 32, d = 32, type: BlockType = BlockType.Stone): IslandJson {
  return makeIsland([w, 1, d], () => type);
}

export function setup(island: IslandJson, opts?: SimOptions): { world: VoxelWorld; sim: Sim } {
  const world = new VoxelWorld(island);
  const sim = createSim(world, opts);
  return { world, sim };
}

export function input(p: Partial<Omit<InputFrame, "seq">> = {}, seq = 0): InputFrame {
  return { ...emptyInput(seq), ...p };
}

/** Step `n` ticks (sim then world, like the server), collecting events. */
export function run(sim: Sim, world: VoxelWorld | null, n: number, each?: (i: number) => void): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) {
    each?.(i);
    out.push(...sim.step(TICK_MS));
    world?.tick(TICK_MS);
  }
  return out;
}

/** Let a player settle on the ground. */
export function settle(sim: Sim, world: VoxelWorld | null, ticks = 30): void {
  run(sim, world, ticks);
}

/** Press a button for one tick, then release it for one tick. */
export function tap(sim: Sim, world: VoxelWorld | null, id: string, button: "jump" | "punch" | "grab" | "dive", extra: Partial<InputFrame> = {}): SimEvent[] {
  sim.applyInput(id, input({ ...extra, [button]: true }));
  const a = run(sim, world, 1);
  sim.applyInput(id, input({ ...extra }));
  const b = run(sim, world, 1);
  return [...a, ...b];
}

/** Yaw facing a world direction (0 = -Z). */
export function yawTo(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}
