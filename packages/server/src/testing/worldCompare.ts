/** Test helpers: rebuild a client-side world mirror from worldInit and compare worlds block by block. */
import type { IWorld, IslandJson, ServerMsgOf } from "@cb/shared";
import { StubWorld } from "./StubWorld.js";

export function mirrorFromWorldInit(msg: ServerMsgOf<"worldInit">): StubWorld {
  const w = new StubWorld(msg.island);
  w.applyDeltas(msg.deltas);
  return w;
}

/** Returns a list of mismatches (empty = identical) over the island's bounding box, padded by 1. */
export function diffWorlds(island: IslandJson, a: IWorld, b: IWorld, limit = 10): string[] {
  const out: string[] = [];
  const [sx, sy, sz] = island.size;
  const [ox, oy, oz] = island.origin;
  for (let y = oy - 1; y <= oy + sy; y++)
    for (let z = oz - 1; z <= oz + sz; z++)
      for (let x = ox - 1; x <= ox + sx; x++) {
        const ta = a.getBlock(x, y, z), tb = b.getBlock(x, y, z);
        const sa = a.getStage(x, y, z), sb = b.getStage(x, y, z);
        if (ta !== tb || sa !== sb) {
          out.push(`(${x},${y},${z}) ${ta}/${sa} vs ${tb}/${sb}`);
          if (out.length >= limit) return out;
        }
      }
  return out;
}
