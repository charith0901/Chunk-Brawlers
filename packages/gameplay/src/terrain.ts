/**
 * G-1: Rapier terrain built from an IWorld. One compound collider per non-empty chunk, made of
 * greedy-merged cuboids. (Rapier's Voxels shape was tried first: the player sank into it and caught
 * on internal edges.) World deltas mark their chunks dirty; `sync()` rebuilds only those chunks.
 * Crumbling blocks are still solid (only BLOCK_DEFS[type].solid matters).
 */
import {
  BLOCK_DEFS,
  CHUNK_SIZE,
  CHUNK_VOLUME,
  chunkKey,
  parseChunkKey,
  type BlockDelta,
  type BlockType,
  type IWorld,
} from "@cb/shared";
import { RAPIER } from "./physics.js";

type Collider = InstanceType<typeof RAPIER.Collider>;
type World = InstanceType<typeof RAPIER.World>;

const SOLID: readonly boolean[] = (() => {
  const out: boolean[] = [];
  for (let t = 0; t < 256; t++) out.push(BLOCK_DEFS[t as BlockType]?.solid ?? false);
  return out;
})();

const S = CHUNK_SIZE;
const visited = new Uint8Array(CHUNK_VOLUME);

/**
 * Greedy-merge the solid cells of one chunk into axis-aligned boxes (x, then z, then y).
 * Writes [x0, y0, z0, sx, sy, sz] per box into `out` and returns the box count.
 * Fewer, larger boxes mean fewer internal seams for the character controller to catch on.
 */
export function greedyBoxes(blocks: Readonly<Uint8Array>, out: Int32Array): number {
  visited.fill(0);
  const idx = (x: number, y: number, z: number) => x + z * S + y * S * S;
  const free = (x: number, y: number, z: number) => {
    const i = idx(x, y, z);
    return SOLID[blocks[i]!]! && visited[i] === 0;
  };
  let n = 0;
  for (let y = 0; y < S; y++)
    for (let z = 0; z < S; z++)
      for (let x = 0; x < S; x++) {
        if (!free(x, y, z)) continue;
        let sx = 1;
        while (x + sx < S && free(x + sx, y, z)) sx++;
        let sz = 1;
        grow: while (z + sz < S) {
          for (let i = 0; i < sx; i++) if (!free(x + i, y, z + sz)) break grow;
          sz++;
        }
        let sy = 1;
        growY: while (y + sy < S) {
          for (let k = 0; k < sz; k++) for (let i = 0; i < sx; i++) if (!free(x + i, y + sy, z + k)) break growY;
          sy++;
        }
        for (let j = 0; j < sy; j++) for (let k = 0; k < sz; k++) for (let i = 0; i < sx; i++) visited[idx(x + i, y + j, z + k)] = 1;
        const o = n * 6;
        out[o] = x;
        out[o + 1] = y;
        out[o + 2] = z;
        out[o + 3] = sx;
        out[o + 4] = sy;
        out[o + 5] = sz;
        n++;
      }
  return n;
}

export class TerrainColliders {
  private readonly colliders = new Map<string, Collider>();
  private readonly dirty = new Set<string>();
  private readonly scratch = new Int32Array(CHUNK_VOLUME * 6);
  private unsubscribe: () => void;
  /** Number of chunk colliders (re)built so far. For tests and profiling. */
  rebuilds = 0;

  constructor(
    private readonly physics: World,
    private readonly world: IWorld,
  ) {
    this.unsubscribe = world.onDelta((ds) => this.markDeltas(ds));
    this.rebuildAll();
  }

  get chunkCount(): number {
    return this.colliders.size;
  }

  get dirtyCount(): number {
    return this.dirty.size;
  }

  private markDeltas(deltas: readonly BlockDelta[]): void {
    for (const d of deltas) {
      this.dirty.add(chunkKey(Math.floor(d[0] / CHUNK_SIZE), Math.floor(d[1] / CHUNK_SIZE), Math.floor(d[2] / CHUNK_SIZE)));
    }
  }

  /** Drop everything and rebuild from the world (after world.loadIsland, which emits no deltas). */
  rebuildAll(): void {
    for (const c of this.colliders.values()) this.physics.removeCollider(c, false);
    this.colliders.clear();
    this.dirty.clear();
    // Sort keys so collider creation order (and thus Rapier's internal handles) is history-independent.
    const keys = [...this.world.chunkKeys()].sort();
    for (const k of keys) this.dirty.add(k);
    this.sync();
  }

  /**
   * Rebuild dirty chunks. Returns true if anything changed; the caller must then run
   * `physics.step()` so scene queries see the new colliders (Rapier updates its BVH in step()).
   */
  sync(): boolean {
    if (this.dirty.size === 0) return false;
    const keys = [...this.dirty].sort();
    this.dirty.clear();
    for (const k of keys) this.rebuildChunk(k);
    this.physics.step();
    return true;
  }

  private rebuildChunk(key: string): void {
    const old = this.colliders.get(key);
    if (old) {
      this.physics.removeCollider(old, false);
      this.colliders.delete(key);
    }
    const [cx, cy, cz] = parseChunkKey(key);
    const blocks = this.world.getChunkBlocks(cx, cy, cz);
    if (!blocks) return;
    const boxes = greedyBoxes(blocks, this.scratch);
    if (boxes === 0) return;
    const buf = this.scratch;
    const shapes: InstanceType<typeof RAPIER.Cuboid>[] = [];
    const positions: { x: number; y: number; z: number }[] = [];
    const rotations: { x: number; y: number; z: number; w: number }[] = [];
    for (let b = 0; b < boxes; b++) {
      const o = b * 6;
      const x0 = buf[o]!, y0 = buf[o + 1]!, z0 = buf[o + 2]!;
      const sx = buf[o + 3]!, sy = buf[o + 4]!, sz = buf[o + 5]!;
      shapes.push(new RAPIER.Cuboid(sx / 2, sy / 2, sz / 2));
      positions.push({ x: x0 + sx / 2, y: y0 + sy / 2, z: z0 + sz / 2 });
      rotations.push({ x: 0, y: 0, z: 0, w: 1 });
    }
    const desc = RAPIER.ColliderDesc.compound(shapes, positions, rotations).setTranslation(
      cx * CHUNK_SIZE,
      cy * CHUNK_SIZE,
      cz * CHUNK_SIZE,
    );
    this.colliders.set(key, this.physics.createCollider(desc));
    this.rebuilds++;
  }

  dispose(): void {
    this.unsubscribe();
    for (const c of this.colliders.values()) this.physics.removeCollider(c, false);
    this.colliders.clear();
    this.dirty.clear();
  }
}
