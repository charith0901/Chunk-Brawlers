# Brief: Gameplay / Physics agent (Phase 2)

ROLE: Gameplay agent for Chunk Brawlers.
READ FIRST: AGENTS.md, docs/GDD.md (Moveset), docs/contracts.md (Prediction), packages/shared/src/{player,world,constants,blocks}.ts, packages/world/ public API.
YOU OWN: packages/gameplay/ only. INSTALLED: @dimforge/rapier3d-compat ^0.21.

GOAL (G-1…G-4): a simulation used by BOTH the server (authoritative) and the client (local-player prediction).
- `await initPhysics()` (Rapier WASM init), then `createSim(world: IWorld, opts): Sim`.
- `Sim.addPlayer(id, spawn)`, `removePlayer`, `applyInput(id, InputFrame)`, `step(dtMs): SimEvents` (fixed `TICK_MS`), `getState(id): PlayerState`, `setState(id, PlayerState)` (for reconciliation), `players()`.
- Terrain colliders: one compound or trimesh collider per chunk, built from `IWorld`. On `onDelta`, rebuild only the touched chunks. Crumbling blocks are still solid.
- Movement: a kinematic character controller with ground accel, `airControl`, jump, one double-jump, Glass friction (`glassFriction`), and gravity from `PHYSICS`.
- **Punch:** a cone in front of the player (with `autoAimCone` snapping), knockback = `punchBaseKnockback + target.knockback * knockbackScaling` in the facing direction plus some lift. The target's `knockback += punchDamagePercent`. If no player is hit, `world.hit` the block in front with `punchBlockPower` and cause `punch`. Cooldown applies.
- **Grab & throw:** `InputFrame.grab` is a held boolean. Detect edges in the sim: a rising edge while empty-handed grabs, and a rising edge while holding throws. grab the nearest player or a loose/hit block within `grabRange`. A carried player follows the carrier and can mash to escape. Throwing launches at `throwSpeed`. A thrown block on impact does `world.hit(..., thrownBlockPower, {kind:"thrown"})`.
- Events returned from `step`: punchHit, grabbed, thrown, fell (pos.y < `FALL_Y`), with attacker attribution, so modes can credit knockouts.
- Determinism: the same inputs give the same states (no Math.random, fixed step).

DONE WHEN: tests show a player standing on a block falls once the block breaks, jump plus double-jump heights match `PHYSICS`, Glass is slippery, knockback grows with %, a thrown block cracks its landing spot, and two Sims fed identical inputs stay identical for 600 steps. `pnpm typecheck && pnpm test` green.
DO NOT: network, render, decide scoring or elimination (that is Modes), or edit shared/.
