/**
 * Phase 4 modes with the real @cb/gameplay Sim, ticked in the server's order:
 * sim.step → fell events → mode tick → world.tick → explosions push players.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { TICK_MS, emptyInput, type GameMode, type InputFrame } from "@cb/shared";
import { createSim, initPhysics, type Sim } from "@cb/gameplay";
import { CAKE_TOP_FEET_Y, DIG_GOAL } from "./islands/layerCake.js";
import { HILL_PEAK } from "./islands/hill.js";
import { EMBER_CENTER } from "./islands/emberFlats.js";
import { createDigDown } from "./modes/digDown.js";
import { createKingOfTheHill } from "./modes/kingOfTheHill.js";
import { createMeteorShower } from "./modes/meteorShower.js";
import { FakeModeContext } from "./testing.js";

beforeAll(() => initPhysics());

class SimModeContext extends FakeModeContext {
  sim!: Sim;
  override teleport(playerId: string, pos: [number, number, number]): void {
    this.sim.teleport(playerId, pos);
    this.teleports.push({ id: playerId, pos });
  }
  override eliminate(playerId: string): void {
    super.eliminate(playerId);
    if (this.sim.hasPlayer(playerId)) this.sim.getState(playerId).status = "ghost";
  }
}

function harness(mode: GameMode, powers = false) {
  const ctx = new SimModeContext(mode.island(), 1, { powers });
  const sim = createSim(ctx.world);
  ctx.sim = sim;
  const blasts: number[] = [];
  if (powers) {
    // What the server's blast does: the sim's explosion knockback without block damage.
    ctx.blast = (pos, radius, opts) => {
      blasts.push(ctx.elapsed);
      sim.applyExplosion({ pos, radius, cause: opts?.byId ? { kind: "explosion", sourcePlayerId: opts.byId } : { kind: "mode" } });
    };
  }
  const add = (id: string, pos: [number, number, number]) => {
    ctx.players.set(id, sim.addPlayer(id, pos));
    sim.applyInput(id, emptyInput());
  };
  const explosions: number[] = [];
  /** One server tick. Returns true when the mode is finished. */
  const step = (): boolean => {
    for (const ev of sim.step(TICK_MS)) if (ev.kind === "fell") ctx.fall(mode, ev.playerId, ev.byId);
    ctx.elapsed += TICK_MS;
    ctx.now += TICK_MS;
    mode.onTick(ctx, TICK_MS);
    ctx.world.tick(TICK_MS);
    for (const ex of ctx.world.drainExplosions()) {
      explosions.push(ctx.elapsed);
      sim.applyExplosion(ex);
    }
    return mode.isFinished(ctx);
  };
  return { ctx, sim, add, step, explosions, blasts };
}

/** A digging bot: jump when grounded, ground-pound on the way down, drift back over (x, z). */
function digger(sim: Sim, id: string, x: number, z: number) {
  let seq = 0;
  let prevJump = false;
  let prevPunch = false;
  return () => {
    const s = sim.getState(id);
    const f: InputFrame = emptyInput(++seq);
    const dx = x - s.pos[0], dz = z - s.pos[2];
    const d = Math.hypot(dx, dz);
    if (d > 0.15) f.move = [dx / Math.max(d, 1), dz / Math.max(d, 1)];
    f.jump = s.grounded && !prevJump;
    f.punch = !s.grounded && s.vel[1] < 0 && !prevPunch;
    prevJump = f.jump;
    prevPunch = f.punch;
    sim.applyInput(id, f);
  };
}

describe("M-5 Dig Down with the gameplay Sim", () => {
  it("a lone ground-pounder digs through 12 layers and falling out inside the goal finishes (no assist)", () => {
    const mode = createDigDown({ assistEveryMs: 0 });
    const h = harness(mode);
    const [gx, , gz] = DIG_GOAL.center;
    h.add("digger", [gx + 0.5, CAKE_TOP_FEET_Y, gz + 0.5]);
    h.add("idle", mode.island().spawns[0]!);
    mode.setup(h.ctx);
    const bot = digger(h.sim, "digger", gx + 0.5, gz + 0.5);
    let finishedAt = -1;
    let maxDepth = 0;
    for (let i = 0; i < 90_000 / TICK_MS; i++) {
      bot();
      const done = h.step();
      maxDepth = Math.max(maxDepth, mode.depthOf(h.ctx, "digger"));
      if (done) {
        finishedAt = h.ctx.elapsed;
        break;
      }
    }
    expect(maxDepth).toBe(12);
    expect(finishedAt).toBeGreaterThan(5_000);
    // Measured ~14 s (about 1.2 s per layer): an unbothered digger is fast enough on its own,
    // so the mode's assist is only a late-round fallback for crowded rounds.
    expect(finishedAt).toBeLessThan(30_000);
    expect([...mode.finished]).toEqual(["digger"]);
    expect(h.sim.getState("digger").status).toBe("ghost");
    expect(mode.getPlacements(h.ctx)).toEqual(["digger", "idle"]);
  });

  it("walking off the side respawns you on top, alive", () => {
    const mode = createDigDown();
    const h = harness(mode);
    h.add("walker", [22.5, CAKE_TOP_FEET_Y, 12.5]);
    mode.setup(h.ctx);
    let seq = 0;
    let fell = false;
    for (let i = 0; i < 6_000 / TICK_MS; i++) {
      const s = h.sim.getState("walker");
      if (!fell && s.pos[1] < -5) fell = true;
      h.sim.applyInput("walker", { ...emptyInput(++seq), move: fell ? [0, 0] : [1, 0] });
      h.step();
      if (fell && h.ctx.teleports.length > 0) break;
    }
    expect(h.ctx.teleports).toHaveLength(1);
    expect(mode.finishedCount).toBe(0);
    for (let i = 0; i < 30; i++) h.step();
    const s = h.sim.getState("walker");
    expect(s.status).toBe("alive");
    expect(s.grounded).toBe(true);
    expect(s.pos[1]).toBeCloseTo(CAKE_TOP_FEET_Y, 0);
  });
});

describe("M-3 King of the Hill with the gameplay Sim", () => {
  it("a player standing on the summit scores; one on a lower terrace does not", () => {
    const mode = createKingOfTheHill();
    const h = harness(mode);
    h.add("king", [HILL_PEAK[0] + 0.5, HILL_PEAK[1], HILL_PEAK[2] + 0.5]);
    h.add("low", mode.island().spawns[0]!);
    mode.setup(h.ctx);
    for (let i = 0; i < 3_000 / TICK_MS; i++) h.step();
    expect(h.sim.getState("king").grounded).toBe(true);
    expect(mode.hillSeconds("king")).toBeGreaterThanOrEqual(2);
    expect(mode.hillSeconds("low")).toBe(0);
    expect(mode.ownerId).toBe("king");
  });
});

describe("M-4 Meteor Shower with the gameplay Sim", () => {
  it.each([
    ["the TNT core (no blast power)", false],
    ["ctx.blast (M-7)", true],
  ])("a meteor blasts a nearby player back and the crater drops the one under it: %s", (_label, powers) => {
    const mode = createMeteorShower({ targetPlayerChance: 1, firstMeteorMs: 300 });
    const h = harness(mode, powers);
    const [cx, cz] = EMBER_CENTER;
    h.add("target", [cx + 0.5, 4, cz + 0.5]);
    mode.setup(h.ctx);
    // Let the first warning go out (aimed at the only player), then a bystander arrives next to it.
    while (!h.ctx.events.some((e) => e.kind === "hazardWarning")) h.step();
    h.add("near", [cx + 0.5 + 3.2, 4, cz + 0.5]);
    while (!h.ctx.events.some((e) => e.kind === "hazardImpact")) h.step();
    const x0 = h.sim.getState("near").pos[0];
    for (let i = 0; i < 1_000 / TICK_MS; i++) h.step();
    expect(h.explosions).toHaveLength(powers ? 0 : 1);
    expect(h.blasts).toHaveLength(powers ? 1 : 0);
    expect(h.sim.getState("near").pos[0] - x0).toBeGreaterThan(1); // pushed away from the impact
    expect(h.sim.getState("near").knockback).toBeGreaterThan(0);
    for (let i = 0; i < 3_000 / TICK_MS && h.ctx.eliminated.length === 0; i++) h.step();
    expect(h.ctx.eliminated).toContain("target");
  });
});
