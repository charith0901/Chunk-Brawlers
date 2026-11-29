/**
 * Procedural voxel brawlers (R-4): body, head, little arms and legs, coloured from a hash of `skin`.
 * Animated from AnimState via computePose; a translucent ghost cube for status "ghost"; name tags.
 * R-8: team ring under the feet + team-coloured belt; held lit TNT gets a fuse, flickering spark,
 * pulsing glow and a spark stream (emitted through `Characters.sparkSink`).
 * R-9: colours from parseSkin (palette colour → body/limb/head/accent shades) and a voxel accessory on the
 * head (cap, crown, visor, horns, halo) from shared merged geometry; both follow skin changes mid-game.
 */
import * as THREE from "three";
import { BLOCK_DEFS, type Accessory, type AnimState, type PlayerState } from "@cb/shared";
import { ACCESSORY_MATERIALS, ACCESSORY_MODELS, boxesToArrays, haloBob, type AccessoryMaterial } from "../accessories.js";
import { skinColors } from "../palette.js";
import { computePose, neutralPose, type Pose } from "../pose.js";
import type { InterpolatedPlayer } from "../interp.js";
import { holdsTnt } from "../teamfx.js";
import { makeGlowTexture, makeNameTexture } from "./textures.js";

/** Model dimensions (blocks). Total height ≈ PHYSICS.playerHeight (1.6). */
const LEG_H = 0.5, TORSO_H = 0.55, HEAD = 0.55;
const HIP_Y = LEG_H;
const SHOULDER_Y = LEG_H + TORSO_H - 0.08;
/** Pivot for whole-body rotations (flips, dives): roughly the centre of mass. */
const CENTER_Y = 0.8;
/** Fuse sparks per second while holding lit TNT. */
const SPARKS_PER_SEC = 40;
const tmpW = new THREE.Vector3();

/** Geometry shared by every brawler. Boxes are translated so each pivots at its joint. */
class SharedParts {
  torso = new THREE.BoxGeometry(0.7, TORSO_H, 0.46).translate(0, TORSO_H / 2, 0);
  head = new THREE.BoxGeometry(HEAD, HEAD, HEAD).translate(0, HEAD / 2, 0);
  arm = new THREE.BoxGeometry(0.2, 0.5, 0.2).translate(0, -0.22, 0);
  leg = new THREE.BoxGeometry(0.25, LEG_H, 0.27).translate(0, -LEG_H / 2, 0);
  eye = new THREE.BoxGeometry(0.09, 0.14, 0.02);
  block = new THREE.BoxGeometry(0.7, 0.7, 0.7);
  star = new THREE.OctahedronGeometry(0.09, 0);
  ghost = new THREE.BoxGeometry(0.8, 0.8, 0.8);
  teamRing = new THREE.RingGeometry(0.5, 0.66, 32).rotateX(-Math.PI / 2);
  teamDisc = new THREE.CircleGeometry(0.5, 32).rotateX(-Math.PI / 2);
  belt = new THREE.BoxGeometry(0.73, 0.1, 0.49);
  fuse = new THREE.BoxGeometry(0.07, 0.2, 0.07).translate(0, 0.1, 0);
  fuseMat = new THREE.MeshBasicMaterial({ color: 0x2a2018 });
  glowTex = makeGlowTexture();
  eyeMat = new THREE.MeshBasicMaterial({ color: 0x1a1a24 });
  starMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
  ghostMat = new THREE.MeshLambertMaterial({ color: 0xf4f8ff, transparent: true, opacity: 0.55, emissive: 0x99aacc, emissiveIntensity: 0.4, depthWrite: false });
  /** Shared accessory materials (R-9); "accent" is per brawler and never taken from here. */
  accMats: Record<Exclude<AccessoryMaterial, "accent">, THREE.Material> = {
    gold: new THREE.MeshLambertMaterial({ color: 0xffc83a, emissive: 0x6a4300, emissiveIntensity: 0.45 }),
    gem: new THREE.MeshBasicMaterial({ color: 0xff3b5c }),
    glass: new THREE.MeshPhongMaterial({ color: 0x141c2a, specular: 0x9fc8ff, shininess: 90, emissive: 0x0d2238, emissiveIntensity: 0.6 }),
    horn: new THREE.MeshLambertMaterial({ color: 0xf2e6cf }),
  };
  private accGeo = new Map<Accessory, Array<{ mat: AccessoryMaterial; geo: THREE.BufferGeometry }>>();

  /** One merged geometry per (accessory, material), built on first use and shared by every brawler. */
  accessoryParts(a: Accessory): ReadonlyArray<{ mat: AccessoryMaterial; geo: THREE.BufferGeometry }> {
    let parts = this.accGeo.get(a);
    if (parts) return parts;
    parts = [];
    const boxes = ACCESSORY_MODELS[a].boxes;
    for (const mat of ACCESSORY_MATERIALS) {
      const mine = boxes.filter((b) => b.mat === mat);
      if (mine.length === 0) continue;
      const arr = boxesToArrays(mine);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(arr.positions, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(arr.normals, 3));
      geo.setIndex(new THREE.BufferAttribute(arr.indices, 1));
      geo.computeBoundingSphere();
      parts.push({ mat, geo });
    }
    this.accGeo.set(a, parts);
    return parts;
  }

  dispose(): void {
    for (const parts of this.accGeo.values()) for (const p of parts) p.geo.dispose();
    this.accGeo.clear();
    for (const m of Object.values(this.accMats)) m.dispose();
    for (const g of [this.torso, this.head, this.arm, this.leg, this.eye, this.block, this.star, this.ghost, this.teamRing, this.teamDisc, this.belt, this.fuse]) g.dispose();
    this.fuseMat.dispose();
    this.glowTex.dispose();
    this.eyeMat.dispose();
    this.starMat.dispose();
    this.ghostMat.dispose();
  }
}

class Brawler {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private hips = new THREE.Group();
  private chest = new THREE.Group();
  private headG = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private heldBlock: THREE.Mesh;
  private stars = new THREE.Group();
  private ghost = new THREE.Group();
  private tag: THREE.Sprite;
  private tagText = "";
  private mats: THREE.MeshLambertMaterial[] = [];
  private heldMat = new THREE.MeshLambertMaterial({ color: 0xffffff });

  // Team marker (R-8).
  private team: number | null = null;
  private ringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false });
  private discMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.22, depthWrite: false });
  private beltMat = new THREE.MeshLambertMaterial();
  private marker = new THREE.Group();
  private belt: THREE.Mesh;

  // Held lit TNT (R-8).
  private tnt = new THREE.Group();
  private fuseTip = new THREE.Object3D();
  private spark: THREE.Sprite;
  private halo: THREE.Sprite;
  private sparkAcc = 0;

  private anim: AnimState = "idle";
  private animT = 0;
  private phase = 0;
  private pose: Pose = neutralPose();
  private skin: string | null = null;
  // Accessory (R-9): meshes reuse SharedParts geometry; only the accent material is per brawler.
  private accessory: Accessory = "none";
  private accessoryG = new THREE.Group();
  private accentMat = new THREE.MeshLambertMaterial();
  private bobs = false;
  private time = Math.random() * 10; // cosmetic phase offset only

  constructor(private readonly parts: SharedParts, private readonly showTag: boolean) {
    const p = parts;
    const bodyMat = new THREE.MeshLambertMaterial();
    const limbMat = new THREE.MeshLambertMaterial();
    const headMat = new THREE.MeshLambertMaterial();
    this.mats.push(bodyMat, limbMat, headMat);
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const x = new THREE.Mesh(g, m);
      x.castShadow = true;
      return x;
    };

    // root (feet, yaw) → body (centre pivot: flips/lean) → hips/legs, chest → head/arms.
    this.body.position.y = CENTER_Y;
    this.root.add(this.body);
    this.hips.position.y = HIP_Y - CENTER_Y;
    this.body.add(this.hips);
    this.legL.position.set(-0.18, 0, 0);
    this.legR.position.set(0.18, 0, 0);
    this.legL.add(mesh(p.leg, limbMat));
    this.legR.add(mesh(p.leg, limbMat));
    this.hips.add(this.legL, this.legR);

    this.chest.add(mesh(p.torso, bodyMat));
    this.hips.add(this.chest);
    this.headG.position.y = TORSO_H;
    const head = mesh(p.head, headMat);
    this.headG.add(head);
    for (const sx of [-0.13, 0.13]) {
      const e = new THREE.Mesh(p.eye, p.eyeMat);
      e.position.set(sx, HEAD * 0.55, -HEAD / 2 - 0.011);
      this.headG.add(e);
    }
    this.headG.add(this.accessoryG);
    this.chest.add(this.headG);
    this.armL.position.set(-0.45, SHOULDER_Y - HIP_Y, 0);
    this.armR.position.set(0.45, SHOULDER_Y - HIP_Y, 0);
    this.armL.add(mesh(p.arm, limbMat));
    this.armR.add(mesh(p.arm, limbMat));
    this.chest.add(this.armL, this.armR);

    this.heldBlock = mesh(p.block, this.heldMat);
    this.heldBlock.position.set(0, 1.0, 0);
    this.heldBlock.visible = false;
    this.headG.add(this.heldBlock);

    for (let i = 0; i < 3; i++) this.stars.add(new THREE.Mesh(p.star, p.starMat));
    this.stars.position.y = HEAD + 0.15;
    this.stars.visible = false;
    this.headG.add(this.stars);

    // Ghost cube with eyes.
    const gc = new THREE.Mesh(p.ghost, p.ghostMat);
    this.ghost.add(gc);
    for (const sx of [-0.15, 0.15]) {
      const e = new THREE.Mesh(p.eye, p.eyeMat);
      e.position.set(sx, 0.1, -0.41);
      this.ghost.add(e);
    }
    this.ghost.position.y = 0.9;
    this.ghost.visible = false;
    this.root.add(this.ghost);

    // Team marker: ring + faint disc at the feet, belt around the torso. Hidden until a team is set.
    const ring = new THREE.Mesh(p.teamRing, this.ringMat);
    const disc = new THREE.Mesh(p.teamDisc, this.discMat);
    ring.renderOrder = disc.renderOrder = 2;
    this.marker.add(disc, ring);
    this.marker.position.y = 0.035;
    this.marker.visible = false;
    this.root.add(this.marker);
    this.belt = new THREE.Mesh(p.belt, this.beltMat);
    this.belt.position.y = TORSO_H * 0.22;
    this.belt.visible = false;
    this.chest.add(this.belt);

    // Lit TNT extras, parented to the held block (block is 0.7 tall, centred).
    const fuse = new THREE.Mesh(p.fuse, p.fuseMat);
    fuse.position.y = 0.35;
    fuse.rotation.z = 0.25;
    this.tnt.add(fuse);
    this.fuseTip.position.set(-0.05, 0.56, 0);
    this.tnt.add(this.fuseTip);
    const glowMat = (color: number) => new THREE.SpriteMaterial({
      map: p.glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.spark = new THREE.Sprite(glowMat(0xffd46a));
    this.spark.position.copy(this.fuseTip.position);
    this.halo = new THREE.Sprite(glowMat(0xff5a1e));
    this.halo.renderOrder = this.spark.renderOrder = 6;
    this.tnt.add(this.halo, this.spark);
    this.tnt.visible = false;
    this.heldBlock.add(this.tnt);

    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, fog: false }));
    this.tag.position.y = 2.15;
    this.tag.renderOrder = 10;
    this.tag.visible = showTag;
    this.root.add(this.tag);
  }

  private setSkin(skin: string): void {
    if (skin === this.skin) return;
    this.skin = skin;
    const c = skinColors(skin);
    this.mats[0]!.color.setHex(c.body);
    this.mats[1]!.color.setHex(c.limbs);
    this.mats[2]!.color.setHex(c.head);
    this.accentMat.color.setHex(c.accent);
    this.setAccessory(c.accessory);
  }

  /** Swap the head accessory (only on change: meshes are cheap wrappers over shared geometry). */
  private setAccessory(a: Accessory): void {
    if (a === this.accessory) return;
    this.accessory = a;
    this.accessoryG.clear();
    for (const part of this.parts.accessoryParts(a)) {
      const m = new THREE.Mesh(part.geo, part.mat === "accent" ? this.accentMat : this.parts.accMats[part.mat]);
      m.castShadow = part.mat !== "glass";
      this.accessoryG.add(m);
    }
    this.bobs = ACCESSORY_MODELS[a].bob;
    this.accessoryG.position.y = 0;
  }

  private setName(name: string): void {
    if (name === this.tagText || !this.showTag) return;
    this.tagText = name;
    const mat = this.tag.material;
    mat.map?.dispose();
    const { texture, aspect } = makeNameTexture(name);
    mat.map = texture;
    mat.needsUpdate = true;
    this.tag.scale.set(0.42 * aspect, 0.42, 1);
  }

  /** Team colour (sRGB hex) or null for no team marker. */
  setTeam(color: number | null): void {
    if (color === this.team) return;
    this.team = color;
    if (color === null) {
      this.marker.visible = this.belt.visible = false;
      return;
    }
    this.ringMat.color.setHex(color);
    this.discMat.color.setHex(color);
    this.beltMat.color.setHex(color);
    this.marker.visible = this.belt.visible = true;
  }

  update(p: InterpolatedPlayer, dtMs: number, sparkSink: ((x: number, y: number, z: number) => void) | null): void {
    const s: PlayerState = p.state;
    const dt = dtMs / 1000;
    this.time += dt;
    this.setSkin(s.skin);
    this.setName(s.name);
    this.root.visible = s.status !== "spectating";
    this.root.position.set(p.pos[0], p.pos[1], p.pos[2]);
    this.root.rotation.y = p.yaw;

    const isGhost = s.status === "ghost" || s.anim === "ghost";
    this.ghost.visible = isGhost;
    this.body.visible = !isGhost;
    this.marker.visible = this.team !== null && !isGhost;
    if (isGhost) {
      this.ghost.position.y = 0.9 + Math.sin(this.time * 2.5) * 0.15;
      this.ghost.rotation.z = Math.sin(this.time * 1.7) * 0.12;
      return;
    }

    const anim: AnimState = s.holding.kind !== "none" && (s.anim === "idle" || s.anim === "run") ? "carry" : s.anim;
    if (anim !== this.anim) {
      this.anim = anim; // one-shots (punch, throw, flips...) play from their start
      this.animT = 0;
    } else this.animT += dt;

    const speed = Math.hypot(s.vel[0], s.vel[2]);
    this.phase += dt * (2 + speed * 2.1);
    const q = computePose(anim, this.animT, this.phase, this.pose);
    // Carrying while running: legs still run.
    if (anim === "carry" && speed > 0.5) {
      const sw = Math.sin(this.phase);
      q.legLX = sw * 0.8;
      q.legRX = -sw * 0.8;
    }

    this.body.position.y = CENTER_Y + q.bob;
    this.body.rotation.set(-(q.lean) + q.flip, 0, q.roll);
    this.body.scale.set(1 / Math.sqrt(q.squash), q.squash, 1 / Math.sqrt(q.squash));
    this.chest.rotation.y = q.twist;
    this.headG.rotation.y = q.headYaw;
    this.armL.rotation.set(q.armLX, 0, -q.armLZ);
    this.armR.rotation.set(q.armRX, 0, q.armRZ);
    this.legL.rotation.x = q.legLX;
    this.legR.rotation.x = q.legRX;

    const holdingBlock = s.holding.kind === "block";
    this.heldBlock.visible = holdingBlock;
    if (s.holding.kind === "block") this.heldMat.color.setHex(BLOCK_DEFS[s.holding.blockType]?.color ?? 0xffffff);
    this.updateTnt(holdsTnt(s.holding), dt, sparkSink);
    // The floating halo would sit inside a held block, so it hides while carrying; it bobs otherwise.
    this.accessoryG.visible = !(this.bobs && holdingBlock);
    if (this.bobs) this.accessoryG.position.y = haloBob(this.time);

    this.stars.visible = anim === "stunned";
    if (this.stars.visible) {
      this.stars.children.forEach((c, i) => {
        const a = this.time * 5 + (i / 3) * Math.PI * 2;
        c.position.set(Math.cos(a) * 0.38, Math.sin(a * 2) * 0.05, Math.sin(a) * 0.38);
        c.rotation.y = a * 2;
      });
    }
  }

  /** Lit TNT overhead: emissive pulse, flickering fuse spark, breathing halo, spark stream. */
  private updateTnt(on: boolean, dt: number, sink: ((x: number, y: number, z: number) => void) | null): void {
    if (this.tnt.visible !== on) {
      this.tnt.visible = on;
      if (!on) this.heldMat.emissive.setHex(0);
      this.sparkAcc = 0;
    }
    if (!on) return;
    const t = this.time;
    const pulse = 0.5 + 0.5 * Math.sin(t * 9);
    this.heldMat.emissive.setRGB(0.55 * pulse + 0.1, 0.12 * pulse, 0.02);
    const flick = 0.75 + 0.25 * Math.sin(t * 61) * Math.sin(t * 37 + 1);
    this.spark.scale.setScalar(0.42 * flick);
    this.halo.scale.setScalar(1.5 + 0.45 * pulse);
    this.halo.material.opacity = 0.35 + 0.35 * pulse;
    if (!sink) return;
    this.sparkAcc += dt * SPARKS_PER_SEC;
    if (this.sparkAcc < 1) return;
    this.fuseTip.getWorldPosition(tmpW);
    while (this.sparkAcc >= 1) {
      this.sparkAcc -= 1;
      sink(tmpW.x, tmpW.y, tmpW.z);
    }
  }

  dispose(): void {
    for (const m of this.mats) m.dispose();
    this.heldMat.dispose();
    this.accentMat.dispose();
    this.ringMat.dispose();
    this.discMat.dispose();
    this.beltMat.dispose();
    this.spark.material.dispose();
    this.halo.material.dispose();
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
  }
}

export class Characters {
  readonly group = new THREE.Group();
  private parts = new SharedParts();
  private brawlers = new Map<string, Brawler>();
  private seen = new Set<string>();
  /** Team colour per player id (R-8); null = no marker. Set by the renderer from ModeVisuals.teams. */
  teamColorOf: (id: string) => number | null = () => null;
  /** Receives one fuse spark (world position) at a time from players holding lit TNT. */
  sparkSink: ((x: number, y: number, z: number) => void) | null = null;

  constructor() {
    this.group.name = "characters";
  }

  /** Sync brawlers with the interpolated player list (adds/removes as players come and go). */
  update(players: readonly InterpolatedPlayer[], localId: string | null, dtMs: number): void {
    const seen = this.seen;
    seen.clear();
    for (const p of players) {
      seen.add(p.state.id);
      let b = this.brawlers.get(p.state.id);
      if (!b) {
        b = new Brawler(this.parts, p.state.id !== localId);
        this.brawlers.set(p.state.id, b);
        this.group.add(b.root);
      }
      b.setTeam(this.teamColorOf(p.state.id));
      b.update(p, dtMs, this.sparkSink);
    }
    for (const [id, b] of this.brawlers) {
      if (seen.has(id)) continue;
      this.group.remove(b.root);
      b.dispose();
      this.brawlers.delete(id);
    }
  }

  /** A brawler's root (feet position, yaw in rotation.y), as drawn this frame (interpolated / predicted). */
  rootOf(id: string): THREE.Object3D | null {
    const b = this.brawlers.get(id);
    return b && b.root.visible ? b.root : null;
  }

  /** World position of a brawler's chest (for hit/knockout VFX). */
  positionOf(id: string, out: THREE.Vector3): THREE.Vector3 | null {
    const b = this.brawlers.get(id);
    if (!b) return null;
    return out.copy(b.root.position).setY(b.root.position.y + 1);
  }

  dispose(): void {
    for (const b of this.brawlers.values()) b.dispose();
    this.brawlers.clear();
    this.group.clear();
    this.parts.dispose();
  }
}
