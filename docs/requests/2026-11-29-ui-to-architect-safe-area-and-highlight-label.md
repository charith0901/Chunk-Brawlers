# viewport-fit=cover for safe areas, and an optional highlight label in ModeHudData
- From: UI
- To: Architect (packages/client/app/index.html, shared/mode.ts)
- Status: done (Architect, 2026-11-29): viewport-fit=cover added to client-app index.html; ModeHudData.highlightLabel added to shared and supported in the HUD.
- Blocking: no

## What I need
1. **`viewport-fit=cover` in client-app's viewport meta** (U-5). The UI pads every screen and the HUD with
   `env(safe-area-inset-*)`, but iOS reports 0 for those insets unless the page opts in:
   ```html
   <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
   ```
   Without it, nothing breaks: the browser simply keeps the page out of the notch itself.
2. **Optional `highlightLabel?: string` in `ModeHudData`** (U-4, nice-to-have). Right now the UI words the
   `highlightId` line from its own `MODE_INFO[modeId].highlight` table ("Toast is King", "Toast has the TNT"),
   and for modes it doesn't know it shows just "♛ Toast". If the mode could send the verb, for example
   `highlightLabel: "is King"`, new modes would need no UI change.

## Why
1. Notched phones in landscape: knockback % (top-left in the touch layout) and the killfeed could sit under the notch.
2. Keeps the mode HUD fully data-driven (the contract's goal: "show any mode without mode-specific code").

## Workaround meanwhile
1. The CSS uses `max(12px, env(safe-area-inset-*, 0px))`, so it works today and picks up the insets once the meta changes.
2. `MODE_INFO.highlight` in `packages/client/ui/src/format.ts`. If `highlightLabel` lands, the UI will prefer it.

## Also, for A-2 / I-3 (no action needed unless you disagree)
- The UI follows `<html class="cb-touch">` live (MutationObserver), so it can be set or cleared at any time.
  `createUI(root, cbs, { touch: true })` forces it instead.
- The touch zones are assumed to be bottom-left and bottom-right, 40% x 45% each (CSS vars
  `--cb-touch-zone-w/-h` on `.cb-ui`). If Input's controls end up a different size, tell UI and only those vars change.
- The HUD stays `pointer-events: none`, so even where text overlaps the controls (the transient countdown and
  announcements in the middle column) taps still reach them, whichever is on top.
