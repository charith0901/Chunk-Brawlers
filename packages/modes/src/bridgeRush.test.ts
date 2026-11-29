import { describe, expect, it } from "vitest";
import { CrackStage, TICK_MS, type ModeHudData, type Vec3 } from "@cb/shared";
import { BRIDGE_FLAGS, BRIDGE_TOP_Y, BRIDGE_X0, BRIDGE_X1 } from "./islands/longBridge.js";
import { BRIDGE_TEAM_COLORS, BRIDGE_TEAM_NAMES, createBridgeRush, type BridgeRushOptions } from "./modes/bridgeRush.js";
import { FakeModeContext } from "./testing.js";

function start(n: number, opts: BridgeRushOptions = {}) {
  const mode = createBridgeRush(opts);
  const ctx = new FakeModeContext(mode.island(), 7);
  // Join everyone at the same spawn so setup's base teleport is visible.
  for (let i = 1; i <= n; i++) ctx.addPlayer(`p${i}`, mode.island().spawns[0]!);
  mode.setup(ctx);
  return { ctx, mode };
}

const hud = (ctx: FakeModeContext) => ctx.lastHud as ModeHudData;
const RED_HOME = BRIDGE_FLAGS[0]!;
const BLUE_HOME = BRIDGE_FLAGS[1]!;

function moveTo(ctx: FakeModeContext, id: string, p: readonly number[]) {
  const s = ctx.players.get(id)!;
  s.pos = [p[0]!, p[1]!, p[2]!];
}

/** Red player `id` grabs the Blue flag and brings it home. */
function capture(ctx: FakeModeContext, mode: ReturnType<typeof createBridgeRush>, id: string, enemyHome: Vec3, ownHome: Vec3) {
  moveTo(ctx, id, enemyHome);
  ctx.advance(mode, TICK_MS);
  moveTo(ctx, id, [ownHome[0] + 1, ownHome[1], ownHome[2]]);
  ctx.advance(mode, TICK_MS);
}

describe("M-9 Bridge Rush: teams", () => {
  it("alternates teams by join order, sends them to their own base, and shows teams + flags", () => {
    const { ctx, mode } = start(5);
    expect([...mode.teamOf]).toEqual([
      ["p1", 0],
      ["p2", 1],
      ["p3", 0],
      ["p4", 1],
      ["p5", 0],
    ]);
    for (const [id, t] of mode.teamOf) {
      const home = BRIDGE_FLAGS[t]!;
      expect(Math.abs(ctx.players.get(id)!.pos[0] - home[0])).toBeLessThan(4);
    }
    const v = hud(ctx).visuals!;
    expect(v.teams).toEqual({ byPlayer: { p1: 0, p2: 1, p3: 0, p4: 1, p5: 0 }, colors: [...BRIDGE_TEAM_COLORS], names: [...BRIDGE_TEAM_NAMES] });
    expect(v.flags).toEqual([
      { team: 0, pos: [...RED_HOME], home: [...RED_HOME] },
      { team: 1, pos: [...BLUE_HOME], home: [...BLUE_HOME] },
    ]);
    expect(hud(ctx).teamScores).toEqual([0, 0]);
    expect(hud(ctx).scoreTarget).toBe(3);
  });

  it("late joiners go to the smaller team", () => {
    const { ctx, mode } = start(3);
    ctx.addPlayer("late", [0, 10, 0]);
    ctx.advance(mode, TICK_MS);
    expect(mode.teamOf.get("late")).toBe(1);
    expect(ctx.players.get("late")!.pos[0]).toBeGreaterThan(BRIDGE_X1);
  });
});

describe("M-9 Bridge Rush: flags", () => {
  it("touching the enemy flag picks it up; it follows the carrier; bringing it home scores", () => {
    const { ctx, mode } = start(2);
    moveTo(ctx, "p1", [BLUE_HOME[0] + 0.5, BLUE_HOME[1], BLUE_HOME[2]]);
    ctx.advance(mode, TICK_MS);
    expect(mode.flags[1]!.carrierId).toBe("p1");
    expect(hud(ctx).visuals!.flags![1]).toMatchObject({ team: 1, carrierId: "p1", pos: [60.5, 3, 6.5] });
    expect(hud(ctx).status).toBe("Red has the Blue flag!");
    moveTo(ctx, "p1", [32, 3, 6.5]);
    ctx.advance(mode, TICK_MS);
    expect(hud(ctx).visuals!.flags![1]!.pos).toEqual([32, 3, 6.5]);
    moveTo(ctx, "p1", [RED_HOME[0] + 1.5, RED_HOME[1], RED_HOME[2]]);
    ctx.advance(mode, TICK_MS);
    expect(mode.teamScores).toEqual([1, 0]);
    expect(hud(ctx).teamScores).toEqual([1, 0]);
    expect(mode.flags[1]!.carrierId).toBeUndefined();
    expect(hud(ctx).visuals!.flags![1]!.pos).toEqual([...BLUE_HOME]);
    expect(ctx.announcements).toContain("Red captured the flag! (1-0)");
    // Touching your own flag does nothing.
    moveTo(ctx, "p1", RED_HOME);
    ctx.advance(mode, TICK_MS);
    expect(mode.flags[0]!.carrierId).toBeUndefined();
  });

  it("no capture while your own flag is away", () => {
    const { ctx, mode } = start(2);
    moveTo(ctx, "p2", RED_HOME); // Blue takes Red's flag
    moveTo(ctx, "p1", BLUE_HOME);
    ctx.advance(mode, TICK_MS);
    expect(mode.flags[0]!.carrierId).toBe("p2");
    expect(mode.flags[1]!.carrierId).toBe("p1");
    moveTo(ctx, "p2", [30, 3, 6.5]);
    moveTo(ctx, "p1", RED_HOME);
    ctx.advance(mode, TICK_MS);
    expect(mode.teamScores).toEqual([0, 0]);
    expect(mode.flags[1]!.carrierId).toBe("p1");
  });

  it("a carrier who falls drops the flag (it goes home) and respawns at their base 2 s later; nobody is eliminated", () => {
    const { ctx, mode } = start(2);
    moveTo(ctx, "p1", BLUE_HOME);
    ctx.advance(mode, TICK_MS);
    expect(mode.flags[1]!.carrierId).toBe("p1");
    moveTo(ctx, "p1", [32, -30, 6.5]);
    ctx.fall(mode, "p1", "p2");
    expect(mode.flags[1]!.carrierId).toBeUndefined();
    expect(hud(ctx).visuals!.flags![1]!.pos).toEqual([...BLUE_HOME]);
    ctx.advance(mode, 1_900);
    expect(ctx.players.get("p1")!.pos[1]).toBe(-30);
    ctx.advance(mode, 200);
    const p = ctx.players.get("p1")!.pos;
    expect(p[0]).toBeLessThan(BRIDGE_X0);
    expect(p[1]).toBe(BRIDGE_TOP_Y + 1);
    expect(ctx.eliminated).toEqual([]);
    // Waiting players can't grab flags: fall again and stand on the flag meanwhile.
    ctx.fall(mode, "p2");
    moveTo(ctx, "p2", RED_HOME);
    ctx.advance(mode, TICK_MS);
    expect(mode.flags[0]!.carrierId).toBeUndefined();
  });

  it("a carrier who leaves drops the flag", () => {
    const { ctx, mode } = start(2);
    moveTo(ctx, "p1", BLUE_HOME);
    ctx.advance(mode, TICK_MS);
    ctx.players.delete("p1");
    ctx.advance(mode, TICK_MS);
    expect(mode.flags[1]!.carrierId).toBeUndefined();
  });
});

describe("M-9 Bridge Rush: end and placements", () => {
  it("first to 3 captures wins: winning team one tier, then the other", () => {
    const { ctx, mode } = start(4);
    capture(ctx, mode, "p2", RED_HOME, BLUE_HOME);
    expect(mode.teamScores).toEqual([0, 1]);
    capture(ctx, mode, "p4", RED_HOME, BLUE_HOME);
    expect(mode.isFinished(ctx)).toBe(false);
    capture(ctx, mode, "p2", RED_HOME, BLUE_HOME);
    expect(mode.teamScores).toEqual([0, 3]);
    expect(mode.isFinished(ctx)).toBe(true);
    expect(mode.getPlacementTiers(ctx)).toEqual([
      ["p2", "p4"],
      ["p1", "p3"],
    ]);
    expect(ctx.getScore("p2")).toBe(2);
  });

  it("a draw at the timeout puts everyone in one tier", () => {
    const { ctx, mode } = start(3, { durationMs: 5_000 });
    capture(ctx, mode, "p1", BLUE_HOME, RED_HOME);
    capture(ctx, mode, "p2", RED_HOME, BLUE_HOME);
    expect(mode.teamScores).toEqual([1, 1]);
    expect(mode.getPlacementTiers(ctx)).toEqual([["p1", "p3", "p2"]]);
  });

  it("the mode slowly cracks the middle third of the bridge from 45 s", () => {
    const { ctx, mode } = start(2);
    const cracked = () => {
      let n = 0;
      for (let x = BRIDGE_X0; x < BRIDGE_X1; x++)
        for (let z = 0; z < 13; z++) if (ctx.world.getStage(x, BRIDGE_TOP_Y, z) !== CrackStage.Solid) n++;
      return n;
    };
    ctx.advance(mode, 44_000);
    expect(cracked()).toBe(0);
    ctx.advance(mode, 30_000);
    expect(cracked()).toBeGreaterThan(0);
    const len = BRIDGE_X1 - BRIDGE_X0;
    for (let x = BRIDGE_X0; x < BRIDGE_X1; x++)
      for (let z = 0; z < 13; z++)
        if (ctx.world.getStage(x, BRIDGE_TOP_Y, z) !== CrackStage.Solid) {
          expect(x).toBeGreaterThanOrEqual(Math.floor(BRIDGE_X0 + len / 3));
          expect(x).toBeLessThan(BRIDGE_X1 - len / 3);
        }
  });
});
