/**
 * Destruction VFX (R-3): shaking Crumbling cubes, break puffs, explosion flash/shockwave/debris.
 */
import * as THREE from "three";
import { BlockType, CRUMBLE_MS } from "@cb/shared";
import { CRACK_ATLAS_TILES } from "../mesher.js";
import { BLOCK_LINEAR } from "../palette.js";
import { POP_MS, popScale } from "../teamfx.js";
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
/** Concurrent placement pops (R-8); the oldest is recycled beyond this. */
const MAX_POPS = 48;

interface Pop { x: number; y: number; z: number; type: BlockType; age: number }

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
  /** Dead particles kept for reuse so steady streams (TNT sparks, trails) don't allocate. */
  private pool: Particle[] = [];

  private popMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  private pops: THREE.InstancedMesh;
  private popList: Pop[] = [];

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
  /** Live particle cap (R-9 quality); the instanced buffer is always MAX_PARTICLES. */
  private maxParticles = MAX_PARTICLES;
  /** Debris count scale (R-9 quality): 1 high, ~0.7 medium, ~0.35 low. */
  private detail = 1;

  /** Apply quality budgets: particle cap (clamped to MAX_PARTICLES) and per-effect debris scale. */
  setQuality(maxParticles: number, detail: number): void {
    this.maxParticles = Math.max(1, Math.min(MAX_PARTICLES, Math.floor(maxParticles)));
    this.detail = Math.max(0.05, Math.min(1, detail));
    // Retire the oldest particles beyond the new cap.
    const extra = this.live.length - this.maxParticles;
    if (extra > 0) {
      for (let i = 0; i < extra; i++) this.pool.push(this.live[i]!);
      this.live.copyWithin(0, extra);
      this.live.length = this.maxParticles;
    }
  }

  /** Debris count for an effect at the current detail (at least 1). */
  private n(count: number): number {
    return Math.max(1, Math.round(count * this.detail));
  }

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

    this.pops = new THREE.InstancedMesh(this.particleGeo, this.popMat, MAX_POPS);
    this.pops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pops.frustumCulled = false;
    this.pops.count = 0;
    this.pops.setColorAt(0, tmpC.setRGB(1, 1, 1));
    for (let i = 0; i < MAX_POPS; i++) this.popList.push({ x: 0, y: 0, z: 0, type: BlockType.Air, age: POP_MS });
    this.group.add(this.pops);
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
    this.emit(p.x, p.y, p.z, p.vx, p.vy, p.vz, p.maxLife, p.size, p.gravity, p.r, p.g, p.b);
  }

  /** Allocation-free particle spawn (reuses dead particles). */
  private emit(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    maxLife: number, size: number, gravity: number, r: number, g: number, b: number,
  ): void {
    let p: Particle | undefined;
    if (this.live.length >= this.maxParticles) p = this.live.shift();
    else p = this.pool.pop();
    if (!p) p = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, spin: 0, life: 0, maxLife: 1, size: 0, gravity: 0, r: 0, g: 0, b: 0 };
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
    p.maxLife = maxLife; p.size = size; p.gravity = gravity; p.r = r; p.g = g; p.b = b;
    p.rx = this.rand() * 6; p.ry = this.rand() * 6; p.spin = (this.rand() - 0.5) * 12; p.life = 0;
    this.live.push(p);
  }

  /** One fuse spark (held lit TNT, R-8): tiny, hot, short-lived, kicked up and out. */
  spark(x: number, y: number, z: number): void {
    const a = this.rand() * Math.PI * 2, sp = 0.8 + this.rand() * 1.8;
    const hot = this.rand();
    this.emit(
      x, y, z, Math.cos(a) * sp, 1.5 + this.rand() * 2.5, Math.sin(a) * sp,
      220 + this.rand() * 260, 0.05 + this.rand() * 0.05, -7,
      3.2, 1.6 + hot * 1.4, 0.3 + hot * 0.5,
    );
  }

  /** Block placed where there was air (R-8): a quick scale pop over the new block and a small dust puff. */
  placePop(x: number, y: number, z: number, type: BlockType): void {
    // Recycle the oldest pop slot.
    let slot = this.popList[0]!;
    for (const p of this.popList) if (p.age > slot.age) slot = p;
    slot.x = x; slot.y = y; slot.z = z; slot.type = type; slot.age = 0;
    const np = this.n(5);
    for (let i = 0; i < np; i++) {
      const a = (i / np) * Math.PI * 2 + this.rand() * 0.6;
      const sp = 1.4 + this.rand() * 1.2;
      this.emit(
        x + 0.5 + Math.cos(a) * 0.45, y + 0.1, z + 0.5 + Math.sin(a) * 0.45,
        Math.cos(a) * sp, 0.5 + this.rand() * 0.8, Math.sin(a) * sp,
        380 + this.rand() * 200, 0.2 + this.rand() * 0.1, 0.5, 0.92, 0.9, 0.86,
      );
    }
  }

  /** Puff of block-coloured cubes when a block turns to Air. */
  breakPuff(x: number, y: number, z: number, type: BlockType): void {
    const ty = type * 3;
    const pal = this.palette;
    const r = pal[ty] ?? 0.5, g = pal[ty + 1] ?? 0.5, b = pal[ty + 2] ?? 0.5;
    const n = this.n(7);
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
    const dust = this.n(3);
    for (let i = 0; i < dust; i++) {
      this.spawn({
        x: x + 0.5, y: y + 0.5, z: z + 0.5,
        vx: (this.rand() - 0.5) * 1.5, vy: 0.4 + this.rand(), vz: (this.rand() - 0.5) * 1.5,
        maxLife: 500, size: 0.32, gravity: 1, r: 0.9, g: 0.9, b: 0.88,
      });
    }
  }

  /** Small white impact burst (punch hit). */
  impact(x: number, y: number, z: number): void {
    for (let i = 0, n = this.n(8); i < n; i++) {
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
    for (let i = 0, nd = this.n(56); i < nd; i++) {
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
    const n = this.n(36);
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
    for (let i = 0, n = this.n(24); i < n; i++) {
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
    for (let i = 0, n = this.n(40); i < n; i++) {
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
      if (p.life >= p.maxLife) {
        this.pool.push(p);
        continue;
      }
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

    // Placement pops: block-coloured cube scaling in past full size, flashing white → block colour.
    let np = 0;
    const pal = this.palette;
    const popM = this.pops;
    for (const p of this.popList) {
      if (p.age >= POP_MS) continue;
      p.age += dtMs;
      const t = p.age / POP_MS;
      if (t >= 1) continue;
      const s = popScale(t);
      tmpV.set(p.x + 0.5, p.y + 0.5, p.z + 0.5);
      tmpQ.identity();
      tmpS.set(s, s, s);
      tmpM.compose(tmpV, tmpQ, tmpS);
      const ty = p.type * 3;
      const fl = (1 - t) * (1 - t) * 1.4;
      tmpC.setRGB((pal[ty] ?? 0.5) + fl, (pal[ty + 1] ?? 0.5) + fl, (pal[ty + 2] ?? 0.5) + fl);
      popM.setMatrixAt(np, tmpM);
      popM.setColorAt(np++, tmpC);
    }
    popM.count = np;
    popM.instanceMatrix.needsUpdate = true;
    if (popM.instanceColor) popM.instanceColor.needsUpdate = true;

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
    this.pops.dispose();
    this.popMat.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.flashGeo.dispose();
    this.ringGeo.dispose();
    for (const m of [...this.flashMeshes, ...this.ringMeshes]) (m.material as THREE.Material).dispose();
    this.group.clear();
  }
}
