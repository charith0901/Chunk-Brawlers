/**
 * Destruction VFX (R-3): shaking Crumbling cubes, break puffs, explosion flash/shockwave/debris.
 */
import * as THREE from "three";
import { BlockType, CRUMBLE_MS } from "@cb/shared";
import { CRACK_ATLAS_TILES } from "../mesher.js";
import { BLOCK_LINEAR } from "../palette.js";
import type { CrumblingBlock } from "../tracker.js";

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();

/** Cheap deterministic hash → [0,1) used for per-block jitter phases. */
function hash01(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** Box geometry whose UVs point at one tile of the crack atlas. */
function atlasBox(tile: number, tiles: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, (tile + 0.02 + uv.getX(i) * 0.96) / tiles);
  uv.needsUpdate = true;
  return g;
}

/** Instanced cubes for every Crumbling block, shaking harder as they approach Air. */
class CrumbleLayer {
  mesh: THREE.InstancedMesh;
  private cap = 0;

  constructor(private readonly geo: THREE.BufferGeometry, private readonly mat: THREE.Material, private readonly parent: THREE.Object3D) {
    this.mesh = this.make(64);
  }

  private make(cap: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.geo, this.mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.castShadow = true;
    m.count = 0;
    this.cap = cap;
    return m;
  }

  ensure(n: number): void {
    if (n <= this.cap) return;
    let cap = this.cap;
    while (cap < n) cap *= 2;
    this.parent.remove(this.mesh);
    this.mesh.dispose();
    this.mesh = this.make(cap);
    this.parent.add(this.mesh);
  }

  dispose(): void {
    this.parent.remove(this.mesh);
    this.mesh.dispose();
  }
}

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; spin: number;
  life: number; maxLife: number;
  size: number;
  gravity: number;
  r: number; g: number; b: number;
}

interface Blast {
  x: number; y: number; z: number;
  radius: number;
  age: number;
}

const MAX_PARTICLES = 1500;

export class Effects {
  readonly group = new THREE.Group();
  /** Accumulated screen-shake "trauma" (0..1); the camera reads and decays it. */
  trauma = 0;

  private crumbleGeo: THREE.BoxGeometry;
  private crumbleOpaque: CrumbleLayer;
  private crumbleGlass: CrumbleLayer;
  private crumbleMat: THREE.MeshLambertMaterial;
  private crumbleGlassMat: THREE.MeshLambertMaterial;
  private crumbleSince = new Map<number, number>();

  private particleGeo = new THREE.BoxGeometry(1, 1, 1);
  private particleMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  private particles: THREE.InstancedMesh;
  private live: Particle[] = [];

  private blasts: Blast[] = [];
  private flashGeo = new THREE.IcosahedronGeometry(1, 2);
  private ringGeo = new THREE.RingGeometry(0.85, 1, 48);
  private flashMeshes: THREE.Mesh[] = [];
  private ringMeshes: THREE.Mesh[] = [];
  private light = new THREE.PointLight(0xffaa55, 0, 30, 1.5);

  private time = 0;
  private seed = 1;
  /** Linear block colours (island theme, R-6) for crumble cubes and break puffs. */
  palette: Float32Array = BLOCK_LINEAR;

  constructor(atlas: THREE.Texture) {
    this.group.name = "effects";
    this.crumbleGeo = atlasBox(2, CRACK_ATLAS_TILES);
    this.crumbleMat = new THREE.MeshLambertMaterial({ map: atlas });
    this.crumbleGlassMat = new THREE.MeshLambertMaterial({ map: atlas, transparent: true, opacity: 0.55, depthWrite: false });
    this.crumbleOpaque = new CrumbleLayer(this.crumbleGeo, this.crumbleMat, this.group);
    this.crumbleGlass = new CrumbleLayer(this.crumbleGeo, this.crumbleGlassMat, this.group);
    this.group.add(this.crumbleOpaque.mesh, this.crumbleGlass.mesh);

    this.particles = new THREE.InstancedMesh(this.particleGeo, this.particleMat, MAX_PARTICLES);
    this.particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particles.frustumCulled = false;
    this.particles.count = 0;
    this.particles.setColorAt(0, tmpC.setRGB(1, 1, 1));
    this.group.add(this.particles);
    this.group.add(this.light);
  }

  private rand(): number {
    // xorshift; VFX only, never game state.
    let s = this.seed;
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    this.seed = s >>> 0;
    return this.seed / 0x100000000;
  }

  // ───────── crumbling ─────────

  /** Draw every Crumbling block as a jittering cube. Call once per frame with the tracker's set. */
  updateCrumbling(blocks: ReadonlyMap<number, CrumblingBlock>): void {
    // Track when each block started crumbling, for the shake ramp.
    for (const k of this.crumbleSince.keys()) if (!blocks.has(k)) this.crumbleSince.delete(k);
    let nGlass = 0;
    for (const [k, b] of blocks) {
      if (!this.crumbleSince.has(k)) this.crumbleSince.set(k, this.time);
      if (b.type === BlockType.Glass) nGlass++;
    }
    this.crumbleOpaque.ensure(blocks.size - nGlass);
    this.crumbleGlass.ensure(nGlass);
    const om = this.crumbleOpaque.mesh, gm = this.crumbleGlass.mesh;
    let io = 0, ig = 0;
    const pal = this.palette;
    for (const [k, b] of blocks) {
      const t = Math.min(1, (this.time - (this.crumbleSince.get(k) ?? this.time)) / CRUMBLE_MS);
      const ph = hash01(k) * 100;
      const amp = 0.03 + 0.07 * t;
      const f = this.time * 0.06;
      tmpV.set(
        b.x + 0.5 + Math.sin(f * 1.7 + ph) * amp,
        b.y + 0.5 + Math.sin(f * 2.3 + ph * 1.3) * amp * 0.6 - t * 0.06,
        b.z + 0.5 + Math.cos(f * 1.9 + ph * 0.7) * amp,
      );
      tmpE.set(Math.sin(f * 1.3 + ph) * amp * 1.2, Math.cos(f * 1.1 + ph) * amp * 1.2, Math.sin(f * 1.5 + ph * 2) * amp * 1.2);
      tmpQ.setFromEuler(tmpE);
      const s = 1 - 0.1 * t;
      tmpS.set(s, s, s);
      tmpM.compose(tmpV, tmpQ, tmpS);
      const dark = 0.8 - 0.15 * t;
      const ty = b.type * 3;
      tmpC.setRGB((pal[ty] ?? 0) * dark, (pal[ty + 1] ?? 0) * dark, (pal[ty + 2] ?? 0) * dark);
      if (b.type === BlockType.Glass) {
        gm.setMatrixAt(ig, tmpM);
        gm.setColorAt(ig++, tmpC);
      } else {
        om.setMatrixAt(io, tmpM);
        om.setColorAt(io++, tmpC);
      }
    }
    for (const [m, n] of [[om, io], [gm, ig]] as const) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  // ───────── particles ─────────

  private spawn(p: Omit<Particle, "rx" | "ry" | "spin" | "life">): void {
    if (this.live.length >= MAX_PARTICLES) this.live.shift();
    this.live.push({ ...p, rx: this.rand() * 6, ry: this.rand() * 6, spin: (this.rand() - 0.5) * 12, life: 0 });
  }

  /** Puff of block-coloured cubes when a block turns to Air. */
  breakPuff(x: number, y: number, z: number, type: BlockType): void {
    const ty = type * 3;
    const pal = this.palette;
    const r = pal[ty] ?? 0.5, g = pal[ty + 1] ?? 0.5, b = pal[ty + 2] ?? 0.5;
    const n = 7;
    for (let i = 0; i < n; i++) {
      const k = 0.8 + this.rand() * 0.35;
      this.spawn({
        x: x + 0.2 + this.rand() * 0.6, y: y + 0.2 + this.rand() * 0.6, z: z + 0.2 + this.rand() * 0.6,
        vx: (this.rand() - 0.5) * 3.5, vy: 1.5 + this.rand() * 3, vz: (this.rand() - 0.5) * 3.5,
        maxLife: 550 + this.rand() * 450, size: 0.16 + this.rand() * 0.14, gravity: -16,
        r: r * k, g: g * k, b: b * k,
      });
    }
    // A little dust.
    for (let i = 0; i < 3; i++) {
      this.spawn({
        x: x + 0.5, y: y + 0.5, z: z + 0.5,
        vx: (this.rand() - 0.5) * 1.5, vy: 0.4 + this.rand(), vz: (this.rand() - 0.5) * 1.5,
        maxLife: 500, size: 0.32, gravity: 1, r: 0.9, g: 0.9, b: 0.88,
      });
    }
  }

  /** Small white impact burst (punch hit). */
  impact(x: number, y: number, z: number): void {
    for (let i = 0; i < 8; i++) {
      const a = this.rand() * Math.PI * 2;
      this.spawn({
        x, y, z, vx: Math.cos(a) * 4, vy: (this.rand() - 0.3) * 4, vz: Math.sin(a) * 4,
        maxLife: 220, size: 0.12, gravity: 0, r: 1, g: 1, b: 0.85,
      });
    }
  }

  /** One soft trail puff (thrown player / thrown block). */
  trailPuff(x: number, y: number, z: number, r = 1, g = 1, b = 1): void {
    this.spawn({
      x: x + (this.rand() - 0.5) * 0.3, y: y + (this.rand() - 0.5) * 0.3, z: z + (this.rand() - 0.5) * 0.3,
      vx: 0, vy: 0.3, vz: 0, maxLife: 380, size: 0.22 + this.rand() * 0.1, gravity: 0, r, g, b,
    });
  }

  /** Meteor impact (R-5): big flash + shockwave via the blast path, a dust ring, and island-coloured debris. */
  meteorImpact(x: number, y: number, z: number, radius: number): void {
    this.blasts.push({ x, y, z, radius: radius * 1.3, age: 0 });
    const pal = this.palette;
    for (let i = 0; i < 56; i++) {
      const dir = tmpV.set(this.rand() - 0.5, 0.3 + this.rand() * 0.9, this.rand() - 0.5).normalize();
      const sp = 7 + this.rand() * 12;
      const ty = (i & 1 ? BlockType.Stone : BlockType.Dirt) * 3;
      const k = 0.7 + this.rand() * 0.4;
      const hot = i % 5 === 0;
      this.spawn({
        x, y, z, vx: dir.x * sp, vy: dir.y * sp + 3, vz: dir.z * sp,
        maxLife: 900 + this.rand() * 700, size: 0.2 + this.rand() * 0.3, gravity: -24,
        r: hot ? 1 : (pal[ty] ?? 0.4) * k, g: hot ? 0.55 : (pal[ty + 1] ?? 0.4) * k, b: hot ? 0.15 : (pal[ty + 2] ?? 0.4) * k,
      });
    }
    // Dust ring rolling outward along the ground.
    const n = 36;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + this.rand() * 0.1;
      const sp = 5 + this.rand() * 3;
      this.spawn({
        x: x + Math.cos(a) * radius * 0.4, y: y + 0.2, z: z + Math.sin(a) * radius * 0.4,
        vx: Math.cos(a) * sp, vy: 0.3 + this.rand() * 0.6, vz: Math.sin(a) * sp,
        maxLife: 900 + this.rand() * 400, size: 0.45 + this.rand() * 0.3, gravity: 0.5,
        r: 0.78, g: 0.72, b: 0.64,
      });
    }
  }

  /** Puff of feathers (knock-out). */
  feathers(x: number, y: number, z: number): void {
    for (let i = 0; i < 24; i++) {
      this.spawn({
        x: x + (this.rand() - 0.5), y: y + this.rand() * 1.5, z: z + (this.rand() - 0.5),
        vx: (this.rand() - 0.5) * 5, vy: 1 + this.rand() * 4, vz: (this.rand() - 0.5) * 5,
        maxLife: 1400 + this.rand() * 800, size: 0.14, gravity: -1.5, r: 1, g: 1, b: 1,
      });
    }
  }

  // ───────── explosions ─────────

  explosion(x: number, y: number, z: number, radius: number): void {
    this.blasts.push({ x, y, z, radius, age: 0 });
    const palette = [[1, 0.85, 0.3], [1, 0.5, 0.15], [0.25, 0.22, 0.2], [0.55, 0.5, 0.45]] as const;
    for (let i = 0; i < 40; i++) {
      const dir = tmpV.set(this.rand() - 0.5, this.rand() * 0.9, this.rand() - 0.5).normalize();
      const sp = 6 + this.rand() * 10;
      const c = palette[i % palette.length]!;
      this.spawn({
        x, y, z, vx: dir.x * sp, vy: dir.y * sp + 2, vz: dir.z * sp,
        maxLife: 700 + this.rand() * 700, size: 0.18 + this.rand() * 0.22, gravity: -20,
        r: c[0], g: c[1], b: c[2],
      });
    }
  }

  private blastMesh(list: THREE.Mesh[], i: number, geo: THREE.BufferGeometry, color: number): THREE.Mesh {
    let m = list[i];
    if (!m) {
      m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
      m.renderOrder = 5;
      list.push(m);
      this.group.add(m);
    }
    m.visible = true;
    return m;
  }

  // ───────── per frame ─────────

  update(dtMs: number): void {
    this.time += dtMs;
    const dt = dtMs / 1000;

    // Particles.
    let w = 0;
    const pm = this.particles;
    for (let i = 0; i < this.live.length; i++) {
      const p = this.live[i]!;
      p.life += dtMs;
      if (p.life >= p.maxLife) continue;
      p.vy += p.gravity * dt;
      if (p.gravity > -3) { p.vx *= 1 - dt * 1.5; p.vz *= 1 - dt * 1.5; if (p.gravity < 0) p.vy = Math.max(p.vy, -1.2); }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.rx += p.spin * dt; p.ry += p.spin * 0.7 * dt;
      this.live[w++] = p;
      const k = 1 - p.life / p.maxLife;
      const s = p.size * Math.min(1, k * 3);
      tmpV.set(p.x, p.y, p.z);
      tmpQ.setFromEuler(tmpE.set(p.rx, p.ry, 0));
      tmpS.set(s, s, s);
      tmpM.compose(tmpV, tmpQ, tmpS);
      pm.setMatrixAt(w - 1, tmpM);
      pm.setColorAt(w - 1, tmpC.setRGB(p.r, p.g, p.b));
    }
    this.live.length = w;
    pm.count = w;
    pm.instanceMatrix.needsUpdate = true;
    if (pm.instanceColor) pm.instanceColor.needsUpdate = true;

    // Explosions: flash sphere + flat shockwave ring + point light.
    let lightI = 0;
    let bi = 0;
    for (let i = 0; i < this.blasts.length; i++) {
      const b = this.blasts[i]!;
      b.age += dtMs;
      if (b.age > 600) continue;
      this.blasts[bi++] = b;
      const tf = Math.min(1, b.age / 250);
      const flash = this.blastMesh(this.flashMeshes, bi - 1, this.flashGeo, 0xffc070);
      flash.position.set(b.x, b.y, b.z);
      flash.scale.setScalar(0.5 + b.radius * 1.5 * Math.sqrt(tf));
      (flash.material as THREE.MeshBasicMaterial).opacity = tf >= 1 ? 0 : 0.9 * (1 - tf);
      const tr = Math.min(1, b.age / 600);
      const ring = this.blastMesh(this.ringMeshes, bi - 1, this.ringGeo, 0xfff2d0);
      ring.position.set(b.x, b.y - 0.3, b.z);
      ring.rotation.x = -Math.PI / 2;
      ring.scale.setScalar(0.5 + b.radius * 4 * (1 - (1 - tr) * (1 - tr)));
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - tr);
      lightI = Math.max(lightI, 60 * (1 - Math.min(1, b.age / 350)));
      if (lightI > 0) this.light.position.set(b.x, b.y + 1, b.z);
    }
    this.blasts.length = bi;
    for (let i = bi; i < this.flashMeshes.length; i++) this.flashMeshes[i]!.visible = false;
    for (let i = bi; i < this.ringMeshes.length; i++) this.ringMeshes[i]!.visible = false;
    this.light.intensity = lightI;
  }

  dispose(): void {
    this.crumbleOpaque.dispose();
    this.crumbleGlass.dispose();
    this.crumbleGeo.dispose();
    this.crumbleMat.dispose();
    this.crumbleGlassMat.dispose();
    this.particles.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.flashGeo.dispose();
    this.ringGeo.dispose();
    for (const m of [...this.flashMeshes, ...this.ringMeshes]) (m.material as THREE.Material).dispose();
    this.group.clear();
  }
}
