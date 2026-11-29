/**
 * Island sanity checks shared by the island tests: RLE size, spawns standing on solid ground
 * with two blocks of headroom, and markers (including the required `center`) inside the box.
 */
import { BLOCK_DEFS, decodeIslandRle, islandIndex, type BlockType, type IslandJson, type Vec3 } from "@cb/shared";

export function validateIsland(island: IslandJson): string[] {
  const errors: string[] = [];
  let blocks: Uint8Array;
  try {
    blocks = decodeIslandRle(island);
  } catch (e) {
    return [(e as Error).message];
  }
  const [sx, sy, sz] = island.size;
  const [ox, oy, oz] = island.origin;
  const solidAt = (x: number, y: number, z: number): boolean => {
    const lx = x - ox, ly = y - oy, lz = z - oz;
    if (lx < 0 || ly < 0 || lz < 0 || lx >= sx || ly >= sy || lz >= sz) return false;
    return BLOCK_DEFS[blocks[islandIndex(island, lx, ly, lz)]! as BlockType].solid;
  };
  const inBox = (p: Vec3): boolean =>
    p[0] >= ox && p[0] <= ox + sx && p[1] >= oy && p[1] <= oy + sy && p[2] >= oz && p[2] <= oz + sz;

  if (island.spawns.length === 0) errors.push("no spawns");
  island.spawns.forEach((s, i) => {
    const x = Math.floor(s[0]), z = Math.floor(s[2]);
    const feet = Math.floor(s[1] + 1e-6);
    if (!solidAt(x, feet - 1, z)) errors.push(`spawn ${i} ${JSON.stringify(s)}: no solid block below`);
    if (solidAt(x, feet, z) || solidAt(x, feet + 1, z)) errors.push(`spawn ${i} ${JSON.stringify(s)}: no headroom`);
  });
  if (!island.markers?.center) errors.push("missing markers.center");
  for (const [k, p] of Object.entries(island.markers ?? {})) if (!inBox(p)) errors.push(`marker ${k} outside the box`);
  return errors;
}
