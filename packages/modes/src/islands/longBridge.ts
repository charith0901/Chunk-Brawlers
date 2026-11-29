/**
 * "Long Bridge" (Bridge Rush): two Stone bases joined by a narrow 48-block bridge, ice theme.
 * 64×4×13 box at the origin, laid out along +X:
 *
 *   x 0-7     Red base   (8×13 Stone, block y 0-2, surface y 2, feet y 3), flag at (4, 3, 6.5)
 *   x 8-55    the bridge (48 long, 3 wide at z 5-7; 5 wide at z 4-8 for the middle 8 blocks)
 *   x 56-63   Blue base  (mirror), flag at (60, 3, 6.5)
 *
 * The bridge is 2 layers: the surface (y 2) mostly Dirt with ~30% Glass, a Dirt spine (y 1)
 * under the centre line only, so punches erode it fast. A 1-high Stone rim (y 3) runs along the
 * back edge of each base. Spawns: 8 per base, listed alternating Red, Blue. Markers: center,
 * flag0 (Red home), flag1 (Blue home). Deterministic.
 */
import { BlockType, createRng, type IslandJson, type Vec3 } from "@cb/shared";
import { IslandGrid } from "./grid.js";

export const BRIDGE_ISLAND_ID = "long-bridge";
export const BRIDGE_LENGTH = 48;
export const BRIDGE_BASE_LEN = 8;
export const BRIDGE_WIDTH_Z = 13;
/** Block y of the surface (feet y = 3). */
export const BRIDGE_TOP_Y = 2;
/** Bridge blocks: x in [BRIDGE_X0, BRIDGE_X1), centre line z = 6. */
export const BRIDGE_X0 = BRIDGE_BASE_LEN;
export const BRIDGE_X1 = BRIDGE_BASE_LEN + BRIDGE_LENGTH;
/** Flag home positions (feet), indexed by team (0 = Red, 1 = Blue). */
export const BRIDGE_FLAGS: readonly Vec3[] = [
  [BRIDGE_BASE_LEN / 2, BRIDGE_TOP_Y + 1, 6.5],
  [BRIDGE_X1 + BRIDGE_BASE_LEN / 2, BRIDGE_TOP_Y + 1, 6.5],
];

export function makeLongBridgeIsland(seed = 31): IslandJson {
  const rng = createRng(seed);
  const sx = BRIDGE_X1 + BRIDGE_BASE_LEN;
  const sz = BRIDGE_WIDTH_Z;
  const g = new IslandGrid([sx, 4, sz]);
  const top = BRIDGE_TOP_Y;
  // Bases.
  for (const x0 of [0, BRIDGE_X1]) {
    for (let x = x0; x < x0 + BRIDGE_BASE_LEN; x++)
      for (let z = 0; z < sz; z++) for (let y = 0; y <= top; y++) g.set(x, y, z, BlockType.Stone);
    const back = x0 === 0 ? 0 : sx - 1;
    for (let z = 0; z < sz; z++) g.set(back, top + 1, z, BlockType.Stone);
  }
  // Bridge.
  const mid = (BRIDGE_X0 + BRIDGE_X1) / 2;
  for (let x = BRIDGE_X0; x < BRIDGE_X1; x++) {
    const wide = Math.abs(x + 0.5 - mid) < 4;
    for (let z = wide ? 4 : 5; z <= (wide ? 8 : 7); z++) g.set(x, top, z, rng() < 0.3 ? BlockType.Glass : BlockType.Dirt);
    g.set(x, top - 1, 6, BlockType.Dirt);
  }
  const spawns: Vec3[] = [];
  for (const sxz of [
    [1.5, 1.5],
    [6.5, 1.5],
    [1.5, 4.5],
    [6.5, 4.5],
    [1.5, 8.5],
    [6.5, 8.5],
    [1.5, 11.5],
    [6.5, 11.5],
  ] as const) {
    spawns.push([sxz[0], top + 1, sxz[1]]);
    spawns.push([sx - sxz[0], top + 1, sxz[1]]);
  }
  return g.toIsland({
    id: BRIDGE_ISLAND_ID,
    name: "Long Bridge",
    theme: "ice",
    spawns,
    markers: {
      center: [mid, top + 1, 6.5],
      flag0: [...BRIDGE_FLAGS[0]!] as Vec3,
      flag1: [...BRIDGE_FLAGS[1]!] as Vec3,
    },
  });
}
