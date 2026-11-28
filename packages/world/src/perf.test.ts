import { describe, expect, it } from "vitest";
import { BlockType, TICK_MS, createRng, type HitCause } from "@cb/shared";
import { createWorld } from "./index.js";

// The package compiles with `types: []`, so declare the two globals the test uses.
declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

const punch: HitCause = { kind: "punch", playerId: "p1" };

/** A 64×16×64 island-sized slab (65k blocks, 32 chunks) with ~2% TNT so chains happen. */
function makeSlab() {
  const w = createWorld();
  const rng = createRng(42);
  for (let y = 0; y < 16; y++)
    for (let z = 0; z < 64; z++)
      for (let x = 0; x < 64; x++) {
        const r = rng();
        const t = r < 0.02 ? BlockType.TNT : r < 0.1 ? BlockType.Glass : r < 0.5 ? BlockType.Stone : BlockType.Dirt;
        w.setBlock(x - 32, y - 8, z - 32, t);
      }
  return w;
}

describe("V-4 perf", () => {
  it("10,000 random hits + tick average < 5 ms per tick", () => {
    const w = makeSlab();
    const rng = createRng(7);
    const TICKS = 100;
    const HITS_PER_TICK = 100; // 10,000 hits total
    let deltas = 0;
    const t0 = performance.now();
    for (let t = 0; t < TICKS; t++) {
      for (let i = 0; i < HITS_PER_TICK; i++) {
        const x = Math.floor(rng() * 64) - 32, y = Math.floor(rng() * 16) - 8, z = Math.floor(rng() * 64) - 32;
        deltas += w.hit(x, y, z, 1, punch).length;
      }
      deltas += w.tick(TICK_MS).length;
      w.drainExplosions();
    }
    const perTick = (performance.now() - t0) / TICKS;

    // Burst variant: all 10,000 hits land before a single long tick that resolves every crumble/chain.
    const w2 = makeSlab();
    const rng2 = createRng(8);
    const t1 = performance.now();
    for (let i = 0; i < 10_000; i++) {
      const x = Math.floor(rng2() * 64) - 32, y = Math.floor(rng2() * 16) - 8, z = Math.floor(rng2() * 64) - 32;
      w2.hit(x, y, z, 1, punch);
    }
    const burstDeltas = w2.tick(60_000).length;
    const burst = performance.now() - t1;

    console.log(
      `[world perf] 10k hits over ${TICKS} ticks: ${perTick.toFixed(3)} ms/tick avg (${deltas} deltas); ` +
        `burst 10k hits + one tick: ${burst.toFixed(2)} ms (${burstDeltas} tick deltas)`,
    );
    expect(perTick).toBeLessThan(5);
  });
});
