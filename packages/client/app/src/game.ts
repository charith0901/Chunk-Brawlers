/**
 * OWNER: Architect. A-1: the real game client. Wires network ↔ world mirror ↔ prediction ↔ render ↔ input ↔ UI.
 *
 *   UI join screen ──onJoin──▶ Colyseus create/join (room code in options) ──▶ send {t:"join"}
 *   server msgs ──▶ decode packed snapshots ──▶ world mirror / renderer / predictor / UI
 *   input sampler (30 Hz) ──▶ send {t:"input"} + predict locally
 *   rAF ──▶ renderer.setLocalPlayer(predicted) + setLook + frame
 *
 * Server URL: ?server=ws://host:port if given; otherwise the page's own origin when it is served on the
 * default port (production: the server hosts the built client, e.g. on Fly.io), else ws://<page host>:2567 (dev).
 */
import { Client, type Room } from "@colyseus/sdk";
import {
  ROOM_NAME,
  SERVER_PORT,
  emptyInput,
  isServerMsg,
  isWireSnapshot,
  unpackSnapshot,
  type ClientMsg,
  type InputFrame,
  type MatchPhase,
  type ModeHudData,
  type PlayerState,
  type ServerMsg,
} from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { VoxelWorld } from "@cb/world";
import { Predictor, createSim, initPhysics, type Sim } from "@cb/gameplay";
import { createRenderer } from "@cb/render";
import { TouchControls, createInputForDevice, startSampling } from "@cb/input";
import { createUI, type JoinRequest } from "@cb/ui";

export interface GameClient {
  dispose(): void;
}

function serverUrl(): string {
  const fromQuery = new URLSearchParams(location.search).get("server");
  if (fromQuery) return fromQuery;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  if (location.hostname && location.port === "") return `${proto}://${location.host}`;
  return `${proto}://${location.hostname || "localhost"}:${SERVER_PORT}`;
}

export function startGame(appEl: HTMLElement, uiEl: HTMLElement): GameClient {
  const physicsReady = initPhysics();

  // The client's mirror of the server world. Only ever changed by server messages.
  const world = new VoxelWorld();
  world.loadIsland(makeSampleIsland()); // backdrop behind the join screen
  const renderer = createRenderer(appEl, world);
  // Keyboard/mouse on desktop, on-screen joystick + buttons on touch devices (?input=touch|keyboard to force).
  const forced = new URLSearchParams(location.search).get("input");
  const input = createInputForDevice(renderer.canvas, document.body, {
    mode: forced === "touch" || forced === "keyboard" ? forced : "auto",
  });
  const touch = input instanceof TouchControls ? input : null;
  if (touch) {
    document.documentElement.classList.add("cb-touch"); // UI keeps its HUD out of the control zones
    touch.setVisible(false); // shown once we're in a room (keeps the join form clear)
  }

  let room: Room | null = null;
  let myId: string | null = null;
  let phase: MatchPhase = "lobby";
  let clockOffset = 0; // serverTime - Date.now()
  let sim: Sim | null = null;
  let predictor: Predictor | null = null;
  const meta = new Map<string, { name: string; skin: string }>();
  let joining = false;
  /** Server's count of my placeable blocks (Builder Panic), fed to prediction. */
  let myInventory: number | undefined;

  const ui = createUI(
    uiEl,
    {
      onJoin: (req) => void join(req),
      onReady: (ready) => send({ t: "ready", ready }),
      onVote: (modeId) => send({ t: "vote", modeId }),
      // Room customization (host-only on the server) and personal settings.
      onRoomSettings: (settings) => send({ t: "roomSettings", settings }),
      onKick: (playerId) => send({ t: "kick", playerId }),
      onStart: () => send({ t: "start" }),
      onProfile: ({ name, skin }) => send({ t: "profile", name, skin }),
      onGraphics: (g) => renderer.setGraphics(g),
    },
    { now: () => Date.now() + clockOffset },
  );
  renderer.setGraphics(ui.settings.graphics); // saved quality / screen shake

  function send(msg: ClientMsg): void {
    room?.send(msg.t, msg);
  }

  async function join(req: JoinRequest): Promise<void> {
    if (joining || room) return;
    joining = true;
    try {
      const client = new Client(serverUrl());
      room = req.roomCode ? await client.join(ROOM_NAME, { code: req.roomCode }) : await client.create(ROOM_NAME, {});
    } catch (err) {
      console.warn("[cb] join failed", err);
      // onAuth errors arrive as SDK ServerError code 525 with the server's message (server JOIN_ERRORS).
      const e = err as { code?: number; message?: string };
      const kind =
        e.message === "Room is full" ? "full"
        : e.message === "Room is locked" ? "locked"
        : req.roomCode ? "notFound"
        : "unreachable";
      ui.showJoinError(kind, req.roomCode);
      return;
    } finally {
      joining = false;
    }
    // Handshake (docs/contracts.md): register handlers first, then send join.
    room.onMessage("*", (type: string | number, payload: unknown) => onServer(type, payload));
    room.onLeave((code: number) => {
      console.info("[cb] left room", code);
      room = null;
      myId = null;
      predictor = null;
      sim?.dispose();
      sim = null;
      touch?.setVisible(false);
      renderer.setModeVisuals(null);
      // 4000 (CONSENTED) = kicked or join timeout: the UI already shows why (kick announce). Otherwise say so.
      if (ui.screen !== "join") ui.showScreen("join"); // after a kick the UI is already there, with its message
      if (code !== 4000) ui.showError("Disconnected from the server. Join again to keep playing.");
    });
    send({ t: "join", name: req.name, skin: ui.settings.skin });
  }

  async function ensurePredictor(me: PlayerState): Promise<void> {
    if (predictor || !myId) return;
    await physicsReady;
    if (predictor || !myId) return;
    sim = createSim(world, { authoritative: false });
    predictor = new Predictor(sim, myId, me.pos);
    sim.setState(myId, me);
  }

  function onServer(type: string | number, payload: unknown): void {
    // Snapshots travel packed (N-5); names/skins come from the lobby.
    const raw = type === "snapshot" && isWireSnapshot(payload) ? unpackSnapshot(payload, (id) => meta.get(id)) : payload;
    if (!isServerMsg(raw)) return;
    const msg: ServerMsg = raw;

    switch (msg.t) {
      case "welcome":
        myId = msg.playerId;
        touch?.setVisible(true);
        if (msg.serverTime !== undefined) clockOffset = msg.serverTime - Date.now();
        renderer.setServerClockOffset(clockOffset);
        break;
      case "worldInit":
        world.loadIsland(msg.island);
        world.applyDeltas(msg.deltas);
        renderer.reloadWorld(msg.island.theme);
        sim?.rebuildTerrain();
        break;
      case "blockDelta":
        world.applyDeltas(msg.changes); // renderer + client sim terrain follow via world.onDelta
        break;
      case "modeHud": {
        const hud = msg.data as ModeHudData;
        renderer.setModeVisuals(hud.visuals ?? null);
        // Builder Panic: the touch Build button shows only while you have blocks.
        myInventory = myId ? hud.inventory?.[myId] : undefined;
        touch?.setInventory(myInventory);
        if (myId && sim?.hasPlayer(myId)) sim.setInventory(myId, myInventory ?? 0);
        break;
      }
      case "roundStart":
        myInventory = undefined;
        touch?.setInventory(undefined);
        break;
      case "roundEnd":
        renderer.setModeVisuals(null);
        touch?.setInventory(undefined);
        break;
      case "lobby":
        phase = msg.phase;
        if (phase === "lobby" || phase === "voting") renderer.setModeVisuals(null);
        for (const p of msg.players) meta.set(p.id, { name: p.name, skin: p.skin });
        break;
      case "snapshot": {
        if (msg.serverTime !== undefined) {
          // Smooth the clock offset (snapshots arrive with jitter).
          clockOffset += (msg.serverTime - Date.now() - clockOffset) * 0.1;
          renderer.setServerClockOffset(clockOffset);
        }
        renderer.setPlayers(msg.players, myId);
        const me = myId ? msg.players.find((p) => p.id === myId) : undefined;
        if (me) {
          if (predictor) predictor.reconcile(me, msg.ackSeq, myInventory);
          else void ensurePredictor(me);
        }
        break;
      }
      case "event":
        renderer.onEvent(msg.event);
        break;
      default:
        break;
    }
    ui.handleServerMsg(msg);
  }

  // Inputs: sample at INPUT_RATE, send, and predict locally with the same frame.
  const stopSampling = startSampling(input, () => input.getLook().yaw, (sampled) => {
    if (!room || !myId) return;
    // Movement is frozen server-side during the countdown; mirror that so prediction doesn't rubber-band.
    const frame: InputFrame = phase === "countdown" ? { ...emptyInput(sampled.seq), yaw: sampled.yaw } : sampled;
    send({ t: "input", ...frame });
    predictor?.predict(frame);
  });

  // Render loop.
  let raf = 0;
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(100, now - last);
    last = now;
    renderer.setLocalPlayer(predictor ? predictor.state : null);
    const look = input.getLook();
    renderer.setLook(look.yaw, look.pitch);
    renderer.frame(dt);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  console.info(`[cb] game client ready; server ${serverUrl()}`);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      stopSampling();
      void room?.leave(true);
      input.dispose();
      ui.destroy();
      sim?.dispose();
      renderer.dispose();
    },
  };
}
