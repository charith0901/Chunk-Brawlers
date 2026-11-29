# Tied placements in GameMode (optional getPlacementTiers)
- From: Modes
- To: Architect (shared/mode.ts)
- Status: done (Architect, 2026-11-29): optional `GameMode.getPlacementTiers?` added to shared/mode.ts. The local TieredGameMode stays compatible and can be simplified later.
- Blocking: no

## What I need
An optional hook on `GameMode` so a mode can report tied places:

```ts
export interface GameMode {
  // ...
  /** Optional: placements as tiers of tied players, best first. Each player in a tier gets the
   *  points of the tier's best index. If absent, getPlacements() is used (no ties). */
  getPlacementTiers?(ctx: ModeContext): string[][];
}
```

## Why
Last Block Standing (M-2) has real ties: players who fall on the same tick (the brief's
"tie with 0 alive"), and every survivor when the round times out. `getPlacements(): string[]`
can't express that ("ties: earlier index wins"), so one of two players who fell together would get
10 points and the other 7.

## Workaround meanwhile
`@cb/modes` defines `TieredGameMode extends GameMode { getPlacementTiers(ctx): string[][] }`
locally, and `MatchFlow` uses it when a mode has it (`isTieredMode`). `getPlacements()` still returns
the flattened order, so anything calling only the shared interface keeps working. If this lands in
shared, the local interface becomes an alias and nothing else changes. `roundEnd.points` already
carries per-player points, so the wire needs no change.
