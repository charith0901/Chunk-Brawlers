/**
 * "Layer Cake" (Dig Down): a thick, flat-bottomed cylinder, candy theme. 24×12×24 box at the
 * origin, centre column (12, 12), radius 11. Twelve layers deep (block y 0..11, feet y 12 on
 * top), no Bedrock anywhere, so every column can be dug through. The goal portal hangs below
 * the bottom (see DIG_GOAL), inside the footprint, so only a player who came down through the
 * island can cross the bottom plane inside it.
 *
 * Strata, top to bottom: the top layer is Dirt; each deeper layer has a base material
 * (bands of Dirt and Stone, chosen by the seeded rng) with ~12% Glass pockets (1 hit, slippery
 * "rock candy") and ~10% of the other material mixed in. Deterministic.
 */
import { BlockType, createRng, type IslandJson, type Vec3 } from "@cb/shared";
import { IslandGrid, ringColumns } from "./grid.js";

export const CAKE_ISLAND_ID = "layer-cake";
export const CAKE_CENTER: readonly [number, number] = [12, 12];
export const CAKE_RADIUS = 11;
export const CAKE_LAYERS = 12;
/** Feet y standing on top of the cake. */
export const CAKE_TOP_FEET_Y = CAKE_LAYERS;
/** World y of the cake's underside. */
export const CAKE_BOTTOM_Y = 0;
/** The goal portal: 3 blocks under the bottom, radius 3.5 around the centre column. */
export const DIG_GOAL: { center: Vec3; radius: number } = { center: [12, -3, 12], radius: 3.5 };

export function makeLayerCakeIsland(seed = 5): IslandJson {
  const rng = createRng(seed);
  const g = new IslandGrid([24, CAKE_LAYERS, 24]);
  const [cx, cz] = CAKE_CENTER;
  // Base material per layer (y = 11 is the top).
  const base: BlockType[] = [];
  let cur = BlockType.Dirt;
  for (let y = CAKE_LAYERS - 1; y >= 0; y--) {
    if (y < CAKE_LAYERS - 1 && rng() < 0.45) cur = cur === BlockType.Dirt ? BlockType.Stone : BlockType.Dirt;
    base[y] = y === CAKE_LAYERS - 1 ? BlockType.Dirt : cur;
  }
  for (let y = 0; y < CAKE_LAYERS; y++) {
    const b = base[y]!;
    const other = b === BlockType.Dirt ? BlockType.Stone : BlockType.Dirt;
    for (let z = 0; z < 24; z++) {
      for (let x = 0; x < 24; x++) {
        if (Math.hypot(x + 0.5 - cx, z + 0.5 - cz) >= CAKE_RADIUS) continue;
        let t = b;
        if (y < CAKE_LAYERS - 1) {
          const r = rng();
          if (r < 0.12) t = BlockType.Glass;
          else if (r < 0.22) t = other;
        }
        g.set(x, y, z, t);
      }
    }
  }
  const spawns = ringColumns(cx, cz, 7, 8).map(([x, z]) => g.standOn(x, z));
  return g.toIsland({
    id: CAKE_ISLAND_ID,
    name: "Layer Cake",
    theme: "candy",
    spawns,
    markers: { center: [cx, CAKE_TOP_FEET_Y, cz] },
  });
}
