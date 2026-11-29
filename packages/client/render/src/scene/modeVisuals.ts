/**
 * World-space mode overlays from ModeVisuals (R-5): shrinking ring, KotH zone, Dig Down goal portal, lava plane.
 * Everything is a handful of meshes created once and driven by uniforms; nothing allocates per frame.
 */
import * as THREE from "three";
import type { ModeVisuals } from "@cb/shared";
import { approach, zoneColor } from "../modefx.js";

const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}`;

const UV_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Cylinder wall: bright at the base, fading up, with scrolling vertical stripes and scan lines. */
export const WALL_FRAG = /* glsl */ `
uniform float time;
uniform vec3 color;
uniform float opacity;
uniform float stripes;
varying vec2 vUv;
void main() {
  float h = vUv.y;
  float fade = smoothstep(0.0, 0.08, h) * pow(1.0 - h, 1.6);
  float s = 0.5 + 0.5 * sin(vUv.x * 6.2831853 * stripes + time * 1.7);
  float scan = 0.55 + 0.45 * sin(h * 26.0 - time * 3.5);
  float a = fade * (0.18 + 0.5 * s * scan) * opacity;
  gl_FragColor = vec4(color, a);
  #include <colorspace_fragment>
}`;

/** Flat disc (zone / ground ring): glowing rim, soft fill, outward pulse, rotating stripes when contested. */
export const DISC_FRAG = /* glsl */ `
uniform float time;
uniform vec3 color;
uniform float opacity;
uniform float contested;
uniform float fill;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float rim = smoothstep(0.86, 0.97, r) * (1.0 - smoothstep(0.97, 1.0, r));
  float pulse = smoothstep(0.08, 0.0, abs(r - fract(time * 0.45))) * 0.5;
  float a = rim * 0.95 + fill * (0.18 + 0.12 * (1.0 - r)) + pulse * fill;
  float ang = atan(p.y, p.x);
  float stripe = step(0.0, sin(ang * 8.0 + time * 5.0));
  a *= mix(1.0, 0.45 + 0.9 * stripe, contested);
  gl_FragColor = vec4(color, a * opacity);
  #include <colorspace_fragment>
}`;

/** Swirling portal disc. */
const PORTAL_FRAG = /* glsl */ `
uniform float time;
uniform vec3 colorA;
uniform vec3 colorB;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float sw = 0.5 + 0.5 * sin(ang * 5.0 + r * 14.0 - time * 3.2);
  float core = smoothstep(0.45, 0.0, r);
  vec3 c = mix(colorA, colorB, sw) + core * vec3(0.9, 0.95, 1.0);
  float a = (0.55 + 0.45 * sw) * smoothstep(1.0, 0.82, r) + core;
  gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

const LAVA_VERT = /* glsl */ `
varying vec2 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const LAVA_FRAG = /* glsl */ `
uniform float time;
varying vec2 vWorld;
${NOISE}
void main() {
  vec2 p = vWorld * 0.12;
  float n = noise(p + vec2(time * 0.15, time * 0.08)) * 0.6 + noise(p * 2.3 - vec2(time * 0.1, -time * 0.21)) * 0.4;
  float crack = smoothstep(0.42, 0.5, n) * (1.0 - smoothstep(0.5, 0.62, n));
  vec3 crust = vec3(0.35, 0.05, 0.02);
  vec3 hot = vec3(1.6, 0.6, 0.1);
  vec3 c = mix(crust, vec3(1.0, 0.3, 0.05), n) + hot * crack;
  c *= 0.85 + 0.15 * sin(time * 2.0 + n * 6.0);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

export function additive(frag: string, uniforms: Record<string, THREE.IUniform>, side: THREE.Side = THREE.DoubleSide): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: UV_VERT, fragmentShader: frag, uniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side, fog: false,
  });
}

const RING_WALL_HEIGHT = 9;
const ZONE_COLUMN_HEIGHT = 34;
const GOAL_SHAFT_HEIGHT = 90;

export class ModeVisualsLayer {
  readonly group = new THREE.Group();
  /** Resolves a player id to its skin colour (sRGB hex), for the KotH owner tint. */
  ownerColor: (id: string) => number | null = () => null;

  private v: ModeVisuals | null = null;
  private time = 0;
  private disposables: Array<{ dispose(): void }> = [];

  private ringWall: THREE.Mesh;
  private ringGround: THREE.Mesh;
  private ringR = -1;

  private zoneDisc: THREE.Mesh;
  private zoneColumn: THREE.Mesh;
  private zoneR = -1;
  private zoneColor = new THREE.Color();

  private goalDisc: THREE.Mesh;
  private goalShaft: THREE.Mesh;

  private lava: THREE.Mesh;
  private lavaLight = new THREE.PointLight(0xff6a20, 0, 45, 1.4);
  private lavaY = NaN;

  constructor() {
    this.group.name = "mode visuals";
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 96, 1, true);
    cyl.translate(0, 0.5, 0);
    const disc = new THREE.CircleGeometry(1, 96);
    disc.rotateX(-Math.PI / 2);
    this.disposables.push(cyl, disc);

    // Ring.
    const ringWallMat = additive(WALL_FRAG, {
      time: { value: 0 }, color: { value: new THREE.Color(0x7fe0ff) }, opacity: { value: 0.9 }, stripes: { value: 64 },
    });
    this.ringWall = new THREE.Mesh(cyl, ringWallMat);
    const ringGroundMat = additive(DISC_FRAG, {
      time: { value: 0 }, color: { value: new THREE.Color(0x7fe0ff) }, opacity: { value: 1 }, contested: { value: 0 }, fill: { value: 0 },
    });
    this.ringGround = new THREE.Mesh(disc, ringGroundMat);
    this.ringGround.position.y = 0.04;

    // Zone.
    const zoneDiscMat = additive(DISC_FRAG, {
      time: { value: 0 }, color: { value: this.zoneColor }, opacity: { value: 1 }, contested: { value: 0 }, fill: { value: 1 },
    });
    this.zoneDisc = new THREE.Mesh(disc, zoneDiscMat);
    const zoneColMat = additive(WALL_FRAG, {
      time: { value: 0 }, color: { value: this.zoneColor }, opacity: { value: 0.75 }, stripes: { value: 18 },
    });
    this.zoneColumn = new THREE.Mesh(cyl, zoneColMat);

    // Goal portal + faint light shaft.
    const portalMat = additive(PORTAL_FRAG, {
      time: { value: 0 }, colorA: { value: new THREE.Color(0x7a3cff) }, colorB: { value: new THREE.Color(0x35e6ff) },
    });
    this.goalDisc = new THREE.Mesh(disc, portalMat);
    const shaftMat = additive(WALL_FRAG, {
      time: { value: 0 }, color: { value: new THREE.Color(0x8fd8ff) }, opacity: { value: 0.22 }, stripes: { value: 10 },
    });
    this.goalShaft = new THREE.Mesh(cyl, shaftMat);

    // Lava plane (opaque; follows the camera horizontally, noise in world space so it doesn't slide).
    const lavaGeo = new THREE.PlaneGeometry(900, 900, 1, 1);
    lavaGeo.rotateX(-Math.PI / 2);
    const lavaMat = new THREE.ShaderMaterial({ vertexShader: LAVA_VERT, fragmentShader: LAVA_FRAG, uniforms: { time: { value: 0 } }, fog: false });
    this.lava = new THREE.Mesh(lavaGeo, lavaMat);
    this.disposables.push(lavaGeo);

    for (const m of [this.ringWall, this.ringGround, this.zoneDisc, this.zoneColumn, this.goalDisc, this.goalShaft, this.lava]) {
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = m === this.lava ? 0 : 3;
      this.disposables.push(m.material as THREE.Material);
      this.group.add(m);
    }
    this.group.add(this.lavaLight); // permanent (intensity 0 when unused) so toggling never recompiles shaders
  }

  set(v: ModeVisuals | null): void {
    this.v = v;
    if (!v?.ring) this.ringR = -1;
    if (!v?.zone) this.zoneR = -1;
  }

  update(dtMs: number, focus: THREE.Vector3): void {
    this.time += dtMs;
    const t = this.time / 1000;
    const v = this.v;

    const ring = v?.ring;
    this.ringWall.visible = this.ringGround.visible = !!ring;
    if (ring) {
      this.ringR = this.ringR < 0 ? ring.radius : approach(this.ringR, ring.radius, 5, dtMs);
      const [x, y, z] = ring.center;
      this.ringWall.position.set(x, y - 2, z);
      this.ringWall.scale.set(this.ringR, RING_WALL_HEIGHT, this.ringR);
      this.ringGround.position.set(x, y + 0.04, z);
      this.ringGround.scale.set(this.ringR, 1, this.ringR);
      setTime(this.ringWall, t);
      setTime(this.ringGround, t);
    }

    const zone = v?.zone;
    this.zoneDisc.visible = this.zoneColumn.visible = !!zone;
    if (zone) {
      this.zoneR = this.zoneR < 0 ? zone.radius : approach(this.zoneR, zone.radius, 5, dtMs);
      const [x, y, z] = zone.center;
      const owner = zone.ownerId ? this.ownerColor(zone.ownerId) : null;
      this.zoneColor.setHex(zoneColor(owner, !!zone.contested, this.time));
      this.zoneDisc.position.set(x, y + 0.06, z);
      this.zoneDisc.scale.set(this.zoneR, 1, this.zoneR);
      this.zoneColumn.position.set(x, y, z);
      const breathe = 0.85 + 0.08 * Math.sin(t * 2.4);
      this.zoneColumn.scale.set(this.zoneR * breathe, ZONE_COLUMN_HEIGHT, this.zoneR * breathe);
      const du = (this.zoneDisc.material as THREE.ShaderMaterial).uniforms;
      du.contested!.value = zone.contested ? 1 : 0;
      du.opacity!.value = zone.ownerId || zone.contested ? 1 : 0.7;
      setTime(this.zoneDisc, t);
      setTime(this.zoneColumn, t);
    }

    const goal = v?.goal;
    this.goalDisc.visible = this.goalShaft.visible = !!goal;
    if (goal) {
      const [x, y, z] = goal.center;
      this.goalDisc.position.set(x, y + 0.05, z);
      this.goalDisc.scale.set(goal.radius, 1, goal.radius);
      this.goalDisc.rotation.y = -t * 0.6;
      this.goalShaft.position.set(x, y, z);
      this.goalShaft.scale.set(goal.radius * 0.7, GOAL_SHAFT_HEIGHT, goal.radius * 0.7);
      setTime(this.goalDisc, t);
      setTime(this.goalShaft, t * 0.5);
    }

    const lava = v?.hazardLevel;
    this.lava.visible = !!lava;
    if (lava) {
      this.lavaY = Number.isNaN(this.lavaY) ? lava.y : approach(this.lavaY, lava.y, 4, dtMs);
      this.lava.position.set(focus.x, this.lavaY, focus.z);
      setTime(this.lava, t);
      // Glow: a light just above the surface under the camera target, stronger as the lava gets close.
      const gap = Math.max(0, focus.y - this.lavaY);
      this.lavaLight.position.set(focus.x, this.lavaY + 2, focus.z);
      this.lavaLight.intensity = (40 + 20 * Math.sin(t * 2.2)) * Math.max(0.15, 1 - gap / 40);
    } else {
      this.lavaY = NaN;
      this.lavaLight.intensity = 0;
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}

function setTime(m: THREE.Mesh, t: number): void {
  const u = (m.material as THREE.ShaderMaterial).uniforms.time;
  if (u) u.value = t;
}
