/**
 * Things in flight: meteor hazard warnings (R-5) and thrown blocks / thrown-player trails (R-7).
 * Meshes are pooled and hidden when free; finished entries are removed by swap-compaction.
 */
import * as THREE from "three";
import { PHYSICS, type BlockType, type Vec3 } from "@cb/shared";
import {
  arcPosition, meteorGlow, meteorPosition, projectileExpired, warningDecalScale, warningProgress, warningStale,
} from "../modefx.js";
import type { Effects } from "./effects.js";

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const scratch: [number, number, number] = [0, 0, 0];

// ───────── meteors ─────────

interface MeteorFx {
  root: THREE.Group;
  shadow: THREE.Mesh;
  target: THREE.Mesh;
  rock: THREE.Mesh;
  trail: THREE.Mesh;
}

interface Warning {
  id: number;
  pos: Vec3;
  radius: number;
  startServer: number;
  impactAt: number;
  slantX: number;
  slantZ: number;
  fx: MeteorFx;
}

export class Hazards {
  readonly group = new THREE.Group();
  private warnings: Warning[] = [];
  private pool: MeteorFx[] = [];
  private shadowGeo = new THREE.CircleGeometry(1, 40);
  private targetGeo = new THREE.RingGeometry(0.88, 1, 48);
  private rockGeo = new THREE.IcosahedronGeometry(1, 1);
  private trailGeo = new THREE.ConeGeometry(1, 1, 12, 1, true);
  private shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: false });
  private targetMat = new THREE.MeshBasicMaterial({ color: 0xff3b2a, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, fog: false });
  private trailMat = new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  private seed = 9;
  private time = 0;

  constructor(private readonly effects: Effects) {
    this.group.name = "hazards";
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.targetGeo.rotateX(-Math.PI / 2);
    // Cone tip at the origin (the rock), widening upward behind it.
    this.trailGeo.rotateX(Math.PI);
    this.trailGeo.translate(0, 0.5, 0);
  }

  get activeCount(): number {
    return this.warnings.length;
  }

  private acquire(): MeteorFx {
    const fx = this.pool.pop();
    if (fx) {
      fx.root.visible = true;
      return fx;
    }
    const root = new THREE.Group();
    const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat.clone());
    const target = new THREE.Mesh(this.targetGeo, this.targetMat.clone());
    const rock = new THREE.Mesh(this.rockGeo, new THREE.MeshBasicMaterial({ color: 0xff7a20, fog: false }));
    const trail = new THREE.Mesh(this.trailGeo, this.trailMat);
    shadow.renderOrder = target.renderOrder = 4;
    trail.renderOrder = 5;
    root.add(shadow, target, rock, trail);
    this.group.add(root);
    return { root, shadow, target, rock, trail };
  }

  private release(fx: MeteorFx): void {
    fx.root.visible = false;
    this.pool.push(fx);
  }

  warn(id: number, pos: Vec3, radius: number, impactAt: number, nowServer: number): void {
    if (this.warnings.some((w) => w.id === id)) return;
    this.seed = (Math.imul(this.seed ^ id, 0x9e3779b1) + 1) >>> 0;
    const a = (this.seed / 0x100000000) * Math.PI * 2;
    const fx = this.acquire();
    const w: Warning = { id, pos: [pos[0], pos[1], pos[2]], radius: Math.max(0.5, radius), startServer: nowServer, impactAt, slantX: Math.cos(a), slantZ: Math.sin(a), fx };
    // Orient the trail along the fall direction (from the rock back up to the start).
    meteorPosition(scratch, [0, 0, 0], 0, w.slantX, w.slantZ);
    tmpV.set(scratch[0], scratch[1], scratch[2]).normalize();
    fx.trail.quaternion.setFromUnitVectors(UP, tmpV);
    this.warnings.push(w);
  }

  /** The hazard landed: remove its warning (if any) and play the impact. */
  impact(id: number, pos: Vec3, radius: number): void {
    const i = this.warnings.findIndex((w) => w.id === id);
    if (i >= 0) {
      this.release(this.warnings[i]!.fx);
      this.warnings.splice(i, 1);
    }
    this.effects.meteorImpact(pos[0], pos[1], pos[2], Math.max(1, radius));
  }

  update(dtMs: number, nowServer: number): void {
    this.time += dtMs;
    let w = 0;
    for (let i = 0; i < this.warnings.length; i++) {
      const h = this.warnings[i]!;
      if (warningStale(nowServer, h.impactAt)) {
        this.release(h.fx);
        continue;
      }
      this.warnings[w++] = h;
      const p = warningProgress(nowServer, h.startServer, h.impactAt);
      const [x, y, z] = h.pos;
      const fx = h.fx;
      const s = warningDecalScale(p) * h.radius;
      fx.shadow.position.set(x, y + 0.05, z);
      fx.shadow.scale.set(s, 1, s);
      (fx.shadow.material as THREE.MeshBasicMaterial).opacity = 0.15 + 0.45 * p;
      fx.target.position.set(x, y + 0.07, z);
      fx.target.scale.set(h.radius, 1, h.radius);
      const blink = 0.5 + 0.5 * Math.sin(this.time * (0.01 + 0.03 * p));
      (fx.target.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.6 * blink;
      // Rock falling toward impactAt; hidden once it has landed (waiting for hazardImpact).
      meteorPosition(scratch, h.pos, p, h.slantX, h.slantZ);
      const falling = p < 1;
      fx.rock.visible = fx.trail.visible = falling;
      if (falling) {
        const rs = 0.6 + h.radius * 0.35;
        fx.rock.position.set(scratch[0], scratch[1], scratch[2]);
        fx.rock.scale.setScalar(rs);
        fx.rock.rotation.set(this.time * 0.004, this.time * 0.003, 0);
        (fx.rock.material as THREE.MeshBasicMaterial).color.setHex(meteorGlow(p));
        fx.trail.position.copy(fx.rock.position);
        fx.trail.scale.set(rs * 0.9, rs * (4 + 8 * p), rs * 0.9);
      }
    }
    this.warnings.length = w;
  }

  dispose(): void {
    for (const fx of [...this.pool, ...this.warnings.map((w) => w.fx)]) {
      (fx.shadow.material as THREE.Material).dispose();
      (fx.target.material as THREE.Material).dispose();
      (fx.rock.material as THREE.Material).dispose();
    }
    this.warnings.length = 0;
    this.pool.length = 0;
    for (const d of [this.shadowGeo, this.targetGeo, this.rockGeo, this.trailGeo, this.shadowMat, this.targetMat, this.trailMat]) d.dispose();
    this.group.clear();
  }
}

// ───────── thrown blocks + thrown-player trails ─────────

interface Flying {
  id: number;
  type: BlockType;
  pos: Vec3;
  vel: Vec3;
  age: number;
  spinX: number;
  spinY: number;
  trailAcc: number;
}

interface PlayerTrail {
  id: string;
  age: number;
  acc: number;
}

const MAX_FLYING = 64;
const PLAYER_TRAIL_MS = 1100;
const TRAIL_EVERY_MS = 45;

export class Projectiles {
  readonly group = new THREE.Group();
  private flying: Flying[] = [];
  private trails: PlayerTrail[] = [];
  private geo = new THREE.BoxGeometry(0.9, 0.9, 0.9);
  private mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  private mesh: THREE.InstancedMesh;
  private seed = 3;

  constructor(private readonly effects: Effects, private readonly positionOf: (id: string, out: THREE.Vector3) => THREE.Vector3 | null) {
    this.group.name = "projectiles";
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, MAX_FLYING);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.count = 0;
    this.mesh.setColorAt(0, tmpC.setRGB(1, 1, 1));
    this.group.add(this.mesh);
  }

  get flyingCount(): number {
    return this.flying.length;
  }

  private rand(): number {
    let s = this.seed;
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    this.seed = s >>> 0;
    return this.seed / 0x100000000;
  }

  throwBlock(projectileId: number | undefined, type: BlockType, pos: Vec3, vel: Vec3): void {
    if (this.flying.length >= MAX_FLYING) this.flying.shift();
    this.flying.push({
      id: projectileId ?? -1, type, pos: [pos[0], pos[1], pos[2]], vel: [vel[0], vel[1], vel[2]], age: 0,
      spinX: (4 + this.rand() * 6) * (this.rand() < 0.5 ? -1 : 1), spinY: (3 + this.rand() * 5) * (this.rand() < 0.5 ? -1 : 1), trailAcc: 0,
    });
  }

  throwPlayer(targetId: string): void {
    const t = this.trails.find((x) => x.id === targetId);
    if (t) t.age = 0;
    else this.trails.push({ id: targetId, age: 0, acc: 0 });
  }

  end(projectileId: number, pos: Vec3): void {
    const i = this.flying.findIndex((f) => f.id === projectileId);
    if (i < 0) return;
    this.flying.splice(i, 1);
    this.effects.impact(pos[0], pos[1], pos[2]);
  }

  update(dtMs: number): void {
    const pal = this.effects.palette;
    let w = 0;
    for (let i = 0; i < this.flying.length; i++) {
      const f = this.flying[i]!;
      f.age += dtMs;
      const t = f.age / 1000;
      arcPosition(scratch, f.pos, f.vel, t, PHYSICS.gravity);
      if (projectileExpired(f.age, scratch[1])) continue;
      this.flying[w++] = f;
      tmpV.set(scratch[0], scratch[1], scratch[2]);
      tmpQ.setFromEuler(tmpE.set(t * f.spinX, t * f.spinY, 0));
      tmpS.set(1, 1, 1);
      tmpM.compose(tmpV, tmpQ, tmpS);
      this.mesh.setMatrixAt(w - 1, tmpM);
      const ty = f.type * 3;
      this.mesh.setColorAt(w - 1, tmpC.setRGB(pal[ty] ?? 1, pal[ty + 1] ?? 1, pal[ty + 2] ?? 1));
      f.trailAcc += dtMs;
      if (f.trailAcc >= TRAIL_EVERY_MS) {
        f.trailAcc = 0;
        this.effects.trailPuff(scratch[0], scratch[1], scratch[2], 0.95, 0.95, 0.9);
      }
    }
    this.flying.length = w;
    this.mesh.count = w;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    let k = 0;
    for (let i = 0; i < this.trails.length; i++) {
      const tr = this.trails[i]!;
      tr.age += dtMs;
      if (tr.age > PLAYER_TRAIL_MS) continue;
      this.trails[k++] = tr;
      tr.acc += dtMs;
      if (tr.acc < TRAIL_EVERY_MS) continue;
      tr.acc = 0;
      const p = this.positionOf(tr.id, tmpV);
      if (p) this.effects.trailPuff(p.x, p.y + 0.8, p.z);
    }
    this.trails.length = k;
  }

  dispose(): void {
    this.mesh.dispose();
    this.geo.dispose();
    this.mat.dispose();
    this.group.clear();
  }
}
