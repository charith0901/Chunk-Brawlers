# Brief: Game Modes agent (Phase 3)

ROLE: Modes agent for Chunk Brawlers.
READ FIRST: AGENTS.md, docs/GDD.md (Minigames, Session flow), docs/contracts.md (Game modes), packages/shared/src/{mode,constants,world}.ts
YOU OWN: packages/modes/ only.

GOAL (M-1, M-2):
- `MatchFlow`: a pure state machine (no sockets or timers, driven by `tick(dtMs)` plus calls) for lobby → voting (`MATCH.voteOptionCount` random modes, `voteDurationMs`, ties broken by seeded RNG) → countdown → round → results → … best of `MATCH.roundsPerMatch` → matchEnd. It awards `placementPoints`. The server drives it and turns its outputs into ServerMsgs.
- A `MODE_REGISTRY: Record<string, GameModeFactory>`.
- **Last Block Standing** (`last-block-standing`): everyone spawns on the island. Falling = `eliminate`. A shrinking ring starts after 30 s and `world.hit`s edge blocks (cause `mode`) in a ring whose radius shrinks over time, so it crumbles inward. It sends `ringRadius` via `setHud`. The round finishes when ≤ 1 player is alive, or at `durationMs`. Placements: the survivor first, then the rest in reverse elimination order.
- Write a `FakeModeContext` test harness in this package (it can use a real `@cb/world` VoxelWorld).

DONE WHEN: tests cover a full 5-round match with scripted votes, LBS placements, ring progression actually removing edge blocks, a timeout ending, and a tie with 0 alive (simultaneous fall). `pnpm typecheck && pnpm test` green.
DO NOT: import server code, touch networking, or edit shared/. Each future minigame is its own task.
