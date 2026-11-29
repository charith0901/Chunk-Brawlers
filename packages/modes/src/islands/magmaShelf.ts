/**
 * "Magma Shelf" (Builder Panic): a wide, low, rounded-square slab over a lava sea, lava theme.
 * 40×3×40 box at the origin, centre column (20, 20). Block y 0 Stone, y 1-2 Dirt (surface y 2,
 * feet y 3). Footprint: |dx|^4 + |dz|^4 < 18.5^4 (a squircle), corners nibbled off by ~25%.
 * Spawns: 12 (8 on a ring of radius 11, 4 on radius 5). Deterministic.
 */
import { BlockType, createRng, type IslandJson } from "@cb/shared";
import { IslandGrid, ringColumns } from "./grid.js";

export const MAGMA_ISLAND_ID = "magma-shelf";
export const MAGMA_CENTER: readonly [number, number] = [20, 20];
export const MAGMA_HALF = 18.5;
/** Block y of the surface (feet y = 3). */
export const MAGMA_TOP_Y = 2;

export function makeMagmaShelfIsland(seed = 41): IslandJson {
  const rng = createRng(seed);
  const g = new IslandGrid([40, 3, 40]);
  const [cx, cz] = MAGMA_CENTER;
  const h4 = MAGMA_HALF ** 4;
  for (let z = 0; z < 40; z++) {
    for (let x = 0; x < 40; x++) {
      const dx = x + 0.5 - cx, dz = z + 0.5 - cz;
      const e = dx ** 4 + dz ** 4;
      if (e >= h4) continue;
      if (e > 0.75 * h4 && rng() < 0.25) continue;
      g.set(x, 0, z, BlockType.Stone);
      g.set(x, 1, z, BlockType.Dirt);
      g.set(x, 2, z, BlockType.Dirt);
    }
  }
  const spawns = [...ringColumns(cx, cz, 11, 8), ...ringColumns(cx, cz, 5, 4, Math.PI / 4)].map(([x, z]) => g.standOn(x, z));
  return g.toIsland({
    id: MAGMA_ISLAND_ID,
    name: "Magma Shelf",
    theme: "lava",
    spawns,
    markers: { center: [cx, MAGMA_TOP_Y + 1, cz] },
  });
}
