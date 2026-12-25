/**
 * Pure-TypeScript PF1e ResistanceDRResolver fixing audited defects RE-001, RE-002,
 * RE-008, RE-010, and RE-019.
 *
 * Zero Foundry VTT globals — executes purely in the domain layer so Shift-click or
 * `skipApplyDamageDialogs` can never bypass DR, ER, Immunity, Vulnerability, or Hardness.
 *
 * Enforced PF1e RAW invariants (original_book_verified: false):
 * - Exact DR/X and Y conjunction vs DR/X or Y disjunction vs DR/— (`RE-008`).
 * - Exact PF1e weapon enhancement DR bypass (+1 magic, +3 coldIron/alchemicalSilver,
 *   +4 adamantine, +5 alignment good/evil/lawful/chaotic, +6 epic).
 * - Natural-attack magic/alignment DR bypass fix from attacker's own DR traits (`RE-008`).
 * - Hardness applies to ALL damage types including untyped (`RE-019`); ignored ONLY by
 *   actual Adamantine material (never +4 enhancement) when hardness < 20 (CRB p. 173).
 * - Non-stacking DR (max applies unless explicitly flagged `stackExplicit`), with finite
 *   `Stoneskin` absorption pool depletion (CRB p. 562; Trap_120).
 * - Energy Immunity, non-stacking Energy Resistance (+ finite Protection from Energy pool),
 *   and +50% Energy Vulnerability applied directly to final HP damage (`RE-001`, `RE-002`).
 * - Physical + Precision damage combined BEFORE DR and Incorporeal halving (CRB p. 562;
 *   formal/PF1e/CombatRules.lean `physicalDamageAfterDR`).
 * - Incorporeal 50% halving (non-magical physical = 0; force / ghostTouch = 100%;
 *   crit & precision immune unless ghostTouch).
 * - Precision-only and Critical-only immunities strip only their matching parts (`RE-010`).
 * - Evasion, Improved Evasion, Stalwart, and Mettle save-damage multipliers (`RE-010`).
 */

import type { SaveKey } from "./types";

export const PHYSICAL_DAMAGE_TYPES = new Set<string>([
  "bludgeoning",
  "piercing",
  "slashing",
  "physical",
]);

export const ENERGY_DAMAGE_TYPES = new Set<string>([
  "fire",
  "cold",
  "electricity",
  "acid",
  "sonic",
]);

const TRAIT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  b: "bludgeoning",
  bludgeoning: "bludgeoning",
  p: "piercing",
  piercing: "piercing",
  s: "slashing",
  slashing: "slashing",
  magic: "magic",
  coldiron: "coldIron",
  "cold-iron": "coldIron",
  cold_iron: "coldIron",
  "cold iron": "coldIron",
  silver: "alchemicalSilver",
  alchemicalsilver: "alchemicalSilver",
  "alchemical-silver": "alchemicalSilver",
  alchemical_silver: "alchemicalSilver",
  "alchemical silver": "alchemicalSilver",
  adamantine: "adamantine",
  good: "good",
  evil: "evil",
  lawful: "lawful",
  chaotic: "chaotic",
  epic: "epic",
  ghosttouch: "ghostTouch",
  "ghost-touch": "ghostTouch",
  ghost_touch: "ghostTouch",
  "ghost touch": "ghostTouch",
  force: "force",
  fire: "fire",
  cold: "cold",
  electricity: "electricity",
  electric: "electricity",
  acid: "acid",
  sonic: "sonic",
  positive: "positive",
  negative: "negative",
  untyped: "untyped",
  precision: "precision",
});

export function normalizeDamageTrait(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const direct = TRAIT_ALIASES[trimmed];
  if (direct !== undefined) {
    return direct;
  }
  const compact = trimmed.replace(/[\s_-]+/g, "");
  return TRAIT_ALIASES[compact] ?? trimmed;
}

export interface DamageReductionSpec {
  readonly id?: string;
  readonly value: number;
  readonly bypassLogic: "none" | "or" | "and";
  readonly bypassTraits: readonly string[];
  readonly sourceLabel?: string;
  /** Finite absorption pool remaining (e.g., Stoneskin 10*CL cap 150). Omit/null for unlimited. */
  readonly poolRemaining?: number | null;
  /** Explicit additive stacking (e.g., Increased Damage Reduction rage power). Default false. */
  readonly stackExplicit?: boolean;
}

export interface EnergyResistanceSpec {
  readonly id?: string;
  readonly energyType: string;
  readonly value: number;
  readonly sourceLabel?: string;
  /** Finite absorption pool remaining (e.g., Protection from Energy 12*CL cap 120). */
  readonly poolRemaining?: number | null;
}

export interface SaveDefenseFeatures {
  readonly evasion?: boolean;
  readonly improvedEvasion?: boolean;
  readonly stalwart?: boolean;
  readonly mettle?: boolean;
  readonly improvedMettle?: boolean;
  /** Evasion requires light/no armor; Stalwart requires light/medium/no armor. */
  readonly armorCategory?: "none" | "light" | "medium" | "heavy";
  /** CRB p. 69 / APG p. 40: Helpless creatures do not gain the benefit of Evasion, Improved Evasion, Stalwart, or Mettle. */
  readonly helpless?: boolean;
}

export interface TargetDefenseProfile {
  readonly dr?: readonly DamageReductionSpec[];
  readonly hardness?: number;
  readonly isObject?: boolean;
  readonly energyResistance?: readonly EnergyResistanceSpec[];
  readonly energyImmunity?: readonly string[];
  readonly energyVulnerability?: readonly string[];
  readonly incorporeal?: boolean;
  readonly immunePrecision?: boolean;
  readonly immuneCritical?: boolean;
  readonly saveFeatures?: SaveDefenseFeatures;
  /** True when target is an undead creature (negative energy heals instead of damaging; Bestiary p. 316). */
  readonly isUndead?: boolean;
  /** Optional creature type list (e.g., ["undead"]); triggers undead polarity when it includes "undead". */
  readonly creatureTypes?: readonly string[];
  /** PF1e Swarm subtype size (Bestiary p. 315): Fine/Diminutive immune to weapon damage, Tiny halves, all +50% AoE and immune to crit/precision. */
  readonly swarmSize?: "fine" | "diminutive" | "tiny" | null;
  /** PF1e Regeneration (Bestiary p. 303): suppressed when taking > 0 post-mitigation damage matching `suppressedBy`. */
  readonly regeneration?: { readonly amount: number; readonly suppressedBy: readonly string[] } | null;
}

export interface DamagePart {
  readonly amount: number;
  /** Damage type: bludgeoning/piercing/slashing/fire/cold/electricity/acid/sonic/force/untyped/positive/negative. */
  readonly damageType: string;
  /** Additional physical types on the same roll (e.g., morningstar bludgeoning + piercing). */
  readonly secondaryDamageTypes?: readonly string[];
  /** Optional descriptor/material traits attached to this part (e.g., `["good"]` for regeneration suppression). */
  readonly traits?: readonly string[];
  readonly isPrecision?: boolean;
  readonly isCritBonus?: boolean;
  /** Optional explicit override for physical DR bucketing (e.g. untyped physical damage). */
  readonly isPhysical?: boolean;
  /** Optional per-part Ghost Touch override (used when Clustered Shots mixes Ghost Touch and non-Ghost Touch hits). */
  readonly partGhostTouch?: boolean;
  /** Optional per-part magical override (used when Clustered Shots mixes magical and mundane hits vs Incorporeal). */
  readonly partMagical?: boolean;
  /** Optional per-part bypass/material/alignment traits (used when Clustered Shots mixes ammo traits). */
  readonly partTraits?: readonly string[];
  /** Overrides object energy/ranged halving when true (e.g., acid/sonic vs objects). */
  readonly fullDamageToObjects?: boolean;
  readonly label?: string;
}

export interface SaveResolutionContext {
  readonly saveType: SaveKey;
  readonly saveEffect: "none" | "half" | "partial" | "negates";
  readonly result: "fail" | "pass";
  /** Partial multiplier on pass when `saveEffect === "partial"` (default 0.5). */
  readonly partialMultiplier?: number;
}

export interface IncomingDamageAttack {
  readonly parts: readonly DamagePart[];
  /** Weapon enhancement bonus (+1..+6) for PF1e DR penetration (does NOT bypass Hardness). */
  readonly enhancementBonus?: number;
  /** Explicit weapon/attack material, alignment, or quality traits (e.g., ["coldIron", "good", "ghostTouch"]). */
  readonly traits?: readonly string[];
  /** True if weapon is physically crafted of Adamantine (required to bypass Hardness < 20). */
  readonly isActualAdamantine?: boolean;
  readonly isNaturalAttack?: boolean;
  /**
   * Attacker's own DR bypass traits (Bestiary UMR: creature with DR/magic makes natural attacks
   * that count as magic; similarly for alignment/epic DR). Fixes RE-008 line 510 string bug.
   */
  readonly attackerDrTraits?: readonly string[];
  readonly isMagical?: boolean;
  readonly isSpellOrSupernatural?: boolean;
  readonly isRanged?: boolean;
  readonly ignoresDR?: boolean;
  readonly ignoresHardness?: boolean;
  /** True when the damage originates from an area-of-effect spell or ability (+50% vs swarms). */
  readonly isAreaEffect?: boolean;
  /** True when the damage originates from a weapon attack (0 vs Fine/Diminutive swarm, half vs Tiny swarm). */
  readonly isWeaponAttack?: boolean;
  readonly save?: SaveResolutionContext;
}

export interface DamagePartResolution {
  readonly label: string;
  readonly damageType: string;
  readonly rawAmount: number;
  readonly afterSave: number;
  readonly afterImmunity: number;
  readonly afterObjectHalving: number;
  readonly afterResistance: number;
  readonly afterVulnerability: number;
  readonly afterIncorporeal: number;
  readonly afterDR: number;
  readonly afterHardness: number;
  readonly finalDamage: number;
  readonly notes: readonly string[];
}

export interface PoolUpdate {
  readonly id: string;
  readonly sourceLabel: string;
  readonly kind: "dr" | "energy-resistance";
  readonly absorbed: number;
  readonly remainingBefore: number;
  readonly remainingAfter: number;
}

export interface DamageResolutionResult {
  readonly totalRawDamage: number;
  readonly finalHpDamage: number;
  readonly saveMultiplier: number;
  readonly saveFeatureTriggered:
    | "none"
    | "evasion"
    | "improved-evasion"
    | "stalwart"
    | "mettle"
    | "improved-mettle";
  readonly effectiveBypassTraits: readonly string[];
  readonly drApplied: number;
  readonly drSourceLabel: string | null;
  readonly drBypassed: boolean;
  readonly hardnessApplied: number;
  readonly hardnessBypassedByAdamantine: boolean;
  readonly energyResistedTotal: number;
  readonly vulnerabilityBonusTotal: number;
  readonly incorporealReducedTotal: number;
  readonly precisionStripped: number;
  readonly criticalStripped: number;
  readonly healedAmount?: number;
  readonly healedUndead?: boolean;
  readonly swarmAdjustedTotal?: number;
  readonly regenerationSuppressed?: boolean;
  readonly regenerationSuppressedBy?: readonly string[];
  readonly partBreakdowns: readonly DamagePartResolution[];
  readonly poolUpdates: readonly PoolUpdate[];
}

/**
 * Computes effective DR bypass traits from explicit traits, weapon enhancement bonus,
 * and natural-attack DR inheritance (CRB p. 562; Bestiary UMR; RE-008 fix).
 */
export function computeEffectiveBypassTraits(attack: IncomingDamageAttack): Set<string> {
  const traits = new Set<string>();

  for (const raw of attack.traits ?? []) {
    traits.add(normalizeDamageTrait(raw));
  }
  if (attack.isActualAdamantine) {
    traits.add("adamantine");
  }

  for (const part of attack.parts) {
    const dt = normalizeDamageTrait(part.damageType);
    if (PHYSICAL_DAMAGE_TYPES.has(dt) || dt === "force") {
      traits.add(dt);
    }
    for (const sec of part.secondaryDamageTypes ?? []) {
      traits.add(normalizeDamageTrait(sec));
    }
  }

  const enh = Math.floor(attack.enhancementBonus ?? 0);
  if (enh >= 1) {
    traits.add("magic");
  }
  if (enh >= 3) {
    traits.add("coldIron");
    traits.add("alchemicalSilver");
  }
  if (enh >= 4) {
    traits.add("adamantine");
  }
  if (enh >= 5) {
    traits.add("good");
    traits.add("evil");
    traits.add("lawful");
    traits.add("chaotic");
  }
  if (enh >= 6) {
    traits.add("epic");
  }

  if (attack.isMagical || attack.isSpellOrSupernatural) {
    traits.add("magic");
  }

  // RE-008 fix: Bestiary UMR natural-attack DR bypass inheritance using plain string traits.
  if (attack.isNaturalAttack && attack.attackerDrTraits) {
    const inheritable = new Set<string>(["magic", "good", "evil", "lawful", "chaotic", "epic"]);
    for (const raw of attack.attackerDrTraits) {
      const norm = normalizeDamageTrait(raw);
      if (inheritable.has(norm)) {
        traits.add(norm);
      }
    }
  }

  return traits;
}

/**
 * Exact DR bypass check enforcing `and` (conjunction) vs `or` (disjunction) vs `none` (DR/—).
 */
export function isDRBypassed(
  dr: DamageReductionSpec,
  effectiveTraits: ReadonlySet<string>,
): boolean {
  if (dr.bypassLogic === "none") {
    return false;
  }
  const normalized = dr.bypassTraits.map(normalizeDamageTrait);
  if (normalized.length === 0) {
    return false;
  }
  if (dr.bypassLogic === "and") {
    return normalized.every((trait) => effectiveTraits.has(trait));
  }
  return normalized.some((trait) => effectiveTraits.has(trait));
}

/**
 * Resolves save-based damage multiplier accounting for Evasion, Improved Evasion,
 * Stalwart, and Mettle (RE-010).
 */
export function resolveSaveDamageMultiplier(
  save: SaveResolutionContext | undefined,
  features: SaveDefenseFeatures = {},
): {
  readonly multiplier: number;
  readonly triggered:
    | "none"
    | "evasion"
    | "improved-evasion"
    | "stalwart"
    | "mettle"
    | "improved-mettle";
} {
  if (!save || save.saveEffect === "none") {
    return { multiplier: 1, triggered: "none" };
  }

  const armor = features.armorCategory ?? "none";
  const isHelpless = Boolean(features.helpless);
  const evasionArmorOk = !isHelpless && (armor === "none" || armor === "light");
  const stalwartArmorOk = !isHelpless && (armor === "none" || armor === "light" || armor === "medium");

  if (save.saveType === "ref" && save.saveEffect === "half" && evasionArmorOk) {
    if (features.improvedEvasion) {
      return save.result === "pass"
        ? { multiplier: 0, triggered: "improved-evasion" }
        : { multiplier: 0.5, triggered: "improved-evasion" };
    }
    if (features.evasion) {
      if (save.result === "pass") {
        return { multiplier: 0, triggered: "evasion" };
      }
      return { multiplier: 1, triggered: "none" };
    }
  }

  if (
    !isHelpless &&
    (save.saveType === "fort" || save.saveType === "will") &&
    (save.saveEffect === "half" || save.saveEffect === "partial")
  ) {
    if (features.improvedMettle) {
      return save.result === "pass"
        ? { multiplier: 0, triggered: "improved-mettle" }
        : { multiplier: 0.5, triggered: "improved-mettle" };
    }
    if (features.mettle && save.result === "pass") {
      return { multiplier: 0, triggered: "mettle" };
    }
    if (features.stalwart && stalwartArmorOk && save.result === "pass") {
      return { multiplier: 0, triggered: "stalwart" };
    }
  }

  if (save.result === "fail") {
    return { multiplier: 1, triggered: "none" };
  }
  if (save.saveEffect === "negates") {
    return { multiplier: 0, triggered: "none" };
  }
  if (save.saveEffect === "partial") {
    return { multiplier: save.partialMultiplier ?? 0.5, triggered: "none" };
  }
  return { multiplier: 0.5, triggered: "none" };
}

function isPhysicalPart(part: DamagePart): boolean {
  if (part.isPhysical === true) {
    return true;
  }
  if (part.isPhysical === false) {
    return false;
  }
  const dt = normalizeDamageTrait(part.damageType);
  if (PHYSICAL_DAMAGE_TYPES.has(dt)) {
    return true;
  }
  return (part.secondaryDamageTypes ?? []).some((s) =>
    PHYSICAL_DAMAGE_TYPES.has(normalizeDamageTrait(s)),
  );
}

function isEnergyPart(part: DamagePart): boolean {
  return ENERGY_DAMAGE_TYPES.has(normalizeDamageTrait(part.damageType));
}

function partHasActualAdamantine(attack: IncomingDamageAttack): boolean {
  if (attack.isActualAdamantine === true) {
    return true;
  }
  if (attack.isActualAdamantine === false) {
    return false;
  }
  return (attack.traits ?? []).some((t) => normalizeDamageTrait(t) === "adamantine");
}

/**
 * Pure domain-layer PF1e damage pipeline resolving Save features, Immunity, Energy Resistance,
 * Energy Vulnerability (+50%), Precision/Crit Immunity, Incorporeal 50%, DR (+ Stoneskin pool),
 * and Hardness (including untyped damage and Adamantine < 20 bypass).
 */
export function resolveDamage(
  attack: IncomingDamageAttack,
  defense: TargetDefenseProfile,
): DamageResolutionResult {
  const effectiveTraits = computeEffectiveBypassTraits(attack);
  const hasGhostTouch = effectiveTraits.has("ghostTouch");
  const attackHasForceTrait = (attack.traits ?? []).some((t) => normalizeDamageTrait(t) === "force");
  const isMagicalAttack =
    effectiveTraits.has("magic") ||
    Boolean(attack.isMagical) ||
    Boolean(attack.isSpellOrSupernatural) ||
    (attack.enhancementBonus ?? 0) >= 1;
  const actualAdamantine = partHasActualAdamantine(attack);

  const immuneEnergy = new Set<string>((defense.energyImmunity ?? []).map(normalizeDamageTrait));
  const vulnerableEnergy = new Set<string>(
    (defense.energyVulnerability ?? []).map(normalizeDamageTrait),
  );

  const saveOutcome = resolveSaveDamageMultiplier(attack.save, defense.saveFeatures);

  // Track finite & constant energy resistance pools across parts of the same attack.
  const erPoolState = (defense.energyResistance ?? []).map((er, idx) => ({
    spec: er,
    id: er.id ?? `er-${idx}-${normalizeDamageTrait(er.energyType)}`,
    energyType: normalizeDamageTrait(er.energyType),
    remaining: er.poolRemaining ?? null,
    absorbed: 0,
  }));
  const erConstantUsedByType = new Map<string, number>();

  const poolUpdates: PoolUpdate[] = [];
  let totalRawDamage = 0;
  let energyResistedTotal = 0;
  let vulnerabilityBonusTotal = 0;
  let incorporealReducedTotal = 0;
  let precisionStripped = 0;
  let criticalStripped = 0;
  let healedAmount = 0;
  let healedUndead = false;
  let swarmAdjustedTotal = 0;
  const swarmSize = defense.swarmSize ?? null;
  const isUndead =
    Boolean(defense.isUndead) ||
    (defense.creatureTypes ?? []).some((t) => t.trim().toLowerCase() === "undead");

  interface WorkingPart {
    readonly part: DamagePart;
    readonly normType: string;
    readonly label: string;
    readonly isPhysicalBucket: boolean;
    readonly rawAmount: number;
    afterSave: number;
    afterImmunity: number;
    afterObjectHalving: number;
    afterResistance: number;
    afterVulnerability: number;
    afterIncorporeal: number;
    afterDR: number;
    afterHardness: number;
    notes: string[];
  }

  const working: WorkingPart[] = [];

  const attackHasPhysicalPart = attack.parts.some((p) => isPhysicalPart(p));
  const attackHasEnergyPart = attack.parts.some((p) => isEnergyPart(p));

  for (let i = 0; i < attack.parts.length; i += 1) {
    const part = attack.parts[i];
    if (!part) continue;
    const rawAmount = Math.max(0, Math.floor(part.amount));
    totalRawDamage += rawAmount;

    const normType = normalizeDamageTrait(part.damageType);
    const label = part.label ?? `${normType}${part.isPrecision ? " (precision)" : ""}`;
    const notes: string[] = [];

    const partHasGhostTouch = typeof part.partGhostTouch === "boolean" ? part.partGhostTouch : hasGhostTouch;
    const partIsMagical = typeof part.partMagical === "boolean" ? part.partMagical : isMagicalAttack;
    const targetPrecisionImmune =
      Boolean(defense.immunePrecision)
      || Boolean(swarmSize)
      || (Boolean(defense.incorporeal) && !partHasGhostTouch);
    const targetCritImmune =
      Boolean(defense.immuneCritical)
      || Boolean(swarmSize)
      || (Boolean(defense.incorporeal) && !partHasGhostTouch);

    // 1. Save multiplier (Evasion / Improved Evasion / Stalwart / Mettle / Half / Negates)
    let current = Math.floor(rawAmount * saveOutcome.multiplier);
    const afterSave = current;
    if (saveOutcome.multiplier !== 1) {
      notes.push(
        `save multiplier x${saveOutcome.multiplier}${saveOutcome.triggered !== "none" ? ` (${saveOutcome.triggered})` : ""}`,
      );
    }

    // 1b. Undead negative-energy healing polarity (Bestiary p. 316)
    if (isUndead && normType === "negative" && current > 0) {
      healedAmount += current;
      healedUndead = true;
      notes.push(`negative energy heals undead (${current})`);
      working.push({
        part,
        normType,
        label,
        isPhysicalBucket: false,
        rawAmount,
        afterSave,
        afterImmunity: 0,
        afterObjectHalving: 0,
        afterResistance: 0,
        afterVulnerability: 0,
        afterIncorporeal: 0,
        afterDR: 0,
        afterHardness: 0,
        notes,
      });
      continue;
    }

    // 2. Precision / Critical hit immunity (strips ONLY matching parts; RE-010 fix)
    if (part.isPrecision && targetPrecisionImmune && current > 0) {
      precisionStripped += current;
      current = 0;
      notes.push(
        defense.immunePrecision
          ? "immune to precision damage"
          : swarmSize
            ? "immune to precision damage (swarm)"
            : "immune to precision damage (incorporeal without ghost touch)",
      );
    }
    if (part.isCritBonus && targetCritImmune && current > 0) {
      criticalStripped += current;
      current = 0;
      notes.push(
        defense.immuneCritical
          ? "immune to critical hits"
          : swarmSize
            ? "immune to critical hits (swarm)"
            : "immune to critical hits (incorporeal without ghost touch)",
      );
    }

    // 3. Damage / Energy Immunity (covers energy, bleed, nonlethal, and explicit physical immunities)
    if (immuneEnergy.has(normType) && current > 0) {
      current = 0;
      notes.push(`immune to ${normType}`);
    }
    const afterImmunity = current;

    // 4. Object halving before Hardness for energy or ranged damage (CRB p. 173)
    if (
      defense.isObject &&
      current > 0 &&
      !part.fullDamageToObjects &&
      (isEnergyPart(part) || Boolean(attack.isRanged))
    ) {
      current = Math.floor(current * 0.5);
      notes.push("object halves energy/ranged damage");
    }
    const afterObjectHalving = current;

    // 5. Energy Resistance (non-stacking highest + finite Protection from Energy pool)
    let afterResistance = current;
    if (isEnergyPart(part) && current > 0) {
      const matchingPools = erPoolState.filter((p) => p.energyType === normType);
      // Finite pools like Protection from Energy absorb before constant Energy Resistance (CRB p. 326).
      for (const pool of matchingPools) {
        if (pool.remaining !== null && pool.remaining > 0 && current > 0) {
          const cap = Math.min(pool.spec.value, pool.remaining);
          const absorb = Math.min(current, cap);
          if (absorb > 0) {
            current -= absorb;
            pool.remaining -= absorb;
            pool.absorbed += absorb;
            energyResistedTotal += absorb;
            notes.push(`absorbed ${absorb} by ${pool.spec.sourceLabel ?? "energy pool"}`);
          }
        }
      }
      // Constant Energy Resistance: non-stacking max across sources, applied ONCE per energy type per attack.
      let maxConstResist = 0;
      let constLabel = "";
      for (const pool of matchingPools) {
        if (pool.remaining === null && pool.spec.value > maxConstResist) {
          maxConstResist = pool.spec.value;
          constLabel = pool.spec.sourceLabel ?? `Resist ${normType} ${pool.spec.value}`;
        }
      }
      const prevConstUsed = erConstantUsedByType.get(normType) ?? 0;
      const remainingConstResist = Math.max(0, maxConstResist - prevConstUsed);
      if (remainingConstResist > 0 && current > 0) {
        const resistApplied = Math.min(current, remainingConstResist);
        current -= resistApplied;
        erConstantUsedByType.set(normType, prevConstUsed + resistApplied);
        energyResistedTotal += resistApplied;
        notes.push(`resisted ${resistApplied} (${constLabel})`);
      }
      afterResistance = current;
    }

    // 6. Energy Vulnerability (+50% applied cleanly before HP loss; fixes RE-001 & RE-002)
    let afterVulnerability = current;
    if (isEnergyPart(part) && !immuneEnergy.has(normType) && vulnerableEnergy.has(normType) && current > 0) {
      const amplified = Math.floor(current * 1.5);
      const bonus = amplified - current;
      vulnerabilityBonusTotal += bonus;
      current = amplified;
      afterVulnerability = current;
      notes.push(`vulnerable to ${normType} (+50%: +${bonus})`);
    }

    // 7. Determine if this part belongs to the physical DR bucket.
    // Per CRB p. 562 & CombatRules.lean, precision damage on a physical weapon attack
    // is subject to DR together with the weapon's base physical damage (but NOT on pure energy rays).
    const isPhysicalBucket =
      part.isPhysical === false
        ? false
        : isPhysicalPart(part)
          || (Boolean(part.isPrecision)
            && !isEnergyPart(part)
            && normType !== "force"
            && (attackHasPhysicalPart || !attackHasEnergyPart));

    // 8. Incorporeal halving / non-magical immunity (Bestiary UMR p. 301)
    let afterIncorporeal = current;
    if (defense.incorporeal && current > 0) {
      const partHasForceTrait =
        part.partTraits !== undefined
          ? part.partTraits.some((t) => normalizeDamageTrait(t) === "force")
          : attackHasForceTrait;
      const partSecondaryHasForce = (part.secondaryDamageTypes ?? []).some(
        (s) => normalizeDamageTrait(s) === "force",
      );
      const ignoresIncorporeal =
        normType === "force" ||
        partHasForceTrait ||
        partSecondaryHasForce ||
        partHasGhostTouch ||
        normType === "positive" ||
        normType === "negative";
      if (!ignoresIncorporeal) {
        const nonMagicalForPart =
          (isPhysicalBucket && !partIsMagical) ||
          part.partMagical === false ||
          (part.partMagical === undefined && attack.isMagical === false && !partIsMagical);
        if (nonMagicalForPart) {
          incorporealReducedTotal += current;
          current = 0;
          notes.push("incorporeal immune to non-magical attack");
        } else {
          const halved = Math.floor(current * 0.5);
          incorporealReducedTotal += current - halved;
          current = halved;
          notes.push("incorporeal halves damage (50%)");
        }
      } else {
        notes.push("full damage vs incorporeal (force/ghost touch/channel)");
      }
      afterIncorporeal = current;
    }

    // 8b. Swarm weapon immunity / halving (Bestiary p. 315; non-AoE weapon or physical parts, never spells)
    if (
      swarmSize &&
      !attack.isAreaEffect &&
      attack.isWeaponAttack !== false &&
      !(attack.isWeaponAttack === undefined && attack.isSpellOrSupernatural) &&
      current > 0
    ) {
      const isSwarmWeaponPart = attack.isWeaponAttack === true
        ? !isEnergyPart(part) && normType !== "force" && normType !== "positive" && normType !== "negative"
        : isPhysicalBucket;
      if (isSwarmWeaponPart) {
        if (swarmSize === "fine" || swarmSize === "diminutive") {
          swarmAdjustedTotal -= current;
          current = 0;
          afterIncorporeal = 0;
          notes.push("swarm immune to weapon damage");
        } else {
          // PF1e Bestiary p. 315: Tiny swarms halve slashing/piercing weapons; bludgeoning deals full damage.
          const hasBludgeoning =
            normType === "bludgeoning"
            || (part.secondaryDamageTypes ?? []).some((s) => normalizeDamageTrait(s) === "bludgeoning");
          if (!hasBludgeoning) {
            const halved = Math.floor(current * 0.5);
            swarmAdjustedTotal += halved - current;
            current = halved;
            afterIncorporeal = halved;
            notes.push("tiny swarm halves weapon damage");
          }
        }
      }
    }

    working.push({
      part,
      normType,
      label,
      isPhysicalBucket,
      rawAmount,
      afterSave,
      afterImmunity,
      afterObjectHalving,
      afterResistance,
      afterVulnerability,
      afterIncorporeal,
      afterDR: afterIncorporeal,
      afterHardness: afterIncorporeal,
      notes,
    });
  }

  // 9. Damage Reduction across the combined physical (+ attached precision) damage pool
  const physicalParts = working.filter((w) => w.isPhysicalBucket && w.afterIncorporeal > 0);
  const totalPhysicalDamage = physicalParts.reduce((acc, w) => acc + w.afterIncorporeal, 0);

  let drApplied = 0;
  let drSourceLabel: string | null = null;
  let drBypassed = false;

  // Per PF1e CRB p. 562, spells, spell-like abilities, and supernatural energy attacks ignore DR unless explicitly opted in (`ignoresDR: false`).
  const spellIgnoresDr = Boolean(attack.isSpellOrSupernatural) && attack.ignoresDR !== false;
  if (totalPhysicalDamage > 0 && !attack.ignoresDR && !spellIgnoresDr && (defense.dr?.length ?? 0) > 0) {
    const allDr = defense.dr ?? [];
    const activeNonBypassed: Array<{
      readonly spec: DamageReductionSpec;
      readonly id: string;
      readonly effectiveCap: number;
    }> = [];

    let anyBypassed = false;
    for (let i = 0; i < allDr.length; i += 1) {
      const spec = allDr[i];
      if (!spec || spec.value <= 0) continue;
      if (isDRBypassed(spec, effectiveTraits)) {
        anyBypassed = true;
        continue;
      }
      const poolRem = spec.poolRemaining ?? null;
      const effectiveCap = poolRem !== null ? Math.min(spec.value, Math.max(0, poolRem)) : spec.value;
      if (effectiveCap > 0) {
        activeNonBypassed.push({
          spec,
          id: spec.id ?? `dr-${i}`,
          effectiveCap,
        });
      }
    }

    if (activeNonBypassed.length === 0) {
      drBypassed = anyBypassed;
    } else {
      // CRB p. 562 / Trap_120: Non-stacking DR takes max, plus any explicitly stacking DR (e.g. Increased DR).
      const explicitAdditive = activeNonBypassed.filter((d) => d.spec.stackExplicit);
      const standardDrs = activeNonBypassed.filter((d) => !d.spec.stackExplicit);

      let chosenBase: (typeof activeNonBypassed)[number] | undefined;
      for (const cand of standardDrs) {
        if (!chosenBase || cand.effectiveCap > chosenBase.effectiveCap) {
          chosenBase = cand;
        }
      }

      const explicitSum = explicitAdditive.reduce((s, d) => s + d.effectiveCap, 0);
      const totalDrCap = (chosenBase?.effectiveCap ?? 0) + explicitSum;
      drApplied = Math.min(totalPhysicalDamage, totalDrCap);

      const labelParts: string[] = [];
      if (chosenBase) {
        labelParts.push(chosenBase.spec.sourceLabel ?? `DR ${chosenBase.spec.value}`);
      }
      for (const ex of explicitAdditive) {
        labelParts.push(ex.spec.sourceLabel ?? `+DR ${ex.spec.value}`);
      }
      drSourceLabel = labelParts.join(" + ") || null;

      // Deplete Stoneskin / finite DR pool if the chosen base DR has a finite pool.
      if (chosenBase && chosenBase.spec.poolRemaining !== undefined && chosenBase.spec.poolRemaining !== null) {
        const absorbedByChosen = Math.min(drApplied, chosenBase.effectiveCap);
        poolUpdates.push({
          id: chosenBase.id,
          sourceLabel: chosenBase.spec.sourceLabel ?? `DR ${chosenBase.spec.value}`,
          kind: "dr",
          absorbed: absorbedByChosen,
          remainingBefore: chosenBase.spec.poolRemaining,
          remainingAfter: Math.max(0, chosenBase.spec.poolRemaining - absorbedByChosen),
        });
      }

      // Deduct DR across physical parts sequentially (weapon base before precision, sum matches totalPhysicalDamage - drApplied).
      let remainingDrToDeduct = drApplied;
      for (const wp of physicalParts) {
        const deduct = Math.min(wp.afterIncorporeal, remainingDrToDeduct);
        wp.afterDR = wp.afterIncorporeal - deduct;
        wp.afterHardness = wp.afterDR;
        remainingDrToDeduct -= deduct;
        if (deduct > 0) {
          wp.notes.push(`reduced ${deduct} by ${drSourceLabel ?? "DR"}`);
        }
      }
    }
  }

  // 10. Hardness (CRB p. 173; RE-019 fix: applies to ALL damage types including untyped!)
  const hardnessValue = Math.max(0, Math.floor(defense.hardness ?? 0));
  const hardnessBypassedByAdamantine =
    hardnessValue > 0 && actualAdamantine && hardnessValue < 20;
  let hardnessApplied = 0;

  if (hardnessValue > 0 && !attack.ignoresHardness && !hardnessBypassedByAdamantine) {
    let remainingHardness = hardnessValue;
    for (const wp of working) {
      if (wp.afterDR <= 0 || remainingHardness <= 0) continue;
      const deduct = Math.min(wp.afterDR, remainingHardness);
      wp.afterHardness = wp.afterDR - deduct;
      remainingHardness -= deduct;
      hardnessApplied += deduct;
      if (deduct > 0) {
        wp.notes.push(`reduced ${deduct} by Hardness ${hardnessValue}`);
      }
    }
  } else if (hardnessBypassedByAdamantine) {
    for (const wp of working) {
      if (wp.afterDR > 0) {
        wp.notes.push(`adamantine bypasses Hardness ${hardnessValue} (< 20)`);
      }
    }
  }

  // 10b. Swarm +50% AoE damage (Bestiary p. 315; applied after ER/DR/Hardness mitigation)
  if (swarmSize && attack.isAreaEffect === true) {
    for (const wp of working) {
      if (wp.afterHardness <= 0) continue;
      const boosted = Math.floor(wp.afterHardness * 1.5);
      swarmAdjustedTotal += boosted - wp.afterHardness;
      wp.afterHardness = boosted;
      wp.notes.push("swarm +50% AoE damage");
    }
  }

  // 10c. Regeneration suppression check (Bestiary p. 303; requires post-mitigation damage > 0)
  let regenerationSuppressed = false;
  const suppressedBySet = new Set<string>();
  const regen = defense.regeneration;
  if (regen && regen.amount > 0 && regen.suppressedBy.length > 0) {
    const regenTriggers = new Set(regen.suppressedBy.map(normalizeDamageTrait).filter(Boolean));
    const materialTraits = new Set(["alchemicalSilver", "coldIron", "adamantine"]);
    const alignmentTraits = new Set(["good", "evil", "lawful", "chaotic"]);
    for (const wp of working) {
      if (wp.afterHardness <= 0) continue;
      if (regenTriggers.has(wp.normType)) {
        regenerationSuppressed = true;
        suppressedBySet.add(wp.normType);
      }
      for (const sec of wp.part.secondaryDamageTypes ?? []) {
        const normSec = normalizeDamageTrait(sec);
        if (regenTriggers.has(normSec)) {
          regenerationSuppressed = true;
          suppressedBySet.add(normSec);
        }
      }
      const partIsEnergy = isEnergyPart(wp.part);
      const rawPartTraits = wp.part.partTraits !== undefined ? wp.part.partTraits : (attack.traits ?? []);
      const skipAlignmentOnWeaponEnergyRider =
        partIsEnergy && !attack.isSpellOrSupernatural && (attackHasPhysicalPart || attack.isWeaponAttack === true);
      for (const rawTrait of rawPartTraits) {
        const trait = normalizeDamageTrait(rawTrait);
        if (!trait || !regenTriggers.has(trait)) continue;
        // Material traits never carry onto energy parts; alignment traits do not carry onto weapon energy riders.
        if (partIsEnergy && materialTraits.has(trait)) continue;
        if (skipAlignmentOnWeaponEnergyRider && alignmentTraits.has(trait)) continue;
        regenerationSuppressed = true;
        suppressedBySet.add(trait);
      }
    }
  }

  for (const pool of erPoolState) {
    if (pool.absorbed > 0 && pool.spec.poolRemaining !== undefined && pool.spec.poolRemaining !== null) {
      poolUpdates.push({
        id: pool.id,
        sourceLabel: pool.spec.sourceLabel ?? `Energy Pool (${pool.energyType})`,
        kind: "energy-resistance",
        absorbed: pool.absorbed,
        remainingBefore: pool.spec.poolRemaining,
        remainingAfter: pool.remaining ?? 0,
      });
    }
  }

  const partBreakdowns: DamagePartResolution[] = working.map((wp) => ({
    label: wp.label,
    damageType: wp.normType,
    rawAmount: wp.rawAmount,
    afterSave: wp.afterSave,
    afterImmunity: wp.afterImmunity,
    afterObjectHalving: wp.afterObjectHalving,
    afterResistance: wp.afterResistance,
    afterVulnerability: wp.afterVulnerability,
    afterIncorporeal: wp.afterIncorporeal,
    afterDR: wp.afterDR,
    afterHardness: wp.afterHardness,
    finalDamage: wp.afterHardness,
    notes: wp.notes,
  }));

  const finalHpDamage = partBreakdowns.reduce((sum, p) => sum + p.finalDamage, 0);

  return {
    totalRawDamage,
    finalHpDamage,
    saveMultiplier: saveOutcome.multiplier,
    saveFeatureTriggered: saveOutcome.triggered,
    effectiveBypassTraits: [...effectiveTraits].sort(),
    drApplied,
    drSourceLabel,
    drBypassed,
    hardnessApplied,
    hardnessBypassedByAdamantine,
    energyResistedTotal,
    vulnerabilityBonusTotal,
    incorporealReducedTotal,
    precisionStripped,
    criticalStripped,
    healedAmount,
    healedUndead,
    swarmAdjustedTotal,
    regenerationSuppressed,
    regenerationSuppressedBy: [...suppressedBySet].sort(),
    partBreakdowns,
    poolUpdates,
  };
}

/**
 * OO facade over the pure PF1e Resistance, DR, Hardness, Immunity, and Vulnerability engine.
 */
export class ResistanceDRResolver {
  static computeEffectiveBypassTraits = computeEffectiveBypassTraits;
  static isDRBypassed = isDRBypassed;
  static resolveSaveDamageMultiplier = resolveSaveDamageMultiplier;
  static resolve = resolveDamage;

  resolve(
    attack: IncomingDamageAttack,
    defense: TargetDefenseProfile,
  ): DamageResolutionResult {
    return resolveDamage(attack, defense);
  }
}
