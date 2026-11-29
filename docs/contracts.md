# Contracts (readable version)

The source of truth is `packages/shared/src/`. If this file and the code disagree, the code wins. Tell the Architect so this file gets fixed.

| File | What | Used by |
|---|---|---|
| `constants.ts` | Chunk size, tick rates, `CRUMBLE_MS`, `PHYSICS`, `COMBAT`, `MATCH` tuning | everyone |
| `blocks.ts` | `BlockType`, `CrackStage`, `BLOCK_DEFS`, `stageForDamage()` | world, render, gameplay, modes, server |
| `coords.ts` | `Vec3`, chunk/local conversions, `chunkKey()` | world, render, gameplay, server |
| `island.ts` | `IslandJson` (RLE format), encode/decode helpers | world, server, modes |
| `world.ts` | `IWorld` interface, `BlockDelta`, `HitCause` | world (implements), render, gameplay, modes, server |
| `player.ts` | `PlayerState`, `InputFrame` | gameplay, server, render, input, ui, modes |
| `protocol.ts` | `ClientMsg`, `ServerMsg`, runtime guards, `ROOM_NAME` | server, client-app, input, ui, qa |
| `mode.ts` | `GameMode`, `ModeContext` | modes (implements), server (calls) |
| `rng.ts` | `createRng(seed)`, the deterministic PRNG | server, modes, qa |
| `mocks/` | `makeSampleIsland`, `fakeBlockDeltaStream`, `fakeSnapshots`, `fakeLobby`, `take` | all client agents, tests |

## Blocks and destruction

```
Solid ──hit──▶ Cracked ──hit…──▶ Crumbling ──CRUMBLE_MS──▶ Air
                (skipped when hitsToBreak = 1)  (still solid)   (TNT: explode r=2, power 3)
```

- The world stores a hidden **damage** count per block. `stageForDamage(type, damage)` gives the visible stage.
- `hit(x,y,z,power,cause)` adds `power` damage and returns the immediate stage changes. A block that reaches Crumbling is scheduled to turn into Air. The Air transition and any TNT explosions come out of `tick(dtMs)`.
- An explosion calls `hit` on every block within `explodeRadius` with `explodePower`. TNT caught in it chains.
- Bedrock and Air ignore hits.

### `BlockDelta`, the only block data on the wire
`[x, y, z, type, stage]`, using integer world coordinates. `type = Air` means the block is gone (stage is then `Solid` and ignored).

## Island format

`IslandJson`: `size` and `origin` define a bounding box. `rle` holds `[count, type]` pairs, iterated **x fastest, then z, then y**. Also `spawns[]` and optional `markers` (for example `peak`). Use `decodeIslandRle` / `encodeIslandRle`, and never hand-roll the order.

## Message flow

```
client                                   server
  │── join {name, skin?} ──────────────────▶│
  │◀── welcome {playerId, tick, roomCode} ──│
  │◀── worldInit {island, deltas} ──────────│   full state once (deltas = damage already applied)
  │◀── lobby {phase, players, hostId…} ─────│   on any lobby change
  │── input {seq, move, yaw, buttons} ─────▶│   30 Hz
  │◀── snapshot {tick, ackSeq, players} ────│   20 Hz; ackSeq = your last processed input
  │◀── blockDelta {tick, changes} ──────────│   only on ticks with changes
  │◀── event {knockout|explosion|…} ────────│   for VFX, sounds and the killfeed
  │◀── voteOptions → (vote) → voteTally ────│
  │◀── roundStart / modeHud / roundEnd ─────│
  │◀── matchEnd {standings} ────────────────│
```

### Joining a room (handshake)
1. **Room codes are Colyseus join options**, not a ClientMsg. The host calls `client.create("brawl", {})`, and the server picks a 4-letter code (no I/L/O) and returns it in `welcome.roomCode`. `create("brawl", { code })` asks for a specific code, and fails if that code is malformed or taken. Friends call `client.join("brawl", { code: "ABCD" })`. Everyone after a room's first connection must give the matching code.
2. **`welcome` answers the `join` ClientMsg, not the socket connection.** The client connects, registers its `onMessage` handlers, sends `{t:"join", name}`, and then receives `welcome`, `worldInit` and `lobby`. Until it sends `join`, the connection isn't a player: it gets no snapshots, its other messages are dropped, and it's kicked after 10 s.
3. `snapshot.ackSeq` is `-1` until the server has processed that client's first input. Client `seq` starts at 1.
4. Player ids are `p1`, `p2`, … in join order, per room. The host is the earliest player still present.
5. Inputs with `seq ≤` the last accepted seq are dropped. The server uses at most one input frame per tick and queues up to 8, rate-limited to 2× `INPUT_RATE`.

### Room customization
- The host (`lobby.hostId`) may send `roomSettings` (lobby phase only). The server merges it with `sanitizeRoomSettings` and broadcasts `lobby` with `settings`.
- `kick` and `start` are host only. `start` works when `settings.hostCanStart` is on, even if not everyone is ready.
- `maxPlayers` and `locked` are enforced when someone joins. Colyseus join errors come back to the client, which maps them to "Room is full" or "Room is locked".
- `profile {name?, skin?}` changes your look outside rounds. Skins use the `shared/skins.ts` format; anything invalid is replaced by the server.

- Colyseus message type = the `t` field, e.g. `room.send("input", msg)` / `room.onMessage("snapshot", …)`. Send the whole object, including `t`.
- The server runs **`isClientMsg`** on every incoming message and drops anything that fails.
- **Clock:** `endsAt`, `startsAt` and `serverTime` are server epoch ms (`Date.now()` on the server). `welcome` and `snapshot` carry `serverTime`, so clients keep `offset = serverTime - Date.now()` and count down against `Date.now() + offset`.
- `voteOptions.modes` and `roundStart.modeName` carry display names. `roundEnd.points` holds the points awarded **this round**, and the running totals are in `lobby.players[].points`.
- **Packed snapshots (N-5):** `ServerMsg` "snapshot" is the *logical* message (`players: PlayerState[]`). On the wire the server sends `WireSnapshot` (`shared/snapshot.ts`): quantised integer tuples with no name or skin, about 30 B per player. Clients call `unpackSnapshot(wire, id => lobbyMeta.get(id))` before using it. Names and skins come from `lobby`.
- **`worldInit.tick`** is the last server tick fully simulated before that island state. QA uses it to order reloads against checkpoints.
- **Starting a match:** when every joined player in the lobby has sent `ready: true`, the server calls `MatchFlow.start()` (minimum 1 player, so you can practise alone). Ready flags reset when a match starts. During `countdown` the server freezes movement, and clients send neutral input so prediction doesn't rubber-band.
- **Thrown things:** snapshots don't describe projectiles, so the server forwards `event {kind:"thrown", projectileId, pos, vel, blockType?|targetId?}` and `event {kind:"projectileEnd"}`. Clients simulate the arc locally.
- **Reloading the world:** `IWorld.loadIsland` doesn't fire `onDelta`. After any `worldInit`, client-app must call `renderer.reloadWorld()`. Gameplay and the server must call `sim.rebuildTerrain()`.
- **Gameplay tuning:** the values `PHYSICS`/`COMBAT` lack (ground accel, coyote time, stun, carry/escape, explosion knockback) live in `@cb/gameplay`'s `TUNING`. Server and client both import it, so prediction agrees.
- Ground pound is not a separate input. It is `punch` while not grounded, and the server works it out.

## Player state

`PlayerState`: `pos` (feet), `vel`, `yaw`, `status` (`alive` / `ghost` / `spectating`), `knockback` %, `holding`, `heldBy`, `anim`, `grounded`, `skin`.

**Prediction:** the client applies its own `InputFrame`s locally using the same `@cb/gameplay` step and `PHYSICS` constants. When a snapshot arrives, it rewinds to the server state, drops inputs with `seq ≤ ackSeq`, and replays the rest. Remote players are interpolated about 100 ms behind.

## Game modes

The server's round manager owns a `ModeContext` and calls `setup` → (`onTick`, `onPlayerFell`, `onKnockout?`)… → `isFinished` / timeout → `getPlacements`. **Mode HUD and visuals (Phase 4):** modes send `ctx.setHud(data)` following `ModeHudData` (`visuals` for the renderer: ring, zone, goal, hazardLevel; plus `scores`, `scoreLabel`, `scoreTarget`, `status`, `highlightId`). Telegraphed hazards go out through `ctx.emitEvent({kind:"hazardWarning"...})` and later `hazardImpact`. Client-app passes `modeHud.data.visuals` to the renderer, and the UI shows the rest.

**Batch 2 mode powers:** `ModeContext` optionally offers `blast`, `giveBlock`, `clearHolding`, `setInventory`/`getInventory` and `setCatchable`. The server implements them on top of the gameplay Sim, and test fakes may stub them. The server forwards selected gameplay events (`caught`, `projectileEnd`, `placed`, `punchHit`) to `GameMode.onSimEvent`. `InputFrame.place` is optional; a missing value means false.

Modes may implement optional `getPlacementTiers` so tied players share points. `@cb/modes`' `MatchFlow` drives all of this: the server implements its `MatchHost` and broadcasts what `flow.drain()` returns. Modes affect the game only through `ModeContext` helpers (`eliminate`, `teleport`, `addScore`, `setHud`, `announce`, `endRound`) and `ctx.world`. They never import server code.

## Changing a contract

Only the Architect does this. Steps: edit shared, update its header's "DEPENDED ON BY" line if needed, update this doc, run `pnpm typecheck && pnpm test`, and name the affected agents in the commit message.
