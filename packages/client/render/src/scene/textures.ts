/**
 * Procedural textures (canvas → three.js). Browser only.
 */
import * as THREE from "three";
import { createRng } from "@cb/shared";
import { CRACK_ATLAS_TILES } from "../mesher.js";

const TILE = 32;

/**
 * Crack atlas: CRACK_ATLAS_TILES tiles side by side, greyscale, multiplied onto vertex colours.
 * Tile 0 = clean (soft bevel + speckle), 1 = Cracked, 2 = Crumbling (heavy cracks).
 */
export function makeCrackAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = TILE * CRACK_ATLAS_TILES;
  canvas.height = TILE;
  const ctx = canvas.getContext("2d")!;
  const rng = createRng(1234);

  for (let t = 0; t < CRACK_ATLAS_TILES; t++) {
    const ox = t * TILE;
    // Base: white with a soft darker rim so individual blocks read clearly.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(ox, 0, TILE, TILE);
    ctx.fillStyle = "rgba(0,0,0,0.10)";
    ctx.fillRect(ox, 0, TILE, 2);
    ctx.fillRect(ox, TILE - 2, TILE, 2);
    ctx.fillRect(ox, 0, 2, TILE);
    ctx.fillRect(ox + TILE - 2, 0, 2, TILE);
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = rng() < 0.5 ? "rgba(0,0,0,0.05)" : "rgba(255,255,255,0.08)";
      ctx.fillRect(ox + 2 + Math.floor(rng() * (TILE - 4)), 2 + Math.floor(rng() * (TILE - 4)), 2, 2);
    }
    if (t === 0) continue;

    const cracks = t === 1 ? 3 : 7;
    const alpha = t === 1 ? 0.6 : 0.85;
    ctx.strokeStyle = `rgba(20,14,10,${alpha})`;
    ctx.lineWidth = t === 1 ? 1.5 : 2;
    ctx.lineCap = "square";
    for (let c = 0; c < cracks; c++) {
      // Start near the centre (impact point), wander outward with jagged steps, sometimes branch.
      let x = TILE / 2 + (rng() - 0.5) * 8, y = TILE / 2 + (rng() - 0.5) * 8;
      let a = rng() * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(ox + x, y);
      const steps = 5 + Math.floor(rng() * 4);
      for (let s = 0; s < steps; s++) {
        a += (rng() - 0.5) * 1.3;
        x = Math.max(1, Math.min(TILE - 1, x + Math.cos(a) * 3.2));
        y = Math.max(1, Math.min(TILE - 1, y + Math.sin(a) * 3.2));
        ctx.lineTo(ox + Math.round(x), Math.round(y));
      }
      ctx.stroke();
    }
    if (t === 2) {
      // Crumbling: chunks visibly missing.
      ctx.fillStyle = "rgba(0,0,0,0.25)";
      for (let i = 0; i < 6; i++) ctx.fillRect(ox + Math.floor(rng() * (TILE - 4)), Math.floor(rng() * (TILE - 4)), 4, 4);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  return tex;
}

/** Name tag sprite texture. Returns the texture and its aspect ratio (w/h). */
export function makeNameTexture(text: string, color = "#ffffff"): { texture: THREE.CanvasTexture; aspect: number } {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = "bold 40px system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 36;
  const h = 60;
  canvas.width = w;
  canvas.height = h;
  ctx.font = font;
  ctx.fillStyle = "rgba(20,24,40,0.55)";
  const r = 18;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.arcTo(w, 0, w, h, r);
  ctx.arcTo(w, h, 0, h, r);
  ctx.arcTo(0, h, 0, 0, r);
  ctx.arcTo(0, 0, w, 0, r);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, aspect: w / h };
}

/** Soft round glow (white, radial falloff to transparent) for additive sprites: fuse sparks, TNT halo (R-8). */
export function makeGlowTexture(size = 64): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.7)");
  g.addColorStop(0.6, "rgba(255,255,255,0.18)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
