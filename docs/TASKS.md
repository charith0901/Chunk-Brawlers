# Task board

Status: `todo` · `doing` · `review` · `done` · `blocked`. Owners update only the status column of their own rows. The Architect adds and removes rows.

## Phase 0: Foundation (Architect, sequential)

| ID | Task | Owner | Depends | Status |
|---|---|---|---|---|
| P0-1 | pnpm monorepo, TS, Vitest, package skeletons | Architect | — | done |
| P0-2 | Shared contracts + mocks + tests | Architect | P0-1 | done |
| P0-3 | AGENTS.md, GDD, contracts.md, briefs, this board | Architect | P0-2 | done |

## Phase 1: Parallel core: done 2026-11-29 (server now runs on the real VoxelWorld)

| ID | Task | Owner | Depends | Done when | Status |
|---|---|---|---|---|---|
| V-1 | Chunked storage + `loadIsland`/`serialize` | Voxel | P0 | island round-trips, chunk boundary tests (incl. negatives) | done |
| V-2 | `hit`/`tick` crack lifecycle for all block types | Voxel | V-1 | per-type tests; Crumbling→Air after `CRUMBLE_MS` | done |
| V-3 | TNT explosions + chain reactions, `drainExplosions` | Voxel | V-2 | chain test; no infinite loops | done |
| V-4 | `applyDeltas`, `onDelta`, chunk accessors; perf | Voxel | V-2 | 10k random hits < 5 ms/tick | done |
| V-5 | Optional `IWorld.onReset` listener fired by `loadIsland` (contract change first, by Architect) | Voxel | — | renderer rebuilds on same-island reload | todo |
| N-1 | Colyseus room `brawl`: join, welcome, lobby, room codes | Netcode | P0 | 2 sdk clients join the same code in a test | done |
| N-2 | Validate + relay input; 30 Hz tick, 20 Hz snapshot loop (stub movement) | Netcode | V-5 | Optional `IWorld.onReset` listener fired by `loadIsland` (contract change first, by Architect) | Voxel | — | renderer rebuilds on same-island reload | todo |
| N-1 | bad msgs dropped; snapshot rate test | done |
| N-3 | `worldInit` + `blockDelta` broadcast wired to `IWorld` (mock until V-4) | Netcode | N-2 | late joiner receives identical world | done |
| I-1 | Keyboard/mouse → `InputFrame` sampler at `INPUT_RATE` | Input | P0 | unit tests with synthetic key events | done |
| I-2 | Camera-relative move resolution + pointer-lock yaw | Input | I-1 | move vector tests, length ≤ 1 | done |
| U-1 | Join-by-link screen (name entry, `?room=` parsing, copy link) | UI | P0 | DOM tests with happy-dom/jsdom | done |
| U-2 | Lobby screen from `ServerMsg.lobby` (mock `fakeLobby`) | UI | U-1 | renders players, ready state, host | done |
| U-3 | HUD: knockback %, timer, killfeed from `event`, `modeHud` | UI | U-2 | renders from mock messages | done |

## Phase 2: Layer two: done 2026-11-29

| ID | Task | Owner | Depends | Done when | Status |
|---|---|---|---|---|---|
| R-1 | three.js scene, sky, lights, camera follow | Rendering | P0 | client-app shows the sample island | done |
| R-2 | Chunk mesher (face culling) + dirty-chunk remesh on `onDelta` | Rendering | V-4 | mesh-face-count tests; remesh < 2 ms/chunk | done |
| R-3 | Crack overlays per stage, crumble shake, break particles | Rendering | R-2 | visible with `fakeBlockDeltaStream` | done |
| R-4 | Procedural voxel characters, anim states, ghost cube | Rendering | R-1 | driven by `fakeSnapshots` | done |
| G-1 | Rapier world from `IWorld` (chunk colliders, rebuild on delta) | Gameplay | V-4 | falling-through-broken-block test | done |
| G-2 | `stepPlayer(state, input, dt)`: move, jump, double-jump, glass friction | Gameplay | G-1 | deterministic step tests | done |
| G-3 | Punch: hit players (knockback scaling) and blocks | Gameplay | G-2 | knockback grows with % | done |
| G-4 | Grab & throw players/blocks; thrown block impact `hit` | Gameplay | G-3 | throw-lands-and-cracks test | done |

## Phase 3: First playable (playable 2026-11-29)

| ID | Task | Owner | Depends | Done when | Status |
|---|---|---|---|---|---|
| M-1 | Round manager logic: vote → round → results → best of 5 (pure, testable) | Modes | G-2 | full fake-match test | done |
| M-2 | Last Block Standing + shrinking ring | Modes | M-1 | last alive wins; ring breaks edge blocks | done |
| N-4 | Server integrates world + gameplay + modes (authoritative); fills serverTime, voteOptions.modes, roundStart.modeName; forwards thrown/projectileEnd/punchHit/knockout events (needs Gameplay to add projectileId to SimEvent "thrown") | Netcode | M-2, G-4 | — | done |
| N-5 | Snapshot bandwidth: drop static fields (name/skin → lobby), omit defaults, quantize floats, encode once per tick | Netcode | N-4 | QA soak < 20 KB/s per client with 8 bots | done |
| A-1 | client-app wiring: net + prediction + render + input + ui | Architect | N-4, R-4, I-2, U-3 | 2 browser tabs can brawl | done |
| Q-1 | Bot clients (`@colyseus/sdk`), 8 bots random inputs | QA | N-3 | bots run 5 min headless | done |
| Q-2 | Desync checker: every bot's world hash == server's | QA | Q-1 | **8 bots, 5 min, 0 desyncs** | done |
| Q-3 | Bandwidth + tick-time report | QA | Q-1 | < 20 KB/s per client, tick < 8 ms | done (soak: 0 desyncs, 7.1 KB/s, tick p95 4.2 ms) |

## Phase 4: Expand (backlog)

Ground pound, dive · mobile joystick/buttons + auto-aim · each further minigame (one task each) · islands · cosmetics · results replay.
