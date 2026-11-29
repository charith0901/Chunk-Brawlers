/**
 * Capture-the-flag flags from ModeVisuals.flags (R-8).
 * - A voxel flag on a pole in the team colour, gently waving (cloth = instanced cubes).
 * - A faint glow pillar + ground disc at `home` so bases read from afar (brighter while the flag is home).
 * - With `carrierId`, the flag rides on the carrier's back (the drawn, interpolated/predicted root),
 *   plus a beam and a spinning gem above them.
 * Views are pooled and reused; nothing allocates per frame.
 */
import * as THREE from "three";
import type { ModeVisuals } from "@cb/shared";
import { FALLBACK_TEAM_COLORS, flagOnCarrier, flagWave, teamColor } from "../teamfx.js";
import { DISC_FRAG, WALL_FRAG, additive } from "./modeVisuals.js";

type Flag = NonNullable<ModeVisuals["flags"]>[number];
type Teams = ModeVisuals["teams"];

const COLS = 6, ROWS = 4, VOX = 0.18;
const POLE_H = 2.3;
const CLOTH_TOP = POLE_H - 0.12;
const PILLAR_H = 36;
const BEAM_H = 16;
const CARRIED_SCALE = 0.7;

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3(1, 1, 1);
const tmpC = new THREE.Color();
const feet = [0, 0, 0];
const at = [0, 0, 0];

class Shared {
  pole = new THREE.BoxGeometry(0.09, POLE_H, 0.09).translate(0, POLE_H / 2, 0);
  knob = new THREE.BoxGeometry(0.17, 0.17, 0.17);
  voxel = new THREE.BoxGeometry(VOX, VOX, 0.07);
  cyl = new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0);
  disc = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  gem = new THREE.OctahedronGeometry(0.26, 0);
  poleMat = new THREE.MeshLambertMaterial({ color: 0xd9dde4 });
  knobMat = new THREE.MeshLambertMaterial({ color: 0xffd24a, emissive: 0x553300 });
  clothMat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });

  dispose(): void {
    for (const d of [this.pole, this.knob, this.voxel, this.cyl, this.disc, this.gem, this.poleMat, this.knobMat, this.clothMat]) d.dispose();
  }
}

class FlagView {
  readonly flag = new THREE.Group();
  readonly cloth: THREE.InstancedMesh;
  readonly pillar: THREE.Mesh;
  readonly homeDisc: THREE.Mesh;
  readonly beam: THREE.Mesh;
  readonly gem: THREE.Mesh;
  private gemMat: THREE.MeshBasicMaterial;
  private color = new THREE.Color();
  private hex = -1;
  readonly phase: number;

  constructor(sh: Shared, parent: THREE.Group, index: number) {
    this.phase = index * 1.7;
    const pole = new THREE.Mesh(sh.pole, sh.poleMat);
    pole.castShadow = true;
    const knob = new THREE.Mesh(sh.knob, sh.knobMat);
    knob.position.y = POLE_H + 0.06;
    this.cloth = new THREE.InstancedMesh(sh.voxel, sh.clothMat, COLS * ROWS);
    this.cloth.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cloth.castShadow = true;
    this.cloth.frustumCulled = false;
    this.flag.add(pole, knob, this.cloth);
    this.flag.rotation.order = "YXZ";

    const u = () => ({ value: 0 });
    this.pillar = new THREE.Mesh(sh.cyl, additive(WALL_FRAG, { time: u(), color: { value: this.color }, opacity: { value: 0.35 }, stripes: { value: 8 } }));
    this.homeDisc = new THREE.Mesh(sh.disc, additive(DISC_FRAG, {
      time: u(), color: { value: this.color }, opacity: { value: 0.9 }, contested: { value: 0 }, fill: { value: 0.6 },
    }));
    this.beam = new THREE.Mesh(sh.cyl, additive(WALL_FRAG, { time: u(), color: { value: this.color }, opacity: { value: 0.8 }, stripes: { value: 6 } }));
    this.gemMat = new THREE.MeshBasicMaterial({ color: this.color, fog: false });
    this.gem = new THREE.Mesh(sh.gem, this.gemMat);
    for (const m of [this.pillar, this.homeDisc, this.beam]) {
      m.frustumCulled = false;
      m.renderOrder = 3;
    }
    parent.add(this.flag, this.pillar, this.homeDisc, this.beam, this.gem);
    this.hide();
  }

  setColor(hex: number): void {
    if (hex === this.hex) return;
    this.hex = hex;
    this.color.setHex(hex);
    this.gemMat.color.setHex(hex);
    // Voxel checker: alternate cubes a touch darker so the cloth reads as voxels.
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const k = (r + c) & 1 ? 0.78 : 1;
      tmpC.setHex(hex).multiplyScalar(k);
      this.cloth.setColorAt(r * COLS + c, tmpC);
    }
    if (this.cloth.instanceColor) this.cloth.instanceColor.needsUpdate = true;
  }

  wave(t: number, amp: number): void {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const u = (c + 1) / COLS;
      tmpV.set(0.05 + VOX * (c + 0.5), CLOTH_TOP - VOX * (r + 0.5), flagWave(u, t, this.phase + r * 0.18) * amp);
      tmpQ.identity();
      tmpM.compose(tmpV, tmpQ, tmpS);
      this.cloth.setMatrixAt(r * COLS + c, tmpM);
    }
    this.cloth.instanceMatrix.needsUpdate = true;
  }

  hide(): void {
    this.flag.visible = this.pillar.visible = this.homeDisc.visible = this.beam.visible = this.gem.visible = false;
  }

  dispose(): void {
    this.cloth.dispose();
    for (const m of [this.pillar, this.homeDisc, this.beam]) (m.material as THREE.Material).dispose();
    this.gemMat.dispose();
  }
}

export class FlagsLayer {
  readonly group = new THREE.Group();
  /** Resolves a carrier id to the drawn brawler root (position = feet, rotation.y = yaw). */
  carrierRoot: (id: string) => THREE.Object3D | null = () => null;

  private shared = new Shared();
  private views: FlagView[] = [];
  private flags: readonly Flag[] = [];
  private teams: Teams = undefined;
  private time = 0;

  constructor() {
    this.group.name = "flags";
  }

  set(v: ModeVisuals | null): void {
    this.flags = v?.flags ?? [];
    this.teams = v?.teams;
  }

  update(dtMs: number): void {
    this.time += dtMs;
    const t = this.time / 1000;
    const flags = this.flags;
    while (this.views.length < flags.length) this.views.push(new FlagView(this.shared, this.group, this.views.length));
    for (let i = 0; i < this.views.length; i++) {
      const view = this.views[i]!;
      const f = flags[i];
      if (!f) {
        view.hide();
        continue;
      }
      view.setColor(this.teams ? teamColor(this.teams, f.team) : FALLBACK_TEAM_COLORS[f.team % FALLBACK_TEAM_COLORS.length] ?? 0xffffff);

      const carrier = f.carrierId ? this.carrierRoot(f.carrierId) : null;
      const [hx, hy, hz] = f.home;
      const atHome = !carrier && Math.abs(f.pos[0] - hx) + Math.abs(f.pos[1] - hy) + Math.abs(f.pos[2] - hz) < 0.75;

      // Home base: faint pillar + disc (brighter while the flag sits there).
      view.pillar.visible = view.homeDisc.visible = true;
      view.pillar.position.set(hx, hy, hz);
      view.pillar.scale.set(0.8, PILLAR_H, 0.8);
      view.homeDisc.position.set(hx, hy + 0.05, hz);
      view.homeDisc.scale.set(1.4, 1, 1.4);
      setUniforms(view.pillar, t, atHome ? 0.4 : 0.18);
      setUniforms(view.homeDisc, t, atHome ? 0.95 : 0.5);

      view.flag.visible = true;
      if (carrier) {
        const p = carrier.position;
        feet[0] = p.x; feet[1] = p.y; feet[2] = p.z;
        const yaw = carrier.rotation.y;
        flagOnCarrier(at, feet, yaw);
        view.flag.position.set(at[0]!, at[1]!, at[2]!);
        // Cloth runs along the flag's +X: turn it to trail behind the carrier, tilt the pole back a little.
        view.flag.rotation.set(0, yaw - Math.PI / 2, -0.22);
        view.flag.scale.setScalar(CARRIED_SCALE);
        view.wave(t * 1.6, 1.4);

        view.beam.visible = true;
        view.beam.position.set(p.x, p.y + 2.6, p.z);
        view.beam.scale.set(0.2, BEAM_H, 0.2);
        setUniforms(view.beam, t, 0.8);
        view.gem.visible = true;
        view.gem.position.set(p.x, p.y + 2.85 + Math.sin(t * 3) * 0.12, p.z);
      } else {
        view.flag.position.set(f.pos[0], f.pos[1], f.pos[2]);
        view.flag.rotation.set(0, Math.sin(t * 0.4 + view.phase) * 0.25, 0);
        view.flag.scale.setScalar(1);
        view.wave(t, 1);
        view.beam.visible = false;
        // Dropped away from home: a gem marks it.
        view.gem.visible = !atHome;
        if (!atHome) view.gem.position.set(f.pos[0], f.pos[1] + POLE_H + 0.6 + Math.sin(t * 3) * 0.12, f.pos[2]);
      }
      if (view.gem.visible) view.gem.rotation.y = t * 2.2;
    }
  }

  dispose(): void {
    for (const v of this.views) v.dispose();
    this.views.length = 0;
    this.shared.dispose();
    this.group.clear();
  }
}

function setUniforms(m: THREE.Mesh, t: number, opacity: number): void {
  const u = (m.material as THREE.ShaderMaterial).uniforms;
  if (u.time) u.time.value = t;
  if (u.opacity) u.opacity.value = opacity;
}
