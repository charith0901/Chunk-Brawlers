/**
 * OWNER: Architect. Thin integration shell: wires render + input + ui + network.
 * Phase 0: proves the mock-first path works by streaming fake server traffic into the page.
 */
import { BLOCK_DEFS, decodeIslandRle } from "@cb/shared";
import { fakeBlockDeltaStream, fakeLobby, fakeSnapshots, makeSampleIsland } from "@cb/shared/mocks";

const log = document.getElementById("log")!;
const write = (line: string) => {
  log.textContent = (line + "\n" + (log.textContent ?? "")).split("\n").slice(0, 30).join("\n");
};

const island = makeSampleIsland();
const solid = decodeIslandRle(island).filter((b) => BLOCK_DEFS[b as keyof typeof BLOCK_DEFS]?.solid).length;
write(`[mock] island "${island.name}" ${island.size.join("×")}, ${solid} solid blocks`);
write(`[mock] lobby: ${fakeLobby().players.map((p) => p.name).join(", ")}`);

const deltas = fakeBlockDeltaStream(island, 7);
const snaps = fakeSnapshots(4);
let frames = 0;
setInterval(() => {
  const d = deltas.next().value!;
  const s = snaps.next().value!;
  if (d.changes.length) write(`[blockDelta] tick ${d.tick}: ${JSON.stringify(d.changes)}`);
  if (++frames % 30 === 0) write(`[snapshot] tick ${s.tick}: p0 at ${s.players[0]!.pos.map((n: number) => n.toFixed(1)).join(",")}`);
}, 1000 / 30);

console.info("[cb] Phase 0 shell running on mocks");
