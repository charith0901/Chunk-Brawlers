import { BlockType, PHYSICS } from "@cb/shared";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Effects } from "./effects.js";
import { ModeVisualsLayer } from "./modeVisuals.js";
import { Hazards, Projectiles } from "./projectiles.js";

// Scene-graph only (no WebGL renderer), so these run in Node.
const makeEffects = () => new Effects(new THREE.Texture());

describe("Hazards (R-5)", () => {
  it("keeps a warning until its hazardImpact, then plays the impact", () => {
    const fx = makeEffects();
    const h = new Hazards(fx);
    const now = 1_000_000;
    h.warn(7, [3, 6, 3], 2, now + 2000, now);
    h.warn(7, [3, 6, 3], 2, now + 2000, now); // duplicate id ignored
    expect(h.activeCount).toBe(1);
    h.update(16, now + 1000);
    expect(h.activeCount).toBe(1);
    const visibleRoots = () => h.group.children.filter((c) => c.visible).length;
    expect(visibleRoots()).toBe(1);
    h.impact(7, [3, 6, 3], 2);
    expect(h.activeCount).toBe(0);
    expect(visibleRoots()).toBe(0);
    // Pooled: the next warning reuses the same meshes.
    h.warn(8, [0, 6, 0], 1, now + 3000, now + 1000);
    expect(h.group.children.length).toBe(1);
    h.dispose();
    fx.dispose();
  });

  it("drops a warning whose impact never arrives", () => {
    const fx = makeEffects();
    const h = new Hazards(fx);
    h.warn(1, [0, 0, 0], 1, 5000, 3000);
    h.update(16, 5000 + 1499);
    expect(h.activeCount).toBe(1);
    h.update(16, 5000 + 1600);
    expect(h.activeCount).toBe(0);
    fx.dispose();
  });
});

describe("Projectiles (R-7)", () => {
  const none = () => null;

  it("flies on the gravity arc and ends on the matching projectileEnd", () => {
    const fx = makeEffects();
    const p = new Projectiles(fx, none);
    p.throwBlock(42, BlockType.Stone, [0, 10, 0], [5, 4, 0]);
    p.throwBlock(43, BlockType.Dirt, [0, 10, 0], [0, 0, 0]);
    expect(p.flyingCount).toBe(2);
    p.update(500);
    const mesh = p.group.children[0] as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(0, m);
    const pos = new THREE.Vector3().setFromMatrixPosition(m);
    expect(pos.x).toBeCloseTo(2.5, 4);
    expect(pos.y).toBeCloseTo(10 + 4 * 0.5 + 0.5 * PHYSICS.gravity * 0.25, 4);
    p.end(99, [0, 0, 0]); // unknown id: nothing
    expect(p.flyingCount).toBe(2);
    p.end(42, [2.5, 6, 0]);
    expect(p.flyingCount).toBe(1);
    p.update(16);
    expect(mesh.count).toBe(1);
    fx.dispose();
  });

  it("times out after 3 s or below FALL_Y without projectileEnd", () => {
    const fx = makeEffects();
    const p = new Projectiles(fx, none);
    p.throwBlock(1, BlockType.Dirt, [0, 100, 0], [0, 15, 0]); // stays above FALL_Y for > 3 s
    p.throwBlock(2, BlockType.Dirt, [0, -15, 0], [0, 0, 0]); // drops below FALL_Y quickly
    p.update(100);
    for (let i = 0; i < 10; i++) p.update(100);
    expect(p.flyingCount).toBe(1);
    for (let i = 0; i < 25; i++) p.update(100);
    expect(p.flyingCount).toBe(0);
    fx.dispose();
  });

  it("a thrown player only leaves a trail behind the snapshot-driven body", () => {
    const fx = makeEffects();
    const p = new Projectiles(fx, (id, out) => (id === "p1" ? out.set(1, 2, 3) : null));
    p.throwPlayer("p1");
    expect(p.flyingCount).toBe(0);
    for (let i = 0; i < 10; i++) p.update(50);
    fx.update(1);
    const particles = fx.group.children.find((c) => c instanceof THREE.InstancedMesh && c.count > 0);
    expect(particles).toBeDefined();
    fx.dispose();
  });
});

describe("ModeVisualsLayer (R-5)", () => {
  it("shows only the overlays present in ModeVisuals and hides them on null", () => {
    const layer = new ModeVisualsLayer();
    const focus = new THREE.Vector3();
    const visible = () => layer.group.children.filter((c) => c instanceof THREE.Mesh && c.visible).length;
    layer.update(16, focus);
    expect(visible()).toBe(0);
    layer.set({ ring: { center: [0, 6, 0], radius: 10 } });
    layer.update(16, focus);
    expect(visible()).toBe(2); // wall + ground ring
    layer.set({ zone: { center: [0, 6, 0], radius: 3, ownerId: "p1", contested: true }, goal: { center: [0, -5, 0], radius: 2 }, hazardLevel: { y: -10, kind: "lava" } });
    let asked = "";
    layer.ownerColor = (id) => ((asked = id), 0x00ff00);
    layer.update(16, focus);
    expect(visible()).toBe(5); // zone disc + column, portal + shaft, lava
    expect(asked).toBe("p1");
    layer.set(null);
    layer.update(16, focus);
    expect(visible()).toBe(0);
    layer.dispose();
  });
});
