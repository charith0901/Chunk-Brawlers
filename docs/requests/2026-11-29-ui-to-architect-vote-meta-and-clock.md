# Mode display metadata on the wire, and a defined clock base for endsAt/startsAt
- From: UI
- To: Architect (shared/protocol.ts)
- Status: done (Architect, 2026-11-29): all three accepted. Fields added as optional; server fills them in N-4. Epoch-ms clock chosen, plus `serverTime` on welcome/snapshot. `roundEnd.points` = this round.
- Blocking: no

## What I need
1. **Mode names in `voteOptions`.** Add display info so the vote cards and HUD don't hard-code mode names:
   ```ts
   | { t: "voteOptions"; modeIds: string[]; endsAt: number;
       modes?: Array<{ id: string; name: string; description: string }> }
   ```
   (`GameMode` already has `name` and `description`; the server can copy them.) `roundStart` could carry `modeName?: string` too.
2. **Clock base for `voteOptions.endsAt` and `roundStart.startsAt/endsAt`.** `ModeContext.now` is documented as "server time in ms (monotonic)", which is not comparable with the client's `Date.now()`. Please either
   - document these fields as epoch ms (`Date.now()` on the server), or
   - add a `serverTime: number` to `welcome` (and ideally to `snapshot`) so clients can compute an offset.
3. **`roundEnd.points` semantics.** Please confirm it means points *awarded this round* (not running totals). The UI shows them as `+N`.

## Why
Vote screen (cards, countdown) and HUD (round timer, pre-round countdown) in `@cb/ui`.

## Workaround meanwhile
- `@cb/ui` has a local `MODE_INFO` table for known ids and prettifies unknown ids (`"king-of-the-hill"` → "King Of The Hill").
- Countdowns use `options.now` passed to `createUI(root, cbs, { now })`, defaulting to `Date.now()`. Client-app can pass `() => Date.now() + serverOffset` once an offset exists.
- `roundEnd.points` rendered as "+N gained this round".
