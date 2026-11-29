import { describe, expect, it } from "vitest";
import { BLOCK_DEFS, BlockType, CrackStage, CRUMBLE_MS, type IWorld, type ModeHudData } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { LBS_DEFAULTS, LastBlockStanding, createLastBlockStanding } from "./modes/lastBlockStanding.js";
import { FakeModeContext } from "./testing.js";

const island = makeSampleIsland();
const [cx, cz] = [12, 12];

function scan(world: IWorld, pred: (d: number, t: BlockType, x: number, y: number, z: number) => boolean): number {
  let n = 0;
  for (let y = 0; y < 8; y++)
    for (let z = 0; z < 24; z++)
      for (let x = 0; x < 24; x++) {
        const t = world.getBlock(x, y, z);
        if (t !== BlockType.Air && pred(Math.hypot(x + 0.5 - cx, z + 0.5 - cz), t, x, y, z)) n++;
      }
  return n;
}
const ringOf = (h: Record<string, unknown> | undefined) => (h as ModeHudData).visuals!.ring!;
const breakable = (t: BlockType) => Number.isFinite(BLOCK_DEFS[t].hitsToBreak);

function start(n = 3): { ctx: FakeModeContext; mode: LastBlockStanding } {
  const mode = new LastBlockStanding();
  const ctx = new FakeModeContext(mode.island());
  for (let i = 1; i <= n; i++) ctx.addPlayer(`p${i}`, island.spawns[i - 1]!);
  mode.setup(ctx);
  return { ctx, mode };
}

describe("M-2 Last Block Standing: ring", () => {
  it("has sensible defaults inside the GDD's 2-4 min round", () => {
    const m = new LastBlockStanding();
    expect(m.id).toBe("last-block-standing");
    expect(m.durationMs).toBe(LBS_DEFAULTS.durationMs);
    expect(m.durationMs).toBeGreaterThanOrEqual(120_000);
    expect(m.ringDelayMs).toBe(30_000);
    expect(m.ringEndMs).toBeLessThanOrEqual(m.durationMs);
  });

  it("leaves the island alone for the first 30 s, then announces and starts crumbling", () => {
    const { ctx, mode } = start();
    const before = scan(ctx.world, (_d, t) => breakable(t));
    expect(before).toBeGreaterThan(500);
    expect(ctx.lastHud).toMatchObject({ visuals: { ring: { center: [cx, 6, cz] } }, status: expect.stringMatching(/30 s/) });
    expect(ctx.lastHud).not.toHaveProperty("ringDelayMs");

    ctx.advance(mode, 29_900);
    expect(scan(ctx.world, (_d, t) => breakable(t))).toBe(before);
    expect(mode.crumbledCount).toBe(0);
    expect(ctx.announcements).toHaveLength(1); // 5-second warning

    ctx.advance(mode, 3_000);
    expect(ctx.announcements[1]).toMatch(/ring/i);
    expect(ctx.lastHud).toMatchObject({ status: "Ring closing!" });
    expect(mode.crumbledCount).toBeGreaterThan(0);
    expect(scan(ctx.world, (_d, t) => breakable(t))).toBeLessThan(before);
  });

  it("crumbles inward: outside the ring is Air, the core is intact, a warning band is cracked", () => {
    const { ctx, mode } = start();
    ctx.advance(mode, 55_000);
    const r = mode.radiusAt(ctx.elapsed);
    expect(r).toBeGreaterThan(4);
    expect(r).toBeLessThan(mode.startRadius);
    // Everything breakable at least CRUMBLE_MS of ring travel outside the radius is gone.
    const slack = (mode.startRadius / (mode.ringEndMs - mode.ringDelayMs)) * CRUMBLE_MS + 0.05;
    expect(scan(ctx.world, (d, t) => breakable(t) && d >= r + slack)).toBe(0);
    // Inside the warning band nothing was touched.
    expect(scan(ctx.world, (d, t) => breakable(t) && d < r - mode.warnWidth - 0.1)).toBeGreaterThan(50);
    expect(scan(ctx.world, (d, _t, x, y, z) => d < r - mode.warnWidth - 0.1 && ctx.world.getStage(x, y, z) !== CrackStage.Solid)).toBe(0);
    // The warning band has cracked blocks.
    expect(scan(ctx.world, (d, _t, x, y, z) => d < r && ctx.world.getStage(x, y, z) === CrackStage.Cracked)).toBeGreaterThan(0);
    // HUD radius tracks the ring (quantised) and shrinks monotonically.
    const radii = ctx.huds.map((h) => ringOf(h).radius);
    expect(Math.abs(radii[radii.length - 1]! - r)).toBeLessThanOrEqual(0.25);
    for (let i = 1; i < radii.length; i++) expect(radii[i]!).toBeLessThanOrEqual(radii[i - 1]!);
  });

  it("finishes the job within durationMs: only bedrock is left", () => {
    const { ctx, mode } = start();
    ctx.advance(mode, mode.ringEndMs + 1_000);
    expect(scan(ctx.world, (_d, t) => breakable(t))).toBe(0);
    expect(scan(ctx.world, (_d, t) => t === BlockType.Bedrock)).toBe(6); // the centre pillar
    expect(mode.ringEndMs + CRUMBLE_MS).toBeLessThan(mode.durationMs);
    expect(ringOf(ctx.lastHud).radius).toBe(0);
    expect(ctx.lastHud?.status).toBe("Last block standing!");
  });

  it("paces to custom timings", () => {
    const mode = createLastBlockStanding({ durationMs: 20_000, ringDelayMs: 2_000, ringEndMs: 10_000 });
    const ctx = new FakeModeContext(mode.island());
    ctx.addPlayer("p1");
    ctx.addPlayer("p2");
    mode.setup(ctx);
    ctx.advance(mode, 10_500);
    expect(scan(ctx.world, (_d, t) => breakable(t))).toBe(0);
  });
});

describe("M-2 Last Block Standing: placements", () => {
  it("last alive wins; the rest in reverse elimination order; ghosts are lifted to spectate", () => {
    const { ctx, mode } = start(4);
    ctx.advance(mode, 1_000);
    ctx.fall(mode, "p2");
    ctx.advance(mode, 1_000);
    ctx.fall(mode, "p4", "p1");
    ctx.fall(mode, "p4"); // repeat fall of a ghost: ignored
    expect(mode.isFinished(ctx)).toBe(false);
    ctx.advance(mode, 1_000);
    ctx.fall(mode, "p3");
    expect(mode.isFinished(ctx)).toBe(true);
    expect(ctx.eliminated).toEqual(["p2", "p4", "p3"]);
    expect(mode.getPlacements(ctx)).toEqual(["p1", "p3", "p4", "p2"]);
    expect(ctx.players.get("p2")!.status).toBe("ghost");
    expect(ctx.teleports.map((t) => t.id)).toEqual(["p2", "p4", "p3"]);
    expect(ctx.teleports[0]!.pos[1]).toBeGreaterThan(8);
  });

  it("a simultaneous fall of the last two ties them with 0 alive", () => {
    const { ctx, mode } = start(3);
    ctx.advance(mode, 1_000);
    ctx.fall(mode, "p1");
    ctx.advance(mode, 1_000);
    ctx.fall(mode, "p2");
    ctx.fall(mode, "p3"); // same tick
    expect(mode.isFinished(ctx)).toBe(true);
    expect(mode.getPlacementTiers(ctx)).toEqual([["p2", "p3"], ["p1"]]);
  });

  it("does not finish before the timeout while several are alive; survivors tie", () => {
    const { ctx, mode } = start(3);
    ctx.fall(mode, "p3");
    expect(ctx.advance(mode, mode.durationMs)).toBe(false);
    expect(mode.isFinished(ctx)).toBe(false);
    expect(mode.getPlacementTiers(ctx)).toEqual([["p1", "p2"], ["p3"]]);
  });

  it("a solo round runs until the player falls", () => {
    const { ctx, mode } = start(1);
    expect(ctx.advance(mode, 5_000)).toBe(false);
    ctx.fall(mode, "p1");
    expect(mode.isFinished(ctx)).toBe(true);
    expect(mode.getPlacements(ctx)).toEqual(["p1"]);
  });

  it("spectators never count as alive", () => {
    const { ctx, mode } = start(2);
    ctx.addPlayer("p9").status = "spectating";
    ctx.fall(mode, "p2");
    expect(mode.isFinished(ctx)).toBe(true);
    expect(mode.getPlacements(ctx)).toEqual(["p1", "p2"]);
  });
});
