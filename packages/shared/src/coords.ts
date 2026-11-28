/**
 * Coordinate helpers. World space: integer block coords, +Y is up. Block (x,y,z) occupies [x,x+1)×[y,y+1)×[z,z+1).
 * DEPENDED ON BY: world, render, gameplay, server.
 */
import { CHUNK_SIZE } from "./constants.js";

export type Vec3 = [x: number, y: number, z: number];

/** Chunk coordinate containing a world block coordinate (handles negatives). */
export function worldToChunk(x: number, y: number, z: number): Vec3 {
  return [Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)];
}

/** Block position local to its chunk, each component in [0, CHUNK_SIZE). */
export function worldToLocal(x: number, y: number, z: number): Vec3 {
  const m = (n: number) => ((n % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
  return [m(x), m(y), m(z)];
}

/** Flat index into a chunk's block array. Layout: x fastest, then z, then y. */
export function localIndex(lx: number, ly: number, lz: number): number {
  return lx + lz * CHUNK_SIZE + ly * CHUNK_SIZE * CHUNK_SIZE;
}

export function indexToLocal(i: number): Vec3 {
  const lx = i % CHUNK_SIZE;
  const lz = Math.floor(i / CHUNK_SIZE) % CHUNK_SIZE;
  const ly = Math.floor(i / (CHUNK_SIZE * CHUNK_SIZE));
  return [lx, ly, lz];
}

export function chunkToWorld(cx: number, cy: number, cz: number, lx: number, ly: number, lz: number): Vec3 {
  return [cx * CHUNK_SIZE + lx, cy * CHUNK_SIZE + ly, cz * CHUNK_SIZE + lz];
}

/** Stable string key for a chunk, e.g. "0,-1,2". */
export function chunkKey(cx: number, cy: number, cz: number): string {
  return `${cx},${cy},${cz}`;
}

export function parseChunkKey(key: string): Vec3 {
  const parts = key.split(",").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) {
    throw new Error(`Invalid chunk key: ${key}`);
  }
  return parts as Vec3;
}

/** Floor a continuous position to the block it is inside. */
export function blockAt(px: number, py: number, pz: number): Vec3 {
  return [Math.floor(px), Math.floor(py), Math.floor(pz)];
}
