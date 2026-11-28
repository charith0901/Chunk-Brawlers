/** Entry point: `pnpm dev:server` (tsx watch). PORT env overrides SERVER_PORT. */
import { ROOM_NAME, SERVER_PORT } from "@cb/shared";
import { startBrawlServer } from "./server.js";

const port = process.env.PORT ? Number(process.env.PORT) : SERVER_PORT;
const { port: actual } = await startBrawlServer({ port, greet: false, handleSignals: true });
console.log(`[cb/server] room "${ROOM_NAME}" listening on ws://localhost:${actual}`);
