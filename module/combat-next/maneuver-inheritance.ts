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

export const ALL_TWELVE_COMBAT_MANEUVERS = Object.freeze([
  "bull-rush",
  "dirty-trick",
  "disarm",
  "drag",
  "grapple",
  "overrun",
  "reposition",
  "steal",
  "sunder",
  "trip",
  "feint",
  "aid-another",
] as const);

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
  | "steal"
  | "feint"
  | "aid-another"
  | "hamstring";

const WEAPON_MANEUVERS: ReadonlySet<CombatManeuverKind> = new Set<CombatManeuverKind>([
  "trip",
  "disarm",
  "sunder",
  "hamstring",
]);

export function normalizeManeuverKind(raw: unknown): CombatManeuverKind | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  switch (cleaned) {
    case "aid":
    case "aidanother":
    case "aid-another":
      return "aid-another";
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
    case "feint":
      return "feint";
    case "grapple":
      return "grapple";
    case "hamstring":
      return "hamstring";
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
  /** True when attempting Disarm without a weapon (CRB p. 199: -4 penalty). */
  readonly isUnarmed?: boolean;
  /** Number of free hands for Grapple (CRB p. 199: < 2 free hands incurs -4 penalty). */
  readonly freeHands?: number;
  /**
   * When `true` (used by `resolveCombatManeuver` & `strike-factory`), weapons with explicit
   * maneuver traits (e.g. Mancatcher `grapple`, Hooked Lance `reposition`/`drag`) inherit weapon
   * enhancement & attack feats and Disarm weapons gain their CRB p. 199 `+2` trait bonus.
   * Defaults to `false` to preserve strict Lean 4 `InheritedRules.lean` compatibility.
   */
  readonly allowExplicitWeaponTraitInheritance?: boolean;
}

export interface EvaluateManeuverBonusesResult {
  readonly maneuver: CombatManeuverKind | string;
  readonly isWeaponManeuver: boolean;
  readonly baseCMB: number;
  readonly generalBonusTotal: number;
  readonly weaponBonusApplies: boolean;
  readonly weaponEnhancementApplied: number;
  readonly weaponFeatBonusApplied: number;
  readonly weaponTraitBonusApplied: number;
  readonly situationalPenaltyApplied: number;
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

const DAMAGE_ONLY_WEAPON_FEAT_RE = /^(?:greater-)?weapon-specialization(?:$|[:\-(])|^(?:deadly-aim|piranha-strike|power-attack-damage|vital-strike)(?:$|[:\-(])/;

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
  } else if (!weaponUsed) {
    weaponBonusApplies = false;
    reason = isWeaponManeuver ? "weapon-not-used" : `non-weapon-maneuver:${normalizedManeuver}`;
  } else if (input.weaponHasMatchingProperty === false) {
    weaponBonusApplies = false;
    reason = `missing-matching-maneuver-property:${normalizedManeuver}`;
  } else if (isWeaponManeuver) {
    // Per CRB pp. 199-201 & InheritedRules.lean: trip, disarm, and sunder are weapon-native maneuvers.
    // Any weapon used applies its bonuses unless explicitly opted out via `weaponHasMatchingProperty: false`;
    // unrelated traits in `weaponTraits` (e.g. a trip weapon used to sunder/disarm) never strip bonuses.
    weaponBonusApplies = true;
    reason = hasTraitInList
      ? `weapon-maneuver-with-trait:${normalizedManeuver}`
      : `weapon-maneuver:${normalizedManeuver}`;
  } else if (hasTraitInList && input.allowExplicitWeaponTraitInheritance === true) {
    // CRB / UE weapon special features (e.g., Mancatcher with `grapple`, Hooked Lance / Boarding Pike with `reposition`/`drag`):
    // A weapon with an explicit matching maneuver trait inherits its enhancement & weapon attack feats for that maneuver!
    weaponBonusApplies = true;
    reason = `weapon-trait-maneuver:${normalizedManeuver}`;
  } else {
    weaponBonusApplies = false;
    reason = `non-weapon-maneuver:${normalizedManeuver}`;
  }

  // CRB p. 199: Disarm weapon trait grants +2 untyped bonus on Disarm CMB checks when explicit trait rules are active.
  const weaponTraitBonusApplied =
    weaponBonusApplies && input.allowExplicitWeaponTraitInheritance === true && normalizedManeuver === "disarm" && hasTraitInList
      ? 2
      : 0;
  if (weaponTraitBonusApplied > 0) {
    eligibleWeaponItems.push({ label: "weapon-trait-disarm", value: weaponTraitBonusApplied });
  }

  // CRB p. 199: Unarmed Disarm incurs -4 penalty; Grapple with < 2 free hands incurs -4 penalty.
  let situationalPenaltyApplied = 0;
  if (normalizedManeuver === "disarm" && input.isUnarmed === true && !weaponUsed) {
    situationalPenaltyApplied -= 4;
    generalItems.push({ label: "unarmed-disarm-penalty", value: -4 });
  }
  if (
    normalizedManeuver === "grapple"
    && typeof input.freeHands === "number"
    && Number.isFinite(input.freeHands)
    && input.freeHands < 2
  ) {
    situationalPenaltyApplied -= 4;
    generalItems.push({ label: "grapple-fewer-than-two-free-hands", value: -4 });
  }

  const weaponEnhancementApplied = weaponBonusApplies ? weaponEnh : 0;
  const weaponFeatBonusApplied = weaponBonusApplies ? weaponFeatTotal : 0;
  const weaponBonusApplied = weaponBonusApplies ? eligibleWeaponBonusTotal + weaponTraitBonusApplied : 0;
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
    generalBonusTotal: generalBonusTotal + situationalPenaltyApplied,
    weaponBonusApplies,
    weaponEnhancementApplied,
    weaponFeatBonusApplied,
    weaponTraitBonusApplied,
    situationalPenaltyApplied,
    weaponBonusApplied,
    rejectedWeaponBonus,
    appliedGeneralBonuses: Object.freeze(generalItems),
    appliedWeaponBonuses: Object.freeze(weaponBonusApplies ? eligibleWeaponItems : []),
    rejectedWeaponBonuses: Object.freeze(rejectedWeaponBonuses),
    total: baseCMB + generalBonusTotal + situationalPenaltyApplied + weaponBonusApplied,
    reason,
  });
}

/* -------------------------------------------------------------------------- */
/*  1b. Unified 12-Maneuver Resolver, Feats, AoO & Leg-Count CMD (Wave 6B)    */
/* -------------------------------------------------------------------------- */

export interface ManeuverFeatTemplate {
  readonly maneuver: CombatManeuverKind;
  readonly label: string;
  readonly improvedFeatId: string | null;
  readonly greaterFeatId: string | null;
  readonly eitrGroupFeat: "deft-maneuvers" | "powerful-maneuvers" | "unarmed-combatant" | null;
  readonly defaultProvokesAoo: boolean;
  readonly greaterProvokesTargetAoo: boolean;
  readonly defenseKind: "cmd" | "sense-motive-or-bab" | "ac-10";
}

export const COMBAT_MANEUVER_FEAT_TEMPLATES: Readonly<Record<CombatManeuverKind, ManeuverFeatTemplate>> = Object.freeze({
  "bull-rush": {
    maneuver: "bull-rush",
    label: "Bull Rush",
    improvedFeatId: "feat:improved-bull-rush",
    greaterFeatId: "feat:greater-bull-rush",
    eitrGroupFeat: "powerful-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: true,
    defenseKind: "cmd",
  },
  "dirty-trick": {
    maneuver: "dirty-trick",
    label: "Dirty Trick",
    improvedFeatId: "feat:improved-dirty-trick",
    greaterFeatId: "feat:greater-dirty-trick",
    eitrGroupFeat: "deft-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: false,
    defenseKind: "cmd",
  },
  disarm: {
    maneuver: "disarm",
    label: "Disarm",
    improvedFeatId: "feat:improved-disarm",
    greaterFeatId: "feat:greater-disarm",
    eitrGroupFeat: "deft-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: false,
    defenseKind: "cmd",
  },
  drag: {
    maneuver: "drag",
    label: "Drag",
    improvedFeatId: "feat:improved-drag",
    greaterFeatId: "feat:greater-drag",
    eitrGroupFeat: "powerful-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: true,
    defenseKind: "cmd",
  },
  grapple: {
    maneuver: "grapple",
    label: "Grapple",
    improvedFeatId: "feat:improved-grapple",
    greaterFeatId: "feat:greater-grapple",
    eitrGroupFeat: "unarmed-combatant",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: false,
    defenseKind: "cmd",
  },
  overrun: {
    maneuver: "overrun",
    label: "Overrun",
    improvedFeatId: "feat:improved-overrun",
    greaterFeatId: "feat:greater-overrun",
    eitrGroupFeat: "powerful-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: true,
    defenseKind: "cmd",
  },
  reposition: {
    maneuver: "reposition",
    label: "Reposition",
    improvedFeatId: "feat:improved-reposition",
    greaterFeatId: "feat:greater-reposition",
    eitrGroupFeat: "deft-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: true,
    defenseKind: "cmd",
  },
  steal: {
    maneuver: "steal",
    label: "Steal",
    improvedFeatId: "feat:improved-steal",
    greaterFeatId: "feat:greater-steal",
    eitrGroupFeat: "deft-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: false,
    defenseKind: "cmd",
  },
  sunder: {
    maneuver: "sunder",
    label: "Sunder",
    improvedFeatId: "feat:improved-sunder",
    greaterFeatId: "feat:greater-sunder",
    eitrGroupFeat: "powerful-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: false,
    defenseKind: "cmd",
  },
  trip: {
    maneuver: "trip",
    label: "Trip",
    improvedFeatId: "feat:improved-trip",
    greaterFeatId: "feat:greater-trip",
    eitrGroupFeat: "deft-maneuvers",
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: true,
    defenseKind: "cmd",
  },
  feint: {
    maneuver: "feint",
    label: "Feint",
    improvedFeatId: "feat:improved-feint",
    greaterFeatId: "feat:greater-feint",
    eitrGroupFeat: "deft-maneuvers",
    defaultProvokesAoo: false,
    greaterProvokesTargetAoo: false,
    defenseKind: "sense-motive-or-bab",
  },
  "aid-another": {
    maneuver: "aid-another",
    label: "Aid Another",
    improvedFeatId: null,
    greaterFeatId: null,
    eitrGroupFeat: null,
    defaultProvokesAoo: false,
    greaterProvokesTargetAoo: false,
    defenseKind: "ac-10",
  },
  hamstring: {
    maneuver: "hamstring",
    label: "Hamstring",
    improvedFeatId: null,
    greaterFeatId: null,
    eitrGroupFeat: null,
    defaultProvokesAoo: true,
    greaterProvokesTargetAoo: false,
    defenseKind: "cmd",
  },
});

export interface TripCmdLegBonusResult {
  readonly immuneToTrip: boolean;
  readonly legCount: number;
  readonly cmdBonus: number;
  readonly reason: string;
}

/**
 * CRB p. 199: Quadrupeds and multi-legged creatures gain `+2` CMD vs Trip for every leg beyond two
 * (`+4` for 4 legs, `+8` for 6 legs, etc.). Legless creatures (`legCount === 0` or `isLegless`)
 * cannot be tripped (`immuneToTrip: true`).
 */
export function computeTripCmdLegBonus(
  legCount?: number,
  options: { readonly isQuadruped?: boolean; readonly isLegless?: boolean; readonly isFlyingOrSwimming?: boolean } = {},
): TripCmdLegBonusResult {
  if (options.isLegless || options.isFlyingOrSwimming) {
    return Object.freeze({
      immuneToTrip: true,
      legCount: 0,
      cmdBonus: 0,
      reason: options.isFlyingOrSwimming ? "flying-or-swimming-cannot-be-tripped" : "legless-immune-to-trip",
    });
  }
  const effectiveLegs =
    typeof legCount === "number" && Number.isFinite(legCount)
      ? Math.max(0, Math.floor(legCount))
      : options.isQuadruped
        ? 4
        : 2;
  if (effectiveLegs === 0) {
    return Object.freeze({
      immuneToTrip: true,
      legCount: 0,
      cmdBonus: 0,
      reason: "legless-immune-to-trip",
    });
  }
  const extraLegs = Math.max(0, effectiveLegs - 2);
  const cmdBonus = extraLegs * 2;
  return Object.freeze({
    immuneToTrip: false,
    legCount: effectiveLegs,
    cmdBonus,
    reason: cmdBonus > 0 ? `extra-legs:+${cmdBonus}-cmd-vs-trip` : "bipedal-base-cmd",
  });
}

export interface ResolveCombatManeuverInput {
  readonly maneuver: CombatManeuverKind | string;
  readonly rulesetVariant?: "paizo_1pp" | "eitr_2021";
  readonly bab: number;
  readonly strMod: number;
  readonly dexMod: number;
  /** Size special CMB modifier (`-8` Fine .. `+8` Colossal). */
  readonly sizeMod?: number;
  /** Actor size key (Tiny/Diminutive/Fine automatically use Dex instead of Str per CRB p. 198). */
  readonly actorSize?: string;
  /** Owned feat IDs/names (normalized case-insensitively). */
  readonly ownedFeats?: Iterable<string>;
  readonly weaponUsed?: boolean;
  readonly weaponFinessable?: boolean;
  readonly weaponTraits?: readonly (CombatManeuverKind | string)[];
  readonly weaponEnhancement?: number;
  readonly weaponFeats?: readonly ManeuverBonusItem[];
  readonly isUnarmed?: boolean;
  readonly freeHands?: number;
  readonly generalBonus?: number;
  readonly generalBonuses?: readonly ManeuverBonusItem[];
  /** Damage taken from an AoO provoked by this maneuver (CRB p. 198: penalizes CMB check). */
  readonly aooDamageTaken?: number;
  /** True when performed as a free UMR maneuver (e.g. Grab / Trip-on-hit -> never provokes AoO). */
  readonly isFreeUmrManeuver?: boolean;
  /** Bluff total (used exclusively for `feint`). */
  readonly bluffTotal?: number;
  /** Target BAB (used for `feint` DC = max(10 + BAB + Wis, 10 + Sense Motive)). */
  readonly targetBab?: number;
  /** Target Wis modifier (used for `feint`). */
  readonly targetWisMod?: number;
  /** Target Sense Motive total (used for `feint`). */
  readonly targetSenseMotive?: number;
  /** Target base CMD (for standard CMD maneuvers). */
  readonly targetBaseCmd?: number;
  /** Target leg count / quadruped / legless state (for `trip`). */
  readonly targetLegCount?: number;
  readonly targetIsQuadruped?: boolean;
  readonly targetIsLegless?: boolean;
  readonly targetIsFlyingOrSwimming?: boolean;
}

export interface ResolveCombatManeuverResult {
  readonly maneuver: CombatManeuverKind;
  readonly label: string;
  readonly defenseKind: "cmd" | "sense-motive-or-bab" | "ac-10";
  readonly actionType: "standard" | "move" | "attack-replacement" | "free";
  readonly checkAbility: "str" | "dex" | "cha";
  readonly checkTotal: number;
  readonly targetDc: number | null;
  readonly targetImmune: boolean;
  readonly targetImmuneReason: string | null;
  readonly provokesAoo: boolean;
  readonly aooDamagePenalty: number;
  readonly targetProvokesAooOnSuccess: boolean;
  readonly featCmbBonus: number;
  readonly featCmdBonus: number;
  readonly furysFallApplied: boolean;
  readonly furysFallBlockedByFaq: boolean;
  readonly weaponInheritance: EvaluateManeuverBonusesResult | null;
  readonly aidAnotherBonus: number;
  readonly breakdown: readonly ManeuverBonusItem[];
  readonly original_book_verified: false;
}

const TINY_OR_SMALLER_SIZES = new Set(["fine", "dim", "diminutive", "tiny"]);

function normalizeFeatSlugSet(feats: Iterable<string> | undefined): Set<string> {
  const out = new Set<string>();
  if (!feats) return out;
  for (const raw of feats) {
    const clean = String(raw ?? "")
      .trim()
      .toLowerCase()
      .replace(/^feat:/, "")
      .replace(/^self:feat:/, "")
      .replace(/['’]/g, "")
      .replace(/[\s_]+/g, "-");
    if (clean) out.add(clean);
  }
  return out;
}

/**
 * Unified Pure-TS Resolver for ALL 12 PF1e Combat Maneuvers (+ EitR Hamstring):
 * handles `Feint`, `Aid Another`, `Drag`, AoO provocation & AoO-damage CMB penalty,
 * weapon-trait inheritance, unarmed Disarm `-4`, `<2` free hands Grapple `-4`,
 * Quadruped/extra-leg Trip CMD (`+4`/`+2` per leg > 2, legless immunity),
 * 1PP `Improved`/`Greater` feat templates, `Agile Maneuvers`, Paizo 1PP FAQ `Weapon Finesse`,
 * June 2013 FAQ-safe `Fury's Fall`, and EitR `Deft`/`Powerful`/`Unarmed`/`Agile Combatant`.
 */
export function resolveCombatManeuver(
  input: ResolveCombatManeuverInput,
): ResolveCombatManeuverResult | null {
  const maneuver = normalizeManeuverKind(input.maneuver);
  if (!maneuver) return null;

  const ruleset = input.rulesetVariant ?? "paizo_1pp";
  const template = COMBAT_MANEUVER_FEAT_TEMPLATES[maneuver];
  const featSet = normalizeFeatSlugSet(input.ownedFeats);

  const hasExactImproved = template.improvedFeatId !== null
    && featSet.has(template.improvedFeatId.replace(/^feat:/, ""));
  const hasExactGreater = template.greaterFeatId !== null
    && featSet.has(template.greaterFeatId.replace(/^feat:/, ""));

  const hasEitrGroup = ruleset === "eitr_2021" && template.eitrGroupFeat !== null && featSet.has(template.eitrGroupFeat);
  const hasImproved = hasExactImproved || hasEitrGroup;
  const hasGreater = hasExactGreater;

  // Feint (CRB p. 201): Bluff vs max(10 + BAB + Wis, 10 + Sense Motive), never provokes AoO.
  if (maneuver === "feint") {
    const bluff = Number.isFinite(input.bluffTotal) ? Math.floor(input.bluffTotal!) : 0;
    const generalExtra = (input.generalBonus ?? 0) + sumBonusItems(input.generalBonuses);
    const checkTotal = bluff + generalExtra;
    const hasTargetStats = input.targetBab !== undefined || input.targetSenseMotive !== undefined;
    const babDc = 10 + Math.floor(input.targetBab ?? 0) + Math.floor(input.targetWisMod ?? 0);
    const smDc = 10 + Math.floor(input.targetSenseMotive ?? 0);
    const targetDc = hasTargetStats ? Math.max(babDc, smDc) : null;
    const isMoveAction = hasImproved || (ruleset === "eitr_2021" && featSet.has("deft-maneuvers"));

    return Object.freeze({
      maneuver,
      label: template.label,
      defenseKind: "sense-motive-or-bab",
      actionType: isMoveAction ? "move" : "standard",
      checkAbility: "cha",
      checkTotal,
      targetDc,
      targetImmune: false,
      targetImmuneReason: null,
      provokesAoo: false,
      aooDamagePenalty: 0,
      targetProvokesAooOnSuccess: false,
      // EitR 2021: Deft Maneuvers grants move-action Feint, NEVER +2 CMB to Feint!
      featCmbBonus: 0,
      featCmdBonus: 0,
      furysFallApplied: false,
      furysFallBlockedByFaq: false,
      weaponInheritance: null,
      aidAnotherBonus: 0,
      breakdown: Object.freeze([
        { label: "Bluff", value: bluff },
        ...(generalExtra !== 0 ? [{ label: "Situational / General", value: generalExtra }] : []),
      ]),
      original_book_verified: false,
    });
  }

  // Aid Another (CRB p. 197): melee attack roll vs AC 10, never provokes AoO, grants +2 to ally.
  if (maneuver === "aid-another") {
    const useDex = Boolean(
      input.weaponFinessable && (featSet.has("weapon-finesse") || ruleset === "eitr_2021") && input.dexMod > input.strMod,
    );
    const abilKey = useDex ? "dex" : "str";
    const abilMod = useDex ? input.dexMod : input.strMod;
    const generalExtra = (input.generalBonus ?? 0) + sumBonusItems(input.generalBonuses);
    const enh = input.weaponUsed ? Math.max(0, Math.floor(input.weaponEnhancement ?? 0)) : 0;
    const checkTotal = Math.floor(input.bab) + Math.floor(abilMod) + enh + generalExtra;
    return Object.freeze({
      maneuver,
      label: template.label,
      defenseKind: "ac-10",
      actionType: "standard",
      checkAbility: abilKey,
      checkTotal,
      targetDc: 10,
      targetImmune: false,
      targetImmuneReason: null,
      provokesAoo: false,
      aooDamagePenalty: 0,
      targetProvokesAooOnSuccess: false,
      featCmbBonus: 0,
      featCmdBonus: 0,
      furysFallApplied: false,
      furysFallBlockedByFaq: false,
      weaponInheritance: null,
      aidAnotherBonus: 2,
      breakdown: Object.freeze([
        { label: "BAB", value: Math.floor(input.bab) },
        { label: abilKey.toUpperCase(), value: Math.floor(abilMod) },
        ...(enh > 0 ? [{ label: "Weapon Enhancement", value: enh }] : []),
        ...(generalExtra !== 0 ? [{ label: "General", value: generalExtra }] : []),
      ]),
      original_book_verified: false,
    });
  }

  // Standard 10 CMD-based maneuvers (+ EitR Hamstring)
  const sizeLower = String(input.actorSize ?? "med").trim().toLowerCase();
  const isTinyOrSmaller = TINY_OR_SMALLER_SIZES.has(sizeLower);
  const hasAgileManeuvers = featSet.has("agile-maneuvers") || (ruleset === "eitr_2021" && featSet.has("agile-combatant"));
  // Paizo 1PP FAQ: Weapon Finesse applies Dex to weapon-based maneuvers (Trip/Disarm/Sunder) with finessable weapon!
  const hasWeaponFinesse = featSet.has("weapon-finesse") || ruleset === "eitr_2021";
  const weaponFinesseApplies =
    Boolean(input.weaponUsed)
    && Boolean(input.weaponFinessable)
    && hasWeaponFinesse
    && WEAPON_MANEUVERS.has(maneuver);

  const usesDexAsPrimary =
    isTinyOrSmaller
    || ((hasAgileManeuvers || weaponFinesseApplies) && input.dexMod > input.strMod);
  const checkAbility: "str" | "dex" = usesDexAsPrimary ? "dex" : "str";
  const primaryAbilityMod = usesDexAsPrimary ? Math.floor(input.dexMod) : Math.floor(input.strMod);

  // Fury's Fall (CRB / APG + Paizo June 2013 FAQ): adds Dex to Trip CMB ONLY if Dex is not already the primary CMB ability!
  const ownsFurysFall = maneuver === "trip" && (featSet.has("furys-fall") || featSet.has("fury-s-fall"));
  const furysFallBlockedByFaq = ownsFurysFall && usesDexAsPrimary;
  const furysFallApplied = ownsFurysFall && !usesDexAsPrimary;
  const furysFallBonus = furysFallApplied ? Math.floor(input.dexMod) : 0;

  // Improved (+2 CMB/CMD) and Greater (+2 additional CMB -> +4 total)
  const featCmbBonus = (hasImproved ? 2 : 0) + (hasGreater ? 2 : 0);
  const featCmdBonus = hasImproved ? 2 : 0;

  // AoO provocation & AoO-damage penalty (CRB p. 198)
  const provokesAoo = !input.isFreeUmrManeuver && template.defaultProvokesAoo && !hasImproved;
  const aooDamagePenalty =
    provokesAoo && typeof input.aooDamageTaken === "number" && Number.isFinite(input.aooDamageTaken) && input.aooDamageTaken > 0
      ? -Math.floor(input.aooDamageTaken)
      : 0;
  const targetProvokesAooOnSuccess = hasGreater && template.greaterProvokesTargetAoo;

  const extraGeneralItems: ManeuverBonusItem[] = [
    ...(input.generalBonuses ?? []),
    ...(featCmbBonus !== 0 ? [{ label: `${template.label} Maneuver Feats`, value: featCmbBonus }] : []),
    ...(furysFallBonus !== 0 ? [{ label: "Fury's Fall (Dex)", value: furysFallBonus }] : []),
    ...(aooDamagePenalty !== 0 ? [{ label: "AoO Damage Penalty", value: aooDamagePenalty }] : []),
  ];

  const normalizedWeaponTraits: CombatManeuverKind[] = [];
  for (const t of input.weaponTraits ?? []) {
    const n = normalizeManeuverKind(t);
    if (n) normalizedWeaponTraits.push(n);
  }

  const inheritance = evaluateManeuverBonuses({
    maneuver,
    bab: Math.floor(input.bab),
    abilityMod: primaryAbilityMod,
    sizeMod: Math.floor(input.sizeMod ?? 0),
    generalBonus: input.generalBonus ?? 0,
    generalBonuses: extraGeneralItems,
    weaponUsed: input.weaponUsed,
    weaponTraits: normalizedWeaponTraits,
    weaponEnhancement: input.weaponEnhancement,
    weaponFeats: input.weaponFeats,
    isUnarmed: input.isUnarmed,
    freeHands: input.freeHands,
    allowExplicitWeaponTraitInheritance: true,
  });

  // Target CMD & Trip leg-count immunity/bonuses
  let targetDc: number | null =
    typeof input.targetBaseCmd === "number" && Number.isFinite(input.targetBaseCmd)
      ? Math.floor(input.targetBaseCmd)
      : null;
  let targetImmune = false;
  let targetImmuneReason: string | null = null;
  if (maneuver === "trip") {
    const legEval = computeTripCmdLegBonus(input.targetLegCount, {
      isQuadruped: input.targetIsQuadruped,
      isLegless: input.targetIsLegless,
      isFlyingOrSwimming: input.targetIsFlyingOrSwimming,
    });
    if (legEval.immuneToTrip) {
      targetImmune = true;
      targetImmuneReason = legEval.reason;
    } else if (targetDc !== null) {
      targetDc += legEval.cmdBonus;
    }
  }

  const breakdown: ManeuverBonusItem[] = [
    { label: "BAB", value: Math.floor(input.bab) },
    { label: checkAbility.toUpperCase(), value: primaryAbilityMod },
    ...(Math.floor(input.sizeMod ?? 0) !== 0 ? [{ label: "Size", value: Math.floor(input.sizeMod ?? 0) }] : []),
    ...(input.generalBonus ? [{ label: "General", value: input.generalBonus }] : []),
    ...inheritance.appliedGeneralBonuses,
    ...inheritance.appliedWeaponBonuses,
  ];

  const actionType: "standard" | "move" | "attack-replacement" | "free" = input.isFreeUmrManeuver
    ? "free"
    : WEAPON_MANEUVERS.has(maneuver)
      ? "attack-replacement"
      : "standard";

  return Object.freeze({
    maneuver,
    label: template.label,
    defenseKind: "cmd",
    actionType,
    checkAbility,
    checkTotal: inheritance.total,
    targetDc,
    targetImmune,
    targetImmuneReason,
    provokesAoo,
    aooDamagePenalty,
    targetProvokesAooOnSuccess,
    featCmbBonus,
    featCmdBonus,
    furysFallApplied,
    furysFallBlockedByFaq,
    weaponInheritance: inheritance,
    aidAnotherBonus: 0,
    breakdown: Object.freeze(breakdown),
    original_book_verified: false,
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
  /** Number of simultaneous rays/attacks (CRB/FAQ precision once per volley). */
  readonly numRays?: number;
  /** True when the ranged weapon is a bow (CRB p. 130: Manyshot applies ONLY to bows; defaults to `true` for standard-ranged). */
  readonly isBow?: boolean;
  /** True when simultaneous attacks form a volley (rays/Manyshot); non-volley full attacks apply precision per attack. */
  readonly isVolley?: boolean;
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
  const manyshotAllowed = mode === "standard-ranged" && input.isBow !== false;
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

  const numRays = Math.max(0, Math.floor(Number.isFinite(input.numRays) ? input.numRays! : 1));
  const volleyCapped = mode === "ray" || input.isVolley === true;
  const precisionApplications = numRays >= 1 ? (volleyCapped ? 1 : numRays) : 0;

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
  const safeBaseThreat = Number.isFinite(input.baseThreatMin) ? Math.floor(input.baseThreatMin) : 20;
  const safeBaseMult = Number.isFinite(input.baseMultiplier) ? Math.floor(input.baseMultiplier!) : 2;
  const baseThreatMin = Math.min(20, Math.max(2, safeBaseThreat));
  const baseMultiplier = Math.max(2, safeBaseMult);
  const baseThreatRange = 21 - baseThreatMin;

  const doublers: string[] = [];
  if (input.hasKeen) doublers.push("keen");
  if (input.hasImprovedCritical) doublers.push("improved-critical");
  if (input.hasKeenEdge) doublers.push("keen-edge");

  const threatRangeMultiplier: 1 | 2 = doublers.length > 0 ? 2 : 1;
  const shadowedSources = doublers.length > 1 ? doublers.slice(1) : [];

  const flatExpand = Number.isFinite(input.flatThreatExpand) ? Math.max(0, Math.floor(input.flatThreatExpand!)) : 0;
  const effectiveThreatRange = Math.min(19, baseThreatRange * threatRangeMultiplier + flatExpand);
  const effectiveThreatMin = Math.max(2, 21 - effectiveThreatRange);

  let maxMultBonus = 0;
  if (input.multiplierBonuses) {
    for (let i = 0; i < input.multiplierBonuses.length; i += 1) {
      const rawB = input.multiplierBonuses[i]!;
      if (!Number.isFinite(rawB)) continue;
      const b = Math.floor(rawB);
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
