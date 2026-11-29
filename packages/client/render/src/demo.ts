/**
 * Render demo for client-app: the sample island crumbling under fakeBlockDeltaStream,
 * fakeSnapshots brawlers running around, plus a "showcase" brawler on the bedrock pillar cycling
 * through every AnimState (and the ghost cube). Slow orbiting camera; no input needed.
 *
 * Phase 4 (R-5…R-7) on top, all from mock data:
 * - the island theme cycles grass → ice → candy → lava → junkyard (world reload each time);
 * - mode visuals cycle ring (shrinking) → zone (owner switching, then contested) → goal portal → rising lava;
 * - meteors fall continuously (hazardWarning, then hazardImpact at impactAt, digging a small crater);
 * - the showcase brawler throws blocks (thrown/projectileEnd) and now and then a bot (thrown player trail).
 *
 * Phase 4 batch 2 (R-8):
 * - a "ctf" scenario: two teams (rings + belts), both flags with home pillars; one flag rides on a bot's back
 *   (beam + gem above it), then swaps so the other team's flag is carried;
 * - bot p1 always holds lit TNT (fuse sparks, glow, spark stream);
 * - blocks keep getting placed on the island surface (placement pop).
 *
 * R-9:
 * - a row of showcase brawlers, one per accessory (none, cap, crown, visor, horns, halo), whose palette colours
 *   cycle through SKIN_COLORS (skin "<i>:<accessory>" changing live); the old "showcase" brawler keeps a
 *   legacy free-form skin (hash fallback colour, no accessory);
 * - keys: 1 / 2 / 3 = low / medium / high quality, S = toggle screen shake (renderer.setGraphics).
 *
 *   import { runRenderDemo } from "@cb/render";
 *   const demo = runRenderDemo(document.getElementById("app")!);
 *   // later: demo.dispose();
 */
import {
  ACCESSORIES, BlockType, CrackStage, PHYSICS, SKIN_COLORS, SNAPSHOT_RATE, TICK_MS, formatSkin,
  type AnimState, type BlockDelta, type ModeVisuals, type PlayerState, type ServerMsgOf, type Vec3,
} from "@cb/shared";
import { fakeBlockDeltaStream, fakeSnapshots, makeSampleIsland } from "@cb/shared/mocks";
import { createWorld } from "@cb/world";
import { arcPosition } from "./modefx.js";
import { ISLAND_THEMES } from "./palette.js";
import { createRenderer, type GameRenderer } from "./scene/renderer.js";

export interface RenderDemo {
  renderer: GameRenderer;
  dispose(): void;
}

const SHOWCASE: AnimState[] = ["idle", "run", "jump", "doubleJump", "fall", "punch", "grab", "carry", "throw", "pound", "dive", "stunned", "ghost"];
const SHOWCASE_MS = 1600;
/** Each island theme shows for this long (the world reloads, so it never ends up as an empty sky). */
const THEME_MS = 16_000;
/** Each mode-visual scenario shows for this long. */
const SCENE_MS = 8_000;
const SCENES = ["ring", "zone", "goal", "lava", "ctf"] as const;
const METEOR_EVERY_MS = 1700;
const METEOR_LEAD_MS = 2200;
const THROW_EVERY_MS = 650;
const PLACE_EVERY_MS = 280;
const TEAM_COLORS = [0xff4d4d, 0x3d8bff];
/** Accessory row: colours step through the palette this often. */
const COLOR_STEP_MS = 1200;

interface PendingImpact { id: number; pos: Vec3; radius: number; at: number }
interface Flight { id: number; pos: Vec3; vel: Vec3; t: number }

export function runRenderDemo(parent: HTMLElement): RenderDemo {
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:relative;width:100%;height:100%;min-height:240px;overflow:hidden;";
  parent.appendChild(wrap);
  const hud = document.createElement("div");
  hud.style.cssText =
    "position:absolute;left:8px;top:8px;padding:4px 8px;border-radius:6px;background:rgba(10,20,40,.45);" +
    "color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none;white-space:pre;";

  const baseIsland = makeSampleIsland();
  let themeIdx = 0;
  const islandFor = (i: number) => ({ ...baseIsland, theme: ISLAND_THEMES[i % ISLAND_THEMES.length]! });
  let island = islandFor(themeIdx);
  const world = createWorld(island);
  const renderer = createRenderer(wrap, world, { camera: { distance: 26, followRate: 3 } });
  renderer.setServerClockOffset(0); // the demo's "server" is Date.now()
  wrap.appendChild(hud);
  const center = baseIsland.markers?.center ?? [12, 6, 12];
  const surfaceY = center[1];
  renderer.setFocus([center[0], center[1] - 1, center[2]]);

  let seed = 7;
  let rng = 12345;
  const rand = () => {
    rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5;
    return (rng >>> 0) / 0x100000000;
  };
  let deltas = fakeBlockDeltaStream(island, seed);
  const snaps = fakeSnapshots(4, [center[0], center[1], center[2]]);
  let latest: PlayerState[] = [];
  let tickAcc = 0, snapAcc = 0, sinceTheme = 0, showcaseT = 0, hudAcc = 0, sceneT = 0;
  let meteorAcc = 0, throwAcc = 0, nextId = 1, throws = 0, placeAcc = 0;
  const impacts: PendingImpact[] = [];
  const flights: Flight[] = [];
  const arc: [number, number, number] = [0, 0, 0];
  let yaw = 0.6;
  let last = performance.now();
  let raf = 0;
  let lastShowcase: AnimState | null = null;
  let sceneName: (typeof SCENES)[number] = "ring";

  const showcase = (): PlayerState => {
    const anim = SHOWCASE[Math.floor(showcaseT / SHOWCASE_MS) % SHOWCASE.length]!;
    const holding: PlayerState["holding"] = anim === "carry" || anim === "throw" ? { kind: "block", blockType: BlockType.TNT } : { kind: "none" };
    return {
      id: "showcase", name: `showcase: ${anim}`,
      pos: [12.5, 6, 12.5], vel: anim === "run" ? [4, 0, 0] : [0, 0, 0],
      yaw: yaw + Math.PI * 0.15, status: anim === "ghost" ? "ghost" : "alive",
      knockback: 0, holding, anim, grounded: true, skin: "showcase",
    };
  };

  /** One brawler per accessory in a row south of the centre, colours cycling through the palette (R-9). */
  const accessoryRow = (): PlayerState[] => {
    const step = Math.floor(showcaseT / COLOR_STEP_MS);
    return ACCESSORIES.map((acc, i) => {
      const x = center[0] - 5 + i * 2 + 0.5, z = center[2] + 7.5;
      const ci = (step + i * 2) % SKIN_COLORS.length;
      return {
        id: `acc-${acc}`, name: acc, pos: [x, groundY(x, z), z], vel: [0, 0, 0],
        yaw: yaw + Math.PI, status: "alive", knockback: 0, holding: { kind: "none" },
        anim: i % 3 === 1 ? "run" : "idle", grounded: true, skin: formatSkin(ci, acc),
      };
    });
  };

  // Graphics keys (R-9): 1/2/3 quality, S screen shake.
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "1") renderer.setGraphics({ quality: "low" });
    else if (e.key === "2") renderer.setGraphics({ quality: "medium" });
    else if (e.key === "3") renderer.setGraphics({ quality: "high" });
    else if (e.key === "s" || e.key === "S") renderer.setGraphics({ screenShake: !renderer.getGraphics().screenShake });
  };
  globalThis.addEventListener?.("keydown", onKey);

  /** Feet height on top of the column at (x, z) (first solid block from above), or surfaceY. */
  const groundY = (x: number, z: number): number => {
    for (let y = surfaceY + 8; y > surfaceY - 12; y--) if (world.isSolid(Math.floor(x), y, Math.floor(z))) return y + 1;
    return surfaceY;
  };

  /** Mock ModeVisuals for the current scenario at time `t` (ms into it). */
  const visualsFor = (name: (typeof SCENES)[number], t: number): ModeVisuals => {
    const k = t / SCENE_MS;
    const c: [number, number, number] = [center[0], surfaceY, center[2]];
    switch (name) {
      case "ring":
        return { ring: { center: c, radius: 15 - 9 * k } };
      case "zone": {
        const phase = Math.floor(t / 1600) % 5; // free → p0 → p1 → contested → p2
        const owners = [undefined, "p0", "p1", "p1", "p2"] as const;
        const zone: NonNullable<ModeVisuals["zone"]> = { center: [center[0] - 4, surfaceY, center[2] + 3], radius: 3 };
        const owner = owners[phase];
        if (owner) zone.ownerId = owner;
        if (phase === 3) zone.contested = true;
        return { zone };
      }
      case "goal":
        return { goal: { center: [center[0], surfaceY - 12, center[2]], radius: 2.5 } };
      case "lava":
        return { hazardLevel: { y: -14 + 13 * k, kind: "lava" } };
      case "ctf": {
        const hx0 = center[0] - 6, hz0 = center[2] - 6, hx1 = center[0] + 6, hz1 = center[2] + 6;
        const home0: [number, number, number] = [hx0, groundY(hx0, hz0), hz0];
        const home1: [number, number, number] = [hx1, groundY(hx1, hz1), hz1];
        const firstHalf = k < 0.5;
        // Red's flag is carried by blue bot p2 first; then red bot p0 steals blue's flag.
        const red: NonNullable<ModeVisuals["flags"]>[number] = { team: 0, pos: home0, home: home0 };
        const blue: NonNullable<ModeVisuals["flags"]>[number] = { team: 1, pos: home1, home: home1 };
        if (firstHalf) red.carrierId = "p2";
        else blue.carrierId = "p0";
        return {
          teams: { byPlayer: { p0: 0, p1: 0, showcase: 0, p2: 1, p3: 1 }, colors: TEAM_COLORS, names: ["Red", "Blue"] },
          flags: [red, blue],
        };
      }
    }
  };

  const reload = () => {
    island = islandFor(++themeIdx);
    world.loadIsland(island);
    renderer.reloadWorld(island.theme);
    deltas = fakeBlockDeltaStream(island, ++seed);
  };

  const crater = (pos: Vec3, radius: number) => {
    const out: BlockDelta[] = [];
    const r = Math.ceil(radius);
    for (let y = -r; y <= 1; y++) for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) {
      if (x * x + y * y + z * z > radius * radius) continue;
      const bx = Math.floor(pos[0]) + x, by = Math.floor(pos[1]) - 1 + y, bz = Math.floor(pos[2]) + z;
      const t = world.getBlock(bx, by, bz);
      if (t !== BlockType.Air && t !== BlockType.Bedrock) out.push([bx, by, bz, BlockType.Air, CrackStage.Solid]);
    }
    world.applyDeltas(out);
  };

  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(100, now - last);
    last = now;
    sinceTheme += dt;
    showcaseT += dt;
    sceneT += dt;

    if (sinceTheme > THEME_MS) {
      sinceTheme = 0;
      reload();
    }

    // Mode visuals scenario (a real client passes modeHud.data.visuals, ~10 Hz is plenty).
    if (sceneT > SCENE_MS * SCENES.length) sceneT = 0;
    sceneName = SCENES[Math.floor(sceneT / SCENE_MS)] ?? "ring";
    renderer.setModeVisuals(visualsFor(sceneName, sceneT % SCENE_MS));

    // Meteors: warning now, impact at impactAt.
    const serverNow = Date.now();
    meteorAcc += dt;
    if (meteorAcc >= METEOR_EVERY_MS) {
      meteorAcc = 0;
      const a = rand() * Math.PI * 2, d = rand() * 9;
      const pos: Vec3 = [center[0] + Math.cos(a) * d, surfaceY, center[2] + Math.sin(a) * d];
      const id = nextId++;
      const radius = 1.5 + rand() * 1.5;
      renderer.onEvent({ kind: "hazardWarning", id, hazard: "meteor", pos, radius, impactAt: serverNow + METEOR_LEAD_MS });
      impacts.push({ id, pos, radius, at: serverNow + METEOR_LEAD_MS });
    }
    for (let i = impacts.length - 1; i >= 0; i--) {
      const m = impacts[i]!;
      if (serverNow < m.at) continue;
      renderer.onEvent({ kind: "hazardImpact", id: m.id, hazard: "meteor", pos: m.pos, radius: m.radius });
      crater(m.pos, Math.min(2, m.radius));
      impacts.splice(i, 1);
    }

    // Thrown blocks from the showcase pillar (projectileEnd when the arc comes back down to the surface);
    // every 4th throw is a bot instead (thrown player = trail only).
    throwAcc += dt;
    if (throwAcc >= THROW_EVERY_MS) {
      throwAcc = 0;
      throws++;
      const a = rand() * Math.PI * 2, sp = 6 + rand() * 6;
      const pos: Vec3 = [12.5, 7.6, 12.5];
      const vel: Vec3 = [Math.cos(a) * sp, 7 + rand() * 5, Math.sin(a) * sp];
      if (throws % 4 === 0) {
        renderer.onEvent({ kind: "thrown", playerId: "showcase", targetId: `p${(throws / 4) % 4}`, pos, vel });
      } else {
        const id = nextId++;
        const types = [BlockType.Dirt, BlockType.Stone, BlockType.Glass, BlockType.TNT];
        renderer.onEvent({ kind: "thrown", playerId: "showcase", projectileId: id, blockType: types[throws % types.length]!, pos, vel });
        flights.push({ id, pos, vel, t: 0 });
      }
    }
    for (let i = flights.length - 1; i >= 0; i--) {
      const f = flights[i]!;
      f.t += dt / 1000;
      arcPosition(arc, f.pos, f.vel, f.t, PHYSICS.gravity);
      const descending = f.vel[1] + PHYSICS.gravity * f.t < 0;
      const over = world.isSolid(Math.floor(arc[0]), Math.floor(arc[1]), Math.floor(arc[2]));
      if ((descending && over) || f.t > 2.5) {
        if (f.t <= 2.5) renderer.onEvent({ kind: "projectileEnd", projectileId: f.id, pos: [arc[0], arc[1], arc[2]] });
        flights.splice(i, 1);
      }
    }

    // Blocks placed on the surface near the centre (placement pop), as a builder mode would.
    placeAcc += dt;
    if (placeAcc >= PLACE_EVERY_MS) {
      placeAcc = 0;
      const a = rand() * Math.PI * 2, d = 2 + rand() * 7;
      const x = Math.floor(center[0] + Math.cos(a) * d), z = Math.floor(center[2] + Math.sin(a) * d);
      const y = groundY(x + 0.5, z + 0.5);
      if (y < surfaceY + 3 && world.getBlock(x, y, z) === BlockType.Air) {
        const types = [BlockType.Dirt, BlockType.Stone, BlockType.Glass];
        world.applyDeltas([[x, y, z, types[Math.floor(rand() * types.length)]!, CrackStage.Solid]]);
      }
    }

    // Server ticks at 30 Hz: block deltas + simulated player motion.
    tickAcc += dt;
    while (tickAcc >= TICK_MS) {
      tickAcc -= TICK_MS;
      const msg: ServerMsgOf<"blockDelta"> = deltas.next().value;
      // The fake stream has no server events, so fake the explosion event a real server would send for TNT.
      const blasts = msg.changes.filter(([x, y, z, t]) => t === BlockType.Air && world.getBlock(x, y, z) === BlockType.TNT);
      world.applyDeltas(msg.changes);
      for (const [x, y, z] of blasts) renderer.onEvent({ kind: "explosion", pos: [x + 0.5, y + 0.5, z + 0.5], radius: 2 });
      const snap: ServerMsgOf<"snapshot"> = snaps.next().value;
      latest = snap.players.map((p) => ({
        ...p,
        // fakeSnapshots' yaw doesn't follow the PlayerState convention (0 = -Z); derive facing from velocity.
        yaw: Math.atan2(-p.vel[0], -p.vel[2]),
        // Hot potato: p1 always carries lit TNT (R-8 sparks).
        holding: p.id === "p1" ? { kind: "block", blockType: BlockType.TNT } : p.holding,
      }));
    }
    // Snapshots go out at 20 Hz.
    snapAcc += dt;
    if (snapAcc >= 1000 / SNAPSHOT_RATE) {
      snapAcc %= 1000 / SNAPSHOT_RATE;
      const sc = showcase();
      if (sc.anim !== lastShowcase) {
        lastShowcase = sc.anim;
        if (sc.anim === "punch") renderer.onEvent({ kind: "punchHit", attackerId: "showcase", victimId: "showcase" });
      }
      renderer.setPlayers([...latest, sc, ...accessoryRow()], null);
    }

    yaw += dt * 0.00012;
    renderer.setLook(yaw, -0.45);
    renderer.frame(dt);

    hudAcc += dt;
    if (hudAcc > 250) {
      hudAcc = 0;
      const s = renderer.stats();
      const g = renderer.getGraphics();
      hud.textContent =
        `render demo  theme ${s.theme}  mode visual ${sceneName}\n` +
        `chunks ${s.chunks}  crumbling ${s.crumbling}  thrown ${s.projectiles}  meteors ${s.hazards}\n` +
        `last remesh ${s.lastRemeshMs.toFixed(2)} ms  draw calls ${s.drawCalls}
` +
        `quality ${g.quality} [1/2/3]  shake ${g.screenShake ? "on" : "off"} [S]`;
    }
  };
  raf = requestAnimationFrame(loop);

  return {
    renderer,
    dispose() {
      cancelAnimationFrame(raf);
      globalThis.removeEventListener?.("keydown", onKey);
      renderer.dispose();
      wrap.remove();
    },
  };
}
