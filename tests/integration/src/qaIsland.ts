/**
 * The QA island: the shared sample island (24×8×24) with extra TNT buried at seeded spots,
 * so chaos runs see plenty of explosions and chain reactions. Deterministic per seed.
 */
import { BlockType, createRng, decodeIslandRle, encodeIslandRle, islandIndex, type IslandJson } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";

export const QA_EXTRA_TNT = 14;

export function qaIsland(seed: number): IslandJson {
  const base = makeSampleIsland();
  const blocks = decodeIslandRle(base);
  const rng = createRng(seed ^ 0x51a4d);
  const [sx, , sz] = base.size;
  let placed = 0;
  for (let attempt = 0; attempt < 2000 && placed < QA_EXTRA_TNT; attempt++) {
    const x = Math.floor(rng() * sx), z = Math.floor(rng() * sz), y = 1 + Math.floor(rng() * 4);
    const i = islandIndex(base, x, y, z);
    const t = blocks[i];
    if (t === BlockType.Dirt || t === BlockType.Stone) {
      blocks[i] = BlockType.TNT;
      placed++;
    }
  }
  return { ...base, id: "qa-sample", name: "QA Sample Isle", rle: encodeIslandRle(blocks) };
}
