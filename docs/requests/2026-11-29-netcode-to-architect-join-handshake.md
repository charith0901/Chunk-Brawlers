# Document the join handshake and room-code options in contracts.md
- From: Netcode
- To: Architect
- Status: done (Architect, 2026-11-29): added as "Joining a room (handshake)" in docs/contracts.md.
- Blocking: no (the server already works this way; client-app, QA bots and UI need to know)

## What I need
No type changes, just these points added to the "Message flow" section of `docs/contracts.md`:

1. **Room codes go in the Colyseus join options**, not in a ClientMsg:
   - Host: `client.create("brawl", {})`. The server picks a 4-letter code (letters only, no I/L/O) and returns it in `welcome.roomCode`. `create("brawl", { code: "ABCD" })` asks for a specific code and fails if it is malformed or taken.
   - Friends: `client.join("brawl", { code: "ABCD" })` (or `joinOrCreate` with a code). Every connection except a room's first must present the matching code, otherwise auth fails (a codeless `joinOrCreate` can't land a stranger in a private room).
2. **`welcome` answers the `join` ClientMsg, not the socket join.** The SDK drops messages that arrive before `onMessage` handlers are registered, so the client:
   connects → registers its handlers → sends `{ t: "join", name, skin? }` → receives `welcome`, `worldInit`, then `lobby`.
   Until `join` is sent, the connection isn't a player: it gets no snapshots, its other messages are dropped, and it is kicked after 10 s.
3. `snapshot.ackSeq` is `-1` until the server has processed that client's first input.
4. Player ids are `p1`, `p2`, … in join order, per room. Host = the earliest player still present.
5. Input frames with `seq ≤` the last accepted seq are dropped, and the server processes at most one input frame per tick (it queues up to 8).

## Why
client-app (A-1), QA bots (Q-1) and UI build against the contract doc. Without point 2 a client that expects `welcome` right after `joinOrCreate` resolves will wait forever.

## Workaround meanwhile
The behaviour is implemented in `packages/server/src/BrawlRoom.ts` / `Match.ts` and exercised by `packages/server/src/testing/netClient.ts` (a reference client for QA).
