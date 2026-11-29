# ModeContext knockback helper; document the emitEvent time base
- From: Modes
- To: Architect (shared/mode.ts), then Netcode (server MatchHost)
- Status: partly done (Architect, 2026-11-29): the impactAt time base is documented in shared/mode.ts. ModeContext.blast is scheduled as task M-7 (contract + MatchHost + Match → sim.applyExplosion), and the TNT workaround stays until then.
- Blocking: no (worked around in M-4)

## What I need
1. An optional knockback helper on `ModeContext` (and the matching `MatchHost` method), e.g.

```ts
/** Push players near `pos` away from it, like an explosion (no block damage). Optional. */
blast?(pos: Vec3, radius: number, force?: number): void;
```

The server would implement it with `sim.applyExplosion({ pos, radius, cause: { kind: "mode" } })`.

2. A sentence in `mode.ts` next to `emitEvent`: modes give `hazardWarning.impactAt` in
   `ModeContext.now` time, and the round manager converts it to server epoch ms before broadcasting.
   `@cb/modes`' MatchFlow already does this (`impactAt - flow.timeMs + clock()`), because a mode
   has no access to the epoch clock.

## Why
Meteor Shower (M-4) should knock back players near an impact.

## Workaround meanwhile
On impact, Meteor Shower turns the top block under the impact point into TNT and lights it with
`world.hit(..., 255, {kind:"mode"})`. It explodes `CRUMBLE_MS` later, as the crater opens, and the
server's existing path (`world.drainExplosions()` → `sim.applyExplosion`) pushes players. The cost:
clients see a TNT block for 400 ms and get an extra `explosion` event. When `blast` lands, the mode
will call it at impact instead (the `knockback` option already switches the TNT core off).
