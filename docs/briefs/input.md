# Brief: Input agent

ROLE: Input agent for Chunk Brawlers.
READ FIRST: AGENTS.md, docs/GDD.md (Moveset, Mobile controls), packages/shared/src/{player,protocol,constants}.ts
YOU OWN: packages/client/input/ only.

GOAL (I-1, I-2):
- `createInput(target: HTMLElement, opts): InputController` with `sample(cameraYaw: number): InputFrame` (increments `seq`), `bindings`, `dispose()`.
- Defaults: WASD/arrows to move, Space to jump, left mouse or J to punch, right mouse / E / K to grab (press again or release to throw), Shift / L to dive. Pointer lock on click controls the camera yaw and pitch (expose `getLook(): {yaw, pitch}`).
- Resolve `move` camera-relative into world [x, z] and clamp its length to ≤ 1. That is exactly what `isClientMsg` enforces.
- Buttons are "held" booleans per frame, but a tap shorter than one sample must still register for at least one frame (latch it until sampled).
- Clear all held keys on window blur and visibility change, so the player doesn't keep running forever.
- Leave room for touch: a `TouchControls` stub with the same `sample()` shape, but no UI yet (that's Phase 4).

DONE WHEN: unit tests with synthetic KeyboardEvent/MouseEvent cover bindings, the tap latch, blur clearing, camera-relative move (yaw 0 / π/2 / π), diagonal clamping, and seq monotonicity. `pnpm typecheck && pnpm test` green.
TEST ENV: `happy-dom` is installed. Put `// @vitest-environment happy-dom` at the top of DOM tests.
DO NOT: send network messages (client-app does that), render anything, or edit shared/.
