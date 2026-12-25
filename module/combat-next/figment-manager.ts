/**
 * Pure-TypeScript PF1e Tier-C Creative Magic & Illusion State Machine.
 *
 * Zero Foundry VTT globals — executes purely in the domain layer with
 * deterministic injectable RNG for headless Vitest testing and Foundry v14
 * ApplicationV2 / Canvas marker integration.
 *
 * Covers PF1e RAW (original_book_verified: false):
 * - Placed Figment & Illusion Markers (`Silent Image`, `Minor Image`,
 *   `Major Image`, `Hallucinatory Terrain`, `Mirage Arcana`, `Programmed Image`,
 *   `Persistent Image`) with per-observer belief states
 *   (`"unseen" | "believes" | "interacted" | "disbelieved"`), per-observer
 *   canvas opacity (`1.0` for believers, `0.3` ghosted ONLY for owners of
 *   disbelieving observers), and `True Seeing` vs `Mind Blank` + Shadow Magic
 *   integration wired directly into `module/engine/shadow-disbelief.ts`.
 * - Swift-Concentration (`Effortless Trickery` Gnome feat) & `Extended Illusions`
 *   Wizard school power linger (`+floor(wizardLevel/2)` or `+2`, `0` if dismissed)
 *   plus automatic `10 + damage + SL` Concentration prompts on caster damage
 *   (CRB p. 206, fixing RE-010).
 * - `Fleeting Spell` (+0 metamagic, 50% base duration, `canSwiftDismiss: true`,
 *   1-click dismiss removing marker + linked effects without triggering linger).
 * - `Shadow Gambit` snap attack (requires feat + caster-owned active figment,
 *   prompts `acid | cold | electricity | fire`, rolls `1d6 * spellLevel` + Will
 *   disbelief for `0` damage on disbelief, consumes figment atomically).
 * - `Conceal Spell` / `Cunning Caster` secret opposed Bluff + Sleight of Hand
 *   checks producing GM-only opposed card payloads (never leaking caster rolls
 *   to non-GM viewers) with per-observer Perception / Sense Motive / Spellcraft.
 * - `Contingency` trigger watcher enforcing `min(6, floor(CL / 3))` companion
 *   spell level cap (CRB p. 259), max 1 active contingency per caster, and
 *   1-click firing without consuming an additional daily slot.
 */

import {
  normalizeMetamagicKey,
  resolveMetamagic,
  type MetamagicResolutionResult,
  type OwnedMetamagicRod,
} from "../engine/metamagic-resolver";
import {
  resolveDamage,
  type DamageResolutionResult,
  type TargetDefenseProfile,
} from "../engine/resistance-dr";
import {
  SHADOW_SPELLS,
  computeShadowDC,
  disbeliefProbability,
  effectiveRealityFraction,
  evaluateShadowCast,
  type ShadowCastResult,
  type ShadowMetamagicRodTier,
  type ShadowSpellKey,
} from "../engine/shadow-disbelief";
import { createRuleCitation, type RuleCitation } from "../engine/types";
import {
  computeConcentrationDC,
  resolveConcentrationCheck,
  type ConcentrationCheckResult,
  type ConcentrationDCResult,
  type SpellRng,
  type SpellRngInput,
} from "./spell-resolver";

// ============================================================================
// Constants & Illusion Spell Catalog
// ============================================================================

export const BELIEVED_OPACITY = 1.0 as const;
export const DISBELIEVED_OPACITY = 0.3 as const;
export const TRUE_SEEING_DEFAULT_RANGE_FT = 120 as const;
export const INFORMED_DISBELIEF_BONUS = 4 as const;
export const CONTINGENCY_MAX_SPELL_LEVEL_CAP = 6 as const;

export const SHADOW_GAMBIT_DAMAGE_TYPES = [
  "acid",
  "bludgeoning",
  "cold",
  "electricity",
  "fire",
  "piercing",
  "slashing",
] as const;

export type ShadowGambitDamageType = (typeof SHADOW_GAMBIT_DAMAGE_TYPES)[number];

/** Backward-compatible alias covering all 7 RAW Shadow Gambit damage types (Inner Sea Magic p. 15). */
export const SHADOW_GAMBIT_ENERGY_TYPES = SHADOW_GAMBIT_DAMAGE_TYPES;
export type ShadowGambitEnergyType = ShadowGambitDamageType;

export type ShadowGambitDeliveryMode = "melee-touch" | "fort-half" | "ref-half";

export const ILLUSION_BELIEF_STATES = [
  "unseen",
  "believes",
  "interacted",
  "disbelieved",
] as const;

export type IllusionBeliefState = (typeof ILLUSION_BELIEF_STATES)[number];

export type IllusionSubschool = "figment" | "glamer" | "shadow" | "pattern" | "phantasm";

export type ConcentrationActionCost = "standard" | "swift";
export type DismissActionCost = "standard" | "swift" | "none";

export type IllusionMarkerSpellKey =
  | "silent_image"
  | "minor_image"
  | "major_image"
  | "hallucinatory_terrain"
  | "mirage_arcana"
  | "programmed_image"
  | "persistent_image"
  | "illusory_wall";

export type IllusionDurationKind =
  | "concentration"
  | "concentration-plus-rounds"
  | "concentration-plus-hours-per-level"
  | "minutes-per-level"
  | "hours-per-level"
  | "triggered-rounds-per-level"
  | "permanent";

export interface IllusionSpellSpec {
  readonly key: IllusionMarkerSpellKey;
  readonly name: string;
  readonly spellLevel: number;
  readonly subschool: IllusionSubschool;
  readonly requiresConcentration: boolean;
  readonly durationKind: IllusionDurationKind;
  /** Fixed post-concentration linger rounds (e.g. Minor Image +2, Major Image +3). */
  readonly baseLingerRounds: number;
  /** Rounds per caster level for non-concentration or post-concentration duration. */
  readonly roundsPerCasterLevel: number;
  readonly dismissibleByDefault: boolean;
  /** CRB p. 299: Non-caster disbelievers still cannot see through Illusory Wall. */
  readonly opaqueToNonCasterDisbelievers?: boolean;
  readonly citation: RuleCitation;
  readonly originalBookVerified: false;
}

export const ILLUSION_MARKER_SPELLS: Readonly<Record<IllusionMarkerSpellKey, IllusionSpellSpec>> =
  Object.freeze({
    silent_image: Object.freeze({
      key: "silent_image",
      name: "Silent Image",
      spellLevel: 1,
      subschool: "figment",
      requiresConcentration: true,
      durationKind: "concentration",
      baseLingerRounds: 0,
      roundsPerCasterLevel: 0,
      dismissibleByDefault: false,
      citation: createRuleCitation("CRB", { page: 343 }),
      originalBookVerified: false,
    }),
    minor_image: Object.freeze({
      key: "minor_image",
      name: "Minor Image",
      spellLevel: 2,
      subschool: "figment",
      requiresConcentration: true,
      durationKind: "concentration-plus-rounds",
      baseLingerRounds: 2,
      roundsPerCasterLevel: 0,
      dismissibleByDefault: false,
      citation: createRuleCitation("CRB", { page: 314 }),
      originalBookVerified: false,
    }),
    major_image: Object.freeze({
      key: "major_image",
      name: "Major Image",
      spellLevel: 3,
      subschool: "figment",
      requiresConcentration: true,
      durationKind: "concentration-plus-rounds",
      baseLingerRounds: 3,
      roundsPerCasterLevel: 0,
      dismissibleByDefault: false,
      citation: createRuleCitation("CRB", { page: 309 }),
      originalBookVerified: false,
    }),
    hallucinatory_terrain: Object.freeze({
      key: "hallucinatory_terrain",
      name: "Hallucinatory Terrain",
      spellLevel: 4,
      subschool: "glamer",
      requiresConcentration: false,
      durationKind: "hours-per-level",
      baseLingerRounds: 0,
      roundsPerCasterLevel: 1200, // 2 hours/level = 120 min/level = 1200 rounds/level
      dismissibleByDefault: false,
      citation: createRuleCitation("CRB", { page: 293 }),
      originalBookVerified: false,
    }),
    mirage_arcana: Object.freeze({
      key: "mirage_arcana",
      name: "Mirage Arcana",
      spellLevel: 5,
      subschool: "glamer",
      requiresConcentration: true,
      durationKind: "concentration-plus-hours-per-level",
      baseLingerRounds: 0,
      roundsPerCasterLevel: 600, // concentration + 1 hour/level = 600 rounds/level
      dismissibleByDefault: false,
      citation: createRuleCitation("CRB", { page: 314 }),
      originalBookVerified: false,
    }),
    programmed_image: Object.freeze({
      key: "programmed_image",
      name: "Programmed Image",
      spellLevel: 6,
      subschool: "figment",
      requiresConcentration: false,
      durationKind: "triggered-rounds-per-level",
      baseLingerRounds: 0,
      roundsPerCasterLevel: 1, // permanent until triggered, then 1 round/level
      dismissibleByDefault: false,
      citation: createRuleCitation("CRB", { page: 326 }),
      originalBookVerified: false,
    }),
    persistent_image: Object.freeze({
      key: "persistent_image",
      name: "Persistent Image",
      spellLevel: 5,
      subschool: "figment",
      requiresConcentration: false,
      durationKind: "minutes-per-level",
      baseLingerRounds: 0,
      roundsPerCasterLevel: 10, // 1 minute/level = 10 rounds/level
      dismissibleByDefault: false,
      citation: createRuleCitation("CRB", { page: 319 }),
      originalBookVerified: false,
    }),
    illusory_wall: Object.freeze({
      key: "illusory_wall",
      name: "Illusory Wall",
      spellLevel: 4,
      subschool: "figment",
      requiresConcentration: false,
      durationKind: "permanent",
      baseLingerRounds: 0,
      roundsPerCasterLevel: 0,
      dismissibleByDefault: false,
      opaqueToNonCasterDisbelievers: true,
      citation: createRuleCitation("CRB", { page: 299 }),
      originalBookVerified: false,
    }),
  });

// ============================================================================
// RNG & Normalization Utilities
// ============================================================================

function normalizeRng(rng?: SpellRngInput): SpellRng {
  if (!rng) {
    return {
      rollDie(sides: number): number {
        return Math.floor(Math.random() * sides) + 1;
      },
    };
  }
  if (typeof rng === "function") {
    return {
      rollDie(sides: number): number {
        const u = Math.max(0, Math.min(0.999999999999, rng()));
        return Math.floor(u * sides) + 1;
      },
    };
  }
  return rng;
}

export function normalizeFeatureKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(feat|class_feature|feature|spell):/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

export function resolveIllusionSpellKey(raw: string): IllusionMarkerSpellKey | null {
  const key = normalizeFeatureKey(raw).replace(/\s+/g, "_");
  if (key in ILLUSION_MARKER_SPELLS) {
    return key as IllusionMarkerSpellKey;
  }
  return null;
}

function rollWillSave(
  dc: number,
  bonus: number,
  rng: SpellRng,
  preRolled?: number,
): WillSaveRollOutcome {
  const natural = preRolled !== undefined ? Math.trunc(preRolled) : rng.rollDie(20);
  const total = natural + Math.trunc(bonus);
  if (natural === 1) {
    return Object.freeze({
      natural,
      bonus: Math.trunc(bonus),
      total,
      dc: Math.trunc(dc),
      passed: false,
      autoResult: "nat1-fail" as const,
    });
  }
  if (natural === 20) {
    return Object.freeze({
      natural,
      bonus: Math.trunc(bonus),
      total,
      dc: Math.trunc(dc),
      passed: true,
      autoResult: "nat20-pass" as const,
    });
  }
  return Object.freeze({
    natural,
    bonus: Math.trunc(bonus),
    total,
    dc: Math.trunc(dc),
    passed: total >= Math.trunc(dc),
    autoResult: null,
  });
}

// ============================================================================
// Core State & Entity Types
// ============================================================================

export interface CreativeCasterProfile {
  readonly id: string;
  readonly name: string;
  readonly userId?: string;
  readonly casterLevel: number;
  readonly castingAbilityMod: number;
  /** Wizard class level (used for Extended Illusions linger = floor(wizardLevel/2)). */
  readonly wizardLevel?: number;
  readonly race?: string;
  readonly feats?: readonly string[];
  readonly classFeatures?: readonly string[];
  readonly ownedRods?: readonly OwnedMetamagicRod[];
  /** Explicit overrides for convenience in fixtures/sheets. */
  readonly hasEffortlessTrickery?: boolean;
  readonly hasExtendedIllusions?: boolean;
  /** Optional explicit override for Extended Illusions linger rounds. */
  readonly extendedIllusionsBonusRounds?: number;
  readonly hasShadowGambit?: boolean;
  readonly hasFleetingSpell?: boolean;
  readonly hasConcealSpell?: boolean;
  readonly hasCunningCaster?: boolean;
  readonly bluffBonus?: number;
  readonly sleightOfHandBonus?: number;
  readonly concentrationBonus?: number;
}

export interface MarkerShadowConfig {
  readonly spellKey: ShadowSpellKey;
  readonly solidShadows?: boolean;
  readonly isDamaging?: boolean;
  readonly isObjectTarget?: boolean;
  readonly targetSr?: number;
  readonly srPenetrationBonus?: number;
  readonly casterStatMod?: number;
  readonly spellFocusBonus?: number;
  readonly extraDcBonus?: number;
  readonly dcOverride?: number;
  readonly mimickedSpellLevel?: number;
  readonly metamagicReducer?: number;
  readonly metamagicRod?: boolean;
  readonly metamagicRodTier?: ShadowMetamagicRodTier | null;
  readonly metamagicRodCharges?: number;
}

export interface IllusionObserverInput {
  readonly observerId: string;
  readonly name: string;
  /** Foundry user IDs owning this observer token (used for per-observer canvas opacity). */
  readonly ownerUserIds?: readonly string[];
  readonly ownerUserId?: string;
  readonly willSaveBonus: number;
  readonly initialBeliefState?: IllusionBeliefState;
  readonly hasTrueSeeing?: boolean;
  /** Defaults to 120 ft per CRB p. 363. */
  readonly trueSeeingRangeFt?: number;
  /** Distance from observer to illusion marker in feet (omit if within line of sight / range). */
  readonly distanceFt?: number;
  readonly informedByDisbeliever?: boolean;
  /** CRB p. 212: Pattern and Phantasm subschools are mind-affecting; mindless/immune targets are unaffected. */
  readonly isMindless?: boolean;
  readonly immuneMindAffecting?: boolean;
  /** CRB pp. 340-341: Objects automatically disbelieve shadow spells. */
  readonly isObjectTarget?: boolean;
  readonly sr?: number;
}

export interface WillSaveRollOutcome {
  readonly natural: number;
  readonly bonus: number;
  readonly total: number;
  readonly dc: number;
  readonly passed: boolean;
  readonly autoResult: "nat1-fail" | "nat20-pass" | null;
}

export interface ObserverBeliefRecord {
  readonly observerId: string;
  readonly name: string;
  readonly ownerUserIds: readonly string[];
  readonly willSaveBonus: number;
  readonly beliefState: IllusionBeliefState;
  readonly hasTrueSeeing: boolean;
  readonly trueSeeingRangeFt: number;
  readonly distanceFt: number | null;
  readonly trueSeeingPierced: boolean;
  readonly trueSeeingBlockedByMindBlank: boolean;
  readonly disbeliefAttempted: boolean;
  readonly informedByDisbeliever: boolean;
  readonly isMindless: boolean;
  readonly immuneMindAffecting: boolean;
  readonly unaffectedByMindAffecting: boolean;
  readonly isObjectTarget: boolean;
  readonly sr: number;
  readonly lastWillRoll: WillSaveRollOutcome | null;
  /** 1.0 for non-disbelievers (and non-caster Illusory Wall disbelievers); 0.3 ghosted for other disbelievers. */
  readonly opacity: number;
  /** Shadow Magic reality multiplier (1.0 if believed or non-shadow; disbelievedMultiplier if disbelieved shadow). */
  readonly realityMultiplier: number;
  readonly realityPercent: number;
  readonly shadowAnalytics: ShadowCastResult | null;
}

export type FigmentMarkerStatus =
  | "active"
  | "lingering"
  | "dismissed"
  | "expired"
  | "consumed-shadow-gambit";

export interface FigmentMarker {
  readonly id: string;
  readonly spellKey: IllusionMarkerSpellKey | "custom";
  readonly spellUuid: string;
  readonly spellName: string;
  readonly spellLevel: number;
  readonly effectiveSlotLevel: number;
  readonly subschool: IllusionSubschool;
  readonly targetKind: "area" | "creature";
  readonly casterId: string;
  readonly casterName: string;
  readonly casterUserId: string | null;
  readonly casterLevel: number;
  readonly dc: number;
  readonly status: FigmentMarkerStatus;
  /** True when a creature-targeted illusion is protected by Mind Blank (foils True Seeing; CRB p. 313). */
  readonly mindBlankProtected: boolean;
  /** CRB p. 299: Non-caster disbelievers cannot see through Illusory Wall (opacity stays 1.0). */
  readonly opaqueToDisbelievers: boolean;
  /** True when Fleeting Spell metamagic was applied. */
  readonly isFleeting: boolean;
  readonly fleetingExtendedCancelled: boolean;
  readonly canSwiftDismiss: boolean;
  readonly dismissActionCost: DismissActionCost;
  /** True if the spell uses concentration maintenance. */
  readonly requiresConcentration: boolean;
  /** True while caster is actively maintaining concentration. */
  readonly concentrationActive: boolean;
  /** Action cost to maintain concentration ("swift" with Effortless Trickery, else "standard"). */
  readonly actionCost: ConcentrationActionCost;
  readonly usesEffortlessTrickery: boolean;
  readonly maintainedThisRound: boolean;
  readonly roundsMaintained: number;
  /** Base duration in rounds before Fleeting Spell halving (null if pure concentration or permanent). */
  readonly baseDurationRounds: number | null;
  /** Effective duration in rounds after Fleeting Spell 50% halving (null if pure concentration or permanent). */
  readonly effectiveDurationRounds: number | null;
  readonly remainingDurationRounds: number | null;
  /** True for Programmed Image while permanent and awaiting its trigger condition (CRB p. 326). */
  readonly awaitingTrigger: boolean;
  readonly isPermanent: boolean;
  readonly madePermanentByExtendedIllusions: boolean;
  readonly durationHalvedByFleeting: boolean;
  /** Post-concentration linger rounds (0 default; includes Extended Illusions when active; never triggered on dismiss). */
  readonly lingerRounds: number;
  readonly extendedIllusionsBonusRounds: number;
  readonly extendedIllusionsPermanentEligible: boolean;
  readonly lingerRemainingRounds: number;
  /** Linked active effect UUIDs/IDs removed atomically on dismiss or Shadow Gambit consumption. */
  readonly linkedEffectIds: readonly string[];
  /** Optional Shadow Magic configuration wired to module/engine/shadow-disbelief.ts. */
  readonly shadowMagic: {
    readonly spellKey: ShadowSpellKey;
    readonly solidShadows: boolean;
    readonly isDamaging: boolean;
    readonly baseReality: number;
    readonly effectiveReality: number;
    readonly effectiveRealityPercent: number;
    readonly disbelievedMultiplier: number;
    readonly disbeliefDc: number;
    readonly srApplies: true;
  } | null;
  readonly metamagicResolution: MetamagicResolutionResult | null;
  /** Per-observer belief map keyed by observerId. */
  readonly observers: Readonly<Record<string, ObserverBeliefRecord>>;
  readonly checkEnricherCommand: string;
  readonly originalBookVerified: false;
}

export interface ContingencyRecord {
  readonly id: string;
  readonly casterId: string;
  readonly casterName: string;
  readonly casterLevel: number;
  readonly maxAllowedSpellLevel: number;
  readonly companionSpellUuid: string;
  readonly companionSpellName: string;
  readonly companionSpellLevel: number;
  readonly triggerCondition: string;
  readonly durationDays: number;
  readonly status: "armed" | "fired" | "dispelled";
  readonly slotAlreadyPaidAtCast: true;
  readonly citation: RuleCitation;
  readonly originalBookVerified: false;
}

export interface FigmentManagerState {
  readonly round: number;
  readonly markers: Readonly<Record<string, FigmentMarker>>;
  readonly contingencies: Readonly<Record<string, ContingencyRecord>>;
}

// ============================================================================
// Feature & Metamagic Detection Helpers
// ============================================================================

export function casterHasFeature(caster: CreativeCasterProfile, targetName: string): boolean {
  const norm = normalizeFeatureKey(targetName);
  const featMatch = (caster.feats ?? []).some((f) => normalizeFeatureKey(f) === norm);
  if (featMatch) return true;
  const featureMatch = (caster.classFeatures ?? []).some((f) => normalizeFeatureKey(f) === norm);
  return featureMatch;
}

export function casterHasEffortlessTrickery(caster: CreativeCasterProfile): boolean {
  return Boolean(caster.hasEffortlessTrickery || casterHasFeature(caster, "Effortless Trickery"));
}

export function casterHasExtendedIllusions(caster: CreativeCasterProfile): boolean {
  return Boolean(caster.hasExtendedIllusions || casterHasFeature(caster, "Extended Illusions"));
}

export function casterHasShadowGambit(caster: CreativeCasterProfile): boolean {
  return Boolean(caster.hasShadowGambit || casterHasFeature(caster, "Shadow Gambit"));
}

export function casterHasFleetingSpell(caster: CreativeCasterProfile): boolean {
  return Boolean(caster.hasFleetingSpell || casterHasFeature(caster, "Fleeting Spell"));
}

export function casterHasConcealSpell(caster: CreativeCasterProfile): boolean {
  return Boolean(caster.hasConcealSpell || casterHasFeature(caster, "Conceal Spell"));
}

export function casterHasCunningCaster(caster: CreativeCasterProfile): boolean {
  return Boolean(caster.hasCunningCaster || casterHasFeature(caster, "Cunning Caster"));
}

/**
 * Computes Extended Illusions additional linger rounds (CRB p. 81):
 * - `+floor(wizardLevel / 2)` (minimum +1) when wizardLevel > 0,
 * - `+1` minimum fallback when Extended Illusions is flagged without an explicit wizardLevel,
 * - `0` when Extended Illusions is inactive or spell does not use concentration.
 */
export function computeExtendedIllusionsBonus(
  caster: CreativeCasterProfile,
  requiresConcentration: boolean,
): number {
  if (!requiresConcentration || !casterHasExtendedIllusions(caster)) {
    return 0;
  }
  if (caster.extendedIllusionsBonusRounds !== undefined) {
    return Math.max(0, Math.trunc(caster.extendedIllusionsBonusRounds));
  }
  if (caster.wizardLevel !== undefined && caster.wizardLevel > 0) {
    return Math.max(1, Math.floor(Math.trunc(caster.wizardLevel) / 2));
  }
  return 1;
}

// ============================================================================
// Initial State & Marker Deployment
// ============================================================================

export function createFigmentManagerState(round = 1): FigmentManagerState {
  return Object.freeze({
    round: Math.max(1, Math.trunc(round)),
    markers: Object.freeze({}),
    contingencies: Object.freeze({}),
  });
}

export interface PlaceFigmentMarkerInput {
  readonly id?: string;
  readonly spellKey?: IllusionMarkerSpellKey | "custom";
  readonly spellUuid?: string;
  readonly spellName?: string;
  readonly spellLevel?: number;
  readonly subschool?: IllusionSubschool;
  /** CRB p. 313: Mind Blank targets one creature and cannot shield area figments. */
  readonly targetKind?: "area" | "creature";
  readonly caster: CreativeCasterProfile;
  /** Will disbelief save DC (defaults to 10 + effectiveDcSpellLevel + caster.castingAbilityMod + extraDcBonus). */
  readonly dc?: number;
  readonly extraDcBonus?: number;
  readonly mindBlankProtected?: boolean;
  /** Explicitly apply Fleeting Spell (also detected if "Fleeting Spell" is in appliedMetamagic). */
  readonly isFleeting?: boolean;
  readonly appliedMetamagic?: readonly string[];
  readonly requiresConcentration?: boolean;
  /** Optional base fixed duration in rounds (overrides catalog default when provided). */
  readonly baseDurationRounds?: number;
  /** Optional base post-concentration linger rounds (overrides catalog default when provided). */
  readonly baseLingerRounds?: number;
  readonly linkedEffectIds?: readonly string[];
  readonly shadowMagic?: MarkerShadowConfig;
  readonly observers?: readonly IllusionObserverInput[];
  /** Auto-evaluate True Seeing for non-unseen initial observers (default: true). */
  readonly autoEvaluateTrueSeeing?: boolean;
}

export interface PlaceFigmentMarkerResult {
  readonly state: FigmentManagerState;
  readonly marker: FigmentMarker;
  readonly metamagicWarnings: readonly string[];
  readonly blocked?: boolean;
  readonly blockedReason?: string | null;
}

function computeObserverOpacityForMarker(
  beliefState: IllusionBeliefState,
  observerId: string,
  markerCtx: {
    readonly casterId: string;
    readonly opaqueToDisbelievers: boolean;
  },
): number {
  if (beliefState !== "disbelieved") return BELIEVED_OPACITY;
  // CRB p. 299: Non-caster disbelievers cannot see through Illusory Wall.
  if (markerCtx.opaqueToDisbelievers && observerId !== markerCtx.casterId) {
    return BELIEVED_OPACITY;
  }
  return DISBELIEVED_OPACITY;
}

function buildObserverRecord(
  obsInput: IllusionObserverInput,
  markerCtx: {
    readonly casterId: string;
    readonly casterLevel: number;
    readonly subschool: IllusionSubschool;
    readonly dc: number;
    readonly mindBlankProtected: boolean;
    readonly opaqueToDisbelievers: boolean;
    readonly shadowConfig: MarkerShadowConfig | null;
    readonly shadowSolid: boolean;
    readonly shadowIsDamaging: boolean;
    readonly shadowDisbelievedMultiplier: number;
  },
  autoEvaluateTrueSeeing: boolean,
): ObserverBeliefRecord {
  const ownerSet = new Set<string>();
  if (obsInput.ownerUserId) ownerSet.add(obsInput.ownerUserId);
  for (const uid of obsInput.ownerUserIds ?? []) {
    if (uid) ownerSet.add(uid);
  }
  const ownerUserIds = Object.freeze([...ownerSet]);
  const hasTrueSeeing = Boolean(obsInput.hasTrueSeeing);
  const trueSeeingRangeFt = Math.max(0, Math.trunc(obsInput.trueSeeingRangeFt ?? TRUE_SEEING_DEFAULT_RANGE_FT));
  const distanceFt = obsInput.distanceFt !== undefined ? Math.max(0, obsInput.distanceFt) : null;
  const inTrueSeeingRange = distanceFt === null || distanceFt <= trueSeeingRangeFt;
  const isMindless = Boolean(obsInput.isMindless);
  const immuneMindAffecting = Boolean(obsInput.immuneMindAffecting);
  const isMindAffectingSubschool =
    markerCtx.subschool === "pattern" || markerCtx.subschool === "phantasm";
  const unaffectedByMindAffecting =
    isMindAffectingSubschool && (isMindless || immuneMindAffecting);
  const isObjectTarget = Boolean(obsInput.isObjectTarget ?? markerCtx.shadowConfig?.isObjectTarget);
  const sr = Math.max(0, Math.trunc(obsInput.sr ?? markerCtx.shadowConfig?.targetSr ?? 0));

  let beliefState: IllusionBeliefState = obsInput.initialBeliefState ?? "believes";
  let trueSeeingPierced = false;
  let trueSeeingBlockedByMindBlank = false;

  if (unaffectedByMindAffecting) {
    beliefState = "disbelieved";
  } else if (markerCtx.shadowConfig && isObjectTarget) {
    // CRB pp. 340-341: Objects automatically disbelieve shadow spells.
    beliefState = "disbelieved";
  } else if (autoEvaluateTrueSeeing && hasTrueSeeing && inTrueSeeingRange && beliefState !== "unseen") {
    if (markerCtx.mindBlankProtected) {
      trueSeeingBlockedByMindBlank = true;
    } else {
      beliefState = "disbelieved";
      trueSeeingPierced = true;
    }
  }

  const shadowAnalytics = markerCtx.shadowConfig
    ? evaluateShadowCast({
      spellKey: markerCtx.shadowConfig.spellKey,
      targetWillMod: obsInput.willSaveBonus,
      casterStatMod: markerCtx.shadowConfig.casterStatMod,
      spellFocusBonus: markerCtx.shadowConfig.spellFocusBonus,
      solidShadows: markerCtx.shadowSolid,
      isDamaging: markerCtx.shadowIsDamaging,
      isObjectTarget,
      targetSr: sr,
      casterLevel: markerCtx.casterLevel,
      srPenetrationBonus: markerCtx.shadowConfig.srPenetrationBonus ?? 0,
      extraDcBonus: markerCtx.shadowConfig.extraDcBonus,
      dcOverride: markerCtx.dc,
      mimickedSpellLevel: markerCtx.shadowConfig.mimickedSpellLevel,
      metamagicReducer: markerCtx.shadowConfig.metamagicReducer,
      metamagicRod: markerCtx.shadowConfig.metamagicRod,
      metamagicRodTier: markerCtx.shadowConfig.metamagicRodTier,
      metamagicRodCharges: markerCtx.shadowConfig.metamagicRodCharges,
    })
    : null;

  const realityMultiplier =
    beliefState === "disbelieved" && markerCtx.shadowConfig
      ? markerCtx.shadowDisbelievedMultiplier
      : 1.0;

  return Object.freeze({
    observerId: obsInput.observerId,
    name: obsInput.name,
    ownerUserIds,
    willSaveBonus: Math.trunc(obsInput.willSaveBonus),
    beliefState,
    hasTrueSeeing,
    trueSeeingRangeFt,
    distanceFt,
    trueSeeingPierced,
    trueSeeingBlockedByMindBlank,
    disbeliefAttempted: beliefState === "disbelieved" || beliefState === "interacted",
    informedByDisbeliever: Boolean(obsInput.informedByDisbeliever),
    isMindless,
    immuneMindAffecting,
    unaffectedByMindAffecting,
    isObjectTarget,
    sr,
    lastWillRoll: null,
    opacity: computeObserverOpacityForMarker(beliefState, obsInput.observerId, markerCtx),
    realityMultiplier,
    realityPercent: Math.round(realityMultiplier * 100),
    shadowAnalytics,
  });
}

function hasActiveEffortlessTrickeryMarker(
  state: FigmentManagerState,
  casterId: string,
): boolean {
  return Object.values(state.markers).some(
    (m) =>
      m.casterId === casterId &&
      m.status === "active" &&
      m.concentrationActive &&
      m.usesEffortlessTrickery,
  );
}

/**
 * Places a new Figment / Illusion / Shadow marker into the state machine.
 */
export function placeFigmentMarker(
  state: FigmentManagerState,
  input: PlaceFigmentMarkerInput,
): PlaceFigmentMarkerResult {
  const inferredKey =
    input.spellKey && input.spellKey !== "custom"
      ? input.spellKey
      : input.spellName
        ? resolveIllusionSpellKey(input.spellName)
        : null;
  const spec = inferredKey ? ILLUSION_MARKER_SPELLS[inferredKey] : null;

  const spellKey: IllusionMarkerSpellKey | "custom" = spec ? spec.key : "custom";
  const shadowSpec = input.shadowMagic ? SHADOW_SPELLS[input.shadowMagic.spellKey] : null;
  const spellName = input.spellName ?? spec?.name ?? shadowSpec?.name ?? "Illusion";
  // Infer canonical Shadow spell level when shadowMagic is provided so resolveMetamagic uses real level (not 1).
  const baseSpellLevel = Math.max(
    0,
    Math.trunc(input.spellLevel ?? shadowSpec?.spellLevel ?? spec?.spellLevel ?? 1),
  );
  const subschool: IllusionSubschool =
    input.subschool ?? (input.shadowMagic ? "shadow" : spec?.subschool ?? "figment");
  const casterLevel = Math.max(1, Math.trunc(input.caster.casterLevel));
  const opaqueToDisbelievers = Boolean(
    spec?.opaqueToNonCasterDisbelievers || normalizeFeatureKey(spellName) === "illusory wall",
  );
  // Default targetKind: area for catalog figment/terrain spells; creature for non-area glamers/custom creature targets.
  const targetKind: "area" | "creature" =
    input.targetKind
    ?? (spec !== null
      ? "area"
      : subschool === "glamer" || subschool === "shadow" || subschool === "phantasm"
        ? "creature"
        : "area");

  // Collect metamagic applied (including Fleeting Spell, Extend Spell & Solid Shadows)
  const appliedMmSet = new Set<string>(
    (input.appliedMetamagic ?? []).map(normalizeMetamagicKey).filter((k) => k.length > 0),
  );
  if (input.isFleeting) {
    appliedMmSet.add("fleeting spell");
  }
  if (input.shadowMagic?.solidShadows) {
    appliedMmSet.add("solid shadows");
  }
  const appliedMetamagic = [...appliedMmSet];

  const isFleeting = appliedMmSet.has("fleeting spell");
  const isExtended = appliedMmSet.has("extend spell");
  const fleetingExtendedCancelled = isFleeting && isExtended;
  const solidShadowsApplied = Boolean(input.shadowMagic?.solidShadows) || appliedMmSet.has("solid shadows");
  const ownedMetamagicFeats = [...(input.caster.feats ?? [])];
  if (input.caster.hasFleetingSpell) ownedMetamagicFeats.push("Fleeting Spell");

  let metamagicResolution: MetamagicResolutionResult | null = null;
  const metamagicWarnings: string[] = [];
  if (appliedMetamagic.length > 0) {
    metamagicResolution = resolveMetamagic({
      spellName,
      baseSpellLevel,
      appliedMetamagic,
      ownedMetamagicFeats,
      ownedRods: input.caster.ownedRods,
    });
    for (const v of metamagicResolution.violations) {
      metamagicWarnings.push(v.message);
    }
  }

  const effectiveSlotLevel = metamagicResolution
    ? metamagicResolution.effectiveSlotLevel
    : baseSpellLevel;
  const dcSpellLevel = metamagicResolution
    ? metamagicResolution.effectiveDcSpellLevel
    : baseSpellLevel;

  // CRB p. 313: Mind Blank targets one creature and cannot shield area figments from True Seeing.
  let mindBlankProtected = Boolean(input.mindBlankProtected);
  if (mindBlankProtected && targetKind === "area") {
    mindBlankProtected = false;
    metamagicWarnings.push("Mind Blank targets one creature and cannot shield an area illusion (CRB p. 313).");
  }

  // Shadow magic configuration wired directly to module/engine/shadow-disbelief.ts
  let shadowMeta: FigmentMarker["shadowMagic"] = null;
  let computedDc: number;
  if (input.shadowMagic) {
    const sm = input.shadowMagic;
    const solid = solidShadowsApplied;
    const isDamaging = sm.isDamaging ?? true;
    const effReality = effectiveRealityFraction(sm.spellKey, solid);
    const baseReality = effectiveRealityFraction(sm.spellKey, false);
    const shadowDc = computeShadowDC({
      spellKey: sm.spellKey,
      casterStatMod: sm.casterStatMod ?? input.caster.castingAbilityMod,
      spellFocusBonus: sm.spellFocusBonus ?? 0,
      extraDcBonus: sm.extraDcBonus ?? input.extraDcBonus ?? 0,
      dcOverride: input.dc ?? sm.dcOverride,
    });
    const extraNonSolidAdj = Math.max(
      0,
      (metamagicResolution ? metamagicResolution.rawMetamagicAdjustment - (solid ? 1 : 0) : 0),
    );
    const shadowEval = evaluateShadowCast({
      spellKey: sm.spellKey,
      targetWillMod: 0,
      casterStatMod: sm.casterStatMod ?? input.caster.castingAbilityMod,
      spellFocusBonus: sm.spellFocusBonus ?? 0,
      solidShadows: solid,
      isDamaging,
      isObjectTarget: sm.isObjectTarget ?? false,
      targetSr: sm.targetSr ?? 0,
      casterLevel,
      srPenetrationBonus: sm.srPenetrationBonus ?? 0,
      extraMetamagicAdjustment: extraNonSolidAdj,
      extraDcBonus: sm.extraDcBonus ?? input.extraDcBonus ?? 0,
      dcOverride: shadowDc,
      mimickedSpellLevel: sm.mimickedSpellLevel,
      metamagicReducer: sm.metamagicReducer ?? (metamagicResolution?.effectiveReducerApplied ?? 0),
      metamagicRod: sm.metamagicRod ?? Boolean(metamagicResolution?.rodCoveredMetamagic === "solid shadows"),
      metamagicRodTier: sm.metamagicRodTier,
      metamagicRodCharges: sm.metamagicRodCharges,
    });
    computedDc = shadowDc;
    shadowMeta = Object.freeze({
      spellKey: sm.spellKey,
      solidShadows: solid,
      isDamaging,
      baseReality,
      effectiveReality: effReality,
      effectiveRealityPercent: Math.round(effReality * 100),
      disbelievedMultiplier: shadowEval.disbelievedMultiplier,
      disbeliefDc: shadowDc,
      srApplies: true,
    });
    if (!shadowEval.legal) {
      const reason = shadowEval.blockedReason ?? "Illegal shadow magic placement.";
      const blockedMarker: FigmentMarker = Object.freeze({
        id: input.id ?? `blocked-shadow:${sm.spellKey}`,
        spellKey,
        spellUuid: input.spellUuid ?? `Compendium.pf1.spells.Item.${spellKey}`,
        spellName,
        spellLevel: baseSpellLevel,
        effectiveSlotLevel: shadowEval.effectiveSlotLevel,
        subschool,
        targetKind,
        casterId: input.caster.id,
        casterName: input.caster.name,
        casterUserId: input.caster.userId ?? null,
        casterLevel,
        dc: computedDc,
        status: "dismissed",
        mindBlankProtected,
        opaqueToDisbelievers,
        isFleeting,
        fleetingExtendedCancelled,
        canSwiftDismiss: false,
        dismissActionCost: "none",
        requiresConcentration: false,
        concentrationActive: false,
        actionCost: "standard",
        usesEffortlessTrickery: false,
        maintainedThisRound: false,
        roundsMaintained: 0,
        baseDurationRounds: 0,
        effectiveDurationRounds: 0,
        remainingDurationRounds: 0,
        awaitingTrigger: false,
        isPermanent: false,
        madePermanentByExtendedIllusions: false,
        durationHalvedByFleeting: false,
        lingerRounds: 0,
        extendedIllusionsBonusRounds: 0,
        extendedIllusionsPermanentEligible: false,
        lingerRemainingRounds: 0,
        linkedEffectIds: Object.freeze([]),
        shadowMagic: shadowMeta,
        metamagicResolution,
        observers: Object.freeze({}),
        checkEnricherCommand: `@Check[will;dc=${computedDc};traits=illusion,disbelief]`,
        originalBookVerified: false,
      });
      return {
        state,
        marker: blockedMarker,
        metamagicWarnings: [...metamagicWarnings, reason],
        blocked: true,
        blockedReason: reason,
      };
    }
  } else {
    computedDc =
      input.dc !== undefined
        ? Math.trunc(input.dc)
        : 10 + dcSpellLevel + Math.trunc(input.caster.castingAbilityMod) + Math.trunc(input.extraDcBonus ?? 0);
  }

  const requiresConcentration =
    input.requiresConcentration !== undefined
      ? input.requiresConcentration
      : spec
        ? spec.requiresConcentration
        : false;
  const isPermanentSpec = spec?.durationKind === "permanent";
  const isTriggeredPermanent = spec?.durationKind === "triggered-rounds-per-level";

  // Base duration before Fleeting/Extend modifications
  let baseDurationRounds: number | null = null;
  if (input.baseDurationRounds !== undefined) {
    baseDurationRounds = Math.max(0, Math.trunc(input.baseDurationRounds));
  } else if (spec && !spec.requiresConcentration && spec.roundsPerCasterLevel > 0) {
    baseDurationRounds = spec.roundsPerCasterLevel * casterLevel;
  } else if (spec && spec.durationKind === "concentration-plus-hours-per-level") {
    baseDurationRounds = spec.roundsPerCasterLevel * casterLevel;
  }

  // UI p. 150: Fleeting Spell CANNOT apply to permanent spells (incl. Programmed Image / Illusory Wall)
  // or non-concentration spells with duration < 2 rounds (would halve to 0 rounds).
  if (isFleeting) {
    let fleetingBlock: string | null = null;
    if (isPermanentSpec || isTriggeredPermanent) {
      fleetingBlock = `fleeting_spell_ineligible_permanent:${spellKey}`;
    } else if (!requiresConcentration && baseDurationRounds !== null && baseDurationRounds < 2) {
      fleetingBlock = `fleeting_spell_requires_at_least_2_rounds:${baseDurationRounds}`;
    }
    if (fleetingBlock !== null) {
      const blockedMarker: FigmentMarker = Object.freeze({
        id: input.id ?? `blocked-fleeting:${spellKey}`,
        spellKey,
        spellUuid: input.spellUuid ?? `Compendium.pf1.spells.Item.${spellKey}`,
        spellName,
        spellLevel: baseSpellLevel,
        effectiveSlotLevel,
        subschool,
        targetKind,
        casterId: input.caster.id,
        casterName: input.caster.name,
        casterUserId: input.caster.userId ?? null,
        casterLevel,
        dc: computedDc,
        status: "dismissed",
        mindBlankProtected,
        opaqueToDisbelievers,
        isFleeting: false,
        fleetingExtendedCancelled: false,
        canSwiftDismiss: false,
        dismissActionCost: "none",
        requiresConcentration: false,
        concentrationActive: false,
        actionCost: "standard",
        usesEffortlessTrickery: false,
        maintainedThisRound: false,
        roundsMaintained: 0,
        baseDurationRounds,
        effectiveDurationRounds: 0,
        remainingDurationRounds: 0,
        awaitingTrigger: false,
        isPermanent: isPermanentSpec,
        madePermanentByExtendedIllusions: false,
        durationHalvedByFleeting: false,
        lingerRounds: 0,
        extendedIllusionsBonusRounds: 0,
        extendedIllusionsPermanentEligible: false,
        lingerRemainingRounds: 0,
        linkedEffectIds: Object.freeze([]),
        shadowMagic: shadowMeta,
        metamagicResolution,
        observers: Object.freeze({}),
        checkEnricherCommand: `@Check[will;dc=${computedDc};traits=illusion,disbelief]`,
        originalBookVerified: false,
      });
      return {
        state,
        marker: blockedMarker,
        metamagicWarnings: [...metamagicWarnings, fleetingBlock],
        blocked: true,
        blockedReason: fleetingBlock,
      };
    }
  }

  // Effortless Trickery (Gnome feat): 1 active illusion spell maintained as a swift action
  const qualifiesForEffortless =
    requiresConcentration &&
    casterHasEffortlessTrickery(input.caster) &&
    !hasActiveEffortlessTrickeryMarker(state, input.caster.id);
  const actionCost: ConcentrationActionCost = qualifiesForEffortless ? "swift" : "standard";

  // CRB p. 206: Casting a new standard-action concentration spell breaks prior standard-action concentration.
  let workingState = state;
  if (requiresConcentration && actionCost === "standard") {
    for (const existing of Object.values(workingState.markers)) {
      if (
        existing.casterId === input.caster.id
        && existing.status === "active"
        && existing.concentrationActive
        && existing.actionCost === "standard"
      ) {
        workingState = stopConcentration(workingState, existing.id).state;
      }
    }
  }

  // UI p. 150: Extend Spell + Fleeting Spell cancel each other's duration modifier (duration unchanged).
  let effectiveDurationRounds: number | null = baseDurationRounds;
  if (baseDurationRounds !== null) {
    if (fleetingExtendedCancelled) {
      effectiveDurationRounds = baseDurationRounds;
    } else if (isFleeting) {
      effectiveDurationRounds = Math.floor(baseDurationRounds * 0.5);
    } else if (isExtended) {
      effectiveDurationRounds = baseDurationRounds * 2;
    }
  }

  // Linger rounds: base spell linger (halved if Fleeting without Extend) + Extended Illusions bonus (when concentration)
  const rawBaseLinger =
    input.baseLingerRounds !== undefined
      ? Math.max(0, Math.trunc(input.baseLingerRounds))
      : spec
        ? spec.durationKind === "concentration-plus-hours-per-level"
          ? spec.roundsPerCasterLevel * casterLevel
          : spec.baseLingerRounds
        : 0;
  const effectiveBaseLinger =
    fleetingExtendedCancelled
      ? rawBaseLinger
      : isFleeting
        ? Math.floor(rawBaseLinger * 0.5)
        : isExtended
          ? rawBaseLinger * 2
          : rawBaseLinger;
  const extendedIllusionsBonusRounds = computeExtendedIllusionsBonus(
    input.caster,
    requiresConcentration,
  );
  const lingerRounds = requiresConcentration
    ? effectiveBaseLinger + extendedIllusionsBonusRounds
    : 0;
  const extendedIllusionsPermanentEligible =
    requiresConcentration &&
    casterHasExtendedIllusions(input.caster) &&
    (input.caster.wizardLevel ?? 0) >= 20;

  const canSwiftDismiss = isFleeting;
  const dismissActionCost: DismissActionCost = canSwiftDismiss
    ? "swift"
    : spec?.dismissibleByDefault || requiresConcentration
      ? "standard"
      : "none";

  const autoEvalTrueSeeing = input.autoEvaluateTrueSeeing ?? true;
  const observerRecords: Record<string, ObserverBeliefRecord> = {};
  for (const obs of input.observers ?? []) {
    observerRecords[obs.observerId] = buildObserverRecord(
      obs,
      {
        casterId: input.caster.id,
        casterLevel,
        subschool,
        dc: computedDc,
        mindBlankProtected,
        opaqueToDisbelievers,
        shadowConfig: input.shadowMagic ?? null,
        shadowSolid: shadowMeta?.solidShadows ?? false,
        shadowIsDamaging: shadowMeta?.isDamaging ?? true,
        shadowDisbelievedMultiplier: shadowMeta?.disbelievedMultiplier ?? 1.0,
      },
      autoEvalTrueSeeing,
    );
  }

  const markerCount = Object.keys(workingState.markers).length;
  const id =
    input.id ??
    `figment:${spellKey}:${input.caster.id}:${markerCount + 1}`;
  const spellUuid =
    input.spellUuid ?? `Compendium.pf1.spells.Item.${spellKey}`;

  const marker: FigmentMarker = Object.freeze({
    id,
    spellKey,
    spellUuid,
    spellName,
    spellLevel: baseSpellLevel,
    effectiveSlotLevel,
    subschool,
    targetKind,
    casterId: input.caster.id,
    casterName: input.caster.name,
    casterUserId: input.caster.userId ?? null,
    casterLevel,
    dc: computedDc,
    status: "active",
    mindBlankProtected,
    opaqueToDisbelievers,
    isFleeting,
    fleetingExtendedCancelled,
    canSwiftDismiss,
    dismissActionCost,
    requiresConcentration,
    concentrationActive: requiresConcentration,
    actionCost,
    usesEffortlessTrickery: qualifiesForEffortless,
    maintainedThisRound: requiresConcentration,
    roundsMaintained: requiresConcentration ? 1 : 0,
    baseDurationRounds,
    effectiveDurationRounds,
    remainingDurationRounds: requiresConcentration || isPermanentSpec ? null : effectiveDurationRounds,
    awaitingTrigger: isTriggeredPermanent,
    isPermanent: isPermanentSpec,
    madePermanentByExtendedIllusions: false,
    durationHalvedByFleeting:
      isFleeting && !fleetingExtendedCancelled && (baseDurationRounds !== null || rawBaseLinger > 0),
    lingerRounds,
    extendedIllusionsBonusRounds,
    extendedIllusionsPermanentEligible,
    lingerRemainingRounds: 0,
    linkedEffectIds: Object.freeze([...(input.linkedEffectIds ?? [])]),
    shadowMagic: shadowMeta,
    metamagicResolution,
    observers: Object.freeze(observerRecords),
    checkEnricherCommand: `@Check[will;dc=${computedDc};traits=illusion,disbelief]`,
    originalBookVerified: false,
  });

  const nextState: FigmentManagerState = Object.freeze({
    ...workingState,
    markers: Object.freeze({
      ...workingState.markers,
      [marker.id]: marker,
    }),
  });

  return {
    state: nextState,
    marker,
    metamagicWarnings,
  };
}

// ============================================================================
// Per-Observer Belief, Canvas Opacity & True Seeing vs Mind Blank
// ============================================================================

/**
 * Returns the canvas opacity for a single observer token (`0.3` ONLY if disbelieved,
 * except CRB p. 299 Illusory Wall which remains opaque `1.0` to non-caster disbelievers).
 */
export function getObserverOpacity(
  marker: FigmentMarker,
  observerId: string,
): number {
  const obs = marker.observers[observerId];
  if (!obs) return BELIEVED_OPACITY;
  return computeObserverOpacityForMarker(obs.beliefState, observerId, marker);
}

/**
 * Returns the canvas opacity rendered for a specific Foundry user.
 *
 * Strictly enforces: `0.3` ghosted ONLY for owners of disbelieving observers
 * (and NEVER for non-caster disbelievers of Illusory Wall per CRB p. 299);
 * `1.0` solid for believers, allies who have not disbelieved, and observers
 * whose state is `unseen` / `believes` / `interacted`.
 */
export function getUserCanvasOpacity(
  marker: FigmentMarker,
  userId: string,
  options?: {
    readonly isGm?: boolean;
    readonly controlledObserverIds?: readonly string[];
  },
): number {
  if (options?.isGm) {
    // GMs see full marker visibility on the canvas (never hidden/ghosted out of sight).
    return BELIEVED_OPACITY;
  }
  if (marker.opaqueToDisbelievers) {
    // CRB p. 299: Only the caster can see through Illusory Wall.
    return marker.casterUserId !== null && userId === marker.casterUserId
      ? DISBELIEVED_OPACITY
      : BELIEVED_OPACITY;
  }
  const allOwned = Object.values(marker.observers).filter((obs) =>
    obs.ownerUserIds.includes(userId),
  );
  if (allOwned.length === 0) {
    return BELIEVED_OPACITY;
  }

  const controlled = options?.controlledObserverIds;
  const relevant =
    controlled && controlled.length > 0
      ? allOwned.filter((obs) => controlled.includes(obs.observerId))
      : allOwned;

  if (relevant.length === 0) {
    return BELIEVED_OPACITY;
  }

  // Ghost to 0.3 ONLY when every relevant observer owned by this user has disbelieved.
  const allDisbelieved = relevant.every((obs) => obs.beliefState === "disbelieved");
  return allDisbelieved ? DISBELIEVED_OPACITY : BELIEVED_OPACITY;
}

export interface ObserverSightEvaluation {
  readonly observerId: string;
  readonly hasTrueSeeing: boolean;
  readonly inTrueSeeingRange: boolean;
  readonly mindBlankProtected: boolean;
  readonly trueSeeingPierces: boolean;
  readonly trueSeeingBlockedByMindBlank: boolean;
  readonly expectedDisbeliefProbability: number;
  readonly shadowEffectiveReality: number;
  readonly effectiveOpacity: number;
  readonly originalBookVerified: false;
}

/**
 * Read-only evaluation of how an observer perceives a placed illusion marker,
 * integrating `True Seeing` range (120 ft), `Mind Blank` protection, and
 * `module/engine/shadow-disbelief.ts` probabilities and reality scaling.
 */
export function evaluateObserverSight(
  marker: FigmentMarker,
  observerId: string,
): ObserverSightEvaluation {
  const obs = marker.observers[observerId];
  if (!obs) {
    throw new Error(`Observer "${observerId}" is not registered on marker "${marker.id}".`);
  }

  const inTrueSeeingRange =
    obs.distanceFt === null || obs.distanceFt <= obs.trueSeeingRangeFt;
  const trueSeeingPierces =
    obs.hasTrueSeeing && inTrueSeeingRange && !marker.mindBlankProtected;
  const trueSeeingBlockedByMindBlank =
    obs.hasTrueSeeing && inTrueSeeingRange && marker.mindBlankProtected;

  const expectedDisbeliefProb = trueSeeingPierces
    ? 1.0
    : disbeliefProbability(
      marker.dc,
      obs.willSaveBonus + (obs.informedByDisbeliever ? INFORMED_DISBELIEF_BONUS : 0),
    );

  const shadowEffectiveReality = marker.shadowMagic
    ? marker.shadowMagic.disbelievedMultiplier
    : 1.0;

  const effectiveOpacity =
    (obs.beliefState === "disbelieved" || trueSeeingPierces)
      ? computeObserverOpacityForMarker("disbelieved", obs.observerId, marker)
      : BELIEVED_OPACITY;

  return Object.freeze({
    observerId: obs.observerId,
    hasTrueSeeing: obs.hasTrueSeeing,
    inTrueSeeingRange,
    mindBlankProtected: marker.mindBlankProtected,
    trueSeeingPierces,
    trueSeeingBlockedByMindBlank,
    expectedDisbeliefProbability: expectedDisbeliefProb,
    shadowEffectiveReality,
    effectiveOpacity,
    originalBookVerified: false,
  });
}

/**
 * Registers or updates an observer on an active marker.
 */
export function registerObserverOnMarker(
  state: FigmentManagerState,
  markerId: string,
  observer: IllusionObserverInput,
  options?: { readonly autoEvaluateTrueSeeing?: boolean },
): FigmentManagerState {
  const marker = state.markers[markerId];
  if (!marker) {
    throw new Error(`Figment marker "${markerId}" not found.`);
  }

  const shadowConfig: MarkerShadowConfig | null = marker.shadowMagic
    ? {
      spellKey: marker.shadowMagic.spellKey,
      solidShadows: marker.shadowMagic.solidShadows,
      isDamaging: marker.shadowMagic.isDamaging,
      dcOverride: marker.dc,
    }
    : null;

  const record = buildObserverRecord(
    observer,
    {
      casterId: marker.casterId,
      casterLevel: marker.casterLevel,
      subschool: marker.subschool,
      dc: marker.dc,
      mindBlankProtected: marker.mindBlankProtected,
      opaqueToDisbelievers: marker.opaqueToDisbelievers,
      shadowConfig,
      shadowSolid: marker.shadowMagic?.solidShadows ?? false,
      shadowIsDamaging: marker.shadowMagic?.isDamaging ?? true,
      shadowDisbelievedMultiplier: marker.shadowMagic?.disbelievedMultiplier ?? 1.0,
    },
    options?.autoEvaluateTrueSeeing ?? true,
  );

  const updatedMarker: FigmentMarker = Object.freeze({
    ...marker,
    observers: Object.freeze({
      ...marker.observers,
      [record.observerId]: record,
    }),
  });

  return Object.freeze({
    ...state,
    markers: Object.freeze({
      ...state.markers,
      [markerId]: updatedMarker,
    }),
  });
}

/**
 * Manually sets an observer's belief state (GM Disbelief Tracker state chip click).
 */
export function setObserverBeliefState(
  state: FigmentManagerState,
  markerId: string,
  observerId: string,
  beliefState: IllusionBeliefState,
): FigmentManagerState {
  const marker = state.markers[markerId];
  if (!marker) {
    throw new Error(`Figment marker "${markerId}" not found.`);
  }
  const existing = marker.observers[observerId];
  if (!existing) {
    throw new Error(`Observer "${observerId}" not found on marker "${markerId}".`);
  }

  const realityMultiplier =
    beliefState === "disbelieved" && marker.shadowMagic
      ? marker.shadowMagic.disbelievedMultiplier
      : 1.0;

  const updatedObserver: ObserverBeliefRecord = Object.freeze({
    ...existing,
    beliefState,
    opacity: computeObserverOpacityForMarker(beliefState, observerId, marker),
    realityMultiplier,
    realityPercent: Math.round(realityMultiplier * 100),
  });

  const updatedMarker: FigmentMarker = Object.freeze({
    ...marker,
    observers: Object.freeze({
      ...marker.observers,
      [observerId]: updatedObserver,
    }),
  });

  return Object.freeze({
    ...state,
    markers: Object.freeze({
      ...state.markers,
      [markerId]: updatedMarker,
    }),
  });
}

export interface ResolveObserverDisbeliefOptions {
  /** True if another disbelieving ally informed this observer (+4 Will bonus per CRB p. 173). */
  readonly informedByDisbeliever?: boolean;
  /** True if incontrovertible proof was presented (automatic disbelief per CRB p. 173). */
  readonly proofProvided?: boolean;
  /** Optional pre-rolled d20 natural result for deterministic table play/tests. */
  readonly preRolled?: number;
  readonly rng?: SpellRngInput;
}

export interface ObserverDisbeliefResult {
  readonly state: FigmentManagerState;
  readonly marker: FigmentMarker;
  readonly observer: ObserverBeliefRecord;
  readonly disbelieved: boolean;
  readonly method: "true-seeing" | "proof" | "will-save" | "object-auto" | "mind-affecting-immune";
  readonly trueSeeingBlockedByMindBlank: boolean;
  readonly willRoll: WillSaveRollOutcome | null;
  readonly opacity: number;
  readonly realityMultiplier: number;
  readonly realityPercent: number;
  readonly shadowAnalytics: ShadowCastResult | null;
  readonly originalBookVerified: false;
}

/**
 * Resolves an observer's interaction / Will disbelief attempt against an illusion
 * or Shadow Magic marker, checking `True Seeing` vs `Mind Blank` first and
 * wiring residual Shadow reality through `module/engine/shadow-disbelief.ts`.
 */
export function resolveObserverDisbelief(
  state: FigmentManagerState,
  markerId: string,
  observerId: string,
  options: ResolveObserverDisbeliefOptions = {},
): ObserverDisbeliefResult {
  const marker = state.markers[markerId];
  if (!marker) {
    throw new Error(`Figment marker "${markerId}" not found.`);
  }
  const existing = marker.observers[observerId];
  if (!existing) {
    throw new Error(`Observer "${observerId}" not found on marker "${markerId}".`);
  }

  const inTrueSeeingRange =
    existing.distanceFt === null || existing.distanceFt <= existing.trueSeeingRangeFt;
  const trueSeeingBlockedByMindBlank =
    existing.hasTrueSeeing && inTrueSeeingRange && marker.mindBlankProtected;
  const trueSeeingPierces =
    existing.hasTrueSeeing && inTrueSeeingRange && !marker.mindBlankProtected;

  const informed = options.informedByDisbeliever ?? existing.informedByDisbeliever;
  const effectiveWillMod = existing.willSaveBonus + (informed ? INFORMED_DISBELIEF_BONUS : 0);

  let method: ObserverDisbeliefResult["method"];
  let disbelieved: boolean;
  let nextBelief: IllusionBeliefState;
  let willRoll: WillSaveRollOutcome | null = null;

  if (existing.unaffectedByMindAffecting) {
    method = "mind-affecting-immune";
    disbelieved = true;
    nextBelief = "disbelieved";
  } else if (marker.shadowMagic && existing.isObjectTarget) {
    method = "object-auto";
    disbelieved = true;
    nextBelief = "disbelieved";
  } else if (trueSeeingPierces) {
    method = "true-seeing";
    disbelieved = true;
    nextBelief = "disbelieved";
  } else if (options.proofProvided) {
    method = "proof";
    disbelieved = true;
    nextBelief = "disbelieved";
  } else {
    method = "will-save";
    const rng = normalizeRng(options.rng);
    willRoll = rollWillSave(marker.dc, effectiveWillMod, rng, options.preRolled);
    disbelieved = willRoll.passed;
    nextBelief = disbelieved ? "disbelieved" : "interacted";
  }

  const shadowAnalytics = marker.shadowMagic
    ? evaluateShadowCast({
      spellKey: marker.shadowMagic.spellKey,
      targetWillMod: effectiveWillMod,
      solidShadows: marker.shadowMagic.solidShadows,
      isDamaging: marker.shadowMagic.isDamaging,
      isObjectTarget: existing.isObjectTarget,
      targetSr: existing.sr,
      casterLevel: marker.casterLevel,
      dcOverride: marker.dc,
    })
    : null;

  const realityMultiplier =
    disbelieved && marker.shadowMagic
      ? (shadowAnalytics?.disbelievedMultiplier ?? marker.shadowMagic.disbelievedMultiplier)
      : 1.0;
  const realityPercent = Math.round(realityMultiplier * 100);
  const opacity = computeObserverOpacityForMarker(nextBelief, observerId, marker);

  const updatedObserver: ObserverBeliefRecord = Object.freeze({
    ...existing,
    beliefState: nextBelief,
    trueSeeingPierced: trueSeeingPierces,
    trueSeeingBlockedByMindBlank,
    disbeliefAttempted: true,
    informedByDisbeliever: informed,
    lastWillRoll: willRoll,
    opacity,
    realityMultiplier,
    realityPercent,
    shadowAnalytics,
  });

  const updatedMarker: FigmentMarker = Object.freeze({
    ...marker,
    observers: Object.freeze({
      ...marker.observers,
      [observerId]: updatedObserver,
    }),
  });

  const nextState: FigmentManagerState = Object.freeze({
    ...state,
    markers: Object.freeze({
      ...state.markers,
      [markerId]: updatedMarker,
    }),
  });

  return {
    state: nextState,
    marker: updatedMarker,
    observer: updatedObserver,
    disbelieved,
    method,
    trueSeeingBlockedByMindBlank,
    willRoll,
    opacity,
    realityMultiplier,
    realityPercent,
    shadowAnalytics,
    originalBookVerified: false,
  };
}

/**
 * Batch-rolls Will disbelief checks for multiple selected observers from the GM Disbelief Tracker.
 */
export function batchResolveObserverDisbelief(
  state: FigmentManagerState,
  markerId: string,
  observerIds: readonly string[],
  options: Omit<ResolveObserverDisbeliefOptions, "preRolled"> = {},
): {
  readonly state: FigmentManagerState;
  readonly results: readonly ObserverDisbeliefResult[];
} {
  let currentState = state;
  const results: ObserverDisbeliefResult[] = [];
  for (const observerId of observerIds) {
    const res = resolveObserverDisbelief(currentState, markerId, observerId, options);
    currentState = res.state;
    results.push(res);
  }
  return { state: currentState, results };
}

// ============================================================================
// Concentration Maintenance, Extended Illusions Linger & Injury Prompts
// ============================================================================

export interface MaintainConcentrationResult {
  readonly state: FigmentManagerState;
  readonly marker: FigmentMarker;
  readonly maintained: boolean;
  readonly actionCost: ConcentrationActionCost;
  readonly usesEffortlessTrickery: boolean;
  readonly reason: string | null;
}

/**
 * Maintains concentration on an active illusion marker for the current round,
 * consuming a swift action with `Effortless Trickery` or a standard action by default.
 */
export function maintainConcentration(
  state: FigmentManagerState,
  markerId: string,
): MaintainConcentrationResult {
  const marker = state.markers[markerId];
  if (!marker) {
    throw new Error(`Figment marker "${markerId}" not found.`);
  }
  if (marker.status !== "active" || !marker.concentrationActive) {
    return {
      state,
      marker,
      maintained: false,
      actionCost: marker.actionCost,
      usesEffortlessTrickery: marker.usesEffortlessTrickery,
      reason: "Marker is not actively sustained by concentration.",
    };
  }
  if (marker.maintainedThisRound) {
    return {
      state,
      marker,
      maintained: false,
      actionCost: marker.actionCost,
      usesEffortlessTrickery: marker.usesEffortlessTrickery,
      reason: "Concentration was already maintained this round.",
    };
  }

  const updatedMarker: FigmentMarker = Object.freeze({
    ...marker,
    maintainedThisRound: true,
    roundsMaintained: marker.roundsMaintained + 1,
  });

  return {
    state: Object.freeze({
      ...state,
      markers: Object.freeze({
        ...state.markers,
        [markerId]: updatedMarker,
      }),
    }),
    marker: updatedMarker,
    maintained: true,
    actionCost: updatedMarker.actionCost,
    usesEffortlessTrickery: updatedMarker.usesEffortlessTrickery,
    reason: null,
  };
}

/**
 * Explicitly ceases concentration on a marker (entering linger if `lingerRounds > 0`,
 * becoming permanent at Wizard L20 Extended Illusions if `makePermanent: true`,
 * or expiring immediately if `lingerRounds === 0`).
 */
export function stopConcentration(
  state: FigmentManagerState,
  markerId: string,
  options?: { readonly makePermanent?: boolean },
): {
  readonly state: FigmentManagerState;
  readonly marker: FigmentMarker;
  readonly enteredLinger: boolean;
  readonly madePermanent: boolean;
  readonly lingerRemainingRounds: number;
  readonly expired: boolean;
  readonly removedEffectIds: readonly string[];
} {
  const marker = state.markers[markerId];
  if (!marker) {
    throw new Error(`Figment marker "${markerId}" not found.`);
  }
  if (marker.status !== "active" || !marker.concentrationActive) {
    return {
      state,
      marker,
      enteredLinger: marker.status === "lingering",
      madePermanent: marker.madePermanentByExtendedIllusions,
      lingerRemainingRounds: marker.lingerRemainingRounds,
      expired: marker.status === "expired",
      removedEffectIds: [],
    };
  }

  // CRB p. 81: At 20th level, Wizard's Extended Illusions can make one concentration illusion permanent.
  if (options?.makePermanent && marker.extendedIllusionsPermanentEligible) {
    const alreadyHasPermanent = Object.values(state.markers).some(
      (m) =>
        m.casterId === marker.casterId
        && m.id !== marker.id
        && m.status === "active"
        && m.madePermanentByExtendedIllusions,
    );
    if (!alreadyHasPermanent) {
      const permanentMarker: FigmentMarker = Object.freeze({
        ...marker,
        status: "active",
        concentrationActive: false,
        maintainedThisRound: false,
        isPermanent: true,
        madePermanentByExtendedIllusions: true,
        remainingDurationRounds: null,
        lingerRemainingRounds: 0,
      });
      return {
        state: Object.freeze({
          ...state,
          markers: Object.freeze({
            ...state.markers,
            [markerId]: permanentMarker,
          }),
        }),
        marker: permanentMarker,
        enteredLinger: false,
        madePermanent: true,
        lingerRemainingRounds: 0,
        expired: false,
        removedEffectIds: [],
      };
    }
  }

  if (marker.lingerRounds > 0) {
    const lingeringMarker: FigmentMarker = Object.freeze({
      ...marker,
      status: "lingering",
      concentrationActive: false,
      maintainedThisRound: false,
      lingerRemainingRounds: marker.lingerRounds,
    });
    return {
      state: Object.freeze({
        ...state,
        markers: Object.freeze({
          ...state.markers,
          [markerId]: lingeringMarker,
        }),
      }),
      marker: lingeringMarker,
      enteredLinger: true,
      madePermanent: false,
      lingerRemainingRounds: lingeringMarker.lingerRemainingRounds,
      expired: false,
      removedEffectIds: [],
    };
  }

  const expiredMarker: FigmentMarker = Object.freeze({
    ...marker,
    status: "expired",
    concentrationActive: false,
    maintainedThisRound: false,
    lingerRemainingRounds: 0,
  });
  return {
    state: Object.freeze({
      ...state,
      markers: Object.freeze({
        ...state.markers,
        [markerId]: expiredMarker,
      }),
    }),
    marker: expiredMarker,
    enteredLinger: false,
    madePermanent: false,
    lingerRemainingRounds: 0,
    expired: true,
    removedEffectIds: expiredMarker.linkedEffectIds,
  };
}

export interface AdvanceRoundResult {
  readonly state: FigmentManagerState;
  readonly round: number;
  readonly enteredLingerMarkerIds: readonly string[];
  readonly expiredMarkerIds: readonly string[];
  readonly removedEffectIds: readonly string[];
}

/**
 * Triggers an armed `Programmed Image` marker so its 1 round/level countdown begins (CRB p. 326).
 */
export function triggerProgrammedImage(
  state: FigmentManagerState,
  markerId: string,
): { readonly state: FigmentManagerState; readonly marker: FigmentMarker; readonly triggered: boolean } {
  const marker = state.markers[markerId];
  if (!marker) {
    throw new Error(`Figment marker "${markerId}" not found.`);
  }
  if (!marker.awaitingTrigger || marker.status !== "active") {
    return { state, marker, triggered: false };
  }
  const updatedMarker: FigmentMarker = Object.freeze({
    ...marker,
    awaitingTrigger: false,
  });
  return {
    state: Object.freeze({
      ...state,
      markers: Object.freeze({
        ...state.markers,
        [markerId]: updatedMarker,
      }),
    }),
    marker: updatedMarker,
    triggered: true,
  };
}

/**
 * Advances combat by 1 round:
 * - Unmaintained concentration markers stop concentrating (entering linger or expiring).
 * - Maintained concentration markers reset `maintainedThisRound = false` for the new round.
 * - Lingering markers decrement `lingerRemainingRounds` and expire cleanly at 0.
 * - Fixed-duration non-concentration markers decrement `remainingDurationRounds`.
 */
export function advanceCreativeMagicRound(state: FigmentManagerState): AdvanceRoundResult {
  const nextRound = state.round + 1;
  const nextMarkers: Record<string, FigmentMarker> = {};
  const enteredLingerMarkerIds: string[] = [];
  const expiredMarkerIds: string[] = [];
  const removedEffectIds: string[] = [];

  for (const [id, marker] of Object.entries(state.markers)) {
    if (marker.status === "dismissed" || marker.status === "expired" || marker.status === "consumed-shadow-gambit") {
      nextMarkers[id] = marker;
      continue;
    }

    if (marker.status === "lingering") {
      const remaining = Math.max(0, marker.lingerRemainingRounds - 1);
      if (remaining === 0) {
        nextMarkers[id] = Object.freeze({
          ...marker,
          status: "expired",
          lingerRemainingRounds: 0,
        });
        expiredMarkerIds.push(id);
        removedEffectIds.push(...marker.linkedEffectIds);
      } else {
        nextMarkers[id] = Object.freeze({
          ...marker,
          lingerRemainingRounds: remaining,
        });
      }
      continue;
    }

    // status === "active"
    if (marker.concentrationActive) {
      if (!marker.maintainedThisRound) {
        // Concentration lapsed during the round that just elapsed: consume that 1 linger round immediately (no off-by-one).
        const remainingLinger = marker.lingerRounds - 1;
        if (remainingLinger > 0) {
          nextMarkers[id] = Object.freeze({
            ...marker,
            status: "lingering",
            concentrationActive: false,
            maintainedThisRound: false,
            lingerRemainingRounds: remainingLinger,
          });
          enteredLingerMarkerIds.push(id);
        } else {
          nextMarkers[id] = Object.freeze({
            ...marker,
            status: "expired",
            concentrationActive: false,
            maintainedThisRound: false,
            lingerRemainingRounds: 0,
          });
          expiredMarkerIds.push(id);
          removedEffectIds.push(...marker.linkedEffectIds);
        }
      } else {
        nextMarkers[id] = Object.freeze({
          ...marker,
          maintainedThisRound: false,
        });
      }
      continue;
    }

    // Active non-concentration marker with fixed remaining rounds (Programmed Image waits until triggered)
    if (marker.awaitingTrigger) {
      nextMarkers[id] = marker;
      continue;
    }

    if (marker.remainingDurationRounds !== null) {
      const remaining = Math.max(0, marker.remainingDurationRounds - 1);
      if (remaining === 0) {
        nextMarkers[id] = Object.freeze({
          ...marker,
          status: "expired",
          remainingDurationRounds: 0,
        });
        expiredMarkerIds.push(id);
        removedEffectIds.push(...marker.linkedEffectIds);
      } else {
        nextMarkers[id] = Object.freeze({
          ...marker,
          remainingDurationRounds: remaining,
        });
      }
      continue;
    }

    nextMarkers[id] = marker;
  }

  return {
    state: Object.freeze({
      ...state,
      round: nextRound,
      markers: Object.freeze(nextMarkers),
    }),
    round: nextRound,
    enteredLingerMarkerIds,
    expiredMarkerIds,
    removedEffectIds,
  };
}

export interface ConcentrationDamagePrompt {
  readonly markerId: string;
  readonly casterId: string;
  readonly spellName: string;
  readonly spellLevel: number;
  readonly damageTaken: number;
  readonly continuousDamage: boolean;
  readonly dcResult: ConcentrationDCResult;
  readonly dc: number;
  readonly formula: string;
  readonly enricherCommand: string;
  readonly originalBookVerified: false;
}

/**
 * Automatically generates exact PF1e `10 + damage + SL` (or `10 + floor(damage/2) + SL`
 * for continuous damage) Concentration prompts whenever a concentrating caster takes damage.
 * Lingering or non-concentration markers never generate false prompts.
 */
export function generateConcentrationPromptsOnDamage(
  state: FigmentManagerState,
  casterId: string,
  damageTaken: number,
  options?: { readonly continuousDamage?: boolean },
): readonly ConcentrationDamagePrompt[] {
  const dmg = Math.max(0, Math.trunc(damageTaken));
  if (dmg <= 0) {
    return Object.freeze([]);
  }
  const continuous = Boolean(options?.continuousDamage);
  const prompts: ConcentrationDamagePrompt[] = [];

  for (const marker of Object.values(state.markers)) {
    if (
      marker.casterId !== casterId ||
      marker.status !== "active" ||
      !marker.concentrationActive
    ) {
      continue;
    }
    const dcResult = computeConcentrationDC({
      situation: continuous ? "continuous-damage" : "injury",
      spellLevel: marker.spellLevel,
      damageTaken: dmg,
    });
    prompts.push(
      Object.freeze({
        markerId: marker.id,
        casterId: marker.casterId,
        spellName: marker.spellName,
        spellLevel: marker.spellLevel,
        damageTaken: dmg,
        continuousDamage: continuous,
        dcResult,
        dc: dcResult.dc,
        formula: dcResult.formula,
        enricherCommand: `@Check[concentration;dc=${dcResult.dc};spellLevel=${marker.spellLevel}]`,
        originalBookVerified: false,
      }),
    );
  }

  return Object.freeze(prompts);
}

/**
 * Resolves a Concentration check on an actively concentrated marker; if failed,
 * breaks concentration (transitioning to linger if `lingerRounds > 0` or expiring).
 */
export function resolveMarkerInjuryConcentration(
  state: FigmentManagerState,
  input: {
    readonly markerId: string;
    readonly caster: CreativeCasterProfile;
    readonly damageTaken: number;
    readonly continuousDamage?: boolean;
    readonly preRolled?: number;
    readonly rng?: SpellRngInput;
  },
): {
  readonly state: FigmentManagerState;
  readonly check: ConcentrationCheckResult;
  readonly marker: FigmentMarker;
  readonly concentrationBroken: boolean;
  readonly enteredLinger: boolean;
} {
  const marker = state.markers[input.markerId];
  if (!marker) {
    throw new Error(`Figment marker "${input.markerId}" not found.`);
  }
  const check = resolveConcentrationCheck({
    situation: input.continuousDamage ? "continuous-damage" : "injury",
    spellLevel: marker.spellLevel,
    damageTaken: input.damageTaken,
    casterLevel: input.caster.casterLevel,
    castingAbilityMod: input.caster.castingAbilityMod,
    bonus: input.caster.concentrationBonus ?? 0,
    preRolled: input.preRolled,
    rng: input.rng,
  });

  if (check.passed) {
    return {
      state,
      check,
      marker,
      concentrationBroken: false,
      enteredLinger: false,
    };
  }

  const stopped = stopConcentration(state, input.markerId);
  return {
    state: stopped.state,
    check,
    marker: stopped.marker,
    concentrationBroken: true,
    enteredLinger: stopped.enteredLinger,
  };
}

// ============================================================================
// Fleeting Spell One-Click Swift Dismiss (Zero Linger)
// ============================================================================

export interface DismissMarkerResult {
  readonly ok: boolean;
  readonly state: FigmentManagerState;
  readonly marker: FigmentMarker | null;
  readonly actionCostUsed: DismissActionCost;
  readonly lingerTriggered: false;
  readonly lingerRemainingRounds: 0;
  readonly removedMarkerId: string | null;
  readonly removedEffectIds: readonly string[];
  readonly error: string | null;
}

/**
 * Dismisses a placed illusion marker and collects all linked effects for 1-click removal.
 * Explicitly NEVER triggers `Extended Illusions` or base spell linger (`lingerRemainingRounds === 0`).
 * Passing `swift: true` enforces `Fleeting Spell` (`canSwiftDismiss === true`).
 */
export function dismissFigmentMarker(
  state: FigmentManagerState,
  markerId: string,
  options?: { readonly swift?: boolean },
): DismissMarkerResult {
  const marker = state.markers[markerId];
  if (!marker) {
    return {
      ok: false,
      state,
      marker: null,
      actionCostUsed: "none",
      lingerTriggered: false,
      lingerRemainingRounds: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: `Figment marker "${markerId}" not found.`,
    };
  }
  if (marker.status !== "active" && marker.status !== "lingering") {
    return {
      ok: false,
      state,
      marker,
      actionCostUsed: "none",
      lingerTriggered: false,
      lingerRemainingRounds: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: `Figment marker "${markerId}" is already ${marker.status}.`,
    };
  }

  const wantsSwift = Boolean(options?.swift);
  if (wantsSwift && !marker.canSwiftDismiss) {
    return {
      ok: false,
      state,
      marker,
      actionCostUsed: "none",
      lingerTriggered: false,
      lingerRemainingRounds: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: "Swift dismiss requires Fleeting Spell metamagic.",
    };
  }

  // CRB p. 206: Non-dismissible spells (Hallucinatory Terrain, Persistent/Programmed Image, Illusory Wall,
  // or already-lingering Minor/Major Image) cannot be dismissed without Fleeting Spell.
  if (!marker.canSwiftDismiss && (marker.dismissActionCost === "none" || marker.status === "lingering")) {
    return {
      ok: false,
      state,
      marker,
      actionCostUsed: "none",
      lingerTriggered: false,
      lingerRemainingRounds: 0,
      removedMarkerId: null,
      removedEffectIds: [],
      error: "Spell is not dismissible without Fleeting Spell metamagic (CRB p. 206).",
    };
  }

  const actionCostUsed: DismissActionCost = marker.canSwiftDismiss
    ? "swift"
    : marker.dismissActionCost;

  const dismissedMarker: FigmentMarker = Object.freeze({
    ...marker,
    status: "dismissed",
    concentrationActive: false,
    maintainedThisRound: false,
    lingerRemainingRounds: 0,
    remainingDurationRounds: 0,
  });

  const nextState: FigmentManagerState = Object.freeze({
    ...state,
    markers: Object.freeze({
      ...state.markers,
      [markerId]: dismissedMarker,
    }),
  });

  return {
    ok: true,
    state: nextState,
    marker: dismissedMarker,
    actionCostUsed,
    lingerTriggered: false,
    lingerRemainingRounds: 0,
    removedMarkerId: markerId,
    removedEffectIds: dismissedMarker.linkedEffectIds,
    error: null,
  };
}

// ============================================================================
// Shadow Gambit Snap Attack (Inner Sea Magic p. 15)
// ============================================================================

export function canUseShadowGambit(
  caster: CreativeCasterProfile,
  marker: FigmentMarker,
  options?: {
    readonly targetVisible?: boolean;
    readonly targetAdjacentOrWithin?: boolean;
    readonly targetDistanceToFigmentFt?: number;
  },
): { readonly eligible: boolean; readonly reason: string | null } {
  if (!casterHasShadowGambit(caster)) {
    return { eligible: false, reason: "Caster does not own the Shadow Gambit feat." };
  }
  if (caster.casterLevel < 5) {
    return {
      eligible: false,
      reason: `Shadow Gambit requires caster level >= 5 (got CL ${caster.casterLevel}).`,
    };
  }
  if (marker.casterId !== caster.id) {
    return { eligible: false, reason: "Shadow Gambit can only snap a figment created by the caster." };
  }
  if (marker.subschool !== "figment") {
    return {
      eligible: false,
      reason: `Shadow Gambit requires a figment illusion (got subschool "${marker.subschool}").`,
    };
  }
  // Inner Sea Magic p. 15: Requires ongoing active control (concentrating figment; NOT lingering,
  // Persistent Image, Programmed Image, or Illusory Wall).
  if (marker.status !== "active" || !marker.concentrationActive) {
    return {
      eligible: false,
      reason: `Shadow Gambit requires an actively controlled figment (status="${marker.status}", concentrationActive=${String(marker.concentrationActive)}).`,
    };
  }
  if (options?.targetVisible === false) {
    return { eligible: false, reason: "Shadow Gambit requires a visible target." };
  }
  if (options?.targetAdjacentOrWithin === false) {
    return { eligible: false, reason: "Target must be within or adjacent to the figment's area." };
  }
  if (
    options?.targetDistanceToFigmentFt !== undefined
    && Number.isFinite(options.targetDistanceToFigmentFt)
    && options.targetDistanceToFigmentFt > 5
  ) {
    return {
      eligible: false,
      reason: `Target is ${options.targetDistanceToFigmentFt} ft from figment (must be within/adjacent <= 5 ft).`,
    };
  }
  return { eligible: true, reason: null };
}

export interface ShadowGambitInput {
  readonly markerId: string;
  readonly caster: CreativeCasterProfile;
  /** Any of the 7 RAW Shadow Gambit damage types (acid/bludgeoning/cold/electricity/fire/piercing/slashing). */
  readonly energyType?: ShadowGambitDamageType;
  /** Alias for `energyType` supporting physical and energy types cleanly. */
  readonly damageType?: ShadowGambitDamageType;
  /** Inner Sea Magic p. 15 delivery mode: melee touch attack, Fortitude half, or Reflex half (default "ref-half"). */
  readonly delivery?: ShadowGambitDeliveryMode;
  /** Caster's melee touch attack bonus when `delivery === "melee-touch"`. */
  readonly meleeTouchAttackBonus?: number;
  readonly target: {
    readonly id: string;
    readonly name: string;
    readonly willSaveBonus: number;
    readonly fortSaveBonus?: number;
    readonly refSaveBonus?: number;
    readonly touchAc?: number;
    readonly hasEvasion?: boolean;
    readonly hasImprovedEvasion?: boolean;
    readonly visible?: boolean;
    readonly adjacentOrWithinFigment?: boolean;
    readonly distanceToFigmentFt?: number;
    readonly defenses?: TargetDefenseProfile;
  };
  /** Optional pre-rolled d6 damage dice (length must match spellLevel if provided). */
  readonly preRolledDamageDice?: readonly number[];
  /** Optional pre-rolled d20 Will disbelief save. */
  readonly preRolledWillSave?: number;
  /** Optional pre-rolled d20 for melee touch attack or Fort/Ref delivery save. */
  readonly preRolledDeliveryRoll?: number;
  readonly rng?: SpellRngInput;
}

export interface ShadowGambitResult {
  readonly ok: boolean;
  readonly state: FigmentManagerState;
  readonly marker: FigmentMarker | null;
  readonly error: string | null;
  readonly energyType: ShadowGambitDamageType;
  readonly damageType: ShadowGambitDamageType;
  readonly delivery: ShadowGambitDeliveryMode;
  readonly diceFormula: string;
  readonly rolledDice: readonly number[];
  readonly rawDamage: number;
  readonly damageAfterDisbelief: number;
  readonly alreadyDisbelieved: boolean;
  readonly willSave: WillSaveRollOutcome | null;
  readonly disbelieved: boolean;
  readonly touchAttack: {
    readonly natural: number;
    readonly bonus: number;
    readonly total: number;
    readonly touchAc: number;
    readonly hit: boolean;
  } | null;
  readonly deliverySave: (WillSaveRollOutcome & { readonly saveType: "fort" | "ref" }) | null;
  readonly damageResolution: DamageResolutionResult | null;
  readonly finalHpDamage: number;
  readonly figmentConsumed: boolean;
  readonly removedMarkerId: string | null;
  readonly removedEffectIds: readonly string[];
  readonly citation: RuleCitation;
  readonly originalBookVerified: false;
}

/**
 * Resolves a `Shadow Gambit` snap attack against a target (Inner Sea Magic p. 15):
 * - Gated strictly on owning `Shadow Gambit`, `CL >= 5`, ongoing active control of a figment,
 *   target visibility, and proximity (within/adjacent).
 * - Supports all 7 RAW damage types (`acid | bludgeoning | cold | electricity | fire | piercing | slashing`).
 * - Rolls `1d6 * spellLevel`. Disbelief HALVES damage (`floor(raw / 2)`, NOT `0`).
 * - Resolves delivery via melee touch attack OR Fortitude half / Reflex half save.
 * - Routes through `resolveDamage` (DR/ER/Vulnerability) and consumes the figment atomically.
 */
export function resolveShadowGambit(
  state: FigmentManagerState,
  input: ShadowGambitInput,
): ShadowGambitResult {
  const citation = createRuleCitation("Inner Sea Magic", { page: 15 });
  const chosenDamageType = (input.damageType ?? input.energyType ?? "fire") as ShadowGambitDamageType;
  const delivery: ShadowGambitDeliveryMode = input.delivery ?? "ref-half";
  const marker = state.markers[input.markerId];
  if (!marker) {
    return {
      ok: false,
      state,
      marker: null,
      error: `Figment marker "${input.markerId}" not found.`,
      energyType: chosenDamageType,
      damageType: chosenDamageType,
      delivery,
      diceFormula: "0d6",
      rolledDice: [],
      rawDamage: 0,
      damageAfterDisbelief: 0,
      alreadyDisbelieved: false,
      willSave: null,
      disbelieved: false,
      touchAttack: null,
      deliverySave: null,
      damageResolution: null,
      finalHpDamage: 0,
      figmentConsumed: false,
      removedMarkerId: null,
      removedEffectIds: [],
      citation,
      originalBookVerified: false,
    };
  }

  const gate = canUseShadowGambit(input.caster, marker, {
    targetVisible: input.target.visible,
    targetAdjacentOrWithin: input.target.adjacentOrWithinFigment,
    targetDistanceToFigmentFt: input.target.distanceToFigmentFt,
  });
  if (!gate.eligible) {
    return {
      ok: false,
      state,
      marker,
      error: gate.reason,
      energyType: chosenDamageType,
      damageType: chosenDamageType,
      delivery,
      diceFormula: `${marker.spellLevel}d6`,
      rolledDice: [],
      rawDamage: 0,
      damageAfterDisbelief: 0,
      alreadyDisbelieved: false,
      willSave: null,
      disbelieved: false,
      touchAttack: null,
      deliverySave: null,
      damageResolution: null,
      finalHpDamage: 0,
      figmentConsumed: false,
      removedMarkerId: null,
      removedEffectIds: [],
      citation,
      originalBookVerified: false,
    };
  }

  if (!SHADOW_GAMBIT_DAMAGE_TYPES.includes(chosenDamageType)) {
    return {
      ok: false,
      state,
      marker,
      error: `Invalid Shadow Gambit damage type "${String(chosenDamageType)}".`,
      energyType: chosenDamageType,
      damageType: chosenDamageType,
      delivery,
      diceFormula: `${marker.spellLevel}d6`,
      rolledDice: [],
      rawDamage: 0,
      damageAfterDisbelief: 0,
      alreadyDisbelieved: false,
      willSave: null,
      disbelieved: false,
      touchAttack: null,
      deliverySave: null,
      damageResolution: null,
      finalHpDamage: 0,
      figmentConsumed: false,
      removedMarkerId: null,
      removedEffectIds: [],
      citation,
      originalBookVerified: false,
    };
  }

  const rng = normalizeRng(input.rng);
  const diceCount = Math.max(1, marker.spellLevel);
  const rolledDice: number[] = [];
  for (let i = 0; i < diceCount; i += 1) {
    const pre = input.preRolledDamageDice?.[i];
    rolledDice.push(pre !== undefined ? Math.trunc(pre) : rng.rollDie(6));
  }
  const rawDamage = rolledDice.reduce((acc, d) => acc + d, 0);

  // Check if observer already disbelieved this figment
  const existingObserver = marker.observers[input.target.id];
  const alreadyDisbelieved = existingObserver?.beliefState === "disbelieved";

  let willSave: WillSaveRollOutcome | null = null;
  let disbelieved: boolean;
  if (alreadyDisbelieved) {
    disbelieved = true;
  } else {
    const effectiveWill =
      input.target.willSaveBonus +
      (existingObserver?.informedByDisbeliever ? INFORMED_DISBELIEF_BONUS : 0);
    willSave = rollWillSave(marker.dc, effectiveWill, rng, input.preRolledWillSave);
    disbelieved = willSave.passed;
  }

  // Inner Sea Magic p. 15: Disbelief halves damage (NOT 0!).
  const damageAfterDisbelief = disbelieved ? Math.floor(rawDamage / 2) : rawDamage;

  let touchAttack: ShadowGambitResult["touchAttack"] = null;
  let deliverySave: ShadowGambitResult["deliverySave"] = null;
  let postDeliveryDamage = damageAfterDisbelief;

  if (delivery === "melee-touch") {
    const nat =
      input.preRolledDeliveryRoll !== undefined
        ? Math.trunc(input.preRolledDeliveryRoll)
        : rng.rollDie(20);
    const atkBonus = Math.trunc(input.meleeTouchAttackBonus ?? Math.floor(input.caster.casterLevel / 2));
    const total = nat + atkBonus;
    const touchAc = Math.trunc(input.target.touchAc ?? 10);
    const hit = nat === 20 || (nat !== 1 && total >= touchAc);
    touchAttack = Object.freeze({ natural: nat, bonus: atkBonus, total, touchAc, hit });
    if (!hit) {
      postDeliveryDamage = 0;
    }
  } else {
    const saveType = delivery === "fort-half" ? "fort" : "ref";
    const saveBonus =
      saveType === "fort"
        ? Math.trunc(input.target.fortSaveBonus ?? 0)
        : Math.trunc(input.target.refSaveBonus ?? 0);
    const saveOutcome = rollWillSave(marker.dc, saveBonus, rng, input.preRolledDeliveryRoll);
    deliverySave = Object.freeze({ ...saveOutcome, saveType });
    if (saveType === "ref") {
      if (saveOutcome.passed) {
        postDeliveryDamage =
          input.target.hasEvasion || input.target.hasImprovedEvasion
            ? 0
            : Math.floor(damageAfterDisbelief / 2);
      } else if (input.target.hasImprovedEvasion) {
        postDeliveryDamage = Math.floor(damageAfterDisbelief / 2);
      }
    } else if (saveOutcome.passed) {
      postDeliveryDamage = Math.floor(damageAfterDisbelief / 2);
    }
  }

  let damageResolution: DamageResolutionResult | null = null;
  let finalHpDamage = 0;

  if (postDeliveryDamage > 0) {
    damageResolution = resolveDamage(
      {
        parts: [{ amount: postDeliveryDamage, damageType: chosenDamageType }],
        isSpellOrSupernatural: true,
        isMagical: true,
      },
      input.target.defenses ?? {},
    );
    finalHpDamage = damageResolution.finalHpDamage;
  }

  // Consume and remove the figment atomically!
  const consumedMarker: FigmentMarker = Object.freeze({
    ...marker,
    status: "consumed-shadow-gambit",
    concentrationActive: false,
    maintainedThisRound: false,
    lingerRemainingRounds: 0,
    remainingDurationRounds: 0,
  });

  const nextState: FigmentManagerState = Object.freeze({
    ...state,
    markers: Object.freeze({
      ...state.markers,
      [marker.id]: consumedMarker,
    }),
  });

  return {
    ok: true,
    state: nextState,
    marker: consumedMarker,
    error: null,
    energyType: chosenDamageType,
    damageType: chosenDamageType,
    delivery,
    diceFormula: `${diceCount}d6`,
    rolledDice: Object.freeze(rolledDice),
    rawDamage,
    damageAfterDisbelief,
    alreadyDisbelieved,
    willSave,
    disbelieved,
    touchAttack,
    deliverySave,
    damageResolution,
    finalHpDamage,
    figmentConsumed: true,
    removedMarkerId: marker.id,
    removedEffectIds: consumedMarker.linkedEffectIds,
    citation,
    originalBookVerified: false,
  };
}

// ============================================================================
// Conceal Spell (UI p. 80) & Cunning Caster (HotS p. 22) Secret Checks
// ============================================================================

export type ConcealSpellVariant = "conceal-spell" | "cunning-caster";

export type ConcealCastingTime =
  | "swift"
  | "immediate"
  | "move"
  | "standard"
  | "full-round"
  | "1-round"
  | "longer";

export interface SkillRollDetail {
  readonly skill: "bluff" | "sleight-of-hand" | "perception" | "sense-motive" | "spellcraft";
  readonly natural: number;
  readonly bonus: number;
  readonly total: number;
  readonly isStaticDc?: boolean;
}

export interface ConcealObserverInput {
  readonly observerId: string;
  readonly name: string;
  readonly perceptionBonus: number;
  readonly senseMotiveBonus: number;
  /** Omit or pass null if observer is untrained in Spellcraft. */
  readonly spellcraftBonus?: number | null;
  readonly preRolled?: {
    readonly bestCheck?: number;
    readonly perception?: number;
    readonly senseMotive?: number;
    readonly spellcraft?: number;
  };
}

export interface ConcealSpellInput {
  readonly variant?: ConcealSpellVariant;
  readonly spellName: string;
  readonly spellLevel: number;
  readonly baseCastingTime?: ConcealCastingTime;
  /** True if the spell includes somatic components (triggers Conceal Spell somatic DC; default true). */
  readonly hasSomaticComponent?: boolean;
  /** Optional Cunning Caster component flags (each true component applies -4 to Bluff; HotS p. 22). */
  readonly components?: {
    readonly verbal?: boolean;
    readonly somatic?: boolean;
    readonly material?: boolean;
    readonly focus?: boolean;
    readonly divineFocus?: boolean;
    readonly obviousEffect?: boolean;
  };
  readonly caster: {
    readonly id: string;
    readonly name: string;
    readonly bluffBonus: number;
    readonly sleightOfHandBonus?: number;
    /** UI p. 80 static DC inputs (`15 + max(ranks(Bluff), ranks(Disguise)) + Cha`). */
    readonly bluffRanks?: number;
    readonly disguiseRanks?: number;
    readonly chaMod?: number;
    /** UI p. 80 somatic static DC inputs (`15 + ranks(Sleight of Hand) + Dex`). */
    readonly sleightOfHandRanks?: number;
    readonly dexMod?: number;
    /** Explicit Cunning Caster component penalty override (e.g. -4 per V/S/M/F/DF/obvious). */
    readonly cunningCasterPenalty?: number;
  };
  readonly observers: readonly ConcealObserverInput[];
  /** When false, observer rolls stay pending for 1-click GM triggers on the opposed card. */
  readonly rollObserversImmediately?: boolean;
  readonly preRolledCaster?: {
    readonly bluff?: number;
    readonly sleightOfHand?: number;
  };
  readonly rng?: SpellRngInput;
}

export interface ConcealObserverResolution {
  readonly observerId: string;
  readonly name: string;
  readonly rolled: boolean;
  /** UI p. 80: Single best-skill check (`max(Perception, Sense Motive, Spellcraft) + spellLevel`) vs static DC. */
  readonly bestCheck: {
    readonly skill: "perception" | "sense-motive" | "spellcraft";
    readonly natural: number;
    readonly bonus: number;
    readonly spellLevelBonus: number;
    readonly total: number;
    readonly dc: number;
    readonly beatConcealment: boolean;
  } | null;
  readonly somaticCheck: {
    readonly skill: "perception" | "spellcraft";
    readonly natural: number;
    readonly bonus: number;
    readonly spellLevelBonus: number;
    readonly total: number;
    readonly dc: number;
    readonly beatSomaticConcealment: boolean;
  } | null;
  readonly perception: (SkillRollDetail & { readonly beatSleightOfHand: boolean }) | null;
  readonly senseMotive: (SkillRollDetail & { readonly beatBluff: boolean }) | null;
  readonly spellcraft:
    | (SkillRollDetail & {
      readonly beatConcealment: boolean;
      readonly identifiedSpell: boolean;
      readonly identifyDc: number;
    })
    | null;
  readonly detectedCasting: boolean;
  readonly identifiedSpell: boolean;
  readonly pendingCheckButtons: readonly {
    readonly skill: "perception" | "sense-motive" | "spellcraft";
    readonly label: string;
    readonly dc: number;
  }[];
}

export interface ConcealSpellResolution {
  readonly gmOnly: true;
  readonly whisperToGmOnly: true;
  readonly variant: ConcealSpellVariant;
  readonly spellName: string;
  readonly spellLevel: number;
  readonly casterId: string;
  readonly casterName: string;
  readonly baseCastingTime: ConcealCastingTime;
  readonly effectiveCastingTime: string;
  readonly castingTimeSlowed: boolean;
  readonly castingTimeMultiplier: number;
  readonly concealStaticDc: number | null;
  readonly somaticStaticDc: number | null;
  readonly cunningCasterPenalty: number;
  readonly secretCasterRolls: {
    readonly bluff: SkillRollDetail;
    readonly sleightOfHand: SkillRollDetail | null;
    readonly highestConcealDc: number;
  };
  readonly observers: readonly ConcealObserverResolution[];
  readonly anyObserverDetected: boolean;
  readonly citation: RuleCitation;
  readonly originalBookVerified: false;
}

function computeConcealCastingTime(
  variant: ConcealSpellVariant,
  base: ConcealCastingTime,
): { readonly effective: string; readonly slowed: boolean; readonly multiplier: number } {
  if (variant === "cunning-caster") {
    return { effective: base, slowed: false, multiplier: 1 };
  }
  // Ultimate Intrigue p. 80: swift unchanged, standard -> full-round, longer -> 2x casting time.
  switch (base) {
    case "swift":
    case "immediate":
      return { effective: base, slowed: false, multiplier: 1 };
    case "move":
      return { effective: "standard", slowed: true, multiplier: 1 };
    case "standard":
      return { effective: "full-round", slowed: true, multiplier: 1 };
    case "full-round":
    case "1-round":
    case "longer":
      return { effective: "2x-casting-time", slowed: true, multiplier: 2 };
  }
}

/**
 * Resolves `Conceal Spell` (Ultimate Intrigue p. 80) or `Cunning Caster` (Heroes of the Streets p. 22):
 * - `Conceal Spell`: Slows casting time (`standard -> full-round`, `longer -> 2x`, `swift` unchanged);
 *   static DC `15 + max(ranks(Bluff), ranks(Disguise)) + Cha` vs observer's single best of
 *   `Perception / Sense Motive / Spellcraft + spellLevel`, plus static somatic DC
 *   `15 + ranks(Sleight of Hand) + Dex` vs `max(Perception, Spellcraft) + spellLevel`.
 * - `Cunning Caster`: Casting time unchanged; caster rolls `1d20 + Bluff` with cumulative `-4`
 *   component penalties opposed strictly by observer `Perception` (no Sleight/Sense Motive/Spellcraft).
 */
export function resolveConcealSpellCheck(input: ConcealSpellInput): ConcealSpellResolution {
  const variant: ConcealSpellVariant = input.variant ?? "conceal-spell";
  const rng = normalizeRng(input.rng);
  const spellLevel = Math.max(0, Math.trunc(input.spellLevel));
  const baseCastingTime: ConcealCastingTime = input.baseCastingTime ?? "standard";
  const ct = computeConcealCastingTime(variant, baseCastingTime);
  const hasSomatic = input.hasSomaticComponent ?? true;
  const identifyDc = 15 + spellLevel;
  const rollNow = input.rollObserversImmediately ?? true;

  if (variant === "cunning-caster") {
    // Heroes of the Streets p. 22: Bluff (-4 per V/S/M/F/DF/obvious component) opposed by Perception only.
    let cunningPenalty = 0;
    if (input.caster.cunningCasterPenalty !== undefined) {
      cunningPenalty = Math.trunc(input.caster.cunningCasterPenalty);
    } else if (input.components) {
      const count = [
        input.components.verbal,
        input.components.somatic,
        input.components.material,
        input.components.focus,
        input.components.divineFocus,
        input.components.obviousEffect,
      ].filter(Boolean).length;
      cunningPenalty = -4 * count;
    }

    const bluffNat = input.preRolledCaster?.bluff ?? rng.rollDie(20);
    const bluffBonus = Math.trunc(input.caster.bluffBonus) + cunningPenalty;
    const bluffRoll: SkillRollDetail = Object.freeze({
      skill: "bluff",
      natural: Math.trunc(bluffNat),
      bonus: bluffBonus,
      total: Math.trunc(bluffNat) + bluffBonus,
      isStaticDc: false,
    });

    const observerResults: ConcealObserverResolution[] = [];
    for (const obs of input.observers) {
      const pendingButtons = Object.freeze([
        { skill: "perception" as const, label: `Perception (vs Bluff ${bluffRoll.total})`, dc: bluffRoll.total },
      ]);
      if (!rollNow) {
        observerResults.push(
          Object.freeze({
            observerId: obs.observerId,
            name: obs.name,
            rolled: false,
            bestCheck: null,
            somaticCheck: null,
            perception: null,
            senseMotive: null,
            spellcraft: null,
            detectedCasting: false,
            identifiedSpell: false,
            pendingCheckButtons: pendingButtons,
          }),
        );
        continue;
      }

      const perNat = obs.preRolled?.perception ?? obs.preRolled?.bestCheck ?? rng.rollDie(20);
      const perBonus = Math.trunc(obs.perceptionBonus);
      const perTotal = Math.trunc(perNat) + perBonus;
      const detectedCasting = perTotal >= bluffRoll.total;

      observerResults.push(
        Object.freeze({
          observerId: obs.observerId,
          name: obs.name,
          rolled: true,
          bestCheck: Object.freeze({
            skill: "perception" as const,
            natural: Math.trunc(perNat),
            bonus: perBonus,
            spellLevelBonus: 0,
            total: perTotal,
            dc: bluffRoll.total,
            beatConcealment: detectedCasting,
          }),
          somaticCheck: null,
          perception: Object.freeze({
            skill: "perception" as const,
            natural: Math.trunc(perNat),
            bonus: perBonus,
            total: perTotal,
            beatSleightOfHand: detectedCasting,
          }),
          senseMotive: null,
          spellcraft: null,
          detectedCasting,
          identifiedSpell: false,
          pendingCheckButtons: pendingButtons,
        }),
      );
    }

    return Object.freeze({
      gmOnly: true,
      whisperToGmOnly: true,
      variant,
      spellName: input.spellName,
      spellLevel,
      casterId: input.caster.id,
      casterName: input.caster.name,
      baseCastingTime,
      effectiveCastingTime: ct.effective,
      castingTimeSlowed: ct.slowed,
      castingTimeMultiplier: ct.multiplier,
      concealStaticDc: null,
      somaticStaticDc: null,
      cunningCasterPenalty: cunningPenalty,
      secretCasterRolls: Object.freeze({
        bluff: bluffRoll,
        sleightOfHand: null,
        highestConcealDc: bluffRoll.total,
      }),
      observers: Object.freeze(observerResults),
      anyObserverDetected: observerResults.some((o) => o.detectedCasting),
      citation: createRuleCitation("Heroes of the Streets", { page: 22 }),
      originalBookVerified: false,
    });
  }

  // Ultimate Intrigue p. 80: Conceal Spell static DCs (no caster d20 rolls).
  const hasExplicitMain =
    input.caster.bluffRanks !== undefined
    || input.caster.disguiseRanks !== undefined
    || input.caster.chaMod !== undefined;
  const mainStatTerm = hasExplicitMain
    ? Math.max(
        Math.max(0, Math.trunc(input.caster.bluffRanks ?? 0)),
        Math.max(0, Math.trunc(input.caster.disguiseRanks ?? 0)),
      ) + Math.trunc(input.caster.chaMod ?? 0)
    : Math.max(0, Math.trunc(input.caster.bluffBonus));
  const concealStaticDc = 15 + mainStatTerm;

  let somaticStaticDc: number | null = null;
  if (hasSomatic) {
    const hasExplicitSomatic =
      input.caster.sleightOfHandRanks !== undefined || input.caster.dexMod !== undefined;
    const somaticTerm = hasExplicitSomatic
      ? Math.max(0, Math.trunc(input.caster.sleightOfHandRanks ?? 0)) + Math.trunc(input.caster.dexMod ?? 0)
      : Math.max(0, Math.trunc(input.caster.sleightOfHandBonus ?? 0));
    somaticStaticDc = 15 + somaticTerm;
  }

  const bluffStatic: SkillRollDetail = Object.freeze({
    skill: "bluff",
    natural: 15,
    bonus: mainStatTerm,
    total: concealStaticDc,
    isStaticDc: true,
  });
  const sleightStatic: SkillRollDetail | null =
    somaticStaticDc !== null
      ? Object.freeze({
          skill: "sleight-of-hand",
          natural: 15,
          bonus: somaticStaticDc - 15,
          total: somaticStaticDc,
          isStaticDc: true,
        })
      : null;
  const highestConcealDc =
    somaticStaticDc !== null ? Math.max(concealStaticDc, somaticStaticDc) : concealStaticDc;

  const observerResults: ConcealObserverResolution[] = [];
  for (const obs of input.observers) {
    const perBonus = Math.trunc(obs.perceptionBonus);
    const smBonus = Math.trunc(obs.senseMotiveBonus);
    const hasSc = obs.spellcraftBonus !== undefined && obs.spellcraftBonus !== null;
    const scBonus = hasSc ? Math.trunc(obs.spellcraftBonus) : Number.NEGATIVE_INFINITY;

    let bestSkill: "perception" | "sense-motive" | "spellcraft" = "perception";
    let bestBonus = perBonus;
    if (smBonus > bestBonus) {
      bestSkill = "sense-motive";
      bestBonus = smBonus;
    }
    if (hasSc && scBonus > bestBonus) {
      bestSkill = "spellcraft";
      bestBonus = scBonus;
    }

    const bestSomaticSkill: "perception" | "spellcraft" =
      hasSc && scBonus > perBonus ? "spellcraft" : "perception";
    const bestSomaticBonus = bestSomaticSkill === "spellcraft" ? scBonus : perBonus;

    const pendingButtons: {
      readonly skill: "perception" | "sense-motive" | "spellcraft";
      readonly label: string;
      readonly dc: number;
    }[] = [
      {
        skill: bestSkill,
        label: `Best Check (${bestSkill} + SL ${spellLevel} vs DC ${concealStaticDc})`,
        dc: concealStaticDc,
      },
    ];
    if (somaticStaticDc !== null) {
      pendingButtons.push({
        skill: bestSomaticSkill,
        label: `Somatic (${bestSomaticSkill} + SL ${spellLevel} vs DC ${somaticStaticDc})`,
        dc: somaticStaticDc,
      });
    }

    if (!rollNow) {
      observerResults.push(
        Object.freeze({
          observerId: obs.observerId,
          name: obs.name,
          rolled: false,
          bestCheck: null,
          somaticCheck: null,
          perception: null,
          senseMotive: null,
          spellcraft: null,
          detectedCasting: false,
          identifiedSpell: false,
          pendingCheckButtons: Object.freeze(pendingButtons),
        }),
      );
      continue;
    }

    // Observer makes ONE single best-skill roll (+ spellLevel bonus per UI p. 80)
    const preBest =
      obs.preRolled?.bestCheck
      ?? (bestSkill === "perception"
        ? obs.preRolled?.perception
        : bestSkill === "sense-motive"
          ? obs.preRolled?.senseMotive
          : obs.preRolled?.spellcraft);
    const nat = Math.trunc(preBest ?? rng.rollDie(20));
    const bestTotal = nat + bestBonus + spellLevel;
    const beatMainDc = bestTotal >= concealStaticDc;

    let somaticCheck: ConcealObserverResolution["somaticCheck"] = null;
    let beatSomaticDc = false;
    if (somaticStaticDc !== null) {
      const somaticTotal = nat + bestSomaticBonus + spellLevel;
      beatSomaticDc = somaticTotal >= somaticStaticDc;
      somaticCheck = Object.freeze({
        skill: bestSomaticSkill,
        natural: nat,
        bonus: bestSomaticBonus,
        spellLevelBonus: spellLevel,
        total: somaticTotal,
        dc: somaticStaticDc,
        beatSomaticConcealment: beatSomaticDc,
      });
    }

    const detectedCasting = beatMainDc || beatSomaticDc;
    let spellcraftRes: ConcealObserverResolution["spellcraft"] = null;
    if (hasSc) {
      const scTotal = nat + scBonus;
      const scWithLevel = scTotal + spellLevel;
      const beatConcealment =
        scWithLevel >= concealStaticDc || (somaticStaticDc !== null && scWithLevel >= somaticStaticDc);
      const identifiedSpell = detectedCasting && scTotal >= identifyDc;
      spellcraftRes = Object.freeze({
        skill: "spellcraft" as const,
        natural: nat,
        bonus: scBonus,
        total: scTotal,
        beatConcealment,
        identifiedSpell,
        identifyDc,
      });
    }

    const perTotal = nat + perBonus + spellLevel;
    const smTotal = nat + smBonus + spellLevel;
    observerResults.push(
      Object.freeze({
        observerId: obs.observerId,
        name: obs.name,
        rolled: true,
        bestCheck: Object.freeze({
          skill: bestSkill,
          natural: nat,
          bonus: bestBonus,
          spellLevelBonus: spellLevel,
          total: bestTotal,
          dc: concealStaticDc,
          beatConcealment: beatMainDc,
        }),
        somaticCheck,
        perception: Object.freeze({
          skill: "perception" as const,
          natural: nat,
          bonus: perBonus,
          total: perTotal,
          beatSleightOfHand: somaticStaticDc !== null ? perTotal >= somaticStaticDc : perTotal >= concealStaticDc,
        }),
        senseMotive: Object.freeze({
          skill: "sense-motive" as const,
          natural: nat,
          bonus: smBonus,
          total: smTotal,
          beatBluff: smTotal >= concealStaticDc,
        }),
        spellcraft: spellcraftRes,
        detectedCasting,
        identifiedSpell: Boolean(spellcraftRes?.identifiedSpell),
        pendingCheckButtons: Object.freeze(pendingButtons),
      }),
    );
  }

  return Object.freeze({
    gmOnly: true,
    whisperToGmOnly: true,
    variant,
    spellName: input.spellName,
    spellLevel,
    casterId: input.caster.id,
    casterName: input.caster.name,
    baseCastingTime,
    effectiveCastingTime: ct.effective,
    castingTimeSlowed: ct.slowed,
    castingTimeMultiplier: ct.multiplier,
    concealStaticDc,
    somaticStaticDc,
    cunningCasterPenalty: 0,
    secretCasterRolls: Object.freeze({
      bluff: bluffStatic,
      sleightOfHand: sleightStatic,
      highestConcealDc,
    }),
    observers: Object.freeze(observerResults),
    anyObserverDetected: observerResults.some((o) => o.detectedCasting),
    citation: createRuleCitation("Ultimate Intrigue", { page: 80 }),
    originalBookVerified: false,
  });
}

export interface ConcealSpellCardPayload {
  readonly visible: boolean;
  readonly gmOnly: true;
  readonly variant: ConcealSpellVariant;
  readonly spellName: string | null;
  readonly casterName: string | null;
  readonly casterRolls: ConcealSpellResolution["secretCasterRolls"] | null;
  readonly observers: readonly ConcealObserverResolution[];
  readonly anyObserverDetected: boolean | null;
}

/**
 * Builds the opposed chat-card payload for `Conceal Spell` / `Cunning Caster`.
 * Strictly enforces GM-only secrecy: non-GM viewers NEVER receive caster Bluff
 * or Sleight of Hand rolls, DCs, concealed spell identity, or NPC observer rolls.
 */
export function buildConcealSpellCardPayload(
  resolution: ConcealSpellResolution,
  options: { readonly viewer: "gm" | "player" },
): ConcealSpellCardPayload {
  if (options.viewer !== "gm") {
    return Object.freeze({
      visible: false,
      gmOnly: true,
      variant: resolution.variant,
      spellName: null,
      casterName: null,
      casterRolls: null,
      observers: Object.freeze([]),
      anyObserverDetected: null,
    });
  }

  return Object.freeze({
    visible: true,
    gmOnly: true,
    variant: resolution.variant,
    spellName: resolution.spellName,
    casterName: resolution.casterName,
    casterRolls: resolution.secretCasterRolls,
    observers: resolution.observers,
    anyObserverDetected: resolution.anyObserverDetected,
  });
}

// ============================================================================
// Contingency Trigger Watcher (CRB p. 259)
// ============================================================================

/**
 * Exact PF1e RAW maximum companion spell level for `Contingency` (CRB p. 259):
 * `min(6, floor(CL / 3))` (0 for non-finite or < 11 CL when validated).
 */
export function computeContingencyMaxSpellLevel(casterLevel: number): number {
  if (!Number.isFinite(casterLevel)) return 0;
  const cl = Math.max(0, Math.trunc(casterLevel));
  return Math.min(CONTINGENCY_MAX_SPELL_LEVEL_CAP, Math.floor(cl / 3));
}

export interface ContingencyValidationResult {
  readonly legal: boolean;
  readonly maxAllowedSpellLevel: number;
  readonly violations: readonly string[];
}

export function validateContingencyLegality(input: {
  readonly casterLevel: number;
  readonly companionSpellLevel: number;
  readonly triggerCondition: string;
  readonly affectsCasterPerson?: boolean;
}): ContingencyValidationResult {
  const violations: string[] = [];
  if (!Number.isFinite(input.casterLevel)) {
    violations.push(`Caster level must be finite (got ${String(input.casterLevel)}).`);
  }
  if (!Number.isFinite(input.companionSpellLevel)) {
    violations.push(`Companion spell level must be finite (got ${String(input.companionSpellLevel)}).`);
  }
  const cl = Number.isFinite(input.casterLevel) ? Math.trunc(input.casterLevel) : 0;
  const compLvl = Number.isFinite(input.companionSpellLevel) ? Math.trunc(input.companionSpellLevel) : -1;
  const maxAllowedSpellLevel = computeContingencyMaxSpellLevel(cl);

  if (Number.isFinite(input.casterLevel) && cl < 11) {
    violations.push(
      `Contingency is a 6th-level spell requiring caster level >= 11 (got CL ${cl}; CRB p. 259).`,
    );
  }
  if (Number.isFinite(input.companionSpellLevel) && compLvl < 0) {
    violations.push(`Companion spell level (${compLvl}) cannot be negative.`);
  }
  if (Number.isFinite(input.casterLevel) && Number.isFinite(input.companionSpellLevel) && compLvl > maxAllowedSpellLevel) {
    violations.push(
      `Companion spell level ${compLvl} exceeds Contingency cap of ${maxAllowedSpellLevel} at CL ${cl} (min(6, floor(CL / 3)); CRB p. 259).`,
    );
  }
  if (input.affectsCasterPerson === false) {
    violations.push("Contingency companion spell must affect the caster's person (CRB p. 259).");
  }
  if (input.triggerCondition.trim().length === 0) {
    violations.push("Contingency requires a non-empty plain-text trigger condition.");
  }

  return Object.freeze({
    legal: violations.length === 0,
    maxAllowedSpellLevel,
    violations: Object.freeze(violations),
  });
}

export interface RegisterContingencyInput {
  readonly id?: string;
  readonly caster: Pick<CreativeCasterProfile, "id" | "name" | "casterLevel">;
  readonly companionSpellUuid: string;
  readonly companionSpellName: string;
  readonly companionSpellLevel: number;
  readonly triggerCondition: string;
  readonly affectsCasterPerson?: boolean;
}

export interface RegisterContingencyResult {
  readonly ok: boolean;
  readonly state: FigmentManagerState;
  readonly contingency: ContingencyRecord | null;
  readonly replacedContingencyId: string | null;
  readonly maxAllowedSpellLevel: number;
  readonly violations: readonly string[];
}

/**
 * Registers a `Contingency` trigger watcher for a caster, enforcing CRB p. 259
 * level cap `min(6, floor(CL / 3))` and replacing any prior active Contingency.
 */
export function registerContingency(
  state: FigmentManagerState,
  input: RegisterContingencyInput,
): RegisterContingencyResult {
  const check = validateContingencyLegality({
    casterLevel: input.caster.casterLevel,
    companionSpellLevel: input.companionSpellLevel,
    triggerCondition: input.triggerCondition,
    affectsCasterPerson: input.affectsCasterPerson,
  });

  if (!check.legal) {
    return {
      ok: false,
      state,
      contingency: null,
      replacedContingencyId: null,
      maxAllowedSpellLevel: check.maxAllowedSpellLevel,
      violations: check.violations,
    };
  }

  // CRB p. 259: Max 1 active Contingency per caster; a second dispels the first.
  let replacedContingencyId: string | null = null;
  const nextContingencies: Record<string, ContingencyRecord> = {};
  for (const [cid, existing] of Object.entries(state.contingencies)) {
    if (existing.casterId === input.caster.id && existing.status === "armed") {
      replacedContingencyId = cid;
      nextContingencies[cid] = Object.freeze({
        ...existing,
        status: "dispelled",
      });
    } else {
      nextContingencies[cid] = existing;
    }
  }

  const id =
    input.id ??
    `contingency:${input.caster.id}:${Object.keys(state.contingencies).length + 1}`;
  const casterLevel = Math.max(1, Math.trunc(input.caster.casterLevel));

  const record: ContingencyRecord = Object.freeze({
    id,
    casterId: input.caster.id,
    casterName: input.caster.name,
    casterLevel,
    maxAllowedSpellLevel: check.maxAllowedSpellLevel,
    companionSpellUuid: input.companionSpellUuid,
    companionSpellName: input.companionSpellName,
    companionSpellLevel: Math.trunc(input.companionSpellLevel),
    triggerCondition: input.triggerCondition.trim(),
    durationDays: casterLevel,
    status: "armed",
    slotAlreadyPaidAtCast: true,
    citation: createRuleCitation("CRB", { page: 259 }),
    originalBookVerified: false,
  });

  nextContingencies[record.id] = record;

  return {
    ok: true,
    state: Object.freeze({
      ...state,
      contingencies: Object.freeze(nextContingencies),
    }),
    contingency: record,
    replacedContingencyId,
    maxAllowedSpellLevel: check.maxAllowedSpellLevel,
    violations: Object.freeze([]),
  };
}

export interface FireContingencyResult {
  readonly ok: boolean;
  readonly fired: boolean;
  readonly state: FigmentManagerState;
  readonly contingency: ContingencyRecord | null;
  readonly companionSpellUuid: string | null;
  readonly companionSpellName: string | null;
  readonly companionSpellLevel: number | null;
  readonly triggerCondition: string | null;
  /** Always false: both Contingency and the companion spell slots were paid at cast time (CRB p. 259). */
  readonly consumesAdditionalDailySlot: false;
  readonly dailySlotDelta: 0;
  readonly actionCost: "none";
  readonly error: string | null;
}

/**
 * Fires an armed `Contingency` in 1 click, discharging the stored companion spell
 * instantaneously without spending an additional daily spell slot.
 * Rejects firing when `elapsedDays >= durationDays` (CRB p. 259: 1 day/level).
 */
export function fireContingency(
  state: FigmentManagerState,
  contingencyId: string,
  options?: { readonly elapsedDays?: number },
): FireContingencyResult {
  const existing = state.contingencies[contingencyId];
  if (!existing) {
    return {
      ok: false,
      fired: false,
      state,
      contingency: null,
      companionSpellUuid: null,
      companionSpellName: null,
      companionSpellLevel: null,
      triggerCondition: null,
      consumesAdditionalDailySlot: false,
      dailySlotDelta: 0,
      actionCost: "none",
      error: `Contingency "${contingencyId}" not found.`,
    };
  }
  if (existing.status !== "armed") {
    return {
      ok: false,
      fired: false,
      state,
      contingency: existing,
      companionSpellUuid: existing.companionSpellUuid,
      companionSpellName: existing.companionSpellName,
      companionSpellLevel: existing.companionSpellLevel,
      triggerCondition: existing.triggerCondition,
      consumesAdditionalDailySlot: false,
      dailySlotDelta: 0,
      actionCost: "none",
      error: `Contingency "${contingencyId}" is already ${existing.status}.`,
    };
  }
  if (
    options?.elapsedDays !== undefined
    && (!Number.isFinite(options.elapsedDays) || options.elapsedDays >= existing.durationDays)
  ) {
    const expiredRecord: ContingencyRecord = Object.freeze({
      ...existing,
      status: "dispelled",
    });
    const expiredState: FigmentManagerState = Object.freeze({
      ...state,
      contingencies: Object.freeze({
        ...state.contingencies,
        [contingencyId]: expiredRecord,
      }),
    });
    return {
      ok: false,
      fired: false,
      state: expiredState,
      contingency: expiredRecord,
      companionSpellUuid: existing.companionSpellUuid,
      companionSpellName: existing.companionSpellName,
      companionSpellLevel: existing.companionSpellLevel,
      triggerCondition: existing.triggerCondition,
      consumesAdditionalDailySlot: false,
      dailySlotDelta: 0,
      actionCost: "none",
      error: `Contingency "${contingencyId}" expired after ${existing.durationDays} day(s) (CRB p. 259).`,
    };
  }

  const firedRecord: ContingencyRecord = Object.freeze({
    ...existing,
    status: "fired",
  });

  const nextState: FigmentManagerState = Object.freeze({
    ...state,
    contingencies: Object.freeze({
      ...state.contingencies,
      [contingencyId]: firedRecord,
    }),
  });

  return {
    ok: true,
    fired: true,
    state: nextState,
    contingency: firedRecord,
    companionSpellUuid: firedRecord.companionSpellUuid,
    companionSpellName: firedRecord.companionSpellName,
    companionSpellLevel: firedRecord.companionSpellLevel,
    triggerCondition: firedRecord.triggerCondition,
    consumesAdditionalDailySlot: false,
    dailySlotDelta: 0,
    actionCost: "none",
    error: null,
  };
}

// ============================================================================
// Query Helpers & Stateful OO Facade
// ============================================================================

export function getActiveMarkersForCaster(
  state: FigmentManagerState,
  casterId: string,
): readonly FigmentMarker[] {
  return Object.freeze(
    Object.values(state.markers).filter(
      (m) => m.casterId === casterId && (m.status === "active" || m.status === "lingering"),
    ),
  );
}

export function getArmedContingencyForCaster(
  state: FigmentManagerState,
  casterId: string,
): ContingencyRecord | null {
  return (
    Object.values(state.contingencies).find(
      (c) => c.casterId === casterId && c.status === "armed",
    ) ?? null
  );
}

/**
 * OO facade wrapping the immutable PF1e Creative Magic state machine.
 */
export class FigmentManager {
  private _state: FigmentManagerState;

  constructor(initialState?: FigmentManagerState) {
    this._state = initialState ?? createFigmentManagerState(1);
  }

  get state(): FigmentManagerState {
    return this._state;
  }

  placeMarker(input: PlaceFigmentMarkerInput): PlaceFigmentMarkerResult {
    const res = placeFigmentMarker(this._state, input);
    this._state = res.state;
    return res;
  }

  registerObserver(
    markerId: string,
    observer: IllusionObserverInput,
    options?: { readonly autoEvaluateTrueSeeing?: boolean },
  ): FigmentManagerState {
    this._state = registerObserverOnMarker(this._state, markerId, observer, options);
    return this._state;
  }

  setObserverBelief(
    markerId: string,
    observerId: string,
    beliefState: IllusionBeliefState,
  ): FigmentManagerState {
    this._state = setObserverBeliefState(this._state, markerId, observerId, beliefState);
    return this._state;
  }

  resolveDisbelief(
    markerId: string,
    observerId: string,
    options?: ResolveObserverDisbeliefOptions,
  ): ObserverDisbeliefResult {
    const res = resolveObserverDisbelief(this._state, markerId, observerId, options);
    this._state = res.state;
    return res;
  }

  maintain(markerId: string): MaintainConcentrationResult {
    const res = maintainConcentration(this._state, markerId);
    this._state = res.state;
    return res;
  }

  stopConcentration(markerId: string) {
    const res = stopConcentration(this._state, markerId);
    this._state = res.state;
    return res;
  }

  advanceRound(): AdvanceRoundResult {
    const res = advanceCreativeMagicRound(this._state);
    this._state = res.state;
    return res;
  }

  onCasterDamage(
    casterId: string,
    damageTaken: number,
    options?: { readonly continuousDamage?: boolean },
  ): readonly ConcentrationDamagePrompt[] {
    return generateConcentrationPromptsOnDamage(this._state, casterId, damageTaken, options);
  }

  dismiss(markerId: string, options?: { readonly swift?: boolean }): DismissMarkerResult {
    const res = dismissFigmentMarker(this._state, markerId, options);
    this._state = res.state;
    return res;
  }

  shadowGambit(input: ShadowGambitInput): ShadowGambitResult {
    const res = resolveShadowGambit(this._state, input);
    this._state = res.state;
    return res;
  }

  registerContingency(input: RegisterContingencyInput): RegisterContingencyResult {
    const res = registerContingency(this._state, input);
    this._state = res.state;
    return res;
  }

  fireContingency(contingencyId: string): FireContingencyResult {
    const res = fireContingency(this._state, contingencyId);
    this._state = res.state;
    return res;
  }
}
