/**
 * PF1e-Next Merged Character Sheet (`module/ux-next/sheets/character-sheet.ts`)
 *
 * Combines the beloved layout, dense scannability, persistent header/XP bar,
 * optional sidebar-header mode, 3-column Summary dashboard, boxed Combat header,
 * collapsible Conditions grid, and Concentration DC table of
 * `foundryvtt-pf1-alt-sheet` (GPL-3.0) with PF1e-Next's pure-TS algebraic
 * engine, Character-Scoped Stance Dock, Unified Strikes & Iterative Chips,
 * Click-to-Inspect Modifier Popover, Buff Clock, and Metamagic/Builder drawers.
 *
 * Strictly zero Foundry VTT globals, zero DOM dependencies, and strict
 * Progressive Disclosure & Zero Clutter invariants.
 */

import type { AbilityKey } from "../../engine/types";
import { formatSignedBonus } from "../../combat-next/strike-factory";
import type { StrikesPartContext } from "./strikes-part";
import type { RollOptionsDockViewModel } from "./roll-options-dock";

export const CHARACTER_SHEET_TEMPLATE =
  "systems/pf1-next/templates/ux-next/character-sheet.hbs" as const;

export const CHARACTER_SHEET_TABS = Object.freeze([
  { id: "summary", label: "Summary" },
  { id: "combat", label: "Combat" },
  { id: "buffs", label: "Buffs" },
  { id: "spells", label: "Spells" },
  { id: "features", label: "Features" },
  { id: "skills", label: "Skills" },
  { id: "attributes", label: "Attributes" },
  { id: "inventory", label: "Inventory" },
] as const);

export type CharacterSheetTabId = (typeof CHARACTER_SHEET_TABS)[number]["id"];

export type CharacterSheetThemeId = "slate-blue-dark" | "slate-blue-light";

export type FamiliarLinkMode = "none" | "familiar";

export const CHARACTER_SHEET_APP_CONFIG = Object.freeze({
  id: "pf1-next-character-sheet",
  template: CHARACTER_SHEET_TEMPLATE,
  defaultWidth: 840,
  defaultHeight: 720,
  classes: Object.freeze(["pf1-next-sheet", "themed"]),
});

export interface CharacterSheetUiState {
  readonly activeTab: CharacterSheetTabId;
  readonly headerSidebar: boolean;
  readonly conditionsExpanded: boolean;
  readonly inspectedStatKey: string | null;
  readonly concentrationOpen: boolean;
  readonly searchQuery: string;
  readonly familiarLinkMode: FamiliarLinkMode;
  readonly activeSpellbookId: string | null;
}

export function createCharacterSheetUiState(
  overrides?: Partial<CharacterSheetUiState>,
): CharacterSheetUiState {
  return Object.freeze({
    activeTab: overrides?.activeTab ?? "summary",
    headerSidebar: overrides?.headerSidebar ?? false,
    conditionsExpanded: overrides?.conditionsExpanded ?? true,
    inspectedStatKey: overrides?.inspectedStatKey ?? null,
    concentrationOpen: overrides?.concentrationOpen ?? false,
    searchQuery: overrides?.searchQuery ?? "",
    familiarLinkMode: overrides?.familiarLinkMode ?? "none",
    activeSpellbookId: overrides?.activeSpellbookId ?? null,
  });
}

export function setCharacterSheetTab(
  state: CharacterSheetUiState,
  tab: CharacterSheetTabId,
): CharacterSheetUiState {
  return Object.freeze({ ...state, activeTab: tab });
}

export function toggleHeaderSidebar(state: CharacterSheetUiState): CharacterSheetUiState {
  return Object.freeze({ ...state, headerSidebar: !state.headerSidebar });
}

export function toggleConditionsExpanded(state: CharacterSheetUiState): CharacterSheetUiState {
  return Object.freeze({ ...state, conditionsExpanded: !state.conditionsExpanded });
}

export function toggleInspectedStat(
  state: CharacterSheetUiState,
  statKey: string | null,
): CharacterSheetUiState {
  const next = state.inspectedStatKey === statKey ? null : statKey;
  return Object.freeze({ ...state, inspectedStatKey: next });
}

export function toggleConcentrationPanel(state: CharacterSheetUiState): CharacterSheetUiState {
  return Object.freeze({ ...state, concentrationOpen: !state.concentrationOpen });
}

export interface SheetAbilityInput {
  readonly key: AbilityKey;
  readonly labelShort: string;
  readonly total: number;
  readonly mod: number;
  readonly damaged?: boolean;
}

export interface SheetSkillInput {
  readonly key: string;
  readonly name: string;
  readonly total: number;
  readonly ranks: number;
  readonly classSkill?: boolean;
  readonly trainedOnly?: boolean;
  readonly pinned?: boolean;
  readonly masterRanks?: number;
}

export interface SheetConditionInput {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
}

export interface SheetBuffInput {
  readonly id: string;
  readonly name: string;
  readonly category: "temporary" | "spell" | "item" | "permanent";
  readonly durationLabel: string;
  readonly casterLevel?: number | null;
  readonly active: boolean;
  readonly summaryTags?: readonly string[];
}

export interface SheetSpellEntryInput {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  readonly school: string;
  readonly actionType: string;
  readonly components: string;
  readonly prepared: number;
  readonly maxPrepared: number;
  readonly dc?: number | null;
  readonly atWill?: boolean;
}

export interface SheetSpellbookInput {
  readonly id: string;
  readonly label: string;
  readonly casterLevel: number;
  readonly concentrationBonus: number;
  readonly spells: readonly SheetSpellEntryInput[];
}

export interface PrepareCharacterSheetInput {
  readonly name: string;
  readonly monogram?: string;
  readonly portraitImg?: string | null;
  readonly raceName: string;
  readonly subtypes?: readonly string[];
  readonly classSummary: string;
  readonly level: number;
  readonly alignment: string;
  readonly deity?: string | null;
  readonly gender?: string | null;
  readonly speedLandFt: number;
  readonly xpCurrent?: number | null;
  readonly xpMax?: number | null;
  readonly hpCurrent: number;
  readonly hpMax: number;
  readonly hpTemp?: number;
  readonly hpNonlethal?: number;
  readonly ac: number;
  readonly acTouch: number;
  readonly acFlatFooted: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly initiative: number;
  readonly bab: number;
  readonly cmb: number;
  readonly cmd: number;
  readonly cmdFlatFooted: number;
  readonly meleeAttackBonus: number;
  readonly rangedAttackBonus: number;
  readonly abilities: readonly SheetAbilityInput[];
  readonly skills: readonly SheetSkillInput[];
  readonly conditions?: readonly SheetConditionInput[];
  readonly buffs?: readonly SheetBuffInput[];
  readonly spellbooks?: readonly SheetSpellbookInput[];
  readonly strikes?: StrikesPartContext | null;
  readonly stanceDock?: RollOptionsDockViewModel | null;
  readonly uiState?: CharacterSheetUiState;
}

export interface NeededConcentrationRow {
  readonly label: string;
  readonly dc: number;
  readonly rollNeeded: number | null;
  readonly display: string;
  readonly alwaysSucceeds: boolean;
}

/**
 * Computes PF1e RAW Concentration DC checks for a given caster bonus and spell level.
 * Uses CRB p. 206 formulas (including exact 10 + damage + SL injury rule).
 */
export function computeNeededConcentrationRolls(
  concentrationBonus: number,
  spellLevel: number,
): readonly NeededConcentrationRow[] {
  const sl = Math.max(0, Math.trunc(spellLevel));
  const specs: ReadonlyArray<{ readonly label: string; readonly dc: number }> = [
    { label: "Defensive Casting", dc: 15 + 2 * sl },
    { label: "Entangled", dc: 15 + sl },
    { label: "Vigorous Motion", dc: 15 + sl },
    { label: "Violent Motion", dc: 20 + sl },
    { label: "Weather (Blinding Rain / Sleet)", dc: 5 + sl },
    { label: "Wind-Driven Hail / Dust", dc: 10 + sl },
    { label: "Grappled / Pinned (vs CMD +10)", dc: 10 + sl },
  ];

  return Object.freeze(
    specs.map((spec) => {
      const needed = spec.dc - concentrationBonus;
      if (needed <= 1) {
        return Object.freeze({
          label: spec.label,
          dc: spec.dc,
          rollNeeded: 1,
          display: "Always succeeds",
          alwaysSucceeds: true,
        });
      }
      if (needed > 20) {
        return Object.freeze({
          label: spec.label,
          dc: spec.dc,
          rollNeeded: null,
          display: `Impossible (DC ${spec.dc})`,
          alwaysSucceeds: false,
        });
      }
      return Object.freeze({
        label: spec.label,
        dc: spec.dc,
        rollNeeded: needed,
        display: `${needed}+ (DC ${spec.dc})`,
        alwaysSucceeds: false,
      });
    }),
  );
}

export interface SheetSkillRowView {
  readonly key: string;
  readonly name: string;
  readonly totalFormatted: string;
  readonly ranks: number;
  readonly classSkill: boolean;
  readonly trainedOnly: boolean;
  readonly usedMasterRanks: boolean;
  readonly negative: boolean;
}

export interface SheetSpellLevelGroupView {
  readonly level: number;
  readonly label: string;
  readonly dcLabel: string | null;
  readonly spells: readonly SheetSpellEntryInput[];
}

export interface SheetSpellbookView {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
  readonly casterLevel: number;
  readonly concentrationBonus: number;
  readonly concentrationFormatted: string;
  readonly rangeCloseFt: number;
  readonly rangeMediumFt: number;
  readonly rangeLongFt: number;
  readonly levelGroups: readonly SheetSpellLevelGroupView[];
  readonly neededConcentration: readonly NeededConcentrationRow[];
}

export interface CharacterSheetContext {
  readonly name: string;
  readonly monogram: string;
  readonly portraitImg: string | null;
  readonly raceName: string;
  readonly subtypes: readonly string[];
  readonly classSummary: string;
  readonly level: number;
  readonly alignment: string;
  readonly deity: string | null;
  readonly speedLabel: string;
  readonly hasXp: boolean;
  readonly xpCurrent: number;
  readonly xpMax: number;
  readonly xpPct: number;
  readonly headerSidebar: boolean;
  readonly activeTab: CharacterSheetTabId;
  readonly isSummaryTab: boolean;
  readonly isCombatTab: boolean;
  readonly isBuffsTab: boolean;
  readonly isSpellsTab: boolean;
  readonly tabs: ReadonlyArray<{
    readonly id: CharacterSheetTabId;
    readonly label: string;
    readonly active: boolean;
  }>;
  readonly hp: {
    readonly current: number;
    readonly max: number;
    readonly temp: number;
    readonly nonlethal: number;
    readonly pct: number;
    readonly status: "healthy" | "bloodied" | "critical";
  };
  readonly defenses: {
    readonly ac: number;
    readonly touch: number;
    readonly flatFooted: number;
    readonly fortFormatted: string;
    readonly refFormatted: string;
    readonly willFormatted: string;
    readonly initFormatted: string;
    readonly babFormatted: string;
    readonly cmbFormatted: string;
    readonly cmd: number;
    readonly cmdFlatFooted: number;
    readonly meleeFormatted: string;
    readonly rangedFormatted: string;
  };
  readonly abilities: ReadonlyArray<{
    readonly key: AbilityKey;
    readonly labelShort: string;
    readonly total: number;
    readonly modFormatted: string;
    readonly damaged: boolean;
  }>;
  readonly summarySkills: readonly SheetSkillRowView[];
  readonly allSkills: readonly SheetSkillRowView[];
  readonly conditionsExpanded: boolean;
  readonly conditions: readonly SheetConditionInput[];
  readonly activeConditions: readonly SheetConditionInput[];
  readonly buffs: readonly SheetBuffInput[];
  readonly activeBuffCount: number;
  readonly hasSpellbooks: boolean;
  readonly spellbooks: readonly SheetSpellbookView[];
  readonly activeSpellbook: SheetSpellbookView | null;
  readonly concentrationOpen: boolean;
  readonly inspectedStatKey: string | null;
  readonly strikes: StrikesPartContext | null;
  readonly stanceDock: RollOptionsDockViewModel | null;
}

function ordinalSpellLevel(level: number): string {
  if (level === 0) return "0-Level (Cantrips / Orisons)";
  if (level === 1) return "1st Level";
  if (level === 2) return "2nd Level";
  if (level === 3) return "3rd Level";
  return `${level}th Level`;
}

function buildMonogram(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "PF";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

export function prepareCharacterSheetContext(
  input: PrepareCharacterSheetInput,
): CharacterSheetContext {
  const ui = input.uiState ?? createCharacterSheetUiState();
  const hasXp =
    typeof input.xpCurrent === "number" &&
    typeof input.xpMax === "number" &&
    input.xpMax > 0;
  const xpCurrent = hasXp ? Math.max(0, Math.trunc(input.xpCurrent!)) : 0;
  const xpMax = hasXp ? Math.max(1, Math.trunc(input.xpMax!)) : 0;
  const xpPct = hasXp ? Math.max(0, Math.min(100, Math.round((xpCurrent / xpMax) * 100))) : 0;

  const hpMax = Math.max(1, Math.trunc(input.hpMax));
  const hpCurrent = Math.trunc(input.hpCurrent);
  const hpPct = Math.max(0, Math.min(100, Math.round((hpCurrent / hpMax) * 100)));
  const hpStatus: "healthy" | "bloodied" | "critical" =
    hpPct <= 25 ? "critical" : hpPct <= 50 ? "bloodied" : "healthy";

  const abilities = Object.freeze(
    input.abilities.map((ab) =>
      Object.freeze({
        key: ab.key,
        labelShort: ab.labelShort,
        total: Math.trunc(ab.total),
        modFormatted: formatSignedBonus(ab.mod),
        damaged: Boolean(ab.damaged),
      }),
    ),
  );

  // Alt-Sheet Familiar Link Mode: substitute master's ranks when higher
  const allSkills: SheetSkillRowView[] = input.skills.map((sk) => {
    let total = sk.total;
    let ranks = sk.ranks;
    let usedMasterRanks = false;
    if (
      ui.familiarLinkMode === "familiar" &&
      typeof sk.masterRanks === "number" &&
      sk.masterRanks > sk.ranks
    ) {
      const classBonusGain = sk.ranks === 0 && sk.masterRanks > 0 && sk.classSkill ? 3 : 0;
      total = sk.total - sk.ranks + sk.masterRanks + classBonusGain;
      ranks = sk.masterRanks;
      usedMasterRanks = true;
    }
    return Object.freeze({
      key: sk.key,
      name: sk.name,
      totalFormatted: formatSignedBonus(total),
      ranks,
      classSkill: Boolean(sk.classSkill),
      trainedOnly: Boolean(sk.trainedOnly),
      usedMasterRanks,
      negative: total < 0,
    });
  });

  const pinnedOrTrained = allSkills.filter((_, idx) => {
    const raw = input.skills[idx]!;
    return Boolean(raw.pinned) || raw.ranks > 0;
  });
  const summarySkills = Object.freeze(
    pinnedOrTrained.length > 0 ? pinnedOrTrained : allSkills.slice(0, 8),
  );

  const conditions = Object.freeze([...(input.conditions ?? [])]);
  const activeConditions = Object.freeze(conditions.filter((c) => c.active));

  const query = ui.searchQuery.trim().toLowerCase();
  const buffs = Object.freeze(
    (input.buffs ?? []).filter((b) =>
      query.length === 0 ? true : b.name.toLowerCase().includes(query),
    ),
  );
  const activeBuffCount = (input.buffs ?? []).filter((b) => b.active).length;

  const rawBooks = input.spellbooks ?? [];
  const chosenBookId =
    ui.activeSpellbookId && rawBooks.some((b) => b.id === ui.activeSpellbookId)
      ? ui.activeSpellbookId
      : (rawBooks[0]?.id ?? null);

  const spellbooks: SheetSpellbookView[] = rawBooks.map((book) => {
    const byLevel = new Map<number, SheetSpellEntryInput[]>();
    for (const sp of book.spells) {
      if (query.length > 0 && !sp.name.toLowerCase().includes(query)) continue;
      const arr = byLevel.get(sp.level) ?? [];
      arr.push(sp);
      byLevel.set(sp.level, arr);
    }
    const levels = [...byLevel.keys()].sort((a, b) => a - b);
    const levelGroups: SheetSpellLevelGroupView[] = levels.map((lvl) => {
      const list = byLevel.get(lvl)!;
      const firstDc = list.find((s) => typeof s.dc === "number")?.dc ?? null;
      return Object.freeze({
        level: lvl,
        label: ordinalSpellLevel(lvl),
        dcLabel: firstDc !== null ? `DC ${firstDc}` : null,
        spells: Object.freeze(list),
      });
    });

    const highestLevel = levels.length > 0 ? levels[levels.length - 1]! : 1;
    return Object.freeze({
      id: book.id,
      label: book.label,
      active: book.id === chosenBookId,
      casterLevel: book.casterLevel,
      concentrationBonus: book.concentrationBonus,
      concentrationFormatted: formatSignedBonus(book.concentrationBonus),
      rangeCloseFt: 25 + Math.floor(book.casterLevel / 2) * 5,
      rangeMediumFt: 100 + book.casterLevel * 10,
      rangeLongFt: 400 + book.casterLevel * 40,
      levelGroups: Object.freeze(levelGroups),
      neededConcentration: computeNeededConcentrationRolls(
        book.concentrationBonus,
        highestLevel,
      ),
    });
  });

  const activeSpellbook = spellbooks.find((b) => b.active) ?? null;
  const visibleTabs = CHARACTER_SHEET_TABS.filter((t) =>
    t.id === "spells" ? spellbooks.length > 0 : true,
  ).map((t) =>
    Object.freeze({
      id: t.id,
      label: t.label,
      active: t.id === ui.activeTab,
    }),
  );

  return Object.freeze({
    name: input.name,
    monogram: input.monogram ?? buildMonogram(input.name),
    portraitImg: input.portraitImg ?? null,
    raceName: input.raceName,
    subtypes: Object.freeze([...(input.subtypes ?? [])]),
    classSummary: input.classSummary,
    level: input.level,
    alignment: input.alignment,
    deity: input.deity ?? null,
    speedLabel: `${input.speedLandFt} ft Land`,
    hasXp,
    xpCurrent,
    xpMax,
    xpPct,
    headerSidebar: ui.headerSidebar,
    activeTab: ui.activeTab,
    isSummaryTab: ui.activeTab === "summary",
    isCombatTab: ui.activeTab === "combat",
    isBuffsTab: ui.activeTab === "buffs",
    isSpellsTab: ui.activeTab === "spells",
    tabs: Object.freeze(visibleTabs),
    hp: Object.freeze({
      current: hpCurrent,
      max: hpMax,
      temp: Math.max(0, Math.trunc(input.hpTemp ?? 0)),
      nonlethal: Math.max(0, Math.trunc(input.hpNonlethal ?? 0)),
      pct: hpPct,
      status: hpStatus,
    }),
    defenses: Object.freeze({
      ac: Math.trunc(input.ac),
      touch: Math.trunc(input.acTouch),
      flatFooted: Math.trunc(input.acFlatFooted),
      fortFormatted: formatSignedBonus(input.fort),
      refFormatted: formatSignedBonus(input.ref),
      willFormatted: formatSignedBonus(input.will),
      initFormatted: formatSignedBonus(input.initiative),
      babFormatted: formatSignedBonus(input.bab),
      cmbFormatted: formatSignedBonus(input.cmb),
      cmd: Math.trunc(input.cmd),
      cmdFlatFooted: Math.trunc(input.cmdFlatFooted),
      meleeFormatted: formatSignedBonus(input.meleeAttackBonus),
      rangedFormatted: formatSignedBonus(input.rangedAttackBonus),
    }),
    abilities,
    summarySkills,
    allSkills: Object.freeze(allSkills),
    conditionsExpanded: ui.conditionsExpanded,
    conditions,
    activeConditions,
    buffs,
    activeBuffCount,
    hasSpellbooks: spellbooks.length > 0,
    spellbooks: Object.freeze(spellbooks),
    activeSpellbook,
    concentrationOpen: ui.concentrationOpen,
    inspectedStatKey: ui.inspectedStatKey,
    strikes: input.strikes ?? null,
    stanceDock: input.stanceDock ?? null,
  });
}
