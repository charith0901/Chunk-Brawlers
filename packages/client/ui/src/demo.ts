/**
 * runDemo(root): cycles every screen using mock server traffic, no server needed.
 * Interactive too: Join/Create, Ready and Vote clicks are echoed back like a fake server would,
 * and so are the U-7 host controls (room settings, kick, Start) and profile saves.
 *
 *   import { runDemo } from "@cb/ui";
 *   const demo = runDemo(document.getElementById("ui")!);
 *   // demo.next() to skip ahead, demo.stop() to tear down.
 */
import { defaultRoomSettings, sanitizeRoomSettings, type LobbyPlayer, type ServerMsg, type ServerMsgOf } from "@cb/shared";
import { fakeLobby, fakeSnapshots } from "@cb/shared/mocks";
import { MOCK_HUD, MOCK_HUD_MODES } from "./mockHud.js";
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
const MODES: readonly string[] = MOCK_HUD_MODES;
const STREAM_MS = 50;

export function runDemo(root: HTMLElement, options: DemoOptions = {}): Demo {
  const stepMs = options.stepMs ?? 5_000;
  const now = options.ui?.now ?? (() => Date.now());
  const freshLobby = (): ServerMsgOf<"lobby"> => ({ ...fakeLobby(6), round: 0, settings: defaultRoomSettings(MODES) });
  let lobby: ServerMsgOf<"lobby"> = freshLobby();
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
      onRoomSettings: (partial) => {
        if (!lobby.settings) return;
        const settings = sanitizeRoomSettings(partial, lobby.settings, MODES, lobby.players.length);
        lobby = { ...lobby, settings, totalRounds: settings.rounds };
        send(lobby);
      },
      onKick: (playerId) => {
        lobby = { ...lobby, players: lobby.players.filter((p) => p.id !== playerId) };
        send(lobby);
      },
      onStart: () => goto(steps.findIndex((s) => s.name === "vote")),
      onProfile: ({ name, skin }) => {
        lobby = { ...lobby, players: lobby.players.map((p) => (p.id === ME ? { ...p, name, skin } : p)) };
        send(lobby);
      },
    },
    { syncUrl: false, ...options.ui },
  );

  function send(msg: ServerMsg): void {
    ui.handleServerMsg(msg);
  }

  const pending = new Set<ReturnType<typeof setTimeout>>();
  function setTimeoutTracked(fn: () => void, ms: number): void {
    const id = setTimeout(() => {
      pending.delete(id);
      fn();
    }, ms);
    pending.add(id);
  }

  function stopStream(): void {
    if (stream !== undefined) clearInterval(stream);
    stream = undefined;
    for (const id of pending) clearTimeout(id);
    pending.clear();
  }

  function setPhase(phase: ServerMsgOf<"lobby">["phase"], extra: Partial<ServerMsgOf<"lobby">> = {}): void {
    lobby = { ...lobby, phase, ...extra };
    send(lobby);
  }

  const steps: Array<{ name: string; run(): void }> = [
    { name: "join", run: () => ui.showScreen("join") },
    {
      // Guest view: p0 hosts, so the room settings show as a read-only summary.
      name: "lobby (guest: settings summary)",
      run: () => {
        lobby = freshLobby();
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
      // Host view: settings editor, kick buttons and Start.
      name: "lobby (host: settings editor)",
      run: () => {
        lobby = { ...lobby, hostId: ME };
        send(lobby);
      },
    },
    {
      name: "settings panel",
      run: () => ui.openSettings("profile"),
    },
    {
      name: "vote",
      run: () => {
        for (const k of Object.keys(tally)) delete tally[k];
        myVote = undefined;
        setPhase("voting");
        send({ t: "voteOptions", modeIds: [...MODES], endsAt: now() + stepMs });
        let n = 0;
        stopStream();
        stream = setInterval(() => {
          const id = MODES[n++ % MODES.length]!;
          tally[id] = (tally[id] ?? 0) + 1;
          send({ t: "voteTally", votes: { ...tally } });
          if (n >= 5) stopStream();
        }, Math.max(100, stepMs / 6));
      },
    },
    {
      // Guest view of a host-picks vote: cards are locked; the host's pick lights up.
      name: "vote (host picks)",
      run: () => {
        for (const k of Object.keys(tally)) delete tally[k];
        myVote = undefined;
        stopStream();
        lobby = { ...lobby, hostId: "p0", settings: lobby.settings && { ...lobby.settings, selection: "host" } };
        setPhase("voting");
        send({ t: "voteOptions", modeIds: [...MODES], endsAt: now() + 120_000, hostPicks: true });
        setTimeoutTracked(() => send({ t: "voteTally", votes: { "king-of-the-hill": 1 } }), Math.min(1_000, stepMs / 3));
      },
    },
    // One HUD step per Phase 4 mode HUD shape (U-4, plus U-6: teams, inventory, fuse), so each can be
    // checked in a browser.
    ...MOCK_HUD_MODES.map((modeId, k) => ({
      name: `round (HUD: ${modeId})`,
      run: () => {
        // Same round number for all HUD steps: they stand in for one round.
        if (k === 0) setPhase("round", { round: Math.min(lobby.round + 1, lobby.totalRounds) });
        const t = now();
        const lead = k === 0 ? 1500 : 0;
        send({ t: "roundStart", modeId, islandId: "sample", startsAt: t + lead, endsAt: t + lead + 90_000 });
        const snaps = fakeSnapshots(4);
        const victims = ["p0", "p2", "p3"];
        const hud = MOCK_HUD[modeId];
        let i = 0;
        let meteor = 0;
        stopStream();
        send({ t: "modeHud", data: hud(0) });
        stream = setInterval(() => {
          send(snaps.next().value!);
          i++;
          if (i % 4 === 0) send({ t: "modeHud", data: hud(i) });
          if (i % 30 === 15) {
            const victim = victims[Math.floor(i / 30) % victims.length] ?? "p0";
            send({ t: "event", event: { kind: "knockout", victimId: victim, byId: ME, cause: i % 60 === 15 ? "punch" : "thrown" } });
          }
          if (modeId === "meteor-shower" && i % 20 === 5) {
            const id = ++meteor;
            const at = now() + 1_200;
            send({ t: "event", event: { kind: "hazardWarning", id, hazard: "meteor", pos: [id % 7, 10, id % 5], radius: 2, impactAt: at } });
            setTimeoutTracked(() => send({ t: "event", event: { kind: "hazardImpact", id, hazard: "meteor", pos: [id % 7, 10, id % 5], radius: 2 } }), 1_200);
          }
          if (i === 40 && k === 0) send({ t: "event", event: { kind: "announce", text: "The island is crumbling!" } });
        }, STREAM_MS);
      },
    })),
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
    ui.closeSettings();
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
