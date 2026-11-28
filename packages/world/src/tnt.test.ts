import { describe, expect, it } from "vitest";
import { BlockType, CRUMBLE_MS, CrackStage, type BlockDelta, type HitCause } from "@cb/shared";
import { createWorld } from "./index.js";

const punch: HitCause = { kind: "punch", playerId: "p1" };

describe("V-3 TNT explosions", () => {
  it("TNT explodes when it turns to Air, hitting blocks within radius 2 at power 3", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.TNT);
    w.setBlock(2, 0, 0, BlockType.Stone); // distance 2: inside
    w.setBlock(1, 1, 1, BlockType.Dirt); // distance √3: inside
    w.setBlock(2, 1, 0, BlockType.Stone); // distance √5: outside
    w.setBlock(0, -2, 0, BlockType.Bedrock); // immune
    w.hit(0, 0, 0, 1, punch);
    expect(w.tick(CRUMBLE_MS - 1)).toEqual([]);
    expect(w.drainExplosions()).toEqual([]);
    expect(w.tick(1)).toEqual([
      [0, 0, 0, BlockType.Air, CrackStage.Solid],
      [2, 0, 0, BlockType.Stone, CrackStage.Crumbling],
      [1, 1, 1, BlockType.Dirt, CrackStage.Crumbling],
    ]);
    expect(w.getStage(2, 1, 0)).toBe(CrackStage.Solid);
    expect(w.getBlock(0, -2, 0)).toBe(BlockType.Bedrock);
    expect(w.drainExplosions()).toEqual([
      { pos: [0.5, 0.5, 0.5], radius: 2, cause: { kind: "explosion", sourcePlayerId: "p1" } },
    ]);
    expect(w.drainExplosions()).toEqual([]);
    expect(w.tick(CRUMBLE_MS)).toEqual([
      [2, 0, 0, BlockType.Air, CrackStage.Solid],
      [1, 1, 1, BlockType.Air, CrackStage.Solid],
    ]);
    expect(w.drainExplosions()).toEqual([]);
  });

  it("a line of 4 TNT chains fully, staggered by CRUMBLE_MS, and terminates", () => {
    const w = createWorld();
    for (let i = 0; i < 4; i++) w.setBlock(i * 2, 0, 0, BlockType.TNT); // spacing 2 = exactly the radius
    w.hit(0, 0, 0, 1, { kind: "mode" });
    const airTimes: number[] = [];
    let explosions = 0;
    for (let t = 0; t < 5000; t += 50) {
      for (const d of w.tick(50)) if (d[3] === BlockType.Air) airTimes.push(t + 50);
      const ex = w.drainExplosions();
      explosions += ex.length;
      for (const e of ex) expect(e.cause).toEqual({ kind: "explosion" });
    }
    expect(airTimes).toEqual([400, 800, 1200, 1600]);
    expect(explosions).toBe(4);
    for (let x = 0; x < 8; x++) expect(w.getBlock(x, 0, 0)).toBe(BlockType.Air);
    expect(w.pendingCrumbles).toBe(0);
    expect([...w.chunkKeys()]).toEqual([]);
  });

  it("a packed TNT cluster resolves inside one huge tick without looping", () => {
    const w = createWorld();
    for (let x = 0; x < 6; x++) for (let y = 0; y < 6; y++) for (let z = 0; z < 6; z++) w.setBlock(x, y, z, BlockType.TNT);
    w.hit(0, 0, 0, 1, { kind: "thrown", playerId: "bob" });
    const d = w.tick(1_000_000);
    expect(d.filter((x) => x[3] === BlockType.Air).length).toBe(216);
    const ex = w.drainExplosions();
    expect(ex.length).toBe(216);
    expect(ex.every((e) => e.cause.kind === "explosion" && e.cause.sourcePlayerId === "bob")).toBe(true);
    expect(w.pendingCrumbles).toBe(0);
    expect(w.tick(1000)).toEqual([]);
  });

  it("results do not depend on how time is sliced into ticks", () => {
    const run = (dt: number) => {
      const w = createWorld();
      for (let x = 0; x < 10; x++) w.setBlock(x, 0, 0, BlockType.TNT);
      for (let x = 0; x < 10; x++) w.setBlock(x, 1, 0, BlockType.Stone);
      w.hit(0, 0, 0, 1, punch);
      const all: BlockDelta[] = [];
      for (let t = 0; t < 6000; t += dt) all.push(...w.tick(dt));
      return all;
    };
    const a = run(400);
    expect(a.length).toBeGreaterThan(20);
    expect(run(100)).toEqual(a);
    expect(run(6000)).toEqual(a);
  });

  it("explosion events are cleared on each tick", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.TNT);
    w.hit(0, 0, 0, 1, punch);
    w.tick(CRUMBLE_MS);
    w.tick(1);
    expect(w.drainExplosions()).toEqual([]);
  });

  it("TNT already Crumbling is not re-triggered by a neighbour's explosion", () => {
    const w = createWorld();
    w.setBlock(0, 0, 0, BlockType.TNT);
    w.setBlock(1, 0, 0, BlockType.TNT);
    w.hit(0, 0, 0, 1, punch);
    w.hit(1, 0, 0, 1, punch);
    w.tick(CRUMBLE_MS);
    expect(w.drainExplosions().length).toBe(2);
    expect(w.tick(CRUMBLE_MS * 5)).toEqual([]);
    expect(w.drainExplosions()).toEqual([]);
  });
});
