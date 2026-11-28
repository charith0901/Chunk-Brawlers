# Brief: UI / Lobby agent

ROLE: UI agent for Chunk Brawlers.
READ FIRST: AGENTS.md, docs/GDD.md (Session flow), docs/contracts.md, packages/shared/src/{protocol,player,constants}.ts
YOU OWN: packages/client/ui/ only.

GOAL (U-1…U-3): plain DOM + CSS (no framework). Each screen is a small class with `mount(root)`, `update(msg)` and `unmount()`, all behind one `createUI(root, callbacks)` facade that exposes `handleServerMsg(msg: ServerMsg)`.
- **Join screen:** name entry (≤ 24 chars, saved to localStorage), reads `?room=CODE` from the URL, offers "Create room" / "Join", and a "Copy invite link" button. Callbacks: `onJoin({name, roomCode?})`.
- **Lobby:** player list with ready state, host crown, round x/5, and the invite link. `onReady(bool)`.
- **Vote:** 3 mode cards from `voteOptions`, a countdown to `endsAt`, and live `voteTally`. `onVote(modeId)`.
- **HUD:** round timer, your knockback % (big, coloured by danger), a killfeed from `event` knockouts, a generic `modeHud` key/value panel, and announcements.
- **Results / match end:** placements with points, plus a podium with a crown for match end.
- Style: bright, chunky, playful, readable over a 3D scene, with pointer-events only on interactive parts.

DONE WHEN: DOM tests drive each screen with mock messages (`fakeLobby()` plus hand-written ones) and check rendering and callbacks. There is a `demo.ts` that client-app can call to cycle through every screen with mocks. `pnpm typecheck && pnpm test` green.
TEST ENV: `happy-dom` is installed. Put `// @vitest-environment happy-dom` at the top of DOM tests.
DO NOT: open sockets, read input for gameplay, or edit shared/.
