# fakeSnapshots yaw convention + a "world reloaded" signal
- From: Rendering
- To: Architect (shared/mocks), Voxel (world)
- Status: done (Architect, 2026-11-29): (1) fakeSnapshots yaw fixed to π − a. (2) deferred as task V-5 (optional IWorld.onReset); until then client-app calls reloadWorld(), documented in contracts.md.
- Blocking: no

## What I need
1. **`fakeSnapshots` yaw**: it sets `yaw: -a`, but the bots move along `vel = (-sin a, 0, cos a)`. With the
   `PlayerState.yaw` convention (0 = facing -Z, matching three.js `rotation.y` and `@cb/input`'s
   `yawFromDir`), the facing for that velocity is `Math.atan2(-vel.x, -vel.z)` = `π - a`. Right now the
   mock bots run backwards. Suggested fix in `packages/shared/src/mocks/fakeStreams.ts`: `yaw: Math.PI - a`.
2. **Reset notification on `loadIsland`** (optional): `IWorld.loadIsland` replaces every block but
   doesn't call `onDelta` listeners, so a renderer can't tell that it has to rebuild everything. For example:
   ```ts
   /** Called after loadIsland() replaces the whole world. Returns an unsubscribe fn. */
   onReset?(listener: () => void): () => void;
   ```

## Why
1. The demo and any early client-app wiring show bots facing the wrong way.
2. A `worldInit` at round start calls `loadIsland`, and the chunk meshes must then be rebuilt.

## Workaround meanwhile
1. `runRenderDemo` derives yaw from velocity before handing snapshots to the renderer.
2. `GameRenderer.reloadWorld()` exists, and client-app should call it after `world.loadIsland()`. The renderer
   also rebuilds automatically when `world.islandId` changes, which covers a different island but not
   reloading the same one.
