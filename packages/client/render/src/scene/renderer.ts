/**
 * createRenderer (R-1…R-4): the three.js scene for a match.
 * Renders only what the world and snapshots say; never decides game state and never reads input.
 */
import * as THREE from "three";
import { BlockType, CHUNK_SIZE, parseChunkKey, type GameEvent, type IWorld, type ModeVisuals, type PlayerState, type Vec3 } from "@cb/shared";
import { DEFAULT_FOLLOW, followOffset, smoothFactor, type FollowCameraOptions } from "../camera.js";
import { DEFAULT_BASE, DEFAULT_GRAPHICS, addShakeTrauma, resolveBudgets, resolveGraphics, type GraphicsOptions, type GraphicsSettings, type RenderBase, type RenderBudgets } from "../graphics.js";
import { PlayerInterpolator } from "../interp.js";
import { skinColors, themeBlockLinear, themeSpec, type IslandTheme } from "../palette.js";
import { detectPlacements, playerTeamColor } from "../teamfx.js";
import { WorldChangeTracker, type BlockChange } from "../tracker.js";
import { Characters } from "./characters.js";
import { ChunkMeshes } from "./chunks.js";
import { Effects } from "./effects.js";
import { createEnvironment } from "./environment.js";
import { FlagsLayer } from "./flags.js";
import { ModeVisualsLayer } from "./modeVisuals.js";
import { Hazards, Projectiles } from "./projectiles.js";
import { makeCrackAtlas } from "./textures.js";

export interface RendererOptions extends GraphicsOptions {
  /** Max dirty chunks remeshed per frame (the first build is unlimited). Default 4. */
  maxRemeshPerFrame?: number;
  /** Remote-player interpolation delay. Default 100 ms. */
  interpolationDelayMs?: number;
  /** Sun shadows. Default true. */
  shadows?: boolean;
  /** Device pixel ratio cap. Default min(devicePixelRatio, 2). */
  pixelRatio?: number;
  /** Camera tuning. */
  camera?: Partial<FollowCameraOptions>;
  /** Max break puffs spawned per frame (big explosions). Default 48. */
  maxPuffsPerFrame?: number;
  /** Max block-placement pops per frame (R-8). Default 24. */
  maxPopsPerFrame?: number;
  // R-9: `quality` ("high" default) and `screenShake` (true default) come from GraphicsOptions. The numeric
  // options above are the "high" values; lower presets cap/scale them. An explicit `shadows: false` or
  // `pixelRatio` always wins.
}

export interface RenderStats {
  chunks: number;
  lastRemeshMs: number;
  dirtyChunks: number;
  crumbling: number;
  drawCalls: number;
  triangles: number;
  /** Island theme in use (R-6). */
  theme: IslandTheme;
  /** Thrown blocks in flight (R-7). */
  projectiles: number;
  /** Active hazard warnings (R-5). */
  hazards: number;
}

export interface GameRenderer {
  readonly canvas: HTMLCanvasElement;
  /**
   * Feed a player snapshot (call when a snapshot arrives, ~20 Hz). Remote players are interpolated
   * `interpolationDelayMs` behind; `localId` is drawn from the newest state un-delayed.
   */
  setPlayers(players: readonly PlayerState[], localId: string | null): void;
  /** Optional per-frame override for the local player's drawn state (client-side prediction). */
  setLocalPlayer(state: PlayerState | null): void;
  /** Server GameEvent → VFX (explosion flash/shockwave/debris, punch impact, knockout feathers). */
  onEvent(event: GameEvent): void;
  /** Camera look from the input package. yaw 0 = toward -Z, pitch > 0 = look up. */
  setLook(yaw: number, pitch: number): void;
  /** Camera target used when there is no local player (lobby, spectating, demo). null = auto. */
  setFocus(pos: Vec3 | null): void;
  /**
   * Rebuild every chunk and re-apply the island theme. Call after world.loadIsland() (also auto-detected
   * when islandId changes). Pass the island's `theme` (worldInit.island.theme); if omitted it is read
   * via world.serialize() (R-6).
   */
  reloadWorld(theme?: IslandTheme): void;
  /**
   * Mode overlays from modeHud.data.visuals: ring, zone, goal, hazardLevel (R-5); team rings/belts and
   * CTF flags (R-8). null clears them.
   */
  setModeVisuals(v: ModeVisuals | null): void;
  /** Client's estimate of serverTime − Date.now() (ms), used to time hazard warnings (impactAt is server epoch ms). */
  setServerClockOffset(ms: number): void;
  /**
   * Graphics settings (R-9), applied live (no reload). Missing fields keep their value.
   * low: no shadows, pixel ratio 1, ~35% particle/puff caps, 2 remeshes/frame, fewer clouds and debris;
   * medium: 1024 shadow map, pixel ratio ≤ 1.5, ~70% caps; high: full. screenShake false = no camera shake.
   */
  setGraphics(opts: GraphicsOptions): void;
  getGraphics(): GraphicsSettings;
  /** Advance animations/VFX and draw one frame. */
  frame(dtMs: number): void;
  /** Re-read the parent element size (also done automatically via ResizeObserver). */
  resize(): void;
  stats(): RenderStats;
  dispose(): void;
}

export function createRenderer(parent: HTMLElement, world: IWorld, opts: RendererOptions = {}): GameRenderer {
  const base: RenderBase = {
    shadows: opts.shadows ?? DEFAULT_BASE.shadows,
    pixelRatio: opts.pixelRatio,
    maxRemeshPerFrame: opts.maxRemeshPerFrame ?? DEFAULT_BASE.maxRemeshPerFrame,
    maxPuffsPerFrame: opts.maxPuffsPerFrame ?? DEFAULT_BASE.maxPuffsPerFrame,
    maxPopsPerFrame: opts.maxPopsPerFrame ?? DEFAULT_BASE.maxPopsPerFrame,
    maxParticles: DEFAULT_BASE.maxParticles,
  };
  let graphics: GraphicsSettings = resolveGraphics(DEFAULT_GRAPHICS, opts);
  let budgets: RenderBudgets = resolveBudgets(graphics.quality, base, globalThis.devicePixelRatio || 1);
  const camOpts: FollowCameraOptions = { ...DEFAULT_FOLLOW, ...opts.camera };

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(budgets.pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = budgets.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.touchAction = "none";
  parent.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 2000);
  const env = createEnvironment(scene);
  const atlas = makeCrackAtlas();

  const tracker = new WorldChangeTracker(world);
  const chunks = new ChunkMeshes(world, tracker, atlas);
  scene.add(chunks.group);
  const effects = new Effects(atlas);
  scene.add(effects.group);
  const characters = new Characters();
  scene.add(characters.group);
  const modeLayer = new ModeVisualsLayer();
  scene.add(modeLayer.group);
  const flagsLayer = new FlagsLayer();
  scene.add(flagsLayer.group);
  let teams: ModeVisuals["teams"];
  const placed: BlockChange[] = [];
  characters.teamColorOf = (id) => playerTeamColor(teams, id);
  characters.sparkSink = (x, y, z) => effects.spark(x, y, z);
  flagsLayer.carrierRoot = (id) => characters.rootOf(id);
  const hazards = new Hazards(effects);
  scene.add(hazards.group);
  const projectiles = new Projectiles(effects, (id, out) => characters.positionOf(id, out));
  scene.add(projectiles.group);
  let clockOffset = 0;
  let theme: IslandTheme = "grass";

  const interp = new PlayerInterpolator(opts.interpolationDelayMs ?? 100);
  let localId: string | null = null;
  let localOverride: PlayerState | null = null;
  let lastPlayers: readonly PlayerState[] | null = null;

  let time = 0;
  let yaw = 0;
  let pitch = -0.2;
  let focusOverride: Vec3 | null = null;
  let autoFocus = computeAutoFocus(world);
  let islandId = world.islandId;
  let firstBuild = true;
  const target = new THREE.Vector3(autoFocus[0], autoFocus[1], autoFocus[2]);
  let targetInit = false;
  const tmp = new THREE.Vector3();
  const shakeSeed = { t: 0 };

  function resize(): void {
    const w = parent.clientWidth || globalThis.innerWidth || 800;
    const h = parent.clientHeight || globalThis.innerHeight || 600;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resize()) : null;
  ro?.observe(parent);

  function applyTheme(t: string | undefined): void {
    const spec = themeSpec(t);
    theme = spec.theme;
    env.setTheme(spec);
    chunks.setTheme(spec);
    effects.palette = themeBlockLinear(spec.theme);
  }

  function readTheme(): IslandTheme | undefined {
    try {
      return world.serialize().theme;
    } catch {
      return undefined;
    }
  }

  /** Owner tint for the KotH zone: that player's skin body colour. */
  modeLayer.ownerColor = (id) => {
    const p = lastPlayers?.find((q) => q.id === id);
    return skinColors(p?.skin ?? id).body;
  };
  applyTheme(readTheme());

  function reloadWorld(t?: IslandTheme): void {
    applyTheme(t ?? readTheme());
    tracker.reset();
    islandId = world.islandId;
    autoFocus = computeAutoFocus(world);
    firstBuild = true;
  }

  /** Every camera-shake source goes through here (R-9 gate: screenShake false = trauma stays 0). */
  function addTrauma(amount: number, at?: THREE.Vector3): void {
    const falloff = at ? Math.max(0, 1 - at.distanceTo(target) / 30) : 1;
    effects.trauma = addShakeTrauma(effects.trauma, amount, falloff, graphics.screenShake);
  }

  function applyBudgets(prevShadows: boolean | null): void {
    renderer.setPixelRatio(budgets.pixelRatio);
    renderer.shadowMap.enabled = budgets.shadows;
    env.setQuality(budgets.shadows, budgets.shadowMapSize, budgets.cloudFraction);
    effects.setQuality(budgets.maxParticles, budgets.effectScale);
    if (prevShadows !== null && prevShadows !== budgets.shadows) {
      // Shadow on/off changes shader variants: recompile materials once (rare, user-initiated).
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(m)) for (const x of m) x.needsUpdate = true;
        else if (m) m.needsUpdate = true;
      });
    }
    resize();
  }
  applyBudgets(null);

  function setGraphics(o: GraphicsOptions): void {
    const next = resolveGraphics(graphics, o);
    if (!next.screenShake) effects.trauma = 0;
    const qualityChanged = next.quality !== graphics.quality;
    graphics = next;
    if (!qualityChanged) return;
    const prevShadows = budgets.shadows;
    budgets = resolveBudgets(graphics.quality, base, globalThis.devicePixelRatio || 1);
    applyBudgets(prevShadows);
  }

  function onEvent(e: GameEvent): void {
    switch (e.kind) {
      case "explosion": {
        const [x, y, z] = e.pos;
        effects.explosion(x, y, z, e.radius);
        addTrauma(0.7, tmp.set(x, y, z));
        break;
      }
      case "punchHit": {
        const p = characters.positionOf(e.victimId, tmp);
        if (p) effects.impact(p.x, p.y, p.z);
        if (e.victimId === localId || e.attackerId === localId) addTrauma(0.25);
        break;
      }
      case "knockout": {
        const p = characters.positionOf(e.victimId, tmp);
        if (p) effects.feathers(p.x, p.y, p.z);
        if (e.victimId === localId) addTrauma(0.4);
        break;
      }
      case "hazardWarning":
        hazards.warn(e.id, e.pos, e.radius, e.impactAt, Date.now() + clockOffset);
        break;
      case "hazardImpact":
        hazards.impact(e.id, e.pos, e.radius);
        addTrauma(0.9, tmp.set(e.pos[0], e.pos[1], e.pos[2]));
        break;
      case "thrown":
        if (e.blockType !== undefined) projectiles.throwBlock(e.projectileId, e.blockType, e.pos, e.vel);
        else if (e.targetId) projectiles.throwPlayer(e.targetId);
        break;
      case "projectileEnd":
        projectiles.end(e.projectileId, e.pos);
        break;
      case "announce":
        break; // UI's job
    }
  }

  function frame(dtMsRaw: number): void {
    const dtMs = Math.max(0, Math.min(100, Number.isFinite(dtMsRaw) ? dtMsRaw : 0));
    time += dtMs;
    if (world.islandId !== islandId) reloadWorld();

    // Block changes → break puffs (the tracker knows what each block was before it became Air).
    let puffs = 0;
    const changes = tracker.drainChanges();
    for (const c of changes) {
      if (c.type === BlockType.Air && c.prevType !== BlockType.Air && puffs < budgets.maxPuffsPerFrame) {
        effects.breakPuff(c.x, c.y, c.z, c.prevType);
        puffs++;
      }
    }
    // Air → solid (R-8): placement pop. Never on the first build after a reload (tracker.reset drops changes too).
    if (!firstBuild && changes.length > 0) {
      const n = detectPlacements(changes, placed, budgets.maxPopsPerFrame);
      for (let i = 0; i < n; i++) {
        const c = placed[i]!;
        effects.placePop(c.x, c.y, c.z, c.type);
      }
      placed.length = 0;
    }
    chunks.update(firstBuild ? Infinity : budgets.maxRemeshPerFrame);
    firstBuild = false;
    effects.updateCrumbling(tracker.crumbling);

    // Players.
    const drawn = interp.sample(time, localId);
    if (localOverride && localId) {
      const i = drawn.findIndex((p) => p.state.id === localId);
      const entry = { state: localOverride, pos: [...localOverride.pos] as Vec3, yaw: localOverride.yaw };
      if (i >= 0) drawn[i] = entry;
      else drawn.push(entry);
    }
    characters.update(drawn, localId, dtMs);
    flagsLayer.update(dtMs);

    // Camera follow.
    const me = localId ? drawn.find((p) => p.state.id === localId) : undefined;
    const f: Vec3 = me && me.state.status === "alive" ? [me.pos[0], me.pos[1] + camOpts.targetHeight, me.pos[2]] : (focusOverride ?? autoFocus);
    if (!targetInit) {
      target.set(f[0], f[1], f[2]);
      targetInit = true;
    } else {
      target.lerp(tmp.set(f[0], f[1], f[2]), smoothFactor(camOpts.followRate, dtMs));
    }
    const off = followOffset(yaw, pitch, camOpts);
    camera.position.set(target.x + off[0], target.y + off[1], target.z + off[2]);
    camera.lookAt(target);
    if (effects.trauma > 0 && graphics.screenShake) {
      shakeSeed.t += dtMs;
      const s = effects.trauma * effects.trauma * 0.35;
      const t = shakeSeed.t * 0.05;
      camera.position.x += Math.sin(t * 3.1) * s;
      camera.position.y += Math.sin(t * 4.7 + 1) * s;
      camera.position.z += Math.cos(t * 3.7 + 2) * s;
      effects.trauma = Math.max(0, effects.trauma - dtMs / 700);
    }

    projectiles.update(dtMs);
    hazards.update(dtMs, Date.now() + clockOffset);
    modeLayer.update(dtMs, target);
    effects.update(dtMs);
    env.update(dtMs, camera, target);
    renderer.render(scene, camera);
  }

  return {
    canvas,
    setPlayers(players, id) {
      localId = id;
      if (players === lastPlayers) return;
      lastPlayers = players;
      interp.push(players, time);
    },
    setLocalPlayer(state) {
      localOverride = state;
    },
    onEvent,
    setLook(y, p) {
      if (Number.isFinite(y)) yaw = y;
      if (Number.isFinite(p)) pitch = p;
    },
    setFocus(pos) {
      focusOverride = pos ? [pos[0], pos[1], pos[2]] : null;
    },
    reloadWorld,
    setModeVisuals(v) {
      modeLayer.set(v);
      flagsLayer.set(v);
      teams = v?.teams;
    },
    setServerClockOffset(ms) {
      if (Number.isFinite(ms)) clockOffset = ms;
    },
    setGraphics,
    getGraphics() {
      return { quality: graphics.quality, screenShake: graphics.screenShake };
    },
    frame,
    resize,
    stats() {
      return {
        chunks: chunks.chunkCount,
        lastRemeshMs: chunks.lastRemeshMs,
        dirtyChunks: tracker.dirty.size,
        crumbling: tracker.crumbling.size,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        theme,
        projectiles: projectiles.flyingCount,
        hazards: hazards.activeCount,
      };
    },
    dispose() {
      ro?.disconnect();
      tracker.dispose();
      chunks.dispose();
      effects.dispose();
      characters.dispose();
      modeLayer.dispose();
      flagsLayer.dispose();
      hazards.dispose();
      projectiles.dispose();
      env.dispose();
      atlas.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}

/** Centre-top of the occupied chunk bounds (a reasonable default camera target). */
function computeAutoFocus(world: IWorld): Vec3 {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity, maxY = -Infinity;
  for (const k of world.chunkKeys()) {
    const [cx, cy, cz] = parseChunkKey(k);
    minX = Math.min(minX, cx); maxX = Math.max(maxX, cx + 1);
    minZ = Math.min(minZ, cz); maxZ = Math.max(maxZ, cz + 1);
    maxY = Math.max(maxY, cy);
  }
  if (minX === Infinity) return [0, 4, 0];
  // Find the highest solid block in the middle column for a nicer height.
  const x = Math.floor(((minX + maxX) / 2) * CHUNK_SIZE), z = Math.floor(((minZ + maxZ) / 2) * CHUNK_SIZE);
  let y = (maxY + 1) * CHUNK_SIZE;
  const floor = (maxY - 4) * CHUNK_SIZE;
  while (y > floor && !world.isSolid(x, y, z)) y--;
  if (y <= floor) y = maxY * CHUNK_SIZE;
  return [x + 0.5, Math.max(y + 1, 0) + DEFAULT_FOLLOW.targetHeight, z + 0.5];
}
