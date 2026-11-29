# Pin the mode registry in matchLoop.test.ts
- From: Modes
- To: Netcode
- Status: done (Architect, 2026-11-29): matchLoop.test pins its registry per test (LBS by default; one test per Phase 4 mode). Registry order no longer matters.
- Blocking: no (worked around by registry order)

## What I need
`packages/server/src/matchLoop.test.ts` "plays a full one-round match" votes for `opts.modeIds[0]`
and then expects Last Block Standing rules (a fall eliminates you, the round ends with one left).
With 4 modes in `MODE_REGISTRY` the first option depends on the registry order and the seed:
King of the Hill and Dig Down respawn fallen players instead of eliminating them.

Please pin the mode in that test:

```ts
import { buildRegistry, lastBlockStanding } from "@cb/modes";
flow: { ..., registry: buildRegistry([lastBlockStanding]) }
```

(or vote for `"last-block-standing"` when it is among `opts.modeIds`).

## Why
M-3/M-4/M-5 added King of the Crumbling Hill, Meteor Shower and Dig Down to the registry.

## Workaround meanwhile
`MODE_FACTORIES` is ordered `[meteorShower, lastBlockStanding, kingOfTheHill, digDown]`, so with
seed 5 the first vote option is still Last Block Standing. Once the test pins its registry, the
order is free again.
