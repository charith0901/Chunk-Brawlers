# Chunk Brawlers

> Every punch breaks the world. The last one standing on solid ground wins.

A browser party brawler on floating voxel islands. Design: [`docs/GDD.md`](docs/GDD.md). How the code is split between agents: [`AGENTS.md`](AGENTS.md).

## Play (local)

```sh
pnpm install        # once
pnpm dev:server     # terminal 1: game server on ws://localhost:2567
pnpm dev            # terminal 2: open http://localhost:5173
```

1. Enter a name and click **Create room**. The page URL (`?room=ABCD`) is your invite link.
2. Friends open the link, or a second browser tab, and click **Join**.
3. Brawl on the lobby island while waiting. When **everyone** clicks **Ready up**, the match starts (you can also ready up alone to practise).
4. Vote, then play **5 rounds of Last Block Standing**: the ring crumbles the island inward, and the last one on solid ground wins the round.

| Action | Keys |
|---|---|
| Move | **WASD** / arrows |
| Look | **mouse** (click the game to capture it, Esc to release) |
| Jump / double jump | **Space** |
| Punch (cracks blocks too) | **left click** / **J** |
| Ground pound | punch while in the air |
| Grab, press again to throw | **right click** / **E** / **K** |
| Dive | **Shift** / **L** |

To play with friends on your network, run `pnpm dev --host` and have them open `http://<your-ip>:5173`. The client connects to port 2567 on the same host; override it with `?server=ws://host:port`.

Other pages: `?demo=render` (3D demo on fake data), `?demo=ui` (all UI screens), `?demo=log` (raw mock streams).

## Develop

```sh
pnpm typecheck      # every package
pnpm test           # all tests (~30 s)
SOAK=1 pnpm vitest run --project @cb/integration-tests src/soak   # 8 bots, 5 min
```

Packages: `shared` (contracts) · `world` (voxels and destruction) · `gameplay` (Rapier physics and moves) · `modes` (match flow and minigames) · `server` (Colyseus) · `client/{render,input,ui,app}` · `tests/integration` (QA bots). See [`docs/TASKS.md`](docs/TASKS.md) for status.
