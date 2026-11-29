/**
 * OWNER: Architect. Thin integration shell: wires render + input + ui + network.
 *   /                → the game (needs `pnpm dev:server`); ?server=ws://host:port to point elsewhere
 *   /?demo=render    → 3D render demo (island crumbling under fake server traffic)
 *   /?demo=ui        → render demo with the UI screens cycling on top
 *   /?demo=log       → Phase 0 text log of the raw mock streams
 */
import { fakeBlockDeltaStream, fakeSnapshots, makeSampleIsland } from "@cb/shared/mocks";
import { runRenderDemo } from "@cb/render";
import { runDemo as runUiDemo } from "@cb/ui";
import { startGame } from "./game.js";

const demo = new URLSearchParams(location.search).get("demo");
const app = document.getElementById("app")!;
const ui = document.getElementById("ui")!;
const log = document.getElementById("log")!;

if (demo === "log") {
  log.hidden = false;
  const write = (line: string) => {
    log.textContent = (line + "\n" + (log.textContent ?? "")).split("\n").slice(0, 30).join("\n");
  };
  const deltas = fakeBlockDeltaStream(makeSampleIsland(), 7);
  const snaps = fakeSnapshots(4);
  let frames = 0;
  setInterval(() => {
    const d = deltas.next().value!;
    const s = snaps.next().value!;
    if (d.changes.length) write(`[blockDelta] tick ${d.tick}: ${JSON.stringify(d.changes)}`);
    if (++frames % 30 === 0) write(`[snapshot] tick ${s.tick}: p0 at ${s.players[0]!.pos.map((n: number) => n.toFixed(1)).join(",")}`);
  }, 1000 / 30);
} else if (demo === "render" || demo === "ui") {
  runRenderDemo(app);
  if (demo === "ui") runUiDemo(ui, { stepMs: 4000 });
} else {
  startGame(app, ui);
}

console.info(`[cb] client shell running (${demo ? `${demo} demo` : "game"})`);
