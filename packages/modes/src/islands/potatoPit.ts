/**
 * "Potato Pit" (Hot Potato TNT): a compact, thick, mostly Stone disc, junkyard theme, so a few
 * potato craters don't end the island at once. 22×6×22 box at the origin, centre column
 * (11, 11), radius 10.5.
 *
 * Materials: 4 layers (block y 0-3, surface y 3, feet y 4) inside d < 8.5, 3 at the rim. All
 * Stone except ~20% Dirt patches on the surface. Four 2-high scrap pillars (Stone with a Glass
 * cap) at radius 3.5 give a little cover. Spawns: 8 on a ring of radius 6.5. Deterministic.
 */
import { BlockType, createRng, type IslandJson } from "@cb/shared";
import { IslandGrid, ringColumns } from "./grid.js";

export const POTATO_ISLAND_ID = "potato-pit";
export const POTATO_CENTER: readonly [number, number] = [11, 11];
export const POTATO_RADIUS = 10.5;
/** Block y of the surface layer (feet y = POTATO_TOP_Y + 1). */
export const POTATO_TOP_Y = 3;

export function makePotatoPitIsland(seed = 23): IslandJson {
  const rng = createRng(seed);
  const g = new IslandGrid([22, 6, 22]);
  const [cx, cz] = POTATO_CENTER;
  const top = POTATO_TOP_Y;
  for (let z = 0; z < 22; z++) {
    for (let x = 0; x < 22; x++) {
      const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
      if (d >= POTATO_RADIUS) continue;
      const bottom = d < 8.5 ? 0 : 1;
      const dirt = rng() < 0.2;
      for (let y = bottom; y <= top; y++) g.set(x, y, z, y === top && dirt ? BlockType.Dirt : BlockType.Stone);
    }
  }
  for (const [x, z] of ringColumns(cx, cz, 3.5, 4, Math.PI / 4)) {
    g.set(x, top + 1, z, BlockType.Stone);
    g.set(x, top + 2, z, BlockType.Glass);
  }
  const spawns = ringColumns(cx, cz, 6.5, 8).map(([x, z]) => g.standOn(x, z));
  return g.toIsland({
    id: POTATO_ISLAND_ID,
    name: "Potato Pit",
    theme: "junkyard",
    spawns,
    markers: { center: [cx, top + 1, cz] },
  });
}
