/**
 * Render demo for client-app: the sample island crumbling under fakeBlockDeltaStream,
 * fakeSnapshots brawlers running around, plus a "showcase" brawler on the bedrock pillar cycling
 * through every AnimState (and the ghost cube). Slow orbiting camera; no input needed.
 *
 *   import { runRenderDemo } from "@cb/render";
 *   const demo = runRenderDemo(document.getElementById("app")!);
 *   // later: demo.dispose();
 */
import { BlockType, SNAPSHOT_RATE, TICK_MS, type AnimState, type PlayerState, type ServerMsgOf } from "@cb/shared";
import { fakeBlockDeltaStream, fakeSnapshots, makeSampleIsland } from "@cb/shared/mocks";
import { createWorld } from "@cb/world";
import { createRenderer, type GameRenderer } from "./scene/renderer.js";

export interface RenderDemo {
  renderer: GameRenderer;
  dispose(): void;
}

const SHOWCASE: AnimState[] = ["idle", "run", "jump", "doubleJump", "fall", "punch", "grab", "carry", "throw", "pound", "dive", "stunned", "ghost"];
const SHOWCASE_MS = 1600;
/** Reload the island after this long so the demo never ends up as an empty sky. */
const RESET_MS = 100_000;

export function runRenderDemo(parent: HTMLElement): RenderDemo {
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:relative;width:100%;height:100%;min-height:240px;overflow:hidden;";
  parent.appendChild(wrap);
  const hud = document.createElement("div");
  hud.style.cssText =
    "position:absolute;left:8px;top:8px;padding:4px 8px;border-radius:6px;background:rgba(10,20,40,.45);" +
    "color:#fff;font:12px/1.4 system-ui,sans-serif;pointer-events:none;white-space:pre;";

  const island = makeSampleIsland();
  const world = createWorld(island);
  const renderer = createRenderer(wrap, world, { camera: { distance: 26, followRate: 3 } });
  wrap.appendChild(hud);
  const center = island.markers?.center ?? [12, 6, 12];
  renderer.setFocus([center[0], center[1] - 1, center[2]]);

  let seed = 7;
  let deltas = fakeBlockDeltaStream(island, seed);
  const snaps = fakeSnapshots(4, [center[0], center[1], center[2]]);
  let latest: PlayerState[] = [];
  let tickAcc = 0, snapAcc = 0, sinceReset = 0, showcaseT = 0, hudAcc = 0;
  let yaw = 0.6;
  let last = performance.now();
  let raf = 0;
  let lastShowcase: AnimState | null = null;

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

  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(100, now - last);
    last = now;
    sinceReset += dt;
    showcaseT += dt;

    if (sinceReset > RESET_MS) {
      sinceReset = 0;
      world.loadIsland(island);
      renderer.reloadWorld();
      deltas = fakeBlockDeltaStream(island, ++seed);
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
      renderer.setPlayers([...latest, sc], null);
    }

    yaw += dt * 0.00012;
    renderer.setLook(yaw, -0.45);
    renderer.frame(dt);

    hudAcc += dt;
    if (hudAcc > 250) {
      hudAcc = 0;
      const s = renderer.stats();
      hud.textContent = `render demo\nchunks ${s.chunks}  crumbling ${s.crumbling}\nlast remesh ${s.lastRemeshMs.toFixed(2)} ms\ndraw calls ${s.drawCalls}`;
    }
  };
  raf = requestAnimationFrame(loop);

  return {
    renderer,
    dispose() {
      cancelAnimationFrame(raf);
      renderer.dispose();
      wrap.remove();
    },
  };
}
