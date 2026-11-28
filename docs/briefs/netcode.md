# Brief: Netcode / Server agent

ROLE: Netcode agent for Chunk Brawlers.
READ FIRST: AGENTS.md, docs/contracts.md (Message flow), packages/shared/src/{protocol,player,world,mode,constants}.ts
YOU OWN: packages/server/ only.
INSTALLED: @colyseus/core ^0.18, @colyseus/ws-transport ^0.18, tsx (dev), @colyseus/sdk (dev, for tests). The `colyseus` meta-package is deliberately NOT used, because it pulls a git-hosted uWebSockets dependency that the supply-chain policy blocks.

GOAL (Phase 1: N-1…N-3):
- `src/main.ts`: start a Colyseus `Server` with `WebSocketTransport` on `SERVER_PORT`, define room `ROOM_NAME`. Add a `"dev": "tsx watch src/main.ts"` script.
- `BrawlRoom`: `maxClients = MVP_MAX_PLAYERS`. Rooms are joined by a 4-letter **room code** (filter on `code` in `joinOrCreate`/`create` options). Generate codes from a seeded RNG and avoid ambiguous letters.
- All messages are JSON objects matching `ClientMsg`/`ServerMsg`. The Colyseus message type = `t`. Validate every incoming message with `isClientMsg`, then drop it and count it if it fails. Rate-limit input to about 2× `INPUT_RATE`.
- On join: `welcome`, `worldInit`, then broadcast `lobby`. On leave: broadcast `lobby`, and hand host to the next player.
- A fixed-step loop at `TICK_RATE` (accumulator, not setInterval drift) and a `snapshot` every 1/`SNAPSHOT_RATE`, with a per-client `ackSeq`. Movement is a stub in Phase 1 (integrate `move` × `PHYSICS.moveSpeed`). Gameplay replaces it in N-4.
- World: depend on `IWorld` only. Until @cb/world is ready, use a small local stub in `src/testing/`. Broadcast `blockDelta` only on ticks with changes. A late joiner's `worldInit` must reproduce the current world exactly (send the island plus the accumulated deltas, or a fresh serialize plus the current stages).
- Keep the room logic separate from Colyseus where practical (a pure `Match` class that the room drives), so Modes and QA can test it without sockets.

DONE WHEN:
- Tests start a real server on a random port and connect 2–3 `@colyseus/sdk` clients. They check: same-code joins share a room, the welcome/worldInit/lobby order, malformed messages are dropped without crashing, the snapshot rate stays within ±10% over 2 s, and the late-joiner world matches.
- `pnpm typecheck && pnpm test` green.

PHASE 3 (N-4, later): replace the stub movement with `@cb/gameplay`, run the `@cb/modes` round manager, and emit `event` messages.
DO NOT: put game rules (damage, knockback, scoring) in the server, because those belong to gameplay and modes. Don't edit shared/, and don't trust any client value without validating it.
