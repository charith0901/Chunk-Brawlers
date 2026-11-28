import { describe, expect, it } from "vitest";
import { BLOCK_DEFS, BLOCK_TYPES, BlockType, CrackStage, isBreakable, stageForDamage } from "./blocks.js";

describe("blocks", () => {
  it("has a def for every BlockType, keyed consistently", () => {
    expect(BLOCK_TYPES.length).toBe(6);
    for (const t of BLOCK_TYPES) expect(BLOCK_DEFS[t].type).toBe(t);
  });

  it("matches the GDD hit counts", () => {
    expect(BLOCK_DEFS[BlockType.Glass].hitsToBreak).toBe(1);
    expect(BLOCK_DEFS[BlockType.Dirt].hitsToBreak).toBe(2);
    expect(BLOCK_DEFS[BlockType.Stone].hitsToBreak).toBe(3);
    expect(isBreakable(BlockType.Bedrock)).toBe(false);
    expect(isBreakable(BlockType.Air)).toBe(false);
    expect(BLOCK_DEFS[BlockType.TNT].explodeRadius).toBe(2);
  });

  it("derives stages from damage", () => {
    expect(stageForDamage(BlockType.Stone, 0)).toBe(CrackStage.Solid);
    expect(stageForDamage(BlockType.Stone, 1)).toBe(CrackStage.Cracked);
    expect(stageForDamage(BlockType.Stone, 2)).toBe(CrackStage.Cracked);
    expect(stageForDamage(BlockType.Stone, 3)).toBe(CrackStage.Crumbling);
    expect(stageForDamage(BlockType.Glass, 1)).toBe(CrackStage.Crumbling);
    expect(stageForDamage(BlockType.Bedrock, 99)).toBe(CrackStage.Solid);
  });
});
