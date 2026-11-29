/**
 * Graphics settings (R-9): quality presets and the screen-shake gate. Pure (no three.js, no DOM).
 * The renderer resolves a preset against its creation options into concrete budgets and applies them live.
 */

export type GraphicsQuality = "low" | "medium" | "high";
export const GRAPHICS_QUALITIES: readonly GraphicsQuality[] = ["low", "medium", "high"];

/** What `setGraphics` / `RendererOptions` accept. Missing fields keep their current value. */
export interface GraphicsOptions {
  quality?: GraphicsQuality;
  /** false = no camera shake from any source (explosions, meteors, hits). */
  screenShake?: boolean;
}

/** Fully resolved settings, as returned by `getGraphics()`. */
export interface GraphicsSettings {
  quality: GraphicsQuality;
  screenShake: boolean;
}

export const DEFAULT_GRAPHICS: Readonly<GraphicsSettings> = { quality: "high", screenShake: true };

export interface QualityPreset {
  shadows: boolean;
  /** Sun shadow map edge (px). */
  shadowMapSize: number;
  /** Pixel ratio = min(devicePixelRatio, this). */
  pixelRatioCap: number;
  /** Scale for particle/puff/pop caps and per-effect debris counts. */
  effectScale: number;
  /** Upper bound on chunk remeshes per frame (Infinity = the creation option as is). */
  maxRemeshPerFrame: number;
  /** Fraction of the floating cloud puffs drawn. */
  cloudFraction: number;
}

export const QUALITY_PRESETS: Readonly<Record<GraphicsQuality, Readonly<QualityPreset>>> = {
  low: { shadows: false, shadowMapSize: 512, pixelRatioCap: 1, effectScale: 0.35, maxRemeshPerFrame: 2, cloudFraction: 0.35 },
  medium: { shadows: true, shadowMapSize: 1024, pixelRatioCap: 1.5, effectScale: 0.7, maxRemeshPerFrame: 3, cloudFraction: 0.7 },
  high: { shadows: true, shadowMapSize: 2048, pixelRatioCap: 2, effectScale: 1, maxRemeshPerFrame: Infinity, cloudFraction: 1 },
};

export function isGraphicsQuality(q: unknown): q is GraphicsQuality {
  return q === "low" || q === "medium" || q === "high";
}

/** Merge options onto current settings; invalid values are ignored. Never throws. */
export function resolveGraphics(current: Readonly<GraphicsSettings>, opts: GraphicsOptions | null | undefined): GraphicsSettings {
  const out: GraphicsSettings = { quality: current.quality, screenShake: current.screenShake };
  if (!opts) return out;
  if (isGraphicsQuality(opts.quality)) out.quality = opts.quality;
  if (typeof opts.screenShake === "boolean") out.screenShake = opts.screenShake;
  return out;
}

/** Creation-time base values (RendererOptions, or the defaults) that presets scale or cap. */
export interface RenderBase {
  shadows: boolean;
  /** Explicit pixel ratio from RendererOptions (wins over the preset), or undefined. */
  pixelRatio: number | undefined;
  maxRemeshPerFrame: number;
  maxPuffsPerFrame: number;
  maxPopsPerFrame: number;
  maxParticles: number;
}

export const DEFAULT_BASE: Readonly<RenderBase> = {
  shadows: true, pixelRatio: undefined, maxRemeshPerFrame: 4, maxPuffsPerFrame: 48, maxPopsPerFrame: 24, maxParticles: 1500,
};

/** Concrete numbers the renderer applies for a quality level. */
export interface RenderBudgets {
  shadows: boolean;
  shadowMapSize: number;
  pixelRatio: number;
  maxRemeshPerFrame: number;
  maxPuffsPerFrame: number;
  maxPopsPerFrame: number;
  maxParticles: number;
  effectScale: number;
  cloudFraction: number;
}

/** Scale an integer cap, keeping at least 1. */
export function scaleCap(base: number, scale: number): number {
  return Math.max(1, Math.round(base * scale));
}

export function resolveBudgets(quality: GraphicsQuality, base: Readonly<RenderBase>, devicePixelRatio: number): RenderBudgets {
  const p = QUALITY_PRESETS[quality];
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return {
    shadows: base.shadows && p.shadows,
    shadowMapSize: p.shadowMapSize,
    pixelRatio: base.pixelRatio ?? Math.min(dpr, p.pixelRatioCap),
    maxRemeshPerFrame: Math.max(1, Math.min(base.maxRemeshPerFrame, p.maxRemeshPerFrame)),
    maxPuffsPerFrame: scaleCap(base.maxPuffsPerFrame, p.effectScale),
    maxPopsPerFrame: scaleCap(base.maxPopsPerFrame, p.effectScale),
    maxParticles: scaleCap(base.maxParticles, p.effectScale),
    effectScale: p.effectScale,
    cloudFraction: p.cloudFraction,
  };
}

/**
 * Screen-shake gate: new trauma after adding `amount` (scaled by distance `falloff`, 0..1).
 * With shake disabled trauma is always 0, so no source can move the camera.
 */
export function addShakeTrauma(current: number, amount: number, falloff: number, enabled: boolean): number {
  if (!enabled) return 0;
  return Math.min(1, Math.max(0, current + amount * Math.max(0, Math.min(1, falloff))));
}
