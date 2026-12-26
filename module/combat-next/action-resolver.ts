/**
 * Pure-TypeScript Stage-5 Target-Aware Action Resolver (Phase 1-3).
 *
 * Zero Foundry VTT globals — supports deterministic injectable RNG for 100% reproducible
 * unit and E2E tests.
 *
 * Enforced PF1e RAW combat rules (original_book_verified: false):
 * - Natural 1 auto-miss, Natural 20 auto-hit, comparison vs AC / Touch AC / Flat-Footed AC / CMD.
 * - Concealment (20% / 50%) miss chance with melee `Blind-Fight` single reroll (CRB pp. 118, 185).
 * - Exact `Mirror Image` resolution (random figment vs real target on hit; miss by <= 5 pops a
 *   figment; Natural 1 does not trigger near-miss pop; disabled if target invisible or attacker blind).
 * - Automatic Critical Threat & Confirmation roll respecting Crit Immunity and Fortification
 *   (25% / 50% / 75% / 100% negating both critical bonus and Sneak Attack precision damage).
 * - Manyshot dual-arrow first attack (crit + precision on Arrow 1 only; Arrow 2 weapon + elemental).
 * - `Clustered Shots` (UC p. 91) full-attack physical damage aggregation before applying DR once.
 * - Graceful zero-target fallback for theater-of-the-mind tables.
 * - Strict GM Privacy Mode redaction so player views never leak NPC AC, DR, ER, or Hardness numbers.
 */

import {
  buildSequentialMultiHitPlan,
} from "../ux-next/chat/apply-history";
import {
  resolveBonusLedger,
  type BonusLedgerEntry,
  type BonusResolution,
} from "../engine/bonus-ledger";
import {
  effectiveDenyDex,
  flatFootedDeniesDex,
  type DenyDexCause,
} from "../engine/deny-dex";
import {
  createRollContext,
  evaluatePredicate,
  mergeRollContexts,
} from "../engine/predicate-evaluator";
import {
  computeEffectiveBypassTraits,
  type PoolUpdate,
  type TargetDefenseProfile,
} from "../engine/resistance-dr";
import type {
  ActionTriggerRule,
  PredicateStatement,
  RollContext,
  SaveKey,
  ShadowedModifierDiagnostic,
  SizeKey,
} from "../engine/types";
import {
  evaluateActionTriggers,
  type EvaluatedActionTrigger,
  type TriggerWeaponInfo,
} from "../rules/elements/action-trigger";
import {
  evaluateOpportuneParryAndRiposte,
  type OpportuneParryResult,
} from "./class-actions-engine";
import {
  applyPoolUpdatesToDefense,
  createDefaultRng,
  createSeededRng,
  createSequenceRng,
  formatDamageHeadline,
  resolveClusteredDamagePipeline,
  resolveDamagePipeline,
  rollDiceFormula,
  type ClusteredHitDamageInput,
  type CombatRng,
  type DamageApplicationResult,
  type DamageInstanceSpec,
  type PredicatedDamageModifier,
} from "./damage-pipeline";
import type { StrikeDamagePart } from "./strike-factory";
import { composeAdditiveDamageMultiplier } from "../rules/elements/critical-spec";
import { computeEffectiveTouchAc } from "./target-defense-adapter";
import {
  SWARM_IMMUNE_COMBAT_MANEUVERS,
  evaluateMonsterSpecialAttack,
  evaluateSpecialSensesDetection,
  type MonsterSpecialAttackInput,
  type MonsterSpecialAttackResult,
  type ObserverSensesInput,
  type SpecialSensesDetectionResult,
  type TargetSenseStateInput,
} from "./universal-monster-rules";
import {
  computeTripCmdLegBonus,
  normalizeManeuverKind,
} from "./maneuver-inheritance";
import {
  evaluateConcealmentMissChance,
  type ConcealmentAttackerCounters,
  type ConcealmentSourceSpec,
} from "./spell-defense-mechanics";
import type { ActionResolutionOutcome, WeaponGrip } from "./index";

export { createDefaultRng, createSeededRng, createSequenceRng, type CombatRng };

/* -------------------------------------------------------------------------- */
/*  Action Resolver Input & Output Types                                      */
/* -------------------------------------------------------------------------- */

export type AttackKind = "melee" | "ranged" | "melee-touch" | "ranged-touch" | "maneuver";
export type TargetDefenseKind = "ac" | "touch" | "flat-footed" | "cmd";

export type DetailedHitStatus =
  | "hit"
  | "critical-hit"
  | "miss"
  | "mirror-image-popped"
  | "concealment-miss"
  | "untargeted";

export interface PredicatedAttackModifier extends BonusLedgerEntry {
  readonly predicate?: readonly PredicateStatement[];
}

export interface ActionConditionSpec {
  readonly conditionId: string;
  readonly label?: string;
  readonly duration?: string;
  readonly save?: { readonly type: SaveKey; readonly dc: number };
}

export interface ActionTacticalToggles {
  readonly powerAttack?: boolean;
  readonly deadlyAim?: boolean;
  readonly flanking?: boolean;
  readonly haste?: boolean;
  readonly rapidShot?: boolean;
  readonly manyshot?: boolean;
  readonly clusteredShots?: boolean;
  readonly blindFight?: boolean;
  readonly charge?: boolean;
  readonly highGround?: boolean;
  readonly pointBlankShot?: boolean;
}

export interface DefenderParryReactionInput {
  readonly weapon: {
    readonly isMelee: boolean;
    readonly handedness: "light" | "1h" | "2h" | "natural";
    readonly damageTypes: readonly string[];
    readonly name?: string;
    readonly baseTypes?: readonly string[];
  };
  readonly weaponEquivalenceFeats?: readonly string[];
  readonly panacheRemaining: number;
  readonly aoosRemaining: number;
  readonly attackerSize: SizeKey;
  readonly defenderSize: SizeKey;
  readonly parryAttackBonus: number;
  readonly parryD20Roll?: number;
  /** Optional per-attack deterministic d20 parry rolls for iterative melee full-attacks. */
  readonly parryD20Rolls?: readonly number[];
  readonly targetWithinMeleeReach?: boolean;
  readonly immediateActionAvailable?: boolean;
}

export interface DefenderActionTriggerInput {
  readonly rules: readonly ActionTriggerRule[];
  readonly weapon?: TriggerWeaponInfo;
  readonly resourcePools?: Readonly<Record<string, number>>;
}

export interface AttackSlotSpec {
  readonly label?: string;
  /** Iterative step penalty (e.g. `0`, `-5`, `-10`, `-15`). */
  readonly iterativePenalty?: number;
  /** Optional per-attack extra modifier (e.g. secondary natural attack `-5`). */
  readonly extraModifier?: number;
  readonly isManyshot?: boolean;
  readonly isHaste?: boolean;
  readonly isRapidShot?: boolean;
  /** Optional per-slot heterogeneous overrides (Combined Natural / Mixed / TWF Full Attacks). */
  readonly weaponGrip?: WeaponGrip | "natural-sole" | "natural-secondary";
  readonly damageInstances?: readonly DamageInstanceSpec[];
  readonly critThreatMin?: number;
  readonly critMultiplier?: number;
  readonly critConfirmBonus?: number;
  readonly isNaturalAttack?: boolean;
  readonly drBypassTraits?: readonly string[];
  readonly attackerDrTraits?: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly onHitConditions?: readonly ActionConditionSpec[];
  readonly onCritConditions?: readonly ActionConditionSpec[];
  readonly selfBacklashFormula?: string;
  readonly ignoresArmorAndShieldAC?: boolean;
  readonly cannotHarmConstructsOrUndead?: boolean;
  readonly ignoresDR?: boolean;
  readonly extraDamageMultipliers?: readonly number[];
  /** Optional per-shot ammunition bypass & enhancement overrides (e.g. depleting enhanced/special ammo mid-volley). */
  readonly isActualAdamantine?: boolean;
  readonly traits?: readonly string[];
  readonly enhancementBonus?: number;
  readonly isMagical?: boolean;
  readonly damageBonusDelta?: number;
  readonly manyshotSecondaryIsActualAdamantine?: boolean;
  readonly manyshotSecondaryTraits?: readonly string[];
  readonly manyshotSecondaryEnhancementBonus?: number;
  readonly manyshotSecondaryIsMagical?: boolean;
  readonly manyshotSecondaryDamageBonusDelta?: number;
}

export interface FirearmActionSpec {
  readonly era: "early" | "advanced";
  readonly baseMisfire: number;
  readonly broken?: boolean;
  readonly alchemicalCartridge?: boolean;
  readonly isScatter?: boolean;
  readonly scatterConeFt?: number | null;
  readonly explosionFormula?: string;
}

export interface SplashActionSpec {
  readonly splashDamage: number;
  readonly splashDamageType: string;
  readonly saveDc?: number | null;
  readonly radiusFt: number;
  readonly rangeIncrementsThrown?: number;
}

export interface FirearmMisfireResult {
  readonly misfired: true;
  readonly effectiveMisfire: number;
  readonly becameBroken: boolean;
  readonly exploded: boolean;
  readonly explosionDamage?: number;
  readonly explosionSaveDc?: number;
  readonly explosionRadiusFt?: number;
}

export interface SplashOutcomeResult {
  readonly kind: "hit-splash" | "miss-scatter";
  readonly splashDamage: number;
  readonly splashDamageType: string;
  readonly saveDc: number | null;
  readonly radiusFt: number;
  readonly scatterDirection?: number;
  readonly scatterSquares?: number;
}

export interface TargetCombatProfile {
  readonly tokenId: string;
  readonly name: string;
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly cmd?: number;
  readonly flatFootedCmd?: number;
  readonly isFlatFooted?: boolean;
  readonly hasUncannyDodge?: boolean;
  /** Canonical core-normalized Dex-denial causes (Master Spec v2.5 L1.2). */
  readonly denyDexCauses?: ReadonlySet<DenyDexCause>;
  /** Concealment miss chance percentage (e.g. `20` for Blur/Dim Light, `50` for Total/Displacement). */
  readonly concealmentPercent?: number;
  /** Explicit concealment & miss-chance sources evaluated via `evaluateConcealmentMissChance` (Blink + Displacement = 60%, Entropic Shield, Darkness, Fog). */
  readonly concealmentSources?: readonly ConcealmentSourceSpec[];
  /** Invisible targets grant 50% concealment and disable Mirror Image (CRB p. 314). */
  readonly invisible?: boolean;
  /** Active Mirror Image figment count (`0..8`). */
  readonly mirrorImages?: number;
  /** Fortification percentage (`25`, `50`, `75`, `100`). */
  readonly fortificationPercent?: number;
  /** Target DR, Hardness, Energy Resistance, Immunity, Vulnerability, and Incorporeal defenses. */
  readonly defense?: TargetDefenseProfile;
  /** Optional Ghost Touch armor + shield AC bonus (counts vs incorporeal touch attacks per CRB p. 463). */
  readonly ghostTouchArmorBonus?: number;
  /** Optional armor AC bonus excluded by Brilliant Energy attacks (CRB p. 469). */
  readonly armorAcBonus?: number;
  /** Optional shield AC bonus excluded by Brilliant Energy attacks (CRB p. 469). */
  readonly shieldAcBonus?: number;
  /** Optional creature type tags (e.g., `"undead"`, `"construct"`) for Brilliant Energy immunity. */
  readonly creatureTypes?: readonly string[];
  /** Explicit flag marking target as undead (immune to Brilliant Energy & Lifesense). */
  readonly isUndead?: boolean;
  /** Explicit flag marking target as construct (immune to Brilliant Energy & Lifesense). */
  readonly isConstruct?: boolean;
  /** Explicit flag marking target as dead (ignored by Lifesense). */
  readonly isDead?: boolean;
  /** Optional target leg count / quadruped / legless state for Trip CMD bonuses & immunity (CRB p. 199). */
  readonly legCount?: number;
  readonly isQuadruped?: boolean;
  readonly isLegless?: boolean;
  readonly isFlyingOrSwimming?: boolean;
  /** Optional Feint defense stats (CRB p. 201: DC = max(10 + BAB + Wis, 10 + Sense Motive)). */
  readonly bab?: number;
  readonly wisMod?: number;
  readonly senseMotiveTotal?: number;
  /** Optional target sensory conditions (lighting, smoke/fog, ground contact, LoE) for Special Senses bridge. */
  readonly senseState?: TargetSenseStateInput;
  /** Optional target size rank (`0..8`) & Hit Dice for UMR triggers (Grab, Swallow Whole, Crush, Frightful Presence). */
  readonly sizeRank?: number;
  readonly hitDice?: number;
  readonly rollOptions?: readonly string[];
  readonly rollValues?: Readonly<Record<string, number | string>>;
}

export interface RecordedAttackDice {
  readonly d20: number;
  readonly critConfirmD20?: number | null;
  readonly concealmentRolls?: readonly number[];
  readonly mirrorImageRoll?: number | null;
  readonly fortificationRoll?: number | null;
  readonly damageDice?: readonly number[];
  readonly damageDiceByKey?: Readonly<Record<string, readonly number[]>>;
  readonly manyshotSecondaryDamageDice?: readonly number[];
  readonly manyshotSecondaryDamageDiceByKey?: Readonly<Record<string, readonly number[]>>;
  readonly untargetedCritDamageDice?: readonly number[];
  readonly untargetedCritDamageDiceByKey?: Readonly<Record<string, readonly number[]>>;
  readonly selfBacklashDice?: readonly number[];
}

export interface ActionAttackInput {
  readonly actionName: string;
  readonly attackerName?: string;
  readonly attackerImg?: string;
  readonly attackKind: AttackKind;
  /** Optional normalized combat maneuver key (e.g. `"trip"`, `"bull-rush"`, `"grapple"`, `"feint"`, `"aid-another"`). */
  readonly maneuverType?: string;
  /** Damage taken from an AoO provoked by a combat maneuver (CRB p. 198: penalizes CMB check). */
  readonly aooDamageTaken?: number;
  /** Observer's special senses (Blindsight, Blindsense, Tremorsense, Lifesense, Scent, See in Darkness, Smoke Vision). */
  readonly observerSenses?: ObserverSensesInput | null;
  /** Distance in feet to target for special senses evaluation (defaults to `5` when omitted). */
  readonly targetDistanceFt?: number | null;
  /** Optional target lighting/obscurement overrides for special senses evaluation. */
  readonly targetSenseState?: TargetSenseStateInput | null;
  /** Optional declarative UMR hit/charge triggers evaluated automatically when attacks resolve. */
  readonly umrHooks?: {
    readonly grab?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "grab" }>, "kind">;
    readonly constrict?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "constrict" }>, "kind">;
    readonly rend?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "rend" }>, "kind" | "qualifyingHitsThisTurn" | "sameTarget"> & {
      readonly qualifyingAttackLabels?: readonly string[];
    };
    readonly tripOnHit?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "trip-on-hit" }>, "kind" | "hitSucceeded">;
    readonly rake?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "rake" }>, "kind">;
    readonly swallowWhole?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "swallow-whole" }>, "kind">;
    readonly trample?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "trample" }>, "kind">;
    readonly crush?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "crush" }>, "kind">;
    readonly energyDrain?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "energy-drain" }>, "kind">;
    readonly frightfulPresence?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "frightful-presence" }>, "kind">;
    readonly breathWeapon?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "breath-weapon" }>, "kind">;
    readonly pounce?: Omit<Extract<MonsterSpecialAttackInput, { readonly kind: "pounce" }>, "kind">;
  } | null;
  readonly defenseKind?: TargetDefenseKind;
  readonly weaponGrip?: WeaponGrip | "natural-sole" | "natural-secondary";
  /** Attacker BAB (used for Power Attack/Deadly Aim scaling and iterative generation). */
  readonly bab?: number;
  readonly isBow?: boolean;
  readonly isRayOrSpellTouch?: boolean;
  readonly isSplash?: boolean;
  /** Optional extra PF1e additive damage multipliers (e.g., Mounted Lance `[2]`, Spirited Charge `[2, 2]`). */
  readonly extraDamageMultipliers?: readonly number[];
  readonly firearmSpec?: FirearmActionSpec | null;
  readonly splashSpec?: SplashActionSpec | null;
  readonly cleaveMode?: "cleave" | "great-cleave" | null;
  /** True when critical hits are disabled on this attack (e.g. Scatter cone shots per UC p. 137). */
  readonly disableCrits?: boolean;
  /** Base attack bonus before Stage-5 tactical toggles and iterative penalties. */
  readonly baseAttackBonus: number;
  /** When true (and `attacks` is omitted), auto-generates iteratives + Haste + Rapid Shot + Manyshot. */
  readonly fullAttack?: boolean;
  /** Explicit attack slots (overrides automatic iterative generation when provided). */
  readonly attacks?: readonly AttackSlotSpec[];
  /** Minimum natural d20 roll that threatens a critical hit (default `20`). */
  readonly critThreatMin?: number;
  /** Weapon critical multiplier (default `2`). */
  readonly critMultiplier?: number;
  /** Extra flat bonus applied only to critical confirmation rolls (e.g. Critical Focus `+4`). */
  readonly critConfirmBonus?: number;
  /** Multi-instance damage components (weapon base, precision/Sneak Attack, elemental/Flaming, crit-burst). */
  readonly damageInstances: readonly DamageInstanceSpec[];
  readonly enhancementBonus?: number;
  readonly traits?: readonly string[];
  readonly isActualAdamantine?: boolean;
  readonly isNaturalAttack?: boolean;
  readonly attackerDrTraits?: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly isMagical?: boolean;
  readonly isSpellOrSupernatural?: boolean;
  /** Explicit weapon-attack flag forwarded to DamagePipeline (defaults to `!isSpellOrSupernatural`). */
  readonly isWeaponAttack?: boolean;
  /** True when the attack originates from an area-of-effect spell or ability (+50% vs swarms). */
  readonly isAreaEffect?: boolean;
  readonly ignoresDR?: boolean;
  readonly ignoresHardness?: boolean;
  /** Optional Swashbuckler Opportune Parry & Riposte defender reaction evaluated on incoming melee attacks. */
  readonly defenderParryReaction?: DefenderParryReactionInput | null;
  /** Optional generic ActionTrigger reaction rules evaluated on `on-attack-roll` (Wave 12 CombatReactionTrigger). */
  readonly defenderActionTriggers?: DefenderActionTriggerInput | null;
  /** True Seeing / Seeking bow bypasses concealment miss chance. */
  readonly ignoresConcealment?: boolean;
  /** Shadow Strike / True Seeing allows Sneak Attack through concealment. */
  readonly canPrecisionThroughConcealment?: boolean;
  /** True Seeing / Blindsight ignores Mirror Image figments. */
  readonly ignoresMirrorImage?: boolean;
  /** Blind attacker suffers 50% concealment and cannot see Mirror Image figments. */
  readonly attackerBlind?: boolean;
  /** Optional attacker concealment/illusion counters (`seeInvisibility`, `trueSeeing`, `blindsight`, `darkvision`, `seekingWeapon`, `ghostTouch`, etc.). */
  readonly concealmentCounters?: ConcealmentAttackerCounters;
  /** Optional ruleset variant (`"paizo_1pp"` | `"eitr_2021"`) for EitR Savage Charge Vital Strike gating. */
  readonly rulesetVariant?: "paizo_1pp" | "eitr_2021";
  /** True when the attack is an incorporeal touch attack (Ghost Touch armor/shield AC counts per CRB p. 463). */
  readonly isIncorporealAttack?: boolean;
  /** Self-inflicted backlash dice formula for `vicious` weapons (e.g. `"1d6"`). */
  readonly selfBacklashFormula?: string;
  /** True when the weapon has `brilliantEnergy` (ignores armor and shield bonuses to AC). */
  readonly ignoresArmorAndShieldAC?: boolean;
  /** True when the weapon has `brilliantEnergy` (cannot harm constructs or undead). */
  readonly cannotHarmConstructsOrUndead?: boolean;
  readonly toggles?: ActionTacticalToggles;
  readonly attackModifiers?: readonly PredicatedAttackModifier[];
  readonly critConfirmModifiers?: readonly PredicatedAttackModifier[];
  readonly damageModifiers?: readonly PredicatedDamageModifier[];
  readonly rollContext?: RollContext;
  readonly rollOptions?: readonly string[];
  readonly rollValues?: Readonly<Record<string, number | string>>;
  readonly onHitConditions?: readonly ActionConditionSpec[];
  readonly onCritConditions?: readonly ActionConditionSpec[];
  /** Null or omitted triggers graceful zero-target theater-of-the-mind fallback. */
  readonly target?: TargetCombatProfile | null;
  /** When true, player-facing views redact exact NPC AC, DR, ER, Hardness, Fortification, and Concealment numbers. */
  readonly gmPrivacyMode?: boolean;
  /** Optional per-attack structured dice from an original roll so replay never shifts dice across attacks. */
  readonly recordedAttacks?: readonly RecordedAttackDice[];
  /** Injectable deterministic RNG for reproducible tests. */
  readonly rng?: CombatRng;
}

export interface ConcealmentCheckResult {
  readonly requiredPercent: number;
  readonly roll: number;
  readonly blindFightReroll: number | null;
  readonly missed: boolean;
}

export interface MirrorImageCheckResult {
  readonly imagesBefore: number;
  readonly imagesAfter: number;
  readonly roll: number | null;
  readonly dieSides: number | null;
  readonly popped: boolean;
  readonly popReason: "hit-figment" | "near-miss" | null;
}

export interface CritConfirmCheckResult {
  readonly threatened: boolean;
  readonly naturalRoll: number | null;
  readonly confirmBonus: number;
  readonly total: number | null;
  readonly confirmed: boolean;
  readonly blockedReason: "none" | "immune-critical" | "fortification" | "failed-confirm" | "untargeted";
}

export interface FortificationCheckResult {
  readonly fortificationPercent: number;
  readonly roll: number;
  readonly negated: boolean;
}

export interface AttackStepResult {
  readonly index: number;
  readonly label: string;
  readonly isManyshot: boolean;
  readonly arrowCount: number;
  readonly naturalRoll: number;
  readonly isNaturalOne: boolean;
  readonly isNaturalTwenty: boolean;
  readonly attackBonus: number;
  readonly iterativePenalty: number;
  readonly totalAttack: number;
  readonly defenseKind: TargetDefenseKind | null;
  readonly targetDefenseValue: number | null;
  readonly margin: number | null;
  readonly hitStatus: DetailedHitStatus;
  readonly concealment: ConcealmentCheckResult | null;
  readonly mirrorImage: MirrorImageCheckResult | null;
  readonly critConfirm: CritConfirmCheckResult | null;
  readonly fortification: FortificationCheckResult | null;
  /** Per-attack damage (null on miss/image-pop or when aggregated under Clustered Shots). */
  readonly damage: DamageApplicationResult | null;
  /** Secondary Manyshot arrow damage when non-clustered Manyshot hits. */
  readonly manyshotSecondaryDamage: DamageApplicationResult | null;
  /** Combined final HP damage from this attack (0 if clustered or missed). */
  readonly finalHpDamage: number;
  readonly rawRolledDamage: number;
  /** Untargeted fallback crit damage preview when a threat occurs with no target. */
  readonly untargetedCritDamage: DamageApplicationResult | null;
  /** Optional self-inflicted backlash formula (e.g. `"1d6"` for Vicious weapons). */
  readonly selfBacklashFormula?: string;
  /** Rolled self-inflicted backlash damage when the hit connects (0 on miss). */
  readonly selfBacklashDamage?: number;
  /** True when Brilliant Energy passed harmlessly through an undead or construct target. */
  readonly brilliantEnergyImmune?: boolean;
  /** Amount of armor + shield AC ignored by Brilliant Energy on this attack. */
  readonly brilliantEnergyIgnoredAc?: number;
  /** Firearm misfire / broken / explosion outcome when a firearm misfires (UC pp. 136-137). */
  readonly misfire?: FirearmMisfireResult | null;
  /** Splash weapon adjacent splash or 1d8 miss-scatter outcome (CRB pp. 202-203, APG p. 27). */
  readonly splashOutcome?: SplashOutcomeResult | null;
  /** Swashbuckler Opportune Parry & Riposte outcome when a defender reaction is evaluated on this melee attack. */
  readonly parryReaction?: OpportuneParryResult | null;
  /** Generic ActionTrigger reactions fired on `on-attack-roll` for this attack. */
  readonly firedReactions?: readonly EvaluatedActionTrigger[];
  readonly triggeredConditions: readonly ActionConditionSpec[];
}

export interface FullAttackResolutionResult {
  readonly actionName: string;
  readonly attackerName: string | null;
  readonly attackerImg: string | null;
  readonly attackKind: AttackKind;
  readonly hasTarget: boolean;
  readonly targetTokenId: string | null;
  readonly targetName: string | null;
  readonly isFullAttack: boolean;
  readonly clusteredShotsApplied: boolean;
  readonly gmPrivacyMode: boolean;
  readonly attacks: readonly AttackStepResult[];
  /** Aggregated Clustered Shots damage result (non-null only when `clusteredShotsApplied` and >= 1 hit). */
  readonly clusteredDamage: DamageApplicationResult | null;
  readonly hitCount: number;
  readonly critCount: number;
  readonly missCount: number;
  readonly mirrorImagesPopped: number;
  readonly finalMirrorImagesRemaining: number;
  readonly totalRawDamage: number;
  readonly totalFinalHpDamage: number;
  readonly cumulativePoolUpdates: readonly PoolUpdate[];
  readonly finalTargetDefense: TargetDefenseProfile | null;
  readonly attackLedger: BonusResolution;
  readonly shadowedModifiers: readonly ShadowedModifierDiagnostic[];
  readonly triggeredConditions: readonly ActionConditionSpec[];
  readonly firearmMisfired?: boolean;
  readonly firearmBecameBroken?: boolean;
  readonly firearmExploded?: boolean;
  readonly cleavePenaltyApplied?: boolean;
  /** Resolved Special Senses detection result when `observerSenses` was supplied (Wave 7B). */
  readonly specialSensesResult?: SpecialSensesDetectionResult | null;
  /** Universal Monster Rule special-attack triggers evaluated on hits/charge (Wave 7A). */
  readonly umrTriggers?: readonly MonsterSpecialAttackResult[];
  /** Per-attack structured dice rolled during resolution (attacker-only; safe for deterministic replay). */
  readonly recordedAttacks?: readonly RecordedAttackDice[];
}

export interface AttackNextCardRow {
  readonly index: number;
  readonly label: string;
  readonly statusKey: DetailedHitStatus;
  readonly statusBadge: string;
  readonly rollText: string;
  readonly hasDamage: boolean;
  readonly damageHeadline: string | null;
  readonly finalDamage: number;
  readonly rawDamage: number;
  readonly halfDamage: number;
  readonly canApply: boolean;
  readonly canApplyHalf?: boolean;
  readonly applyButtonLabel?: string;
  readonly critPreviewText: string | null;
  readonly qualitativeNotes: readonly string[];
}

export interface AttackNextCardContext {
  readonly actionName: string;
  readonly attackerName: string | null;
  readonly attackerImg: string | null;
  readonly hasTarget: boolean;
  readonly targetName: string | null;
  readonly targetTokenId: string | null;
  readonly targetTokenUuid?: string | null;
  readonly tacticalBanner?: {
    readonly severity: "ok" | "warning" | "info";
    readonly message: string;
  } | null;
  readonly tacticalTags?: readonly string[];
  readonly showTactical?: boolean;
  readonly isGM: boolean;
  readonly gmPrivacyMode: boolean;
  readonly showDefenseDetails: boolean;
  readonly isClustered: boolean;
  readonly attacks: readonly AttackNextCardRow[];
  readonly clusteredSummary: {
    readonly headline: string;
    readonly finalDamage: number;
    readonly rawDamage: number;
    readonly halfDamage: number;
    readonly canApply: boolean;
    readonly canApplyHalf?: boolean;
    readonly applyButtonLabel?: string;
    readonly hitCount: number;
    readonly arrowCount: number;
    readonly qualitativeNotes: readonly string[];
  } | null;
  readonly applyAllSummary?: {
    readonly eligible: boolean;
    readonly hitCount: number;
    readonly orderedAttackIndices: readonly number[];
    readonly indicesCsv: string;
    readonly sequentialPerHit: boolean;
    readonly displayTotal: number;
    readonly buttonLabel: string;
    readonly canApply: boolean;
  } | null;
  readonly conditions: readonly {
    readonly conditionId: string;
    readonly label: string;
    readonly duration: string | null;
    readonly saveLabel: string | null;
  }[];
  readonly details: {
    readonly hasContent: boolean;
    readonly attackRollLines: readonly string[];
    readonly defenseMathLines: readonly string[];
    readonly qualitativeLines: readonly string[];
    readonly damagePartLines: readonly {
      readonly label: string;
      readonly damageType: string;
      readonly rollSummary: string;
      readonly amountText: string;
      readonly tags: readonly string[];
    }[];
    readonly poolUpdateLines: readonly string[];
    readonly shadowedLines: readonly string[];
  };
}

/* -------------------------------------------------------------------------- */
/*  Iterative Sequence & Tactical Modifier Synthesis                          */
/* -------------------------------------------------------------------------- */

function isMeleeKind(kind: AttackKind): boolean {
  return kind === "melee" || kind === "melee-touch" || kind === "maneuver";
}

function isRangedKind(kind: AttackKind): boolean {
  return kind === "ranged" || kind === "ranged-touch";
}

function resolveDefaultDefenseKind(
  attackKind: AttackKind,
  explicitKind?: TargetDefenseKind,
): TargetDefenseKind {
  if (explicitKind) {
    return explicitKind;
  }
  if (attackKind === "melee-touch" || attackKind === "ranged-touch") {
    return "touch";
  }
  if (attackKind === "maneuver") {
    return "cmd";
  }
  return "ac";
}

function getTargetDenyDexCauses(target: TargetCombatProfile): ReadonlySet<DenyDexCause> {
  if (target.denyDexCauses) return target.denyDexCauses;
  return target.isFlatFooted ? new Set<DenyDexCause>(["flatFooted"]) : new Set<DenyDexCause>();
}

function isConstructOrUndeadTarget(target: TargetCombatProfile): boolean {
  if (target.isUndead === true || target.isConstruct === true || target.defense?.isObject === true) {
    return true;
  }
  if (
    (target.creatureTypes ?? []).some((t) => {
      const norm = t.trim().toLowerCase();
      return norm === "undead" || norm === "construct";
    })
  ) {
    return true;
  }
  return (target.rollOptions ?? []).some((opt) => {
    const norm = opt.trim().toLowerCase();
    return (
      norm === "target:type:undead"
      || norm === "target:type:construct"
      || norm === "target:creature-type:undead"
      || norm === "target:creature-type:construct"
    );
  });
}

function resolveTargetDefenseValue(
  target: TargetCombatProfile,
  defenseKind: TargetDefenseKind,
  options: {
    readonly isIncorporealAttack?: boolean;
    readonly ignoresArmorAndShieldAC?: boolean;
  } = {},
): {
  readonly value: number;
  readonly effectiveKind: TargetDefenseKind;
  readonly label: string;
  readonly brilliantEnergyIgnoredAc: number;
} {
  const causes = getTargetDenyDexCauses(target);
  const hasUD = Boolean(target.hasUncannyDodge);
  const ffDenies = flatFootedDeniesDex(causes, hasUD);
  const flatFootedActive = ffDenies && causes.has("flatFooted");
  const armorAndShieldAc = options.ignoresArmorAndShieldAC
    ? Math.max(0, Number(target.armorAcBonus ?? 0) || 0)
      + Math.max(0, Number(target.shieldAcBonus ?? 0) || 0)
    : 0;
  switch (defenseKind) {
    case "touch":
      return {
        value: options.isIncorporealAttack
          ? computeEffectiveTouchAc(target, { isIncorporealAttack: true })
          : target.touchAc,
        effectiveKind: "touch",
        label: "Touch AC",
        brilliantEnergyIgnoredAc: 0,
      };
    case "flat-footed": {
      const baseValue = ffDenies ? target.flatFootedAc : target.ac;
      return {
        value: baseValue - armorAndShieldAc,
        effectiveKind: ffDenies ? "flat-footed" : "ac",
        label: ffDenies ? "Flat-Footed AC" : "AC",
        brilliantEnergyIgnoredAc: armorAndShieldAc,
      };
    }
    case "cmd": {
      if (flatFootedActive && target.flatFootedCmd !== undefined) {
        return {
          value: target.flatFootedCmd,
          effectiveKind: "cmd",
          label: "FF CMD",
          brilliantEnergyIgnoredAc: 0,
        };
      }
      return {
        value: target.cmd ?? target.ac,
        effectiveKind: "cmd",
        label: "CMD",
        brilliantEnergyIgnoredAc: 0,
      };
    }
    case "ac":
    default: {
      const baseValue = flatFootedActive ? target.flatFootedAc : target.ac;
      return {
        value: baseValue - armorAndShieldAc,
        effectiveKind: flatFootedActive ? "flat-footed" : "ac",
        label: flatFootedActive ? "Flat-Footed AC" : "AC",
        brilliantEnergyIgnoredAc: armorAndShieldAc,
      };
    }
  }
}

/**
 * Converts `UnifiedStrikeViewModel.damageParts` into `DamagePipeline` `DamageInstanceSpec`s,
 * forwarding `nonlethal`, `scaleWithCritMultiplier`, and `multiplyOnCrit` flags.
 */
export function strikeDamagePartsToInstances(
  parts: readonly StrikeDamagePart[],
): readonly DamageInstanceSpec[] {
  return parts.map((part, idx) => {
    const damageType = part.damageTypes[0] ?? "untyped";
    const secondaryDamageTypes = part.damageTypes.length > 1
      ? part.damageTypes.slice(1)
      : undefined;
    const formula = part.dice || part.formula || undefined;
    return {
      id: `strike-part-${idx}`,
      label: part.label,
      damageType,
      ...(secondaryDamageTypes ? { secondaryDamageTypes } : {}),
      category: part.category,
      ...(formula ? { formula } : {}),
      ...(part.flat !== 0 ? { flatBonus: part.flat } : {}),
      multiplyOnCrit: part.multiplyOnCrit,
      ...(part.scaleWithCritMultiplier !== undefined
        ? { scaleWithCritMultiplier: part.scaleWithCritMultiplier }
        : {}),
      ...(part.nonlethal !== undefined ? { nonlethal: part.nonlethal } : {}),
      ...(part.predicate && part.predicate.length > 0 ? { predicate: part.predicate } : {}),
    };
  });
}

/**
 * Generates PF1e iterative attack slots from BAB and active full-attack toggles
 * (`haste`, `rapidShot`, `manyshot`).
 *
 * - Manyshot applies strictly to bows (CRB p. 130; never crossbows, firearms, or rays).
 * - Rapid Shot applies strictly to ranged weapons (never spell rays).
 */
export function buildFullAttackSequence(options: {
  readonly bab: number;
  readonly fullAttack: boolean;
  readonly attackKind: AttackKind;
  readonly toggles?: ActionTacticalToggles;
  readonly isBow?: boolean;
  readonly isRayOrSpellTouch?: boolean;
  readonly isFirearm?: boolean;
}): readonly AttackSlotSpec[] {
  const toggles = options.toggles ?? {};
  const isRanged = isRangedKind(options.attackKind);
  const isRay = Boolean(
    options.isRayOrSpellTouch
    || (options.attackKind === "ranged-touch" && !options.isFirearm && options.isBow !== true),
  );
  const manyshotAllowed = Boolean(toggles.manyshot && isRanged && !isRay && options.isBow !== false && !options.isFirearm);
  const rapidShotAllowed = Boolean(toggles.rapidShot && isRanged && !isRay);

  if (!options.fullAttack) {
    return [{ label: "Attack", iterativePenalty: 0 }];
  }

  const bab = Math.max(0, Math.floor(options.bab));
  const iterativeCount = Math.max(1, Math.min(4, Math.floor((Math.max(1, bab) - 1) / 5) + 1));

  const slots: AttackSlotSpec[] = [];

  // Primary attack (becomes Manyshot 2-arrow shot on bow full attack if enabled).
  slots.push({
    label: manyshotAllowed ? "Manyshot" : "Iterative 1",
    iterativePenalty: 0,
    isManyshot: manyshotAllowed,
  });

  // Haste bonus attack at highest BAB.
  if (toggles.haste) {
    slots.push({
      label: "Haste",
      iterativePenalty: 0,
      isHaste: true,
    });
  }

  // Rapid Shot bonus ranged attack at highest BAB.
  if (rapidShotAllowed) {
    slots.push({
      label: "Rapid Shot",
      iterativePenalty: 0,
      isRapidShot: true,
    });
  }

  // Remaining BAB iteratives (-5, -10, -15).
  for (let i = 1; i < iterativeCount; i += 1) {
    slots.push({
      label: `Iterative ${i + 1}`,
      iterativePenalty: -(i * 5),
    });
  }

  return slots;
}

function buildStage5RollContext(input: ActionAttackInput): RollContext {
  const options: string[] = [];
  const values: Record<string, number | string> = {};

  if (isMeleeKind(input.attackKind)) options.push("attack:melee");
  if (isRangedKind(input.attackKind)) options.push("attack:ranged");
  const hasFirearmTouch = Boolean(
    input.rollOptions?.includes("attack:firearm-touch") ||
    input.rollContext?.options.has("attack:firearm-touch"),
  );
  if (input.attackKind === "melee-touch" || input.attackKind === "ranged-touch") {
    if (!hasFirearmTouch) {
      options.push("attack:touch");
    }
  }
  if (input.fullAttack) options.push("action:full-attack");
  else options.push("action:standard-attack");
  if (input.weaponGrip) options.push(`item:held:${input.weaponGrip}`);

  const toggles = input.toggles ?? {};
  if (toggles.powerAttack) options.push("self:mode:power-attack");
  if (toggles.deadlyAim) options.push("self:mode:deadly-aim");
  if (toggles.flanking && isMeleeKind(input.attackKind)) options.push("attack:flanking");
  if (toggles.haste) options.push("self:buff:haste");
  if (toggles.rapidShot && isRangedKind(input.attackKind)) options.push("self:mode:rapid-shot");
  if (toggles.manyshot && isRangedKind(input.attackKind)) options.push("self:mode:manyshot");
  if (toggles.clusteredShots && isRangedKind(input.attackKind)) options.push("self:feat:clustered-shots");
  if (toggles.blindFight) options.push("self:feat:blind-fight");
  if (toggles.charge && isMeleeKind(input.attackKind)) options.push("attack:charge", "action:charge");
  if (toggles.highGround && isMeleeKind(input.attackKind)) options.push("attack:high-ground");
  if (toggles.pointBlankShot && isRangedKind(input.attackKind)) options.push("attack:point-blank-shot");

  if (input.bab !== undefined) {
    values["actor:bab"] = input.bab;
  }

  if (input.target) {
    const targetCauses = getTargetDenyDexCauses(input.target);
    const targetUD = Boolean(input.target.hasUncannyDodge);
    if (targetCauses.has("flatFooted") && !targetUD) {
      options.push("target:condition:flat-footed");
    }
    if (effectiveDenyDex(targetCauses, targetUD)) {
      options.push("target:condition:denied-dex");
    }
    if (input.target.rollOptions) {
      options.push(...input.target.rollOptions);
    }
    if (input.target.rollValues) {
      Object.assign(values, input.target.rollValues);
    }
  }

  if (input.rollOptions) {
    options.push(...input.rollOptions);
  }
  if (input.rollValues) {
    Object.assign(values, input.rollValues);
  }

  const derivedCtx = createRollContext(options, values);
  return input.rollContext ? mergeRollContexts(input.rollContext, derivedCtx) : derivedCtx;
}

function synthesizeTacticalModifiers(input: ActionAttackInput): {
  readonly attackEntries: PredicatedAttackModifier[];
  readonly damageEntries: PredicatedDamageModifier[];
} {
  const toggles = input.toggles ?? {};
  const isMelee = isMeleeKind(input.attackKind);
  const isRanged = isRangedKind(input.attackKind);
  const isTouch = input.attackKind === "melee-touch" || input.attackKind === "ranged-touch";
  const isFirearmTouch = Boolean(
    input.rollOptions?.includes("attack:firearm-touch") ||
    input.rollContext?.options.has("attack:firearm-touch"),
  );
  const isRayOrNonFirearmTouch = isTouch && !isFirearmTouch;
  const bab = Math.max(0, Math.floor(input.bab ?? Math.max(0, input.baseAttackBonus)));
  const scaleTier = 1 + Math.floor(bab / 4);
  const attackTarget = isMelee ? "melee" : "ranged";

  const attackEntries: PredicatedAttackModifier[] = [];
  const damageEntries: PredicatedDamageModifier[] = [];

  if (toggles.powerAttack && isMelee && !isTouch && bab >= 1) {
    const grip = input.weaponGrip ?? "1h";
    const isSoleNatural = grip === "natural-sole"
      || Boolean(input.rollOptions?.includes("item:natural:primary-1.5x") || input.rollContext?.options.has("item:natural:primary-1.5x"));
    const isSecondaryNatural = grip === "natural-secondary"
      || Boolean(input.rollOptions?.includes("item:natural:secondary") || input.rollContext?.options.has("item:natural:secondary"));
    const dmgBonus = grip === "2h" || isSoleNatural
      ? scaleTier * 3
      : (grip === "offhand" || isSecondaryNatural ? scaleTier : scaleTier * 2);
    attackEntries.push({
      target: attackTarget,
      bonusType: "penalty",
      value: -scaleTier,
      sourceTag: "stance:power-attack:atk",
      sourceLabel: "Power Attack",
    });
    damageEntries.push({
      target: "damage",
      bonusType: "untyped",
      value: dmgBonus,
      sourceTag: "stance:power-attack:dmg",
      sourceLabel: "Power Attack",
      multiplyOnCrit: true,
    });
  }

  // Master Spec v2.5 L3.1: Deadly Aim applies to firearm touch attacks (`attack:firearm-touch`),
  // while remaining blocked on spell rays / non-firearm touch attacks and splash weapons (CRB p. 121).
  if (toggles.deadlyAim && isRanged && bab >= 1 && !isRayOrNonFirearmTouch && !input.isSplash) {
    attackEntries.push({
      target: attackTarget,
      bonusType: "penalty",
      value: -scaleTier,
      sourceTag: "stance:deadly-aim:atk",
      sourceLabel: "Deadly Aim",
    });
    damageEntries.push({
      target: "damage",
      bonusType: "untyped",
      value: scaleTier * 2,
      sourceTag: "stance:deadly-aim:dmg",
      sourceLabel: "Deadly Aim",
      multiplyOnCrit: true,
    });
  }

  if (toggles.flanking && isMelee) {
    attackEntries.push({
      target: attackTarget,
      bonusType: "untyped",
      value: 2,
      sourceTag: "tactical:flanking",
      sourceLabel: "Flanking",
    });
  }

  if (toggles.haste) {
    attackEntries.push({
      target: "attack",
      bonusType: "untyped",
      value: 1,
      sourceTag: "spell:haste",
      sourceLabel: "Haste",
    });
  }

  if (toggles.rapidShot && isRanged && input.fullAttack && !isRayOrNonFirearmTouch) {
    attackEntries.push({
      target: "ranged",
      bonusType: "penalty",
      value: -2,
      sourceTag: "stance:rapid-shot:atk",
      sourceLabel: "Rapid Shot",
    });
  }

  if (toggles.charge && isMelee) {
    attackEntries.push({
      target: attackTarget,
      bonusType: "untyped",
      value: 2,
      sourceTag: "tactical:charge",
      sourceLabel: "Charge",
    });
  }

  if (toggles.highGround && isMelee) {
    attackEntries.push({
      target: attackTarget,
      bonusType: "untyped",
      value: 1,
      sourceTag: "tactical:higher-ground",
      sourceLabel: "Higher Ground",
    });
  }

  if (toggles.pointBlankShot && isRanged) {
    attackEntries.push({
      target: "ranged",
      bonusType: "untyped",
      value: 1,
      sourceTag: "feat:point-blank-shot",
      sourceLabel: "Point-Blank Shot",
    });
    damageEntries.push({
      target: "damage",
      bonusType: "untyped",
      value: 1,
      sourceTag: "feat:point-blank-shot",
      sourceLabel: "Point-Blank Shot",
      multiplyOnCrit: true,
    });
  }

  return { attackEntries, damageEntries };
}

function powerAttackDamageForGrip(
  grip: WeaponGrip | "natural-sole" | "natural-secondary",
  scaleTier: number,
): number {
  if (grip === "2h" || grip === "natural-sole") {
    return scaleTier * 3;
  }
  if (grip === "offhand" || grip === "natural-secondary") {
    return scaleTier;
  }
  return scaleTier * 2;
}

function resolveSlotEffectiveGrip(
  slot: AttackSlotSpec,
  input: ActionAttackInput,
  hasManufacturedSlot: boolean,
  totalNaturalSlots: number,
): WeaponGrip | "natural-sole" | "natural-secondary" {
  if (slot.weaponGrip) {
    return slot.weaponGrip;
  }
  const label = slot.label ?? "";
  if (slot.isNaturalAttack) {
    const looksSecondary =
      hasManufacturedSlot
      || (typeof slot.extraModifier === "number" && slot.extraModifier < 0)
      || /\b(?:2nd|secondary)\b/i.test(label);
    if (looksSecondary) {
      return "natural-secondary";
    }
    if (totalNaturalSlots === 1 && input.weaponGrip === "natural-sole") {
      return "natural-sole";
    }
    if (input.weaponGrip === "natural-secondary" || input.weaponGrip === "natural-sole") {
      return input.weaponGrip;
    }
    return "1h";
  }
  if (/\b(?:off[- ]?hand|oh|twf|itwf|gtwf)\b/i.test(label)) {
    return "offhand";
  }
  return input.weaponGrip ?? "1h";
}

function estimateVitalStrikeScore(inst: DamageInstanceSpec): number {
  if (typeof inst.fixedAmount === "number" && Number.isFinite(inst.fixedAmount)) {
    return inst.fixedAmount;
  }
  const formula = (inst.formula ?? "").trim();
  let score = 0;
  for (const m of formula.matchAll(/(\d+)d(\d+)/gi)) {
    const count = Number.parseInt(m[1]!, 10);
    const sides = Number.parseInt(m[2]!, 10);
    score += count * (sides + 1) / 2;
  }
  const labelLower = (inst.label ?? "").toLowerCase();
  const tierBonus = labelLower.includes("greater") ? 0.03 : (labelLower.includes("improved") ? 0.02 : 0.01);
  return score + tierBonus;
}

/**
 * PF1e CRB p. 136 & Paizo Vital Strike FAQ:
 * - Vital Strike applies strictly on standard attack actions (NEVER full attacks, and NEVER 1PP
 *   charges — allowed on Charge/Spring Attack only under EitR 2021 + Savage Charge).
 * - Vital Strike, Improved Vital Strike, and Greater Vital Strike NEVER stack; keep only the
 *   highest tier when multiple `vital-strike` instances are present.
 */
function sanitizeVitalStrikeInstances(
  instances: readonly DamageInstanceSpec[],
  allowed: boolean,
): readonly DamageInstanceSpec[] {
  let hasVitalStrike = false;
  for (const inst of instances) {
    if (inst.category === "vital-strike") {
      hasVitalStrike = true;
      break;
    }
  }
  if (!hasVitalStrike) {
    return instances;
  }
  if (!allowed) {
    return instances.filter((inst) => inst.category !== "vital-strike");
  }
  let bestIdx = -1;
  let bestScore = -1;
  for (let idx = 0; idx < instances.length; idx += 1) {
    const inst = instances[idx]!;
    if (inst.category !== "vital-strike") continue;
    const score = estimateVitalStrikeScore(inst);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }
  return instances.filter((inst, idx) => inst.category !== "vital-strike" || idx === bestIdx);
}

function hasEligiblePrecisionDamage(
  instances: readonly DamageInstanceSpec[],
  damageModifiers: readonly PredicatedDamageModifier[],
  rollContext: RollContext,
): boolean {
  for (const inst of instances) {
    if (inst.category !== "precision") continue;
    if (inst.predicate && inst.predicate.length > 0 && !evaluatePredicate(inst.predicate, rollContext)) {
      continue;
    }
    return true;
  }
  for (const mod of damageModifiers) {
    if (!mod.isPrecision) continue;
    if (mod.predicate && mod.predicate.length > 0 && !evaluatePredicate(mod.predicate, rollContext)) {
      continue;
    }
    return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/*  Core Stage-5 Action Resolution                                            */
/* -------------------------------------------------------------------------- */

/**
 * Resolves a single attack or full-attack sequence with full PF1e Stage-5 targeting,
 * Concealment (`Blind-Fight`), `Mirror Image`, Critical Confirmation, `Fortification`,
 * `Manyshot`, `Clustered Shots`, and `ResistanceDRResolver` defense mitigation.
 */
export function resolveAction(input: ActionAttackInput): FullAttackResolutionResult {
  const rng = input.rng ?? createDefaultRng();
  const isMelee = isMeleeKind(input.attackKind);
  const isRanged = isRangedKind(input.attackKind);
  const isWeaponAttack = input.isWeaponAttack ?? !input.isSpellOrSupernatural;
  const gmPrivacyMode = Boolean(input.gmPrivacyMode);
  const toggles = input.toggles ?? {};
  const target = input.target ?? null;
  const hasTarget = target !== null;

  const rollContext = buildStage5RollContext(input);
  const { attackEntries: toggleAttackEntries, damageEntries: toggleDamageEntries } =
    synthesizeTacticalModifiers(input);

  // Resolve attack modifiers via BonusLedger (order-independent, same-source deduplicated).
  const attackLedgerTarget = isMelee ? "melee" : "ranged";
  const allAttackEntries: BonusLedgerEntry[] = [];
  for (const mod of [...toggleAttackEntries, ...(input.attackModifiers ?? [])]) {
    if (mod.predicate && mod.predicate.length > 0 && !evaluatePredicate(mod.predicate, rollContext)) {
      continue;
    }
    allAttackEntries.push(mod);
  }
  const attackLedger = resolveBonusLedger(attackLedgerTarget, allAttackEntries);

  // Resolve crit confirmation modifiers via BonusLedger.
  const critConfirmEntries: BonusLedgerEntry[] = [];
  for (const mod of input.critConfirmModifiers ?? []) {
    if (mod.predicate && mod.predicate.length > 0 && !evaluatePredicate(mod.predicate, rollContext)) {
      continue;
    }
    critConfirmEntries.push(mod);
  }
  const critConfirmLedger = resolveBonusLedger("crit-confirm", critConfirmEntries);
  const totalCritConfirmBonus = (input.critConfirmBonus ?? 0) + critConfirmLedger.total;

  // Combine damage modifiers (toggles + caller).
  const combinedDamageModifiers: PredicatedDamageModifier[] = [
    ...toggleDamageEntries,
    ...(input.damageModifiers ?? []),
  ];

  // Determine effective attack slots.
  const slots: readonly AttackSlotSpec[] =
    input.attacks && input.attacks.length > 0
      ? input.attacks
      : buildFullAttackSequence({
          bab: input.bab ?? Math.max(0, input.baseAttackBonus),
          fullAttack: Boolean(input.fullAttack),
          attackKind: input.attackKind,
          toggles,
          isBow: input.isBow,
          isRayOrSpellTouch: input.isRayOrSpellTouch,
          isFirearm: Boolean(input.firearmSpec || input.rollOptions?.includes("attack:firearm-touch")),
        });

  const isFullAttack = Boolean(input.fullAttack) || slots.length > 1;
  const clusteredShotsApplied = Boolean(hasTarget && toggles.clusteredShots && isRanged && isFullAttack);

  const isChargeAction = Boolean(
    toggles.charge || rollContext.options.has("action:charge") || rollContext.options.has("attack:charge"),
  );
  const isEitrRuleset =
    input.rulesetVariant === "eitr_2021" || rollContext.options.has("ruleset:eitr_2021");
  const hasSavageCharge =
    rollContext.options.has("self:feat:savage-charge") || rollContext.options.has("feat:savage-charge");
  const vitalStrikeAllowed = !isFullAttack && (!isChargeAction || (isEitrRuleset && hasSavageCharge));

  const babForToggles = Math.max(0, Math.floor(input.bab ?? Math.max(0, input.baseAttackBonus)));
  const powerAttackScaleTier = 1 + Math.floor(babForToggles / 4);
  const powerAttackActive = Boolean(
    toggles.powerAttack && isMelee && input.attackKind !== "melee-touch" && babForToggles >= 1,
  );
  const hasManufacturedSlot = slots.some((s) => !s.isNaturalAttack);
  const totalNaturalSlots = slots.filter((s) => Boolean(s.isNaturalAttack)).length;

  // Track Swashbuckler Opportune Parry & Riposte panache/AoO/immediate budget across iterative melee attacks.
  let parryPanacheRemaining = input.defenderParryReaction
    ? Math.max(0, Math.floor(input.defenderParryReaction.panacheRemaining))
    : 0;
  let parryAoosRemaining = input.defenderParryReaction
    ? Math.max(0, Math.floor(input.defenderParryReaction.aoosRemaining))
    : 0;
  let parryImmediateAvailable = input.defenderParryReaction?.immediateActionAvailable ?? true;

  const critThreatMin = Math.max(2, Math.min(20, Math.floor(input.critThreatMin ?? 20)));
  const critMultiplier = Math.max(2, Math.floor(input.critMultiplier ?? 2));
  const defenseKind = resolveDefaultDefenseKind(input.attackKind, input.defenseKind);

  // Precompute weapon bypass traits for Ghost Touch / Incorporeal crit immunity checks.
  const attackTraits = computeEffectiveBypassTraits({
    parts: input.damageInstances.map((d) => ({
      amount: 1,
      damageType: d.damageType,
      secondaryDamageTypes: d.secondaryDamageTypes,
    })),
    enhancementBonus: input.enhancementBonus,
    traits: input.traits,
    isActualAdamantine: input.isActualAdamantine,
    isNaturalAttack: input.isNaturalAttack,
    isWeaponAttack,
    attackerDrTraits: input.attackerDrTraits,
    attackerAlignmentSubtypes: input.attackerAlignmentSubtypes,
    isMagical: input.isMagical,
    isSpellOrSupernatural: input.isSpellOrSupernatural,
  });
  const hasGhostTouch = attackTraits.has("ghostTouch");

  // Mutable live state tracked cleanly across iteratives in this full attack (input is never mutated).
  let currentDefense: TargetDefenseProfile = target?.defense ? { ...target.defense } : {};
  let mirrorImagesRemaining = Math.max(0, Math.floor(target?.mirrorImages ?? 0));

  // Special Senses, Concealment Miss Chance (`evaluateConcealmentMissChance`), and Mirror Image sight bridge
  // (CRB pp. 185, 197, 249, 278, 314, 338; Bestiary pp. 298-304).
  const distanceFt = typeof input.targetDistanceFt === "number" && Number.isFinite(input.targetDistanceFt)
    ? input.targetDistanceFt
    : 5;
  const mergedCounters: ConcealmentAttackerCounters = {
    attackerBlinded: Boolean(
      input.attackerBlind
      || input.observerSenses?.observerIsBlinded
      || input.concealmentCounters?.attackerBlinded,
    ),
    blindsight: Boolean(
      input.concealmentCounters?.blindsight
      || ((input.observerSenses?.blindsightFt ?? 0) >= distanceFt)
      || rollContext.options.has("self:sense:blindsight"),
    ),
    trueSeeing: Boolean(
      input.concealmentCounters?.trueSeeing
      || ((input.observerSenses?.trueSeeingFt ?? 0) >= distanceFt)
      || rollContext.options.has("self:sense:true-seeing"),
    ),
    seeInvisibility: Boolean(
      input.concealmentCounters?.seeInvisibility
      || input.observerSenses?.seeInvisibility
      || rollContext.options.has("self:sense:see-invisibility"),
    ),
    seeEthereal: Boolean(input.concealmentCounters?.seeEthereal),
    darkvision: Boolean(
      input.concealmentCounters?.darkvision
      || ((input.observerSenses?.darkvisionFt ?? 0) >= distanceFt),
    ),
    lowLightVision: Boolean(
      input.concealmentCounters?.lowLightVision
      || input.observerSenses?.lowLightVision,
    ),
    seeInDarkness: Boolean(
      input.concealmentCounters?.seeInDarkness
      || input.observerSenses?.seeInDarkness,
    ),
    seekingWeapon: Boolean(
      input.concealmentCounters?.seekingWeapon
      || rollContext.options.has("weapon:seeking"),
    ),
    ghostTouch: Boolean(
      input.concealmentCounters?.ghostTouch
      || hasGhostTouch,
    ),
    targetGlitterdustedOrFaerieFired: Boolean(
      input.concealmentCounters?.targetGlitterdustedOrFaerieFired,
    ),
  };

  let specialSensesResult: SpecialSensesDetectionResult | null = null;
  let effectiveConcealment = 0;
  let sensesIgnoreMirrorImage = false;
  const mergedTargetSense: TargetSenseStateInput = {
    isInvisible: Boolean(target?.invisible),
    isUndead: Boolean(
      target?.isUndead
      || target?.creatureTypes?.some((t) => String(t).trim().toLowerCase() === "undead"),
    ),
    isDead: Boolean(target?.isDead),
    isLiving: !target?.isUndead
      && !target?.isConstruct
      && !target?.isDead
      && !(target?.creatureTypes ?? []).some((t) => {
        const n = String(t).trim().toLowerCase();
        return n === "undead" || n === "construct";
      }),
    ...(target?.senseState ?? {}),
    ...(input.targetSenseState ?? {}),
  };

  if (hasTarget && input.observerSenses) {
    specialSensesResult = evaluateSpecialSensesDetection({
      senses: {
        ...input.observerSenses,
        observerIsBlinded: Boolean(mergedCounters.attackerBlinded),
      },
      distanceFt,
      target: mergedTargetSense,
    });
    if (specialSensesResult.visualConcealmentNegated && (mergedCounters.trueSeeing || mergedCounters.blindsight)) {
      sensesIgnoreMirrorImage = true;
    }
  }

  // Build unified concealment source list for `evaluateConcealmentMissChance` (`Blink + Displacement = 60%`, `Entropic Shield`, `Darkness`/`Fog`).
  const concealmentSources: ConcealmentSourceSpec[] = [...(target?.concealmentSources ?? [])];
  if (hasTarget && target.invisible && !concealmentSources.some((s) => s.kind === "invisibility")) {
    concealmentSources.push({ kind: "invisibility" });
  }
  if (mergedTargetSense.inMagicalDarkness && !concealmentSources.some((s) => s.kind === "magicalDarkness")) {
    concealmentSources.push({ kind: "magicalDarkness" });
  } else if (mergedTargetSense.inMundaneDarkness && !concealmentSources.some((s) => s.kind === "darkness")) {
    concealmentSources.push({ kind: "darkness" });
  } else if (mergedTargetSense.inDimLight && !concealmentSources.some((s) => s.kind === "dimLight")) {
    concealmentSources.push({ kind: "dimLight" });
  }
  const obscuredBySmoke = Boolean(mergedTargetSense.inSmoke && !input.observerSenses?.smokeVision);
  const obscuredByFog = Boolean(mergedTargetSense.inFog && !input.observerSenses?.fogVision);
  if (
    (obscuredBySmoke || obscuredByFog)
    && !concealmentSources.some((s) => s.kind === "customPercent" && (s.percent ?? 0) >= 50)
  ) {
    concealmentSources.push({ kind: "customPercent", percent: 50, label: obscuredByFog ? "fog" : "smoke" });
  }

  const concEval = hasTarget && (concealmentSources.length > 0 || mergedCounters.attackerBlinded)
    ? evaluateConcealmentMissChance({
      sources: concealmentSources,
      attackMode: isMelee ? "melee" : "ranged",
      requiresAttackRoll: true,
      counters: mergedCounters,
    })
    : null;

  // CRB pp. 314, 338:
  // - `See Invisibility` sees invisible creatures AND their invisible Mirror Image figments (Mirror Image APPLIES!).
  // - Unseen targets (invisible without See Invisibility, or obscured at 50% in Darkness/Magical Darkness/Fog)
  //   cannot have their figments seen -> Mirror Image is BYPASSED!
  // - `True Seeing`, `Blindsight`, blinded attacker, or explicit `ignoresMirrorImage` bypass Mirror Image.
  const targetUnseenByInvisibility = Boolean(
    hasTarget
    && target.invisible
    && !mergedCounters.seeInvisibility
    && !mergedCounters.trueSeeing
    && !mergedCounters.targetGlitterdustedOrFaerieFired,
  );
  const targetUnseenByDarknessOrFog = Boolean(
    concEval?.evaluatedSources.some(
      (s) =>
        s.effectivePercent >= 50
        && (
          s.kind === "darkness"
          || s.kind === "magicalDarkness"
          || (s.kind === "customPercent" && /fog|smoke|dark|obscur|unseen/i.test(s.label))
        ),
    )
    || (
      (obscuredBySmoke || obscuredByFog)
      && !mergedCounters.blindsight
    ),
  );
  const canSeeFigments = Boolean(
    hasTarget
    && !mergedCounters.attackerBlinded
    && !mergedCounters.trueSeeing
    && !mergedCounters.blindsight
    && !input.ignoresMirrorImage
    && !targetUnseenByInvisibility
    && !targetUnseenByDarknessOrFog,
  );
  const effectiveCanSeeFigments = canSeeFigments && !sensesIgnoreMirrorImage;

  if (hasTarget && !input.ignoresConcealment) {
    const rawTargetConcealment = Math.max(0, Math.min(100, Math.floor(target.concealmentPercent ?? 0)));
    const concEvalMiss = concEval?.effectiveMissChance ?? 0;
    if (specialSensesResult) {
      effectiveConcealment = specialSensesResult.visualConcealmentNegated
        ? concEvalMiss
        : Math.max(
            specialSensesResult.effectiveConcealmentPercent,
            rawTargetConcealment,
            concEvalMiss,
          );
    } else if (concEval) {
      effectiveConcealment = Math.max(rawTargetConcealment, concEvalMiss);
    } else {
      effectiveConcealment = rawTargetConcealment;
      if (target.invisible || mergedCounters.attackerBlinded) {
        effectiveConcealment = Math.max(effectiveConcealment, 50);
      }
    }
  }

  const fortificationPercent = hasTarget
    ? Math.max(0, Math.min(100, Math.floor(target.fortificationPercent ?? 0)))
    : 0;

  const hasPrecisionCapability = hasEligiblePrecisionDamage(
    input.damageInstances,
    combinedDamageModifiers,
    rollContext,
  );

  const primaryDamageType =
    input.damageInstances.find((d) => d.category === "weapon-base")?.damageType ??
    input.damageInstances[0]?.damageType ??
    "untyped";

  const attacks: AttackStepResult[] = [];
  const recordedAttacksOut: Array<{
    d20: number;
    critConfirmD20?: number | null;
    concealmentRolls?: number[];
    mirrorImageRoll?: number | null;
    fortificationRoll?: number | null;
    damageDice?: number[];
    damageDiceByKey?: Record<string, number[]>;
    manyshotSecondaryDamageDice?: number[];
    manyshotSecondaryDamageDiceByKey?: Record<string, number[]>;
    untargetedCritDamageDice?: number[];
    untargetedCritDamageDiceByKey?: Record<string, number[]>;
    selfBacklashDice?: number[];
  }> = [];
  const makeScopedDamageRng = (
    replaySeq: readonly number[] | undefined,
    captureBucket: number[],
  ): CombatRng => {
    let cursor = 0;
    return {
      rollDie(sides: number, label?: string): number {
        const s = Math.max(1, Math.floor(sides));
        let val: number;
        if (replaySeq && cursor < replaySeq.length) {
          val = Math.max(1, Math.min(s, Math.floor(replaySeq[cursor]!)));
          cursor += 1;
        } else {
          val = rng.rollDie(s, label);
        }
        captureBucket.push(val);
        return val;
      },
    };
  };
  const clusteredHits: ClusteredHitDamageInput[] = [];
  const clusteredHitBypasses: Array<{
    readonly traits: readonly string[];
    readonly enhancementBonus: number;
    readonly isActualAdamantine: boolean | undefined;
    readonly isMagical: boolean | undefined;
  }> = [];
  const applyDamageDelta = (
    instances: readonly DamageInstanceSpec[],
    delta: number | undefined,
  ): readonly DamageInstanceSpec[] => {
    if (!delta || instances.length === 0) return instances;
    const weaponBaseIdx = instances.findIndex((d) => d.category === "weapon-base");
    const targetIdx = weaponBaseIdx >= 0 ? weaponBaseIdx : 0;
    return instances.map((inst, idx) => {
      if (idx !== targetIdx) return inst;
      if (typeof inst.fixedAmount === "number") {
        return { ...inst, fixedAmount: Math.max(0, inst.fixedAmount + delta) };
      }
      return { ...inst, flatBonus: (inst.flatBonus ?? 0) + delta };
    });
  };
  const cumulativePoolUpdates: PoolUpdate[] = [];
  const allShadowed: ShadowedModifierDiagnostic[] = [
    ...attackLedger.shadowedModifiers,
    ...critConfirmLedger.shadowedModifiers,
  ];
  const allTriggeredConditions: ActionConditionSpec[] = [];

  let hitCount = 0;
  let critCount = 0;
  let missCount = 0;
  let mirrorImagesPopped = 0;
  let totalRawDamage = 0;
  let totalFinalHpDamage = 0;
  let firearmBrokenState = Boolean(input.firearmSpec?.broken);
  let firearmMisfiredAny = false;
  let firearmBecameBrokenAny = false;
  let firearmExplodedAny = false;

  const rollBacklashForFormula = (
    formula: string | undefined,
    label: string,
    connects: boolean,
    replayRec: RecordedAttackDice | undefined,
    recEntry: { selfBacklashDice?: number[] },
  ): {
    readonly selfBacklashFormula?: string;
    readonly selfBacklashDamage?: number;
  } => {
    const cleanFormula = formula?.trim() || undefined;
    if (!cleanFormula) return {};
    if (!connects) {
      return { selfBacklashFormula: cleanFormula, selfBacklashDamage: 0 };
    }
    const backlashBucket: number[] = [];
    const scopedRng = makeScopedDamageRng(replayRec?.selfBacklashDice, backlashBucket);
    const rolled = rollDiceFormula(cleanFormula, scopedRng, `${label}:self-backlash`);
    if (backlashBucket.length > 0) {
      recEntry.selfBacklashDice = backlashBucket;
    }
    return {
      selfBacklashFormula: cleanFormula,
      selfBacklashDamage: Math.max(0, Math.floor(rolled.total)),
    };
  };

  const buildSplashOutcome = (hit: boolean): SplashOutcomeResult | null => {
    const sp = input.splashSpec;
    if (!sp) return null;
    if (hit) {
      return {
        kind: "hit-splash",
        splashDamage: sp.splashDamage,
        splashDamageType: sp.splashDamageType,
        saveDc: sp.saveDc ?? null,
        radiusFt: sp.radiusFt,
      };
    }
    const scatterDir = rng.rollDie(8, "splash:scatter-direction");
    const scatterSquares = Math.max(1, Math.floor(sp.rangeIncrementsThrown ?? 1));
    return {
      kind: "miss-scatter",
      splashDamage: sp.splashDamage,
      splashDamageType: sp.splashDamageType,
      saveDc: sp.saveDc ?? null,
      radiusFt: sp.radiusFt,
      scatterDirection: scatterDir,
      scatterSquares,
    };
  };

  const normalizedManeuverKind = input.attackKind === "maneuver"
    ? normalizeManeuverKind(input.maneuverType ?? input.actionName)
    : null;
  const aooManeuverPenalty =
    input.attackKind === "maneuver"
    && typeof input.aooDamageTaken === "number"
    && Number.isFinite(input.aooDamageTaken)
    && input.aooDamageTaken > 0
      ? -Math.floor(input.aooDamageTaken)
      : 0;
  const tripLegBonusEval =
    normalizedManeuverKind === "trip" && hasTarget
      ? computeTripCmdLegBonus(target.legCount, {
          isQuadruped: target.isQuadruped,
          isLegless: target.isLegless,
          isFlyingOrSwimming: target.isFlyingOrSwimming,
        })
      : null;

  for (let i = 0; i < slots.length; i += 1) {
    if (firearmExplodedAny) break;
    const slot = slots[i]!;
    const replayRec = input.recordedAttacks?.[i];
    const label = slot.label ?? (slots.length === 1 ? "Attack" : `Attack ${i + 1}`);
    const iterativePenalty = slot.iterativePenalty ?? 0;
    const attackBonus =
      input.baseAttackBonus + attackLedger.total + iterativePenalty + (slot.extraModifier ?? 0) + aooManeuverPenalty;
    const naturalRoll = typeof replayRec?.d20 === "number"
      ? Math.max(1, Math.min(20, Math.floor(replayRec.d20)))
      : rng.rollDie(20, `${label}:attack`);
    const recEntry: {
      d20: number;
      critConfirmD20?: number | null;
      concealmentRolls?: number[];
      mirrorImageRoll?: number | null;
      fortificationRoll?: number | null;
      damageDice?: number[];
      damageDiceByKey?: Record<string, number[]>;
      manyshotSecondaryDamageDice?: number[];
      manyshotSecondaryDamageDiceByKey?: Record<string, number[]>;
      untargetedCritDamageDice?: number[];
      untargetedCritDamageDiceByKey?: Record<string, number[]>;
      selfBacklashDice?: number[];
    } = { d20: naturalRoll };
    recordedAttacksOut.push(recEntry);
    const isNaturalOne = naturalRoll === 1;
    const isNaturalTwenty = naturalRoll === 20;
    const totalAttack = naturalRoll + attackBonus;
    const isManyshot = Boolean(slot.isManyshot);

    // Per-slot heterogeneous overrides (Design Spec §2; 100% backward-compatible!)
    const slotRawDamageInstances = slot.damageInstances ?? input.damageInstances;
    const slotCritThreatMin = slot.critThreatMin !== undefined
      ? Math.max(2, Math.min(20, Math.floor(slot.critThreatMin)))
      : critThreatMin;
    const slotCritMultiplier = slot.critMultiplier !== undefined
      ? Math.max(2, Math.floor(slot.critMultiplier))
      : critMultiplier;
    const slotCritConfirmBonus = slot.critConfirmBonus !== undefined
      ? slot.critConfirmBonus + critConfirmLedger.total
      : totalCritConfirmBonus;
    const slotIsNaturalAttack = slot.isNaturalAttack ?? input.isNaturalAttack;
    const slotAttackerDrTraits = slot.attackerDrTraits ?? input.attackerDrTraits;
    const slotAttackerAlignmentSubtypes = slot.attackerAlignmentSubtypes ?? input.attackerAlignmentSubtypes;
    const slotOnHitConditions = slot.onHitConditions ?? input.onHitConditions ?? [];
    const slotOnCritConditions = slot.onCritConditions ?? input.onCritConditions ?? [];
    const slotSelfBacklashFormula = slot.selfBacklashFormula ?? input.selfBacklashFormula;
    const slotIgnoresArmorAndShieldAC = slot.ignoresArmorAndShieldAC ?? input.ignoresArmorAndShieldAC;
    const slotCannotHarmConstructsOrUndead = slot.cannotHarmConstructsOrUndead ?? input.cannotHarmConstructsOrUndead;
    const slotExtraMults = slot.extraDamageMultipliers ?? input.extraDamageMultipliers ?? [];

    const slotPrimaryEnh = slot.enhancementBonus ?? input.enhancementBonus;
    const slotPrimaryTraits = slot.drBypassTraits ?? slot.traits ?? input.traits;
    const slotIgnoresDR = Boolean(
      slot.ignoresDR
      ?? input.ignoresDR
      ?? (slotPrimaryTraits ?? []).some((t) => {
        const norm = String(t).trim().toLowerCase();
        return norm === "bypass-all-dr" || norm === "all-dr";
      }),
    );
    const slotPrimaryAdamantine = slot.isActualAdamantine ?? input.isActualAdamantine;
    const slotPrimaryMagical = slot.isMagical ?? input.isMagical;
    const slotPrimaryInstances = sanitizeVitalStrikeInstances(
      applyDamageDelta(slotRawDamageInstances, slot.damageBonusDelta),
      vitalStrikeAllowed,
    );
    const slotPrimaryDamageType =
      slotPrimaryInstances.find((d) => d.category === "weapon-base")?.damageType ??
      slotPrimaryInstances[0]?.damageType ??
      primaryDamageType;
    // Per-slot Power Attack grip scaling on heterogeneous full attacks (e.g., 2H primary + secondary natural bite or off-hand TWF).
    const slotEffectiveGrip = resolveSlotEffectiveGrip(slot, input, hasManufacturedSlot, totalNaturalSlots);
    const slotDamageModifiers: readonly PredicatedDamageModifier[] = powerAttackActive
      ? combinedDamageModifiers.map((mod) =>
          mod.sourceTag === "stance:power-attack:dmg"
            ? { ...mod, value: powerAttackDamageForGrip(slotEffectiveGrip, powerAttackScaleTier) }
            : mod,
        )
      : combinedDamageModifiers;
    const slotHasPrecisionCapability = slot.damageInstances !== undefined
      ? hasEligiblePrecisionDamage(slotPrimaryInstances, slotDamageModifiers, rollContext)
      : hasPrecisionCapability;
    const rollBacklashIfActive = (
      stepLabel: string,
      connects: boolean,
      rec: RecordedAttackDice | undefined,
      entry: { selfBacklashDice?: number[] },
    ) => rollBacklashForFormula(slotSelfBacklashFormula, stepLabel, connects, rec, entry);

    const slotHasGhostTouch = (slot.drBypassTraits !== undefined || slot.traits !== undefined || slot.damageInstances !== undefined)
      ? computeEffectiveBypassTraits({
        parts: slotPrimaryInstances.map((d) => ({
          amount: 1,
          damageType: d.damageType,
          secondaryDamageTypes: d.secondaryDamageTypes,
        })),
        enhancementBonus: slotPrimaryEnh,
        traits: slotPrimaryTraits,
        isActualAdamantine: slotPrimaryAdamantine,
        isNaturalAttack: slotIsNaturalAttack,
        isWeaponAttack,
        attackerDrTraits: slotAttackerDrTraits,
        attackerAlignmentSubtypes: slotAttackerAlignmentSubtypes,
        isMagical: slotPrimaryMagical,
        isSpellOrSupernatural: input.isSpellOrSupernatural,
      }).has("ghostTouch")
      : hasGhostTouch;
    const slotTargetCritImmune = hasTarget
      ? Boolean(currentDefense.immuneCritical)
        || Boolean(currentDefense.swarmSize)
        || (Boolean(currentDefense.incorporeal) && !slotHasGhostTouch)
      : false;
    const slotSecEnh = slot.manyshotSecondaryEnhancementBonus ?? slotPrimaryEnh;
    const slotSecTraits = slot.manyshotSecondaryTraits ?? slotPrimaryTraits;
    const slotSecAdamantine = slot.manyshotSecondaryIsActualAdamantine ?? slotPrimaryAdamantine;
    const slotSecMagical = slot.manyshotSecondaryIsMagical ?? slotPrimaryMagical;
    const slotSecInstances = sanitizeVitalStrikeInstances(
      applyDamageDelta(
        slotRawDamageInstances.filter((d) => d.category !== "precision"),
        slot.manyshotSecondaryDamageBonusDelta ?? slot.damageBonusDelta,
      ),
      false,
    );

    // ------------------------------------------------------------------
    // Firearm Misfire & Broken Explosion Check BEFORE Hit Check (UC pp. 136-137)
    // ------------------------------------------------------------------
    if (input.firearmSpec && !input.firearmSpec.isScatter) {
      const effectiveMisfire = Math.max(
        0,
        Math.floor(input.firearmSpec.baseMisfire)
          + (firearmBrokenState ? 4 : 0)
          + (input.firearmSpec.alchemicalCartridge ? 1 : 0),
      );
      if (naturalRoll <= effectiveMisfire) {
        firearmMisfiredAny = true;
        missCount += 1;
        let misfireResult: FirearmMisfireResult;
        if (!firearmBrokenState) {
          firearmBrokenState = true;
          firearmBecameBrokenAny = true;
          misfireResult = {
            misfired: true,
            effectiveMisfire,
            becameBroken: true,
            exploded: false,
          };
        } else if (input.firearmSpec.era === "early") {
          firearmExplodedAny = true;
          const expFormula = input.firearmSpec.explosionFormula
            ?? slotPrimaryInstances[0]?.formula
            ?? "1d8";
          const rolledExp = rollDiceFormula(expFormula, rng, `${label}:misfire-explosion`);
          misfireResult = {
            misfired: true,
            effectiveMisfire,
            becameBroken: false,
            exploded: true,
            explosionDamage: Math.max(1, Math.floor(rolledExp.total)),
            explosionSaveDc: 12,
            explosionRadiusFt: 5,
          };
        } else {
          // Advanced firearms do not explode when misfiring while broken (UC p. 136).
          misfireResult = {
            misfired: true,
            effectiveMisfire,
            becameBroken: false,
            exploded: false,
          };
        }

        attacks.push({
          index: i,
          label,
          isManyshot,
          arrowCount: isManyshot ? 2 : 1,
          naturalRoll,
          isNaturalOne,
          isNaturalTwenty: false,
          attackBonus,
          iterativePenalty,
          totalAttack,
          defenseKind: hasTarget ? defenseKind : null,
          targetDefenseValue: null,
          margin: null,
          hitStatus: "miss",
          concealment: null,
          mirrorImage: null,
          critConfirm: null,
          fortification: null,
          damage: null,
          manyshotSecondaryDamage: null,
          finalHpDamage: 0,
          rawRolledDamage: 0,
          untargetedCritDamage: null,
          misfire: misfireResult,
          triggeredConditions: [],
        });
        continue;
      }
    }

    // ------------------------------------------------------------------
    // Zero-Target Theater-of-the-Mind Fallback
    // ------------------------------------------------------------------
    if (!hasTarget) {
      const threatened = !input.disableCrits
        && input.attackKind !== "maneuver"
        && !isNaturalOne
        && (isNaturalTwenty || naturalRoll >= slotCritThreatMin);
      let critConfirm: CritConfirmCheckResult | null = null;
      if (threatened) {
        const confirmNat = typeof replayRec?.critConfirmD20 === "number"
          ? Math.max(1, Math.min(20, Math.floor(replayRec.critConfirmD20)))
          : rng.rollDie(20, `${label}:crit-confirm`);
        recEntry.critConfirmD20 = confirmNat;
        critConfirm = {
          threatened: true,
          naturalRoll: confirmNat,
          confirmBonus: slotCritConfirmBonus,
          total: confirmNat + attackBonus + slotCritConfirmBonus,
          confirmed: false,
          blockedReason: "untargeted",
        };
      }

      const hasDamageInstances = slotRawDamageInstances.length > 0;
      const normalChargeMult = slotExtraMults.length > 0
        ? composeAdditiveDamageMultiplier(1, ...slotExtraMults)
        : 1;
      const normalInstancesForRoll = normalChargeMult > 1
        ? slotPrimaryInstances.filter((inst) => inst.category !== "crit-burst")
        : slotPrimaryInstances;
      const primaryDmgBucket: number[] = [];
      const primaryDmgByKey: Record<string, number[]> = {};
      const normalDamage = isNaturalOne || !hasDamageInstances
        ? null
        : resolveDamagePipeline({
            instances: normalInstancesForRoll,
            targetDefense: {},
            isCritical: false,
            critMultiplier: 1,
            nonCritMultiplier: normalChargeMult,
            enhancementBonus: slotPrimaryEnh,
            traits: slotPrimaryTraits,
            isActualAdamantine: slotPrimaryAdamantine,
            isNaturalAttack: slotIsNaturalAttack,
            attackerDrTraits: slotAttackerDrTraits,
            attackerAlignmentSubtypes: slotAttackerAlignmentSubtypes,
            isMagical: slotPrimaryMagical,
            isSpellOrSupernatural: input.isSpellOrSupernatural,
            isWeaponAttack,
            isAreaEffect: input.isAreaEffect,
            isRanged,
            ignoresDR: input.ignoresDR,
            ignoresHardness: input.ignoresHardness,
            damageModifiers: slotDamageModifiers,
            rollContext,
            primaryDamageType: slotPrimaryDamageType,
            gmPrivacyMode: false,
            rng: makeScopedDamageRng(replayRec?.damageDiceByKey ? undefined : replayRec?.damageDice, primaryDmgBucket),
            replayDiceByKey: replayRec?.damageDiceByKey,
            recordedDiceByKey: primaryDmgByKey,
          });
      if (Object.keys(primaryDmgByKey).length > 0) {
        recEntry.damageDiceByKey = primaryDmgByKey;
      } else if (primaryDmgBucket.length > 0) {
        recEntry.damageDice = primaryDmgBucket;
      }

      let secondaryDamage: DamageApplicationResult | null = null;
      if (!isNaturalOne && isManyshot && hasDamageInstances) {
        const secDmgBucket: number[] = [];
        const secDmgByKey: Record<string, number[]> = {};
        secondaryDamage = resolveDamagePipeline({
          instances: slotSecInstances,
          targetDefense: {},
          isCritical: false,
          critMultiplier: 1,
          enhancementBonus: slotSecEnh,
          traits: slotSecTraits,
          isActualAdamantine: slotSecAdamantine,
          isNaturalAttack: slotIsNaturalAttack,
          attackerDrTraits: slotAttackerDrTraits,
          attackerAlignmentSubtypes: slotAttackerAlignmentSubtypes,
          isMagical: slotSecMagical,
          isSpellOrSupernatural: input.isSpellOrSupernatural,
          isWeaponAttack,
          isAreaEffect: input.isAreaEffect,
          isRanged,
          damageModifiers: slotDamageModifiers.filter((m) => !m.isPrecision),
          rollContext,
          primaryDamageType: slotPrimaryDamageType,
          gmPrivacyMode: false,
          rng: makeScopedDamageRng(replayRec?.manyshotSecondaryDamageDiceByKey ? undefined : replayRec?.manyshotSecondaryDamageDice, secDmgBucket),
          replayDiceByKey: replayRec?.manyshotSecondaryDamageDiceByKey,
          recordedDiceByKey: secDmgByKey,
        });
        if (Object.keys(secDmgByKey).length > 0) {
          recEntry.manyshotSecondaryDamageDiceByKey = secDmgByKey;
        } else if (secDmgBucket.length > 0) {
          recEntry.manyshotSecondaryDamageDice = secDmgBucket;
        }
      }

      const untargetedCritBucket: number[] = [];
      const untargetedCritByKey: Record<string, number[]> = {};
      const untargetedCritDamage = threatened && hasDamageInstances
        ? resolveDamagePipeline({
            instances: slotPrimaryInstances,
            targetDefense: {},
            isCritical: true,
            critMultiplier: slotCritMultiplier,
            nonCritMultiplier: normalChargeMult,
            enhancementBonus: slotPrimaryEnh,
            traits: slotPrimaryTraits,
            isActualAdamantine: slotPrimaryAdamantine,
            isNaturalAttack: slotIsNaturalAttack,
            attackerDrTraits: slotAttackerDrTraits,
            attackerAlignmentSubtypes: slotAttackerAlignmentSubtypes,
            isMagical: slotPrimaryMagical,
            isSpellOrSupernatural: input.isSpellOrSupernatural,
            isWeaponAttack,
            isAreaEffect: input.isAreaEffect,
            isRanged,
            damageModifiers: slotDamageModifiers,
            rollContext,
            primaryDamageType: slotPrimaryDamageType,
            gmPrivacyMode: false,
            rng: makeScopedDamageRng(replayRec?.untargetedCritDamageDiceByKey ? undefined : replayRec?.untargetedCritDamageDice, untargetedCritBucket),
            replayDiceByKey: replayRec?.untargetedCritDamageDiceByKey,
            recordedDiceByKey: untargetedCritByKey,
          })
        : null;
      if (Object.keys(untargetedCritByKey).length > 0) {
        recEntry.untargetedCritDamageDiceByKey = untargetedCritByKey;
      } else if (untargetedCritBucket.length > 0) {
        recEntry.untargetedCritDamageDice = untargetedCritBucket;
      }

      const stepRaw =
        (normalDamage?.totalRawDamage ?? 0) + (secondaryDamage?.totalRawDamage ?? 0);
      const stepFinal =
        (normalDamage?.finalHpDamage ?? 0) + (secondaryDamage?.finalHpDamage ?? 0);
      totalRawDamage += stepRaw;
      totalFinalHpDamage += stepFinal;
      if (isNaturalOne) {
        missCount += 1;
      }

      const stepConditions = !isNaturalOne ? [...slotOnHitConditions] : [];
      allTriggeredConditions.push(...stepConditions);
      const splashOutcome = buildSplashOutcome(!isNaturalOne);

      attacks.push({
        index: i,
        label,
        isManyshot,
        arrowCount: isManyshot ? 2 : 1,
        naturalRoll,
        isNaturalOne,
        isNaturalTwenty,
        attackBonus,
        iterativePenalty,
        totalAttack,
        defenseKind: null,
        targetDefenseValue: null,
        margin: null,
        hitStatus: isNaturalOne ? "miss" : "untargeted",
        concealment: null,
        mirrorImage: null,
        critConfirm,
        fortification: null,
        damage: normalDamage,
        manyshotSecondaryDamage: secondaryDamage,
        finalHpDamage: stepFinal,
        rawRolledDamage: stepRaw,
        untargetedCritDamage,
        ...(splashOutcome ? { splashOutcome } : {}),
        ...rollBacklashIfActive(label, !isNaturalOne, replayRec, recEntry),
        triggeredConditions: stepConditions,
      });
      continue;
    }

    // ------------------------------------------------------------------
    // Target-Aware Stage-5 Resolution
    // ------------------------------------------------------------------
    const resolvedDef = resolveTargetDefenseValue(target, defenseKind, {
      isIncorporealAttack: input.isIncorporealAttack,
      ignoresArmorAndShieldAC: slotIgnoresArmorAndShieldAC,
    });
    let targetDefenseValue = resolvedDef.value;
    if (normalizedManeuverKind === "aid-another") {
      targetDefenseValue = 10;
    } else if (normalizedManeuverKind === "feint" && (target.bab !== undefined || target.senseMotiveTotal !== undefined)) {
      const babDc = 10 + Math.floor(target.bab ?? 0) + Math.floor(target.wisMod ?? 0);
      const smDc = 10 + Math.floor(target.senseMotiveTotal ?? 0);
      targetDefenseValue = Math.max(babDc, smDc);
    } else if (tripLegBonusEval && !tripLegBonusEval.immuneToTrip) {
      targetDefenseValue += tripLegBonusEval.cmdBonus;
    }
    const margin = totalAttack - targetDefenseValue;
    const brilliantEnergyMeta = slotIgnoresArmorAndShieldAC
      ? { brilliantEnergyIgnoredAc: resolvedDef.brilliantEnergyIgnoredAc }
      : {};

    // 0. Brilliant Energy passes harmlessly through constructs and undead (CRB p. 469)
    if (slotCannotHarmConstructsOrUndead && isConstructOrUndeadTarget(target)) {
      missCount += 1;
      attacks.push({
        index: i,
        label,
        isManyshot,
        arrowCount: isManyshot ? 2 : 1,
        naturalRoll,
        isNaturalOne,
        isNaturalTwenty,
        attackBonus,
        iterativePenalty,
        totalAttack,
        defenseKind: resolvedDef.effectiveKind,
        targetDefenseValue,
        margin,
        hitStatus: "miss",
        concealment: null,
        mirrorImage: null,
        critConfirm: null,
        fortification: null,
        damage: null,
        manyshotSecondaryDamage: null,
        finalHpDamage: 0,
        rawRolledDamage: 0,
        untargetedCritDamage: null,
        brilliantEnergyImmune: true,
        ...rollBacklashIfActive(label, false, replayRec, recEntry),
        triggeredConditions: [],
      });
      continue;
    }

    // 0b. Legless/Flying Trip Immunity (CRB p. 199) & Swarm Combat Maneuver Immunity (Bestiary p. 315)
    if (tripLegBonusEval?.immuneToTrip) {
      missCount += 1;
      attacks.push({
        index: i,
        label,
        isManyshot,
        arrowCount: isManyshot ? 2 : 1,
        naturalRoll,
        isNaturalOne,
        isNaturalTwenty,
        attackBonus,
        iterativePenalty,
        totalAttack,
        defenseKind: resolvedDef.effectiveKind,
        targetDefenseValue,
        margin,
        hitStatus: "miss",
        concealment: null,
        mirrorImage: null,
        critConfirm: null,
        fortification: null,
        damage: null,
        manyshotSecondaryDamage: null,
        finalHpDamage: 0,
        rawRolledDamage: 0,
        untargetedCritDamage: null,
        ...rollBacklashIfActive(label, false, replayRec, recEntry),
        triggeredConditions: [],
      });
      continue;
    }
    if (input.attackKind === "maneuver" && currentDefense.swarmSize) {
      const normalizedManeuver = String(input.maneuverType ?? input.actionName ?? "")
        .trim()
        .toLowerCase()
        .replace(/[\s_]+/g, "-");
      const swarmImmuneManeuver = SWARM_IMMUNE_COMBAT_MANEUVERS.some(
        (m) => normalizedManeuver === m || normalizedManeuver.includes(m),
      );
      if (swarmImmuneManeuver) {
        missCount += 1;
        attacks.push({
          index: i,
          label,
          isManyshot,
          arrowCount: isManyshot ? 2 : 1,
          naturalRoll,
          isNaturalOne,
          isNaturalTwenty,
          attackBonus,
          iterativePenalty,
          totalAttack,
          defenseKind: resolvedDef.effectiveKind,
          targetDefenseValue,
          margin,
          hitStatus: "miss",
          concealment: null,
          mirrorImage: null,
          critConfirm: null,
          fortification: null,
          damage: null,
          manyshotSecondaryDamage: null,
          finalHpDamage: 0,
          rawRolledDamage: 0,
          untargetedCritDamage: null,
          ...rollBacklashIfActive(label, false, replayRec, recEntry),
          triggeredConditions: [],
        });
        continue;
      }
    }

    // 1. Natural 1 Auto-Miss
    if (isNaturalOne) {
      missCount += 1;
      const splashMiss = buildSplashOutcome(false);
      attacks.push({
        index: i,
        label,
        isManyshot,
        arrowCount: isManyshot ? 2 : 1,
        naturalRoll,
        isNaturalOne: true,
        isNaturalTwenty: false,
        attackBonus,
        iterativePenalty,
        totalAttack,
        defenseKind: resolvedDef.effectiveKind,
        targetDefenseValue,
        margin,
        hitStatus: "miss",
        concealment: null,
        mirrorImage: null,
        critConfirm: null,
        fortification: null,
        damage: null,
        manyshotSecondaryDamage: null,
        finalHpDamage: 0,
        rawRolledDamage: 0,
        untargetedCritDamage: null,
        ...(splashMiss ? { splashOutcome: splashMiss } : {}),
        ...brilliantEnergyMeta,
        ...rollBacklashIfActive(label, false, replayRec, recEntry),
        triggeredConditions: [],
      });
      continue;
    }

    // 1B. CombatReactionTrigger: Swashbuckler Opportune Parry & Riposte + generic ActionTrigger reactions
    const firedReactions: EvaluatedActionTrigger[] = input.defenderActionTriggers
      ? evaluateActionTriggers(
        input.defenderActionTriggers.rules,
        "on-attack-roll",
        rollContext,
        {
          weapon: input.defenderActionTriggers.weapon,
          resourcePools: input.defenderActionTriggers.resourcePools,
        },
      )
      : [];
    let parryReaction: OpportuneParryResult | null = null;
    if (
      input.attackKind === "melee"
      && input.defenderParryReaction
      && (i === 0 || (parryPanacheRemaining > 0 && parryAoosRemaining > 0))
    ) {
      const parryD20 =
        input.defenderParryReaction.parryD20Rolls?.[i]
        ?? input.defenderParryReaction.parryD20Roll
        ?? rng.rollDie(20, `${label}:parry`);
      parryReaction = evaluateOpportuneParryAndRiposte({
        ...input.defenderParryReaction,
        panacheRemaining: parryPanacheRemaining,
        aoosRemaining: parryAoosRemaining,
        immediateActionAvailable: parryImmediateAvailable,
        parryD20Roll: parryD20,
        incomingAttackTotal: totalAttack,
      });
      parryPanacheRemaining = parryReaction.panacheRemainingAfter;
      parryAoosRemaining = parryReaction.aoosRemainingAfter;
      if (parryReaction.riposteEligible) {
        parryImmediateAvailable = false;
      }
      if (parryReaction.attackNegated) {
        missCount += 1;
        attacks.push({
          index: i,
          label,
          isManyshot,
          arrowCount: isManyshot ? 2 : 1,
          naturalRoll,
          isNaturalOne: false,
          isNaturalTwenty,
          attackBonus,
          iterativePenalty,
          totalAttack,
          defenseKind: resolvedDef.effectiveKind,
          targetDefenseValue,
          margin,
          hitStatus: "miss",
          concealment: null,
          mirrorImage: null,
          critConfirm: null,
          fortification: null,
          damage: null,
          manyshotSecondaryDamage: null,
          finalHpDamage: 0,
          rawRolledDamage: 0,
          untargetedCritDamage: null,
          parryReaction,
          ...(firedReactions.length > 0 ? { firedReactions } : {}),
          ...brilliantEnergyMeta,
          ...rollBacklashIfActive(label, false, replayRec, recEntry),
          triggeredConditions: [],
        });
        continue;
      }
    }

    // 2. AC / Touch / FF / CMD Comparison (Natural 20 Auto-Hits)
    const hitsDefense = isNaturalTwenty || totalAttack >= targetDefenseValue;

    if (!hitsDefense) {
      // Exact PF1e Mirror Image near-miss rule (CRB p. 314): missing by <= 5 pops a figment!
      const missBy = targetDefenseValue - totalAttack;
      if (mirrorImagesRemaining > 0 && effectiveCanSeeFigments && missBy > 0 && missBy <= 5) {
        const before = mirrorImagesRemaining;
        mirrorImagesRemaining -= 1;
        mirrorImagesPopped += 1;
        attacks.push({
          index: i,
          label,
          isManyshot,
          arrowCount: isManyshot ? 2 : 1,
          naturalRoll,
          isNaturalOne: false,
          isNaturalTwenty: false,
          attackBonus,
          iterativePenalty,
          totalAttack,
          defenseKind: resolvedDef.effectiveKind,
          targetDefenseValue,
          margin,
          hitStatus: "mirror-image-popped",
          concealment: null,
          mirrorImage: {
            imagesBefore: before,
            imagesAfter: mirrorImagesRemaining,
            roll: null,
            dieSides: null,
            popped: true,
            popReason: "near-miss",
          },
          critConfirm: null,
          fortification: null,
          damage: null,
          manyshotSecondaryDamage: null,
          finalHpDamage: 0,
          rawRolledDamage: 0,
          untargetedCritDamage: null,
          ...brilliantEnergyMeta,
          ...rollBacklashIfActive(label, false, replayRec, recEntry),
          triggeredConditions: [],
        });
        continue;
      }

      missCount += 1;
      const splashMiss = buildSplashOutcome(false);
      attacks.push({
        index: i,
        label,
        isManyshot,
        arrowCount: isManyshot ? 2 : 1,
        naturalRoll,
        isNaturalOne: false,
        isNaturalTwenty: false,
        attackBonus,
        iterativePenalty,
        totalAttack,
        defenseKind: resolvedDef.effectiveKind,
        targetDefenseValue,
        margin,
        hitStatus: "miss",
        concealment: null,
        mirrorImage: null,
        critConfirm: null,
        fortification: null,
        damage: null,
        manyshotSecondaryDamage: null,
        finalHpDamage: 0,
        rawRolledDamage: 0,
        untargetedCritDamage: null,
        ...(splashMiss ? { splashOutcome: splashMiss } : {}),
        ...brilliantEnergyMeta,
        ...rollBacklashIfActive(label, false, replayRec, recEntry),
        triggeredConditions: [],
      });
      continue;
    }

    // 3. Concealment Miss Chance (CRB p. 185) + Melee Blind-Fight Reroll (CRB p. 118)
    let concealment: ConcealmentCheckResult | null = null;
    if (effectiveConcealment > 0) {
      const concSeq = replayRec?.concealmentRolls;
      const roll1 = concSeq && concSeq.length > 0
        ? Math.max(1, Math.min(100, Math.floor(concSeq[0]!)))
        : rng.rollDie(100, `${label}:concealment`);
      let missed = roll1 <= effectiveConcealment;
      let reroll: number | null = null;
      recEntry.concealmentRolls = [roll1];

      if (missed && toggles.blindFight && isMelee) {
        reroll = concSeq && concSeq.length > 1
          ? Math.max(1, Math.min(100, Math.floor(concSeq[1]!)))
          : rng.rollDie(100, `${label}:concealment-blind-fight`);
        recEntry.concealmentRolls.push(reroll);
        missed = reroll <= effectiveConcealment;
      }

      concealment = {
        requiredPercent: effectiveConcealment,
        roll: roll1,
        blindFightReroll: reroll,
        missed,
      };

      if (missed) {
        missCount += 1;
        attacks.push({
          index: i,
          label,
          isManyshot,
          arrowCount: isManyshot ? 2 : 1,
          naturalRoll,
          isNaturalOne: false,
          isNaturalTwenty,
          attackBonus,
          iterativePenalty,
          totalAttack,
          defenseKind: resolvedDef.effectiveKind,
          targetDefenseValue,
          margin,
          hitStatus: "concealment-miss",
          concealment,
          mirrorImage: null,
          critConfirm: null,
          fortification: null,
          damage: null,
          manyshotSecondaryDamage: null,
          finalHpDamage: 0,
          rawRolledDamage: 0,
          untargetedCritDamage: null,
          ...brilliantEnergyMeta,
          ...rollBacklashIfActive(label, false, replayRec, recEntry),
          triggeredConditions: [],
        });
        continue;
      }
    }

    // 4. Mirror Image Hit Selection (CRB p. 314): roll 1d(images + 1); 1 = real target, >1 = figment
    let mirrorImage: MirrorImageCheckResult | null = null;
    if (mirrorImagesRemaining > 0 && effectiveCanSeeFigments) {
      const before = mirrorImagesRemaining;
      const dieSides = before + 1;
      const imgRoll = typeof replayRec?.mirrorImageRoll === "number"
        ? Math.max(1, Math.min(dieSides, Math.floor(replayRec.mirrorImageRoll)))
        : rng.rollDie(dieSides, `${label}:mirror-image`);
      recEntry.mirrorImageRoll = imgRoll;
      const popped = imgRoll > 1;
      if (popped) {
        mirrorImagesRemaining -= 1;
        mirrorImagesPopped += 1;
        mirrorImage = {
          imagesBefore: before,
          imagesAfter: mirrorImagesRemaining,
          roll: imgRoll,
          dieSides,
          popped: true,
          popReason: "hit-figment",
        };
        attacks.push({
          index: i,
          label,
          isManyshot,
          arrowCount: isManyshot ? 2 : 1,
          naturalRoll,
          isNaturalOne: false,
          isNaturalTwenty,
          attackBonus,
          iterativePenalty,
          totalAttack,
          defenseKind: resolvedDef.effectiveKind,
          targetDefenseValue,
          margin,
          hitStatus: "mirror-image-popped",
          concealment,
          mirrorImage,
          critConfirm: null,
          fortification: null,
          damage: null,
          manyshotSecondaryDamage: null,
          finalHpDamage: 0,
          rawRolledDamage: 0,
          untargetedCritDamage: null,
          ...brilliantEnergyMeta,
          ...rollBacklashIfActive(label, false, replayRec, recEntry),
          triggeredConditions: [],
        });
        continue;
      }

      mirrorImage = {
        imagesBefore: before,
        imagesAfter: before,
        roll: imgRoll,
        dieSides,
        popped: false,
        popReason: null,
      };
    }

    // 5. Critical Threat & Confirmation Roll (CRB p. 198: Combat Maneuvers NEVER threaten critical hits!)
    const threatened = !input.disableCrits
      && input.attackKind !== "maneuver"
      && (isNaturalTwenty || naturalRoll >= slotCritThreatMin);
    let critConfirm: CritConfirmCheckResult | null = null;
    let critConfirmed = false;

    if (threatened) {
      if (slotTargetCritImmune) {
        critConfirm = {
          threatened: true,
          naturalRoll: null,
          confirmBonus: slotCritConfirmBonus,
          total: null,
          confirmed: false,
          blockedReason: "immune-critical",
        };
      } else {
        const confirmNat = typeof replayRec?.critConfirmD20 === "number"
          ? Math.max(1, Math.min(20, Math.floor(replayRec.critConfirmD20)))
          : rng.rollDie(20, `${label}:crit-confirm`);
        recEntry.critConfirmD20 = confirmNat;
        const confirmTotal = confirmNat + attackBonus + slotCritConfirmBonus;
        const confirmed =
          confirmNat === 20 || (confirmNat !== 1 && confirmTotal >= targetDefenseValue);
        critConfirmed = confirmed;
        critConfirm = {
          threatened: true,
          naturalRoll: confirmNat,
          confirmBonus: slotCritConfirmBonus,
          total: confirmTotal,
          confirmed,
          blockedReason: confirmed ? "none" : "failed-confirm",
        };
      }
    }

    // 6. Concealment blocks Sneak Attack / Precision unless bypassed (CRB p. 68)
    let suppressPrecision = false;
    let precisionSuppressionReason: string | undefined;
    if (effectiveConcealment > 0 && !input.canPrecisionThroughConcealment) {
      suppressPrecision = true;
      precisionSuppressionReason = "target has concealment";
    }

    // 7. Fortification (25% / 50% / 75% / 100%, CRB p. 469) negates Critical Hits AND Sneak Attack
    let fortification: FortificationCheckResult | null = null;
    const fortificationRelevant = critConfirmed || (slotHasPrecisionCapability && !suppressPrecision);
    if (fortificationPercent > 0 && fortificationRelevant) {
      const fortRoll = typeof replayRec?.fortificationRoll === "number"
        ? Math.max(1, Math.min(100, Math.floor(replayRec.fortificationRoll)))
        : rng.rollDie(100, `${label}:fortification`);
      recEntry.fortificationRoll = fortRoll;
      const negated = fortRoll <= fortificationPercent;
      fortification = {
        fortificationPercent,
        roll: fortRoll,
        negated,
      };

      if (negated) {
        if (critConfirmed && critConfirm) {
          critConfirmed = false;
          critConfirm = {
            ...critConfirm,
            confirmed: false,
            blockedReason: "fortification",
          };
        }
        suppressPrecision = true;
        precisionSuppressionReason = `negated by Fortification (${fortificationPercent}%)`;
      }
    }

    const hitStatus: DetailedHitStatus = critConfirmed ? "critical-hit" : "hit";
    hitCount += 1;
    if (critConfirmed) {
      critCount += 1;
    }

    const stepConditions: ActionConditionSpec[] = [
      ...slotOnHitConditions,
      ...(critConfirmed ? slotOnCritConditions : []),
    ];
    allTriggeredConditions.push(...stepConditions);
    const splashHit = buildSplashOutcome(true);

    // Effective PF1e additive damage multiplier (CRB p. 12: Lance Charge x2 + Spirited Charge x2 = x3; + x3 crit = x5).
    // Keep non-critical charge multipliers (`nonCritMultiplier`) strictly separate from `isCritical` so
    // `immuneCritical` NEVER strips Mounted Spirited Charge damage!
    const chargeNonCritMult = slotExtraMults.length > 0
      ? composeAdditiveDamageMultiplier(1, ...slotExtraMults)
      : 1;
    const effectivePrimaryInstances = !critConfirmed && chargeNonCritMult > 1
      ? slotPrimaryInstances.filter((inst) => inst.category !== "crit-burst")
      : slotPrimaryInstances;

    // 8. Damage Resolution (Clustered Shots vs Immediate Per-Hit Defense Pipeline)
    if (clusteredShotsApplied) {
      const primaryByKey: Record<string, number[]> = {};
      recEntry.damageDiceByKey = primaryByKey;
      if (isManyshot) {
        const secByKey: Record<string, number[]> = {};
        recEntry.manyshotSecondaryDamageDiceByKey = secByKey;
        // PF1e CRB p. 130: Arrow 1 gets crit & precision; Arrow 2 gets weapon + elemental only.
        clusteredHits.push({
          hitLabel: `${label} (Arrow 1)`,
          instances: effectivePrimaryInstances,
          isCritical: critConfirmed,
          critMultiplier: critConfirmed ? slotCritMultiplier : 1,
          nonCritMultiplier: chargeNonCritMult,
          suppressPrecision,
          precisionSuppressionReason,
          damageModifiers: slotDamageModifiers,
          traits: slotPrimaryTraits,
          enhancementBonus: slotPrimaryEnh,
          isActualAdamantine: slotPrimaryAdamantine,
          isMagical: slotPrimaryMagical,
          rng: makeScopedDamageRng(replayRec?.damageDiceByKey ? undefined : replayRec?.damageDice, []),
          replayDiceByKey: replayRec?.damageDiceByKey,
          recordedDiceByKey: primaryByKey,
        });
        clusteredHitBypasses.push({
          traits: slotPrimaryTraits ?? [],
          enhancementBonus: slotPrimaryEnh ?? 0,
          isActualAdamantine: slotPrimaryAdamantine,
          isMagical: slotPrimaryMagical,
        });
        clusteredHits.push({
          hitLabel: `${label} (Arrow 2)`,
          instances: slotSecInstances,
          isCritical: false,
          critMultiplier: 1,
          suppressPrecision: true,
          damageModifiers: slotDamageModifiers.filter((m) => !m.isPrecision),
          traits: slotSecTraits,
          enhancementBonus: slotSecEnh,
          isActualAdamantine: slotSecAdamantine,
          isMagical: slotSecMagical,
          rng: makeScopedDamageRng(replayRec?.manyshotSecondaryDamageDiceByKey ? undefined : replayRec?.manyshotSecondaryDamageDice, []),
          replayDiceByKey: replayRec?.manyshotSecondaryDamageDiceByKey,
          recordedDiceByKey: secByKey,
        });
        clusteredHitBypasses.push({
          traits: slotSecTraits ?? [],
          enhancementBonus: slotSecEnh ?? 0,
          isActualAdamantine: slotSecAdamantine,
          isMagical: slotSecMagical,
        });
      } else {
        clusteredHits.push({
          hitLabel: label,
          instances: effectivePrimaryInstances,
          isCritical: critConfirmed,
          critMultiplier: critConfirmed ? slotCritMultiplier : 1,
          nonCritMultiplier: chargeNonCritMult,
          suppressPrecision,
          precisionSuppressionReason,
          damageModifiers: slotDamageModifiers,
          traits: slotPrimaryTraits,
          enhancementBonus: slotPrimaryEnh,
          isActualAdamantine: slotPrimaryAdamantine,
          isMagical: slotPrimaryMagical,
          rng: makeScopedDamageRng(replayRec?.damageDiceByKey ? undefined : replayRec?.damageDice, []),
          replayDiceByKey: replayRec?.damageDiceByKey,
          recordedDiceByKey: primaryByKey,
        });
        clusteredHitBypasses.push({
          traits: slotPrimaryTraits ?? [],
          enhancementBonus: slotPrimaryEnh ?? 0,
          isActualAdamantine: slotPrimaryAdamantine,
          isMagical: slotPrimaryMagical,
        });
      }

      attacks.push({
        index: i,
        label,
        isManyshot,
        arrowCount: isManyshot ? 2 : 1,
        naturalRoll,
        isNaturalOne: false,
        isNaturalTwenty,
        attackBonus,
        iterativePenalty,
        totalAttack,
        defenseKind: resolvedDef.effectiveKind,
        targetDefenseValue,
        margin,
        hitStatus,
        concealment,
        mirrorImage,
        critConfirm,
        fortification,
        damage: null,
        manyshotSecondaryDamage: null,
        finalHpDamage: 0,
        rawRolledDamage: 0,
        untargetedCritDamage: null,
        ...(splashHit ? { splashOutcome: splashHit } : {}),
        ...(parryReaction ? { parryReaction } : {}),
        ...(firedReactions.length > 0 ? { firedReactions } : {}),
        ...brilliantEnergyMeta,
        ...rollBacklashIfActive(label, true, replayRec, recEntry),
        triggeredConditions: stepConditions,
      });
    } else if (slotRawDamageInstances.length === 0) {
      attacks.push({
        index: i,
        label,
        isManyshot,
        arrowCount: isManyshot ? 2 : 1,
        naturalRoll,
        isNaturalOne: false,
        isNaturalTwenty,
        attackBonus,
        iterativePenalty,
        totalAttack,
        defenseKind: resolvedDef.effectiveKind,
        targetDefenseValue,
        margin,
        hitStatus,
        concealment,
        mirrorImage,
        critConfirm,
        fortification,
        damage: null,
        manyshotSecondaryDamage: null,
        finalHpDamage: 0,
        rawRolledDamage: 0,
        untargetedCritDamage: null,
        ...(splashHit ? { splashOutcome: splashHit } : {}),
        ...(parryReaction ? { parryReaction } : {}),
        ...(firedReactions.length > 0 ? { firedReactions } : {}),
        ...brilliantEnergyMeta,
        ...rollBacklashIfActive(label, true, replayRec, recEntry),
        triggeredConditions: stepConditions,
      });
    } else {
      const primaryDmgBucket: number[] = [];
      const primaryDmgByKey: Record<string, number[]> = {};
      const primaryDamage = resolveDamagePipeline({
        instances: effectivePrimaryInstances,
        targetDefense: currentDefense,
        isCritical: critConfirmed,
        critMultiplier: critConfirmed ? slotCritMultiplier : 1,
        nonCritMultiplier: chargeNonCritMult,
        enhancementBonus: slotPrimaryEnh,
        traits: slotPrimaryTraits,
        isActualAdamantine: slotPrimaryAdamantine,
        isNaturalAttack: slotIsNaturalAttack,
        attackerDrTraits: slotAttackerDrTraits,
        attackerAlignmentSubtypes: slotAttackerAlignmentSubtypes,
        isMagical: slotPrimaryMagical,
        isSpellOrSupernatural: input.isSpellOrSupernatural,
        isWeaponAttack,
        isAreaEffect: input.isAreaEffect,
        isRanged,
        ignoresDR: slotIgnoresDR,
        ignoresHardness: input.ignoresHardness,
        suppressPrecision,
        precisionSuppressionReason,
        damageModifiers: slotDamageModifiers,
        rollContext,
        primaryDamageType: slotPrimaryDamageType,
        gmPrivacyMode,
        rng: makeScopedDamageRng(replayRec?.damageDiceByKey ? undefined : replayRec?.damageDice, primaryDmgBucket),
        replayDiceByKey: replayRec?.damageDiceByKey,
        recordedDiceByKey: primaryDmgByKey,
      });
      if (Object.keys(primaryDmgByKey).length > 0) {
        recEntry.damageDiceByKey = primaryDmgByKey;
      } else if (primaryDmgBucket.length > 0) {
        recEntry.damageDice = primaryDmgBucket;
      }
      currentDefense = primaryDamage.updatedDefenseProfile;
      cumulativePoolUpdates.push(...primaryDamage.poolUpdates);
      allShadowed.push(...primaryDamage.shadowedModifiers);

      let secondaryDamage: DamageApplicationResult | null = null;
      if (isManyshot) {
        const secDmgBucket: number[] = [];
        const secDmgByKey: Record<string, number[]> = {};
        // Non-clustered Manyshot: DR & ER apply separately to Arrow 2; no crit/precision on Arrow 2.
        secondaryDamage = resolveDamagePipeline({
          instances: slotSecInstances,
          targetDefense: currentDefense,
          isCritical: false,
          critMultiplier: 1,
          enhancementBonus: slotSecEnh,
          traits: slotSecTraits,
          isActualAdamantine: slotSecAdamantine,
          isNaturalAttack: slotIsNaturalAttack,
          attackerDrTraits: slotAttackerDrTraits,
          attackerAlignmentSubtypes: slotAttackerAlignmentSubtypes,
          isMagical: slotSecMagical,
          isSpellOrSupernatural: input.isSpellOrSupernatural,
          isWeaponAttack,
          isAreaEffect: input.isAreaEffect,
          isRanged,
          ignoresDR: slotIgnoresDR,
          ignoresHardness: input.ignoresHardness,
          suppressPrecision: true,
          damageModifiers: slotDamageModifiers.filter((m) => !m.isPrecision),
          rollContext,
          primaryDamageType: slotPrimaryDamageType,
          gmPrivacyMode,
          rng: makeScopedDamageRng(replayRec?.manyshotSecondaryDamageDiceByKey ? undefined : replayRec?.manyshotSecondaryDamageDice, secDmgBucket),
          replayDiceByKey: replayRec?.manyshotSecondaryDamageDiceByKey,
          recordedDiceByKey: secDmgByKey,
        });
        if (Object.keys(secDmgByKey).length > 0) {
          recEntry.manyshotSecondaryDamageDiceByKey = secDmgByKey;
        } else if (secDmgBucket.length > 0) {
          recEntry.manyshotSecondaryDamageDice = secDmgBucket;
        }
        currentDefense = secondaryDamage.updatedDefenseProfile;
        cumulativePoolUpdates.push(...secondaryDamage.poolUpdates);
        allShadowed.push(...secondaryDamage.shadowedModifiers);
      }

      const stepRaw =
        primaryDamage.totalRawDamage + (secondaryDamage?.totalRawDamage ?? 0);
      const stepFinal =
        primaryDamage.finalHpDamage + (secondaryDamage?.finalHpDamage ?? 0);
      totalRawDamage += stepRaw;
      totalFinalHpDamage += stepFinal;

      attacks.push({
        index: i,
        label,
        isManyshot,
        arrowCount: isManyshot ? 2 : 1,
        naturalRoll,
        isNaturalOne: false,
        isNaturalTwenty,
        attackBonus,
        iterativePenalty,
        totalAttack,
        defenseKind: resolvedDef.effectiveKind,
        targetDefenseValue,
        margin,
        hitStatus,
        concealment,
        mirrorImage,
        critConfirm,
        fortification,
        damage: primaryDamage,
        manyshotSecondaryDamage: secondaryDamage,
        finalHpDamage: stepFinal,
        rawRolledDamage: stepRaw,
        untargetedCritDamage: null,
        ...(splashHit ? { splashOutcome: splashHit } : {}),
        ...(parryReaction ? { parryReaction } : {}),
        ...(firedReactions.length > 0 ? { firedReactions } : {}),
        ...brilliantEnergyMeta,
        ...rollBacklashIfActive(label, true, replayRec, recEntry),
        triggeredConditions: stepConditions,
      });
    }
  }

  // Finalize Clustered Shots pooled damage resolution against DR ONCE,
  // intersecting DR bypass traits strictly across arrows that ACTUALLY HIT!
  let clusteredDamage: DamageApplicationResult | null = null;
  if (clusteredShotsApplied && clusteredHits.length > 0) {
    const firstHitBypass = clusteredHitBypasses[0];
    const hitTraits = firstHitBypass
      ? firstHitBypass.traits.filter((t) => clusteredHitBypasses.every((b) => b.traits.includes(t)))
      : input.traits;
    const hitEnh = clusteredHitBypasses.length > 0
      ? Math.min(...clusteredHitBypasses.map((b) => b.enhancementBonus))
      : input.enhancementBonus;
    const hasExplicitAdam = clusteredHitBypasses.some((b) => typeof b.isActualAdamantine === "boolean");
    const hitAdam = hasExplicitAdam
      ? clusteredHitBypasses.every((b) => b.isActualAdamantine === true)
      : input.isActualAdamantine;
    const hasExplicitMag = clusteredHitBypasses.some((b) => typeof b.isMagical === "boolean");
    const hitMag = hasExplicitMag
      ? clusteredHitBypasses.every((b) => b.isMagical === true)
      : input.isMagical;

    clusteredDamage = resolveClusteredDamagePipeline({
      hits: clusteredHits,
      targetDefense: currentDefense,
      enhancementBonus: hitEnh,
      traits: hitTraits,
      isActualAdamantine: hitAdam,
      isNaturalAttack: input.isNaturalAttack,
      attackerDrTraits: input.attackerDrTraits,
      attackerAlignmentSubtypes: input.attackerAlignmentSubtypes,
      isMagical: hitMag,
      isSpellOrSupernatural: input.isSpellOrSupernatural,
      isWeaponAttack,
      isAreaEffect: input.isAreaEffect,
      isRanged: true,
      ignoresDR: input.ignoresDR,
      ignoresHardness: input.ignoresHardness,
      rollContext,
      primaryDamageType,
      gmPrivacyMode,
      rng,
    });
    currentDefense = clusteredDamage.updatedDefenseProfile;
    cumulativePoolUpdates.push(...clusteredDamage.poolUpdates);
    allShadowed.push(...clusteredDamage.shadowedModifiers);
    totalRawDamage = clusteredDamage.totalRawDamage;
    totalFinalHpDamage = clusteredDamage.finalHpDamage;
  }

  // Evaluate Wave 7A Universal Monster Rule hit/charge hooks (same-target Rend counter, Grab, Constrict, Trip-on-hit, etc.)
  const umrTriggers: MonsterSpecialAttackResult[] = [];
  if (input.umrHooks) {
    const hooks = input.umrHooks;
    const hitsLanded = attacks.filter((a) => a.hitStatus === "hit" || a.hitStatus === "critical-hit");
    const anyHit = hitsLanded.length > 0;
    if (hooks.pounce) {
      const pRes = evaluateMonsterSpecialAttack({ kind: "pounce", ...hooks.pounce });
      if (pRes) umrTriggers.push(pRes);
    }
    if (hooks.frightfulPresence) {
      const fpRes = evaluateMonsterSpecialAttack({ kind: "frightful-presence", ...hooks.frightfulPresence });
      if (fpRes) umrTriggers.push(fpRes);
    }
    if (hooks.trample) {
      const trRes = evaluateMonsterSpecialAttack({ kind: "trample", ...hooks.trample });
      if (trRes) umrTriggers.push(trRes);
    }
    if (hooks.crush) {
      const crRes = evaluateMonsterSpecialAttack({ kind: "crush", ...hooks.crush });
      if (crRes) umrTriggers.push(crRes);
    }
    if (hooks.breathWeapon) {
      const bwRes = evaluateMonsterSpecialAttack({ kind: "breath-weapon", ...hooks.breathWeapon });
      if (bwRes) umrTriggers.push(bwRes);
    }
    if (anyHit) {
      if (hooks.grab) {
        const gRes = evaluateMonsterSpecialAttack({ kind: "grab", ...hooks.grab });
        if (gRes) umrTriggers.push(gRes);
      }
      if (hooks.constrict) {
        const cRes = evaluateMonsterSpecialAttack({ kind: "constrict", ...hooks.constrict });
        if (cRes) umrTriggers.push(cRes);
      }
      if (hooks.tripOnHit) {
        const tRes = evaluateMonsterSpecialAttack({ kind: "trip-on-hit", hitSucceeded: true, ...hooks.tripOnHit });
        if (tRes) umrTriggers.push(tRes);
      }
      if (hooks.energyDrain) {
        const edRes = evaluateMonsterSpecialAttack({ kind: "energy-drain", ...hooks.energyDrain });
        if (edRes) umrTriggers.push(edRes);
      }
      if (hooks.rake) {
        const rkRes = evaluateMonsterSpecialAttack({ kind: "rake", ...hooks.rake });
        if (rkRes) umrTriggers.push(rkRes);
      }
      if (hooks.swallowWhole) {
        const swRes = evaluateMonsterSpecialAttack({ kind: "swallow-whole", ...hooks.swallowWhole });
        if (swRes) umrTriggers.push(swRes);
      }
      if (hooks.rend) {
        const labelFilter = hooks.rend.qualifyingAttackLabels;
        const qualifyingCount = labelFilter && labelFilter.length > 0
          ? hitsLanded.filter((h) => labelFilter.some((lf) => h.label.toLowerCase().includes(lf.toLowerCase()))).length
          : hitsLanded.length;
        const rendRes = evaluateMonsterSpecialAttack({
          kind: "rend",
          qualifyingHitsThisTurn: qualifyingCount,
          sameTarget: true,
          alreadyTriggeredThisRound: hooks.rend.alreadyTriggeredThisRound,
          damageFormula: hooks.rend.damageFormula,
          strMod: hooks.rend.strMod,
        });
        if (rendRes) umrTriggers.push(rendRes);
      }
    }
  }

  return {
    actionName: input.actionName,
    attackerName: input.attackerName ?? null,
    attackerImg: input.attackerImg ?? null,
    attackKind: input.attackKind,
    hasTarget,
    targetTokenId: target?.tokenId ?? null,
    targetName: target?.name ?? null,
    isFullAttack,
    clusteredShotsApplied,
    gmPrivacyMode,
    attacks,
    clusteredDamage,
    hitCount,
    critCount,
    missCount,
    mirrorImagesPopped,
    finalMirrorImagesRemaining: mirrorImagesRemaining,
    totalRawDamage,
    totalFinalHpDamage,
    cumulativePoolUpdates,
    finalTargetDefense: hasTarget ? currentDefense : null,
    attackLedger,
    shadowedModifiers: allShadowed,
    triggeredConditions: deduplicateConditions(allTriggeredConditions),
    ...(firearmMisfiredAny ? { firearmMisfired: true } : {}),
    ...(firearmBecameBrokenAny ? { firearmBecameBroken: true } : {}),
    ...(firearmExplodedAny ? { firearmExploded: true } : {}),
    ...(input.cleaveMode ? { cleavePenaltyApplied: true } : {}),
    ...(specialSensesResult ? { specialSensesResult } : {}),
    ...(umrTriggers.length > 0 ? { umrTriggers: Object.freeze(umrTriggers) } : {}),
    recordedAttacks: recordedAttacksOut,
  };
}

/**
 * Convenience wrapper for single-attack resolution (`fullAttack: false`).
 */
export function resolveSingleAttack(
  input: Omit<ActionAttackInput, "fullAttack">,
): FullAttackResolutionResult {
  return resolveAction({ ...input, fullAttack: false });
}

/**
 * Converts a targeted `FullAttackResolutionResult` into the phase-1 `ActionResolutionOutcome[]`
 * contract from `module/combat-next/index.ts`.
 */
export function toActionResolutionOutcomes(
  result: FullAttackResolutionResult,
): readonly ActionResolutionOutcome[] {
  if (!result.hasTarget || !result.targetTokenId) {
    return [];
  }
  const targetTokenId = result.targetTokenId;
  return result.attacks.map((atk): ActionResolutionOutcome => {
    const hitStatus: ActionResolutionOutcome["hitStatus"] =
      atk.hitStatus === "untargeted" ? "hit" : atk.hitStatus;
    if (!atk.damage) {
      return { targetTokenId, hitStatus };
    }
    return {
      targetTokenId,
      hitStatus,
      damage: atk.damage.breakdown,
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  PF2e-Style Progressive Disclosure Chat Card Context Builder               */
/* -------------------------------------------------------------------------- */

function statusLabelFor(status: DetailedHitStatus): string {
  switch (status) {
    case "critical-hit":
      return "Critical Hit";
    case "hit":
      return "Hit";
    case "miss":
      return "Miss";
    case "mirror-image-popped":
      return "Mirror Image Popped";
    case "concealment-miss":
      return "Concealment Miss";
    case "untargeted":
      return "Attack Roll";
  }
}

function defenseShortLabel(kind: TargetDefenseKind | null): string {
  switch (kind) {
    case "touch":
      return "Touch AC";
    case "flat-footed":
      return "FF AC";
    case "cmd":
      return "CMD";
    case "ac":
    default:
      return "AC";
  }
}

function formatSigned(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function deduplicateConditions(
  conditions: readonly ActionConditionSpec[],
): readonly ActionConditionSpec[] {
  const seen = new Set<string>();
  const out: ActionConditionSpec[] = [];
  for (const cond of conditions) {
    if (!seen.has(cond.conditionId)) {
      seen.add(cond.conditionId);
      out.push(cond);
    }
  }
  return out;
}

/**
 * Builds the Handlebars render context for `public/templates/chat/attack-next-card.hbs`.
 *
 * Strictly enforces:
 * - Progressive Disclosure & Zero Clutter: crisp default outcomes + collapsed `<details>` audit.
 * - GM Privacy Mode: when `result.gmPrivacyMode` is true and `options.isGM` is false, ALL exact
 *   NPC AC, Touch/FF/CMD, margin, DR, bypass traits, Energy Resistance, Hardness, Fortification %,
 *   Concealment %, and Stoneskin pool values are stripped from every string and field!
 */
export function buildAttackChatCardContext(
  result: FullAttackResolutionResult,
  options: {
    readonly isGM?: boolean;
    readonly targetOwnedByViewer?: boolean;
    readonly targetTokenUuid?: string | null;
    readonly targetNameOverride?: string | null;
    readonly tacticalBanner?: { readonly severity: "ok" | "warning" | "info"; readonly message: string } | null;
    readonly tacticalTags?: readonly string[];
  } = {},
): AttackNextCardContext {
  const isGM = Boolean(options.isGM);
  const targetOwnedByViewer = Boolean(options.targetOwnedByViewer);
  const showDefenseDetails = isGM || !result.gmPrivacyMode;

  const attackRollLines: string[] = [];
  const defenseMathLines: string[] = [];
  const qualitativeLines: string[] = [];
  const damagePartLines: Array<{
    readonly label: string;
    readonly damageType: string;
    readonly rollSummary: string;
    readonly amountText: string;
    readonly tags: readonly string[];
  }> = [];
  const poolUpdateLines: string[] = [];

  const pushDamageAudit = (dmg: DamageApplicationResult): void => {
    const view = showDefenseDetails ? dmg.gmView : dmg.playerView;

    for (const line of view.auditLines) {
      const tags: string[] = [];
      if (line.isPrecision) tags.push("precision");
      if (line.isCritBonus) tags.push("crit");

      const diceText =
        line.formula && line.rolls.length > 0
          ? `${line.formula} [${line.rolls.join(", ")}]`
          : line.formula ?? "flat";

      const amountText =
        showDefenseDetails && line.finalAmount !== null && line.finalAmount !== line.rawAmount
          ? `${line.rawAmount} → ${line.finalAmount}`
          : `${line.rawAmount}`;

      damagePartLines.push({
        label: line.label,
        damageType: line.damageType,
        rollSummary: diceText,
        amountText,
        tags,
      });
    }

    if (showDefenseDetails && view.defenseAudit) {
      const da = view.defenseAudit;
      if (da.drApplied > 0) {
        defenseMathLines.push(
          `${da.drSourceLabel ?? "DR"}: -${da.drApplied} physical damage`,
        );
      } else if (da.drBypassed) {
        defenseMathLines.push(
          `DR bypassed (${da.effectiveBypassTraits.join(", ")})`,
        );
      }
      if (da.energyResistedTotal > 0) {
        defenseMathLines.push(`Energy Resistance: -${da.energyResistedTotal}`);
      }
      if (da.vulnerabilityBonusTotal > 0) {
        defenseMathLines.push(`Energy Vulnerability (+50%): +${da.vulnerabilityBonusTotal}`);
      }
      if (da.hardnessApplied > 0) {
        defenseMathLines.push(`Hardness: -${da.hardnessApplied}`);
      } else if (da.hardnessBypassedByAdamantine) {
        defenseMathLines.push("Hardness bypassed by Adamantine");
      }
      if (da.incorporealReducedTotal > 0) {
        defenseMathLines.push(`Incorporeal: -${da.incorporealReducedTotal}`);
      }
      if (da.precisionStripped > 0) {
        defenseMathLines.push(`Precision immune: -${da.precisionStripped}`);
      }
      if (da.criticalStripped > 0) {
        defenseMathLines.push(`Critical immune: -${da.criticalStripped}`);
      }
      for (const pool of da.poolUpdates) {
        poolUpdateLines.push(
          `${pool.sourceLabel}: absorbed ${pool.absorbed} (${pool.remainingBefore} → ${pool.remainingAfter} remaining)`,
        );
      }
    } else if (view.qualitativeNotes.length > 0) {
      for (const note of view.qualitativeNotes) {
        if (!qualitativeLines.includes(note)) {
          qualitativeLines.push(note);
        }
      }
    }
  };

  const rows: AttackNextCardRow[] = result.attacks.map((atk) => {
    const statusBadge = statusLabelFor(atk.hitStatus);
    const rollCore = `d20(${atk.naturalRoll}) ${formatSigned(atk.attackBonus)} = ${atk.totalAttack}`;

    if (showDefenseDetails && atk.targetDefenseValue !== null && atk.margin !== null) {
      attackRollLines.push(
        `${atk.label}: ${rollCore} vs ${defenseShortLabel(atk.defenseKind)} ${atk.targetDefenseValue} (${formatSigned(atk.margin)}) — ${statusBadge}`,
      );
    } else {
      attackRollLines.push(`${atk.label}: ${rollCore} — ${statusBadge}`);
    }

    if (atk.concealment) {
      if (showDefenseDetails) {
        const rerollPart =
          atk.concealment.blindFightReroll !== null
            ? `, Blind-Fight reroll ${atk.concealment.blindFightReroll}`
            : "";
        attackRollLines.push(
          `  Concealment ${atk.concealment.requiredPercent}%: d100(${atk.concealment.roll}${rerollPart}) — ${atk.concealment.missed ? "missed" : "overcome"}`,
        );
      } else {
        attackRollLines.push(
          `  Concealment check — ${atk.concealment.missed ? "missed" : "overcome"}`,
        );
      }
    }

    if (atk.mirrorImage) {
      if (showDefenseDetails) {
        if (atk.mirrorImage.popReason === "near-miss") {
          attackRollLines.push(
            `  Mirror Image: near miss popped 1 figment (${atk.mirrorImage.imagesBefore} → ${atk.mirrorImage.imagesAfter})`,
          );
        } else {
          attackRollLines.push(
            `  Mirror Image: d${atk.mirrorImage.dieSides}(${atk.mirrorImage.roll}) — ${atk.mirrorImage.popped ? `figment popped (${atk.mirrorImage.imagesBefore} → ${atk.mirrorImage.imagesAfter})` : "struck real target"}`,
          );
        }
      } else if (atk.mirrorImage.popped) {
        attackRollLines.push("  Mirror Image: figment destroyed");
      }
    }

    if (atk.misfire) {
      if (atk.misfire.exploded) {
        attackRollLines.push(
          `  MISFIRE EXPLOSION (1-${atk.misfire.effectiveMisfire}): firearm destroyed, ${atk.misfire.explosionDamage ?? 0} dmg in ${atk.misfire.explosionRadiusFt ?? 5}-ft burst (Ref DC ${atk.misfire.explosionSaveDc ?? 12} half)`,
        );
      } else if (atk.misfire.becameBroken) {
        attackRollLines.push(`  MISFIRE (1-${atk.misfire.effectiveMisfire}): shot misses and firearm gains broken condition`);
      } else {
        attackRollLines.push(`  MISFIRE (1-${atk.misfire.effectiveMisfire}): shot misses`);
      }
    }

    if (atk.splashOutcome) {
      const saveText = atk.splashOutcome.saveDc
        ? (showDefenseDetails ? ` (Ref DC ${atk.splashOutcome.saveDc} half)` : " (Ref Save half)")
        : "";
      if (atk.splashOutcome.kind === "hit-splash") {
        attackRollLines.push(
          `  Splash (${atk.splashOutcome.radiusFt} ft.): ${atk.splashOutcome.splashDamage} ${atk.splashOutcome.splashDamageType}${saveText}`,
        );
      } else {
        attackRollLines.push(
          `  Miss-Scatter: 1d8(${atk.splashOutcome.scatterDirection}) ${atk.splashOutcome.scatterSquares} sq., splash ${atk.splashOutcome.splashDamage} ${atk.splashOutcome.splashDamageType}${saveText}`,
        );
      }
    }

    if (atk.critConfirm) {
      if (showDefenseDetails) {
        if (atk.critConfirm.blockedReason === "immune-critical") {
          attackRollLines.push("  Critical threat negated (target immune to critical hits)");
        } else if (atk.critConfirm.naturalRoll !== null && atk.critConfirm.total !== null) {
          const confirmExtra = atk.critConfirm.confirmBonus !== 0
            ? ` ${formatSigned(atk.critConfirm.confirmBonus)} confirm`
            : "";
          attackRollLines.push(
            `  Crit Confirm: d20(${atk.critConfirm.naturalRoll}) ${formatSigned(atk.attackBonus)}${confirmExtra} = ${atk.critConfirm.total} — ${atk.critConfirm.confirmed ? "confirmed" : atk.critConfirm.blockedReason}`,
          );
        }
      } else if (atk.critConfirm.confirmed) {
        attackRollLines.push("  Critical threat confirmed");
      } else if (atk.critConfirm.blockedReason === "fortification" || atk.critConfirm.blockedReason === "immune-critical") {
        attackRollLines.push("  Critical threat negated");
      } else if (atk.critConfirm.blockedReason === "untargeted" && atk.critConfirm.total !== null) {
        attackRollLines.push(`  Crit Confirm roll: ${atk.critConfirm.total}`);
      }
    }

    if (atk.fortification) {
      if (showDefenseDetails) {
        attackRollLines.push(
          `  Fortification ${atk.fortification.fortificationPercent}%: d100(${atk.fortification.roll}) — ${atk.fortification.negated ? "negated" : "bypassed"}`,
        );
      } else if (atk.fortification.negated) {
        attackRollLines.push("  Critical/precision effect negated");
      }
    }

    // Per-attack damage view (omitted here when clustered, since clusteredSummary displays the pooled result).
    let damageHeadline: string | null = null;
    let displayedFinal = 0;
    let displayedRaw = 0;
    let rowQualNotes: readonly string[] = [];

    if (!result.clusteredShotsApplied && atk.damage) {
      pushDamageAudit(atk.damage);
      if (atk.manyshotSecondaryDamage) {
        pushDamageAudit(atk.manyshotSecondaryDamage);
      }

      const view1 = showDefenseDetails ? atk.damage.gmView : atk.damage.playerView;
      const view2 = atk.manyshotSecondaryDamage
        ? showDefenseDetails
          ? atk.manyshotSecondaryDamage.gmView
          : atk.manyshotSecondaryDamage.playerView
        : null;

      displayedFinal = view1.displayedDamage + (view2?.displayedDamage ?? 0);
      displayedRaw = view1.rawRolledDamage + (view2?.rawRolledDamage ?? 0);
      const combinedTypes = [...view1.displayTypes, ...(view2?.displayTypes ?? [])];
      damageHeadline = formatDamageHeadline(displayedFinal, combinedTypes);
      rowQualNotes = [
        ...view1.qualitativeNotes,
        ...(view2?.qualitativeNotes ?? []).filter((n) => !view1.qualitativeNotes.includes(n)),
      ];
    }

    const critPreviewText =
      !result.hasTarget && atk.untargetedCritDamage
        ? `If confirmed: ${atk.untargetedCritDamage.summary.headline}`
        : null;

    const hasRowPoolAbsorption =
      !result.clusteredShotsApplied
      && showDefenseDetails
      && (
        Boolean(atk.damage?.poolUpdates?.some((u) => u.kind === "dr" && u.absorbed > 0))
        || Boolean(atk.manyshotSecondaryDamage?.poolUpdates?.some((u) => u.kind === "dr" && u.absorbed > 0))
      );
    const hasDamage = damageHeadline !== null && (displayedFinal > 0 || displayedRaw > 0);
    const canApplyForPoolOnly = hasDamage && displayedFinal === 0 && hasRowPoolAbsorption;
    const canApply = hasDamage
      && (displayedFinal > 0 || canApplyForPoolOnly)
      && (isGM || !result.gmPrivacyMode || targetOwnedByViewer);
    const canApplyHalf = canApply && displayedFinal > 0;

    return {
      index: atk.index,
      label: atk.label,
      statusKey: atk.hitStatus,
      statusBadge,
      rollText: `${atk.totalAttack}`,
      hasDamage,
      damageHeadline,
      finalDamage: displayedFinal,
      rawDamage: displayedRaw,
      halfDamage: Math.floor(displayedFinal * 0.5),
      canApply,
      canApplyHalf,
      applyButtonLabel: canApplyForPoolOnly ? "Apply (Absorb)" : "Apply",
      critPreviewText,
      qualitativeNotes: rowQualNotes,
    };
  });

  let clusteredSummary: AttackNextCardContext["clusteredSummary"] = null;
  if (result.clusteredShotsApplied && result.clusteredDamage) {
    pushDamageAudit(result.clusteredDamage);
    const view = showDefenseDetails
      ? result.clusteredDamage.gmView
      : result.clusteredDamage.playerView;
    const arrowCount = result.attacks.reduce(
      (sum, a) => (a.hitStatus === "hit" || a.hitStatus === "critical-hit" ? sum + a.arrowCount : sum),
      0,
    );
    const clusteredHasPoolAbsorption =
      showDefenseDetails
      && Boolean(result.clusteredDamage.poolUpdates?.some((u) => u.kind === "dr" && u.absorbed > 0));
    const clusteredPoolOnly = view.displayedDamage === 0 && view.rawRolledDamage > 0 && clusteredHasPoolAbsorption;
    const clusteredCanApply =
      (view.displayedDamage > 0 || clusteredPoolOnly)
      && (isGM || !result.gmPrivacyMode || targetOwnedByViewer);

    clusteredSummary = {
      headline: view.headline,
      finalDamage: view.displayedDamage,
      rawDamage: view.rawRolledDamage,
      halfDamage: Math.floor(view.displayedDamage * 0.5),
      canApply: clusteredCanApply,
      canApplyHalf: clusteredCanApply && view.displayedDamage > 0,
      applyButtonLabel: clusteredPoolOnly ? "Apply (Absorb)" : "Apply",
      hitCount: result.hitCount,
      arrowCount,
      qualitativeNotes: view.qualitativeNotes,
    };
  }

  const shadowedLines = result.shadowedModifiers.map(
    (s) => `${s.sourceLabel} (${formatSigned(s.lostValue)} ${s.bonusType}) shadowed by ${s.shadowedByLabel}`,
  );

  // Privacy Seal (#56.W16.2): Redact exact NPC save DCs (`FORT DC 22` -> `FORT Save`) when !showDefenseDetails!
  const conditions = result.triggeredConditions.map((c) => ({
    conditionId: c.conditionId,
    label: c.label ?? c.conditionId,
    duration: c.duration ?? null,
    saveLabel: c.save
      ? (showDefenseDetails ? `${c.save.type.toUpperCase()} DC ${c.save.dc}` : `${c.save.type.toUpperCase()} Save`)
      : null,
  }));

  const hasContent =
    attackRollLines.length > 0 ||
    damagePartLines.length > 0 ||
    defenseMathLines.length > 0 ||
    qualitativeLines.length > 0 ||
    poolUpdateLines.length > 0 ||
    shadowedLines.length > 0;

  const rawTacticalTags = options.tacticalTags ?? [];
  // Strip ONLY target-defense & GM-note tags (`Target ... Cover/DR/ER/SR/AC/Alignment`, `Soft/Total Cover`,
  // `Concealment ...`, `GM Note ...`) for players without stripping attacker tags (`Charge +2 (−2 AC manual)`)
  // or non-defense target names (`Auto-Target: Cover Spider`)!
  const tacticalTags = showDefenseDetails
    ? [...rawTacticalTags]
    : rawTacticalTags.filter(
        (tag) =>
          !/^(?:Target\s+(?:Partial|Soft|Total|Improved|Cover|DR|ER|SR|AC|Touch\s+AC|FF\s+AC|CMD|Save|HD|HP|Alignment|Immunity|Vulnerability|Hardness|Fortification)\b|(?:Partial|Soft|Total|Improved)\s+Cover\b|Cover\s*\(|(?:Total\s+)?Concealment(?:\s*\(?\s*\d+%|\s*:|\s+|$)|GM\s+Note\b)/i.test(
            tag.trim(),
          ),
      );
  const tacticalBanner = options.tacticalBanner ?? null;

  const applyAllPlan = buildSequentialMultiHitPlan(
    rows.map((row) => ({
      attackIndex: row.index,
      hit: row.statusKey === "hit" || row.statusKey === "critical-hit" || (row.statusKey === "untargeted" && row.hasDamage),
      rawTotal: row.rawDamage,
      postDrTotal: row.finalDamage,
    })),
    {
      clusteredShotsApplied: result.clusteredShotsApplied,
      gmPrivacyMode: result.gmPrivacyMode,
      viewerIsGM: isGM || targetOwnedByViewer,
    },
  );
  const applyAllSummary = applyAllPlan.eligible
    ? {
        ...applyAllPlan,
        indicesCsv: applyAllPlan.orderedAttackIndices.join(","),
        canApply: isGM || !result.gmPrivacyMode || targetOwnedByViewer,
      }
    : null;

  return {
    actionName: result.actionName,
    attackerName: result.attackerName,
    attackerImg: result.attackerImg,
    hasTarget: result.hasTarget,
    targetName: options.targetNameOverride !== undefined ? options.targetNameOverride : result.targetName,
    targetTokenId: result.targetTokenId,
    ...(options.targetTokenUuid !== undefined ? { targetTokenUuid: options.targetTokenUuid } : {}),
    ...(tacticalBanner ? { tacticalBanner } : {}),
    ...(tacticalTags.length > 0 ? { tacticalTags } : {}),
    ...(tacticalBanner || tacticalTags.length > 0 ? { showTactical: true } : {}),
    isGM,
    gmPrivacyMode: result.gmPrivacyMode,
    showDefenseDetails,
    isClustered: result.clusteredShotsApplied && clusteredSummary !== null,
    attacks: rows,
    clusteredSummary,
    applyAllSummary,
    conditions,
    details: {
      hasContent,
      attackRollLines,
      defenseMathLines,
      qualitativeLines,
      damagePartLines,
      poolUpdateLines,
      shadowedLines,
    },
  };
}

/**
 * PF1e UC p. 137 Scatter Cone Multi-Target Resolution:
 * - Applies a `-2` penalty to every attack roll in the cone.
 * - Scatter shots CANNOT score critical hits.
 * - Misfire occurs ONLY if EVERY target's attack roll falls within the effective misfire range!
 */
export interface ScatterConeAttackResult {
  readonly perTargetResults: readonly FullAttackResolutionResult[];
  readonly allMisfired: boolean;
  readonly misfireResult: FirearmMisfireResult | null;
}

export function resolveScatterConeAttack(input: {
  readonly baseInput: Omit<ActionAttackInput, "target" | "fullAttack" | "attacks">;
  readonly targets: readonly TargetCombatProfile[];
  readonly firearmSpec: FirearmActionSpec;
  readonly rng?: CombatRng;
}): ScatterConeAttackResult {
  const rng = input.rng ?? input.baseInput.rng ?? createDefaultRng();
  const effectiveMisfire = Math.max(
    0,
    Math.floor(input.firearmSpec.baseMisfire)
      + (input.firearmSpec.broken ? 4 : 0)
      + (input.firearmSpec.alchemicalCartridge ? 1 : 0),
  );

  const perTargetResults: FullAttackResolutionResult[] = [];
  const naturalRolls: number[] = [];

  for (let i = 0; i < input.targets.length; i += 1) {
    const tgt = input.targets[i]!;
    const scatterMod: PredicatedAttackModifier = {
      target: "ranged",
      value: -2,
      bonusType: "penalty",
      sourceTag: "firearm:scatter-cone",
      sourceLabel: "Scatter Cone",
    };
    const res = resolveAction({
      ...input.baseInput,
      target: tgt,
      fullAttack: false,
      // Scatter shots cannot score critical hits (UC p. 137)
      disableCrits: true,
      // Suppress per-target misfire; scatter misfires ONLY if ALL rolls misfire!
      firearmSpec: null,
      attackModifiers: [...(input.baseInput.attackModifiers ?? []), scatterMod],
      rng,
    });
    // Ensure Nat 20 never threatens crit on scatter
    const sanitizedAttacks = res.attacks.map((atk) => {
      naturalRolls.push(atk.naturalRoll);
      if (atk.hitStatus === "critical-hit") {
        return { ...atk, hitStatus: "hit" as const, critConfirm: null };
      }
      return { ...atk, critConfirm: null };
    });
    perTargetResults.push({ ...res, attacks: sanitizedAttacks, critCount: 0 });
  }

  const allMisfired = naturalRolls.length > 0 && naturalRolls.every((r) => r <= effectiveMisfire);
  let misfireResult: FirearmMisfireResult | null = null;
  if (allMisfired) {
    if (!input.firearmSpec.broken) {
      misfireResult = {
        misfired: true,
        effectiveMisfire,
        becameBroken: true,
        exploded: false,
      };
    } else if (input.firearmSpec.era === "early") {
      const expFormula = input.firearmSpec.explosionFormula
        ?? input.baseInput.damageInstances[0]?.formula
        ?? "1d8";
      const rolledExp = rollDiceFormula(expFormula, rng, "scatter:misfire-explosion");
      misfireResult = {
        misfired: true,
        effectiveMisfire,
        becameBroken: false,
        exploded: true,
        explosionDamage: Math.max(1, Math.floor(rolledExp.total)),
        explosionSaveDc: 12,
        explosionRadiusFt: 5,
      };
    } else {
      misfireResult = {
        misfired: true,
        effectiveMisfire,
        becameBroken: false,
        exploded: false,
      };
    }
  }

  return {
    perTargetResults,
    allMisfired,
    misfireResult,
  };
}

/**
 * PF1e CRB pp. 120, 125 Cleave & Great Cleave Standard-Action Sequence:
 * - Primary hit at full BAB unlocks follow-up full-BAB swing vs an adjacent target in reach
 *   (1 follow-up for Cleave; chained for Great Cleave, max 1× per target per round).
 * - Always imposes `-2 AC` until the start of the attacker's next turn.
 */
export interface CleaveSequenceResult {
  readonly mode: "cleave" | "great-cleave";
  readonly acPenaltyApplied: -2;
  readonly steps: readonly { readonly targetTokenId: string; readonly resolution: FullAttackResolutionResult }[];
}

export function resolveCleaveSequence(input: {
  readonly mode: "cleave" | "great-cleave";
  readonly baseInput: Omit<ActionAttackInput, "target" | "fullAttack" | "attacks" | "cleaveMode">;
  readonly orderedTargets: readonly TargetCombatProfile[];
  readonly rng?: CombatRng;
}): CleaveSequenceResult {
  const rng = input.rng ?? input.baseInput.rng ?? createDefaultRng();
  const maxAttacks = input.mode === "great-cleave" ? input.orderedTargets.length : Math.min(2, input.orderedTargets.length);
  const attackedIds = new Set<string>();
  const steps: { readonly targetTokenId: string; readonly resolution: FullAttackResolutionResult }[] = [];

  for (let i = 0; i < input.orderedTargets.length && steps.length < maxAttacks; i += 1) {
    const tgt = input.orderedTargets[i]!;
    if (attackedIds.has(tgt.tokenId)) continue;
    attackedIds.add(tgt.tokenId);

    const res = resolveAction({
      ...input.baseInput,
      target: tgt,
      fullAttack: false,
      cleaveMode: input.mode,
      rng,
    });
    steps.push({ targetTokenId: tgt.tokenId, resolution: res });
    if (res.hitCount === 0) break;
  }

  return {
    mode: input.mode,
    acPenaltyApplied: -2,
    steps,
  };
}

/**
 * OO facade over the Stage-5 target-aware combat action resolver.
 */
export class ActionResolver {
  static resolve = resolveAction;
  static resolveSingle = resolveSingleAttack;
  static buildSequence = buildFullAttackSequence;
  static buildCardContext = buildAttackChatCardContext;
  static toOutcomes = toActionResolutionOutcomes;

  resolve(input: ActionAttackInput): FullAttackResolutionResult {
    return resolveAction(input);
  }

  resolveSingle(input: Omit<ActionAttackInput, "fullAttack">): FullAttackResolutionResult {
    return resolveSingleAttack(input);
  }

  buildCardContext(
    result: FullAttackResolutionResult,
    options?: { readonly isGM?: boolean },
  ): AttackNextCardContext {
    return buildAttackChatCardContext(result, options);
  }
}
