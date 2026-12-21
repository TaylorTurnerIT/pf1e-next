/**
 * Pure-TypeScript PF1e Combat Maneuver Weapon-Bonus Inheritance, Ray Spell
 * Inheritance, Unarmed Strike Dual-Typing, Critical Range Non-Stacking, and
 * Teamwork Flanking Rules.
 *
 * Ported directly from Track B Lean 4 proofs (`formal/PF1e/InheritedRules.lean`,
 * `formal/PF1e/CombatRules.lean`, and `formal/PF1e/Tier2Systems.lean`).
 * Zero Foundry VTT globals.
 *
 * Provenance: original_book_verified: false.
 */

/* -------------------------------------------------------------------------- */
/*  1. Combat Maneuver Weapon-Bonus Inheritance (InheritedRules.lean)         */
/* -------------------------------------------------------------------------- */

export type CombatManeuverKind =
  | "trip"
  | "disarm"
  | "sunder"
  | "grapple"
  | "bull-rush"
  | "overrun"
  | "dirty-trick"
  | "drag"
  | "reposition"
  | "steal";

const WEAPON_MANEUVERS: ReadonlySet<CombatManeuverKind> = new Set<CombatManeuverKind>([
  "trip",
  "disarm",
  "sunder",
]);

function normalizeManeuverKind(raw: unknown): CombatManeuverKind | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  switch (cleaned) {
    case "bullrush":
    case "bull-rush":
      return "bull-rush";
    case "dirtytrick":
    case "dirty-trick":
      return "dirty-trick";
    case "disarm":
      return "disarm";
    case "drag":
      return "drag";
    case "grapple":
      return "grapple";
    case "overrun":
      return "overrun";
    case "reposition":
      return "reposition";
    case "steal":
      return "steal";
    case "sunder":
      return "sunder";
    case "trip":
      return "trip";
    default:
      return null;
  }
}

export interface ManeuverBonusItem {
  readonly label: string;
  readonly value: number;
}

export interface EvaluateManeuverBonusesInput {
  readonly maneuver: CombatManeuverKind;
  readonly bab: number;
  readonly abilityMod?: number;
  readonly sizeMod?: number;
  /** Flat sum of general attack bonuses (e.g. Haste, Inspire Courage, flanking, Prayer). */
  readonly generalBonus?: number;
  /** Itemized general attack bonuses that apply to ALL combat maneuvers. */
  readonly generalBonuses?: readonly ManeuverBonusItem[];
  /** Whether the actor is actually performing the maneuver with the weapon. */
  readonly weaponUsed?: boolean;
  /** Maneuver traits/properties present on the weapon (e.g. `["trip"]`, `["disarm"]`). */
  readonly weaponTraits?: readonly CombatManeuverKind[];
  /**
   * Optional explicit flag indicating whether the weapon has a matching maneuver property/trait.
   * When `false`, weapon bonuses are rejected even for weapon-native maneuvers.
   */
  readonly weaponHasMatchingProperty?: boolean;
  /** Enhancement bonus on the weapon (e.g. +1..+5). */
  readonly weaponEnhancement?: number;
  /** Weapon-specific attack/CMB feat or class bonuses (Weapon Focus, Weapon Training). Damage-only feats (Weapon Specialization) are rejected. */
  readonly weaponFeats?: readonly ManeuverBonusItem[];
}

export interface EvaluateManeuverBonusesResult {
  readonly maneuver: CombatManeuverKind | string;
  readonly isWeaponManeuver: boolean;
  readonly baseCMB: number;
  readonly generalBonusTotal: number;
  readonly weaponBonusApplies: boolean;
  readonly weaponEnhancementApplied: number;
  readonly weaponFeatBonusApplied: number;
  readonly weaponBonusApplied: number;
  readonly rejectedWeaponBonus: number;
  readonly appliedGeneralBonuses: readonly ManeuverBonusItem[];
  readonly appliedWeaponBonuses: readonly ManeuverBonusItem[];
  readonly rejectedWeaponBonuses: readonly ManeuverBonusItem[];
  readonly total: number;
  readonly reason: string;
}

function sumBonusItems(items: readonly ManeuverBonusItem[] | undefined): number {
  if (!items || items.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < items.length; i += 1) {
    total += items[i]!.value;
  }
  return total;
}

const DAMAGE_ONLY_WEAPON_FEAT_RE = /^(?:greater-)?weapon-specialization(?:$|[:\-(])/;

function isDamageOnlyWeaponFeat(label: string): boolean {
  const normalized = label
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/^feat:/, "");
  return DAMAGE_ONLY_WEAPON_FEAT_RE.test(normalized);
}

/**
 * Evaluate effective CMB with strict PF1e maneuver bonus inheritance:
 * - General attack bonuses (BAB, Haste, Inspire Courage, flanking, Prayer, size, etc.)
 *   ALWAYS apply to ALL combat maneuvers.
 * - Weapon enhancement bonuses and weapon-specific attack feats (*Weapon Focus*, *Weapon Training*)
 *   apply ONLY to weapon maneuvers (`trip`, `disarm`, `sunder`) AND ONLY when actually using that
 *   weapon with a matching maneuver property/trait — NEVER to `grapple`, `bull-rush`, `overrun`,
 *   `dirty-trick`, `drag`, `reposition`, or `steal`.
 * - Damage-only feats (*Weapon Specialization*, *Greater Weapon Specialization*) NEVER apply to
 *   combat maneuver checks (CRB pp. 137, 198) and are always placed in `rejectedWeaponBonuses`.
 */
export function evaluateManeuverBonuses(
  input: EvaluateManeuverBonusesInput,
): EvaluateManeuverBonusesResult {
  const normalizedManeuver = normalizeManeuverKind(input.maneuver);
  const maneuverLabel = normalizedManeuver ?? String(input.maneuver ?? "").trim().toLowerCase();
  const isWeaponManeuver = normalizedManeuver !== null && WEAPON_MANEUVERS.has(normalizedManeuver);
  const baseCMB = input.bab + (input.abilityMod ?? 0) + (input.sizeMod ?? 0);

  const generalItems: ManeuverBonusItem[] = input.generalBonuses ? [...input.generalBonuses] : [];
  const generalBonusTotal = (input.generalBonus ?? 0) + sumBonusItems(generalItems);

  const weaponEnh = input.weaponEnhancement ?? 0;
  const eligibleWeaponFeatItems: ManeuverBonusItem[] = [];
  const damageOnlyWeaponFeatItems: ManeuverBonusItem[] = [];
  for (const item of input.weaponFeats ?? []) {
    if (isDamageOnlyWeaponFeat(item.label)) {
      damageOnlyWeaponFeatItems.push(item);
    } else {
      eligibleWeaponFeatItems.push(item);
    }
  }
  const weaponFeatTotal = sumBonusItems(eligibleWeaponFeatItems);
  const damageOnlyWeaponFeatTotal = sumBonusItems(damageOnlyWeaponFeatItems);
  const eligibleWeaponBonusTotal = weaponEnh + weaponFeatTotal;

  const eligibleWeaponItems: ManeuverBonusItem[] = [];
  if (weaponEnh !== 0) {
    eligibleWeaponItems.push({ label: "weapon-enhancement", value: weaponEnh });
  }
  for (let i = 0; i < eligibleWeaponFeatItems.length; i += 1) {
    eligibleWeaponItems.push(eligibleWeaponFeatItems[i]!);
  }

  const weaponUsed = input.weaponUsed === true;
  const normalizedTraits: CombatManeuverKind[] = [];
  for (const trait of input.weaponTraits ?? []) {
    const norm = normalizeManeuverKind(trait);
    if (norm !== null) normalizedTraits.push(norm);
  }
  const hasTraitInList = normalizedManeuver !== null && normalizedTraits.includes(normalizedManeuver);

  let weaponBonusApplies = false;
  let reason = "weapon-bonus-not-applicable";

  if (normalizedManeuver === null) {
    weaponBonusApplies = false;
    reason = `unknown-maneuver:${maneuverLabel}`;
  } else if (!isWeaponManeuver) {
    weaponBonusApplies = false;
    reason = `non-weapon-maneuver:${normalizedManeuver}`;
  } else if (!weaponUsed) {
    weaponBonusApplies = false;
    reason = "weapon-not-used";
  } else if (input.weaponHasMatchingProperty === false) {
    weaponBonusApplies = false;
    reason = `missing-matching-maneuver-property:${normalizedManeuver}`;
  } else {
    // Per CRB pp. 199-201 & InheritedRules.lean: trip, disarm, and sunder are weapon-native maneuvers.
    // Any weapon used applies its bonuses unless explicitly opted out via `weaponHasMatchingProperty: false`;
    // unrelated traits in `weaponTraits` (e.g. a trip weapon used to sunder/disarm) never strip bonuses.
    weaponBonusApplies = true;
    reason = hasTraitInList
      ? `weapon-maneuver-with-trait:${normalizedManeuver}`
      : `weapon-maneuver:${normalizedManeuver}`;
  }

  const weaponEnhancementApplied = weaponBonusApplies ? weaponEnh : 0;
  const weaponFeatBonusApplied = weaponBonusApplies ? weaponFeatTotal : 0;
  const weaponBonusApplied = weaponBonusApplies ? eligibleWeaponBonusTotal : 0;
  const rejectedWeaponBonus = weaponBonusApplies
    ? damageOnlyWeaponFeatTotal
    : eligibleWeaponBonusTotal + damageOnlyWeaponFeatTotal;
  const rejectedWeaponBonuses: ManeuverBonusItem[] = weaponBonusApplies
    ? damageOnlyWeaponFeatItems
    : [...eligibleWeaponItems, ...damageOnlyWeaponFeatItems];

  return Object.freeze({
    maneuver: maneuverLabel,
    isWeaponManeuver,
    baseCMB,
    generalBonusTotal,
    weaponBonusApplies,
    weaponEnhancementApplied,
    weaponFeatBonusApplied,
    weaponBonusApplied,
    rejectedWeaponBonus,
    appliedGeneralBonuses: Object.freeze(generalItems),
    appliedWeaponBonuses: Object.freeze(weaponBonusApplies ? eligibleWeaponItems : []),
    rejectedWeaponBonuses: Object.freeze(rejectedWeaponBonuses),
    total: baseCMB + generalBonusTotal + weaponBonusApplied,
    reason,
  });
}

/* -------------------------------------------------------------------------- */
/*  2. Ray / Weapon-Like Spell Attack Inheritance (InheritedRules.lean)       */
/* -------------------------------------------------------------------------- */

export type RangedAttackMode = "ray" | "firearm" | "standard-ranged";

export type RayModifierKind =
  | "point-blank-shot"
  | "precise-shot"
  | "weapon-focus-ray"
  | "improved-critical-ray"
  | "inspire-courage"
  | "bless"
  | "rapid-shot"
  | "manyshot"
  | "deadly-aim"
  | "power-attack";

export interface RayModifierInput {
  readonly kind: RayModifierKind;
  readonly attackBonus?: number;
  readonly damageBonus?: number;
}

export interface EvaluateRaySpellAttackInput {
  /** Defaults to `"ray"` (weapon-like spell touch attack). */
  readonly mode?: RangedAttackMode;
  readonly baseAttack?: number;
  readonly modifiers?: readonly RayModifierInput[];
  /** Number of simultaneous rays in a volley spell (CRB/FAQ precision once per volley). */
  readonly numRays?: number;
}

export interface EvaluateRaySpellAttackResult {
  readonly mode: RangedAttackMode;
  readonly isTouchAttack: boolean;
  readonly deadlyAimAllowed: boolean;
  readonly rapidShotAllowed: boolean;
  readonly manyshotAllowed: boolean;
  readonly powerAttackAllowed: boolean;
  readonly acceptedModifiers: readonly RayModifierKind[];
  readonly rejectedModifiers: readonly RayModifierKind[];
  readonly totalAttackBonus: number;
  readonly totalDamageBonus: number;
  readonly precisionApplications: number;
}

const RAY_ACCEPTED_MODIFIERS: ReadonlySet<RayModifierKind> = new Set<RayModifierKind>([
  "point-blank-shot",
  "precise-shot",
  "weapon-focus-ray",
  "improved-critical-ray",
  "inspire-courage",
  "bless",
]);

const RAY_REJECTED_MODIFIERS: ReadonlySet<RayModifierKind> = new Set<RayModifierKind>([
  "rapid-shot",
  "manyshot",
  "deadly-aim",
  "power-attack",
]);

/**
 * Evaluate which ranged/combat modifiers apply to ray/weapon-like spells (and contrast
 * touch-attack Deadly Aim exclusion for rays vs firearms per `InheritedRules.lean`).
 */
export function evaluateRaySpellAttackInheritance(
  input: EvaluateRaySpellAttackInput = {},
): EvaluateRaySpellAttackResult {
  const mode: RangedAttackMode = input.mode ?? "ray";
  const isTouchAttack = mode === "ray" || mode === "firearm";
  const deadlyAimAllowed = mode !== "ray";
  const rapidShotAllowed = mode !== "ray";
  const manyshotAllowed = mode === "standard-ranged";
  const powerAttackAllowed = false;

  const acceptedModifiers: RayModifierKind[] = [];
  const rejectedModifiers: RayModifierKind[] = [];
  let totalAttackBonus = input.baseAttack ?? 0;
  let totalDamageBonus = 0;

  const mods = input.modifiers ?? [];
  for (let i = 0; i < mods.length; i += 1) {
    const mod = mods[i]!;
    let allowed = false;
    if (mode === "ray") {
      allowed = RAY_ACCEPTED_MODIFIERS.has(mod.kind) && !RAY_REJECTED_MODIFIERS.has(mod.kind);
    } else if (mod.kind === "weapon-focus-ray" || mod.kind === "improved-critical-ray") {
      allowed = false;
    } else if (mod.kind === "deadly-aim") {
      allowed = deadlyAimAllowed;
    } else if (mod.kind === "rapid-shot") {
      allowed = rapidShotAllowed;
    } else if (mod.kind === "manyshot") {
      allowed = manyshotAllowed;
    } else if (mod.kind === "power-attack") {
      allowed = powerAttackAllowed;
    } else {
      allowed = true;
    }

    if (allowed) {
      acceptedModifiers.push(mod.kind);
      totalAttackBonus += mod.attackBonus ?? 0;
      totalDamageBonus += mod.damageBonus ?? 0;
    } else {
      rejectedModifiers.push(mod.kind);
    }
  }

  const numRays = input.numRays ?? 1;
  const precisionApplications = numRays >= 1 ? 1 : 0;

  return Object.freeze({
    mode,
    isTouchAttack,
    deadlyAimAllowed,
    rapidShotAllowed,
    manyshotAllowed,
    powerAttackAllowed,
    acceptedModifiers: Object.freeze(acceptedModifiers),
    rejectedModifiers: Object.freeze(rejectedModifiers),
    totalAttackBonus,
    totalDamageBonus,
    precisionApplications,
  });
}

/* -------------------------------------------------------------------------- */
/*  3. Unarmed Strike Dual-Typing (InheritedRules.lean)                       */
/* -------------------------------------------------------------------------- */

export interface EvaluateUnarmedStrikeEnhancementInput {
  readonly isMonk: boolean;
  readonly magicWeaponEnhancement?: number;
  readonly magicFangEnhancement?: number;
  /** True if caller attempted to add unarmed strike as a secondary natural attack. */
  readonly attemptedSecondaryNatural?: boolean;
}

export interface EvaluateUnarmedStrikeEnhancementResult {
  readonly isMonk: boolean;
  readonly acceptsMagicWeapon: boolean;
  readonly acceptsMagicFang: boolean;
  readonly stacksAsSecondaryNatural: false;
  readonly appliedMagicWeapon: number;
  readonly appliedMagicFang: number;
  readonly effectiveEnhancement: number;
  readonly shadowedEnhancement: number;
  readonly rejectedSources: readonly string[];
}

/**
 * Strict CRB pp. 57, 308-309 unarmed strike spell compatibility:
 * - Monk unarmed strikes accept BOTH *Magic Weapon* and *Magic Fang* (highest wins, never stack).
 * - Non-Monk unarmed strikes accept *Magic Fang* (and reject *Magic Weapon* under strict CRB).
 * - Unarmed strikes NEVER stack as secondary natural attacks on top of a manufactured routine.
 */
export function evaluateUnarmedStrikeEnhancement(
  input: EvaluateUnarmedStrikeEnhancementInput,
): EvaluateUnarmedStrikeEnhancementResult {
  const acceptsMagicWeapon = input.isMonk;
  const acceptsMagicFang = true;
  const rawMagicWeapon = Math.max(0, input.magicWeaponEnhancement ?? 0);
  const rawMagicFang = Math.max(0, input.magicFangEnhancement ?? 0);

  const rejectedSources: string[] = [];
  if (!acceptsMagicWeapon && rawMagicWeapon > 0) {
    rejectedSources.push("magic-weapon");
  }
  if (input.attemptedSecondaryNatural === true) {
    rejectedSources.push("secondary-natural-attack");
  }

  const appliedMagicWeapon = acceptsMagicWeapon ? rawMagicWeapon : 0;
  const appliedMagicFang = acceptsMagicFang ? rawMagicFang : 0;
  const effectiveEnhancement = Math.max(appliedMagicWeapon, appliedMagicFang);
  const shadowedEnhancement = appliedMagicWeapon > 0 && appliedMagicFang > 0
    ? Math.min(appliedMagicWeapon, appliedMagicFang)
    : 0;

  return Object.freeze({
    isMonk: input.isMonk,
    acceptsMagicWeapon,
    acceptsMagicFang,
    stacksAsSecondaryNatural: false as const,
    appliedMagicWeapon,
    appliedMagicFang,
    effectiveEnhancement,
    shadowedEnhancement,
    rejectedSources: Object.freeze(rejectedSources),
  });
}

/* -------------------------------------------------------------------------- */
/*  4. Critical Threat Range & Multiplier Non-Stacking                        */
/* -------------------------------------------------------------------------- */

export interface EvaluateCriticalRangeStackingInput {
  /** Base minimum threat roll on d20 (e.g. `20`, `19`, `18`). */
  readonly baseThreatMin: number;
  /** Base critical multiplier (defaults to `2`). */
  readonly baseMultiplier?: number;
  readonly hasKeen?: boolean;
  readonly hasImprovedCritical?: boolean;
  readonly hasKeenEdge?: boolean;
  /** Optional flat threat expansion applied after doubling (e.g. Swashbuckler/Kensai). */
  readonly flatThreatExpand?: number;
  /** Optional non-stacking bonus multipliers/deltas (highest wins, never double-stacked). */
  readonly multiplierBonuses?: readonly number[];
}

export interface EvaluateCriticalRangeStackingResult {
  readonly baseThreatMin: number;
  readonly effectiveThreatMin: number;
  readonly baseThreatRange: number;
  readonly effectiveThreatRange: number;
  readonly threatRangeMultiplier: 1 | 2;
  readonly baseMultiplier: number;
  readonly effectiveMultiplier: number;
  readonly shadowedSources: readonly string[];
}

/**
 * CRB pp. 127, 469 critical threat expansion non-stacking:
 * *Keen*, *Improved Critical*, and *Keen Edge* NEVER stack (max range multiplier is `2`,
 * never doubled twice to `4`!).
 */
export function evaluateCriticalRangeStacking(
  input: EvaluateCriticalRangeStackingInput,
): EvaluateCriticalRangeStackingResult {
  // CRB p. 184: natural 1 always misses, so minimum threat roll is clamped to [2, 20] (max range 19).
  const baseThreatMin = Math.min(20, Math.max(2, Math.floor(input.baseThreatMin)));
  const baseMultiplier = Math.max(2, Math.floor(input.baseMultiplier ?? 2));
  const baseThreatRange = 21 - baseThreatMin;

  const doublers: string[] = [];
  if (input.hasKeen) doublers.push("keen");
  if (input.hasImprovedCritical) doublers.push("improved-critical");
  if (input.hasKeenEdge) doublers.push("keen-edge");

  const threatRangeMultiplier: 1 | 2 = doublers.length > 0 ? 2 : 1;
  const shadowedSources = doublers.length > 1 ? doublers.slice(1) : [];

  const flatExpand = Math.max(0, Math.floor(input.flatThreatExpand ?? 0));
  const effectiveThreatRange = Math.min(19, baseThreatRange * threatRangeMultiplier + flatExpand);
  const effectiveThreatMin = Math.max(2, 21 - effectiveThreatRange);

  let maxMultBonus = 0;
  if (input.multiplierBonuses) {
    for (let i = 0; i < input.multiplierBonuses.length; i += 1) {
      const b = Math.floor(input.multiplierBonuses[i]!);
      if (b > maxMultBonus) maxMultBonus = b;
    }
  }
  const effectiveMultiplier = baseMultiplier + maxMultBonus;

  return Object.freeze({
    baseThreatMin,
    effectiveThreatMin,
    baseThreatRange,
    effectiveThreatRange,
    threatRangeMultiplier,
    baseMultiplier,
    effectiveMultiplier,
    shadowedSources: Object.freeze(shadowedSources),
  });
}

/* -------------------------------------------------------------------------- */
/*  5. Teamwork Flanking: Outflank & Pack Flanking (Tier2Systems.lean)        */
/* -------------------------------------------------------------------------- */

export interface EvaluateTeamworkFlankingInput {
  readonly standardFlank: boolean;
  readonly adjacentToAlly: boolean;
  readonly bothThreaten: boolean;
  readonly selfHasOutflank: boolean;
  readonly allyHasOutflank: boolean;
  readonly selfHasPackFlanking?: boolean;
  readonly allyHasPackFlanking?: boolean;
  /** Defaults to `true` when omitted; set `false` for non-companion allies. */
  readonly isAnimalCompanionOrBonded?: boolean;
}

export interface EvaluateTeamworkFlankingResult {
  readonly isFlanking: boolean;
  readonly attackBonus: 0 | 2 | 4;
  readonly outflankActive: boolean;
  readonly packFlankingActive: boolean;
  readonly reason: string;
}

/**
 * Port of `Tier2Systems.lean` `teamworkFlankAttackBonus` (ACG pp. 27, 153):
 * - *Outflank* upgrades flanking from `+2` -> `+4` ONLY when BOTH flankers have *Outflank*.
 * - *Pack Flanking* allows flanking while adjacent to an animal companion (or bonded companion)
 *   when BOTH share *Pack Flanking* and BOTH threaten the target.
 */
export function evaluateTeamworkFlanking(
  input: EvaluateTeamworkFlankingInput,
): EvaluateTeamworkFlankingResult {
  const sharedPackFlanking = Boolean(
    input.selfHasPackFlanking === true
    && input.allyHasPackFlanking === true
    && (input.isAnimalCompanionOrBonded ?? true),
  );
  const packFlankingActive =
    !input.standardFlank
    && input.adjacentToAlly
    && input.bothThreaten
    && sharedPackFlanking;

  const isFlanking = input.standardFlank || packFlankingActive;
  const sharedOutflank = input.selfHasOutflank && input.allyHasOutflank;
  const outflankActive = isFlanking && sharedOutflank;
  const attackBonus: 0 | 2 | 4 = isFlanking ? (sharedOutflank ? 4 : 2) : 0;

  let reason = "not-flanking";
  if (isFlanking) {
    if (packFlankingActive && outflankActive) {
      reason = "pack-flanking-and-outflank";
    } else if (packFlankingActive) {
      reason = "pack-flanking";
    } else if (outflankActive) {
      reason = "standard-flank-with-outflank";
    } else {
      reason = "standard-flank";
    }
  } else if (input.selfHasPackFlanking && input.allyHasPackFlanking && input.isAnimalCompanionOrBonded === false) {
    reason = "pack-flanking-requires-animal-companion";
  } else if (input.selfHasPackFlanking && input.allyHasPackFlanking && !input.adjacentToAlly) {
    reason = "pack-flanking-requires-adjacency";
  } else if (input.selfHasPackFlanking && input.allyHasPackFlanking && !input.bothThreaten) {
    reason = "pack-flanking-requires-both-threaten";
  }

  return Object.freeze({
    isFlanking,
    attackBonus,
    outflankActive,
    packFlankingActive,
    reason,
  });
}
