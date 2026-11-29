/**
 * Last Block Standing with the real @cb/gameplay Sim: the ring crumbles the ground under a
 * player standing near the edge, they fall, the sim reports "fell", and the mode eliminates them.
 * Tick order matches what the server does: sim.step → fell events → mode tick → world.tick.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { FALL_Y, TICK_MS, emptyInput } from "@cb/shared";
import { createSim, initPhysics, type Sim } from "@cb/gameplay";
import { createLastBlockStanding } from "./modes/lastBlockStanding.js";
import { FakeModeContext } from "./testing.js";

beforeAll(() => initPhysics());

class SimModeContext extends FakeModeContext {
  sim!: Sim;
  override teleport(playerId: string, pos: [number, number, number]): void {
    this.sim.teleport(playerId, pos);
    this.teleports.push({ id: playerId, pos });
  }
}

describe("M-2 Last Block Standing with the gameplay Sim", () => {
  it("a player standing near the edge falls when the ring arrives; the one on bedrock wins", () => {
    const mode = createLastBlockStanding({ durationMs: 30_000, ringDelayMs: 1_000, ringEndMs: 20_000 });
    const ctx = new SimModeContext(mode.island());
    const sim = createSim(ctx.world);
    ctx.sim = sim;
    // Edge: above block (12, 5, 21), 9.5 blocks from the centre. Centre: on the bedrock pillar.
    ctx.players.set("edge", sim.addPlayer("edge", [12.5, 6.2, 21.5]));
    ctx.players.set("core", sim.addPlayer("core", [12.5, 6.2, 12.5]));
    sim.applyInput("edge", emptyInput());
    sim.applyInput("core", emptyInput());
    mode.setup(ctx);

    let fellAt = -1;
    let groundGoneAt = -1;
    let finished = false;
    for (let i = 0; i < 30_000 / TICK_MS && !finished; i++) {
      for (const ev of sim.step(TICK_MS)) {
        if (ev.kind === "fell") {
          if (ev.playerId === "edge" && fellAt < 0) fellAt = ctx.elapsed;
          ctx.fall(mode, ev.playerId, ev.byId);
        }
      }
      ctx.elapsed += TICK_MS;
      ctx.now += TICK_MS;
      mode.onTick(ctx, TICK_MS);
      ctx.world.tick(TICK_MS);
      if (groundGoneAt < 0 && !ctx.world.isSolid(12, 5, 21)) groundGoneAt = ctx.elapsed;
      if (i === 15) expect(sim.getState("edge").grounded).toBe(true); // stood on solid ground first
      finished = mode.isFinished(ctx);
    }

    // The ring reaches radius 9.5 at about 1 s + (1 - 9.5/R0) * 19 s, then CRUMBLE_MS later the block is Air.
    const ringAt = 1_000 + (1 - 9.51 / mode.startRadius) * 19_000;
    expect(groundGoneAt).toBeGreaterThan(ringAt);
    expect(groundGoneAt).toBeLessThan(ringAt + 1_000);
    expect(fellAt).toBeGreaterThan(groundGoneAt);
    expect(fellAt).toBeLessThan(groundGoneAt + 3_000);
    expect(finished).toBe(true);
    expect(ctx.eliminated).toEqual(["edge"]);
    expect(sim.getState("edge").status).toBe("ghost");
    expect(sim.getState("edge").pos[1]).toBeGreaterThan(FALL_Y); // lifted back up to spectate
    expect(sim.getState("core").status).toBe("alive");
    expect(sim.getState("core").pos[1]).toBeGreaterThan(5.9); // still on the pillar
    expect(mode.getPlacements(ctx)).toEqual(["core", "edge"]);
  });
});
