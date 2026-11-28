/**
 * Procedural voxel brawlers (R-4): body, head, little arms and legs, coloured from a hash of `skin`.
 * Animated from AnimState via computePose; a translucent ghost cube for status "ghost"; name tags.
 */
import * as THREE from "three";
import { BLOCK_DEFS, type AnimState, type PlayerState } from "@cb/shared";
import { skinColors } from "../palette.js";
import { computePose, neutralPose, type Pose } from "../pose.js";
import type { InterpolatedPlayer } from "../interp.js";
import { makeNameTexture } from "./textures.js";

/** Model dimensions (blocks). Total height ≈ PHYSICS.playerHeight (1.6). */
const LEG_H = 0.5, TORSO_H = 0.55, HEAD = 0.55;
const HIP_Y = LEG_H;
const SHOULDER_Y = LEG_H + TORSO_H - 0.08;
/** Pivot for whole-body rotations (flips, dives): roughly the centre of mass. */
const CENTER_Y = 0.8;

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
  eyeMat = new THREE.MeshBasicMaterial({ color: 0x1a1a24 });
  starMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
  ghostMat = new THREE.MeshLambertMaterial({ color: 0xf4f8ff, transparent: true, opacity: 0.55, emissive: 0x99aacc, emissiveIntensity: 0.4, depthWrite: false });

  dispose(): void {
    for (const g of [this.torso, this.head, this.arm, this.leg, this.eye, this.block, this.star, this.ghost]) g.dispose();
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

  private anim: AnimState = "idle";
  private animT = 0;
  private phase = 0;
  private pose: Pose = neutralPose();
  private skin = "";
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

  update(p: InterpolatedPlayer, dtMs: number): void {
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

    this.stars.visible = anim === "stunned";
    if (this.stars.visible) {
      this.stars.children.forEach((c, i) => {
        const a = this.time * 5 + (i / 3) * Math.PI * 2;
        c.position.set(Math.cos(a) * 0.38, Math.sin(a * 2) * 0.05, Math.sin(a) * 0.38);
        c.rotation.y = a * 2;
      });
    }
  }

  dispose(): void {
    for (const m of this.mats) m.dispose();
    this.heldMat.dispose();
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
  }
}

export class Characters {
  readonly group = new THREE.Group();
  private parts = new SharedParts();
  private brawlers = new Map<string, Brawler>();

  constructor() {
    this.group.name = "characters";
  }

  /** Sync brawlers with the interpolated player list (adds/removes as players come and go). */
  update(players: readonly InterpolatedPlayer[], localId: string | null, dtMs: number): void {
    const seen = new Set<string>();
    for (const p of players) {
      seen.add(p.state.id);
      let b = this.brawlers.get(p.state.id);
      if (!b) {
        b = new Brawler(this.parts, p.state.id !== localId);
        this.brawlers.set(p.state.id, b);
        this.group.add(b.root);
      }
      b.update(p, dtMs);
    }
    for (const [id, b] of this.brawlers) {
      if (seen.has(id)) continue;
      this.group.remove(b.root);
      b.dispose();
      this.brawlers.delete(id);
    }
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
