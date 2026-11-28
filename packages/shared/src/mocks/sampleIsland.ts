/**
 * A small procedurally generated test island (24×8×24): stone core, dirt top,
 * a glass bridge, a few TNT blocks and a bedrock pillar. Deterministic.
 */
import { BlockType } from "../blocks.js";
import type { Vec3 } from "../coords.js";
import { encodeIslandRle, islandIndex, type IslandJson } from "../island.js";

export function makeSampleIsland(): IslandJson {
  const size: Vec3 = [24, 8, 24];
  const [sx, sy, sz] = size;
  const blocks = new Uint8Array(sx * sy * sz);
  const cx = sx / 2, cz = sz / 2;
  const at = (x: number, y: number, z: number) => islandIndex({ size }, x, y, z);

  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
        // Inverted-cone island: wide at top (y=5), narrow at bottom.
        const radius = y <= 5 ? 4 + y * 1.6 : 0;
        if (d > radius) continue;
        blocks[at(x, y, z)] = y === 5 ? BlockType.Dirt : y >= 3 ? BlockType.Dirt : BlockType.Stone;
      }
    }
  }
  // Glass bridge out to a little outcrop on +X.
  for (let x = 20; x < 24; x++) blocks[at(x, 5, 12)] = BlockType.Glass;
  // Scattered TNT just under the surface.
  for (const [x, z] of [[8, 8], [15, 9], [10, 16]] as const) blocks[at(x, 4, z)] = BlockType.TNT;
  // Bedrock safe pillar in the centre.
  for (let y = 0; y <= 5; y++) blocks[at(12, y, 12)] = BlockType.Bedrock;

  const spawns: Vec3[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    spawns.push([cx + Math.cos(a) * 6, 6, cz + Math.sin(a) * 6]);
  }

  return {
    version: 1,
    id: "sample",
    name: "Sample Isle",
    theme: "grass",
    size,
    origin: [0, 0, 0],
    rle: encodeIslandRle(blocks),
    spawns,
    markers: { center: [cx, 6, cz] },
  };
}
