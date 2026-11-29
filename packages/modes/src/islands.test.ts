import { describe, expect, it } from "vitest";
import { BLOCK_DEFS, BlockType, decodeIslandRle, encodeIslandRle, islandIndex, type IslandJson } from "@cb/shared";
import { VoxelWorld } from "@cb/world";
import { makeEmberFlatsIsland, EMBER_RADIUS, EMBER_TOP_Y } from "./islands/emberFlats.js";
import { HILL_PEAK, makeHillIsland } from "./islands/hill.js";
import { CAKE_LAYERS, DIG_GOAL, makeLayerCakeIsland } from "./islands/layerCake.js";
import { validateIsland } from "./islands/validate.js";
import { MODE_REGISTRY } from "./registry.js";

const THEMES = ["grass", "ice", "candy", "lava", "junkyard"];

function counts(island: IslandJson): Map<BlockType, number> {
  const m = new Map<BlockType, number>();
  for (const b of decodeIslandRle(island)) m.set(b as BlockType, (m.get(b as BlockType) ?? 0) + 1);
  return m;
}
function topY(island: IslandJson, x: number, z: number): number {
  const blocks = decodeIslandRle(island);
  for (let y = island.size[1] - 1; y >= 0; y--) if (BLOCK_DEFS[blocks[islandIndex(island, x, y, z)]! as BlockType].solid) return y;
  return -1;
}

describe("islands: every registered mode's island is valid", () => {
  for (const [id, factory] of Object.entries(MODE_REGISTRY)) {
    it(`${id}`, () => {
      const island = factory().island();
      expect(validateIsland(island)).toEqual([]);
      const [sx, sy, sz] = island.size;
      expect(decodeIslandRle(island).length).toBe(sx * sy * sz);
      expect(encodeIslandRle(decodeIslandRle(island))).toEqual(island.rle);
      expect(THEMES).toContain(island.theme);
      expect(island.spawns.length).toBeGreaterThanOrEqual(8);
      // Loads into the real world and spawns stand on solid ground there too.
      const w = new VoxelWorld(island);
      for (const s of island.spawns) {
        expect(w.isSolid(Math.floor(s[0]), Math.floor(s[1]) - 1, Math.floor(s[2]))).toBe(true);
        expect(w.isSolid(Math.floor(s[0]), Math.floor(s[1]), Math.floor(s[2]))).toBe(false);
      }
      // Deterministic.
      expect(JSON.stringify(factory().island())).toBe(JSON.stringify(island));
    });
  }

  it("the validator catches bad islands", () => {
    const good = makeHillIsland();
    expect(validateIsland({ ...good, rle: good.rle.slice(2) })[0]).toMatch(/RLE/);
    expect(validateIsland({ ...good, spawns: [[14.5, 3, 14.5]] }).join()).toMatch(/headroom/);
    expect(validateIsland({ ...good, spawns: [[0.5, 3, 0.5]] }).join()).toMatch(/no solid block below/);
    expect(validateIsland({ ...good, markers: { peak: [14, 13, 14] } }).join()).toMatch(/center/);
    expect(validateIsland({ ...good, markers: { center: [14, 13, 14], x: [99, 0, 0] } }).join()).toMatch(/outside/);
  });
});

describe("islands: shapes", () => {
  it("Crumbling Hill: terraced, mostly Dirt/Stone, peak marker on the summit", () => {
    const isl = makeHillIsland();
    expect(isl.theme).toBe("grass");
    expect(isl.markers?.peak).toEqual(HILL_PEAK);
    expect(topY(isl, 14, 14)).toBe(HILL_PEAK[1] - 1);
    // Five distinct terrace heights going outward.
    const tops = [0, 4, 6, 9, 11].map((dx) => topY(isl, 14 + dx, 14));
    expect(tops).toEqual([12, 10, 8, 6, 4]);
    const c = counts(isl);
    const solid = [...c].filter(([t]) => t !== BlockType.Air).reduce((a, [, n]) => a + n, 0);
    expect(((c.get(BlockType.Dirt) ?? 0) + (c.get(BlockType.Stone) ?? 0)) / solid).toBeGreaterThan(0.95);
    expect(c.get(BlockType.Bedrock) ?? 0).toBe(0);
    // Spawns are lower than the peak.
    for (const s of isl.spawns) expect(s[1]).toBeLessThan(HILL_PEAK[1]);
  });

  it("Ember Flats: wide and flat", () => {
    const isl = makeEmberFlatsIsland();
    expect(isl.theme).toBe("lava");
    expect(isl.size[0]).toBeGreaterThanOrEqual(32);
    let cols = 0;
    for (let z = 0; z < isl.size[2]; z++)
      for (let x = 0; x < isl.size[0]; x++) {
        const t = topY(isl, x, z);
        if (t < 0) continue;
        cols++;
        expect(t).toBe(EMBER_TOP_Y);
      }
    expect(cols).toBeGreaterThan(Math.PI * (EMBER_RADIUS - 1) ** 2);
  });

  it("Layer Cake: ≥ 8 deep, Dirt/Stone/Glass, no Bedrock, solid over the goal, goal below inside the footprint", () => {
    const isl = makeLayerCakeIsland();
    expect(isl.theme).toBe("candy");
    expect(CAKE_LAYERS).toBeGreaterThanOrEqual(10);
    const c = counts(isl);
    expect(c.get(BlockType.Bedrock) ?? 0).toBe(0);
    for (const t of [BlockType.Dirt, BlockType.Stone, BlockType.Glass]) expect(c.get(t) ?? 0).toBeGreaterThan(50);
    const blocks = decodeIslandRle(isl);
    for (let z = 0; z < 24; z++)
      for (let x = 0; x < 24; x++) {
        if (Math.hypot(x + 0.5 - DIG_GOAL.center[0], z + 0.5 - DIG_GOAL.center[2]) > DIG_GOAL.radius + 1) continue;
        for (let y = 0; y < CAKE_LAYERS; y++) expect(blocks[islandIndex(isl, x, y, z)]).not.toBe(BlockType.Air);
      }
    expect(DIG_GOAL.center[1]).toBeLessThan(isl.origin[1]);
    expect(DIG_GOAL.radius).toBeLessThan(isl.size[0] / 2 - 3);
    // Spawns are outside the goal column so nobody starts on top of it.
    for (const s of isl.spawns) expect(Math.hypot(s[0] - DIG_GOAL.center[0], s[2] - DIG_GOAL.center[2])).toBeGreaterThan(DIG_GOAL.radius);
  });
});
