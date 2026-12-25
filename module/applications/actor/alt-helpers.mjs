/**
 * Pathfinder 1e Alt Sheet Helpers — Ported to PF1e-Next (Foundry VTT v14)
 *
 * Original work: foundryvtt-pf1-alt-sheet (GPL-3.0)
 * Copyright (C) 2021 Nico Weichbrodt, Tryss Farron (Fair Strides), and Zenvy
 * Modified for PF1e-Next on 2026-12-07.
 */

import { computeNeededConcentrationRolls } from "../../ux-next/sheets/character-sheet.ts";

export const ALT_SHEET_FLAG_SCOPE = "pf1-next";
export const ALT_SHEET_FLAG_KEY = "altSheetConfig";
export const ALT_SHEET_DEFAULT_THEME = "theme-default";

/**
 * Create the default per-actor Alt Sheet configuration (strictly grey/blue theme-default).
 */
export function defaultAltSheetConfig() {
  return {
    headerSidebar: "false",
    theme: ALT_SHEET_DEFAULT_THEME,
    skills: {},
    features: {
      minimizeClasses: false,
    },
    links: {
      mode: "none",
    },
  };
}

/**
 * Normalize stored actor Alt Sheet config and force cool grey/blue `theme-default`.
 * Legacy yellow/orange themes (`theme-pathfinder`, `theme-riseotrl`) are intentionally stripped.
 */
export function normalizeAltSheetConfig(raw) {
  const base = defaultAltSheetConfig();
  const src = raw && typeof raw === "object" ? raw : {};
  const headerSidebar = src.headerSidebar === true || src.headerSidebar === "true" ? "true" : "false";
  const linkMode = src.links?.mode === "familiar" ? "familiar" : "none";

  return {
    headerSidebar,
    theme: ALT_SHEET_DEFAULT_THEME,
    skills: src.skills && typeof src.skills === "object" ? { ...src.skills } : base.skills,
    features: {
      minimizeClasses: Boolean(src.features?.minimizeClasses),
    },
    links: {
      mode: linkMode,
    },
  };
}

/**
 * Linearly blend two `#RRGGBB` hex colors (ported from foundryvtt-pf1-alt-sheet).
 */
export function blendColors(color1, color2, percentage) {
  const c1 = String(color1).replace("#", "");
  const c2 = String(color2).replace("#", "");
  const p = Math.max(0, Math.min(100, Number(percentage) || 0)) / 100;

  const r1 = Number.parseInt(c1.slice(0, 2), 16) || 0;
  const g1 = Number.parseInt(c1.slice(2, 4), 16) || 0;
  const b1 = Number.parseInt(c1.slice(4, 6), 16) || 0;

  const r2 = Number.parseInt(c2.slice(0, 2), 16) || 0;
  const g2 = Number.parseInt(c2.slice(2, 4), 16) || 0;
  const b2 = Number.parseInt(c2.slice(4, 6), 16) || 0;

  const r = Math.round(r1 + (r2 - r1) * p).toString(16).padStart(2, "0");
  const g = Math.round(g1 + (g2 - g1) * p).toString(16).padStart(2, "0");
  const b = Math.round(b1 + (b2 - b1) * p).toString(16).padStart(2, "0");

  return `#${r}${g}${b}`;
}

/**
 * Check whether a skill identifier is pinned to always appear on the Alt Sheet Summary tab.
 */
export function skillAlwaysShown(altConfig, skillId) {
  if (!altConfig?.skills || !skillId) return false;
  if (altConfig.skills[skillId]?.as) return true;
  if (skillId.includes(".")) {
    let cursor = altConfig.skills;
    for (const part of skillId.split(".")) {
      if (!cursor || typeof cursor !== "object") return false;
      cursor = cursor[part];
    }
    return Boolean(cursor?.as);
  }
  return false;
}

/**
 * Flatten PF1e v14 hierarchical skill entries into Alt-Sheet rows and optionally compute
 * Familiar master-ranks overrides (RAW: use master's ranks + familiar's own ability/class bonus).
 */
export function buildAltSkillRows(skillEntries, altConfig, linkedSkills = null) {
  const rows = [];
  const isFamiliarMode = altConfig?.links?.mode === "familiar" && linkedSkills && typeof linkedSkills === "object";

  const visit = (entry, isSubskill = false) => {
    if (!entry) return;
    const sys = entry.item?.system ?? entry.system ?? entry;
    const fullId = String(sys.fullIdentifier ?? sys.identifier ?? entry.id ?? "");
    const rank = Number(sys.rank ?? 0);
    const mod = Number(sys.mod ?? 0);
    const cs = Boolean(sys.cs);
    const rt = Boolean(sys.rt);
    const acp = Boolean(sys.acp);
    const alwaysShown = skillAlwaysShown(altConfig, fullId);
    const displayName = String(entry.item?.name ?? entry.label ?? entry.name ?? fullId);

    let hasMasterRank = false;
    let masterRank = 0;
    let masterMod = mod;
    if (isFamiliarMode && fullId && linkedSkills[fullId]) {
      const mRank = Number(linkedSkills[fullId]?.rank ?? 0);
      // CRB p. 82: Familiar uses either its own skill ranks or its master's skill ranks, whichever is better.
      if (mRank > rank) {
        hasMasterRank = true;
        masterRank = mRank;
        const classBonusGain = rank === 0 && mRank > 0 && cs ? 3 : 0;
        masterMod = mod - rank + mRank + classBonusGain;
      }
    }

    rows.push({
      itemId: String(entry.item?.id ?? entry.id ?? ""),
      identifier: String(sys.identifier ?? fullId),
      fullIdentifier: fullId,
      displayName,
      rank,
      mod,
      cs,
      rt,
      acp,
      untrained: (rt && rank <= 0 && !hasMasterRank),
      custom: Boolean(sys.custom),
      subskills: Boolean(sys.subskills),
      isSubskill,
      reference: sys.reference ?? null,
      alwaysShown,
      hasMasterRank,
      masterRank,
      masterMod,
    });

    if (Array.isArray(entry.children)) {
      for (const child of entry.children) visit(child, true);
    }
  };

  if (Array.isArray(skillEntries)) {
    for (const entry of skillEntries) visit(entry, false);
  }

  return rows;
}

/**
 * Filter flattened Alt-Sheet skill rows down to the Summary tab's Known Skills list
 * (`rank > 0 || alwaysShown || hasMasterRank || high untrained racial/misc bonus`), sorted alphabetically.
 */
export function buildAltKnownSkills(allRows) {
  return [...allRows]
    .filter((row) => !row.subskills && (row.rank > 0 || row.alwaysShown || row.hasMasterRank || (!row.rt && Number(row.mod) >= 6)))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/**
 * Compute Alt-Sheet Needed Concentration tooltip rows using PF1e-Next's RAW CRB p. 206 table.
 */
export function computeAltNeededConcentration(concentrationBonus, spellLevel) {
  return computeNeededConcentrationRolls(concentrationBonus, spellLevel);
}

/**
 * Register Handlebars helpers required by the ported Alt Sheet templates without clobbering core helpers.
 */
export function registerAltSheetHandlebarsHelpers(handlebarsObj = Handlebars) {
  if (!handlebarsObj || typeof handlebarsObj.registerHelper !== "function") return;
  const helpers = {
    abilityDamaged: (abl) =>
      ((Number(abl?.damage) || 0) > 0 || (Number(abl?.drain) || 0) > 0 || (Number(abl?.userPenalty ?? abl?.penalty) || 0) > 0),
    isPositive: (value) => Number(value) > 0,
    isNegative: (value) => Number(value) < 0,
    ne: (a, b) => a !== b,
    isMythicPath: (clazz) => clazz?.subType === "mythic" || clazz?.system?.subType === "mythic",
  };

  for (const [name, fn] of Object.entries(helpers)) {
    if (!handlebarsObj.helpers || !(name in handlebarsObj.helpers)) {
      handlebarsObj.registerHelper(name, fn);
    }
  }
}
