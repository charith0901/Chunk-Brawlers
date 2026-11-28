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
  position: absolute; inset: 0; overflow: hidden;
  pointer-events: none; user-select: none;
  font-family: "Nunito", "Trebuchet MS", "Segoe UI", system-ui, sans-serif;
  font-weight: 800; color: var(--cb-ink);
  z-index: 10;
}
.cb-ui * { box-sizing: border-box; }
.cb-interactive { pointer-events: auto; }
.cb-ui input, .cb-ui button { font: inherit; color: inherit; }

.cb-screen { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 16px; }
.cb-backdrop { background: radial-gradient(circle at 50% 30%, rgba(76, 201, 240, 0.55), rgba(43, 33, 64, 0.55)); }

.cb-card {
  background: var(--cb-paper); border: 4px solid var(--cb-ink); border-radius: 20px;
  box-shadow: var(--cb-shadow); padding: 20px 24px; max-width: 100%;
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
.cb-join .cb-card { width: 420px; }

/* Lobby: docked side panel so players can brawl on the hub island behind it. */
.cb-lobby { justify-content: flex-end; align-items: flex-start; }
.cb-lobby .cb-card { width: 340px; max-height: calc(100% - 32px); overflow: auto; }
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
.cb-vote { flex-direction: column; gap: 16px; }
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

/* HUD */
.cb-hud { display: block; padding: 0; }
.cb-hud-top { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); text-align: center; }
.cb-hud-mode { font-size: 16px; color: #fff; -webkit-text-stroke: 1px var(--cb-ink); text-shadow: 0 2px 0 var(--cb-ink); }
.cb-hud-timer { font-size: 44px; color: #fff; -webkit-text-stroke: 2px var(--cb-ink); text-shadow: 0 4px 0 var(--cb-ink); }
.cb-hud-timer.cb-low { color: var(--cb-tnt); }
.cb-hud-countdown { position: absolute; top: 35%; left: 0; right: 0; text-align: center; font-size: 120px; color: var(--cb-sun);
  -webkit-text-stroke: 4px var(--cb-ink); text-shadow: 0 8px 0 var(--cb-ink); }
.cb-hud-kb { position: absolute; left: 24px; bottom: 20px; }
.cb-hud-kb-label { font-size: 14px; color: #fff; -webkit-text-stroke: 1px var(--cb-ink); }
.cb-hud-kb-value { font-size: 72px; line-height: 1; -webkit-text-stroke: 3px var(--cb-ink); text-shadow: 0 6px 0 var(--cb-ink);
  transition: color 150ms ease; }
.cb-hud-kb-value.cb-danger-critical { animation: cb-shake 0.35s infinite; }
.cb-killfeed { position: absolute; top: 12px; right: 12px; display: flex; flex-direction: column; gap: 6px; align-items: flex-end; max-width: 45%; }
.cb-kill { background: rgba(43, 33, 64, 0.8); color: #fff; padding: 6px 12px; border-radius: 10px; font-size: 15px; animation: cb-pop 200ms ease-out; }
.cb-kill.cb-me { background: rgba(255, 90, 95, 0.9); }
.cb-modehud { position: absolute; top: 12px; left: 12px; min-width: 160px; background: rgba(255, 250, 240, 0.9); border: 3px solid var(--cb-ink);
  border-radius: 14px; padding: 8px 12px; font-size: 14px; }
.cb-modehud:empty { display: none; }
.cb-modehud dl { margin: 0; display: grid; grid-template-columns: auto auto; gap: 2px 12px; }
.cb-modehud dt { opacity: 0.75; }
.cb-modehud dd { margin: 0; text-align: right; }
.cb-modehud dd dl { grid-column: 1 / -1; }

/* Announcements: always on top of every screen. */
.cb-announcer { position: absolute; top: 22%; left: 0; right: 0; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.cb-announce { font-size: 40px; color: #fff; text-align: center; padding: 0 16px; -webkit-text-stroke: 2px var(--cb-ink);
  text-shadow: 0 5px 0 var(--cb-ink); animation: cb-pop 250ms ease-out; }
.cb-toast-error { position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%); background: var(--cb-tnt); color: #fff;
  border: 4px solid var(--cb-ink); border-radius: 14px; padding: 10px 18px; box-shadow: var(--cb-shadow); }

/* Results / match end */
.cb-results .cb-card { width: 460px; }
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

@keyframes cb-pop { from { transform: scale(0.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }
@keyframes cb-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes cb-shake { 0%, 100% { transform: translate(0, 0); } 25% { transform: translate(-2px, 1px); } 75% { transform: translate(2px, -1px); } }

@media (max-width: 600px) {
  .cb-title { font-size: 30px; }
  .cb-lobby { justify-content: center; }
  .cb-hud-kb-value { font-size: 52px; }
  .cb-mode-card { width: 100%; min-height: 0; }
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
