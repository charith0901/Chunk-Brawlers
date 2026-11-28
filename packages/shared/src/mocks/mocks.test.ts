import { describe, expect, it } from "vitest";
import { BlockType, CrackStage } from "../blocks.js";
import { decodeIslandRle, encodeIslandRle } from "../island.js";
import { isServerMsg } from "../protocol.js";
import { fakeBlockDeltaStream, fakeLobby, fakeSnapshots, makeSampleIsland, take } from "./index.js";

describe("mocks", () => {
  it("sample island RLE round-trips and has content", () => {
    const island = makeSampleIsland();
    const blocks = decodeIslandRle(island);
    expect(encodeIslandRle(blocks)).toEqual(island.rle);
    const counts = new Map<number, number>();
    for (const b of blocks) counts.set(b, (counts.get(b) ?? 0) + 1);
    for (const t of [BlockType.Dirt, BlockType.Stone, BlockType.Glass, BlockType.TNT, BlockType.Bedrock]) {
      expect(counts.get(t) ?? 0).toBeGreaterThan(0);
    }
    expect(island.spawns.length).toBeGreaterThanOrEqual(8);
  });

  it("fake block deltas follow the crack lifecycle", () => {
    const msgs = take(fakeBlockDeltaStream(makeSampleIsland(), 42), 300);
    const all = msgs.flatMap((m) => m.changes);
    expect(all.some(([, , , , s]) => s === CrackStage.Cracked)).toBe(true);
    expect(all.some(([, , , , s]) => s === CrackStage.Crumbling)).toBe(true);
    expect(all.some(([, , , t]) => t === BlockType.Air)).toBe(true);
    expect(msgs.every(isServerMsg)).toBe(true);
  });

  it("fake snapshots and lobby are valid server messages", () => {
    const snaps = take(fakeSnapshots(4), 10);
    expect(snaps[9]!.players).toHaveLength(4);
    expect(isServerMsg(fakeLobby())).toBe(true);
  });
});
