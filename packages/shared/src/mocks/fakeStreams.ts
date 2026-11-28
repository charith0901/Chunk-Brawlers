/**
 * Fake server traffic so client packages (render, ui, input) can be built before the server exists.
 */
import { BLOCK_DEFS, BlockType, CrackStage, isBreakable } from "../blocks.js";
import { decodeIslandRle, islandIndex, type IslandJson } from "../island.js";
import type { LobbyPlayer, ServerMsgOf } from "../protocol.js";
import type { PlayerState } from "../player.js";
import { createRng } from "../rng.js";
import type { BlockDelta } from "../world.js";

/**
 * Yields blockDelta messages that randomly crack and remove surface-ish blocks of `island`,
 * following the real lifecycle (Solid → Cracked → Crumbling → Air). Infinite; take what you need.
 */
export function* fakeBlockDeltaStream(island: IslandJson, seed = 1): Generator<ServerMsgOf<"blockDelta">> {
  const rng = createRng(seed);
  const blocks = decodeIslandRle(island);
  const damage = new Map<number, number>();
  const [sx, sy, sz] = island.size;
  const [ox, oy, oz] = island.origin;
  let tick = 0;
  const crumbling: Array<{ i: number; x: number; y: number; z: number; at: number }> = [];

  while (true) {
    tick++;
    const changes: BlockDelta[] = [];
    // Finish crumbles after ~12 ticks (400ms at 30Hz).
    while (crumbling.length && crumbling[0]!.at <= tick) {
      const c = crumbling.shift()!;
      blocks[c.i] = BlockType.Air;
      changes.push([c.x, c.y, c.z, BlockType.Air, CrackStage.Solid]);
    }
    for (let k = 0; k < 3; k++) {
      const x = Math.floor(rng() * sx), y = Math.floor(rng() * sy), z = Math.floor(rng() * sz);
      const i = islandIndex(island, x, y, z);
      const type = blocks[i] as BlockType;
      if (!isBreakable(type)) continue;
      const dmg = (damage.get(i) ?? 0) + 1;
      if (dmg > BLOCK_DEFS[type].hitsToBreak) continue; // already crumbling
      damage.set(i, dmg);
      const stage = dmg >= BLOCK_DEFS[type].hitsToBreak ? CrackStage.Crumbling : CrackStage.Cracked;
      changes.push([x + ox, y + oy, z + oz, type, stage]);
      if (stage === CrackStage.Crumbling) crumbling.push({ i, x: x + ox, y: y + oy, z: z + oz, at: tick + 12 });
    }
    yield { t: "blockDelta", tick, changes };
  }
}

/** Yields snapshots of `count` players running in circles and jumping. */
export function* fakeSnapshots(count = 4, center: [number, number, number] = [12, 6, 12]): Generator<ServerMsgOf<"snapshot">> {
  let tick = 0;
  while (true) {
    tick++;
    const t = tick / 30;
    const players: PlayerState[] = [];
    for (let i = 0; i < count; i++) {
      const a = t * 0.8 + (i / count) * Math.PI * 2;
      const jump = Math.max(0, Math.sin(t * 3 + i)) * 1.5;
      players.push({
        id: `p${i}`, name: `Bot ${i}`,
        pos: [center[0] + Math.cos(a) * 6, center[1] + jump, center[2] + Math.sin(a) * 6],
        vel: [-Math.sin(a) * 4.8, 0, Math.cos(a) * 4.8],
        yaw: Math.PI - a, status: "alive", knockback: (tick + i * 13) % 120,
        holding: { kind: "none" }, anim: jump > 0.05 ? "jump" : "run", grounded: jump <= 0.05,
        skin: `skin-${i}`,
      });
    }
    yield { t: "snapshot", tick, ackSeq: tick, players };
  }
}

export function fakeLobby(count = 5): ServerMsgOf<"lobby"> {
  const players: LobbyPlayer[] = Array.from({ length: count }, (_, i) => ({
    id: `p${i}`, name: ["Toast", "Blocky", "Crumbs", "Pebble", "Glassjaw", "Kaboom", "Dusty", "Nugget"][i % 8]!,
    skin: `skin-${i}`, ready: i % 2 === 0, points: 0,
  }));
  return { t: "lobby", phase: "lobby", players, hostId: "p0", round: 0, totalRounds: 5 };
}

/** Take the first n items of a generator. */
export function take<T>(gen: Generator<T>, n: number): T[] {
  const out: T[] = [];
  for (let i = 0; i < n; i++) {
    const r = gen.next();
    if (r.done) break;
    out.push(r.value);
  }
  return out;
}
