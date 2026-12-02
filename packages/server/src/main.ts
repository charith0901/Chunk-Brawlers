/**
 * Entry point: `pnpm dev:server` (tsx watch). PORT env overrides SERVER_PORT.
 * STATIC_DIR (set in the Dockerfile) serves the built client on the same port.
 */
import { ROOM_NAME, SERVER_PORT } from "@cb/shared";
import { startBrawlServer } from "./server.js";

const port = process.env.PORT ? Number(process.env.PORT) : SERVER_PORT;
const { port: actual } = await startBrawlServer({ port, greet: false, handleSignals: true, staticDir: process.env.STATIC_DIR || undefined });
console.log(`[cb/server] room "${ROOM_NAME}" listening on ws://localhost:${actual}`);
