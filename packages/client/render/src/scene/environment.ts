/**
 * Sky gradient dome, sun + hemisphere light, fog and the cloud sea far below (R-1).
 */
import * as THREE from "three";
import { FALL_Y, createRng } from "@cb/shared";
import type { ThemeSpec } from "../palette.js";

export const SKY_TOP = 0x3f8cff;
export const SKY_HORIZON = 0xc4e8ff;
export const CLOUD_COLOR = 0xffffff;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w; // always at the far plane
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 bottom;
uniform vec3 sunDir;
varying vec3 vDir;
void main() {
  float h = vDir.y;
  vec3 c = h > 0.0 ? mix(horizon, top, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(horizon, bottom, clamp(-h * 3.0, 0.0, 1.0));
  float sun = max(dot(normalize(vDir), sunDir), 0.0);
  c += vec3(1.0, 0.92, 0.75) * (pow(sun, 600.0) * 2.0 + pow(sun, 12.0) * 0.18);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

const CLOUD_VERT = /* glsl */ `
varying vec2 vWorld;
varying float vDist;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xz;
  vec4 mv = viewMatrix * w;
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const CLOUD_FRAG = /* glsl */ `
uniform float time;
uniform vec3 cloud;
uniform vec3 shade;
uniform vec3 horizon;
uniform float fadeFar;
varying vec2 vWorld;
varying float vDist;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}
void main() {
  vec2 p = vWorld * 0.018 + vec2(time * 0.010, time * 0.006);
  float n = fbm(p + fbm(p * 0.5 + time * 0.004));
  float puff = smoothstep(0.35, 0.75, n);
  vec3 c = mix(shade, cloud, puff);
  float fog = smoothstep(fadeFar * 0.25, fadeFar, vDist);
  gl_FragColor = vec4(mix(c, horizon, fog), 1.0);
  #include <colorspace_fragment>
}`;

export interface Environment {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  /** Keep sky centred on the camera and shadows around `focus`. */
  update(dtMs: number, camera: THREE.Camera, focus: THREE.Vector3): void;
  /** Island theme (R-6): sky gradient, fog, cloud-sea tint, lights. */
  setTheme(spec: ThemeSpec): void;
  /** Graphics quality (R-9): sun shadows on/off + shadow map size, fraction of cloud puffs drawn. */
  setQuality(shadows: boolean, shadowMapSize: number, cloudFraction: number): void;
  dispose(): void;
}

export function createEnvironment(scene: THREE.Scene): Environment {
  const group = new THREE.Group();
  group.name = "environment";
  const disposables: Array<{ dispose(): void }> = [];

  scene.fog = new THREE.Fog(SKY_HORIZON, 60, 320);
  scene.background = new THREE.Color(SKY_HORIZON);

  const sunDir = new THREE.Vector3(0.45, 0.75, 0.35).normalize();

  // Sky dome.
  const skyGeo = new THREE.SphereGeometry(900, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      top: { value: new THREE.Color(SKY_TOP) },
      horizon: { value: new THREE.Color(SKY_HORIZON) },
      bottom: { value: new THREE.Color(0xeef8ff) },
      sunDir: { value: sunDir },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  group.add(sky);
  disposables.push(skyGeo, skyMat);

  // Lights: hemisphere (sky/ground bounce) + soft sun with shadows.
  const hemi = new THREE.HemisphereLight(0xdaf0ff, 0x9a8a6e, 1.6);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d8, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -28; sc.right = 28; sc.top = 28; sc.bottom = -28; sc.near = 1; sc.far = 160;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  group.add(sun, sun.target);

  // Cloud sea: a huge noisy plane well below the fall line.
  const seaY = FALL_Y - 18;
  const seaGeo = new THREE.PlaneGeometry(2400, 2400, 1, 1);
  seaGeo.rotateX(-Math.PI / 2);
  const seaMat = new THREE.ShaderMaterial({
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
    uniforms: {
      time: { value: 0 },
      cloud: { value: new THREE.Color(CLOUD_COLOR) },
      shade: { value: new THREE.Color(0xb9cfe8) },
      horizon: { value: new THREE.Color(SKY_HORIZON) },
      fadeFar: { value: 900 },
    },
    fog: false,
  });
  const sea = new THREE.Mesh(seaGeo, seaMat);
  sea.position.y = seaY;
  group.add(sea);
  disposables.push(seaGeo, seaMat);

  // Fluffy cloud puffs floating between the island and the sea.
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const puffMat = new THREE.MeshLambertMaterial({ color: CLOUD_COLOR, flatShading: true, emissive: 0x334455, emissiveIntensity: 0.25 });
  disposables.push(puffGeo, puffMat);
  const rng = createRng(77);
  const PUFFS = 40;
  const puffs = new THREE.InstancedMesh(puffGeo, puffMat, PUFFS * 5);
  const puffBase: Array<{ x: number; y: number; z: number; s: number; speed: number }> = [];
  const m = new THREE.Matrix4();
  let n = 0;
  for (let i = 0; i < PUFFS; i++) {
    const a = rng() * Math.PI * 2;
    const r = 30 + rng() * 220;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    const cy = seaY + 4 + rng() * 14;
    const speed = 0.4 + rng() * 0.8;
    const blobs = 3 + Math.floor(rng() * 3);
    for (let b = 0; b < blobs && n < PUFFS * 5; b++, n++) {
      const s = 3 + rng() * 4;
      puffBase.push({ x: cx + (rng() - 0.5) * 9, y: cy + (rng() - 0.3) * 2, z: cz + (rng() - 0.5) * 9, s, speed });
    }
  }
  puffs.count = n;
  puffs.frustumCulled = false;
  group.add(puffs);
  let drift = 0;
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sv = new THREE.Vector3();
  const writePuffs = () => {
    for (let i = 0; i < puffs.count; i++) {
      const p = puffBase[i]!;
      let x = p.x + drift * p.speed;
      x = ((x + 260) % 520 + 520) % 520 - 260; // wrap around the island
      v.set(x, p.y, p.z);
      sv.set(p.s * 1.4, p.s * 0.8, p.s);
      m.compose(v, q, sv);
      puffs.setMatrixAt(i, m);
    }
    puffs.instanceMatrix.needsUpdate = true;
  };
  writePuffs();

  scene.add(group);

  let time = 0;
  const sunOffset = sunDir.clone().multiplyScalar(80);
  return {
    group,
    sun,
    setTheme(spec) {
      const fog = scene.fog as THREE.Fog;
      fog.color.setHex(spec.fog);
      fog.near = spec.fogNear;
      fog.far = spec.fogFar;
      (scene.background as THREE.Color).setHex(spec.skyHorizon);
      const su = skyMat.uniforms;
      (su.top!.value as THREE.Color).setHex(spec.skyTop);
      (su.horizon!.value as THREE.Color).setHex(spec.skyHorizon);
      (su.bottom!.value as THREE.Color).setHex(spec.skyBottom);
      const cu = seaMat.uniforms;
      (cu.cloud!.value as THREE.Color).setHex(spec.cloud);
      (cu.shade!.value as THREE.Color).setHex(spec.cloudShade);
      (cu.horizon!.value as THREE.Color).setHex(spec.skyHorizon);
      puffMat.color.setHex(spec.cloud);
      hemi.color.setHex(spec.hemiSky);
      hemi.groundColor.setHex(spec.hemiGround);
      hemi.intensity = spec.hemiIntensity;
      sun.color.setHex(spec.sun);
      sun.intensity = spec.sunIntensity;
    },
    setQuality(shadows, shadowMapSize, cloudFraction) {
      sun.castShadow = shadows;
      const size = Math.max(128, Math.round(shadowMapSize));
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null; // re-created at the new size on the next shadow pass
      }
      // Puffs come in clusters; dropping the tail keeps whole clusters for most of the range.
      puffs.count = Math.max(0, Math.min(n, Math.round(n * Math.max(0, Math.min(1, cloudFraction)))));
      writePuffs();
    },
    update(dtMs, camera, focus) {
      time += dtMs / 1000;
      drift += dtMs / 1000;
      seaMat.uniforms.time!.value = time;
      sky.position.copy(camera.position);
      sun.position.copy(focus).add(sunOffset);
      sun.target.position.copy(focus);
      if (Math.floor(time * 10) !== Math.floor((time - dtMs / 1000) * 10)) writePuffs(); // 10 Hz is plenty
    },
    dispose() {
      scene.remove(group);
      puffs.dispose();
      for (const d of disposables) d.dispose();
      sun.shadow.map?.dispose();
      scene.fog = null;
    },
  };
}
