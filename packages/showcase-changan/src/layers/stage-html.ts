import type { StageArtUris } from './art.ts';

/*
 * Full-viewport Tang Rosewood Desk & Scroll stage for 《长安十二刻 · 上元灯劫》.
 *
 * Deliberately theme-isolated: it declares an explicit `color-scheme: light`
 * for its Xuan-paper scroll surfaces, styles every form control by hand, and
 * does NOT opt into `data-vt-theme-sync="host"`, so host light/dark switches
 * can never break its contrast. Everything is self-contained: no CDN, no
 * external fonts; bundled WebP art resolves through `window.Virtualism.resolveAsset`.
 *
 * Authored as `String.raw` so regex and escape sequences in the inline script
 * reach the iframe byte-for-byte; the script therefore avoids `${` and
 * backticks entirely and builds markup by concatenation.
 *
 * Stage action markers (`〔勘验｜…〕`, `〔质证｜…〕`, `〔结案｜…〕`) are the
 * contract with the engine's GM protocol section: buttons emit them, the
 * narrator maps them onto the matching sandbox mechanic.
 */

const MAP_URI_PLACEHOLDER = '__STAGE_ART_CHANGAN_MAP__';
const LANTERN_URI_PLACEHOLDER = '__STAGE_ART_LANTERN_SCROLL__';

const STAGE_HTML_TEMPLATE = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>靖安司案牍沙盘</title>
<style>
:root {
  color-scheme: light;
  /* Rosewood official desk */
  --desk-hi: #2b1b12;
  --desk-mid: #1e120c;
  --desk-deep: #130b07;
  --desk-bevel: #5a3c29;
  --desk-shadow: 0 12px 28px rgba(7, 3, 1, 0.62), 0 2px 6px rgba(0, 0, 0, 0.45);
  /* Aged Xuan paper & silk scroll */
  --paper: #f4ece0;
  --paper-hi: #faf5eb;
  --paper-edge: #e3d5bc;
  --silk: #e8dcc6;
  --silk-deep: #d7c5a5;
  /* Celadon brocade & carved jade */
  --brocade-hi: #6d8175;
  --brocade-mid: #576c61;
  --brocade-deep: #43564c;
  --scroll-teal-hi: #4b746d;
  --scroll-teal-mid: #385e58;
  --scroll-teal-deep: #294642;
  --jade-hi: #61968b;
  --jade-mid: #437369;
  --jade-deep: #2c524b;
  /* Cast bronze, burnished gold & bamboo */
  --bronze-dark: #251a11;
  --bronze-mid: #36271a;
  --gold-hi: #f1cb7d;
  --gold-mid: #c89d4e;
  --gold-deep: #8d6628;
  --bamboo-hi: #e3ca99;
  --bamboo-mid: #ceaf78;
  --bamboo-deep: #b38e53;
  --bamboo-ink: #2b1d11;
  /* Pine-soot ink & cinnabar lacquer seal */
  --ink: #231b14;
  --ink-soft: #4c3e32;
  --ink-faint: #7d6d5e;
  --line: rgba(35, 27, 20, 0.17);
  --line-strong: rgba(35, 27, 20, 0.34);
  --seal: #b5382a;
  --seal-hi: #cd4635;
  --seal-deep: #7f1f16;
  --seal-wash: rgba(181, 56, 42, 0.11);
  --celadon: #2f6b66;
  --celadon-wash: rgba(47, 107, 102, 0.13);
  --paper-shadow: 0 1px 0 rgba(255, 252, 245, 0.72) inset, 0 5px 14px rgba(24, 14, 8, 0.14);
  --serif: "Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "SimSun", serif;
  --kai: "Kaiti SC", "STKaiti", "KaiTi", "Noto Serif SC", serif;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  font-family: var(--serif);
  color: var(--ink);
  background:
    radial-gradient(ellipse 66% 56% at 50% 42%, rgba(114, 72, 39, 0.30) 0%, transparent 72%),
    radial-gradient(ellipse 100% 100% at 50% 50%, transparent 48%, rgba(6, 3, 1, 0.72) 100%),
    repeating-linear-gradient(
      180deg,
      rgba(255, 224, 182, 0.020) 0px,
      rgba(255, 224, 182, 0.020) 1px,
      transparent 1px,
      transparent 5px,
      rgba(0, 0, 0, 0.14) 5px,
      rgba(0, 0, 0, 0.14) 7px,
      transparent 7px,
      transparent 15px
    ),
    linear-gradient(180deg, var(--desk-hi) 0%, var(--desk-mid) 46%, var(--desk-deep) 100%);
  overflow: hidden;
  font-size: 15px;
  line-height: 1.7;
}
::-webkit-scrollbar { width: 7px; height: 7px; }
::-webkit-scrollbar-track { background: rgba(16, 9, 5, 0.22); border-radius: 4px; }
::-webkit-scrollbar-thumb { background: rgba(154, 116, 56, 0.45); border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: rgba(200, 157, 78, 0.7); }

button, input, textarea, select {
  font: inherit;
  color: var(--ink);
  background: var(--paper-hi);
  border: 1px solid var(--line-strong);
  border-radius: 5px;
}
button {
  cursor: pointer;
  padding: 6px 12px;
  transition: background 0.16s, border-color 0.16s, color 0.16s, transform 0.1s, box-shadow 0.16s;
}
button:hover:not(:disabled) { background: var(--silk); border-color: var(--ink-soft); }
button:active:not(:disabled) { transform: translateY(1px); }
button:disabled { cursor: not-allowed; opacity: 0.56; }
button:focus-visible, textarea:focus-visible, input:focus-visible, [tabindex]:focus-visible {
  outline: 2px solid var(--gold-hi);
  outline-offset: 2px;
}

.btn-seal {
  background: linear-gradient(160deg, var(--seal-hi) 0%, var(--seal) 52%, var(--seal-deep) 100%);
  border: 1px solid #d4a656;
  color: #fcf6ea;
  box-shadow: inset 0 1px 0 rgba(255, 220, 190, 0.30), 0 3px 8px rgba(45, 9, 5, 0.45);
}
.btn-seal:hover:not(:disabled) {
  background: linear-gradient(160deg, #d7503e 0%, #bf3c2c 52%, #8e2319 100%);
  border-color: var(--gold-hi);
  color: #fffaf0;
}
.btn-celadon {
  background: linear-gradient(160deg, var(--jade-hi) 0%, var(--jade-mid) 52%, var(--jade-deep) 100%);
  border: 1px solid #8ab7ac;
  color: #f3faf7;
  box-shadow: inset 0 1px 0 rgba(220, 250, 242, 0.30), 0 3px 8px rgba(10, 28, 24, 0.42);
}
.btn-celadon:hover:not(:disabled) {
  background: linear-gradient(160deg, #6ea599 0%, #4d8177 52%, #335f57 100%);
  border-color: #b4dad1;
  color: #ffffff;
}
.btn-bamboo {
  position: relative;
  background: linear-gradient(180deg, var(--bamboo-hi) 0%, var(--bamboo-mid) 52%, var(--bamboo-deep) 100%);
  border: 1px solid #7c5b2e;
  border-radius: 4px;
  color: var(--bamboo-ink);
  font-weight: 600;
  padding: 5px 14px;
  box-shadow:
    inset 0 1px 0 rgba(255, 248, 228, 0.56),
    inset 0 -1px 0 rgba(88, 56, 20, 0.34),
    0 2px 5px rgba(20, 11, 5, 0.28);
}
.btn-bamboo::before,
.btn-bamboo::after {
  content: "";
  position: absolute;
  top: 3px;
  bottom: 3px;
  width: 2px;
  background: linear-gradient(180deg, rgba(72, 46, 18, 0.52), rgba(118, 84, 38, 0.25), rgba(72, 46, 18, 0.52));
  border-radius: 1px;
  pointer-events: none;
}
.btn-bamboo::before { left: 5px; }
.btn-bamboo::after { right: 5px; }
.btn-bamboo:hover:not(:disabled) {
  background: linear-gradient(180deg, #ebd6aa 0%, #d8ba84 52%, #c09b5f 100%);
  border-color: #61431b;
  color: #1f140b;
}
.btn-ghost { background: transparent; border-color: var(--line-strong); color: var(--ink-soft); }
.btn-ghost:hover:not(:disabled) { background: rgba(35, 27, 20, 0.08); color: var(--ink); }

h2 {
  font-size: 14px;
  letter-spacing: 0.14em;
  margin: 0 0 8px;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 8px;
}
h2::before { content: ""; width: 4px; height: 14px; background: var(--seal); border-radius: 1px; }
h2 .count { margin-left: auto; font-size: 12px; color: var(--ink-faint); letter-spacing: 0; font-weight: 400; }

.desk-heading {
  color: #ebd6ad;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.72);
  font-family: var(--kai);
  font-size: 16px;
  letter-spacing: 0.18em;
  margin: 0 0 9px;
}
.desk-heading::before {
  background: linear-gradient(180deg, var(--gold-hi), var(--gold-deep));
  box-shadow: 0 0 6px rgba(241, 203, 125, 0.45);
}
.desk-heading .count { color: #c7ad82; font-family: var(--serif); }

.app { height: 100vh; display: grid; grid-template-rows: auto auto minmax(0, 1fr); }

/* ── Top HUD Bar: Celadon Jade Plaques + Cast-Bronze 12-Notch Rail + Cinnabar Seal ── */
.clock {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 14px 7px;
  background:
    linear-gradient(180deg, rgba(16, 10, 6, 0.66) 0%, rgba(26, 16, 10, 0.34) 100%);
  border-bottom: 1px solid rgba(196, 154, 78, 0.30);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.42);
  flex-wrap: wrap;
  position: relative;
  z-index: 4;
}

/* Celadon jade talisman plaques (青玉腰牌) */
.jade-rack {
  display: flex;
  align-items: stretch;
  gap: 7px;
  flex-wrap: wrap;
}
.jade-plaque {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid rgba(160, 214, 198, 0.46);
  background:
    radial-gradient(ellipse at 28% 18%, rgba(168, 224, 210, 0.32) 0%, transparent 62%),
    linear-gradient(165deg, var(--jade-hi) 0%, var(--jade-mid) 48%, var(--jade-deep) 100%);
  color: #edf7f4;
  font-size: 12px;
  line-height: 1.25;
  white-space: nowrap;
  box-shadow:
    inset 0 0 0 2px rgba(20, 48, 42, 0.30),
    inset 0 1px 0 rgba(220, 250, 240, 0.38),
    0 4px 10px rgba(4, 2, 1, 0.48);
}
.jade-plaque .jp-k { color: #c7e3db; font-size: 11px; letter-spacing: 0.08em; }
.jade-plaque b { color: #ffffff; font-weight: 700; letter-spacing: 0.04em; text-shadow: 0 1px 2px rgba(9, 26, 22, 0.6); }
.jade-plaque.jade-alert {
  font-family: var(--kai);
  font-size: 14px;
  letter-spacing: 0.14em;
  padding: 5px 12px;
  font-weight: 700;
}
.jade-plaque[data-level="calm"] {
  border-color: rgba(160, 214, 198, 0.56);
}
.jade-plaque[data-level="warn"] {
  border-color: rgba(235, 194, 110, 0.65);
  background:
    radial-gradient(ellipse at 28% 18%, rgba(255, 224, 152, 0.28) 0%, transparent 62%),
    linear-gradient(165deg, #9d7532 0%, #75531f 52%, #523812 100%);
  color: #fff6e4;
}
.jade-plaque[data-level="alarm"] {
  border-color: rgba(240, 150, 128, 0.65);
  background:
    radial-gradient(ellipse at 28% 18%, rgba(255, 170, 150, 0.25) 0%, transparent 62%),
    linear-gradient(165deg, #b54534 0%, #8d2a1d 52%, #631910 100%);
  color: #fff3ee;
}
.jade-plaque[data-level="peril"] {
  border-color: #f3c476;
  background:
    linear-gradient(165deg, #d14432 0%, #a52418 52%, #6c120b 100%);
  color: #fff8ef;
  animation: drip 1.2s ease-in-out infinite;
}
.jade-plaque[data-level="settled"] {
  border-color: rgba(196, 178, 146, 0.52);
  background: linear-gradient(165deg, #675e52 0%, #4b4339 52%, #352f27 100%);
  color: #eee5d6;
}
.meter {
  width: 52px;
  height: 6px;
  border-radius: 3px;
  background: rgba(13, 28, 25, 0.68);
  border: 1px solid rgba(188, 224, 214, 0.30);
  overflow: hidden;
  display: inline-block;
}
.meter > i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #9de0cf, #f0cf84);
  border-radius: 2px;
  transition: width 0.4s;
}
.meter.low > i { background: linear-gradient(90deg, #e76f52, #b5382a); }

/* Cast-bronze 12-notch water-clock rail (鎏金青铜滴漏横栏) */
.bronze-rail {
  flex: 1 1 380px;
  min-width: 280px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px 5px;
  border-radius: 7px;
  border: 1.5px solid var(--gold-mid);
  background:
    linear-gradient(180deg, #352619 0%, #241910 52%, #1a120b 100%);
  box-shadow:
    inset 0 0 0 1px rgba(241, 203, 125, 0.24),
    inset 0 2px 7px rgba(0, 0, 0, 0.66),
    0 5px 14px rgba(0, 0, 0, 0.52);
}
.rail-fret {
  flex: none;
  width: 28px;
  height: 36px;
  color: var(--gold-mid);
  opacity: 0.88;
}
.rail-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rail-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.rail-head .quarter {
  font-family: var(--kai);
  font-size: 19px;
  line-height: 1.1;
  letter-spacing: 0.12em;
  color: #f6ddb0;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);
}
.rail-head .phase {
  font-size: 12px;
  color: #caa972;
  letter-spacing: 0.08em;
}
.ticks {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 3px;
  padding: 5px 5px 3px;
  border-radius: 5px;
  background: #140d08;
  border: 1px solid rgba(196, 152, 76, 0.42);
  box-shadow: inset 0 2px 5px rgba(0, 0, 0, 0.78);
}
.tick {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.tick-bar {
  width: 100%;
  height: 10px;
  border-radius: 2px;
  background: rgba(54, 38, 25, 0.65);
  border: 1px solid rgba(145, 108, 52, 0.28);
  transition: background 0.3s, box-shadow 0.3s;
}
.tick.on .tick-bar {
  background: linear-gradient(180deg, #f8d88c 0%, #d89f43 52%, #9a651c 100%);
  border-color: #f4d489;
  box-shadow: 0 0 8px rgba(236, 184, 86, 0.44), inset 0 1px 0 rgba(255, 248, 224, 0.56);
}
.tick.on.urgent .tick-bar {
  background: linear-gradient(180deg, #f58662 0%, #ca3f2b 52%, #871c12 100%);
  border-color: #f4a483;
  box-shadow: 0 0 9px rgba(224, 78, 52, 0.6);
  animation: drip 1.4s ease-in-out infinite;
}
.tick.spent .tick-bar::after {
  content: "";
  display: block;
  width: 60%;
  height: 1px;
  margin: 4px auto 0;
  background: rgba(164, 126, 72, 0.30);
}
.tick.is-pointer::before {
  content: "";
  position: absolute;
  top: -7px;
  left: 50%;
  transform: translateX(-50%);
  width: 7px;
  height: 9px;
  background: linear-gradient(180deg, #fff1c2 0%, #e1a847 100%);
  clip-path: polygon(50% 0%, 100% 42%, 50% 100%, 0% 42%);
  filter: drop-shadow(0 0 4px rgba(255, 220, 120, 0.85));
}
.tick-mark {
  font-size: 9.5px;
  line-height: 1;
  color: #8c6d42;
  letter-spacing: 0;
  user-select: none;
}
.tick.on .tick-mark { color: #e7c582; font-weight: 700; }
.tick.on.urgent .tick-mark { color: #f6b094; }
@keyframes drip { 0%, 100% { opacity: 1; } 50% { opacity: 0.62; } }

/* Carved cinnabar lacquer seal button (决 · 朱批结案) */
.verdict-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 12px 5px 7px;
  border-radius: 6px;
  border: 1.5px solid #d9b060;
  background: linear-gradient(155deg, #c94231 0%, #a5291e 56%, #791a12 100%);
  color: #fcf4e4;
  box-shadow:
    inset 0 0 0 2px rgba(244, 206, 132, 0.36),
    inset 0 2px 4px rgba(255, 202, 174, 0.25),
    0 6px 14px rgba(6, 2, 1, 0.56);
}
.verdict-btn:hover:not(:disabled) {
  background: linear-gradient(155deg, #d84e3c 0%, #b73225 56%, #881f16 100%);
  border-color: var(--gold-hi);
  color: #ffffff;
}
.seal-char {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 4px;
  border: 1.5px solid rgba(246, 212, 142, 0.82);
  background: radial-gradient(circle at 32% 28%, rgba(255, 198, 168, 0.22), rgba(74, 14, 10, 0.35));
  font-family: var(--kai);
  font-size: 22px;
  line-height: 1;
  color: #fce7bc;
  text-shadow: 0 1px 2px rgba(48, 8, 5, 0.72);
}
.seal-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.2;
}
.seal-meta .seal-text {
  font-family: var(--kai);
  font-size: 16px;
  letter-spacing: 0.14em;
  color: #fff6e5;
}
.seal-meta .seal-sub {
  font-size: 10px;
  letter-spacing: 0.1em;
  color: #f0c99a;
}

.verdict-banner {
  display: none;
  width: 100%;
  font-size: 13px;
  padding: 6px 12px;
  border-left: 4px solid var(--gold-hi);
  background: linear-gradient(90deg, rgba(165, 41, 30, 0.88), rgba(102, 22, 15, 0.78));
  color: #fdf4e4;
  border-radius: 4px;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.42);
}
.verdict-banner.show { display: block; }

/* ── Narrow-viewport tabs ── */
.tabs {
  display: none;
  gap: 6px;
  padding: 7px 12px;
  border-bottom: 1px solid rgba(196, 154, 78, 0.32);
  background: linear-gradient(180deg, #2b1d13 0%, #1d130c 100%);
}
.tabs button {
  flex: 1;
  padding: 6px 4px;
  font-size: 13.5px;
  letter-spacing: 0.1em;
  background: rgba(54, 37, 24, 0.72);
  border-color: rgba(182, 142, 74, 0.42);
  color: #dfc89e;
}
.tabs button[aria-selected="true"] {
  background: linear-gradient(180deg, var(--jade-hi), var(--jade-deep));
  color: #ffffff;
  border-color: #a6d6c8;
}

/* ── Three-column Rosewood Desk Layout ── */
.cols {
  display: grid;
  grid-template-columns: minmax(292px, 26.5%) minmax(0, 1fr) minmax(296px, 27%);
  gap: 10px;
  padding: 8px 12px 10px;
  min-height: 0;
}
.col { min-height: 0; overflow-y: auto; padding: 2px 4px 14px; }
.col-left, .col-right { background: transparent; }
.col-center { display: flex; flex-direction: column; padding: 0; overflow: hidden; }
.section { margin-bottom: 14px; }

/* ── Left Column: Celadon-Brocade Hanging Map Scroll (青绫挂轴) ── */
.hanging-scroll {
  position: relative;
  margin: 0 4px;
  border-radius: 4px;
  box-shadow: var(--desk-shadow);
  background: linear-gradient(180deg, var(--scroll-teal-hi) 0%, var(--scroll-teal-mid) 50%, var(--scroll-teal-deep) 100%);
  padding: 0 7px;
  border: 1px solid rgba(154, 198, 188, 0.26);
}
.scroll-bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px;
  color: #e6f2ee;
  background:
    repeating-linear-gradient(
      90deg,
      rgba(255, 255, 255, 0.03) 0px,
      rgba(255, 255, 255, 0.03) 2px,
      transparent 2px,
      transparent 6px
    ),
    linear-gradient(180deg, #527e76 0%, #395e58 55%, #2b4a45 100%);
  margin: 0 -7px;
}
.scroll-bar-top {
  border-bottom: 1.5px solid var(--gold-mid);
  border-radius: 4px 4px 0 0;
  box-shadow: inset 0 2px 0 rgba(196, 232, 224, 0.24);
}
.scroll-bar-bottom {
  height: 15px;
  padding: 0;
  border-top: 1.5px solid var(--gold-mid);
  border-radius: 0 0 4px 4px;
  box-shadow: inset 0 -2px 3px rgba(10, 22, 20, 0.55);
}
/* Turned dark-wood dowel ends on hanging map scroll */
.scroll-bar-top::before,
.scroll-bar-top::after,
.scroll-bar-bottom::before,
.scroll-bar-bottom::after {
  content: "";
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 8px;
  height: 14px;
  border-radius: 2px;
  background: linear-gradient(180deg, #6b462d 0%, #3b2315 55%, #1d1009 100%);
  border: 1px solid #9c743c;
  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.55);
}
.scroll-bar-top::before, .scroll-bar-bottom::before { left: -5px; }
.scroll-bar-top::after, .scroll-bar-bottom::after { right: -5px; }
.scroll-bar-title {
  font-family: var(--kai);
  font-size: 14.5px;
  letter-spacing: 0.16em;
  color: #f3e4c3;
  text-shadow: 0 1px 2px rgba(10, 24, 22, 0.72);
}
.scroll-bar-sub {
  font-size: 10.5px;
  letter-spacing: 0.1em;
  color: #c2ded6;
}
.map-frame {
  background: #e7dac1;
  border-left: 1px solid rgba(198, 160, 92, 0.62);
  border-right: 1px solid rgba(198, 160, 92, 0.62);
  padding: 4px;
}
.map { width: 100%; height: auto; display: block; border-radius: 2px; }
.map .map-fallback { transition: opacity 0.35s ease; }
.map.has-art .map-fallback { opacity: 0; }
.map .fb-wall { fill: #e9ddc7; stroke: #4b3b2c; stroke-width: 1.4; }
.map .fb-street { stroke: rgba(75, 59, 44, 0.25); stroke-width: 0.7; }
.map .fb-zhuque { stroke: #b5382a; stroke-width: 3; opacity: 0.72; }
.map .fb-palace { fill: #d8c7a7; stroke: #6e5942; stroke-width: 1; }
.map .fb-canal { fill: none; stroke: #3a756f; stroke-width: 2.8; opacity: 0.75; }
.map .map-art-img { transition: opacity 0.35s ease; }

.ward-node { cursor: pointer; }
.ward-node .ring {
  fill: none;
  stroke: #e25138;
  stroke-width: 2.2;
  opacity: 0;
}
.ward-node .lantern-halo {
  fill: url(#lantern-glow);
  opacity: 0.85;
  transition: opacity 0.2s, transform 0.2s;
}
.ward-node .lantern-body {
  fill: url(#lantern-core);
  stroke: #8c281b;
  stroke-width: 1.1;
}
.ward-node .lantern-cap { fill: #7c2217; }
.ward-node .plot {
  fill: rgba(250, 243, 229, 0.94);
  stroke: #5b452f;
  stroke-width: 1.1;
  transition: fill 0.2s, stroke 0.2s, stroke-width 0.2s;
}
.ward-node .label {
  font-size: 9.8px;
  fill: #241911;
  text-anchor: middle;
  pointer-events: none;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.ward-node .mark { fill: #2f6b66; stroke: #faf4e6; stroke-width: 0.9; opacity: 0; }
.ward-node .mark-tick { stroke: #faf4e6; stroke-width: 1.3; fill: none; stroke-linecap: round; opacity: 0; }
.ward-node:hover .plot { fill: #fffbf2; stroke: #b5382a; stroke-width: 1.5; }
.ward-node.is-inspected .plot { fill: rgba(235, 247, 243, 0.96); stroke: #2f6b66; }
.ward-node.is-inspected .mark, .ward-node.is-inspected .mark-tick { opacity: 1; }
.ward-node.is-lead .plot { stroke: #c28222; stroke-dasharray: 3 1.5; stroke-width: 1.7; fill: rgba(255, 246, 226, 0.96); }
.ward-node.is-selected .plot { stroke: #b5382a; stroke-width: 2.1; fill: #fffaf0; }
.ward-node.is-current .ring { opacity: 1; animation: pulse 2s ease-in-out infinite; }
.ward-node.is-current .lantern-halo { fill: url(#lantern-current); opacity: 1; }
@keyframes pulse { 0%, 100% { stroke-opacity: 1; } 50% { stroke-opacity: 0.24; } }

/* Silk-mounted ward inspection card */
.ward-detail {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 6px;
  border: 1px solid #a98d5c;
  background: linear-gradient(180deg, var(--paper-hi) 0%, var(--paper) 100%);
  box-shadow: inset 0 0 0 2px rgba(109, 129, 117, 0.18), var(--desk-shadow);
}
.ward-detail .wd-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.ward-detail .wd-name { font-weight: 700; font-size: 15.5px; color: var(--ink); letter-spacing: 0.06em; }
.ward-detail .wd-sub { font-size: 11.5px; color: var(--ink-faint); margin-top: 1px; }
.chip {
  display: inline-block;
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--line-strong);
  color: var(--ink-soft);
  background: rgba(235, 224, 204, 0.72);
  white-space: nowrap;
}
.chip.here { border-color: var(--seal); color: var(--seal); background: var(--seal-wash); font-weight: 700; }
.chip.done { border-color: var(--celadon); color: var(--celadon); background: var(--celadon-wash); }
.ward-detail .wd-note { font-size: 12.5px; color: var(--ink-soft); margin: 5px 0 0; }
.methods { display: flex; gap: 5px; margin: 9px 0 8px; flex-wrap: wrap; }
.methods button {
  font-size: 11.5px;
  padding: 3px 9px;
  border-radius: 4px;
  background: var(--paper-hi);
  border-color: #bfa57a;
  color: var(--ink-soft);
}
.methods button[aria-pressed="true"] {
  background: linear-gradient(180deg, #4b3423 0%, #2d1e13 100%);
  color: #f6e2b8;
  border-color: var(--gold-mid);
}
.go-btn { width: 100%; letter-spacing: 0.18em; font-size: 13.5px; font-family: var(--kai); }

/* Recessed Rosewood Evidence Tray (紫檀证物案匣) */
.evidence-tray {
  position: relative;
  padding: 10px 11px 12px;
  border-radius: 8px;
  border: 2px solid #5c3d29;
  background:
    linear-gradient(180deg, #321f14 0%, #23150d 100%);
  box-shadow:
    inset 0 1px 0 rgba(210, 164, 110, 0.24),
    inset 0 0 0 1px rgba(18, 9, 4, 0.8),
    var(--desk-shadow);
}
.tray-well {
  padding: 9px;
  border-radius: 5px;
  background:
    radial-gradient(ellipse at 50% 0%, rgba(56, 35, 22, 0.45), transparent 72%),
    #180e08;
  border: 1px solid rgba(114, 78, 48, 0.36);
  box-shadow: inset 0 5px 14px rgba(0, 0, 0, 0.78);
}
.armed {
  display: none;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  margin-bottom: 8px;
  border-radius: 5px;
  border: 1px dashed var(--gold-mid);
  background: linear-gradient(90deg, rgba(165, 41, 30, 0.88), rgba(116, 26, 18, 0.85));
  color: #fdf3e2;
  font-size: 12.5px;
}
.armed.show { display: flex; }
.armed b { color: var(--gold-hi); }
.armed button {
  margin-left: auto;
  font-size: 11.5px;
  padding: 2px 8px;
  background: rgba(250, 242, 226, 0.14);
  border-color: rgba(241, 203, 125, 0.55);
  color: #fff6e5;
}
.armed button:hover:not(:disabled) { background: rgba(250, 242, 226, 0.26); }

.clue-list { display: flex; flex-direction: column; gap: 8px; }
.clue {
  text-align: left;
  width: 100%;
  padding: 8px 10px 9px 16px;
  border-radius: 4px;
  border: 1px solid #b59a72;
  background:
    linear-gradient(180deg, #f6efe0 0%, #eadcc4 100%);
  position: relative;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.50), inset 0 1px 0 rgba(255, 252, 242, 0.82);
}
/* Cinnabar silk binding cord on folded Xuan-paper evidence slip */
.clue::before {
  content: "";
  position: absolute;
  left: 5px;
  top: 6px;
  bottom: 6px;
  width: 3px;
  border-radius: 2px;
  background: linear-gradient(180deg, #c24232, #8e2418);
  opacity: 0.78;
}
.clue:hover:not(:disabled) {
  border-color: var(--gold-hi);
  background: linear-gradient(180deg, #fcf6ea 0%, #f1e5ce 100%);
}
.clue.is-armed {
  border: 2px solid var(--seal-hi);
  padding: 7px 9px 8px 15px;
  background: #fdf8ee;
  box-shadow: 0 0 0 2px rgba(212, 74, 56, 0.34), 0 6px 14px rgba(0, 0, 0, 0.58);
}
.clue .c-head { display: flex; align-items: center; gap: 6px; }
.clue .c-title { font-weight: 700; font-size: 13.5px; flex: 1; color: var(--ink); }
.clue .c-meta { font-size: 11px; color: var(--ink-faint); margin-top: 2px; }
.clue .c-sum {
  font-size: 12px;
  color: var(--ink-soft);
  margin-top: 4px;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.clue.is-armed .c-sum { -webkit-line-clamp: unset; display: block; }
.clue .c-verified { font-size: 10.5px; color: var(--celadon); border: 1px solid var(--celadon); border-radius: 3px; padding: 0 4px; }
.clue .c-armed {
  display: none;
  position: absolute;
  top: -8px;
  right: 8px;
  font-size: 10.5px;
  background: linear-gradient(180deg, var(--seal-hi), var(--seal-deep));
  color: #fff8ed;
  padding: 0 8px;
  border-radius: 3px;
  border: 1px solid var(--gold-hi);
  letter-spacing: 0.12em;
}
.clue.is-armed .c-armed { display: block; }
.tray-empty { color: #a78e6d; text-align: center; padding: 20px 8px; font-family: var(--kai); font-size: 14px; }

/* ── Center Column: Unrolled Xuan-Paper Scroll with Turned Rosewood Rollers (紫檀轴杆宣纸长卷) ── */
.scroll-assembly {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 2px 6px;
}
.scroll-roller {
  position: relative;
  flex: none;
  height: 19px;
  margin: 0 2px;
  border-radius: 9px;
  background:
    linear-gradient(
      180deg,
      #3b2316 0%,
      #7c5236 22%,
      #5f3c26 48%,
      #341e12 78%,
      #1b0e08 100%
    );
  border: 1px solid rgba(164, 118, 68, 0.44);
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.62);
  z-index: 3;
}
/* Brass ferrule rings & protruding turned rosewood dowel end-caps (轴头) */
.scroll-roller::before,
.scroll-roller::after {
  content: "";
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 14px;
  height: 23px;
  border-radius: 4px;
  background:
    linear-gradient(180deg, #4b2d1c 0%, #86593b 25%, #4a2c1a 62%, #1f1009 100%);
  border: 1.5px solid #b58c48;
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.65);
}
.scroll-roller::before { left: -4px; }
.scroll-roller::after { right: -4px; }

.scroll-paper {
  flex: 1;
  min-height: 0;
  margin: -3px 16px;
  display: flex;
  flex-direction: column;
  position: relative;
  z-index: 2;
  background:
    linear-gradient(90deg, rgba(166, 134, 88, 0.24) 0px, transparent 18px, transparent calc(100% - 18px), rgba(166, 134, 88, 0.24) 100%),
    radial-gradient(ellipse at 50% 18%, #faf4e8 0%, var(--paper) 64%, #eadcc4 100%);
  border-left: 9px solid #dfd0b4;
  border-right: 9px solid #dfd0b4;
  box-shadow:
    inset 1px 0 0 rgba(165, 132, 78, 0.62),
    inset -1px 0 0 rgba(165, 132, 78, 0.62),
    inset 0 12px 16px -10px rgba(32, 18, 9, 0.42),
    inset 0 -12px 16px -10px rgba(32, 18, 9, 0.42),
    0 12px 30px rgba(6, 3, 1, 0.58);
  overflow: hidden;
}

.chron-head {
  padding: 9px 20px 7px;
  border-bottom: 1px solid rgba(132, 102, 62, 0.28);
  display: flex;
  align-items: baseline;
  gap: 10px;
  background: linear-gradient(180deg, rgba(227, 211, 183, 0.55) 0%, transparent 100%);
}
.chron-head h2 { margin: 0; font-family: var(--kai); font-size: 16.5px; letter-spacing: 0.16em; color: var(--ink); }
.chron-head .world { font-size: 11.5px; color: var(--ink-faint); margin-left: auto; letter-spacing: 0.08em; }

.chronicle {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 24px 20px;
  scroll-behavior: smooth;
}

/* Silk-bordered Lantern Scroll Frontispiece (卷首画心) */
.scroll-frontispiece {
  max-width: 760px;
  margin: 0 auto 16px;
  padding: 4px;
  border-radius: 4px;
  border: 1px solid #b5945d;
  background: linear-gradient(135deg, #d8c7a6 0%, #c4af87 100%);
  box-shadow: 0 4px 12px rgba(34, 21, 11, 0.16);
}
.frontispiece-window {
  position: relative;
  width: 100%;
  aspect-ratio: 960 / 388;
  max-height: 174px;
  overflow: hidden;
  border-radius: 2px;
  border: 1px solid rgba(82, 59, 32, 0.35);
  background:
    radial-gradient(ellipse at 60% 56%, rgba(235, 168, 72, 0.34) 0%, transparent 52%),
    radial-gradient(ellipse at 25% 78%, rgba(72, 134, 126, 0.26) 0%, transparent 56%),
    linear-gradient(180deg, #1d2d37 0%, #2a3c43 44%, #3d332a 78%, #261b14 100%);
}
.frontispiece-window img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 45%;
  display: block;
  opacity: 0;
  transition: opacity 0.35s ease;
}
.frontispiece-window img.is-loaded { opacity: 1; }
.frontispiece-caption {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 12px 6px;
  background: linear-gradient(180deg, transparent 0%, rgba(18, 12, 8, 0.78) 100%);
  color: #f6e7ca;
  font-size: 11.5px;
  letter-spacing: 0.14em;
  pointer-events: none;
}
.frontispiece-caption .fc-title { font-family: var(--kai); font-size: 13.5px; color: #fce9c2; }
.frontispiece-caption .fc-sub { color: #d6ba88; font-size: 11px; }

.chronicle-inner { max-width: 760px; margin: 0 auto; }
.empty { color: var(--ink-faint); text-align: center; padding: 38px 12px; font-family: var(--kai); font-size: 17px; }
.turn { margin-bottom: 20px; padding-bottom: 14px; border-bottom: 1px dashed rgba(112, 86, 54, 0.28); }
.turn:last-child { border-bottom: none; }
.opening-title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 4px 0 14px;
  font-family: var(--kai);
  font-size: 20px;
  letter-spacing: 0.12em;
  color: var(--ink);
}
.opening-title span {
  font-family: var(--serif);
  font-size: 11px;
  color: #fcf5e8;
  background: linear-gradient(160deg, var(--seal-hi), var(--seal-deep));
  border: 1px solid #d4a656;
  padding: 1px 8px;
  border-radius: 3px;
  letter-spacing: 0.2em;
}
.opening-title::after { content: ""; flex: 1; height: 1px; background: linear-gradient(90deg, rgba(165, 124, 66, 0.55), transparent); }

.player-move {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  margin: 0 0 14px;
  padding: 8px 12px;
  border-radius: 5px;
  background: rgba(47, 107, 102, 0.10);
  border-left: 3px solid var(--celadon);
}
.mv-badge {
  flex: none;
  font-size: 11px;
  color: #f3faf7;
  background: var(--celadon);
  padding: 1px 8px;
  border-radius: 3px;
  letter-spacing: 0.2em;
  margin-top: 3px;
}
.mv-text { font-size: 14px; color: var(--ink-soft); white-space: pre-wrap; word-break: break-word; }
.marker {
  display: inline-block;
  font-size: 11px;
  color: var(--seal);
  border: 1px solid var(--seal);
  border-radius: 3px;
  padding: 0 6px;
  margin-right: 6px;
  letter-spacing: 0.06em;
  background: var(--paper-hi);
}
.narration { margin: 0 0 12px; text-align: justify; line-height: 1.82; }
.narration p { margin: 0 0 8px; text-indent: 2em; }

.speech { display: flex; gap: 13px; margin: 0 0 14px; align-items: flex-start; }
.portrait {
  flex: none;
  width: 56px;
  height: 74px;
  padding: 2px;
  border-radius: 4px;
  border: 1px solid #9d8052;
  background: linear-gradient(145deg, #d7c39d 0%, #a58b60 100%);
  display: grid;
  place-items: center;
  box-shadow: 0 4px 10px rgba(24, 14, 7, 0.20);
}
.portrait img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 16%;
  display: block;
  border-radius: 2px;
  background: #ede2ce;
}
.portrait .glyph { font-family: var(--kai); font-size: 22px; color: var(--seal); }
.speech-body {
  flex: 1;
  min-width: 0;
  padding: 9px 13px;
  border-radius: 3px 8px 8px 8px;
  background: linear-gradient(180deg, #fcf8ef 0%, #f5ede0 100%);
  border: 1px solid rgba(154, 122, 74, 0.36);
  box-shadow: var(--paper-shadow);
}
.speaker { font-size: 13px; font-weight: 700; letter-spacing: 0.1em; color: var(--seal-deep); }
.speaker em { font-style: normal; font-weight: 400; color: var(--ink-faint); margin-left: 2px; letter-spacing: 0.06em; font-size: 12px; }
.speech-line p { margin: 3px 0 0; line-height: 1.76; }
.ink-stream { display: flex; align-items: center; gap: 10px; color: var(--ink-faint); font-size: 13px; font-family: var(--kai); }
.brush { width: 36px; height: 6px; border-radius: 3px; background: linear-gradient(90deg, transparent, var(--ink), transparent); background-size: 200% 100%; animation: ink 1.1s linear infinite; }
@keyframes ink { from { background-position: 100% 0; } to { background-position: -100% 0; } }
.turn-error { font-size: 13px; color: var(--seal-deep); border: 1px solid var(--seal); background: var(--seal-wash); border-radius: 5px; padding: 6px 10px; }
.turn-note { font-size: 12px; color: var(--ink-faint); }
.turn-foot { display: flex; justify-content: flex-end; margin-top: 4px; }
.regen { font-size: 12px; padding: 2px 10px; background: transparent; border-color: rgba(132, 102, 62, 0.4); color: var(--ink-soft); }

/* ── Composer Footer inside Bottom of Xuan-Paper Scroll ── */
.composer {
  border-top: 1px solid rgba(132, 102, 62, 0.36);
  padding: 9px 20px 12px;
  background:
    linear-gradient(180deg, rgba(232, 217, 190, 0.62) 0%, rgba(242, 232, 214, 0.92) 100%);
}
.focus-line {
  font-size: 12px;
  color: var(--ink-soft);
  margin-bottom: 7px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.focus-line b { color: var(--seal); font-weight: 700; margin-right: 5px; }

.compose-row { display: flex; gap: 9px; align-items: stretch; margin-bottom: 8px; }
/* Classical Cinnabar Corner-Fret Input Frame (朱砂回纹框) */
.compose-frame {
  position: relative;
  flex: 1;
  min-width: 0;
  padding: 4px;
  border: 1.5px solid var(--seal);
  border-radius: 3px;
  background: var(--paper-hi);
  box-shadow: inset 0 0 0 1px rgba(181, 56, 42, 0.26), 0 2px 6px rgba(35, 22, 12, 0.08);
}
.compose-frame:focus-within {
  border-color: var(--seal-deep);
  box-shadow: inset 0 0 0 1px rgba(181, 56, 42, 0.45), 0 0 0 2px rgba(181, 56, 42, 0.16);
}
.fret-corner {
  position: absolute;
  width: 11px;
  height: 11px;
  color: var(--seal);
  pointer-events: none;
}
.fret-tl { top: 2px; left: 2px; }
.fret-tr { top: 2px; right: 2px; transform: scaleX(-1); }
.fret-bl { bottom: 2px; left: 2px; transform: scaleY(-1); }
.fret-br { bottom: 2px; right: 2px; transform: scale(-1); }
.compose-frame textarea {
  display: block;
  width: 100%;
  min-height: 44px;
  max-height: 130px;
  resize: vertical;
  padding: 6px 12px;
  line-height: 1.55;
  background: transparent;
  border: none;
  border-radius: 2px;
  outline: none;
}
.compose-frame textarea::placeholder { color: var(--ink-faint); }
.compose-actions { display: flex; flex-direction: column; justify-content: flex-end; gap: 6px; }
.send-btn {
  font-family: var(--kai);
  font-size: 16px;
  letter-spacing: 0.16em;
  padding: 8px 16px;
  height: 100%;
  min-height: 44px;
}
.stop-btn { display: none; font-size: 12.5px; padding: 5px 10px; }
.stop-btn.show { display: inline-block; }

/* Bamboo-slip quick actions (竹简快捷问讯签) */
.quick { display: flex; gap: 7px; flex-wrap: wrap; }
.quick button {
  flex: 1 1 auto;
  font-size: 12.5px;
  letter-spacing: 0.06em;
  padding: 5px 13px;
}

.toast {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%) translateY(20px);
  opacity: 0;
  background: linear-gradient(180deg, #322116, #1d120b);
  color: #f8e9cc;
  border: 1px solid var(--gold-mid);
  padding: 6px 18px;
  border-radius: 999px;
  font-size: 13px;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
  transition: opacity 0.25s, transform 0.25s;
  pointer-events: none;
  z-index: 30;
}
.toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

/* ── Right Column: Celadon-Brocade Suspect Dossier Plaques (青绫锦裱三嫌供状牌) ── */
.suspect {
  position: relative;
  padding: 7px;
  margin: 0 6px 13px;
  border-radius: 4px;
  border: 1px solid #2b3831;
  background:
    repeating-linear-gradient(
      45deg,
      rgba(255, 255, 255, 0.03) 0px,
      rgba(255, 255, 255, 0.03) 2px,
      transparent 2px,
      transparent 6px
    ),
    linear-gradient(155deg, var(--brocade-hi) 0%, var(--brocade-mid) 55%, var(--brocade-deep) 100%);
  box-shadow:
    inset 0 1px 0 rgba(210, 232, 220, 0.24),
    var(--desk-shadow);
}
/* Ornamental bronze-gold cloud-fret side clasps matching the mockup plaques */
.suspect::before,
.suspect::after {
  content: "";
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 7px;
  height: 36px;
  border-radius: 2px;
  background: linear-gradient(180deg, #9f793c 0%, #d4ab60 50%, #7d5b25 100%);
  border: 1px solid #4d3515;
  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.48);
  pointer-events: none;
}
.suspect::before { left: -6px; border-radius: 4px 0 0 4px; }
.suspect::after { right: -6px; border-radius: 0 4px 4px 0; }
.suspect.is-broken {
  border-color: #a64b3b;
  box-shadow:
    0 0 0 1px rgba(181, 56, 42, 0.55),
    var(--desk-shadow);
}
.s-face {
  position: relative;
  padding: 10px 11px;
  border-radius: 2px;
  border: 1px solid #b5945b;
  background:
    radial-gradient(ellipse at 20% 10%, #fcf7ee 0%, var(--paper) 70%, #eadcc4 100%);
  overflow: hidden;
}
.s-head { display: flex; gap: 11px; align-items: flex-start; }
.s-head .portrait { width: 68px; height: 90px; }
.s-head .portrait img { object-position: center 15%; }
.s-info { flex: 1; min-width: 0; }
.s-name { font-size: 17px; font-weight: 700; letter-spacing: 0.1em; color: var(--ink); line-height: 1.25; }
.s-title { font-size: 11.5px; color: var(--ink-faint); line-height: 1.35; margin-top: 2px; }
.s-tags { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 5px; }

/* Recessed dark-bronze suspicion bar (嫌疑刻度槽) */
.suspicion {
  margin: 8px 0 6px;
  font-size: 11px;
  color: var(--ink-soft);
  display: flex;
  align-items: center;
  gap: 7px;
  letter-spacing: 0.06em;
}
.suspicion .bar {
  flex: 1;
  height: 8px;
  border-radius: 4px;
  background: linear-gradient(180deg, #22170f 0%, #342419 100%);
  border: 1px solid #8f6f3f;
  box-shadow: inset 0 1px 4px rgba(0, 0, 0, 0.72);
  overflow: hidden;
}
.suspicion .bar i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #e5ba65 0%, #cc7e34 58%, #b5382a 100%);
  box-shadow: 0 0 6px rgba(224, 154, 62, 0.42);
  transition: width 0.4s;
}
.statement {
  margin: 6px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--ink-soft);
  padding: 6px 9px;
  border-left: 3px solid #9d8255;
  background: rgba(227, 213, 188, 0.46);
  border-radius: 0 4px 4px 0;
  font-family: var(--kai);
}
.suspect.is-broken .statement { border-left-color: var(--seal); background: rgba(181, 56, 42, 0.08); }

/* Angled double-border vermilion ink stamp */
.stamp {
  position: absolute;
  right: 8px;
  top: 9px;
  transform: rotate(-11deg);
  border: 3px double var(--seal);
  color: var(--seal);
  font-family: var(--kai);
  font-size: 13.5px;
  font-weight: 700;
  letter-spacing: 0.12em;
  padding: 1px 7px;
  border-radius: 3px;
  opacity: 0.92;
  background: rgba(250, 244, 232, 0.88);
  pointer-events: none;
  box-shadow: 0 1px 3px rgba(130, 32, 22, 0.16);
}
.stamp.is-pending {
  border-color: rgba(138, 62, 46, 0.48);
  color: rgba(138, 62, 46, 0.64);
  font-size: 11.5px;
  opacity: 0.72;
}

.s-actions { display: flex; gap: 6px; margin-top: 9px; flex-wrap: wrap; }
.s-actions button { flex: 1; font-size: 12.5px; padding: 5px 10px; }
.present-btn { animation: beckon 1.8s ease-in-out infinite; }
@keyframes beckon { 0%, 100% { box-shadow: 0 0 0 0 rgba(181, 56, 42, 0); } 50% { box-shadow: 0 0 0 4px rgba(181, 56, 42, 0.34); } }

/* ── Verdict Modal (朱批结案) ── */
.modal {
  position: fixed;
  inset: 0;
  background: rgba(11, 6, 3, 0.76);
  display: none;
  align-items: center;
  justify-content: center;
  padding: 16px;
  z-index: 20;
}
.modal.show { display: flex; }
.modal-frame {
  width: min(650px, 100%);
  max-height: calc(100vh - 32px);
  padding: 8px;
  border-radius: 8px;
  border: 1.5px solid var(--gold-mid);
  background: linear-gradient(155deg, var(--brocade-hi), var(--brocade-deep));
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
  display: flex;
}
.modal-panel {
  width: 100%;
  overflow-y: auto;
  background: radial-gradient(ellipse at 50% 10%, #fcf7ee 0%, var(--paper) 75%);
  border-radius: 4px;
  border: 1px solid #b5945b;
  padding: 18px 20px;
}
.modal-title {
  font-family: var(--kai);
  font-size: 24px;
  letter-spacing: 0.2em;
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 4px;
  color: var(--ink);
}
.modal-seal {
  width: 34px;
  height: 34px;
  border-radius: 4px;
  background: linear-gradient(155deg, var(--seal-hi), var(--seal-deep));
  border: 1.5px solid #d4a656;
  color: #fce8be;
  display: grid;
  place-items: center;
  font-size: 20px;
  line-height: 1;
}
.modal-sub { font-size: 12.5px; color: var(--ink-faint); margin: 0 0 12px; }
.pick { display: grid; gap: 8px; margin-bottom: 14px; }
.pick-suspects { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.pick-wards { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
.pick button { text-align: left; padding: 8px 10px; display: flex; gap: 8px; align-items: center; border-radius: 6px; background: var(--paper-hi); }
.pick button[aria-pressed="true"] { border: 2px solid var(--seal); padding: 7px 9px; background: var(--seal-wash); }
.pick .portrait { width: 38px; height: 50px; }
.pick small { display: block; font-size: 11px; color: var(--ink-faint); line-height: 1.3; }
.check { display: flex; gap: 8px; align-items: flex-start; font-size: 13.5px; margin: 4px 0 14px; cursor: pointer; }
.check input { width: 16px; height: 16px; margin-top: 4px; accent-color: var(--seal); }
.verdict-preview {
  font-size: 13px;
  color: var(--ink-soft);
  padding: 8px 12px;
  border-left: 3px solid var(--seal);
  background: var(--seal-wash);
  border-radius: 0 6px 6px 0;
  margin-bottom: 14px;
  min-height: 2.4em;
}
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }

@media (max-width: 1080px) {
  .tabs { display: flex; }
  .cols { grid-template-columns: minmax(0, 1fr); padding: 6px 8px 8px; }
  .col { display: none; }
  body[data-pane="map"] .col-left, body[data-pane="cast"] .col-right { display: block; }
  body[data-pane="chronicle"] .col-center { display: flex; }
  .clock { gap: 8px; padding: 7px 10px; }
  .rail-fret { display: none; }
  .bronze-rail { flex: 1 1 100%; order: 3; }
  .verdict-btn { margin-left: auto; }
  .scroll-paper { margin: -3px 8px; border-left-width: 5px; border-right-width: 5px; }
  .chronicle { padding: 12px 14px 16px; }
  .composer { padding: 8px 12px 10px; }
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
    <div class="jade-rack" aria-label="青玉腰牌">
      <span class="jade-plaque jade-alert" id="alert" data-level="calm">暗流</span>
      <span class="jade-plaque"><span class="jp-k">所在</span><b id="ward-badge">靖安司正堂</b></span>
      <span class="jade-plaque"><span class="jp-k">威仪</span><span class="meter" id="composure-meter"><i id="composure-fill" style="width:100%"></i></span><b id="composure-val">100</b></span>
      <span class="jade-plaque"><span class="jp-k">破供</span><b id="breaks">0 / 3</b></span>
    </div>

    <div class="bronze-rail" aria-label="鎏金青铜滴漏">
      <svg class="rail-fret" viewBox="0 0 28 36" aria-hidden="true">
        <path d="M26 4 H10 C5 4 3 7 3 11 C3 14 5 16 8 16 C11 16 12 14 12 12 C12 10 10 9 9 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M26 32 H10 C5 32 3 29 3 25 C3 22 5 20 8 20 C11 20 12 22 12 24 C12 26 10 27 9 27" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <circle cx="19" cy="18" r="2.2" fill="currentColor"/>
      </svg>
      <div class="rail-body">
        <div class="rail-head">
          <span class="quarter" id="quarter-name">酉正二刻</span>
          <span class="phase" id="phase">华灯初上 · 余 12 刻</span>
        </div>
        <div class="ticks" id="ticks" role="img" aria-label="余 12 刻 / 共 12 刻"></div>
      </div>
      <svg class="rail-fret" viewBox="0 0 28 36" aria-hidden="true">
        <path d="M2 4 H18 C23 4 25 7 25 11 C25 14 23 16 20 16 C17 16 16 14 16 12 C16 10 18 9 19 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M2 32 H18 C23 32 25 29 25 25 C25 22 23 20 20 20 C17 20 16 22 16 24 C16 26 18 27 19 27" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <circle cx="9" cy="18" r="2.2" fill="currentColor"/>
      </svg>
    </div>

    <button type="button" class="verdict-btn" id="verdict-open">
      <span class="seal-char" aria-hidden="true">决</span>
      <span class="seal-meta">
        <span class="seal-text" id="verdict-label">朱批结案</span>
        <span class="seal-sub">子正之前定谳</span>
      </span>
    </button>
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
        <div class="hanging-scroll">
          <div class="scroll-bar scroll-bar-top">
            <span class="scroll-bar-title">长安五坊古舆图</span>
            <span class="scroll-bar-sub">上元夜 · 择坊勘验</span>
          </div>
          <div class="map-frame">
            <svg class="map" id="map" viewBox="0 0 360 270" role="group" aria-label="长安五坊舆图">
              <defs>
                <radialGradient id="lantern-glow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#ffdc7a" stop-opacity="0.92"/>
                  <stop offset="55%" stop-color="#e39234" stop-opacity="0.40"/>
                  <stop offset="100%" stop-color="#e39234" stop-opacity="0"/>
                </radialGradient>
                <radialGradient id="lantern-current" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#ffe79e" stop-opacity="0.98"/>
                  <stop offset="55%" stop-color="#d84d35" stop-opacity="0.52"/>
                  <stop offset="100%" stop-color="#b5382a" stop-opacity="0"/>
                </radialGradient>
                <linearGradient id="lantern-core" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#fff4c4"/>
                  <stop offset="50%" stop-color="#f3b94c"/>
                  <stop offset="100%" stop-color="#c95b28"/>
                </linearGradient>
                <radialGradient id="map-vignette" cx="50%" cy="50%" r="72%">
                  <stop offset="68%" stop-color="#1b1109" stop-opacity="0"/>
                  <stop offset="100%" stop-color="#1b1109" stop-opacity="0.28"/>
                </radialGradient>
              </defs>
              <g class="map-fallback">
                <rect x="0" y="0" width="360" height="270" fill="#efe3cd"/>
                <rect class="fb-wall" x="18" y="16" width="324" height="238" rx="2"/>
                <line class="fb-street" x1="18" y1="108" x2="342" y2="108"/>
                <line class="fb-street" x1="18" y1="154" x2="342" y2="154"/>
                <line class="fb-street" x1="18" y1="200" x2="342" y2="200"/>
                <line class="fb-street" x1="120" y1="16" x2="120" y2="254"/>
                <line class="fb-street" x1="240" y1="16" x2="240" y2="254"/>
                <rect class="fb-palace" x="128" y="20" width="104" height="84"/>
                <line class="fb-zhuque" x1="180" y1="104" x2="180" y2="252"/>
                <path class="fb-canal" d="M244 16 C256 68 250 110 218 128 C176 144 134 146 116 176 C100 202 68 202 18 200"/>
              </g>
              <image class="map-art-img" id="map-art" x="0" y="0" width="360" height="270" preserveAspectRatio="xMidYMid slice" opacity="0"/>
              <rect x="0" y="0" width="360" height="270" fill="url(#map-vignette)" pointer-events="none"/>

              <g class="ward-node" data-ward="xishi" tabindex="0" role="button" aria-label="西市波斯邸店">
                <circle class="lantern-halo" cx="78" cy="68" r="17"/>
                <circle class="ring" cx="78" cy="68" r="12"/>
                <rect class="lantern-cap" x="75" y="60.5" width="6" height="2" rx="0.8"/>
                <ellipse class="lantern-body" cx="78" cy="67.5" rx="4.6" ry="5.6"/>
                <rect class="lantern-cap" x="75" y="72.5" width="6" height="2" rx="0.8"/>
                <rect class="plot" x="56" y="78" width="44" height="17" rx="3"/>
                <text class="label" x="78" y="90">西市</text>
                <circle class="mark" cx="99" cy="79" r="5.5"/><path class="mark-tick" d="M96.5 79 L98.3 81 L101.6 77.2"/>
              </g>
              <g class="ward-node" data-ward="jingansi" tabindex="0" role="button" aria-label="靖安司正堂">
                <circle class="lantern-halo" cx="140" cy="116" r="17"/>
                <circle class="ring" cx="140" cy="116" r="12"/>
                <rect class="lantern-cap" x="137" y="108.5" width="6" height="2" rx="0.8"/>
                <ellipse class="lantern-body" cx="140" cy="115.5" rx="4.6" ry="5.6"/>
                <rect class="lantern-cap" x="137" y="120.5" width="6" height="2" rx="0.8"/>
                <rect class="plot" x="114" y="126" width="52" height="17" rx="3"/>
                <text class="label" x="140" y="138">靖安司</text>
                <circle class="mark" cx="165" cy="127" r="5.5"/><path class="mark-tick" d="M162.5 127 L164.3 129 L167.6 125.2"/>
              </g>
              <g class="ward-node" data-ward="huaiyuan" tabindex="0" role="button" aria-label="怀远坊祆祠暗渠">
                <circle class="lantern-halo" cx="88" cy="164" r="17"/>
                <circle class="ring" cx="88" cy="164" r="12"/>
                <rect class="lantern-cap" x="85" y="156.5" width="6" height="2" rx="0.8"/>
                <ellipse class="lantern-body" cx="88" cy="163.5" rx="4.6" ry="5.6"/>
                <rect class="lantern-cap" x="85" y="168.5" width="6" height="2" rx="0.8"/>
                <rect class="plot" x="62" y="174" width="52" height="17" rx="3"/>
                <text class="label" x="88" y="186">怀远坊</text>
                <circle class="mark" cx="113" cy="175" r="5.5"/><path class="mark-tick" d="M110.5 175 L112.3 177 L115.6 173.2"/>
              </g>
              <g class="ward-node" data-ward="pingkang" tabindex="0" role="button" aria-label="平康坊绛纱阁">
                <circle class="lantern-halo" cx="234" cy="156" r="17"/>
                <circle class="ring" cx="234" cy="156" r="12"/>
                <rect class="lantern-cap" x="231" y="148.5" width="6" height="2" rx="0.8"/>
                <ellipse class="lantern-body" cx="234" cy="155.5" rx="4.6" ry="5.6"/>
                <rect class="lantern-cap" x="231" y="160.5" width="6" height="2" rx="0.8"/>
                <rect class="plot" x="208" y="166" width="52" height="17" rx="3"/>
                <text class="label" x="234" y="178">平康坊</text>
                <circle class="mark" cx="259" cy="167" r="5.5"/><path class="mark-tick" d="M256.5 167 L258.3 169 L261.6 165.2"/>
              </g>
              <g class="ward-node" data-ward="denglou" tabindex="0" role="button" aria-label="兴庆宫花萼灯楼">
                <circle class="lantern-halo" cx="298" cy="52" r="18"/>
                <circle class="ring" cx="298" cy="52" r="13"/>
                <rect class="lantern-cap" x="295" y="44.5" width="6" height="2" rx="0.8"/>
                <ellipse class="lantern-body" cx="298" cy="51.5" rx="4.8" ry="5.8"/>
                <rect class="lantern-cap" x="295" y="56.5" width="6" height="2" rx="0.8"/>
                <rect class="plot" x="270" y="62" width="56" height="17" rx="3"/>
                <text class="label" x="298" y="74">花萼楼</text>
                <circle class="mark" cx="325" cy="63" r="5.5"/><path class="mark-tick" d="M322.5 63 L324.3 65 L327.6 61.2"/>
              </g>
            </svg>
          </div>
          <div class="scroll-bar scroll-bar-bottom" aria-hidden="true"></div>
        </div>
        <div class="ward-detail" id="ward-detail"></div>
      </div>

      <div class="section evidence-tray">
        <h2 class="desk-heading">紫檀证物案匣 <span class="count" id="clue-count"></span></h2>
        <div class="armed" id="armed-left"></div>
        <div class="tray-well">
          <div class="clue-list" id="clues"></div>
        </div>
      </div>
    </section>

    <section class="col col-center" aria-label="靖安司堂审与坊市纪事录">
      <div class="scroll-assembly">
        <div class="scroll-roller top" aria-hidden="true"></div>
        <div class="scroll-paper">
          <div class="chron-head">
            <h2>靖安司堂审与坊市纪事录</h2>
            <span class="world" id="world-title"></span>
          </div>
          <div class="chronicle" id="chronicle">
            <figure class="scroll-frontispiece" id="frontispiece">
              <div class="frontispiece-window">
                <img id="lantern-art" alt="上元夜长安花萼灯楼烟雨长卷">
                <figcaption class="frontispiece-caption">
                  <span class="fc-title">天宝上元夜 · 长安花萼灯楼烟雨卷</span>
                  <span class="fc-sub">酉正急递 · 十二刻定案</span>
                </figcaption>
              </div>
            </figure>
            <div class="chronicle-inner" id="chronicle-inner"></div>
          </div>
          <div class="composer">
            <div class="focus-line" id="focus-line"></div>
            <div class="compose-row">
              <div class="compose-frame">
                <svg class="fret-corner fret-tl" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 11 V1 H11 V6 H5 V3 H8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>
                <svg class="fret-corner fret-tr" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 11 V1 H11 V6 H5 V3 H8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>
                <svg class="fret-corner fret-bl" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 11 V1 H11 V6 H5 V3 H8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>
                <svg class="fret-corner fret-br" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 11 V1 H11 V6 H5 V3 H8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>
                <textarea id="composer" rows="2" placeholder="朱笔问讯：写下堂谕、问话或行动（Enter 发出，Shift+Enter 换行）"></textarea>
              </div>
              <div class="compose-actions">
                <button type="button" class="stop-btn" id="stop-btn">停止推演</button>
                <button type="button" class="btn-seal send-btn" id="send-btn">发堂问讯</button>
              </div>
            </div>
            <div class="quick" id="quick">
              <button type="button" class="btn-bamboo" data-quick="archive">调阅架阁库卷宗</button>
              <button type="button" class="btn-bamboo" data-quick="inspect">勘验当前坊市</button>
              <button type="button" class="btn-bamboo" data-quick="focus">梳理案情焦点</button>
              <button type="button" class="btn-bamboo" data-quick="flaw">质证破绽</button>
            </div>
          </div>
        </div>
        <div class="scroll-roller bottom" aria-hidden="true"></div>
      </div>
    </section>

    <section class="col col-right" aria-label="涉案人物供状录">
      <h2 class="desk-heading">涉案人物供状录</h2>
      <div class="armed" id="armed-right"></div>
      <div id="suspects"></div>
    </section>
  </main>
</div>

<div class="modal" id="verdict-modal" role="dialog" aria-modal="true" aria-labelledby="verdict-title">
  <div class="modal-frame">
    <div class="modal-panel">
      <h3 class="modal-title" id="verdict-title"><span class="modal-seal" aria-hidden="true">决</span>朱批结案</h3>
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
</div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>

<script>
(function () {
  'use strict';
  var V = window.Virtualism;
  var STAGE_ART = {
    changanMap: __STAGE_ART_CHANGAN_MAP__,
    lanternScroll: __STAGE_ART_LANTERN_SCROLL__
  };
  var WARD_ORDER = ['jingansi', 'xishi', 'pingkang', 'huaiyuan', 'denglou'];
  var SUSPECT_ORDER = ['peizhao', 'alou', 'xieyun'];
  var NOTCH_MARKS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  var METHOD_LABELS = { search: '搜检物证', archive: '调阅坊籍', interrogate_witness: '询问证人' };
  var METHOD_PHRASES = {
    search: '亲自搜检现场物证。',
    archive: '调阅此处坊籍文书。',
    interrogate_witness: '寻访坊中证人问话。'
  };
  var ALERT_LEVELS = { '暗流': 'calm', '警讯': 'warn', '告急': 'alarm', '危殆': 'peril', '尘埃落定': 'settled' };
  var EMOTION_LABELS = {
    cold: '冷峻',
    nervous: '惊惶',
    calm: '沉静',
    guarded: '戒备',
    angry: '愠怒',
    shaken: '动摇',
    evasive: '闪烁',
    solemn: '肃然',
    defiant: '桀骜',
    tense: '紧绷',
    fearful: '惶恐',
    anxious: '焦虑',
    sad: '黯然',
    sorrowful: '悲怆',
    melancholic: '惆怅',
    determined: '决然',
    resolute: '坚毅',
    smug: '倨傲',
    arrogant: '倨傲',
    mocking: '冷笑',
    sarcastic: '讥讽',
    urgent: '急切',
    relieved: '释然',
    quiet: '低声',
    soft: '轻声',
    stern: '严峻',
    composed: '从容',
    panicked: '惊恐',
    hesitant: '迟疑',
    bitter: '苦涩',
    resigned: '坦然',
    suspicious: '起疑',
    pleading: '哀求',
    surprised: '愕然',
    shocked: '震惊',
    contemptuous: '不屑',
    weary: '疲惫',
    grave: '凝重',
    neutral: '平静'
  };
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
  function localizeEmotion(raw) {
    var trimmed = str(raw).trim();
    if (!trimmed) { return ''; }
    var key = trimmed.toLowerCase();
    return Object.prototype.hasOwnProperty.call(EMOTION_LABELS, key) ? EMOTION_LABELS[key] : trimmed;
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

  /* Workspace & CAS asset resolution: supports synchronous V.assetUrl(relPath) and async V.resolveAsset(uriOrPath). */
  function resolveAssetUri(src, onUrl) {
    if (!src) { return; }
    if (
      src.indexOf('data:') === 0 ||
      src.indexOf('blob:') === 0 ||
      src.indexOf('http://') === 0 ||
      src.indexOf('https://') === 0
    ) {
      onUrl(src);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(ui.avatars, src)) { onUrl(ui.avatars[src]); return; }
    if (V && typeof V.assetUrl === 'function') {
      var direct = V.assetUrl(src);
      if (direct) {
        ui.avatars[src] = direct;
        onUrl(direct);
        return;
      }
    }
    if (!V || typeof V.resolveAsset !== 'function') { onUrl(src); return; }
    V.resolveAsset(src).then(function (url) {
      ui.avatars[src] = url || '';
      onUrl(ui.avatars[src]);
    }, function () {});
  }

  function hydrateStageArt() {
    if (STAGE_ART.changanMap) {
      resolveAssetUri(STAGE_ART.changanMap, function (url) {
        if (!url) { return; }
        var img = $('map-art');
        var svg = $('map');
        if (img) {
          img.setAttribute('href', url);
          img.setAttribute('opacity', '1');
        }
        if (svg) { svg.classList.add('has-art'); }
      });
    }
    if (STAGE_ART.lanternScroll) {
      resolveAssetUri(STAGE_ART.lanternScroll, function (url) {
        if (!url) { return; }
        var img = $('lantern-art');
        var frame = $('frontispiece');
        if (img) {
          img.setAttribute('src', url);
          img.classList.add('is-loaded');
        }
        if (frame) { frame.classList.add('has-art'); }
      });
    }
  }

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
      }, function () {});
    }
    return '';
  }
  function portrait(id, name) {
    var src = avatarOf(id);
    if (src) { return '<div class="portrait"><img alt="' + esc(name) + '" src="' + esc(src) + '"></div>'; }
    return '<div class="portrait"><span class="glyph">' + esc(String(name || '?').charAt(0)) + '</span></div>';
  }

  /* ── Bronze Water-Clock Bar & Jade Plaques ── */
  function renderClock() {
    var w = world();
    var sh = obj(w.shichen);
    var dossier = obj(w.dossier);
    var max = Math.max(1, num(sh.maxQuarters, 12));
    var rem = Math.max(0, Math.min(max, remaining()));
    var ticks = '';
    for (var i = 0; i < max; i += 1) {
      var on = i < rem;
      var pointer = on && i === rem - 1;
      var mark = NOTCH_MARKS[i] || String(i + 1);
      ticks += '<span class="tick ' + (on ? 'on' : 'spent') + (on && rem <= 3 ? ' urgent' : '') + (pointer ? ' is-pointer' : '') + '">' +
        '<span class="tick-bar"></span><span class="tick-mark">' + esc(mark) + '</span></span>';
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
    $('verdict-label').textContent = closed ? '已朱批' : '朱批结案';
    var banner = $('verdict-banner');
    banner.classList.toggle('show', closed && str(dossier.verdictSummary).length > 0);
    banner.textContent = closed ? '结案判词：' + str(dossier.verdictSummary) : '';
  }

  /* ── Hanging Map Scroll & Ward Detail ── */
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

  /* ── Recessed Rosewood Evidence Tray ── */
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
    $('clues').innerHTML = html || '<div class="tray-empty">证物匣尚空。</div>';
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

  /* ── Celadon-Brocade Suspect Plaques ── */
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
        '<div class="s-face">' +
        (broken ? '<div class="stamp">口供已破</div>' : '<div class="stamp is-pending">待审讯</div>') +
        '<div class="s-head">' + portrait(id, name) +
        '<div class="s-info"><div class="s-name">' + esc(name) + '</div><div class="s-title">' + esc(str(s.title)) + '</div>' +
        '<div class="s-tags"><span class="chip">' + esc(wardName(str(s.ward))) + '</span><span class="chip">' + esc(str(s.attitude, '—')) + '</span></div>' +
        '<div class="suspicion">嫌疑<span class="bar"><i style="width:' + suspicion + '%"></i></span><b>' + suspicion + '</b></div>' +
        '</div></div>' +
        '<blockquote class="statement">' + esc(str(s.statement)) + '</blockquote>' +
        '<div class="s-actions">' +
        '<button type="button" class="btn-bamboo" data-summon="' + esc(id) + '"' + (blocked ? ' disabled' : '') + '>传唤问讯</button>' +
        (armedTitle && !broken
          ? '<button type="button" class="btn-seal present-btn" data-present="' + esc(id) + '"' + (blocked || remaining() <= 0 ? ' disabled' : '') + '>出示〈' + esc(armedTitle) + '〉质证</button>'
          : '') +
        '</div></div></article>';
    }
    $('suspects').innerHTML = html;
  }

  /* ── Unrolled Scroll Chronicle ── */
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
      var emotion = localizeEmotion(str(obj(s.attributes).emotion));
      return '<div class="speech">' + portrait(cid, name) + '<div class="speech-body"><div class="speaker">' + esc(name) +
        (emotion ? '<em> · ' + esc(emotion) + '</em>' : '') + '</div><div class="speech-line">' + md(str(s.markdown)) + '</div></div></div>';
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

  /* ── Verdict Modal ── */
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
  hydrateStageArt();
  V.onState(function (snap) {
    ui.snap = snap;
    render();
  });
})();
</script>
</body>
</html>`;

function escapeInlineJsString(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export interface ShowcaseStageUiFiles {
  readonly indexHtml: string;
  readonly styleCss: string;
  readonly stageJs: string;
}

/**
 * Splits the Tang Rosewood Desk & Scroll stage into three idiomatic authoring files
 * (`ui/index.html`, `ui/style.css`, `ui/stage.js`) using clean relative `../assets/stage/*.webp`
 * paths on disk for the File-First Workspace.
 */
export function buildStageUiFiles(
  stageArtPaths?: Readonly<{ readonly changanMap?: string; readonly lanternScroll?: string }>,
): ShowcaseStageUiFiles {
  const changanMap = stageArtPaths?.changanMap ?? '../assets/stage/changan-map.webp';
  const lanternScroll = stageArtPaths?.lanternScroll ?? '../assets/stage/lantern-scroll.webp';

  const styleStartMarker = '<style>\n';
  const styleEndMarker = '\n</style>';
  const scriptStartMarker = '<script>\n';
  const scriptEndMarker = '\n</script>';

  const styleStart = STAGE_HTML_TEMPLATE.indexOf(styleStartMarker);
  const styleEnd = STAGE_HTML_TEMPLATE.indexOf(styleEndMarker, styleStart);
  const scriptStart = STAGE_HTML_TEMPLATE.indexOf(scriptStartMarker, styleEnd);
  const scriptEnd = STAGE_HTML_TEMPLATE.indexOf(scriptEndMarker, scriptStart);

  const styleCss = `${STAGE_HTML_TEMPLATE.slice(styleStart + styleStartMarker.length, styleEnd).trim()}\n`;
  const rawScript = STAGE_HTML_TEMPLATE.slice(
    scriptStart + scriptStartMarker.length,
    scriptEnd,
  ).trim();
  const stageJs = `${rawScript
    .replace(MAP_URI_PLACEHOLDER, escapeInlineJsString(changanMap))
    .replace(LANTERN_URI_PLACEHOLDER, escapeInlineJsString(lanternScroll))}\n`;

  const indexHtml = `${[
    STAGE_HTML_TEMPLATE.slice(0, styleStart).trimEnd(),
    '<link rel="stylesheet" href="./style.css">',
    STAGE_HTML_TEMPLATE.slice(styleEnd + styleEndMarker.length, scriptStart).trim(),
    '<script src="./stage.js"></script>',
    STAGE_HTML_TEMPLATE.slice(scriptEnd + scriptEndMarker.length).trimStart(),
  ]
    .join('\n')
    .trim()}\n`;

  return {
    indexHtml,
    styleCss,
    stageJs,
  };
}

/**
 * Builds the Tang Rosewood Desk & Scroll stage HTML, optionally embedding
 * asset URIs or relative paths for the painted Chang'an five-wards map and lantern scroll
 * frontispiece so the iframe resolves them via `window.Virtualism.assetUrl` / `resolveAsset`.
 */
export function buildStageHtml(
  stageArt?: Readonly<Partial<Record<keyof StageArtUris, string>>>,
): string {
  const changanMap = stageArt?.changanMap ?? '';
  const lanternScroll = stageArt?.lanternScroll ?? '';
  return STAGE_HTML_TEMPLATE.replace(MAP_URI_PLACEHOLDER, escapeInlineJsString(changanMap)).replace(
    LANTERN_URI_PLACEHOLDER,
    escapeInlineJsString(lanternScroll),
  );
}

/** Standalone fallback stage HTML without pre-baked stage-art URIs. */
export const STAGE_HTML: string = buildStageHtml();
