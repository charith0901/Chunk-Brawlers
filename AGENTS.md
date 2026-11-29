# AGENTS.md: rules for every agent working on Chunk Brawlers

Read this first, then `docs/GDD.md`, `docs/contracts.md`, your brief in `docs/briefs/`, and `packages/shared/src/`.

## Ownership (one folder = one owner)

| Folder | Owner | May depend on |
|---|---|---|
| `packages/shared/`, `docs/`, `AGENTS.md`, root config, `packages/client/app/` | **Architect** | — |
| `packages/world/` | **Voxel** | shared |
| `packages/client/render/` | **Rendering** | shared, world, three |
| `packages/gameplay/` | **Gameplay** | shared, world, @dimforge/rapier3d-compat |
| `packages/server/` | **Netcode** | shared, world, gameplay, modes, @colyseus/core, @colyseus/ws-transport (dev: tsx, @colyseus/sdk) |
| `packages/modes/` | **Modes** | shared, world, gameplay |
| `packages/client/input/` | **Input** | shared (dev: happy-dom) |
| `packages/client/ui/` | **UI** | shared (dev: happy-dom) |
| `tests/integration/` | **QA** | shared, world, server, @colyseus/sdk |

Each `package.json` lists only these dependencies. pnpm is strict, so importing an undeclared package fails. Do not add a workspace dependency yourself. Ask for it through a request.

## The rules

1. **Only edit files inside your own folder.** If you need something from another package, write a request in `docs/requests/` (see its README) and do not patch that package yourself. You may read anything.
2. **Never change `packages/shared/` directly.** Only the Architect does. Every contract change lists the affected agents in its commit message and in the header comment of the changed file.
3. **Build against interfaces, not implementations.** Use `IWorld`, `GameMode`, `ClientMsg` and `ServerMsg` from `@cb/shared`. Until the real package is ready, use mocks from `@cb/shared/mocks` or local test doubles.
4. **Every task ships with tests.** A task is done only when its tests pass.
5. **Keep it small.** One task is one feature that can be reviewed in a single commit.
6. **The server is authoritative.** Clients predict their own movement, but they never decide whether a block breaks, who got hit, or who fell.
7. **Determinism.** Server and mode logic use the seeded `createRng` from shared, never `Math.random`, so tests and QA bots can reproduce runs.
8. **Don't reformat or rename** things outside the task. Don't add new third-party libraries without a request.

## Commands (run from the repo root)

```sh
pnpm install                          # once
pnpm typecheck                        # tsc --noEmit in every package
pnpm test                             # all Vitest projects
pnpm vitest run --project @cb/world   # one package (project name = package name; see vitest.config.ts)
pnpm dev                              # client shell at http://localhost:5173
pnpm dev:server                       # server (once Netcode adds the script)
```

Packages export TypeScript source directly (`"exports": "./src/index.ts"`). There is no build step between packages. Vite, Vitest and tsx consume the `.ts` files.

## Code conventions

- TypeScript strict, ESM, `noUncheckedIndexedAccess`. Relative imports use the `.js` suffix (`./foo.js`), and type-only imports use `import type`.
- Units: 1 world unit = 1 block. Time in **ms** (`dtMs`), except physics tuning in `PHYSICS`, which uses seconds. +Y is up.
- Tests sit next to the code as `*.test.ts`. Delete your package's `placeholder.test.ts` once you have real tests.
- Hot paths (world tick, meshing, physics step) avoid per-tick allocations where practical.

## Definition of Done (for every task)

- [ ] Only files in your folder changed (or a request was filed)
- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes, with new tests covering the feature
- [ ] Your brief's "DONE WHEN" items for the task are met
- [ ] `docs/TASKS.md` status updated (only the status column of your own row)
