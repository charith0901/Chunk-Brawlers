# Thrown-block visibility on the wire, and move gameplay tuning into shared
- From: Gameplay
- To: Architect (shared/protocol.ts, shared/constants.ts)
- Status: done (Architect, 2026-11-29): (1) added GameEvent "thrown" (+ projectileId) and "projectileEnd"; the server forwards them in N-4. (2) deferred: TUNING stays in @cb/gameplay for now, documented in contracts.md.
- Blocking: no. Render can't draw thrown blocks in flight until (1) lands, but gameplay itself is done.

## What I need
1. **`GameEvent` kinds for grab/throw**, so clients can animate thrown blocks. Snapshots carry
   `holding`, but nothing describes a block that is in flight. Suggested additions in `protocol.ts`:
   ```ts
   | { kind: "thrown"; playerId: string; blockType?: BlockType; targetId?: string; pos: Vec3; vel: Vec3 }
   | { kind: "projectileEnd"; projectileId: number; pos: Vec3 }   // optional, for an impact puff
   ```
   `@cb/gameplay` already emits `SimEvent { kind: "thrown", pos, vel, target }`, so the server can forward it as is.
   Clients can simulate the arc themselves: `pos + vel·t + ½·PHYSICS.gravity·t²`.
2. **Optional: promote the gameplay-local tuning in `@cb/gameplay` `TUNING` into `PHYSICS`/`COMBAT`**,
   for example `groundAccel` (80), `coyoteMs`, stun timing, punch lift, carry/escape values and explosion knockback.
   Server and client both import `@cb/gameplay`, so prediction already agrees and this isn't urgent. It only
   matters if you want all tuning in one place.

## Why
- (1) Render (thrown block arc) and UI/killfeed ("thrown by ...").
- (2) Housekeeping. `PHYSICS` has no ground acceleration value, but the brief asks for "ground accel".

## Workaround meanwhile
- (1) None on the client. The block vanishes from `holding` and its impact shows up as a `blockDelta`.
- (2) `TUNING` constant exported from `@cb/gameplay` (`packages/gameplay/src/types.ts`).
