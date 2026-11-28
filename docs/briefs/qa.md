# Brief: QA / Integration agent (Phase 3)

ROLE: QA agent for Chunk Brawlers.
READ FIRST: AGENTS.md, docs/contracts.md, docs/TASKS.md, packages/shared/src/, packages/server/ public API.
YOU OWN: tests/integration/ only. INSTALLED: @colyseus/sdk ^0.18.

GOAL (Q-1…Q-3):
- `BotClient`: connects with `@colyseus/sdk`, joins a room code, mirrors the world with `@cb/world` `applyDeltas`, and sends random but plausible inputs at `INPUT_RATE` (seeded `createRng`).
- A desync check: periodically hash every bot's world (type plus stage per block) and compare it with the server's hash (ask Netcode, through a request, for a debug hook or message that exposes it). Any mismatch fails with the first differing block.
- A metrics report: bytes per second per client by message type, server tick time p50/p95/max, and message counts. Write it to `tests/integration/reports/` as JSON plus Markdown.
- Bug reports go to `docs/requests/` addressed to the owning agent, with reproduction seed and steps.

DONE WHEN: `pnpm vitest run --project @cb/integration-tests` runs a short smoke (2 bots, 20 s) by default, and with `SOAK=1` runs **8 bots for 5 min with 0 desyncs**, < 20 KB/s per client, and server tick p95 < 8 ms.
DO NOT: change any package outside tests/integration/. Report problems instead.
