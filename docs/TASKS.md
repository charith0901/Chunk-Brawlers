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

## Phase 4: Expand

Batch 1 (parallel, no new mechanics; contracts: `ModeHudData`/`ModeVisuals` in shared/mode.ts, GameEvent `hazardWarning`/`hazardImpact`, optional `ModeContext.emitEvent`):

| ID | Task | Owner | Depends | Done when | Status |
|---|---|---|---|---|---|
| M-3 | King of the Crumbling Hill (+ hill island with `peak` marker) | Modes | P4 contracts | scoring on zone, contested rule, hill erodes; tests | done |
| M-4 | Meteor Shower (+ island): telegraphed hazards via emitEvent, craters | Modes | P4 contracts | warnings precede impacts; craters; tests | done |
| M-5 | Dig Down (+ thick island, goal portal below) | Modes | P4 contracts | first through the bottom in the goal wins; tests | done |
| M-6 | Implement `ModeContext.emitEvent`; LBS also sends `visuals.ring` + `status` | Modes | P4 contracts | server receives events via flow.drain() | done |
| R-5 | Mode visuals from `ModeVisuals` (ring, zone, goal portal) + hazard warnings/impacts | Rendering | P4 contracts | visible in demo with mock modeHud/events | done |
| R-6 | Island themes (grass/ice/candy/lava/junkyard palettes + sky/sea tint) | Rendering | — | theme switches on worldInit | done |
| R-7 | Thrown blocks in flight (`thrown`/`projectileEnd` arcs) | Rendering | — | arc matches gravity; ends on projectileEnd | done |
| I-3 | Mobile touch controls: joystick, Jump/Punch/Grab/Dive buttons, drag-to-look, auto-follow yaw | Input | — | touch tests; frames pass isClientMsg | done |
| U-4 | Mode HUD from `ModeHudData` (status line, mini scoreboard, highlight); hide `visuals`; tidy LBS panel | UI | P4 contracts | renders mock data for each new mode | done |
| U-5 | Mobile layout (small screens, safe areas, no overlap with touch buttons) | UI | I-3 (layout zones) | readable at 375×667 | done |
| M-7 | `ModeContext.blast(pos, radius)` → server knockback without the TNT trick (Meteor Shower) | Architect + Modes | M-4 | meteor impact pushes players, no TNT flash | done |
| A-2 | Wire touch input, `modeHud` → renderer visuals, mode registry in vote | Architect | batch 1 | 3 modes playable in browser | done |

Batch 2 (contracts: `InputFrame.place?`, optional ModeContext `blast/giveBlock/clearHolding/setInventory/getInventory/setCatchable`, `GameMode.onSimEvent` + `ModeSimEvent`, ModeVisuals `teams/flags`, ModeHudData `teamScores/inventory/fuseMs`):

| ID | Task | Owner | Depends | Done when | Status |
|---|---|---|---|---|---|
| G-5 | Sim API for modes: giveBlock, clearHolding, catchable block types (+ `caught` event), projectileEnd carries blockType + thrower | Gameplay | B2 contracts | tests incl. catch transfers holding | done |
| G-6 | Block placing: `place` input, per-player inventory, placement rules, `placed` event; prediction stays consistent | Gameplay | B2 contracts | pillar-up + bridge-out tests; inventory spent | done |
| M-8 | Hot Potato TNT (+ island): lit TNT, fuse in modeHud, catch/pass, explosion crater + elimination | Modes | B2 contracts | round plays to a winner in tests | done |
| M-9 | Bridge Rush (teams, + long bridge island): flags, captures, team placements | Modes | B2 contracts | capture → team point; teams tiers | done |
| M-10 | Builder Panic (+ island): inventory refills, rising lava (`hazardLevel`), below-lava eliminations | Modes | B2 contracts | lava rises; placements by survival | done |
| M-7 | Meteor Shower uses `ctx.blast` when available (TNT trick as fallback) | Modes | B2 contracts | no TNT flash with blast | done |
| R-8 | Team rings + flags (carried/home), held lit-TNT sparks/glow, block-place pop | Rendering | B2 contracts | demo shows all | done |
| I-4 | `place` binding (F / Q) + touch "Build" button (shown when you have an inventory) | Input/UI | B2 contracts | frames carry place; tests | done |
| U-6 | Team scoreboard + names/colours, inventory counter, big fuse countdown | Input/UI | B2 contracts | mock HUD tests per mode | done |
| A-3 | Server: implement new ModeContext host APIs + forward sim events to `flow.simEvent`; client: place input, inventory to touch | Architect | G-5, G-6, M-* | 3 new modes playable | done |

## Customization (room options + player settings)

Contracts: `shared/room.ts` (RoomSettings, sanitizeRoomSettings), `shared/skins.ts` (skin = "<colour>:<accessory>"), ClientMsg `roomSettings`/`kick`/`start`/`profile`, `lobby.settings`, `voteOptions.hostPicks`.

| ID | Task | Owner | Depends | Done when | Status |
|---|---|---|---|---|---|
| N-6 | Room settings on the server: host-only, lobby-only, maxPlayers/lock in onAuth, kick, host start, profile, settings → flow.configure | Netcode | C contracts | socket tests for each | done |
| M-11 | MatchFlow.configure (rounds, pool, selection vote/host/random, timeScale) + every mode honours timeScale | Modes | C contracts | tests per selection + per mode | done |
| R-9 | Skins from parseSkin (palette colour + voxel accessories) + runtime setGraphics (quality, screen shake) | Rendering | C contracts | pure tests; demo shows accessories | done |
| U-7 | Lobby room-settings editor (host) / read-only (others), kick, Start; settings panel (profile + graphics) in localStorage | UI | C contracts | happy-dom tests | todo |
| A-4 | Client wiring: callbacks → messages, saved skin on join, graphics → renderer, locked/full errors | Architect | all above | two-tab browser check | todo |

Later: offline vs computers (deferred), knockout replay, daily challenges.
