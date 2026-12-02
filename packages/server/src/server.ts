/**
 * Server bootstrap: a Colyseus Server on WebSocketTransport with the `brawl` room defined.
 * Used by main.ts (dev/prod) and by tests (random port, clean shutdown).
 */
import type { AddressInfo } from "node:net";
import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { ROOM_NAME, SERVER_PORT } from "@cb/shared";
import { initPhysics } from "@cb/gameplay";
import { BrawlRoom, defaultRoomDeps, type BrawlRoomDeps } from "./BrawlRoom.js";
import { RoomCodeRegistry } from "./roomCode.js";
import { createStaticHttpServer } from "./staticFiles.js";

export interface BrawlServerOptions extends Partial<Omit<BrawlRoomDeps, "codes">> {
  /** Port to listen on. 0 = pick a free port. Default SERVER_PORT. */
  port?: number;
  host?: string;
  /** Seed for room codes. */
  codeSeed?: number;
  /** Print the Colyseus banner. Default false. */
  greet?: boolean;
  /** Install SIGINT/SIGTERM handlers (main.ts only). Default false. */
  handleSignals?: boolean;
  /** Serve the built client from this directory on the same port (production). */
  staticDir?: string;
}

export interface BrawlServer {
  server: Server;
  port: number;
  deps: BrawlRoomDeps;
  close(): Promise<void>;
}

export async function startBrawlServer(opts: BrawlServerOptions = {}): Promise<BrawlServer> {
  const { port = SERVER_PORT, host, codeSeed = Date.now() >>> 0, greet = false, handleSignals = false, staticDir, ...depOverrides } = opts;
  await initPhysics(); // Rapier WASM, needed by every Match's Sim
  const deps = defaultRoomDeps({ ...depOverrides, codes: new RoomCodeRegistry(codeSeed) });

  const server = new Server({
    transport: new WebSocketTransport(staticDir ? { server: createStaticHttpServer(staticDir) } : {}),
    greet,
    gracefullyShutdown: handleSignals,
  });
  server.define(ROOM_NAME, BrawlRoom, { deps }).filterBy(["code"]);

  await server.listen(port, host);
  const address = server.transport.server?.address() as AddressInfo | null;
  const actualPort = address?.port ?? port;

  let closed: Promise<void> | undefined;
  return {
    server,
    port: actualPort,
    deps,
    close() {
      closed ??= server.gracefullyShutdown(false);
      return closed;
    },
  };
}
