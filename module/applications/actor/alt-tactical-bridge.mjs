/**
 * PF1e-Next Alt Sheet Tactical & Combat Execution Bridge
 *
 * Pure-JS/ESM bridge with zero top-level Foundry globals (fully testable in Vitest):
 * - Adapts Foundry `ActorPF` + `ItemPF` documents into PF1e-Next 5-stage pipeline,
 *   genuine `BonusLedger` entries, and Unified Strikes
 * - Adapts live canvas `Token` placeables + `game.user.targets` into `TacticalToken` inputs
 *   with hidden-token privacy, armed melee threat checks, active weapon reach/dead-zone,
 *   unlinked token identity, and scene grid distance
 * - Runs `evaluateFlanking(...)` and `measureTokenDistanceFt(...)` with tri-state manual override
 * - Executes single attacks, full attacks, damage-only rolls, and combat maneuvers using genuine
 *   Foundry `Roll` instances, `ChatMessage.applyRollMode`, escaped Handlebars templates, and
 *   per-viewer GM privacy hydration flags.
 */

import { BonusLedger } from "../../engine/bonus-ledger.ts";
import { DEFAULT_ACTOR_PREPARATION_PIPELINE, stepDamageDie } from "../../rules/index.ts";
import { buildUnifiedStrikes, formatSignedBonus } from "../../combat-next/strike-factory.ts";
import {
  buildAttackChatCardContext,
  createSequenceRng,
  resolveAction,
} from "../../combat-next/action-resolver.ts";
import {
  evaluateFlanking,
  measureTokenDistanceFt,
} from "../../ux-next/canvas/tactical-overlays.ts";

export const ATTACK_CARD_TEMPLATE = "systems/pf1-next/templates/chat/attack-next-card.hbs";
export const DAMAGE_CARD_TEMPLATE = "systems/pf1-next/templates/chat/damage-next-card.hbs";
export const ACTIVE_STANCES_FLAG_KEY = "activeStances";
export const STANCE_SUBOPTIONS_FLAG_KEY = "stanceSuboptions";
export const STRIKE_GRIP_FLAG_KEY = "grip";

const SIZE_ORDER = ["fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"];
const SIZE_INDEX_TO_KEY = Object.freeze({
  0: "fine",
  1: "dim",
  2: "tiny",
  3: "sm",
  4: "med",
  5: "lg",
  6: "huge",
  7: "grg",
  8: "col",
});

const COVER_AC_BONUSES = Object.freeze({
  none: 0,
  partial: 2,
  cover: 4,
  improved: 8,
});

const COVER_LABELS = Object.freeze({
  none: "None",
  partial: "Partial (+2 AC)",
  cover: "Cover (+4 AC)",
  improved: "Improved (+8 AC)",
});

const CONCEALMENT_LABELS = Object.freeze({
  0: "None",
  20: "20% (Dim / Blur)",
  50: "50% (Total / Invisible)",
});

const INCAPACITATING_STATUS_KEYS = new Set([
  "unconscious",
  "paralyzed",
  "stunned",
  "helpless",
  "dazed",
  "cowering",
  "dead",
  "petrified",
  "nauseated",
  "panicked",
]);

const MUTUALLY_EXCLUSIVE_STANCES = Object.freeze({
  "self:mode:rage": ["self:mode:combat-expertise", "self:mode:defensive-stance"],
  "self:mode:bloodrage": ["self:mode:combat-expertise", "self:mode:defensive-stance"],
  "self:mode:combat-expertise": ["self:mode:rage", "self:mode:bloodrage"],
  "self:mode:defensive-stance": ["self:mode:rage", "self:mode:bloodrage"],
  "self:mode:fighting-defensively": ["self:mode:total-defense"],
  "self:mode:total-defense": ["self:mode:fighting-defensively"],
});

/**
 * Toggle a stance option while enforcing PF1e RAW mutual exclusivity (e.g., Rage vs Combat Expertise).
 */
export function toggleStanceWithExclusivity(activeStances, optionKey) {
  const next = new Set(activeStances);
  const enabling = !next.has(optionKey);
  const disabledConflicts = [];

  if (enabling) {
    next.add(optionKey);
    const conflicts = MUTUALLY_EXCLUSIVE_STANCES[optionKey] ?? [];
    for (const conflict of conflicts) {
      if (next.has(conflict)) {
        next.delete(conflict);
        disabledConflicts.push(conflict);
      }
    }
  }
  else {
    next.delete(optionKey);
  }

  return { nextStances: next, enabling, disabledConflicts };
}

/**
 * Normalize Foundry PF1 v12/v14 size representations (`"med"`, `4`, `{ base: "med", value: 4 }`) to `SizeKey`.
 */
export function normalizeSizeKey(rawSize) {
  if (typeof rawSize === "string") {
    const trimmed = rawSize.trim().toLowerCase();
    if (SIZE_ORDER.includes(trimmed)) return trimmed;
    const asNum = Number(trimmed);
    if (Number.isInteger(asNum) && asNum in SIZE_INDEX_TO_KEY) return SIZE_INDEX_TO_KEY[asNum];
  }
  if (typeof rawSize === "number" && Number.isInteger(rawSize) && rawSize in SIZE_INDEX_TO_KEY) {
    return SIZE_INDEX_TO_KEY[rawSize];
  }
  if (rawSize && typeof rawSize === "object") {
    return normalizeSizeKey(rawSize.base ?? rawSize.value ?? "med");
  }
  return "med";
}

/**
 * Resolve PF1 `sizeRoll(count, die, ...)` or raw weapon damage formulas into clean dice strings (`1d8`, `2d6`).
 */
export function resolveWeaponDamageFormula(rawFormula, actorSize = "med") {
  const formula = String(rawFormula ?? "").trim();
  if (!formula) return "1d6";

  const sizeRollMatch = /sizeRoll\(\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([^,)]+))?/i.exec(formula);
  if (sizeRollMatch) {
    const count = Math.max(1, Number.parseInt(sizeRollMatch[1], 10) || 1);
    const die = Math.max(1, Number.parseInt(sizeRollMatch[2], 10) || 6);
    const baseDice = `${count}d${die}`;
    const sizeKey = normalizeSizeKey(actorSize);
    const sizeDelta = SIZE_ORDER.indexOf(sizeKey) - SIZE_ORDER.indexOf("med");
    if (sizeDelta !== 0 && typeof stepDamageDie === "function") {
      let current = baseDice;
      const dir = sizeDelta > 0 ? 1 : -1;
      for (let i = 0; i < Math.abs(sizeDelta); i += 1) {
        const smallUp = ["1", "1d2", "1d3", "1d4", "1d6"].includes(current);
        const smallDown = ["1", "1d2", "1d3", "1d4", "1d6", "1d8"].includes(current);
        const stepCount = dir > 0 ? (smallUp ? 1 : 2) : (smallDown ? 1 : 2);
        current = stepDamageDie(current, dir * stepCount);
      }
      return current;
    }
    return baseDice;
  }

  if (!formula.includes("@") && /^\d+d\d+(?:\s*[+-]\s*\d+)?$/i.test(formula)) {
    return formula.replaceAll(/\s+/g, "");
  }

  const diceOnlyMatch = /(\d+d\d+)/i.exec(formula);
  if (diceOnlyMatch) {
    return diceOnlyMatch[1];
  }

  return "1d6";
}

function normalizeDamageTypeList(rawTypes) {
  if (!rawTypes) return ["slashing"];
  if (Array.isArray(rawTypes)) {
    const cleaned = rawTypes.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : ["slashing"];
  }
  if (rawTypes instanceof Set) {
    return normalizeDamageTypeList(Array.from(rawTypes));
  }
  if (typeof rawTypes === "object") {
    const values = Array.isArray(rawTypes.values)
      ? rawTypes.values
      : Object.entries(rawTypes)
          .filter(([, enabled]) => enabled)
          .map(([k]) => k);
    return normalizeDamageTypeList(values);
  }
  const str = String(rawTypes).trim().toLowerCase();
  return str ? [str] : ["slashing"];
}

function getFirstItemAction(item) {
  const actions = item?.system?.actions;
  if (Array.isArray(actions) && actions.length > 0) return actions[0];
  if (item?.defaultAction) return item.defaultAction;
  if (item?.actions && typeof item.actions.values === "function") {
    const first = item.actions.values().next().value;
    if (first) return first;
  }
  return null;
}

/**
 * Check whether an actor owns a named feat or class feature (case-insensitive).
 */
export function actorHasFeatOrFeature(actor, pattern) {
  const items = Array.from(actor?.items ?? []);
  return items.some((item) => {
    if (item.system?.disabled) return false;
    const name = String(item.name ?? "");
    const tag = String(item.system?.tag ?? "");
    return pattern.test(name) || pattern.test(tag);
  });
}

/**
 * Extract a rich `StrikeItemInput` from a Foundry PF1 `weapon` or `attack` item.
 * Canonical held state: `item.system.held` (with optional test-only `gripOverrides`).
 */
export function extractStrikeItemInput(item, actorSystem = {}, gripOverrides = {}) {
  const sys = item?.system ?? {};
  const actorSize = normalizeSizeKey(actorSystem?.traits?.size);
  const firstAction = getFirstItemAction(item);

  const actionParts = Array.isArray(firstAction?.damage?.parts) ? firstAction.damage.parts : [];
  const legacyParts = Array.isArray(sys?.damage?.parts) ? sys.damage.parts : [];

  let primaryFormulaRaw = null;
  let primaryTypesRaw = null;
  const extraDamageParts = [];

  if (actionParts.length > 0) {
    primaryFormulaRaw = actionParts[0]?.formula ?? null;
    primaryTypesRaw = actionParts[0]?.types ?? actionParts[0]?.type ?? null;
    for (let i = 1; i < actionParts.length; i += 1) {
      const part = actionParts[i];
      if (!part?.formula) continue;
      const types = normalizeDamageTypeList(part.types ?? part.type);
      extraDamageParts.push({
        formula: resolveWeaponDamageFormula(part.formula, actorSize),
        damageType: types[0] ?? "untyped",
        label: part.label ?? types[0] ?? "Bonus Damage",
        category: ["fire", "cold", "electricity", "acid", "sonic"].includes(types[0]) ? "elemental" : "energy",
        multiplyOnCrit: false,
      });
    }
  }
  else if (legacyParts.length > 0) {
    const first = legacyParts[0];
    primaryFormulaRaw = Array.isArray(first) ? first[0] : first?.formula;
    primaryTypesRaw = Array.isArray(first) ? first[1] : first?.types;
  }

  const damageDice = resolveWeaponDamageFormula(primaryFormulaRaw ?? "1d8", actorSize);
  const damageTypes = normalizeDamageTypeList(primaryTypesRaw);

  const rawCritRange = Number(firstAction?.ability?.critRange ?? sys.critRange ?? 20);
  const critRange = Number.isFinite(rawCritRange) && rawCritRange >= 2 && rawCritRange <= 20 ? rawCritRange : 20;
  const rawCritMult = Number(firstAction?.ability?.critMult ?? sys.critMult ?? 2);
  const critMultiplier = Number.isFinite(rawCritMult) && rawCritMult >= 2 ? rawCritMult : 2;

  // Single source of truth for weapons: system.held (only allow explicit in-memory override when passed)
  const held = gripOverrides?.[item.id] ?? sys.held ?? null;

  let rangeIncrementFt = null;
  const rawRangeVal = firstAction?.range?.value;
  if (rawRangeVal !== undefined && rawRangeVal !== null && rawRangeVal !== "") {
    const parsed = Number(rawRangeVal);
    if (Number.isFinite(parsed) && parsed > 0) {
      rangeIncrementFt = parsed;
    }
  }

  let ammo = null;
  if (sys.ammo?.type && typeof sys.ammo?.quantity === "number") {
    ammo = {
      name: String(sys.ammo.type),
      remaining: Math.max(0, Math.floor(sys.ammo.quantity)),
      capacity: typeof sys.ammo.capacity === "number" ? sys.ammo.capacity : null,
    };
  }

  const enh = Number(sys.enh ?? 0);
  const actionType = String(firstAction?.actionType ?? "").toLowerCase();
  const isTouch = Boolean(firstAction?.touch || actionType === "msak" || actionType === "rsak");

  return {
    id: String(item.id),
    name: String(item.name ?? "Strike"),
    img: item.img,
    type: String(item.type ?? "weapon"),
    subType: String(sys.subType ?? (item.type === "attack" ? "weapon" : "martial")),
    weaponSubtype: String(sys.weaponSubtype ?? (rangeIncrementFt ? "ranged" : "1h")),
    held,
    equipped: item.type === "weapon" ? Boolean(sys.equipped ?? false) : Boolean(sys.equipped ?? true),
    carried: Boolean(sys.carried ?? true),
    enh: Number.isFinite(enh) ? Math.max(0, Math.floor(enh)) : 0,
    masterwork: Boolean(sys.masterwork ?? enh > 0),
    proficient: sys.proficient ?? true,
    broken: Boolean(sys.broken ?? sys.isBroken ?? false),
    damageDice,
    damageTypes,
    extraDamageParts,
    critRange,
    critMultiplier,
    properties: sys.properties ?? {},
    baseTypes: sys.baseTypes ?? [],
    weaponGroups: sys.weaponGroups ?? [],
    material: sys.material,
    alignments: sys.alignments,
    rangeIncrementFt,
    ammo,
    isTouch,
    actionId: firstAction?.id ?? null,
    system: sys,
  };
}

/**
 * Forward passive owned PF1 feats into Stage-1/Stage-5 roll options so Strike Factory
 * automatically applies Weapon Finesse, Fencing/Slashing Grace, TWF, Clustered Shots, etc.
 */
function collectPassiveFeatOptions(items) {
  const opts = [];
  for (const item of items) {
    if (item.system?.disabled) continue;
    const n = String(item.name ?? "").toLowerCase();
    if (n.includes("weapon finesse")) opts.push("self:feat:weapon-finesse");
    if (n.includes("fencing grace")) opts.push("self:feat:fencing-grace");
    if (n.includes("slashing grace")) opts.push("self:feat:slashing-grace");
    if (n.includes("agile maneuvers")) opts.push("self:feat:agile-maneuvers");
    if (n.includes("clustered shots")) opts.push("self:feat:clustered-shots");
    if (n.includes("greater two-weapon fighting")) opts.push("self:feat:greater-two-weapon-fighting", "self:feat:improved-two-weapon-fighting", "self:feat:two-weapon-fighting");
    else if (n.includes("improved two-weapon fighting")) opts.push("self:feat:improved-two-weapon-fighting", "self:feat:two-weapon-fighting");
    else if (n.includes("two-weapon fighting")) opts.push("self:feat:two-weapon-fighting");
    if (n.includes("double slice")) opts.push("self:feat:double-slice");
    if (n.includes("multiattack")) opts.push("self:feat:multiattack");
    if (n.includes("blind-fight")) opts.push("self:feat:blind-fight");
  }
  return opts;
}

/**
 * Synthesize standard PF1e RAW rules for owned stance feats/features when standard PF1
 * compendium items lack custom `flags["pf1-next"].rules`.
 */
export function synthesizeActorStanceRules(items, activeStances, classes = {}) {
  const rules = [];
  const hasOption = (opt) => activeStances.has(opt);

  const hasCustomRuleFor = (optionKey) =>
    items.some((item) => {
      const itemRules = Array.isArray(item.flags?.["pf1-next"]?.rules) ? item.flags["pf1-next"].rules : [];
      return itemRules.some((r) => r?.option === optionKey || (Array.isArray(r?.predicate) && r.predicate.includes(optionKey)));
    });

  // Smite Evil (Paladin)
  if (items.some((i) => /smite\s+evil/i.test(String(i.name ?? ""))) && hasOption("self:mode:smite-evil") && !hasCustomRuleFor("self:mode:smite-evil")) {
    const paladinLevel = Math.max(1, Number(classes.paladin ?? 1));
    rules.push(
      { key: "FlatModifier", selector: "attack", value: "@abilities.cha.mod", bonusType: "untyped", sourceTag: "class:paladin:smite-evil:atk", label: "Smite Evil", predicate: ["self:mode:smite-evil"] },
      { key: "FlatModifier", selector: "damage", value: paladinLevel, bonusType: "untyped", sourceTag: "class:paladin:smite-evil:dmg", label: "Smite Evil", predicate: ["self:mode:smite-evil"] },
      { key: "FlatModifier", selector: "ac", value: "@abilities.cha.mod", bonusType: "deflection", sourceTag: "class:paladin:smite-evil:ac", label: "Smite Evil", abilitySource: "cha", abilityDerivation: "typedFromAbility", predicate: ["self:mode:smite-evil"] },
    );
  }

  // Rage / Bloodrage
  const hasRage = items.some((i) => /\brage\b/i.test(String(i.name ?? "")) && i.type !== "spell");
  const hasBloodrage = items.some((i) => /bloodrage/i.test(String(i.name ?? "")) && i.type !== "spell");
  if ((hasRage && hasOption("self:mode:rage") && !hasCustomRuleFor("self:mode:rage"))
    || (hasBloodrage && hasOption("self:mode:bloodrage") && !hasCustomRuleFor("self:mode:bloodrage"))) {
    const modeOpt = hasOption("self:mode:bloodrage") ? "self:mode:bloodrage" : "self:mode:rage";
    const label = modeOpt === "self:mode:bloodrage" ? "Bloodrage" : "Rage";
    rules.push(
      { key: "FlatModifier", selector: "melee-attack", value: 2, bonusType: "morale", sourceTag: `class:${label.toLowerCase()}:atk`, label, predicate: [modeOpt] },
      { key: "FlatModifier", selector: "melee-damage", value: 2, bonusType: "morale", sourceTag: `class:${label.toLowerCase()}:dmg`, label, predicate: [modeOpt] },
      { key: "FlatModifier", selector: "ac", value: -2, bonusType: "penalty", sourceTag: `class:${label.toLowerCase()}:ac`, label, predicate: [modeOpt] },
    );
  }

  // Studied Target (Slayer)
  if (items.some((i) => /studied\s+target/i.test(String(i.name ?? ""))) && hasOption("self:mode:studied-target") && !hasCustomRuleFor("self:mode:studied-target")) {
    const slayerLvl = Math.max(1, Number(classes.slayer ?? 1));
    const bonus = Math.min(5, 1 + Math.floor(slayerLvl / 5));
    rules.push(
      { key: "FlatModifier", selector: "attack", value: bonus, bonusType: "untyped", sourceTag: "class:slayer:studied-target:atk", label: "Studied Target", predicate: ["self:mode:studied-target"] },
      { key: "FlatModifier", selector: "damage", value: bonus, bonusType: "untyped", sourceTag: "class:slayer:studied-target:dmg", label: "Studied Target", predicate: ["self:mode:studied-target"] },
    );
  }

  // Inspire Courage (Bard: +1 at 1st, +2 at 5th, +3 at 11th, +4 at 17th)
  if (items.some((i) => /inspire\s+courage/i.test(String(i.name ?? ""))) && hasOption("self:mode:inspire-courage") && !hasCustomRuleFor("self:mode:inspire-courage")) {
    const bardLvl = Math.max(1, Number(classes.bard ?? 1));
    let bonus = 1;
    if (bardLvl >= 17) bonus = 4;
    else if (bardLvl >= 11) bonus = 3;
    else if (bardLvl >= 5) bonus = 2;
    rules.push(
      { key: "FlatModifier", selector: "attack", value: bonus, bonusType: "competence", sourceTag: "class:bard:inspire-courage:atk", label: "Inspire Courage", predicate: ["self:mode:inspire-courage"] },
      { key: "FlatModifier", selector: "damage", value: bonus, bonusType: "competence", sourceTag: "class:bard:inspire-courage:dmg", label: "Inspire Courage", predicate: ["self:mode:inspire-courage"] },
    );
  }

  // Bane (Inquisitor: +2 enhancement attack & damage)
  if (items.some((i) => /\bbane\b/i.test(String(i.name ?? "")) && i.type !== "spell") && hasOption("self:mode:bane") && !hasCustomRuleFor("self:mode:bane")) {
    rules.push(
      { key: "FlatModifier", selector: "attack", value: 2, bonusType: "untyped", sourceTag: "class:inquisitor:bane:atk", label: "Bane", predicate: ["self:mode:bane"] },
      { key: "FlatModifier", selector: "damage", value: 2, bonusType: "untyped", sourceTag: "class:inquisitor:bane:dmg", label: "Bane", predicate: ["self:mode:bane"] },
    );
  }

  // Challenge (Cavalier/Samurai: +level damage, -2 AC vs non-target)
  if (items.some((i) => /\bchallenge\b/i.test(String(i.name ?? ""))) && hasOption("self:mode:challenge") && !hasCustomRuleFor("self:mode:challenge")) {
    const cavLvl = Math.max(1, Number(classes.cavalier ?? classes.samurai ?? 1));
    rules.push(
      { key: "FlatModifier", selector: "melee-damage", value: cavLvl, bonusType: "untyped", sourceTag: "class:cavalier:challenge:dmg", label: "Challenge", predicate: ["self:mode:challenge"] },
    );
  }

  // Arcane Pool (Magus: +1 per 4 levels, max +5)
  if (items.some((i) => /arcane\s+pool/i.test(String(i.name ?? ""))) && hasOption("self:mode:arcane-pool") && !hasCustomRuleFor("self:mode:arcane-pool")) {
    const magusLvl = Math.max(1, Number(classes.magus ?? 1));
    const bonus = Math.min(5, 1 + Math.floor((magusLvl - 1) / 4));
    rules.push(
      { key: "FlatModifier", selector: "attack", value: bonus, bonusType: "untyped", sourceTag: "class:magus:arcane-pool:atk", label: "Arcane Pool", predicate: ["self:mode:arcane-pool"] },
      { key: "FlatModifier", selector: "damage", value: bonus, bonusType: "untyped", sourceTag: "class:magus:arcane-pool:dmg", label: "Arcane Pool", predicate: ["self:mode:arcane-pool"] },
    );
  }

  // Mutagen (Alchemist: +2 melee atk/dmg, +2 natural armor)
  if (items.some((i) => /\bmutagen\b/i.test(String(i.name ?? ""))) && hasOption("self:mode:mutagen") && !hasCustomRuleFor("self:mode:mutagen")) {
    rules.push(
      { key: "FlatModifier", selector: "melee-attack", value: 2, bonusType: "alchemical", sourceTag: "class:alchemist:mutagen:atk", label: "Mutagen", predicate: ["self:mode:mutagen"] },
      { key: "FlatModifier", selector: "melee-damage", value: 2, bonusType: "alchemical", sourceTag: "class:alchemist:mutagen:dmg", label: "Mutagen", predicate: ["self:mode:mutagen"] },
      { key: "FlatModifier", selector: "ac", value: 2, bonusType: "naturalArmor", sourceTag: "class:alchemist:mutagen:ac", label: "Mutagen", predicate: ["self:mode:mutagen"] },
    );
  }

  // Fighting Defensively (-4 attack, +2 dodge AC)
  if (hasOption("self:mode:fighting-defensively") && !hasCustomRuleFor("self:mode:fighting-defensively")) {
    rules.push(
      { key: "FlatModifier", selector: "ac", value: 2, bonusType: "dodge", sourceTag: "mode:fighting-defensively:ac", label: "Fighting Defensively", predicate: ["self:mode:fighting-defensively"] },
    );
  }

  // Lunge (-2 AC, +5 ft reach noted in tactical bridge)
  if (hasOption("self:mode:lunge") && !hasCustomRuleFor("self:mode:lunge")) {
    rules.push(
      { key: "FlatModifier", selector: "ac", value: -2, bonusType: "penalty", sourceTag: "feat:lunge:ac", label: "Lunge", predicate: ["self:mode:lunge"] },
    );
  }

  return rules;
}

/**
 * Build a reconciled `BonusLedger` for Modifier Popover & Build Inspector by combining
 * Stage-3 PF1e-Next rules with standard Foundry PF1 actor sources (armor, shield, DEX,
 * size, natural armor, base saves, ability mods, BAB, initiative, and PF1 item changes).
 */
export function buildReconciledActorBonusLedger(actor, preparedActor) {
  const sys = actor?.system ?? {};
  const entries = [];

  // 1. Pull all Stage-3 PF1e-Next ledger entries first
  const stage3Entries = typeof preparedActor?.stage3?._unconditionalLedger?.getEntries === "function"
    ? preparedActor.stage3._unconditionalLedger.getEntries()
    : [];
  const stage3Targets = new Set();
  for (const e of stage3Entries) {
    stage3Targets.add(`${e.target}:${e.sourceTag}`);
    entries.push({
      target: e.target,
      value: e.value,
      bonusType: e.bonusType,
      sourceTag: e.sourceTag,
      sourceLabel: e.sourceLabel,
      ...(e.abilitySource === undefined ? {} : { abilitySource: e.abilitySource }),
      ...(e.abilityDerivation === undefined ? {} : { abilityDerivation: e.abilityDerivation }),
    });
  }

  const pushIfMissing = (entry) => {
    if (!Number.isFinite(entry.value) || entry.value === 0) return;
    if (stage3Targets.has(`${entry.target}:${entry.sourceTag}`)) return;
    entries.push(entry);
  };

  // 2. Ability scores (str..cha)
  for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
    const data = sys.abilities?.[ab];
    if (!data) continue;
    const baseVal = Number(data.value ?? 10);
    const totalVal = Number(data.total ?? baseVal);
    pushIfMissing({ target: ab, value: baseVal, bonusType: "untyped", sourceTag: `ability:${ab}:base`, sourceLabel: "Base Score" });
    const bonusDelta = totalVal - baseVal + Number(data.damage ?? 0) + Number(data.drain ?? 0) + Number(data.userPenalty ?? 0);
    if (bonusDelta !== 0) {
      pushIfMissing({ target: ab, value: bonusDelta, bonusType: "enhancement", sourceTag: `ability:${ab}:mod`, sourceLabel: "Items / Racial / Buffs" });
    }
    if (Number(data.damage ?? 0) > 0) {
      pushIfMissing({ target: ab, value: -Number(data.damage), bonusType: "penalty", sourceTag: `ability:${ab}:damage`, sourceLabel: "Ability Damage" });
    }
    if (Number(data.drain ?? 0) > 0) {
      pushIfMissing({ target: ab, value: -Number(data.drain), bonusType: "penalty", sourceTag: `ability:${ab}:drain`, sourceLabel: "Ability Drain" });
    }
    if (Number(data.userPenalty ?? 0) > 0) {
      pushIfMissing({ target: ab, value: -Number(data.userPenalty), bonusType: "penalty", sourceTag: `ability:${ab}:penalty`, sourceLabel: "Ability Penalty" });
    }
  }

  // 3. AC components (Armor, Shield, DEX, Size, Natural Armor, residual misc/deflection)
  const dexMod = Number(sys.abilities?.dex?.mod ?? 0);
  const maxDex = sys.attributes?.maxDexBonus;
  const effectiveDex = typeof maxDex === "number" && Number.isFinite(maxDex) ? Math.min(dexMod, maxDex) : dexMod;
  pushIfMissing({ target: "ac", value: effectiveDex, bonusType: "untyped", sourceTag: "ability:dex:ac", sourceLabel: "Dexterity" });

  let armorBonus = 0;
  let shieldBonus = 0;
  for (const item of Array.from(actor?.items ?? [])) {
    if (item.type !== "equipment" || !item.system?.equipped) continue;
    const sub = String(item.system?.subType ?? "").toLowerCase();
    const acVal = Number(item.system?.armor?.value ?? 0) + Number(item.system?.armor?.enh ?? 0);
    if (acVal <= 0) continue;
    if (sub === "armor") {
      armorBonus = Math.max(armorBonus, acVal);
      pushIfMissing({ target: "ac", value: acVal, bonusType: "armor", sourceTag: `item:${item.id}`, sourceLabel: String(item.name ?? "Armor") });
    }
    else if (sub === "shield") {
      shieldBonus = Math.max(shieldBonus, acVal);
      pushIfMissing({ target: "ac", value: acVal, bonusType: "shield", sourceTag: `item:${item.id}`, sourceLabel: String(item.name ?? "Shield") });
    }
  }

  const natAc = Number(sys.attributes?.naturalAC ?? 0);
  if (natAc !== 0) {
    pushIfMissing({ target: "ac", value: natAc, bonusType: "naturalArmor", sourceTag: "actor:natural-ac", sourceLabel: "Natural Armor" });
  }
  const sizeAcMap = { fine: 8, dim: 4, tiny: 2, sm: 1, med: 0, lg: -1, huge: -2, grg: -4, col: -8 };
  const sizeAc = sizeAcMap[normalizeSizeKey(sys.traits?.size)] ?? 0;
  if (sizeAc !== 0) {
    pushIfMissing({ target: "ac", value: sizeAc, bonusType: "size", sourceTag: "actor:size-ac", sourceLabel: "Size" });
  }

  const acNormalTotal = Number(sys.attributes?.ac?.normal?.total ?? 10);
  const acAccounted = 10 + effectiveDex + armorBonus + shieldBonus + natAc + sizeAc;
  const acRemainder = acNormalTotal - acAccounted;
  if (acRemainder !== 0) {
    pushIfMissing({
      target: "ac",
      value: acRemainder,
      bonusType: acRemainder > 0 ? "deflection" : "penalty",
      sourceTag: "actor:ac-other",
      sourceLabel: acRemainder > 0 ? "Deflection / Dodge / Misc" : "AC Penalties",
    });
  }

  // 4. Saving Throws (Fort, Ref, Will)
  const saveAbilities = { fort: "con", ref: "dex", will: "wis" };
  for (const [saveKey, ablKey] of Object.entries(saveAbilities)) {
    const saveObj = sys.attributes?.savingThrows?.[saveKey];
    if (!saveObj) continue;
    const base = Number(saveObj.base ?? 0);
    const ablMod = Number(sys.abilities?.[ablKey]?.mod ?? 0);
    const total = Number(saveObj.total ?? (base + ablMod));
    pushIfMissing({ target: saveKey, value: base, bonusType: "untyped", sourceTag: `save:${saveKey}:base`, sourceLabel: "Base Save" });
    pushIfMissing({ target: saveKey, value: ablMod, bonusType: "untyped", sourceTag: `save:${saveKey}:ability`, sourceLabel: ablKey.toUpperCase() });
    const diff = total - (base + ablMod);
    if (diff !== 0) {
      pushIfMissing({
        target: saveKey,
        value: diff,
        bonusType: diff > 0 ? "resistance" : "penalty",
        sourceTag: `save:${saveKey}:other`,
        sourceLabel: diff > 0 ? "Resistance / Class / Buffs" : "Save Penalties",
      });
    }
  }

  // 5. BAB & Initiative
  const babTotal = Number(sys.attributes?.bab?.total ?? 0);
  if (babTotal !== 0) {
    pushIfMissing({ target: "bab", value: babTotal, bonusType: "untyped", sourceTag: "actor:bab", sourceLabel: "Class BAB" });
  }
  const initTotal = Number(sys.attributes?.init?.total ?? dexMod);
  pushIfMissing({ target: "init", value: dexMod, bonusType: "untyped", sourceTag: "init:dex", sourceLabel: "Dexterity" });
  const initOther = initTotal - dexMod;
  if (initOther !== 0) {
    pushIfMissing({ target: "init", value: initOther, bonusType: initOther > 0 ? "untyped" : "penalty", sourceTag: "init:misc", sourceLabel: "Feats / Traits / Misc" });
  }

  return new BonusLedger(entries);
}

/**
 * Resolve configured ruleset variant (`paizo_1pp` or `eitr_2021`).
 */
export function resolveActiveRulesetVariant() {
  try {
    const setting = typeof game === "undefined" ? null : game.settings?.get?.("pf1-next", "rulesetVariant");
    if (setting === "eitr_2021") return "eitr_2021";
  }
  catch {
    // Setting not registered in headless tests
  }
  return "paizo_1pp";
}

/**
 * Build complete PF1e-Next 5-stage pipeline input, reconciled `BonusLedger`, stance items,
 * and Unified Strikes from a Foundry actor.
 */
export function buildPipelineBundleFromActor(actor, activeStances = new Set(), gripOverrides = {}, stanceSuboptions = {}) {
  const sys = actor?.system ?? {};
  const items = Array.from(actor?.items ?? []);
  const classes = {};
  const pipelineItems = [];
  const rules = [];
  const ownedStanceItems = [];
  const strikeItems = [];
  const equippedArmors = [];

  for (const item of items) {
    const tag = String(item.system?.tag || item.name || item.id).toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
    if (item.type === "class") {
      classes[tag] = Number(item.system?.level ?? 1);
    }

    const itemRules = Array.isArray(item.flags?.["pf1-next"]?.rules) ? item.flags["pf1-next"].rules : [];
    const enabled
      = item.type === "buff"
        ? Boolean(item.system?.active)
        : (item.type === "weapon" || item.type === "equipment"
            ? Boolean(item.system?.equipped ?? true)
            : !item.system?.disabled);

    pipelineItems.push({
      id: String(item.id),
      name: String(item.name ?? tag),
      tag,
      type: String(item.type ?? "feat"),
      enabled,
      rules: itemRules,
    });
    if (enabled && itemRules.length > 0) {
      rules.push(...itemRules);
    }

    if (item.type === "feat" || item.type === "buff" || item.type === "class") {
      ownedStanceItems.push({
        id: String(item.id),
        name: String(item.name ?? tag),
        tag,
        type: String(item.type),
        enabled,
      });
    }

    if (item.type === "equipment" && item.system?.equipped) {
      const sub = String(item.system?.subType ?? "").toLowerCase();
      if (sub === "armor" || sub === "shield") {
        equippedArmors.push({
          id: String(item.id),
          name: String(item.name ?? sub),
          kind: sub,
          baseAC: Number(item.system?.armor?.value ?? 0),
          enhAC: Number(item.system?.armor?.enh ?? 0),
          maxDex: item.system?.armor?.dex ?? null,
          isBroken: Boolean(item.system?.broken),
          equipped: true,
        });
      }
    }

    if (item.type === "weapon" || item.type === "attack") {
      const isEquipped = item.type === "weapon" ? Boolean(item.system?.equipped ?? false) : Boolean(item.system?.equipped ?? true);
      if (isEquipped) {
        strikeItems.push(extractStrikeItemInput(item, sys, gripOverrides));
      }
    }
  }

  const synthesizedRules = synthesizeActorStanceRules(items, activeStances, classes);
  rules.push(...synthesizedRules);

  const passiveFeatOptions = collectPassiveFeatOptions(items);
  const combinedOptions = new Set([...activeStances, ...passiveFeatOptions]);

  const rollOptionToggles = {};
  for (const key of activeStances) {
    rollOptionToggles[key] = stanceSuboptions?.[key] ?? true;
  }

  const rulesetVariant = resolveActiveRulesetVariant();
  const baseSize = normalizeSizeKey(sys.traits?.size);
  const stature = sys.traits?.stature === "long" ? "long" : "tall";

  const pipelineInput = {
    actorId: String(actor?.id ?? "actor"),
    rulesetVariant,
    rules,
    baseRollContext: {
      options: combinedOptions,
    },
    items: pipelineItems,
    baseAbilities: {
      str: Number(sys.abilities?.str?.total ?? sys.abilities?.str?.value ?? 10),
      dex: Number(sys.abilities?.dex?.total ?? sys.abilities?.dex?.value ?? 10),
      con: Number(sys.abilities?.con?.total ?? sys.abilities?.con?.value ?? 10),
      int: Number(sys.abilities?.int?.total ?? sys.abilities?.int?.value ?? 10),
      wis: Number(sys.abilities?.wis?.total ?? sys.abilities?.wis?.value ?? 10),
      cha: Number(sys.abilities?.cha?.total ?? sys.abilities?.cha?.value ?? 10),
    },
    abilityDamage: {
      str: Number(sys.abilities?.str?.damage ?? 0),
      dex: Number(sys.abilities?.dex?.damage ?? 0),
      con: Number(sys.abilities?.con?.damage ?? 0),
      int: Number(sys.abilities?.int?.damage ?? 0),
      wis: Number(sys.abilities?.wis?.damage ?? 0),
      cha: Number(sys.abilities?.cha?.damage ?? 0),
    },
    baseSize,
    stature,
    equippedArmors,
    level: Number(sys.details?.level?.value ?? 1),
    bab: Number(sys.attributes?.bab?.total ?? 0),
    baseSaves: {
      fort: Number(sys.attributes?.savingThrows?.fort?.base ?? 0),
      ref: Number(sys.attributes?.savingThrows?.ref?.base ?? 0),
      will: Number(sys.attributes?.savingThrows?.will?.base ?? 0),
    },
    classes,
    rollOptionToggles,
  };

  const preparedActor = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare(pipelineInput);
  const strikeRollOptions = {
    options: new Set([
      ...combinedOptions,
      ...preparedActor.stage1.rollOptions.filter((r) => r.enabled).map((r) => r.option),
    ]),
    gripOverrides,
  };
  const unifiedStrikes = buildUnifiedStrikes(preparedActor, strikeItems, strikeRollOptions);
  const bonusLedger = buildReconciledActorBonusLedger(actor, preparedActor);

  return {
    rulesetVariant,
    pipelineInput,
    preparedActor,
    bonusLedger,
    ownedStanceItems,
    strikeItems,
    unifiedStrikes,
  };
}

/**
 * Convert a Foundry Token / TokenDocument into a `TacticalToken` for `tactical-overlays.ts`.
 * When `activeStrike` is supplied, reach / reach-weapon properties reflect ONLY that weapon.
 */
export function adaptFoundryTokenToTactical(token, gridSizePx = 100, activeStrike = null) {
  if (!token) return null;
  const doc = token.document ?? token;
  const actor = token.actor ?? doc.actor ?? null;
  const sys = actor?.system ?? {};
  const safeGrid = Number.isFinite(Number(gridSizePx)) && Number(gridSizePx) > 0 ? Number(gridSizePx) : 100;

  const pxX = Number(doc.x ?? token.x ?? 0);
  const pxY = Number(doc.y ?? token.y ?? 0);
  const gridX = Math.round(pxX / safeGrid);
  const gridY = Math.round(pxY / safeGrid);

  const size = normalizeSizeKey(sys.traits?.size ?? "med");
  const stature = sys.traits?.stature === "long" ? "long" : "tall";
  const dispNum = Number(doc.disposition ?? 0);
  const disposition = dispNum >= 1 ? "friendly" : (dispNum <= -1 ? "hostile" : "neutral");

  const items = Array.from(actor?.items ?? []);
  let hasOutflank = false;
  let hasPackFlanking = false;
  let hasSoloTactics = false;
  let allAroundVision = false;
  let cannotBeFlanked = false;
  let hasSnapShot = false;
  let hasImprovedSnapShot = false;
  let hasShortHaft = false;
  let hasArmorSpikes = false;
  let hasBite = false;
  let hasImprovedUnarmed = false;
  let hasMeleeWeapon = false;
  let anyReachWeapon = false;
  let anyReachMaxFt;

  for (const item of items) {
    if (item.system?.disabled) continue;
    const lowerName = String(item.name ?? "").toLowerCase();
    if (item.type === "feat" || item.type === "class") {
      if (lowerName.includes("outflank")) hasOutflank = true;
      if (lowerName.includes("pack flanking")) hasPackFlanking = true;
      if (lowerName.includes("solo tactics")) hasSoloTactics = true;
      if (lowerName.includes("all-around vision")) {
        allAroundVision = true;
        cannotBeFlanked = true;
      }
      if (lowerName.includes("improved uncanny dodge")) cannotBeFlanked = true;
      if (lowerName.includes("improved snap shot")) {
        hasSnapShot = true;
        hasImprovedSnapShot = true;
      }
      else if (lowerName.includes("snap shot")) {
        hasSnapShot = true;
      }
      if (lowerName.includes("short haft")) hasShortHaft = true;
      if (lowerName.includes("improved unarmed strike")) hasImprovedUnarmed = true;
    }
    if ((item.type === "weapon" || item.type === "attack") && (item.system?.equipped ?? (item.type === "attack"))) {
      const subtype = String(item.system?.weaponSubtype ?? "").toLowerCase();
      const firstAction = Array.isArray(item.system?.actions) ? item.system.actions[0] : null;
      const firstActionType = String(firstAction?.actionType ?? "").toLowerCase();
      const isRangedItem = subtype === "ranged" || firstActionType === "rwak" || firstActionType === "rsak";
      if (lowerName.includes("armor spikes")) hasArmorSpikes = true;
      if (lowerName.includes("bite") && item.system?.subType === "natural") hasBite = true;
      if (!isRangedItem) {
        hasMeleeWeapon = true;
        const props = item.system?.properties ?? {};
        if (props.rch || props.reach) {
          const naturalReach = Number(sys.traits?.reach?.total?.melee ?? 5);
          anyReachWeapon = true;
          anyReachMaxFt = Math.max(anyReachMaxFt ?? 0, naturalReach * 2);
        }
      }
    }
  }

  // Creature types immune to flanking (Elemental, Ooze, Swarm)
  const creatureTypes = Array.from(sys.traits?.creatureTypes?.value ?? []);
  if (creatureTypes.some((t) => ["ooze", "elemental", "swarm"].includes(String(t).toLowerCase()))) {
    cannotBeFlanked = true;
  }

  const naturalReachFt = Number(sys.traits?.reach?.total?.melee ?? 5) || 5;
  let isReachWeapon = anyReachWeapon;
  let maxReachFt = anyReachMaxFt;
  let rangedOnly = !hasMeleeWeapon && !hasImprovedUnarmed;

  // When evaluating the attacker for a SPECIFIC active strike, use ONLY that strike's reach/weapon profile!
  if (activeStrike) {
    const isRangedStrike = activeStrike.category === "ranged";
    const strikeTraits = Array.isArray(activeStrike.traits) ? activeStrike.traits : [];
    isReachWeapon = !isRangedStrike && strikeTraits.includes("reach");
    maxReachFt = activeStrike.reachFt ?? (isReachWeapon ? naturalReachFt * 2 : naturalReachFt);
    rangedOnly = isRangedStrike;
  }

  const conditions = [];
  const rawStatuses = actor?.statuses instanceof Set ? Array.from(actor.statuses) : [];
  for (const s of rawStatuses) {
    const key = String(s).toLowerCase();
    if (INCAPACITATING_STATUS_KEYS.has(key)) conditions.push(key);
  }
  const pf1Conds = sys.attributes?.conditions ?? {};
  for (const [key, active] of Object.entries(pf1Conds)) {
    if (active && INCAPACITATING_STATUS_KEYS.has(key.toLowerCase()) && !conditions.includes(key.toLowerCase())) {
      conditions.push(key.toLowerCase());
    }
  }
  const hpVal = sys.attributes?.hp?.value;
  if (typeof hpVal === "number" && hpVal < 0 && !conditions.includes("unconscious")) {
    conditions.push("unconscious");
  }

  const docWidth = Number(doc.width ?? 0);
  const docHeight = Number(doc.height ?? 0);

  return {
    id: String(token.id ?? doc.id ?? actor?.id ?? "token"),
    name: String(token.name ?? doc.name ?? actor?.name ?? "Token"),
    x: gridX,
    y: gridY,
    size,
    stature,
    ...(docWidth > 0 ? { widthSquares: docWidth } : {}),
    ...(docHeight > 0 ? { heightSquares: docHeight } : {}),
    disposition,
    naturalReachFt,
    isReachWeapon,
    ...(maxReachFt ? { maxReachFt } : {}),
    rangedOnly,
    hasSnapShot,
    hasImprovedSnapShot,
    hasShortHaft,
    hasArmorSpikes,
    hasBite,
    hasOutflank,
    hasPackFlanking,
    hasSoloTactics,
    cannotBeFlanked,
    allAroundVision,
    conditions,
  };
}

/**
 * Extract PF1 target defenses (`DR`, `ER`, `DI`, `DV`, `Hardness`, `Incorporeal`, `Mirror Image`,
 * `Fortification`, `Uncanny Dodge`) from a Foundry target actor into `TargetCombatProfile`.
 */
export function buildTargetCombatProfile(targetToken, overrides = {}) {
  if (!targetToken) return null;
  const actor = targetToken.actor ?? null;
  const sys = actor?.system ?? {};
  const ac = sys.attributes?.ac ?? {};
  const cmd = sys.attributes?.cmd ?? {};
  const conds = sys.attributes?.conditions ?? {};
  const statuses = actor?.statuses instanceof Set ? actor.statuses : new Set();

  const coverBonus = COVER_AC_BONUSES[overrides.cover ?? "none"] ?? 0;
  const isProne = Boolean(overrides.targetProne ?? conds.prone ?? statuses.has("prone"));
  const invisible = Boolean(conds.invisible ?? statuses.has("invisible"));

  // Explicit concealment override (when user chooses 0% vs auto-invisible, respect explicit dialog choice if provided)
  const autoConceal = invisible ? 50 : 0;
  const concealmentPercent = overrides.concealmentOverride === undefined
    ? Math.max(autoConceal, Number(overrides.concealmentPercent ?? 0))
    : Number(overrides.concealmentOverride) || 0;

  // Extract PF1 DR entries (`sys.traits.dr.value`) -> exact `DamageReductionSpec` schema
  const drEntries = [];
  const rawDr = sys.traits?.dr?.value;
  if (Array.isArray(rawDr)) {
    for (const entry of rawDr) {
      const value = Number(entry?.amount ?? 0);
      if (value <= 0) continue;
      const bypassTraits = Array.isArray(entry?.types)
        ? entry.types.filter(Boolean).map((t) => String(t).trim()).filter((t) => t !== "-" && t !== "—")
        : [];
      let bypassLogic = "none";
      if (bypassTraits.length > 0) {
        bypassLogic = entry?.operator === false ? "and" : "or";
      }
      drEntries.push({
        value,
        bypassLogic,
        bypassTraits,
        sourceLabel: bypassTraits.length > 0
          ? `DR ${value}/${bypassTraits.join(bypassLogic === "and" ? " and " : " or ")}`
          : `DR ${value}/—`,
      });
    }
  }

  // Extract PF1 Energy Resistance (`sys.traits.eres.value`) -> exact `EnergyResistanceSpec[]` schema
  const energyResMap = new Map();
  const rawEres = sys.traits?.eres?.value;
  if (Array.isArray(rawEres)) {
    for (const entry of rawEres) {
      const value = Number(entry?.amount ?? 0);
      if (value <= 0) continue;
      const types = Array.isArray(entry?.types) ? entry.types : [];
      for (const t of types) {
        if (!t) continue;
        const key = String(t).trim().toLowerCase();
        energyResMap.set(key, Math.max(energyResMap.get(key) ?? 0, value));
      }
    }
  }
  const energyResistance = Array.from(energyResMap, ([energyType, value]) => ({
    energyType,
    value,
    sourceLabel: `ER ${value} (${energyType})`,
  }));

  // Extract Damage Immunities (`di`) and Vulnerabilities (`dv`) -> exact `energyImmunity` / `energyVulnerability`
  const toLowerSet = (raw) => {
    if (!raw) return [];
    let arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (raw instanceof Set) arr = Array.from(raw);
    else if (Array.isArray(raw.value)) arr = raw.value;
    return arr.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  };
  const energyImmunity = toLowerSet(sys.traits?.di);
  const energyVulnerability = toLowerSet(sys.traits?.dv);

  const items = Array.from(actor?.items ?? []);
  const hasUncannyDodge = items.some((i) => /uncanny\s+dodge/i.test(String(i.name ?? "")) && !i.system?.disabled);
  const subtypes = toLowerSet(sys.traits?.creatureSubtypes);
  const creatureTypes = toLowerSet(sys.traits?.creatureTypes);
  const incorporeal = subtypes.includes("incorporeal") || Boolean(conds.incorporeal);
  const immuneCritAndPrecision = creatureTypes.some((t) => ["ooze", "elemental", "swarm"].includes(t));

  // Detect active Mirror Image / Fortification buffs
  let mirrorImages = 0;
  let fortificationPercent = 0;
  for (const item of items) {
    if (item.type === "buff" && item.system?.active) {
      const name = String(item.name ?? "").toLowerCase();
      if (name.includes("mirror image")) {
        mirrorImages = Math.max(mirrorImages, Number(item.system?.level ?? 4));
      }
    }
    const name = String(item.name ?? "").toLowerCase();
    if (item.system?.equipped !== false) {
      if (name.includes("heavy fortification")) fortificationPercent = Math.max(fortificationPercent, 75);
      else if (name.includes("moderate fortification")) fortificationPercent = Math.max(fortificationPercent, 50);
      else if (name.includes("light fortification")) fortificationPercent = Math.max(fortificationPercent, 25);
    }
  }

  const hardness = Number(sys.traits?.hardness ?? 0);
  const alignment = String(sys.details?.alignment ?? "").toLowerCase();

  return {
    tokenId: String(targetToken.id ?? actor?.id ?? "target"),
    tokenUuid: targetToken.document?.uuid ?? targetToken.uuid ?? null,
    name: String(targetToken.name ?? actor?.name ?? "Target"),
    alignment,
    isEvil: alignment.includes("e"),
    ac: Number(ac.normal?.total ?? 10) + coverBonus,
    touchAc: Number(ac.touch?.total ?? 10) + coverBonus,
    flatFootedAc: Number(ac.flatFooted?.total ?? 10) + coverBonus,
    cmd: Number(cmd.total ?? 10),
    flatFootedCmd: Number(cmd.flatFootedTotal ?? 10),
    isFlatFooted: Boolean(conds.flatFooted ?? statuses.has("flatFooted")),
    hasUncannyDodge,
    concealmentPercent,
    invisible,
    ...(mirrorImages > 0 ? { mirrorImages } : {}),
    ...(fortificationPercent > 0 ? { fortificationPercent } : {}),
    defense: {
      ...(drEntries.length > 0 ? { dr: drEntries } : {}),
      ...(energyResistance.length > 0 ? { energyResistance } : {}),
      ...(energyImmunity.length > 0 ? { energyImmunity } : {}),
      ...(energyVulnerability.length > 0 ? { energyVulnerability } : {}),
      ...(hardness > 0 ? { hardness } : {}),
      ...(incorporeal ? { incorporeal: true } : {}),
      ...(immuneCritAndPrecision ? { immuneCritical: true, immunePrecision: true } : {}),
    },
    isProne,
  };
}

function humanizeFlankingReason(flankRes, { isMelee, hasTarget, distanceFt, effectiveReachFt, targetName, flankingAllies }) {
  if (!hasTarget) return "No target selected — press T on a token to auto-detect";
  if (!isMelee) return "Ranged attacks cannot flank (PF1e RAW)";
  if (flankRes.isFlanking) {
    const allies = flankingAllies.length > 0 ? flankingAllies.join(", ") : "an ally";
    return `Auto-detected: Flanking (+${flankRes.flankingBonus}) with ${allies}`;
  }
  if (flankRes.targetCannotBeFlanked || flankRes.ineligibilityReason === "target-cannot-be-flanked") {
    return `Auto: Not flanking — ${targetName} cannot be flanked`;
  }
  if (flankRes.ineligibilityReason === "attacker-out-of-reach" && distanceFt !== null) {
    return `Auto: Not flanking — target is ${distanceFt} ft. away (reach ${effectiveReachFt} ft.)`;
  }
  if (flankRes.ineligibilityReason === "attacker-incapacitated" || flankRes.ineligibilityReason === "attacker-zero-reach") {
    return `Auto: Not flanking — attacker does not threaten ${targetName}`;
  }
  return "Auto: Not flanking — no threatening ally on opposite side";
}

/**
 * Inspect live canvas tokens & targets to compute distance, reach/range warnings,
 * and automatic PF1e Flanking detection (hiding GM-hidden tokens, honoring unlinked
 * NPC token identity, scene grid distance, thrown 5x cap, and reach-weapon dead zones).
 */
export function evaluateLiveTacticalSituation({ actor, strike, canvasObj, userObj }) {
  const c = canvasObj ?? (typeof canvas === "undefined" ? null : canvas);
  const u = userObj ?? (typeof game === "undefined" ? null : game.user);
  const isViewerGM = Boolean(u?.isGM);
  const gridSizePx = Number(c?.grid?.size ?? c?.scene?.grid?.size ?? 100) || 100;
  const gridDistanceFt = Number(c?.grid?.distance ?? c?.scene?.grid?.distance ?? 5) || 5;
  const placeables = Array.from(c?.tokens?.placeables ?? []);
  const controlled = Array.from(c?.tokens?.controlled ?? []);

  // Unlinked token identity FIRST (`actor.token.object`), then controlled token, then active token
  let attackerToken = null;
  if (actor?.isToken && actor.token) {
    attackerToken = actor.token.object ?? placeables.find((t) => t.id === actor.token.id) ?? null;
  }
  if (!attackerToken) {
    attackerToken
      = controlled.find((t) => t.actor?.id === actor?.id && !t.actor?.isToken)
        ?? controlled.find((t) => t.actor?.id === actor?.id)
        ?? placeables.find((t) => t.actor?.id === actor?.id && !t.actor?.isToken)
        ?? placeables.find((t) => t.actor?.id === actor?.id)
        ?? actor?.getActiveTokens?.()?.[0]
        ?? null;
  }

  const rawTargets = Array.from(u?.targets ?? []).filter((t) => t?.id !== attackerToken?.id);
  const targetToken = rawTargets[0] ?? null;
  const multiTargetNote = rawTargets.length > 1
    ? `${rawTargets.length} tokens targeted — resolving against ${String(targetToken?.name ?? targetToken?.actor?.name ?? "first target")}.`
    : null;

  const isMelee = strike?.category !== "ranged";
  const isThrown = strike?.grip === "thrown" || Boolean(strike?.traits?.includes?.("thrown"));
  const effectiveReachFt = Number(strike?.reachFt ?? actor?.system?.traits?.reach?.total?.melee ?? 5) || 5;
  const rangeIncrementFt = strike?.rangeIncrementFt ? Number(strike.rangeIncrementFt) : null;

  if (!targetToken) {
    return {
      hasAttackerToken: Boolean(attackerToken),
      hasTargetToken: false,
      attackerToken,
      targetToken: null,
      targetName: null,
      targetTokenId: null,
      targetTokenUuid: null,
      targetIsEvil: null,
      multiTargetNote: null,
      distanceFt: null,
      effectiveReachFt,
      rangeIncrementFt,
      inRange: true,
      rangeStatus: "no-target",
      rangeSeverity: "info",
      rangePenalty: 0,
      rangeMessage: "No target selected — hover a token and press T to check reach, AC, and flanking.",
      autoFlanking: false,
      flankingBonus: 2,
      flankingAllies: [],
      autoFlankingReason: "Auto: No target selected (toggle below to override)",
      targetProneAuto: false,
      autoConcealmentPercent: 0,
    };
  }

  const targetName = String(targetToken.name ?? targetToken.actor?.name ?? "Target");
  const targetTokenId = String(targetToken.id ?? targetToken.document?.id ?? "");
  const targetTokenUuid = targetToken.document?.uuid ?? targetToken.uuid ?? null;
  const targetProfile = buildTargetCombatProfile(targetToken);

  if (!attackerToken) {
    return {
      hasAttackerToken: false,
      hasTargetToken: true,
      attackerToken: null,
      targetToken,
      targetName,
      targetTokenId,
      targetTokenUuid,
      targetIsEvil: targetProfile?.alignment ? targetProfile.isEvil : null,
      multiTargetNote,
      distanceFt: null,
      effectiveReachFt,
      rangeIncrementFt,
      inRange: true,
      rangeStatus: "no-attacker-token",
      rangeSeverity: "info",
      rangePenalty: 0,
      rangeMessage: `Target: ${targetName} (place ${actor?.name ?? "character"} token on scene to measure distance and flanking).`,
      autoFlanking: false,
      flankingBonus: 2,
      flankingAllies: [],
      autoFlankingReason: "Auto: Attacker token not on scene (toggle below to override)",
      targetProneAuto: Boolean(targetProfile?.isProne),
      autoConcealmentPercent: Number(targetProfile?.concealmentPercent ?? 0),
    };
  }

  const attackerTactical = adaptFoundryTokenToTactical(attackerToken, gridSizePx, strike);
  const targetTactical = adaptFoundryTokenToTactical(targetToken, gridSizePx);
  const rawDist5Ft = measureTokenDistanceFt(attackerTactical, targetTactical);
  const distanceFt = Math.round((rawDist5Ft / 5) * gridDistanceFt);

  let inRange = true;
  let rangeStatus = "in-reach";
  let rangeSeverity = "ok";
  let rangePenalty = 0;
  let rangeMessage;

  if (isMelee) {
    const hasDeadZone = attackerTactical.isReachWeapon
      && !attackerTactical.hasShortHaft
      && !attackerTactical.hasArmorSpikes
      && !attackerTactical.hasBite;
    const minReachFt = hasDeadZone
      ? Math.min(effectiveReachFt, Math.max(attackerTactical.naturalReachFt + 5, effectiveReachFt / 2))
      : 0;

    if (distanceFt > effectiveReachFt) {
      inRange = false;
      rangeStatus = "out-of-reach";
      rangeSeverity = "warning";
      rangeMessage = `${targetName} is ${distanceFt} ft. away — exceeds your ${effectiveReachFt} ft. melee reach. Move adjacent (or roll anyway).`;
    }
    else if (hasDeadZone && distanceFt < minReachFt) {
      inRange = false;
      rangeStatus = "reach-dead-zone";
      rangeSeverity = "warning";
      rangeMessage = `${targetName} is adjacent (${distanceFt} ft.) — inside your reach weapon's dead zone (threatens ${minReachFt}–${effectiveReachFt} ft.).`;
    }
    else {
      rangeMessage = `${targetName} is ${distanceFt} ft. away — within your ${effectiveReachFt} ft. melee reach.`;
    }
  }
  else if (rangeIncrementFt) {
    const maxIncrements = isThrown ? 5 : 10;
    const maxRange = rangeIncrementFt * maxIncrements;
    const extraIncrements = Math.max(0, Math.ceil(distanceFt / rangeIncrementFt) - 1);
    rangePenalty = extraIncrements * -2;
    if (distanceFt > maxRange) {
      inRange = false;
      rangeStatus = "out-of-range";
      rangeSeverity = "warning";
      rangeMessage = `${targetName} is ${distanceFt} ft. away — beyond max ${isThrown ? "thrown " : ""}range (${maxRange} ft.).`;
    }
    else if (rangePenalty < 0) {
      rangeStatus = "range-penalty";
      rangeSeverity = "warning";
      rangeMessage = `${targetName} is ${distanceFt} ft. away (${extraIncrements + 1} increments: ${rangePenalty} attack penalty).`;
    }
    else {
      rangeStatus = "in-range";
      rangeMessage = `${targetName} is ${distanceFt} ft. away — within first range increment (${rangeIncrementFt} ft.).`;
    }
  }
  else {
    rangeStatus = "unknown-range";
    rangeSeverity = "info";
    rangeMessage = `${targetName} is ${distanceFt} ft. away (no range increment set on weapon — adjust misc penalty if needed).`;
  }

  // Filter allies: exclude self, target, neutral bystanders, and GM-hidden/invisible tokens for players!
  const allyTacticals = placeables
    .filter((t) => {
      if (t.id === attackerToken.id || t.id === targetToken.id) return false;
      if (!isViewerGM && (t.document?.hidden || t.visible === false)) return false;
      return true;
    })
    .map((t) => adaptFoundryTokenToTactical(t, gridSizePx))
    .filter((t) => t && t.disposition !== "neutral" && t.disposition === attackerTactical.disposition);

  const flankRes = evaluateFlanking(attackerTactical, targetTactical, allyTacticals, {
    attackKind: isMelee ? "melee" : "ranged",
    gridSizePx,
  });

  // Manual flanking grants +4 ONLY if Outflank was actually verified with an Outflank ally; otherwise +2
  const flankingBonus = flankRes.isFlanking ? flankRes.flankingBonus : 2;
  const allyNameById = new Map(allyTacticals.map((a) => [a.id, a.name]));
  const flankingAllies = (flankRes.flankingAllyIds ?? []).map((id) => allyNameById.get(id) ?? id);
  const autoFlankingReason = humanizeFlankingReason(flankRes, {
    isMelee,
    hasTarget: true,
    distanceFt,
    effectiveReachFt,
    targetName,
    flankingAllies,
  });

  return {
    hasAttackerToken: true,
    hasTargetToken: true,
    attackerToken,
    targetToken,
    targetName,
    targetTokenId,
    targetTokenUuid,
    targetIsEvil: targetProfile?.alignment ? targetProfile.isEvil : null,
    multiTargetNote,
    distanceFt,
    effectiveReachFt,
    rangeIncrementFt,
    inRange,
    rangeStatus,
    rangeSeverity,
    rangePenalty,
    rangeMessage,
    autoFlanking: Boolean(flankRes.isFlanking),
    flankingBonus,
    flankingAllies,
    autoFlankingReason,
    targetProneAuto: Boolean(targetProfile?.isProne),
    autoConcealmentPercent: Number(targetProfile?.concealmentPercent ?? 0),
  };
}

/**
 * Canonical default form state shared identically by BOTH `AltAttackDialogPF` and `Shift+Click` fast-roll.
 */
export function buildDefaultAttackFormState(tactical, strike, actor, activeStances = new Set()) {
  const ownsPointBlankShot = actorHasFeatOrFeature(actor, /point[- ]blank\s+shot/i);
  const pbsAlreadyOnDock = activeStances.has("self:mode:point-blank-shot");
  const within30Ft = tactical?.distanceFt !== null && tactical?.distanceFt !== undefined && tactical.distanceFt <= 30;

  return {
    /** Tri-state override: `null` follows live auto-detection, `true` forces ON, `false` forces OFF. */
    flankingOverride: null,
    higherGround: false,
    charge: false,
    targetProne: Boolean(tactical?.targetProneAuto),
    pointBlankShot: Boolean(strike?.category === "ranged" && ownsPointBlankShot && !pbsAlreadyOnDock && within30Ft),
    ownsPointBlankShot,
    pbsAlreadyOnDock,
    applyRangePenalty: true,
    cover: "none",
    concealmentPercent: Number(tactical?.autoConcealmentPercent ?? 0),
    concealmentTouched: false,
    miscAttack: 0,
    miscDamage: 0,
  };
}

/**
 * Compute live Attack Dialog preview numbers using tri-state Flanking override and situational modifiers.
 */
export function computeAttackDialogPreview({ strike, mode = "full", attackIndex = 0, tactical, formState, activeStances = new Set() }) {
  const isMelee = strike?.category !== "ranged";
  const autoFlanking = Boolean(tactical?.autoFlanking);

  // Support both tri-state `flankingOverride` (preferred) and legacy boolean `flanking`
  let flankingActive = false;
  let flankingIsOverride = false;
  if (isMelee) {
    if (formState?.flankingOverride === true || formState?.flankingOverride === false) {
      flankingActive = formState.flankingOverride;
      flankingIsOverride = flankingActive !== autoFlanking;
    }
    else if (typeof formState?.flanking === "boolean") {
      flankingActive = formState.flanking;
      flankingIsOverride = flankingActive !== autoFlanking;
    }
    else {
      flankingActive = autoFlanking;
      flankingIsOverride = false;
    }
  }

  const flankingBonus = flankingActive
    ? (autoFlanking ? (Number(tactical?.flankingBonus ?? 2) || 2) : 2)
    : (Number(tactical?.flankingBonus ?? 2) || 2);

  const higherGround = isMelee && Boolean(formState?.higherGround);
  const charge = isMelee && Boolean(formState?.charge);
  const targetProne = Boolean(formState?.targetProne);
  const pointBlankShot = !isMelee && Boolean(formState?.pointBlankShot) && !formState?.pbsAlreadyOnDock;
  const applyRangePenalty = !isMelee && (formState?.applyRangePenalty !== false);
  const rangePenalty = applyRangePenalty ? Number(tactical?.rangePenalty ?? 0) : 0;
  const coverKey = formState?.cover in COVER_AC_BONUSES ? formState.cover : "none";
  const coverAcBonus = COVER_AC_BONUSES[coverKey];
  const concealmentPercent = Number(formState?.concealmentPercent ?? 0) || 0;
  const miscAttack = Number(formState?.miscAttack ?? 0) || 0;
  const miscDamage = Number(formState?.miscDamage ?? 0) || 0;

  let situationalAttackDelta = 0;
  let situationalDamageDelta = 0;
  const modifierTags = [];
  const advisoryWarnings = [];

  if (flankingActive) {
    situationalAttackDelta += flankingBonus;
    modifierTags.push(`Flanking +${flankingBonus}${flankingIsOverride ? " (Manual)" : " (Auto)"}`);
  }
  else if (flankingIsOverride) {
    modifierTags.push("Flanking OFF (Manual)");
  }
  if (higherGround) {
    situationalAttackDelta += 1;
    modifierTags.push("Higher Ground +1");
  }
  if (charge) {
    situationalAttackDelta += 2;
    modifierTags.push("Charge +2 (−2 AC manual)");
    if (mode === "full" && (strike?.attacks?.length ?? 0) > 1) {
      advisoryWarnings.push("Charge normally allows one attack unless you have Pounce. −2 AC is not auto-applied.");
    }
  }
  if (targetProne) {
    const proneMod = isMelee ? 4 : -4;
    situationalAttackDelta += proneMod;
    modifierTags.push(`Target Prone ${formatSignedBonus(proneMod)}`);
  }
  if (pointBlankShot) {
    situationalAttackDelta += 1;
    situationalDamageDelta += 1;
    modifierTags.push("Point-Blank Shot +1/+1");
  }
  if (rangePenalty !== 0) {
    situationalAttackDelta += rangePenalty;
    modifierTags.push(`Range ${rangePenalty}`);
  }
  if (miscAttack !== 0) {
    situationalAttackDelta += miscAttack;
    modifierTags.push(`Misc Atk ${formatSignedBonus(miscAttack)}`);
  }
  if (miscDamage !== 0) {
    situationalDamageDelta += miscDamage;
    modifierTags.push(`Misc Dmg ${formatSignedBonus(miscDamage)}`);
  }
  if (coverAcBonus > 0) {
    modifierTags.push(`Target ${COVER_LABELS[coverKey]}`);
  }
  if (concealmentPercent > 0) {
    modifierTags.push(`Concealment ${concealmentPercent}%`);
  }
  if (activeStances?.has?.("self:mode:smite-evil") && tactical?.hasTargetToken && tactical?.targetIsEvil === false) {
    advisoryWarnings.push(`Smite Evil is active, but ${tactical.targetName} is not Evil-aligned.`);
  }
  if (tactical?.multiTargetNote) {
    advisoryWarnings.push(tactical.multiTargetNote);
  }

  const allChips = Array.isArray(strike?.attacks) ? strike.attacks : [];
  let selectedChips;
  if (mode === "single") {
    const clampedIdx = Math.max(0, Math.min(allChips.length - 1, Number(attackIndex) || 0));
    selectedChips = allChips[clampedIdx] ? [allChips[clampedIdx]] : [{ index: 0, bonus: 0, formattedBonus: "+0", kind: "primary" }];
  }
  else {
    selectedChips = allChips.length > 0 ? allChips : [{ index: 0, bonus: 0, formattedBonus: "+0", kind: "primary" }];
  }

  const previewChips = selectedChips.map((chip) => {
    const total = Number(chip.bonus ?? 0) + situationalAttackDelta;
    return {
      ...chip,
      totalBonus: total,
      formattedTotal: formatSignedBonus(total),
    };
  });

  const attackPreviewSummary = previewChips.map((c) => c.formattedTotal).join(" / ");

  let damagePreviewSummary = strike?.category === "maneuver" ? "" : (strike?.damageSummary ?? "");
  if (situationalDamageDelta !== 0 && damagePreviewSummary) {
    damagePreviewSummary = `${damagePreviewSummary} ${formatSignedBonus(situationalDamageDelta)}`;
  }

  return {
    isMelee,
    flankingActive,
    flankingIsOverride,
    flankingBonus,
    situationalAttackDelta,
    situationalDamageDelta,
    coverKey,
    coverAcBonus,
    concealmentPercent,
    rangePenalty,
    modifierTags,
    advisoryWarnings,
    previewChips,
    attackPreviewSummary,
    damagePreviewSummary,
    coverOptions: Object.entries(COVER_LABELS).map(([value, label]) => ({
      value,
      label,
      selected: value === coverKey,
    })),
    concealmentOptions: Object.entries(CONCEALMENT_LABELS).map(([value, label]) => ({
      value: Number(value),
      label,
      selected: Number(value) === concealmentPercent,
    })),
  };
}

/**
 * Evaluate real Foundry `Roll` dice into a sequence RNG + `Roll[]` array so Foundry RNG,
 * audit logs, and Dice So Nice trigger authentically.
 */
async function buildFoundryRollPool(slots, damageInstances, critMultiplier = 2) {
  if (typeof Roll !== "function") {
    return { rng: undefined, rolls: [] };
  }
  const rolls = [];
  const faces = [];

  // Roll a generous pool of Foundry dice (2 d20s + 1 d100 per slot + damage dice per slot)
  // Note: We track requested dice cleanly via a custom RNG backed by real pre-rolled per-die pools.
  const poolBySides = new Map();
  const enqueue = async (sides, count) => {
    if (count <= 0) return;
    const r = await new Roll(`${count}d${sides}`).evaluate();
    rolls.push(r);
    const dieTerm = r.terms?.find((t) => Array.isArray(t.results));
    const list = poolBySides.get(sides) ?? [];
    for (const res of dieTerm?.results ?? []) {
      list.push(Number(res.result));
    }
    poolBySides.set(sides, list);
  };

  const slotCount = Math.max(1, slots.length);
  await enqueue(20, slotCount * 2);
  await enqueue(100, slotCount);

  for (const inst of damageInstances) {
    const match = /(\d+)d(\d+)/i.exec(String(inst.formula ?? ""));
    if (match) {
      const cnt = Number.parseInt(match[1], 10) || 1;
      const sides = Number.parseInt(match[2], 10) || 6;
      await enqueue(sides, cnt * slotCount * Math.max(2, critMultiplier));
    }
  }

  const rng = {
    rollDie(sides) {
      const s = Math.max(1, Math.floor(sides));
      const list = poolBySides.get(s);
      if (list && list.length > 0) {
        return Math.max(1, Math.min(s, Math.floor(list.shift())));
      }
      return Math.floor(Math.random() * s) + 1;
    },
  };

  return { rng, rolls, faces };
}

/**
 * Execute a Strike attack (single, full, or combat maneuver), roll real Foundry dice,
 * resolve target defenses, store audience-safe content + per-viewer hydration flags,
 * respect Foundry roll modes, and show accurate toast feedback.
 */
export async function executeStrikeAttackRoll({
  actor,
  strike,
  mode = "full",
  attackIndex = 0,
  tactical,
  formState = {},
  activeStances = new Set(),
  isGM,
  gmPrivacyMode = false,
}) {
  const preview = computeAttackDialogPreview({ strike, mode, attackIndex, tactical, formState, activeStances });
  const isMelee = preview.isMelee;
  const isManeuver = strike.category === "maneuver" || mode === "maneuver";
  const isTouch = Boolean(strike.isTouch);

  let attackKind = isMelee ? "melee" : "ranged";
  if (isManeuver) attackKind = "maneuver";
  else if (isTouch) attackKind = isMelee ? "melee-touch" : "ranged-touch";

  const defenseKind = isManeuver ? "cmd" : (isTouch ? "touch" : "ac");
  const attackLedgerTarget = isMelee ? "melee" : "ranged";

  const attackModifiers = [];
  if (preview.flankingActive) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "circumstance",
      value: preview.flankingBonus,
      sourceTag: "tactical:flanking",
      sourceLabel: preview.flankingIsOverride ? "Flanking (Manual)" : "Flanking (Auto)",
    });
  }
  if (isMelee && formState.higherGround) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "circumstance",
      value: 1,
      sourceTag: "tactical:higher-ground",
      sourceLabel: "Higher Ground",
    });
  }
  if (isMelee && formState.charge) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "untyped",
      value: 2,
      sourceTag: "tactical:charge",
      sourceLabel: "Charge",
    });
  }
  if (formState.targetProne) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: isMelee ? "untyped" : "penalty",
      value: isMelee ? 4 : -4,
      sourceTag: "tactical:target-prone",
      sourceLabel: "Target Prone",
    });
  }
  if (!isMelee && formState.pointBlankShot && !formState.pbsAlreadyOnDock) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "untyped",
      value: 1,
      sourceTag: "feat:point-blank-shot",
      sourceLabel: "Point-Blank Shot",
    });
  }
  if (preview.rangePenalty !== 0) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "penalty",
      value: preview.rangePenalty,
      sourceTag: "tactical:range-increment",
      sourceLabel: "Range Increment",
    });
  }
  const miscAtk = Number(formState.miscAttack ?? 0) || 0;
  if (miscAtk !== 0) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: miscAtk < 0 ? "penalty" : "untyped",
      value: miscAtk,
      sourceTag: "dialog:misc-attack",
      sourceLabel: "Situational Misc",
    });
  }

  const firstBaseBonus = Number(preview.previewChips[0]?.bonus ?? 0);
  const slots = preview.previewChips.map((chip, idx) => ({
    label: mode === "full" && preview.previewChips.length > 1
      ? `Attack ${idx + 1}${chip.tag ? ` (${chip.tag})` : ""}`
      : (isManeuver ? strike.label : `Attack${chip.tag ? ` (${chip.tag})` : ""}`),
    iterativePenalty: Number(chip.bonus ?? 0) - firstBaseBonus,
    isManyshot: Boolean(chip.manyshot),
    isHaste: chip.kind === "haste",
    isRapidShot: chip.kind === "rapid-shot",
  }));

  // Combat Maneuvers deal NO HP damage (fixes P0-9)
  const damageInstances = isManeuver
    ? []
    : (strike.damageParts ?? []).map((part, idx) => ({
        label: part.label || strike.label,
        damageType: part.damageTypes?.[0] ?? "slashing",
        secondaryDamageTypes: (part.damageTypes ?? []).slice(1),
        category: part.category ?? "weapon-base",
        formula: part.dice || "1d6",
        flatBonus: Number(part.flat ?? 0) + (idx === 0 ? preview.situationalDamageDelta : 0),
        multiplyOnCrit: part.multiplyOnCrit ?? (idx === 0),
      }));

  const targetProfile = tactical?.targetToken
    ? buildTargetCombatProfile(tactical.targetToken, {
        cover: preview.coverKey,
        targetProne: formState.targetProne,
        concealmentPercent: preview.concealmentPercent,
        ...(formState.concealmentTouched ? { concealmentOverride: preview.concealmentPercent } : {}),
      })
    : null;

  const { rng, rolls } = await buildFoundryRollPool(slots, damageInstances, strike.critMultiplier ?? 2);

  const resolution = resolveAction({
    actionName: `${strike.label}${mode === "full" && slots.length > 1 ? " (Full Attack)" : ""}`,
    attackerName: String(actor?.name ?? "Attacker"),
    attackerImg: strike.img ?? actor?.img,
    attackKind,
    defenseKind,
    weaponGrip: strike.grip,
    baseAttackBonus: firstBaseBonus,
    fullAttack: mode === "full" && slots.length > 1,
    attacks: slots,
    critThreatMin: isManeuver ? 20 : (strike.critThreatMin ?? 20),
    critMultiplier: strike.critMultiplier ?? 2,
    critConfirmBonus: strike.critConfirmBonus ?? 0,
    damageInstances,
    traits: strike.drBypassTraits ?? [],
    attackModifiers,
    target: targetProfile,
    gmPrivacyMode,
    ...(rng ? { rng } : {}),
  });

  const tacticalBanner = tactical && !tactical.inRange && tactical.rangeMessage
    ? { severity: "warning", message: tactical.rangeMessage }
    : null;
  const tacticalTags = [...preview.modifierTags];
  if (tactical && !tactical.inRange && tactical.distanceFt !== null) {
    tacticalTags.unshift(`Out of Reach (${tactical.distanceFt} ft.)`);
  }

  // Always persist viewer-safe (redacted when gmPrivacyMode is true) HTML in ChatMessage.content;
  // `hydrateAttackCardForViewer` in `foundry-bindings.ts` upgrades the DOM live for GM clients!
  const persistedIsGM = gmPrivacyMode ? false : Boolean(isGM ?? (typeof game !== "undefined" && game.user?.isGM));
  const viewerIsGM = Boolean(isGM ?? (typeof game !== "undefined" && game.user?.isGM));

  const persistedCardContext = buildAttackChatCardContext(resolution, {
    isGM: persistedIsGM,
    targetTokenUuid: tactical?.targetTokenUuid ?? null,
    tacticalBanner,
    tacticalTags,
  });
  const cardContext = buildAttackChatCardContext(resolution, {
    isGM: viewerIsGM,
    targetTokenUuid: tactical?.targetTokenUuid ?? null,
    tacticalBanner,
    tacticalTags,
  });

  // Collect raw rolled typed damage instances per attack for live target defense application
  const rawDamageInstancesByAttack = {};
  for (const atk of resolution.attacks) {
    const parts = atk.damage?.gmView?.auditLines ?? [];
    if (parts.length > 0) {
      rawDamageInstancesByAttack[String(atk.index)] = parts.map((line) => ({
        label: line.label,
        damageType: line.damageType,
        amount: line.rawAmount,
        traits: strike.drBypassTraits ?? [],
      }));
    }
  }

  let chatMessage = null;
  const renderTpl = globalThis.foundry?.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
  if (typeof renderTpl === "function" && typeof ChatMessage !== "undefined") {
    const html = await renderTpl(ATTACK_CARD_TEMPLATE, persistedCardContext);
    const speaker = typeof ChatMessage.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor }) : { alias: actor?.name };
    const msgData = {
      speaker,
      content: html,
      rolls,
      flags: {
        "pf1-next": {
          type: "strike-attack",
          strikeId: strike.id,
          targetTokenId: tactical?.targetTokenId ?? null,
          targetTokenUuid: tactical?.targetTokenUuid ?? null,
          outOfReach: Boolean(tactical && !tactical.inRange),
          flankingActive: preview.flankingActive,
          flankingOverride: preview.flankingIsOverride,
          tacticalBanner,
          tacticalTags,
          resolution,
          rawDamageInstancesByAttack,
        },
      },
    };
    const rollMode = typeof game === "undefined" ? null : game.settings?.get?.("core", "rollMode");
    if (rollMode && typeof ChatMessage.applyRollMode === "function") {
      ChatMessage.applyRollMode(msgData, rollMode);
    }
    chatMessage = await ChatMessage.create(msgData);
  }

  // Accurate toast feedback using `resolution.hitCount` and `a.totalAttack` (fixes P0-7)
  if (typeof ui !== "undefined" && ui.notifications) {
    if (tactical && !tactical.inRange) {
      ui.notifications.warn(`${strike.label} rolled — note: ${tactical.rangeMessage}`);
    }
    else {
      const summaryText = targetProfile
        ? `${resolution.hitCount}/${resolution.attacks.length} hit vs ${targetProfile.name}`
        : `Rolled ${resolution.attacks.map((a) => a.totalAttack).join(" / ")}`;
      ui.notifications.info(`${strike.label}: ${summaryText}`);
    }
  }

  return { resolution, cardContext, persistedCardContext, preview, rolls, chatMessage };
}

/**
 * Execute a direct Damage-Only roll using an escaped Handlebars template (`damage-next-card.hbs`),
 * real Foundry `Roll` objects, `ChatMessage.applyRollMode`, and typed damage instances for DR/ER.
 */
export async function executeStrikeDamageRoll({ actor, strike, tactical }) {
  const parts = Array.isArray(strike.damageParts) ? strike.damageParts : [];
  const fallbackDice = resolveWeaponDamageFormula(strike.damageParts?.[0]?.dice ?? strike.damageSummary ?? "1d6");

  const formulaParts = parts.length > 0
    ? parts.map((p) => {
        const flatPart = p.flat ? (p.flat > 0 ? `+${p.flat}` : String(p.flat)) : "";
        const rawF = p.formula || `${p.dice || "1d6"}${flatPart}`;
        const safeF = resolveWeaponDamageFormula(rawF);
        return {
          label: p.label || strike.label,
          formula: /^\d+d\d+(?:\s*[+-]\s*\d+)?$/i.test(rawF.trim()) ? rawF.trim() : `${safeF}${flatPart}`,
          damageType: p.damageTypes?.[0] ?? "slashing",
        };
      })
    : [{ label: strike.label, formula: fallbackDice, damageType: "slashing" }];

  let grandTotal = 0;
  const rolls = [];
  const detailLines = [];
  const damageInstances = [];

  for (const part of formulaParts) {
    let total = 1;
    let formulaText = part.formula;
    if (typeof Roll === "function") {
      try {
        const r = await new Roll(part.formula).evaluate();
        total = Math.max(1, Number(r.total ?? 1));
        rolls.push(r);
        formulaText = `${r.formula} → ${r.result}`;
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        ui?.notifications?.warn?.(`Could not evaluate damage formula "${part.formula}": ${msg}`);
        return { grandTotal: 0, detailLines: [], chatMessage: null, error: msg };
      }
    }
    grandTotal += total;
    detailLines.push(`${part.label}: ${total} ${part.damageType} (${formulaText})`);
    damageInstances.push({
      label: part.label,
      damageType: part.damageType,
      amount: total,
      traits: strike.drBypassTraits ?? [],
    });
  }

  const primaryType = formulaParts[0]?.damageType ?? "slashing";
  const cardData = {
    strikeImg: strike.img ?? null,
    strikeLabel: strike.label,
    attackerName: String(actor?.name ?? "Attacker"),
    targetName: tactical?.targetName ?? null,
    targetTokenId: tactical?.targetTokenId ?? "",
    targetTokenUuid: tactical?.targetTokenUuid ?? "",
    grandTotal,
    damageHeadline: `${grandTotal} ${primaryType} damage`,
    detailSummary: detailLines.join(" · "),
    damageInstancesJson: JSON.stringify(damageInstances),
  };

  let chatMessage = null;
  const renderTpl = globalThis.foundry?.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
  if (typeof renderTpl === "function" && typeof ChatMessage !== "undefined") {
    const html = await renderTpl(DAMAGE_CARD_TEMPLATE, cardData);
    const speaker = typeof ChatMessage.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor }) : { alias: actor?.name };
    const msgData = {
      speaker,
      content: html,
      rolls,
      flags: {
        "pf1-next": {
          type: "strike-damage",
          strikeId: strike.id,
          targetTokenId: tactical?.targetTokenId ?? null,
          targetTokenUuid: tactical?.targetTokenUuid ?? null,
          damageInstances,
        },
      },
    };
    const rollMode = typeof game === "undefined" ? null : game.settings?.get?.("core", "rollMode");
    if (rollMode && typeof ChatMessage.applyRollMode === "function") {
      ChatMessage.applyRollMode(msgData, rollMode);
    }
    chatMessage = await ChatMessage.create(msgData);
  }

  if (typeof ui !== "undefined" && ui.notifications) {
    ui.notifications.info(`${strike.label} Damage: ${grandTotal} ${primaryType}`);
  }

  return { grandTotal, detailLines, damageInstances, cardData, rolls, chatMessage };
}

// Re-export deterministic sequence helper for tests
export { createSequenceRng };
