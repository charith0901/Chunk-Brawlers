/**
 * All UI CSS, injected once into <head> so consumers only import the package.
 * The overlay root is pointer-events:none; only `.cb-interactive` parts take clicks,
 * so mouse/pointer-lock input still reaches the 3D canvas underneath.
 */
export const STYLE_ID = "cb-ui-styles";

export const CSS = `
.cb-ui {
  --cb-ink: #2b2140;
  --cb-paper: #fffaf0;
  --cb-sky: #4cc9f0;
  --cb-grass: #7bd94b;
  --cb-sun: #ffd23f;
  --cb-tnt: #ff5a5f;
  --cb-grape: #9b5de5;
  --cb-shadow: 0 6px 0 rgba(43, 33, 64, 0.35);
  /* Safe-area insets (notches, home bar). env() is 0 unless the page sets viewport-fit=cover. */
  --cb-safe-t: max(12px, env(safe-area-inset-top, 0px));
  --cb-safe-r: max(12px, env(safe-area-inset-right, 0px));
  --cb-safe-b: max(12px, env(safe-area-inset-bottom, 0px));
  --cb-safe-l: max(12px, env(safe-area-inset-left, 0px));
  /* Touch-control zones (client-input I-3): joystick bottom-left, buttons bottom-right, each 40% x 45%. */
  --cb-touch-zone-w: 40%;
  --cb-touch-zone-h: 45%;
  position: absolute; inset: 0; overflow: hidden;
  pointer-events: none; user-select: none;
  font-family: "Nunito", "Trebuchet MS", "Segoe UI", system-ui, sans-serif;
  font-weight: 800; color: var(--cb-ink);
  z-index: 10;
}
.cb-ui * { box-sizing: border-box; }
.cb-interactive { pointer-events: auto; }
.cb-ui [hidden] { display: none !important; }
.cb-ui input, .cb-ui button { font: inherit; color: inherit; }

.cb-screen { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  padding: max(16px, env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px))
    max(16px, env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px)); }
.cb-backdrop { background: radial-gradient(circle at 50% 30%, rgba(76, 201, 240, 0.55), rgba(43, 33, 64, 0.55)); }

.cb-card {
  background: var(--cb-paper); border: 4px solid var(--cb-ink); border-radius: 20px;
  box-shadow: var(--cb-shadow); padding: 20px 24px; max-width: 100%;
  /* Never taller than the screen: short (landscape phone) screens scroll inside the card. */
  max-height: 100%; overflow-y: auto; overscroll-behavior: contain;
}
.cb-title { margin: 0 0 12px; font-size: 40px; line-height: 1; letter-spacing: 1px; text-align: center;
  color: var(--cb-sun); -webkit-text-stroke: 2px var(--cb-ink); text-shadow: 0 4px 0 var(--cb-ink); }
.cb-subtitle { margin: 0 0 12px; font-size: 22px; text-align: center; }
.cb-muted { opacity: 0.7; font-weight: 700; }

.cb-btn {
  cursor: pointer; border: 4px solid var(--cb-ink); border-radius: 14px; padding: 10px 18px;
  background: var(--cb-sun); box-shadow: 0 5px 0 var(--cb-ink); font-size: 18px; font-weight: 900;
  transition: transform 80ms ease, box-shadow 80ms ease;
}
.cb-btn:hover:not(:disabled) { transform: translateY(-2px); box-shadow: 0 7px 0 var(--cb-ink); }
.cb-btn:active:not(:disabled) { transform: translateY(4px); box-shadow: 0 1px 0 var(--cb-ink); }
.cb-btn:disabled { cursor: not-allowed; opacity: 0.5; }
.cb-btn-go { background: var(--cb-grass); }
.cb-btn-alt { background: var(--cb-sky); }
.cb-btn-small { font-size: 14px; padding: 6px 12px; border-width: 3px; box-shadow: 0 3px 0 var(--cb-ink); }

.cb-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; font-size: 14px; }
.cb-input { border: 4px solid var(--cb-ink); border-radius: 12px; padding: 10px 12px; font-size: 20px; background: #fff; width: 100%; }
.cb-input:focus { outline: 4px solid var(--cb-sky); outline-offset: 0; }
.cb-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.cb-row > .cb-grow { flex: 1 1 0; }
.cb-error { color: var(--cb-tnt); min-height: 1.2em; font-size: 14px; margin: 8px 0 0; }
.cb-status { min-height: 1.2em; font-size: 14px; margin: 8px 0 0; }

/* Join */
.cb-join .cb-card { width: min(420px, 100%); }

/* Lobby: docked side panel so players can brawl on the hub island behind it. */
.cb-lobby { justify-content: flex-end; align-items: flex-start; }
.cb-lobby .cb-card { width: min(340px, 100%); }
.cb-round { font-size: 16px; text-align: center; margin-bottom: 8px; }
.cb-players { list-style: none; margin: 0 0 12px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.cb-player { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border: 3px solid var(--cb-ink);
  border-radius: 12px; background: #fff; }
.cb-player.cb-me { background: #e8f8ff; }
.cb-player-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cb-crown { color: var(--cb-sun); -webkit-text-stroke: 1px var(--cb-ink); font-size: 18px; }
.cb-pill { font-size: 12px; padding: 2px 8px; border-radius: 999px; border: 2px solid var(--cb-ink); }
.cb-pill-ready { background: var(--cb-grass); }
.cb-pill-wait { background: #ddd; }
.cb-swatch { width: 18px; height: 18px; border-radius: 5px; border: 2px solid var(--cb-ink); flex: none; }
.cb-invite { display: flex; gap: 6px; align-items: center; margin-bottom: 12px; }
.cb-invite-link { flex: 1; font-size: 12px; padding: 6px 8px; border: 3px dashed var(--cb-ink); border-radius: 10px;
  background: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: all; }
.cb-ready-btn { width: 100%; font-size: 22px; }
.cb-ready-btn.cb-is-ready { background: var(--cb-grass); }

/* Vote */
.cb-vote { flex-direction: column; gap: 16px; justify-content: safe center; }
.cb-vote > * { flex: none; max-width: 100%; }
.cb-vote > .cb-vote-cards { flex: 0 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 8px 4px; }
.cb-vote-timer { font-size: 56px; color: #fff; -webkit-text-stroke: 3px var(--cb-ink); text-shadow: 0 5px 0 var(--cb-ink); }
.cb-vote-cards { display: flex; gap: 16px; flex-wrap: wrap; justify-content: center; }
.cb-mode-card { cursor: pointer; width: 220px; min-height: 180px; display: flex; flex-direction: column; gap: 8px; text-align: left;
  border: 4px solid var(--cb-ink); border-radius: 20px; padding: 16px; background: var(--cb-paper); box-shadow: var(--cb-shadow);
  transition: transform 100ms ease; }
.cb-mode-card:nth-child(3n+1) { background: #fff3c4; }
.cb-mode-card:nth-child(3n+2) { background: #d9f6ff; }
.cb-mode-card:nth-child(3n+3) { background: #ecdcff; }
.cb-mode-card:hover { transform: translateY(-4px) rotate(-1deg); }
.cb-mode-card.cb-selected { outline: 6px solid var(--cb-grass); transform: translateY(-6px); }
.cb-mode-name { font-size: 22px; }
.cb-mode-desc { font-size: 14px; font-weight: 700; flex: 1; }
.cb-mode-votes { font-size: 18px; }
.cb-vote-bar { height: 10px; border-radius: 6px; border: 2px solid var(--cb-ink); background: #fff; overflow: hidden; }
.cb-vote-bar > div { height: 100%; background: var(--cb-grass); transition: width 200ms ease; }

/* HUD (pointer layout): .cb-hud-band is display:contents, each part is pinned to a corner.
   data-zone on each part names the corner; the touch layout below re-flows the same parts. */
.cb-hud { display: block; padding: 0; }
.cb-hud-band { display: contents; }
.cb-hud-top { position: absolute; top: var(--cb-safe-t); left: 50%; transform: translateX(-50%); text-align: center;
  display: flex; flex-direction: column; align-items: center; gap: 4px; max-width: min(520px, 44%); }
.cb-hud-status { font-size: 18px; font-weight: 900; color: #fff; -webkit-text-stroke: 1px var(--cb-ink);
  text-shadow: 0 2px 0 var(--cb-ink); line-height: 1.15; }
.cb-hud-highlight { font-size: 15px; background: rgba(255, 250, 240, 0.92); border: 3px solid var(--cb-ink); border-radius: 999px;
  padding: 2px 12px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cb-hud-highlight.cb-me { background: var(--cb-sun); }
.cb-hud-highlight .cb-crown { font-size: 16px; }
.cb-hud-hazard { font-size: 13px; color: #fff; background: rgba(255, 90, 95, 0.85); border: 2px solid var(--cb-ink);
  border-radius: 999px; padding: 1px 10px; animation: cb-pulse 0.8s ease-in-out infinite; }
.cb-scoreboard { position: absolute; top: var(--cb-safe-t); left: var(--cb-safe-l); width: 200px; max-width: 30%;
  background: rgba(255, 250, 240, 0.9); border: 3px solid var(--cb-ink); border-radius: 14px; padding: 6px 10px; font-size: 14px; }
.cb-score-head { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; text-transform: uppercase;
  letter-spacing: 0.5px; opacity: 0.8; margin-bottom: 2px; }
.cb-score-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.cb-score-row { display: grid; grid-template-columns: 1.4em minmax(0, 1fr) auto; column-gap: 6px; align-items: center;
  padding: 1px 4px; border-radius: 6px; }
.cb-score-row.cb-me { background: #d9f6ff; outline: 2px solid var(--cb-sky); }
.cb-score-row.cb-score-gap { margin-top: 3px; border-top: 2px dashed rgba(43, 33, 64, 0.35); }
.cb-score-rank { opacity: 0.6; font-size: 12px; }
.cb-score-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cb-score-value { font-variant-numeric: tabular-nums; }
.cb-score-bar { grid-column: 1 / -1; height: 5px; border-radius: 3px; background: rgba(43, 33, 64, 0.15); overflow: hidden; }
.cb-score-bar > div { height: 100%; background: var(--cb-grass); transition: width 200ms ease; }
.cb-scoreboard .cb-crown { font-size: 14px; }
.cb-hud-mode { font-size: 16px; color: #fff; -webkit-text-stroke: 1px var(--cb-ink); text-shadow: 0 2px 0 var(--cb-ink); }
.cb-hud-timer { font-size: 44px; color: #fff; -webkit-text-stroke: 2px var(--cb-ink); text-shadow: 0 4px 0 var(--cb-ink); }
.cb-hud-timer.cb-low { color: var(--cb-tnt); }
.cb-hud-countdown { position: absolute; top: 35%; left: 0; right: 0; text-align: center; font-size: 120px; color: var(--cb-sun);
  -webkit-text-stroke: 4px var(--cb-ink); text-shadow: 0 8px 0 var(--cb-ink); }
.cb-hud-kb { position: absolute; left: calc(var(--cb-safe-l) + 12px); bottom: calc(var(--cb-safe-b) + 8px); }
.cb-hud-kb-label { font-size: 14px; color: #fff; -webkit-text-stroke: 1px var(--cb-ink); }
.cb-hud-kb-value { font-size: 72px; line-height: 1; -webkit-text-stroke: 3px var(--cb-ink); text-shadow: 0 6px 0 var(--cb-ink);
  transition: color 150ms ease; }
.cb-hud-kb-value.cb-danger-critical { animation: cb-shake 0.35s infinite; }
.cb-killfeed { position: absolute; top: var(--cb-safe-t); right: var(--cb-safe-r); display: flex; flex-direction: column; gap: 6px; align-items: flex-end; max-width: 45%; }
.cb-kill { background: rgba(43, 33, 64, 0.8); color: #fff; padding: 6px 12px; border-radius: 10px; font-size: 15px; animation: cb-pop 200ms ease-out; }
.cb-kill.cb-me { background: rgba(255, 90, 95, 0.9); }
/* Raw modeHud extras, only with ?debug=hud. */
.cb-modehud { position: absolute; top: 40%; left: var(--cb-safe-l); min-width: 160px; max-width: 40%; background: rgba(255, 250, 240, 0.9); border: 3px solid var(--cb-ink);
  border-radius: 14px; padding: 8px 12px; font-size: 14px; }
.cb-modehud:empty { display: none; }
.cb-modehud dl { margin: 0; display: grid; grid-template-columns: auto auto; gap: 2px 12px; }
.cb-modehud dt { opacity: 0.75; }
.cb-modehud dd { margin: 0; text-align: right; }
.cb-modehud dd dl { grid-column: 1 / -1; }

/* U-6 team scoreboard: top of the top-centre stack, replaces the per-player board. --cb-team is set inline. */
.cb-teamboard { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.cb-team-row { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
.cb-team { --cb-team: var(--cb-sky); display: flex; flex-direction: column; align-items: center; min-width: 84px;
  padding: 4px 14px 6px; border: 4px solid var(--cb-ink); border-radius: 16px; background: var(--cb-team);
  box-shadow: 0 5px 0 rgba(43, 33, 64, 0.35); color: #fff; }
.cb-team.cb-me { outline: 4px solid #fff; outline-offset: -8px; }
.cb-team-name { font-size: 14px; text-transform: uppercase; letter-spacing: 1px; -webkit-text-stroke: 1px var(--cb-ink);
  max-width: 9em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cb-team-score { font-size: 48px; line-height: 1; font-variant-numeric: tabular-nums; -webkit-text-stroke: 2px var(--cb-ink);
  text-shadow: 0 4px 0 var(--cb-ink); }
.cb-team-target { font-size: 12px; color: #fff; -webkit-text-stroke: 1px var(--cb-ink); text-transform: uppercase; }
.cb-team-badge { --cb-team: var(--cb-sky); font-size: 13px; padding: 1px 10px; border-radius: 999px; border: 3px solid var(--cb-ink);
  background: var(--cb-paper); }
.cb-team-badge-name { color: var(--cb-team); -webkit-text-stroke: 0.5px var(--cb-ink); }
.cb-kill-name { font-weight: 900; }

/* U-6 inventory: chunky block counter under the knockback %. */
.cb-hud-inv { margin-top: 6px; }
.cb-hud-inv-row { display: flex; align-items: center; gap: 6px; }
.cb-block-icon { width: 30px; height: 30px; flex: none; border: 3px solid var(--cb-ink); border-radius: 5px;
  background: linear-gradient(#7bd94b 0 35%, #b07a4a 35% 100%); box-shadow: inset -4px -4px 0 rgba(0, 0, 0, 0.18), 0 3px 0 var(--cb-ink); }
.cb-hud-inv-x { font-size: 18px; color: #fff; -webkit-text-stroke: 1px var(--cb-ink); }
.cb-hud-inv-count { font-size: 40px; line-height: 1; color: #fff; font-variant-numeric: tabular-nums;
  -webkit-text-stroke: 2px var(--cb-ink); text-shadow: 0 4px 0 var(--cb-ink); }
.cb-hud-inv.cb-empty .cb-hud-inv-count { color: var(--cb-tnt); }
.cb-hud-inv.cb-empty .cb-block-icon { opacity: 0.45; }
.cb-hud-inv.cb-pulse .cb-hud-inv-row { animation: cb-bump 260ms ease-out; }
.cb-hud-inv-hint { font-size: 12px; color: #fff; -webkit-text-stroke: 0.5px var(--cb-ink); text-shadow: 0 1px 0 var(--cb-ink); }

/* U-6 fuse countdown (Hot Potato). */
.cb-fuse { display: flex; flex-direction: column; align-items: center; line-height: 1; }
.cb-fuse-label { font-size: 13px; letter-spacing: 2px; color: #fff; -webkit-text-stroke: 1px var(--cb-ink); }
.cb-fuse-value { font-size: 64px; color: var(--cb-sun); font-variant-numeric: tabular-nums; -webkit-text-stroke: 3px var(--cb-ink);
  text-shadow: 0 5px 0 var(--cb-ink); }
.cb-fuse.cb-urgent .cb-fuse-value { color: var(--cb-tnt); animation: cb-shake 0.25s infinite; }
.cb-fuse.cb-me .cb-fuse-value { font-size: 80px; }
.cb-hud-highlight.cb-loud { font-size: 20px; background: var(--cb-tnt); color: #fff; white-space: normal;
  -webkit-text-stroke: 0.5px var(--cb-ink); animation: cb-pulse 0.6s ease-in-out infinite; }

/* Announcements: always on top of every screen. */
.cb-announcer { position: absolute; top: 22%; left: 0; right: 0; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.cb-announce { font-size: 40px; color: #fff; text-align: center; padding: 0 16px; -webkit-text-stroke: 2px var(--cb-ink);
  text-shadow: 0 5px 0 var(--cb-ink); animation: cb-pop 250ms ease-out; }
.cb-toast-error { position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%); background: var(--cb-tnt); color: #fff;
  border: 4px solid var(--cb-ink); border-radius: 14px; padding: 10px 18px; box-shadow: var(--cb-shadow); }

/* Results / match end */
.cb-results .cb-card { width: min(460px, 100%); }
.cb-placements { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.cb-placement { display: grid; grid-template-columns: 52px 1fr auto auto; gap: 10px; align-items: center; padding: 6px 12px;
  border: 3px solid var(--cb-ink); border-radius: 12px; background: #fff; }
.cb-placement:nth-child(1) { background: #fff3c4; }
.cb-placement.cb-me { outline: 4px solid var(--cb-sky); }
.cb-place { font-size: 18px; }
.cb-gain { color: #2e9b1f; }
.cb-total { opacity: 0.7; font-size: 14px; }
.cb-podium { display: flex; align-items: flex-end; justify-content: center; gap: 10px; margin: 8px 0 16px; }
.cb-step { width: 120px; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.cb-step-block { width: 100%; border: 4px solid var(--cb-ink); border-radius: 12px 12px 0 0; display: flex; align-items: flex-start;
  justify-content: center; padding-top: 6px; font-size: 32px; color: #fff; -webkit-text-stroke: 2px var(--cb-ink); }
.cb-step-1 .cb-step-block { height: 130px; background: var(--cb-sun); }
.cb-step-2 .cb-step-block { height: 95px; background: #cfd8e3; }
.cb-step-3 .cb-step-block { height: 70px; background: #e0a36b; }
.cb-step-name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cb-step .cb-crown { font-size: 40px; animation: cb-bob 1s ease-in-out infinite; }


/* ───── U-7: room settings, kick, start ───── */
.cb-lobby-actions { display: flex; gap: 8px; }
.cb-lobby-actions .cb-ready-btn { flex: 1 1 0; width: auto; }
.cb-start-btn { flex: none; font-size: 22px; }
.cb-btn-danger { background: var(--cb-tnt); color: #fff; }
.cb-kick { cursor: pointer; flex: none; width: 28px; height: 28px; border: 2px solid var(--cb-ink); border-radius: 8px;
  background: #fff; font-size: 14px; line-height: 1; padding: 0; }
.cb-kick:hover, .cb-kick:focus-visible { background: var(--cb-tnt); color: #fff; }
.cb-player.cb-kick-confirm { background: #ffe1e2; }
.cb-room-settings { margin-top: 12px; padding-top: 10px; border-top: 3px dashed rgba(43, 33, 64, 0.35); }
.cb-set-title { margin: 0 0 6px; font-size: 16px; text-transform: uppercase; letter-spacing: 1px; }
.cb-set-summary { margin: 0; font-size: 14px; font-weight: 700; }
.cb-set-editor { display: flex; flex-direction: column; gap: 8px; font-size: 14px; }
.cb-set-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.cb-set-row.cb-set-col { flex-direction: column; align-items: stretch; }
.cb-set-label { font-size: 13px; opacity: 0.8; }
.cb-seg { display: inline-flex; align-items: center; border: 3px solid var(--cb-ink); border-radius: 10px; overflow: hidden; background: #fff; }
.cb-seg-wrap { flex-wrap: wrap; }
.cb-seg-btn { cursor: pointer; border: 0; border-right: 2px solid var(--cb-ink); background: transparent; padding: 4px 9px;
  font-size: 13px; font-weight: 900; min-width: 30px; min-height: 30px; }
.cb-seg-btn:last-child { border-right: 0; }
.cb-seg-btn.cb-on { background: var(--cb-sun); }
.cb-seg-btn:disabled { cursor: not-allowed; opacity: 0.4; }
.cb-seg-btn:focus-visible, .cb-tab:focus-visible, .cb-color:focus-visible, .cb-gear:focus-visible,
.cb-check input:focus-visible { outline: 3px solid var(--cb-sky); outline-offset: 1px; }
.cb-step-value { min-width: 2.2em; text-align: center; font-variant-numeric: tabular-nums; border-right: 2px solid var(--cb-ink); padding: 4px 0; }
.cb-pool { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 8px; }
.cb-check { display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; min-height: 26px; }
.cb-check input { width: 18px; height: 18px; accent-color: var(--cb-grass); flex: none; margin: 0; }
.cb-check input:disabled { cursor: not-allowed; }

/* ───── U-7: gear + settings panel ───── */
.cb-gear { position: absolute; top: var(--cb-safe-t); right: var(--cb-safe-r); bottom: auto; left: auto; z-index: 5;
  width: 44px; height: 44px; padding: 0; cursor: pointer; font-size: 24px; line-height: 1;
  border: 3px solid var(--cb-ink); border-radius: 12px; background: var(--cb-paper); box-shadow: 0 3px 0 var(--cb-ink); }
.cb-gear[aria-expanded="true"] { background: var(--cb-sun); }
/* Keep top-right content clear of the gear. */
.cb-killfeed { top: calc(var(--cb-safe-t) + 52px); }
.cb-lobby { padding-top: calc(var(--cb-safe-t) + 52px); }
.cb-modal { position: absolute; inset: 0; z-index: 6; display: flex; align-items: center; justify-content: center;
  padding: var(--cb-safe-t) var(--cb-safe-r) var(--cb-safe-b) var(--cb-safe-l); background: rgba(43, 33, 64, 0.5); }
.cb-settings { width: min(400px, 100%); user-select: text; }
.cb-settings-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.cb-settings-head .cb-set-title { font-size: 22px; margin: 0; }
.cb-tabs { display: flex; gap: 6px; margin-bottom: 12px; }
.cb-tab { cursor: pointer; flex: 1 1 0; border: 3px solid var(--cb-ink); border-radius: 10px; padding: 6px 10px; background: #fff; font-size: 15px; }
.cb-tab.cb-on { background: var(--cb-sky); }
.cb-tabpanel { display: flex; flex-direction: column; gap: 6px; }
.cb-profile { display: flex; gap: 14px; align-items: flex-start; }
.cb-profile-fields { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.cb-profile-fields .cb-field { margin-bottom: 4px; }
.cb-colors { display: grid; grid-template-columns: repeat(6, 1fr); gap: 5px; }
.cb-color { cursor: pointer; aspect-ratio: 1; min-width: 24px; border: 3px solid var(--cb-ink); border-radius: 7px; padding: 0; }
.cb-color.cb-on { outline: 3px solid var(--cb-ink); outline-offset: 2px; transform: scale(1.08); }
/* Voxel-ish preview: square head, block body, accessory on top. --cb-skin is set inline. */
.cb-avatar { --cb-skin: #e74c3c; position: relative; flex: none; width: 84px; height: 124px; margin-top: 12px; }
.cb-av-head { position: absolute; left: 14px; top: 18px; width: 56px; height: 52px; background: var(--cb-skin);
  border: 3px solid var(--cb-ink); border-radius: 6px; box-shadow: inset -6px -6px 0 rgba(0, 0, 0, 0.18); }
.cb-av-eye { position: absolute; top: 18px; width: 8px; height: 12px; background: var(--cb-ink); border-radius: 2px; }
.cb-av-eye:first-child { left: 13px; }
.cb-av-eye:nth-child(2) { right: 13px; }
.cb-av-body { position: absolute; left: 20px; top: 72px; width: 44px; height: 46px; background: var(--cb-skin);
  border: 3px solid var(--cb-ink); border-radius: 5px; box-shadow: inset -6px -6px 0 rgba(0, 0, 0, 0.22); }
.cb-av-arm { position: absolute; top: 2px; width: 14px; height: 34px; background: var(--cb-skin); border: 3px solid var(--cb-ink); border-radius: 4px; }
.cb-av-arm:first-child { left: -18px; }
.cb-av-arm:nth-child(2) { right: -18px; }
.cb-av-acc { position: absolute; pointer-events: none; }
.cb-acc-none { display: none; }
.cb-acc-cap { left: -3px; top: -14px; width: 56px; height: 16px; background: #2c4fd8; border: 3px solid var(--cb-ink);
  border-radius: 10px 10px 2px 2px; box-shadow: 14px 10px 0 -4px #2c4fd8; }
.cb-acc-crown { left: 7px; top: -22px; width: 36px; height: 20px; background: var(--cb-sun);
  clip-path: polygon(0 100%, 0 20%, 25% 60%, 50% 0, 75% 60%, 100% 20%, 100% 100%); }
.cb-acc-visor { left: 2px; top: 14px; width: 46px; height: 14px; background: rgba(76, 201, 240, 0.9); border: 3px solid var(--cb-ink); border-radius: 4px; }
.cb-acc-horns { left: -8px; top: -16px; width: 66px; height: 18px;
  background: linear-gradient(135deg, transparent 50%, #fffaf0 50%) left / 16px 18px no-repeat,
    linear-gradient(225deg, transparent 50%, #fffaf0 50%) right / 16px 18px no-repeat; }
.cb-acc-halo { left: 4px; top: -24px; width: 42px; height: 12px; border: 4px solid var(--cb-sun); border-radius: 50%;
  box-shadow: 0 0 8px var(--cb-sun); }

/* Vote (U-7 host picks) */
.cb-vote-note { margin: 0; font-size: 18px; color: #fff; -webkit-text-stroke: 1px var(--cb-ink); text-shadow: 0 2px 0 var(--cb-ink); text-align: center; }
.cb-mode-card.cb-locked { cursor: default; }
.cb-mode-card.cb-locked:hover { transform: none; }
.cb-mode-card.cb-host-pick { outline: 6px solid var(--cb-sun); transform: translateY(-6px); }
.cb-mode-card:disabled { color: inherit; opacity: 1; }

@keyframes cb-pop { from { transform: scale(0.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }
@keyframes cb-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes cb-shake { 0%, 100% { transform: translate(0, 0); } 25% { transform: translate(-2px, 1px); } 75% { transform: translate(2px, -1px); } }
@keyframes cb-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.55; } }
@keyframes cb-bump { 0% { transform: scale(1); } 40% { transform: scale(1.3); } 100% { transform: scale(1); } }

/* ───── Small screens (U-5). Targets: 375x667 portrait, 667x375 landscape. ─────
   Rules: no fixed width wider than the screen (cards use max-width:100%, and the podium uses vw),
   cards scroll inside themselves when the screen is short, body text stays >= 12px and inputs 16px (no iOS zoom). */
@media (max-width: 600px) {
  .cb-title { font-size: 28px; -webkit-text-stroke-width: 1.5px; }
  .cb-subtitle { font-size: 18px; }
  .cb-card { padding: 14px 16px; }
  .cb-lobby { justify-content: center; }
  .cb-screen:not(.cb-hud) { padding-top: calc(var(--cb-safe-t) + 52px); }
  .cb-profile { flex-direction: column; align-items: center; }
  .cb-profile-fields { width: 100%; }
  .cb-lobby .cb-card { width: 100%; max-width: 420px; }
  .cb-vote { gap: 10px; }
  .cb-vote-timer { font-size: 40px; }
  .cb-vote-cards { flex-direction: column; flex-wrap: nowrap; align-items: stretch; width: 100%; max-width: 420px; gap: 10px; }
  .cb-mode-card { width: 100%; min-height: 0; padding: 10px 14px; gap: 4px; }
  .cb-mode-name { font-size: 19px; }
  .cb-hud-kb-value { font-size: 52px; }
  .cb-hud-top { max-width: 56%; }
  .cb-scoreboard { max-width: 42%; }
  .cb-announce { font-size: 30px; }
  .cb-step { width: min(120px, 27vw); }
  .cb-placement { grid-template-columns: 40px minmax(0, 1fr) auto auto; gap: 6px; padding: 4px 8px; }
}
@media (max-height: 500px) {
  .cb-title { font-size: 24px; margin-bottom: 6px; text-shadow: 0 3px 0 var(--cb-ink); }
  .cb-subtitle { font-size: 16px; margin-bottom: 6px; }
  .cb-card { padding: 10px 16px; border-width: 3px; }
  .cb-field { margin-bottom: 8px; }
  .cb-input { font-size: 16px; padding: 6px 10px; }
  .cb-btn { padding: 6px 14px; font-size: 16px; }
  .cb-lobby .cb-card { width: min(340px, 50%); }
  .cb-players { gap: 3px; margin-bottom: 8px; }
  .cb-player { padding: 3px 8px; }
  .cb-ready-btn { font-size: 18px; }
  .cb-vote { gap: 6px; }
  .cb-vote-timer { font-size: 32px; }
  .cb-vote-cards { flex-direction: row; flex-wrap: wrap; width: 100%; gap: 10px; }
  .cb-mode-card { width: auto; flex: 1 1 160px; max-width: 240px; min-height: 0; padding: 10px 12px; gap: 4px; }
  .cb-mode-name { font-size: 18px; }
  .cb-mode-desc { font-size: 12px; }
  .cb-hud-timer { font-size: 32px; }
  .cb-hud-kb-value { font-size: 44px; }
  .cb-hud-countdown { top: 22%; font-size: 80px; }
  .cb-announcer { top: 18%; }
  .cb-announce { font-size: 26px; }
  .cb-podium { margin: 4px 0 8px; }
  .cb-step-1 .cb-step-block { height: 70px; }
  .cb-step-2 .cb-step-block { height: 52px; }
  .cb-step-3 .cb-step-block { height: 40px; }
  .cb-step .cb-crown { font-size: 28px; }
  .cb-placement { padding: 3px 10px; }
}

/* ───── Touch layout (U-5) ─────
   ui.ts puts .cb-layout-touch on the UI container while <html> has .cb-touch (set by client-app).
   The touch controls own two zones: bottom-left (joystick) and bottom-right (buttons), each
   --cb-touch-zone-w x --cb-touch-zone-h (40% x 45%). Rules:
   1. Persistent in-round UI lives in .cb-hud-band, a grid clipped to the top 55% (bottom: zone height):
      knockback top-left, mode/timer/status/highlight/hazard top-centre, killfeed top-right,
      scoreboard under the knockback (landscape) or centred under the top row (portrait).
   2. Only short, transient, centred text (countdown, announcements) may sit lower, and only in the
      free middle column between the zones. None of it takes pointer events.
   3. The lobby panel (players can brawl in the lobby) is also kept in the top 55%. */
.cb-layout-touch .cb-hud-band {
  display: grid; position: absolute;
  top: var(--cb-safe-t); left: var(--cb-safe-l); right: var(--cb-safe-r); bottom: var(--cb-touch-zone-h);
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  grid-template-rows: auto auto minmax(0, 1fr);
  grid-template-areas: "kb centre feed" "board centre feed" "debug centre feed";
  column-gap: 8px; row-gap: 6px; align-items: start; overflow: hidden;
}
.cb-layout-touch .cb-hud-band > * { position: static; transform: none; inset: auto; }
.cb-layout-touch .cb-hud-kb { grid-area: kb; justify-self: start; }
.cb-layout-touch .cb-hud-top { grid-area: centre; max-width: min(44vw, 360px); }
.cb-layout-touch .cb-killfeed { grid-area: feed; justify-self: end; max-width: 100%; max-height: 100%; overflow: hidden; }
.cb-layout-touch .cb-scoreboard { grid-area: board; justify-self: start; width: min(220px, 100%); max-width: 100%; }
.cb-layout-touch .cb-modehud { grid-area: debug; justify-self: start; max-width: 100%; max-height: 100%; overflow: hidden; }
.cb-layout-touch .cb-hud-kb-label { font-size: 11px; }
.cb-layout-touch .cb-hud-kb-value { font-size: 36px; -webkit-text-stroke-width: 2px; text-shadow: 0 3px 0 var(--cb-ink); }
.cb-layout-touch .cb-hud-mode { font-size: 13px; }
.cb-layout-touch .cb-hud-timer { font-size: 32px; }
.cb-layout-touch .cb-hud-status { font-size: 15px; }
.cb-layout-touch .cb-hud-highlight { font-size: 13px; }
.cb-layout-touch .cb-kill { font-size: 12px; padding: 3px 8px; }
.cb-layout-touch .cb-team { min-width: 0; padding: 2px 8px 4px; border-width: 3px; }
.cb-layout-touch .cb-team-name { font-size: 11px; }
.cb-layout-touch .cb-team-score { font-size: 30px; }
.cb-layout-touch .cb-fuse-value { font-size: 44px; }
.cb-layout-touch .cb-fuse.cb-me .cb-fuse-value { font-size: 52px; }
.cb-layout-touch .cb-hud-highlight.cb-loud { font-size: 15px; }
.cb-layout-touch .cb-block-icon { width: 22px; height: 22px; }
.cb-layout-touch .cb-hud-inv-count { font-size: 26px; }
.cb-layout-touch .cb-hud-countdown { top: 20%; font-size: 80px; }
.cb-layout-touch .cb-announcer { top: 22%; }
.cb-layout-touch .cb-announce { font-size: 24px; padding: 0 8px; }
.cb-layout-touch .cb-toast-error { bottom: auto; top: var(--cb-safe-t); max-width: calc(100% - 24px); }
.cb-layout-touch .cb-lobby { align-items: flex-start; padding-bottom: var(--cb-touch-zone-h); }
.cb-layout-touch .cb-gear { top: var(--cb-safe-t); right: var(--cb-safe-r); bottom: auto; left: auto; }
.cb-layout-touch .cb-killfeed { margin-top: 52px; }
.cb-layout-touch .cb-modal { align-items: flex-start; }
.cb-layout-touch .cb-lobby .cb-card { padding: 10px 14px; }
@media (orientation: portrait) {
  .cb-layout-touch .cb-hud-band {
    grid-template-areas: "kb centre feed" "board board board" "debug debug debug";
  }
  .cb-layout-touch .cb-hud-top { max-width: 42vw; }
  .cb-layout-touch .cb-hud-kb-value { font-size: 30px; }
  .cb-layout-touch .cb-scoreboard { justify-self: center; width: min(260px, 100%); }
}
@media (prefers-reduced-motion: reduce) {
  .cb-ui *, .cb-ui *::before, .cb-ui *::after { animation: none !important; transition: none !important; }
}
`;

/** Injects the stylesheet once per document. Idempotent. */
export function injectStyles(doc: Document = document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS;
  (doc.head ?? doc.documentElement).append(style);
}
