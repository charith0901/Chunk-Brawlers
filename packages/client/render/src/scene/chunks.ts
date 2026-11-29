/**
 * Chunk meshes in the scene (R-2): one opaque + one glass Mesh per chunk, remeshed when dirty.
 */
import * as THREE from "three";
import { CHUNK_SIZE, parseChunkKey } from "@cb/shared";
import { meshChunk, type ChunkSource, type MeshArrays } from "../mesher.js";
import { BLOCK_LINEAR, themeBlockLinear, type ThemeSpec } from "../palette.js";
import type { WorldChangeTracker } from "../tracker.js";

interface ChunkEntry {
  opaque: THREE.Mesh | null;
  glass: THREE.Mesh | null;
}

function toGeometry(a: MeshArrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(a.positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(a.normals, 3, true));
  g.setAttribute("color", new THREE.BufferAttribute(a.colors, 3, true));
  g.setAttribute("uv", new THREE.BufferAttribute(a.uvs, 2, true));
  g.setIndex(new THREE.BufferAttribute(a.indices, 1));
  g.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(CHUNK_SIZE, CHUNK_SIZE, CHUNK_SIZE));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CHUNK_SIZE / 2, CHUNK_SIZE / 2, CHUNK_SIZE / 2), CHUNK_SIZE * 0.87);
  return g;
}

export class ChunkMeshes {
  readonly group = new THREE.Group();
  readonly opaqueMaterial: THREE.MeshLambertMaterial;
  readonly glassMaterial: THREE.MeshLambertMaterial;
  private chunks = new Map<string, ChunkEntry>();
  /** Last remesh duration (ms), for debugging/HUD. */
  lastRemeshMs = 0;
  /** Linear block colours used when meshing (island theme, R-6). */
  private palette: Float32Array = BLOCK_LINEAR;

  /** Switch block palette + glass look. Callers must mark every chunk dirty afterwards (tracker.reset()). */
  setTheme(spec: ThemeSpec): void {
    this.palette = themeBlockLinear(spec.theme);
    this.glassMaterial.opacity = spec.glassOpacity;
    this.glassMaterial.emissive.setHex(spec.glassEmissive);
    this.glassMaterial.emissiveIntensity = spec.glassEmissiveIntensity;
  }

  constructor(private readonly world: ChunkSource, private readonly tracker: WorldChangeTracker, atlas: THREE.Texture) {
    this.group.name = "chunks";
    this.opaqueMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, map: atlas });
    this.glassMaterial = new THREE.MeshLambertMaterial({
      vertexColors: true, map: atlas, transparent: true, opacity: 0.5, depthWrite: false,
      emissive: 0x88bbdd, emissiveIntensity: 0.15,
    });
  }

  /** Remesh up to `max` dirty chunks. Returns how many were processed. */
  update(max: number): number {
    const keys = this.tracker.takeDirty(max);
    if (keys.length === 0) return 0;
    const t0 = performance.now();
    for (const key of keys) this.remesh(key);
    this.lastRemeshMs = performance.now() - t0;
    return keys.length;
  }

  private setPart(entry: ChunkEntry, part: "opaque" | "glass", arrays: MeshArrays | undefined, key: string): void {
    const old = entry[part];
    if (!arrays || arrays.faceCount === 0) {
      if (old) {
        this.group.remove(old);
        old.geometry.dispose();
        entry[part] = null;
      }
      return;
    }
    const geo = toGeometry(arrays);
    if (old) {
      old.geometry.dispose();
      old.geometry = geo;
      return;
    }
    const mesh = new THREE.Mesh(geo, part === "opaque" ? this.opaqueMaterial : this.glassMaterial);
    const [cx, cy, cz] = parseChunkKey(key);
    mesh.position.set(cx * CHUNK_SIZE, cy * CHUNK_SIZE, cz * CHUNK_SIZE);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.name = `chunk ${key} ${part}`;
    if (part === "opaque") {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    } else {
      mesh.renderOrder = 1;
      mesh.receiveShadow = true;
    }
    entry[part] = mesh;
    this.group.add(mesh);
  }

  private remesh(key: string): void {
    const [cx, cy, cz] = parseChunkKey(key);
    const data = meshChunk(this.world, cx, cy, cz, this.palette);
    let entry = this.chunks.get(key);
    if (!entry) {
      if (!data) return;
      entry = { opaque: null, glass: null };
      this.chunks.set(key, entry);
    }
    this.setPart(entry, "opaque", data?.opaque, key);
    this.setPart(entry, "glass", data?.glass, key);
    if (!entry.opaque && !entry.glass) this.chunks.delete(key);
  }

  get chunkCount(): number {
    return this.chunks.size;
  }

  dispose(): void {
    for (const e of this.chunks.values()) {
      e.opaque?.geometry.dispose();
      e.glass?.geometry.dispose();
    }
    this.chunks.clear();
    this.group.clear();
    this.opaqueMaterial.dispose();
    this.glassMaterial.dispose();
  }
}
