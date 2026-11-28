import { beforeAll, describe, expect, it } from "vitest";
import { BlockType, CHUNK_SIZE, CHUNK_VOLUME, CRUMBLE_MS, CrackStage, TICK_MS } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { initPhysics } from "./physics.js";
import { greedyBoxes } from "./terrain.js";
import { flatIsland, input, makeIsland, run, settle, setup } from "./testUtil.js";

beforeAll(() => initPhysics());

describe("G-1 terrain colliders", () => {
  it("initPhysics is idempotent", async () => {
    await expect(initPhysics()).resolves.toBeUndefined();
  });

  it("builds one collider per non-empty chunk", () => {
    const { sim } = setup(makeSampleIsland());
    // 24×8×24 at the origin spans 2×1×2 chunks.
    expect(sim.terrainStats.chunks).toBe(4);
    expect(sim.terrainStats.dirty).toBe(0);
  });

  it("greedy boxes cover exactly the solid cells", () => {
    const blocks = new Uint8Array(CHUNK_VOLUME);
    let solid = 0;
    for (let i = 0; i < CHUNK_VOLUME; i++) {
      // deterministic pseudo-random pattern
      const v = (i * 2654435761) >>> 0;
      if (v % 3 === 0) {
        blocks[i] = v % 2 ? BlockType.Dirt : BlockType.Stone;
        solid++;
      }
    }
    const out = new Int32Array(CHUNK_VOLUME * 6);
    const n = greedyBoxes(blocks, out);
    const cover = new Uint8Array(CHUNK_VOLUME);
    let vol = 0;
    for (let b = 0; b < n; b++) {
      const [x0, y0, z0, sx, sy, sz] = out.subarray(b * 6, b * 6 + 6);
      for (let y = y0!; y < y0! + sy!; y++)
        for (let z = z0!; z < z0! + sz!; z++)
          for (let x = x0!; x < x0! + sx!; x++) {
            const i = x + z * CHUNK_SIZE + y * CHUNK_SIZE * CHUNK_SIZE;
            expect(cover[i]).toBe(0);
            expect(blocks[i]).not.toBe(BlockType.Air);
            cover[i] = 1;
            vol++;
          }
    }
    expect(vol).toBe(solid);
    // A full flat layer merges into a single box.
    const flat = new Uint8Array(CHUNK_VOLUME);
    flat.fill(BlockType.Stone, 0, CHUNK_SIZE * CHUNK_SIZE);
    expect(greedyBoxes(flat, out)).toBe(1);
  });

  it("a player standing on a block falls once the block breaks (crumbling is still solid)", () => {
    // A single dirt pillar block at (4,4,4) floating in the air.
    const island = makeIsland([9, 6, 9], (x, y, z) => (x === 4 && y === 4 && z === 4 ? BlockType.Dirt : BlockType.Air));
    const { sim, world } = setup(island);
    const s = sim.addPlayer("p1", [4.5, 5.5, 4.5]);
    settle(sim, world);
    expect(s.grounded).toBe(true);
    expect(s.pos[1]).toBeCloseTo(5, 1);

    world.hit(4, 4, 4, 2, { kind: "mode" }); // dirt needs 2 → Crumbling
    expect(world.getStage(4, 4, 4)).toBe(CrackStage.Crumbling);
    const before = sim.terrainStats.rebuilds;
    // Still solid while crumbling.
    const crumbleTicks = Math.floor(CRUMBLE_MS / TICK_MS) - 1;
    run(sim, world, crumbleTicks);
    expect(world.getBlock(4, 4, 4)).toBe(BlockType.Dirt);
    expect(s.grounded).toBe(true);
    // Breaks → falls.
    run(sim, world, 3);
    expect(world.getBlock(4, 4, 4)).toBe(BlockType.Air);
    run(sim, world, 10);
    expect(s.grounded).toBe(false);
    expect(s.pos[1]).toBeLessThan(4.5);
    // Only the touched chunk was rebuilt (stage change + air change).
    expect(sim.terrainStats.rebuilds - before).toBeLessThanOrEqual(2);
  });

  it("rebuilds only chunks touched by deltas", () => {
    const { sim, world } = setup(flatIsland(48, 48)); // 3×1×3 chunks
    expect(sim.terrainStats.chunks).toBe(9);
    const before = sim.terrainStats.rebuilds;
    world.setBlock(20, 0, 20, BlockType.Air);
    world.setBlock(21, 0, 20, BlockType.Air);
    expect(sim.terrainStats.dirty).toBe(1);
    sim.step(TICK_MS);
    expect(sim.terrainStats.rebuilds - before).toBe(1);
    expect(sim.terrainStats.dirty).toBe(0);
  });

  it("blocks placed with setBlock become solid, also in a new chunk", () => {
    const { sim, world } = setup(flatIsland(16, 16));
    world.setBlock(40, 3, 40, BlockType.Stone); // creates chunk (2,0,2)
    const s = sim.addPlayer("p1", [40.5, 6, 40.5]);
    settle(sim, world, 40);
    expect(s.grounded).toBe(true);
    expect(s.pos[1]).toBeCloseTo(4, 1);
  });

  it("client mirror: applyDeltas also rebuilds colliders", () => {
    const { sim, world } = setup(flatIsland(16, 16), { authoritative: false });
    const s = sim.addPlayer("p1", [8.5, 1.1, 8.5]);
    settle(sim, world);
    expect(s.grounded).toBe(true);
    world.applyDeltas([
      [8, 0, 8, BlockType.Air, CrackStage.Solid],
      [7, 0, 8, BlockType.Air, CrackStage.Solid],
      [8, 0, 7, BlockType.Air, CrackStage.Solid],
      [7, 0, 7, BlockType.Air, CrackStage.Solid],
      [9, 0, 8, BlockType.Air, CrackStage.Solid],
      [8, 0, 9, BlockType.Air, CrackStage.Solid],
      [9, 0, 9, BlockType.Air, CrackStage.Solid],
      [7, 0, 9, BlockType.Air, CrackStage.Solid],
      [9, 0, 7, BlockType.Air, CrackStage.Solid],
    ]);
    run(sim, null, 10);
    expect(s.pos[1]).toBeLessThan(0);
  });

  it("rebuildTerrain picks up world.loadIsland", () => {
    const { sim, world } = setup(flatIsland(16, 16));
    world.loadIsland(makeIsland([16, 4, 16], (_x, y) => (y <= 2 ? BlockType.Stone : BlockType.Air)));
    sim.rebuildTerrain();
    const s = sim.addPlayer("p1", [8, 6, 8]);
    sim.applyInput("p1", input({}));
    settle(sim, world, 40);
    expect(s.pos[1]).toBeCloseTo(3, 1);
  });
});
