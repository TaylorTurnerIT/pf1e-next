/**
 * PF1e-Next Pure Consumables, Spell-Trigger, Spell-Completion, Alchemy,
 * Metamagic Rod & Weapon Blanch Engine (Wave C3 Part 2).
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 * Mirrors 1:1 with Track B Lean 4 machine-checked theorems:
 * - formal/PF1e/InheritedRules.lean (lines 65-470)
 * - formal/PF1e/CegarHardening.lean (lines 255-295)
 */

export const CONSUMABLE_KINDS = [
  "potion",
  "oil",
  "elixir",
  "extract",
  "scroll",
  "wand",
  "staff",
  "alchemical",
  "metamagic-rod",
] as const;

export type ConsumableKind = (typeof CONSUMABLE_KINDS)[number];

export type SpellItemKind = "scroll" | "wand" | "staff";
export type MetamagicRodTier = "lesser" | "normal" | "greater";
export type WeaponBlanchMaterial = "alchemicalSilver" | "coldIron" | "adamantine" | "ghostSalt";
export type TargetRangeKind = "personal" | "touch" | "close" | "medium" | "long" | "unlimited" | "other";

export const METAMAGIC_ROD_MAX_SPELL_LEVEL: Readonly<Record<MetamagicRodTier, number>> = Object.freeze({
  lesser: 3,
  normal: 6,
  greater: 9,
});

export const METAMAGIC_ROD_DAILY_USES = 3;
export const POTION_MAX_SPELL_LEVEL = 3;
export const WAND_MAX_SPELL_LEVEL = 4;

export const WEAPON_BLANCH_PRICE_GP: Readonly<Record<WeaponBlanchMaterial, number>> = Object.freeze({
  alchemicalSilver: 5,
  coldIron: 20,
  adamantine: 100,
  ghostSalt: 200,
});

/* -------------------------------------------------------------------------- */
/*  Fail-Closed Normalizers                                                   */
/* -------------------------------------------------------------------------- */

function compactToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeConsumableKind(raw: unknown): ConsumableKind | null {
  const token = compactToken(raw);
  switch (token) {
    case "potion":
      return "potion";
    case "oil":
      return "oil";
    case "elixir":
      return "elixir";
    case "extract":
    case "alchemistextract":
      return "extract";
    case "scroll":
      return "scroll";
    case "wand":
      return "wand";
    case "staff":
      return "staff";
    case "alchemical":
    case "alchemicalitem":
      return "alchemical";
    case "metamagicrod":
    case "rod":
      return "metamagic-rod";
    default:
      return null;
  }
}

export function normalizeSpellItemKind(raw: unknown): SpellItemKind | null {
  const token = compactToken(raw);
  switch (token) {
    case "scroll":
      return "scroll";
    case "wand":
      return "wand";
    case "staff":
      return "staff";
    default:
      return null;
  }
}

export function normalizeMetamagicRodTier(raw: unknown): MetamagicRodTier | null {
  const token = compactToken(raw);
  switch (token) {
    case "lesser":
      return "lesser";
    case "normal":
    case "standard":
    case "regular":
      return "normal";
    case "greater":
      return "greater";
    default:
      return null;
  }
}

export function normalizeWeaponBlanchMaterial(raw: unknown): WeaponBlanchMaterial | null {
  const token = compactToken(raw);
  switch (token) {
    case "silver":
    case "alchemicalsilver":
      return "alchemicalSilver";
    case "coldiron":
      return "coldIron";
    case "adamantine":
      return "adamantine";
    case "ghostsalt":
      return "ghostSalt";
    default:
      return null;
  }
}

export function normalizeTargetRange(raw: unknown): TargetRangeKind | null {
  const token = compactToken(raw);
  switch (token) {
    case "personal":
    case "self":
      return "personal";
    case "touch":
      return "touch";
    case "close":
      return "close";
    case "medium":
      return "medium";
    case "long":
      return "long";
    case "unlimited":
      return "unlimited";
    case "other":
      return "other";
    default:
      return null;
  }
}

function isNonNegativeInt(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

function isPositiveInt(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1;
}

/* -------------------------------------------------------------------------- */
/*  Canonical Pricing Helpers (CRB pp. 490, 496, 549-550)                     */
/* -------------------------------------------------------------------------- */

function spellLevelPriceFactor(spellLevel: number): number {
  return spellLevel === 0 ? 0.5 : spellLevel;
}

/**
 * Potion market price (CRB p. 549): `50 * max(0.5, spellLevel) * cl` gp (0-level = `25 * cl`).
 * Returns `null` if spellLevel or cl is invalid or exceeds the 3rd-level potion cap.
 */
export function computePotionPriceGp(spellLevel: number, cl: number): number | null {
  if (!isNonNegativeInt(spellLevel) || spellLevel > POTION_MAX_SPELL_LEVEL || !isPositiveInt(cl)) {
    return null;
  }
  return 50 * spellLevelPriceFactor(spellLevel) * cl;
}

/**
 * Scroll market price (CRB p. 490): `25 * max(0.5, spellLevel) * cl` gp (0-level = `12.5 * cl`).
 */
export function computeScrollPriceGp(spellLevel: number, cl: number): number | null {
  if (!isNonNegativeInt(spellLevel) || spellLevel > 9 || !isPositiveInt(cl)) {
    return null;
  }
  return 25 * spellLevelPriceFactor(spellLevel) * cl;
}

/**
 * Wand market price (CRB p. 496): `750 * max(0.5, spellLevel) * cl * (charges / 50)` gp.
 * Enforces the 4th-level wand cap (`spellLevel <= 4`) and `charges` in `[0, 50]`.
 */
export function computeWandPriceGp(spellLevel: number, cl: number, charges = 50): number | null {
  if (
    !isNonNegativeInt(spellLevel)
    || spellLevel > WAND_MAX_SPELL_LEVEL
    || !isPositiveInt(cl)
    || !isNonNegativeInt(charges)
    || charges > 50
  ) {
    return null;
  }
  return 750 * spellLevelPriceFactor(spellLevel) * cl * (charges / 50);
}

/* -------------------------------------------------------------------------- */
/*  1. Potions, Elixirs, Alchemist Extracts & Accelerated Drinker             */
/*     (InheritedRules.lean:70-84, 260-268, 417-441, 458-469)                 */
/* -------------------------------------------------------------------------- */

export interface BrewPotionInput {
  readonly spellLevel: number;
  readonly targetRange: string;
  readonly casterHasBrewPotion: boolean;
  readonly spellOnCasterList: boolean;
  readonly casterLevel: number;
  readonly minSpellCl: number;
  readonly isExtract: boolean;
}

export interface BrewPotionResult {
  readonly legal: boolean;
  readonly reasons: readonly string[];
  readonly marketPriceGp: number | null;
  readonly craftCostGp: number | null;
  readonly craftHours: number | null;
}

/**
 * CRB p. 549 Brew Potion legality & exact cost evaluator.
 * - Spell level must be 0..3
 * - Target range cannot be `"personal"` (fail closed on unrecognized range)
 * - Alchemist extracts cannot satisfy Brew Potion spell prerequisites (Paizo FAQ 2013)
 * - Requires `casterHasBrewPotion`, `spellOnCasterList`, and `casterLevel >= minSpellCl`
 */
export function evaluateBrewPotionLegality(input: BrewPotionInput): BrewPotionResult {
  const reasons: string[] = [];
  const normalizedRange = normalizeTargetRange(input.targetRange);

  if (input.casterHasBrewPotion !== true) {
    reasons.push("caster-missing-brew-potion-feat");
  }
  if (input.isExtract === true) {
    reasons.push("alchemist-extract-cannot-brew-potion");
  }
  if (input.spellOnCasterList !== true) {
    reasons.push("spell-not-on-caster-list");
  }
  if (!isNonNegativeInt(input.spellLevel) || input.spellLevel > POTION_MAX_SPELL_LEVEL) {
    reasons.push("spell-level-exceeds-potion-cap");
  }
  if (normalizedRange === null) {
    reasons.push("invalid-target-range");
  } else if (normalizedRange === "personal") {
    reasons.push("personal-range-forbidden-for-potion");
  }
  if (!isPositiveInt(input.minSpellCl)) {
    reasons.push("invalid-min-spell-cl");
  }
  if (!isPositiveInt(input.casterLevel)) {
    reasons.push("invalid-caster-level");
  } else if (isPositiveInt(input.minSpellCl) && input.casterLevel < input.minSpellCl) {
    reasons.push("caster-level-below-minimum-spell-cl");
  }

  if (reasons.length > 0) {
    return {
      legal: false,
      reasons,
      marketPriceGp: null,
      craftCostGp: null,
      craftHours: null,
    };
  }

  const marketPriceGp = computePotionPriceGp(input.spellLevel, input.casterLevel)!;
  const craftCostGp = marketPriceGp / 2;
  // CRB p. 549: 2 hours if base price <= 250 gp, otherwise 1 day (8h crafting) per 1,000 gp.
  const craftHours = marketPriceGp <= 250 ? 2 : Math.ceil(marketPriceGp / 1000) * 8;

  return {
    legal: true,
    reasons: [],
    marketPriceGp,
    craftCostGp,
    craftHours,
  };
}

export interface AlchemicalAllocationInput {
  readonly consumableKind: string;
  readonly remaining2ndLevelExtractSlots: number;
}

export interface AlchemicalAllocationResult {
  readonly legal: boolean;
  readonly normalizedKind: ConsumableKind | null;
  readonly slotsConsumed: number;
  readonly remainingSlotsAfter: number | null;
  readonly reason: string | null;
}

/**
 * *Alchemical Allocation* (APG p. 202, InheritedRules.lean:77-79):
 * Works ONLY on `"potion"` or `"elixir"` with at least 1 remaining 2nd-level extract slot.
 * STRICTLY REJECTS `"extract"` (and every other non-potion/elixir consumable).
 */
export function evaluateAlchemicalAllocation(
  input: AlchemicalAllocationInput,
): AlchemicalAllocationResult {
  const kind = normalizeConsumableKind(input.consumableKind);
  if (kind === null) {
    return {
      legal: false,
      normalizedKind: null,
      slotsConsumed: 0,
      remainingSlotsAfter: null,
      reason: "unrecognized-consumable-kind",
    };
  }
  if (kind === "extract") {
    return {
      legal: false,
      normalizedKind: kind,
      slotsConsumed: 0,
      remainingSlotsAfter: isNonNegativeInt(input.remaining2ndLevelExtractSlots)
        ? input.remaining2ndLevelExtractSlots
        : null,
      reason: "extract-is-not-potion-or-elixir",
    };
  }
  if (kind !== "potion" && kind !== "elixir") {
    return {
      legal: false,
      normalizedKind: kind,
      slotsConsumed: 0,
      remainingSlotsAfter: isNonNegativeInt(input.remaining2ndLevelExtractSlots)
        ? input.remaining2ndLevelExtractSlots
        : null,
      reason: "requires-potion-or-elixir",
    };
  }
  if (!isNonNegativeInt(input.remaining2ndLevelExtractSlots) || input.remaining2ndLevelExtractSlots < 1) {
    return {
      legal: false,
      normalizedKind: kind,
      slotsConsumed: 0,
      remainingSlotsAfter: isNonNegativeInt(input.remaining2ndLevelExtractSlots)
        ? input.remaining2ndLevelExtractSlots
        : null,
      reason: "insufficient-2nd-level-extract-slots",
    };
  }

  return {
    legal: true,
    normalizedKind: kind,
    slotsConsumed: 1,
    remainingSlotsAfter: input.remaining2ndLevelExtractSlots - 1,
    reason: null,
  };
}

/** APG Table 2-1 p. 27 base daily 2nd-level Alchemist extract slots (`InheritedRules.lean:417-423`). */
export function alchemistBase2ndExtractSlots(alchLevel: number): number {
  if (!isNonNegativeInt(alchLevel) || alchLevel < 4) return 0;
  if (alchLevel === 4) return 1;
  if (alchLevel === 5) return 2;
  if (alchLevel <= 7) return 3;
  if (alchLevel <= 11) return 4;
  return 5;
}

/** CRB Table 1-3 bonus 2nd-level slots from Intelligence modifier (`InheritedRules.lean:425-426`). */
export function bonus2ndLevelSlotsFromIntMod(intMod: number): number {
  if (!isNonNegativeInt(intMod) || intMod < 2) return 0;
  return Math.floor((intMod + 2) / 4);
}

/** Total daily 2nd-level extract budget conservation check (`InheritedRules.lean:428-432`). */
export function evaluateAlchemicalAllocationSlotBudget(input: {
  readonly alchLevel: number;
  readonly intMod: number;
  readonly usesClaimed: number;
}): { readonly legal: boolean; readonly total2ndSlots: number } {
  const total2ndSlots = (
    !isNonNegativeInt(input.alchLevel)
    || !isNonNegativeInt(input.intMod)
    || input.alchLevel < 4
    || input.intMod < 1
  )
    ? 0
    : alchemistBase2ndExtractSlots(input.alchLevel) + bonus2ndLevelSlotsFromIntMod(input.intMod);

  const legal = isNonNegativeInt(input.usesClaimed) && input.usesClaimed <= total2ndSlots;
  return { legal, total2ndSlots };
}

/**
 * Only the creator can drink an un-infused Alchemist extract (`InheritedRules.lean:82-83`).
 * Allies require `hasInfusionDiscovery === true`.
 */
export function evaluateExtractSharing(input: {
  readonly isSelf: boolean;
  readonly hasInfusionDiscovery: boolean;
}): { readonly legal: boolean; readonly reason: string | null } {
  const legal = input.isSelf === true || input.hasInfusionDiscovery === true;
  return {
    legal,
    reason: legal ? null : "requires-infusion-discovery-for-ally",
  };
}

export interface AcceleratedDrinkerInput {
  readonly hasTrait: boolean;
  readonly consumableKind: string;
  readonly startsInHand: boolean;
}

export interface AcceleratedDrinkerResult {
  readonly eligible: boolean;
  readonly actionCost: "move" | "standard";
  readonly normalizedKind: ConsumableKind | null;
  readonly reason: string | null;
}

/**
 * *Accelerated Drinker* (Cheliax: Empire of Devils p. 19; Paizo FAQ 2013; `InheritedRules.lean:461-462`):
 * Reduces drinking a potion from `"standard"` to `"move"` ONLY when:
 * - `hasTrait === true`
 * - `consumableKind === "potion"` (NEVER an Alchemist extract, elixir, or oil!)
 * - `startsInHand === true`
 */
export function evaluateAcceleratedDrinker(
  input: AcceleratedDrinkerInput,
): AcceleratedDrinkerResult {
  const kind = normalizeConsumableKind(input.consumableKind);
  if (kind === null) {
    return {
      eligible: false,
      actionCost: "standard",
      normalizedKind: null,
      reason: "unrecognized-consumable-kind",
    };
  }
  if (input.hasTrait !== true) {
    return {
      eligible: false,
      actionCost: "standard",
      normalizedKind: kind,
      reason: "missing-accelerated-drinker-trait",
    };
  }
  if (kind !== "potion") {
    return {
      eligible: false,
      actionCost: "standard",
      normalizedKind: kind,
      reason: kind === "extract" ? "extract-excluded-paizo-faq-2013" : "not-a-true-potion",
    };
  }
  if (input.startsInHand !== true) {
    return {
      eligible: false,
      actionCost: "standard",
      normalizedKind: kind,
      reason: "potion-must-start-in-hand",
    };
  }

  return {
    eligible: true,
    actionCost: "move",
    normalizedKind: kind,
    reason: null,
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Scrolls vs. Wands vs. Staves (InheritedRules.lean:198-226, 340-361,    */
/*     443-456)                                                               */
/* -------------------------------------------------------------------------- */

export interface SpellItemActivationInput {
  readonly kind: string;
  readonly spellLevel: number;
  readonly itemCL: number;
  readonly baseDC: number;
  readonly userCL: number;
  readonly userDC: number;
  readonly onUserSpellList: boolean;
  readonly userHasSpellSlotsUnlocked: boolean;
  readonly userCastingAbilityScore: number;
  readonly chargesRemaining: number;
  readonly chargesCost?: number;
  readonly umdBonus?: number;
}

export interface SpellItemActivationResult {
  readonly legal: boolean;
  readonly normalizedKind: SpellItemKind | null;
  readonly provokesAoO: boolean;
  readonly usableBeforeSpellSlots: boolean;
  readonly effectiveCL: number | null;
  readonly effectiveDC: number | null;
  readonly chargesConsumed: number;
  readonly activationMode: "check-free" | "cl-check" | "umd" | "illegal";
  readonly requiresCasterLevelCheck: boolean;
  readonly casterLevelCheckDC: number | null;
  readonly requiresUMD: boolean;
  readonly umdDC: number | null;
  readonly requiresEmulateAbility: boolean;
  readonly emulateAbilityDC: number | null;
  readonly umdAutoSucceeds: boolean | null;
  readonly reasons: readonly string[];
}

/**
 * Evaluates spell-completion (`scroll`) and spell-trigger (`wand`, `staff`) activation.
 * - Scroll: provokes AoO, not usable before spell slots, fixed item CL/DC, CL check `itemCL + 1`
 *   if on-list + ability met + `userCL < itemCL`, else UMD `20 + itemCL` (+ emulate ability `15 + 10 + SL`
 *   if ability `< 10 + SL`).
 * - Wand: `spellLevel <= 4`, does NOT provoke AoO, usable before spell slots, fixed item CL/DC,
 *   UMD `20` if off-list.
 * - Staff: does NOT provoke AoO, usable before spell slots, `effectiveCL = max(itemCL, userCL)`,
 *   `effectiveDC = max(baseDC, userDC)`, UMD `20` if off-list.
 */
export function evaluateSpellItemActivation(
  input: SpellItemActivationInput,
): SpellItemActivationResult {
  const kind = normalizeSpellItemKind(input.kind);
  const reasons: string[] = [];

  if (kind === null) {
    return {
      legal: false,
      normalizedKind: null,
      provokesAoO: false,
      usableBeforeSpellSlots: false,
      effectiveCL: null,
      effectiveDC: null,
      chargesConsumed: 0,
      activationMode: "illegal",
      requiresCasterLevelCheck: false,
      casterLevelCheckDC: null,
      requiresUMD: false,
      umdDC: null,
      requiresEmulateAbility: false,
      emulateAbilityDC: null,
      umdAutoSucceeds: null,
      reasons: ["unrecognized-spell-item-kind"],
    };
  }

  if (!isNonNegativeInt(input.spellLevel) || input.spellLevel > 9) {
    reasons.push("invalid-spell-level");
  }
  if (!isPositiveInt(input.itemCL)) {
    reasons.push("invalid-item-cl");
  }
  if (!isNonNegativeInt(input.baseDC)) {
    reasons.push("invalid-base-dc");
  }
  if (!isNonNegativeInt(input.userCL)) {
    reasons.push("invalid-user-cl");
  }
  if (!isNonNegativeInt(input.userDC)) {
    reasons.push("invalid-user-dc");
  }
  if (!isNonNegativeInt(input.userCastingAbilityScore)) {
    reasons.push("invalid-user-casting-ability-score");
  }

  const effectiveChargesCost = kind === "staff"
    ? (input.chargesCost ?? 1)
    : 1;
  if (!isPositiveInt(effectiveChargesCost)) {
    reasons.push("invalid-charges-cost");
  }
  if (!isNonNegativeInt(input.chargesRemaining) || input.chargesRemaining < effectiveChargesCost) {
    reasons.push("insufficient-charges");
  }
  if (kind === "wand" && isNonNegativeInt(input.spellLevel) && input.spellLevel > WAND_MAX_SPELL_LEVEL) {
    reasons.push("wand-spell-level-exceeds-4");
  }

  const provokesAoO = kind === "scroll";
  const usableBeforeSpellSlots = kind !== "scroll";

  if (reasons.length > 0) {
    return {
      legal: false,
      normalizedKind: kind,
      provokesAoO,
      usableBeforeSpellSlots,
      effectiveCL: null,
      effectiveDC: null,
      chargesConsumed: 0,
      activationMode: "illegal",
      requiresCasterLevelCheck: false,
      casterLevelCheckDC: null,
      requiresUMD: false,
      umdDC: null,
      requiresEmulateAbility: false,
      emulateAbilityDC: null,
      umdAutoSucceeds: null,
      reasons,
    };
  }

  const minAbilityRequired = 10 + input.spellLevel;
  const hasRequiredAbility = input.userCastingAbilityScore >= minAbilityRequired;
  const umdBonus = typeof input.umdBonus === "number" && Number.isFinite(input.umdBonus)
    ? input.umdBonus
    : null;

  if (kind === "scroll") {
    const effectiveCL = input.itemCL;
    const effectiveDC = input.baseDC;
    const hasScrollCasterLevel = input.userHasSpellSlotsUnlocked === true && input.userCL >= 1;
    if (input.onUserSpellList === true && hasRequiredAbility && hasScrollCasterLevel && input.userCL >= input.itemCL) {
      return {
        legal: true,
        normalizedKind: "scroll",
        provokesAoO: true,
        usableBeforeSpellSlots: false,
        effectiveCL,
        effectiveDC,
        chargesConsumed: 1,
        activationMode: "check-free",
        requiresCasterLevelCheck: false,
        casterLevelCheckDC: null,
        requiresUMD: false,
        umdDC: null,
        requiresEmulateAbility: false,
        emulateAbilityDC: null,
        umdAutoSucceeds: null,
        reasons: [],
      };
    }

    if (input.onUserSpellList === true && hasRequiredAbility && hasScrollCasterLevel && input.userCL < input.itemCL) {
      return {
        legal: true,
        normalizedKind: "scroll",
        provokesAoO: true,
        usableBeforeSpellSlots: false,
        effectiveCL,
        effectiveDC,
        chargesConsumed: 1,
        activationMode: "cl-check",
        requiresCasterLevelCheck: true,
        casterLevelCheckDC: input.itemCL + 1,
        requiresUMD: false,
        umdDC: null,
        requiresEmulateAbility: false,
        emulateAbilityDC: null,
        umdAutoSucceeds: null,
        reasons: [],
      };
    }

    const umdDC = 20 + input.itemCL;
    const requiresEmulateAbility = !hasRequiredAbility;
    const emulateAbilityDC = requiresEmulateAbility ? 15 + minAbilityRequired : null;
    const highestDC = emulateAbilityDC !== null ? Math.max(umdDC, emulateAbilityDC) : umdDC;

    return {
      legal: true,
      normalizedKind: "scroll",
      provokesAoO: true,
      usableBeforeSpellSlots: false,
      effectiveCL,
      effectiveDC,
      chargesConsumed: 1,
      activationMode: "umd",
      requiresCasterLevelCheck: false,
      casterLevelCheckDC: null,
      requiresUMD: true,
      umdDC,
      requiresEmulateAbility,
      emulateAbilityDC,
      umdAutoSucceeds: umdBonus !== null ? (umdBonus + 1 >= highestDC) : null,
      reasons: [],
    };
  }

  // Spell-trigger items: wand (fixed CL/DC) and staff (max of item/user CL and DC)
  const effectiveCL = kind === "staff" ? Math.max(input.itemCL, input.userCL) : input.itemCL;
  const effectiveDC = kind === "staff" ? Math.max(input.baseDC, input.userDC) : input.baseDC;

  if (input.onUserSpellList === true) {
    return {
      legal: true,
      normalizedKind: kind,
      provokesAoO: false,
      usableBeforeSpellSlots: true,
      effectiveCL,
      effectiveDC,
      chargesConsumed: effectiveChargesCost,
      activationMode: "check-free",
      requiresCasterLevelCheck: false,
      casterLevelCheckDC: null,
      requiresUMD: false,
      umdDC: null,
      requiresEmulateAbility: false,
      emulateAbilityDC: null,
      umdAutoSucceeds: null,
      reasons: [],
    };
  }

  const umdDC = 20;
  return {
    legal: true,
    normalizedKind: kind,
    provokesAoO: false,
    usableBeforeSpellSlots: true,
    effectiveCL,
    effectiveDC,
    chargesConsumed: effectiveChargesCost,
    activationMode: "umd",
    requiresCasterLevelCheck: false,
    casterLevelCheckDC: null,
    requiresUMD: true,
    umdDC,
    requiresEmulateAbility: false,
    emulateAbilityDC: null,
    umdAutoSucceeds: umdBonus !== null ? (umdBonus + 1 >= umdDC) : null,
    reasons: [],
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Metamagic Rods (CegarHardening.lean:265-284)                           */
/* -------------------------------------------------------------------------- */

export interface MetamagicRodUseInput {
  readonly tier: string;
  readonly spellLevel: number;
  readonly dailyUsesUsed: number;
  readonly isAlchemistExtract: boolean;
  readonly alreadyAppliedRodThisCast: boolean;
  readonly nonRodAdjustment?: number;
  readonly traitReduction?: number;
  readonly maxCastableSlot?: number;
}

export interface MetamagicRodUseResult {
  readonly legal: boolean;
  readonly normalizedTier: MetamagicRodTier | null;
  readonly maxSpellLevel: number | null;
  readonly slotLevelAdjustment: 0;
  readonly effectiveSlotWithOtherFeats: number | null;
  readonly remainingDailyUsesAfter: number | null;
  readonly reasons: readonly string[];
}

/**
 * Evaluates Metamagic Rod legality (CRB p. 536; `CegarHardening.lean:267-284`):
 * - `lesser <= 3`, `normal <= 6`, `greater <= 9`
 * - Max 3 uses per day (`dailyUsesUsed < 3`)
 * - Rejects Alchemist extracts (not spells)
 * - Rejects applying a second metamagic rod to the same spell
 * - `slotLevelAdjustment === 0` (rod covers ONLY its own metamagic feat and cannot donate reduction)
 */
export function evaluateMetamagicRodUse(
  input: MetamagicRodUseInput,
): MetamagicRodUseResult {
  const tier = normalizeMetamagicRodTier(input.tier);
  const reasons: string[] = [];

  if (tier === null) {
    return {
      legal: false,
      normalizedTier: null,
      maxSpellLevel: null,
      slotLevelAdjustment: 0,
      effectiveSlotWithOtherFeats: null,
      remainingDailyUsesAfter: null,
      reasons: ["unrecognized-metamagic-rod-tier"],
    };
  }

  const maxSpellLevel = METAMAGIC_ROD_MAX_SPELL_LEVEL[tier];

  if (input.isAlchemistExtract === true) {
    reasons.push("alchemist-extract-cannot-use-metamagic-rod");
  }
  if (input.alreadyAppliedRodThisCast === true) {
    reasons.push("cannot-stack-two-metamagic-rods-on-same-spell");
  }
  if (!isNonNegativeInt(input.spellLevel) || input.spellLevel > 9) {
    reasons.push("invalid-spell-level");
  } else if (input.spellLevel > maxSpellLevel) {
    reasons.push(`spell-level-exceeds-${tier}-rod-cap-${maxSpellLevel}`);
  }
  if (!isNonNegativeInt(input.dailyUsesUsed)) {
    reasons.push("invalid-daily-uses-used");
  } else if (input.dailyUsesUsed >= METAMAGIC_ROD_DAILY_USES) {
    reasons.push("metamagic-rod-daily-uses-exhausted");
  }

  // CegarHardening.lean:267-275: rod never reduces non-rod metamagic adjustment; floored at origSlot, capped at <= 9.
  let nonRodAdj = 0;
  let traitRed = 0;
  if (input.nonRodAdjustment !== undefined) {
    if (!isNonNegativeInt(input.nonRodAdjustment)) {
      reasons.push("invalid-non-rod-adjustment");
    } else {
      nonRodAdj = input.nonRodAdjustment;
    }
  }
  if (input.traitReduction !== undefined) {
    if (!isNonNegativeInt(input.traitReduction)) {
      reasons.push("invalid-trait-reduction");
    } else {
      traitRed = input.traitReduction;
    }
  }

  let effectiveSlotWithOtherFeats: number | null = null;
  if (isNonNegativeInt(input.spellLevel)) {
    effectiveSlotWithOtherFeats = input.spellLevel + Math.max(0, nonRodAdj - traitRed);
    let slotCap = 9;
    if (input.maxCastableSlot !== undefined) {
      if (!isNonNegativeInt(input.maxCastableSlot) || input.maxCastableSlot > 9) {
        reasons.push("invalid-max-castable-slot");
      } else {
        slotCap = input.maxCastableSlot;
      }
    }
    if (effectiveSlotWithOtherFeats > slotCap) {
      reasons.push("effective-slot-exceeds-max-castable-slot");
    }
  }

  if (reasons.length > 0) {
    return {
      legal: false,
      normalizedTier: tier,
      maxSpellLevel,
      slotLevelAdjustment: 0,
      effectiveSlotWithOtherFeats,
      remainingDailyUsesAfter: isNonNegativeInt(input.dailyUsesUsed)
        ? Math.max(0, METAMAGIC_ROD_DAILY_USES - input.dailyUsesUsed)
        : null,
      reasons,
    };
  }

  return {
    legal: true,
    normalizedTier: tier,
    maxSpellLevel,
    slotLevelAdjustment: 0,
    effectiveSlotWithOtherFeats,
    remainingDailyUsesAfter: METAMAGIC_ROD_DAILY_USES - input.dailyUsesUsed - 1,
    reasons: [],
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Weapon Blanches (UE p. 103)                                            */
/* -------------------------------------------------------------------------- */

export interface WeaponBlanchInput {
  readonly blanchMaterial: string;
  readonly hitsConsumed: number;
  readonly isAmmo?: boolean;
}

export interface WeaponBlanchResult {
  readonly valid: boolean;
  readonly normalizedMaterial: WeaponBlanchMaterial | null;
  readonly active: boolean;
  readonly expended: boolean;
  readonly maxHits: number;
  readonly remainingHits: number;
  readonly bypassesDR: readonly WeaponBlanchMaterial[];
  readonly grantsIncorporealFullDamage: boolean;
  readonly marketPriceGp: number | null;
  readonly reason: string | null;
}

/**
 * Weapon Blanch evaluator (UE p. 103):
 * Coats 1 weapon for 1 successful hit OR 10 pieces of ammunition.
 * `ghostSalt` allows full damage against incorporeal creatures rather than material DR bypass.
 */
export function evaluateWeaponBlanch(input: WeaponBlanchInput): WeaponBlanchResult {
  const mat = normalizeWeaponBlanchMaterial(input.blanchMaterial);
  if (mat === null) {
    return {
      valid: false,
      normalizedMaterial: null,
      active: false,
      expended: false,
      maxHits: 0,
      remainingHits: 0,
      bypassesDR: [],
      grantsIncorporealFullDamage: false,
      marketPriceGp: null,
      reason: "unrecognized-weapon-blanch-material",
    };
  }
  if (!isNonNegativeInt(input.hitsConsumed)) {
    return {
      valid: false,
      normalizedMaterial: mat,
      active: false,
      expended: false,
      maxHits: input.isAmmo ? 10 : 1,
      remainingHits: 0,
      bypassesDR: [],
      grantsIncorporealFullDamage: false,
      marketPriceGp: WEAPON_BLANCH_PRICE_GP[mat],
      reason: "invalid-hits-consumed",
    };
  }

  const maxHits = input.isAmmo === true ? 10 : 1;
  const remainingHits = Math.max(0, maxHits - input.hitsConsumed);
  const active = remainingHits > 0;

  return {
    valid: true,
    normalizedMaterial: mat,
    active,
    expended: !active,
    maxHits,
    remainingHits,
    bypassesDR: active && mat !== "ghostSalt" ? [mat] : [],
    grantsIncorporealFullDamage: active && mat === "ghostSalt",
    marketPriceGp: WEAPON_BLANCH_PRICE_GP[mat],
    reason: active ? null : "weapon-blanch-expended",
  };
}
