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
  "css/next/reset.css",
  "css/next/tokens.css",
  "css/next/foundry-theme.css",
  "css/alt-sheet/pf1-alt-sheet.css",
  "css/alt-sheet/pf1-alt-chat.css",
  "css/next/ux-core.css",
  "css/next/tooltips.css",
  "css/next/strikes.css",
  "css/next/chat-cards.css",
  "css/next/creative-magic.css",
  "css/next/inspector.css",
  "css/next/gm-cockpit.css",
  "css/next/builder.css",
];

const INLINE_D20_DATA_URI
  = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23306b79' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolygon points='12 2 21 7 21 17 12 22 3 17 3 7'/%3E%3Cpolygon points='12 6 18 16 6 16'/%3E%3Cline x1='12' y1='2' x2='12' y2='6'/%3E%3Cline x1='21' y1='7' x2='18' y2='16'/%3E%3Cline x1='3' y1='7' x2='6' y2='16'/%3E%3C/svg%3E")`;

function loadBundledNextCss() {
  const chunks = [];
  for (const rel of CSS_FILES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) {
      let css = fs.readFileSync(abs, "utf8");
      css = css
        .replaceAll(/url\(["']?\/icons\/dice\/d20black\.svg["']?\)/g, INLINE_D20_DATA_URI)
        .replaceAll(/url\(["']?\/icons\/svg\/d20-black\.svg["']?\)/g, INLINE_D20_DATA_URI);
      chunks.push(`/* === ${rel} === */\n${css}`);
    }
  }
  return chunks.join("\n\n");
}

const SHELL_CSS = `
/* Foundry VTT Base Layout Utilities & Showcase Shell */
:root {
  --font-size-10: 0.625rem;
  --font-size-11: 0.6875rem;
  --font-size-12: 0.75rem;
  --font-size-13: 0.8125rem;
  --font-size-14: 0.875rem;
  --font-size-15: 0.9375rem;
  --font-size-16: 1rem;
  --font-size-18: 1.125rem;
  --font-size-20: 1.25rem;
  --font-size-24: 1.5rem;
  --font-size-28: 1.75rem;
  --font-size-32: 2rem;
  --line-height-20: 1.25rem;
  --line-height-30: 1.875rem;
}
.flexrow { display: flex; flex-direction: row; flex-wrap: nowrap; justify-content: flex-start; }
.flexrow > * { flex: 1; }
.flexcol { display: flex; flex-direction: column; flex-wrap: nowrap; }
.flexcol > * { flex: 1; }
.pf1alt.sheet {
  --pf1alt-simple-text-font: "Inter", system-ui, -apple-system, sans-serif;
  --pf1alt-sheet-nav-font: "Palatino Linotype", "Book Antiqua", Georgia, serif;
  --pf1alt-charname-font: "Palatino Linotype", "Book Antiqua", Georgia, serif;
  --pf1alt-sheet-header-font: "Palatino Linotype", "Book Antiqua", Georgia, serif;
  --pf1alt-sheet-header-simple-font: "Inter", system-ui, -apple-system, sans-serif;
  --pf1alt-sheet-section-font: "Palatino Linotype", "Book Antiqua", Georgia, serif;
  --pf1alt-ability-header-font: "Palatino Linotype", "Book Antiqua", Georgia, serif;
  --pf1alt-block-header-font: "Palatino Linotype", "Book Antiqua", Georgia, serif;
  --pf1alt-ability-score-font: "Inter", system-ui, -apple-system, sans-serif;
  --pf1alt-attribute-font: "Inter", system-ui, -apple-system, sans-serif;
  border: 1px solid var(--pf1alt-border-color);
  border-radius: 6px;
  overflow: hidden;
  box-shadow: var(--pf1alt-card-shadow);
  background: var(--pf1alt-window-bg);
}
.pf1alt.sheet .window-content {
  background: var(--pf1alt-window-bg);
  color: var(--pf1alt-font-color);
}
.pf1alt.sheet .window-content .tab {
  height: auto;
  overflow-y: visible;
  background: var(--pf1alt-window-bg);
}
.pf1alt.sheet.actor .rollable.image-d20,
.pf1alt.sheet.actor .skills-list .image-d20,
.pf1alt.sheet.actor .item-detail.item-actions .image-d20 {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23306b79' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolygon points='12 2 21 7 21 17 12 22 3 17 3 7'/%3E%3Cpolygon points='12 6 18 16 6 16'/%3E%3Cline x1='12' y1='2' x2='12' y2='6'/%3E%3Cline x1='21' y1='7' x2='18' y2='16'/%3E%3Cline x1='3' y1='7' x2='6' y2='16'/%3E%3C/svg%3E") !important;
  background-repeat: no-repeat;
  background-position: center;
  background-size: 16px 16px;
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  filter: none;
}
.theme-dark .pf1alt.sheet.actor .rollable.image-d20,
.theme-dark .pf1alt.sheet.actor .skills-list .image-d20,
.theme-dark .pf1alt.sheet.actor .item-detail.item-actions .image-d20 {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%236eb8cc' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolygon points='12 2 21 7 21 17 12 22 3 17 3 7'/%3E%3Cpolygon points='12 6 18 16 6 16'/%3E%3Cline x1='12' y1='2' x2='12' y2='6'/%3E%3Cline x1='21' y1='7' x2='18' y2='16'/%3E%3Cline x1='3' y1='7' x2='6' y2='16'/%3E%3C/svg%3E") !important;
  filter: none;
}
.pf1alt-portrait-box {
  width: 96px;
  height: 96px;
  border-radius: 4px;
  border: 1px solid var(--pf1alt-border-color);
  background: var(--pf1alt-attribute-header-bg);
  color: var(--pf1alt-charname-color);
  display: grid;
  place-items: center;
  font-family: var(--pf1alt-charname-font);
  font-size: 2rem;
  font-weight: 700;
  flex: 0 0 96px;
}
.pf1alt-class-badge {
  width: 30px;
  height: 30px;
  border-radius: 4px;
  border: 1px solid var(--pf1alt-rollable-color);
  background: var(--pf1alt-condition-active);
  color: var(--pf1alt-charname-color);
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 800;
}
.pf1alt.sheet.actor .sheet-header {
  flex: none;
  padding: 6px 8px;
  gap: 8px;
  align-items: flex-start;
}
.pf1alt.sheet.actor .sheet-header div.profile {
  flex: 0 0 96px;
  max-width: 96px;
  min-height: 96px;
}
.pf1alt.sheet.actor .sheet-header h1 {
  height: auto;
  max-height: none;
}
.pf1alt.sheet.actor .sheet-header h1 input {
  height: 34px;
  font-size: 1.55rem;
  margin: 0 4px 4px 0;
  padding: 0 6px;
  width: 100%;
}
.pf1alt.sheet.actor.character .sheet-header .charlevel {
  flex: 0 0 auto;
  height: auto;
  min-width: 240px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pf1alt.sheet.actor.character .sheet-header .charlevel .level {
  height: auto;
  font-size: 1.05rem;
  line-height: 1.2;
  white-space: nowrap;
}
.pf1alt.sheet.actor.character .sheet-header .charlevel .experience {
  height: auto;
  font-size: 0.78rem;
  display: flex;
  align-items: center;
  gap: 4px;
}
.pf1alt.sheet.actor.character .sheet-header .charlevel .experience span.text-box {
  width: auto;
  padding: 0 6px;
  min-height: 18px;
  line-height: 18px;
}
.pf1alt.sheet.actor.character .sheet-header .charlevel .xpbar {
  width: 100%;
  height: 8px;
}
.pf1alt.sheet.actor .sheet-header .summary {
  height: auto;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px 6px;
  margin-top: 2px;
}
.pf1alt.sheet.actor .sheet-header .summary li {
  width: auto;
  float: none;
  height: auto;
  margin-bottom: 0;
  padding: 0;
  font-size: 0.78rem;
}
.pf1alt.sheet.actor .sheet-header .summary li.race-container {
  grid-column: span 2;
  width: auto;
  align-items: center;
  gap: 6px;
  padding: 2px 4px;
  background: var(--pf1alt-panel-bg);
  border-radius: 3px;
}
.pf1alt.sheet.actor .sheet-navigation {
  display: flex;
  flex-wrap: wrap;
  height: auto;
  flex: none;
  padding: 4px 6px 0;
  font-size: 0.95rem;
  gap: 2px;
}
.pf1alt.sheet.actor .sheet-navigation .item {
  flex: 1 1 auto;
  text-align: center;
  height: 28px;
  line-height: 26px;
  padding: 0 8px;
  cursor: pointer;
  text-decoration: none;
  color: var(--pf1alt-font-color-muted);
}
.pf1alt.sheet.actor .tab.details .ability-scores-simple {
  display: flex;
  flex-direction: column;
}
.pf1alt.sheet.actor .tab.details .ability-scores-simple .ability-simple {
  flex: 1;
  height: auto;
  min-height: 36px;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px;
  margin: 0 4px;
}
.pf1alt.sheet.actor .tab.details .ability-scores-simple h4 {
  margin: 0;
  line-height: 1.2;
  font-size: 0.95rem;
}
.pf1alt.sheet.actor .tab.details .ability-scores-simple h4.ability-value-text {
  font-size: 1rem;
  height: auto;
  line-height: 1.2;
}
.pf1alt.sheet.actor .tab.details .ability-scores-simple h4.ability-mod-text {
  font-size: 0.88rem;
  height: auto;
  line-height: 1.2;
}
.pf1alt.sheet.actor .tab.details .hp-and-stats {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.pf1alt.sheet.actor .tab.details .hp-and-stats > li {
  margin-top: 0;
}
.pf1alt.sheet.actor .tab.details .hp-and-stats li.attribute.health {
  height: auto;
  padding-bottom: 5px;
  margin: 0;
}
.pf1alt.sheet.actor .tab.details .hp-and-stats ul.attributes {
  margin: 0;
  gap: 5px;
}
.pf1alt.sheet.actor .tab.details .hp-and-stats ul.attributes li.attribute {
  margin: 0;
  height: auto !important;
  cursor: pointer;
}
.pf1alt.sheet.actor .tab.details .hp-and-stats .attribute-value {
  min-height: 24px;
  padding: 2px 4px;
  font-size: 1.05rem;
}
.pf1alt.sheet.actor .tab.details .details-skills-list {
  margin: 6px;
}
.pf1alt.sheet.actor .tab.details .details-skills-list .skills-list .skill {
  align-items: center;
  padding: 0 8px 0 4px;
  height: 26px;
}
.pf1alt.sheet.actor .tab.details .details-skills-list .skills-list .skill h4 {
  margin: 0;
  font-size: 0.8rem;
  font-weight: 600;
}
.pf1alt.sheet.actor .tab.details .details-skills-list .skills-list .skill > h4 {
  flex: 0 0 38px;
  text-align: right;
  font-weight: 700;
  color: var(--pf1alt-rollable-color);
}
.pf1alt.sheet.actor .tab.attacks ul.attributes {
  margin: 4px 6px 0;
  gap: 6px;
}
.pf1alt.sheet.actor .tab.attacks ul.attributes li.attribute {
  margin: 0;
}
.pf1alt.sheet.actor .tab.attacks .attribute-value span.large {
  font-size: 1.2rem;
  line-height: 28px;
}
.pf1alt.sheet.actor .tab.buffs ol.conditions {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  margin: 4px 6px 8px;
  padding: 0 0 6px;
}
.pf1alt.sheet.actor .tab.buffs li.condition {
  flex-basis: auto;
  margin: 0;
}
.pf1alt.sheet.actor .tab.buffs a.checkbox {
  padding: 3px 7px;
  border-radius: 4px;
  border: 1px solid var(--pf1alt-border-color);
  font-size: 0.78rem;
  width: 100%;
  cursor: pointer;
}
.pf1alt.sheet.actor .tab.spellbook .spell-range {
  display: flex;
  justify-content: space-around;
  margin: 4px 6px 8px;
  font-size: 0.8rem;
}
.pf1alt.sheet.actor .tab.spellbook .spell-range > div {
  flex: 0 0 auto;
  gap: 6px;
  align-items: center;
}
.pf1alt.sheet.actor .tab.spellbook .spell-range label {
  flex: none;
  margin: 0;
  color: var(--pf1alt-font-color-muted);
}
.pf1alt.sheet.actor .tab.attributes .ability-scores {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 6px;
  padding: 0 6px;
}
.pf1alt.sheet.actor .tab.attributes .ability-scores .ability {
  margin: 0;
  height: auto;
  padding-bottom: 4px;
}
.pf1alt.sheet.actor .tab.attributes .ability-scores .ability .ability-modifiers {
  height: auto;
  margin: 2px 4px;
}
.pf1alt.sheet.actor .tab.attributes .ability-scores .ability .ability-footer input {
  height: 20px;
  font-size: 0.75rem;
  text-align: center;
}
.pf1alt.sheet.actor .tab.feats .item-list {
  margin: 4px 6px;
}
.pf1alt.sheet.actor .pf1-next-stance-dock {
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
}
.pf1alt.sheet.actor .pf1-next-strike-row {
  background: var(--pf1alt-surface-bg);
  border-color: var(--pf1alt-border-color);
}
.pf1alt.sheet.actor .pf1-next-strike-main {
  padding: 6px 8px;
}
.pf1alt.sheet.actor .pf1-next-strike-label {
  font-size: 0.8rem;
}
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

/* Tooltip System Preview Section (showcase index only) */
.pf1n-tt-showcase {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--pf1n-border-subtle);
  border-radius: var(--pf1n-radius-lg);
  background: var(--pf1n-bg-surface);
  color: var(--pf1n-ink);
}
.pf1n-tt-showcase-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px 14px;
}
.pf1n-tt-showcase-title {
  margin: 0;
  font-size: var(--pf1n-fs-base);
  font-weight: 700;
  color: var(--pf1n-ink);
}
.pf1n-tt-showcase-sub {
  margin: 0;
  font-size: var(--pf1n-fs-xs);
  color: var(--pf1n-ink-muted);
}
.pf1n-tt-showcase-sub code,
.pf1n-tt-card-badge code {
  font-family: var(--pf1n-font-mono);
  font-size: 0.92em;
}
.pf1n-tt-polarity-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-items: stretch;
}
@media (max-width: 860px) {
  .pf1n-tt-polarity-grid { grid-template-columns: 1fr; }
}
.pf1n-tt-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--pf1n-border-strong);
  border-radius: var(--pf1n-radius-md);
  background: var(--pf1n-bg-surface);
  color: var(--pf1n-ink);
}
.pf1n-tt-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--pf1n-border-subtle);
}
.pf1n-tt-card-badge {
  font-size: var(--pf1n-fs-xs);
  font-weight: 700;
  color: var(--pf1n-ink);
}
.pf1n-tt-card-note {
  font-size: var(--pf1n-fs-xs);
  color: var(--pf1n-ink-muted);
}
.pf1n-tt-static-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  align-items: start;
}
@media (max-width: 560px) {
  .pf1n-tt-static-grid { grid-template-columns: 1fr; }
}
.pf1n-tt-static-slot {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.pf1n-tt-static {
  position: relative;
  display: flex;
  width: 100%;
  max-width: 100%;
  opacity: 1;
}
.pf1n-tt-static::before,
.pf1n-tt-static::after {
  content: "";
  position: absolute;
  top: 100%;
  left: var(--tt-arrow-x, 50%);
  transform: translateX(-50%);
  border-style: solid;
  pointer-events: none;
}
.pf1n-tt-static::before {
  border-width: 7px;
  border-color: var(--pf1n-tooltip-border) transparent transparent transparent;
  z-index: 1;
}
.pf1n-tt-static::after {
  border-width: 6px;
  border-color: var(--pf1n-tooltip-bg) transparent transparent transparent;
  z-index: 2;
}
.pf1n-tt-static[data-placement="bottom"]::before,
.pf1n-tt-static[data-placement="bottom"]::after {
  top: auto;
  bottom: 100%;
}
.pf1n-tt-static[data-placement="bottom"]::before {
  border-color: transparent transparent var(--pf1n-tooltip-border) transparent;
}
.pf1n-tt-static[data-placement="bottom"]::after {
  border-color: transparent transparent var(--pf1n-tooltip-bg) transparent;
}
.pf1n-tt-anchor-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border: 1px dashed var(--pf1n-border-control);
  border-radius: var(--pf1n-radius-xs);
  background: var(--pf1n-bg-subtle);
  color: var(--pf1n-ink-muted);
  font-size: var(--pf1n-fs-xs);
  font-weight: 600;
}
.pf1n-tt-live-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding-top: 10px;
  border-top: 1px solid var(--pf1n-border-subtle);
}
.pf1n-tt-live-label {
  font-size: var(--pf1n-fs-xs);
  font-weight: 700;
  color: var(--pf1n-ink-muted);
}
.pf1n-tt-trigger-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.pf1n-tt-inline-dock {
  padding: 0;
}
.pf1n-tt-labeled-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--pf1n-fs-xs);
  font-weight: 600;
  color: var(--pf1n-ink);
}
`;

const SVG_SWORD = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/><path d="M19 21l2-2"/></svg>`;
const SVG_BOW = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19c4-1 13-10 14-14"/><path d="M19 5c-1 6-6 13-14 14"/><path d="m14 5 5 0 0 5"/><path d="M19 5 5 19"/></svg>`;
const SVG_FLAME = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c.5 4-4 6-4 10a4 4 0 0 0 8 0c0-2-1-4-2-5.5 0 2-1.5 3-2 3 .5-2.5 1.5-4.5 0-7.5z"/></svg>`;

const SCREEN_PLAY_SHEET = `
<div class="pf1n-grid-2">
  <section class="pf1alt sheet actor character theme-default" id="pf1n-merged-sheet" aria-label="Seelah of Kenabres Alt Character Sheet">
    <div class="window-content">
      <div class="pf1alt-root flexcol" id="pf1alt-root-shell">
        <header class="sheet-header flexrow">
          <div class="profile">
            <div class="pf1alt-portrait-box" aria-hidden="true">SK</div>
          </div>

          <div class="header-details flexcol">
            <div class="flexrow" style="align-items: center; gap: 8px;">
              <h1 class="charname" style="flex: 1 1 200px;">
                <input name="name" type="text" value="Seelah of Kenabres" readonly />
              </h1>

              <div class="charlevel">
                <div class="flexrow" style="align-items: center; gap: 6px;">
                  <div class="level"><span>Level 12</span></div>
                  <div class="pf1alt-next-header-tools">
                    <button type="button" class="pf1alt-next-tool">Builder</button>
                    <button type="button" class="pf1alt-next-tool">Inspector</button>
                    <button type="button" class="pf1alt-next-tool" id="pf1n-sidebar-toggle" aria-pressed="false">Sidebar</button>
                  </div>
                </div>
                <div class="experience">
                  <span class="text-box">248,000</span>
                  <span class="max">/ 315,000 XP</span>
                </div>
                <div class="xpbar"><span class="bar" style="width: 79%;"></span></div>
              </div>
            </div>

            <ul class="summary">
              <li><input type="text" value="Female" readonly /></li>
              <li><input type="text" value="Lawful Good" readonly /></li>
              <li><input type="text" value="Iomedae" readonly /></li>
              <li><input type="text" value="28" readonly /></li>
              <li><input type="text" value="5'10&quot;" readonly /></li>
              <li><input type="text" value="175 lb" readonly /></li>
              <li class="flexrow race-container">
                <strong style="flex: 0 0 auto;">Human</strong>
                <span class="race-info tag" style="flex: 0 0 auto;">Humanoid</span>
                <span style="flex: 1; color: var(--pf1alt-font-color-muted); font-size: 0.74rem;">Paladin 12</span>
              </li>
              <li style="display: flex; align-items: center; padding-left: 4px;">
                <span>30 ft Land</span>
              </li>
            </ul>
          </div>

          <div class="summary-classes" style="flex: 0 0 32px;">
            <div class="pf1alt-class-badge" aria-label="Paladin 12">P12</div>
          </div>
        </header>

        <div class="sidebar-body" style="width: 100%;">
          <nav class="sheet-navigation tabs" data-group="primary" role="tablist">
            <a class="item active" data-alt-tab="details" role="tab" aria-selected="true">Summary</a>
            <a class="item" data-alt-tab="attributes" role="tab" aria-selected="false">Attributes</a>
            <a class="item" data-alt-tab="attacks" role="tab" aria-selected="false">Combat</a>
            <a class="item" data-alt-tab="feats" role="tab" aria-selected="false">Features</a>
            <a class="item" data-alt-tab="buffs" role="tab" aria-selected="false">Buffs</a>
            <a class="item" data-alt-tab="spellbook" role="tab" aria-selected="false">Spells</a>
          </nav>

          <section class="primary-body">
            <!-- ALT-SHEET SUMMARY TAB (WITH EMBEDDED PF1E-NEXT STANCES & STRIKES) -->
            <div class="tab details active" data-alt-panel="details">
              <div class="tri-column">
                <div class="ability-scores-simple">
                  <h4 class="ability-box-name">Abilities</h4>
                  <div class="ability-simple flexrow ability"><h4 class="ability-name rollable">STR</h4><div class="flexrow" style="justify-content: flex-end; gap: 8px;"><h4 class="ability-value-text">22</h4><h4 class="ability-mod-text">+6</h4></div></div>
                  <div class="ability-simple flexrow ability"><h4 class="ability-name rollable">DEX</h4><div class="flexrow" style="justify-content: flex-end; gap: 8px;"><h4 class="ability-value-text">12</h4><h4 class="ability-mod-text">+1</h4></div></div>
                  <div class="ability-simple flexrow ability"><h4 class="ability-name rollable">CON</h4><div class="flexrow" style="justify-content: flex-end; gap: 8px;"><h4 class="ability-value-text">16</h4><h4 class="ability-mod-text">+3</h4></div></div>
                  <div class="ability-simple flexrow ability"><h4 class="ability-name rollable">INT</h4><div class="flexrow" style="justify-content: flex-end; gap: 8px;"><h4 class="ability-value-text">10</h4><h4 class="ability-mod-text">+0</h4></div></div>
                  <div class="ability-simple flexrow ability"><h4 class="ability-name rollable">WIS</h4><div class="flexrow" style="justify-content: flex-end; gap: 8px;"><h4 class="ability-value-text">14</h4><h4 class="ability-mod-text">+2</h4></div></div>
                  <div class="ability-simple flexrow ability"><h4 class="ability-name rollable">CHA</h4><div class="flexrow" style="justify-content: flex-end; gap: 8px;"><h4 class="ability-value-text">20</h4><h4 class="ability-mod-text">+5</h4></div></div>
                </div>

                <ul class="attributes nomargin hp-and-stats">
                  <li><button type="button" class="rest">Rest</button></li>
                  <li class="attribute health">
                    <h4 class="attribute-name box-title high">Health</h4>
                    <div class="attribute-value multiple" style="align-items: center; gap: 6px;">
                      <span class="text-box hp-current-input">124</span>
                      <span class="sep">/</span>
                      <div class="attribute" style="font-size: 1.1rem;">136</div>
                    </div>
                    <footer class="attribute-footer multiple" style="margin-top: 3px;">
                      <span class="text-box hp-temp-input">Temp.</span>
                      <span class="text-box hp-nonlethal-input">Nonlethal</span>
                    </footer>
                  </li>
                  <li>
                    <ul class="attributes armor-class flexrow">
                      <li class="attribute initiative"><h4 class="attribute-name box-title rollable">Initiative</h4><div class="attribute-value"><span>+3</span></div></li>
                      <li class="attribute bab"><h4 class="attribute-name box-title rollable">BAB</h4><div class="attribute-value"><span>+12</span></div></li>
                    </ul>
                  </li>
                  <li>
                    <ul class="attributes armor-class flexrow">
                      <li class="attribute armor-class ac-details is-inspected"><h4 class="attribute-name box-title">AC</h4><div class="attribute-value"><span>31</span></div></li>
                      <li class="attribute armor-class ac-details"><h4 class="attribute-name box-title">Touch</h4><div class="attribute-value"><span>16</span></div></li>
                      <li class="attribute armor-class ac-details"><h4 class="attribute-name box-title">FF</h4><div class="attribute-value"><span>29</span></div></li>
                    </ul>
                  </li>
                  <li>
                    <ul class="attributes saving-throws flexrow">
                      <li class="attribute saving-throw st-details"><h4 class="attribute-name box-title rollable">Fortitude</h4><div class="attribute-value"><span>+19</span></div></li>
                      <li class="attribute saving-throw st-details"><h4 class="attribute-name box-title rollable">Reflex</h4><div class="attribute-value"><span>+12</span></div></li>
                      <li class="attribute saving-throw st-details"><h4 class="attribute-name box-title rollable">Will</h4><div class="attribute-value"><span>+17</span></div></li>
                    </ul>
                  </li>
                </ul>

                <div class="details-attack-simple inventory-group">
                  <h4 class="box-name box-title">Quick Actions &amp; Strikes</h4>
                  <div class="pf1alt-next-quick-stances">
                    <section class="pf1-next-stance-dock" data-ruleset="paizo_1pp" aria-label="Combat Stances">
                      <div class="pf1-next-stance-strip" role="group">
                        <div class="pf1-next-stance-item is-active"><button type="button" class="pf1-next-stance-pill is-active" aria-pressed="true"><span class="pf1-next-stance-label">Power Attack</span></button></div>
                        <div class="pf1-next-stance-item is-active"><button type="button" class="pf1-next-stance-pill is-active" aria-pressed="true"><span class="pf1-next-stance-label">Smite Evil</span></button></div>
                        <div class="pf1-next-stance-item is-active"><button type="button" class="pf1-next-stance-pill is-active" aria-pressed="true"><span class="pf1-next-stance-label">Haste</span></button></div>
                        <div class="pf1-next-stance-item"><button type="button" class="pf1-next-stance-pill" aria-pressed="false"><span class="pf1-next-stance-label">Divine Bond</span></button></div>
                      </div>
                      <details class="pf1-next-situational-menu">
                        <summary class="pf1-next-situational-trigger">Situational</summary>
                        <div class="pf1-next-situational-panel">
                          <label class="pf1-next-situational-row"><input type="checkbox"><span>Flanking (+2)</span></label>
                          <label class="pf1-next-situational-row"><input type="checkbox"><span>Charge (+2 / -2 AC)</span></label>
                          <label class="pf1-next-situational-row"><input type="checkbox"><span>Higher Ground (+1)</span></label>
                        </div>
                      </details>
                    </section>
                  </div>

                  <div class="pf1alt-next-quick-strikes">
                    <section class="pf1-next-strikes" data-part="strikes">
                      <ol class="pf1-next-strikes-list" role="list">
                        <li class="pf1-next-strike-row">
                          <div class="pf1-next-strike-main">
                            <div class="pf1-next-strike-identity" style="justify-content: space-between;">
                              <span style="display: inline-flex; align-items: center; gap: 6px; min-width: 0;">
                                <span class="pf1n-weapon-svg" aria-hidden="true">${SVG_SWORD}</span>
                                <button type="button" class="pf1-next-strike-name" aria-expanded="false"><span class="pf1-next-strike-label">+2 Holy Cold Iron Greatsword</span></button>
                              </span>
                              <span class="pf1-next-strike-controls" style="flex: 0 0 auto;">
                                <span class="pf1-next-grip-group"><button type="button" class="pf1-next-grip-btn is-active" aria-pressed="true">2H</button></span>
                                <button type="button" class="pf1-next-inspect-toggle" aria-expanded="false" aria-label="Inspect"><span class="pf1-next-chevron" aria-hidden="true"></span></button>
                              </span>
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
                          </div>
                          <div class="pf1-next-strike-drawer" hidden>
                            <div class="pf1-next-drawer-meta"><span>Crit 19–20/×2</span><span>Reach 5 ft</span></div>
                            <div class="pf1-next-drawer-columns">
                              <div class="pf1-next-drawer-col">
                                <h4 class="pf1-next-drawer-heading">Attack (+22)</h4>
                                <dl class="pf1-next-modifier-list">
                                  <div class="pf1-next-modifier-line"><dt>BAB</dt><dd>+12</dd></div>
                                  <div class="pf1-next-modifier-line"><dt>Strength</dt><dd>+6</dd></div>
                                  <div class="pf1-next-modifier-line"><dt>Smite Evil</dt><dd>+5</dd></div>
                                  <div class="pf1-next-modifier-line"><dt>Enhancement</dt><dd>+2</dd></div>
                                  <div class="pf1-next-modifier-line"><dt>Haste</dt><dd>+1</dd></div>
                                  <div class="pf1-next-modifier-line is-penalty"><dt>Power Attack</dt><dd>-4</dd></div>
                                </dl>
                              </div>
                              <div class="pf1-next-drawer-col">
                                <h4 class="pf1-next-drawer-heading">Damage (2d6+37)</h4>
                                <dl class="pf1-next-modifier-list">
                                  <div class="pf1-next-modifier-line"><dt>Str (1.5× 2H)</dt><dd>+9</dd></div>
                                  <div class="pf1-next-modifier-line"><dt>Power Attack</dt><dd>+12</dd></div>
                                  <div class="pf1-next-modifier-line"><dt>Smite Evil</dt><dd>+12</dd></div>
                                  <div class="pf1-next-modifier-line"><dt>Enhancement</dt><dd>+2</dd></div>
                                  <div class="pf1-next-modifier-line"><dt>Holy (vs Evil)</dt><dd>+2d6</dd></div>
                                </dl>
                              </div>
                            </div>
                          </div>
                        </li>
                        <li class="pf1-next-strike-row">
                          <div class="pf1-next-strike-main">
                            <div class="pf1-next-strike-identity" style="justify-content: space-between;">
                              <span style="display: inline-flex; align-items: center; gap: 6px; min-width: 0;">
                                <span class="pf1n-weapon-svg" aria-hidden="true">${SVG_BOW}</span>
                                <button type="button" class="pf1-next-strike-name" aria-expanded="false"><span class="pf1-next-strike-label">+1 Adaptive Composite Longbow</span></button>
                              </span>
                              <span class="pf1-next-strike-controls" style="flex: 0 0 auto;">
                                <button type="button" class="pf1-next-ammo-btn">18 / 20</button>
                              </span>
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
                          </div>
                        </li>
                      </ol>
                    </section>
                  </div>
                </div>
              </div>

              <!-- ALT-SHEET 2-COLUMN KNOWN SKILLS LIST -->
              <div class="details-skills-list" data-group="skillsets">
                <h4 class="box-name box-title">Skills</h4>
                <div class="noborder skills-list">
                  <div class="skill-header flexrow first-column">
                    <h3 class="item-name">Name</h3>
                    <h3 class="item-name" style="flex: 0 0 64px; text-align: right; padding-right: 6px;">Mod</h3>
                  </div>
                  <div class="skill-header flexrow second-column">
                    <h3 class="item-name">Name</h3>
                    <h3 class="item-name" style="flex: 0 0 64px; text-align: right; padding-right: 6px;">Mod</h3>
                  </div>
                  <div class="skill flexrow"><div class="skill-name"><div class="rollable image-d20"></div><h4>Diplomacy *</h4></div><h4>+20</h4></div>
                  <div class="skill flexrow"><div class="skill-name"><div class="rollable image-d20"></div><h4>Sense Motive *</h4></div><h4>+16</h4></div>
                  <div class="skill flexrow"><div class="skill-name"><div class="rollable image-d20"></div><h4>Perception</h4></div><h4>+14</h4></div>
                  <div class="skill flexrow"><div class="skill-name"><div class="rollable image-d20"></div><h4>Ride *</h4></div><h4>+11</h4></div>
                  <div class="skill flexrow"><div class="skill-name"><div class="rollable image-d20"></div><h4>Spellcraft ■</h4></div><h4>+9</h4></div>
                  <div class="skill flexrow"><div class="skill-name"><div class="rollable image-d20"></div><h4>Intimidate *</h4></div><h4>+9</h4></div>
                  <div class="skill flexrow"><div class="skill-name"><div class="rollable image-d20"></div><h4>Knowledge (Planes) * ■</h4></div><h4>+8</h4></div>
                  <div class="skill flexrow"><div class="skill-name"><div class="rollable image-d20"></div><h4>Heal *</h4></div><h4>+8</h4></div>
                </div>
              </div>
            </div>

            <!-- ALT-SHEET ATTRIBUTES TAB -->
            <div class="tab attributes" data-alt-panel="attributes">
              <div style="padding: 6px;">
                <div class="flexrow" style="align-items: center;">
                  <h2 class="block-header" style="flex: 1;">Ability Scores</h2>
                  <button type="button" class="btn point-buy-button" style="flex: 0 0 auto; padding: 0 10px;">Use Point Buy</button>
                </div>
                <ul class="ability-scores">
                  <li class="ability"><h4 class="ability-name box-title rollable">Strength</h4><span class="ability-score">22</span><div class="ability-modifiers flexrow"><span class="ability-mod">+6</span><span class="text-box ability-base">18</span></div><div class="ability-damages flexrow"><span>DMG 0</span><span>PNL 0</span><span>DRN 0</span></div></li>
                  <li class="ability"><h4 class="ability-name box-title rollable">Dexterity</h4><span class="ability-score">12</span><div class="ability-modifiers flexrow"><span class="ability-mod">+1</span><span class="text-box ability-base">12</span></div><div class="ability-damages flexrow"><span>DMG 0</span><span>PNL 0</span><span>DRN 0</span></div></li>
                  <li class="ability"><h4 class="ability-name box-title rollable">Constitution</h4><span class="ability-score">16</span><div class="ability-modifiers flexrow"><span class="ability-mod">+3</span><span class="text-box ability-base">14</span></div><div class="ability-damages flexrow"><span>DMG 0</span><span>PNL 0</span><span>DRN 0</span></div></li>
                  <li class="ability"><h4 class="ability-name box-title rollable">Intelligence</h4><span class="ability-score">10</span><div class="ability-modifiers flexrow"><span class="ability-mod">+0</span><span class="text-box ability-base">10</span></div><div class="ability-damages flexrow"><span>DMG 0</span><span>PNL 0</span><span>DRN 0</span></div></li>
                  <li class="ability"><h4 class="ability-name box-title rollable">Wisdom</h4><span class="ability-score">14</span><div class="ability-modifiers flexrow"><span class="ability-mod">+2</span><span class="text-box ability-base">14</span></div><div class="ability-damages flexrow"><span>DMG 0</span><span>PNL 0</span><span>DRN 0</span></div></li>
                  <li class="ability"><h4 class="ability-name box-title rollable">Charisma</h4><span class="ability-score">20</span><div class="ability-modifiers flexrow"><span class="ability-mod">+5</span><span class="text-box ability-base">16</span></div><div class="ability-damages flexrow"><span>DMG 0</span><span>PNL 0</span><span>DRN 0</span></div></li>
                </ul>
              </div>
            </div>

            <!-- ALT-SHEET COMBAT TAB -->
            <div class="tab attacks" data-alt-panel="attacks">
              <div style="padding: 6px;">
                <ul class="attributes armor-class flexrow">
                  <li><h3 class="block-header">Armor Class</h3></li>
                  <li><h3 class="block-header">Saving Throws</h3></li>
                </ul>
                <ul class="attributes armor-class flexrow">
                  <li class="attribute armor-class"><h4 class="attribute-name box-title">AC</h4><div class="attribute-value"><span class="large">31</span></div></li>
                  <li class="attribute armor-class"><h4 class="attribute-name box-title">Touch</h4><div class="attribute-value"><span class="large">16</span></div></li>
                  <li class="attribute armor-class"><h4 class="attribute-name box-title">FF</h4><div class="attribute-value"><span class="large">29</span></div></li>
                  <li class="attribute saving-throw"><h4 class="attribute-name box-title rollable">Fortitude</h4><div class="attribute-value"><span class="large">+19</span></div></li>
                  <li class="attribute saving-throw"><h4 class="attribute-name box-title rollable">Reflex</h4><div class="attribute-value"><span class="large">+12</span></div></li>
                  <li class="attribute saving-throw"><h4 class="attribute-name box-title rollable">Will</h4><div class="attribute-value"><span class="large">+17</span></div></li>
                </ul>
                <ul class="attributes armor-class flexrow" style="margin-top: 8px;">
                  <div class="flexcol">
                    <h3 class="block-header">Base Combat Stats</h3>
                    <ul class="attributes misc-base flexrow">
                      <li class="attribute initiative"><h4 class="attribute-name box-title rollable">Initiative</h4><div class="attribute-value"><span class="large">+3</span></div></li>
                      <li class="attribute bab"><h4 class="attribute-name box-title rollable">BAB</h4><div class="attribute-value"><span class="large">+12</span></div></li>
                    </ul>
                  </div>
                  <div class="flexcol">
                    <h3 class="block-header">Combat Maneuvers</h3>
                    <ul class="attributes misc-base flexrow">
                      <li class="attribute cmd"><h4 class="attribute-name box-title">CMD (FF)</h4><div class="attribute-value"><span class="large">29 (28)</span></div></li>
                      <li class="attribute cmb"><h4 class="attribute-name box-title rollable">CMB</h4><div class="attribute-value"><span class="large">+18</span></div></li>
                    </ul>
                  </div>
                  <div class="flexcol">
                    <h3 class="block-header">Attack Bonuses</h3>
                    <ul class="attributes misc-base flexrow">
                      <li class="attribute melee"><h4 class="attribute-name box-title rollable">Melee</h4><div class="attribute-value"><span class="large">+18</span></div></li>
                      <li class="attribute ranged"><h4 class="attribute-name box-title rollable">Ranged</h4><div class="attribute-value"><span class="large">+13</span></div></li>
                    </ul>
                  </div>
                </ul>
                <div class="pf1-next-maneuvers" style="margin: 8px 6px 2px;" role="group" aria-label="Combat Maneuvers">
                  <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Trip</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                  <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Disarm</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                  <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Bull Rush</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                  <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Sunder</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                  <button type="button" class="pf1-next-maneuver-chip"><span class="pf1-next-maneuver-name">Grapple</span><span class="pf1-next-maneuver-bonus">+18</span></button>
                </div>
              </div>
            </div>

            <!-- ALT-SHEET FEATURES TAB -->
            <div class="tab feats" data-alt-panel="feats">
              <div style="padding: 6px;">
                <ol class="item-list">
                  <li class="item-list-header flexrow"><h3 class="item-name">Classes</h3><div class="item-detail item-feat-level">Level</div></li>
                  <li class="item flexrow" style="padding: 6px;">
                    <div class="item-name flexrow" style="align-items: center; gap: 10px;">
                      <div class="pf1alt-class-badge" style="width: 44px; height: 44px; font-size: 1rem;">P</div>
                      <div class="flexcol">
                        <h2 class="block-header" style="margin: 0; font-size: 1.35rem;">Paladin</h2>
                        <div class="flexrow class-view" style="gap: 12px; font-size: 0.78rem;">
                          <span><strong>HD:</strong> D10</span>
                          <span><strong>HP:</strong> 112 / 120</span>
                          <span><strong>Skills/Level:</strong> 2</span>
                          <span><strong>BAB:</strong> High</span>
                        </div>
                      </div>
                    </div>
                    <div class="class-level-box" style="flex: 0 0 60px; text-align: center;">
                      <div style="font-size: 0.72rem;">Level</div>
                      <div style="font-size: 1.4rem;">12</div>
                    </div>
                  </li>
                </ol>
              </div>
            </div>

            <!-- ALT-SHEET BUFFS TAB -->
            <div class="tab buffs" data-alt-panel="buffs">
              <div style="padding: 6px;">
                <h2 class="block-header">Conditions</h2>
                <ol class="conditions">
                  <li class="condition"><a class="checkbox">Bleed</a></li>
                  <li class="condition"><a class="checkbox">Blinded</a></li>
                  <li class="condition"><a class="checkbox">Entangled</a></li>
                  <li class="condition"><a class="checkbox">Fatigued</a></li>
                  <li class="condition"><a class="checkbox">Flat-Footed</a></li>
                  <li class="condition"><a class="checkbox">Grappled</a></li>
                  <li class="condition"><a class="checkbox">Prone</a></li>
                  <li class="condition"><a class="checkbox active">Shaken</a></li>
                </ol>
                <div class="pf1alt-next-buff-clock">
                  <span class="pf1alt-next-buff-clock-meta">Buff Clock · Haste (9 rds) · Barkskin (110 min)</span>
                  <button type="button" class="pf1alt-next-tool">+1 Round</button>
                </div>
              </div>
            </div>

            <!-- ALT-SHEET SPELLBOOK TAB -->
            <div class="tab spellbook" data-alt-panel="spellbook">
              <div style="padding: 6px;">
                <div class="flexrow" style="align-items: center; gap: 14px; padding: 4px 6px;">
                  <div class="flexrow" style="align-items: center; gap: 6px; flex: 0 0 auto;"><span class="rollable image-d20"></span><strong>Concentration +14</strong></div>
                  <div class="flexrow" style="align-items: center; gap: 6px; flex: 0 0 auto;"><span class="rollable image-d20"></span><strong>Caster Level 9</strong></div>
                </div>
                <div class="spell-range">
                  <div class="flexrow"><label>Close</label><strong>45 ft</strong></div>
                  <div class="flexrow"><label>Medium</label><strong>190 ft</strong></div>
                  <div class="flexrow"><label>Long</label><strong>760 ft</strong></div>
                </div>
                <ol class="item-list" style="margin: 4px 6px;">
                  <li class="item-list-header flexrow"><h3 class="item-name">4th Level · DC 19</h3><div class="item-detail spell-uses">Slots</div><div class="item-detail item-actions" style="flex: 0 0 110px;">Cast</div></li>
                  <li class="item flexrow"><div class="item-name"><h4 style="padding-left: 6px;">Holy Sword</h4></div><div class="item-detail spell-uses">1 / 1</div><div class="item-detail item-actions" style="flex: 0 0 110px; gap: 6px;"><button type="button" class="pf1alt-next-meta-btn">Metamagic</button><span class="rollable image-d20"></span></div></li>
                  <li class="item flexrow"><div class="item-name"><h4 style="padding-left: 6px;">Death Ward</h4></div><div class="item-detail spell-uses">1 / 1</div><div class="item-detail item-actions" style="flex: 0 0 110px; gap: 6px;"><button type="button" class="pf1alt-next-meta-btn">Metamagic</button><span class="rollable image-d20"></span></div></li>
                </ol>
              </div>
            </div>
          </section>
        </div>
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
    <div class="pf1b-footer-actions">
      <button type="button" class="pf1b-btn pf1b-btn--subtle">Back</button>
      <button type="button" class="pf1b-btn pf1b-btn--primary">Next</button>
    </div>
  </footer>
</section>
`;

const SCREEN_SHEET_BUFFS_SPELLS = `
<div class="pf1n-grid-even">
  <section class="pf1alt sheet actor character theme-default" aria-label="Alt Sheet Buffs and Conditions Tab">
    <div class="window-content">
      <nav class="sheet-navigation tabs">
        <a class="item">Summary</a>
        <a class="item">Combat</a>
        <a class="item active">Buffs</a>
        <a class="item">Spells</a>
      </nav>
      <div class="tab buffs active" style="padding: 6px;">
        <h2 class="block-header">Conditions</h2>
        <ol class="conditions">
          <li class="condition"><a class="checkbox">Bleed</a></li>
          <li class="condition"><a class="checkbox">Blinded</a></li>
          <li class="condition"><a class="checkbox">Dazed</a></li>
          <li class="condition"><a class="checkbox">Entangled</a></li>
          <li class="condition"><a class="checkbox">Fatigued</a></li>
          <li class="condition"><a class="checkbox">Flat-Footed</a></li>
          <li class="condition"><a class="checkbox">Grappled</a></li>
          <li class="condition"><a class="checkbox">Invisible</a></li>
          <li class="condition"><a class="checkbox">Paralyzed</a></li>
          <li class="condition"><a class="checkbox">Prone</a></li>
          <li class="condition"><a class="checkbox active">Shaken</a></li>
          <li class="condition"><a class="checkbox">Sickened</a></li>
        </ol>

        <div class="pf1alt-next-buff-clock">
          <span class="pf1alt-next-buff-clock-meta">Buff Clock · Active Timers</span>
          <button type="button" class="pf1alt-next-tool">+1 Round</button>
        </div>

        <ol class="item-list" style="margin: 4px;">
          <li class="item-list-header flexrow">
            <div class="item-name"><h3>Temporary &amp; Spell Buffs</h3></div>
            <div class="item-detail item-duration">Duration</div>
            <div class="item-detail item-level">CL</div>
            <div class="item-detail item-active">Active</div>
          </li>
          <li class="item flexrow">
            <div class="item-name"><h4 style="padding-left: 6px;">Haste <span class="tag">+1 Atk</span> <span class="tag">+1 Dodge AC</span></h4></div>
            <div class="item-detail item-duration">9 rds</div>
            <div class="item-detail item-level">12</div>
            <div class="item-detail item-active"><input type="checkbox" checked /></div>
          </li>
          <li class="item flexrow">
            <div class="item-name"><h4 style="padding-left: 6px;">Barkskin <span class="tag">+3 Nat Armor</span></h4></div>
            <div class="item-detail item-duration">110 min</div>
            <div class="item-detail item-level">12</div>
            <div class="item-detail item-active"><input type="checkbox" checked /></div>
          </li>
          <li class="item flexrow">
            <div class="item-name"><h4 style="padding-left: 6px;">Heroism <span class="tag">+2 Morale</span></h4></div>
            <div class="item-detail item-duration">120 min</div>
            <div class="item-detail item-level">12</div>
            <div class="item-detail item-active"><input type="checkbox" /></div>
          </li>
        </ol>
      </div>
    </div>
  </section>

  <section class="pf1alt sheet actor character theme-default" aria-label="Alt Sheet Spells and Concentration Tab">
    <div class="window-content">
      <nav class="sheet-navigation tabs">
        <a class="item">Summary</a>
        <a class="item">Combat</a>
        <a class="item">Buffs</a>
        <a class="item active">Spells</a>
      </nav>
      <div class="tab spellbook active" style="padding: 6px;">
        <div class="flexrow" style="align-items: center; gap: 14px; padding: 4px 6px;">
          <div class="flexrow" style="align-items: center; gap: 6px; flex: 0 0 auto;"><span class="rollable image-d20"></span><strong>Concentration +14</strong></div>
          <div class="flexrow" style="align-items: center; gap: 6px; flex: 0 0 auto;"><span class="rollable image-d20"></span><strong>Caster Level 9</strong></div>
        </div>

        <div class="spell-range">
          <div class="flexrow"><label>Close</label><strong>45 ft</strong></div>
          <div class="flexrow"><label>Medium</label><strong>190 ft</strong></div>
          <div class="flexrow"><label>Long</label><strong>760 ft</strong></div>
        </div>

        <ol class="item-list" style="margin: 4px 4px 8px;">
          <li class="item-list-header flexrow"><h3 class="item-name">Needed Concentration Rolls (4th Level)</h3><div class="item-detail" style="flex: 0 0 110px;">Roll / DC</div></li>
          <li class="item flexrow"><div class="item-name"><h4 style="padding-left: 6px;">Defensive Casting</h4></div><div class="item-detail" style="flex: 0 0 110px;">9+ (DC 23)</div></li>
          <li class="item flexrow"><div class="item-name"><h4 style="padding-left: 6px;">Entangled / Vigorous Motion</h4></div><div class="item-detail" style="flex: 0 0 110px;">5+ (DC 19)</div></li>
          <li class="item flexrow"><div class="item-name"><h4 style="padding-left: 6px;">Violent Motion</h4></div><div class="item-detail" style="flex: 0 0 110px;">10+ (DC 24)</div></li>
          <li class="item flexrow"><div class="item-name"><h4 style="padding-left: 6px;">Blinding Rain / Sleet</h4></div><div class="item-detail" style="flex: 0 0 110px; color: var(--pf1n-green); font-weight: 700;">Always succeeds</div></li>
        </ol>

        <ol class="item-list" style="margin: 4px;">
          <li class="item-list-header flexrow">
            <h3 class="item-name">4th Level · DC 19</h3>
            <div class="item-detail spell-uses">Prepared</div>
            <div class="item-detail item-actions" style="flex: 0 0 112px;">Cast</div>
          </li>
          <li class="item flexrow">
            <div class="item-name"><h4 style="padding-left: 6px;">Holy Sword</h4></div>
            <div class="item-detail spell-uses">1 / 1</div>
            <div class="item-detail item-actions" style="flex: 0 0 112px; gap: 6px;">
              <button type="button" class="pf1alt-next-meta-btn">Metamagic</button>
              <span class="rollable image-d20"></span>
            </div>
          </li>
          <li class="item flexrow">
            <div class="item-name"><h4 style="padding-left: 6px;">Death Ward</h4></div>
            <div class="item-detail spell-uses">1 / 1</div>
            <div class="item-detail item-actions" style="flex: 0 0 112px; gap: 6px;">
              <button type="button" class="pf1alt-next-meta-btn">Metamagic</button>
              <span class="rollable image-d20"></span>
            </div>
          </li>
        </ol>
      </div>
    </div>
  </section>
</div>
`;

/**
 * Renders one polarity card (Dark or Light) for the Tooltip System preview section.
 *
 * @param {"dark" | "light"} theme
 * @returns {string}
 */
function renderTooltipPreviewCard(theme) {
  const isLight = theme === "light";
  const label = isLight ? "Light" : "Dark";
  const inlineId = `pf1n-tt-inline-info-${theme}`;
  return `
    <article class="pf1n-tt-card theme-${theme}" aria-label="${label} Theme Tooltip Preview">
      <header class="pf1n-tt-card-head">
        <span class="pf1n-tt-card-badge">${label} Polarity (<code>.theme-${theme}</code>)</span>
        <span class="pf1n-tt-card-note">7px/6px caret · tabular-nums</span>
      </header>

      <div class="pf1n-tt-static-grid">
        <div class="pf1n-tt-static-slot">
          <div class="pf1n-tooltip pf1n-tt-static" data-placement="top" role="note" aria-label="${label} top-placed portal tooltip preview">
            <span class="pf1n-tooltip-title">Spell Combat</span>
            <span class="pf1n-tooltip-desc">Cast 1 Magus spell (≤1 standard action) + full melee attack at -2 to all attacks. Requires 1 free hand.</span>
            <span class="pf1n-tooltip-meta">Full-round action · UM p. 10</span>
          </div>
          <span class="pf1n-tt-anchor-chip">Top placement</span>
        </div>

        <div class="pf1n-tt-static-slot">
          <span class="pf1n-tt-anchor-chip">Bottom-flipped</span>
          <div class="pf1n-tooltip pf1n-tt-static" data-placement="bottom" role="note" aria-label="${label} bottom-flipped portal tooltip preview">
            <span class="pf1n-tooltip-title">Two-Handed Grip (2H)</span>
            <span class="pf1n-tooltip-desc">Adds 1.5× Str to melee damage and +50% Power Attack damage (not light weapons). Uses both hands.</span>
            <span class="pf1n-tooltip-meta">CRB p. 141</span>
          </div>
        </div>
      </div>

      <div class="pf1n-tt-live-bar">
        <span class="pf1n-tt-live-label">Live triggers</span>
        <div class="pf1n-tt-trigger-row">
          <div class="pf1-next-stance-dock pf1n-tt-inline-dock">
            <div class="pf1-next-stance-item is-active">
              <button
                type="button"
                class="pf1-next-stance-pill is-active"
                aria-pressed="true"
                data-pf1n-tooltip-title="Spell Combat"
                data-pf1n-tooltip="Cast one Magus spell (≤1 standard action) and make a full melee attack with a light or one-handed weapon at -2 to all attacks. Requires one free hand; cast defensively to avoid AoOs."
                data-pf1n-tooltip-meta="Full-round action · UM p. 10"
              ><span class="pf1-next-stance-label">Spell Combat</span></button>
            </div>
          </div>

          <div class="pf1-next-grip-group" role="group" aria-label="${label} weapon grip preview">
            <button type="button" class="pf1-next-grip-btn" data-tt-ref="grip:1h" aria-pressed="false">1H</button>
            <button type="button" class="pf1-next-grip-btn is-active" data-tt-ref="grip:2h" aria-pressed="true">2H</button>
          </div>

          <span class="pf1n-tt-labeled-trigger">
            <span>Slot Floor</span>
            <button
              type="button"
              class="pf1n-detail-tip"
              data-tt-ref="mm:base-floor"
              aria-label="Base Slot Floor rule details"
            ><span aria-hidden="true">i</span></button>
          </span>

          <span class="pf1n-tt-labeled-trigger">
            <span>Inline CSS</span>
            <span
              class="pf1n-info-tooltip info-tooltip pf1n-info-tooltip--end info-tooltip--end pf1n-info-tooltip--focusable info-tooltip--focusable"
              role="note"
              tabindex="0"
              aria-label="Inline CSS-only tooltip details"
              aria-describedby="${inlineId}"
            >
              <span class="pf1n-info-icon info-icon" aria-hidden="true">i</span>
              <span class="pf1n-info-tooltip-content info-tooltip-content" id="${inlineId}" role="tooltip">Pure CSS hover and focus bubble with 12px hover bridge and Esc dismissal.</span>
            </span>
          </span>
        </div>
      </div>
    </article>
  `;
}

const TOOLTIP_SYSTEM_SHOWCASE = `
<section class="pf1n-tt-showcase" aria-label="Tooltip System Preview">
  <header class="pf1n-tt-showcase-head">
    <h2 class="pf1n-tt-showcase-title">Tooltip System Preview</h2>
    <p class="pf1n-tt-showcase-sub">Top-layer portal (<code>popover="manual"</code> + <code>.is-visible</code> fallback) and inline CSS-only info bubbles. Hover, focus, or press Esc on live triggers.</p>
  </header>
  <div class="pf1n-tt-polarity-grid">
    ${renderTooltipPreviewCard("dark")}
    ${renderTooltipPreviewCard("light")}
  </div>
</section>
`;

/**
 * Renders a complete standalone or embedded HTML preview document.
 *
 * @param {object} opts
 * @param {string} opts.title
 * @param {string} opts.bodyHtml
 * @param {"dark" | "light"} [opts.theme="dark"]
 * @param {boolean} [opts.embedded=false]
 * @param {string} [opts.extraScript=""]
 * @returns {string}
 */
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
    ${TOOLTIP_SYSTEM_SHOWCASE}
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
    const altRoot = document.getElementById('pf1alt-root-shell');
    if (sidebarBtn && altRoot) {
      sidebarBtn.addEventListener('click', () => {
        const next = !altRoot.classList.contains('sidebar');
        altRoot.classList.toggle('sidebar', next);
        altRoot.classList.toggle('flexrow', next);
        altRoot.classList.toggle('flexcol', !next);
        sidebarBtn.classList.toggle('is-active', next);
        sidebarBtn.setAttribute('aria-pressed', String(next));
      });
    }
    const altTabs = document.querySelectorAll('[data-alt-tab]');
    const altPanels = document.querySelectorAll('[data-alt-panel]');
    altTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.altTab;
        altTabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        altPanels.forEach((p) => {
          p.classList.toggle('active', p.dataset.altPanel === target);
        });
      });
    });
    document.querySelectorAll('.pf1-next-stance-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        const next = !pill.classList.contains('is-active');
        pill.classList.toggle('is-active', next);
        pill.setAttribute('aria-pressed', String(next));
        pill.closest('.pf1-next-stance-item')?.classList.toggle('is-active', next);
      });
    });
    document.querySelectorAll('.pf1n-tt-showcase .pf1-next-grip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const group = btn.closest('.pf1-next-grip-group');
        if (!group) return;
        group.querySelectorAll('.pf1-next-grip-btn').forEach((other) => {
          const active = other === btn;
          other.classList.toggle('is-active', active);
          other.setAttribute('aria-pressed', String(active));
        });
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
    (() => {
      const TT_SELECTOR = '[data-pf1n-tooltip], [data-pf1n-tooltip-title], [data-tt-ref]';
      const INLINE_SELECTOR = '.pf1n-info-tooltip, .info-tooltip';
      const TT_MAP = {
        'grip:1h': {
          n: 'One-Handed Grip (1H)',
          d: 'Adds 1× Strength modifier to melee damage (1× Power Attack bonus). Keeps your off-hand free for Spell Combat, a shield, or a second weapon.',
          s: 'CRB p. 141',
        },
        'grip:2h': {
          n: 'Two-Handed Grip (2H)',
          d: 'Adds 1.5× Strength modifier to melee damage and +50% Power Attack damage (not for light weapons). Requires both hands; incompatible with non-buckler shields or Spell Combat.',
          s: 'CRB p. 141',
        },
        'mm:base-floor': {
          n: 'Base Slot Floor',
          d: 'Metamagic cost reducers (such as Magical Lineage or Wayang Spellhunter) cannot drop a spell below its base spell level.',
          s: 'Paizo FAQ',
        },
      };
      const portal = document.getElementById('pf1n-global-tooltip') || (() => {
        const el = document.createElement('div');
        el.id = 'pf1n-global-tooltip';
        el.setAttribute('popover', 'manual');
        el.className = 'pf1n-tooltip ui-tooltip';
        el.setAttribute('role', 'tooltip');
        el.setAttribute('aria-hidden', 'true');
        const t = document.createElement('span');
        t.className = 'pf1n-tooltip-title ui-tooltip-title';
        const d = document.createElement('span');
        d.className = 'pf1n-tooltip-desc ui-tooltip-desc';
        const m = document.createElement('span');
        m.className = 'pf1n-tooltip-meta ui-tooltip-meta';
        el.append(t, d, m);
        document.body.appendChild(el);
        return el;
      })();
      const titleEl = portal.querySelector('.pf1n-tooltip-title');
      const descEl = portal.querySelector('.pf1n-tooltip-desc');
      const metaEl = portal.querySelector('.pf1n-tooltip-meta');
      const hasPopover = typeof portal.showPopover === 'function';
      const dismissed = new WeakSet();
      let activeTrigger = null;
      let hoveredTrigger = null;
      let focusedTrigger = null;
      let describedTrigger = null;
      let hoveredInline = null;
      let pointerOnPortal = false;
      let closeTimer = null;
      let rafId = 0;

      const setSlot = (el, val) => {
        el.textContent = val || '';
        el.style.display = val ? '' : 'none';
      };
      const syncTheme = (trigger) => {
        const scoped = trigger.closest('.theme-dark, .theme-light') || document.documentElement;
        const isDark = scoped.classList.contains('theme-dark');
        portal.classList.toggle('theme-dark', isDark);
        portal.classList.toggle('theme-light', !isDark);
      };
      const positionAt = (trigger) => {
        const rect = trigger.getBoundingClientRect();
        const gap = 8;
        const margin = 8;
        const arrowInset = 17;
        const w = portal.offsetWidth;
        const h = portal.offsetHeight;
        const vw = globalThis.innerWidth || document.documentElement.clientWidth || 1024;
        const vh = globalThis.innerHeight || document.documentElement.clientHeight || 768;
        const cx = rect.left + rect.width / 2;
        const topAbove = rect.top - gap - h;
        const topBelow = rect.bottom + gap;
        const placeBottom = topAbove < margin;
        const maxTop = Math.max(margin, vh - margin - h);
        const top = placeBottom ? Math.min(topBelow, maxTop) : Math.max(margin, topAbove);
        const maxLeft = Math.max(margin, vw - margin - w);
        const left = Math.min(Math.max(margin, cx - w / 2), maxLeft);
        const innerW = Math.max(0, w - 2);
        const arrowMin = Math.min(arrowInset, innerW / 2);
        const arrowMax = Math.max(arrowMin, innerW - arrowInset);
        const arrowX = Math.min(Math.max(arrowMin, cx - left - 1), arrowMax);
        portal.dataset.placement = placeBottom ? 'bottom' : 'top';
        portal.style.left = left + 'px';
        portal.style.top = top + 'px';
        portal.style.setProperty('--tt-arrow-x', arrowX + 'px');
      };
      const cancelClose = () => {
        if (closeTimer !== null) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
      };
      const close = () => {
        cancelClose();
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (describedTrigger) {
          describedTrigger.removeAttribute('aria-describedby');
          describedTrigger = null;
        }
        if (hasPopover) {
          try {
            if (portal.matches(':popover-open')) portal.hidePopover();
          } catch {
            // Fallback handled below
          }
        }
        portal.classList.remove('is-visible');
        portal.setAttribute('aria-hidden', 'true');
        activeTrigger = null;
      };
      const show = (trigger) => {
        const ref = trigger.dataset.ttRef;
        const rec = ref ? TT_MAP[ref] : null;
        const title = rec ? rec.n : trigger.dataset.pf1nTooltipTitle;
        const desc = rec ? rec.d : trigger.dataset.pf1nTooltip;
        const meta = rec ? rec.s : trigger.dataset.pf1nTooltipMeta;
        if (!title && !desc) return;
        cancelClose();
        setSlot(titleEl, title);
        setSlot(descEl, desc);
        setSlot(metaEl, meta);
        syncTheme(trigger);
        activeTrigger = trigger;
        if (describedTrigger && describedTrigger !== trigger) {
          describedTrigger.removeAttribute('aria-describedby');
          describedTrigger = null;
        }
        if (!trigger.getAttribute('aria-describedby')) {
          trigger.setAttribute('aria-describedby', portal.id);
          describedTrigger = trigger;
        }
        if (hasPopover) {
          try {
            if (!portal.matches(':popover-open')) portal.showPopover();
          } catch {
            portal.classList.add('is-visible');
          }
        } else {
          portal.classList.add('is-visible');
        }
        portal.setAttribute('aria-hidden', 'false');
        positionAt(trigger);
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (activeTrigger === trigger) positionAt(trigger);
        });
      };
      const sync = () => {
        const next = (hoveredTrigger && !dismissed.has(hoveredTrigger) && hoveredTrigger)
          || (pointerOnPortal && activeTrigger && !dismissed.has(activeTrigger) && activeTrigger)
          || (focusedTrigger && !dismissed.has(focusedTrigger) && focusedTrigger)
          || null;
        if (!next) {
          if (activeTrigger) close();
          return;
        }
        if (activeTrigger !== next) show(next);
        else cancelClose();
      };
      const scheduleClose = () => {
        cancelClose();
        closeTimer = setTimeout(() => {
          closeTimer = null;
          sync();
        }, 100);
      };
      document.addEventListener('mouseover', (e) => {
        const inline = e.target instanceof Element ? e.target.closest(INLINE_SELECTOR) : null;
        if (inline) hoveredInline = inline;
        if (e.target instanceof Node && portal.contains(e.target)) {
          pointerOnPortal = true;
          cancelClose();
          return;
        }
        const trigger = e.target instanceof Element ? e.target.closest(TT_SELECTOR) : null;
        pointerOnPortal = false;
        hoveredTrigger = trigger;
        if (trigger) {
          if (dismissed.has(trigger)) sync();
          else {
            cancelClose();
            if (trigger !== activeTrigger) show(trigger);
          }
        } else if (activeTrigger && activeTrigger !== focusedTrigger) {
          scheduleClose();
        }
      });
      document.addEventListener('mouseout', (e) => {
        const to = e.relatedTarget instanceof Node ? e.relatedTarget : null;
        if (hoveredInline && (!to || !hoveredInline.contains(to))) {
          hoveredInline.removeAttribute('data-tooltip-dismissed');
          hoveredInline = null;
        }
        if (e.target instanceof Node && portal.contains(e.target) && (!to || !portal.contains(to))) {
          pointerOnPortal = false;
          scheduleClose();
          return;
        }
        const left = e.target instanceof Element ? e.target.closest(TT_SELECTOR) : null;
        if (left && (!to || !left.contains(to))) {
          dismissed.delete(left);
          if (hoveredTrigger === left) hoveredTrigger = null;
          scheduleClose();
        }
      });
      document.addEventListener('focusin', (e) => {
        const trigger = e.target instanceof Element ? e.target.closest(TT_SELECTOR) : null;
        if (!trigger) return;
        focusedTrigger = trigger;
        if (!dismissed.has(trigger)) {
          cancelClose();
          if (trigger !== activeTrigger) show(trigger);
        }
      });
      document.addEventListener('focusout', (e) => {
        const to = e.relatedTarget instanceof Node ? e.relatedTarget : null;
        const inline = e.target instanceof Element ? e.target.closest(INLINE_SELECTOR) : null;
        if (inline && (!to || !inline.contains(to))) {
          inline.removeAttribute('data-tooltip-dismissed');
        }
        const left = e.target instanceof Element ? e.target.closest(TT_SELECTOR) : null;
        if (left && (!to || !left.contains(to))) {
          dismissed.delete(left);
          if (focusedTrigger === left) focusedTrigger = null;
          scheduleClose();
        }
      });
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (activeTrigger || hoveredTrigger || focusedTrigger) {
          if (activeTrigger) dismissed.add(activeTrigger);
          if (hoveredTrigger) dismissed.add(hoveredTrigger);
          if (focusedTrigger) dismissed.add(focusedTrigger);
          pointerOnPortal = false;
          close();
        }
        const activeInline = document.activeElement instanceof Element
          ? document.activeElement.closest(INLINE_SELECTOR)
          : null;
        if (activeInline) activeInline.setAttribute('data-tooltip-dismissed', 'true');
        if (hoveredInline) hoveredInline.setAttribute('data-tooltip-dismissed', 'true');
      });
      globalThis.addEventListener('scroll', () => { if (activeTrigger) close(); }, { capture: true, passive: true });
      globalThis.addEventListener('resize', () => { if (activeTrigger) close(); }, { passive: true });
    })();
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
