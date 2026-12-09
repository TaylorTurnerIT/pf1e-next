/**
 * PF1e-Next Alt Sheet Tactical & Combat Execution Bridge
 *
 * Pure-JS/ESM bridge with zero top-level Foundry globals (fully testable in Vitest):
 * - Adapts Foundry `ActorPF` + `ItemPF` documents into PF1e-Next 5-stage pipeline & Unified Strikes
 * - Adapts live canvas `Token` placeables + `game.user.targets` into `TacticalToken` inputs
 * - Runs `evaluateFlanking(...)` and `measureTokenDistanceFt(...)` for live reach & flanking auto-detection
 * - Supports explicit manual Flanking override (ON/OFF) and situational modifiers inside `AltAttackDialogPF`
 * - Executes single attacks, full attacks, damage-only rolls, and combat maneuvers via `resolveAction(...)`
 *   and posts interactive `attack-next-card.hbs` chat cards with Apply / Half buttons and clear feedback.
 */

import { DEFAULT_ACTOR_PREPARATION_PIPELINE, stepDamageDie } from "../../rules/index.ts";
import { buildUnifiedStrikes, formatSignedBonus } from "../../combat-next/strike-factory.ts";
import {
  buildAttackChatCardContext,
  resolveAction,
} from "../../combat-next/action-resolver.ts";
import {
  evaluateFlanking,
  measureTokenDistanceFt,
} from "../../ux-next/canvas/tactical-overlays.ts";

export const ATTACK_CARD_TEMPLATE = "systems/pf1-next/templates/chat/attack-next-card.hbs";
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
      // Paizo 2015 Weapon Size FAQ: dice >= 1d8 step 2 chart steps per size increase (e.g. 1d8 -> 2d6)
      let current = baseDice;
      const dir = sizeDelta > 0 ? 1 : -1;
      for (let i = 0; i < Math.abs(sizeDelta); i += 1) {
        const smallDie = ["1", "1d2", "1d3", "1d4", "1d6"].includes(current);
        const stepCount = dir > 0 ? (smallDie ? 1 : 2) : (["1", "1d2", "1d3", "1d4", "1d6", "1d8"].includes(current) ? 1 : 2);
        current = stepDamageDie(current, dir * stepCount);
      }
      return current;
    }
    return baseDice;
  }

  // Extract pure dice expression (e.g. "1d8", "2d6 + 1", "1d10") if no unresolved @terms exist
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
 * Extract a rich `StrikeItemInput` from a Foundry PF1 `weapon` or `attack` item.
 */
export function extractStrikeItemInput(item, actorSystem = {}, gripOverrides = {}) {
  const sys = item?.system ?? {};
  const actorSize = normalizeSizeKey(actorSystem?.traits?.size);
  const firstAction = getFirstItemAction(item);

  // Extract primary + extra damage parts from PF1 v12/v14 action or legacy damage.parts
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

  const heldOverride = gripOverrides?.[item.id] ?? item.getFlag?.("pf1-next", STRIKE_GRIP_FLAG_KEY) ?? null;
  const held = heldOverride ?? sys.held ?? null;

  // Range increment detection
  let rangeIncrementFt = null;
  const rawRangeVal = firstAction?.range?.value;
  if (rawRangeVal !== undefined && rawRangeVal !== null && rawRangeVal !== "") {
    const parsed = Number(rawRangeVal);
    if (Number.isFinite(parsed) && parsed > 0) {
      rangeIncrementFt = parsed;
    }
  }

  // Ammo state detection if item tracks ammo or uses
  let ammo = null;
  if (sys.ammo?.type && typeof sys.ammo?.quantity === "number") {
    ammo = {
      name: String(sys.ammo.type),
      remaining: Math.max(0, Math.floor(sys.ammo.quantity)),
      capacity: typeof sys.ammo.capacity === "number" ? sys.ammo.capacity : null,
    };
  }

  const enh = Number(sys.enh ?? 0);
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
    system: sys,
  };
}

/**
 * Synthesize standard PF1e stance rules for owned feats/features that don't yet carry
 * custom `flags["pf1-next"].rules` (e.g., Smite Evil, Rage, Fighting Defensively).
 * Note: Power Attack, Deadly Aim, Piranha Strike, Risky Strike, Rapid Shot, Manyshot,
 * Combat Expertise, and TWF are already natively computed by `strike-factory.ts`.
 */
export function synthesizeActorStanceRules(items, activeStances, classes = {}) {
  const rules = [];
  const hasOption = (opt) => activeStances.has(opt);

  const hasCustomRuleFor = (optionKey) =>
    items.some((item) => {
      const itemRules = Array.isArray(item.flags?.["pf1-next"]?.rules) ? item.flags["pf1-next"].rules : [];
      return itemRules.some((r) => r?.option === optionKey || (Array.isArray(r?.predicate) && r.predicate.includes(optionKey)));
    });

  // Smite Evil (Paladin): +Cha to attack, +Paladin level to damage, +Cha deflection AC
  const hasSmite = items.some((i) => /smite\s+evil/i.test(String(i.name ?? "")));
  if (hasSmite && hasOption("self:mode:smite-evil") && !hasCustomRuleFor("self:mode:smite-evil")) {
    const paladinLevel = Math.max(1, Number(classes.paladin ?? 1));
    rules.push(
      {
        key: "FlatModifier",
        selector: "attack",
        value: "@abilities.cha.mod",
        bonusType: "untyped",
        sourceTag: "class:paladin:smite-evil:atk",
        label: "Smite Evil",
        predicate: ["self:mode:smite-evil"],
      },
      {
        key: "FlatModifier",
        selector: "damage",
        value: paladinLevel,
        bonusType: "untyped",
        sourceTag: "class:paladin:smite-evil:dmg",
        label: "Smite Evil",
        predicate: ["self:mode:smite-evil"],
      },
      {
        key: "FlatModifier",
        selector: "ac",
        value: "@abilities.cha.mod",
        bonusType: "deflection",
        sourceTag: "class:paladin:smite-evil:ac",
        label: "Smite Evil",
        abilitySource: "cha",
        abilityDerivation: "typedFromAbility",
        predicate: ["self:mode:smite-evil"],
      },
    );
  }

  // Rage (Barbarian / Unchained Barbarian): +2 melee attack & damage, -2 AC
  const hasRage = items.some((i) => /\brage\b/i.test(String(i.name ?? "")) && i.type !== "spell");
  if (hasRage && hasOption("self:mode:rage") && !hasCustomRuleFor("self:mode:rage")) {
    rules.push(
      {
        key: "FlatModifier",
        selector: "melee-attack",
        value: 2,
        bonusType: "morale",
        sourceTag: "class:barbarian:rage:atk",
        label: "Rage",
        predicate: ["self:mode:rage"],
      },
      {
        key: "FlatModifier",
        selector: "melee-damage",
        value: 2,
        bonusType: "morale",
        sourceTag: "class:barbarian:rage:dmg",
        label: "Rage",
        predicate: ["self:mode:rage"],
      },
      {
        key: "FlatModifier",
        selector: "ac",
        value: -2,
        bonusType: "penalty",
        sourceTag: "class:barbarian:rage:ac",
        label: "Rage",
        predicate: ["self:mode:rage"],
      },
    );
  }

  // Studied Target (Slayer): +1 (+1 per 5 levels, max +5) attack & damage
  const hasStudied = items.some((i) => /studied\s+target/i.test(String(i.name ?? "")));
  if (hasStudied && hasOption("self:mode:studied-target") && !hasCustomRuleFor("self:mode:studied-target")) {
    const slayerLvl = Math.max(1, Number(classes.slayer ?? 1));
    const bonus = Math.min(5, 1 + Math.floor(slayerLvl / 5));
    rules.push(
      {
        key: "FlatModifier",
        selector: "attack",
        value: bonus,
        bonusType: "untyped",
        sourceTag: "class:slayer:studied-target:atk",
        label: "Studied Target",
        predicate: ["self:mode:studied-target"],
      },
      {
        key: "FlatModifier",
        selector: "damage",
        value: bonus,
        bonusType: "untyped",
        sourceTag: "class:slayer:studied-target:dmg",
        label: "Studied Target",
        predicate: ["self:mode:studied-target"],
      },
    );
  }

  return rules;
}

/**
 * Build complete PF1e-Next 5-stage pipeline input, stance items, and Unified Strike inputs from a Foundry actor.
 */
export function buildPipelineBundleFromActor(actor, activeStances = new Set(), gripOverrides = {}) {
  const sys = actor?.system ?? {};
  const items = Array.from(actor?.items ?? []);
  const classes = {};
  const pipelineItems = [];
  const rules = [];
  const ownedStanceItems = [];
  const strikeItems = [];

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

    if (item.type === "weapon" || item.type === "attack") {
      const isEquipped = item.type === "weapon" ? Boolean(item.system?.equipped ?? false) : Boolean(item.system?.equipped ?? true);
      if (isEquipped) {
        strikeItems.push(extractStrikeItemInput(item, sys, gripOverrides));
      }
    }
  }

  // Add synthesized stance rules for standard PF1 compendium feats/class features
  const synthesizedRules = synthesizeActorStanceRules(items, activeStances, classes);
  rules.push(...synthesizedRules);

  const rollOptionToggles = {};
  for (const key of activeStances) {
    rollOptionToggles[key] = true;
  }

  const pipelineInput = {
    actorId: String(actor?.id ?? "actor"),
    rulesetVariant: "paizo_1pp",
    rules,
    baseRollContext: {
      options: new Set(activeStances),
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
    size: normalizeSizeKey(sys.traits?.size),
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
  const unifiedStrikes = buildUnifiedStrikes(preparedActor, strikeItems, preparedActor.stage1.rollOptions);

  return {
    pipelineInput,
    preparedActor,
    ownedStanceItems,
    strikeItems,
    unifiedStrikes,
  };
}

/**
 * Convert a Foundry Token / TokenDocument into a `TacticalToken` for `tactical-overlays.ts`.
 */
export function adaptFoundryTokenToTactical(token, gridSizePx = 100) {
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
  let isReachWeapon = false;
  let maxReachFt;
  let hasMeleeWeapon = false;
  let hasEquippedWeapon = false;

  for (const item of items) {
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
      if (lowerName.includes("improved unarmed strike")) hasMeleeWeapon = true;
    }
    if ((item.type === "weapon" || item.type === "attack") && (item.system?.equipped ?? true)) {
      hasEquippedWeapon = true;
      const subtype = String(item.system?.weaponSubtype ?? "").toLowerCase();
      if (subtype !== "ranged") {
        hasMeleeWeapon = true;
        const props = item.system?.properties ?? {};
        if (props.rch || props.reach) {
          const naturalReach = Number(sys.traits?.reach?.total?.melee ?? 5);
          isReachWeapon = true;
          maxReachFt = Math.max(maxReachFt ?? 0, naturalReach * 2);
        }
      }
    }
  }

  // Collect active conditions from actor.statuses (Foundry v12+/v14) and PF1 conditions object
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

  const naturalReachFt = Number(sys.traits?.reach?.total?.melee ?? 5);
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
    naturalReachFt: Number.isFinite(naturalReachFt) && naturalReachFt > 0 ? naturalReachFt : 5,
    isReachWeapon,
    ...(maxReachFt ? { maxReachFt } : {}),
    rangedOnly: hasEquippedWeapon && !hasMeleeWeapon,
    hasSnapShot,
    hasImprovedSnapShot,
    hasOutflank,
    hasPackFlanking,
    hasSoloTactics,
    cannotBeFlanked,
    allAroundVision,
    conditions,
  };
}

/**
 * Extract a `TargetCombatProfile` from a Foundry target token/actor for `resolveAction(...)`.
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
  const baseConcealment = invisible ? 50 : 0;
  const concealmentPercent = Math.max(baseConcealment, Number(overrides.concealmentPercent ?? 0));

  return {
    tokenId: String(targetToken.id ?? actor?.id ?? "target"),
    name: String(targetToken.name ?? actor?.name ?? "Target"),
    ac: Number(ac.normal?.total ?? 10) + coverBonus,
    touchAc: Number(ac.touch?.total ?? 10) + coverBonus,
    flatFootedAc: Number(ac.flatFooted?.total ?? 10) + coverBonus,
    cmd: Number(cmd.total ?? 10),
    flatFootedCmd: Number(cmd.flatFootedTotal ?? 10),
    isFlatFooted: Boolean(conds.flatFooted ?? statuses.has("flatFooted")),
    concealmentPercent,
    invisible,
    defense: {
      hardness: Number(sys.traits?.hardness ?? 0) || undefined,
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
 * and automatic PF1e Flanking detection (with clear reasons).
 */
export function evaluateLiveTacticalSituation({ actor, strike, canvasObj, userObj }) {
  const c = canvasObj ?? (typeof canvas === "undefined" ? null : canvas);
  const u = userObj ?? (typeof game === "undefined" ? null : game.user);
  const gridSizePx = Number(c?.grid?.size ?? c?.scene?.grid?.size ?? 100) || 100;
  const placeables = Array.from(c?.tokens?.placeables ?? []);
  const controlled = Array.from(c?.tokens?.controlled ?? []);

  // Locate attacker token: prefer controlled token matching actor, else any active scene token for actor
  const attackerToken
    = controlled.find((t) => t.actor?.id === actor?.id)
      ?? placeables.find((t) => t.actor?.id === actor?.id)
      ?? actor?.getActiveTokens?.()?.[0]
      ?? null;

  // Locate first targeted token (excluding self if somehow self-targeted)
  const rawTargets = Array.from(u?.targets ?? []);
  const targetToken = rawTargets.find((t) => t?.id !== attackerToken?.id) ?? rawTargets[0] ?? null;

  const isMelee = strike?.category !== "ranged";
  const effectiveReachFt = Number(strike?.reachFt ?? actor?.system?.traits?.reach?.total?.melee ?? 5) || 5;
  const rangeIncrementFt = strike?.rangeIncrementFt ? Number(strike.rangeIncrementFt) : (isMelee ? null : 30);

  if (!targetToken) {
    return {
      hasAttackerToken: Boolean(attackerToken),
      hasTargetToken: false,
      attackerToken,
      targetToken: null,
      targetName: null,
      targetTokenId: null,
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
  const targetProfile = buildTargetCombatProfile(targetToken);

  if (!attackerToken) {
    return {
      hasAttackerToken: false,
      hasTargetToken: true,
      attackerToken: null,
      targetToken,
      targetName,
      targetTokenId,
      distanceFt: null,
      effectiveReachFt,
      rangeIncrementFt,
      inRange: true,
      rangeStatus: "no-attacker-token",
      rangeSeverity: "info",
      rangePenalty: 0,
      rangeMessage: `Target: ${targetName} (place ${actor?.name ?? "character"} token on scene to measure distance & flanking).`,
      autoFlanking: false,
      flankingBonus: 2,
      flankingAllies: [],
      autoFlankingReason: "Auto: Attacker token not on scene (toggle below to override)",
      targetProneAuto: Boolean(targetProfile?.isProne),
      autoConcealmentPercent: Number(targetProfile?.concealmentPercent ?? 0),
    };
  }

  const attackerTactical = adaptFoundryTokenToTactical(attackerToken, gridSizePx);
  const targetTactical = adaptFoundryTokenToTactical(targetToken, gridSizePx);
  const distanceFt = measureTokenDistanceFt(attackerTactical, targetTactical);

  // Reach & Range check
  let inRange = true;
  let rangeStatus = "in-reach";
  let rangeSeverity = "ok";
  let rangePenalty = 0;
  let rangeMessage;

  if (isMelee) {
    if (distanceFt > effectiveReachFt) {
      inRange = false;
      rangeStatus = "out-of-reach";
      rangeSeverity = "warning";
      rangeMessage = `${targetName} is ${distanceFt} ft. away — exceeds your ${effectiveReachFt} ft. melee reach. Move adjacent (or roll anyway).`;
    }
    else {
      rangeMessage = `${targetName} is ${distanceFt} ft. away — within your ${effectiveReachFt} ft. melee reach.`;
    }
  }
  else {
    const inc = rangeIncrementFt || 30;
    const maxRange = inc * 10;
    const extraIncrements = Math.max(0, Math.ceil(distanceFt / inc) - 1);
    rangePenalty = extraIncrements * -2;
    if (distanceFt > maxRange) {
      inRange = false;
      rangeStatus = "out-of-range";
      rangeSeverity = "warning";
      rangeMessage = `${targetName} is ${distanceFt} ft. away — beyond max range (${maxRange} ft.).`;
    }
    else if (rangePenalty < 0) {
      rangeStatus = "range-penalty";
      rangeSeverity = "warning";
      rangeMessage = `${targetName} is ${distanceFt} ft. away (${extraIncrements + 1} increments: ${rangePenalty} attack penalty).`;
    }
    else {
      rangeStatus = "in-range";
      rangeMessage = `${targetName} is ${distanceFt} ft. away — within first range increment (${inc} ft.).`;
    }
  }

  // Gather potential flanking allies (same disposition as attacker, excluding attacker & target)
  const allyTacticals = placeables
    .filter((t) => t.id !== attackerToken.id && t.id !== targetToken.id)
    .map((t) => adaptFoundryTokenToTactical(t, gridSizePx))
    .filter((t) => t && t.disposition === attackerTactical.disposition);

  const flankRes = evaluateFlanking(attackerTactical, targetTactical, allyTacticals, {
    attackKind: isMelee ? "melee" : "ranged",
    gridSizePx,
  });

  const hasOutflank = Boolean(attackerTactical.hasOutflank);
  const flankingBonus = flankRes.isFlanking ? flankRes.flankingBonus : (hasOutflank ? 4 : 2);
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
 * Compute live Attack Dialog preview numbers given current strike, live tactical state,
 * and user situational overrides (including manual Flanking override).
 */
export function computeAttackDialogPreview({ strike, mode = "full", attackIndex = 0, tactical, formState }) {
  const isMelee = strike?.category !== "ranged";
  const autoFlanking = Boolean(tactical?.autoFlanking);
  const flankingActive = isMelee && Boolean(formState?.flanking ?? autoFlanking);
  const flankingIsOverride = isMelee && (flankingActive !== autoFlanking);
  const flankingBonus = Number(tactical?.flankingBonus ?? 2) || 2;

  const higherGround = isMelee && Boolean(formState?.higherGround);
  const charge = isMelee && Boolean(formState?.charge);
  const targetProne = Boolean(formState?.targetProne);
  const pointBlankShot = !isMelee && Boolean(formState?.pointBlankShot);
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
    modifierTags.push("Charge +2 (-2 AC)");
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

  const allChips = Array.isArray(strike?.attacks) ? strike.attacks : [];
  const selectedChips
    = mode === "single" && allChips[attackIndex]
      ? [allChips[attackIndex]]
      : (allChips.length > 0 ? allChips : [{ index: 0, bonus: 0, formattedBonus: "+0", kind: "primary" }]);

  const previewChips = selectedChips.map((chip) => {
    const total = Number(chip.bonus ?? 0) + situationalAttackDelta;
    return {
      ...chip,
      totalBonus: total,
      formattedTotal: formatSignedBonus(total),
    };
  });

  const attackPreviewSummary = previewChips.map((c) => c.formattedTotal).join(" / ");

  let damagePreviewSummary = strike?.damageSummary ?? "";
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
 * Roll real Foundry `Roll` dice (when available) or Math.random fallback, feed them through
 * PF1e-Next `resolveAction(...)`, build `attack-next-card.hbs` context, and post to chat.
 */
export async function executeStrikeAttackRoll({
  actor,
  strike,
  mode = "full",
  attackIndex = 0,
  tactical,
  formState = {},
  isGM,
  gmPrivacyMode = false,
}) {
  const preview = computeAttackDialogPreview({ strike, mode, attackIndex, tactical, formState });
  const isMelee = preview.isMelee;
  const attackKind = strike.category === "maneuver" ? "maneuver" : (isMelee ? "melee" : "ranged");
  const defenseKind = strike.category === "maneuver" ? "cmd" : "ac";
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
  if (!isMelee && formState.pointBlankShot) {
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
      : (strike.category === "maneuver" ? strike.label : `Attack${chip.tag ? ` (${chip.tag})` : ""}`),
    iterativePenalty: Number(chip.bonus ?? 0) - firstBaseBonus,
    isManyshot: Boolean(chip.manyshot),
    isHaste: chip.kind === "haste",
    isRapidShot: chip.kind === "rapid-shot",
  }));

  const damageInstances = (strike.damageParts ?? []).map((part, idx) => ({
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
      })
    : null;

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
    critThreatMin: strike.critThreatMin ?? 20,
    critMultiplier: strike.critMultiplier ?? 2,
    critConfirmBonus: strike.critConfirmBonus ?? 0,
    damageInstances: damageInstances.length > 0
      ? damageInstances
      : [{ label: strike.label, damageType: "bludgeoning", category: "weapon-base", formula: "1d3", flatBonus: 0 }],
    traits: strike.drBypassTraits ?? [],
    attackModifiers,
    target: targetProfile,
    gmPrivacyMode,
  });

  const effectiveIsGM = isGM ?? Boolean(typeof game !== "undefined" && game.user?.isGM);
  const cardContext = buildAttackChatCardContext(resolution, { isGM: effectiveIsGM });

  // Build crisp tactical context lines so player & GM always see reach, flanking, and situational modifiers
  const tacticalBadges = [...preview.modifierTags];
  if (tactical && !tactical.inRange && tactical.rangeMessage) {
    tacticalBadges.unshift(`Out of Reach (${tactical.distanceFt} ft.)`);
  }

  // Render card template and post to Foundry ChatMessage when running live
  let chatMessage = null;
  const renderTpl = globalThis.foundry?.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
  if (typeof renderTpl === "function" && typeof ChatMessage !== "undefined") {
    let html = await renderTpl(ATTACK_CARD_TEMPLATE, cardContext);

    // Prepend clean tactical status banner inside card when out-of-reach or situational modifiers apply
    if (tacticalBadges.length > 0 || (tactical && !tactical.inRange)) {
      const warnClass = tactical && !tactical.inRange ? " is-warning" : "";
      const reachBanner = tactical && !tactical.inRange
        ? `<div class="pf1-next-card__tactical-warn">${tactical.rangeMessage}</div>`
        : "";
      const tagsHtml = tacticalBadges.length > 0
        ? `<div class="pf1-next-card__tactical-tags">${tacticalBadges.map((t) => `<span class="pf1-next-card__tag">${t}</span>`).join("")}</div>`
        : "";
      html = html.replace(
        /<section class="pf1-next-card__outcomes"/,
        `<div class="pf1-next-card__tactical${warnClass}">${reachBanner}${tagsHtml}</div><section class="pf1-next-card__outcomes"`,
      );
    }

    const speaker = typeof ChatMessage.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor }) : { alias: actor?.name };
    chatMessage = await ChatMessage.create({
      speaker,
      content: html,
      flags: {
        "pf1-next": {
          type: "strike-attack",
          strikeId: strike.id,
          targetTokenId: tactical?.targetTokenId ?? null,
          outOfReach: Boolean(tactical && !tactical.inRange),
          flankingActive: preview.flankingActive,
          flankingOverride: preview.flankingIsOverride,
        },
      },
    });
  }

  // Clear notification feedback so the user NEVER wonders what happened
  if (typeof ui !== "undefined" && ui.notifications) {
    if (tactical && !tactical.inRange) {
      ui.notifications.warn(`${strike.label} rolled — note: ${tactical.rangeMessage}`);
    }
    else {
      const hitCount = resolution.attacks.filter((a) => a.status === "hit" || a.status === "critical-hit").length;
      const summaryText = targetProfile
        ? `${hitCount}/${resolution.attacks.length} hit vs ${targetProfile.name}`
        : `Rolled ${resolution.attacks.map((a) => a.attackTotal).join(" / ")}`;
      ui.notifications.info(`${strike.label}: ${summaryText}`);
    }
  }

  return { resolution, cardContext, preview, chatMessage };
}

/**
 * Execute a direct Damage-Only roll for a Strike and post an interactive chat card with Apply / Half buttons.
 */
export async function executeStrikeDamageRoll({ actor, strike, tactical }) {
  const parts = strike.damageParts ?? [];
  const primary = parts[0] ?? { formula: strike.damageSummary || "1d6", dice: "1d6", flat: 0, damageTypes: ["slashing"], label: strike.label };

  // Roll via Foundry Roll if live, otherwise simple Math.random
  const formulaParts = parts.length > 0
    ? parts.map((p) => {
        const flatPart = p.flat ? (p.flat > 0 ? `+${p.flat}` : String(p.flat)) : "";
        return {
          label: p.label || strike.label,
          formula: p.formula || `${p.dice || "1d6"}${flatPart}`,
          damageType: p.damageTypes?.[0] ?? "slashing",
        };
      })
    : [{ label: strike.label, formula: primary.formula || "1d6", damageType: "slashing" }];

  let grandTotal = 0;
  const rolls = [];
  const detailLines = [];

  for (const part of formulaParts) {
    let total;
    let formulaText = part.formula;
    if (typeof Roll === "function") {
      const r = await new Roll(part.formula).evaluate();
      total = Math.max(1, Number(r.total ?? 1));
      rolls.push(r);
      formulaText = `${r.formula} → ${r.result}`;
    }
    else {
      total = 1;
    }
    grandTotal += total;
    detailLines.push(`${part.label}: ${total} ${part.damageType} (${formulaText})`);
  }

  const targetTokenId = tactical?.targetTokenId ?? "";
  const targetName = tactical?.targetName ?? null;
  const halfTotal = Math.max(0, Math.floor(grandTotal / 2));

  const html = `
    <article class="pf1-next-card" data-target-token-id="${targetTokenId}">
      <header class="pf1-next-card__header">
        ${strike.img ? `<img class="pf1-next-card__avatar" src="${strike.img}" width="32" height="32">` : ""}
        <div class="pf1-next-card__title-group">
          <h3 class="pf1-next-card__title">${strike.label} — Damage</h3>
          <p class="pf1-next-card__subtitle">${actor?.name ?? "Attacker"}${targetName ? ` → ${targetName}` : ""}</p>
        </div>
      </header>
      <section class="pf1-next-card__outcomes">
        <div class="pf1-next-card__row">
          <div class="pf1-next-card__damage-row">
            <span class="pf1-next-card__damage-headline">${grandTotal} ${primary.damageTypes?.[0] ?? ""} damage</span>
            <div class="pf1-next-card__actions">
              <button type="button" class="pf1-next-card__btn pf1-next-card__btn--apply" data-action="applyDamageNext" data-target-id="${targetTokenId}" data-value="${grandTotal}" data-ratio="1">Apply</button>
              <button type="button" class="pf1-next-card__btn pf1-next-card__btn--subtle" data-action="applyDamageNext" data-target-id="${targetTokenId}" data-value="${halfTotal}" data-ratio="0.5">½</button>
            </div>
          </div>
          <p class="pf1-next-card__crit-preview">${detailLines.join(" · ")}</p>
        </div>
      </section>
    </article>
  `.trim();

  let chatMessage = null;
  if (typeof ChatMessage !== "undefined") {
    const speaker = typeof ChatMessage.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor }) : { alias: actor?.name };
    chatMessage = await ChatMessage.create({
      speaker,
      content: html,
      rolls,
    });
  }

  if (typeof ui !== "undefined" && ui.notifications) {
    ui.notifications.info(`${strike.label} Damage: ${grandTotal}`);
  }

  return { grandTotal, detailLines, chatMessage };
}
