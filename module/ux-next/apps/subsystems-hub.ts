/**
 * PF1e-Next Pure-TypeScript Subsystems Hub Controller & View-Model
 * (`module/ux-next/apps/subsystems-hub.ts`).
 *
 * Unifies 4 progressive-disclosure subsystem tabs:
 * 1. `companions` — Animal Companion (CRB Table 3-8), Familiar (CRB p. 82),
 *    Synthesist Fused State (UM p. 80), and Leadership (CRB p. 129).
 * 2. `occult` — Kineticist Burn/Gather/Supercharge, Psychic Cast & Phrenic Pool,
 *    Occultist Mental Focus (8 schools), Mesmerist Stare, Medium Spirit Influence.
 * 3. `mythic-tech` — Mythic Path/Tier/Power/Surge, Technology Charge & Timeworn
 *    Glitches, and Cybertech Implantation Load (vs Int score cap).
 * 4. `loot` — GM-only deterministic Ultimate Equipment Loot Table Browser & Roller
 *    (strictly gated to `viewerIsGm === true`; Zero-Wire safe).
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies,
 * zero Node-only imports.
 *
 * Provenance: `original_book_verified: false`.
 */

import {
  formatTableChainNames,
  paginateItems,
  stripFoundryDocIds,
  type PaginationSlice,
} from "../formatters";
import {
  DEFAULT_ABP_RULES_CONFIG,
  computeAbpWblGp,
  computeHybridItemAbpDiscountGp,
  isBigSixBonusItem,
  normalizeAbpConfig,
  type AbpMode,
  type AbpPresetId,
  type AbpRulesConfig,
} from "../../rules/abp-engine";
import type { AbilityKey } from "../../engine/types";
import {
  FAMILIAR_SPECIES_SLUGS,
  FAMILIAR_SPECIES_STATS,
  computeAnimalCompanionProfile,
  computeFamiliarProfile,
  deriveEidolonBaseStats,
  evaluateEidolonProfile,
  evaluateLeadership,
  evaluateShadowCompanion,
  evaluateSpiritualistPhantom,
  evaluateSynthesistFusedState,
  isFeatureGatedFamiliarClass,
  normalizeAnimalCompanionClass,
  normalizeFamiliarClass,
  normalizeFamiliarSpecies,
  type AbilityBlock,
  type AnimalCompanionProfile,
  type EidolonBaseForm,
  type EidolonProfile,
  type FamiliarProfile,
  type FamiliarSpeciesSlug,
  type LeadershipEvaluation,
  type PhantomEmotionalFocus,
  type PhantomManifestationMode,
  type ShadowCompanionProfile,
  type SpiritualistPhantomProfile,
  type SynthesistFusedState,
} from "../../rules/multibody-companion-engine";
import {
  OCCULTIST_IMPLEMENT_SCHOOLS,
  PHRENIC_AMPLIFICATIONS,
  allocateOccultistFocus,
  evaluateKineticistBlast,
  evaluateMediumSpirit,
  evaluateMesmeristStare,
  evaluatePsychicCast,
  kineticistInternalBufferCap,
  normalizeGatherPowerMode,
  normalizeImplementSchool,
  normalizeMediumSpirit,
  normalizePhrenicAmplification,
  type GatherPowerMode,
  type KineticistBlastResult,
  type MediumSpiritLegend,
  type MediumSpiritResult,
  type MesmeristStareResult,
  type OccultistFocusResult,
  type OccultistImplementSchool,
  type PsychicCastResult,
  type PsychicConditionEntry,
  type PsychicDisciplineAbility,
} from "../../rules/occult-subsystems-engine";
import {
  MYTHIC_PATH_METADATA,
  MYTHIC_PATH_SLUGS,
  computeCybertechImplantationLoad,
  computeMythicProfile,
  createLiveLootSeed,
  evaluateAmazingInitiative,
  evaluateHardToKill,
  evaluateMythicSurge,
  evaluateTechChargeUsage,
  normalizeMythicPath,
  normalizeUltimateEquipmentTable,
  rollUltimateEquipmentTable,
  rollUltimateEquipmentTableSeeded,
  spendMythicPower,
  type AmazingInitiativeResult,
  type CybertechImplantInput,
  type CybertechImplantationResult,
  type HardToKillResult,
  type MythicPathSlug,
  type MythicProfile,
  type MythicSurgeDie,
  type MythicSurgeEvaluation,
  type RollTableEntry,
  type RollTableResultEntry,
  type RolledLootOutcome,
  type TechChargeUsageResult,
} from "../../rules/mythic-and-tech-engine";

export const SUBSYSTEMS_HUB_FLAG_SCOPE = "pf1-next" as const;
export const SUBSYSTEMS_HUB_FLAG_KEY = "subsystemsHub" as const;
export const SUBSYSTEMS_HUB_TEMPLATE =
  "systems/pf1-next/templates/ux-next/subsystems-hub.hbs" as const;

export const SUBSYSTEMS_HUB_APP_CONFIG = Object.freeze({
  id: "pf1-next-subsystems-hub",
  template: SUBSYSTEMS_HUB_TEMPLATE,
  headerControlAction: "pf1-next-open-subsystems-hub",
  headerControlLabel: "Subsystems",
  headerControlIcon: "fa-solid fa-layer-group",
  classes: Object.freeze(["pf1n-app", "is-shell-managed", "pf1-next-subsystems-hub-window"]),
});

export const SUBSYSTEM_TAB_IDS = [
  "companions",
  "occult",
  "mythic-tech",
  "loot",
] as const;

export type SubsystemTabId = (typeof SUBSYSTEM_TAB_IDS)[number];

export type SynthesistHealAttemptKind =
  | "none"
  | "cure_spell"
  | "rejuvenate_eidolon"
  | "life_link";

const TAB_LABELS: Readonly<Record<SubsystemTabId, string>> = Object.freeze({
  companions: "Companions",
  occult: "Occult",
  "mythic-tech": "Mythic & Tech",
  loot: "UE Loot (GM)",
});

const GATHER_MODE_OPTIONS: readonly { readonly value: GatherPowerMode; readonly label: string }[] =
  Object.freeze([
    { value: "none", label: "None (0)" },
    { value: "move", label: "Move" },
    { value: "full_round", label: "Full-Round" },
    { value: "full_plus_move", label: "Full + Move" },
  ]);

const SCHOOL_LABELS: Readonly<Record<OccultistImplementSchool, string>> = Object.freeze({
  abjuration: "Abjuration",
  conjuration: "Conjuration",
  divination: "Divination",
  enchantment: "Enchantment",
  evocation: "Evocation",
  illusion: "Illusion",
  necromancy: "Necromancy",
  transmutation: "Transmutation",
});

const SPIRIT_LABELS: Readonly<Record<MediumSpiritLegend, string>> = Object.freeze({
  archmage: "Archmage",
  champion: "Champion",
  guardian: "Guardian",
  hierophant: "Hierophant",
  marshal: "Marshal",
  trickster: "Trickster",
});

export const PHANTOM_EMOTIONAL_FOCI = [
  "anger",
  "dedication",
  "despair",
  "fear",
  "hatred",
  "jealousy",
  "zeal",
] as const;

const PHANTOM_FOCUS_LABELS: Readonly<Record<(typeof PHANTOM_EMOTIONAL_FOCI)[number], string>> = Object.freeze({
  anger: "Anger",
  dedication: "Dedication",
  despair: "Despair",
  fear: "Fear",
  hatred: "Hatred",
  jealousy: "Jealousy",
  zeal: "Zeal",
});

const PHANTOM_MANIFESTATION_OPTIONS: readonly {
  readonly value: PhantomManifestationMode;
  readonly label: string;
}[] = Object.freeze([
  { value: "harbored", label: "Harbored (Shared Consciousness)" },
  { value: "ectoplasmic", label: "Ectoplasmic" },
  { value: "incorporeal", label: "Incorporeal" },
]);

/** OA p. 31: Medium Spirit Surge die scales by level (1d6 L1-9, 1d8 L10-19, 1d10 L20). */
export function mediumSpiritSurgeDie(mediumLevel: number): "1d6" | "1d8" | "1d10" {
  const lvl = toFiniteInt(mediumLevel, 1);
  if (lvl >= 20) return "1d10";
  if (lvl >= 10) return "1d8";
  return "1d6";
}

/**
 * Computes the next live actor `system.attributes.hp.nonlethal` value when
 * Kineticist Burn is accepted or cleared:
 * - Accepting burn raises nonlethal to at least `nextBurn * characterLevel`
 *   (NEVER lowers an existing higher nonlethal value).
 * - Clearing burn (`nextBurn === 0`) subtracts only the cleared burn nonlethal
 *   (`prevBurn * characterLevel`) floored at `0`.
 */
export function computeKineticistNonlethalFloorUpdate(
  currentNonlethal: number,
  nextBurn: number,
  characterLevel: number,
  prevBurn = 0,
): number {
  const cur = Math.max(0, toFiniteInt(currentNonlethal, 0));
  const lvl = Math.max(1, toFiniteInt(characterLevel, 1));
  const nextB = Math.max(0, toFiniteInt(nextBurn, 0));
  const prevB = Math.max(0, toFiniteInt(prevBurn, 0));
  if (nextB === 0 && prevB > 0) {
    return Math.max(0, cur - prevB * lvl);
  }
  const burnFloor = nextB * lvl;
  return Math.max(cur, burnFloor);
}

/* -------------------------------------------------------------------------- */
/*  Pure Actor Snapshot & State Contracts                                     */
/* -------------------------------------------------------------------------- */

export interface SubsystemClassEntry {
  readonly slug: string;
  readonly name: string;
  readonly level: number;
}

export interface SubsystemItemEntry {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly subType?: string;
  readonly equipped?: boolean;
  readonly isTech?: boolean;
  readonly isTimeworn?: boolean;
  readonly jammed?: boolean;
  readonly destroyed?: boolean;
  readonly implantPoints?: number;
  readonly capacity?: number;
  readonly chargesRemaining?: number;
  readonly slot?: string | null;
}

export interface LinkedActorOption {
  readonly uuid: string;
  readonly name: string;
}

export interface SubsystemsHubActorSnapshot {
  readonly actorId: string;
  readonly actorName: string;
  readonly actorType?: string;
  readonly totalCharacterLevel: number;
  readonly currentHp: number;
  readonly maxHp: number;
  readonly bab: number;
  readonly abilities: AbilityBlock;
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  /** Master BASE saves (CRB p. 82: familiars inherit base saves only, never Cloak/ability mods). */
  readonly baseSaves?: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly skillRanks?: number;
  /** Per-skill ranks keyed by PF1 skill code (CRB p. 82: familiars compare per-skill ranks, not combined total). */
  readonly skillRanksBySkill?: Readonly<Record<string, number>>;
  readonly classes: readonly SubsystemClassEntry[];
  readonly feats: readonly string[];
  readonly items: readonly SubsystemItemEntry[];
  readonly activeConditions?: readonly PsychicConditionEntry[];
  readonly immuneNonlethal?: boolean;
  readonly wearsPhysicalArmor?: boolean;
  readonly armorAcBonus?: number;
  readonly mythicPath?: string | null;
  readonly mythicTier?: number;
  readonly linkedActors?: readonly LinkedActorOption[];
}

export interface CompanionsHubState {
  readonly hasBoonCompanionOverride: boolean | null;
  readonly companionInt: number;
  readonly linkedCompanionUuid: string | null;
  readonly familiarSpecies: FamiliarSpeciesSlug;
  readonly familiarWithinArmsReach: boolean;
  readonly eidolonBaseForm: EidolonBaseForm;
  readonly eidolonActive: boolean;
  readonly eidolonActiveSlaSummons: number;
  readonly eidolonNaturalAttacks: number;
  readonly eidolonEvolutionSpent: number;
  readonly eidolonHasLarge: boolean;
  readonly eidolonHasHuge: boolean;
  readonly synthesistFused: boolean;
  readonly eidolonAbilities: AbilityBlock | null;
  readonly eidolonMaxHp: number | null;
  readonly synthesistArmorAttempt: boolean;
  readonly synthesistHealAttempt: SynthesistHealAttemptKind;
  readonly leadershipModifiers: number;
  readonly claimedCohortLevel: number | null;
  readonly phantomEmotionalFocus: PhantomEmotionalFocus;
  readonly phantomManifestation: PhantomManifestationMode;
}

export interface OccultHubState {
  readonly kineticistCurrentBurn: number;
  readonly kineticistGatherMode: GatherPowerMode;
  readonly kineticistRawInfusionBurn: number;
  readonly kineticistRawMetakinesisBurn: number;
  readonly kineticistIsComposite: boolean;
  readonly kineticistBothHandsFree: boolean;
  readonly kineticistUsedMoveAction: boolean;
  readonly kineticistInternalBufferSpent: number;
  readonly psychicDisciplineAbility: PsychicDisciplineAbility;
  readonly psychicPriorPhrenicSpent: number;
  readonly psychicSpellLevel: number;
  readonly psychicCentered: boolean;
  readonly psychicCastDefensively: boolean;
  readonly psychicHasLogicalSpell: boolean;
  readonly psychicHasIntuitiveSpell: boolean;
  readonly psychicSelectedAmplification: string;
  readonly occultistBonusFocus: number;
  readonly occultistAllocations: Readonly<Record<OccultistImplementSchool, number>>;
  readonly mesmeristTargetStaredAt: boolean;
  readonly mesmeristTriggerSource: "ally" | "mesmerist";
  readonly mesmeristAlreadyTriggeredThisRound: boolean;
  readonly mediumSpirit: MediumSpiritLegend;
  readonly mediumCurrentInfluence: number;
  readonly mediumSpiritSurgesUsed: number;
  readonly mediumAfterTabooBanishment?: boolean;
}

export interface TechDeviceState {
  readonly id: string;
  readonly name: string;
  readonly capacity: number;
  readonly chargesRemaining: number;
  readonly chargeCost: number;
  readonly isTimeworn: boolean;
  readonly jammed: boolean;
  readonly destroyed: boolean;
}

export interface MythicTechHubState {
  readonly mythicPath: MythicPathSlug | null;
  readonly mythicTier: number;
  readonly mythicPowerSpent: number;
  readonly lastSurgeRoll: {
    readonly tier: number;
    readonly die: MythicSurgeDie;
    readonly rolledValue: number;
  } | null;
  readonly techDevices: readonly TechDeviceState[];
  readonly selectedTechDeviceId: string | null;
  readonly techItemName: string;
  readonly techCapacity: number;
  readonly techChargesRemaining: number;
  readonly techChargeCost: number;
  readonly techIsTimeworn: boolean;
  readonly techJammed: boolean;
  readonly techDestroyed: boolean;
  readonly lastTechUsage: TechChargeUsageResult | null;
  readonly cybertechImplants: readonly CybertechImplantInput[];
}

export interface AbpLootPricingInput {
  readonly name: string;
  readonly kind?: "weapon" | "armor" | "shield" | "wondrous" | "other";
  readonly basePriceGp: number;
  readonly baseItemPriceGp?: number;
  readonly masterworkCostGp?: number;
  readonly flatAbilityCostGp?: number;
  readonly materialSurchargeGp?: number;
  readonly baseEnhancement?: number;
  readonly specialAbilityEquivalent?: number;
  readonly resistanceBonus?: number;
  readonly deflectionBonus?: number;
  readonly naturalArmorEnhancementBonus?: number;
  readonly abilityEnhancementBonuses?: Partial<Record<AbilityKey, number>>;
  readonly bigSixIsSecondaryPower?: boolean;
}

export interface AbpLootPricingResult {
  readonly name: string;
  readonly adjustmentKind: "unchanged" | "filtered_pure_big_six" | "hybrid_discounted" | "special_ability_only_repriced";
  readonly originalPriceGp: number;
  readonly adjustedPriceGp: number;
  readonly discountGp: number;
  readonly strippedComponents: readonly string[];
  readonly strippedEnhancementBonus: number;
  readonly specialAbilityEquivalent: number;
  readonly original_book_verified: false;
}

export interface AbpLootOutcomeAdjustment {
  readonly filteredPureBigSix: boolean;
  readonly allEntriesFiltered: boolean;
  readonly rerolledCount: number;
  readonly filteredOutLabels: readonly string[];
  readonly pricing: AbpLootPricingResult | null;
  readonly note: string | null;
  readonly original_book_verified: false;
}

export interface LootHubState {
  readonly searchQuery: string;
  readonly selectedTableId: string | null;
  readonly lastSeed: number | null;
  readonly lastOutcome: RolledLootOutcome | null;
  readonly page?: number;
  readonly abpFilterEnabled?: boolean;
  readonly lastAbpAdjustment?: AbpLootOutcomeAdjustment | null;
}

export interface SubsystemsHubState {
  readonly activeTab: SubsystemTabId;
  readonly showAllTabs: boolean;
  readonly companions: CompanionsHubState;
  readonly occult: OccultHubState;
  readonly mythicTech: MythicTechHubState;
  readonly loot: LootHubState;
  readonly lastError: string | null;
  readonly lastNotice: string | null;
  readonly original_book_verified: false;
}

export interface SubsystemsHubOptions {
  readonly viewerIsGm?: boolean;
  readonly authorized?: boolean;
  readonly ueTables?: readonly RollTableEntry[];
  readonly tableLookup?: (idOrUuid: string) => RollTableEntry | null | undefined;
  readonly abpConfig?: AbpRulesConfig | null;
  readonly abpPartyLevel?: number;
}

export type SubsystemsHubAction =
  | { readonly type: "switchSubsystemTab"; readonly tab: string }
  | { readonly type: "toggleShowAllTabs"; readonly showAllTabs?: boolean }
  | {
    readonly type: "updateCompanionConfig";
    readonly hasBoonCompanionOverride?: boolean | null;
    readonly companionInt?: number;
    readonly linkedCompanionUuid?: string | null;
    readonly familiarSpecies?: string;
    readonly familiarWithinArmsReach?: boolean;
    readonly eidolonBaseForm?: EidolonBaseForm;
    readonly eidolonActive?: boolean;
    readonly eidolonActiveSlaSummons?: number;
    readonly eidolonNaturalAttacks?: number;
    readonly eidolonEvolutionSpent?: number;
    readonly eidolonHasLarge?: boolean;
    readonly eidolonHasHuge?: boolean;
    readonly leadershipModifiers?: number;
    readonly claimedCohortLevel?: number | null;
    readonly phantomEmotionalFocus?: string;
    readonly phantomManifestation?: PhantomManifestationMode;
  }
  | {
    readonly type: "toggleSynthesistFused";
    readonly fused?: boolean;
    readonly wearsPhysicalArmorAttempt?: boolean;
    readonly healAttempt?: SynthesistHealAttemptKind;
    readonly eidolonMaxHp?: number;
    readonly eidolonAbilities?: Partial<AbilityBlock>;
  }
  | {
    readonly type: "kineticistAcceptBurn";
    readonly gatherMode?: string;
    readonly rawInfusionBurn?: number;
    readonly rawMetakinesisBurn?: number;
    readonly isComposite?: boolean;
    readonly bothHandsFree?: boolean;
    readonly usedMoveAction?: boolean;
    readonly internalBufferSpent?: number;
    readonly apply?: boolean;
  }
  | { readonly type: "kineticistResetBurn" }
  | {
    readonly type: "psychicSpendPhrenic";
    readonly points?: number;
    readonly spellLevel?: number;
    readonly centered?: boolean;
    readonly castDefensively?: boolean;
    readonly hasLogicalSpell?: boolean;
    readonly hasIntuitiveSpell?: boolean;
    readonly disciplineAbility?: PsychicDisciplineAbility;
    readonly amplification?: string;
    readonly apply?: boolean;
  }
  | { readonly type: "psychicRestPhrenic" }
  | {
    readonly type: "occultistAdjustFocus";
    readonly school: string;
    readonly delta?: number;
    readonly points?: number;
    readonly bonusFocus?: number;
  }
  | {
    readonly type: "mesmeristTriggerStare";
    readonly triggerSource?: "ally" | "mesmerist";
    readonly targetStaredAt?: boolean;
    readonly resetRound?: boolean;
    readonly apply?: boolean;
  }
  | {
    readonly type: "mediumAdjustInfluence";
    readonly spirit?: string;
    readonly delta?: number;
    readonly influence?: number;
    readonly reset?: boolean;
    readonly spiritSurge?: boolean;
    readonly apply?: boolean;
    readonly afterTabooBanishment?: boolean;
  }
  | {
    readonly type: "mediumSpiritSurge";
    readonly spirit?: string;
  }
  | {
    readonly type: "mythicConfigure";
    readonly path?: string | null;
    readonly tier?: number;
  }
  | { readonly type: "mythicSpendPower"; readonly cost?: number }
  | {
    readonly type: "mythicAmazingInitiative";
    readonly intendedActionIsSpell?: boolean;
  }
  | {
    readonly type: "mythicRollSurge";
    readonly rolledValue?: number;
    readonly rng?: () => number;
  }
  | { readonly type: "mythicRestPool" }
  | {
    readonly type: "techUseCharge";
    readonly deviceId?: string;
    readonly selectOnly?: boolean;
    readonly clearJam?: boolean;
    readonly cost?: number;
    readonly isTimeworn?: boolean;
    readonly glitchRoll?: number;
    readonly glitchOutcomeRoll?: number;
    readonly rng?: () => number;
    readonly resetCharges?: boolean;
    readonly capacity?: number;
    readonly chargesRemaining?: number;
    readonly itemName?: string;
  }
  | {
    readonly type: "techUpdateImplants";
    readonly implants: readonly CybertechImplantInput[];
  }
  | {
    readonly type: "lootSetFilter";
    readonly query?: string;
    readonly tableId?: string | null;
    readonly abpFilterEnabled?: boolean;
  }
  | {
    readonly type: "lootSetPage";
    readonly page?: number;
    readonly delta?: number;
  }
  | {
    readonly type: "rollUeLootTable";
    readonly tableId?: string;
    readonly seed?: number;
    readonly rolledValue?: number;
    readonly rng?: () => number;
    readonly abpFilter?: boolean;
    readonly maxRerolls?: number;
    readonly itemPricing?: AbpLootPricingInput;
  };

export interface SubsystemsHubDispatchResult {
  readonly ok: boolean;
  readonly state: SubsystemsHubState;
  readonly error: string | null;
  readonly result?: unknown;
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Internal Helpers                                                          */
/* -------------------------------------------------------------------------- */

function toSnakeToken(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function toFiniteInt(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function createEmptyOccultistAllocations(): Record<OccultistImplementSchool, number> {
  return {
    abjuration: 0,
    conjuration: 0,
    divination: 0,
    enchantment: 0,
    evocation: 0,
    illusion: 0,
    necromancy: 0,
    transmutation: 0,
  };
}

function createEmptyLootState(): LootHubState {
  return {
    searchQuery: "",
    selectedTableId: null,
    lastSeed: null,
    lastOutcome: null,
  };
}

interface KnownHybridWondrousSpec {
  readonly regex: RegExp;
  readonly basePriceGp: number;
  readonly resistanceBonus?: number;
  readonly deflectionBonus?: number;
  readonly naturalArmorEnhancementBonus?: number;
  readonly abilityEnhancementBonuses?: Partial<Record<AbilityKey, number>>;
  readonly bigSixIsSecondaryPower?: boolean;
}

const KNOWN_ABP_HYBRID_WONDROUS_ITEMS: readonly KnownHybridWondrousSpec[] = Object.freeze([
  {
    regex: /\bbelt\s+of\s+dwarvenkind\b/i,
    basePriceGp: 14_900,
    abilityEnhancementBonuses: { con: 2 },
  },
  {
    regex: /\bheadband\s+of\s+ponderous\s+recollection\b/i,
    basePriceGp: 5_100,
    abilityEnhancementBonuses: { int: 2 },
  },
  {
    regex: /\bheadband\s+of\s+seductive\s+thinking\b/i,
    basePriceGp: 5_200,
    abilityEnhancementBonuses: { cha: 2 },
  },
  {
    regex: /\bcloak\s+of\s+the\s+hedge\s+wizard\b/i,
    basePriceGp: 2_500,
  },
]);

const KNOWN_WEAPON_SPECIAL_ABILITY_EQUIVS: Readonly<Record<string, number>> = Object.freeze({
  flaming: 1,
  frost: 1,
  shock: 1,
  corrosive: 1,
  keen: 1,
  bane: 1,
  furious: 1,
  ghost_touch: 1,
  merciful: 1,
  returning: 1,
  seeking: 1,
  throwing: 1,
  vicious: 1,
  defending: 1,
  distance: 1,
  flaming_burst: 2,
  icy_burst: 2,
  shocking_burst: 2,
  corrosive_burst: 2,
  holy: 2,
  unholy: 2,
  axiomatic: 2,
  anarchic: 2,
  disruption: 2,
  wounding: 2,
  speed: 3,
  vorpal: 5,
  brilliant_energy: 4,
});

const KNOWN_ARMOR_SPECIAL_ABILITY_EQUIVS: Readonly<Record<string, number>> = Object.freeze({
  fortification: 1,
  light_fortification: 1,
  moderate_fortification: 3,
  heavy_fortification: 5,
  ghost_touch: 3,
  invulnerability: 3,
  wild: 3,
  bashing: 1,
  animated: 2,
  arrow_deflection: 2,
  brawling: 3,
  spell_resistance: 2,
});

function isPureFlatEnhancementEquipmentName(name: string): boolean {
  const clean = name.trim();
  const enhMatch = /^\s*\+([1-5])\s+(.+)$/i.exec(clean);
  if (!enhMatch) return false;
  const rest = enhMatch[2]!.trim().toLowerCase();
  const weaponArmorWords =
    /\b(weapon|armor|shield|sword|longsword|greatsword|shortsword|rapier|scimitar|dagger|axe|greataxe|battleaxe|bow|longbow|shortbow|crossbow|mace|morningstar|flail|halberd|spear|lance|glaive|hammer|warhammer|falchion|kukri|katana|plate|mail|chainmail|chain\s+shirt|breastplate|leather|hide|buckler)\b/i;
  if (!weaponArmorWords.test(rest)) return false;

  const restToken = rest.replace(/[^a-z0-9]+/g, "_");
  for (const key of Object.keys(KNOWN_WEAPON_SPECIAL_ABILITY_EQUIVS)) {
    if (restToken.includes(key)) return false;
  }
  for (const key of Object.keys(KNOWN_ARMOR_SPECIAL_ABILITY_EQUIVS)) {
    if (restToken.includes(key)) return false;
  }
  if (/\b(flaming|frost|shock|keen|holy|unholy|bane|vorpal|speed|ghost\s+touch|wild|fortification|animated|bashing|glamered|shadow|slick|spell\s+resistance|special\s+ability)\b/i.test(rest)) {
    return false;
  }
  return true;
}

function isPureBigSixLootLabel(label: string, config: AbpRulesConfig): boolean {
  const norm = normalizeAbpConfig(config);
  if (norm.mode === "disabled") return false;
  const includeWeaponArmor = norm.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp";
  const check = isBigSixBonusItem({
    name: label,
    includeWeaponArmorEnhancements: includeWeaponArmor,
  });
  if (check.isPureBigSix) return true;
  if (includeWeaponArmor && isPureFlatEnhancementEquipmentName(label)) {
    return true;
  }
  return false;
}

function inferLootPricingFromLabel(
  label: string,
  tableName: string,
): AbpLootPricingInput | null {
  const clean = label.trim();
  if (!clean) return null;

  for (const spec of KNOWN_ABP_HYBRID_WONDROUS_ITEMS) {
    if (spec.regex.test(clean)) {
      return {
        name: clean,
        kind: "wondrous",
        basePriceGp: spec.basePriceGp,
        ...(spec.resistanceBonus !== undefined ? { resistanceBonus: spec.resistanceBonus } : {}),
        ...(spec.deflectionBonus !== undefined ? { deflectionBonus: spec.deflectionBonus } : {}),
        ...(spec.naturalArmorEnhancementBonus !== undefined
          ? { naturalArmorEnhancementBonus: spec.naturalArmorEnhancementBonus }
          : {}),
        ...(spec.abilityEnhancementBonuses !== undefined
          ? { abilityEnhancementBonuses: spec.abilityEnhancementBonuses }
          : {}),
        ...(spec.bigSixIsSecondaryPower !== undefined
          ? { bigSixIsSecondaryPower: spec.bigSixIsSecondaryPower }
          : {}),
      };
    }
  }

  const enhMatch = /^\s*\+([1-5])\s+(.+)$/i.exec(clean);
  if (!enhMatch) return null;
  const baseEnh = Number(enhMatch[1]);
  const rest = enhMatch[2]!.trim();
  const restToken = rest.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const tableLower = tableName.toLowerCase();

  const isArmorOrShield =
    /\b(armor|shield|plate|mail|breastplate|chain\s+shirt|leather|buckler)\b/i.test(rest)
    || /\b(armor|shield)\b/i.test(tableLower);
  const kind: "weapon" | "armor" | "shield" = isArmorOrShield
    ? (/\b(shield|buckler)\b/i.test(rest) ? "shield" : "armor")
    : "weapon";

  const abilityMap = kind === "weapon"
    ? KNOWN_WEAPON_SPECIAL_ABILITY_EQUIVS
    : KNOWN_ARMOR_SPECIAL_ABILITY_EQUIVS;
  let specialEquiv = 0;
  // Match longer keys first (e.g. flaming_burst before flaming)
  const keys = Object.keys(abilityMap).sort((a, b) => b.length - a.length);
  let scan = restToken;
  for (const key of keys) {
    if (scan.includes(key)) {
      specialEquiv += abilityMap[key]!;
      scan = scan.replace(key, "_");
    }
  }
  if (specialEquiv <= 0) return null;

  const mult = kind === "weapon" ? 2_000 : 1_000;
  const masterworkCostGp = kind === "weapon" ? 300 : 150;
  const totalEquiv = baseEnh + specialEquiv;
  return {
    name: clean,
    kind,
    basePriceGp: totalEquiv * totalEquiv * mult + masterworkCostGp,
    baseItemPriceGp: 0,
    masterworkCostGp,
    baseEnhancement: baseEnh,
    specialAbilityEquivalent: specialEquiv,
  };
}

/**
 * Evaluates ABP pricing adjustments for a GM UE Loot drop:
 * - Pure Big Six items are flagged as `filtered_pure_big_six`.
 * - Hybrid wondrous items strip Big Six components via `computeHybridItemAbpDiscountGp()`.
 * - Magic weapons/armor/shields with special abilities are repriced to special-ability-only
 *   prices when `specialAbilityTaxMode !== "no_weapon_armor_abp"`.
 * - Strictly zero-impact (`unchanged`) when ABP is disabled.
 */
export function evaluateAbpLootItemPricing(
  item: AbpLootPricingInput,
  config: AbpRulesConfig,
): AbpLootPricingResult {
  const norm = normalizeAbpConfig(config);
  const originalPriceGp = Math.max(0, Math.round(Number.isFinite(item.basePriceGp) ? item.basePriceGp : 0));

  if (norm.mode === "disabled") {
    return Object.freeze({
      name: item.name,
      adjustmentKind: "unchanged",
      originalPriceGp,
      adjustedPriceGp: originalPriceGp,
      discountGp: 0,
      strippedComponents: Object.freeze([]),
      strippedEnhancementBonus: 0,
      specialAbilityEquivalent: Math.max(0, Math.trunc(item.specialAbilityEquivalent ?? 0)),
      original_book_verified: false,
    });
  }

  const weaponArmorAbpActive = norm.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp";
  const kind = item.kind ?? "other";
  const baseEnh = Math.max(0, Math.trunc(item.baseEnhancement ?? 0));
  const specialEquiv = Math.max(0, Math.trunc(item.specialAbilityEquivalent ?? 0));

  // Magic weapon/armor/shield special-ability-only repricing
  if (kind === "weapon" || kind === "armor" || kind === "shield") {
    if (!weaponArmorAbpActive) {
      return Object.freeze({
        name: item.name,
        adjustmentKind: "unchanged",
        originalPriceGp,
        adjustedPriceGp: originalPriceGp,
        discountGp: 0,
        strippedComponents: Object.freeze([]),
        strippedEnhancementBonus: 0,
        specialAbilityEquivalent: specialEquiv,
        original_book_verified: false,
      });
    }
    if (specialEquiv <= 0 && baseEnh > 0) {
      return Object.freeze({
        name: item.name,
        adjustmentKind: "filtered_pure_big_six",
        originalPriceGp,
        adjustedPriceGp: 0,
        discountGp: originalPriceGp,
        strippedComponents: Object.freeze([`${kind} enhancement +${baseEnh}`]),
        strippedEnhancementBonus: baseEnh,
        specialAbilityEquivalent: 0,
        original_book_verified: false,
      });
    }
    if (specialEquiv > 0) {
      const mult = kind === "weapon" ? 2_000 : 1_000;
      const baseItemGp = Math.max(0, Math.round(item.baseItemPriceGp ?? 0));
      const mwkGp = Math.max(0, Math.round(item.masterworkCostGp ?? (kind === "weapon" ? 300 : 150)));
      const flatGp = Math.max(0, Math.round(item.flatAbilityCostGp ?? 0));
      const matGp = Math.max(0, Math.round(item.materialSurchargeGp ?? 0));
      const adjustedPriceGp =
        specialEquiv * specialEquiv * mult + baseItemGp + mwkGp + flatGp + matGp;
      const discountGp = Math.max(0, originalPriceGp - adjustedPriceGp);
      return Object.freeze({
        name: item.name,
        adjustmentKind: "special_ability_only_repriced",
        originalPriceGp,
        adjustedPriceGp,
        discountGp,
        strippedComponents: baseEnh > 0
          ? Object.freeze([`${kind} enhancement +${baseEnh}`])
          : Object.freeze([]),
        strippedEnhancementBonus: baseEnh,
        specialAbilityEquivalent: specialEquiv,
        original_book_verified: false,
      });
    }
  }

  // Hybrid wondrous item Big Six component discount
  const hasHybridComponents =
    (item.resistanceBonus ?? 0) > 0
    || (item.deflectionBonus ?? 0) > 0
    || (item.naturalArmorEnhancementBonus ?? 0) > 0
    || Boolean(
      item.abilityEnhancementBonuses
      && Object.values(item.abilityEnhancementBonuses).some((v) => typeof v === "number" && v > 0),
    );

  if (hasHybridComponents) {
    const discountRes = computeHybridItemAbpDiscountGp({
      basePriceGp: originalPriceGp,
      config: norm,
      ...(item.resistanceBonus !== undefined ? { resistanceBonus: item.resistanceBonus } : {}),
      ...(item.deflectionBonus !== undefined ? { deflectionBonus: item.deflectionBonus } : {}),
      ...(item.naturalArmorEnhancementBonus !== undefined
        ? { naturalArmorEnhancementBonus: item.naturalArmorEnhancementBonus }
        : {}),
      ...(item.abilityEnhancementBonuses !== undefined
        ? { abilityEnhancementBonuses: item.abilityEnhancementBonuses }
        : {}),
      ...(item.bigSixIsSecondaryPower !== undefined
        ? { bigSixIsSecondaryPower: item.bigSixIsSecondaryPower }
        : {}),
    });
    return Object.freeze({
      name: item.name,
      adjustmentKind: discountRes.discountGp > 0 ? "hybrid_discounted" : "unchanged",
      originalPriceGp: discountRes.basePriceGp,
      adjustedPriceGp: discountRes.discountedPriceGp,
      discountGp: discountRes.discountGp,
      strippedComponents: discountRes.strippedComponents,
      strippedEnhancementBonus: 0,
      specialAbilityEquivalent: 0,
      original_book_verified: false,
    });
  }

  if (isPureBigSixLootLabel(item.name, norm)) {
    return Object.freeze({
      name: item.name,
      adjustmentKind: "filtered_pure_big_six",
      originalPriceGp,
      adjustedPriceGp: 0,
      discountGp: originalPriceGp,
      strippedComponents: Object.freeze(["pure Big Six item"]),
      strippedEnhancementBonus: 0,
      specialAbilityEquivalent: 0,
      original_book_verified: false,
    });
  }

  return Object.freeze({
    name: item.name,
    adjustmentKind: "unchanged",
    originalPriceGp,
    adjustedPriceGp: originalPriceGp,
    discountGp: 0,
    strippedComponents: Object.freeze([]),
    strippedEnhancementBonus: 0,
    specialAbilityEquivalent: 0,
    original_book_verified: false,
  });
}

/**
 * Partitions a RollTable's result rows into ABP-legal entries vs filtered pure Big Six entries.
 * Returns all entries untouched when ABP is disabled.
 */
export function filterUeLootTableResultsForAbp(
  table: RollTableEntry,
  config: AbpRulesConfig,
): {
  readonly kept: readonly RollTableResultEntry[];
  readonly filteredOut: readonly RollTableResultEntry[];
} {
  const norm = normalizeAbpConfig(config);
  if (norm.mode === "disabled") {
    return Object.freeze({
      kept: Object.freeze([...table.results]),
      filteredOut: Object.freeze([]),
    });
  }
  const kept: RollTableResultEntry[] = [];
  const filteredOut: RollTableResultEntry[] = [];
  for (const row of table.results) {
    const label = stripFoundryDocIds(row.name || row.text || "") || row.name || row.text || "";
    if (isPureBigSixLootLabel(label, norm)) {
      filteredOut.push(row);
    } else {
      kept.push(row);
    }
  }
  return Object.freeze({
    kept: Object.freeze(kept),
    filteredOut: Object.freeze(filteredOut),
  });
}

function abilityMod(score: number): number {
  return Math.floor((toFiniteInt(score, 10) - 10) / 2);
}

function findClassLevel(actor: SubsystemsHubActorSnapshot, matcher: RegExp): number {
  let total = 0;
  for (const cls of actor.classes) {
    const hay = `${cls.slug} ${cls.name}`;
    if (matcher.test(hay)) {
      total += Math.max(0, toFiniteInt(cls.level, 0));
    }
  }
  return total;
}

function hasFeatMatching(actor: SubsystemsHubActorSnapshot, matcher: RegExp): boolean {
  return actor.feats.some((name) => matcher.test(name));
}

function isSubsystemTabId(raw: unknown): raw is SubsystemTabId {
  return typeof raw === "string" && (SUBSYSTEM_TAB_IDS as readonly string[]).includes(raw);
}

const SUBSYSTEM_VIOLATION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  missing_leadership_feat: "Requires the Leadership feat.",
  synthesist_cannot_wear_armor_while_fused: "Synthesist cannot wear physical armor while fused.",
  cure_spell_cannot_heal_synthesist_temp_hp:
    "Cure spells cannot heal an eidolon temporary HP pool (use Rejuvenate Eidolon or Life Link).",
  eidolon_huge_requires_large_evolution: "Huge evolution requires the Large evolution.",
  eidolon_banished_by_summoner_ko: "Eidolon is banished while the summoner is unconscious or at 0 HP.",
});

export function humanizeSubsystemViolation(rawCode: string): string {
  const trimmed = String(rawCode ?? "").trim();
  if (!trimmed) return "Rule constraint not met.";
  const direct = SUBSYSTEM_VIOLATION_LABELS[trimmed];
  if (direct) return direct;

  const [prefix, detail = "", extra = ""] = trimmed.split(":");
  switch (prefix) {
    case "leadership_requires_level_7":
      return `Leadership requires character level 7 or higher (${detail.replace("<", " < ")}).`;
    case "leadership_modifier_exceeds_cap":
      return `Leadership modifier exceeds allowed cap (${detail.replace(">", " > ")}).`;
    case "cohort_level_exceeds_cap":
      return `Cohort level exceeds allowed maximum (${detail.replace(">", " > ")}).`;
    case "negative_cohort_level":
      return `Cohort level cannot be negative (${detail}).`;
    case "eidolon_evolution_pool_exceeded":
      return `Eidolon evolution points exceed pool maximum (${detail.replace(">", " > ")}).`;
    case "eidolon_natural_attacks_exceed_cap":
      return `Eidolon natural attacks exceed level cap (${detail.replace(">", " > ")}).`;
    case "eidolon_large_requires_level_8":
      return `Large evolution requires effective summoner level 8 (${detail.replace("<", " < ")}).`;
    case "eidolon_huge_requires_level_13":
      return `Huge evolution requires effective summoner level 13 (${detail.replace("<", " < ")}).`;
    case "eidolon_pounce_requires_quadruped_form":
      return `Pounce evolution requires quadruped base form (current: ${detail}).`;
    case "master_summoner_sla_cap_exceeded":
      return `Master Summoner active summon cap exceeded (${detail.replace(">", " > ")}).`;
    case "standard_summoner_eidolon_and_sla_mutually_exclusive":
      return `Summon Monster SLA cannot run while an eidolon is active (${detail.replace(">", " > ")}).`;
    case "summoner_eidolon_shared_slot_conflict":
      return `Shared magic item slot conflict on ${detail.replace(/_/g, " ")} (${extra.replace(">", " > ")}).`;
    case "negative_life_link_transfer":
      return `Life Link HP transfer cannot be negative (${detail}).`;
    case "life_link_would_ko_summoner":
      return `Life Link transfer would drop the summoner below 1 HP (${detail.replace(">", " > ")}).`;
    case "eidolon_hp_merged_into_permanent":
      return `Eidolon HP cannot merge into permanent HP (${detail.replace(">", " > ")}).`;
    case "temp_hp_exceeds_eidolon_pool":
      return `Temporary HP exceeds the eidolon HP pool (${detail.replace(">", " > ")}).`;
    case "synthesist_exceeds_shared_standard_action":
      return `Fused Synthesist shares 1 standard action per round (${detail.replace(">", " > ")}).`;
    case "synthesist_exceeds_shared_move_action":
      return `Fused Synthesist shares 1 move action per round (${detail.replace(">", " > ")}).`;
    case "synthesist_exceeds_shared_swift_action":
      return `Fused Synthesist shares 1 swift action per round (${detail.replace(">", " > ")}).`;
    default: {
      const cleaned = trimmed.replace(/_/g, " ").replace(/:/g, ": ").replace(/\s+/g, " ").trim();
      return cleaned.length > 0 ? `${cleaned[0]!.toUpperCase()}${cleaned.slice(1)}.` : "Rule constraint not met.";
    }
  }
}

function getActorTechItems(actor: SubsystemsHubActorSnapshot): readonly SubsystemItemEntry[] {
  return actor.items.filter(
    (item) =>
      item.isTech === true
      || item.isTimeworn === true
      || (typeof item.implantPoints === "number" && item.implantPoints > 0)
      || /\b(timeworn|laser|plasma|battery|nanite|cybertech|railgun|ion|emp)\b/i.test(item.name),
  );
}

function getActorCybertechImplants(
  actor: SubsystemsHubActorSnapshot,
): readonly CybertechImplantInput[] {
  const out: CybertechImplantInput[] = [];
  for (const item of actor.items) {
    if (typeof item.implantPoints === "number" && item.implantPoints > 0) {
      out.push({
        id: item.id,
        name: item.name,
        implantPoints: item.implantPoints,
        slot: item.slot ?? null,
      });
    }
  }
  return out;
}

function getActorTechDevices(actor: SubsystemsHubActorSnapshot): readonly TechDeviceState[] {
  const devices: TechDeviceState[] = [];
  for (const item of getActorTechItems(actor)) {
    const cap = typeof item.capacity === "number" && item.capacity > 0 ? Math.trunc(item.capacity) : 0;
    const isChargeDevice = cap > 0 || item.isTech === true || item.isTimeworn === true;
    const isPureImplant = typeof item.implantPoints === "number" && item.implantPoints > 0 && cap === 0 && !item.isTimeworn;
    if (!isChargeDevice || isPureImplant) continue;
    const rem = typeof item.chargesRemaining === "number"
      ? Math.max(0, Math.min(cap > 0 ? cap : Math.trunc(item.chargesRemaining), Math.trunc(item.chargesRemaining)))
      : cap;
    devices.push({
      id: item.id,
      name: item.name,
      capacity: cap,
      chargesRemaining: rem,
      chargeCost: 1,
      isTimeworn: Boolean(item.isTimeworn),
      jammed: Boolean(item.jammed),
      destroyed: Boolean(item.destroyed),
    });
  }
  return devices;
}

function resolveAnimalCompanionEntries(
  actor: SubsystemsHubActorSnapshot,
): { readonly classSlug: string; readonly level: number }[] {
  const entries: { readonly classSlug: string; readonly level: number }[] = [];
  const seenSlugs = new Set<string>();

  for (const cls of actor.classes) {
    if (cls.level <= 0) continue;
    const slug = normalizeAnimalCompanionClass(cls.slug) ?? normalizeAnimalCompanionClass(cls.name);
    if (slug) {
      entries.push({ classSlug: slug, level: cls.level });
      seenSlugs.add(slug);
    }
  }

  // Detect archetype-, bloodline-, mystery-, domain-, and feat-granted animal companions
  const inquisitorLvl = findClassLevel(actor, /\binquisitor\b/i);
  if (inquisitorLvl > 0 && !seenSlugs.has("sacred_huntsmaster") && hasFeatMatching(actor, /\bsacred\s+huntsmaster\b/i)) {
    entries.push({ classSlug: "sacred_huntsmaster", level: inquisitorLvl });
    seenSlugs.add("sacred_huntsmaster");
  }
  const barbarianLvl = findClassLevel(actor, /\bbarbarian\b/i);
  if (barbarianLvl > 0 && !seenSlugs.has("mad_dog") && hasFeatMatching(actor, /\bmad\s+dog\b/i)) {
    entries.push({ classSlug: "mad_dog", level: barbarianLvl });
    seenSlugs.add("mad_dog");
  }
  const brawlerLvl = findClassLevel(actor, /\bbrawler\b/i);
  if (brawlerLvl > 0 && !seenSlugs.has("wild_child") && hasFeatMatching(actor, /\bwild\s+child\b/i)) {
    entries.push({ classSlug: "wild_child", level: brawlerLvl });
    seenSlugs.add("wild_child");
  }
  const sorcererLvl = findClassLevel(actor, /\bsorcerer\b/i);
  if (sorcererLvl > 0 && !seenSlugs.has("sylvan_sorcerer") && hasFeatMatching(actor, /\bsylvan\b/i)) {
    entries.push({ classSlug: "sylvan_sorcerer", level: sorcererLvl });
    seenSlugs.add("sylvan_sorcerer");
  }
  const oracleLvl = findClassLevel(actor, /\boracle\b/i);
  if (
    oracleLvl > 0
    && !seenSlugs.has("nature_oracle")
    && !seenSlugs.has("lunar_oracle")
    && hasFeatMatching(actor, /\b(?:bonded\s+mount|primal\s+companion|nature\s+oracle|lunar\s+oracle)\b/i)
  ) {
    entries.push({ classSlug: "nature_oracle", level: oracleLvl });
    seenSlugs.add("nature_oracle");
  }
  const clericLvl = findClassLevel(actor, /\bcleric\b/i);
  if (clericLvl > 0 && !seenSlugs.has("animal_domain") && hasFeatMatching(actor, /\banimal\s+domain\b/i)) {
    entries.push({ classSlug: "animal_domain", level: clericLvl });
    seenSlugs.add("animal_domain");
  }
  if (!seenSlugs.has("animal_ally") && hasFeatMatching(actor, /\banimal\s+ally\b/i)) {
    entries.push({ classSlug: "animal_ally", level: actor.totalCharacterLevel });
    seenSlugs.add("animal_ally");
  }

  return entries;
}

function resolveSummonerInfo(actor: SubsystemsHubActorSnapshot): {
  readonly summonerLevel: number;
  readonly isUnchained: boolean;
  readonly isMasterSummoner: boolean;
  readonly isSynthesist: boolean;
} {
  let summonerLevel = 0;
  let isUnchained = false;
  let isMasterSummoner = hasFeatMatching(actor, /\bmaster\s+summoner\b/i);
  let isSynthesist = hasFeatMatching(actor, /\bsynthesist\b/i);

  for (const cls of actor.classes) {
    const hay = `${cls.slug} ${cls.name}`;
    if (/\b(?:summoner|synthesist)\b/i.test(hay) && cls.level > 0) {
      summonerLevel += Math.trunc(cls.level);
      if (/\bunchained\b/i.test(hay)) isUnchained = true;
      if (/\bmaster\s+summoner\b/i.test(hay)) isMasterSummoner = true;
      if (/\bsynthesist\b/i.test(hay)) isSynthesist = true;
    }
  }
  return { summonerLevel, isUnchained, isMasterSummoner, isSynthesist };
}

function resolveFamiliarClassEntries(
  actor: SubsystemsHubActorSnapshot,
): { readonly classSlug: string; readonly level: number }[] {
  return actor.classes
    .map((c) => {
      const slug = normalizeFamiliarClass(c.slug) ?? normalizeFamiliarClass(c.name);
      return slug ? { classSlug: slug, level: c.level } : null;
    })
    .filter((x): x is { classSlug: string; level: number } => x !== null);
}

/* -------------------------------------------------------------------------- */
/*  Progressive Disclosure Detection                                          */
/* -------------------------------------------------------------------------- */

/**
 * Auto-detect which subsystem tabs are relevant for an actor so standard
 * Fighter/Wizard sheets stay uncluttered while GMs always see the Loot tab.
 */
export function detectRecommendedSubsystemTabs(
  actor: SubsystemsHubActorSnapshot,
  options: Pick<SubsystemsHubOptions, "viewerIsGm"> = {},
): readonly SubsystemTabId[] {
  const viewerIsGm = options.viewerIsGm === true;
  const recommended: SubsystemTabId[] = [];

  const companionEntries = resolveAnimalCompanionEntries(actor);
  const familiarEntries = resolveFamiliarClassEntries(actor);
  const hasQualifyingFamiliar = familiarEntries.some((entry) => {
    if (entry.level <= 0) return false;
    if (!isFeatureGatedFamiliarClass(entry.classSlug)) return true;
    return computeFamiliarProfile({
      masterClassLevels: [entry],
      masterMaxHp: actor.maxHp,
      masterBab: actor.bab,
      masterSaves: actor.baseSaves ?? actor.saves,
      grantedFeatureTokens: actor.feats,
    }).hasFamiliar;
  });
  const hasSummoner = resolveSummonerInfo(actor).summonerLevel > 0
    || actor.classes.some(
      (cls) => cls.level > 0 && /\b(spiritualist|shadowdancer)\b/i.test(`${cls.slug} ${cls.name}`),
    );
  const hasCompanionFeat = hasFeatMatching(
    actor,
    /\b(boon\s+companion|leadership|improved\s+familiar|animal\s+ally|animal\s+companion|eidolon|synthesist)\b/i,
  );
  if (companionEntries.length > 0 || hasQualifyingFamiliar || hasSummoner || hasCompanionFeat) {
    recommended.push("companions");
  }

  const hasOccultClass = actor.classes.some(
    (cls) =>
      cls.level > 0
      && /\b(kineticist|psychic|occultist|mesmerist|medium)\b/i.test(`${cls.slug} ${cls.name}`),
  );
  const hasOccultFeat = hasFeatMatching(
    actor,
    /\b(kinetic|phrenic|mental\s+focus|hypnotic\s+stare|painful\s+stare|spirit\s+focus)\b/i,
  );
  if (hasOccultClass || hasOccultFeat) {
    recommended.push("occult");
  }

  const detectedMythicPath = actor.mythicPath ? normalizeMythicPath(actor.mythicPath) : null;
  const hasMythicClass =
    (typeof actor.mythicTier === "number" && actor.mythicTier >= 1)
    || detectedMythicPath !== null
    || actor.classes.some(
      (cls) => cls.level > 0 && (normalizeMythicPath(cls.slug) !== null || /\bmythic\b/i.test(cls.name)),
    );
  const hasMythicOrTechFeat = hasFeatMatching(
    actor,
    /\b(dual\s+path|mythic|technologist|craft\s+technological|craft\s+cybernetics)\b/i,
  );
  const hasTechClass = actor.classes.some(
    (cls) => cls.level > 0 && /\btechnomancer\b/i.test(`${cls.slug} ${cls.name}`),
  );
  const hasTechItem = getActorTechItems(actor).length > 0;
  if (hasMythicClass || hasMythicOrTechFeat || hasTechClass || hasTechItem) {
    recommended.push("mythic-tech");
  }

  if (viewerIsGm) {
    recommended.push("loot");
  }

  return recommended;
}

export interface PersistedSubsystemsHubFlag extends SubsystemsHubState {
  readonly kineticist?: {
    readonly burn: number;
    readonly kineticistLevel: number;
    readonly internalBufferSpent: number;
    readonly internalBufferCap: number;
    readonly gatherMode: GatherPowerMode;
    readonly nonlethalFloor: number;
  };
  readonly medium?: {
    readonly spirit: MediumSpiritLegend;
    readonly influence: number;
    readonly spiritBonus: number;
    readonly spiritPenalty: number;
    readonly npcTakeoverLocked: boolean;
    readonly spiritSurgesUsed: number;
    readonly surgeDie: "1d6" | "1d8" | "1d10";
  };
  readonly psychic?: {
    readonly centered: boolean;
    readonly logicalSpell: boolean;
    readonly intuitiveSpell: boolean;
    readonly phrenicPoolMax: number;
    readonly phrenicPoolRemaining: number;
    readonly phrenicPriorSpent: number;
    readonly selectedAmplification: string;
  };
  readonly mesmerist?: {
    readonly mesmeristLevel: number;
    readonly stareActive: boolean;
    readonly painfulStareActive: boolean;
  };
}

/**
 * Builds the canonical `flags["pf1-next"].subsystemsHub` payload with both the
 * sanitized hub state (GM-only `loot` stripped) AND live top-level `kineticist`,
 * `medium`, `psychic`, and `mesmerist` slices consumed by `pipeline.ts`,
 * `strike-factory.ts`, and `smart-rest-helpers.ts`.
 */
export function buildSubsystemsHubFlagPayload(
  state: SubsystemsHubState,
  actor: SubsystemsHubActorSnapshot,
): PersistedSubsystemsHubFlag {
  const sanitized = sanitizeSubsystemsHubStateForFlag(state);
  const levels = resolveEffectiveLevels(actor);
  const charLvl = Math.max(1, toFiniteInt(actor.totalCharacterLevel, 1));
  const mediumRes = evaluateMediumSpirit({
    mediumLevel: Math.max(1, levels.mediumLevel),
    spirit: sanitized.occult.mediumSpirit,
    currentInfluence: sanitized.occult.mediumCurrentInfluence,
    influenceDelta: 0,
    isChanneled: sanitized.occult.mediumCurrentInfluence > 0,
    afterTabooBanishment: Boolean(sanitized.occult.mediumAfterTabooBanishment),
  });
  const psychicRes = evaluatePsychicCast({
    psychicLevel: levels.psychicLevel,
    spellLevel: sanitized.occult.psychicSpellLevel,
    casterLevel: levels.psychicLevel,
    castingStatMod: abilityMod(actor.abilities.int),
    centered: sanitized.occult.psychicCentered,
    castDefensively: sanitized.occult.psychicCastDefensively,
    hasLogicalSpell: sanitized.occult.psychicHasLogicalSpell,
    hasIntuitiveSpell: sanitized.occult.psychicHasIntuitiveSpell,
    disciplineAbility: sanitized.occult.psychicDisciplineAbility,
    wisMod: abilityMod(actor.abilities.wis),
    chaMod: abilityMod(actor.abilities.cha),
    priorPhrenicSpent: sanitized.occult.psychicPriorPhrenicSpent,
    phrenicPointsToSpend: 0,
  });

  return {
    ...sanitized,
    kineticist: {
      burn: sanitized.occult.kineticistCurrentBurn,
      kineticistLevel: levels.kineticistLevel,
      internalBufferSpent: sanitized.occult.kineticistInternalBufferSpent,
      internalBufferCap: kineticistInternalBufferCap(levels.kineticistLevel),
      gatherMode: sanitized.occult.kineticistGatherMode,
      nonlethalFloor: sanitized.occult.kineticistCurrentBurn * charLvl,
    },
    medium: {
      spirit: sanitized.occult.mediumSpirit,
      influence: sanitized.occult.mediumCurrentInfluence,
      spiritBonus: levels.mediumLevel > 0 ? mediumRes.spiritBonus : 0,
      spiritPenalty: levels.mediumLevel > 0 ? mediumRes.spiritPenalty : 0,
      npcTakeoverLocked: mediumRes.npcTakeoverLocked,
      spiritSurgesUsed: sanitized.occult.mediumSpiritSurgesUsed,
      surgeDie: mediumSpiritSurgeDie(Math.max(1, levels.mediumLevel)),
    },
    psychic: {
      centered: sanitized.occult.psychicCentered,
      logicalSpell: sanitized.occult.psychicHasLogicalSpell,
      intuitiveSpell: sanitized.occult.psychicHasIntuitiveSpell,
      phrenicPoolMax: psychicRes.maxPhrenicPool ?? 0,
      phrenicPoolRemaining: psychicRes.phrenicRemainingAfter ?? 0,
      phrenicPriorSpent: sanitized.occult.psychicPriorPhrenicSpent,
      selectedAmplification: sanitized.occult.psychicSelectedAmplification,
    },
    mesmerist: {
      mesmeristLevel: levels.mesmeristLevel,
      stareActive: sanitized.occult.mesmeristTargetStaredAt,
      painfulStareActive: sanitized.occult.mesmeristAlreadyTriggeredThisRound,
    },
  };
}

/**
 * Strips GM-only `loot` state before persisting into `actor.flags` so GM loot
 * rolls and table filters never replicate to player clients over WebSocket.
 */
export function sanitizeSubsystemsHubStateForFlag(state: SubsystemsHubState): SubsystemsHubState {
  return {
    ...state,
    activeTab: state.activeTab === "loot" ? "companions" : state.activeTab,
    loot: createEmptyLootState(),
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  State Initialization & Safe Normalization                                 */
/* -------------------------------------------------------------------------- */

/**
 * Build a clean initial `SubsystemsHubState` derived from an actor snapshot
 * and optional previously saved flag data.
 */
export function createSubsystemsHubState(
  actor: SubsystemsHubActorSnapshot,
  options: SubsystemsHubOptions & { readonly saved?: Partial<PersistedSubsystemsHubFlag> | null } = {},
): SubsystemsHubState {
  const viewerIsGm = options.viewerIsGm === true;
  const recommended = detectRecommendedSubsystemTabs(actor, { viewerIsGm });
  const actorDevices = getActorTechDevices(actor);
  const actorImplants = getActorCybertechImplants(actor);

  const inferredPath = actor.mythicPath
    ? normalizeMythicPath(actor.mythicPath)
    : (() => {
        for (const cls of actor.classes) {
          const p = normalizeMythicPath(cls.slug) ?? normalizeMythicPath(cls.name);
          if (p) return p;
        }
        return null;
      })();
  const inferredTier =
    typeof actor.mythicTier === "number" && actor.mythicTier >= 1
      ? Math.min(10, Math.trunc(actor.mythicTier))
      : inferredPath
        ? Math.max(
            1,
            Math.min(
              10,
              findClassLevel(actor, /\b(archmage|champion|guardian|hierophant|marshal|trickster)\b/i)
              || 1,
            ),
          )
        : 0;

  const saved = options.saved ?? null;
  const baseActiveTab: SubsystemTabId =
    saved?.activeTab && isSubsystemTabId(saved.activeTab) && (viewerIsGm || saved.activeTab !== "loot")
      ? saved.activeTab
      : (recommended[0] ?? "companions");

  const savedAlloc = saved?.occult?.occultistAllocations;
  const occultistAllocations = createEmptyOccultistAllocations();
  if (savedAlloc && typeof savedAlloc === "object") {
    for (const school of OCCULTIST_IMPLEMENT_SCHOOLS) {
      const val = toFiniteInt((savedAlloc as Record<string, unknown>)[school], 0);
      occultistAllocations[school] = Math.max(0, val);
    }
  }

  const savedPath = saved?.mythicTech?.mythicPath
    ? normalizeMythicPath(saved.mythicTech.mythicPath)
    : inferredPath;
  const savedTier =
    typeof saved?.mythicTech?.mythicTier === "number"
      ? Math.max(0, Math.min(10, toFiniteInt(saved.mythicTech.mythicTier, inferredTier)))
      : inferredTier;

  const savedGather =
    normalizeGatherPowerMode(saved?.kineticist?.gatherMode ?? saved?.occult?.kineticistGatherMode) ?? "none";
  const savedSpirit =
    normalizeMediumSpirit(saved?.medium?.spirit ?? saved?.occult?.mediumSpirit) ?? "champion";
  const savedAmpSpec = normalizePhrenicAmplification(
    saved?.psychic?.selectedAmplification ?? saved?.occult?.psychicSelectedAmplification,
  );
  const savedAmplification = savedAmpSpec?.id ?? "focused_force";
  const rawPhantomFocus = toSnakeToken(saved?.companions?.phantomEmotionalFocus);
  const savedPhantomFocus: PhantomEmotionalFocus =
    (PHANTOM_EMOTIONAL_FOCI as readonly string[]).includes(rawPhantomFocus)
      ? rawPhantomFocus
      : "anger";
  const rawPhantomManifest = saved?.companions?.phantomManifestation;
  const savedPhantomManifestation: PhantomManifestationMode =
    rawPhantomManifest === "harbored" || rawPhantomManifest === "incorporeal"
      ? rawPhantomManifest
      : "ectoplasmic";
  const savedRawInfluence =
    saved?.medium?.influence !== undefined
      ? saved.medium.influence
      : saved?.occult?.mediumCurrentInfluence;
  const defaultInfluence = saved?.occult?.mediumAfterTabooBanishment ? 2 : 1;
  const savedMediumInfluence =
    savedRawInfluence !== undefined
      ? Math.max(0, Math.min(5, toFiniteInt(savedRawInfluence, defaultInfluence)))
      : defaultInfluence;
  const savedImplants = Array.isArray(saved?.mythicTech?.cybertechImplants)
    ? saved.mythicTech.cybertechImplants
    : actorImplants;

  const savedHeal = saved?.companions?.synthesistHealAttempt;
  const synthesistHealAttempt: SynthesistHealAttemptKind =
    savedHeal === "cure_spell"
    || savedHeal === "rejuvenate_eidolon"
    || savedHeal === "life_link"
      ? savedHeal
      : "none";

  const savedLoot: LootHubState = viewerIsGm && saved?.loot
    ? {
        searchQuery: String(saved.loot.searchQuery ?? ""),
        selectedTableId: saved.loot.selectedTableId ? String(saved.loot.selectedTableId) : null,
        lastSeed: typeof saved.loot.lastSeed === "number" ? toFiniteInt(saved.loot.lastSeed, 0) : null,
        lastOutcome: saved.loot.lastOutcome ?? null,
      }
    : createEmptyLootState();

  // Merge saved multi-device states with live actor tech items so each device retains its own charges/jam/destroyed state
  const savedDevices = Array.isArray(saved?.mythicTech?.techDevices) ? saved.mythicTech.techDevices : [];
  const savedDeviceMap = new Map(savedDevices.map((d) => [d.id, d]));
  const mergedDevices: TechDeviceState[] = actorDevices.map((live) => {
    const prev = savedDeviceMap.get(live.id);
    if (!prev) return live;
    return {
      ...live,
      chargesRemaining: Math.min(live.capacity, Math.max(0, toFiniteInt(prev.chargesRemaining, live.chargesRemaining))),
      chargeCost: Math.max(1, toFiniteInt(prev.chargeCost, 1)),
      jammed: Boolean(prev.jammed || live.jammed),
      destroyed: Boolean(prev.destroyed || live.destroyed),
    };
  });
  for (const prev of savedDevices) {
    if (!mergedDevices.some((d) => d.id === prev.id) && prev.name) {
      mergedDevices.push(prev);
    }
  }
  const activeDevice =
    mergedDevices.find((d) => d.id === saved?.mythicTech?.selectedTechDeviceId)
    ?? mergedDevices[0]
    ?? null;

  const savedSpecies = normalizeFamiliarSpecies(saved?.companions?.familiarSpecies) ?? "raven";
  const rawBaseForm = saved?.companions?.eidolonBaseForm;
  const eidolonBaseForm: EidolonBaseForm =
    rawBaseForm === "quadruped"
    || rawBaseForm === "serpentine"
    || rawBaseForm === "aquatic"
    || rawBaseForm === "tauric"
      ? rawBaseForm
      : "biped";

  return {
    activeTab: baseActiveTab,
    showAllTabs: Boolean(saved?.showAllTabs),
    companions: {
      hasBoonCompanionOverride:
        typeof saved?.companions?.hasBoonCompanionOverride === "boolean"
          ? saved.companions.hasBoonCompanionOverride
          : null,
      companionInt: Math.max(0, toFiniteInt(saved?.companions?.companionInt ?? 2, 2)),
      linkedCompanionUuid:
        typeof saved?.companions?.linkedCompanionUuid === "string"
        && saved.companions.linkedCompanionUuid.trim().length > 0
          ? saved.companions.linkedCompanionUuid.trim()
          : null,
      familiarSpecies: savedSpecies,
      familiarWithinArmsReach: saved?.companions?.familiarWithinArmsReach ?? true,
      eidolonBaseForm,
      eidolonActive: saved?.companions?.eidolonActive ?? true,
      eidolonActiveSlaSummons: Math.max(0, toFiniteInt(saved?.companions?.eidolonActiveSlaSummons ?? 0, 0)),
      eidolonNaturalAttacks: Math.max(0, toFiniteInt(saved?.companions?.eidolonNaturalAttacks ?? 2, 2)),
      eidolonEvolutionSpent: Math.max(0, toFiniteInt(saved?.companions?.eidolonEvolutionSpent ?? 0, 0)),
      eidolonHasLarge: Boolean(saved?.companions?.eidolonHasLarge),
      eidolonHasHuge: Boolean(saved?.companions?.eidolonHasHuge),
      synthesistFused: Boolean(saved?.companions?.synthesistFused),
      eidolonAbilities: saved?.companions?.eidolonAbilities ?? null,
      eidolonMaxHp: typeof saved?.companions?.eidolonMaxHp === "number"
        ? Math.max(0, toFiniteInt(saved.companions.eidolonMaxHp, 0))
        : null,
      synthesistArmorAttempt: Boolean(saved?.companions?.synthesistArmorAttempt),
      synthesistHealAttempt,
      leadershipModifiers: toFiniteInt(saved?.companions?.leadershipModifiers ?? 0, 0),
      claimedCohortLevel:
        typeof saved?.companions?.claimedCohortLevel === "number"
          ? toFiniteInt(saved.companions.claimedCohortLevel, 0)
          : null,
      phantomEmotionalFocus: savedPhantomFocus,
      phantomManifestation: savedPhantomManifestation,
    },
    occult: {
      kineticistCurrentBurn: Math.max(
        0,
        toFiniteInt(saved?.kineticist?.burn ?? saved?.occult?.kineticistCurrentBurn ?? 0, 0),
      ),
      kineticistGatherMode: savedGather,
      kineticistRawInfusionBurn: Math.max(0, toFiniteInt(saved?.occult?.kineticistRawInfusionBurn ?? 1, 1)),
      kineticistRawMetakinesisBurn: Math.max(0, toFiniteInt(saved?.occult?.kineticistRawMetakinesisBurn ?? 0, 0)),
      kineticistIsComposite: Boolean(saved?.occult?.kineticistIsComposite),
      kineticistBothHandsFree: saved?.occult?.kineticistBothHandsFree ?? true,
      kineticistUsedMoveAction: Boolean(saved?.occult?.kineticistUsedMoveAction),
      kineticistInternalBufferSpent: Math.max(
        0,
        toFiniteInt(saved?.kineticist?.internalBufferSpent ?? saved?.occult?.kineticistInternalBufferSpent ?? 0, 0),
      ),
      psychicDisciplineAbility:
        saved?.occult?.psychicDisciplineAbility === "wis" ? "wis" : "cha",
      psychicPriorPhrenicSpent: Math.max(
        0,
        toFiniteInt(saved?.psychic?.phrenicPriorSpent ?? saved?.occult?.psychicPriorPhrenicSpent ?? 0, 0),
      ),
      psychicSpellLevel: Math.max(0, toFiniteInt(saved?.occult?.psychicSpellLevel ?? 1, 1)),
      psychicCentered: Boolean(saved?.psychic?.centered ?? saved?.occult?.psychicCentered),
      psychicCastDefensively: saved?.occult?.psychicCastDefensively ?? true,
      psychicHasLogicalSpell: Boolean(saved?.psychic?.logicalSpell ?? saved?.occult?.psychicHasLogicalSpell),
      psychicHasIntuitiveSpell: Boolean(saved?.psychic?.intuitiveSpell ?? saved?.occult?.psychicHasIntuitiveSpell),
      psychicSelectedAmplification: savedAmplification,
      occultistBonusFocus: Math.max(0, toFiniteInt(saved?.occult?.occultistBonusFocus ?? 0, 0)),
      occultistAllocations,
      mesmeristTargetStaredAt: saved?.occult?.mesmeristTargetStaredAt ?? true,
      mesmeristTriggerSource:
        saved?.occult?.mesmeristTriggerSource === "ally" ? "ally" : "mesmerist",
      mesmeristAlreadyTriggeredThisRound: Boolean(saved?.occult?.mesmeristAlreadyTriggeredThisRound),
      mediumSpirit: savedSpirit,
      mediumCurrentInfluence: savedMediumInfluence,
      mediumSpiritSurgesUsed: Math.max(
        0,
        toFiniteInt(saved?.medium?.spiritSurgesUsed ?? saved?.occult?.mediumSpiritSurgesUsed ?? 0, 0),
      ),
      mediumAfterTabooBanishment: Boolean(saved?.occult?.mediumAfterTabooBanishment),
    },
    mythicTech: {
      mythicPath: savedPath,
      mythicTier: savedTier,
      mythicPowerSpent: Math.max(0, toFiniteInt(saved?.mythicTech?.mythicPowerSpent ?? 0, 0)),
      lastSurgeRoll: saved?.mythicTech?.lastSurgeRoll ?? null,
      techDevices: mergedDevices,
      selectedTechDeviceId: activeDevice?.id ?? null,
      techItemName: activeDevice?.name ?? saved?.mythicTech?.techItemName ?? "",
      techCapacity: activeDevice?.capacity ?? Math.max(0, toFiniteInt(saved?.mythicTech?.techCapacity ?? 0, 0)),
      techChargesRemaining: activeDevice?.chargesRemaining ?? Math.max(0, toFiniteInt(saved?.mythicTech?.techChargesRemaining ?? 0, 0)),
      techChargeCost: activeDevice?.chargeCost ?? Math.max(1, toFiniteInt(saved?.mythicTech?.techChargeCost ?? 1, 1)),
      techIsTimeworn: activeDevice?.isTimeworn ?? Boolean(saved?.mythicTech?.techIsTimeworn),
      techJammed: activeDevice?.jammed ?? Boolean(saved?.mythicTech?.techJammed),
      techDestroyed: activeDevice?.destroyed ?? Boolean(saved?.mythicTech?.techDestroyed),
      lastTechUsage: saved?.mythicTech?.lastTechUsage ?? null,
      cybertechImplants: savedImplants,
    },
    loot: savedLoot,
    lastError: null,
    lastNotice: null,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  State Reducer (`dispatchSubsystemsHubAction`)                             */
/* -------------------------------------------------------------------------- */

function fail(state: SubsystemsHubState, error: string): SubsystemsHubDispatchResult {
  return {
    ok: false,
    state: {
      ...state,
      lastError: error,
      lastNotice: null,
      original_book_verified: false,
    },
    error,
    original_book_verified: false,
  };
}

function succeed(
  state: SubsystemsHubState,
  notice: string | null = null,
  result?: unknown,
): SubsystemsHubDispatchResult {
  return {
    ok: true,
    state: {
      ...state,
      lastError: null,
      lastNotice: notice,
      original_book_verified: false,
    },
    error: null,
    ...(result !== undefined ? { result } : {}),
    original_book_verified: false,
  };
}

function resolveEffectiveLevels(actor: SubsystemsHubActorSnapshot) {
  const kineticistLevel = findClassLevel(actor, /\bkineticist\b/i);
  const psychicLevel = findClassLevel(actor, /\bpsychic\b/i);
  const occultistLevel = findClassLevel(actor, /\boccultist\b/i);
  const mesmeristLevel = findClassLevel(actor, /\bmesmerist\b/i);
  const mediumLevel = findClassLevel(actor, /\bmedium\b/i);
  return { kineticistLevel, psychicLevel, occultistLevel, mesmeristLevel, mediumLevel };
}

/**
 * Pure deterministic reducer for every Subsystems Hub action.
 * Enforces RAW conservation rules, KO/takeover guards, and GM-only Loot gating.
 */
export function dispatchSubsystemsHubAction(
  state: SubsystemsHubState,
  action: SubsystemsHubAction,
  actor: SubsystemsHubActorSnapshot,
  options: SubsystemsHubOptions = {},
): SubsystemsHubDispatchResult {
  const viewerIsGm = options.viewerIsGm === true;
  const levels = resolveEffectiveLevels(actor);

  switch (action.type) {
    case "switchSubsystemTab": {
      if (!isSubsystemTabId(action.tab)) {
        return fail(state, `unknown_subsystem_tab:${String(action.tab)}`);
      }
      if (action.tab === "loot" && !viewerIsGm) {
        return fail(state, "gm_only_loot_roller_denied");
      }
      return succeed({ ...state, activeTab: action.tab });
    }

    case "toggleShowAllTabs": {
      const next =
        typeof action.showAllTabs === "boolean" ? action.showAllTabs : !state.showAllTabs;
      return succeed(
        { ...state, showAllTabs: next },
        next ? "Showing all subsystem tabs." : "Showing recommended subsystem tabs only.",
      );
    }

    case "updateCompanionConfig": {
      const hasBoonFeat = hasFeatMatching(actor, /\bboon\s+companion\b/i);
      if (action.hasBoonCompanionOverride === true && !hasBoonFeat) {
        return fail(state, "boon_companion_requires_feat");
      }
      const nextInt =
        action.companionInt !== undefined
          ? Math.max(0, toFiniteInt(action.companionInt, state.companions.companionInt))
          : state.companions.companionInt;
      const nextUuid =
        action.linkedCompanionUuid !== undefined
          ? (typeof action.linkedCompanionUuid === "string"
            && action.linkedCompanionUuid.trim().length > 0
              ? action.linkedCompanionUuid.trim()
              : null)
          : state.companions.linkedCompanionUuid;
      const nextBoon =
        action.hasBoonCompanionOverride !== undefined
          ? (hasBoonFeat ? action.hasBoonCompanionOverride : false)
          : state.companions.hasBoonCompanionOverride;
      const nextSpecies =
        action.familiarSpecies !== undefined
          ? (normalizeFamiliarSpecies(action.familiarSpecies) ?? state.companions.familiarSpecies)
          : state.companions.familiarSpecies;
      const nextReach =
        action.familiarWithinArmsReach !== undefined
          ? Boolean(action.familiarWithinArmsReach)
          : state.companions.familiarWithinArmsReach;
      const nextBaseForm = action.eidolonBaseForm ?? state.companions.eidolonBaseForm;
      const nextEidolonActive =
        action.eidolonActive !== undefined
          ? Boolean(action.eidolonActive)
          : state.companions.eidolonActive;
      const nextSlaCount =
        action.eidolonActiveSlaSummons !== undefined
          ? Math.max(0, toFiniteInt(action.eidolonActiveSlaSummons, state.companions.eidolonActiveSlaSummons))
          : state.companions.eidolonActiveSlaSummons;
      const nextNatAtk =
        action.eidolonNaturalAttacks !== undefined
          ? Math.max(0, toFiniteInt(action.eidolonNaturalAttacks, state.companions.eidolonNaturalAttacks))
          : state.companions.eidolonNaturalAttacks;
      const nextEvoSpent =
        action.eidolonEvolutionSpent !== undefined
          ? Math.max(0, toFiniteInt(action.eidolonEvolutionSpent, state.companions.eidolonEvolutionSpent))
          : state.companions.eidolonEvolutionSpent;
      const nextLarge =
        action.eidolonHasLarge !== undefined
          ? Boolean(action.eidolonHasLarge)
          : state.companions.eidolonHasLarge;
      const nextHuge =
        action.eidolonHasHuge !== undefined
          ? Boolean(action.eidolonHasHuge)
          : state.companions.eidolonHasHuge;
      const nextMods =
        action.leadershipModifiers !== undefined
          ? toFiniteInt(action.leadershipModifiers, state.companions.leadershipModifiers)
          : state.companions.leadershipModifiers;
      const nextCohort =
        action.claimedCohortLevel !== undefined
          ? (action.claimedCohortLevel === null ? null : Math.max(0, toFiniteInt(action.claimedCohortLevel, 0)))
          : state.companions.claimedCohortLevel;
      const rawFocus = action.phantomEmotionalFocus !== undefined ? toSnakeToken(action.phantomEmotionalFocus) : "";
      const nextPhantomFocus: PhantomEmotionalFocus =
        rawFocus && (PHANTOM_EMOTIONAL_FOCI as readonly string[]).includes(rawFocus)
          ? rawFocus
          : state.companions.phantomEmotionalFocus;
      const nextPhantomManifest: PhantomManifestationMode =
        action.phantomManifestation === "harbored"
        || action.phantomManifestation === "ectoplasmic"
        || action.phantomManifestation === "incorporeal"
          ? action.phantomManifestation
          : state.companions.phantomManifestation;

      return succeed({
        ...state,
        companions: {
          ...state.companions,
          hasBoonCompanionOverride: nextBoon,
          companionInt: nextInt,
          linkedCompanionUuid: nextUuid,
          familiarSpecies: nextSpecies,
          familiarWithinArmsReach: nextReach,
          eidolonBaseForm: nextBaseForm,
          eidolonActive: nextEidolonActive,
          eidolonActiveSlaSummons: nextSlaCount,
          eidolonNaturalAttacks: nextNatAtk,
          eidolonEvolutionSpent: nextEvoSpent,
          eidolonHasLarge: nextLarge,
          eidolonHasHuge: nextHuge,
          leadershipModifiers: nextMods,
          claimedCohortLevel: nextCohort,
          phantomEmotionalFocus: nextPhantomFocus,
          phantomManifestation: nextPhantomManifest,
        },
      });
    }

    case "toggleSynthesistFused": {
      const summonerInfo = resolveSummonerInfo(actor);
      const effLvl = summonerInfo.summonerLevel > 0
        ? (summonerInfo.isMasterSummoner ? Math.max(1, Math.floor(summonerInfo.summonerLevel / 2)) : summonerInfo.summonerLevel)
        : Math.max(1, actor.totalCharacterLevel);
      const derivedEidolon = deriveEidolonBaseStats(
        effLvl,
        state.companions.eidolonBaseForm,
        state.companions.eidolonHasLarge,
        state.companions.eidolonHasHuge,
      );
      const nextFused =
        typeof action.fused === "boolean" ? action.fused : !state.companions.synthesistFused;
      const nextArmorAttempt =
        action.wearsPhysicalArmorAttempt !== undefined
          ? Boolean(action.wearsPhysicalArmorAttempt)
          : state.companions.synthesistArmorAttempt;
      const nextHeal =
        action.healAttempt !== undefined
          ? action.healAttempt
          : state.companions.synthesistHealAttempt;
      const nextEidolonHp =
        action.eidolonMaxHp !== undefined
          ? Math.max(0, toFiniteInt(action.eidolonMaxHp, derivedEidolon.averageMaxHp))
          : state.companions.eidolonMaxHp;
      const baseAbilities = state.companions.eidolonAbilities ?? derivedEidolon.abilities;
      const nextEidolonAbilities = action.eidolonAbilities
        ? { ...baseAbilities, ...action.eidolonAbilities }
        : state.companions.eidolonAbilities;

      const resolvedAbilities = nextEidolonAbilities ?? derivedEidolon.abilities;
      const resolvedMaxHp = nextEidolonHp ?? derivedEidolon.averageMaxHp;

      const nextState: SubsystemsHubState = {
        ...state,
        companions: {
          ...state.companions,
          synthesistFused: nextFused,
          synthesistArmorAttempt: nextArmorAttempt,
          synthesistHealAttempt: nextHeal,
          eidolonMaxHp: nextEidolonHp,
          eidolonAbilities: nextEidolonAbilities,
        },
      };

      const synthResult = nextFused
        ? evaluateSynthesistFusedState({
            summonerAbilities: actor.abilities,
            eidolonAbilities: resolvedAbilities,
            summonerMaxHp: actor.maxHp,
            eidolonMaxHp: resolvedMaxHp,
            summonerBab: actor.bab,
            eidolonBab: derivedEidolon.baseAttackBonus,
            summonerBaseSaves: actor.baseSaves ?? actor.saves,
            wearsPhysicalArmorWhileFused: nextArmorAttempt || Boolean(actor.wearsPhysicalArmor),
            claimedArmorAcBonus: actor.armorAcBonus ?? 0,
            healingAttemptKind: nextHeal,
          })
        : null;

      return succeed(
        nextState,
        nextFused ? "Synthesist fused state active (Eidolon physical/BAB, temp HP pool & single action pool)." : "Synthesist unfused.",
        synthResult,
      );
    }

    case "kineticistAcceptBurn": {
      const gatherModeRaw = action.gatherMode ?? state.occult.kineticistGatherMode;
      const gatherMode = normalizeGatherPowerMode(gatherModeRaw);
      if (gatherMode === null) {
        return fail(state, `unknown_gather_power_mode:${String(gatherModeRaw)}`);
      }
      const rawInfusionBurn = Math.max(
        0,
        toFiniteInt(action.rawInfusionBurn ?? state.occult.kineticistRawInfusionBurn, 0),
      );
      const rawMetakinesisBurn = Math.max(
        0,
        toFiniteInt(action.rawMetakinesisBurn ?? state.occult.kineticistRawMetakinesisBurn, 0),
      );
      const isComposite = action.isComposite ?? state.occult.kineticistIsComposite;
      const bothHandsFree = action.bothHandsFree ?? state.occult.kineticistBothHandsFree;
      const usedMoveAction = action.usedMoveAction ?? state.occult.kineticistUsedMoveAction;
      const internalBufferSpent = toFiniteInt(
        action.internalBufferSpent ?? state.occult.kineticistInternalBufferSpent,
        0,
      );

      const blast = evaluateKineticistBlast({
        kineticistLevel: levels.kineticistLevel,
        characterLevel: actor.totalCharacterLevel,
        conMod: abilityMod(actor.abilities.con),
        currentHp: actor.currentHp,
        currentBurn: state.occult.kineticistCurrentBurn,
        rawInfusionBurn,
        rawMetakinesisBurn,
        isComposite,
        gatherMode,
        bothHandsFree,
        usedMoveActionThisTurn: usedMoveAction,
        internalBufferSpent,
        immuneNonlethal: Boolean(actor.immuneNonlethal),
      });

      const applyBurn = action.apply !== false;
      if (!applyBurn) {
        return succeed(
          {
            ...state,
            occult: {
              ...state.occult,
              kineticistGatherMode: gatherMode,
              kineticistRawInfusionBurn: rawInfusionBurn,
              kineticistRawMetakinesisBurn: rawMetakinesisBurn,
              kineticistIsComposite: isComposite,
              kineticistBothHandsFree: bothHandsFree,
              kineticistUsedMoveAction: usedMoveAction,
              kineticistInternalBufferSpent: internalBufferSpent,
            },
          },
          `Gather Power set to ${gatherMode}.`,
          blast,
        );
      }

      if (!blast.canUseBlast) {
        return fail(state, blast.blockedReason ?? "kineticist_blast_blocked");
      }

      const nextBurn = blast.totalBurnAfter;
      const notice = blast.isStaggered
        ? `Burn accepted (${nextBurn}): STAGGERED (nonlethal ${blast.nonlethalDamage} = HP ${actor.currentHp}).`
        : `Burn updated to ${nextBurn} (net +${blast.netBurn}, nonlethal ${blast.nonlethalDamage}).`;

      return succeed(
        {
          ...state,
          occult: {
            ...state.occult,
            kineticistCurrentBurn: nextBurn,
            kineticistGatherMode: gatherMode,
            kineticistRawInfusionBurn: rawInfusionBurn,
            kineticistRawMetakinesisBurn: rawMetakinesisBurn,
            kineticistIsComposite: isComposite,
            kineticistBothHandsFree: bothHandsFree,
            kineticistUsedMoveAction: usedMoveAction,
            kineticistInternalBufferSpent: internalBufferSpent,
          },
        },
        notice,
        blast,
      );
    }

    case "kineticistResetBurn": {
      return succeed(
        {
          ...state,
          occult: {
            ...state.occult,
            kineticistCurrentBurn: 0,
            kineticistInternalBufferSpent: 0,
          },
        },
        "Kineticist burn cleared (full rest).",
      );
    }

    case "psychicSpendPhrenic": {
      const ampSpec = action.amplification !== undefined
        ? normalizePhrenicAmplification(action.amplification)
        : normalizePhrenicAmplification(state.occult.psychicSelectedAmplification);
      if (action.amplification !== undefined && !ampSpec) {
        return fail(state, `unknown_phrenic_amplification:${String(action.amplification)}`);
      }
      const nextAmplification = ampSpec?.id ?? state.occult.psychicSelectedAmplification;
      const points = action.apply === false ? 0 : toFiniteInt(action.points ?? 1, 1);
      const disciplineAbility =
        action.disciplineAbility ?? state.occult.psychicDisciplineAbility;
      const spellLevel = Math.max(
        0,
        toFiniteInt(action.spellLevel ?? state.occult.psychicSpellLevel, 1),
      );
      const centered = action.centered ?? state.occult.psychicCentered;
      const castDefensively = action.castDefensively ?? state.occult.psychicCastDefensively;
      const hasLogicalSpell = action.hasLogicalSpell ?? state.occult.psychicHasLogicalSpell;
      const hasIntuitiveSpell = action.hasIntuitiveSpell ?? state.occult.psychicHasIntuitiveSpell;
      const effPsychicLevel = levels.psychicLevel;
      const intMod = abilityMod(actor.abilities.int);
      const wisMod = abilityMod(actor.abilities.wis);
      const chaMod = abilityMod(actor.abilities.cha);

      if (action.apply === false) {
        return succeed(
          {
            ...state,
            occult: {
              ...state.occult,
              psychicDisciplineAbility: disciplineAbility,
              psychicSpellLevel: spellLevel,
              psychicCentered: centered,
              psychicCastDefensively: castDefensively,
              psychicHasLogicalSpell: hasLogicalSpell,
              psychicHasIntuitiveSpell: hasIntuitiveSpell,
              psychicSelectedAmplification: nextAmplification,
            },
          },
          ampSpec ? `Selected Phrenic Amplification: ${ampSpec.name}.` : "Psychic options updated.",
        );
      }

      const castResult = evaluatePsychicCast({
        psychicLevel: effPsychicLevel,
        spellLevel,
        casterLevel: effPsychicLevel,
        castingStatMod: intMod,
        centered,
        castDefensively,
        hasLogicalSpell,
        hasIntuitiveSpell,
        activeConditions: actor.activeConditions ?? [],
        disciplineAbility,
        wisMod,
        chaMod,
        priorPhrenicSpent: state.occult.psychicPriorPhrenicSpent,
        phrenicPointsToSpend: points,
        ...(points > 0 && action.amplification !== undefined && ampSpec
          ? { phrenicAmplifications: [{ id: ampSpec.id, points }] }
          : {}),
      });

      if (!castResult.canCast) {
        return fail(state, castResult.blockedReason ?? "psychic_cast_blocked");
      }

      const nextSpent = state.occult.psychicPriorPhrenicSpent + points;
      return succeed(
        {
          ...state,
          occult: {
            ...state.occult,
            psychicDisciplineAbility: disciplineAbility,
            psychicPriorPhrenicSpent: nextSpent,
            psychicSpellLevel: spellLevel,
            psychicCentered: centered,
            psychicCastDefensively: castDefensively,
            psychicHasLogicalSpell: hasLogicalSpell,
            psychicHasIntuitiveSpell: hasIntuitiveSpell,
            psychicSelectedAmplification: nextAmplification,
          },
        },
        points > 0
          ? `Spent ${points} Phrenic Pool point(s)${ampSpec ? ` (${ampSpec.name})` : ""}; ${castResult.phrenicRemainingAfter ?? 0} remaining.`
          : `Psychic cast options updated (Thought DC +${castResult.thoughtDcPenalty}).`,
        castResult,
      );
    }

    case "psychicRestPhrenic": {
      return succeed(
        {
          ...state,
          occult: {
            ...state.occult,
            psychicPriorPhrenicSpent: 0,
          },
        },
        "Phrenic Pool restored.",
      );
    }

    case "occultistAdjustFocus": {
      const school = normalizeImplementSchool(action.school);
      if (!school) {
        return fail(state, `unknown_implement_school:${String(action.school)}`);
      }
      const current = state.occult.occultistAllocations[school] ?? 0;
      const nextPoints =
        action.points !== undefined
          ? toFiniteInt(action.points, current)
          : current + toFiniteInt(action.delta ?? 0, 0);
      const nextBonus =
        action.bonusFocus !== undefined
          ? Math.max(0, toFiniteInt(action.bonusFocus, state.occult.occultistBonusFocus))
          : state.occult.occultistBonusFocus;

      const candidateMap: Record<OccultistImplementSchool, number> = {
        ...state.occult.occultistAllocations,
        [school]: nextPoints,
      };
      const allocResult = allocateOccultistFocus({
        occultistLevel: levels.occultistLevel,
        intMod: abilityMod(actor.abilities.int),
        bonusFocus: nextBonus,
        allocations: OCCULTIST_IMPLEMENT_SCHOOLS.map((s) => ({
          school: s,
          points: candidateMap[s],
        })),
      });

      if (!allocResult.legal) {
        return fail(state, allocResult.violations[0] ?? "invalid_occultist_focus");
      }

      return succeed(
        {
          ...state,
          occult: {
            ...state.occult,
            occultistBonusFocus: nextBonus,
            occultistAllocations: candidateMap,
          },
        },
        `${SCHOOL_LABELS[school]} focus set to ${nextPoints} (${allocResult.remainingGenericFocus} generic remaining).`,
        allocResult,
      );
    }

    case "mesmeristTriggerStare": {
      if (action.resetRound) {
        return succeed(
          {
            ...state,
            occult: {
              ...state.occult,
              mesmeristAlreadyTriggeredThisRound: false,
            },
          },
          "Painful Stare ready for new round.",
        );
      }

      const targetStaredAt = action.targetStaredAt ?? state.occult.mesmeristTargetStaredAt;
      const triggerSource = action.triggerSource ?? state.occult.mesmeristTriggerSource;
      if (action.apply === false) {
        return succeed(
          {
            ...state,
            occult: {
              ...state.occult,
              mesmeristTargetStaredAt: targetStaredAt,
              mesmeristTriggerSource: triggerSource,
            },
          },
          `Painful Stare trigger source set to ${triggerSource}.`,
        );
      }
      const stareResult = evaluateMesmeristStare({
        mesmeristLevel: levels.mesmeristLevel,
        targetStaredAt,
        triggerSource,
        alreadyTriggeredThisRound: state.occult.mesmeristAlreadyTriggeredThisRound,
      });

      if (!stareResult.painfulStareAllowed) {
        return fail(state, stareResult.blockedReason ?? "painful_stare_blocked");
      }

      return succeed(
        {
          ...state,
          occult: {
            ...state.occult,
            mesmeristTargetStaredAt: targetStaredAt,
            mesmeristTriggerSource: triggerSource,
            mesmeristAlreadyTriggeredThisRound: true,
          },
        },
        `Painful Stare triggered (+${stareResult.flatBonusDamage}${stareResult.bonusDamageDiceCount > 0 ? ` + ${stareResult.bonusDamageDiceCount}d6` : ""}).`,
        stareResult,
      );
    }

    case "mediumSpiritSurge": {
      const spiritRaw = action.spirit ?? state.occult.mediumSpirit;
      const spirit = normalizeMediumSpirit(spiritRaw);
      if (!spirit) {
        return fail(state, `unknown_medium_spirit:${String(spiritRaw)}`);
      }
      if (levels.mediumLevel < 1) {
        return fail(state, "invalid_medium_level:0");
      }
      if (state.occult.mediumCurrentInfluence >= 5) {
        return fail(state, "medium_npc_takeover_locked");
      }
      const afterTabooBanishment = Boolean(state.occult.mediumAfterTabooBanishment);
      const mediumResult = evaluateMediumSpirit({
        mediumLevel: levels.mediumLevel,
        spirit,
        currentInfluence: state.occult.mediumCurrentInfluence,
        influenceDelta: 1,
        isChanneled: state.occult.mediumCurrentInfluence > 0,
        afterTabooBanishment,
      });
      if (!mediumResult.legal) {
        return fail(state, mediumResult.violations[0] ?? "medium_spirit_surge_invalid");
      }
      const surgeDie = mediumSpiritSurgeDie(levels.mediumLevel);
      const nextSurges = state.occult.mediumSpiritSurgesUsed + 1;
      const notice = mediumResult.npcTakeoverLocked
        ? `Spirit Surge (${surgeDie}) pushed ${SPIRIT_LABELS[spirit]} to 5/5: NPC TAKEOVER LOCK.`
        : `Spirit Surge (+${surgeDie}) triggered (${SPIRIT_LABELS[spirit]} influence ${mediumResult.influenceAfter}/5).`;
      return succeed(
        {
          ...state,
          occult: {
            ...state.occult,
            mediumSpirit: spirit,
            mediumCurrentInfluence: mediumResult.influenceAfter,
            mediumSpiritSurgesUsed: nextSurges,
            mediumAfterTabooBanishment: afterTabooBanishment,
          },
        },
        notice,
        { ...mediumResult, surgeDie, spiritSurgesUsed: nextSurges },
      );
    }

    case "mediumAdjustInfluence": {
      const spiritRaw = action.spirit ?? state.occult.mediumSpirit;
      const spirit = normalizeMediumSpirit(spiritRaw);
      if (!spirit) {
        return fail(state, `unknown_medium_spirit:${String(spiritRaw)}`);
      }
      const afterTabooBanishment =
        action.afterTabooBanishment ?? Boolean(state.occult.mediumAfterTabooBanishment);
      if (action.apply === false) {
        return succeed(
          {
            ...state,
            occult: {
              ...state.occult,
              mediumSpirit: spirit,
              mediumAfterTabooBanishment: afterTabooBanishment,
            },
          },
          `Medium spirit set to ${SPIRIT_LABELS[spirit]}.`,
        );
      }
      if (action.reset) {
        return succeed(
          {
            ...state,
            occult: {
              ...state.occult,
              mediumSpirit: spirit,
              mediumCurrentInfluence: 0,
              mediumSpiritSurgesUsed: 0,
              mediumAfterTabooBanishment: afterTabooBanishment,
            },
          },
          `Medium spirit influence reset (${SPIRIT_LABELS[spirit]}: 0/5).`,
        );
      }

      if (action.spiritSurge) {
        return dispatchSubsystemsHubAction(
          state,
          { type: "mediumSpiritSurge", spirit },
          actor,
          options,
        );
      }

      const delta = action.influence !== undefined
        ? toFiniteInt(action.influence, state.occult.mediumCurrentInfluence) - state.occult.mediumCurrentInfluence
        : toFiniteInt(action.delta ?? 1, 1);
      const allowZero = delta < 0 || action.influence === 0 || state.occult.mediumCurrentInfluence === 0;
      const mediumResult = evaluateMediumSpirit({
        mediumLevel: levels.mediumLevel,
        spirit,
        currentInfluence: state.occult.mediumCurrentInfluence,
        influenceDelta: delta,
        isChanneled: !allowZero,
        afterTabooBanishment,
      });

      if (!mediumResult.legal) {
        return fail(state, mediumResult.violations[0] ?? "medium_influence_invalid");
      }

      const notice = mediumResult.npcTakeoverLocked
        ? `Spirit Influence reached 5/5: NPC TAKEOVER LOCK (${SPIRIT_LABELS[spirit]} controls body).`
        : mediumResult.spiritPenaltyActive
          ? `Spirit Influence ${mediumResult.influenceAfter}/5 (${mediumResult.spiritPenalty} spirit penalty active).`
          : `Spirit Influence ${mediumResult.influenceAfter}/5 (${SPIRIT_LABELS[spirit]}).`;

      return succeed(
        {
          ...state,
          occult: {
            ...state.occult,
            mediumSpirit: spirit,
            mediumCurrentInfluence: mediumResult.influenceAfter,
            mediumAfterTabooBanishment: afterTabooBanishment,
          },
        },
        notice,
        mediumResult,
      );
    }

    case "mythicConfigure": {
      const nextPath =
        action.path === null
          ? null
          : action.path !== undefined
            ? normalizeMythicPath(action.path)
            : state.mythicTech.mythicPath;
      if (action.path !== undefined && action.path !== null && nextPath === null) {
        return fail(state, `unknown_mythic_path:${String(action.path)}`);
      }
      const nextTier =
        action.tier !== undefined
          ? toFiniteInt(action.tier, state.mythicTech.mythicTier)
          : state.mythicTech.mythicTier;
      if (nextTier < 0 || nextTier > 10) {
        return fail(state, `invalid_mythic_tier:${nextTier}`);
      }
      if (nextPath && nextTier >= 1) {
        const profile = computeMythicProfile({ path: nextPath, tier: nextTier });
        if (!profile.ok) return fail(state, profile.reason);
        const clampedSpent = Math.min(state.mythicTech.mythicPowerSpent, profile.mythicPowerMax);
        return succeed(
          {
            ...state,
            mythicTech: {
              ...state.mythicTech,
              mythicPath: nextPath,
              mythicTier: nextTier,
              mythicPowerSpent: clampedSpent,
            },
          },
          `Configured ${profile.pathName} Tier ${profile.tier} (max power ${profile.mythicPowerMax}).`,
          profile,
        );
      }
      return succeed({
        ...state,
        mythicTech: {
          ...state.mythicTech,
          mythicPath: nextPath,
          mythicTier: nextTier,
          mythicPowerSpent: 0,
        },
      });
    }

    case "mythicSpendPower": {
      const path = state.mythicTech.mythicPath;
      const tier = state.mythicTech.mythicTier;
      if (!path || tier < 1) {
        return fail(state, "mythic_profile_not_configured");
      }
      const profile = computeMythicProfile({ path, tier });
      if (!profile.ok) return fail(state, profile.reason);

      const currentPool = Math.max(0, profile.mythicPowerMax - state.mythicTech.mythicPowerSpent);
      const cost = toFiniteInt(action.cost ?? 1, 1);
      const spendResult = spendMythicPower(currentPool, cost);
      if (!spendResult.ok) return fail(state, spendResult.reason);

      return succeed(
        {
          ...state,
          mythicTech: {
            ...state.mythicTech,
            mythicPowerSpent: profile.mythicPowerMax - spendResult.remaining,
          },
        },
        `Spent ${spendResult.spent} Mythic Power (${spendResult.remaining}/${profile.mythicPowerMax} remaining).`,
        spendResult,
      );
    }

    case "mythicAmazingInitiative": {
      const path = state.mythicTech.mythicPath;
      const tier = state.mythicTech.mythicTier;
      if (!path || tier < 1) {
        return fail(state, "mythic_profile_not_configured");
      }
      const profile = computeMythicProfile({ path, tier });
      if (!profile.ok) return fail(state, profile.reason);

      const currentPool = Math.max(0, profile.mythicPowerMax - state.mythicTech.mythicPowerSpent);
      const ai = evaluateAmazingInitiative({
        mythicTier: tier,
        mythicPowerRemaining: currentPool,
        spendForExtraStandardAction: true,
        intendedActionIsSpell: Boolean(action.intendedActionIsSpell),
      });
      if (!ai.extraStandardActionGranted) {
        return fail(state, ai.blockedReason ?? "amazing_initiative_blocked");
      }

      return succeed(
        {
          ...state,
          mythicTech: {
            ...state.mythicTech,
            mythicPowerSpent: profile.mythicPowerMax - ai.mythicPowerRemainingAfter,
          },
        },
        `Amazing Initiative: extra standard action (no spellcasting; ${ai.mythicPowerRemainingAfter}/${profile.mythicPowerMax} power left).`,
        ai,
      );
    }

    case "mythicRollSurge": {
      const path = state.mythicTech.mythicPath;
      const tier = state.mythicTech.mythicTier;
      if (!path || tier < 1) {
        return fail(state, "mythic_profile_not_configured");
      }
      const profile = computeMythicProfile({ path, tier });
      if (!profile.ok) return fail(state, profile.reason);

      const currentPool = Math.max(0, profile.mythicPowerMax - state.mythicTech.mythicPowerSpent);
      const spendResult = spendMythicPower(currentPool, 1);
      if (!spendResult.ok) return fail(state, spendResult.reason);

      const rolledValue =
        action.rolledValue !== undefined
          ? toFiniteInt(action.rolledValue, 0)
          : (() => {
              const u = Math.max(0, Math.min(0.999999999999, (action.rng ?? Math.random)()));
              return Math.floor(u * profile.surgeDieSides) + 1;
            })();
      const surge = evaluateMythicSurge(tier, rolledValue);
      if (!surge.ok) return fail(state, surge.reason);

      return succeed(
        {
          ...state,
          mythicTech: {
            ...state.mythicTech,
            mythicPowerSpent: profile.mythicPowerMax - spendResult.remaining,
            lastSurgeRoll: {
              tier: surge.tier,
              die: surge.surgeDie,
              rolledValue: surge.rolledValue,
            },
          },
        },
        `Mythic Surge (${surge.surgeDie}): +${surge.bonus} (${spendResult.remaining} power left).`,
        surge,
      );
    }

    case "mythicRestPool": {
      return succeed(
        {
          ...state,
          mythicTech: {
            ...state.mythicTech,
            mythicPowerSpent: 0,
            lastSurgeRoll: null,
          },
        },
        "Mythic Power restored.",
      );
    }

    case "techUseCharge": {
      const targetDeviceId = action.deviceId ?? state.mythicTech.selectedTechDeviceId ?? state.mythicTech.techDevices[0]?.id ?? null;
      const existingDevice = targetDeviceId
        ? state.mythicTech.techDevices.find((d) => d.id === targetDeviceId) ?? null
        : null;

      if (action.selectOnly && existingDevice) {
        return succeed(
          {
            ...state,
            mythicTech: {
              ...state.mythicTech,
              selectedTechDeviceId: existingDevice.id,
              techItemName: existingDevice.name,
              techCapacity: existingDevice.capacity,
              techChargesRemaining: existingDevice.chargesRemaining,
              techChargeCost: existingDevice.chargeCost,
              techIsTimeworn: existingDevice.isTimeworn,
              techJammed: existingDevice.jammed,
              techDestroyed: existingDevice.destroyed,
            },
          },
          `Selected device: ${existingDevice.name}.`,
          existingDevice,
        );
      }

      const itemName = action.itemName ?? existingDevice?.name ?? state.mythicTech.techItemName;
      const capacity =
        action.capacity !== undefined
          ? toFiniteInt(action.capacity, existingDevice?.capacity ?? state.mythicTech.techCapacity)
          : (existingDevice?.capacity ?? state.mythicTech.techCapacity);
      const isTimeworn =
        action.isTimeworn !== undefined
          ? Boolean(action.isTimeworn)
          : (existingDevice?.isTimeworn ?? state.mythicTech.techIsTimeworn);
      const currentJammed = existingDevice ? existingDevice.jammed : state.mythicTech.techJammed;
      const currentDestroyed = existingDevice ? existingDevice.destroyed : state.mythicTech.techDestroyed;

      const updateDeviceList = (updated: TechDeviceState | null): readonly TechDeviceState[] => {
        if (!updated) return state.mythicTech.techDevices;
        const idx = state.mythicTech.techDevices.findIndex((d) => d.id === updated.id);
        if (idx >= 0) {
          return state.mythicTech.techDevices.map((d, i) => (i === idx ? updated : d));
        }
        return [...state.mythicTech.techDevices, updated];
      };

      if (action.clearJam) {
        if (currentDestroyed) {
          return fail(state, "timeworn_device_destroyed_cannot_clear");
        }
        const clearedDevice = existingDevice ? { ...existingDevice, jammed: false } : null;
        return succeed(
          {
            ...state,
            mythicTech: {
              ...state.mythicTech,
              techDevices: updateDeviceList(clearedDevice),
              techJammed: false,
            },
          },
          `Cleared jam on ${itemName || "device"}.`,
        );
      }

      if (action.resetCharges) {
        if (isTimeworn) {
          return fail(state, "timeworn_item_cannot_recharge");
        }
        if (capacity < 0) {
          return fail(state, `invalid_tech_capacity:${capacity}`);
        }
        const rechargedDevice = existingDevice
          ? { ...existingDevice, capacity, chargesRemaining: capacity, isTimeworn: false, jammed: false }
          : null;
        return succeed(
          {
            ...state,
            mythicTech: {
              ...state.mythicTech,
              techDevices: updateDeviceList(rechargedDevice),
              selectedTechDeviceId: rechargedDevice?.id ?? state.mythicTech.selectedTechDeviceId,
              techItemName: itemName,
              techCapacity: capacity,
              techChargesRemaining: capacity,
              techIsTimeworn: false,
              techJammed: false,
            },
          },
          `Recharged ${itemName} to ${capacity}/${capacity}.`,
          { deviceId: rechargedDevice?.id ?? targetDeviceId, chargesRemaining: capacity, jammed: false, destroyed: currentDestroyed },
        );
      }

      const chargesRemaining =
        action.chargesRemaining !== undefined
          ? toFiniteInt(action.chargesRemaining, existingDevice?.chargesRemaining ?? state.mythicTech.techChargesRemaining)
          : (existingDevice?.chargesRemaining ?? state.mythicTech.techChargesRemaining);
      const cost =
        action.cost !== undefined
          ? toFiniteInt(action.cost, existingDevice?.chargeCost ?? state.mythicTech.techChargeCost)
          : (existingDevice?.chargeCost ?? state.mythicTech.techChargeCost);

      // Live Timeworn d20 glitch roll (natural 1 triggers 5% glitch + d100 outcome roll)
      const rng = action.rng ?? Math.random;
      const effectiveGlitchRoll = isTimeworn
        ? (action.glitchRoll !== undefined
            ? action.glitchRoll
            : Math.floor(Math.max(0, Math.min(0.999999999999, rng())) * 20) + 1)
        : action.glitchRoll;
      const effectiveOutcomeRoll = isTimeworn && effectiveGlitchRoll === 1
        ? (action.glitchOutcomeRoll !== undefined
            ? action.glitchOutcomeRoll
            : Math.floor(Math.max(0, Math.min(0.999999999999, rng())) * 100) + 1)
        : action.glitchOutcomeRoll;

      const usage = evaluateTechChargeUsage({
        capacity,
        chargesRemaining,
        cost,
        isTimeworn,
        jammed: currentJammed,
        destroyed: currentDestroyed,
        ...(effectiveGlitchRoll !== undefined ? { glitchRoll: effectiveGlitchRoll } : {}),
        ...(effectiveOutcomeRoll !== undefined ? { glitchOutcomeRoll: effectiveOutcomeRoll } : {}),
      });
      if (!usage.ok) return fail(state, usage.reason);

      const nextJammed = currentJammed || usage.jammed;
      const nextDestroyed = currentDestroyed || usage.destroyed;
      const updatedDevice: TechDeviceState | null = existingDevice
        ? {
            ...existingDevice,
            name: itemName,
            capacity: usage.capacity,
            chargesRemaining: usage.chargesRemaining,
            chargeCost: cost,
            isTimeworn: usage.isTimeworn,
            jammed: nextJammed,
            destroyed: nextDestroyed,
          }
        : null;

      const notice = usage.glitchTriggered
        ? `TIMEWORN GLITCH (${usage.glitchOutcome}): ${usage.chargesRemaining}/${usage.capacity} charges left.`
        : `Used ${usage.totalChargesSpent} charge(s) on ${itemName} (${usage.chargesRemaining}/${usage.capacity} left).`;

      return succeed(
        {
          ...state,
          mythicTech: {
            ...state.mythicTech,
            techDevices: updateDeviceList(updatedDevice),
            selectedTechDeviceId: updatedDevice?.id ?? state.mythicTech.selectedTechDeviceId,
            techItemName: itemName,
            techCapacity: usage.capacity,
            techChargesRemaining: usage.chargesRemaining,
            techChargeCost: cost,
            techIsTimeworn: usage.isTimeworn,
            techJammed: nextJammed,
            techDestroyed: nextDestroyed,
            lastTechUsage: usage,
          },
        },
        notice,
        {
          ...usage,
          deviceId: updatedDevice?.id ?? targetDeviceId,
        },
      );
    }

    case "techUpdateImplants": {
      const load = computeCybertechImplantationLoad(
        actor.abilities.int,
        action.implants,
        actor.abilities.con,
      );
      if (!load.ok) {
        return fail(state, load.reason ?? "cybertech_over_capacity");
      }
      return succeed(
        {
          ...state,
          mythicTech: {
            ...state.mythicTech,
            cybertechImplants: [...action.implants],
          },
        },
        `Cybertech load: ${load.usedImplantationPoints}/${load.maxImplantationPoints} pts.`,
        load,
      );
    }

    case "lootSetFilter": {
      if (!viewerIsGm) {
        return fail(state, "gm_only_loot_roller_denied");
      }
      const normAbp = options.abpConfig ? normalizeAbpConfig(options.abpConfig) : null;
      const abpActive = normAbp !== null && normAbp.mode !== "disabled";
      return succeed({
        ...state,
        loot: {
          ...state.loot,
          searchQuery:
            action.query !== undefined ? String(action.query) : state.loot.searchQuery,
          selectedTableId:
            action.tableId !== undefined
              ? (action.tableId ? String(action.tableId) : null)
              : state.loot.selectedTableId,
          ...(abpActive && action.abpFilterEnabled !== undefined
            ? { abpFilterEnabled: Boolean(action.abpFilterEnabled) }
            : {}),
          page: 1,
        },
      });
    }

    case "lootSetPage": {
      if (!viewerIsGm) {
        return fail(state, "gm_only_loot_roller_denied");
      }
      const currentPage = state.loot.page ?? 1;
      const nextPage = action.page !== undefined
        ? Math.max(1, toFiniteInt(action.page, 1))
        : Math.max(1, currentPage + toFiniteInt(action.delta, 0));
      return succeed({
        ...state,
        loot: {
          ...state.loot,
          page: nextPage,
        },
      });
    }

    case "rollUeLootTable": {
      if (!viewerIsGm) {
        return fail(state, "gm_only_loot_roller_denied");
      }
      const tables = options.ueTables ?? [];
      const tableId = action.tableId ?? state.loot.selectedTableId ?? tables[0]?.id ?? null;
      if (!tableId) {
        return fail(state, "no_ue_table_selected");
      }
      const table =
        tables.find((t) => t.id === tableId || t.uuid === tableId || t.name === tableId)
        ?? options.tableLookup?.(tableId)
        ?? null;
      if (!table) {
        return fail(state, `ue_table_not_found:${tableId}`);
      }

      const lookup =
        options.tableLookup
        ?? ((idOrUuid: string) =>
          tables.find((t) => t.id === idOrUuid || t.uuid === idOrUuid || t.name === idOrUuid)
          ?? null);

      const normAbp = options.abpConfig ? normalizeAbpConfig(options.abpConfig) : null;
      const abpActive = normAbp !== null && normAbp.mode !== "disabled";
      const abpFilterActive =
        abpActive && (action.abpFilter ?? state.loot.abpFilterEnabled ?? true);

      const hasExplicitSeed = action.seed !== undefined;
      const seed = hasExplicitSeed
        ? toFiniteInt(action.seed, 1)
        : createLiveLootSeed(state.loot.lastSeed, action.rng);

      let outcome =
        action.rolledValue !== undefined
          ? rollUltimateEquipmentTable(table, toFiniteInt(action.rolledValue, 1), {
              tableLookup: lookup,
            })
          : rollUltimateEquipmentTableSeeded(table, seed, { tableLookup: lookup });

      if (!outcome.ok) {
        return fail(state, outcome.reason);
      }

      let lastAbpAdjustment: AbpLootOutcomeAdjustment | null = null;

      if (abpFilterActive && normAbp) {
        const filteredOutLabels: string[] = [];
        let rerolledCount = 0;
        let allEntriesFiltered = false;
        const maxRerolls = Math.max(0, Math.min(100, toFiniteInt(action.maxRerolls ?? 25, 25)));

        let currentLabel = formatLootOutcomeLabel(outcome);
        let isPureBigSixDrop = isPureBigSixLootLabel(currentLabel, normAbp);

        if (isPureBigSixDrop && action.rolledValue === undefined && maxRerolls > 0) {
          filteredOutLabels.push(currentLabel);
          let resolvedNonBigSix = false;
          for (let attempt = 1; attempt <= maxRerolls; attempt += 1) {
            const nextSeed = ((seed + attempt * 7919) >>> 0) % 0x7ffffffe + 1;
            const retry = rollUltimateEquipmentTableSeeded(table, nextSeed, {
              tableLookup: lookup,
            });
            if (!retry.ok) break;
            rerolledCount = attempt;
            const retryLabel = formatLootOutcomeLabel(retry);
            if (!isPureBigSixLootLabel(retryLabel, normAbp)) {
              outcome = retry;
              currentLabel = retryLabel;
              isPureBigSixDrop = false;
              resolvedNonBigSix = true;
              break;
            }
            filteredOutLabels.push(retryLabel);
          }
          if (!resolvedNonBigSix) {
            // Deterministic fallback: pick first non-Big-Six table row if any exists
            const tablePartition = filterUeLootTableResultsForAbp(table, normAbp);
            if (tablePartition.kept.length > 0) {
              const fallbackRow = tablePartition.kept[0]!;
              const fallbackRoll = rollUltimateEquipmentTable(table, fallbackRow.range[0], {
                tableLookup: lookup,
              });
              if (fallbackRoll.ok) {
                outcome = fallbackRoll;
                currentLabel = formatLootOutcomeLabel(fallbackRoll);
                isPureBigSixDrop = false;
                rerolledCount += 1;
              }
            } else {
              allEntriesFiltered = true;
            }
          }
        } else if (isPureBigSixDrop) {
          filteredOutLabels.push(currentLabel);
        }

        const pricingInput =
          action.itemPricing
          ?? (!isPureBigSixDrop ? inferLootPricingFromLabel(currentLabel, table.name) : null);
        const pricing = pricingInput
          ? evaluateAbpLootItemPricing(pricingInput, normAbp)
          : null;

        let note: string | null = null;
        if (allEntriesFiltered) {
          note = `Filtered pure Big Six drop (${currentLabel}); no non-Big-Six entries on table.`;
        } else if (isPureBigSixDrop) {
          note = `Pure Big Six item (${currentLabel}) filtered under ABP.`;
        } else if (pricing && pricing.adjustmentKind === "hybrid_discounted") {
          note = `ABP hybrid discount: ${pricing.originalPriceGp.toLocaleString("en-US")} gp -> ${pricing.adjustedPriceGp.toLocaleString("en-US")} gp (-${pricing.discountGp.toLocaleString("en-US")} gp).`;
        } else if (pricing && pricing.adjustmentKind === "special_ability_only_repriced") {
          note = `ABP special-ability-only price: ${pricing.adjustedPriceGp.toLocaleString("en-US")} gp (base +${pricing.strippedEnhancementBonus} stripped).`;
        } else if (rerolledCount > 0) {
          note = `Rerolled ${rerolledCount} pure Big Six result(s) under ABP.`;
        }

        lastAbpAdjustment = Object.freeze({
          filteredPureBigSix: isPureBigSixDrop || filteredOutLabels.length > 0,
          allEntriesFiltered,
          rerolledCount,
          filteredOutLabels: Object.freeze(filteredOutLabels),
          pricing,
          note,
          original_book_verified: false,
        });
      }

      const label = formatLootOutcomeLabel(outcome);
      const notice = lastAbpAdjustment?.note
        ? `UE Roll (${table.name}): ${label} — ${lastAbpAdjustment.note}`
        : `UE Roll (${table.name}): ${label}`;
      return succeed(
        {
          ...state,
          loot: {
            ...state.loot,
            selectedTableId: table.id,
            lastSeed: action.rolledValue !== undefined ? state.loot.lastSeed : seed,
            lastOutcome: outcome,
            ...(abpActive ? { lastAbpAdjustment } : {}),
          },
        },
        notice,
        outcome,
      );
    }

    default:
      return fail(state, `unknown_subsystem_action`);
  }
}

function getLeafLootOutcome(outcome: RolledLootOutcome): RolledLootOutcome {
  let cursor: RolledLootOutcome = outcome;
  while (cursor.subTableOutcome) {
    cursor = cursor.subTableOutcome;
  }
  return cursor;
}

function formatLootOutcomeLabel(outcome: RolledLootOutcome | null): string {
  if (!outcome) return "";
  const leaf = getLeafLootOutcome(outcome);
  const rawMain = leaf.result.name || leaf.result.text || `Roll ${leaf.rolledValue}`;
  const mainLabel = stripFoundryDocIds(rawMain) || rawMain;
  const companionNotes: string[] = [];
  for (const comp of outcome.companionOutcomes ?? []) {
    const compLeaf = getLeafLootOutcome(comp);
    const rawComp = compLeaf.result.name || compLeaf.result.text || "";
    const cleanComp = stripFoundryDocIds(rawComp) || rawComp;
    if (cleanComp && !/^no\s+indication\s+of\s+special\s+quality$/i.test(cleanComp.trim())) {
      companionNotes.push(cleanComp);
    }
  }
  return companionNotes.length > 0 ? `${mainLabel} [${companionNotes.join("; ")}]` : mainLabel;
}

function formatLootOutcomeChain(
  outcome: RolledLootOutcome | null,
  allTables: readonly RollTableEntry[],
  tableLookup?: (idOrUuid: string) => RollTableEntry | null | undefined,
): string {
  if (!outcome) return "";
  const names: string[] = [];
  let cursor: RolledLootOutcome | null = outcome;
  while (cursor) {
    if (cursor.tableName) {
      names.push(cursor.tableName);
    }
    cursor = cursor.subTableOutcome ?? null;
  }
  if (Array.isArray(outcome.chain) && outcome.chain.length > names.length) {
    for (const id of outcome.chain.slice(names.length)) {
      const hit = tableLookup?.(id) ?? allTables.find((t) => t.id === id || t.uuid === id);
      names.push(hit?.name ?? id);
    }
  }
  return formatTableChainNames(names.join(" -> "));
}

const UE_TABLE_PAGE_SIZE = 10;

/* -------------------------------------------------------------------------- */
/*  View-Model Builder (`prepareSubsystemsHubContext`)                        */
/* -------------------------------------------------------------------------- */

export interface SubsystemTabView {
  readonly id: SubsystemTabId;
  readonly label: string;
  readonly isActive: boolean;
  readonly isRecommended: boolean;
}

export interface SubsystemsHubContext {
  readonly authorized: boolean;
  readonly viewerIsGm: boolean;
  readonly actorId: string;
  readonly actorName: string;
  readonly activeTab: SubsystemTabId | null;
  readonly isTabCompanions: boolean;
  readonly isTabOccult: boolean;
  readonly isTabMythicTech: boolean;
  readonly isTabLoot: boolean;
  readonly showAllTabs: boolean;
  readonly recommendedTabs: readonly SubsystemTabId[];
  readonly hasRecommendedTabs: boolean;
  readonly visibleTabs: readonly SubsystemTabView[];
  readonly hasVisibleTabs: boolean;
  readonly showEmptyHint: boolean;
  readonly hasError: boolean;
  readonly lastError: string | null;
  readonly hasNotice: boolean;
  readonly showTopNotice: boolean;
  readonly lastNotice: string | null;
  readonly companions: {
    readonly animalCompanion: AnimalCompanionProfile;
    readonly hasBoonCompanion: boolean;
    readonly hasBoonCompanionFeat: boolean;
    readonly boonCompanionDisabledReason: string;
    readonly companionInt: number;
    readonly linkedCompanionUuid: string | null;
    readonly linkedActors: readonly (LinkedActorOption & { readonly isSelected: boolean })[];
    readonly hasLinkedActors: boolean;
    readonly familiar: FamiliarProfile;
    readonly familiarSpecies: FamiliarSpeciesSlug;
    readonly familiarSpeciesOptions: readonly {
      readonly slug: FamiliarSpeciesSlug;
      readonly name: string;
      readonly isSelected: boolean;
    }[];
    readonly familiarWithinArmsReach: boolean;
    readonly eidolon: EidolonProfile;
    readonly hasEidolon: boolean;
    readonly hasEidolonViolations: boolean;
    readonly eidolonViolationLabels: readonly string[];
    readonly eidolonBaseFormOptions: readonly {
      readonly value: EidolonBaseForm;
      readonly label: string;
      readonly isSelected: boolean;
    }[];
    readonly synthesistFused: boolean;
    readonly synthesistState: SynthesistFusedState | null;
    readonly hasSynthesistViolations: boolean;
    readonly synthesistViolationLabels: readonly string[];
    readonly synthesistArmorAttempt: boolean;
    readonly synthesistHealAttempt: SynthesistHealAttemptKind;
    readonly eidolonMaxHp: number;
    readonly leadership: LeadershipEvaluation;
    readonly leadershipModifiers: number;
    readonly leadershipModifierDecValue: number;
    readonly leadershipModifierIncValue: number;
    readonly claimedCohortLevel: number;
    readonly claimedCohortDecValue: number;
    readonly claimedCohortIncValue: number;
    readonly hasLeadershipViolations: boolean;
    readonly leadershipViolationLabels: readonly string[];
    readonly followerSummary: readonly { readonly tier: number; readonly count: number }[];
    readonly spiritualistLevel: number;
    readonly hasSpiritualistPhantom: boolean;
    readonly showPhantomCard: boolean;
    readonly phantom: SpiritualistPhantomProfile;
    readonly phantomEmotionalFocus: PhantomEmotionalFocus;
    readonly phantomEmotionalFocusLabel: string;
    readonly phantomEmotionalFocusOptions: readonly {
      readonly value: string;
      readonly label: string;
      readonly isSelected: boolean;
    }[];
    readonly phantomManifestation: PhantomManifestationMode;
    readonly phantomManifestationOptions: readonly {
      readonly value: PhantomManifestationMode;
      readonly label: string;
      readonly isSelected: boolean;
    }[];
    readonly shadowdancerLevel: number;
    readonly hasShadowdancer: boolean;
    readonly hasShadowCompanion: boolean;
    readonly showShadowCompanionCard: boolean;
    readonly shadowMasterHd: number;
    readonly shadowCompanion: ShadowCompanionProfile;
  } | null;
  readonly occult: {
    readonly kineticistLevel: number;
    readonly hasKineticist: boolean;
    readonly kineticistCurrentBurn: number;
    readonly kineticistInternalBufferCap: number;
    readonly kineticistInternalBufferSpent: number;
    readonly kineticistInternalBufferRemaining: number;
    readonly kineticistGatherMode: GatherPowerMode;
    readonly gatherModeOptions: readonly {
      readonly value: GatherPowerMode;
      readonly label: string;
      readonly isSelected: boolean;
    }[];
    readonly kineticistBlast: KineticistBlastResult;
    readonly canAcceptBurn: boolean;
    readonly acceptBurnDisabledReason: string;
    readonly canResetBurn: boolean;
    readonly resetBurnDisabledReason: string;
    readonly psychicLevel: number;
    readonly hasPsychic: boolean;
    readonly psychicCast: PsychicCastResult;
    readonly canSpendPhrenic: boolean;
    readonly spendPhrenicDisabledReason: string;
    readonly canRestPhrenic: boolean;
    readonly restPhrenicDisabledReason: string;
    readonly psychicPriorPhrenicSpent: number;
    readonly psychicSpellLevel: number;
    readonly psychicCentered: boolean;
    readonly psychicCastDefensively: boolean;
    readonly psychicHasLogicalSpell: boolean;
    readonly psychicHasIntuitiveSpell: boolean;
    readonly psychicSelectedAmplification: string;
    readonly psychicAmplificationOptions: readonly {
      readonly id: string;
      readonly label: string;
      readonly minPoints: number;
      readonly major: boolean;
      readonly locked: boolean;
      readonly isSelected: boolean;
    }[];
    readonly occultistLevel: number;
    readonly hasOccultist: boolean;
    readonly occultistFocus: OccultistFocusResult;
    readonly occultistSchools: readonly {
      readonly school: OccultistImplementSchool;
      readonly label: string;
      readonly allocatedPoints: number;
      readonly resonantPowerName: string;
      readonly resonantBonus: number;
      readonly nextThresholdPoints: number | null;
      readonly canDecrease: boolean;
      readonly decreaseDisabledReason: string;
      readonly canIncrease: boolean;
      readonly increaseDisabledReason: string;
    }[];
    readonly mesmeristLevel: number;
    readonly hasMesmerist: boolean;
    readonly mesmeristStare: MesmeristStareResult;
    readonly mesmeristTriggerSource: "ally" | "mesmerist";
    readonly mesmeristTriggerOptions: readonly {
      readonly value: "mesmerist" | "ally";
      readonly label: string;
      readonly isSelected: boolean;
    }[];
    readonly mesmeristAlreadyTriggeredThisRound: boolean;
    readonly canTriggerStare: boolean;
    readonly triggerStareDisabledReason: string;
    readonly canResetStareRound: boolean;
    readonly resetStareRoundDisabledReason: string;
    readonly mediumLevel: number;
    readonly hasMedium: boolean;
    readonly mediumSpirit: MediumSpiritLegend;
    readonly mediumSpiritLabel: string;
    readonly mediumSpirits: readonly {
      readonly value: MediumSpiritLegend;
      readonly label: string;
      readonly isSelected: boolean;
    }[];
    readonly mediumResult: MediumSpiritResult;
    readonly mediumSpiritSurgesUsed: number;
    readonly mediumSpiritSurgeDie: "1d6" | "1d8" | "1d10";
    readonly canTriggerSpiritSurge: boolean;
    readonly triggerSpiritSurgeDisabledReason: string;
    readonly canIncreaseInfluence: boolean;
    readonly increaseInfluenceDisabledReason: string;
    readonly canDecreaseInfluence: boolean;
    readonly decreaseInfluenceDisabledReason: string;
  } | null;
  readonly mythicTech: {
    readonly hasMythic: boolean;
    readonly mythicPath: MythicPathSlug | null;
    readonly mythicTier: number;
    readonly mythicTierDecValue: number;
    readonly mythicTierIncValue: number;
    readonly mythicPaths: readonly {
      readonly slug: MythicPathSlug;
      readonly name: string;
      readonly isSelected: boolean;
    }[];
    readonly mythicProfile: MythicProfile | null;
    readonly hardToKill: HardToKillResult;
    readonly amazingInitiative: AmazingInitiativeResult;
    readonly canUseAmazingInitiative: boolean;
    readonly amazingInitiativeDisabledReason: string;
    readonly mythicPowerSpent: number;
    readonly mythicPowerRemaining: number;
    readonly canSpendMythicPower: boolean;
    readonly spendMythicPowerDisabledReason: string;
    readonly canRollMythicSurge: boolean;
    readonly rollMythicSurgeDisabledReason: string;
    readonly canRestMythicPool: boolean;
    readonly restMythicPoolDisabledReason: string;
    readonly lastSurgeRoll: MythicSurgeEvaluation | null;
    readonly hasLastSurgeRoll: boolean;
    readonly hasTechItem: boolean;
    readonly techDevices: readonly (TechDeviceState & { readonly isSelected: boolean })[];
    readonly hasMultipleTechDevices: boolean;
    readonly selectedTechDeviceId: string | null;
    readonly techItemName: string;
    readonly techCapacity: number;
    readonly techChargesRemaining: number;
    readonly techChargeCost: number;
    readonly techIsTimeworn: boolean;
    readonly techJammed: boolean;
    readonly techDestroyed: boolean;
    readonly techCanRecharge: boolean;
    readonly canUseTechCharge: boolean;
    readonly useTechChargeDisabledReason: string;
    readonly canClearTechJam: boolean;
    readonly lastTechUsage: TechChargeUsageResult | null;
    readonly hasLastTechUsage: boolean;
    readonly cybertechLoad: CybertechImplantationResult;
    readonly hasCybertechIssues: boolean;
    readonly cybertechImplants: readonly CybertechImplantInput[];
    readonly hasCybertechImplants: boolean;
  } | null;
  readonly loot: {
    readonly totalTableCount: number;
    readonly filteredTableCount: number;
    readonly displayedTableCount: number;
    readonly isTruncated: boolean;
    readonly truncationNotice: string;
    readonly page: number;
    readonly totalPages: number;
    readonly hasPrevPage: boolean;
    readonly hasNextPage: boolean;
    readonly showPager: boolean;
    readonly pagerRangeLabel: string;
    readonly searchQuery: string;
    readonly selectedTableId: string | null;
    readonly tables: readonly {
      readonly id: string;
      readonly name: string;
      readonly formula: string;
      readonly resultCount: number;
      readonly isSelected: boolean;
    }[];
    readonly pagedTables: PaginationSlice<{
      readonly id: string;
      readonly name: string;
      readonly formula: string;
      readonly resultCount: number;
      readonly isSelected: boolean;
    }>;
    readonly hasTables: boolean;
    readonly lastOutcome: RolledLootOutcome | null;
    readonly hasLastOutcome: boolean;
    readonly lastOutcomeLabel: string;
    readonly lastOutcomeChain: string;
    readonly abp: {
      readonly enabled: true;
      readonly mode: AbpMode;
      readonly preset: AbpPresetId;
      readonly filterEnabled: boolean;
      readonly weaponArmorAbpActive: boolean;
      readonly partyLevel: number;
      readonly wblTargetGp: number;
      readonly wblStandardGp: number;
      readonly wblPercent: number;
      readonly wblLabel: string;
      readonly lastAdjustment: AbpLootOutcomeAdjustment | null;
    } | null;
  } | null;
  readonly original_book_verified: false;
}

function buildUnauthorizedContext(): SubsystemsHubContext {
  return {
    authorized: false,
    viewerIsGm: false,
    actorId: "",
    actorName: "",
    activeTab: null,
    isTabCompanions: false,
    isTabOccult: false,
    isTabMythicTech: false,
    isTabLoot: false,
    showAllTabs: false,
    recommendedTabs: [],
    hasRecommendedTabs: false,
    visibleTabs: [],
    hasVisibleTabs: false,
    showEmptyHint: false,
    hasError: false,
    lastError: null,
    hasNotice: false,
    showTopNotice: false,
    lastNotice: null,
    companions: null,
    occult: null,
    mythicTech: null,
    loot: null,
    original_book_verified: false,
  };
}

/**
 * Build the complete Handlebars view-model for `subsystems-hub.hbs`.
 * Fails closed (`authorized: false`, all fields redacted) unless `options.authorized === true`.
 * Strictly strips `loot` data unless `options.viewerIsGm === true`.
 */
export function prepareSubsystemsHubContext(
  actor: SubsystemsHubActorSnapshot | null,
  state: SubsystemsHubState,
  options: SubsystemsHubOptions = {},
): SubsystemsHubContext {
  if (!actor || options.authorized !== true) {
    return buildUnauthorizedContext();
  }

  const viewerIsGm = options.viewerIsGm === true;
  const recommendedTabs = detectRecommendedSubsystemTabs(actor, { viewerIsGm });
  const allowedPool: readonly SubsystemTabId[] = viewerIsGm
    ? SUBSYSTEM_TAB_IDS
    : SUBSYSTEM_TAB_IDS.filter((id) => id !== "loot");

  const visibleIds: readonly SubsystemTabId[] = state.showAllTabs
    ? allowedPool
    : recommendedTabs.filter((id) => allowedPool.includes(id));

  let activeTab: SubsystemTabId | null = null;
  if (visibleIds.includes(state.activeTab)) {
    activeTab = state.activeTab;
  } else if (visibleIds.length > 0) {
    activeTab = visibleIds[0] ?? null;
  }

  const visibleTabs: SubsystemTabView[] = visibleIds.map((id) => ({
    id,
    label: TAB_LABELS[id],
    isActive: id === activeTab,
    isRecommended: recommendedTabs.includes(id),
  }));

  // 1. Companions view-model
  const hasBoonFeat = hasFeatMatching(actor, /\bboon\s+companion\b/i);
  const hasBoonCompanion =
    hasBoonFeat
    && (state.companions.hasBoonCompanionOverride !== null
      ? state.companions.hasBoonCompanionOverride
      : true);
  const boonCompanionDisabledReason = hasBoonFeat ? "" : "Requires the Boon Companion feat.";
  const companionClassEntries = resolveAnimalCompanionEntries(actor);
  const animalCompanion = computeAnimalCompanionProfile({
    classLevels: companionClassEntries,
    totalCharacterLevel: actor.totalCharacterLevel,
    hasBoonCompanion,
    companionInt: state.companions.companionInt,
  });

  const familiarClassEntries = resolveFamiliarClassEntries(actor);
  const familiarSpecies = state.companions.familiarSpecies;
  const masterBaseSaves = actor.baseSaves ?? actor.saves;
  const familiar = computeFamiliarProfile({
    masterClassLevels: familiarClassEntries,
    masterMaxHp: actor.maxHp,
    masterBab: actor.bab,
    masterBaseSaves,
    masterSaves: masterBaseSaves,
    species: familiarSpecies,
    ...(actor.skillRanksBySkill !== undefined
      ? { masterSkillRanksBySkill: actor.skillRanksBySkill }
      : { masterSkillRanks: actor.skillRanks ?? 0 }),
    grantedFeatureTokens: actor.feats,
    withinArmsReach: state.companions.familiarWithinArmsReach,
  });

  const summonerInfo = resolveSummonerInfo(actor);
  const eidolon = evaluateEidolonProfile({
    summonerLevel: summonerInfo.summonerLevel,
    isUnchained: summonerInfo.isUnchained,
    isMasterSummoner: summonerInfo.isMasterSummoner,
    baseForm: state.companions.eidolonBaseForm,
    summonerCurrentHp: actor.currentHp,
    eidolonActive: state.companions.eidolonActive,
    activeSlaSummons: state.companions.eidolonActiveSlaSummons,
    naturalAttackCount: state.companions.eidolonNaturalAttacks,
    evolutionPointsSpent: state.companions.eidolonEvolutionSpent,
    hasLargeEvolution: state.companions.eidolonHasLarge,
    hasHugeEvolution: state.companions.eidolonHasHuge,
  });

  const derivedSynthesistEidolon = deriveEidolonBaseStats(
    eidolon.hasEidolon ? eidolon.effectiveEidolonLevel : Math.max(1, actor.totalCharacterLevel),
    state.companions.eidolonBaseForm,
    state.companions.eidolonHasLarge,
    state.companions.eidolonHasHuge,
  );
  const effectiveEidolonAbilities = state.companions.eidolonAbilities ?? derivedSynthesistEidolon.abilities;
  const effectiveEidolonMaxHp = state.companions.eidolonMaxHp ?? derivedSynthesistEidolon.averageMaxHp;

  const synthesistState = state.companions.synthesistFused
    ? evaluateSynthesistFusedState({
        summonerAbilities: actor.abilities,
        eidolonAbilities: effectiveEidolonAbilities,
        summonerMaxHp: actor.maxHp,
        eidolonMaxHp: effectiveEidolonMaxHp,
        summonerBab: actor.bab,
        eidolonBab: derivedSynthesistEidolon.baseAttackBonus,
        summonerBaseSaves: masterBaseSaves,
        wearsPhysicalArmorWhileFused:
          state.companions.synthesistArmorAttempt || Boolean(actor.wearsPhysicalArmor),
        claimedArmorAcBonus: actor.armorAcBonus ?? 0,
        healingAttemptKind: state.companions.synthesistHealAttempt,
      })
    : null;

  const hasLeadershipFeat = hasFeatMatching(actor, /\bleadership\b/i);
  const leadership = evaluateLeadership({
    characterLevel: actor.totalCharacterLevel,
    hasLeadershipFeat,
    chaMod: abilityMod(actor.abilities.cha),
    modifiers: state.companions.leadershipModifiers,
    ...(state.companions.claimedCohortLevel !== null
      ? { claimedCohortLevel: state.companions.claimedCohortLevel }
      : {}),
  });

  const linkedActors = (actor.linkedActors ?? []).map((opt) => ({
    ...opt,
    isSelected: opt.uuid === state.companions.linkedCompanionUuid,
  }));

  const spiritualistLevel = findClassLevel(actor, /\bspiritualist\b/i);
  const phantom = evaluateSpiritualistPhantom({
    spiritualistLevel,
    manifestation: state.companions.phantomManifestation,
    emotionalFocus: state.companions.phantomEmotionalFocus,
    spiritualistUnconscious: actor.currentHp <= 0,
  });
  const hasSpiritualistPhantom = phantom.hasPhantom;
  const showPhantomCard = hasSpiritualistPhantom;
  const phantomFocusKey = state.companions.phantomEmotionalFocus as keyof typeof PHANTOM_FOCUS_LABELS;
  const phantomEmotionalFocusLabel = PHANTOM_FOCUS_LABELS[phantomFocusKey] ?? String(state.companions.phantomEmotionalFocus);

  const shadowdancerLevel = findClassLevel(actor, /\bshadowdancer\b/i);
  const shadowCompanion = evaluateShadowCompanion({
    shadowdancerLevel,
    masterMaxHp: actor.maxHp,
    masterBab: actor.bab,
    masterBaseSaves,
    ...(actor.skillRanksBySkill ? { masterSkillRanksBySkill: actor.skillRanksBySkill } : {}),
  });
  const hasShadowdancer = shadowdancerLevel > 0;
  const showShadowCompanionCard = hasShadowdancer;

  // 2. Occult view-model
  const levels = resolveEffectiveLevels(actor);
  const kineticistBlast = evaluateKineticistBlast({
    kineticistLevel: levels.kineticistLevel,
    characterLevel: actor.totalCharacterLevel,
    conMod: abilityMod(actor.abilities.con),
    currentHp: actor.currentHp,
    currentBurn: state.occult.kineticistCurrentBurn,
    rawInfusionBurn: state.occult.kineticistRawInfusionBurn,
    rawMetakinesisBurn: state.occult.kineticistRawMetakinesisBurn,
    isComposite: state.occult.kineticistIsComposite,
    gatherMode: state.occult.kineticistGatherMode,
    bothHandsFree: state.occult.kineticistBothHandsFree,
    usedMoveActionThisTurn: state.occult.kineticistUsedMoveAction,
    internalBufferSpent: state.occult.kineticistInternalBufferSpent,
    immuneNonlethal: Boolean(actor.immuneNonlethal),
  });

  const psychicCast = evaluatePsychicCast({
    psychicLevel: levels.psychicLevel,
    spellLevel: state.occult.psychicSpellLevel,
    casterLevel: levels.psychicLevel,
    castingStatMod: abilityMod(actor.abilities.int),
    centered: state.occult.psychicCentered,
    castDefensively: state.occult.psychicCastDefensively,
    hasLogicalSpell: state.occult.psychicHasLogicalSpell,
    hasIntuitiveSpell: state.occult.psychicHasIntuitiveSpell,
    activeConditions: actor.activeConditions ?? [],
    disciplineAbility: state.occult.psychicDisciplineAbility,
    wisMod: abilityMod(actor.abilities.wis),
    chaMod: abilityMod(actor.abilities.cha),
    priorPhrenicSpent: state.occult.psychicPriorPhrenicSpent,
    phrenicPointsToSpend: 0,
  });

  const occultistFocus = allocateOccultistFocus({
    occultistLevel: levels.occultistLevel,
    intMod: abilityMod(actor.abilities.int),
    bonusFocus: state.occult.occultistBonusFocus,
    allocations: OCCULTIST_IMPLEMENT_SCHOOLS.map((school) => ({
      school,
      points: state.occult.occultistAllocations[school] ?? 0,
    })),
  });

  const hasOccultist = levels.occultistLevel > 0;
  const occultistSchools = occultistFocus.resonantPowers.map((entry) => {
    const canDecrease = hasOccultist && entry.allocatedPoints > 0;
    const atImplementCap =
      entry.allocatedPoints === 0
      && occultistFocus.investedSchoolCount >= occultistFocus.maxImplementSchools;
    const canIncrease =
      hasOccultist && occultistFocus.remainingGenericFocus > 0 && !atImplementCap;
    return {
      school: entry.school,
      label: SCHOOL_LABELS[entry.school],
      allocatedPoints: entry.allocatedPoints,
      resonantPowerName: entry.resonantPowerName,
      resonantBonus: entry.resonantBonus,
      nextThresholdPoints: entry.nextThresholdPoints,
      canDecrease,
      decreaseDisabledReason: !hasOccultist
        ? "Requires Occultist levels."
        : entry.allocatedPoints <= 0
          ? "No focus allocated to this school."
          : "",
      canIncrease,
      increaseDisabledReason: !hasOccultist
        ? "Requires Occultist levels."
        : atImplementCap
          ? `Implement school cap reached (${occultistFocus.maxImplementSchools}).`
          : occultistFocus.remainingGenericFocus <= 0
            ? "No generic mental focus remaining."
            : "",
    };
  });

  const mesmeristStare = evaluateMesmeristStare({
    mesmeristLevel: levels.mesmeristLevel,
    targetStaredAt: state.occult.mesmeristTargetStaredAt,
    triggerSource: state.occult.mesmeristTriggerSource,
    alreadyTriggeredThisRound: state.occult.mesmeristAlreadyTriggeredThisRound,
  });

  const mediumResult = evaluateMediumSpirit({
    mediumLevel: levels.mediumLevel,
    spirit: state.occult.mediumSpirit,
    currentInfluence: state.occult.mediumCurrentInfluence,
    influenceDelta: 0,
    isChanneled: state.occult.mediumCurrentInfluence > 0,
    afterTabooBanishment: Boolean(state.occult.mediumAfterTabooBanishment),
  });

  const hasKineticist = levels.kineticistLevel > 0;
  const kineticistBufCap = kineticistInternalBufferCap(levels.kineticistLevel);
  const kineticistBufSpent = Math.min(kineticistBufCap, state.occult.kineticistInternalBufferSpent);
  const kineticistBufRemaining = Math.max(0, kineticistBufCap - kineticistBufSpent);
  const canAcceptBurn = hasKineticist && kineticistBlast.canUseBlast;
  const acceptBurnDisabledReason = !hasKineticist
    ? "Requires Kineticist levels."
    : !kineticistBlast.canUseBlast
      ? (kineticistBlast.blockedReason ?? "Kinetic blast or burn is currently blocked.")
      : "";
  const canResetBurn = hasKineticist && state.occult.kineticistCurrentBurn > 0;
  const resetBurnDisabledReason = !hasKineticist
    ? "Requires Kineticist levels."
    : state.occult.kineticistCurrentBurn <= 0
      ? "No burn to clear."
      : "";

  const hasPsychic = levels.psychicLevel > 0;
  const phrenicRemaining = psychicCast.phrenicRemainingAfter ?? 0;
  const canSpendPhrenic = hasPsychic && psychicCast.canCast && phrenicRemaining > 0;
  const spendPhrenicDisabledReason = !hasPsychic
    ? "Requires Psychic levels."
    : !psychicCast.canCast
      ? "Psychic spellcasting is currently blocked."
      : phrenicRemaining <= 0
        ? "No Phrenic Pool points remaining."
        : "";
  const canRestPhrenic = hasPsychic && state.occult.psychicPriorPhrenicSpent > 0;
  const restPhrenicDisabledReason = !hasPsychic
    ? "Requires Psychic levels."
    : state.occult.psychicPriorPhrenicSpent <= 0
      ? "Phrenic Pool is already full."
      : "";

  const hasMesmerist = levels.mesmeristLevel > 0;
  const canTriggerStare =
    hasMesmerist
    && !state.occult.mesmeristAlreadyTriggeredThisRound
    && mesmeristStare.painfulStareAllowed;
  const triggerStareDisabledReason = !hasMesmerist
    ? "Requires Mesmerist levels."
    : state.occult.mesmeristAlreadyTriggeredThisRound
      ? "Painful Stare was already used this round."
      : !mesmeristStare.painfulStareAllowed
        ? "Painful Stare is not currently available."
        : "";
  const canResetStareRound = hasMesmerist && state.occult.mesmeristAlreadyTriggeredThisRound;
  const resetStareRoundDisabledReason = !hasMesmerist
    ? "Requires Mesmerist levels."
    : !state.occult.mesmeristAlreadyTriggeredThisRound
      ? "Painful Stare is already ready this round."
      : "";

  const hasMedium = levels.mediumLevel > 0;
  const mediumSurgeDieValue = mediumSpiritSurgeDie(Math.max(1, levels.mediumLevel));
  const canTriggerSpiritSurge = hasMedium && mediumResult.influenceAfter < 5;
  const triggerSpiritSurgeDisabledReason = !hasMedium
    ? "Requires Medium levels."
    : mediumResult.influenceAfter >= 5
      ? "Cannot Spirit Surge while NPC Takeover Lock (5/5) is active."
      : "";
  const canIncreaseInfluence = hasMedium && mediumResult.influenceAfter < 5;
  const increaseInfluenceDisabledReason = !hasMedium
    ? "Requires Medium levels."
    : mediumResult.influenceAfter >= 5
      ? "Spirit influence is already at maximum (5/5 — NPC Takeover)."
      : "";
  const canDecreaseInfluence = hasMedium && mediumResult.influenceAfter > 0;
  const decreaseInfluenceDisabledReason = !hasMedium
    ? "Requires Medium levels."
    : mediumResult.influenceAfter <= 0
      ? "Spirit influence is already at 0/5."
      : "";

  const psychicAmplificationOptions = Object.values(PHRENIC_AMPLIFICATIONS).map((spec) => ({
    id: spec.id,
    label: spec.major ? `${spec.name} (Major, L11+, ${spec.minPoints}pt)` : `${spec.name} (${spec.minPoints}pt)`,
    minPoints: spec.minPoints,
    major: spec.major,
    locked: spec.major && levels.psychicLevel < 11,
    isSelected: spec.id === state.occult.psychicSelectedAmplification,
  }));

  // 3. Mythic & Tech view-model
  const mythicProfileRaw =
    state.mythicTech.mythicPath && state.mythicTech.mythicTier >= 1
      ? computeMythicProfile({
          path: state.mythicTech.mythicPath,
          tier: state.mythicTech.mythicTier,
        })
      : null;
  const mythicProfile = mythicProfileRaw && mythicProfileRaw.ok ? mythicProfileRaw : null;
  const hasMythic = mythicProfile !== null;
  const mythicPowerRemaining = mythicProfile
    ? Math.max(0, mythicProfile.mythicPowerMax - state.mythicTech.mythicPowerSpent)
    : 0;
  const canSpendMythicPower = hasMythic && mythicPowerRemaining > 0;
  const spendMythicPowerDisabledReason = !hasMythic
    ? "No Mythic path configured."
    : mythicPowerRemaining <= 0
      ? "No Mythic Power remaining."
      : "";
  const canRollMythicSurge = hasMythic && mythicPowerRemaining > 0;
  const rollMythicSurgeDisabledReason = !hasMythic
    ? "No Mythic path configured."
    : mythicPowerRemaining <= 0
      ? "Requires 1 Mythic Power for Surge."
      : "";
  const canRestMythicPool = hasMythic && state.mythicTech.mythicPowerSpent > 0;
  const restMythicPoolDisabledReason = !hasMythic
    ? "No Mythic path configured."
    : state.mythicTech.mythicPowerSpent <= 0
      ? "Mythic Power is already full."
      : "";

  const hardToKill = evaluateHardToKill({
    conScore: actor.abilities.con,
    currentHp: actor.currentHp,
    mythicTier: hasMythic ? mythicProfile.tier : 0,
  });
  const amazingInitiative = evaluateAmazingInitiative({
    mythicTier: hasMythic ? mythicProfile.tier : 0,
    mythicPowerRemaining,
  });
  const canUseAmazingInitiative = hasMythic && amazingInitiative.unlocked && mythicPowerRemaining > 0;
  const amazingInitiativeDisabledReason = !hasMythic
    ? "No Mythic path configured."
    : !amazingInitiative.unlocked
      ? "Unlocks at Mythic Tier 2."
      : mythicPowerRemaining <= 0
        ? "Requires 1 Mythic Power."
        : "";

  const actorTechItems = getActorTechItems(actor);
  const techDevices = state.mythicTech.techDevices.map((d) => ({
    ...d,
    isSelected: d.id === state.mythicTech.selectedTechDeviceId,
  }));
  const hasTechItem = state.mythicTech.techItemName.trim().length > 0
    || techDevices.length > 0
    || actorTechItems.length > 0;
  const techJammed = state.mythicTech.techJammed;
  const techDestroyed = state.mythicTech.techDestroyed;
  const canUseTechCharge = hasTechItem
    && !techJammed
    && !techDestroyed
    && state.mythicTech.techChargesRemaining > 0;
  const useTechChargeDisabledReason = !hasTechItem
    ? "No technology device equipped on this character."
    : techDestroyed
      ? "Device is destroyed (timeworn explosion)."
      : techJammed
        ? "Device is jammed — clear jam before firing."
        : state.mythicTech.techChargesRemaining <= 0
          ? "No charges remaining."
          : "";
  const canClearTechJam = hasTechItem && techJammed && !techDestroyed;

  const lastSurgeEvalRaw = state.mythicTech.lastSurgeRoll
    ? evaluateMythicSurge(
        state.mythicTech.lastSurgeRoll.tier,
        state.mythicTech.lastSurgeRoll.rolledValue,
      )
    : null;
  const lastSurgeRoll = lastSurgeEvalRaw && lastSurgeEvalRaw.ok ? lastSurgeEvalRaw : null;

  const cybertechLoad = computeCybertechImplantationLoad(
    actor.abilities.int,
    state.mythicTech.cybertechImplants,
    actor.abilities.con,
  );
  const hasCybertechIssues = !cybertechLoad.ok;

  // 4. GM-Only UE Loot view-model (strictly null for non-GM!)
  let loot: SubsystemsHubContext["loot"] = null;
  if (viewerIsGm) {
    const allTables = options.ueTables ?? [];
    const query = state.loot.searchQuery.trim().toLowerCase();
    const filtered = query
      ? allTables.filter(
          (t) =>
            t.name.toLowerCase().includes(query)
            || t.id.toLowerCase().includes(query)
            || toSnakeToken(t.name).includes(toSnakeToken(query)),
        )
      : allTables;
    const selectedId =
      state.loot.selectedTableId ?? filtered[0]?.id ?? allTables[0]?.id ?? null;
    const mappedTables = filtered.map((t) => {
      const normalized = normalizeUltimateEquipmentTable(t);
      return {
        id: normalized.id,
        name: stripFoundryDocIds(normalized.name) || normalized.name,
        formula: normalized.formula,
        resultCount: normalized.results.length,
        isSelected: normalized.id === selectedId,
      };
    });
    const pagedTables = paginateItems(mappedTables, state.loot.page ?? 1, UE_TABLE_PAGE_SIZE, "tables");
    const isTruncated = pagedTables.showPager;
    const lastOutcome = state.loot.lastOutcome;
    const normAbp = options.abpConfig ? normalizeAbpConfig(options.abpConfig) : null;
    const abpActive = normAbp !== null && normAbp.mode !== "disabled";
    let lootAbp: NonNullable<SubsystemsHubContext["loot"]>["abp"] = null;
    if (abpActive && normAbp) {
      const partyLevel = Math.max(
        1,
        Math.min(20, toFiniteInt(options.abpPartyLevel ?? actor.totalCharacterLevel, 1)),
      );
      const wblTargetGp = computeAbpWblGp(partyLevel, normAbp);
      const wblStandardGp = computeAbpWblGp(partyLevel, DEFAULT_ABP_RULES_CONFIG);
      const weaponArmorAbpActive = normAbp.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp";
      const wblPercent =
        normAbp.mode === "no_magic_items"
          ? 0
          : weaponArmorAbpActive
            ? 50
            : 75;
      const wblLabel = `Level ${partyLevel} ABP WBL Target: ${wblTargetGp.toLocaleString("en-US")} gp (${wblPercent}%)`;
      lootAbp = Object.freeze({
        enabled: true as const,
        mode: normAbp.mode,
        preset: normAbp.preset,
        filterEnabled: state.loot.abpFilterEnabled ?? true,
        weaponArmorAbpActive,
        partyLevel,
        wblTargetGp,
        wblStandardGp,
        wblPercent,
        wblLabel,
        lastAdjustment: state.loot.lastAbpAdjustment ?? null,
      });
    }
    loot = {
      totalTableCount: allTables.length,
      filteredTableCount: filtered.length,
      displayedTableCount: pagedTables.items.length,
      isTruncated,
      truncationNotice: isTruncated ? pagedTables.rangeLabel : "",
      page: pagedTables.page,
      totalPages: pagedTables.totalPages,
      hasPrevPage: pagedTables.hasPrev,
      hasNextPage: pagedTables.hasNext,
      showPager: pagedTables.showPager,
      pagerRangeLabel: pagedTables.rangeLabel,
      searchQuery: state.loot.searchQuery,
      selectedTableId: selectedId,
      tables: pagedTables.items,
      pagedTables,
      hasTables: filtered.length > 0,
      lastOutcome,
      hasLastOutcome: Boolean(lastOutcome),
      lastOutcomeLabel: formatLootOutcomeLabel(lastOutcome),
      lastOutcomeChain: formatLootOutcomeChain(lastOutcome, allTables, options.tableLookup),
      abp: lootAbp,
    };
  }

  const isTabLoot = viewerIsGm && activeTab === "loot";
  const hasNotice = Boolean(state.lastNotice);
  const showTopNotice = hasNotice && !(isTabLoot && Boolean(loot?.hasLastOutcome));

  return {
    authorized: true,
    viewerIsGm,
    actorId: actor.actorId,
    actorName: actor.actorName,
    activeTab,
    isTabCompanions: activeTab === "companions",
    isTabOccult: activeTab === "occult",
    isTabMythicTech: activeTab === "mythic-tech",
    isTabLoot,
    showAllTabs: state.showAllTabs,
    recommendedTabs,
    hasRecommendedTabs: recommendedTabs.length > 0,
    visibleTabs,
    hasVisibleTabs: visibleTabs.length > 0,
    showEmptyHint: visibleTabs.length === 0,
    hasError: Boolean(state.lastError),
    lastError: state.lastError,
    hasNotice,
    showTopNotice,
    lastNotice: state.lastNotice,
    companions: {
      animalCompanion,
      hasBoonCompanion,
      hasBoonCompanionFeat: hasBoonFeat,
      boonCompanionDisabledReason,
      companionInt: state.companions.companionInt,
      linkedCompanionUuid: state.companions.linkedCompanionUuid,
      linkedActors,
      hasLinkedActors: linkedActors.length > 0,
      familiar,
      familiarSpecies,
      familiarSpeciesOptions: FAMILIAR_SPECIES_SLUGS.map((slug) => ({
        slug,
        name: FAMILIAR_SPECIES_STATS[slug].name,
        isSelected: slug === familiarSpecies,
      })),
      familiarWithinArmsReach: state.companions.familiarWithinArmsReach,
      eidolon,
      hasEidolon: eidolon.hasEidolon,
      hasEidolonViolations: eidolon.violations.length > 0,
      eidolonViolationLabels: eidolon.violations.map(humanizeSubsystemViolation),
      eidolonBaseFormOptions: (["biped", "quadruped", "serpentine", "aquatic", "tauric"] as const).map((form) => ({
        value: form,
        label: form[0]!.toUpperCase() + form.slice(1),
        isSelected: form === state.companions.eidolonBaseForm,
      })),
      synthesistFused: state.companions.synthesistFused,
      synthesistState,
      hasSynthesistViolations: Boolean(synthesistState && synthesistState.violations.length > 0),
      synthesistViolationLabels: (synthesistState?.violations ?? []).map(humanizeSubsystemViolation),
      synthesistArmorAttempt: state.companions.synthesistArmorAttempt,
      synthesistHealAttempt: state.companions.synthesistHealAttempt,
      eidolonMaxHp: effectiveEidolonMaxHp,
      leadership,
      leadershipModifiers: state.companions.leadershipModifiers,
      leadershipModifierDecValue: state.companions.leadershipModifiers - 1,
      leadershipModifierIncValue: state.companions.leadershipModifiers + 1,
      claimedCohortLevel: state.companions.claimedCohortLevel ?? leadership.maxCohortLevel,
      claimedCohortDecValue: Math.max(0, (state.companions.claimedCohortLevel ?? leadership.maxCohortLevel) - 1),
      claimedCohortIncValue: Math.min(20, (state.companions.claimedCohortLevel ?? leadership.maxCohortLevel) + 1),
      hasLeadershipViolations: leadership.violations.length > 0,
      leadershipViolationLabels: leadership.violations.map(humanizeSubsystemViolation),
      followerSummary: leadership.maxFollowersByLevel.map((count, idx) => ({
        tier: idx + 1,
        count,
      })),
      spiritualistLevel,
      hasSpiritualistPhantom,
      showPhantomCard,
      phantom,
      phantomEmotionalFocus: state.companions.phantomEmotionalFocus,
      phantomEmotionalFocusLabel,
      phantomEmotionalFocusOptions: PHANTOM_EMOTIONAL_FOCI.map((focus) => ({
        value: focus,
        label: PHANTOM_FOCUS_LABELS[focus],
        isSelected: focus === state.companions.phantomEmotionalFocus,
      })),
      phantomManifestation: state.companions.phantomManifestation,
      phantomManifestationOptions: PHANTOM_MANIFESTATION_OPTIONS.map((opt) => ({
        ...opt,
        isSelected: opt.value === state.companions.phantomManifestation,
      })),
      shadowdancerLevel,
      hasShadowdancer,
      hasShadowCompanion: shadowCompanion.hasShadowCompanion,
      showShadowCompanionCard,
      shadowMasterHd: actor.totalCharacterLevel,
      shadowCompanion,
    },
    occult: {
      kineticistLevel: levels.kineticistLevel,
      hasKineticist,
      kineticistCurrentBurn: state.occult.kineticistCurrentBurn,
      kineticistInternalBufferCap: kineticistBufCap,
      kineticistInternalBufferSpent: kineticistBufSpent,
      kineticistInternalBufferRemaining: kineticistBufRemaining,
      kineticistGatherMode: state.occult.kineticistGatherMode,
      gatherModeOptions: GATHER_MODE_OPTIONS.map((opt) => ({
        ...opt,
        isSelected: opt.value === state.occult.kineticistGatherMode,
      })),
      kineticistBlast,
      canAcceptBurn,
      acceptBurnDisabledReason,
      canResetBurn,
      resetBurnDisabledReason,
      psychicLevel: levels.psychicLevel,
      hasPsychic,
      psychicCast,
      canSpendPhrenic,
      spendPhrenicDisabledReason,
      canRestPhrenic,
      restPhrenicDisabledReason,
      psychicPriorPhrenicSpent: state.occult.psychicPriorPhrenicSpent,
      psychicSpellLevel: state.occult.psychicSpellLevel,
      psychicCentered: state.occult.psychicCentered,
      psychicCastDefensively: state.occult.psychicCastDefensively,
      psychicHasLogicalSpell: state.occult.psychicHasLogicalSpell,
      psychicHasIntuitiveSpell: state.occult.psychicHasIntuitiveSpell,
      psychicSelectedAmplification: state.occult.psychicSelectedAmplification,
      psychicAmplificationOptions,
      occultistLevel: levels.occultistLevel,
      hasOccultist,
      occultistFocus,
      occultistSchools,
      mesmeristLevel: levels.mesmeristLevel,
      hasMesmerist,
      mesmeristStare,
      mesmeristTriggerSource: state.occult.mesmeristTriggerSource,
      mesmeristTriggerOptions: [
        { value: "mesmerist", label: "Mesmerist", isSelected: state.occult.mesmeristTriggerSource === "mesmerist" },
        { value: "ally", label: "Ally", isSelected: state.occult.mesmeristTriggerSource === "ally" },
      ],
      mesmeristAlreadyTriggeredThisRound: state.occult.mesmeristAlreadyTriggeredThisRound,
      canTriggerStare,
      triggerStareDisabledReason,
      canResetStareRound,
      resetStareRoundDisabledReason,
      mediumLevel: levels.mediumLevel,
      hasMedium,
      mediumSpirit: state.occult.mediumSpirit,
      mediumSpiritLabel: SPIRIT_LABELS[state.occult.mediumSpirit],
      mediumSpirits: (Object.keys(SPIRIT_LABELS) as MediumSpiritLegend[]).map((slug) => ({
        value: slug,
        label: SPIRIT_LABELS[slug],
        isSelected: slug === state.occult.mediumSpirit,
      })),
      mediumResult,
      mediumSpiritSurgesUsed: state.occult.mediumSpiritSurgesUsed,
      mediumSpiritSurgeDie: mediumSurgeDieValue,
      canTriggerSpiritSurge,
      triggerSpiritSurgeDisabledReason,
      canIncreaseInfluence,
      increaseInfluenceDisabledReason,
      canDecreaseInfluence,
      decreaseInfluenceDisabledReason,
    },
    mythicTech: {
      hasMythic,
      mythicPath: state.mythicTech.mythicPath,
      mythicTier: state.mythicTech.mythicTier,
      mythicTierDecValue: Math.max(0, state.mythicTech.mythicTier - 1),
      mythicTierIncValue: Math.min(10, state.mythicTech.mythicTier + 1),
      mythicPaths: MYTHIC_PATH_SLUGS.map((slug) => ({
        slug,
        name: MYTHIC_PATH_METADATA[slug].name,
        isSelected: slug === state.mythicTech.mythicPath,
      })),
      mythicProfile,
      hardToKill,
      amazingInitiative,
      canUseAmazingInitiative,
      amazingInitiativeDisabledReason,
      mythicPowerSpent: state.mythicTech.mythicPowerSpent,
      mythicPowerRemaining,
      canSpendMythicPower,
      spendMythicPowerDisabledReason,
      canRollMythicSurge,
      rollMythicSurgeDisabledReason,
      canRestMythicPool,
      restMythicPoolDisabledReason,
      lastSurgeRoll,
      hasLastSurgeRoll: Boolean(lastSurgeRoll),
      hasTechItem,
      techDevices,
      hasMultipleTechDevices: techDevices.length > 1,
      selectedTechDeviceId: state.mythicTech.selectedTechDeviceId,
      techItemName: state.mythicTech.techItemName,
      techCapacity: state.mythicTech.techCapacity,
      techChargesRemaining: state.mythicTech.techChargesRemaining,
      techChargeCost: state.mythicTech.techChargeCost,
      techIsTimeworn: state.mythicTech.techIsTimeworn,
      techJammed,
      techDestroyed,
      techCanRecharge: !state.mythicTech.techIsTimeworn,
      canUseTechCharge,
      useTechChargeDisabledReason,
      canClearTechJam,
      lastTechUsage: state.mythicTech.lastTechUsage,
      hasLastTechUsage: Boolean(state.mythicTech.lastTechUsage),
      cybertechLoad,
      hasCybertechIssues,
      cybertechImplants: state.mythicTech.cybertechImplants,
      hasCybertechImplants: state.mythicTech.cybertechImplants.length > 0,
    },
    loot,
    original_book_verified: false,
  };
}
