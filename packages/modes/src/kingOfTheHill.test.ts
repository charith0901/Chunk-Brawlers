import { describe, expect, it } from "vitest";
import { BLOCK_DEFS, BlockType, CrackStage, type ModeHudData, type Vec3 } from "@cb/shared";
import { HILL_PEAK } from "./islands/hill.js";
import { KOTH_DEFAULTS, createKingOfTheHill, type KingOfTheHill, type KingOfTheHillOptions } from "./modes/kingOfTheHill.js";
import { FakeModeContext } from "./testing.js";

const PEAK: Vec3 = [HILL_PEAK[0], HILL_PEAK[1], HILL_PEAK[2]];
const LOW: Vec3 = [14.5, 9, 21.5]; // third terrace, outside the zone

function start(ids: string[], opts: KingOfTheHillOptions = {}): { ctx: FakeModeContext; mode: KingOfTheHill } {
  const mode = createKingOfTheHill(opts);
  const ctx = new FakeModeContext(mode.island());
  ids.forEach((id, i) => ctx.addPlayer(id, mode.island().spawns[i]!));
  mode.setup(ctx);
  return { ctx, mode };
}
const put = (ctx: FakeModeContext, id: string, p: Vec3) => {
  const s = ctx.players.get(id)!;
  s.pos = [p[0], p[1], p[2]];
};
const hud = (ctx: FakeModeContext) => ctx.lastHud as ModeHudData;

describe("M-3 King of the Crumbling Hill: scoring", () => {
  it("has round defaults inside 2-4 min and a 30 s target", () => {
    const m = createKingOfTheHill();
    expect(m.id).toBe("king-of-the-hill");
    expect(m.durationMs).toBe(150_000);
    expect(m.scoreTarget).toBe(30);
    expect(m.island().markers?.peak).toEqual(PEAK);
  });

  it("a lone player in the zone scores hill time; the HUD shows zone owner, scores and highlight", () => {
    const { ctx, mode } = start(["a", "b"]);
    expect(hud(ctx)).toMatchObject({
      visuals: { zone: { center: PEAK, radius: KOTH_DEFAULTS.zoneRadius, contested: false } },
      scores: { a: 0, b: 0 },
      scoreLabel: "Hill time",
      scoreTarget: 30,
      status: "Take the hill!",
    });
    put(ctx, "a", [PEAK[0] + 1, PEAK[1], PEAK[2] - 1]);
    put(ctx, "b", LOW);
    ctx.advance(mode, 5_000);
    expect(mode.hillSeconds("a")).toBe(5);
    expect(mode.hillSeconds("b")).toBe(0);
    expect(ctx.getScore("a")).toBeCloseTo(5, 1);
    expect(hud(ctx)).toMatchObject({ visuals: { zone: { ownerId: "a", contested: false } }, scores: { a: 5, b: 0 }, highlightId: "a" });
    // Only whole-second changes resend the HUD: about one per second here.
    expect(ctx.huds.length).toBeLessThan(10);
  });

  it("two in the zone is contested: nobody scores, no owner", () => {
    const { ctx, mode } = start(["a", "b", "c"]);
    put(ctx, "a", PEAK);
    put(ctx, "b", [PEAK[0] - 2, PEAK[1], PEAK[2] + 1]);
    put(ctx, "c", LOW);
    ctx.advance(mode, 3_000);
    expect([mode.hillSeconds("a"), mode.hillSeconds("b"), mode.hillSeconds("c")]).toEqual([0, 0, 0]);
    expect(mode.contested).toBe(true);
    const z = hud(ctx).visuals!.zone!;
    expect(z.contested).toBe(true);
    expect(z.ownerId).toBeUndefined();
    expect(hud(ctx).highlightId).toBeUndefined();
    expect(hud(ctx).status).toBe("Hill contested!");
    // b leaves: a scores again.
    put(ctx, "b", LOW);
    ctx.advance(mode, 2_000);
    expect(mode.hillSeconds("a")).toBe(2);
  });

  it("the zone is a cylinder: too far out, too low or too high does not count; a pit in the summit does", () => {
    const { mode } = start(["a"]);
    expect(mode.inZone(PEAK)).toBe(true);
    expect(mode.inZone([PEAK[0] + 3.6, PEAK[1], PEAK[2]])).toBe(false);
    expect(mode.inZone([PEAK[0], PEAK[1] - 4, PEAK[2]])).toBe(true); // dug a pit
    expect(mode.inZone([PEAK[0], PEAK[1] - 5.5, PEAK[2]])).toBe(false);
    expect(mode.inZone([PEAK[0], PEAK[1] + 5, PEAK[2]])).toBe(false);
  });

  it("ghosts and spectators never score", () => {
    const { ctx, mode } = start(["a", "b"]);
    put(ctx, "a", PEAK);
    ctx.players.get("a")!.status = "spectating";
    put(ctx, "b", LOW);
    ctx.advance(mode, 2_000);
    expect(mode.hillSeconds("a")).toBe(0);
    expect(hud(ctx).scores).toEqual({ b: 0 });
  });
});

describe("M-3 King of the Crumbling Hill: falling and respawns", () => {
  it("a fall is never an elimination: respawn at a spawn point after the delay, no scoring meanwhile", () => {
    const { ctx, mode } = start(["a", "b"]);
    put(ctx, "a", PEAK);
    put(ctx, "b", LOW);
    ctx.advance(mode, 1_000);
    ctx.fall(mode, "a", "b");
    ctx.fall(mode, "a"); // duplicate: one respawn
    expect(ctx.eliminated).toEqual([]);
    ctx.advance(mode, mode.respawnDelayMs - 100);
    expect(ctx.teleports).toHaveLength(0);
    expect(mode.hillSeconds("a")).toBe(1); // stays in the (stale) zone position but is respawning
    ctx.advance(mode, 200);
    expect(ctx.teleports.map((t) => t.id)).toEqual(["a"]);
    const spawns = mode.island().spawns.map((s) => JSON.stringify(s));
    expect(spawns).toContain(JSON.stringify(ctx.teleports[0]!.pos));
    expect(ctx.players.get("a")!.status).toBe("alive");
    expect(mode.isFinished(ctx)).toBe(false);
  });
});

describe("M-3 King of the Crumbling Hill: end and placements", () => {
  it("ends when someone reaches the target; placements by score", () => {
    const { ctx, mode } = start(["a", "b", "c"], { scoreTarget: 4 });
    put(ctx, "b", PEAK);
    put(ctx, "a", LOW);
    put(ctx, "c", LOW);
    ctx.advance(mode, 2_000);
    put(ctx, "b", LOW);
    put(ctx, "c", PEAK);
    ctx.advance(mode, 1_000);
    put(ctx, "c", LOW);
    put(ctx, "b", PEAK);
    expect(ctx.advance(mode, 10_000)).toBe(true);
    expect(mode.hillSeconds("b")).toBe(4);
    expect(ctx.elapsed).toBeLessThan(5_200);
    expect(mode.getPlacementTiers(ctx)).toEqual([["b"], ["c"], ["a"]]);
  });

  it("at the timeout equal whole seconds share a tier", () => {
    const { ctx, mode } = start(["a", "b", "c", "d"], { durationMs: 10_000 });
    for (const id of ["a", "b", "c", "d"]) put(ctx, id, LOW);
    for (const id of ["a", "c"]) {
      put(ctx, id, PEAK);
      ctx.advance(mode, 2_000);
      put(ctx, id, LOW);
    }
    expect(ctx.advance(mode, 6_000)).toBe(false);
    expect(mode.getPlacementTiers(ctx)).toEqual([["a", "c"], ["b", "d"]]);
  });
});

describe("M-3 King of the Crumbling Hill: erosion", () => {
  function summitDamage(ctx: FakeModeContext): number {
    let n = 0;
    for (let z = 8; z <= 20; z++)
      for (let x = 8; x <= 20; x++)
        for (let y = 7; y <= 12; y++) {
          const t = ctx.world.getBlock(x, y, z);
          if (t !== BlockType.Air && ctx.world.getStage(x, y, z) !== CrackStage.Solid) n++;
        }
    return n;
  }
  function summitBlocks(ctx: FakeModeContext): number {
    let n = 0;
    for (let z = 8; z <= 20; z++)
      for (let x = 8; x <= 20; x++)
        for (let y = 7; y <= 12; y++) if (BLOCK_DEFS[ctx.world.getBlock(x, y, z)].solid) n++;
    return n;
  }

  it("the mode leaves the hill alone for 20 s, then cracks the summit every 2.5 s", () => {
    const { ctx, mode } = start(["a"]);
    const before = summitBlocks(ctx);
    ctx.advance(mode, 19_900);
    expect(summitDamage(ctx)).toBe(0);
    ctx.advance(mode, 200);
    expect(summitDamage(ctx)).toBe(1);
    expect(hud(ctx).status).toMatch(/crumbles/);
    ctx.advance(mode, 100_000);
    expect(summitBlocks(ctx)).toBeLessThan(before - 5); // blocks fell away
  });

  it("can be turned off", () => {
    const { ctx, mode } = start(["a"], { summitCrackEveryMs: 0 });
    ctx.advance(mode, 60_000);
    expect(summitDamage(ctx)).toBe(0);
  });
});
