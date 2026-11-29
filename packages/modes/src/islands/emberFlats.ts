/**
 * "Ember Flats" (Meteor Shower): a wide, flat, fairly thin disc, lava theme. 36×4×36 box at the
 * origin, centre column (18, 18), radius 16.5. The surface is at block y 3 (feet y 4)
 * everywhere, so meteors are the only thing shaping it.
 *
 * Materials: top two layers Dirt with scattered Stone patches, deeper Stone. Thickness steps
 * down from 4 layers (d < 10) to 3 (d < 14) to 2 at the rim, thin enough that most meteor
 * craters punch a real hole. Deterministic.
 */
import { BlockType, createRng, type IslandJson } from "@cb/shared";
import { IslandGrid, ringColumns } from "./grid.js";

export const EMBER_ISLAND_ID = "ember-flats";
export const EMBER_CENTER: readonly [number, number] = [18, 18];
export const EMBER_RADIUS = 16.5;
/** Block y of the surface layer. */
export const EMBER_TOP_Y = 3;

export function makeEmberFlatsIsland(seed = 11): IslandJson {
  const rng = createRng(seed);
  const g = new IslandGrid([36, 4, 36]);
  const [cx, cz] = EMBER_CENTER;
  const top = EMBER_TOP_Y;
  for (let z = 0; z < 36; z++) {
    for (let x = 0; x < 36; x++) {
      const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
      if (d >= EMBER_RADIUS) continue;
      const bottom = top - (d < 10 ? 3 : d < 14 ? 2 : 1);
      const stonePatch = rng() < 0.12;
      for (let y = bottom; y <= top; y++) {
        const shallow = top - y < 2;
        g.set(x, y, z, shallow && !stonePatch ? BlockType.Dirt : BlockType.Stone);
      }
    }
  }
  const spawns = ringColumns(cx, cz, 9, 8).map(([x, z]) => g.standOn(x, z));
  return g.toIsland({
    id: EMBER_ISLAND_ID,
    name: "Ember Flats",
    theme: "lava",
    spawns,
    markers: { center: [cx, top + 1, cz] },
  });
}
