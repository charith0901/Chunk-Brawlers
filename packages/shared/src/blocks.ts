/**
 * Block types and destruction stages.
 * DEPENDED ON BY: world, render, gameplay, modes, server, qa.
 */

export enum BlockType {
  Air = 0,
  Dirt = 1,
  Stone = 2,
  Glass = 3,
  TNT = 4,
  Bedrock = 5,
}

/**
 * Visible destruction stage. Gone == BlockType.Air (there is no "Gone" stage).
 *
 * Lifecycle: Solid → (hits) → Cracked → (final hit) → Crumbling → (CRUMBLE_MS) → Air.
 * Blocks needing 1 hit (Glass, TNT) skip Cracked and go straight to Crumbling.
 * The world tracks hidden per-block `damage`; stage is derived from it (see stageForDamage).
 */
export enum CrackStage {
  Solid = 0,
  Cracked = 1,
  Crumbling = 2,
}

export interface BlockDef {
  type: BlockType;
  name: string;
  /** Hits (power units) needed to reach Crumbling. Infinity = unbreakable. */
  hitsToBreak: number;
  /** Is this block solid for collision? */
  solid: boolean;
  /** Low-friction surface. */
  slippery: boolean;
  /** If > 0, the block explodes when it becomes Air, hitting all blocks within this radius. */
  explodeRadius: number;
  /** Damage power applied to each block in the explosion radius. */
  explodePower: number;
  /** Placeholder colour for procedural rendering (0xRRGGBB). */
  color: number;
}

export const BLOCK_DEFS: Readonly<Record<BlockType, BlockDef>> = {
  [BlockType.Air]: {
    type: BlockType.Air, name: "air", hitsToBreak: 0, solid: false, slippery: false,
    explodeRadius: 0, explodePower: 0, color: 0x000000,
  },
  [BlockType.Dirt]: {
    type: BlockType.Dirt, name: "dirt", hitsToBreak: 2, solid: true, slippery: false,
    explodeRadius: 0, explodePower: 0, color: 0x6fae3c,
  },
  [BlockType.Stone]: {
    type: BlockType.Stone, name: "stone", hitsToBreak: 3, solid: true, slippery: false,
    explodeRadius: 0, explodePower: 0, color: 0x8a8f98,
  },
  [BlockType.Glass]: {
    type: BlockType.Glass, name: "glass", hitsToBreak: 1, solid: true, slippery: true,
    explodeRadius: 0, explodePower: 0, color: 0xbfe8ff,
  },
  [BlockType.TNT]: {
    type: BlockType.TNT, name: "tnt", hitsToBreak: 1, solid: true, slippery: false,
    explodeRadius: 2, explodePower: 3, color: 0xd63a2f,
  },
  [BlockType.Bedrock]: {
    type: BlockType.Bedrock, name: "bedrock", hitsToBreak: Infinity, solid: true, slippery: false,
    explodeRadius: 0, explodePower: 0, color: 0x2b2b33,
  },
};

export const BLOCK_TYPES: readonly BlockType[] = Object.values(BlockType).filter(
  (v): v is BlockType => typeof v === "number",
);

export function isBreakable(type: BlockType): boolean {
  const def = BLOCK_DEFS[type];
  return def.solid && Number.isFinite(def.hitsToBreak);
}

/** Derive the visible stage from hidden accumulated damage. */
export function stageForDamage(type: BlockType, damage: number): CrackStage {
  const hits = BLOCK_DEFS[type].hitsToBreak;
  if (damage <= 0 || !Number.isFinite(hits)) return CrackStage.Solid;
  if (damage >= hits) return CrackStage.Crumbling;
  return CrackStage.Cracked;
}
