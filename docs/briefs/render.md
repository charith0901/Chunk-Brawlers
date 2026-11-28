# Brief: Rendering agent (Phase 2)

ROLE: Rendering agent for Chunk Brawlers.
READ FIRST: AGENTS.md, docs/GDD.md (Setting, Cracking), docs/contracts.md, packages/shared/src/{world,blocks,coords,player}.ts, packages/world/ public API.
YOU OWN: packages/client/render/ only. INSTALLED: three ^0.187 (+ @types/three).

GOAL (R-1…R-4): `createRenderer(canvasParent, world: IWorld): GameRenderer` with `setPlayers(PlayerState[], localId)`, `onEvent(GameEvent)`, `frame(dtMs)`, `resize()`, `dispose()`.
- Scene: bright sky gradient, soft sun plus hemisphere light, a fluffy cloud-sea plane far below, and fog.
- **Chunk mesher:** one `BufferGeometry` per chunk from `world.getChunkBlocks`. Cull faces between solid blocks, including across chunk borders. Use vertex colours from `BLOCK_DEFS[type].color` with per-face shading, and give Glass a separate transparent mesh. Subscribe to `world.onDelta`, mark the touched chunks dirty (plus neighbours when a delta is on a border), and remesh at most N per frame.
- **Cracks:** a stage-driven overlay (a procedural crack texture atlas or darkened vertex colours plus a decal), a jitter/shake for Crumbling, and a puff of block-coloured cube particles when a block becomes Air. Explosions get a flash, a shockwave and debris.
- **Characters:** procedural voxel brawlers (body, head, little arms) coloured from a hash of `skin`, simple procedural animations per `AnimState`, interpolation of remote players, a ghost cube for `status: "ghost"`, and name tags.
- **Camera:** third-person follow with smoothing. Yaw and pitch come from the input package via the client-app (take `setLook(yaw, pitch)`).

DONE WHEN: mesher unit tests (face counts for a single block, two adjacent blocks, and a chunk-border pair; a remesh after a delta changes only the affected chunks), and remesh of a full chunk < 2 ms. Add a `demo.ts` that client-app runs to show the sample island crumbling under `fakeBlockDeltaStream` with `fakeSnapshots` brawlers. `pnpm typecheck && pnpm test` green.
DO NOT: decide game state (render only what world and snapshots say), read input devices, or edit shared/.
