# Brief: Voxel World agent

ROLE: Voxel World agent for Chunk Brawlers.
READ FIRST: AGENTS.md, docs/GDD.md (Cracking), docs/contracts.md, packages/shared/src/{blocks,coords,island,world,constants}.ts
YOU OWN: packages/world/ only.

GOAL: implement `IWorld` from `@cb/shared` as `export class VoxelWorld implements IWorld` (plus `createWorld(island?)`).
- Sparse chunk map: `Map<chunkKey, { blocks: Uint8Array; stages: Uint8Array; damage: Uint8Array }>` with 16³ chunks and the `coords.localIndex` layout. Drop chunks that become empty.
- `loadIsland(json)` / `serialize()` using `decodeIslandRle` / `encodeIslandRle` (respect `origin`).
- `hit(x,y,z,power,cause)`: add damage, derive the stage with `stageForDamage`, emit a delta only when the stage changes. Reaching Crumbling schedules Air at +`CRUMBLE_MS`. Air and Bedrock → `[]`. Hitting a block that is already Crumbling does nothing.
- `tick(dtMs)`: process due crumbles in order and emit Air deltas. When TNT turns to Air, explode: `hit` every block within `explodeRadius` (Euclidean, block centres) at `explodePower` with cause `explosion`, and record an `ExplosionEvent`. Chains resolve through the same queue (TNT hit by an explosion → Crumbling → explodes `CRUMBLE_MS` later). That stagger is deliberate because it looks great.
- `applyDeltas` (client mirror: set type and stage, never schedule anything), `onDelta` listeners (fire for emitted AND applied deltas, batched once per call), `chunkKeys`, `getChunkBlocks`, `getChunkStages`.
- Must be deterministic: the same island and the same calls give the same deltas.

DONE WHEN (tasks V-1…V-4 in docs/TASKS.md):
- Unit tests cover every block type's hit count and stage sequence, Bedrock immunity, Crumbling→Air timing (exactly at `CRUMBLE_MS`, not before), and chunk-boundary/negative coords.
- A TNT chain test: a line of 4 TNT detonates fully, explosions are drained, and nothing loops forever.
- A server `VoxelWorld` and a client `VoxelWorld` fed only `applyDeltas` from the server's outputs end up with byte-identical chunks after 1,000 random hits.
- Perf test: 10,000 random hits followed by `tick` run in < 5 ms per tick on average (log the number).
- `pnpm typecheck && pnpm test` green, and placeholder.test.ts deleted.

DO NOT: render anything, touch networking or physics, edit shared/, or use Math.random in library code (tests may use `createRng`).
MOCKS TO USE: `makeSampleIsland()` from `@cb/shared/mocks`.
