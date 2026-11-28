import { describe, expect, it } from "vitest";
import { BlockType, CRUMBLE_MS, CrackStage, TICK_MS, decodeIslandRle, type BlockDelta } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { StubWorld } from "./StubWorld.js";

const cause = { kind: "mode" } as const;

describe("StubWorld", () => {
  it("loads and serializes the island losslessly", () => {
    const island = makeSampleIsland();
    const w = new StubWorld(island);
    expect(w.islandId).toBe("sample");
    expect(decodeIslandRle(w.serialize())).toEqual(decodeIslandRle(island));
    expect(w.getBlock(12, 0, 12)).toBe(BlockType.Bedrock);
    expect(w.getBlock(-5, 0, 0)).toBe(BlockType.Air);
  });

  it("follows Solid → Cracked → Crumbling → Air and emits deltas", () => {
    const w = new StubWorld(makeSampleIsland());
    const seen: BlockDelta[] = [];
    w.onDelta((d) => seen.push(...d));
    expect(w.getBlock(12, 5, 8)).toBe(BlockType.Dirt);
    expect(w.hit(12, 5, 8, 1, cause)).toEqual([[12, 5, 8, BlockType.Dirt, CrackStage.Cracked]]);
    expect(w.hit(12, 5, 8, 1, cause)).toEqual([[12, 5, 8, BlockType.Dirt, CrackStage.Crumbling]]);
    expect(w.isSolid(12, 5, 8)).toBe(true);
    expect(w.tick(CRUMBLE_MS - 1)).toEqual([]);
    expect(w.tick(1)).toEqual([[12, 5, 8, BlockType.Air, CrackStage.Solid]]);
    expect(w.getBlock(12, 5, 8)).toBe(BlockType.Air);
    expect(seen).toHaveLength(3);
    expect(w.hit(12, 0, 12, 99, cause)).toEqual([]); // bedrock
  });

  it("TNT explodes when it turns to Air", () => {
    const w = new StubWorld(makeSampleIsland());
    expect(w.getBlock(8, 4, 8)).toBe(BlockType.TNT);
    w.hit(8, 4, 8, 1, cause);
    let out: BlockDelta[] = [];
    for (let t = 0; t <= CRUMBLE_MS && out.length === 0; t += TICK_MS) out = w.tick(TICK_MS);
    expect(out.length).toBeGreaterThan(1);
    expect(w.drainExplosions()).toHaveLength(1);
  });
});
