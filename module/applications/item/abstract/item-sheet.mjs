import * as PF1CONST from "../../../const.mjs";
import {
  BONUS_TYPE_CATALOG,
  CHOICE_SET_QUERY_CATALOG,
  COMMON_CONDITIONS,
  COMMON_RESOURCE_POOLS,
  CONDITION_PRESET_GROUPS,
  DAMAGE_DICE_CATEGORIES,
  DAMAGE_DICE_SELECTORS,
  DR_BYPASS_TRAITS,
  ENERGY_TYPES,
  STAT_REPLACEMENT_TARGETS,
  TARGET_CATALOG_GROUPS,
  compileEffectDraftToRule,
  convertLegacyChangesAtomically,
  createDefaultSaveDCSpec,
  createEmptyEffectDraft,
  decompileRuleToEffectDraft,
  formatEffectPlainEnglish,
  validateFormulaSyntax,
} from "../../../ux-next/item-authoring/index.ts";
import { validateRuleElement } from "../../../rules/index.ts";

/* Modified by PF1e-Next (2026-12-25): added Guided Effects Tab UI (Phase 1B), nameless draft editing, flag-rule reconciliation, and atomic legacy conversion. */

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

const EFFECTS_EXCLUDED_ITEM_TYPES = new Set(["container", "spellcasting", "skill"]);
const PASSIVE_RULES_GATED_ITEM_TYPES = new Set(["spell", "consumable", "ammo"]);

export const EFFECT_PALETTE_CARDS = Object.freeze([
  {
    cardKind: "bonus",
    label: "Bonus or Penalty",
    description: "Add a typed bonus or penalty to AC, saves, attacks, skills, or abilities",
    railClass: "rail-bonus",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "damage-dice",
    label: "Extra Damage Dice",
    description: "Add elemental, precision, bleed, or extra weapon damage dice",
    railClass: "rail-bonus",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "resistance-dr",
    label: "Resistance, DR, or Immunity",
    description: "Damage reduction, energy resistance, immunity, vulnerability, or hardness",
    railClass: "rail-defense",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "stat-replacement",
    label: "Swap Ability Score",
    description: "Use one ability modifier in place of another for AC, saves, attacks, or skills",
    railClass: "rail-bonus",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "toggle-mode",
    label: "Toggleable Mode / Stance",
    description: "Add a combat stance or toggleable mode to the Combat Dock",
    railClass: "rail-mode",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "activated-power",
    label: "Activated Power / Spell",
    description: "X/day power, charges, or spell link with Save DC and duration",
    railClass: "rail-mode",
    allowedOnPassiveGated: true,
  },
  {
    cardKind: "critical-spec",
    label: "Critical Hit Upgrade",
    description: "Expand threat range, multiplier, confirmation bonus, or on-crit condition",
    railClass: "rail-bonus",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "aura",
    label: "Aura",
    description: "Emanation or cone affecting allies or enemies within a radius",
    railClass: "rail-defense",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "action-trigger",
    label: "On-Hit / Reactive Trigger",
    description: "Trigger a free maneuver, condition, extra damage, or reaction",
    railClass: "rail-mode",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "grant-item",
    label: "Grant Feat, Spell, or Item",
    description: "Automatically grant a linked feat, ability, or item",
    railClass: "rail-bonus",
    allowedOnPassiveGated: false,
  },
  {
    cardKind: "choice-prompt",
    label: "Add Player Choice",
    description: "Prompt for energy type, weapon, skill, or bane foe on acquire",
    railClass: "rail-mode",
    allowedOnPassiveGated: false,
  },
]);

const ABILITY_OPTIONS = Object.freeze([
  { value: "str", label: "Strength" },
  { value: "dex", label: "Dexterity" },
  { value: "con", label: "Constitution" },
  { value: "int", label: "Intelligence" },
  { value: "wis", label: "Wisdom" },
  { value: "cha", label: "Charisma" },
]);

const ABILITY_MULTIPLIER_OPTIONS = Object.freeze([
  { value: "0.5", label: "Half (0.5×)" },
  { value: "1", label: "Full (1×)" },
  { value: "1.5", label: "1.5×" },
  { value: "2", label: "Double (2×)" },
]);

const LEVEL_SOURCE_OPTIONS = Object.freeze([
  { value: "character", label: "Character Level" },
  { value: "class", label: "Named Class Level" },
  { value: "item", label: "This Item's Level" },
  { value: "caster", label: "Caster Level" },
  { value: "bab", label: "Base Attack Bonus" },
]);

const LEVEL_LINEAR_MULT_OPTIONS = Object.freeze([
  { value: "0.5", label: "Half (½×)" },
  { value: "1", label: "Direct (1×)" },
  { value: "2", label: "Double (2×)" },
]);

const DIE_SIZE_OPTIONS = Object.freeze(["d2", "d3", "d4", "d6", "d8", "d10", "d12"]);

const FORMULA_VARIABLE_CHIPS = Object.freeze([
  { label: "Str Mod", token: "@abilities.str.mod" },
  { label: "Dex Mod", token: "@abilities.dex.mod" },
  { label: "Con Mod", token: "@abilities.con.mod" },
  { label: "Int Mod", token: "@abilities.int.mod" },
  { label: "Wis Mod", token: "@abilities.wis.mod" },
  { label: "Cha Mod", token: "@abilities.cha.mod" },
  { label: "Char Level", token: "@attributes.hd.total" },
  { label: "Class Level", token: "@classes.fighter.level" },
  { label: "BAB", token: "@attributes.bab.total" },
  { label: "Caster Level", token: "@cl" },
]);

const SAVE_TYPE_OPTIONS = Object.freeze([
  { value: "fort", label: "Fortitude" },
  { value: "ref", label: "Reflex" },
  { value: "will", label: "Will" },
]);

const SAVE_SCALING_OPTIONS = Object.freeze([
  { value: "half-character-level", label: "Half Character Level" },
  { value: "half-class-level", label: "Half Class Level" },
  { value: "item-level", label: "Item Level" },
  { value: "spell-level", label: "Spell Level" },
  { value: "fixed", label: "Fixed DC" },
  { value: "custom", label: "Custom Formula" },
]);

const PLACEMENT_OPTIONS = Object.freeze([
  { value: "combat-dock", label: "Combat Dock" },
  { value: "sheet-actions", label: "Sheet Actions" },
  { value: "roll-dialog", label: "Roll Dialog" },
  { value: "hidden", label: "Hidden" },
]);

const TOGGLE_ACTION_COST_OPTIONS = Object.freeze([
  { value: "passive", label: "Passive" },
  { value: "free", label: "Free Action" },
  { value: "swift", label: "Swift Action" },
  { value: "move", label: "Move Action" },
  { value: "standard", label: "Standard Action" },
]);

const ACTIVATION_ACTION_COST_OPTIONS = Object.freeze([
  { value: "standard", label: "Standard Action" },
  { value: "move", label: "Move Action" },
  { value: "swift", label: "Swift Action" },
  { value: "free", label: "Free Action" },
  { value: "immediate", label: "Immediate Action" },
  { value: "full-round", label: "Full-Round Action" },
]);

const DURATION_UNIT_OPTIONS = Object.freeze([
  { value: "round", label: "Rounds" },
  { value: "minute", label: "Minutes" },
  { value: "hour", label: "Hours" },
  { value: "day", label: "Days" },
  { value: "concentration", label: "Concentration" },
  { value: "permanent", label: "Permanent" },
]);

const TARGET_SCOPE_OPTIONS = Object.freeze([
  { value: "self", label: "Self" },
  { value: "touched", label: "Touched" },
  { value: "allies", label: "Allies" },
  { value: "enemies", label: "Enemies" },
  { value: "targeted", label: "Targeted Creature(s)" },
  { value: "area", label: "Area" },
]);

const TRIGGER_EVENT_OPTIONS = Object.freeze([
  { value: "on-attack", label: "On Attack" },
  { value: "on-hit", label: "On Hit" },
  { value: "on-crit", label: "On Critical Hit" },
  { value: "on-miss", label: "On Miss" },
  { value: "on-save-roll", label: "On Save Roll" },
  { value: "on-save-fail", label: "On Failed Save" },
  { value: "on-save-pass", label: "On Passed Save" },
  { value: "on-damaged", label: "When Damaged" },
  { value: "on-turn-start", label: "Turn Start" },
  { value: "on-turn-end", label: "Turn End" },
]);

const TRIGGER_ACTION_COST_OPTIONS = Object.freeze([
  { value: "none", label: "No Action" },
  { value: "free", label: "Free Action" },
  { value: "immediate", label: "Immediate Action" },
  { value: "swift", label: "Swift Action" },
]);

const TRIGGER_OUTCOME_KIND_OPTIONS = Object.freeze([
  { value: "apply-condition", label: "Apply Condition" },
  { value: "free-maneuver", label: "Free Combat Maneuver" },
  { value: "apply-damage", label: "Deal Extra Damage" },
  { value: "modify-save-damage", label: "Modify Save Damage" },
  { value: "prompt-reaction", label: "Prompt Reaction" },
  { value: "maintain-concentration", label: "Maintain Concentration" },
]);

const MANEUVER_OPTIONS = Object.freeze([
  { value: "grab", label: "Grab" },
  { value: "trip", label: "Trip" },
  { value: "bull-rush", label: "Bull Rush" },
  { value: "disarm", label: "Disarm" },
  { value: "sunder", label: "Sunder" },
  { value: "dirty-trick", label: "Dirty Trick" },
]);

const AURA_AFFECTS_OPTIONS = Object.freeze([
  { value: "self-and-allies", label: "Self & Allies" },
  { value: "allies", label: "Allies Only" },
  { value: "enemies", label: "Enemies Only" },
  { value: "all", label: "All Creatures" },
]);

const AURA_POWER_TYPE_OPTIONS = Object.freeze([
  { value: "Ex", label: "Extraordinary (Ex)" },
  { value: "Su", label: "Supernatural (Su)" },
  { value: "Sp", label: "Spell-Like (Sp)" },
  { value: "spell", label: "Spell" },
  { value: "magic-item", label: "Magic Item" },
  { value: "mundane", label: "Mundane" },
]);

const RESISTANCE_KIND_OPTIONS = Object.freeze([
  { value: "dr", label: "DR" },
  { value: "energy-resistance", label: "Energy Resist" },
  { value: "immunity", label: "Immunity" },
  { value: "vulnerability", label: "Vulnerability" },
  { value: "hardness", label: "Hardness" },
]);

const ABILITY_TYPE_SELECT_OPTIONS = Object.freeze([
  { value: "na", label: "None" },
  { value: "ex", label: "Extraordinary (Ex)" },
  { value: "su", label: "Supernatural (Su)" },
  { value: "sp", label: "Spell-Like (Sp)" },
]);

/**
 * Check whether an item type is eligible for the Guided Effects tab.
 *
 * @param {object | null | undefined} item
 * @returns {boolean}
 */
export function isItemEligibleForEffectsTab(item) {
  const type = item?.type;
  if (!type || EFFECTS_EXCLUDED_ITEM_TYPES.has(type)) return false;
  return true;
}

/**
 * Check whether passive modifier rules are gated on this item type
 * (spell, consumable, ammo, or legacy loot ammo).
 *
 * @param {object | null | undefined} item
 * @returns {boolean}
 */
export function isPassiveRulesGatedItem(item) {
  const type = item?.type;
  if (!type) return false;
  if (PASSIVE_RULES_GATED_ITEM_TYPES.has(type)) return true;
  if (type === "loot" && item.system?.subType === "ammo") return true;
  return false;
}

/**
 * Check whether an item has a Magic Item Forge tab (`weapon`, or `equipment` armor/shield).
 *
 * @param {object | null | undefined} item
 * @returns {boolean}
 */
export function isItemForgeEligible(item) {
  if (!item) return false;
  if (item.type === "weapon") return true;
  if (item.type === "equipment" && ["armor", "shield"].includes(item.system?.subType)) return true;
  return false;
}

/**
 * Detect whether a Rule Element was emitted by the Magic Item Forge (`forge:*`).
 *
 * @param {object | null | undefined} rule
 * @returns {boolean}
 */
export function isForgeGeneratedRule(rule) {
  if (!rule || typeof rule !== "object") return false;
  if (typeof rule.id === "string" && rule.id.startsWith("forge:")) return true;
  if (typeof rule.sourceTag === "string" && rule.sourceTag.startsWith("forge:")) return true;
  return false;
}

/**
 * Resolve semantic left-rail CSS class for an Effect Card row.
 *
 * @param {string} cardKind
 * @param {boolean} isFromForge
 * @returns {string}
 */
export function getEffectRailClass(cardKind, isFromForge) {
  if (isFromForge) return "rail-forge";
  switch (cardKind) {
    case "toggle-mode":
    case "activated-power":
    case "action-trigger":
    case "choice-prompt":
      return "rail-mode";
    case "resistance-dr":
    case "aura":
      return "rail-defense";
    default:
      return "rail-bonus";
  }
}

/**
 * Read effective authored rules for an item by deduplicating `flags["pf1-next"].rules`
 * (flag precedence) with `system.rules`, mirroring `mergeDeduplicatedItemRules`.
 *
 * @param {object} item
 * @returns {object[]}
 */
export function getItemAuthoredRules(item) {
  const flagRules = Array.isArray(item?.flags?.["pf1-next"]?.rules) ? item.flags["pf1-next"].rules : [];
  const sysRules = Array.isArray(item?.system?.rules) ? item.system.rules : [];

  if (flagRules.length === 0) return sysRules.filter(Boolean).map((r) => structuredClone(r));
  if (sysRules.length === 0) return flagRules.filter(Boolean).map((r) => structuredClone(r));

  const merged = [];
  const seenIds = new Set();

  for (const rule of flagRules) {
    if (!rule) continue;
    const id = typeof rule.id === "string" && rule.id.length > 0 ? rule.id : null;
    if (id) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    merged.push(structuredClone(rule));
  }

  for (const rule of sysRules) {
    if (!rule) continue;
    const id = typeof rule.id === "string" && rule.id.length > 0 ? rule.id : null;
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    merged.push(structuredClone(rule));
  }

  return merged;
}

/**
 * Build an explicit `item.update` payload for `system.rules` that also reconciles/clears
 * superseded `flags["pf1-next"].rules` entries so stale flag rules never shadow edits.
 *
 * @param {object} item
 * @param {object[]} nextRules
 * @returns {Record<string, unknown>}
 */
export function buildEffectsRulesUpdatePayload(item, nextRules) {
  const updateData = {
    "system.rules": nextRules.map((r) => structuredClone(r)),
  };
  const existingFlagRules = item?.flags?.["pf1-next"]?.rules;
  if (Array.isArray(existingFlagRules) && existingFlagRules.length > 0) {
    updateData["flags.pf1-next.rules"] = [];
  }
  return updateData;
}

/**
 * Build an `EffectPreviewContext` for an owned item, or `undefined` when unowned (`isolated`)
 * so unowned items render symbolic previews (`+CHA`, `Level Table`, `DC 10 + ½ Lvl + CHA`).
 *
 * @param {object} item
 * @returns {object | undefined}
 */
export function buildItemPreviewContext(item) {
  const actor = item?.actor;
  if (!actor) return;

  const actorSys = actor.system ?? {};
  const abilityMods = {};
  for (const key of ["str", "dex", "con", "int", "wis", "cha"]) {
    const mod = Number(actorSys.abilities?.[key]?.mod);
    if (Number.isFinite(mod)) abilityMods[key] = mod;
  }

  const classes = {};
  const actorClasses = actor.classes ?? {};
  for (const [tag, cls] of Object.entries(actorClasses)) {
    const lvl = Number(cls?.level);
    if (Number.isFinite(lvl)) classes[tag] = lvl;
  }

  const level = Number(actorSys.details?.level?.value ?? actorSys.attributes?.hd?.total ?? 1);
  const bab = Number(actorSys.attributes?.bab?.total ?? 0);
  const itemLevel = Number(item.system?.level ?? item.system?.cl ?? level);
  const casterLevel = Number(item.system?.cl ?? item.system?.effectiveCL ?? level);
  const choices = item.flags?.["pf1-next"]?.choices;

  return {
    abilityMods,
    classes,
    level: Number.isFinite(level) ? level : 1,
    bab: Number.isFinite(bab) ? bab : 0,
    itemLevel: Number.isFinite(itemLevel) ? itemLevel : 1,
    casterLevel: Number.isFinite(casterLevel) ? casterLevel : 1,
    ...(choices && typeof choices === "object" ? { choices } : {}),
  };
}

/**
 * Normalize legacy `item.system.changes` (Foundry TypedObjectField, Collection, or Array)
 * into a flat array of legacy change objects with stable IDs.
 *
 * @param {object} item
 * @returns {object[]}
 */
export function collectItemLegacyChanges(item) {
  const rawChanges = item?.system?.changes;
  if (Array.isArray(rawChanges)) {
    return rawChanges
      .filter((c) => c && typeof c === "object")
      .map((c, idx) => ({
        ...c,
        id: c.id ?? c._id ?? `chg-${idx + 1}`,
      }));
  }
  if (rawChanges && typeof rawChanges === "object") {
    return Object.entries(rawChanges)
      .filter(([, c]) => c && typeof c === "object")
      .map(([key, c]) => ({
        ...(typeof c.toObject === "function" ? c.toObject() : c),
        id: c.id ?? c._id ?? key,
      }));
  }
  if (item?.changes && typeof item.changes[Symbol.iterator] === "function") {
    return [...item.changes].map((c, idx) => ({
      ...(typeof c.toObject === "function" ? c.toObject() : c),
      id: c.id ?? c._id ?? `chg-${idx + 1}`,
    }));
  }
  return [];
}

/**
 * Build a single atomic `item.update` payload converting legacy `system.changes`
 * into validated `system.rules`, snapshotting `flags["pf1-next"].legacyBackup`,
 * reconciling `flags["pf1-next"].rules`, and removing only converted change IDs.
 *
 * @param {object} item
 * @returns {{ conversion: object, updateData: Record<string, unknown> }}
 */
export function buildLegacyConversionUpdatePayload(item) {
  const legacyChanges = collectItemLegacyChanges(item);
  const existingRules = getItemAuthoredRules(item);
  const conversion = convertLegacyChangesAtomically({
    id: item?.id ?? item?._id ?? null,
    name: item?.name ?? "Unnamed Item",
    system: {
      tag: item?.system?.tag,
      changes: legacyChanges,
      rules: existingRules,
    },
  });

  const updateData = buildEffectsRulesUpdatePayload(item, [...conversion.nextRules]);
  updateData["flags.pf1-next.legacyBackup"] = conversion.backupSnapshot;

  if (Array.isArray(item?.system?.changes)) {
    updateData["system.changes"] = [...conversion.remainingLegacyChanges];
  }
  else {
    const hasDelOperator = typeof _del !== "undefined";
    for (const changeId of conversion.convertedChangeIds) {
      if (hasDelOperator) {
        updateData[`system.changes.${changeId}`] = _del;
      }
      else {
        updateData[`system.changes.-=${changeId}`] = null;
      }
    }
  }

  return { conversion, updateData };
}

function slugifyOptionSegment(raw) {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "") || "custom-mode";
}

function parseOptionalNumber(raw) {
  if (raw === "" || raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function getDraftValueSpec(draft) {
  switch (draft.cardKind) {
    case "bonus":
      return draft.value;
    case "damage-dice":
      return draft.diceCount ?? { kind: "fixed", value: 1 };
    case "resistance-dr":
      return draft.value ?? { kind: "fixed", value: 5 };
    case "aura":
      return draft.radiusFt;
    default:
      return { kind: "fixed", value: 1 };
  }
}

function setDraftValueSpec(draft, nextValue) {
  switch (draft.cardKind) {
    case "bonus":
      return { ...draft, value: nextValue };
    case "damage-dice":
      return { ...draft, diceCount: nextValue };
    case "resistance-dr":
      return { ...draft, value: nextValue };
    case "aura":
      return { ...draft, radiusFt: nextValue };
    default:
      return draft;
  }
}

function buildDefaultValueSpecForMode(mode) {
  switch (mode) {
    case "ability":
      return { kind: "ability", ability: "cha", multiplier: 1, minFloor: null, maxCap: null };
    case "level":
      return { kind: "level", source: "character", subMode: "linear", multiplier: 1, offset: 0 };
    case "save-dc":
      return createDefaultSaveDCSpec();
    case "custom-formula":
      return { kind: "custom-formula", formula: "1", minFloor: null, maxCap: null };
    case "fixed":
    default:
      return { kind: "fixed", value: 1 };
  }
}

function getDraftSaveRef(draft) {
  if (draft.cardKind === "activated-power") return draft.activation?.save ?? null;
  if (draft.cardKind === "critical-spec") return draft.onCritApplyCondition?.save ?? null;
  if (draft.cardKind === "action-trigger" && draft.outcome?.kind === "apply-condition") {
    return draft.outcome.save ?? null;
  }
  return null;
}

function setDraftSaveRef(draft, nextSave) {
  if (draft.cardKind === "activated-power") {
    return {
      ...draft,
      activation: {
        actionCost: "standard",
        usesMode: "per-day",
        usesMax: 1,
        ...draft.activation,
        save: nextSave,
      },
    };
  }
  if (draft.cardKind === "critical-spec") {
    if (!draft.onCritApplyCondition) return draft;
    return {
      ...draft,
      onCritApplyCondition: {
        ...draft.onCritApplyCondition,
        save: nextSave,
      },
    };
  }
  if (draft.cardKind === "action-trigger" && draft.outcome?.kind === "apply-condition") {
    return {
      ...draft,
      outcome: {
        ...draft.outcome,
        save: nextSave,
      },
    };
  }
  return draft;
}

/**
 * Pure immutable field mutation helper for nameless Effects-tab draft inputs.
 * Preserves opaque `metadata` on every edit.
 *
 * @param {object} draft
 * @param {string} field
 * @param {unknown} rawValue
 * @param {object} [meta]
 * @returns {object}
 */
export function applyEffectDraftFieldMutation(draft, field, rawValue, meta = {}) {
  const strVal = rawValue === null || rawValue === undefined ? "" : String(rawValue);

  if (field === "label") {
    const next = { ...draft, label: strVal };
    if (draft.cardKind === "toggle-mode" && strVal.trim().length > 0) {
      next.option = `self:option:${slugifyOptionSegment(strVal)}`;
    }
    else if (draft.cardKind === "aura" && strVal.trim().length > 0) {
      next.slug = slugifyOptionSegment(strVal);
    }
    return next;
  }

  // Condition spec mutations
  if (field === "conditions.combinator") {
    return {
      ...draft,
      conditions: { ...draft.conditions, combinator: strVal === "or" ? "or" : "and" },
    };
  }
  if (field === "conditions.rulesetScope") {
    return {
      ...draft,
      conditions: { ...draft.conditions, rulesetScope: strVal || "always" },
    };
  }
  if (field.startsWith("condition.")) {
    const clauseIdx = Number(meta.clauseIndex);
    if (!Number.isInteger(clauseIdx) || clauseIdx < 0 || clauseIdx >= draft.conditions.clauses.length) {
      return draft;
    }
    const clauses = [...draft.conditions.clauses];
    const current = clauses[clauseIdx];
    const sub = field.slice("condition.".length);
    if (sub === "kind") {
      switch (strVal) {
        case "item-toggle":
          clauses[clauseIdx] = { kind: "item-toggle", optionSlug: meta.defaultToggleSlug || "self:option:custom-mode", state: "on" };
          break;
        case "target-marked":
          clauses[clauseIdx] = { kind: "target-marked", markSlug: "smite-evil", label: "Smite Evil" };
          break;
        case "target-choice":
          clauses[clauseIdx] = { kind: "target-choice", choiceFlag: meta.defaultChoiceFlag || "foe" };
          break;
        case "save-against":
          clauses[clauseIdx] = { kind: "save-against", descriptor: "fear" };
          break;
        case "preset":
        default:
          clauses[clauseIdx] = { kind: "preset", presetId: "state-flanking" };
          break;
      }
    }
    else if (sub === "presetId" && current.kind === "preset") {
      clauses[clauseIdx] = { ...current, presetId: strVal };
    }
    else if (sub === "optionSlug" && current.kind === "item-toggle") {
      clauses[clauseIdx] = { ...current, optionSlug: strVal };
    }
    else if (sub === "state" && current.kind === "item-toggle") {
      clauses[clauseIdx] = { ...current, state: strVal === "off" ? "off" : "on" };
    }
    else if (sub === "markSlug" && current.kind === "target-marked") {
      clauses[clauseIdx] = { ...current, markSlug: strVal };
    }
    else if (sub === "choiceFlag" && current.kind === "target-choice") {
      clauses[clauseIdx] = { ...current, choiceFlag: strVal };
    }
    else if (sub === "descriptor" && current.kind === "save-against") {
      clauses[clauseIdx] = { ...current, descriptor: strVal };
    }
    return { ...draft, conditions: { ...draft.conditions, clauses } };
  }

  // ValueSpec mutations
  if (field.startsWith("value.")) {
    const val = getDraftValueSpec(draft);
    const sub = field.slice("value.".length);
    if (sub === "fixed") {
      const n = Number(strVal);
      return setDraftValueSpec(draft, { kind: "fixed", value: Number.isFinite(n) ? n : 0 });
    }
    if (sub === "ability" && val.kind === "ability") {
      return setDraftValueSpec(draft, { ...val, ability: strVal });
    }
    if (sub === "multiplier" && val.kind === "ability") {
      const n = Number(strVal);
      return setDraftValueSpec(draft, { ...val, multiplier: [0.5, 1, 1.5, 2].includes(n) ? n : 1 });
    }
    if (sub === "minFloor" && (val.kind === "ability" || val.kind === "level" || val.kind === "custom-formula")) {
      return setDraftValueSpec(draft, { ...val, minFloor: parseOptionalNumber(strVal) });
    }
    if (sub === "maxCap" && (val.kind === "ability" || val.kind === "level" || val.kind === "custom-formula")) {
      return setDraftValueSpec(draft, { ...val, maxCap: parseOptionalNumber(strVal) });
    }
    if (sub === "levelSource" && val.kind === "level") {
      return setDraftValueSpec(draft, { ...val, source: strVal });
    }
    if (sub === "classTag" && val.kind === "level") {
      return setDraftValueSpec(draft, { ...val, classTag: strVal.trim() });
    }
    if (sub === "levelMultiplier" && val.kind === "level" && val.subMode === "linear") {
      const n = Number(strVal);
      return setDraftValueSpec(draft, { ...val, multiplier: [0.5, 1, 2].includes(n) ? n : 1 });
    }
    if (sub === "levelOffset" && val.kind === "level" && val.subMode === "linear") {
      const n = Number(strVal);
      return setDraftValueSpec(draft, { ...val, offset: Number.isFinite(n) ? n : 0 });
    }
    if (sub === "baseValue" && val.kind === "level" && val.subMode === "every-n") {
      const n = Number(strVal);
      return setDraftValueSpec(draft, { ...val, baseValue: Number.isFinite(n) ? n : 0 });
    }
    if (sub === "stepValue" && val.kind === "level" && val.subMode === "every-n") {
      const n = Number(strVal);
      return setDraftValueSpec(draft, { ...val, stepValue: Number.isFinite(n) ? n : 1 });
    }
    if (sub === "everyN" && val.kind === "level" && val.subMode === "every-n") {
      const n = Math.max(1, Math.floor(Number(strVal) || 1));
      return setDraftValueSpec(draft, { ...val, everyN: n });
    }
    if (sub === "indexing" && val.kind === "level" && val.subMode === "every-n") {
      return setDraftValueSpec(draft, { ...val, indexing: strVal === "zero-based" ? "zero-based" : "one-based" });
    }
    if (
      (sub === "bracketStart" || sub === "bracketEnd" || sub === "bracketValue")
      && val.kind === "level"
      && val.subMode === "table"
    ) {
      const bIdx = Number(meta.bracketIndex);
      if (!Number.isInteger(bIdx) || bIdx < 0 || bIdx >= val.brackets.length) return draft;
      const brackets = val.brackets.map((b) => ({ ...b }));
      const row = brackets[bIdx];
      switch (sub) {
        case "bracketStart": {
          const parsed = parseOptionalNumber(strVal);
          if (parsed === null) delete row.start;
          else row.start = parsed;

          break;
        }
        case "bracketEnd": {
          const parsed = parseOptionalNumber(strVal);
          if (parsed === null) delete row.end;
          else row.end = parsed;

          break;
        }
        case "bracketValue": {
          const n = Number(strVal);
          row.value = Number.isFinite(n) ? n : 0;

          break;
        }
      // No default
      }
      return setDraftValueSpec(draft, { ...val, brackets });
    }
    if (sub === "formula") {
      const minFloor = val.kind === "custom-formula" ? val.minFloor : null;
      const maxCap = val.kind === "custom-formula" ? val.maxCap : null;
      return setDraftValueSpec(draft, { kind: "custom-formula", formula: strVal, minFloor, maxCap });
    }
    return draft;
  }

  const boolVal = typeof meta.checked === "boolean" ? meta.checked : (rawValue === true || rawValue === "true");

  // Save DC helper mutations
  if (field.startsWith("save.")) {
    const sub = field.slice("save.".length);
    const currentSave = getDraftSaveRef(draft);
    if (sub === "enabled") {
      return setDraftSaveRef(
        draft,
        boolVal ? (currentSave ?? { type: "will", dc: createDefaultSaveDCSpec() }) : null,
      );
    }
    if (!currentSave) return draft;
    if (sub === "type") {
      return setDraftSaveRef(draft, { ...currentSave, type: strVal });
    }
    const dc = { ...currentSave.dc };
    switch (sub) {
      case "scaling":
        dc.scaling = strVal;
        break;
      case "ability":
        dc.ability = strVal === "none" ? null : strVal;
        break;
      case "classTag":
        dc.classTag = strVal.trim();
        break;
      case "fixedBonus":
        dc.fixedBonus = Number(strVal) || 0;
        break;
      case "miscBonus":
        dc.miscBonus = Number(strVal) || 0;
        break;
      case "customFormula":
        dc.customFormula = strVal;
        break;
    }
    return setDraftSaveRef(draft, { ...currentSave, dc });
  }

  // Card-specific mutations
  switch (draft.cardKind) {
    case "bonus":
      if (field === "selector") return { ...draft, selectors: [strVal || "ac"] };
      if (field === "bonusType") return { ...draft, bonusType: strVal };
      return draft;

    case "damage-dice":
      if (field === "selector") return { ...draft, selectors: [strVal || "item:damage"] };
      if (field === "dieSize") return { ...draft, dieSize: strVal };
      if (field === "damageType") return { ...draft, damageType: strVal };
      if (field === "category") return { ...draft, category: strVal };
      if (field === "multiplyOnCrit") return { ...draft, multiplyOnCrit: boolVal };
      return draft;

    case "resistance-dr":
      if (field === "bypassLogic") return { ...draft, bypassLogic: strVal };
      if (field === "stackingMode") return { ...draft, stackingMode: strVal };
      return draft;

    case "stat-replacement":
      if (field === "target") {
        const def = STAT_REPLACEMENT_TARGETS.find((t) => t.target === strVal);
        return {
          ...draft,
          target: strVal,
          ...(def ? { replacesAbility: def.defaultReplaces } : {}),
        };
      }
      if (field === "replacesAbility") return { ...draft, replacesAbility: strVal };
      if (field === "withAbility") return { ...draft, withAbility: strVal };
      if (field === "mode") return { ...draft, mode: strVal === "replace-if-higher" ? "replace-if-higher" : "replace" };
      if (field === "respectsArmorMaxDex") return { ...draft, respectsArmorMaxDex: boolVal };
      if (field === "denyWhenFlatFooted") return { ...draft, denyWhenFlatFooted: boolVal };
      return draft;

    case "toggle-mode":
      if (field === "option") return { ...draft, option: strVal.trim() };
      if (field === "placement") return { ...draft, placement: strVal };
      if (field === "actionCost") return { ...draft, actionCost: strVal };
      if (field === "resourcePool") {
        if (!strVal || strVal === "none") return { ...draft, resourceCost: null };
        return {
          ...draft,
          resourceCost: {
            poolTag: strVal,
            amount: draft.resourceCost?.amount ?? 1,
            per: draft.resourceCost?.per ?? "round",
          },
        };
      }
      if (field === "resourceAmount" && draft.resourceCost) {
        return { ...draft, resourceCost: { ...draft.resourceCost, amount: Math.max(1, Number(strVal) || 1) } };
      }
      if (field === "resourcePer" && draft.resourceCost) {
        return { ...draft, resourceCost: { ...draft.resourceCost, per: strVal } };
      }
      if (field === "exclusiveGroup") {
        const extraFields = { ...draft.metadata?.extraFields };
        if (strVal.trim()) extraFields.exclusiveGroup = strVal.trim();
        else delete extraFields.exclusiveGroup;
        return { ...draft, metadata: { ...draft.metadata, extraFields } };
      }
      if (field === "blocksSpellcasting") {
        const extraFields = { ...draft.metadata?.extraFields };
        const prohibitions = { ...extraFields.prohibitions };
        if (boolVal) prohibitions.blocksSpellcasting = true;
        else delete prohibitions.blocksSpellcasting;
        if (Object.keys(prohibitions).length > 0) extraFields.prohibitions = prohibitions;
        else delete extraFields.prohibitions;
        return { ...draft, metadata: { ...draft.metadata, extraFields } };
      }
      return draft;

    case "activated-power":
      if (field === "linkMode") {
        return strVal === "compendium"
          ? { ...draft, linkMode: "compendium", effectUuid: draft.effectUuid || "" }
          : {
              ...draft,
              linkMode: "inline",
              inlineEffect: draft.inlineEffect ?? {
                name: draft.label || "Activated Power",
                subType: "temp",
                conditions: [],
                childDrafts: [],
              },
            };
      }
      if (field === "effectUuid") return { ...draft, effectUuid: strVal.trim() };
      if (field === "inlineEffect.name") {
        return {
          ...draft,
          inlineEffect: {
            subType: "temp",
            conditions: [],
            childDrafts: [],
            ...draft.inlineEffect,
            name: strVal,
          },
        };
      }
      if (field === "targetScope") return { ...draft, targetScope: strVal };
      if (field === "duration.formula") return { ...draft, duration: { ...draft.duration, formula: strVal || "1" } };
      if (field === "duration.units") return { ...draft, duration: { ...draft.duration, units: strVal } };
      if (field === "activation.actionCost") {
        return { ...draft, activation: { usesMode: "per-day", usesMax: 1, ...draft.activation, actionCost: strVal } };
      }
      if (field === "activation.usesMode") {
        return { ...draft, activation: { actionCost: "standard", usesMax: 1, ...draft.activation, usesMode: strVal } };
      }
      if (field === "activation.usesMax") {
        return { ...draft, activation: { actionCost: "standard", usesMode: "per-day", ...draft.activation, usesMax: Math.max(1, Number(strVal) || 1) } };
      }
      return draft;

    case "critical-spec":
      if (field === "selector") return { ...draft, selectors: [strVal || "item:attack"] };
      if (field === "threatExpansionMode") {
        return {
          ...draft,
          threatExpansionMode: strVal,
          ...(strVal === "double" ? { threatExpansionSource: "keen" } : {}),
          ...(strVal === "flat" ? { flatThreatExpand: draft.flatThreatExpand ?? 1 } : {}),
        };
      }
      if (field === "flatThreatExpand") return { ...draft, flatThreatExpand: Math.max(1, Number(strVal) || 1) };
      if (field === "multiplierDelta") return { ...draft, multiplierDelta: parseOptionalNumber(strVal) ?? undefined };
      if (field === "onCritCondition") {
        if (!strVal || strVal === "none") return { ...draft, onCritApplyCondition: null };
        return {
          ...draft,
          onCritApplyCondition: {
            conditionId: strVal,
            duration: draft.onCritApplyCondition?.duration ?? "1 round",
            save: draft.onCritApplyCondition?.save ?? { type: "fort", dc: createDefaultSaveDCSpec() },
          },
        };
      }
      if (field === "onCritDuration" && draft.onCritApplyCondition) {
        return { ...draft, onCritApplyCondition: { ...draft.onCritApplyCondition, duration: strVal || "1 round" } };
      }
      return draft;

    case "aura":
      if (field === "slug") return { ...draft, slug: slugifyOptionSegment(strVal) };
      if (field === "shape") return { ...draft, shape: strVal === "cone" ? "cone" : "emanation" };
      if (field === "affects") return { ...draft, affects: strVal };
      if (field === "powerType") return { ...draft, powerType: strVal };
      if (field === "requiresLineOfEffect") return { ...draft, requiresLineOfEffect: boolVal };
      if (field === "suppressesMagic") return { ...draft, suppressesMagic: boolVal };
      return draft;

    case "action-trigger":
      if (field === "event") return { ...draft, event: strVal };
      if (field === "actionCost") return { ...draft, actionCost: strVal };
      if (field === "outcome.kind") {
        switch (strVal) {
          case "free-maneuver":
            return { ...draft, outcome: { kind: "free-maneuver", maneuver: "trip" } };
          case "apply-damage":
            return { ...draft, outcome: { kind: "apply-damage", formula: "1d6", damageType: "fire" } };
          case "modify-save-damage":
            return { ...draft, outcome: { kind: "modify-save-damage", onPassMultiplier: 0 } };
          case "prompt-reaction":
            return { ...draft, outcome: { kind: "prompt-reaction", promptLabel: "Use Reaction", opposedRoll: "attack", onSuccess: "Negate hit" } };
          case "maintain-concentration":
            return { ...draft, outcome: { kind: "maintain-concentration", actionCostOverride: "swift" } };
          case "apply-condition":
          default:
            return {
              ...draft,
              outcome: {
                kind: "apply-condition",
                conditionId: "shaken",
                duration: "1 round",
                save: { type: "will", dc: createDefaultSaveDCSpec() },
              },
            };
        }
      }
      if (field === "outcome.maneuver" && draft.outcome.kind === "free-maneuver") {
        return { ...draft, outcome: { ...draft.outcome, maneuver: strVal } };
      }
      if (field === "outcome.conditionId" && draft.outcome.kind === "apply-condition") {
        return { ...draft, outcome: { ...draft.outcome, conditionId: strVal } };
      }
      if (field === "outcome.duration" && draft.outcome.kind === "apply-condition") {
        return { ...draft, outcome: { ...draft.outcome, duration: strVal || "1 round" } };
      }
      if (field === "outcome.formula" && draft.outcome.kind === "apply-damage") {
        return { ...draft, outcome: { ...draft.outcome, formula: strVal || "1d6" } };
      }
      if (field === "outcome.damageType" && draft.outcome.kind === "apply-damage") {
        return { ...draft, outcome: { ...draft.outcome, damageType: strVal || "fire" } };
      }
      if (field === "outcome.onPassMultiplier" && draft.outcome.kind === "modify-save-damage") {
        const n = Number(strVal);
        return { ...draft, outcome: { ...draft.outcome, onPassMultiplier: Number.isFinite(n) ? n : 0 } };
      }
      if (field === "outcome.promptLabel" && draft.outcome.kind === "prompt-reaction") {
        return { ...draft, outcome: { ...draft.outcome, promptLabel: strVal } };
      }
      if (field === "outcome.onSuccess" && draft.outcome.kind === "prompt-reaction") {
        return { ...draft, outcome: { ...draft.outcome, onSuccess: strVal } };
      }
      return draft;

    case "grant-item":
      if (field === "uuid") return { ...draft, uuid: strVal.trim() };
      if (field === "minLevel") return { ...draft, minLevel: parseOptionalNumber(strVal) ?? undefined };
      if (field === "maxLevel") return { ...draft, maxLevel: parseOptionalNumber(strVal) ?? undefined };
      if (field === "trackAsBonusFeat") return { ...draft, trackAsBonusFeat: boolVal };
      if (field === "onDeleteActions.grantee") {
        return { ...draft, onDeleteActions: { ...draft.onDeleteActions, grantee: strVal } };
      }
      if (field === "onDeleteActions.granter") {
        return { ...draft, onDeleteActions: { ...draft.onDeleteActions, granter: strVal } };
      }
      return draft;

    case "choice-prompt":
      if (field === "flag") return { ...draft, flag: slugifyOptionSegment(strVal) };
      if (field === "prompt") return { ...draft, prompt: strVal };
      if (field === "choiceQuery" && draft.choiceSource.kind === "query") {
        return { ...draft, choiceSource: { ...draft.choiceSource, query: strVal } };
      }
      if (field === "adjustName") return { ...draft, adjustName: boolVal };
      if (field === "rollOptionPrefix") return { ...draft, rollOptionPrefix: strVal.trim() || undefined };
      if (field === "eitrGroupUpgrade") return { ...draft, eitrGroupUpgrade: boolVal };
      return draft;

    default:
      return draft;
  }
}

/**
 * Override and extend the core ItemSheet implementation to handle game system specific item types
 *
 * @hideconstructor
 */
export class ItemSheetPF extends HandlebarsApplicationMixin(ItemSheetV2) {
  #controller;
  get abortSignal() {
    return this.#controller.signal;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static DEFAULT_OPTIONS = {
    id: "item-sheet-pf1-{id}",
    classes: ["pf1", "item"],
    position: {
      width: 800,
      height: 640,
    },
    window: {
      icon: "fa-solid fa-cube",
      contentClasses: ["standard-form"],
      resizable: true,
      controls: [
        {
          icon: "fa-solid fa-dice-d20",
          label: "PF1.Use.Verb",
          action: "use",
          visible: function () {
            return this.isSafeEditable && this.item.actions?.size > 0;
          },
          ownership: "OWNER",
        },
        {
          icon: "fa-regular fa-newspaper",
          label: "PF1.DisplayInChat",
          action: "card",
          ownership: "OBSERVER",
        },
        {
          icon: "fa-solid fa-screwdriver-wrench",
          label: "PF1.Migration.Verb",
          action: "migrate",
          visible: function () {
            return this.isEditable;
          },
          ownership: "OWNER",
        },
      ],
    },
    form: {
      submitOnChange: true,
    },
    actions: {
      // Sheet
      protectedInput: this._onProtectedInputText,
      selectItem: this._onItemSelector,

      // Item
      card: this._onCard,
      editSources: this._onEditSources,
      editText: this._onOpenTextEditor,

      // Changes
      createChange: this._onCreateChange,
      editChange: this._onEditChange,
      editChangeRC: { handler: this._onEditChange, buttons: [2] }, // right-click
      dupeChange: this._onDuplicateChange,
      deleteChange: this._onDeleteChange,

      // Script Calls
      createScriptCall: this._onCreateScriptCall,
      editScriptCall: this._onEditScriptCall,
      editScriptCallRC: { handler: this._onEditScriptCall, buttons: [2] }, // right-click
      deleteScriptCall: this._onDeleteScriptCall,
      hideScriptCall: this._onHideScriptCall,

      // Context Notes
      editContextNote: this._onEditContextNote,
      createContextNote: this._onCreateContextNote,
      deleteContextNote: this._onDeleteContextNote,

      // Modifications
      editModification: this._onEditModification,
      createModification: this._onCreateModification,
      deleteModification: this._onDeleteModification,

      // Links
      deleteLink: this._onDeleteLink,
      deleteResource: this._onDeleteResource,

      // Traits
      editTraits: this._onTraitSelector,
      editSet: this._onEditSet,
      editMap: this._onEditMap,
      editResistances: this._onResistanceSelector,
      editMaterial: this._onMaterialSelector,
      editAlignmentChange: this._onEditAlignmentChange,

      // Active EFfects
      editActiveEffect: this.#onEditActiveEffect,
      editActiveEffectContext: { handler: this.#onEditActiveEffect, buttons: [2] },
      createActiveEffect: this.#onCreateActiveEffect,
      deleteActiveEffect: this.#onDeleteActiveEffect,

      // Guided Effects Tab (PF1e-Next)
      toggleEffectPalette: this._onToggleEffectPalette,
      addEffectCard: this._onAddEffectCard,
      toggleEffectRow: this._onToggleEffectRow,
      toggleEffectMute: this._onToggleEffectMute,
      duplicateEffect: this._onDuplicateEffect,
      deleteEffect: this._onDeleteEffect,
      saveEffect: this._onSaveEffect,
      discardEffectDraft: this._onDiscardEffectDraft,
      setEffectValueMode: this._onSetEffectValueMode,
      setEffectLevelSubMode: this._onSetEffectLevelSubMode,
      addEffectBracketRow: this._onAddEffectBracketRow,
      removeEffectBracketRow: this._onRemoveEffectBracketRow,
      insertFormulaToken: this._onInsertFormulaToken,
      toggleEffectChip: this._onToggleEffectChip,
      setResistanceKind: this._onSetResistanceKind,
      addEffectCondition: this._onAddEffectCondition,
      removeEffectCondition: this._onRemoveEffectCondition,
      editInForge: this._onEditInForge,
      convertLegacyChanges: this._onConvertLegacyChanges,

      // Utility & Tools
      browse: this._onCompendiumBrowser,
      help: this._onHelpBrowser,
      openDocument: this._onOpenDocument,
      openDocumentContext: { handler: this._onOpenDocument, buttons: [2] }, // right-click
      migrate: this._onMigrate,
    },
  };

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.document.uuid.replaceAll(".", "-");

    // Add item type to selectors
    options.classes.push(`type-${options.document.type}`);

    return options;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1-next/templates/items/base-item-sheet.hbs",
      templates: [
        "systems/pf1-next/templates/internal/content-source-view.hbs",
        "systems/pf1-next/templates/internal/header-notifications.hbs",
        "systems/pf1-next/templates/items/parts/item-name.hbs",
      ],
    },
    header: {
      template: "systems/pf1-next/templates/items/headers/common-item-header.hbs",
      templates: ["systems/pf1-next/templates/internal/content-source-view.hbs"],
    },
    sidebar: {
      templates: [
        "systems/pf1-next/templates/items/parts/item-sidebar-inputs.hbs",
        "systems/pf1-next/templates/items/parts/item-sidebar-tags.hbs",
      ],
    },
    description: {
      scrollable: [".description-sections"],
    },
    effects: {
      template: "systems/pf1-next/templates/items/parts/item-effects.hbs",
      scrollable: [""],
      identified: true,
    },
    changes: {
      template: "systems/pf1-next/templates/items/parts/item-changes.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-change-tooltip.hbs",
        "systems/pf1-next/templates/items/parts/item-resistances.hbs",
        "systems/pf1-next/templates/items/parts/item-proficiencies.hbs",
        "systems/pf1-next/templates/items/parts/item-class-skills.hbs",
        "systems/pf1-next/templates/items/parts/item-creature-type.hbs",
      ],
      scrollable: [""],
      identified: true,
    },
    links: {
      template: "systems/pf1-next/templates/items/parts/item-links.hbs",
      scrollable: [""],
    },
    advanced: {
      template: "systems/pf1-next/templates/items/tabs/common-advanced-tab.hbs",
      templates: ["systems/pf1-next/templates/items/parts/active-effects.hbs"],
      scrollable: [""],
      identified: true,
    },
  };

  /**
   * @override
   * @hidden
   */
  static TABS = {
    primary: {
      tabs: [
        { id: "description", label: "PF1.Description" },
        { id: "details", label: "PF1.Details" },
        { id: "effects", label: "Effects", identified: true },
        { id: "changes", label: "PF1.Changes.many", identified: true },
        { id: "links", label: "PF1.Links.Label" },
        { id: "advanced", label: "PF1.Advanced", identified: true },
      ],
    },
    links: {
      tabs: [
        { id: "supplements", label: "PF1.Links.supplements.Label" },
        { id: "children", label: "PF1.Links.children.Label" },
      ],
    },
  };

  /**
   * Whether this item type is eligible for the Guided Effects tab.
   *
   * @type {boolean}
   */
  get supportsEffectsTab() {
    return isItemEligibleForEffectsTab(this.item);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    if (!this.supportsEffectsTab) {
      delete parts.effects;
    }

    return parts;
  }

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    let config = super._getTabsConfig(group);

    // Prevent mutation of the static and infecting other sheets
    if (config === this.constructor.TABS[group]) {
      config = { ...config, tabs: [...config.tabs] };
    }

    // Activate more reasonable default links sub-tab per item type.
    switch (group) {
      case "links":
        config.initial = "supplements";

        // Hide children if not on actor
        if (!this.item.actor) {
          config.tabs.findSplice((t) => t.id === "children");
        }
        break;
      case "primary": {
        config.initial = "description";

        // Drop effects on ineligible item types (container, spellcasting, skill)
        if (!this.supportsEffectsTab) {
          config.tabs = config.tabs.filter((t) => t.id !== "effects");
        }

        // Drop changes if item doesn't support them
        const hasChanges = "changes" in this.item.system.schema.fields;
        if (!hasChanges) {
          config.tabs = config.tabs.filter((t) => t.id !== "changes");
        }

        // Support optional initialTab option (e.g., from Quick Create)
        const requestedInitial = this.options?.initialTab;
        if (typeof requestedInitial === "string" && requestedInitial.length > 0) {
          const tabExists = config.tabs.some((t) => t.id === requestedInitial);
          const isForgeTarget = requestedInitial === "forge" && isItemForgeEligible(this.item);
          if (tabExists || isForgeTarget) {
            config.initial = requestedInitial;
          }
        }
        break;
      }
    }

    return config;
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    const actor = this.actor;
    if (actor) return `${this.item.name} – ${actor.name}`;
    return this.item.name;
  }

  get isFragile() {
    return !foundry.utils.isEmpty(this.item.system._pending);
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const collator = pf1.utils.i18n.sortCollator;

    const item = this.item,
      system = item.system,
      actor = item.actor;

    const isolated = !actor;
    const defaultAction = item.defaultAction;
    const rollData = defaultAction?.getRollData() ?? item.getRollData();

    const context = {
      ...(await super._prepareContext(options)),
      id: this.id,
      notifications: [],
      actor,
      item,
      isolated,
      document: item, // Reference used by unknown data
      source: item.system._source, // Raw saved system data
      name: item.name,
      system,
      fields: system.schema.fields,
      itemType: _loc(CONFIG.Item.typeLabels[item.type]),
      rollData,
      config: pf1.config,
      embedded: !!actor, // On actor
      editable: this.isSafeEditable,
      isOwner: this.item.isOwner,
      isGM: game.user.isGM,
      labels: item.getLabels({ rollData, isolated }),
      canClassLink: item.system.constructor.metadata?.classAssociation && !!rollData.classes,
      inContainer: item.inContainer ?? false,
      // Include raw tag data (from source to not get autofilled tag)
      tag: this.item._source.system.tag,
      choices: {},
      schema: this.document.system.schema,
      has: {
        summary: "summary" in system.schema.fields.description.fields,
      },
      tabs: {},
      parts: {},
      showIdentified: this.showIdentified,
      enh: system.getEnhancement?.(),
      get isEnhanced() {
        return this.enh?.bonus > 0;
      },
      disabled: {},
    };

    if (this.isFragile) {
      context.notifications.push({
        id: "need-migration",
        css: "migration error",
        text: _loc("PF1.Migration.Warnings.NeedCommit"),
        button: {
          label: "PF1.Migration.Verb",
          icon: "fa-solid fa-screwdriver-wrench",
          action: "migrate",
          visible: this.isEditable,
        },
      });
    }

    for (const groupId of Object.keys(this.constructor.TABS)) {
      context.tabs[groupId] = this._prepareTabs(groupId);
    }

    // Currency
    context.labels.standardCurrency = _loc(`PF1.Currency.Abbr.${pf1.config.currency.standard}`);

    if (context.canClassLink) {
      context.hasClassLink = !!item.system.class;
      context.classes = {};
      for (const [classTag, classData] of Object.entries(rollData.classes)) {
        context.classes[classTag] = classData.name;
      }
    }

    context.canShareResource = pf1.const.chargeSharingItems.has(item.type);
    context.chargeSource = item.links.charges;
    context.isChargeLinked = item.system.uses?.source?.length;
    context.isCharged = item.system.isCharged;
    if (context.isCharged) {
      context.defaultChargeFormula = item.system.getDefaultChargeFormula();
    }

    context.limitedUsePeriods = { ...pf1.config.limitedUsePeriods };
    if (!item.isPhysical) delete context.limitedUsePeriods.single;
    context.isRechargeable = pf1.config.limitedUsePeriodOrder.includes(system.uses?.per);

    context.isActivatable = "actions" in item.system.schema.fields;
    context.hasAction = item.hasAction;
    context.hasAttack = item.hasAttack;
    context.hasDamage = item.hasDamage;

    context.unchainedActionEconomy = game.settings.get(PF1CONST.SYSTEM_ID, "unchainedActionEconomy");

    // Identification information
    context.identify ??= {};
    context.identify.dc = 0;

    // Aura
    const auraStrength = item.auraStrength;
    if (auraStrength) {
      const defaultSchool = item.system.defaultSchool;
      const school = system.aura.school || defaultSchool;

      context.aura = {
        cl: item.system.effectiveCL,
        strength: auraStrength,
        strengthLabel: pf1.config.auraStrengths[auraStrength],
        school,
        schoolLabel: pf1.config.spellSchools[school] || school || _loc("PF1.Unknown"),
        default: defaultSchool
          ? _loc("PF1.DefaultRef", { value: pf1.config.spellSchools[defaultSchool] })
          : _loc("PF1.None"),
      };

      context.identify.dc = 15 + context.aura.cl;
      context.identify.curse = context.identify.dc + 10;
    }
    else {
      context.aura = {
        cl: 0,
        default: _loc("PF1.None"), // BUG: Might be not none with CL increased, but none is correct until then
      };
    }

    const isEquipment = item.type === "equipment";
    const material = isEquipment ? this.item.system.armor?.material : this.item.system.material;
    if (material?.addon?.length) {
      context.materialAddons = {};
      for (const key of material.addon) {
        context.materialAddons[key] = true;
      }
    }

    // Prepare traits
    const traitKeys = [
      "di",
      "dv",
      "ci",
      "armorProf",
      "descriptors",
      "languages",
      "subschool",
      "weaponGroups",
      "weaponProf",
      "creatureTypes",
      "creatureSubtypes",
    ];

    context.traits ??= {};
    for (const key of traitKeys) {
      const trait = system[key];
      if (!trait) continue;
      if (trait.empty) continue;

      context.traits[key] = trait.clone({ sheet: true });
    }

    // Prepare condition display
    context.conditions = item.effects
      .filter((e) => !e.disabled && e.statuses.size)
      .flatMap((e) => [...e.statuses])
      .map((s) => pf1.registry.conditions.get(s)?.name || s);

    if (item.system.conditions?.length) {
      context.causedConditions = item.system.conditions.map((c) => pf1.registry.conditions.get(c)?.name || c);

      context.conditions.push(...context.causedConditions);
    }

    context.conditions = new Set(context.conditions.sort((a, b) => collator.compare(a, b)));

    // Add distance units
    context.distanceUnits = foundry.utils.deepClone(pf1.config.distanceUnits);
    if (item.type !== "spell") {
      for (const d of ["close", "medium", "long"]) {
        delete context.distanceUnits[d];
      }
    }

    context.distanceUnit = pf1.settings.distance.metric
      ? pf1.config.measureUnitsShort.m
      : pf1.config.measureUnitsShort.ft;

    return context;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    switch (partId) {
      case "main":
        await this._prepareMainContext(context, options);
        break;
      case "header":
        context.parts.header = `systems/pf1-next/templates/items/headers/${this.item.type}-header.hbs`;
        // Content source, fill in from registry
        this._prepareContentSource(context);
        break;
      case "description":
        context.has.instructions = "instructions" in this.item.system.schema.fields.description.fields;
        await this._prepareDescription(context, options);
        break;
      case "details":
        // Add actions
        if (context.isActivatable) {
          context.actions = [...this.item.actions].sort((a, b) => a.sort - b.sort);
        }
        this._prepareDetails(context, options);
        break;
      case "sidebar":
        this._prepareSidebarContext(context, options);
        break;
      case "effects":
        this._prepareEffectsContext(context, options);
        break;
      case "changes":
        this._prepareChangesContext(context, options);
        break;
      case "links":
        await this._prepareLinksContext(context, options);
        break;
      case "advanced":
        this._prepareAdvancedContext(context, options);
        break;
    }

    return context;
  }

  /**
   * Prepare Content Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  async _prepareMainContext(context, options) {
    const item = this.item;
    const system = item.system;

    if (context.isChargeLinked) {
      context.resourceTag = system.uses.source;
    }
    else if (item.actor?.system.resources?.[system.tag]) {
      context.resourceTag = system.tag;
    }
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareDetails(context, options) {
    this._prepareModifications(context, options);
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareModifications(context, options) {
    /** @type {Record<string, pf1.models.item.modifications.abstract.BaseModification>} */
    const mods = this.item.system.mods ?? {};

    context.modifications = Object.entries(mods).map(([key, mod]) => {
      const info = {
        ...mod,
        key,
        modification: mod,
        labels: mod.getLabels(),
        identify: mod.constructor.metadata.identify,
      };

      return info;
    });

    if (context.showIdentified === false) {
      context.modifications = context.modifications.filter((c) => c.identify === false);
    }
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  async _prepareDescription(context, options) {
    const { rollData, isolated } = context;

    const item = this.item;
    const system = item.system;

    // Trailing async awaits to ensure they're all awaited in one go instead of sequentially

    const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";

    context.descriptionHTML = {
      identified: noDesc,
      unidentified: noDesc,
      footer: null,
      header: null,
    };

    const enrichOptions = {
      secrets: context.owner,
      rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    const showIdentified = this.showIdentified;

    // Main descriptions
    const descOpts = { rollData, header: false, footer: false, body: false, isolated, identified: showIdentified };

    const pIdentDesc = showIdentified
      ? await this.item
          .getDescription({ ...descOpts, body: true, identified: true, container: false })
          .then(async (desc) => await CONFIG.ux.TextEditor.enrichHTML(desc, enrichOptions))
          .then((html) => {
            context.descriptionHTML.identified = html;
          })
      : null;

    let pUnidentDesc;
    if ("unidentified" in system.schema.fields.description.fields) {
      const descOptsUnident = { ...descOpts, body: true, identified: false, container: false };

      pUnidentDesc = await this.item
        .getDescription(descOptsUnident)
        .then(async (desc) => await CONFIG.ux.TextEditor.enrichHTML(desc, enrichOptions))
        .then((html) => {
          context.descriptionHTML.unidentified = html;
        });
    }

    // Instructions
    // TODO: Check schema if item has instructions
    const instrDesc = system.description?.instructions;
    const pInstrDesc
      = instrDesc && showIdentified
        ? CONFIG.ux.TextEditor.enrichHTML(instrDesc, enrichOptions).then((html) => {
            context.descriptionHTML.instructions = html;
          })
        : null;

    // Header
    // TODO: Check metadata if item has header
    const phDesc = this.item
      .getDescription({ ...descOpts, header: true })
      .then((desc) => CONFIG.ux.TextEditor.enrichHTML(desc, enrichOptions))
      .then((html) => {
        context.descriptionHTML.header = html;
      });

    // Footer
    // TODO: Check metadata if item has footer
    const pfDesc = this.item
      .getDescription({ ...descOpts, footer: true })
      .then((d) => CONFIG.ux.TextEditor.enrichHTML(d, enrichOptions))
      .then((html) => {
        context.descriptionHTML.footer = html;
      });

    await Promise.all([pIdentDesc, pUnidentDesc, phDesc, pfDesc, pInstrDesc]);
  }

  /**
   * Prepare Sidebar Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareSidebarContext(context, options) {
    const item = this.item,
      system = item.system;

    context.showInCombat = "showInCombat" in system.schema.fields;

    this._addSidebarFields(context);
    context.sidebarFields.sort((a, b) => a.sort - b.sort);
  }

  /**
   * Get or lazily initialize per-sheet Effects Tab UI draft state.
   *
   * @protected
   * @returns {object}
   */
  _getEffectsUiState() {
    if (!this._effectsUiState) {
      this._effectsUiState = {
        paletteOpen: false,
        expandedIndex: null,
        draftsByIndex: new Map(),
        errorsByIndex: new Map(),
        rawJsonByIndex: new Map(),
        legacyNotice: null,
      };
    }
    return this._effectsUiState;
  }

  /**
   * Prepare Guided Effects Tab Context (Phase 1B).
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareEffectsContext(context, options) {
    const item = this.item;
    const state = this._getEffectsUiState();
    const editable = this.isSafeEditable;
    const isolated = !item.actor;
    const isPassiveGated = isPassiveRulesGatedItem(item);
    const canOpenForge = isItemForgeEligible(item);
    const previewContext = buildItemPreviewContext(item);
    const rules = getItemAuthoredRules(item);

    // Clamp stale expandedIndex if rule list shrank externally
    if (state.expandedIndex !== null && (state.expandedIndex < 0 || state.expandedIndex >= rules.length)) {
      state.expandedIndex = null;
    }

    // Collect item-level ChoiceSet flags and RollOption toggles for cross-referencing
    const itemChoiceFlags = [];
    const itemToggleOptions = [];
    for (const r of rules) {
      if (r?.key === "ChoiceSet" && typeof r.flag === "string" && r.flag.trim()) {
        itemChoiceFlags.push({
          flag: r.flag.trim(),
          token: `{choice:${r.flag.trim()}}`,
          label: `Player's Choice (${r.flag.trim()})`,
        });
      }
      if (r?.key === "RollOption" && typeof r.option === "string" && r.option.trim()) {
        itemToggleOptions.push({
          option: r.option.trim(),
          label: (typeof r.label === "string" && r.label.trim()) ? r.label.trim() : r.option.trim(),
        });
      }
    }

    const damageTypeOptions = [
      ...ENERGY_TYPES.map((e) => ({ value: e.value, label: e.label })),
      ...itemChoiceFlags.map((c) => ({ value: c.token, label: c.label })),
    ];

    const rows = rules.map((rule, index) => {
      const isFromForge = isForgeGeneratedRule(rule);
      const bufferedDraft = state.draftsByIndex.get(index);
      const draft = bufferedDraft ?? decompileRuleToEffectDraft(rule);
      const isExpanded = !isFromForge && state.expandedIndex === index;
      const summary = formatEffectPlainEnglish(draft, previewContext);
      const errors = state.errorsByIndex.get(index) ?? [];
      const railClass = getEffectRailClass(draft.cardKind, isFromForge);
      const compiledPreview = compileEffectDraftToRule(draft);
      const compiledJsonPreview = JSON.stringify(
        compiledPreview.rule ?? rule,
        null,
        2,
      );

      // Build ValueSpec view helper for cards with structured values
      const valSpec = getDraftValueSpec(draft);
      const valueView = {
        kind: valSpec.kind,
        isFixed: valSpec.kind === "fixed",
        isAbility: valSpec.kind === "ability",
        isLevel: valSpec.kind === "level",
        isCustomFormula: valSpec.kind === "custom-formula",
        fixedValue: valSpec.kind === "fixed" ? valSpec.value : 1,
        ability: valSpec.kind === "ability" ? valSpec.ability : "cha",
        multiplier: valSpec.kind === "ability" ? String(valSpec.multiplier) : "1",
        minFloor: valSpec.minFloor ?? "",
        maxCap: valSpec.maxCap ?? "",
        levelSource: valSpec.kind === "level" ? valSpec.source : "character",
        isNamedClass: valSpec.kind === "level" && valSpec.source === "class",
        classTag: valSpec.kind === "level" ? (valSpec.classTag ?? "") : "",
        levelSubMode: valSpec.kind === "level" ? valSpec.subMode : "linear",
        isLevelLinear: valSpec.kind === "level" && valSpec.subMode === "linear",
        isLevelEveryN: valSpec.kind === "level" && valSpec.subMode === "every-n",
        isLevelTable: valSpec.kind === "level" && valSpec.subMode === "table",
        levelMultiplier: valSpec.kind === "level" && valSpec.subMode === "linear" ? String(valSpec.multiplier) : "1",
        levelOffset: valSpec.kind === "level" && valSpec.subMode === "linear" ? (valSpec.offset ?? 0) : 0,
        baseValue: valSpec.kind === "level" && valSpec.subMode === "every-n" ? valSpec.baseValue : 1,
        stepValue: valSpec.kind === "level" && valSpec.subMode === "every-n" ? valSpec.stepValue : 1,
        everyN: valSpec.kind === "level" && valSpec.subMode === "every-n" ? valSpec.everyN : 4,
        indexing: valSpec.kind === "level" && valSpec.subMode === "every-n" ? valSpec.indexing : "one-based",
        brackets: valSpec.kind === "level" && valSpec.subMode === "table"
          ? valSpec.brackets.map((b, bIdx) => ({
              index: bIdx,
              start: b.start ?? "",
              end: b.end ?? "",
              value: b.value,
            }))
          : [],
        formula: valSpec.kind === "custom-formula" ? valSpec.formula : "",
        abilityOptions: ABILITY_OPTIONS.map((o) => ({
          ...o,
          selected: valSpec.kind === "ability" && valSpec.ability === o.value,
        })),
        multiplierOptions: ABILITY_MULTIPLIER_OPTIONS.map((o) => ({
          ...o,
          selected: valSpec.kind === "ability" && String(valSpec.multiplier) === o.value,
        })),
        levelSourceOptions: LEVEL_SOURCE_OPTIONS.map((o) => ({
          ...o,
          selected: valSpec.kind === "level" && valSpec.source === o.value,
        })),
        levelLinearMultOptions: LEVEL_LINEAR_MULT_OPTIONS.map((o) => ({
          ...o,
          selected: valSpec.kind === "level" && valSpec.subMode === "linear" && String(valSpec.multiplier) === o.value,
        })),
      };

      // Save DC helper view for cards that support a Save DC
      const saveRef = getDraftSaveRef(draft);
      const saveView = {
        enabled: Boolean(saveRef),
        typeOptions: SAVE_TYPE_OPTIONS.map((o) => ({ ...o, selected: saveRef?.type === o.value })),
        scalingOptions: SAVE_SCALING_OPTIONS.map((o) => ({ ...o, selected: saveRef?.dc?.scaling === o.value })),
        abilityOptions: [
          { value: "none", label: "None", selected: !saveRef?.dc?.ability },
          ...ABILITY_OPTIONS.map((o) => ({ ...o, selected: saveRef?.dc?.ability === o.value })),
        ],
        isHalfClass: saveRef?.dc?.scaling === "half-class-level",
        isFixedOrSpell: saveRef?.dc?.scaling === "fixed" || saveRef?.dc?.scaling === "spell-level",
        isCustom: saveRef?.dc?.scaling === "custom",
        classTag: saveRef?.dc?.classTag ?? "",
        fixedBonus: saveRef?.dc?.fixedBonus ?? 0,
        miscBonus: saveRef?.dc?.miscBonus ?? 0,
        customFormula: saveRef?.dc?.customFormula ?? "",
      };

      // Condition clauses view
      const conditionClauses = (draft.conditions?.clauses ?? []).map((clause, clauseIndex) => ({
        clauseIndex,
        kind: clause.kind,
        isPreset: clause.kind === "preset",
        isItemToggle: clause.kind === "item-toggle",
        isTargetMarked: clause.kind === "target-marked",
        isTargetChoice: clause.kind === "target-choice",
        isSaveAgainst: clause.kind === "save-against",
        isRawPredicate: clause.kind === "raw-predicate",
        presetGroups: CONDITION_PRESET_GROUPS.map((g) => ({
          label: g.label,
          presets: g.presets.map((p) => ({
            id: p.id,
            label: p.label,
            selected: clause.kind === "preset" && clause.presetId === p.id,
          })),
        })),
        optionSlug: clause.kind === "item-toggle" ? clause.optionSlug : "",
        isToggleOn: clause.kind === "item-toggle" && clause.state !== "off",
        isToggleOff: clause.kind === "item-toggle" && clause.state === "off",
        toggleOptions: itemToggleOptions.map((t) => ({
          ...t,
          selected: clause.kind === "item-toggle" && clause.optionSlug === t.option,
        })),
        markSlug: clause.kind === "target-marked" ? clause.markSlug : "",
        choiceFlag: clause.kind === "target-choice" ? clause.choiceFlag : "",
        choiceOptions: itemChoiceFlags.map((c) => ({
          ...c,
          selected: clause.kind === "target-choice" && clause.choiceFlag === c.flag,
        })),
        descriptor: clause.kind === "save-against" ? clause.descriptor : "",
      }));

      const primarySelector = Array.isArray(draft.selectors) && draft.selectors.length > 0 ? draft.selectors[0] : "";
      const selectedBypass = new Set(draft.cardKind === "resistance-dr" ? draft.bypassTraits : []);
      const selectedEnergies = new Set(draft.cardKind === "resistance-dr" ? draft.energyTypes : []);
      const selectedConditions = new Set(draft.cardKind === "resistance-dr" ? draft.conditionOrTraitImmunities : []);

      return {
        index,
        id: rule.id ?? `rule-${index}`,
        cardKind: draft.cardKind,
        railClass,
        isFromForge,
        canEdit: editable && !isFromForge,
        canOpenForge: isFromForge && canOpenForge,
        isExpanded,
        ignored: Boolean(draft.ignored),
        enabled: !draft.ignored,
        hasDraftChanges: state.draftsByIndex.has(index),
        sentence: summary.sentence,
        badgeText: summary.badgeText,
        isSymbolic: summary.isSymbolic,
        warnings: summary.warnings,
        hasWarnings: summary.warnings.length > 0,
        errors,
        hasErrors: errors.length > 0,
        label: draft.label ?? "",
        compiledJsonPreview,
        rawJsonText: state.rawJsonByIndex.get(index) ?? JSON.stringify(draft.cardKind === "raw-rule" ? draft.rawRule : rule, null, 2),
        valueView,
        saveView,
        conditions: {
          hasClauses: conditionClauses.length > 0,
          showCombinator: conditionClauses.length > 1,
          isAnd: draft.conditions?.combinator !== "or",
          isOr: draft.conditions?.combinator === "or",
          rulesetAlways: (draft.conditions?.rulesetScope ?? "always") === "always",
          ruleset1pp: draft.conditions?.rulesetScope === "paizo_1pp",
          rulesetEitr: draft.conditions?.rulesetScope === "eitr_2021",
          clauses: conditionClauses,
        },
        // Card kind discriminators for Handlebars
        isBonus: draft.cardKind === "bonus",
        isDamageDice: draft.cardKind === "damage-dice",
        isResistanceDr: draft.cardKind === "resistance-dr",
        isStatReplacement: draft.cardKind === "stat-replacement",
        isToggleMode: draft.cardKind === "toggle-mode",
        isActivatedPower: draft.cardKind === "activated-power",
        isCriticalSpec: draft.cardKind === "critical-spec",
        isAura: draft.cardKind === "aura",
        isActionTrigger: draft.cardKind === "action-trigger",
        isGrantItem: draft.cardKind === "grant-item",
        isChoicePrompt: draft.cardKind === "choice-prompt",
        isRawRule: draft.cardKind === "raw-rule",
        // Card-specific precomputed option lists
        targetGroups: TARGET_CATALOG_GROUPS.map((g) => ({
          label: g.label,
          entries: g.entries.map((e) => ({
            selector: e.selector,
            label: e.label,
            selected: primarySelector === e.selector,
          })),
        })),
        bonusTypeOptions: BONUS_TYPE_CATALOG.map((b) => ({
          value: b.type,
          label: b.label,
          selected: draft.cardKind === "bonus" && draft.bonusType === b.type,
        })),
        damageSelectorOptions: DAMAGE_DICE_SELECTORS.map((s) => ({
          ...s,
          selected: primarySelector === s.value,
        })),
        dieSizeOptions: DIE_SIZE_OPTIONS.map((d) => ({
          value: d,
          label: d,
          selected: draft.cardKind === "damage-dice" && draft.dieSize === d,
        })),
        damageTypeOptions: damageTypeOptions.map((dt) => ({
          ...dt,
          selected: draft.cardKind === "damage-dice" && draft.damageType === dt.value,
        })),
        damageCategoryOptions: DAMAGE_DICE_CATEGORIES.map((c) => ({
          value: c.value,
          label: c.label,
          selected: draft.cardKind === "damage-dice" && draft.category === c.value,
        })),
        multiplyOnCrit: draft.cardKind === "damage-dice" ? Boolean(draft.multiplyOnCrit) : false,
        resistanceKindOptions: RESISTANCE_KIND_OPTIONS.map((k) => ({
          ...k,
          active: draft.cardKind === "resistance-dr" && draft.kind === k.value,
        })),
        resistanceHasAmount: draft.cardKind === "resistance-dr" && ["dr", "energy-resistance", "hardness"].includes(draft.kind),
        resistanceIsDr: draft.cardKind === "resistance-dr" && draft.kind === "dr",
        resistanceNeedsEnergy: draft.cardKind === "resistance-dr" && ["energy-resistance", "immunity", "vulnerability"].includes(draft.kind),
        resistanceIsImmunity: draft.cardKind === "resistance-dr" && draft.kind === "immunity",
        bypassLogicNone: draft.cardKind === "resistance-dr" && draft.bypassLogic === "none",
        bypassLogicOr: draft.cardKind === "resistance-dr" && draft.bypassLogic === "or",
        bypassLogicAnd: draft.cardKind === "resistance-dr" && draft.bypassLogic === "and",
        drBypassChips: DR_BYPASS_TRAITS.map((t) => ({
          value: t.value,
          label: t.label,
          pressed: selectedBypass.has(t.value),
        })),
        energyChips: damageTypeOptions.map((e) => ({
          value: e.value,
          label: e.label,
          pressed: selectedEnergies.has(e.value),
        })),
        conditionImmunityChips: COMMON_CONDITIONS.map((c) => ({
          value: c.value,
          label: c.label,
          pressed: selectedConditions.has(c.value),
        })),
        statTargetOptions: STAT_REPLACEMENT_TARGETS.map((t) => ({
          value: t.target,
          label: t.label,
          selected: draft.cardKind === "stat-replacement" && draft.target === t.target,
        })),
        replacesAbilityOptions: ABILITY_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "stat-replacement" && draft.replacesAbility === o.value,
        })),
        withAbilityOptions: ABILITY_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "stat-replacement" && draft.withAbility === o.value,
        })),
        statReplaceAlways: draft.cardKind === "stat-replacement" && draft.mode === "replace",
        statReplaceIfHigher: draft.cardKind === "stat-replacement" && draft.mode === "replace-if-higher",
        respectsArmorMaxDex: draft.cardKind === "stat-replacement" ? Boolean(draft.respectsArmorMaxDex) : false,
        denyWhenFlatFooted: draft.cardKind === "stat-replacement" ? Boolean(draft.denyWhenFlatFooted) : false,
        toggleOption: draft.cardKind === "toggle-mode" ? draft.option : "",
        placementOptions: PLACEMENT_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "toggle-mode" && draft.placement === o.value,
        })),
        toggleActionCostOptions: TOGGLE_ACTION_COST_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "toggle-mode" && draft.actionCost === o.value,
        })),
        resourcePoolOptions: [
          { value: "none", label: "No Resource Cost", selected: draft.cardKind === "toggle-mode" && !draft.resourceCost },
          ...COMMON_RESOURCE_POOLS.map((p) => ({
            ...p,
            selected: draft.cardKind === "toggle-mode" && draft.resourceCost?.poolTag === p.value,
          })),
        ],
        hasResourceCost: draft.cardKind === "toggle-mode" && Boolean(draft.resourceCost),
        resourceAmount: draft.cardKind === "toggle-mode" ? (draft.resourceCost?.amount ?? 1) : 1,
        resourcePerRound: draft.cardKind === "toggle-mode" && draft.resourceCost?.per === "round",
        resourcePerUse: draft.cardKind === "toggle-mode" && draft.resourceCost?.per === "use",
        resourcePerMinute: draft.cardKind === "toggle-mode" && draft.resourceCost?.per === "minute",
        exclusiveGroup: draft.cardKind === "toggle-mode" ? (draft.metadata?.extraFields?.exclusiveGroup ?? "") : "",
        blocksSpellcasting: draft.cardKind === "toggle-mode" ? Boolean(draft.metadata?.extraFields?.prohibitions?.blocksSpellcasting) : false,
        isLinkInline: draft.cardKind === "activated-power" && draft.linkMode === "inline",
        isLinkCompendium: draft.cardKind === "activated-power" && draft.linkMode === "compendium",
        effectUuid: draft.cardKind === "activated-power" ? (draft.effectUuid ?? "") : "",
        inlineEffectName: draft.cardKind === "activated-power" ? (draft.inlineEffect?.name ?? "") : "",
        targetScopeOptions: TARGET_SCOPE_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "activated-power" && draft.targetScope === o.value,
        })),
        durationFormula: draft.cardKind === "activated-power" ? (draft.duration?.formula ?? "1") : "1",
        durationUnitOptions: DURATION_UNIT_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "activated-power" && draft.duration?.units === o.value,
        })),
        activationActionOptions: ACTIVATION_ACTION_COST_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "activated-power" && (draft.activation?.actionCost ?? "standard") === o.value,
        })),
        usesModeAtWill: draft.cardKind === "activated-power" && draft.activation?.usesMode === "at-will",
        usesModePerDay: draft.cardKind === "activated-power" && (draft.activation?.usesMode ?? "per-day") === "per-day",
        usesModeCharges: draft.cardKind === "activated-power" && draft.activation?.usesMode === "charges",
        usesMax: draft.cardKind === "activated-power" ? (draft.activation?.usesMax ?? 1) : 1,
        critThreatNone: draft.cardKind === "critical-spec" && draft.threatExpansionMode === "none",
        critThreatDouble: draft.cardKind === "critical-spec" && draft.threatExpansionMode === "double",
        critThreatFlat: draft.cardKind === "critical-spec" && draft.threatExpansionMode === "flat",
        flatThreatExpand: draft.cardKind === "critical-spec" ? (draft.flatThreatExpand ?? 1) : 1,
        multiplierDelta: draft.cardKind === "critical-spec" ? (draft.multiplierDelta ?? "") : "",
        onCritConditionOptions: [
          { value: "none", label: "None", selected: draft.cardKind === "critical-spec" && !draft.onCritApplyCondition },
          ...COMMON_CONDITIONS.map((c) => ({
            ...c,
            selected: draft.cardKind === "critical-spec" && draft.onCritApplyCondition?.conditionId === c.value,
          })),
        ],
        hasOnCritCondition: draft.cardKind === "critical-spec" && Boolean(draft.onCritApplyCondition),
        onCritDuration: draft.cardKind === "critical-spec" ? (draft.onCritApplyCondition?.duration ?? "1 round") : "1 round",
        auraSlug: draft.cardKind === "aura" ? draft.slug : "",
        auraShapeEmanation: draft.cardKind === "aura" && draft.shape !== "cone",
        auraShapeCone: draft.cardKind === "aura" && draft.shape === "cone",
        auraAffectsOptions: AURA_AFFECTS_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "aura" && draft.affects === o.value,
        })),
        auraPowerTypeOptions: AURA_POWER_TYPE_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "aura" && draft.powerType === o.value,
        })),
        requiresLineOfEffect: draft.cardKind === "aura" ? Boolean(draft.requiresLineOfEffect) : true,
        suppressesMagic: draft.cardKind === "aura" ? Boolean(draft.suppressesMagic) : false,
        triggerEventOptions: TRIGGER_EVENT_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "action-trigger" && draft.event === o.value,
        })),
        triggerActionOptions: TRIGGER_ACTION_COST_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "action-trigger" && draft.actionCost === o.value,
        })),
        triggerOutcomeOptions: TRIGGER_OUTCOME_KIND_OPTIONS.map((o) => ({
          ...o,
          selected: draft.cardKind === "action-trigger" && draft.outcome.kind === o.value,
        })),
        triggerOutcomeIsCondition: draft.cardKind === "action-trigger" && draft.outcome.kind === "apply-condition",
        triggerOutcomeIsManeuver: draft.cardKind === "action-trigger" && draft.outcome.kind === "free-maneuver",
        triggerOutcomeIsDamage: draft.cardKind === "action-trigger" && draft.outcome.kind === "apply-damage",
        triggerOutcomeIsSaveDamage: draft.cardKind === "action-trigger" && draft.outcome.kind === "modify-save-damage",
        triggerOutcomeIsReaction: draft.cardKind === "action-trigger" && draft.outcome.kind === "prompt-reaction",
        triggerConditionOptions: COMMON_CONDITIONS.map((c) => ({
          ...c,
          selected: draft.cardKind === "action-trigger" && draft.outcome.kind === "apply-condition" && draft.outcome.conditionId === c.value,
        })),
        triggerDuration: draft.cardKind === "action-trigger" && draft.outcome.kind === "apply-condition" ? draft.outcome.duration : "1 round",
        triggerManeuverOptions: MANEUVER_OPTIONS.map((m) => ({
          ...m,
          selected: draft.cardKind === "action-trigger" && draft.outcome.kind === "free-maneuver" && draft.outcome.maneuver === m.value,
        })),
        triggerDamageFormula: draft.cardKind === "action-trigger" && draft.outcome.kind === "apply-damage" ? draft.outcome.formula : "1d6",
        triggerDamageTypeOptions: damageTypeOptions.map((dt) => ({
          ...dt,
          selected: draft.cardKind === "action-trigger" && draft.outcome.kind === "apply-damage" && draft.outcome.damageType === dt.value,
        })),
        triggerSaveMultiplier: draft.cardKind === "action-trigger" && draft.outcome.kind === "modify-save-damage" ? draft.outcome.onPassMultiplier : 0,
        triggerPromptLabel: draft.cardKind === "action-trigger" && draft.outcome.kind === "prompt-reaction" ? draft.outcome.promptLabel : "",
        triggerOnSuccess: draft.cardKind === "action-trigger" && draft.outcome.kind === "prompt-reaction" ? draft.outcome.onSuccess : "",
        grantUuid: draft.cardKind === "grant-item" ? draft.uuid : "",
        grantMinLevel: draft.cardKind === "grant-item" ? (draft.minLevel ?? "") : "",
        grantMaxLevel: draft.cardKind === "grant-item" ? (draft.maxLevel ?? "") : "",
        trackAsBonusFeat: draft.cardKind === "grant-item" ? Boolean(draft.trackAsBonusFeat) : false,
        granteeDetach: draft.cardKind === "grant-item" && draft.onDeleteActions.grantee === "detach",
        granteeCascade: draft.cardKind === "grant-item" && draft.onDeleteActions.grantee === "cascade",
        granteeRestrict: draft.cardKind === "grant-item" && draft.onDeleteActions.grantee === "restrict",
        granterCascade: draft.cardKind === "grant-item" && draft.onDeleteActions.granter === "cascade",
        granterDetach: draft.cardKind === "grant-item" && draft.onDeleteActions.granter === "detach",
        choiceFlag: draft.cardKind === "choice-prompt" ? draft.flag : "",
        choicePrompt: draft.cardKind === "choice-prompt" ? draft.prompt : "",
        choiceQueryOptions: CHOICE_SET_QUERY_CATALOG.map((q) => ({
          ...q,
          selected: draft.cardKind === "choice-prompt" && draft.choiceSource.kind === "query" && draft.choiceSource.query === q.value,
        })),
        choiceAdjustName: draft.cardKind === "choice-prompt" ? Boolean(draft.adjustName) : true,
        choiceRollOptionPrefix: draft.cardKind === "choice-prompt" ? (draft.rollOptionPrefix ?? "") : "",
        choiceEitrGroupUpgrade: draft.cardKind === "choice-prompt" ? Boolean(draft.eitrGroupUpgrade) : false,
      };
    });

    const legacyChanges = collectItemLegacyChanges(item);
    const paletteCards = EFFECT_PALETTE_CARDS.filter((card) => !isPassiveGated || card.allowedOnPassiveGated);
    const showAbilityTypePicker = item.type === "feat";
    const currentAbilityType = item.system?.abilityType || "na";

    context.effectsTab = {
      editable,
      isolated,
      isPassiveGated,
      paletteOpen: editable && state.paletteOpen,
      paletteCards,
      rows,
      hasRows: rows.length > 0,
      formulaChips: FORMULA_VARIABLE_CHIPS,
      showAbilityTypePicker,
      abilityTypeOptions: ABILITY_TYPE_SELECT_OPTIONS.map((o) => ({
        ...o,
        selected: currentAbilityType === o.value,
      })),
      hasLegacyChanges: legacyChanges.length > 0,
      legacyChangesCount: legacyChanges.length,
      legacyChanges: legacyChanges.map((c) => ({
        id: c.id,
        target: c.target || "Unknown target",
        type: c.type || "untyped",
        formula: c.formula || "0",
      })),
      legacyNotice: state.legacyNotice,
    };
  }

  /**
   * Commit a validated rules array to `item.system.rules`, reconciling any superseded
   * `flags["pf1-next"].rules` entries.
   *
   * @protected
   * @param {object[]} nextRules
   * @returns {Promise<unknown>}
   */
  async _commitEffectsRules(nextRules) {
    if (!this.isSafeEditable) return null;
    const updateData = buildEffectsRulesUpdatePayload(this.item, nextRules);
    return this.item.update(updateData);
  }

  /**
   * Read or lazily decompile the editable EffectDraft for a given row index.
   *
   * @protected
   * @param {number} index
   * @returns {object | null}
   */
  _getOrCreateEffectDraft(index) {
    const state = this._getEffectsUiState();
    const existing = state.draftsByIndex.get(index);
    if (existing) return existing;
    const rules = getItemAuthoredRules(this.item);
    const rule = rules[index];
    if (!rule || isForgeGeneratedRule(rule)) return null;
    const draft = decompileRuleToEffectDraft(rule);
    state.draftsByIndex.set(index, draft);
    return draft;
  }

  /**
   * Render only the Effects part cleanly (preserving expanded/draft state).
   *
   * @protected
   */
  _rerenderEffectsPart() {
    if (typeof this.render === "function") {
      this.render({ parts: ["effects"] });
    }
  }

  /**
   * Toggle the "+ Add Effect" categorized palette.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onToggleEffectPalette(event, target) {
    if (!this.isSafeEditable) return;
    const state = this._getEffectsUiState();
    state.paletteOpen = !state.paletteOpen;
    this._rerenderEffectsPart();
  }

  /**
   * Add a new Effect Card (or Player Choice Prompt) to `item.system.rules`.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static async _onAddEffectCard(event, target) {
    if (!this.isSafeEditable) return;
    const cardKind = target?.dataset?.cardKind;
    if (!cardKind) return;
    if (isPassiveRulesGatedItem(this.item) && cardKind !== "activated-power") return;

    const draft = createEmptyEffectDraft(cardKind);
    const compiled = compileEffectDraftToRule(draft);
    if (!compiled.valid || !compiled.rule) return;

    const uniqueId = `eff-${foundry.utils.randomID()}`;
    const nextRule = { ...compiled.rule, id: uniqueId };
    const validated = validateRuleElement(nextRule);
    if (!validated.valid || !validated.rule) return;

    const rules = getItemAuthoredRules(this.item);
    const nextRules = [...rules, validated.rule];

    const state = this._getEffectsUiState();
    state.paletteOpen = false;
    state.expandedIndex = nextRules.length - 1;
    state.draftsByIndex.delete(state.expandedIndex);
    state.errorsByIndex.delete(state.expandedIndex);

    await this._commitEffectsRules(nextRules);
    this._rerenderEffectsPart();
  }

  /**
   * Expand or collapse an effect card row.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onToggleEffectRow(event, target) {
    const index = Number(target?.dataset?.effectIndex);
    if (!Number.isInteger(index) || index < 0) return;

    const rules = getItemAuthoredRules(this.item);
    const rule = rules[index];
    if (!rule || isForgeGeneratedRule(rule)) return;

    const state = this._getEffectsUiState();
    state.expandedIndex = state.expandedIndex === index ? null : index;
    this._rerenderEffectsPart();
  }

  /**
   * Toggle `ignored: true/false` on an effect row via its accessible switch.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static async _onToggleEffectMute(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    if (!Number.isInteger(index) || index < 0) return;

    const rules = getItemAuthoredRules(this.item);
    const rule = rules[index];
    if (!rule || isForgeGeneratedRule(rule)) return;

    const nextIgnored = !rule.ignored;
    const updatedRule = { ...rule, ignored: nextIgnored };
    if (!nextIgnored) delete updatedRule.ignored;

    const validated = validateRuleElement(updatedRule);
    if (!validated.valid || !validated.rule) return;

    const nextRules = [...rules];
    nextRules[index] = validated.rule;

    const state = this._getEffectsUiState();
    const buffered = state.draftsByIndex.get(index);
    if (buffered) {
      state.draftsByIndex.set(index, { ...buffered, ignored: nextIgnored });
    }

    await this._commitEffectsRules(nextRules);
    this._rerenderEffectsPart();
  }

  /**
   * Duplicate an effect row (assigning a fresh unique rule ID).
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static async _onDuplicateEffect(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    if (!Number.isInteger(index) || index < 0) return;

    const rules = getItemAuthoredRules(this.item);
    const rule = rules[index];
    if (!rule || isForgeGeneratedRule(rule)) return;

    const clone = structuredClone(rule);
    clone.id = `eff-${foundry.utils.randomID()}`;
    const validated = validateRuleElement(clone);
    if (!validated.valid || !validated.rule) return;

    const nextRules = [...rules];
    nextRules.splice(index + 1, 0, validated.rule);

    const state = this._getEffectsUiState();
    state.draftsByIndex.clear();
    state.errorsByIndex.clear();
    state.rawJsonByIndex.clear();
    state.expandedIndex = index + 1;

    await this._commitEffectsRules(nextRules);
    this._rerenderEffectsPart();
  }

  /**
   * Delete an effect row from `system.rules`.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static async _onDeleteEffect(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    if (!Number.isInteger(index) || index < 0) return;

    const rules = getItemAuthoredRules(this.item);
    const rule = rules[index];
    if (!rule || isForgeGeneratedRule(rule)) return;

    const nextRules = rules.filter((_, i) => i !== index);
    const state = this._getEffectsUiState();
    state.draftsByIndex.clear();
    state.errorsByIndex.clear();
    state.rawJsonByIndex.clear();
    if (state.expandedIndex === index) state.expandedIndex = null;
    else if (state.expandedIndex !== null && state.expandedIndex > index) state.expandedIndex -= 1;

    await this._commitEffectsRules(nextRules);
    this._rerenderEffectsPart();
  }

  /**
   * Validate and commit a buffered nameless draft to `item.system.rules`.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static async _onSaveEffect(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    if (!Number.isInteger(index) || index < 0) return;

    const rules = getItemAuthoredRules(this.item);
    const currentRule = rules[index];
    if (!currentRule || isForgeGeneratedRule(currentRule)) return;

    const state = this._getEffectsUiState();
    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return;

    let validatedRule = null;
    let errors = [];

    if (draft.cardKind === "raw-rule") {
      const rawText = state.rawJsonByIndex.get(index);
      if (typeof rawText === "string") {
        try {
          const parsed = JSON.parse(rawText);
          const check = validateRuleElement(parsed);
          if (check.valid && check.rule) {
            validatedRule = check.rule;
          }
          else {
            errors = check.errors.length > 0 ? [...check.errors] : ["Invalid Rule Element JSON."];
          }
        }
        catch (err) {
          errors = [`Invalid JSON syntax: ${err.message}`];
        }
      }
      else {
        const check = validateRuleElement(draft.rawRule);
        if (check.valid && check.rule) validatedRule = check.rule;
        else errors = [...check.errors];
      }
    }
    else {
      const compiled = compileEffectDraftToRule(draft);
      if (!compiled.valid || !compiled.rule) {
        errors = compiled.errors.length > 0 ? [...compiled.errors] : ["Effect configuration is invalid."];
      }
      else {
        const check = validateRuleElement(compiled.rule);
        if (check.valid && check.rule) {
          validatedRule = check.rule;
        }
        else {
          errors = check.errors.length > 0 ? [...check.errors] : ["Effect failed Rule Element validation."];
        }
      }
    }

    if (errors.length > 0 || !validatedRule) {
      state.errorsByIndex.set(index, errors);
      this._rerenderEffectsPart();
      return;
    }

    const nextRules = [...rules];
    nextRules[index] = validatedRule;

    state.draftsByIndex.delete(index);
    state.errorsByIndex.delete(index);
    state.rawJsonByIndex.delete(index);
    state.expandedIndex = null;

    await this._commitEffectsRules(nextRules);
    this._rerenderEffectsPart();
  }

  /**
   * Discard unsaved draft edits for an effect row and collapse it.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onDiscardEffectDraft(event, target) {
    const index = Number(target?.dataset?.effectIndex);
    if (!Number.isInteger(index) || index < 0) return;

    const state = this._getEffectsUiState();
    state.draftsByIndex.delete(index);
    state.errorsByIndex.delete(index);
    state.rawJsonByIndex.delete(index);
    if (state.expandedIndex === index) state.expandedIndex = null;
    this._rerenderEffectsPart();
  }

  /**
   * Switch structured ValueSpec mode (`fixed`, `ability`, `level`, `custom-formula`).
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onSetEffectValueMode(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    const mode = target?.dataset?.valueMode;
    if (!Number.isInteger(index) || index < 0 || !mode) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return;

    const state = this._getEffectsUiState();
    const nextDraft = setDraftValueSpec(draft, buildDefaultValueSpecForMode(mode));
    state.draftsByIndex.set(index, nextDraft);
    state.errorsByIndex.delete(index);
    this._rerenderEffectsPart();
  }

  /**
   * Switch Level scaling sub-mode (`linear`, `every-n`, `table`).
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onSetEffectLevelSubMode(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    const subMode = target?.dataset?.levelSubMode;
    if (!Number.isInteger(index) || index < 0 || !subMode) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return;

    const currentVal = getDraftValueSpec(draft);
    const source = currentVal.kind === "level" ? currentVal.source : "character";
    const classTag = currentVal.kind === "level" ? currentVal.classTag : undefined;

    let nextVal;
    if (subMode === "every-n") {
      nextVal = { kind: "level", source, ...(classTag ? { classTag } : {}), subMode: "every-n", baseValue: 1, stepValue: 1, everyN: 4, indexing: "one-based" };
    }
    else if (subMode === "table") {
      nextVal = {
        kind: "level",
        source,
        ...(classTag ? { classTag } : {}),
        subMode: "table",
        brackets: [
          { start: 1, end: 4, value: 1 },
          { start: 5, end: 10, value: 2 },
          { start: 11, value: 3 },
        ],
      };
    }
    else {
      nextVal = { kind: "level", source, ...(classTag ? { classTag } : {}), subMode: "linear", multiplier: 1, offset: 0 };
    }

    const state = this._getEffectsUiState();
    state.draftsByIndex.set(index, setDraftValueSpec(draft, nextVal));
    state.errorsByIndex.delete(index);
    this._rerenderEffectsPart();
  }

  /**
   * Add a row to the Level Breakpoint Table.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onAddEffectBracketRow(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    if (!Number.isInteger(index) || index < 0) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return;
    const val = getDraftValueSpec(draft);
    if (val.kind !== "level" || val.subMode !== "table") return;

    const last = val.brackets.at(-1);
    const nextStart = (last?.end ?? last?.start ?? 0) + 1;
    const nextValue = (last?.value ?? 0) + 1;
    const nextBrackets = [...val.brackets, { start: nextStart, value: nextValue }];

    const state = this._getEffectsUiState();
    state.draftsByIndex.set(index, setDraftValueSpec(draft, { ...val, brackets: nextBrackets }));
    this._rerenderEffectsPart();
  }

  /**
   * Remove a row from the Level Breakpoint Table.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onRemoveEffectBracketRow(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    const bracketIndex = Number(target?.dataset?.bracketIndex);
    if (!Number.isInteger(index) || !Number.isInteger(bracketIndex)) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return;
    const val = getDraftValueSpec(draft);
    if (val.kind !== "level" || val.subMode !== "table" || val.brackets.length <= 1) return;

    const nextBrackets = val.brackets.filter((_, i) => i !== bracketIndex);
    const state = this._getEffectsUiState();
    state.draftsByIndex.set(index, setDraftValueSpec(draft, { ...val, brackets: nextBrackets }));
    this._rerenderEffectsPart();
  }

  /**
   * Append a clickable semantic variable chip token to a Custom Formula draft.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onInsertFormulaToken(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    const token = target?.dataset?.formulaToken;
    if (!Number.isInteger(index) || !token) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return;

    const val = getDraftValueSpec(draft);
    const existing = val.kind === "custom-formula" ? String(val.formula ?? "").trim() : "";
    const nextFormula = existing ? `${existing} + ${token}` : token;

    const state = this._getEffectsUiState();
    state.draftsByIndex.set(index, setDraftValueSpec(draft, {
      kind: "custom-formula",
      formula: nextFormula,
      minFloor: val.kind === "custom-formula" ? val.minFloor : null,
      maxCap: val.kind === "custom-formula" ? val.maxCap : null,
    }));
    state.errorsByIndex.delete(index);
    this._rerenderEffectsPart();
  }

  /**
   * Toggle a chip in multi-select chip groups (DR bypass, energy types, condition immunities).
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onToggleEffectChip(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    const chipGroup = target?.dataset?.chipGroup;
    const chipValue = target?.dataset?.chipValue;
    if (!Number.isInteger(index) || !chipGroup || !chipValue) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft || draft.cardKind !== "resistance-dr") return;

    const toggleList = (list) => (list.includes(chipValue) ? list.filter((v) => v !== chipValue) : [...list, chipValue]);

    let nextDraft = draft;
    switch (chipGroup) {
      case "bypassTraits":
        nextDraft = { ...draft, bypassTraits: toggleList(draft.bypassTraits) };

        break;
      case "energyTypes":
        nextDraft = { ...draft, energyTypes: toggleList(draft.energyTypes) };

        break;
      case "conditionOrTraitImmunities":
        nextDraft = { ...draft, conditionOrTraitImmunities: toggleList(draft.conditionOrTraitImmunities) };

        break;
    // No default
    }

    const state = this._getEffectsUiState();
    state.draftsByIndex.set(index, nextDraft);
    state.errorsByIndex.delete(index);
    this._rerenderEffectsPart();
  }

  /**
   * Switch `ResistanceDR` kind (`dr`, `energy-resistance`, `immunity`, `vulnerability`, `hardness`).
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onSetResistanceKind(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    const resistanceKind = target?.dataset?.resistanceKind;
    if (!Number.isInteger(index) || !resistanceKind) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft || draft.cardKind !== "resistance-dr") return;

    const needsValue = ["dr", "energy-resistance", "hardness"].includes(resistanceKind);
    const nextDraft = {
      ...draft,
      kind: resistanceKind,
      value: needsValue ? (draft.value ?? { kind: "fixed", value: 5 }) : null,
      energyTypes: ["energy-resistance", "vulnerability"].includes(resistanceKind) && draft.energyTypes.length === 0
        ? ["fire"]
        : draft.energyTypes,
    };

    const state = this._getEffectsUiState();
    state.draftsByIndex.set(index, nextDraft);
    state.errorsByIndex.delete(index);
    this._rerenderEffectsPart();
  }

  /**
   * Add a condition clause to an effect draft.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onAddEffectCondition(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    if (!Number.isInteger(index)) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return;

    const rules = getItemAuthoredRules(this.item);
    const toggleRule = rules.find((r) => r?.key === "RollOption" && typeof r.option === "string" && r.option.trim());
    const newClause = toggleRule
      ? { kind: "item-toggle", optionSlug: toggleRule.option, state: "on", label: toggleRule.label }
      : { kind: "preset", presetId: "state-flanking" };

    const nextDraft = {
      ...draft,
      conditions: {
        ...draft.conditions,
        clauses: [...draft.conditions.clauses, newClause],
      },
    };

    const state = this._getEffectsUiState();
    state.draftsByIndex.set(index, nextDraft);
    this._rerenderEffectsPart();
  }

  /**
   * Remove a condition clause from an effect draft.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onRemoveEffectCondition(event, target) {
    if (!this.isSafeEditable) return;
    const index = Number(target?.dataset?.effectIndex);
    const clauseIndex = Number(target?.dataset?.clauseIndex);
    if (!Number.isInteger(index) || !Number.isInteger(clauseIndex)) return;

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return;

    const nextClauses = draft.conditions.clauses.filter((_, i) => i !== clauseIndex);
    const nextDraft = {
      ...draft,
      conditions: { ...draft.conditions, clauses: nextClauses },
    };

    const state = this._getEffectsUiState();
    state.draftsByIndex.set(index, nextDraft);
    this._rerenderEffectsPart();
  }

  /**
   * Jump from a read-only `From Forge` row to the Magic Item Forge tab.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static _onEditInForge(event, target) {
    if (!isItemForgeEligible(this.item)) return;
    this.changeTab("forge", "primary");
  }

  /**
   * Atomically convert legacy `system.changes` into validated `system.rules`,
   * deleting converted change IDs and snapshotting `flags["pf1-next"].legacyBackup`.
   *
   * @protected
   * @this {ItemSheetPF}
   */
  static async _onConvertLegacyChanges(event, target) {
    if (!this.isSafeEditable) return;

    const legacyChanges = collectItemLegacyChanges(this.item);
    if (legacyChanges.length === 0) return;

    const { conversion, updateData } = buildLegacyConversionUpdatePayload(this.item);
    if (conversion.convertedChangeIds.length === 0) {
      const state = this._getEffectsUiState();
      state.legacyNotice = conversion.warnings.join(" ") || "No legacy changes could be converted automatically.";
      this._rerenderEffectsPart();
      return;
    }

    const state = this._getEffectsUiState();
    state.draftsByIndex.clear();
    state.errorsByIndex.clear();
    state.rawJsonByIndex.clear();
    state.legacyNotice = conversion.remainingLegacyChanges.length > 0
      ? `Converted ${conversion.convertedChangeIds.length} change(s); ${conversion.remainingLegacyChanges.length} kept in Legacy Changes.`
      : null;

    await this.item.update(updateData);
    this._rerenderEffectsPart();
  }

  /**
   * Prepare Changes Tab Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareChangesContext(context, options) {
    const item = this.item,
      system = item.system,
      actor = item.actor;

    const collator = pf1.utils.i18n.sortCollator;

    context.dr = pf1.utils.internal.parseResistances(this.item.system.dr, "dr");
    context.eres = pf1.utils.internal.parseResistances(this.item.system.eres, "eres");

    // Prepare alignment change
    const alignmentChange = this.item.system.alignmentChange;
    if (alignmentChange) {
      context.alignmentChange = pf1.utils.internal.formatAlignmentChange(alignmentChange);
    }

    // Add skill list to items that support them
    if (system.classSkills?.size) {
      context.classSkills = [...system.classSkills]
        .map((sklId) => ({
          id: sklId,
          label: this.actor?.getSkillInfo(sklId)?.fullName || pf1.utils.packs.skills[sklId]?.fullName || sklId,
        }));

      const noLabelSkills = context.classSkills.filter((skl) => skl.id === skl.label);
      if (noLabelSkills.length) {
        const allSkills = pf1.utils.getSkills(actor);
        for (const skl of noLabelSkills) {
          if (skl.id in allSkills) {
            skl.label = allSkills[skl.id].fullName;
          }
        }
      }

      context.classSkills.sort((a, b) => collator.compare(a.label, b.label));
    }

    // Prepare change flags
    context.changeFlags = [];
    if (item.system.changeFlags?.size) {
      for (const id of item.system.changeFlags) {
        context.changeFlags.push({
          id,
          label: pf1.config.changeFlags[id] || id,
        });
      }
      context.changeFlags.sort((a, b) => collator.compare(a.label, b.label));
    }

    // Prepare stuff for changes
    if (item.changes?.size) {
      const customTargets = new Set(["skill", "cl", "sl", "concentration", "asf"]);

      const buffTargets = pf1.utils.internal.getBuffTargets("buffs", { actor, item });

      let showPriority = false;
      context.changes
        = item.changes?.map((/** @type {pf1.models.components.Change} */ ch) => {
          const target = buffTargets[ch.target];
          const typeLabel = pf1.config.bonusTypes[ch.type];
          const chData = {
            change: ch,
            isValid: !!target,
            label: target?.label ?? ch.target,
            isDeferred: ch.isDeferred,
            isCustom: customTargets.has(ch.target?.split(".", 1)?.[0]),
            isSimple: ch.isSimple,
            cssClass: ch.cssClass,
            isAdd: ch.operator === "add",
            isSet: ch.operator === "set",
            ...ch,
            isValidType: !!typeLabel,
            typeLabel: typeLabel || ch.type,
            id: ch.id,
          };
          chData.priority ||= 0;
          if (chData.priority !== 0) showPriority = true;
          return chData;
        }) ?? [];

      context.changePriority = showPriority;
    }

    // Prepare stuff for items with context notes
    if (system.contextNotes) {
      const noteTargets = pf1.utils.internal.getBuffTargets("contextNotes", { actor, item });
      context.contextNotes = {};
      for (const [key, note] of Object.entries(system.contextNotes)) {
        const target = noteTargets[note.target];
        const category = pf1.config.contextNoteCategories[target?.category];
        let label = category ? category.label + " – " : "";
        label += target?.label || note.target;

        context.contextNotes[key] = {
          ...note,
          note,
          isValid: !!target,
          label,
        };
      }
    }
  }

  /**
   * Prepare Links Tab Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareLinksContext(context, options) {
    context.links = {
      list: [],
    };

    // Add charges link type
    if (pf1.const.chargeSharingItems.has(this.item.type)) {
      context.links.list.push({
        id: "charges",
        label: _loc("PF1.Links.charges.Label"),
        help: _loc("PF1.Links.charges.Help"),
        items: [],
        canDeleteLink: false,
      });
    }

    // Add children link type
    const item = this.item;
    context.links.list.push(
      {
        id: "children",
        label: _loc("PF1.Links.children.Label"),
        help: _loc("PF1.Links.children.Help"),
        items: [],
        canDeleteLink: true,
      },
      {
        id: "supplements",
        label: _loc("PF1.Links.supplements.Label"),
        help: _loc("PF1.Links.supplements.Help"),
        fields: {
          // TODO: Add child link creation toggle
          /*
          asChild: {
            type: "Boolean",
            label: _loc("PF1.AsChild"),
          },
          */
          ...(item.system.constructor.metadata?.supplementLevel && {
            level: {
              type: "number",
              number: {
                min: 0,
                step: 1,
              },
              label: _loc("PF1.Level"),
              tooltip: _loc("PF1.Links.supplements.LevelHint"),
            },
          }),
        },
        items: [],
        canDeleteLink: true,
      },
    );

    // Post process data
    const actor = item.actor;

    for (const links of context.links.list) {
      links.cssClass = context.tabs.links[links.id]?.cssClass;

      const linkList = item.system.links?.[links.id] || [];
      for (const [index, item_] of linkList.entries()) {
        const linkData = foundry.utils.deepClone(item_);
        linkData.index = index; // Record index so sorted lists maintain data cohesion

        const linkedItem = pf1.utils.internal.fromUuid(linkData.uuid, actor);
        if (!linkedItem) linkData.broken = true;
        linkData.img = linkedItem?.img || Item.implementation.getDefaultArtwork(linkedItem);

        // Fill in name if it's not in the local data
        linkData.name ||= linkedItem?.name;

        // Add item to stack
        links.items.push(linkData);
      }
    }
  }

  /**
   * Prepare Advanced Tab Context
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareAdvancedContext(context, options) {
    // Container info
    context.container = this.item.container;

    // Add item flags
    const flags = context.system.flags ?? {};
    context.flags ??= {};
    context.flags.boolean = flags.boolean ?? [];
    context.flags.dictionary = flags.dictionary ?? {};

    this._prepareScriptCalls(context);

    this._prepareActiveEffects(context, options);
  }

  /**
   * Prepare Active Effects
   *
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareActiveEffects(context, options) {
    context.activeEffects = [];

    for (const ae of this.item.effects) {
      const isTracker = ae.type === "buff";

      context.activeEffects.push({
        id: ae.id,
        document: ae,
        img: ae.img,
        name: ae.name,
        isTracker,
        labels: {
          type: CONFIG.ActiveEffect.typeLabels[ae.type],
        },
        canDelete: !isTracker,
      });
    }
  }

  get showIdentified() {
    return true;
  }

  get canShowSource() {
    return true;
  }

  /**
   * Populate sidebar fields.
   *
   * @protected
   * @param {object} context
   */
  _addSidebarFields(context) {
    /** @type {SidebarField[]} */
    context.sidebarFields = [];
  }

  _prepareContentSource(context) {
    if (!this.canShowSource) return;

    const sources = this._getContentSources();
    if (!sources?.length) return;

    const main = this._selectContentSource(sources);

    context.bookSources = {
      all: sources,
      main,
      extras: sources.length > 1 ? sources.filter((s) => s !== main) : null,
    };
  }

  _selectContentSource(sources) {
    if (!sources?.length) return null;

    sources.sort((a, b) => b.datestamp - a.datestamp);

    return sources[0];
  }

  _getContentSources() {
    /** @type {pf1.models.components.SourceModel[]} */
    const sources = this.item.system.sources ?? [];
    return sources.map((source) => {
      const info = source.getFullInfo();
      info.title ||= source.id || _loc("PF1.Unknown"); // Attempt to amend invalid/bad entries
      return info;
    });
  }

  _prepareScriptCalls(context) {
    context.scriptCalls = null;

    const categories = pf1.registry.scriptCalls.filter((category) => category.itemTypes.has(this.item.type));
    // Don't show the Script Calls section if there are no categories for this item type
    if (!categories.length) return;

    context.scriptCalls = {};

    // Iterate over all script calls, and adjust data
    const scriptCalls = this.item.scriptCalls;

    // Create categories, and assign items to them
    for (const { id, name, info } of categories) {
      const items = scriptCalls?.filter((sc) => sc.category === id && !sc.hide) ?? [];
      if (!items.length) continue; // Hide empty categories

      context.scriptCalls[id] = {
        name,
        tooltip: info,
        items: items.sort((a, b) => b.priority - a.priority),
        dataset: {
          category: id,
        },
      };
    }

    // Add invalid category for cases where the category does not match anything else
    const catIds = new Set(categories.map((c) => c.id));
    const invalidSCs = scriptCalls.filter((sc) => !catIds.has(sc.category));
    if (invalidSCs.length) {
      context.scriptCalls._invalid = {
        name: _loc("PF1.ScriptCall.Errors.InvalidCategory"),
        items: invalidSCs,
      };
    }
  }

  /* -------------------------------------------- */

  /**
   * Get Sidebar Tooltip Content
   *
   * @abstract
   * @protected
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Array<string>}
   */
  async _getSidebarTooltipContent(event, target) {
    // const type = event.target.dataset.tooltipType;
    return [];
  }

  /**
   * Validate input formula for basic errors.
   *
   * @internal
   * @param {HTMLElement} el
   */
  async _validateFormula(el) {
    const formula = el.value;
    if (!formula) return;

    let roll;
    // Test if formula even works
    try {
      roll = Roll.create(formula || "0");
      await roll.evaluate({ allowInteractive: false });
    }
    catch (e) {
      el.dataset.tooltip = e.message;
      el.classList.add("invalid");
      el.setCustomValidity(e.message);
      return;
    }

    // Formulas not meant for checks or other rolls must be deterministic
    if (el.classList.contains("simple")) {
      if (!roll.isDeterministic || formula.includes("@")) {
        el.dataset.tooltip = "PF1.Warning.FormulaMustBeSimple";
        el.classList.add("invalid");
        el.setCustomValidity(_loc("PF1.Warning.FormulaMustBeSimple"));
      }
    }
    // TODO: Make this selection better
    else if (!el.classList.contains("roll")) {
      if (!roll.isDeterministic) {
        el.dataset.tooltip = "PF1.Warning.FormulaMustBeDeterministic";
        el.classList.add("invalid");
        el.setCustomValidity(_loc("PF1.Warning.FormulaMustBeDeterministic"));
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  _onClose(...args) {
    super._onClose(...args);

    this.#controller?.abort();
    this.#controller = null;
  }

  /**
   * Activate listeners for interactive item sheet events
   *
   * @override
   * @hidden
   */
  async _onRender(context, options) {
    await super._onRender(context, options);

    const editable = this.isSafeEditable;

    this.element.classList.toggle("locked", !this.isSafeEditable);
    this.element.classList.toggle("editable", this.isSafeEditable);

    this.#resetPending();

    this.#controller?.abort();
    this.#controller = new AbortController();

    const html = this.window.content;

    // Apply root element details
    html.dataset.tooltipClass = "pf1";
    html.classList.toggle("editable", editable);
    html.classList.toggle("locked", !editable);

    // Generic click listener
    html.addEventListener("click", this.#onClick.bind(this), { signal: this.#controller.signal });
    html.addEventListener("change", this.#onChange.bind(this), { signal: this.#controller.signal });
    html.addEventListener("wheel", this.#onWheel.bind(this), { signal: this.#controller.signal, passive: true });

    html.addEventListener("pointerenter", this._onPointerEnter.bind(this), {
      signal: this.#controller.signal,
      passive: true,
      capture: true,
    });
    html.addEventListener("pointerleave", this._onPointerLeave.bind(this), {
      signal: this.#controller.signal,
      passive: true,
      capture: true,
    });

    const hasActor = !!this.actor;

    // Mark proficiency in indeterminate state if not forced but actor has it.
    if (
      hasActor
      && this.item.system.proficient !== true
      && ["weapon", "equipment", "attack"].includes(this.item.type)
    ) {
      if (this.item.system.isProficient) {
        const proficiency = html.querySelector("input[name='system.proficient']");
        if (proficiency) proficiency.indeterminate = true;
      }
    }

    // Mark broken in indeterminate state if it's automatically designated broken but not explicitly
    if (this.item.isPhysical) {
      if (this.item.system.isBroken && this.item.system.broken !== true) {
        const broken = html.querySelector("input[name='system.broken']");
        if (broken) {
          broken.indeterminate = true;
          broken.dataset.tooltip = "PF1.AutoBroken";
        }
      }
    }

    /* -------------------------------------------- */
    /*  Script Calls
    /* -------------------------------------------- */

    // Everything below here is only needed if the sheet is editable
    if (!editable) {
      for (const el of html.querySelectorAll("span.text-box")) {
        el.classList.add("readonly");
      }
      return;
    }

    this._onPostRender(html);
  }

  /**
   * Post-Render handling
   *
   * Sheet handling that is not needed for rendering
   *
   * @internal
   * @param {HTMLElement} html
   */
  async _onPostRender(html) {
    // Add warning about formulas
    for (const el of html.querySelectorAll("input.formula")) {
      this._validateFormula(el);
    }
  }

  /**
   * Click handler
   *
   * @param {PointerEvent} event
   */
  #onClick(event) {
    if (!event.cancelable) return; // Event has been canceled

    const target = event.target.closest("[data-action]");

    // Non-action click handler
    if (!target) {
      this._onClick(event, event.target);
    }
  }

  /**
   * Non-action button clicks
   *
   * @hidden
   * @protected
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} target - Click target
   * @returns {boolean | void} - True if this click was handled, false otherwise
   */
  _onClick(event, target) {
    if (target.dataset.action) return;

    switch (target.tagName) {
      // <input> handler
      case "INPUT":
        // Select the whole text on click
        if (target.classList.contains("select-on-click")) {
          target.select();
          return true;
        }
        return false;
      // <span> handler
      // TODO: Convert to action
      case "SPAN":
        // Originally matched span.text-box.value, simplified here
        if (target.dataset.for && target.classList.contains("text-box")) {
          this._onSpanTextInput(event, target);
          return true;
        }
    }

    return false;
  }

  /**
   * Handle change events
   *
   * @param {Event} event
   */
  #onChange(event) {
    const target = event.target;

    if (!target.name) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      this._onChange(event, target);
    }
  }

  /**
   * Nameless Change Event
   *
   * Handler for any change event that did not target an element with name.
   *
   * @abstract
   * @param {Event} event
   * @param {HTMLElement} target
   * @returns {boolean} - True if the change was handled, false otherwise.
   */
  async _onChange(event, target) {
    const effectField = target?.dataset?.effectField;
    if (!effectField) return false;

    if (!this.isSafeEditable) return true;

    // Toolbar ability type selector for feat items
    if (effectField === "item.abilityType") {
      await this.item.update({ "system.abilityType": target.value || "na" });
      return true;
    }

    const index = Number(target.dataset.effectIndex);
    if (!Number.isInteger(index) || index < 0) return true;

    const state = this._getEffectsUiState();

    // Raw JSON textarea editing
    if (effectField === "rawJson") {
      state.rawJsonByIndex.set(index, target.value);
      state.errorsByIndex.delete(index);
      return true;
    }

    const draft = this._getOrCreateEffectDraft(index);
    if (!draft) return true;

    const rawValue = target.type === "checkbox" ? target.checked : target.value;
    const rules = getItemAuthoredRules(this.item);
    const defaultToggle = rules.find((r) => r?.key === "RollOption" && typeof r.option === "string");
    const defaultChoice = rules.find((r) => r?.key === "ChoiceSet" && typeof r.flag === "string");

    const nextDraft = applyEffectDraftFieldMutation(draft, effectField, rawValue, {
      checked: target.type === "checkbox" ? target.checked : undefined,
      bracketIndex: target.dataset.bracketIndex,
      clauseIndex: target.dataset.clauseIndex,
      defaultToggleSlug: defaultToggle?.option,
      defaultChoiceFlag: defaultChoice?.flag,
    });

    state.draftsByIndex.set(index, nextDraft);

    // Live formula syntax validation on custom formula input
    if (effectField === "value.formula") {
      const check = validateFormulaSyntax(String(rawValue ?? ""));
      if (check.valid) {
        state.errorsByIndex.delete(index);
      }
      else {
        state.errorsByIndex.set(index, [check.error || "Invalid formula syntax."]);
      }
    }
    else {
      state.errorsByIndex.delete(index);
    }

    this._rerenderEffectsPart();
    return true;
  }

  /** Pending events */
  #PENDING = {
    leave: {},
  };

  #resetPending() {
    this.#PENDING.leave = {};
  }

  /**
   * Wheel Handler
   *
   * @param {WheelEvent} event
   */
  #onWheel(event) {
    if (!event.ctrlKey) return; // Require control to be held

    const target = event.target;
    if (!target.classList.contains("wheel-adjust")) return;

    const { for: subject, wheelStep, min, max } = target.dataset;
    if (!wheelStep || !subject) return;

    const isInput = target instanceof HTMLInputElement;
    const value = parseFloat(isInput ? target.value : target.textContent);
    if (Number.isNaN(value)) return;

    const increase = -Math.sign(event.deltaY);
    const amount = parseFloat(target.dataset.wheelStep) || 1;

    const minValue = min?.length ? parseInt(min) : -Infinity;
    const maxValue = max?.length ? parseInt(max) : Infinity;
    const newValue = Math.clamp(value + amount * increase, minValue, maxValue);

    if (isInput) {
      target.value = newValue;
    }
    else {
      target.textContent = newValue;
    }

    if (!this.#PENDING.leave[subject]) {
      this.#PENDING.leave[subject] = true;

      target.addEventListener("pointerleave", () => this._onFinishWheelUpdate(target), {
        passive: true,
        once: true,
        signal: this.#controller.signal,
      });
    }
  }

  static WHEEL_UPDATE_SCOPES = ["action"];

  /**
   * Finalize Wheel Update
   *
   * @protected
   * @param {HTMLElement} target
   * @returns {object | void} - object with wheel element info, undefined if this is not valid element
   */
  _onFinishWheelUpdate(target) {
    const updateTarget = target.dataset.for;
    delete this.#PENDING.leave[updateTarget];

    const isInput = target instanceof HTMLInputElement;

    const value = parseInt(isInput ? target.value : target.textContent);
    if (Number.isNaN(value)) throw new Error("Wheel update resulted in invalid value!");

    const [scope, id, subject] = updateTarget.split(".");

    if (!this.constructor.WHEEL_UPDATE_SCOPES.includes(scope))
      throw new Error(`Unsupported wheel update scope: ${scope}`);

    if (scope === "action") {
      const action = this.item.actions.get(id);
      if (!action) throw new Error(`Action "${id}" not found!`);

      switch (subject) {
        case "uses":
          // console.debug(`PF1 | Updating action "${action.id}" uses from`, action.uses?.self?.value || 0, "to", value);
          action.update({ "uses.self.value": value });
          return;
      }
    }

    // Return info, in case this was unhandled, to inheritors
    return { scope, id, subject, value };
  }

  /**
   * Pointer Enter event handler delegate
   *
   * @hidden
   * @internal
   * @param {PointerEvent} event
   */
  _onPointerEnter(event) {
    const target = event.target;

    // Sidebar tooltip
    if (target.matches(".details-tooltip")) {
      this._onDisplaySidebarTooltip(event, target);
    }
    // Open Change Menu
    else if (target.matches(".change[data-change-id] a.menu")) {
      this._onOpenChangeMenu(event, target);
    }
  }

  /**
   * Pointer Leave event handler delegate
   *
   * @hidden
   * @internal
   * @param {PointerEvent} event
   */
  _onPointerLeave(event) {
    const target = event.target;

    if (target.matches(".details-tooltip")) {
      game.tooltip.deactivate();
    }
    else if (target.matches(".change[data-change-id] a.menu")) {
      game.tooltip.deactivate();
    }
  }

  // --- ACTIONS ---

  /**
   * Open Material Selector
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onMaterialSelector(event, target) {
    event.preventDefault();

    const name = target.dataset.for;

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.MaterialSelector && o.name === name && o.document === this.item,
    );
    app ??= new pf1.applications.MaterialSelector({ name, document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Open Alignment Change Editor
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} _target - Click target
   */
  static _onEditAlignmentChange(event, _target) {
    if (!this.isSafeEditable) return;

    event.preventDefault();

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.AlignmentChangeEditor && o.document === this.item,
    );
    app ??= new pf1.applications.AlignmentChangeEditor({ document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Edit Active Effect
   *
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onEditActiveEffect(event, target) {
    event.preventDefault();

    const { effectId } = target.closest("[data-effect-id]").dataset;

    this.item.effects.get(effectId).sheet.render(true);
  }

  /**
   * Create Active Effect
   *
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onCreateActiveEffect(event, target) {
    event.preventDefault();

    const createOptions = {
      parent: this.item,
    };

    const options = {
      // Disallow tracker type
      types: ActiveEffect.TYPES.filter((t) => t !== "buff"),
    };

    // Directly create new AE if only one valid type is available
    if (options.types.length === 1) {
      return ActiveEffect.create({
        name: _loc("DOCUMENT.New", { type: _loc("DOCUMENT.ActiveEffect") }),
        img: this.item.img,
      },
      {
        parent: this.item,
        renderSheet: true,
      });
    }

    // Otherwise query user
    ActiveEffect.createDialog(undefined, createOptions, options);
  }

  /**
   * Delete Active Effect
   *
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onDeleteActiveEffect(event, target) {
    event.preventDefault();

    const { effectId } = target.closest("[data-effect-id]").dataset;

    const ae = this.item.effects.get(effectId);
    if (ae.type === "buff") throw new Error("Tracker AEs not allowed to be deleted"); // Should not be possible

    let confirm = true;
    const skipConfirm = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    if (!skipConfirm) {
      confirm = await foundry.applications.api.DialogV2.confirm({
        id: "delete-active-effect-{id}",
        classes: ["pf1", "delete-active-effect"],
        window: {
          title: _loc("PF1.ActiveEffect.Delete.Title", { name: ae.name }),
          icon: "fa-solid fa-trash",
        },
        content: `<p>${_loc("PF1.ActiveEffect.Delete.Prompt", { item: this.item.name })}</p>`,
        modal: true, // Prevent other interactions until this dialog is resolved,
      });
    }

    if (confirm) return ae.delete();
  }

  /**
   * Edit <span> input
   *
   * @internal
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  _onSpanTextInput(event, target) {
    // Replace span element with an input (text) element
    const newEl = document.createElement("INPUT");
    newEl.type = "text";

    // Copy data props
    for (const [key, value] of Object.entries(target.dataset)) {
      newEl.dataset[key] = value;
    }

    // Copy wheeling information
    if (target.classList.contains("wheel-adjust")) {
      newEl.classList.add("wheel-adjust");
    }

    // Set value of new input element
    let prevValue = target.textContent;
    if (target.classList.contains("placeholder")) prevValue = "";

    const noCap = target.classList.contains("no-value-cap");

    const name = target.getAttribute("name");
    let maxValue;
    if (name) {
      newEl.name = name;
      prevValue = foundry.utils.getProperty(this.item, name) || "";
      if (typeof prevValue !== "string") prevValue = prevValue.toString();

      if (name.endsWith(".value") && !noCap) {
        const maxName = name.replace(/\.value$/, ".max");
        maxValue = foundry.utils.getProperty(this.item, maxName);
      }
    }
    newEl.value = prevValue;

    // Toggle classes
    const forbiddenClasses = new Set(["placeholder", "direct", "allow-relative"]);
    for (const cls of target.classList) {
      if (!forbiddenClasses.has(cls)) newEl.classList.add(cls);
    }

    // Replace span with input element
    const allowRelative = target.classList.contains("allow-relative"),
      clearValue = parseFloat(target.dataset.clearValue || "0");
    target.replaceWith(newEl);
    let changed = false;

    function resetSpanInput() {
      // console.debug("PF1 | Cancelling <span> edit, resetting element.");
      newEl.replaceWith(target);
      // Cleanup
      newEl.removeEventListener("keypress", keyPressHandler);
      newEl.removeEventListener("focusout", focusOutHandler);
      newEl.remove();
    }

    function keyPressHandler(event) {
      if (event.key !== "Enter") return;
      changed = true;
      if (allowRelative) {
        const number = pf1.utils.internal.adjustNumberByStringCommand(
          parseFloat(prevValue),
          newEl.value,
          maxValue,
          clearValue,
        );
        newEl.value = number;
      }

      if (newEl.value.toString() === prevValue.toString()) {
        resetSpanInput();
      }
      else {
        this._onCommitSpanTextInput(event, newEl);
      }
    }

    function focusOutHandler(event) {
      if (changed) return;
      changed = true;

      if (allowRelative && parseFloat(prevValue) !== parseFloat(newEl.value)) {
        const number = pf1.utils.internal.adjustNumberByStringCommand(
          parseFloat(prevValue),
          newEl.value,
          maxValue,
          clearValue,
        );
        newEl.value = number;
      }

      if (newEl.value === prevValue) {
        resetSpanInput();
      }
      else {
        this._onCommitSpanTextInput(event, newEl);
      }
    }

    newEl.addEventListener("keypress", keyPressHandler, { signal: this.#controller.signal });
    newEl.addEventListener("focusout", focusOutHandler, { once: true, signal: this.#controller.signal });

    // Select text inside new element
    newEl.focus();
    newEl.select();
  }

  /**
   * Submit <span> input value
   *
   * @internal
   * @param {Event} event
   * @param {HTMLElement} target
   * @throws {Error}
   * @returns {Promise<void>}
   */
  _onCommitSpanTextInput(event, target) {
    const [scope, id, subject] = target.dataset.for.split(".");
    if (scope !== "action") throw new Error(`Unsupported update scope: ${scope}`);

    /** @type {pf1.models.components.Action} */
    const action = this.item.actions.get(id);

    const isInput = target instanceof HTMLInputElement;
    let value;
    if (isInput) value = target.value;
    else value = target.textContent;
    value = parseFloat(value);

    const paths = {
      uses: "uses.self.value",
    };

    const name = paths[subject];
    if (!name) throw new Error(`Invalid indirect update subject: ${subject}`);

    return action.update({ [name]: value });
  }

  /* -------------------------------------------- */

  /**
   * Open Compendium Browser
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onCompendiumBrowser(event, target) {
    event.preventDefault();

    const category = target.dataset.category;

    // TODO: Apply filters
    pf1.applications.compendiums[category].render({ force: true, focus: true });
  }

  /**
   * Create Script Call
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   */
  static async _onCreateScriptCall(event) {
    // Find valid category
    const category = pf1.registry.scriptCalls.find((category) => category.itemTypes.has(this.item.type));
    if (!category) throw new Error("No valid script call categories found!");

    // Find semi-unique name
    let i = 1;
    const baseName = _loc("PF1.ScriptCall.NewName");
    let name = baseName;
    const names = new Set(this.item.scriptCalls?.map((s) => s.name));
    while (names.has(name)) {
      name = `${baseName} (${i++})`;
    }

    const newScripts = await pf1.models.components.ScriptCall.create(
      [{ name, category: category.id, type: "script" }],
      {
        parent: this.item,
      },
    );

    if (newScripts) for (const script of newScripts) script.edit();
  }

  /**
   * Delete Script Call
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteScriptCall(event, target) {
    if (!this.isSafeEditable) return;

    const scriptId = target.closest("[data-script-id]").dataset.scriptId;
    /** @type {pf1.models.components.ScriptCall} */
    const script = this.item.scriptCalls.get(scriptId);

    if (!script) throw new Error(`Script Call "${scriptId}" not found!`);

    const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-script-{id}",
          classes: ["pf1", "delete-prompt", "delete-script-call"],
          window: {
            title: _loc("PF1.ScriptCall.Delete.Title", { script: script.name }),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.ScriptCall.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) script.delete();
  }

  /**
   * Edit Script Call
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditScriptCall(event, target) {
    const scriptId = target.closest("[data-script-id]").dataset.scriptId;
    /** @type {pf1.models.components.ScriptCall} */
    const script = this.item.scriptCalls.get(scriptId);

    if (!script) throw new Error(`Script Call "${scriptId}" not found!`);

    script.edit({ editable: this.isSafeEditable });
  }

  /**
   * Hide Script Call
   * or unhide
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onHideScriptCall(event, target) {
    const scriptId = target.closest("[data-script-id]").dataset.scriptId;
    /** @type {pf1.models.components.ScriptCall} */
    const script = this.item.scriptCalls.get(scriptId);

    if (!script) throw new Error(`Script Call "${scriptId}" not found!`);

    script.update({ hidden: !script.hidden });
  }

  /**
   * Open Help Browser
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onHelpBrowser(event, target) {
    event.preventDefault();

    ui.pf1Help.openUrl(target.dataset.url);
  }

  /**
   * Display Chat Card
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onCard(event, target) {
    this.item.system.displayCard();
  }

  /**
   * Edit Sources
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditSources(event, target) {
    pf1.applications.ContentSourceEditor.open(this.item, { editable: this.isSafeEditable });
  }

  /**
   * Is editable and doing so is safe
   *
   * @internal
   * @type {boolean}
   */
  get isSafeEditable() {
    return this.isEditable && !this.isFragile;
  }

  /**
   * By default, returns true only for GM
   *
   * @override
   * @hidden
   */
  _canDragStart(selector) {
    return true;
  }

  /**
   * Override of drag start event handler
   *
   * @override
   * @internal
   * @param {DragEvent} event
   */
  _onDragStart(event) {
    const elem = event.target;

    // Drag action
    const actionId = elem.dataset.actionId;
    if (actionId) {
      /** @type {pf1.models.components.Action} */
      const action = this.item.actions.get(actionId);
      const obj = { type: pf1.const.dragTypes.action, uuid: action.uuid, actionId: action.id, data: action.toObject() };
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }

    // Drag Change
    const changeId = elem.dataset.changeId;
    if (changeId) {
      /** @type {pf1.models.components.Change} */
      const ch = this.item.changes.get(changeId);
      const obj = { type: pf1.const.dragTypes.change, data: ch.toObject(), changeId, uuid: ch.uuid };
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }

    if (elem.dataset.modificationId) {
      const { modificationId } = elem.dataset;
      const component = this.item.system.mods[modificationId];
      const dragData = {
        type: pf1.const.dragTypes.modification,
        data: component.toObject(),
        source: this.item.uuid,
        modificationId,
      };
      event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
      return;
    }

    // Active Effect
    if (elem.dataset.effectId) {
      const effect = this.item.effects.get(elem.dataset.effectId);
      const dragData = effect?.toDragData();
      if (dragData) event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
      return;
    }

    // Drag link
    if (elem.matches(".links-item .item-name")) {
      const el = elem.closest("[data-uuid]");
      const type = el.closest("[data-tab]")?.dataset.tab;
      const uuid = pf1.utils.internal.uniformUuid(el.dataset.uuid, this.actor);
      const index = Number(el.dataset.index);
      const link = this.item.system.links?.[type]?.[index];
      const obj = { type: "Item", uuid, pf1Link: {} };
      if (link) obj.pf1Link.level = link.level;
      event.dataTransfer.setData("text/plain", JSON.stringify(obj));
      return;
    }
  }

  /**
   * Allow non-GM to drag&drop actions and items (for containers) to this sheet.
   *
   * @override
   * @hidden
   */
  _canDragDrop() {
    return this.isSafeEditable;
  }

  /**
   * Handle item drop events
   *
   * @param {Event} event     - The originating drop event
   * @param {pf1.documents.ItemPF} srcDoc   - The dropped item document
   * @param {object} dropData - The drop data
   * @returns {Promise<void>}
   */
  async _onDropItem(event, srcDoc, dropData) {
    const item = this.item;

    // Link charges
    if (event.target.closest(".uses-source")) {
      // If the dropped item isn't on the same actor, abort
      if (!srcDoc || srcDoc.actor !== item.actor) return;
      if (srcDoc.system.tag === item.system.tag) return; // Same item
      if (srcDoc.links.charges) {
        ui.notifications.warn("PF1.Warning.CannotCreateChargeLink2", {
          localize: true,
          format: { target: item.name, source: srcDoc.name, deepTarget: srcDoc.links.charges.name },
        });
        return; // Already has a resource parent
      }
      if (!srcDoc.actor.system.resources[srcDoc.system.tag]) return; // Not a valid resource

      // Add as resource parent
      await item.update({ "system.uses.source": srcDoc.system.tag });
    }
    // Links handler
    else {
      const linksTab = event.target.closest(".tab.links .tab[data-group='links']");
      if (linksTab) this._onDropLink(event, dropData);
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {DragEvent} event
   */
  async _onDrop(event) {
    if (!this.isSafeEditable) return;

    event.preventDefault();
    event.stopPropagation();

    const dropData = CONFIG.ux.TextEditor.getDragEventData(event);
    const { type, uuid } = dropData;

    // Dropped into a text box or textarea
    // Special case for charge link field
    const target = event.target;
    if (
      target.matches("textarea,input[type='text']")
      && target.name !== "system.uses.source"
      && !target.disabled
      && !target.readOnly
    ) {
      return this._onDropText(event, dropData);
    }

    if (!type) return void console.warn("PF1 | Unrecognized drop data received"); // Weird drop, just bail out on it

    const documentClass = foundry.utils.getDocumentClass(dropData.type);
    if (documentClass) {
      const doc = await documentClass.fromDropData(dropData);
      return this._onDropDocument(event, dropData, doc);
    }

    this._onDropComponent(event, dropData);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _onDropDocument(event, dropData, srcDoc) {
    switch (dropData.type) {
      case "ActiveEffect":
        this.changeTab("advanced", "primary");
        return this._onDropActiveEffect(event, srcDoc);
      case "Item":
        return this._onDropItem(event, srcDoc, dropData);
      case "Macro": {
        const categories = pf1.registry.scriptCalls.filter((category) => category.itemTypes.has(this.item.type));
        if (categories.length === 0) {
          ui.notifications.warn("PF1.Warning.InvalidItemSheetDrop", { format: { type: dropData.type } });
          return;
        }

        const categoryChoices = {};
        for (const c of categories) {
          categoryChoices[c.id] = c.name;
        }

        const preSelectCategory = event.target.closest(".script-calls [data-category]")?.dataset.category;

        const result = await foundry.applications.api.DialogV2.wait({
          id: "select-script-category-{id}",
          classes: ["pf1", "script-category-select", "standard-form"],
          window: {
            title: _loc("PF1.ScriptCall.SelectCategory"),
            icon: "fa-solid fa-rectangle-list",
          },
          content: await foundry.applications.handlebars.renderTemplate(
            "systems/pf1-next/templates/apps/script-category-select.hbs",
            {
              id: "add-macro-" + this.id,
              categories: categoryChoices,
              category: preSelectCategory,
            },
          ),
          buttons: [{
            label: "PF1.Confirm",
            callback: (event, button, dialog) => new foundry.applications.ux.FormDataExtended(button.form).object,
          }],
          modal: true,
        });

        if (!result) return;

        const { category, priority } = result;

        await pf1.models.components.ScriptCall.create(
          [
            {
              type: "macro",
              value: dropData.uuid,
              priority,
              category,
            },
          ],
          {
            parent: this.item,
          },
        );

        this.changeTab("advanced", "primary", { event });
        break;
      }
    }
  }

  async _onDropComponent(event, dropData) {
    const item = this.item;
    const srcDoc = dropData.uuid ? await fromUuid(dropData.uuid) : null;

    switch (dropData.type) {
      // Handle actions
      case pf1.const.dragTypes.action: {
        const actionData = srcDoc.toObject();

        /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>} */
        const parentItem = srcDoc.item;

        const actionId = actionData._id || dropData.actionId;

        this.changeTab("details", "primary", { event });

        // Re-order
        if (parentItem === item) {
          const targetActionId = event.target.closest(".item[data-action-id]")?.dataset.actionId;
          const target = this.item.actions.get(targetActionId);
          if (!target) return void console.debug("Action dropped at an indeterminate location; ignoring");

          // Dropped onto self, ignore.
          if (targetActionId === actionId) return void console.debug(`Action [${dropData.uuid}] dropped onto itself; ignoring`);

          /** @type {pf1.models.components.Action[]} */
          const siblings = item.actions.filter((a) => a.id !== srcDoc.id);

          const sortResults = foundry.utils.performIntegerSort(srcDoc, { target, siblings });

          const sortUpdates = {};
          for (const sr of sortResults) {
            sr.update._name = sr.target.name;
            sortUpdates[sr.target.id] = sr.update;
          }

          await this.item.update({ "system.actions": sortUpdates });
        }
        // Add to another item
        else {
          delete actionData._id;
          return pf1.models.components.Action.create([actionData], { parent: this.item });
        }
        break;
      }
      case pf1.const.dragTypes.change:
        return this._onDropChange(event, dropData);
      case pf1.const.dragTypes.modification:
        return this._onDropModification(event, dropData);
      case pf1.const.dragTypes.source: {
        const src = dropData.data;
        const origin = await fromUuid(dropData.uuid);
        if (!origin) return;
        if (origin === this.item) return; // From same item

        const sources = this.item.toObject().system.sources ?? [];

        // Disallow same ID source copy
        if (src.id && sources.some((osrc) => (src.id ? osrc.id === src.id : osrc.title === src.title))) {
          ui.notifications.warn("PF1.ContentSource.Errors.DuplicateID", { localize: true });
          return;
        }

        sources.push(src);
        await this.item.update({ "system.sources": sources });
        if (!event.shiftKey) {
          pf1.applications.ContentSourceEditor.open(this.item);
          // TODO: Activate desired tab.
        }
        break;
      }
      default:
        ui.notifications.warn("PF1.Warning.InvalidItemSheetDrop", { format: { type: dropData.type } });
        break;
    }
  }

  /**
   * Handle dropping content-linkable data to `<textarea>` or text `<input>`
   *
   * @internal
   * @param {DragEvent} event
   * @param {object} dropData
   * @returns {Promise<void>}
   */
  async _onDropText(event, dropData) {
    if (!dropData) return;

    const elem = event.target;
    if (elem.disabled || elem.readOnly) return;

    event.preventDefault();
    event.stopPropagation();

    let text;

    // Assume plain text if drop data is empty or misses some required common data
    if (foundry.utils.isEmpty(dropData) || !dropData.type || !dropData.uuid) {
      text = event.dataTransfer.getData("text");
      if (!text) return void ui.notifications.warn("PF1.Error.InvalidTextDrop", { localize: true });
    }
    else {
      text = await CONFIG.ux.TextEditor.getContentLink(dropData, { relativeTo: this.actor });
      if (!text) return void ui.notifications.warn("PF1.Error.InvalidContentLinkDrop", { localize: true });
    }

    // Insert text
    // TODO: Replace painted text if any
    // TODO: Insert at cursor position
    if (elem instanceof HTMLTextAreaElement) {
      elem.value = elem.value ? elem.value + "\n" + text : text;
    }
    // Regular input
    else {
      elem.value = elem.value + text;
    }

    this._onSubmitForm(this.options.form, event); // Save
  }

  /**
   * Handle drop into links
   *
   * @internal
   * @param {DragEvent} event
   * @param {object} data
   */
  async _onDropLink(event, data) {
    // Try to extract the data
    if (!data.type) throw new Error("Invalid drop data received");

    const elem = event.target;
    const category = elem.closest("[data-tab]").dataset.tab;

    const targetItem = await fromUuid(data.uuid);
    if (!targetItem || !(targetItem instanceof Item))
      throw new Error(`UUID did not resolve to valid item: ${data.uuid}`);

    // Add extra data
    const extraData = {};
    switch (category) {
      case "supplements": {
        const level = data.pf1Link?.level;
        if (Number.isNumeric(level)) extraData.level = level;
        break;
      }
    }

    await this.item.createItemLink(category, targetItem, extraData, { interactive: true });
  }

  /**
   * Handle spawning the TraitSelector application which allows a checkbox of multiple trait options
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event   The click event which originated the selection
   * @param {HTMLElement} target
   */
  static _onTraitSelector(event, target) {
    event.preventDefault();

    if (!this.isSafeEditable) return;

    const options = {
      name: target.dataset.for,
      title: _loc(target.dataset.title),
      subject: target.dataset.options,
      hasCustom: target.dataset.hasCustom !== "false",
    };

    const { options: optionsId } = target.dataset;

    if (target.dataset.options in pf1.registry) {
      let entries = pf1.registry[optionsId];
      if (target.dataset.resist) entries = entries.filter((e) => e.resist);
      options.choices = entries.map((e) => ({ value: e.id, label: e.name }));
    }
    else if (optionsId in pf1.config) {
      options.choices = Object.entries(pf1.config[optionsId]).map(([k, v]) => ({ value: k, label: v }));
    }
    else if (optionsId === "subschool") {
      const school = target.dataset.school;
      const subs = new Set([...pf1.config.spellSubschoolsMap[school], ...this.item.system.subschool.base]);
      options.choices = subs.map((key) => ({ value: key, label: pf1.config.spellSubschools[key] ?? key, custom: !(key in pf1.config.spellSubschools) }));
    }
    else if (optionsId === "classSkills") {
      options.choices = [];
      const actor = this.actor;

      const choices = pf1.utils.getSkills(this.actor);
      for (const [id, info] of Object.entries(choices)) {
        // Skip extra entries
        if (actor && info.actor === false) continue;
        if (!import.meta.env.DEV) {
          if (info.extra) continue;
        }

        options.choices.push({
          ...info,
          value: id,
          label: info.fullName,
        });
      }
    }

    const collator = pf1.utils.i18n.sortCollator;
    options.choices.sort((a, b) => collator.compare(a.label, b.label));

    // Preserve abnormal entries
    for (const key of this.item.system._source[optionsId] ?? []) {
      if (options.choices.every((k) => k.value === key)) {
        options.choices.push({ value: key, label: key, custom: true });
      }
    }

    // TODO: Better singleton handling
    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.TraitSelector && o.options.name === options.name,
    );
    app ??= new pf1.applications.TraitSelector({ ...options, document: this.item });
    app.render({ force: true, focus: true });
  }

  /**
   * Handle spawning the ActorResistanceSelector application which allows a number entry of multiple trait options
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event   The click event which originated the selection
   * @param {HTMLElement} target
   */
  static _onResistanceSelector(event, target) {
    event.preventDefault();

    const options = {
      name: target.dataset.for,
      isDR: target.dataset.options === "dr",
    };

    const app = Object.values(this.item.apps).find(
      (app) => app instanceof pf1.applications.DamageResistanceSelector && app.options.name === options.name,
    ) ?? new pf1.applications.DamageResistanceSelector({ document: this.item, ...options });

    app.render({ force: true, focus: true });
  }

  /**
   * Open linked Document sheet.
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onOpenDocument(event, target) {
    event.preventDefault();
    const el = target.closest("[data-uuid],[data-item-id]");
    const { uuid, itemId } = el.dataset;

    let doc;
    if (itemId) doc = this.actor.items.get(itemId);
    else doc = await fromUuid(uuid, { relative: this.actor });

    doc.sheet.render(true, { focus: true }); // TODO: Handle AppV1 and AppV2 separately
  }

  /**
   * Migrate Document
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onMigrate(event, target) {
    const result = await foundry.applications.api.DialogV2.prompt({
      id: "migrate-item-{id}",
      classes: ["pf1", "migration-prompt"],
      window: {
        title: `${_loc("PF1.Migration.Verb")}: ${this.item.name}`,
        icon: "fa-solid fa-screwdriver-wrench",
      },
      position: {
        width: 360,
      },
      content: await foundry.applications.handlebars.renderTemplate("systems/pf1-next/templates/dialogs/migration-prompt.hbs"),
      ok: {
        callback: (event, button, app) => {
          const form = app.element.querySelector("form");
          return new foundry.applications.ux.FormDataExtended(form).object;
        },
      },
      modal: true,
    });

    if (!result) return;
    const options = { ...result, prune: true, fast: false };

    await pf1.migrations.item.migrate(this.item, options);

    ui.notifications.success("PF1.Migration.Dialog.Completed", { localize: true });
  }

  /**
   * Open Text Editor
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onOpenTextEditor(event, target) {
    event.preventDefault();

    if (!this.isSafeEditable) throw new Error("Document is not editable!");

    const { path, title } = event.target.dataset;

    const value = await pf1.applications.HTMLEditor.wait({
      document: this.item,
      path,
      window: { title: `${_loc(title)} – ${this.item.name}` },
    });

    if (value === null) return;

    this.item.update({ [path]: value });
  }

  /**
   * Open sidebar tooltip
   *
   * @internal
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  async _onDisplaySidebarTooltip(event, target) {
    const content = await this._getSidebarTooltipContent(event, target);
    if (!content?.length) return;

    const template = document.createElement("template");
    template.innerHTML = content.join("<br>");

    game.tooltip.activate(target, {
      html: template.content,
      direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.RIGHT,
      cssClass: "pf1",
    });
  }

  /**
   * Delete Link
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDeleteLink(event, target) {
    if (!this.isSafeEditable) return;

    event.preventDefault();

    const { type, uuid, index } = target.dataset;
    /** @type {Array<string>} */
    const links = this.item.toObject().system.links?.[type] ?? [];

    const deleted = links.splice(Number(index), 1);

    // Sanity check: Should happen only if update sneaks in between render and click
    if (deleted.uuid && deleted.uuid !== uuid) throw new Error("Link deletion UUID mismatch");

    // Call hook for deleting a link
    pf1.utils.internal.callOldHook("pf1DeleteItemLink", "pf1.link.delete", false, this.item, deleted, type);
    Hooks.callAll("pf1.link.delete", this.item, type, deleted);

    const updateData = { "system.links": { [type]: links } };

    const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-link-{id}",
          classes: ["pf1", "delete-prompt", "delete-link"],
          window: {
            title: _loc("PF1.Links.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.Links.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    this.item.update(updateData);
  }

  static async _onDeleteResource(event, _target) {
    event.preventDefault();

    const updateData = { "system.uses.source": _del };
    this.item.update(updateData);
  }

  /**
   * Makes a readonly text input editable, and focus it.
   *
   * The readonly state prevents it being submitted with rest of the form and causing data drift as it displays derives data.
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onProtectedInputText(event, target) {
    event.preventDefault();

    target.readOnly = false;

    // Get and set real value
    const { inputValue, derived } = target.dataset;

    let origValue = inputValue;
    if (origValue === undefined) {
      if (derived) origValue = foundry.utils.getProperty(this.item, target.name);
      else origValue = foundry.utils.getProperty(this.item._source, target.name);
    }

    const displayValue = target.value;
    if (origValue !== undefined) {
      target.value = origValue;
    }

    target.select();

    // Restore old display on unfocus if nothing was changed
    target.addEventListener(
      "blur",
      () => {
        if (typeof origValue === "number") origValue = origValue.toString();
        if (origValue === target.value) {
          target.readOnly = true;
          target.value = displayValue;
        }

        // Clear selection
        const s = document.getSelection();
        if (s.anchorNode === target || s.anchorNode === target.parentElement) s.removeAllRanges();
      },
      { once: true, passive: true, signal: this.#controller?.signal },
    );
  }

  /**
   * Open Set Editor
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditSet(event, target) {
    if (!this.isSafeEditable) return;

    const options = {
      path: target.dataset.for,
      title: target.dataset.title,
      datalist: !["false", "no", "disabled"].includes(target.dataset.datalist),
      document: this.item,
    };

    const result = await pf1.applications.SetEditor.wait(options);

    // Check for no changes
    const newSet = new Set(result);
    newSet.delete(""); // Ensure new data doesn't include dupes

    const oldSet = new Set(foundry.utils.getProperty(this.item.toObject(), options.path));

    // Update only if different
    if (oldSet.difference(newSet).size !== 0 || newSet.difference(oldSet).size !== 0) {
      this.item.update({ [options.path]: result });
    }
  }

  /**
   * Open Map Editor
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditMap(event, target) {
    if (!this.isSafeEditable) return;

    const options = {
      path: target.dataset.for,
      title: target.dataset.title,
      fields: target.dataset.fields.split(";"),
      type: target.dataset.type || "text",
      document: this.item,
    };

    const newMap = await pf1.applications.MapEditor.wait(options);

    delete newMap[""]; // Empty keys are bad

    const oldMap = foundry.utils.getProperty(this.item.toObject(), options.path) ?? {};

    // Remove deleted keys
    // TODO: use == update if most of the data has changed
    for (const key of Object.keys(oldMap)) {
      if (key in newMap) continue;
      newMap[key] = _del;
    }

    this.item.update({ [options.path]: { ...newMap } });
  }

  /**
   * Select Item
   *
   * @todo Split into item selector and resource selector
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onItemSelector(event, target) {
    event.preventDefault();

    if (!this.isSafeEditable)
      return void ui.notifications.warn("PF1.Migration.Warnings.NeedCommit", { localize: true });

    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });

    const { type, subType, category, empty, title, name } = target.dataset;

    const isAmmo = category === "ammo";
    if (isAmmo && !this.item.actor) throw new Error("Can not select ammo outside of actor!");

    const isCharge = category === "charges";

    const filter = (item) => {
      if (type && item.type !== type) return false;
      if (subType && item.subType !== subType) return false;

      if (item.inContainer) return false; // TODO (#3080): Allow access under certain circumstances

      if (isCharge) {
        if (!pf1.const.chargeSharingItems.has(item.type)) return false;
        if (!item.system.tag) return false; // Untagged items do not have resources
        if (!item.system.uses?.per) return false; // Doesn't have charge to link
        if (item.links.charges) return false; // Is inheriting charges
        if (item.system.tag === this.item.system.tag) return false;
      }

      if (isAmmo) {
        if (subType && item.system.subType !== subType) return false;
      }

      return true;
    };

    const options = {
      window: {
        title: _loc("PF1.SelectSpecific", { specifier: _loc(title) }),
      },
      id: `${this.item.uuid}-item-selector`,
      actor: this.actor,
      empty: empty === "true" || empty !== "false",
      filterFunc: filter,
      selected: foundry.utils.getProperty(this.item, name),
    };

    // Append item name
    options.window.title += ` – ${this.item.name}`;

    if (this.item.actor) {
      // Appen actor name
      options.window.title += ` – ${this.actor.name}`;
    }
    // No actor
    else {
      if (this.collection instanceof foundry.documents.collections.CompendiumCollection) {
        // TODO: Get relevant items
        throw new Error("Can not retrieve relevant item list in compendium.");
      }
      else {
        if (isCharge) {
          options.items = this.item.collection.filter((i) => pf1.const.chargeSharingItems.has(i.type));
        }
      }
    }

    // Pre-select charge source
    if (isCharge && options.selected) {
      let selected = options.items?.find((i) => i.system.tag === options.selected);
      selected ??= this.item.actor?.items.filter(filter).find((i) => i.system.tag === options.selected);
      if (selected) options.selected = selected._id;
    }

    console.log(options);
    const item = await pf1.utils.dialog.getItem(options);
    if (item === null) return void console.debug("PF1 | Item selection cancelled");

    // Validate charge source linking
    if (isCharge) {
      if (item.type === "spell" || item.links.charges || !item.isCharged || item.isSingleUse || item.isPhysical) {
        // Not a valid resource; this should not happen
        throw new Error("Invalid charge source!");
      }

      if (item.system.tag === this.item.system.tag) {
        ui.notifications.warn("PF1.Warning.CannotSelfLink", { localize: true });
        return; // Same item
      }

      // this item is already sharing charges itself
      const targetLinks = this.item.system.links?.charges ?? [];
      if (targetLinks.length > 0) {
        ui.notifications.warn("PF1.Warning.CannotCreateChargeLink", {
          format: { target: item.name, source: this.item.name },
        });
        return;
      }

      // Link item tag instead of ID
      this.item.update({ [name]: item?.system.tag ?? null });
      return;
    }

    this.item.update({ [name]: item?.id ?? null });
  }

  /**
   * Open static tooltip for a Change
   *
   * @internal
   * @param {PointerEvent} event
   */
  async _onOpenChangeMenu(event) {
    const el = event.target;

    const changeId = el.dataset.changeId;
    if (!changeId) return;

    // Already open
    if (document.querySelector(`.locked-tooltip.pf1.change-${changeId}`)) return;

    const content = document.createElement("div");
    content.innerHTML = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1-next/templates/items/parts/item-change-tooltip.hbs",
      { changeId, editable: this.isSafeEditable },
    );

    //  Map to sheet actions
    content.addEventListener(
      "click",
      (event) => {
        const button = event.target;
        const { action } = button.dataset;

        const handler = this.options.actions[action];

        handler?.call(this, event, button);
      },
      { signal: this.abortSignal },
    );

    await game.tooltip.activate(el, {
      html: content,
      locked: true,
      direction: foundry.helpers.interaction.TooltipManager.implementation.TOOLTIP_DIRECTIONS.LEFT,
      cssClass: "pf1 change-menu change-" + changeId,
    });
  }

  /**
   * Edit Change
   *
   * @internal
   * @this {ItemSheetPF}
   * @param {PointerEvent} event - Click event
   * @param {HTMLElement} target
   * @param {boolean} [tooltip] - Is this event from locked tooltip?
   * @returns {void}
   */
  static _onEditChange(event, target) {
    event.preventDefault();

    const el = event.target;
    const changeId = el.closest("[data-change-id]").dataset.changeId;
    const change = this.item.changes.get(changeId);
    if (!change) throw new Error(`Could not find change "${changeId}"`);

    const tooltip = document.getElementById("tooltip");
    const isTooltip = tooltip.contains(target);

    if (isTooltip) game.tooltip.dismissLockedTooltip(el.closest(".locked-tooltip"));
    return void pf1.applications.ChangeEditor.wait({ change, document: this.item });
  }

  /**
   * Duplicate Change
   *
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static _onDuplicateChange(event, target) {
    event.preventDefault();

    if (!this.isSafeEditable) return;

    const tooltip = target.closest(".locked-tooltip");
    game.tooltip.dismissLockedTooltip(tooltip);

    const { changeId } = target.dataset;

    const change = this.item.changes.get(changeId);
    const cdata = change.toObject();
    delete cdata._id;

    return pf1.models.components.Change.create(cdata, { parent: this.item });
  }

  /**
   * Delete Change
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteChange(event, target) {
    if (!this.isSafeEditable) return;

    event.preventDefault();

    const changeId = target.dataset.changeId;

    const tooltip = target.closest(".locked-tooltip");
    game.tooltip.dismissLockedTooltip(tooltip);
    const change = this.item.changes.get(changeId);

    if (!change) throw new Error(`Change "${changeId}" not found!`);

    const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-change-{id}",
          classes: ["pf1", "delete-prompt", "delete-change"],
          window: {
            title: _loc("PF1.Changes.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.Changes.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) change.delete();
    else console.debug("PF1 | Cancelled deletion of Change: %s", change.uuid);
  }

  /**
   * Create Change
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateChange(event, target) {
    event.preventDefault();

    if (!this.item.isOwner) return void ui.notifications.warn("PF1.Error.NoItemPermission", { localize: true });
    if (!this.isSafeEditable) throw new Error("Not editable");

    const [change] = await pf1.models.components.Change.create([{ modifier: "untyped" }], { parent: this.item });

    if (change) pf1.applications.ChangeEditor.wait({ change, document: this.item });
  }

  /**
   *  Create Context Note
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onCreateContextNote(event, target) {
    event.preventDefault();

    if (!this.isSafeEditable) return;

    const item = this.item;
    const notes = item.system._source.contextNotes ?? {};

    // Ensure ID uniqueness so this does not arbitrarily overwrite existing notes ever
    const noteId = pf1.utils.internal.getUniqueId(notes);

    // Create note
    await this.item.update({ "system.contextNotes": { [noteId]: { text: "" } } });

    // Open editor for created note
    return pf1.applications.ContextNoteEditor.wait({ document: item, noteId });
  }

  /**
   * Edit Context Note
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onEditContextNote(event, target) {
    if (!this.isSafeEditable) return;

    const { contextNoteId } = target.dataset;

    return pf1.applications.ContextNoteEditor.wait({ document: this.item, noteId: contextNoteId });
  }

  /**
   * Delete Context Note
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDeleteContextNote(event, target) {
    if (!this.isSafeEditable) return;

    const li = target.closest(".context-note[data-key]");
    const { key } = li.dataset;

    const note = this.item.system.contextNotes?.[key];
    if (!note) throw new Error(`Context note with key "${key}" not found!`);

    const effectiveSkipDialog
      = !note?.text || pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);

    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-context-note-{id}",
          classes: ["pf1", "delete-prompt", "delete-context-note"],
          window: {
            title: _loc("PF1.ContextNotes.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.ContextNotes.Delete.Confirm", { item: this.item.name })}</p><blockquote>${note?.text}</blockquote>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    const updateData = { "system.contextNotes": { [key]: _del } };
    this.item.update(updateData);
  }

  /**
   * Edit Modification
   *
   * @protected
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditModification(event, target) {
    const { modificationId: modId } = event.target.dataset;

    const mods = this.item.system.mods;
    if (!(modId in mods)) throw new Error(`Modification "${modId}" does not exist!`);

    const result = await pf1.applications.ModificationEditor.wait({
      types: this.#getModificationTypes(),
      document: this.item,
      key: modId,
    });

    if (!result) return;

    const updateData = { system: { mods: { [modId]: result } } };
    this.item.update(updateData);
  }

  /**
   * Create Modification
   *
   * @protected
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateModification(event, target) {
    if (!this.isSafeEditable) return; // TODO: Notify lack of permission

    const result = await pf1.applications.ModificationEditor.wait({
      types: this.#getModificationTypes(),
      document: this.item,
      key: null,
    });

    if (!result) return;

    const mods = this.item.system._source.mods ?? {};
    const ids = new Set(Object.keys(mods));

    const id = pf1.utils.internal.getUniqueId(ids);

    const updateData = { system: { mods: { [id]: result } } };
    this.item.update(updateData);
  }

  /**
   * Delete Modification
   *
   * @protected
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteModification(event, target) {
    const { modificationId: modId } = event.target.dataset;

    const mods = this.item.system.mods;
    const mod = mods[modId];
    if (!mod) throw new Error(`Modification "${modId}" does not exist!`);

    const skipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);

    const confirmed = skipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-modification-{id}",
          classes: ["pf1", "delete-prompt", "delete-modification"],
          window: {
            title: _loc("PF1.Modification.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.Modification.Delete.Confirm", { name: mod.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    this.item.update({ system: { mods: { [modId]: _del } } });
  }

  #getModificationTypes() {
    const field = this.item.system.getFieldForProperty("mods");

    return Object.keys(field.element.types).map((key) => ({
      value: key,
      label: `PF1.Modification.Types.${key}.Label`,
    }));
  }

  /**
   * Handle {@link pf1.models.components.Change} drop events.
   *
   * @internal
   * @param {DragEvent} event - The originating drop event
   * @param {object} data - The data extracted from the drop event
   * @returns {Promise<void>}
   */
  async _onDropChange(event, data) {
    const item = this.item;

    /** @type {pf1.models.components.Change} */
    const change = await fromUuid(data.uuid);
    const chData = change.toObject();

    /** @type {pf1.documents.ItemPF} */
    const parentItem = change.document;

    this.changeTab("changes", "primary", { event });

    const isSameItem = parentItem === item;

    // Sort in same item
    if (isSameItem) {
      // Lost functionality from array to TOF conversion. Sorting having no purpose so it was not recreated.
      throw new Error("Sorting changes is not supported");
    }
    // Duplicate
    else {
      delete chData._id;
      return pf1.models.components.Change.create([chData], { parent: item });
    }
  }

  /**
   * Handle Modification drop events.
   *
   * @internal
   * @param {DragEvent} event - The originating drop event
   * @param {object} dropData - The data extracted from the drop event
   * @returns {Promise<void>}
   */
  _onDropModification(event, dropData) {
    this.changeTab("details", "primary", { event });
    // TODO: Scroll to mods

    const mods = this.item.system._source.mods ?? {};
    const ids = new Set(Object.keys(mods));

    const id = pf1.utils.internal.getUniqueId(ids);

    this.item.update({ system: { mods: { [id]: dropData.data } } });
  }

  /**
   * Control effect notes and footnotes
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onCreateCardNote(event, target) {
    event.preventDefault();

    const newId = foundry.utils.randomID();
    const updateData = { [`system.notes.${newId}`]: { type: "footer" } };

    this.item.update(updateData);
  }

  /**
   * Control effect notes and footnotes
   *
   * @internal
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<unknown>}
   */
  static async _onDeleteCardNote(event, target) {
    if (!this.isSafeEditable) return;

    event.preventDefault();

    const { key } = target.dataset;

    const toDeleteNote = this.item.system.notes[key];
    const updateData = { [`system.notes.${key}`]: _del };

    const effectiveSkipDialog
      = toDeleteNote.text.length === 0 || pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-card-note-{id}",
          classes: ["pf1", "delete-prompt", "delete-card-note"],
          window: {
            title: _loc("PF1.CardNotes.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.CardNotes.Delete.Confirm", { item: this.item.name })}</p><blockquote>${toDeleteNote.text}</blockquote>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    this.item.update(updateData);
  }

  /**
   * Override to ignore readonly values.
   *
   * @override
   * @hidden
   */
  async submit(submitOptions = {}) {
    const formConfig = this.options.form;
    const form = this.form;
    const event = new SubmitEvent("submit", { cancelable: true });
    const formData = new foundry.applications.ux.FormDataExtended(form, { readonly: false });
    return formConfig.handler.call(this, event, form, formData, submitOptions);
  }

  /**
   * Override to ignore readonly values.
   *
   * @override
   * @hidden
   */
  async _onSubmitForm(formConfig, event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { handler } = formConfig;
    const formData = new foundry.applications.ux.FormDataExtended(form, { readonly: false });
    try {
      await handler.call(this, event, form, formData);
    }
    catch (err) {
      ui.notifications.error(err, { console: true });
      return; // Do not close
    }
  }

  /**
   * @override
   * @hidden
   * @param {Event} event        The form submission event
   * @param {HTMLFormElement} form The HTML form element
   * @param {FormDataExtended} formData    The object of form data to be applied to the update
   * @returns {Promise<void>}
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    /**
     * System data in form data
     *
     * @type {pf1.models.item.abstract.BaseItemModel}
     */
    const system = formData.system;
    const links = system.links;

    if (links) {
      const oldLinks = this.item.system._source.links ?? {};
      // Handle links arrays
      for (const [linkType, typedLinks] of Object.entries(links)) {
        if (Array.isArray(typedLinks)) continue; // Already handled by something else

        // Maintain array and merge new data in
        links[linkType] = foundry.utils.deepClone(oldLinks[linkType] ?? []);
        for (const [index, linkData] of Object.entries(typedLinks)) {
          links[linkType][index] = foundry.utils.mergeObject(links[linkType][index] ?? {}, linkData);
        }
      }
    }

    // Adjust Material Addons
    // The available addons can change depending in the chosen material,
    // so we need to get the values to build the addons on the item.
    const material = this.item.type === "equipment" ? system.armor?.material : system.material;
    if (material?.addon) {
      // Convert to array
      material.addon = Object.entries(material.addon)
        .filter(([_, chosen]) => chosen)
        .map(([key]) => key);
    }

    return formData;
  }

  /**
   * Handle relative input
   *
   * @protected
   * @param {string} name - Input name property
   * @param {string} key - Path
   * @param {object} updateData - Update data
   * @param {object} [options] - Additional options
   * @param {number} [options.min] - Minimum allowed value
   * @param {number} [options.max] - Maximum allowed value
   * @param {string | number} [options.current] - Current value
   * @param {number | null} [options.fallback] - Fallback value for odd values
   * @param {number} [options.decimals=0] - Allowed decimal precision
   * @returns {void}
   */
  _relativeInput(name, key, updateData, { min = -Infinity, max = Infinity, current, decimals = 0, fallback = 0 } = {}) {
    // Not editing, unset value to prevent absurd changes
    if (name !== `system.${key}`) {
      foundry.utils.deleteProperty(updateData, key);
      return null;
    }

    // Normalized input, defaulting to empty string
    const str = foundry.utils.getProperty(updateData, key)?.normalize("NFKD") ?? "";

    let newValue;

    // Empty, null, undefined, etc. cast to zero
    if (str === "") {
      newValue = 0;
    }
    // Relative input (-5, +5)
    else if (/^(?<value>[+-][\d.]+)$/.test(str)) {
      current ??= foundry.utils.getProperty(this.item.system._source, key);
      newValue = current + Number(str);
    }
    // Exact value (5, =-2)
    else if (/^=?-?(\d+\.)?\d+$/.test(str)) {
      newValue = parseFloat(str.replace(/^=/, ""));
    }
    // Reset on invalid value
    else {
      // Trigger warning for bad value
      throw new Error("Invalid value");
    }

    foundry.utils.setProperty(updateData, key, pf1.utils.limitPrecision(Math.clamp(newValue, min, max), decimals));
    return newValue;
  }

  #INTERACT_COOLDOWN = 100; // ms
  #LAST_INTERACTION = -Infinity;
  /**
   * Test if interaction should be blocked to eliminate double clicks or similar.
   *
   * @internal
   * @param {PointerEvent} event
   * @returns {boolean} - True if should lock, false otherwise.
   */
  _interactionBlock(event) {
    if (event?.detail === 2) return true;
    const now = Date.now();
    if (this.#LAST_INTERACTION + this.#INTERACT_COOLDOWN > now) return true;
    this.#LAST_INTERACTION = now;
    return false;
  }
}
