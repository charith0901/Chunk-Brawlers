/**
 * The voxel world interface. Implemented by @cb/world (Voxel agent).
 * Everyone else builds against THIS interface, never the implementation.
 * DEPENDED ON BY: world (implements), render, gameplay, modes, server, qa.
 */
import type { BlockType, CrackStage } from "./blocks.js";
import type { IslandJson } from "./island.js";

/** One block change, as sent on the wire: [x, y, z, type, stage]. type=Air means the block is gone. */
export type BlockDelta = [x: number, y: number, z: number, type: BlockType, stage: CrackStage];

/** What caused a hit. Used for scoring/credits ("knocked out with a thrown block") and TNT chains. */
export type HitCause =
  | { kind: "punch"; playerId: string }
  | { kind: "pound"; playerId: string }
  | { kind: "thrown"; playerId: string }
  | { kind: "explosion"; sourcePlayerId?: string }
  | { kind: "mode" }; // e.g. shrinking ring, meteors

export interface ExplosionEvent {
  pos: [number, number, number];
  radius: number;
  cause: HitCause;
}

export interface IWorld {
  readonly islandId: string;

  /** Block type at integer coords. Out-of-bounds returns Air. */
  getBlock(x: number, y: number, z: number): BlockType;
  /** Visible stage at integer coords (Solid for Air/out-of-bounds). */
  getStage(x: number, y: number, z: number): CrackStage;
  /** True if the block is solid for collision (Crumbling blocks are still solid until they turn to Air). */
  isSolid(x: number, y: number, z: number): boolean;

  /**
   * Apply `power` damage to a block. Returns the deltas produced *immediately*
   * (stage changes). Blocks reaching Crumbling are scheduled to become Air after CRUMBLE_MS;
   * those transitions come out of tick(). Hitting Air/Bedrock returns [].
   */
  hit(x: number, y: number, z: number, power: number, cause: HitCause): BlockDelta[];

  /** Force-set a block (mode setup, Builder Panic placement). Returns the delta, or null if unchanged. */
  setBlock(x: number, y: number, z: number, type: BlockType): BlockDelta | null;

  /**
   * Advance timers by dtMs: Crumbling → Air, TNT detonation and chain reactions.
   * Returns all deltas produced this tick.
   */
  tick(dtMs: number): BlockDelta[];

  /** Explosions that happened during the last tick() (for VFX/scoring). Cleared on each tick(). */
  drainExplosions(): ExplosionEvent[];

  /** Apply deltas received from the server (client-side mirror). Never generates new deltas. */
  applyDeltas(deltas: readonly BlockDelta[]): void;

  /** Load an island, replacing all state. */
  loadIsland(island: IslandJson): void;
  /** Serialize current blocks back to the island format (stages are dropped). */
  serialize(): IslandJson;

  /** Subscribe to every delta the world emits or applies. Returns an unsubscribe fn. Used by render to remesh dirty chunks. */
  onDelta(listener: (deltas: readonly BlockDelta[]) => void): () => void;

  /** Iterate chunk keys that contain at least one non-Air block. */
  chunkKeys(): Iterable<string>;
  /** Raw block types for a chunk (CHUNK_VOLUME, layout from coords.localIndex), or undefined if empty. */
  getChunkBlocks(cx: number, cy: number, cz: number): Readonly<Uint8Array> | undefined;
  /** Raw stages for a chunk, same layout. */
  getChunkStages(cx: number, cy: number, cz: number): Readonly<Uint8Array> | undefined;
}
