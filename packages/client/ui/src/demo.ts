/**
 * runDemo(root): cycles every screen using mock server traffic, no server needed.
 * Interactive too: Join/Create, Ready and Vote clicks are echoed back like a fake server would.
 *
 *   import { runDemo } from "@cb/ui";
 *   const demo = runDemo(document.getElementById("ui")!);
 *   // demo.next() to skip ahead, demo.stop() to tear down.
 */
import type { LobbyPlayer, ServerMsg, ServerMsgOf } from "@cb/shared";
import { fakeLobby, fakeSnapshots } from "@cb/shared/mocks";
import { createUI, type UI, type UIOptions } from "./ui.js";

export interface DemoOptions {
  /** How long each screen stays up before auto-advancing. Default 5000 ms. */
  stepMs?: number;
  /** Start cycling automatically. Default true. */
  autoAdvance?: boolean;
  /** Passed through to createUI (clock, storage, etc.). */
  ui?: UIOptions;
}

export interface Demo {
  ui: UI;
  /** Index of the current step (0 = join). */
  readonly step: number;
  readonly stepNames: readonly string[];
  next(): void;
  stop(): void;
}

const ME = "p1";
const MODES = ["last-block-standing", "king-of-the-hill", "dig-down"];
const STREAM_MS = 50;

export function runDemo(root: HTMLElement, options: DemoOptions = {}): Demo {
  const stepMs = options.stepMs ?? 5_000;
  const now = options.ui?.now ?? (() => Date.now());
  let lobby: ServerMsgOf<"lobby"> = fakeLobby(6);
  const tally: Record<string, number> = {};
  let myVote: string | undefined;
  let stream: ReturnType<typeof setInterval> | undefined;
  let auto: ReturnType<typeof setInterval> | undefined;
  let step = 0;

  const ui: UI = createUI(
    root,
    {
      onJoin: () => goto(1),
      onReady: (ready) => {
        lobby = { ...lobby, players: lobby.players.map((p) => (p.id === ME ? { ...p, ready } : p)) };
        send(lobby);
      },
      onVote: (modeId) => {
        if (myVote) tally[myVote] = Math.max(0, (tally[myVote] ?? 1) - 1);
        myVote = modeId;
        tally[modeId] = (tally[modeId] ?? 0) + 1;
        send({ t: "voteTally", votes: { ...tally } });
      },
    },
    { syncUrl: false, ...options.ui },
  );

  function send(msg: ServerMsg): void {
    ui.handleServerMsg(msg);
  }

  function stopStream(): void {
    if (stream !== undefined) clearInterval(stream);
    stream = undefined;
  }

  function setPhase(phase: ServerMsgOf<"lobby">["phase"], extra: Partial<ServerMsgOf<"lobby">> = {}): void {
    lobby = { ...lobby, phase, ...extra };
    send(lobby);
  }

  const steps: Array<{ name: string; run(): void }> = [
    { name: "join", run: () => ui.showScreen("join") },
    {
      name: "lobby",
      run: () => {
        lobby = { ...fakeLobby(6), round: 0 };
        send({ t: "welcome", playerId: ME, tick: 0, roomCode: "DEMO" });
        send(lobby);
      },
    },
    {
      name: "lobby (all ready)",
      run: () => {
        lobby = { ...lobby, players: lobby.players.map((p): LobbyPlayer => ({ ...p, ready: true })) };
        send(lobby);
      },
    },
    {
      name: "vote",
      run: () => {
        for (const k of Object.keys(tally)) delete tally[k];
        myVote = undefined;
        setPhase("voting");
        send({ t: "voteOptions", modeIds: MODES, endsAt: now() + stepMs });
        let n = 0;
        stopStream();
        stream = setInterval(() => {
          const id = MODES[n++ % 3]!;
          tally[id] = (tally[id] ?? 0) + 1;
          send({ t: "voteTally", votes: { ...tally } });
          if (n >= 5) stopStream();
        }, Math.max(100, stepMs / 6));
      },
    },
    {
      name: "round (HUD)",
      run: () => {
        setPhase("round", { round: Math.min(lobby.round + 1, lobby.totalRounds) });
        const t = now();
        send({ t: "roundStart", modeId: MODES[0]!, islandId: "sample", startsAt: t + 1500, endsAt: t + 1500 + 90_000 });
        const snaps = fakeSnapshots(4);
        const victims = ["p0", "p2", "p3"];
        let i = 0;
        stopStream();
        stream = setInterval(() => {
          send(snaps.next().value!);
          i++;
          if (i % 20 === 0) send({ t: "modeHud", data: { blocksLeft: 400 - i, alive: 4 - Math.floor(i / 40), leaderId: "p2" } });
          if (i % 30 === 15) {
            const victim = victims[Math.floor(i / 30) % victims.length] ?? "p0";
            send({ t: "event", event: { kind: "knockout", victimId: victim, byId: ME, cause: i % 60 === 15 ? "punch" : "thrown" } });
          }
          if (i === 40) send({ t: "event", event: { kind: "announce", text: "The island is crumbling!" } });
        }, STREAM_MS);
      },
    },
    {
      name: "results",
      run: () => {
        stopStream();
        const placements = ["p2", ME, "p0", "p3", "p4", "p5"];
        const points: Record<string, number> = {};
        placements.forEach((id, i) => (points[id] = [10, 7, 5, 3, 2, 1][i] ?? 0));
        lobby = { ...lobby, players: lobby.players.map((p) => ({ ...p, points: p.points + (points[p.id] ?? 0) })) };
        send({ t: "roundEnd", placements, points });
        setPhase("results");
      },
    },
    {
      name: "match end",
      run: () => {
        const standings = [...lobby.players]
          .map((p, i) => ({ id: p.id, points: p.points + 30 - i * 4 }))
          .sort((a, b) => b.points - a.points);
        send({ t: "matchEnd", standings });
        setPhase("matchEnd");
      },
    },
  ];

  function goto(i: number): void {
    step = ((i % steps.length) + steps.length) % steps.length;
    steps[step]!.run();
  }

  goto(0);
  if (options.autoAdvance ?? true) auto = setInterval(() => goto(step + 1), stepMs);

  return {
    ui,
    get step() {
      return step;
    },
    stepNames: steps.map((s) => s.name),
    next: () => goto(step + 1),
    stop(): void {
      stopStream();
      if (auto !== undefined) clearInterval(auto);
      auto = undefined;
      ui.destroy();
    },
  };
}
