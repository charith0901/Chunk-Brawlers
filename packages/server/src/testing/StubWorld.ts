/**
 * Minimal in-memory IWorld used by the server until @cb/world (VoxelWorld) lands.
 * Dense arrays over the island's bounding box; everything outside is Air.
 * Follows the destruction lifecycle from docs/contracts.md closely enough for netcode tests:
 * Solid → Cracked → Crumbling → (CRUMBLE_MS) → Air, TNT explodes and chains.
 *
 * Swap in the real world through the `createWorld` factory (see server.ts / BrawlRoom.ts).
 */
import {
  BLOCK_DEFS,
  BlockType,
  CHUNK_SIZE,
  CHUNK_VOLUME,
  CRUMBLE_MS,
  CrackStage,
  chunkKey,
  decodeIslandRle,
  encodeIslandRle,
  isBreakable,
  localIndex,
  stageForDamage,
  type BlockDelta,
  type ExplosionEvent,
  type HitCause,
  type IWorld,
  type IslandJson,
} from "@cb/shared";

type Listener = (deltas: readonly BlockDelta[]) => void;

export class StubWorld implements IWorld {
  private island: IslandJson | null = null;
  private size: [number, number, number] = [0, 0, 0];
  private origin: [number, number, number] = [0, 0, 0];
  private types: Uint8Array = new Uint8Array(0);
  private stages: Uint8Array = new Uint8Array(0);
  private damage = new Float64Array(0);
  /** index → remaining ms until Air. */
  private crumbling = new Map<number, number>();
  private explosions: ExplosionEvent[] = [];
  private causes = new Map<number, HitCause>();
  private listeners = new Set<Listener>();

  constructor(island?: IslandJson) {
    if (island) this.loadIsland(island);
  }

  get islandId(): string {
    return this.island?.id ?? "";
  }

  private index(x: number, y: number, z: number): number {
    const lx = x - this.origin[0], ly = y - this.origin[1], lz = z - this.origin[2];
    const [sx, sy, sz] = this.size;
    if (!Number.isInteger(lx) || !Number.isInteger(ly) || !Number.isInteger(lz)) return -1;
    if (lx < 0 || ly < 0 || lz < 0 || lx >= sx || ly >= sy || lz >= sz) return -1;
    return lx + lz * sx + ly * sx * sz;
  }

  private coords(i: number): [number, number, number] {
    const [sx, , sz] = this.size;
    const lx = i % sx;
    const lz = Math.floor(i / sx) % sz;
    const ly = Math.floor(i / (sx * sz));
    return [lx + this.origin[0], ly + this.origin[1], lz + this.origin[2]];
  }

  private emit(deltas: readonly BlockDelta[]): void {
    if (deltas.length === 0) return;
    for (const l of this.listeners) l(deltas);
  }

  getBlock(x: number, y: number, z: number): BlockType {
    const i = this.index(x, y, z);
    return i < 0 ? BlockType.Air : (this.types[i] as BlockType);
  }

  getStage(x: number, y: number, z: number): CrackStage {
    const i = this.index(x, y, z);
    return i < 0 ? CrackStage.Solid : (this.stages[i] as CrackStage);
  }

  isSolid(x: number, y: number, z: number): boolean {
    return BLOCK_DEFS[this.getBlock(x, y, z)].solid;
  }

  hit(x: number, y: number, z: number, power: number, cause: HitCause): BlockDelta[] {
    const out = this.hitInternal(x, y, z, power, cause);
    this.emit(out);
    return out;
  }

  private hitInternal(x: number, y: number, z: number, power: number, cause: HitCause): BlockDelta[] {
    const i = this.index(x, y, z);
    if (i < 0 || !(power > 0)) return [];
    const type = this.types[i] as BlockType;
    if (!isBreakable(type) || this.crumbling.has(i)) return [];
    this.damage[i] = (this.damage[i] ?? 0) + power;
    const stage = stageForDamage(type, this.damage[i]!);
    if (stage === this.stages[i]) return [];
    this.stages[i] = stage;
    if (stage === CrackStage.Crumbling) {
      this.crumbling.set(i, CRUMBLE_MS);
      this.causes.set(i, cause);
    }
    return [[x, y, z, type, stage]];
  }

  setBlock(x: number, y: number, z: number, type: BlockType): BlockDelta | null {
    const i = this.index(x, y, z);
    if (i < 0) return null;
    if (this.types[i] === type && this.stages[i] === CrackStage.Solid) return null;
    this.types[i] = type;
    this.stages[i] = CrackStage.Solid;
    this.damage[i] = 0;
    this.crumbling.delete(i);
    this.causes.delete(i);
    const d: BlockDelta = [x, y, z, type, CrackStage.Solid];
    this.emit([d]);
    return d;
  }

  tick(dtMs: number): BlockDelta[] {
    this.explosions = [];
    const out: BlockDelta[] = [];
    if (this.crumbling.size === 0) return out;
    const due: number[] = [];
    for (const [i, ms] of this.crumbling) {
      const left = ms - dtMs;
      if (left <= 0) due.push(i);
      else this.crumbling.set(i, left);
    }
    for (const i of due) {
      const type = this.types[i] as BlockType;
      const cause = this.causes.get(i) ?? { kind: "mode" };
      this.crumbling.delete(i);
      this.causes.delete(i);
      this.types[i] = BlockType.Air;
      this.stages[i] = CrackStage.Solid;
      this.damage[i] = 0;
      const [x, y, z] = this.coords(i);
      out.push([x, y, z, BlockType.Air, CrackStage.Solid]);
      const def = BLOCK_DEFS[type];
      if (def.explodeRadius > 0) {
        const sourcePlayerId = "playerId" in cause ? cause.playerId : cause.kind === "explosion" ? cause.sourcePlayerId : undefined;
        const exCause: HitCause = sourcePlayerId ? { kind: "explosion", sourcePlayerId } : { kind: "explosion" };
        this.explosions.push({ pos: [x + 0.5, y + 0.5, z + 0.5], radius: def.explodeRadius, cause: exCause });
        const r = def.explodeRadius;
        for (let dy = -r; dy <= r; dy++)
          for (let dz = -r; dz <= r; dz++)
            for (let dx = -r; dx <= r; dx++) {
              if (dx * dx + dy * dy + dz * dz > r * r) continue;
              out.push(...this.hitInternal(x + dx, y + dy, z + dz, def.explodePower, exCause));
            }
      }
    }
    this.emit(out);
    return out;
  }

  drainExplosions(): ExplosionEvent[] {
    const e = this.explosions;
    this.explosions = [];
    return e;
  }

  applyDeltas(deltas: readonly BlockDelta[]): void {
    for (const [x, y, z, type, stage] of deltas) {
      const i = this.index(x, y, z);
      if (i < 0) continue;
      this.types[i] = type;
      this.stages[i] = type === BlockType.Air ? CrackStage.Solid : stage;
    }
    this.emit(deltas);
  }

  loadIsland(island: IslandJson): void {
    this.island = island;
    this.size = [...island.size];
    this.origin = [...island.origin];
    this.types = decodeIslandRle(island);
    this.stages = new Uint8Array(this.types.length);
    this.damage = new Float64Array(this.types.length);
    this.crumbling.clear();
    this.causes.clear();
    this.explosions = [];
  }

  serialize(): IslandJson {
    if (!this.island) throw new Error("StubWorld: no island loaded");
    return {
      ...this.island,
      size: [...this.size],
      origin: [...this.origin],
      rle: encodeIslandRle(this.types),
      spawns: this.island.spawns.map((s) => [...s]),
      ...(this.island.markers ? { markers: structuredClone(this.island.markers) } : {}),
    };
  }

  onDelta(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  *chunkKeys(): Iterable<string> {
    const seen = new Set<string>();
    for (let i = 0; i < this.types.length; i++) {
      if (this.types[i] === BlockType.Air) continue;
      const [x, y, z] = this.coords(i);
      const key = chunkKey(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE));
      if (!seen.has(key)) {
        seen.add(key);
        yield key;
      }
    }
  }

  getChunkBlocks(cx: number, cy: number, cz: number): Readonly<Uint8Array> | undefined {
    return this.chunkArray(cx, cy, cz, this.types);
  }

  getChunkStages(cx: number, cy: number, cz: number): Readonly<Uint8Array> | undefined {
    return this.chunkArray(cx, cy, cz, this.stages);
  }

  private chunkArray(cx: number, cy: number, cz: number, src: Uint8Array): Uint8Array | undefined {
    const out = new Uint8Array(CHUNK_VOLUME);
    let any = false;
    for (let ly = 0; ly < CHUNK_SIZE; ly++)
      for (let lz = 0; lz < CHUNK_SIZE; lz++)
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const i = this.index(cx * CHUNK_SIZE + lx, cy * CHUNK_SIZE + ly, cz * CHUNK_SIZE + lz);
          if (i < 0) continue;
          if (this.types[i] !== BlockType.Air) any = true;
          out[localIndex(lx, ly, lz)] = src[i]!;
        }
    return any ? out : undefined;
  }
}
