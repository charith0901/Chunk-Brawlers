/**
 * World change tracking for the renderer (R-2/R-3). Pure: no three.js, no DOM.
 *
 * - Subscribes to `world.onDelta` and marks touched chunks dirty, plus the face neighbour
 *   chunk(s) when a delta sits on a chunk border (their culled faces may now be visible).
 * - Keeps a shadow copy of block types/stages so each change knows what the block was before
 *   (the world has already applied the delta when listeners run). Used for break particles.
 * - Tracks the set of Crumbling blocks so the scene can draw them as shaking cubes.
 */
import { BlockType, CHUNK_SIZE, CHUNK_VOLUME, CrackStage, chunkKey, parseChunkKey, type BlockDelta, type IWorld } from "@cb/shared";

export type TrackedWorld = Pick<IWorld, "onDelta" | "chunkKeys" | "getChunkBlocks" | "getChunkStages">;

export interface BlockChange {
  x: number;
  y: number;
  z: number;
  prevType: BlockType;
  prevStage: CrackStage;
  type: BlockType;
  stage: CrackStage;
}

export interface CrumblingBlock {
  x: number;
  y: number;
  z: number;
  type: BlockType;
}

const N = CHUNK_SIZE;

/** Stable numeric key for a block (coords within ±2^20). */
export function blockKey(x: number, y: number, z: number): number {
  return ((x + 0x80000) * 0x100000 + (z + 0x80000)) * 0x400 + (y + 0x200);
}

interface Shadow {
  types: Uint8Array;
  stages: Uint8Array;
}

export class WorldChangeTracker {
  /** Chunk keys needing a remesh, in the order they were first marked. */
  readonly dirty = new Set<string>();
  /** Every Crumbling (not yet Air) block, keyed by blockKey. */
  readonly crumbling = new Map<number, CrumblingBlock>();

  private shadow = new Map<string, Shadow>();
  private changes: BlockChange[] = [];
  private unsubscribe: () => void;

  constructor(private readonly world: TrackedWorld) {
    this.unsubscribe = world.onDelta((d) => this.onDeltas(d));
    this.reset();
  }

  /** Re-read the whole world (after loadIsland). Marks every chunk dirty, including chunks that vanished. */
  reset(): void {
    for (const k of this.shadow.keys()) this.dirty.add(k);
    this.shadow.clear();
    this.crumbling.clear();
    this.changes.length = 0;
    for (const key of this.world.chunkKeys()) {
      const [cx, cy, cz] = parseChunkKey(key);
      const blocks = this.world.getChunkBlocks(cx, cy, cz);
      if (!blocks) continue;
      const stages = this.world.getChunkStages(cx, cy, cz);
      const s: Shadow = { types: Uint8Array.from(blocks), stages: stages ? Uint8Array.from(stages) : new Uint8Array(CHUNK_VOLUME) };
      this.shadow.set(key, s);
      this.dirty.add(key);
      for (let i = 0; i < CHUNK_VOLUME; i++) {
        if (s.stages[i] === CrackStage.Crumbling && s.types[i] !== BlockType.Air) {
          const x = cx * N + (i % N), z = cz * N + (Math.floor(i / N) % N), y = cy * N + Math.floor(i / (N * N));
          this.crumbling.set(blockKey(x, y, z), { x, y, z, type: s.types[i] as BlockType });
        }
      }
    }
  }

  private markChunk(cx: number, cy: number, cz: number): void {
    this.dirty.add(chunkKey(cx, cy, cz));
  }

  /** Border neighbours only matter if they have blocks (otherwise they have no faces to update). */
  private markNeighbour(cx: number, cy: number, cz: number): void {
    const k = chunkKey(cx, cy, cz);
    if (this.shadow.has(k)) this.dirty.add(k);
  }

  private onDeltas(deltas: readonly BlockDelta[]): void {
    for (const [x, y, z, type, stage] of deltas) {
      const cx = Math.floor(x / N), cy = Math.floor(y / N), cz = Math.floor(z / N);
      const lx = x - cx * N, ly = y - cy * N, lz = z - cz * N;
      this.markChunk(cx, cy, cz);
      if (lx === 0) this.markNeighbour(cx - 1, cy, cz);
      else if (lx === N - 1) this.markNeighbour(cx + 1, cy, cz);
      if (ly === 0) this.markNeighbour(cx, cy - 1, cz);
      else if (ly === N - 1) this.markNeighbour(cx, cy + 1, cz);
      if (lz === 0) this.markNeighbour(cx, cy, cz - 1);
      else if (lz === N - 1) this.markNeighbour(cx, cy, cz + 1);

      const key = chunkKey(cx, cy, cz);
      let s = this.shadow.get(key);
      if (!s) {
        s = { types: new Uint8Array(CHUNK_VOLUME), stages: new Uint8Array(CHUNK_VOLUME) };
        this.shadow.set(key, s);
      }
      const i = lx + lz * N + ly * N * N;
      const prevType = s.types[i] as BlockType;
      const prevStage = s.stages[i] as CrackStage;
      const st = type === BlockType.Air ? CrackStage.Solid : stage;
      s.types[i] = type;
      s.stages[i] = st;

      const bk = blockKey(x, y, z);
      if (type !== BlockType.Air && st === CrackStage.Crumbling) this.crumbling.set(bk, { x, y, z, type });
      else this.crumbling.delete(bk);

      if (prevType !== type || prevStage !== st) {
        this.changes.push({ x, y, z, prevType, prevStage, type, stage: st });
      }
    }
  }

  /** Remove and return up to `max` dirty chunk keys (oldest first). */
  takeDirty(max = Infinity): string[] {
    const out: string[] = [];
    for (const k of this.dirty) {
      if (out.length >= max) break;
      out.push(k);
    }
    for (const k of out) this.dirty.delete(k);
    return out;
  }

  /** Block changes since the last drain (for VFX). */
  drainChanges(): BlockChange[] {
    const c = this.changes;
    this.changes = [];
    return c;
  }

  dispose(): void {
    this.unsubscribe();
    this.shadow.clear();
    this.crumbling.clear();
    this.dirty.clear();
  }
}
