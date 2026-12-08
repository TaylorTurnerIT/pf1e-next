/**
 * PF1e-Next Design System & Visual Audit Showcase Generator
 *
 * Bundles the real `css/next/*.css` stylesheets and renders faithful, interactive
 * HTML previews of every PF1e-Next screen (Play Sheet, Click-to-Inspect Popover,
 * Target-Aware Attack & AoE Spell Chat Cards, Compact 1-Screen NPC Sheet,
 * GM Party Monitor & Encounter Balance Tuner, Spellbook Metamagic Drawer,
 * Opt-In Role-Aware Build Inspector, GM Disbelief Tracker, and Guided Builder)
 * for side-by-side Dark & Light visual inspection.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const CSS_FILES = [
  "css/next/tokens.css",
  "css/next/character-sheet.css",
  "css/next/ux-core.css",
  "css/next/strikes.css",
  "css/next/chat-cards.css",
  "css/next/creative-magic.css",
  "css/next/inspector.css",
  "css/next/gm-cockpit.css",
  "css/next/builder.css",
];

function loadBundledNextCss() {
  const chunks = [];
  for (const rel of CSS_FILES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) {
      chunks.push(`/* === ${rel} === */\n${fs.readFileSync(abs, "utf8")}`);
    }
  }
  return chunks.join("\n\n");
}

const SHELL_CSS = `
/* Showcase Frame & Foundry Sheet Chrome Shell (Strictly Minimal) */
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  font-family: var(--pf1n-font-sans, "Inter", system-ui, -apple-system, sans-serif);
  -webkit-font-smoothing: antialiased;
}
body.pf1n-standalone {
  background: var(--pf1n-bg-canvas);
  color: var(--pf1n-ink);
  padding: 20px;
}
body.pf1n-embedded {
  background: transparent !important;
  color: var(--pf1n-ink);
  padding: 0 !important;
  margin: 0 !important;
}
html.pf1n-embedded-root {
  background: transparent !important;
  padding: 0 !important;
  margin: 0 !important;
}
.pf1n-stage {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1180px;
  margin: 0 auto;
}
.pf1n-grid-2 {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(280px, 0.78fr);
  gap: 18px;
  align-items: start;
}
.pf1n-grid-even {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
  align-items: start;
}
@media (max-width: 820px) {
  .pf1n-grid-2, .pf1n-grid-even { grid-template-columns: 1fr; }
}

/* Calm Play Sheet Window Chrome */
.pf1n-sheet-window {
  background: var(--pf1n-bg-surface);
  border: 1px solid var(--pf1n-border-strong);
  border-radius: var(--pf1n-radius-lg);
  box-shadow: var(--pf1n-shadow-md);
  overflow: hidden;
  color: var(--pf1n-ink);
}
.pf1n-sheet-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px 12px;
  border-bottom: 1px solid var(--pf1n-border-subtle);
  background: var(--pf1n-bg-subtle);
}
.pf1n-char-id {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.pf1n-portrait-mono {
  width: 42px;
  height: 42px;
  border-radius: 6px;
  background: var(--pf1n-box-header-bg);
  border: 1px solid var(--pf1n-border-strong);
  color: var(--pf1n-charname);
  display: grid;
  place-items: center;
  font-family: var(--pf1n-font-display);
  font-size: 1.15rem;
  font-weight: 700;
  flex: 0 0 auto;
}
.pf1n-char-name {
  margin: 0;
  font-size: 1.12rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
}
.pf1n-char-sub {
  margin: 2px 0 0;
  font-size: 0.78rem;
  color: var(--pf1n-ink-muted);
}
.pf1n-sheet-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.pf1n-quiet-btn {
  appearance: none;
  background: transparent;
  border: 1px solid var(--pf1n-border-subtle);
  border-radius: var(--pf1n-radius-sm);
  color: var(--pf1n-ink-muted);
  font: inherit;
  font-size: 0.75rem;
  font-weight: 500;
  padding: 5px 10px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.pf1n-quiet-btn:hover {
  background: var(--pf1n-bg-hover);
  color: var(--pf1n-ink);
  border-color: var(--pf1n-border-strong);
}

/* Clean Final-Numbers-Only Stat Ribbon (Zero badges, zero counts, click-to-inspect) */
.pf1n-stat-ribbon {
  display: grid;
  grid-template-columns: minmax(145px, 1.3fr) repeat(7, minmax(0, 1fr));
  gap: 6px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--pf1n-border-subtle);
  font-variant-numeric: tabular-nums;
}
@media (max-width: 720px) {
  .pf1n-stat-ribbon { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
.pf1n-stat-tile {
  appearance: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 7px 6px;
  border-radius: var(--pf1n-radius-md);
  border: 1px solid var(--pf1n-border-subtle);
  background: var(--pf1n-bg-subtle);
  color: var(--pf1n-ink);
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.pf1n-stat-tile:hover {
  background: var(--pf1n-bg-hover);
  border-color: var(--pf1n-border-strong);
}
.pf1n-stat-tile.is-selected {
  border-color: var(--pf1n-gold-border);
  background: var(--pf1n-gold-surface);
}
.pf1n-stat-tile--hp {
  align-items: stretch;
  padding: 7px 10px;
}
.pf1n-hp-top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 0.72rem;
}
.pf1n-hp-nums { font-size: 0.92rem; font-weight: 700; }
.pf1n-hp-nums span { font-weight: 400; color: var(--pf1n-ink-muted); }
.pf1n-hp-bar {
  height: 5px;
  border-radius: 999px;
  background: var(--pf1n-border-subtle);
  overflow: hidden;
  margin-top: 4px;
}
.pf1n-hp-bar > span {
  display: block;
  height: 100%;
  background: var(--pf1n-green);
  border-radius: 999px;
}
.pf1n-stat-k {
  font-size: 0.65rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--pf1n-ink-muted);
}
.pf1n-stat-v {
  font-size: 1.05rem;
  font-weight: 700;
  line-height: 1.15;
}

.pf1n-sheet-body {
  padding: 12px 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pf1n-section-kicker {
  margin: 4px 0 2px;
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--pf1n-ink-muted);
}

/* Showcase Navigation Header (interactive showcase only) */
.pf1n-showcase-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border: 1px solid var(--pf1n-border-subtle);
  border-radius: var(--pf1n-radius-lg);
  background: var(--pf1n-bg-surface);
}
.pf1n-nav-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.pf1n-nav-tab {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--pf1n-ink-muted);
  font: inherit;
  font-size: 0.8rem;
  font-weight: 600;
  padding: 6px 11px;
  border-radius: var(--pf1n-radius-sm);
  cursor: pointer;
}
.pf1n-nav-tab:hover { color: var(--pf1n-ink); background: var(--pf1n-bg-subtle); }
.pf1n-nav-tab.is-active {
  color: var(--pf1n-ink);
  background: var(--pf1n-gold-surface);
  border-color: var(--pf1n-gold-border);
}
.pf1n-panel[hidden] { display: none; }
.pf1n-chat-column {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 390px;
}
.pf1n-col-label {
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--pf1n-ink-muted);
  margin: 0 0 8px;
}
.pf1n-weapon-svg {
  width: 28px;
  height: 28px;
  border-radius: 5px;
  border: 1px solid var(--pf1n-border-strong);
  background: var(--pf1n-box-header-bg);
  color: var(--pf1n-rollable);
  display: grid;
  place-items: center;
  font-size: 0.82rem;
  font-weight: 700;
  flex: 0 0 auto;
}
`;

const SVG_SWORD = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/><path d="M19 21l2-2"/></svg>`;
const SVG_BOW = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19c4-1 13-10 14-14"/><path d="M19 5c-1 6-6 13-14 14"/><path d="m14 5 5 0 0 5"/><path d="M19 5 5 19"/></svg>`;
const SVG_FLAME = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c.5 4-4 6-4 10a4 4 0 0 0 8 0c0-2-1-4-2-5.5 0 2-1.5 3-2 3 .5-2.5 1.5-4.5 0-7.5z"/></svg>`;

const SCREEN_PLAY_SHEET = `
<div class="pf1n-grid-2">
  <section class="pf1-next-sheet" id="pf1n-merged-sheet" data-active-tab="summary" aria-label="Seelah of Kenabres Character Sheet">
    <header class="pf1ns-header">
      <div class="pf1ns-portrait-wrap">
        <div class="pf1ns-monogram" aria-hidden="true">SK</div>
      </div>

      <div class="pf1ns-identity">
        <div class="pf1ns-name-row">
          <h1 class="pf1ns-charname">Seelah of Kenabres</h1>
          <div class="pf1ns-level-block">
            <div class="pf1ns-level-line">
              <span class="pf1ns-level-label">Level 12</span>
              <span class="pf1ns-xp-text">248,000 / 315,000 XP</span>
            </div>
            <div class="pf1ns-xp-track" role="progressbar" aria-valuenow="248000" aria-valuemin="0" aria-valuemax="315000">
              <span class="pf1ns-xp-fill" style="width: 79%;"></span>
            </div>
          </div>
        </div>

        <div class="pf1ns-meta-row">
          <span class="pf1ns-meta-strong">Human</span>
          <span class="pf1ns-subtype-tag">Humanoid</span>
          <span class="pf1ns-sep" aria-hidden="true">·</span>
          <span>Paladin 12</span>
          <span class="pf1ns-sep" aria-hidden="true">·</span>
          <span>Lawful Good</span>
          <span class="pf1ns-sep" aria-hidden="true">·</span>
          <span>Iomedae</span>
          <span class="pf1ns-sep" aria-hidden="true">·</span>
          <span>30 ft Land</span>
        </div>
      </div>

      <div class="pf1ns-header-actions">
        <button type="button" class="pf1ns-tool-btn">Level Up</button>
        <button type="button" class="pf1ns-tool-btn">Inspector</button>
        <button type="button" class="pf1ns-tool-btn" id="pf1n-sidebar-toggle" aria-pressed="false">Sidebar</button>
      </div>
    </header>

    <div class="pf1ns-workspace">
      <nav class="pf1ns-nav" role="tablist" aria-label="Character Sheet Sections">
        <button type="button" role="tab" class="pf1ns-tab is-active" data-sheet-tab="summary" aria-selected="true">Summary</button>
        <button type="button" role="tab" class="pf1ns-tab" data-sheet-tab="combat" aria-selected="false">Combat</button>
        <button type="button" role="tab" class="pf1ns-tab" data-sheet-tab="buffs" aria-selected="false">Buffs</button>
        <button type="button" role="tab" class="pf1ns-tab" data-sheet-tab="spells" aria-selected="false">Spells</button>
        <button type="button" role="tab" class="pf1ns-tab" data-sheet-tab="features" aria-selected="false">Features</button>
        <button type="button" role="tab" class="pf1ns-tab" data-sheet-tab="skills" aria-selected="false">Skills</button>
        <button type="button" role="tab" class="pf1ns-tab" data-sheet-tab="inventory" aria-selected="false">Inventory</button>
      </nav>

      <div class="pf1ns-body" data-sheet-panel="summary">
        <div class="pf1ns-summary-grid">
          <section class="pf1ns-box pf1ns-abilities" aria-label="Abilities">
            <h2 class="pf1ns-box-head">Abilities</h2>
            <ul class="pf1ns-ability-list" role="list">
              <li class="pf1ns-ability-row"><button type="button" class="pf1ns-rollable-label">STR</button><button type="button" class="pf1ns-ability-vals"><span class="pf1ns-ability-score">22</span><span class="pf1ns-ability-mod">+6</span></button></li>
              <li class="pf1ns-ability-row"><button type="button" class="pf1ns-rollable-label">DEX</button><button type="button" class="pf1ns-ability-vals"><span class="pf1ns-ability-score">12</span><span class="pf1ns-ability-mod">+1</span></button></li>
              <li class="pf1ns-ability-row"><button type="button" class="pf1ns-rollable-label">CON</button><button type="button" class="pf1ns-ability-vals"><span class="pf1ns-ability-score">16</span><span class="pf1ns-ability-mod">+3</span></button></li>
              <li class="pf1ns-ability-row"><button type="button" class="pf1ns-rollable-label">INT</button><button type="button" class="pf1ns-ability-vals"><span class="pf1ns-ability-score">10</span><span class="pf1ns-ability-mod">+0</span></button></li>
              <li class="pf1ns-ability-row"><button type="button" class="pf1ns-rollable-label">WIS</button><button type="button" class="pf1ns-ability-vals"><span class="pf1ns-ability-score">14</span><span class="pf1ns-ability-mod">+2</span></button></li>
              <li class="pf1ns-ability-row"><button type="button" class="pf1ns-rollable-label">CHA</button><button type="button" class="pf1ns-ability-vals"><span class="pf1ns-ability-score">20</span><span class="pf1ns-ability-mod">+5</span></button></li>
            </ul>
          </section>

          <section class="pf1ns-vitals" aria-label="Health and Defenses">
            <button type="button" class="pf1ns-rest-btn">Rest</button>

            <div class="pf1ns-box pf1ns-health-box is-healthy">
              <div class="pf1ns-box-head pf1ns-box-head--split">
                <span>Health</span>
                <span class="pf1ns-hp-fraction"><strong>124</strong> / 136</span>
              </div>
              <div class="pf1ns-health-content">
                <div class="pf1ns-hp-track"><span class="pf1ns-hp-fill" style="width: 91%;"></span></div>
                <div class="pf1ns-hp-sub">
                  <span>Temp 0</span>
                  <span>Nonlethal 0</span>
                </div>
              </div>
            </div>

            <div class="pf1ns-tile-row pf1ns-tile-row--2">
              <button type="button" class="pf1ns-stat-box"><span class="pf1ns-stat-head is-rollable">Initiative</span><span class="pf1ns-stat-val">+3</span></button>
              <button type="button" class="pf1ns-stat-box"><span class="pf1ns-stat-head is-rollable">BAB</span><span class="pf1ns-stat-val">+12</span></button>
            </div>

            <div class="pf1ns-tile-row pf1ns-tile-row--3">
              <button type="button" class="pf1ns-stat-box is-selected" aria-pressed="true"><span class="pf1ns-stat-head">AC</span><span class="pf1ns-stat-val">31</span></button>
              <button type="button" class="pf1ns-stat-box"><span class="pf1ns-stat-head">Touch</span><span class="pf1ns-stat-val">16</span></button>
              <button type="button" class="pf1ns-stat-box"><span class="pf1ns-stat-head">FF</span><span class="pf1ns-stat-val">29</span></button>
            </div>

            <div class="pf1ns-tile-row pf1ns-tile-row--3">
              <button type="button" class="pf1ns-stat-box"><span class="pf1ns-stat-head is-rollable">Fortitude</span><span class="pf1ns-stat-val">+19</span></button>
              <button type="button" class="pf1ns-stat-box"><span class="pf1ns-stat-head is-rollable">Reflex</span><span class="pf1ns-stat-val">+12</span></button>
              <button type="button" class="pf1ns-stat-box"><span class="pf1ns-stat-head is-rollable">Will</span><span class="pf1ns-stat-val">+17</span></button>
            </div>
          </section>

          <section class="pf1ns-box pf1ns-skills" aria-label="Pinned Skills">
            <h2 class="pf1ns-box-head">Skills</h2>
            <ul class="pf1ns-skill-list" role="list">
              <li class="pf1ns-skill-row"><button type="button" class="pf1ns-skill-btn"><span class="pf1ns-skill-name">Diplomacy<span class="pf1ns-skill-mark"> *</span></span><span class="pf1ns-skill-mod">+20</span></button></li>
              <li class="pf1ns-skill-row"><button type="button" class="pf1ns-skill-btn"><span class="pf1ns-skill-name">Sense Motive<span class="pf1ns-skill-mark"> *</span></span><span class="pf1ns-skill-mod">+16</span></button></li>
              <li class="pf1ns-skill-row"><button type="button" class="pf1ns-skill-btn"><span class="pf1ns-skill-name">Perception</span><span class="pf1ns-skill-mod">+14</span></button></li>
              <li class="pf1ns-skill-row"><button type="button" class="pf1ns-skill-btn"><span class="pf1ns-skill-name">Ride<span class="pf1ns-skill-mark"> *</span></span><span class="pf1ns-skill-mod">+11</span></button></li>
              <li class="pf1ns-skill-row"><button type="button" class="pf1ns-skill-btn"><span class="pf1ns-skill-name">Spellcraft<span class="pf1ns-skill-mark"> ■</span></span><span class="pf1ns-skill-mod">+9</span></button></li>
              <li class="pf1ns-skill-row"><button type="button" class="pf1ns-skill-btn"><span class="pf1ns-skill-name">Knowledge (Planes)<span class="pf1ns-skill-mark"> * ■</span></span><span class="pf1ns-skill-mod">+8</span></button></li>
              <li class="pf1ns-skill-row"><button type="button" class="pf1ns-skill-btn"><span class="pf1ns-skill-name">Intimidate<span class="pf1ns-skill-mark"> *</span></span><span class="pf1ns-skill-mod">+9</span></button></li>
              <li class="pf1ns-skill-row"><button type="button" class="pf1ns-skill-btn"><span class="pf1ns-skill-name">Heal<span class="pf1ns-skill-mark"> *</span></span><span class="pf1ns-skill-mod">+8</span></button></li>
            </ul>
          </section>
        </div>

        <section class="pf1ns-box pf1ns-quick-actions" aria-label="Quick Actions and Strikes">
          <h2 class="pf1ns-box-head">Quick Actions &amp; Strikes</h2>
          <div class="pf1ns-quick-actions-body">
            <section class="pf1-next-stance-dock" data-ruleset="paizo_1pp" aria-label="Combat Stances">
              <div class="pf1-next-stance-strip" role="group" aria-label="Active Stances">
                <div class="pf1-next-stance-item is-active">
                  <button type="button" class="pf1-next-stance-pill is-active" aria-pressed="true">
                    <span class="pf1-next-stance-label">Power Attack</span>
                  </button>
                </div>
                <div class="pf1-next-stance-item is-active">
                  <button type="button" class="pf1-next-stance-pill is-active" aria-pressed="true">
                    <span class="pf1-next-stance-label">Smite Evil</span>
                  </button>
                </div>
                <div class="pf1-next-stance-item is-active">
                  <button type="button" class="pf1-next-stance-pill is-active" aria-pressed="true">
                    <span class="pf1-next-stance-label">Haste</span>
                  </button>
                </div>
                <div class="pf1-next-stance-item">
                  <button type="button" class="pf1-next-stance-pill" aria-pressed="false">
                    <span class="pf1-next-stance-label">Divine Bond</span>
                  </button>
                </div>
              </div>
              <details class="pf1-next-situational-menu">
                <summary class="pf1-next-situational-trigger">Situational</summary>
                <div class="pf1-next-situational-panel">
                  <label class="pf1-next-situational-row"><input type="checkbox"><span>Flanking (+2)</span></label>
                  <label class="pf1-next-situational-row"><input type="checkbox"><span>Charge (+2 / -2 AC)</span></label>
                  <label class="pf1-next-situational-row"><input type="checkbox"><span>Higher Ground (+1)</span></label>
                  <label class="pf1-next-situational-row"><input type="checkbox"><span>Fighting Defensively</span></label>
                </div>
              </details>
            </section>

            <section class="pf1-next-strikes" data-part="strikes">
              <ol class="pf1-next-strikes-list" role="list">
                <li class="pf1-next-strike-row is-inspected">
                  <div class="pf1-next-strike-main">
                    <div class="pf1-next-strike-identity">
                      <span class="pf1n-weapon-svg" aria-hidden="true">${SVG_SWORD}</span>
                      <button type="button" class="pf1-next-strike-name" aria-expanded="true">
                        <span class="pf1-next-strike-label">+2 Holy Cold Iron Greatsword</span>
                      </button>
                    </div>
                    <div class="pf1-next-strike-actions">
                      <div class="pf1-next-strike-chips" role="group">
                        <button type="button" class="pf1-next-chip pf1-next-chip--primary"><span class="pf1-next-chip-bonus">+22</span></button>
                        <button type="button" class="pf1-next-chip pf1-next-chip--haste"><span class="pf1-next-chip-bonus">+22</span><span class="pf1-next-chip-suffix">H</span></button>
                        <button type="button" class="pf1-next-chip pf1-next-chip--iterative"><span class="pf1-next-chip-bonus">+17</span></button>
                        <button type="button" class="pf1-next-chip pf1-next-chip--iterative"><span class="pf1-next-chip-bonus">+12</span></button>
                        <button type="button" class="pf1-next-chip pf1-next-chip--full">Full</button>
                      </div>
                      <button type="button" class="pf1-next-damage-btn">2d6+37 S + 2d6 Good</button>
                    </div>
                    <div class="pf1-next-strike-controls">
                      <div class="pf1-next-grip-group" role="group">
                        <button type="button" class="pf1-next-grip-btn is-active" aria-pressed="true">2H</button>
                      </div>
                      <button type="button" class="pf1-next-inspect-toggle" aria-expanded="true" aria-label="Inspect">
                        <span class="pf1-next-chevron" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>
                  <div class="pf1-next-strike-drawer">
                    <div class="pf1-next-drawer-meta">
                      <span>Crit 19–20/×2</span>
                      <span>Reach 5 ft</span>
                    </div>
                    <div class="pf1-next-drawer-columns">
                      <div class="pf1-next-drawer-col">
                        <h4 class="pf1-next-drawer-heading">Attack (+22)</h4>
                        <dl class="pf1-next-modifier-list">
                          <div class="pf1-next-modifier-line"><dt>Base Attack Bonus</dt><dd>+12</dd></div>
                          <div class="pf1-next-modifier-line"><dt>Strength</dt><dd>+6</dd></div>
                          <div class="pf1-next-modifier-line"><dt>Smite Evil <span class="pf1-next-modifier-type">Untyped (Cha)</span></dt><dd>+5</dd></div>
                          <div class="pf1-next-modifier-line"><dt>Weapon Enhancement <span class="pf1-next-modifier-type">Enh</span></dt><dd>+2</dd></div>
                          <div class="pf1-next-modifier-line"><dt>Haste <span class="pf1-next-modifier-type">Untyped</span></dt><dd>+1</dd></div>
                          <div class="pf1-next-modifier-line is-penalty"><dt>Power Attack <span class="pf1-next-modifier-type">Penalty</span></dt><dd>-4</dd></div>
                        </dl>
                      </div>
                      <div class="pf1-next-drawer-col">
                        <h4 class="pf1-next-drawer-heading">Damage (2d6+37)</h4>
                        <dl class="pf1-next-modifier-list">
                          <div class="pf1-next-modifier-line"><dt>Strength (1.5× 2H)</dt><dd>+9</dd></div>
                          <div class="pf1-next-modifier-line"><dt>Power Attack (2H)</dt><dd>+12</dd></div>
                          <div class="pf1-next-modifier-line"><dt>Smite Evil (Pal 12)</dt><dd>+12</dd></div>
                          <div class="pf1-next-modifier-line"><dt>Enhancement</dt><dd>+2</dd></div>
                          <div class="pf1-next-modifier-line"><dt>Holy (vs Evil)</dt><dd>+2d6</dd></div>
                        </dl>
                      </div>
                    </div>
                    <div class="pf1-next-drawer-traits">
                      <span class="pf1-next-trait-tag">Slashing</span>
                      <span class="pf1-next-trait-tag">Magic</span>
                      <span class="pf1-next-trait-tag">Cold Iron</span>
                      <span class="pf1-next-trait-tag">Good</span>
                      <span class="pf1-next-trait-tag">Bypasses DR (Smite)</span>
                    </div>
                  </div>
                </li>

                <li class="pf1-next-strike-row">
                  <div class="pf1-next-strike-main">
                    <div class="pf1-next-strike-identity">
                      <span class="pf1n-weapon-svg" aria-hidden="true">${SVG_BOW}</span>
                      <button type="button" class="pf1-next-strike-name" aria-expanded="false">
                        <span class="pf1-next-strike-label">+1 Adaptive Composite Longbow</span>
                      </button>
                    </div>
                    <div class="pf1-next-strike-actions">
                      <div class="pf1-next-strike-chips" role="group">
                        <button type="button" class="pf1-next-chip pf1-next-chip--primary"><span class="pf1-next-chip-bonus">+15</span></button>
                        <button type="button" class="pf1-next-chip pf1-next-chip--haste"><span class="pf1-next-chip-bonus">+15</span><span class="pf1-next-chip-suffix">H</span></button>
                        <button type="button" class="pf1-next-chip pf1-next-chip--iterative"><span class="pf1-next-chip-bonus">+10</span></button>
                        <button type="button" class="pf1-next-chip pf1-next-chip--iterative"><span class="pf1-next-chip-bonus">+5</span></button>
                        <button type="button" class="pf1-next-chip pf1-next-chip--full">Full</button>
                      </div>
                      <button type="button" class="pf1-next-damage-btn">1d8+7 P</button>
                    </div>
                    <div class="pf1-next-strike-controls">
                      <button type="button" class="pf1-next-ammo-btn">18 / 20</button>
                      <button type="button" class="pf1-next-inspect-toggle" aria-expanded="false" aria-label="Inspect">
                        <span class="pf1-next-chevron" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>
                </li>
              </ol>

              <div class="pf1-next-maneuvers" role="group" aria-label="Combat Maneuvers">
                <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Trip</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Disarm</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Bull Rush</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Sunder</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Grapple</span><span class="pf1-next-maneuver-bonus">+18</span></button>
              </div>
            </section>
          </div>
        </section>
      </div>
    </div>
  </section>

  <div>
    <p class="pf1n-col-label">Click-to-Inspect Popover (Opened on AC Click)</p>
    <section class="pf1-next-modifier-popover" role="dialog" aria-label="Armor Class Modifier Breakdown">
      <header class="pf1-next-popover-header">
        <h4 class="pf1-next-popover-title">Armor Class</h4>
        <span class="pf1-next-popover-total">31</span>
        <button type="button" class="pf1-next-popover-close" aria-label="Close">×</button>
      </header>
      <div class="pf1-next-popover-body">
        <div class="pf1-next-mod-row is-base">
          <span class="pf1-next-mod-label">Base</span>
          <span class="pf1-next-mod-type"></span>
          <span class="pf1-next-mod-value">10</span>
        </div>
        <div class="pf1-next-mod-section">
          <div class="pf1-next-mod-row is-bonus"><span class="pf1-next-mod-label">Mithral Full Plate +2</span><span class="pf1-next-mod-type">Armor</span><span class="pf1-next-mod-value">+9</span></div>
          <div class="pf1-next-mod-row is-bonus"><span class="pf1-next-mod-label">Armor Enhancement</span><span class="pf1-next-mod-type">Armor Enh.</span><span class="pf1-next-mod-value">+2</span></div>
          <div class="pf1-next-mod-row is-bonus"><span class="pf1-next-mod-label">Smite Evil (Cha)</span><span class="pf1-next-mod-type">Deflection</span><span class="pf1-next-mod-value">+5</span></div>
          <div class="pf1-next-mod-row is-bonus"><span class="pf1-next-mod-label">Barkskin</span><span class="pf1-next-mod-type">Natural Armor Enh.</span><span class="pf1-next-mod-value">+3</span></div>
          <div class="pf1-next-mod-row is-bonus"><span class="pf1-next-mod-label">Dexterity</span><span class="pf1-next-mod-type">Untyped</span><span class="pf1-next-mod-value">+1</span></div>
          <div class="pf1-next-mod-row is-bonus"><span class="pf1-next-mod-label">Haste</span><span class="pf1-next-mod-type">Dodge</span><span class="pf1-next-mod-value">+1</span></div>
        </div>
        <div class="pf1-next-mod-section is-suppressed-group">
          <h5 class="pf1-next-mod-heading">Not Applied</h5>
          <div class="pf1-next-mod-row is-muted is-shadowed">
            <span class="pf1-next-mod-label">Amulet of Natural Armor +2</span>
            <span class="pf1-next-mod-type">Natural Armor Enh.</span>
            <span class="pf1-next-mod-value">+2</span>
            <span class="pf1-next-mod-reason">Replaced by Barkskin (+3 Natural Armor Enh.).</span>
          </div>
          <div class="pf1-next-mod-row is-muted is-shadowed">
            <span class="pf1-next-mod-label">Ring of Protection +2</span>
            <span class="pf1-next-mod-type">Deflection</span>
            <span class="pf1-next-mod-value">+2</span>
            <span class="pf1-next-mod-reason">Replaced by Smite Evil (+5 Deflection).</span>
          </div>
        </div>
      </div>
    </section>
  </div>
</div>
`;

const SCREEN_CHAT_CARDS = `
<div class="pf1n-grid-even">
  <div class="pf1n-chat-column">
    <p class="pf1n-col-label">Target-Aware Attack Card (Default Collapsed)</p>
    <article class="pf1-next-card" data-privacy-mode="false">
      <header class="pf1-next-card__header">
        <div class="pf1n-weapon-svg" aria-hidden="true">${SVG_SWORD}</div>
        <div class="pf1-next-card__title-group">
          <h3 class="pf1-next-card__title">+2 Holy Cold Iron Greatsword</h3>
          <p class="pf1-next-card__subtitle">
            <span>Seelah</span><span class="pf1-next-card__sep">→</span><span class="pf1-next-card__target">Glabrezu Demon</span>
          </p>
        </div>
      </header>
      <section class="pf1-next-card__outcomes">
        <div class="pf1-next-card__row">
          <div class="pf1-next-card__row-main">
            <span class="pf1-next-card__attack-label">Attack 1 (+22)</span>
            <span class="pf1-next-card__badge pf1-next-card__badge--critical-hit">Critical Hit</span>
          </div>
          <div class="pf1-next-card__damage-row">
            <span class="pf1-next-card__damage-headline">94 slashing + 9 good</span>
            <div class="pf1-next-card__actions">
              <button type="button" class="pf1-next-card__btn pf1-next-card__btn--apply">Apply</button>
              <button type="button" class="pf1-next-card__btn pf1-next-card__btn--subtle">½</button>
            </div>
          </div>
        </div>
        <div class="pf1-next-card__row">
          <div class="pf1-next-card__row-main">
            <span class="pf1-next-card__attack-label">Haste (+22)</span>
            <span class="pf1-next-card__badge pf1-next-card__badge--mirror-image-popped">Mirror Image Popped</span>
          </div>
        </div>
        <div class="pf1-next-card__row">
          <div class="pf1-next-card__row-main">
            <span class="pf1-next-card__attack-label">Attack 2 (+17)</span>
            <span class="pf1-next-card__badge pf1-next-card__badge--hit">Hit</span>
          </div>
          <div class="pf1-next-card__damage-row">
            <span class="pf1-next-card__damage-headline">45 slashing + 7 good</span>
            <div class="pf1-next-card__actions">
              <button type="button" class="pf1-next-card__btn pf1-next-card__btn--apply">Apply</button>
              <button type="button" class="pf1-next-card__btn pf1-next-card__btn--subtle">½</button>
            </div>
          </div>
        </div>
        <div class="pf1-next-card__row">
          <div class="pf1-next-card__row-main">
            <span class="pf1-next-card__attack-label">Attack 3 (+12)</span>
            <span class="pf1-next-card__badge pf1-next-card__badge--miss">Miss</span>
          </div>
        </div>
      </section>
      <details class="pf1-next-card__details" open>
        <summary class="pf1-next-card__summary">
          <span class="pf1-next-card__chevron" aria-hidden="true"></span>
          <span>Details</span>
        </summary>
        <div class="pf1-next-card__details-body">
          <div class="pf1-next-card__audit-group">
            <h4 class="pf1-next-card__audit-heading">Target Defenses</h4>
            <ul class="pf1-next-card__audit-list">
              <li>DR 10/good bypassed by Holy &amp; Smite Evil</li>
              <li>Holy 2d6 not multiplied on critical hit (RAW)</li>
              <li>Mirror Image: 3 → 2 images remaining</li>
            </ul>
          </div>
        </div>
      </details>
    </article>
  </div>

  <div class="pf1n-chat-column">
    <p class="pf1n-col-label">Target-Aware AoE Spell Card (SR + Evasion + Vulnerability)</p>
    <div class="pf1-next-card pf1-next-spell-card">
      <header class="card-header">
        <div class="pf1n-weapon-svg" aria-hidden="true">${SVG_FLAME}</div>
        <div class="spell-heading">
          <h3 class="spell-name">Empowered Fireball</h3>
          <span class="spell-meta">Nenio · L3 Evocation (Fire) · 20-ft Spread</span>
        </div>
      </header>
      <div class="card-actions">
        <button type="button" class="pf1-next-action-btn">Reflex DC 21</button>
        <button type="button" class="pf1-next-action-btn">Apply All</button>
      </div>
      <ul class="target-results">
        <li class="target-row status-failed">
          <span class="target-name">Frost Giant Jarl</span>
          <span class="target-outcome">Failed · 76 fire (+50% Vuln)</span>
          <button type="button" class="target-apply-btn">Apply</button>
        </li>
        <li class="target-row status-evaded">
          <span class="target-name">Shadowdancer Scout</span>
          <span class="target-outcome">Saved · 0 fire (Evasion)</span>
        </li>
        <li class="target-row status-resisted">
          <span class="target-name">Drow Priestess</span>
          <span class="target-outcome">SR Resisted</span>
        </li>
        <li class="target-row status-saved">
          <span class="target-name">Babau Guard</span>
          <span class="target-outcome">Saved · 15 fire (ER 10)</span>
          <button type="button" class="target-apply-btn">Apply</button>
        </li>
      </ul>
      <details class="pf1-next-disclosure">
        <summary>Details</summary>
        <div class="disclosure-body">
          <div class="detail-group">
            <strong class="detail-target">Frost Giant Jarl</strong>
            <ul class="detail-lines">
              <li>Reflex 14 vs DC 21 (Fail) · 51 raw × 1.5 Fire Vulnerability = 76</li>
            </ul>
          </div>
        </div>
      </details>
    </div>
  </div>
</div>
`;

const SCREEN_NPC_COMPACT = `
<div style="width: 100%; max-width: 640px; margin: 0 auto;">
  <article class="pf1-next-npc-compact">
    <header class="pf1-npc-header">
      <div class="pf1-npc-identity">
        <div class="pf1n-portrait-mono" aria-hidden="true">RD</div>
        <div class="pf1-npc-title-block">
          <div class="pf1-npc-title-row">
            <h1 class="pf1-npc-name">Adult Red Dragon</h1>
            <span class="pf1-npc-cr">CR 14</span>
          </div>
          <p class="pf1-npc-subtitle">
            <span>CE Huge Dragon (Fire)</span>
            <span class="pf1-npc-sep">·</span>
            <span>38,400 XP</span>
          </p>
        </div>
      </div>
      <div class="pf1-npc-quick-checks">
        <button type="button" class="pf1-npc-check-btn"><span class="pf1-npc-check-label">Init</span><span class="pf1-npc-check-val">+4</span></button>
        <button type="button" class="pf1-npc-check-btn"><span class="pf1-npc-check-label">Perc</span><span class="pf1-npc-check-val">+23</span></button>
      </div>
    </header>

    <section class="pf1-npc-defense-bar">
      <div class="pf1-npc-defense-primary">
        <div class="pf1-npc-hp-box is-healthy">
          <div class="pf1-npc-hp-head">
            <span class="pf1-npc-stat-k">HP</span>
            <span class="pf1-npc-hp-nums"><strong>212</strong>/212</span>
          </div>
          <div class="pf1-npc-hp-track"><span class="pf1-npc-hp-fill" style="width: 100%;"></span></div>
        </div>
        <div class="pf1-npc-ac-group">
          <button type="button" class="pf1-npc-stat-cell"><span class="pf1-npc-stat-k">AC</span><span class="pf1-npc-stat-v">29</span></button>
          <button type="button" class="pf1-npc-stat-cell"><span class="pf1-npc-stat-k">Touch</span><span class="pf1-npc-stat-v">8</span></button>
          <button type="button" class="pf1-npc-stat-cell"><span class="pf1-npc-stat-k">FF</span><span class="pf1-npc-stat-v">29</span></button>
          <button type="button" class="pf1-npc-stat-cell"><span class="pf1-npc-stat-k">CMD</span><span class="pf1-npc-stat-v">39</span></button>
        </div>
        <div class="pf1-npc-saves-group">
          <button type="button" class="pf1-npc-save-btn"><span class="pf1-npc-stat-k">Fort</span><span class="pf1-npc-stat-v">+15</span></button>
          <button type="button" class="pf1-npc-save-btn"><span class="pf1-npc-stat-k">Ref</span><span class="pf1-npc-stat-v">+10</span></button>
          <button type="button" class="pf1-npc-save-btn"><span class="pf1-npc-stat-k">Will</span><span class="pf1-npc-stat-v">+15</span></button>
        </div>
      </div>
      <div class="pf1-npc-defense-pills">
        <span class="pf1-npc-pill pf1-npc-pill--dr"><span class="pf1-npc-pill-k">DR</span><span class="pf1-npc-pill-v">5/magic</span></span>
        <span class="pf1-npc-pill pf1-npc-pill--sr"><span class="pf1-npc-pill-k">SR</span><span class="pf1-npc-pill-v">25</span></span>
        <span class="pf1-npc-pill pf1-npc-pill--immune"><span class="pf1-npc-pill-k">Immune</span><span class="pf1-npc-pill-v">Fire, Paralysis, Sleep</span></span>
        <span class="pf1-npc-pill pf1-npc-pill--weak"><span class="pf1-npc-pill-k">Weak</span><span class="pf1-npc-pill-v">Cold (+50%)</span></span>
      </div>
    </section>

    <div class="pf1-npc-movement-strip">
      <span><strong>Speed</strong> 40 ft, fly 200 ft (poor)</span>
      <span class="pf1-npc-sep">·</span>
      <span>Reach 10 ft (15 ft bite)</span>
      <span class="pf1-npc-sep">·</span>
      <span><strong>Senses</strong> Blindsense 60 ft, Darkvision 120 ft</span>
    </div>

    <section class="pf1-npc-section pf1-npc-strikes">
      <div class="pf1-npc-strike-group">
        <h2 class="pf1-npc-section-heading">Melee</h2>
        <ol class="pf1-npc-strike-list">
          <li class="pf1-npc-strike-row">
            <span class="pf1-npc-strike-name">Bite <span class="pf1-npc-strike-meta">(15 ft)</span></span>
            <div class="pf1-npc-strike-controls">
              <div class="pf1-npc-chip-group"><button type="button" class="pf1-npc-chip">+25</button></div>
              <button type="button" class="pf1-npc-dmg-btn">2d8+15 B/P/S</button>
            </div>
          </li>
          <li class="pf1-npc-strike-row">
            <span class="pf1-npc-strike-name">2 Claws <span class="pf1-npc-strike-meta">(10 ft)</span></span>
            <div class="pf1-npc-strike-controls">
              <div class="pf1-npc-chip-group"><button type="button" class="pf1-npc-chip">+25</button><button type="button" class="pf1-npc-chip pf1-npc-chip--full">Full</button></div>
              <button type="button" class="pf1-npc-dmg-btn">2d6+10 S</button>
            </div>
          </li>
          <li class="pf1-npc-strike-row">
            <span class="pf1-npc-strike-name">2 Wings / Tail Slap</span>
            <div class="pf1-npc-strike-controls">
              <div class="pf1-npc-chip-group"><button type="button" class="pf1-npc-chip">+20</button></div>
              <button type="button" class="pf1-npc-dmg-btn">1d8+5 / 2d6+15 B</button>
            </div>
          </li>
        </ol>
      </div>
    </section>

    <section class="pf1-npc-section pf1-npc-spells">
      <div class="pf1-npc-section-head">
        <h2 class="pf1-npc-section-heading">Spells &amp; SLAs</h2>
        <span class="pf1-npc-section-meta">Sorcerer CL 7 · Conc +11</span>
      </div>
      <div class="pf1-npc-spell-tier">
        <span class="pf1-npc-tier-label">3rd</span>
        <div class="pf1-npc-spell-chips">
          <button type="button" class="pf1-npc-spell-chip"><span class="pf1-npc-spell-name">Dispel Magic</span><span class="pf1-npc-spell-uses">4/5</span></button>
          <button type="button" class="pf1-npc-spell-chip"><span class="pf1-npc-spell-name">Haste</span><span class="pf1-npc-spell-uses">4/5</span></button>
        </div>
      </div>
      <div class="pf1-npc-spell-tier">
        <span class="pf1-npc-tier-label">2nd</span>
        <div class="pf1-npc-spell-chips">
          <button type="button" class="pf1-npc-spell-chip"><span class="pf1-npc-spell-name">Resist Energy</span><span class="pf1-npc-spell-uses">7/7</span></button>
          <button type="button" class="pf1-npc-spell-chip"><span class="pf1-npc-spell-name">See Invisibility</span><span class="pf1-npc-spell-uses">7/7</span></button>
        </div>
      </div>
    </section>

    <details class="pf1-npc-disclosure">
      <summary class="pf1-npc-disclosure-summary">Special Abilities &amp; Universal Monster Rules</summary>
      <ul class="pf1-npc-ability-list">
        <li class="pf1-npc-ability-item">
          <div class="pf1-npc-ability-head">
            <span class="pf1-npc-ability-name">Breath Weapon <span class="pf1-npc-ability-tag">(Su)</span></span>
            <div class="pf1-npc-ability-actions">
              <span class="pf1-npc-ability-meta">50-ft Cone · Ref DC 23 · 12d10 Fire</span>
              <button type="button" class="pf1-npc-ability-btn">Use</button>
            </div>
          </div>
        </li>
      </ul>
    </details>
  </article>
</div>
`;

const SCREEN_GM_COCKPIT = `
<div class="pf1n-grid-even">
  <section class="pf1-next-party-monitor" data-active-tab="party">
    <header class="pf1-pm-header">
      <nav class="pf1-pm-tabs" role="tablist">
        <button type="button" class="pf1-pm-tab is-active" aria-selected="true">Party</button>
        <button type="button" class="pf1-pm-tab" aria-selected="false">Encounter Balance</button>
      </nav>
      <div class="pf1-pm-roll-bar">
        <span class="pf1-pm-roll-caption">Secret Roll</span>
        <button type="button" class="pf1-pm-roll-btn">Perception</button>
        <button type="button" class="pf1-pm-roll-btn">Sense Motive</button>
        <button type="button" class="pf1-pm-roll-btn">Will</button>
      </div>
    </header>
    <div class="pf1-pm-table-wrap">
      <table class="pf1-pm-table">
        <thead>
          <tr>
            <th>Character</th>
            <th>HP</th>
            <th>AC / T / FF</th>
            <th>Fort / Ref / Will</th>
            <th>Perc / SM</th>
          </tr>
        </thead>
        <tbody>
          <tr class="pf1-pm-row is-healthy">
            <td class="pf1-pm-cell-name">
              <div class="pf1-pm-pc-main"><button type="button" class="pf1-pm-pc-name">Seelah</button><span class="pf1-pm-pc-level">L12</span></div>
            </td>
            <td class="pf1-pm-cell-hp">
              <div class="pf1-pm-hp-nums"><strong>124</strong>/136</div>
              <div class="pf1-pm-hp-track"><span class="pf1-pm-hp-fill" style="width: 91%;"></span></div>
            </td>
            <td class="pf1-pm-cell-num"><span class="pf1-pm-primary-num">31</span> <span class="pf1-pm-sub-num">/ 16 / 29</span></td>
            <td class="pf1-pm-cell-num">+19 / +12 / +17</td>
            <td class="pf1-pm-cell-num">+14 / +16</td>
          </tr>
          <tr class="pf1-pm-row is-wounded">
            <td class="pf1-pm-cell-name">
              <div class="pf1-pm-pc-main"><button type="button" class="pf1-pm-pc-name">Valeros</button><span class="pf1-pm-pc-level">L12</span></div>
              <div class="pf1-pm-conditions"><span class="pf1-pm-cond-chip">Shaken</span></div>
            </td>
            <td class="pf1-pm-cell-hp">
              <div class="pf1-pm-hp-nums"><strong>68</strong>/130</div>
              <div class="pf1-pm-hp-track"><span class="pf1-pm-hp-fill" style="width: 52%;"></span></div>
            </td>
            <td class="pf1-pm-cell-num"><span class="pf1-pm-primary-num">34</span> <span class="pf1-pm-sub-num">/ 14 / 31</span></td>
            <td class="pf1-pm-cell-num">+15 / +11 / +4</td>
            <td class="pf1-pm-cell-num">+11 / +4</td>
          </tr>
          <tr class="pf1-pm-row is-healthy">
            <td class="pf1-pm-cell-name">
              <div class="pf1-pm-pc-main"><button type="button" class="pf1-pm-pc-name">Nenio</button><span class="pf1-pm-pc-level">L12</span></div>
            </td>
            <td class="pf1-pm-cell-hp">
              <div class="pf1-pm-hp-nums"><strong>84</strong>/84</div>
              <div class="pf1-pm-hp-track"><span class="pf1-pm-hp-fill" style="width: 100%;"></span></div>
            </td>
            <td class="pf1-pm-cell-num"><span class="pf1-pm-primary-num">24</span> <span class="pf1-pm-sub-num">/ 17 / 20</span></td>
            <td class="pf1-pm-cell-num">+10 / +12 / +16</td>
            <td class="pf1-pm-cell-num">+19 / +14</td>
          </tr>
          <tr class="pf1-pm-row is-healthy">
            <td class="pf1-pm-cell-name">
              <div class="pf1-pm-pc-main"><button type="button" class="pf1-pm-pc-name">Kyra</button><span class="pf1-pm-pc-level">L12</span></div>
            </td>
            <td class="pf1-pm-cell-hp">
              <div class="pf1-pm-hp-nums"><strong>108</strong>/108</div>
              <div class="pf1-pm-hp-track"><span class="pf1-pm-hp-fill" style="width: 100%;"></span></div>
            </td>
            <td class="pf1-pm-cell-num"><span class="pf1-pm-primary-num">27</span> <span class="pf1-pm-sub-num">/ 14 / 26</span></td>
            <td class="pf1-pm-cell-num">+14 / +9 / +18</td>
            <td class="pf1-pm-cell-num">+18 / +17</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <section class="pf1-next-party-monitor" data-active-tab="tuner">
    <header class="pf1-pm-header">
      <nav class="pf1-pm-tabs" role="tablist">
        <button type="button" class="pf1-pm-tab" aria-selected="false">Party</button>
        <button type="button" class="pf1-pm-tab is-active" aria-selected="true">Encounter Balance</button>
      </nav>
    </header>
    <section class="pf1-pm-tuner">
      <header class="pf1-pm-tuner-head">
        <div class="pf1-pm-tuner-title-group">
          <h2 class="pf1-pm-tuner-title">Obsidian Sanctum Ambush</h2>
          <p class="pf1-pm-tuner-subtitle">CR 14 vs APL 12 · 1 Adult Red Dragon, 2 Babau Guards</p>
        </div>
        <span class="pf1-pm-verdict pf1-pm-verdict--lethal">Lethal (TPK Risk)</span>
      </header>
      <div class="pf1-pm-kpi-grid">
        <div class="pf1-pm-kpi"><span class="pf1-pm-kpi-label">Win Prob</span><span class="pf1-pm-kpi-value">64%</span></div>
        <div class="pf1-pm-kpi"><span class="pf1-pm-kpi-label">TPK Risk</span><span class="pf1-pm-kpi-value">36%</span></div>
        <div class="pf1-pm-kpi"><span class="pf1-pm-kpi-label">PC Down</span><span class="pf1-pm-kpi-value">78%</span></div>
        <div class="pf1-pm-kpi"><span class="pf1-pm-kpi-label">Est. Rounds</span><span class="pf1-pm-kpi-value">4.6</span></div>
        <div class="pf1-pm-kpi"><span class="pf1-pm-kpi-label">Spotlight Gini</span><span class="pf1-pm-kpi-value">0.18</span></div>
      </div>
      <div class="pf1-pm-tuner-block">
        <h3 class="pf1-pm-block-heading">Party Weak-Save Risks</h3>
        <ul class="pf1-pm-risk-list">
          <li class="pf1-pm-risk-item is-HIGH"><span class="pf1-pm-risk-msg">Valeros Will +4 vs Frightful Presence DC 21 — 80% fail rate</span></li>
        </ul>
      </div>
      <div class="pf1-pm-tuner-block">
        <h3 class="pf1-pm-block-heading">Minimal Monster Tweaks</h3>
        <ul class="pf1-pm-tweak-list">
          <li class="pf1-pm-tweak-card is-target-hit">
            <div class="pf1-pm-tweak-info">
              <div class="pf1-pm-tweak-label">Lower Fear DC 21 → 18 &amp; Drop 1 Babau</div>
              <p class="pf1-pm-tweak-desc">Keeps dragon lethal while preventing round-1 rout on low-Will fighter.</p>
              <div class="pf1-pm-tweak-proj">Win 87% · TPK 13% · 4.1 rd</div>
            </div>
            <button type="button" class="pf1-pm-tweak-btn">Apply</button>
          </li>
        </ul>
      </div>
    </section>
  </section>
</div>
`;

const SCREEN_METAMAGIC_INSPECTOR = `
<div class="pf1n-grid-even">
  <section class="pf1-next-metamagic-drawer" role="dialog" aria-label="Metamagic — Fireball">
    <header class="pf1-next-drawer-header">
      <div class="pf1-next-drawer-heading-group">
        <h3 class="pf1-next-drawer-title">Fireball</h3>
        <p class="pf1-next-drawer-subtitle"><span>Base 3rd Level</span><span class="pf1-next-drawer-sep">·</span><span>Evocation (Fire)</span></p>
      </div>
      <button type="button" class="pf1-next-drawer-close" aria-label="Close">×</button>
    </header>
    <div class="pf1-next-mm-summary">
      <div class="pf1-next-mm-stat">
        <span class="pf1-next-mm-stat-label">Spell Slot</span>
        <span class="pf1-next-mm-stat-value">4th <span class="pf1-next-mm-delta">(+1 net)</span></span>
      </div>
      <div class="pf1-next-mm-stat">
        <span class="pf1-next-mm-stat-label">Save DC Level</span>
        <span class="pf1-next-mm-stat-value">3</span>
      </div>
      <div class="pf1-next-mm-stat">
        <span class="pf1-next-mm-stat-label">Casting Time</span>
        <span class="pf1-next-mm-stat-value">Standard</span>
      </div>
    </div>
    <div class="pf1-next-drawer-body">
      <section class="pf1-next-mm-section">
        <h4 class="pf1-next-section-label">Metamagic Feats</h4>
        <div class="pf1-next-mm-feat-list">
          <button type="button" class="pf1-next-mm-feat-row is-active" aria-pressed="true">
            <span class="pf1-next-mm-feat-main">
              <span class="pf1-next-mm-feat-name">Empower Spell</span>
              <span class="pf1-next-mm-feat-summary">Variable numeric effects ×1.5</span>
            </span>
            <span class="pf1-next-mm-feat-cost"><span class="pf1-next-mm-adjust">+2</span></span>
          </button>
          <button type="button" class="pf1-next-mm-feat-row" aria-pressed="false">
            <span class="pf1-next-mm-feat-main">
              <span class="pf1-next-mm-feat-name">Quicken Spell</span>
              <span class="pf1-next-mm-feat-summary">Cast as a swift action</span>
            </span>
            <span class="pf1-next-mm-feat-cost"><span class="pf1-next-mm-adjust">+4</span></span>
          </button>
          <button type="button" class="pf1-next-mm-feat-row" aria-pressed="false">
            <span class="pf1-next-mm-feat-main">
              <span class="pf1-next-mm-feat-name">Selective Spell</span>
              <span class="pf1-next-mm-feat-summary">Exclude allies from AoE</span>
            </span>
            <span class="pf1-next-mm-feat-cost"><span class="pf1-next-mm-tag">Rod</span></span>
          </button>
        </div>
      </section>
      <section class="pf1-next-mm-section">
        <h4 class="pf1-next-section-label">Cost Reducers</h4>
        <ul class="pf1-next-mm-reducer-list">
          <li class="pf1-next-mm-reducer-row is-active">
            <span class="pf1-next-mm-reducer-name">Magical Lineage (Fireball)</span>
            <span class="pf1-next-mm-reducer-detail">-1 slot (floor 3rd)</span>
          </li>
        </ul>
      </section>
      <section class="pf1-next-mm-section">
        <h4 class="pf1-next-section-label">Metamagic Rods &amp; Recall</h4>
        <ul class="pf1-next-mm-item-list">
          <li class="pf1-next-mm-item-row is-active">
            <div class="pf1-next-mm-item-info">
              <span class="pf1-next-mm-item-name">Lesser Rod of Selective Spell</span>
              <span class="pf1-next-mm-item-meta">Up to 3rd · 2/3 daily</span>
            </div>
            <div class="pf1-next-mm-item-actions"><button type="button" class="pf1-next-btn pf1-next-btn--active">Active</button></div>
          </li>
          <li class="pf1-next-mm-item-row">
            <div class="pf1-next-mm-item-info">
              <span class="pf1-next-mm-item-name">Pearl of Power (3rd)</span>
              <span class="pf1-next-mm-item-meta">3rd Level · 1/1 daily</span>
            </div>
            <button type="button" class="pf1-next-btn">Recall</button>
          </li>
        </ul>
      </section>
    </div>
    <footer class="pf1-next-drawer-footer">
      <button type="button" class="pf1-next-btn pf1-next-btn--subtle">Clear</button>
      <button type="button" class="pf1-next-btn pf1-next-btn--primary">Prepare (4th Slot)</button>
    </footer>
  </section>

  <section class="pf1-next-build-inspector" role="dialog" aria-label="Build Inspector — Valeros">
    <header class="pf1-next-drawer-header">
      <div class="pf1-next-drawer-heading-group">
        <h3 class="pf1-next-drawer-title">Valeros</h3>
        <p class="pf1-next-drawer-subtitle"><span>Level 12</span><span class="pf1-next-drawer-sep">·</span><span>Melee Martial</span><span class="pf1-next-drawer-sep">·</span><span>Defense Balance 48/100</span></p>
      </div>
      <button type="button" class="pf1-next-drawer-close" aria-label="Close">×</button>
    </header>
    <div class="pf1-next-drawer-body">
      <section class="pf1-next-imbalance-panel" role="alert">
        <h4 class="pf1-next-imbalance-heading">NOT RECOMMENDED (Defense Imbalance)</h4>
        <ul class="pf1-next-imbalance-list">
          <li class="pf1-next-imbalance-item">
            <p class="pf1-next-imbalance-summary">AC 39 is already BLUE while Will +4 is RED (fails 75% of CR 12 Will DC 20).</p>
            <p class="pf1-next-imbalance-fix">Prioritize Iron Will, Cloak of Resistance +4, or Clear Spindle Ioun Stone before more AC.</p>
          </li>
        </ul>
      </section>
      <section class="pf1-next-inspector-section">
        <h4 class="pf1-next-section-label">Role-Aware Benchmarks (CR 12)</h4>
        <table class="pf1-next-bench-table">
          <thead>
            <tr><th>Stat</th><th class="is-num">Value</th><th>Band</th><th class="is-num">O / G / B</th><th>Context</th></tr>
          </thead>
          <tbody>
            <tr class="pf1-next-bench-row is-blue">
              <th scope="row" class="pf1-next-bench-stat"><span class="pf1-next-bench-name">Armor Class</span></th>
              <td class="is-num pf1-next-bench-val">39</td>
              <td><span class="pf1-next-grade-dot is-blue"></span><span class="pf1-next-grade-label">Blue</span></td>
              <td class="is-num pf1-next-bench-targets">27 / 31 / 35</td>
              <td class="pf1-next-bench-context">95% evade avg CR 12</td>
            </tr>
            <tr class="pf1-next-bench-row is-green">
              <th scope="row" class="pf1-next-bench-stat"><span class="pf1-next-bench-name">Fortitude</span></th>
              <td class="is-num pf1-next-bench-val">+15</td>
              <td><span class="pf1-next-grade-dot is-green"></span><span class="pf1-next-grade-label">Green</span></td>
              <td class="is-num pf1-next-bench-targets">10 / 14 / 18</td>
              <td class="pf1-next-bench-context">80% pass CR 12 DC 20</td>
            </tr>
            <tr class="pf1-next-bench-row is-red">
              <th scope="row" class="pf1-next-bench-stat"><span class="pf1-next-bench-name">Will</span></th>
              <td class="is-num pf1-next-bench-val">+4</td>
              <td><span class="pf1-next-grade-dot is-red"></span><span class="pf1-next-grade-label">Red</span></td>
              <td class="is-num pf1-next-bench-targets">10 / 14 / 18</td>
              <td class="pf1-next-bench-context">25% pass CR 12 DC 20</td>
            </tr>
            <tr class="pf1-next-bench-row is-green">
              <th scope="row" class="pf1-next-bench-stat"><span class="pf1-next-bench-name">Attack Bonus</span></th>
              <td class="is-num pf1-next-bench-val">+23</td>
              <td><span class="pf1-next-grade-dot is-green"></span><span class="pf1-next-grade-label">Green</span></td>
              <td class="is-num pf1-next-bench-targets">17 / 21 / 25</td>
              <td class="pf1-next-bench-context">85% hit CR 12 AC 27</td>
            </tr>
          </tbody>
        </table>
        <p class="pf1-next-exempt-note">Exempt for Melee Martial: Spell Save DC.</p>
      </section>
    </div>
    <footer class="pf1-next-inspector-footer">
      <p class="pf1-next-provenance">Calibrated against 3,658 printed Bestiary creatures · original_book_verified: false</p>
    </footer>
  </section>
</div>
`;

const SCREEN_CREATIVE_MAGIC = `
<div class="pf1n-grid-even">
  <div>
    <p class="pf1n-col-label">GM-Only Disbelief Tracker (Click Placed Figment)</p>
    <section class="pf1-next-disbelief-tracker" role="dialog" aria-label="Major Image Disbelief Tracker">
      <header class="pf1-next-dt-header">
        <div class="pf1-next-dt-heading">
          <h4 class="pf1-next-dt-title">Major Image — Iron Wall</h4>
          <div class="pf1-next-dt-meta">
            <span class="pf1-next-dt-tag">Figment</span>
            <span class="pf1-next-dt-dc">Will DC 24</span>
            <span class="pf1-next-dt-tag is-fleeting">Fleeting</span>
            <span class="pf1-next-dt-tag is-warded">Mind Blank</span>
          </div>
        </div>
        <button type="button" class="pf1-next-dt-close" aria-label="Close">×</button>
      </header>
      <div class="pf1-next-dt-status">Concentrating (Swift · Effortless Trickery) · +6r Linger</div>
      <div class="pf1-next-dt-body">
        <ul class="pf1-next-dt-list">
          <li class="pf1-next-dt-row is-selected">
            <div class="pf1-next-dt-row-head">
              <span class="pf1-next-dt-name">Frost Giant Captain</span>
              <button type="button" class="pf1-next-dt-roll-btn">Roll Will</button>
            </div>
            <div class="pf1-next-dt-chips">
              <button type="button" class="pf1-next-dt-chip is-unseen">Unseen</button>
              <button type="button" class="pf1-next-dt-chip is-believes is-active">Believes</button>
              <button type="button" class="pf1-next-dt-chip is-interacted">Interacted</button>
              <button type="button" class="pf1-next-dt-chip is-disbelieved">Disbelieved</button>
            </div>
          </li>
          <li class="pf1-next-dt-row is-ghosted">
            <div class="pf1-next-dt-row-head">
              <span class="pf1-next-dt-name">Enemy Archmage (True Seeing)</span>
              <button type="button" class="pf1-next-dt-roll-btn">Roll Will</button>
            </div>
            <div class="pf1-next-dt-chips">
              <button type="button" class="pf1-next-dt-chip is-unseen">Unseen</button>
              <button type="button" class="pf1-next-dt-chip is-believes">Believes</button>
              <button type="button" class="pf1-next-dt-chip is-interacted">Interacted</button>
              <button type="button" class="pf1-next-dt-chip is-disbelieved is-active">Disbelieved</button>
            </div>
            <div class="pf1-next-dt-note">Rendered at 30% ghosted opacity for this observer only.</div>
          </li>
        </ul>
      </div>
      <footer class="pf1-next-dt-footer">
        <button type="button" class="pf1-next-dt-batch-btn">Roll Disbelief for Selected</button>
      </footer>
    </section>
  </div>

  <div>
    <p class="pf1n-col-label">Caster Active-Spell HUD (Shown Only When Active)</p>
    <div class="pf1-next-creative-hud" role="group" aria-label="Active Illusion and Contingency Controls">
      <button type="button" class="pf1-next-cm-pill is-swift" aria-pressed="true">
        <span>Maintain [Swift]</span>
        <span class="pf1-next-cm-pill-sub">Major Image — Iron Wall</span>
      </button>
      <button type="button" class="pf1-next-cm-pill is-lightning">
        <span>Shadow Gambit</span>
        <span class="pf1-next-cm-pill-sub">Major Image (3d6)</span>
      </button>
      <button type="button" class="pf1-next-cm-pill is-crimson">
        <span>Dismiss (Swift)</span>
        <span class="pf1-next-cm-pill-sub">Fleeting</span>
      </button>
      <button type="button" class="pf1-next-cm-pill is-contingency">
        <span>Fire Contingency</span>
        <span class="pf1-next-cm-pill-sub">Dimension Door · &lt;25 HP</span>
      </button>
      <button type="button" class="pf1-next-cm-pill is-conceal is-active" aria-pressed="true">
        <span>Conceal Spell</span>
      </button>
    </div>
  </div>
</div>
`;

const SCREEN_BUILDER_ARCHETYPES = `
<section class="pf1-next-character-builder" role="dialog" aria-label="Character Builder — Lini of the Deep" data-step="class-archetypes" data-ruleset="paizo_1pp">
  <header class="pf1b-header">
    <div class="pf1b-heading">
      <h2 class="pf1b-title">Lini of the Deep</h2>
      <p class="pf1b-subtitle">
        <span>Gnome</span><span class="pf1b-sep">·</span><span>Druid (Cave Druid) 5</span><span class="pf1b-sep">·</span><span>Level 5</span><span class="pf1b-sep">·</span><span>NG</span>
      </p>
    </div>
    <div class="pf1b-header-controls">
      <div class="pf1b-segmented" role="group" aria-label="Ruleset Variant">
        <button type="button" class="pf1b-seg-btn is-active" aria-pressed="true">Paizo 1PP</button>
        <button type="button" class="pf1b-seg-btn" aria-pressed="false">EitR 2021</button>
      </div>
      <button type="button" class="pf1b-close-btn" aria-label="Close">×</button>
    </div>
  </header>

  <nav class="pf1b-step-rail" aria-label="Character Creation Steps">
    <ol class="pf1b-step-list">
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn is-completed"><span class="pf1b-step-num">1</span><span class="pf1b-step-label">Identity &amp; Race</span></button></li>
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn is-active" aria-current="step"><span class="pf1b-step-num">2</span><span class="pf1b-step-label">Class &amp; Archetypes</span></button></li>
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn"><span class="pf1b-step-num">3</span><span class="pf1b-step-label">Abilities &amp; Skills</span></button></li>
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn"><span class="pf1b-step-num">4</span><span class="pf1b-step-label">Feats &amp; Choices</span></button></li>
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn"><span class="pf1b-step-num">5</span><span class="pf1b-step-label">Spells &amp; Summary</span></button></li>
    </ol>
  </nav>

  <main class="pf1b-stage">
    <section class="pf1b-panel" data-section="class-archetypes">
      <div class="pf1b-split-layout">
        <div class="pf1b-col">
          <div class="pf1b-class-header">
            <h3 class="pf1b-section-heading">Class &amp; Level</h3>
            <div class="pf1b-stepper">
              <button type="button" class="pf1b-step-adj" aria-label="Decrease level">−</button>
              <span class="pf1b-stepper-val">Lv 5</span>
              <button type="button" class="pf1b-step-adj" aria-label="Increase level">+</button>
            </div>
          </div>

          <div class="pf1b-class-grid">
            <button type="button" class="pf1b-class-chip"><span class="pf1b-class-chip-name">Fighter</span><span class="pf1b-class-chip-hd">d10</span></button>
            <button type="button" class="pf1b-class-chip"><span class="pf1b-class-chip-name">Paladin</span><span class="pf1b-class-chip-hd">d10</span></button>
            <button type="button" class="pf1b-class-chip is-active" aria-pressed="true"><span class="pf1b-class-chip-name">Druid</span><span class="pf1b-class-chip-hd">d8</span></button>
            <button type="button" class="pf1b-class-chip"><span class="pf1b-class-chip-name">Wizard</span><span class="pf1b-class-chip-hd">d6</span></button>
            <button type="button" class="pf1b-class-chip"><span class="pf1b-class-chip-name">Alchemist</span><span class="pf1b-class-chip-hd">d8</span></button>
            <button type="button" class="pf1b-class-chip"><span class="pf1b-class-chip-name">Inquisitor</span><span class="pf1b-class-chip-hd">d8</span></button>
          </div>

          <div class="pf1b-archetype-picker">
            <h3 class="pf1b-section-heading">Druid Archetypes</h3>
            <ul class="pf1b-arch-list" role="list">
              <li class="pf1b-arch-item is-active">
                <div class="pf1b-arch-row">
                  <div class="pf1b-arch-main">
                    <span class="pf1b-arch-name">Cave Druid</span>
                    <span class="pf1b-arch-source">Advanced Player's Guide</span>
                  </div>
                  <button type="button" class="pf1b-btn pf1b-btn--active" aria-pressed="true">Remove</button>
                </div>
                <details class="pf1b-arch-details" open>
                  <summary class="pf1b-arch-details-summary">Feature changes</summary>
                  <div class="pf1b-arch-diff-meta">
                    <p><strong>Replaces:</strong> Nature Sense, Woodland Stride, Trackless Step</p>
                    <p><strong>Alters:</strong> Wild Shape (delayed from Lv 4 → Lv 6, adds Ooze shape)</p>
                    <p><strong>Adds:</strong> Cavesense, Tunnelrunner, Lightfoot</p>
                  </div>
                </details>
              </li>
              <li class="pf1b-arch-item is-conflict">
                <div class="pf1b-arch-row">
                  <div class="pf1b-arch-main">
                    <span class="pf1b-arch-name">Goliath Druid</span>
                    <span class="pf1b-arch-source">Giant Hunter's Handbook</span>
                  </div>
                  <button type="button" class="pf1b-btn" aria-pressed="false">Apply</button>
                </div>
                <p class="pf1b-arch-conflict-note">Conflicts with Cave Druid (both alter Wild Shape)</p>
              </li>
            </ul>
          </div>
        </div>

        <div class="pf1b-col pf1b-diff-panel">
          <div class="pf1b-diff-header">
            <h3 class="pf1b-section-heading">Progression Diff (Levels 1–6)</h3>
            <div class="pf1b-legend">
              <span class="pf1b-legend-item is-added">Added</span>
              <span class="pf1b-legend-item is-altered">Altered</span>
              <span class="pf1b-legend-item is-replaced">Replaced</span>
              <span class="pf1b-legend-item is-conflict">Conflict</span>
            </div>
          </div>

          <ol class="pf1b-timeline" role="list">
            <li class="pf1b-timeline-level is-unlocked">
              <span class="pf1b-level-badge">L1</span>
              <ul class="pf1b-diff-entries" role="list">
                <li class="pf1b-diff-row is-base"><div class="pf1b-diff-main"><span class="pf1b-diff-name">Nature Bond</span><span class="pf1b-diff-detail">Animal Companion or Caves Domain</span></div><span class="pf1b-diff-tag is-base">Base</span></li>
                <li class="pf1b-diff-row is-replaced"><div class="pf1b-diff-main"><span class="pf1b-diff-name">Nature Sense</span><span class="pf1b-diff-detail">Replaced by Cave Druid</span></div><span class="pf1b-diff-tag is-replaced">Replaced</span></li>
                <li class="pf1b-diff-row is-added"><div class="pf1b-diff-main"><span class="pf1b-diff-name">Cavesense</span><span class="pf1b-diff-detail">+2 Knowledge (dungeoneering) &amp; Survival underground</span></div><span class="pf1b-diff-tag is-added">Added</span></li>
              </ul>
            </li>
            <li class="pf1b-timeline-level is-unlocked">
              <span class="pf1b-level-badge">L2</span>
              <ul class="pf1b-diff-entries" role="list">
                <li class="pf1b-diff-row is-replaced"><div class="pf1b-diff-main"><span class="pf1b-diff-name">Woodland Stride</span></div><span class="pf1b-diff-tag is-replaced">Replaced</span></li>
                <li class="pf1b-diff-row is-added"><div class="pf1b-diff-main"><span class="pf1b-diff-name">Tunnelrunner</span><span class="pf1b-diff-detail">Move through rubble and steep slopes at full speed</span></div><span class="pf1b-diff-tag is-added">Added</span></li>
              </ul>
            </li>
            <li class="pf1b-timeline-level is-unlocked">
              <span class="pf1b-level-badge">L4</span>
              <ul class="pf1b-diff-entries" role="list">
                <li class="pf1b-diff-row is-replaced"><div class="pf1b-diff-main"><span class="pf1b-diff-name">Wild Shape (Base Lv 4)</span><span class="pf1b-diff-detail">Delayed to Lv 6 by Cave Druid — blocks Natural Spell at Lv 5</span></div><span class="pf1b-diff-tag is-replaced">Delayed</span></li>
                <li class="pf1b-diff-row is-added"><div class="pf1b-diff-main"><span class="pf1b-diff-name">Resist Subterranean Corruption</span></div><span class="pf1b-diff-tag is-added">Added</span></li>
              </ul>
            </li>
            <li class="pf1b-timeline-level">
              <span class="pf1b-level-badge">L6</span>
              <ul class="pf1b-diff-entries" role="list">
                <li class="pf1b-diff-row is-altered"><div class="pf1b-diff-main"><span class="pf1b-diff-name">Wild Shape (Cave Druid)</span><span class="pf1b-diff-detail">Unlocks at Lv 6 · includes Ooze forms at Lv 10</span></div><span class="pf1b-diff-tag is-altered">Altered</span></li>
              </ul>
            </li>
          </ol>
        </div>
      </div>
    </section>
  </main>

  <footer class="pf1b-footer">
    <p class="pf1b-provenance">Compiled from PF1e-Next Rule Index · original_book_verified: false</p>
    <div class="pf1b-footer-actions">
      <button type="button" class="pf1b-btn pf1b-btn--subtle">Back</button>
      <button type="button" class="pf1b-btn pf1b-btn--primary">Next</button>
    </div>
  </footer>
</section>
`;

const SCREEN_BUILDER_FEATS_ADVISOR = `
<section class="pf1-next-character-builder" role="dialog" aria-label="Character Builder — Valeros" data-step="feats-choices" data-ruleset="eitr_2021">
  <header class="pf1b-header">
    <div class="pf1b-heading">
      <h2 class="pf1b-title">Valeros</h2>
      <p class="pf1b-subtitle">
        <span>Human</span><span class="pf1b-sep">·</span><span>Fighter 12</span><span class="pf1b-sep">·</span><span>Level 12</span><span class="pf1b-sep">·</span><span>NG</span>
      </p>
    </div>
    <div class="pf1b-header-controls">
      <div class="pf1b-segmented" role="group" aria-label="Ruleset Variant">
        <button type="button" class="pf1b-seg-btn" aria-pressed="false">Paizo 1PP</button>
        <button type="button" class="pf1b-seg-btn is-active" aria-pressed="true">EitR 2021</button>
      </div>
      <button type="button" class="pf1b-close-btn" aria-label="Close">×</button>
    </div>
  </header>

  <nav class="pf1b-step-rail" aria-label="Character Creation Steps">
    <ol class="pf1b-step-list">
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn is-completed"><span class="pf1b-step-num">1</span><span class="pf1b-step-label">Identity &amp; Race</span></button></li>
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn is-completed"><span class="pf1b-step-num">2</span><span class="pf1b-step-label">Class &amp; Archetypes</span></button></li>
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn is-completed"><span class="pf1b-step-num">3</span><span class="pf1b-step-label">Abilities &amp; Skills</span></button></li>
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn is-active has-warning" aria-current="step"><span class="pf1b-step-num">4</span><span class="pf1b-step-label">Feats &amp; Choices</span></button></li>
      <li class="pf1b-step-item"><button type="button" class="pf1b-step-btn"><span class="pf1b-step-num">5</span><span class="pf1b-step-label">Spells &amp; Summary</span></button></li>
    </ol>
  </nav>

  <main class="pf1b-stage">
    <section class="pf1b-panel" data-section="feats-choices">
      <div class="pf1b-advisor-layout">
        <div class="pf1b-col pf1b-feat-browser">
          <div class="pf1b-class-header">
            <h3 class="pf1b-section-heading">Feats &amp; Choices</h3>
            <span class="pf1b-budget-pill">6 / 7 slots</span>
          </div>

          <section class="pf1b-choiceset-panel">
            <h4 class="pf1b-sub-heading">Required Feat Choices</h4>
            <ul class="pf1b-choiceset-list" role="list">
              <li class="pf1b-choiceset-row">
                <div class="pf1b-choiceset-info">
                  <label class="pf1b-choiceset-label" for="pf1b-choice-wf">Weapon Focus — Fighter Weapon Group</label>
                  <span class="pf1b-eitr-tag">EitR Fighter Weapon Group</span>
                </div>
                <select id="pf1b-choice-wf" class="pf1b-select">
                  <option value="heavy-blades" selected>Heavy Blades</option>
                  <option value="light-blades">Light Blades</option>
                  <option value="bows">Bows</option>
                </select>
              </li>
            </ul>
          </section>

          <div class="pf1b-browser-controls">
            <input type="search" class="pf1b-input pf1b-search" placeholder="Search 2,938 compiled feats…" aria-label="Search feats" />
            <div class="pf1b-pill-row">
              <button type="button" class="pf1b-pill is-active" aria-pressed="true">Available</button>
              <button type="button" class="pf1b-pill" aria-pressed="false">Recommended</button>
              <button type="button" class="pf1b-pill" aria-pressed="false">Unavailable</button>
            </div>
          </div>

          <ul class="pf1b-feat-list" role="list">
            <li class="pf1b-feat-row is-recommended is-promoted">
              <div class="pf1b-feat-main">
                <div class="pf1b-feat-title-row">
                  <span class="pf1b-feat-name">Iron Will</span>
                  <span class="pf1b-feat-status is-recommended">Recommended</span>
                </div>
                <p class="pf1b-feat-advisory is-fix">
                  <strong>Closes Defense Hole</strong> — Lifts Will from +4 (RED) toward CR 12 target (+14 Green).
                </p>
              </div>
              <div class="pf1b-feat-action"><button type="button" class="pf1b-btn">Pick</button></div>
            </li>

            <li class="pf1b-feat-row is-available is-downgraded">
              <div class="pf1b-feat-main">
                <div class="pf1b-feat-title-row">
                  <span class="pf1b-feat-name">Dodge</span>
                  <span class="pf1b-feat-status is-available">Available</span>
                </div>
                <p class="pf1b-feat-advisory is-imbalance" role="alert">
                  <strong>NOT RECOMMENDED (Defense Imbalance)</strong> — AC 39 is already BLUE while Will +4 is RED (fails 75% of CR 12 Will DC 20).
                </p>
              </div>
              <div class="pf1b-feat-action"><button type="button" class="pf1b-btn">Pick</button></div>
            </li>

            <li class="pf1b-feat-row is-eitr-removed">
              <div class="pf1b-feat-main">
                <div class="pf1b-feat-title-row">
                  <span class="pf1b-feat-name">Power Attack</span>
                  <span class="pf1b-feat-status is-eitr-removed">Free in EitR</span>
                </div>
                <p class="pf1b-feat-eitr">Replaced by universal Risky Strike combat option (unlocked at BAB +1).</p>
              </div>
              <div class="pf1b-feat-action"><button type="button" class="pf1b-btn" disabled>Pick</button></div>
            </li>

            <li class="pf1b-feat-row is-unavailable">
              <div class="pf1b-feat-main">
                <div class="pf1b-feat-title-row">
                  <span class="pf1b-feat-name">Natural Spell</span>
                  <span class="pf1b-feat-status is-unavailable">Locked</span>
                </div>
                <ul class="pf1b-prereq-list" role="list">
                  <li class="pf1b-prereq-missing">Missing: Wild Shape class feature</li>
                  <li class="pf1b-prereq-missing">Missing: Wisdom 13 (current: 10)</li>
                </ul>
              </div>
              <div class="pf1b-feat-action"><button type="button" class="pf1b-btn" disabled>Pick</button></div>
            </li>
          </ul>
        </div>

        <aside class="pf1b-advisor-rail" aria-label="Role-Aware Bench-Pressing Advisor">
          <div class="pf1b-advisor-header">
            <h3 class="pf1b-section-heading">Build Balance (Melee Martial)</h3>
            <span class="pf1b-balance-score">48/100</span>
          </div>

          <section class="pf1b-imbalance-card" role="alert">
            <h4 class="pf1b-imbalance-title">NOT RECOMMENDED (Defense Imbalance)</h4>
            <p class="pf1b-imbalance-reason">AC 39 is BLUE (+4 over CR 12 Blue) while Will +4 is RED (fails 75% vs DC 20).</p>
            <p class="pf1b-imbalance-fix">Take Iron Will or upgrade Cloak of Resistance before adding more AC.</p>
          </section>

          <ul class="pf1b-band-list" role="list">
            <li class="pf1b-band-row is-blue">
              <div class="pf1b-band-top">
                <span class="pf1b-band-name">Armor Class</span>
                <span class="pf1b-band-val">39</span>
                <span class="pf1b-band-grade is-blue"><span class="pf1b-grade-dot is-blue"></span>Blue</span>
              </div>
              <p class="pf1b-band-sub">95% evade avg CR 12 · O 27 / G 31 / B 35</p>
            </li>
            <li class="pf1b-band-row is-green">
              <div class="pf1b-band-top">
                <span class="pf1b-band-name">Fortitude</span>
                <span class="pf1b-band-val">+15</span>
                <span class="pf1b-band-grade is-green"><span class="pf1b-grade-dot is-green"></span>Green</span>
              </div>
              <p class="pf1b-band-sub">80% pass CR 12 DC 20 · O 10 / G 14 / B 18</p>
            </li>
            <li class="pf1b-band-row is-red">
              <div class="pf1b-band-top">
                <span class="pf1b-band-name">Will</span>
                <span class="pf1b-band-val">+4</span>
                <span class="pf1b-band-grade is-red"><span class="pf1b-grade-dot is-red"></span>Red</span>
              </div>
              <p class="pf1b-band-sub">25% pass CR 12 DC 20 · O 10 / G 14 / B 18</p>
            </li>
            <li class="pf1b-band-row is-green">
              <div class="pf1b-band-top">
                <span class="pf1b-band-name">Attack Bonus</span>
                <span class="pf1b-band-val">+23</span>
                <span class="pf1b-band-grade is-green"><span class="pf1b-grade-dot is-green"></span>Green</span>
              </div>
              <p class="pf1b-band-sub">85% hit CR 12 AC 27 · O 17 / G 21 / B 25</p>
            </li>
          </ul>

          <p class="pf1b-exempt-note">Exempt for Melee Martial: Spell Save DC.</p>
        </aside>
      </div>
    </section>
  </main>

  <footer class="pf1b-footer">
    <p class="pf1b-provenance">Calibrated against 3,658 Bestiary creatures · original_book_verified: false</p>
    <div class="pf1b-footer-actions">
      <button type="button" class="pf1b-btn pf1b-btn--subtle">Back</button>
      <button type="button" class="pf1b-btn pf1b-btn--primary">Next</button>
    </div>
  </footer>
</section>
`;

const SCREEN_SHEET_BUFFS_SPELLS = `
<div class="pf1n-grid-even">
  <section class="pf1-next-sheet" data-active-tab="buffs" aria-label="Buffs and Conditions Tab">
    <div class="pf1ns-workspace">
      <nav class="pf1ns-nav" role="tablist">
        <button type="button" class="pf1ns-tab">Summary</button>
        <button type="button" class="pf1ns-tab">Combat</button>
        <button type="button" class="pf1ns-tab is-active" aria-selected="true">Buffs</button>
        <button type="button" class="pf1ns-tab">Spells</button>
      </nav>
      <div class="pf1ns-body">
        <section class="pf1ns-conditions-section">
          <button type="button" class="pf1ns-group-rule pf1ns-group-toggle" aria-expanded="true"><span>Conditions</span></button>
          <div class="pf1ns-condition-grid">
            <button type="button" class="pf1ns-cond-btn">Bleed</button>
            <button type="button" class="pf1ns-cond-btn">Blinded</button>
            <button type="button" class="pf1ns-cond-btn">Dazed</button>
            <button type="button" class="pf1ns-cond-btn">Entangled</button>
            <button type="button" class="pf1ns-cond-btn">Fatigued</button>
            <button type="button" class="pf1ns-cond-btn">Flat-Footed</button>
            <button type="button" class="pf1ns-cond-btn">Grappled</button>
            <button type="button" class="pf1ns-cond-btn">Invisible</button>
            <button type="button" class="pf1ns-cond-btn">Paralyzed</button>
            <button type="button" class="pf1ns-cond-btn">Prone</button>
            <button type="button" class="pf1ns-cond-btn is-active" aria-pressed="true">Shaken</button>
            <button type="button" class="pf1ns-cond-btn">Sickened</button>
            <button type="button" class="pf1ns-cond-btn">Staggered</button>
            <button type="button" class="pf1ns-cond-btn">Stunned</button>
          </div>
        </section>

        <section class="pf1ns-box pf1ns-buffs-box">
          <div class="pf1ns-box-head pf1ns-box-head--split">
            <span>Buffs &amp; Active Effects</span>
            <button type="button" class="pf1ns-inline-btn">+1 Round</button>
          </div>
          <table class="pf1ns-table">
            <thead>
              <tr><th>Effect</th><th>Duration</th><th class="is-num">CL</th><th class="is-center">Active</th></tr>
            </thead>
            <tbody>
              <tr class="pf1ns-buff-row is-active">
                <td><span class="pf1ns-buff-name">Haste</span><span class="pf1ns-buff-tags"><span class="pf1ns-tag">+1 Atk</span><span class="pf1ns-tag">+1 Dodge AC</span></span></td>
                <td class="pf1ns-muted">9 rds</td>
                <td class="is-num">12</td>
                <td class="is-center"><input type="checkbox" checked></td>
              </tr>
              <tr class="pf1ns-buff-row is-active">
                <td><span class="pf1ns-buff-name">Barkskin</span><span class="pf1ns-buff-tags"><span class="pf1ns-tag">+3 Nat Armor Enh</span></span></td>
                <td class="pf1ns-muted">110 min</td>
                <td class="is-num">12</td>
                <td class="is-center"><input type="checkbox" checked></td>
              </tr>
              <tr class="pf1ns-buff-row">
                <td><span class="pf1ns-buff-name">Heroism</span><span class="pf1ns-buff-tags"><span class="pf1ns-tag">+2 Morale Atk/Saves</span></span></td>
                <td class="pf1ns-muted">120 min</td>
                <td class="is-num">12</td>
                <td class="is-center"><input type="checkbox"></td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </div>
  </section>

  <section class="pf1-next-sheet" data-active-tab="spells" aria-label="Spells and Concentration Tab">
    <div class="pf1ns-workspace">
      <nav class="pf1ns-nav" role="tablist">
        <button type="button" class="pf1ns-tab">Summary</button>
        <button type="button" class="pf1ns-tab">Combat</button>
        <button type="button" class="pf1ns-tab">Buffs</button>
        <button type="button" class="pf1ns-tab is-active" aria-selected="true">Spells</button>
      </nav>
      <div class="pf1ns-body">
        <div class="pf1ns-spell-header">
          <button type="button" class="pf1ns-stat-box pf1ns-stat-box--inline is-selected" aria-pressed="true">
            <span class="pf1ns-stat-head is-rollable">Concentration</span>
            <span class="pf1ns-stat-val">+14</span>
          </button>
          <div class="pf1ns-stat-box pf1ns-stat-box--inline">
            <span class="pf1ns-stat-head">Caster Level</span>
            <span class="pf1ns-stat-val">9</span>
          </div>
          <div class="pf1ns-range-strip">
            <span>Close <strong>45 ft</strong></span>
            <span>Medium <strong>190 ft</strong></span>
            <span>Long <strong>760 ft</strong></span>
          </div>
        </div>

        <section class="pf1ns-box pf1ns-conc-box">
          <h3 class="pf1ns-box-head">Needed Concentration Rolls (4th-Level Spell)</h3>
          <ul class="pf1ns-conc-list" role="list">
            <li class="pf1ns-conc-row"><span>Defensive Casting</span><strong>9+ (DC 23)</strong></li>
            <li class="pf1ns-conc-row"><span>Entangled / Vigorous Motion</span><strong>5+ (DC 19)</strong></li>
            <li class="pf1ns-conc-row"><span>Violent Motion</span><strong>10+ (DC 24)</strong></li>
            <li class="pf1ns-conc-row is-auto"><span>Weather (Blinding Rain / Sleet)</span><strong>Always succeeds</strong></li>
          </ul>
        </section>

        <section class="pf1ns-box pf1ns-spell-group">
          <div class="pf1ns-box-head pf1ns-box-head--split">
            <span>4th Level</span>
            <span class="pf1ns-dc-badge">DC 19</span>
          </div>
          <table class="pf1ns-table">
            <tbody>
              <tr class="pf1ns-spell-row">
                <td class="pf1ns-spell-name">Holy Sword</td>
                <td class="pf1ns-muted">Standard</td>
                <td class="pf1ns-muted">V, S</td>
                <td class="is-num">1 / 1</td>
                <td class="pf1ns-spell-actions">
                  <button type="button" class="pf1ns-inline-btn">Metamagic</button>
                  <button type="button" class="pf1ns-inline-btn pf1ns-inline-btn--primary">Cast</button>
                </td>
              </tr>
              <tr class="pf1ns-spell-row">
                <td class="pf1ns-spell-name">Death Ward</td>
                <td class="pf1ns-muted">Standard</td>
                <td class="pf1ns-muted">V, S, DF</td>
                <td class="is-num">1 / 1</td>
                <td class="pf1ns-spell-actions">
                  <button type="button" class="pf1ns-inline-btn">Metamagic</button>
                  <button type="button" class="pf1ns-inline-btn pf1ns-inline-btn--primary">Cast</button>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </div>
  </section>
</div>
`;

function renderPage({ title, bodyHtml, theme = "dark", embedded = false, extraScript = "" }) {
  const nextCss = loadBundledNextCss();
  const themeClass = theme === "light" ? "theme-light" : "theme-dark";
  const htmlClass = embedded ? `${themeClass} pf1n-embedded-root` : themeClass;
  return `<!DOCTYPE html>
<html lang="en" class="${htmlClass}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
${nextCss}
${SHELL_CSS}
  </style>
</head>
<body class="${themeClass} ${embedded ? "pf1n-embedded" : "pf1n-standalone"}">
  <main class="pf1n-stage">
${bodyHtml}
  </main>
${extraScript ? `<script>${extraScript}</script>` : ""}
</body>
</html>`;
}

export function generateShowcases() {
  const sandboxDir = path.join(ROOT, "sandbox");
  const previewsDir = path.join(sandboxDir, "previews");
  fs.mkdirSync(previewsDir, { recursive: true });

  const screens = [
    { id: "01_play_sheet", label: "Play Sheet (Summary)", html: SCREEN_PLAY_SHEET },
    { id: "09_sheet_buffs_spells", label: "Sheet: Buffs & Spells", html: SCREEN_SHEET_BUFFS_SPELLS },
    { id: "02_chat_cards", label: "Combat & Spell Chat Cards", html: SCREEN_CHAT_CARDS },
    { id: "03_npc_compact", label: "Compact NPC Sheet", html: SCREEN_NPC_COMPACT },
    { id: "04_gm_cockpit", label: "GM Cockpit & Tuner", html: SCREEN_GM_COCKPIT },
    { id: "05_metamagic_and_inspector", label: "Metamagic & Build Inspector", html: SCREEN_METAMAGIC_INSPECTOR },
    { id: "06_creative_magic", label: "Creative Magic & Illusions", html: SCREEN_CREATIVE_MAGIC },
    { id: "07_builder_archetypes", label: "Builder: Archetype Diff", html: SCREEN_BUILDER_ARCHETYPES },
    { id: "08_builder_feats_advisor", label: "Builder: Feats & Advisor", html: SCREEN_BUILDER_FEATS_ADVISOR },
  ];

  // Write individual standalone dark & light previews for pixel inspection
  for (const s of screens) {
    fs.writeFileSync(
      path.join(previewsDir, `${s.id}.dark.html`),
      renderPage({ title: `PF1e-Next — ${s.label} (Dark)`, bodyHtml: s.html, theme: "dark" }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(previewsDir, `${s.id}.light.html`),
      renderPage({ title: `PF1e-Next — ${s.label} (Light)`, bodyHtml: s.html, theme: "light" }),
      "utf8",
    );
  }

  // Write unified interactive multi-tab showcase
  const navButtons = screens
    .map(
      (s, i) =>
        `<button type="button" class="pf1n-nav-tab${i === 0 ? " is-active" : ""}" data-tab="${s.id}">${s.label}</button>`,
    )
    .join("");
  const panels = screens
    .map(
      (s, i) =>
        `<section class="pf1n-panel" data-panel="${s.id}"${i === 0 ? "" : " hidden"}>${s.html}</section>`,
    )
    .join("\n");

  const interactiveHtml = `
    <header class="pf1n-showcase-nav">
      <nav class="pf1n-nav-tabs" role="tablist">${navButtons}</nav>
      <button type="button" class="pf1n-quiet-btn" id="pf1n-theme-toggle">Switch to Light Theme</button>
    </header>
    ${panels}
  `;

  const interactiveJs = `
    const tabs = document.querySelectorAll('.pf1n-nav-tab');
    const panels = document.querySelectorAll('.pf1n-panel');
    tabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        tabs.forEach((t) => t.classList.toggle('is-active', t === btn));
        panels.forEach((p) => { p.hidden = p.dataset.panel !== target; });
      });
    });
    const themeBtn = document.getElementById('pf1n-theme-toggle');
    themeBtn.addEventListener('click', () => {
      const dark = document.documentElement.classList.contains('theme-dark');
      document.documentElement.classList.toggle('theme-dark', !dark);
      document.documentElement.classList.toggle('theme-light', dark);
      document.body.classList.toggle('theme-dark', !dark);
      document.body.classList.toggle('theme-light', dark);
      themeBtn.textContent = dark ? 'Switch to Dark Theme' : 'Switch to Light Theme';
    });
    const sidebarBtn = document.getElementById('pf1n-sidebar-toggle');
    const mergedSheet = document.getElementById('pf1n-merged-sheet');
    if (sidebarBtn && mergedSheet) {
      sidebarBtn.addEventListener('click', () => {
        const next = !mergedSheet.classList.contains('is-sidebar');
        mergedSheet.classList.toggle('is-sidebar', next);
        sidebarBtn.classList.toggle('is-active', next);
        sidebarBtn.setAttribute('aria-pressed', String(next));
      });
    }
    document.querySelectorAll('.pf1-next-stance-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        const next = !pill.classList.contains('is-active');
        pill.classList.toggle('is-active', next);
        pill.setAttribute('aria-pressed', String(next));
        pill.closest('.pf1-next-stance-item')?.classList.toggle('is-active', next);
      });
    });
    document.querySelectorAll('.pf1-next-inspect-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.pf1-next-strike-row');
        const drawer = row?.querySelector('.pf1-next-strike-drawer');
        if (!row || !drawer) return;
        const next = !row.classList.contains('is-inspected');
        row.classList.toggle('is-inspected', next);
        btn.setAttribute('aria-expanded', String(next));
        drawer.hidden = !next;
      });
    });
  `;

  const outPath = path.join(sandboxDir, "ui-showcase.html");
  fs.writeFileSync(
    outPath,
    renderPage({
      title: "PF1e-Next — UI/UX Showcase",
      bodyHtml: interactiveHtml,
      theme: "dark",
      extraScript: interactiveJs,
    }),
    "utf8",
  );

  const inlinePath = path.join(previewsDir, "inline_showcase.html");
  fs.writeFileSync(
    inlinePath,
    renderPage({
      title: "PF1e-Next — Slate-Blue Merged UI Showcase",
      bodyHtml: interactiveHtml,
      theme: "dark",
      embedded: true,
      extraScript: interactiveJs,
    }),
    "utf8",
  );

  return { outPath, inlinePath, screenCount: screens.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = generateShowcases();
  console.log(`Generated ${res.outPath} (${res.screenCount} screens, dark + light previews).`);
}
