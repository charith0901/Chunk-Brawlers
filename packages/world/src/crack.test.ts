import { describe, expect, it } from "vitest";
import { BLOCK_DEFS, BlockType, CRUMBLE_MS, CrackStage, type BlockDelta, type HitCause } from "@cb/shared";
import { createWorld } from "./index.js";

const punch: HitCause = { kind: "punch", playerId: "p1" };

describe("V-2 crack lifecycle", () => {
  const cases: [BlockType, number, CrackStage[]][] = [
    [BlockType.Glass, 1, [CrackStage.Crumbling]],
    [BlockType.TNT, 1, [CrackStage.Crumbling]],
    [BlockType.Dirt, 2, [CrackStage.Cracked, CrackStage.Crumbling]],
    [BlockType.Stone, 3, [CrackStage.Cracked, CrackStage.Cracked, CrackStage.Crumbling]],
  ];

  for (const [type, hits, stages] of cases) {
    it(`${BlockType[type]} needs ${hits} hit(s): ${stages.map((s) => CrackStage[s]).join(" → ")} → Air`, () => {
      expect(BLOCK_DEFS[type].hitsToBreak).toBe(hits);
      const w = createWorld();
      w.setBlock(3, 4, 5, type);
      const seen: CrackStage[] = [];
      const deltas: BlockDelta[] = [];
      for (let i = 0; i < hits; i++) {
        deltas.push(...w.hit(3, 4, 5, 1, punch));
        seen.push(w.getStage(3, 4, 5));
        expect(w.getBlock(3, 4, 5)).toBe(type);
        expect(w.isSolid(3, 4, 5)).toBe(true); // Crumbling is still solid
      }
      expect(seen).toEqual(stages);
      // a delta only when the stage changes
      const distinct = stages.filter((s, i) => s !== stages[i - 1]);
      expect(deltas).toEqual(distinct.map((s) => [3, 4, 5, type, s]));
      // further hits on a Crumbling block do nothing
      expect(w.hit(3, 4, 5, 5, punch)).toEqual([]);
      expect(w.tick(CRUMBLE_MS)).toEqual([[3, 4, 5, BlockType.Air, CrackStage.Solid]]);
      expect(w.getBlock(3, 4, 5)).toBe(BlockType.Air);
      expect(w.isSolid(3, 4, 5)).toBe(false);
    });
  }

  it("Stone: the middle hit changes nothing visible and emits no delta", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.Stone);
    expect(w.hit(0, 0, 0, 1, punch)).toEqual([[0, 0, 0, BlockType.Stone, CrackStage.Cracked]]);
    expect(w.hit(0, 0, 0, 1, punch)).toEqual([]);
    expect(w.getDamage(0, 0, 0)).toBe(2);
    expect(w.hit(0, 0, 0, 1, punch)).toEqual([[0, 0, 0, BlockType.Stone, CrackStage.Crumbling]]);
  });

  it("power ≥ hitsToBreak goes straight to Crumbling", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.Stone);
    expect(w.hit(0, 0, 0, 3, punch)).toEqual([[0, 0, 0, BlockType.Stone, CrackStage.Crumbling]]);
    w.setBlock(1, 0, 0, BlockType.Dirt);
    expect(w.hit(1, 0, 0, 1000, punch)).toEqual([[1, 0, 0, BlockType.Dirt, CrackStage.Crumbling]]);
  });

  it("Bedrock is immune", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.Bedrock);
    for (let i = 0; i < 300; i++) expect(w.hit(0, 0, 0, 100, punch)).toEqual([]);
    expect(w.getStage(0, 0, 0)).toBe(CrackStage.Solid);
    expect(w.getDamage(0, 0, 0)).toBe(0);
    expect(w.tick(10_000)).toEqual([]);
    expect(w.getBlock(0, 0, 0)).toBe(BlockType.Bedrock);
  });

  it("Air and out-of-bounds hits return []", () => {
    const w = createWorld();
    expect(w.hit(0, 0, 0, 1, punch)).toEqual([]);
    w.setBlock(0, 0, 0, BlockType.Dirt);
    expect(w.hit(1, 0, 0, 1, punch)).toEqual([]);
    expect(w.hit(-500, 0, 0, 1, punch)).toEqual([]);
  });

  it("zero or negative power does nothing", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.Glass);
    expect(w.hit(0, 0, 0, 0, punch)).toEqual([]);
    expect(w.hit(0, 0, 0, -1, punch)).toEqual([]);
    expect(w.getStage(0, 0, 0)).toBe(CrackStage.Solid);
  });

  it("Crumbling → Air exactly at CRUMBLE_MS, not before", () => {
    const w = createWorld();
    w.setBlock(-5, -5, -5, BlockType.Glass);
    w.hit(-5, -5, -5, 1, punch);
    expect(w.tick(CRUMBLE_MS - 1)).toEqual([]);
    expect(w.getBlock(-5, -5, -5)).toBe(BlockType.Glass);
    expect(w.getStage(-5, -5, -5)).toBe(CrackStage.Crumbling);
    expect(w.isSolid(-5, -5, -5)).toBe(true);
    expect(w.tick(1)).toEqual([[-5, -5, -5, BlockType.Air, CrackStage.Solid]]);
    expect(w.tick(1000)).toEqual([]);
  });

  it("the crumble timer starts at the time of the hit, across many small ticks", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.Glass);
    w.setBlock(1, 0, 0, BlockType.Glass);
    w.hit(0, 0, 0, 1, punch);
    w.tick(100);
    w.hit(1, 0, 0, 1, punch);
    const airAt: Record<string, number> = {};
    for (let t = 100; t < 1000; t += 10) for (const d of w.tick(10)) airAt[`${d[0]}`] = t + 10;
    expect(airAt).toEqual({ "0": CRUMBLE_MS, "1": 100 + CRUMBLE_MS });
  });

  it("works on chunk boundaries and negative coordinates", () => {
    const w = createWorld();
    const pts: [number, number, number][] = [[-1, -1, -1], [-16, 0, 15], [15, 16, -17], [0, -1, 0], [16, 16, 16]];
    for (const [x, y, z] of pts) w.setBlock(x, y, z, BlockType.Dirt);
    for (const [x, y, z] of pts) {
      expect(w.hit(x, y, z, 1, punch)).toEqual([[x, y, z, BlockType.Dirt, CrackStage.Cracked]]);
      expect(w.getStage(x + 1, y, z)).toBe(CrackStage.Solid); // neighbour untouched
    }
    for (const [x, y, z] of pts) w.hit(x, y, z, 1, punch);
    expect(w.tick(CRUMBLE_MS)).toEqual(pts.map(([x, y, z]) => [x, y, z, BlockType.Air, CrackStage.Solid]));
    expect([...w.chunkKeys()]).toEqual([]);
  });

  it("setBlock cancels a pending crumble", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.Glass);
    w.hit(0, 0, 0, 1, punch);
    expect(w.setBlock(0, 0, 0, BlockType.Stone)).toEqual([0, 0, 0, BlockType.Stone, CrackStage.Solid]);
    expect(w.tick(CRUMBLE_MS)).toEqual([]);
    expect(w.getBlock(0, 0, 0)).toBe(BlockType.Stone);
    expect(w.pendingCrumbles).toBe(0);
  });

  it("setBlock on a cracked block of the same type resets it", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.Dirt);
    w.hit(0, 0, 0, 1, punch);
    expect(w.setBlock(0, 0, 0, BlockType.Dirt)).toEqual([0, 0, 0, BlockType.Dirt, CrackStage.Solid]);
    expect(w.getDamage(0, 0, 0)).toBe(0);
    expect(w.getStage(0, 0, 0)).toBe(CrackStage.Solid);
  });
});
