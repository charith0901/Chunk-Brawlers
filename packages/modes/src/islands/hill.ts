/**
 * "Crumbling Hill" (King of the Crumbling Hill): a round, five-step terraced hill on a floating
 * base. Grass theme. 28×14×28 box at the origin, centre column (14, 14).
 *
 *   terrace     horizontal distance d   top block y   feet y
 *   summit      d < 3.2                 12            13      ← the scoring zone, markers.peak
 *   2           d < 5.7                 10            11
 *   3           d < 8.2                  8             9      ← spawns (8, d ≈ 7)
 *   4           d < 10.7                 6             7
 *   rim         d < 13.2                 4             5
 *
 * Materials: the top three layers of every column are Dirt (2 hits), deeper is Stone (3 hits).
 * A few Glass (ice) patches sit on the lower terraces. The underside is an inverted cone, so
 * columns get thinner towards the rim. Deterministic: same seed, same hill.
 */
import { BlockType, createRng, type IslandJson, type Vec3 } from "@cb/shared";
import { IslandGrid, ringColumns } from "./grid.js";

export const HILL_ISLAND_ID = "crumbling-hill";
export const HILL_CENTER: readonly [number, number] = [14, 14];
/** Feet position on top of the summit. */
export const HILL_PEAK: Vec3 = [14, 13, 14];

const TERRACES: ReadonlyArray<readonly [maxD: number, topY: number]> = [
  [3.2, 12],
  [5.7, 10],
  [8.2, 8],
  [10.7, 6],
  [13.2, 4],
];

export function hillTopAt(d: number): number {
  for (const [maxD, top] of TERRACES) if (d < maxD) return top;
  return -1;
}

export function makeHillIsland(seed = 7): IslandJson {
  const rng = createRng(seed);
  const g = new IslandGrid([28, 14, 28]);
  const [cx, cz] = HILL_CENTER;
  const spawnCols = ringColumns(cx, cz, 7, 8, Math.PI / 8);
  const isSpawn = (x: number, z: number) => spawnCols.some(([sx, sz]) => sx === x && sz === z);

  for (let z = 0; z < 28; z++) {
    for (let x = 0; x < 28; x++) {
      const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
      const top = hillTopAt(d);
      if (top < 0) continue;
      const bottom = Math.min(top - 1, Math.floor(d * 0.3));
      for (let y = bottom; y <= top; y++) g.set(x, y, z, top - y < 3 ? BlockType.Dirt : BlockType.Stone);
      // Ice patches on the two lowest terraces (never under a spawn).
      if (top <= 6 && !isSpawn(x, z) && rng() < 0.08) g.set(x, top, z, BlockType.Glass);
    }
  }

  const spawns = spawnCols.map(([x, z]) => g.standOn(x, z));
  return g.toIsland({
    id: HILL_ISLAND_ID,
    name: "Crumbling Hill",
    theme: "grass",
    spawns,
    markers: { center: [cx, 13, cz], peak: [HILL_PEAK[0], HILL_PEAK[1], HILL_PEAK[2]] },
  });
}
