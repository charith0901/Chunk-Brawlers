import { describe, expect, it } from "vitest";
import { BlockType, CrackStage, TICK_MS, type ModeHudData } from "@cb/shared";
import { POTATO_DEFAULTS, createHotPotato, type HotPotato, type HotPotatoOptions } from "./modes/hotPotato.js";
import { FakeModeContext } from "./testing.js";

function start(n: number, opts: HotPotatoOptions = {}, powers = true, seed = 3) {
  const mode = createHotPotato(opts);
  const ctx = new FakeModeContext(mode.island(), seed, { powers });
  for (let i = 1; i <= n; i++) ctx.addPlayer(`p${i}`, mode.island().spawns[i - 1]!);
  mode.setup(ctx);
  return { ctx, mode };
}

const hud = (ctx: FakeModeContext) => ctx.lastHud as ModeHudData;
const holdsTnt = (ctx: FakeModeContext, id: string) => {
  const h = ctx.players.get(id)!.holding;
  return h.kind === "block" && h.blockType === BlockType.TNT;
};

/** Until the first potato is out; returns its holder. */
function firstPotato(ctx: FakeModeContext, mode: HotPotato): string {
  ctx.advance(mode, POTATO_DEFAULTS.firstPotatoMs + TICK_MS);
  expect(mode.state.kind).toBe("held");
  return mode.holderId!;
}

/** What the sim does on a throw: the hands empty. */
function throwIt(ctx: FakeModeContext, mode: HotPotato, id: string) {
  ctx.players.get(id)!.holding = { kind: "none" };
  ctx.advance(mode, TICK_MS);
}

describe("M-8 Hot Potato: potato hand-out and fuse", () => {
  it("setup makes TNT catchable; 3 s in a random alive player gets a lit TNT, the HUD shows holder and fuse", () => {
    const { ctx, mode } = start(4);
    expect(ctx.powers!.catchable).toEqual([BlockType.TNT]);
    expect(hud(ctx).status).toBe("Get ready...");
    expect(hud(ctx).fuseMs).toBeUndefined();
    const holder = firstPotato(ctx, mode);
    expect(holdsTnt(ctx, holder)).toBe(true);
    expect(ctx.powers!.calls).toContainEqual({ op: "giveBlock", id: holder, blockType: BlockType.TNT });
    expect(mode.fuseMs).toBeGreaterThan(17_000);
    expect(mode.fuseMs).toBeLessThanOrEqual(20_000);
    expect(hud(ctx)).toMatchObject({ highlightId: holder, highlightLabel: "has the potato!" });
    expect(hud(ctx).fuseMs).toBeGreaterThan(17_000);
  });

  it("fuses are 12-20 s, seeded, and shorter each potato", () => {
    const m = createHotPotato();
    const fuses = [0, 1, 2, 3, 4, 8].map((k) => [m.fuseFor(k, 0), m.fuseFor(k, 0.999)]);
    expect(fuses[0]).toEqual([20_000, expect.closeTo(18_002, 0)]);
    for (let k = 1; k < fuses.length; k++) expect(fuses[k]![0]).toBeLessThanOrEqual(fuses[k - 1]![0]!);
    for (const [hi, lo] of fuses) {
      expect(hi).toBeLessThanOrEqual(20_000);
      expect(lo).toBeGreaterThanOrEqual(12_000);
    }
    expect(fuses.at(-1)).toEqual([12_000, 12_000]);
  });

  it("the fuse burns while held and pauses in flight", () => {
    const { ctx, mode } = start(3);
    const holder = firstPotato(ctx, mode);
    const f0 = mode.fuseMs;
    ctx.advance(mode, 1_000);
    expect(mode.fuseMs).toBeCloseTo(f0 - 1_000, 5);
    throwIt(ctx, mode, holder);
    expect(mode.state).toMatchObject({ kind: "flight", throwerId: holder });
    const f1 = mode.fuseMs;
    ctx.advance(mode, 2_000);
    expect(mode.fuseMs).toBe(f1);
    expect(hud(ctx).status).toBe("Potato in the air!");
    expect(hud(ctx).highlightId).toBeUndefined();
    expect(hud(ctx).fuseMs).toBe(Math.ceil(f1 / 100) * 100);
  });
});

describe("M-8 Hot Potato: catches and misses", () => {
  it("caught: the catcher holds it and becomes the highlight", () => {
    const { ctx, mode } = start(3);
    const holder = firstPotato(ctx, mode);
    const other = ["p1", "p2", "p3"].find((id) => id !== holder)!;
    throwIt(ctx, mode, holder);
    ctx.players.get(other)!.holding = { kind: "block", blockType: BlockType.TNT }; // the sim's catch
    ctx.simEvent(mode, { kind: "caught", playerId: other, throwerId: holder, blockType: BlockType.TNT });
    expect(mode.holderId).toBe(other);
    expect(hud(ctx)).toMatchObject({ highlightId: other, highlightLabel: "has the potato!" });
    const f = mode.fuseMs;
    ctx.advance(mode, 500);
    expect(mode.fuseMs).toBeCloseTo(f - 500, 5); // burning again
    // A stray catch from someone else's throw is ignored.
    ctx.simEvent(mode, { kind: "caught", playerId: holder, throwerId: "nobody", blockType: BlockType.TNT });
    expect(mode.holderId).toBe(other);
  });

  it("a miss goes to the nearest alive player within 4 blocks of the landing spot, else back to the thrower", () => {
    const { ctx, mode } = start(3);
    const holder = firstPotato(ctx, mode);
    const others = ["p1", "p2", "p3"].filter((id) => id !== holder);
    const near = ctx.players.get(others[0]!)!.pos;
    throwIt(ctx, mode, holder);
    ctx.simEvent(mode, { kind: "projectileEnd", throwerId: holder, blockType: BlockType.TNT, pos: [near[0] + 1.5, near[1], near[2]] });
    expect(mode.holderId).toBe(others[0]);
    expect(holdsTnt(ctx, others[0]!)).toBe(true);
    ctx.advance(mode, TICK_MS);
    // Far from everyone: back to the thrower.
    throwIt(ctx, mode, others[0]!);
    ctx.simEvent(mode, { kind: "projectileEnd", throwerId: others[0]!, blockType: BlockType.TNT, pos: [-50, 0, -50] });
    expect(mode.holderId).toBe(others[0]);
    expect(holdsTnt(ctx, others[0]!)).toBe(true);
    // Non-TNT projectiles don't matter.
    ctx.advance(mode, TICK_MS);
    ctx.simEvent(mode, { kind: "projectileEnd", throwerId: others[0]!, blockType: BlockType.Dirt, pos: near });
    expect(mode.holderId).toBe(others[0]);
  });

  it("a flight with no outcome for 5 s returns to the thrower", () => {
    const { ctx, mode } = start(2);
    const holder = firstPotato(ctx, mode);
    throwIt(ctx, mode, holder);
    ctx.advance(mode, POTATO_DEFAULTS.flightTimeoutMs + TICK_MS);
    expect(mode.holderId).toBe(holder);
    expect(holdsTnt(ctx, holder)).toBe(true);
  });
});

describe("M-8 Hot Potato: explosions and eliminations", () => {
  it("fuse out: crater at the holder, blast, holder out; a new shorter potato goes to someone alive", () => {
    const { ctx, mode } = start(3);
    const holder = firstPotato(ctx, mode);
    const pos = [...ctx.players.get(holder)!.pos];
    const fuse1 = mode.fuseMs;
    ctx.advance(mode, fuse1 + TICK_MS);
    expect(mode.explosions).toHaveLength(1);
    expect(ctx.eliminated).toEqual([holder]);
    expect(ctx.powers!.blasts).toHaveLength(1);
    expect(ctx.powers!.blasts[0]!.pos[0]).toBeCloseTo(pos[0]!, 5);
    expect(ctx.powers!.blasts[0]!.pos[2]).toBeCloseTo(pos[2]!, 5);
    expect(ctx.powers!.calls).toContainEqual({ op: "clearHolding", id: holder });
    expect(ctx.events.some((e) => e.kind === "explosion")).toBe(true);
    expect(ctx.announcements).toContain(`${holder} exploded!`);
    // The block under the holder's feet crumbles.
    const [bx, by, bz] = [Math.floor(pos[0]!), Math.floor(pos[1]!) - 1, Math.floor(pos[2]!)];
    expect(ctx.world.getStage(bx, by, bz) === CrackStage.Crumbling || ctx.world.getBlock(bx, by, bz) === BlockType.Air).toBe(true);
    expect(mode.state.kind).toBe("waiting");
    expect(hud(ctx).status).toBe("New potato incoming...");
    ctx.advance(mode, POTATO_DEFAULTS.nextPotatoMs + TICK_MS);
    expect(mode.state.kind).toBe("held");
    expect(mode.holderId).not.toBe(holder);
    expect(mode.potatoes).toBe(2);
    expect(mode.fuseMs).toBeLessThanOrEqual(18_000);
  });

  it("a holder who falls is out and the potato moves on (at least 5 s left); one who leaves too", () => {
    const { ctx, mode } = start(4);
    const holder = firstPotato(ctx, mode);
    ctx.advance(mode, 15_000);
    expect(mode.fuseMs).toBeLessThan(5_000);
    ctx.fall(mode, holder);
    expect(ctx.eliminated).toContain(holder);
    const next = mode.holderId!;
    expect(next).toBeDefined();
    expect(next).not.toBe(holder);
    expect(mode.fuseMs).toBe(POTATO_DEFAULTS.handoffMinFuseMs);
    expect(holdsTnt(ctx, next)).toBe(true);
    ctx.players.delete(next);
    ctx.advance(mode, TICK_MS);
    expect(mode.holderId).toBeDefined();
    expect([holder, next]).not.toContain(mode.holderId);
  });

  it("plays to a winner: last one standing first, then reverse elimination order", () => {
    const { ctx, mode } = start(3);
    const done = ctx.advance(mode, mode.durationMs);
    expect(done).toBe(true);
    expect(mode.isFinished(ctx)).toBe(true);
    expect(mode.explosions).toHaveLength(2);
    const tiers = mode.getPlacementTiers(ctx);
    expect(tiers).toHaveLength(3);
    expect(tiers[1]).toEqual([mode.explosions[1]!.holderId]);
    expect(tiers[2]).toEqual([mode.explosions[0]!.holderId]);
    expect(ctx.players.get(tiers[0]![0]!)!.status).toBe("alive");
    // Deterministic per seed.
    const again = start(3);
    again.ctx.advance(again.mode, again.mode.durationMs);
    expect(again.mode.getPlacements(again.ctx)).toEqual(mode.getPlacements(ctx));
  });

  it("without powers the potato is virtual and passes on a punch", () => {
    const { ctx, mode } = start(2, {}, false);
    expect(ctx.giveBlock).toBeUndefined();
    const holder = firstPotato(ctx, mode);
    const other = holder === "p1" ? "p2" : "p1";
    ctx.advance(mode, 500); // no holding in the state, but no flight either
    expect(mode.state.kind).toBe("held");
    ctx.simEvent(mode, { kind: "punchHit", attackerId: other, victimId: holder });
    expect(mode.holderId).toBe(holder);
    ctx.simEvent(mode, { kind: "punchHit", attackerId: holder, victimId: other });
    expect(mode.holderId).toBe(other);
    ctx.advance(mode, 30_000);
    expect(ctx.eliminated).toEqual([other]);
    expect(mode.isFinished(ctx)).toBe(true);
  });
});
