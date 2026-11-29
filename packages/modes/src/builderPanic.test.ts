import { describe, expect, it } from "vitest";
import { BlockType, CrackStage, TICK_MS, type ModeHudData } from "@cb/shared";
import { MAGMA_CENTER, MAGMA_TOP_Y } from "./islands/magmaShelf.js";
import { BUILDER_DEFAULTS, createBuilderPanic, type BuilderPanicOptions } from "./modes/builderPanic.js";
import { FakeModeContext } from "./testing.js";

function start(n: number, opts: BuilderPanicOptions = {}, powers = true) {
  const mode = createBuilderPanic(opts);
  const ctx = new FakeModeContext(mode.island(), 5, { powers });
  for (let i = 1; i <= n; i++) ctx.addPlayer(`p${i}`, mode.island().spawns[i - 1]!);
  mode.setup(ctx);
  return { ctx, mode };
}

const hud = (ctx: FakeModeContext) => ctx.lastHud as ModeHudData;
const FEET = MAGMA_TOP_Y + 1;

describe("M-10 Builder Panic: inventory", () => {
  it("everyone starts with 12 blocks; +4 every 15 s, capped at 20; the HUD shows all inventories", () => {
    const { ctx, mode } = start(3);
    for (const id of ["p1", "p2", "p3"]) expect(ctx.getInventory!(id)).toBe(12);
    expect(hud(ctx).inventory).toEqual({ p1: 12, p2: 12, p3: 12 });
    // p1 builds 5 (the sim spends them).
    for (let i = 0; i < 5; i++) {
      ctx.powers!.spend("p1");
      ctx.simEvent(mode, { kind: "placed", playerId: "p1", pos: [20, 3 + i, 20], blockType: BlockType.Dirt });
    }
    ctx.advance(mode, TICK_MS);
    expect(hud(ctx).inventory).toMatchObject({ p1: 7 });
    ctx.advance(mode, 15_000 - 2 * TICK_MS);
    expect(ctx.getInventory!("p1")).toBe(7);
    ctx.advance(mode, 2 * TICK_MS);
    expect(ctx.getInventory!("p1")).toBe(11);
    expect(ctx.getInventory!("p2")).toBe(16);
    ctx.advance(mode, 15_000);
    expect(ctx.getInventory!("p2")).toBe(20);
    ctx.advance(mode, 15_000);
    expect(ctx.getInventory!("p2")).toBe(20);
    expect(ctx.getInventory!("p1")).toBe(19);
    expect(hud(ctx).inventory).toEqual({ p1: 19, p2: 20, p3: 20 });
    expect(hud(ctx).status).toMatch(/^Lava rising! \+4 blocks in \d+ s$/);
  });

  it("keeps a local count from 'placed' events when the host can't report inventories", () => {
    const { ctx, mode } = start(1);
    ctx.getInventory = undefined;
    ctx.simEvent(mode, { kind: "placed", playerId: "p1", pos: [20, 3, 20], blockType: BlockType.Dirt });
    expect(mode.inventoryOf(ctx, "p1")).toBe(11);
  });

  it("without powers nobody gets blocks, but the round still runs", () => {
    const { ctx, mode } = start(2, {}, false);
    expect(hud(ctx).inventory).toEqual({ p1: 0, p2: 0 });
    ctx.advance(mode, 120_000);
    expect(ctx.eliminated.length).toBeGreaterThan(0);
  });
});

describe("M-10 Builder Panic: lava", () => {
  it("rises slowly at first, then faster; reaches the island surface after about 100 s", () => {
    const m = createBuilderPanic();
    const ctx = new FakeModeContext(m.island());
    m.setup(ctx);
    expect(m.lavaAt(0)).toBe(-3);
    expect(m.lavaAt(BUILDER_DEFAULTS.lavaGraceMs)).toBe(-3);
    const early = m.lavaAt(30_000) - m.lavaAt(20_000);
    const late = m.lavaAt(150_000) - m.lavaAt(140_000);
    expect(early).toBeGreaterThan(0);
    expect(late).toBeGreaterThan(2.5 * early);
    let t = 0;
    while (m.lavaAt(t) < FEET - 0.2) t += 1_000;
    expect(t).toBeGreaterThan(85_000);
    expect(t).toBeLessThan(115_000);
    expect(m.lavaAt(180_000)).toBeGreaterThan(FEET + 6);
    for (let s = 0; s < 180_000; s += 5_000) expect(m.lavaAt(s + 5_000)).toBeGreaterThanOrEqual(m.lavaAt(s));
  });

  it("sends hazardLevel; players whose feet go below lava + 0.2 are eliminated; higher ones last longer", () => {
    const { ctx, mode } = start(3);
    expect(hud(ctx).visuals).toEqual({ hazardLevel: { y: -3, kind: "lava" } });
    expect(hud(ctx).status).toBe("Build up! Lava in 10 s");
    ctx.players.get("p3")!.pos[1] = FEET + 6; // on a tower
    ctx.advance(mode, 60_000);
    expect(hud(ctx).visuals!.hazardLevel!.y).toBeCloseTo(mode.lavaY, 1);
    expect(ctx.eliminated).toEqual([]);
    ctx.advance(mode, 50_000);
    expect(ctx.eliminated.sort()).toEqual(["p1", "p2"]);
    expect(ctx.getInventory!("p1")).toBe(0);
    expect(ctx.players.get("p3")!.status).toBe("alive");
    expect(mode.isFinished(ctx)).toBe(true);
    // p1 and p2 went on the same tick: they share a tier behind p3.
    expect(mode.getPlacementTiers(ctx)).toEqual([["p3"], ["p1", "p2"]]);
  });

  it("lava eats the layers it covers", () => {
    const { ctx, mode } = start(1, { lavaStartOffset: 0.5, lavaGraceMs: 0, lavaSpeedStart: 1, lavaSpeedEnd: 1 });
    const [cx, cz] = MAGMA_CENTER;
    expect(ctx.world.getBlock(cx, 0, cz)).toBe(BlockType.Stone);
    ctx.advance(mode, 400);
    expect(ctx.world.getStage(cx, 0, cz)).toBe(CrackStage.Solid);
    ctx.advance(mode, 300); // lava ≥ 1: layer 0 goes
    expect(ctx.world.getStage(cx, 0, cz) === CrackStage.Crumbling || ctx.world.getBlock(cx, 0, cz) === BlockType.Air).toBe(true);
    expect(ctx.world.getStage(cx, 1, cz)).toBe(CrackStage.Solid);
  });

  it("falling off eliminates too", () => {
    const { ctx, mode } = start(2);
    ctx.fall(mode, "p2");
    expect(ctx.eliminated).toEqual(["p2"]);
    expect(mode.isFinished(ctx)).toBe(true);
  });
});

describe("M-10 Builder Panic: timeout placements", () => {
  it("at the timeout the highest survivors win; equal heights share a tier", () => {
    const { ctx, mode } = start(4, { durationMs: 20_000 });
    ctx.players.get("p1")!.pos[1] = FEET + 3.4;
    ctx.players.get("p2")!.pos[1] = FEET + 3;
    ctx.players.get("p3")!.pos[1] = FEET + 5;
    ctx.fall(mode, "p4");
    expect(ctx.advance(mode, 20_000)).toBe(false);
    expect(mode.getPlacementTiers(ctx)).toEqual([["p3"], ["p1", "p2"], ["p4"]]);
  });
});
