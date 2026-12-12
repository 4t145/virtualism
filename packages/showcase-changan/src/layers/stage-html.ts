/*
 * Full-viewport case-board stage for 《长安十二刻 · 上元灯劫》.
 *
 * Deliberately theme-isolated: it declares its own Xuan-paper palette and an
 * explicit `color-scheme: light`, styles every form control by hand, and does
 * NOT opt into `data-vt-theme-sync="host"`, so host light/dark switches can never
 * break its contrast. Everything is self-contained: no CDN, no external fonts.
 *
 * Authored as `String.raw` so regex and escape sequences in the inline script
 * reach the iframe byte-for-byte; the script therefore avoids `${` and
 * backticks entirely and builds markup by concatenation.
 *
 * Stage action markers (`〔勘验｜…〕`, `〔质证｜…〕`, `〔结案｜…〕`) are the
 * contract with the engine's GM protocol section: buttons emit them, the
 * narrator maps them onto the matching sandbox mechanic.
 */
export const STAGE_HTML = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>靖安司案牍沙盘</title>
<style>
:root {
  color-scheme: light;
  --paper: #f4ede1;
  --paper-hi: #faf6ee;
  --silk: #ebe1d0;
  --silk-deep: #ddcfb6;
  --ink: #231c16;
  --ink-soft: #4f4337;
  --ink-faint: #85776a;
  --line: #231c1629;
  --line-strong: #231c1659;
  --seal: #b5382a;
  --seal-deep: #8e2a1f;
  --seal-wash: #b5382a14;
  --celadon: #2f6b66;
  --celadon-wash: #2f6b661f;
  --bronze: #9a6b28;
  --bronze-wash: #9a6b2824;
  --shadow: 0 1px 0 #ffffff99 inset, 0 6px 18px #231c161a;
  --serif: "Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "SimSun", serif;
  --kai: "Kaiti SC", "STKaiti", "KaiTi", "Noto Serif SC", serif;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  font-family: var(--serif);
  color: var(--ink);
  background:
    radial-gradient(ellipse at 18% 0%, #fffaf0 0%, transparent 55%),
    radial-gradient(ellipse at 100% 100%, #e6d8bf 0%, transparent 60%),
    var(--paper);
  overflow: hidden;
  font-size: 15px;
  line-height: 1.7;
}
button, input, textarea, select {
  font: inherit;
  color: var(--ink);
  background: var(--paper-hi);
  border: 1px solid var(--line-strong);
  border-radius: 6px;
}
button { cursor: pointer; padding: 6px 12px; transition: background 0.15s, border-color 0.15s, color 0.15s, transform 0.1s; }
button:hover:not(:disabled) { background: var(--silk); border-color: var(--ink-soft); }
button:active:not(:disabled) { transform: translateY(1px); }
button:disabled { cursor: not-allowed; color: var(--ink-faint); background: var(--silk); border-color: var(--line); }
button:focus-visible, textarea:focus-visible, input:focus-visible, [tabindex]:focus-visible { outline: 2px solid var(--celadon); outline-offset: 2px; }
.btn-seal { background: var(--seal); border-color: var(--seal-deep); color: var(--paper-hi); }
.btn-seal:hover:not(:disabled) { background: var(--seal-deep); border-color: var(--seal-deep); color: var(--paper-hi); }
.btn-celadon { background: var(--celadon); border-color: var(--celadon); color: var(--paper-hi); }
.btn-celadon:hover:not(:disabled) { background: #245652; border-color: #245652; color: var(--paper-hi); }
.btn-ghost { background: transparent; }
h2 { font-size: 15px; letter-spacing: 0.12em; margin: 0 0 8px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
h2::before { content: ""; width: 4px; height: 15px; background: var(--seal); border-radius: 1px; }
h2 .count { margin-left: auto; font-size: 12px; color: var(--ink-faint); letter-spacing: 0; font-weight: 400; }

.app { height: 100vh; display: grid; grid-template-rows: auto auto minmax(0, 1fr); }

/* ── Bronze water-clock bar ─────────────────────────── */
.clock {
  display: flex; align-items: center; gap: 18px; padding: 10px 18px;
  background: linear-gradient(180deg, var(--silk) 0%, var(--silk-deep) 100%);
  border-bottom: 3px double var(--line-strong);
  flex-wrap: wrap;
}
.brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.brand-seal {
  width: 40px; height: 40px; border-radius: 4px; background: var(--seal); color: var(--paper-hi);
  display: grid; place-items: center; font-family: var(--kai); font-size: 13px; line-height: 1.05; text-align: center;
  box-shadow: 0 0 0 2px var(--silk), 0 0 0 3px var(--seal-deep);
}
.brand-text { display: flex; flex-direction: column; line-height: 1.3; }
.brand-text strong { font-size: 16px; letter-spacing: 0.14em; }
.brand-text span { font-size: 12px; color: var(--ink-faint); letter-spacing: 0.08em; }
.vessel { display: flex; flex-direction: column; gap: 4px; }
.ticks { display: flex; gap: 3px; padding: 4px 6px; border-radius: 6px; background: #231c160f; border: 1px solid var(--line); }
.tick { width: 14px; height: 22px; border-radius: 2px; background: var(--silk); border: 1px solid var(--line); position: relative; overflow: hidden; }
.tick.on { background: linear-gradient(180deg, #c99a4e 0%, var(--bronze) 100%); border-color: #7a521c; }
.tick.on.urgent { background: linear-gradient(180deg, #d4553f 0%, var(--seal) 100%); border-color: var(--seal-deep); animation: drip 1.6s ease-in-out infinite; }
.tick.spent::after { content: ""; position: absolute; left: 3px; right: 3px; bottom: 3px; height: 2px; background: var(--line-strong); border-radius: 1px; }
@keyframes drip { 0%, 100% { opacity: 1; } 50% { opacity: 0.62; } }
.vessel-label { font-size: 11px; color: var(--ink-faint); letter-spacing: 0.1em; }
.time { display: flex; flex-direction: column; line-height: 1.25; min-width: 120px; }
.time .quarter { font-family: var(--kai); font-size: 24px; letter-spacing: 0.08em; }
.time .phase { font-size: 12px; color: var(--ink-soft); }
.badges { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-left: auto; }
.badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--line-strong); background: var(--paper-hi); white-space: nowrap; }
.badge b { font-weight: 700; }
.badge[data-level="calm"] { border-color: var(--celadon); color: var(--celadon); }
.badge[data-level="warn"] { border-color: var(--bronze); color: var(--bronze); background: var(--bronze-wash); }
.badge[data-level="alarm"] { border-color: var(--seal); color: var(--seal); background: var(--seal-wash); }
.badge[data-level="peril"] { border-color: var(--seal-deep); color: var(--paper-hi); background: var(--seal); animation: drip 1.2s ease-in-out infinite; }
.badge[data-level="settled"] { border-color: var(--ink-soft); color: var(--ink-soft); }
.meter { width: 64px; height: 6px; border-radius: 3px; background: var(--silk-deep); overflow: hidden; display: inline-block; }
.meter > i { display: block; height: 100%; background: var(--celadon); border-radius: 3px; transition: width 0.4s; }
.meter.low > i { background: var(--seal); }
.verdict-btn { font-family: var(--kai); font-size: 16px; letter-spacing: 0.2em; padding: 6px 16px; }
.verdict-banner { display: none; width: 100%; font-size: 13px; padding: 6px 12px; border-left: 4px solid var(--seal); background: var(--seal-wash); border-radius: 4px; }
.verdict-banner.show { display: block; }

/* ── Tabs (narrow viewports) ────────────────────────── */
.tabs { display: none; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--line); background: var(--silk); }
.tabs button { flex: 1; padding: 6px 4px; font-size: 14px; letter-spacing: 0.08em; }
.tabs button[aria-selected="true"] { background: var(--ink); color: var(--paper-hi); border-color: var(--ink); }

/* ── Columns ────────────────────────────────────────── */
.cols { display: grid; grid-template-columns: minmax(290px, 26%) minmax(0, 1fr) minmax(290px, 27%); min-height: 0; }
.col { min-height: 0; overflow-y: auto; padding: 14px 16px 18px; }
.col-left { border-right: 1px solid var(--line); background: #ebe1d040; }
.col-right { border-left: 1px solid var(--line); background: #ebe1d040; }
.col-center { display: flex; flex-direction: column; padding: 0; overflow: hidden; }
.section { margin-bottom: 18px; }

/* Map */
.map-wrap { border: 1px solid var(--line-strong); border-radius: 8px; background: var(--paper-hi); padding: 6px; box-shadow: var(--shadow); }
.map { width: 100%; height: auto; display: block; }
.map .wall { fill: var(--silk); stroke: var(--ink); stroke-width: 1.6; }
.map .street { stroke: var(--line-strong); stroke-width: 0.6; }
.map .zhuque { stroke: var(--seal); stroke-width: 3; }
.map .palace { fill: var(--silk-deep); stroke: var(--ink-soft); stroke-width: 1; }
.map .market { fill: var(--bronze-wash); stroke: var(--line-strong); stroke-width: 0.8; }
.map .canal { fill: none; stroke: var(--celadon); stroke-width: 2.2; stroke-dasharray: 5 3; opacity: 0.85; }
.map .tag { font-size: 9px; fill: var(--ink-faint); letter-spacing: 0.1em; }
.map .tag-seal { fill: var(--seal); }
.map .tag-celadon { fill: var(--celadon); }
.ward-node { cursor: pointer; }
.ward-node .plot { fill: var(--paper-hi); stroke: var(--ink); stroke-width: 1.2; transition: fill 0.2s, stroke-width 0.2s; }
.ward-node .label { font-size: 10px; fill: var(--ink); text-anchor: middle; pointer-events: none; font-weight: 700; }
.ward-node .mark { fill: var(--celadon); opacity: 0; }
.ward-node .mark-tick { stroke: var(--paper-hi); stroke-width: 1.4; fill: none; opacity: 0; }
.ward-node .ring { fill: none; stroke: var(--seal); stroke-width: 2; opacity: 0; }
.ward-node:hover .plot { fill: var(--silk); }
.ward-node.is-inspected .plot { fill: var(--celadon-wash); }
.ward-node.is-inspected .mark, .ward-node.is-inspected .mark-tick { opacity: 1; }
.ward-node.is-lead .plot { stroke: var(--bronze); stroke-dasharray: 3 2; stroke-width: 1.8; }
.ward-node.is-selected .plot { stroke-width: 2.6; }
.ward-node.is-current .ring { opacity: 1; animation: pulse 2s ease-in-out infinite; }
@keyframes pulse { 0%, 100% { stroke-opacity: 1; } 50% { stroke-opacity: 0.25; } }
.ward-detail { margin-top: 10px; padding: 10px 12px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--paper-hi); }
.ward-detail .wd-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.ward-detail .wd-name { font-weight: 700; font-size: 16px; }
.ward-detail .wd-sub { font-size: 12px; color: var(--ink-faint); }
.chip { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line-strong); color: var(--ink-soft); background: var(--paper); white-space: nowrap; }
.chip.here { border-color: var(--seal); color: var(--seal); }
.chip.done { border-color: var(--celadon); color: var(--celadon); }
.ward-detail .wd-note { font-size: 13px; color: var(--ink-soft); margin: 6px 0 0; }
.methods { display: flex; gap: 6px; margin: 10px 0 8px; flex-wrap: wrap; }
.methods button { font-size: 12px; padding: 3px 10px; border-radius: 999px; }
.methods button[aria-pressed="true"] { background: var(--ink); color: var(--paper-hi); border-color: var(--ink); }
.go-btn { width: 100%; letter-spacing: 0.2em; }

/* Evidence box */
.armed { display: none; align-items: center; gap: 8px; padding: 6px 10px; margin-bottom: 8px; border-radius: 6px; border: 1px dashed var(--seal); background: var(--seal-wash); font-size: 13px; }
.armed.show { display: flex; }
.armed b { color: var(--seal); }
.armed button { margin-left: auto; font-size: 12px; padding: 2px 8px; }
.clue-list { display: flex; flex-direction: column; gap: 8px; }
.clue {
  text-align: left; width: 100%; padding: 9px 11px; border-radius: 8px; border: 1px solid var(--line-strong);
  background: linear-gradient(180deg, var(--paper-hi) 0%, var(--paper) 100%); position: relative; box-shadow: var(--shadow);
}
.clue:hover:not(:disabled) { border-color: var(--ink-soft); background: var(--paper-hi); }
.clue.is-armed { border: 2px solid var(--seal); padding: 8px 10px; background: var(--paper-hi); }
.clue .c-head { display: flex; align-items: center; gap: 6px; }
.clue .c-title { font-weight: 700; font-size: 14px; flex: 1; }
.clue .c-meta { font-size: 11px; color: var(--ink-faint); margin-top: 2px; }
.clue .c-sum { font-size: 12.5px; color: var(--ink-soft); margin-top: 4px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.clue.is-armed .c-sum { -webkit-line-clamp: unset; display: block; }
.clue .c-verified { font-size: 11px; color: var(--celadon); border: 1px solid var(--celadon); border-radius: 3px; padding: 0 4px; }
.clue .c-armed { display: none; position: absolute; top: -9px; right: 10px; font-size: 11px; background: var(--seal); color: var(--paper-hi); padding: 0 8px; border-radius: 3px; letter-spacing: 0.1em; }
.clue.is-armed .c-armed { display: block; }

/* Chronicle */
.chron-head { padding: 12px 22px 8px; border-bottom: 1px solid var(--line); display: flex; align-items: baseline; gap: 10px; }
.chron-head .world { font-size: 12px; color: var(--ink-faint); margin-left: auto; }
.chronicle { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 26px 24px; scroll-behavior: smooth; }
.chronicle-inner { max-width: 760px; margin: 0 auto; }
.empty { color: var(--ink-faint); text-align: center; padding: 48px 12px; font-family: var(--kai); font-size: 17px; }
.turn { margin-bottom: 22px; padding-bottom: 14px; border-bottom: 1px dashed var(--line); }
.turn:last-child { border-bottom: none; }
.opening-title { display: flex; align-items: center; gap: 10px; margin: 4px 0 14px; font-family: var(--kai); font-size: 20px; letter-spacing: 0.12em; }
.opening-title span { font-family: var(--serif); font-size: 11px; color: var(--paper-hi); background: var(--seal); padding: 1px 8px; border-radius: 3px; letter-spacing: 0.2em; }
.opening-title::after { content: ""; flex: 1; height: 1px; background: linear-gradient(90deg, var(--line-strong), transparent); }
.player-move { display: flex; gap: 10px; align-items: flex-start; margin: 0 0 14px; padding: 8px 12px; border-radius: 8px; background: var(--celadon-wash); border-left: 3px solid var(--celadon); }
.mv-badge { flex: none; font-size: 11px; color: var(--paper-hi); background: var(--celadon); padding: 1px 8px; border-radius: 3px; letter-spacing: 0.2em; margin-top: 3px; }
.mv-text { font-size: 14px; color: var(--ink-soft); white-space: pre-wrap; word-break: break-word; }
.marker { display: inline-block; font-size: 11px; color: var(--seal); border: 1px solid var(--seal); border-radius: 3px; padding: 0 6px; margin-right: 6px; letter-spacing: 0.06em; background: var(--paper-hi); }
.narration { margin: 0 0 12px; text-align: justify; }
.narration p { margin: 0 0 8px; text-indent: 2em; }
.speech { display: flex; gap: 12px; margin: 0 0 14px; align-items: flex-start; }
.portrait { flex: none; width: 46px; height: 58px; border-radius: 6px; overflow: hidden; border: 1px solid var(--line-strong); background: var(--silk); display: grid; place-items: center; box-shadow: var(--shadow); }
.portrait img { width: 100%; height: 100%; object-fit: cover; display: block; }
.portrait .glyph { font-family: var(--kai); font-size: 20px; color: var(--seal); }
.speech-body { flex: 1; min-width: 0; padding: 8px 12px; border-radius: 4px 10px 10px 10px; background: var(--paper-hi); border: 1px solid var(--line); box-shadow: var(--shadow); }
.speaker { font-size: 12px; font-weight: 700; letter-spacing: 0.1em; color: var(--seal-deep); }
.speaker em { font-style: normal; font-weight: 400; color: var(--ink-faint); margin-left: 6px; letter-spacing: 0; }
.speech-line p { margin: 2px 0 0; }
.ink-stream { display: flex; align-items: center; gap: 10px; color: var(--ink-faint); font-size: 13px; font-family: var(--kai); }
.brush { width: 36px; height: 6px; border-radius: 3px; background: linear-gradient(90deg, transparent, var(--ink), transparent); background-size: 200% 100%; animation: ink 1.1s linear infinite; }
@keyframes ink { from { background-position: 100% 0; } to { background-position: -100% 0; } }
.turn-error { font-size: 13px; color: var(--seal-deep); border: 1px solid var(--seal); background: var(--seal-wash); border-radius: 6px; padding: 6px 10px; }
.turn-note { font-size: 12px; color: var(--ink-faint); }
.turn-foot { display: flex; justify-content: flex-end; margin-top: 4px; }
.regen { font-size: 12px; padding: 2px 10px; background: transparent; }

/* Composer */
.composer { border-top: 2px solid var(--line-strong); padding: 10px 22px 14px; background: linear-gradient(180deg, var(--silk) 0%, var(--paper) 100%); }
.focus-line { font-size: 12px; color: var(--ink-soft); margin-bottom: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.focus-line b { color: var(--seal); font-weight: 700; margin-right: 4px; }
.quick { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.quick button { font-size: 12.5px; padding: 3px 10px; border-radius: 999px; background: var(--paper-hi); }
.compose-row { display: flex; gap: 8px; align-items: flex-end; }
.compose-row textarea { flex: 1; min-height: 46px; max-height: 140px; resize: vertical; padding: 8px 10px; line-height: 1.6; background: var(--paper-hi); border-color: var(--line-strong); }
.compose-row textarea::placeholder { color: var(--ink-faint); }
.compose-actions { display: flex; flex-direction: column; gap: 6px; }
.send-btn { font-family: var(--kai); font-size: 16px; letter-spacing: 0.16em; padding: 8px 16px; }
.stop-btn { display: none; }
.stop-btn.show { display: inline-block; }
.toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%) translateY(20px); opacity: 0; background: var(--ink); color: var(--paper-hi); padding: 6px 16px; border-radius: 999px; font-size: 13px; transition: opacity 0.25s, transform 0.25s; pointer-events: none; z-index: 30; }
.toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

/* Suspects */
.suspect { position: relative; padding: 12px; margin-bottom: 12px; border-radius: 10px; border: 1px solid var(--line-strong); background: linear-gradient(180deg, var(--paper-hi) 0%, var(--paper) 100%); box-shadow: var(--shadow); overflow: hidden; }
.suspect.is-broken { border-color: var(--seal); }
.s-head { display: flex; gap: 12px; align-items: center; }
.s-head .portrait { width: 58px; height: 72px; }
.s-name { font-size: 17px; font-weight: 700; letter-spacing: 0.1em; }
.s-title { font-size: 12px; color: var(--ink-faint); }
.s-tags { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px; }
.suspicion { margin: 10px 0 6px; font-size: 11px; color: var(--ink-faint); display: flex; align-items: center; gap: 8px; }
.suspicion .bar { flex: 1; height: 6px; border-radius: 3px; background: var(--silk-deep); overflow: hidden; }
.suspicion .bar i { display: block; height: 100%; background: linear-gradient(90deg, var(--bronze), var(--seal)); transition: width 0.4s; }
.statement { margin: 0; font-size: 13px; color: var(--ink-soft); padding: 6px 10px; border-left: 3px solid var(--line-strong); background: #ebe1d066; border-radius: 0 6px 6px 0; font-family: var(--kai); }
.suspect.is-broken .statement { border-left-color: var(--seal); }
.stamp {
  position: absolute; right: 10px; top: 12px; transform: rotate(-14deg); border: 3px double var(--seal); color: var(--seal);
  font-family: var(--kai); font-size: 15px; letter-spacing: 0.12em; padding: 2px 8px; border-radius: 4px; opacity: 0.88; background: #faf6eecc; pointer-events: none;
}
.s-actions { display: flex; gap: 6px; margin-top: 10px; flex-wrap: wrap; }
.s-actions button { flex: 1; font-size: 13px; }
.present-btn { animation: beckon 1.8s ease-in-out infinite; }
@keyframes beckon { 0%, 100% { box-shadow: 0 0 0 0 #b5382a00; } 50% { box-shadow: 0 0 0 4px #b5382a33; } }

/* Verdict modal */
.modal { position: fixed; inset: 0; background: #231c1673; display: none; align-items: center; justify-content: center; padding: 16px; z-index: 20; }
.modal.show { display: flex; }
.modal-panel { width: min(640px, 100%); max-height: calc(100vh - 32px); overflow-y: auto; background: var(--paper); border-radius: 12px; border: 1px solid var(--line-strong); box-shadow: 0 20px 60px #231c1659; padding: 18px 20px; }
.modal-title { font-family: var(--kai); font-size: 24px; letter-spacing: 0.2em; display: flex; align-items: center; gap: 10px; margin: 0 0 4px; }
.modal-title .brand-seal { width: 34px; height: 34px; font-size: 12px; }
.modal-sub { font-size: 12.5px; color: var(--ink-faint); margin: 0 0 12px; }
.pick { display: grid; gap: 8px; margin-bottom: 14px; }
.pick-suspects { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.pick-wards { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
.pick button { text-align: left; padding: 8px 10px; display: flex; gap: 8px; align-items: center; border-radius: 8px; }
.pick button[aria-pressed="true"] { border: 2px solid var(--seal); padding: 7px 9px; background: var(--seal-wash); }
.pick .portrait { width: 34px; height: 42px; }
.pick small { display: block; font-size: 11px; color: var(--ink-faint); line-height: 1.3; }
.check { display: flex; gap: 8px; align-items: flex-start; font-size: 13.5px; margin: 4px 0 14px; cursor: pointer; }
.check input { width: 16px; height: 16px; margin-top: 4px; accent-color: var(--seal); }
.verdict-preview { font-size: 13px; color: var(--ink-soft); padding: 8px 12px; border-left: 3px solid var(--seal); background: var(--seal-wash); border-radius: 0 6px 6px 0; margin-bottom: 14px; min-height: 2.4em; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }

@media (max-width: 1080px) {
  .tabs { display: flex; }
  .cols { grid-template-columns: minmax(0, 1fr); }
  .col { display: none; border: none; }
  body[data-pane="map"] .col-left, body[data-pane="cast"] .col-right { display: block; }
  body[data-pane="chronicle"] .col-center { display: flex; }
  .clock { gap: 10px; padding: 8px 12px; }
  .brand-text span { display: none; }
  .tick { width: 10px; height: 18px; }
  .badges { margin-left: 0; }
  .chronicle { padding: 12px 14px 18px; }
  .composer { padding: 8px 12px 12px; }
  .pick-suspects { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
</style>
</head>
<body data-pane="chronicle">
<div class="app">
  <header class="clock" aria-label="铜壶滴漏 · 十二刻沙盘">
    <div class="brand">
      <div class="brand-seal" aria-hidden="true">靖安<br>司印</div>
      <div class="brand-text"><strong>铜壶滴漏</strong><span>十二刻沙盘 · 上元灯劫</span></div>
    </div>
    <div class="vessel">
      <div class="ticks" id="ticks" role="img" aria-label="余刻"></div>
      <div class="vessel-label">浮箭余刻 · 子正燃灯</div>
    </div>
    <div class="time"><span class="quarter" id="quarter-name">酉正二刻</span><span class="phase" id="phase">华灯初上</span></div>
    <div class="badges">
      <span class="badge" id="alert" data-level="calm">暗流</span>
      <span class="badge">所在 <b id="ward-badge">靖安司正堂</b></span>
      <span class="badge">心神威仪 <span class="meter" id="composure-meter"><i id="composure-fill" style="width:100%"></i></span><b id="composure-val">100</b></span>
      <span class="badge">已破口供 <b id="breaks">0 / 3</b></span>
      <button type="button" class="btn-seal verdict-btn" id="verdict-open">朱批结案</button>
    </div>
    <div class="verdict-banner" id="verdict-banner"></div>
  </header>

  <nav class="tabs" role="tablist" aria-label="分栏">
    <button type="button" role="tab" data-pane="map" aria-selected="false">舆图 · 证物</button>
    <button type="button" role="tab" data-pane="chronicle" aria-selected="true">堂审纪事</button>
    <button type="button" role="tab" data-pane="cast" aria-selected="false">涉案人物</button>
  </nav>

  <main class="cols">
    <section class="col col-left" aria-label="长安五坊舆图与证物案匣">
      <div class="section">
        <h2>长安五坊舆图</h2>
        <div class="map-wrap">
          <svg class="map" id="map" viewBox="0 0 360 300" role="group" aria-label="长安五坊舆图">
            <rect class="wall" x="14" y="24" width="332" height="262" rx="2"/>
            <line class="street" x1="14" y1="88" x2="346" y2="88"/>
            <line class="street" x1="14" y1="146" x2="346" y2="146"/>
            <line class="street" x1="14" y1="196" x2="346" y2="196"/>
            <line class="street" x1="14" y1="242" x2="346" y2="242"/>
            <line class="street" x1="52" y1="24" x2="52" y2="286"/>
            <line class="street" x1="112" y1="88" x2="112" y2="286"/>
            <line class="street" x1="248" y1="88" x2="248" y2="286"/>
            <line class="street" x1="306" y1="88" x2="306" y2="286"/>
            <rect class="palace" x="128" y="24" width="104" height="60"/>
            <text class="tag" x="180" y="50" text-anchor="middle">宫城 · 皇城</text>
            <line class="zhuque" x1="180" y1="84" x2="180" y2="286"/>
            <text class="tag tag-seal" x="188" y="262">朱雀大街</text>
            <rect class="market" x="252" y="98" width="50" height="44"/>
            <text class="tag" x="277" y="124" text-anchor="middle">东市</text>
            <path class="canal" d="M92 186 C112 214 160 214 196 200 C228 188 252 168 276 150 C296 134 310 112 312 92"/>
            <text class="tag tag-celadon" x="214" y="214">暗渠 · 引水渠</text>
            <text class="tag" x="332" y="40" text-anchor="end">北 ↑</text>
            <g class="ward-node" data-ward="xishi" tabindex="0" role="button" aria-label="西市波斯邸店">
              <rect class="ring" x="52" y="94" width="58" height="50" rx="4"/>
              <rect class="plot" x="56" y="98" width="50" height="42" rx="2"/>
              <text class="label" x="81" y="123">西市</text>
              <circle class="mark" cx="102" cy="102" r="6"/><path class="mark-tick" d="M99 102 L101.5 104.5 L105 99.5"/>
            </g>
            <g class="ward-node" data-ward="jingansi" tabindex="0" role="button" aria-label="靖安司正堂">
              <rect class="ring" x="114" y="94" width="48" height="42" rx="4"/>
              <rect class="plot" x="118" y="98" width="40" height="34" rx="2"/>
              <text class="label" x="138" y="119">靖安司</text>
              <circle class="mark" cx="154" cy="102" r="6"/><path class="mark-tick" d="M151 102 L153.5 104.5 L157 99.5"/>
            </g>
            <g class="ward-node" data-ward="huaiyuan" tabindex="0" role="button" aria-label="怀远坊祆祠暗渠">
              <rect class="ring" x="62" y="152" width="52" height="42" rx="4"/>
              <rect class="plot" x="66" y="156" width="44" height="34" rx="2"/>
              <text class="label" x="88" y="177">怀远坊</text>
              <circle class="mark" cx="106" cy="160" r="6"/><path class="mark-tick" d="M103 160 L105.5 162.5 L109 157.5"/>
            </g>
            <g class="ward-node" data-ward="pingkang" tabindex="0" role="button" aria-label="平康坊绛纱阁">
              <rect class="ring" x="196" y="94" width="52" height="42" rx="4"/>
              <rect class="plot" x="200" y="98" width="44" height="34" rx="2"/>
              <text class="label" x="222" y="119">平康坊</text>
              <circle class="mark" cx="240" cy="102" r="6"/><path class="mark-tick" d="M237 102 L239.5 104.5 L243 99.5"/>
            </g>
            <g class="ward-node" data-ward="denglou" tabindex="0" role="button" aria-label="兴庆宫花萼灯楼">
              <rect class="ring" x="280" y="32" width="62" height="58" rx="4"/>
              <rect class="plot" x="284" y="36" width="54" height="50" rx="2"/>
              <text class="label" x="311" y="58">兴庆宫</text>
              <text class="label" x="311" y="72">花萼楼</text>
              <circle class="mark" cx="334" cy="40" r="6"/><path class="mark-tick" d="M331 40 L333.5 42.5 L337 37.5"/>
            </g>
          </svg>
        </div>
        <div class="ward-detail" id="ward-detail"></div>
      </div>
      <div class="section">
        <h2>证物案匣 <span class="count" id="clue-count"></span></h2>
        <div class="armed" id="armed-left"></div>
        <div class="clue-list" id="clues"></div>
      </div>
    </section>

    <section class="col col-center" aria-label="靖安司堂审与坊市纪事录">
      <div class="chron-head"><h2>靖安司堂审与坊市纪事录</h2><span class="world" id="world-title"></span></div>
      <div class="chronicle" id="chronicle"><div class="chronicle-inner" id="chronicle-inner"></div></div>
      <div class="composer">
        <div class="focus-line" id="focus-line"></div>
        <div class="quick" id="quick">
          <button type="button" data-quick="archive">调阅架阁库卷宗</button>
          <button type="button" data-quick="inspect">勘验当前坊市</button>
          <button type="button" data-quick="focus">梳理案情焦点</button>
          <button type="button" data-quick="flaw">质证破绽</button>
        </div>
        <div class="compose-row">
          <textarea id="composer" rows="2" placeholder="朱笔问讯：写下堂谕、问话或行动（Enter 发出，Shift+Enter 换行）"></textarea>
          <div class="compose-actions">
            <button type="button" class="stop-btn" id="stop-btn">停止推演</button>
            <button type="button" class="btn-seal send-btn" id="send-btn">发堂问讯</button>
          </div>
        </div>
      </div>
    </section>

    <section class="col col-right" aria-label="涉案人物供状录">
      <h2>涉案人物供状录</h2>
      <div class="armed" id="armed-right"></div>
      <div id="suspects"></div>
    </section>
  </main>
</div>

<div class="modal" id="verdict-modal" role="dialog" aria-modal="true" aria-labelledby="verdict-title">
  <div class="modal-panel">
    <h3 class="modal-title" id="verdict-title"><span class="brand-seal" aria-hidden="true">朱批</span>朱批结案</h3>
    <p class="modal-sub">指认主谋，部署拦截。一经朱批，覆水难收。</p>
    <h2>指认主谋</h2>
    <div class="pick pick-suspects" id="pick-suspects"></div>
    <h2>拦截部署</h2>
    <div class="pick pick-wards" id="pick-wards"></div>
    <label class="check"><input type="checkbox" id="preserve-ledger" checked><span>保全兵部旧档与陇右名册，随案封存，呈送御前</span></label>
    <div class="verdict-preview" id="verdict-preview"></div>
    <div class="modal-actions">
      <button type="button" class="btn-ghost" id="verdict-cancel">暂且搁笔</button>
      <button type="button" class="btn-seal" id="verdict-submit">朱批定案</button>
    </div>
  </div>
</div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>

<script>
(function () {
  'use strict';
  var V = window.Virtualism;
  var WARD_ORDER = ['jingansi', 'xishi', 'pingkang', 'huaiyuan', 'denglou'];
  var SUSPECT_ORDER = ['peizhao', 'alou', 'xieyun'];
  var METHOD_LABELS = { search: '搜检物证', archive: '调阅坊籍', interrogate_witness: '询问证人' };
  var METHOD_PHRASES = {
    search: '亲自搜检现场物证。',
    archive: '调阅此处坊籍文书。',
    interrogate_witness: '寻访坊中证人问话。'
  };
  var ALERT_LEVELS = { '暗流': 'calm', '警讯': 'warn', '告急': 'alarm', '危殆': 'peril', '尘埃落定': 'settled' };
  var MARKER_RE = /^〔([^｜〕]+)((?:｜[^｜〕]*)*)〕\s*/;

  var ui = {
    snap: null,
    selectedWard: '',
    method: 'search',
    armedClue: '',
    pane: 'chronicle',
    verdict: { accused: '', intercept: '' },
    avatars: {},
    pendingAvatars: {},
    chronicleHtml: ''
  };

  function $(id) { return document.getElementById(id); }
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
  function str(v, d) { return typeof v === 'string' ? v : (d || ''); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
    });
  }
  function md(text) {
    var safe = esc(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    return safe.split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join('');
  }
  function toast(message) {
    var el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  function world() { return obj(ui.snap && ui.snap.publicWorldState); }
  function streaming() { return Boolean(ui.snap && ui.snap.isStreaming); }
  function caseClosed() { return obj(world().dossier).caseClosed === true; }
  function remaining() {
    var sh = obj(world().shichen);
    return num(sh.remainingQuarters, num(sh.maxQuarters, 12));
  }
  function wardName(id) { return str(obj(obj(world().wards)[id]).name, id); }
  function suspectName(id) { return str(obj(obj(world().suspects)[id]).name, id); }
  function clueTitle(id) { return str(obj(obj(world().clues)[id]).title, id); }

  function send(prompt) {
    if (!V || streaming()) { return false; }
    V.sendPrompt(prompt);
    if (window.matchMedia('(max-width: 1080px)').matches) { setPane('chronicle'); }
    return true;
  }

  /* Portraits: actors arrive pre-hydrated; any lingering cas:// URI is resolved once and cached. */
  function avatarOf(id) {
    var actor = obj(obj(ui.snap && ui.snap.actors)[id]);
    var src = str(obj(actor.presentation).avatar);
    if (src.indexOf('cas://') !== 0) { return src; }
    if (Object.prototype.hasOwnProperty.call(ui.avatars, src)) { return ui.avatars[src]; }
    if (V && !ui.pendingAvatars[src]) {
      ui.pendingAvatars[src] = true;
      V.resolveAsset(src).then(function (url) {
        ui.avatars[src] = url || '';
        ui.chronicleHtml = '';
        render();
      });
    }
    return '';
  }
  function portrait(id, name) {
    var src = avatarOf(id);
    if (src) { return '<div class="portrait"><img alt="' + esc(name) + '" src="' + esc(src) + '"></div>'; }
    return '<div class="portrait"><span class="glyph">' + esc(String(name || '?').charAt(0)) + '</span></div>';
  }

  /* ── Water-clock bar ── */
  function renderClock() {
    var w = world();
    var sh = obj(w.shichen);
    var dossier = obj(w.dossier);
    var max = Math.max(1, num(sh.maxQuarters, 12));
    var rem = Math.max(0, Math.min(max, remaining()));
    var ticks = '';
    for (var i = 0; i < max; i += 1) {
      var on = i < rem;
      ticks += '<span class="tick ' + (on ? 'on' : 'spent') + (on && rem <= 3 ? ' urgent' : '') + '"></span>';
    }
    $('ticks').innerHTML = ticks;
    $('ticks').setAttribute('aria-label', '余 ' + rem + ' 刻 / 共 ' + max + ' 刻');
    $('quarter-name').textContent = str(sh.quarterName, '酉正二刻');
    $('phase').textContent = str(sh.phase, '华灯初上') + ' · 余 ' + rem + ' 刻';
    var level = str(sh.alertLevel, '暗流');
    $('alert').textContent = level;
    $('alert').setAttribute('data-level', ALERT_LEVELS[level] || 'calm');
    $('ward-badge').textContent = wardName(str(sh.currentWard, 'jingansi'));
    var composure = Math.max(0, Math.min(100, num(dossier.composure, 100)));
    $('composure-fill').style.width = composure + '%';
    $('composure-meter').classList.toggle('low', composure <= 40);
    $('composure-val').textContent = String(composure);
    $('breaks').textContent = num(dossier.breakthroughs, 0) + ' / 3';
    var closed = dossier.caseClosed === true;
    var openBtn = $('verdict-open');
    openBtn.disabled = closed || streaming();
    openBtn.textContent = closed ? '已朱批' : '朱批结案';
    var banner = $('verdict-banner');
    banner.classList.toggle('show', closed && str(dossier.verdictSummary).length > 0);
    banner.textContent = closed ? '结案判词：' + str(dossier.verdictSummary) : '';
  }

  /* ── Map & ward detail ── */
  function renderMap() {
    var w = world();
    var wards = obj(w.wards);
    var current = str(obj(w.shichen).currentWard, 'jingansi');
    if (!ui.selectedWard) { ui.selectedWard = current; }
    var nodes = document.querySelectorAll('.ward-node');
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var id = node.getAttribute('data-ward') || '';
      var ward = obj(wards[id]);
      node.classList.toggle('is-current', id === current);
      node.classList.toggle('is-inspected', ward.inspected === true);
      node.classList.toggle('is-selected', id === ui.selectedWard);
      node.classList.toggle('is-lead', ward.inspected !== true && str(ward.status).indexOf('线索') !== -1);
    }
  }

  function renderWardDetail() {
    var w = world();
    var id = ui.selectedWard;
    var ward = obj(obj(w.wards)[id]);
    var current = str(obj(w.shichen).currentWard, 'jingansi');
    var blocked = streaming() || caseClosed() || remaining() <= 0;
    var chips = '';
    if (id === current) { chips += '<span class="chip here">推事所在</span>'; }
    chips += '<span class="chip' + (ward.inspected === true ? ' done' : '') + '">' + esc(str(ward.status, '未勘')) + '</span>';
    var methods = '';
    for (var key in METHOD_LABELS) {
      if (Object.prototype.hasOwnProperty.call(METHOD_LABELS, key)) {
        methods += '<button type="button" data-method="' + key + '" aria-pressed="' + (ui.method === key) + '">' + METHOD_LABELS[key] + '</button>';
      }
    }
    $('ward-detail').innerHTML =
      '<div class="wd-head"><span class="wd-name">' + esc(str(ward.name, id)) + '</span>' + chips + '</div>' +
      '<div class="wd-sub">' + esc(str(ward.subtitle)) + '</div>' +
      (str(ward.note) ? '<p class="wd-note">' + esc(ward.note) + '</p>' : '') +
      '<div class="methods" role="group" aria-label="勘验之法">' + methods + '</div>' +
      '<button type="button" class="btn-celadon go-btn" id="go-inspect"' + (blocked ? ' disabled' : '') + '>前往勘验 · 耗一刻</button>';
  }

  function inspectPrompt(id, method) {
    var ward = obj(obj(world().wards)[id]);
    return '〔勘验｜' + id + '｜' + method + '〕前往' + str(ward.name, id) + '（' + str(ward.subtitle) + '），' + METHOD_PHRASES[method];
  }

  /* ── Evidence box ── */
  function renderClues() {
    var clues = obj(world().clues);
    var ids = Object.keys(clues);
    if (ui.armedClue && ids.indexOf(ui.armedClue) === -1) { ui.armedClue = ''; }
    $('clue-count').textContent = ids.length + ' 件';
    var html = '';
    for (var i = 0; i < ids.length; i += 1) {
      var id = ids[i];
      var c = obj(clues[id]);
      var armed = id === ui.armedClue;
      html += '<button type="button" class="clue' + (armed ? ' is-armed' : '') + '" data-clue="' + esc(id) + '" aria-pressed="' + armed + '">' +
        '<span class="c-armed">已执</span>' +
        '<div class="c-head"><span class="c-title">' + esc(str(c.title, id)) + '</span>' +
        (c.verified === true ? '<span class="c-verified">已核</span>' : '') + '</div>' +
        '<div class="c-meta">' + esc(str(c.category, '物证')) + ' · 出自' + esc(wardName(str(c.sourceWard))) + '</div>' +
        '<div class="c-sum">' + esc(str(c.summary)) + '</div></button>';
    }
    $('clues').innerHTML = html || '<div class="empty">证物匣尚空。</div>';
    var armedHtml = ui.armedClue
      ? '<span>已执证物：<b>《' + esc(clueTitle(ui.armedClue)) + '》</b></span><button type="button" data-disarm="1">放下</button>'
      : '';
    var left = $('armed-left');
    var right = $('armed-right');
    left.innerHTML = armedHtml;
    right.innerHTML = armedHtml ? armedHtml.replace('已执证物：', '持此证物，择人质证：') : '';
    left.classList.toggle('show', Boolean(armedHtml));
    right.classList.toggle('show', Boolean(armedHtml));
  }

  /* ── Suspects ── */
  function renderSuspects() {
    var w = world();
    var suspects = obj(w.suspects);
    var ids = SUSPECT_ORDER.filter(function (id) { return Object.prototype.hasOwnProperty.call(suspects, id); });
    Object.keys(suspects).forEach(function (id) { if (ids.indexOf(id) === -1) { ids.push(id); } });
    var blocked = streaming() || caseClosed();
    var armedTitle = ui.armedClue ? clueTitle(ui.armedClue) : '';
    var html = '';
    for (var i = 0; i < ids.length; i += 1) {
      var id = ids[i];
      var s = obj(suspects[id]);
      var name = str(s.name, id);
      var broken = s.contradictionBroken === true;
      var suspicion = Math.max(0, Math.min(100, num(s.suspicion, 0)));
      html += '<article class="suspect' + (broken ? ' is-broken' : '') + '">' +
        (broken ? '<div class="stamp">口供已破</div>' : '') +
        '<div class="s-head">' + portrait(id, name) +
        '<div><div class="s-name">' + esc(name) + '</div><div class="s-title">' + esc(str(s.title)) + '</div>' +
        '<div class="s-tags"><span class="chip">' + esc(wardName(str(s.ward))) + '</span><span class="chip">' + esc(str(s.attitude, '—')) + '</span></div></div></div>' +
        '<div class="suspicion">嫌疑<span class="bar"><i style="width:' + suspicion + '%"></i></span>' + suspicion + '</div>' +
        '<blockquote class="statement">' + esc(str(s.statement)) + '</blockquote>' +
        '<div class="s-actions">' +
        '<button type="button" data-summon="' + esc(id) + '"' + (blocked ? ' disabled' : '') + '>传唤问讯</button>' +
        (armedTitle && !broken
          ? '<button type="button" class="btn-seal present-btn" data-present="' + esc(id) + '"' + (blocked || remaining() <= 0 ? ' disabled' : '') + '>出示〈' + esc(armedTitle) + '〉质证</button>'
          : '') +
        '</div></article>';
    }
    $('suspects').innerHTML = html;
  }

  /* ── Chronicle ── */
  function describeMarker(text) {
    var m = MARKER_RE.exec(text);
    if (!m) { return { label: '', rest: text }; }
    var kind = m[1];
    var parts = m[2].split('｜').slice(1);
    var label = kind;
    if (kind === '勘验') { label = '勘验 · ' + wardName(parts[0] || '') + ' · ' + (METHOD_LABELS[parts[1] || ''] || parts[1] || ''); }
    else if (kind === '质证') { label = '质证 · ' + suspectName(parts[0] || '') + ' · 《' + clueTitle(parts[1] || '') + '》'; }
    else if (kind === '结案') { label = '结案 · 指认' + suspectName(parts[0] || '') + ' · 拦截' + wardName(parts[1] || ''); }
    return { label: label, rest: text.slice(m[0].length) };
  }

  function renderSegment(seg) {
    var s = obj(seg);
    if (s.kind === 'speech') {
      var cid = str(s.characterId);
      var actor = obj(obj(ui.snap.actors)[cid]);
      var name = str(actor.name, suspectName(cid));
      var emotion = str(obj(s.attributes).emotion);
      return '<div class="speech">' + portrait(cid, name) + '<div class="speech-body"><div class="speaker">' + esc(name) +
        (emotion ? '<em>' + esc(emotion) + '</em>' : '') + '</div><div class="speech-line">' + md(str(s.markdown)) + '</div></div></div>';
    }
    return '<div class="narration">' + md(str(s.markdown)) + '</div>';
  }

  function renderTurn(turn, live) {
    var t = obj(turn);
    var n = num(t.turn, 0);
    var status = str(t.status, 'completed');
    var html = '<article class="turn" data-status="' + esc(status) + '">';
    if (str(t.openingTitle)) { html += '<div class="opening-title"><span>开篇</span>' + esc(t.openingTitle) + '</div>'; }
    if (str(t.userText)) {
      var mv = describeMarker(t.userText);
      html += '<div class="player-move"><span class="mv-badge">推事</span><div class="mv-text">' +
        (mv.label ? '<span class="marker">' + esc(mv.label) + '</span>' : '') + esc(mv.rest) + '</div></div>';
    }
    var segs = Array.isArray(t.segments) ? t.segments : [];
    for (var i = 0; i < segs.length; i += 1) { html += renderSegment(segs[i]); }
    if (status === 'streaming') { html += '<div class="ink-stream"><span class="brush"></span>墨迹未干，推演之中……</div>'; }
    if (str(t.errorMessage)) { html += '<div class="turn-error">' + esc(t.errorMessage) + '</div>'; }
    if (status === 'aborted' || status === 'interrupted') { html += '<div class="turn-note">（此回合推演已中止）</div>'; }
    if (n >= 1 && status !== 'streaming' && !live) {
      html += '<div class="turn-foot"><button type="button" class="regen" data-regen="' + n + '">重演此回合</button></div>';
    }
    return html + '</article>';
  }

  function renderChronicle() {
    var snap = ui.snap;
    $('world-title').textContent = str(snap.worldTitle);
    var turns = Array.isArray(snap.turns) ? snap.turns : [];
    var live = streaming();
    var html = '';
    for (var i = 0; i < turns.length; i += 1) { html += renderTurn(turns[i], live); }
    if (!html) { html = '<div class="empty">案牍尚空——在下方朱笔问讯案写下第一道堂谕。</div>'; }
    if (html === ui.chronicleHtml) { return; }
    var box = $('chronicle');
    var nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    ui.chronicleHtml = html;
    $('chronicle-inner').innerHTML = html;
    if (nearBottom || live) { box.scrollTop = box.scrollHeight; }
  }

  function renderComposer() {
    var live = streaming();
    var dossier = obj(world().dossier);
    $('focus-line').innerHTML = '<b>案情焦点</b>' + esc(str(dossier.currentFocus, '—'));
    $('send-btn').disabled = live || !V;
    $('stop-btn').classList.toggle('show', live);
    var quick = document.querySelectorAll('#quick button');
    for (var i = 0; i < quick.length; i += 1) {
      var kind = quick[i].getAttribute('data-quick');
      quick[i].disabled = kind === 'focus' ? !V || caseClosed() : live || !V || caseClosed() || ((kind === 'archive' || kind === 'inspect') && remaining() <= 0);
    }
  }

  function render() {
    if (!ui.snap) { return; }
    renderClock();
    renderMap();
    renderWardDetail();
    renderClues();
    renderSuspects();
    renderChronicle();
    renderComposer();
    if ($('verdict-modal').classList.contains('show')) { renderVerdict(); }
  }

  /* ── Verdict modal ── */
  function renderVerdict() {
    var w = world();
    var suspects = obj(w.suspects);
    var wards = obj(w.wards);
    var sHtml = '';
    SUSPECT_ORDER.forEach(function (id) {
      if (!Object.prototype.hasOwnProperty.call(suspects, id)) { return; }
      var s = obj(suspects[id]);
      sHtml += '<button type="button" data-accuse="' + id + '" aria-pressed="' + (ui.verdict.accused === id) + '">' + portrait(id, str(s.name, id)) +
        '<span>' + esc(str(s.name, id)) + '<small>' + esc(str(s.title)) + '</small></span></button>';
    });
    $('pick-suspects').innerHTML = sHtml;
    var wHtml = '';
    WARD_ORDER.forEach(function (id) {
      if (!Object.prototype.hasOwnProperty.call(wards, id)) { return; }
      var ward = obj(wards[id]);
      wHtml += '<button type="button" data-intercept="' + id + '" aria-pressed="' + (ui.verdict.intercept === id) + '"><span>' + esc(str(ward.name, id)) +
        '<small>' + esc(str(ward.subtitle)) + '</small></span></button>';
    });
    $('pick-wards').innerHTML = wHtml;
    var ready = Boolean(ui.verdict.accused && ui.verdict.intercept);
    $('verdict-submit').disabled = !ready || streaming() || caseClosed();
    $('verdict-preview').textContent = ready
      ? '朱批：主谋' + suspectName(ui.verdict.accused) + '；即刻调金吾卫与靖安司游奕于' + wardName(ui.verdict.intercept) + '布防截击' + ($('preserve-ledger').checked ? '；兵部旧档与陇右名册随案封存，呈送御前。' : '。')
      : '择定主谋与拦截之处，方可落笔。';
  }
  function openVerdict() {
    if (caseClosed()) { return; }
    $('verdict-modal').classList.add('show');
    renderVerdict();
    var first = document.querySelector('#pick-suspects button');
    if (first) { first.focus(); }
  }
  function closeVerdict() {
    $('verdict-modal').classList.remove('show');
    $('verdict-open').focus();
  }
  function submitVerdict() {
    var accused = ui.verdict.accused;
    var intercept = ui.verdict.intercept;
    if (!accused || !intercept) { return; }
    var preserve = $('preserve-ledger').checked;
    var prompt = '〔结案｜' + accused + '｜' + intercept + '｜' + (preserve ? '存档' : '不存档') + '〕朱批定案：主谋' + suspectName(accused) +
      '；即刻调金吾卫与靖安司游奕于' + wardName(intercept) + '布防截击' + (preserve ? '；兵部旧档与陇右名册随案封存，呈送御前。' : '。');
    if (send(prompt)) { closeVerdict(); }
  }

  /* ── Panes ── */
  function setPane(pane) {
    ui.pane = pane;
    document.body.setAttribute('data-pane', pane);
    var tabs = document.querySelectorAll('.tabs button');
    for (var i = 0; i < tabs.length; i += 1) {
      tabs[i].setAttribute('aria-selected', String(tabs[i].getAttribute('data-pane') === pane));
    }
  }

  /* ── Composer ── */
  function sendComposer() {
    var box = $('composer');
    var text = box.value.trim();
    if (!text) { box.focus(); return; }
    if (send(text)) { box.value = ''; }
  }
  function quickAction(kind) {
    var sh = obj(world().shichen);
    if (kind === 'archive') {
      send('〔勘验｜jingansi｜archive〕回靖安司架阁库，调阅今夜诸坊望楼传信簿与相关卷宗。');
    } else if (kind === 'inspect') {
      send(inspectPrompt(str(sh.currentWard, 'jingansi'), 'search'));
    } else if (kind === 'focus') {
      var box = $('composer');
      var typed = box.value.trim();
      var focus = typed || (ui.armedClue ? '以《' + clueTitle(ui.armedClue) + '》为线索，追查其来龙去脉' : '');
      if (!focus) { toast('先在问讯案上写下焦点，或在证物匣中执起一件证物'); box.focus(); return; }
      V.commitLocalAction({
        actionId: 'changan.focus',
        stateMerge: { dossier: { currentFocus: focus } },
        summaryForNextTurn: '推事在案牍上朱笔圈定新的案情焦点：' + focus
      });
      if (typed) { box.value = ''; }
      toast('已朱笔圈定案情焦点');
    } else if (kind === 'flaw') {
      if (ui.armedClue) {
        setPane('cast');
        toast('在人物卡上「出示质证」');
        return;
      }
      send('请随堂书吏对照证物匣与三份供状，点出最值得追问的一处破绽，但不要替我下结论。');
    }
  }

  /* ── Events ── */
  $('map').addEventListener('click', function (ev) {
    var node = ev.target instanceof Element ? ev.target.closest('[data-ward]') : null;
    if (!node) { return; }
    ui.selectedWard = node.getAttribute('data-ward') || ui.selectedWard;
    render();
  });
  $('map').addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' && ev.key !== ' ') { return; }
    var node = ev.target instanceof Element ? ev.target.closest('[data-ward]') : null;
    if (!node) { return; }
    ev.preventDefault();
    ui.selectedWard = node.getAttribute('data-ward') || ui.selectedWard;
    render();
  });
  $('ward-detail').addEventListener('click', function (ev) {
    var t = ev.target instanceof Element ? ev.target : null;
    if (!t) { return; }
    var m = t.closest('[data-method]');
    if (m) { ui.method = m.getAttribute('data-method') || 'search'; renderWardDetail(); return; }
    if (t.closest('#go-inspect')) { send(inspectPrompt(ui.selectedWard, ui.method)); }
  });
  function onArmedClick(ev) {
    var t = ev.target instanceof Element ? ev.target : null;
    if (t && t.closest('[data-disarm]')) { ui.armedClue = ''; render(); }
  }
  $('armed-left').addEventListener('click', onArmedClick);
  $('armed-right').addEventListener('click', onArmedClick);
  $('clues').addEventListener('click', function (ev) {
    var card = ev.target instanceof Element ? ev.target.closest('[data-clue]') : null;
    if (!card) { return; }
    var id = card.getAttribute('data-clue') || '';
    ui.armedClue = ui.armedClue === id ? '' : id;
    render();
    if (ui.armedClue) { toast('已执《' + clueTitle(id) + '》——到涉案人物处出示质证'); }
  });
  $('suspects').addEventListener('click', function (ev) {
    var t = ev.target instanceof Element ? ev.target : null;
    if (!t) { return; }
    var summon = t.closest('[data-summon]');
    if (summon) {
      var sid = summon.getAttribute('data-summon') || '';
      var s = obj(obj(world().suspects)[sid]);
      send('传唤' + str(s.name, sid) + '（' + str(s.title) + '）到堂，就其供词细细盘问。');
      return;
    }
    var present = t.closest('[data-present]');
    if (present && ui.armedClue) {
      var pid = present.getAttribute('data-present') || '';
      var clueId = ui.armedClue;
      if (send('〔质证｜' + pid + '｜' + clueId + '〕我将《' + clueTitle(clueId) + '》置于案上，当堂质问' + suspectName(pid) + '。')) {
        ui.armedClue = '';
        render();
      }
    }
  });
  $('chronicle').addEventListener('click', function (ev) {
    var btn = ev.target instanceof Element ? ev.target.closest('[data-regen]') : null;
    if (!btn || !V || streaming()) { return; }
    V.regenerateTurn(Number(btn.getAttribute('data-regen')));
  });
  $('quick').addEventListener('click', function (ev) {
    var btn = ev.target instanceof Element ? ev.target.closest('[data-quick]') : null;
    if (btn && !btn.disabled) { quickAction(btn.getAttribute('data-quick') || ''); }
  });
  $('send-btn').addEventListener('click', sendComposer);
  $('stop-btn').addEventListener('click', function () { if (V) { V.cancelTurn(); } });
  $('composer').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      sendComposer();
    }
  });
  document.querySelector('.tabs').addEventListener('click', function (ev) {
    var btn = ev.target instanceof Element ? ev.target.closest('[data-pane]') : null;
    if (btn) { setPane(btn.getAttribute('data-pane') || 'chronicle'); }
  });
  $('verdict-open').addEventListener('click', openVerdict);
  $('verdict-cancel').addEventListener('click', closeVerdict);
  $('verdict-submit').addEventListener('click', submitVerdict);
  $('preserve-ledger').addEventListener('change', renderVerdict);
  $('verdict-modal').addEventListener('click', function (ev) {
    var t = ev.target instanceof Element ? ev.target : null;
    if (!t) { return; }
    if (t === $('verdict-modal')) { closeVerdict(); return; }
    var a = t.closest('[data-accuse]');
    if (a) { ui.verdict.accused = a.getAttribute('data-accuse') || ''; renderVerdict(); return; }
    var w = t.closest('[data-intercept]');
    if (w) { ui.verdict.intercept = w.getAttribute('data-intercept') || ''; renderVerdict(); }
  });
  /* Runs before the bridge's window-level Escape relay, so closing the modal never also dismisses the stage. */
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && $('verdict-modal').classList.contains('show')) {
      ev.preventDefault();
      closeVerdict();
    }
  });

  if (!V) {
    $('chronicle-inner').innerHTML = '<div class="empty">此沙盘须在 Virtualism 舞台中开启。</div>';
    return;
  }
  V.onState(function (snap) {
    ui.snap = snap;
    render();
  });
})();
</script>
</body>
</html>`;
