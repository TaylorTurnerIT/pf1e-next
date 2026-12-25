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
  computeAnimalCompanionProfile,
  computeFamiliarProfile,
  evaluateLeadership,
  evaluateSynthesistFusedState,
  normalizeAnimalCompanionClass,
  normalizeFamiliarClass,
  type AbilityBlock,
  type AnimalCompanionProfile,
  type FamiliarProfile,
  type LeadershipEvaluation,
  type SynthesistFusedState,
} from "../../rules/multibody-companion-engine";
import {
  OCCULTIST_IMPLEMENT_SCHOOLS,
  allocateOccultistFocus,
  evaluateKineticistBlast,
  evaluateMediumSpirit,
  evaluateMesmeristStare,
  evaluatePsychicCast,
  normalizeGatherPowerMode,
  normalizeImplementSchool,
  normalizeMediumSpirit,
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
  evaluateMythicSurge,
  evaluateTechChargeUsage,
  normalizeMythicPath,
  rollUltimateEquipmentTable,
  rollUltimateEquipmentTableSeeded,
  spendMythicPower,
  type CybertechImplantInput,
  type CybertechImplantationResult,
  type MythicPathSlug,
  type MythicProfile,
  type MythicSurgeDie,
  type MythicSurgeEvaluation,
  type RollTableEntry,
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
  readonly skillRanks?: number;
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
  readonly familiarWithinArmsReach: boolean;
  readonly synthesistFused: boolean;
  readonly eidolonAbilities: AbilityBlock;
  readonly eidolonMaxHp: number;
  readonly synthesistArmorAttempt: boolean;
  readonly synthesistHealAttempt: SynthesistHealAttemptKind;
  readonly leadershipModifiers: number;
  readonly claimedCohortLevel: number | null;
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
  readonly occultistBonusFocus: number;
  readonly occultistAllocations: Readonly<Record<OccultistImplementSchool, number>>;
  readonly mesmeristTargetStaredAt: boolean;
  readonly mesmeristTriggerSource: "ally" | "mesmerist";
  readonly mesmeristAlreadyTriggeredThisRound: boolean;
  readonly mediumSpirit: MediumSpiritLegend;
  readonly mediumCurrentInfluence: number;
  readonly mediumAfterTabooBanishment?: boolean;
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
  readonly techItemName: string;
  readonly techCapacity: number;
  readonly techChargesRemaining: number;
  readonly techChargeCost: number;
  readonly techIsTimeworn: boolean;
  readonly lastTechUsage: TechChargeUsageResult | null;
  readonly cybertechImplants: readonly CybertechImplantInput[];
}

export interface LootHubState {
  readonly searchQuery: string;
  readonly selectedTableId: string | null;
  readonly lastSeed: number | null;
  readonly lastOutcome: RolledLootOutcome | null;
  readonly page?: number;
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
}

export type SubsystemsHubAction =
  | { readonly type: "switchSubsystemTab"; readonly tab: string }
  | { readonly type: "toggleShowAllTabs"; readonly showAllTabs?: boolean }
  | {
    readonly type: "updateCompanionConfig";
    readonly hasBoonCompanionOverride?: boolean | null;
    readonly companionInt?: number;
    readonly linkedCompanionUuid?: string | null;
    readonly familiarWithinArmsReach?: boolean;
    readonly leadershipModifiers?: number;
    readonly claimedCohortLevel?: number | null;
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
    readonly reset?: boolean;
    readonly afterTabooBanishment?: boolean;
  }
  | {
    readonly type: "mythicConfigure";
    readonly path?: string | null;
    readonly tier?: number;
  }
  | { readonly type: "mythicSpendPower"; readonly cost?: number }
  | {
    readonly type: "mythicRollSurge";
    readonly rolledValue?: number;
    readonly rng?: () => number;
  }
  | { readonly type: "mythicRestPool" }
  | {
    readonly type: "techUseCharge";
    readonly cost?: number;
    readonly isTimeworn?: boolean;
    readonly glitchRoll?: number;
    readonly glitchOutcomeRoll?: number;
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

  const hasCompanionClass = actor.classes.some((cls) => {
    if (cls.level <= 0) return false;
    return (
      normalizeAnimalCompanionClass(cls.slug) !== null
      || normalizeAnimalCompanionClass(cls.name) !== null
      || normalizeFamiliarClass(cls.slug) !== null
      || normalizeFamiliarClass(cls.name) !== null
      || /\b(summoner|synthesist|spiritualist)\b/i.test(`${cls.slug} ${cls.name}`)
    );
  });
  const hasCompanionFeat = hasFeatMatching(
    actor,
    /\b(boon\s+companion|leadership|improved\s+familiar|animal\s+ally|animal\s+companion|eidolon|synthesist)\b/i,
  );
  if (hasCompanionClass || hasCompanionFeat) {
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

function defaultAbilities(): AbilityBlock {
  return { str: 16, dex: 12, con: 14, int: 7, wis: 10, cha: 11 };
}

/**
 * Build a clean initial `SubsystemsHubState` derived from an actor snapshot
 * and optional previously saved flag data.
 */
export function createSubsystemsHubState(
  actor: SubsystemsHubActorSnapshot,
  options: SubsystemsHubOptions & { readonly saved?: Partial<SubsystemsHubState> | null } = {},
): SubsystemsHubState {
  const viewerIsGm = options.viewerIsGm === true;
  const recommended = detectRecommendedSubsystemTabs(actor, { viewerIsGm });
  const techItems = getActorTechItems(actor);
  const firstChargeItem = techItems.find(
    (item) => typeof item.capacity === "number" && item.capacity > 0,
  );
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

  const savedGather = normalizeGatherPowerMode(saved?.occult?.kineticistGatherMode) ?? "none";
  const savedSpirit = normalizeMediumSpirit(saved?.occult?.mediumSpirit) ?? "champion";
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
      familiarWithinArmsReach: saved?.companions?.familiarWithinArmsReach ?? true,
      synthesistFused: Boolean(saved?.companions?.synthesistFused),
      eidolonAbilities: saved?.companions?.eidolonAbilities ?? defaultAbilities(),
      eidolonMaxHp: Math.max(0, toFiniteInt(saved?.companions?.eidolonMaxHp ?? Math.max(11, actor.totalCharacterLevel * 8), 11)),
      synthesistArmorAttempt: Boolean(saved?.companions?.synthesistArmorAttempt),
      synthesistHealAttempt,
      leadershipModifiers: toFiniteInt(saved?.companions?.leadershipModifiers ?? 0, 0),
      claimedCohortLevel:
        typeof saved?.companions?.claimedCohortLevel === "number"
          ? toFiniteInt(saved.companions.claimedCohortLevel, 0)
          : null,
    },
    occult: {
      kineticistCurrentBurn: Math.max(0, toFiniteInt(saved?.occult?.kineticistCurrentBurn ?? 0, 0)),
      kineticistGatherMode: savedGather,
      kineticistRawInfusionBurn: Math.max(0, toFiniteInt(saved?.occult?.kineticistRawInfusionBurn ?? 1, 1)),
      kineticistRawMetakinesisBurn: Math.max(0, toFiniteInt(saved?.occult?.kineticistRawMetakinesisBurn ?? 0, 0)),
      kineticistIsComposite: Boolean(saved?.occult?.kineticistIsComposite),
      kineticistBothHandsFree: saved?.occult?.kineticistBothHandsFree ?? true,
      kineticistUsedMoveAction: Boolean(saved?.occult?.kineticistUsedMoveAction),
      kineticistInternalBufferSpent: Math.max(0, toFiniteInt(saved?.occult?.kineticistInternalBufferSpent ?? 0, 0)),
      psychicDisciplineAbility:
        saved?.occult?.psychicDisciplineAbility === "wis" ? "wis" : "cha",
      psychicPriorPhrenicSpent: Math.max(0, toFiniteInt(saved?.occult?.psychicPriorPhrenicSpent ?? 0, 0)),
      psychicSpellLevel: Math.max(0, toFiniteInt(saved?.occult?.psychicSpellLevel ?? 1, 1)),
      psychicCentered: Boolean(saved?.occult?.psychicCentered),
      psychicCastDefensively: saved?.occult?.psychicCastDefensively ?? true,
      psychicHasLogicalSpell: Boolean(saved?.occult?.psychicHasLogicalSpell),
      psychicHasIntuitiveSpell: Boolean(saved?.occult?.psychicHasIntuitiveSpell),
      occultistBonusFocus: Math.max(0, toFiniteInt(saved?.occult?.occultistBonusFocus ?? 0, 0)),
      occultistAllocations,
      mesmeristTargetStaredAt: saved?.occult?.mesmeristTargetStaredAt ?? true,
      mesmeristTriggerSource:
        saved?.occult?.mesmeristTriggerSource === "ally" ? "ally" : "mesmerist",
      mesmeristAlreadyTriggeredThisRound: Boolean(saved?.occult?.mesmeristAlreadyTriggeredThisRound),
      mediumSpirit: savedSpirit,
      mediumCurrentInfluence: Math.max(
        saved?.occult?.mediumAfterTabooBanishment ? 2 : 1,
        Math.min(5, toFiniteInt(saved?.occult?.mediumCurrentInfluence ?? (saved?.occult?.mediumAfterTabooBanishment ? 2 : 1), 1)),
      ),
      mediumAfterTabooBanishment: Boolean(saved?.occult?.mediumAfterTabooBanishment),
    },
    mythicTech: {
      mythicPath: savedPath,
      mythicTier: savedTier,
      mythicPowerSpent: Math.max(0, toFiniteInt(saved?.mythicTech?.mythicPowerSpent ?? 0, 0)),
      lastSurgeRoll: saved?.mythicTech?.lastSurgeRoll ?? null,
      techItemName:
        saved?.mythicTech?.techItemName
        ?? firstChargeItem?.name
        ?? techItems[0]?.name
        ?? "",
      techCapacity: Math.max(
        0,
        toFiniteInt(saved?.mythicTech?.techCapacity ?? firstChargeItem?.capacity ?? 0, 0),
      ),
      techChargesRemaining: Math.max(
        0,
        toFiniteInt(
          saved?.mythicTech?.techChargesRemaining
          ?? firstChargeItem?.chargesRemaining
          ?? firstChargeItem?.capacity
          ?? 0,
          0,
        ),
      ),
      techChargeCost: Math.max(1, toFiniteInt(saved?.mythicTech?.techChargeCost ?? 1, 1)),
      techIsTimeworn: saved?.mythicTech?.techIsTimeworn ?? Boolean(firstChargeItem?.isTimeworn),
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
          ? action.hasBoonCompanionOverride
          : state.companions.hasBoonCompanionOverride;
      const nextReach =
        action.familiarWithinArmsReach !== undefined
          ? Boolean(action.familiarWithinArmsReach)
          : state.companions.familiarWithinArmsReach;
      const nextMods =
        action.leadershipModifiers !== undefined
          ? toFiniteInt(action.leadershipModifiers, state.companions.leadershipModifiers)
          : state.companions.leadershipModifiers;
      const nextCohort =
        action.claimedCohortLevel !== undefined
          ? (action.claimedCohortLevel === null ? null : toFiniteInt(action.claimedCohortLevel, 0))
          : state.companions.claimedCohortLevel;

      return succeed({
        ...state,
        companions: {
          ...state.companions,
          hasBoonCompanionOverride: nextBoon,
          companionInt: nextInt,
          linkedCompanionUuid: nextUuid,
          familiarWithinArmsReach: nextReach,
          leadershipModifiers: nextMods,
          claimedCohortLevel: nextCohort,
        },
      });
    }

    case "toggleSynthesistFused": {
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
          ? Math.max(0, toFiniteInt(action.eidolonMaxHp, state.companions.eidolonMaxHp))
          : state.companions.eidolonMaxHp;
      const nextEidolonAbilities = action.eidolonAbilities
        ? { ...state.companions.eidolonAbilities, ...action.eidolonAbilities }
        : state.companions.eidolonAbilities;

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
            eidolonAbilities: nextEidolonAbilities,
            summonerMaxHp: actor.maxHp,
            eidolonMaxHp: nextEidolonHp,
            wearsPhysicalArmorWhileFused: nextArmorAttempt || Boolean(actor.wearsPhysicalArmor),
            claimedArmorAcBonus: actor.armorAcBonus ?? 0,
            healingAttemptKind: nextHeal,
          })
        : null;

      return succeed(
        nextState,
        nextFused ? "Synthesist fused state active (temp HP pool & single action pool)." : "Synthesist unfused.",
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
      const points = toFiniteInt(action.points ?? 1, 1);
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
          },
        },
        points > 0
          ? `Spent ${points} Phrenic Pool point(s); ${castResult.phrenicRemainingAfter ?? 0} remaining.`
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

    case "mediumAdjustInfluence": {
      const spiritRaw = action.spirit ?? state.occult.mediumSpirit;
      const spirit = normalizeMediumSpirit(spiritRaw);
      if (!spirit) {
        return fail(state, `unknown_medium_spirit:${String(spiritRaw)}`);
      }
      const afterTabooBanishment =
        action.afterTabooBanishment ?? Boolean(state.occult.mediumAfterTabooBanishment);
      const startInfluence = afterTabooBanishment ? 2 : 1;
      if (action.reset) {
        return succeed(
          {
            ...state,
            occult: {
              ...state.occult,
              mediumSpirit: spirit,
              mediumCurrentInfluence: startInfluence,
              mediumAfterTabooBanishment: afterTabooBanishment,
            },
          },
          `Medium spirit influence reset (${SPIRIT_LABELS[spirit]}: ${startInfluence}/5).`,
        );
      }

      const delta = toFiniteInt(action.delta ?? 1, 1);
      const mediumResult = evaluateMediumSpirit({
        mediumLevel: levels.mediumLevel,
        spirit,
        currentInfluence: state.occult.mediumCurrentInfluence,
        influenceDelta: delta,
        isChanneled: true,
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
      const itemName = action.itemName ?? state.mythicTech.techItemName;
      const capacity =
        action.capacity !== undefined
          ? toFiniteInt(action.capacity, state.mythicTech.techCapacity)
          : state.mythicTech.techCapacity;
      const isTimeworn =
        action.isTimeworn !== undefined ? Boolean(action.isTimeworn) : state.mythicTech.techIsTimeworn;

      if (action.resetCharges) {
        if (isTimeworn) {
          return fail(state, "timeworn_item_cannot_recharge");
        }
        if (capacity < 0) {
          return fail(state, `invalid_tech_capacity:${capacity}`);
        }
        return succeed(
          {
            ...state,
            mythicTech: {
              ...state.mythicTech,
              techItemName: itemName,
              techCapacity: capacity,
              techChargesRemaining: capacity,
              techIsTimeworn: false,
            },
          },
          `Recharged ${itemName} to ${capacity}/${capacity}.`,
        );
      }

      const chargesRemaining =
        action.chargesRemaining !== undefined
          ? toFiniteInt(action.chargesRemaining, state.mythicTech.techChargesRemaining)
          : state.mythicTech.techChargesRemaining;
      const cost =
        action.cost !== undefined
          ? toFiniteInt(action.cost, state.mythicTech.techChargeCost)
          : state.mythicTech.techChargeCost;

      const usage = evaluateTechChargeUsage({
        capacity,
        chargesRemaining,
        cost,
        isTimeworn,
        ...(action.glitchRoll !== undefined ? { glitchRoll: action.glitchRoll } : {}),
        ...(action.glitchOutcomeRoll !== undefined ? { glitchOutcomeRoll: action.glitchOutcomeRoll } : {}),
      });
      if (!usage.ok) return fail(state, usage.reason);

      const notice = usage.glitchTriggered
        ? `TIMEWORN GLITCH (${usage.glitchOutcome}): ${usage.chargesRemaining}/${usage.capacity} charges left.`
        : `Used ${usage.totalChargesSpent} charge(s) on ${itemName} (${usage.chargesRemaining}/${usage.capacity} left).`;

      return succeed(
        {
          ...state,
          mythicTech: {
            ...state.mythicTech,
            techItemName: itemName,
            techCapacity: usage.capacity,
            techChargesRemaining: usage.chargesRemaining,
            techChargeCost: cost,
            techIsTimeworn: usage.isTimeworn,
            lastTechUsage: usage,
          },
        },
        notice,
        usage,
      );
    }

    case "techUpdateImplants": {
      const load = computeCybertechImplantationLoad(actor.abilities.int, action.implants);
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

      const hasExplicitSeed = action.seed !== undefined;
      const seed = hasExplicitSeed
        ? toFiniteInt(action.seed, 1)
        : (state.loot.lastSeed ?? 0) + 1;
      const outcome =
        action.rolledValue !== undefined
          ? rollUltimateEquipmentTable(table, toFiniteInt(action.rolledValue, 1), {
              tableLookup: lookup,
            })
          : rollUltimateEquipmentTableSeeded(table, seed, { tableLookup: lookup });

      if (!outcome.ok) {
        return fail(state, outcome.reason);
      }

      const leaf = getLeafLootOutcome(outcome);
      const label = leaf.result.name || leaf.result.text || `Roll ${leaf.rolledValue}`;
      return succeed(
        {
          ...state,
          loot: {
            ...state.loot,
            selectedTableId: table.id,
            lastSeed: action.rolledValue !== undefined ? state.loot.lastSeed : seed,
            lastOutcome: outcome,
          },
        },
        `UE Roll (${table.name}): ${label}`,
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
    readonly companionInt: number;
    readonly linkedCompanionUuid: string | null;
    readonly linkedActors: readonly (LinkedActorOption & { readonly isSelected: boolean })[];
    readonly hasLinkedActors: boolean;
    readonly familiar: FamiliarProfile;
    readonly familiarWithinArmsReach: boolean;
    readonly synthesistFused: boolean;
    readonly synthesistState: SynthesistFusedState | null;
    readonly hasSynthesistViolations: boolean;
    readonly synthesistArmorAttempt: boolean;
    readonly synthesistHealAttempt: SynthesistHealAttemptKind;
    readonly eidolonMaxHp: number;
    readonly leadership: LeadershipEvaluation;
    readonly leadershipModifiers: number;
    readonly followerSummary: readonly { readonly tier: number; readonly count: number }[];
  } | null;
  readonly occult: {
    readonly kineticistLevel: number;
    readonly hasKineticist: boolean;
    readonly kineticistCurrentBurn: number;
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
    readonly canIncreaseInfluence: boolean;
    readonly increaseInfluenceDisabledReason: string;
    readonly canDecreaseInfluence: boolean;
    readonly decreaseInfluenceDisabledReason: string;
  } | null;
  readonly mythicTech: {
    readonly hasMythic: boolean;
    readonly mythicPath: MythicPathSlug | null;
    readonly mythicTier: number;
    readonly mythicPaths: readonly {
      readonly slug: MythicPathSlug;
      readonly name: string;
      readonly isSelected: boolean;
    }[];
    readonly mythicProfile: MythicProfile | null;
    readonly mythicPowerSpent: number;
    readonly mythicPowerRemaining: number;
    readonly canSpendMythicPower: boolean;
    readonly spendMythicPowerDisabledReason: string;
    readonly canRestMythicPool: boolean;
    readonly restMythicPoolDisabledReason: string;
    readonly lastSurgeRoll: MythicSurgeEvaluation | null;
    readonly hasLastSurgeRoll: boolean;
    readonly hasTechItem: boolean;
    readonly techItemName: string;
    readonly techCapacity: number;
    readonly techChargesRemaining: number;
    readonly techChargeCost: number;
    readonly techIsTimeworn: boolean;
    readonly techCanRecharge: boolean;
    readonly canUseTechCharge: boolean;
    readonly useTechChargeDisabledReason: string;
    readonly lastTechUsage: TechChargeUsageResult | null;
    readonly hasLastTechUsage: boolean;
    readonly cybertechLoad: CybertechImplantationResult;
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
    state.companions.hasBoonCompanionOverride !== null
      ? state.companions.hasBoonCompanionOverride
      : hasBoonFeat;
  const companionClassEntries = actor.classes
    .map((c) => {
      const slug = normalizeAnimalCompanionClass(c.slug) ?? normalizeAnimalCompanionClass(c.name);
      return slug ? { classSlug: slug, level: c.level } : null;
    })
    .filter((x): x is { classSlug: string; level: number } => x !== null);
  const animalCompanion = computeAnimalCompanionProfile({
    classLevels: companionClassEntries,
    totalCharacterLevel: actor.totalCharacterLevel,
    hasBoonCompanion,
    companionInt: state.companions.companionInt,
  });

  const familiarClassEntries = actor.classes
    .map((c) => {
      const slug = normalizeFamiliarClass(c.slug) ?? normalizeFamiliarClass(c.name);
      return slug ? { classSlug: slug, level: c.level } : null;
    })
    .filter((x): x is { classSlug: string; level: number } => x !== null);
  const familiar = computeFamiliarProfile({
    masterClassLevels: familiarClassEntries,
    masterMaxHp: actor.maxHp,
    masterBab: actor.bab,
    masterSaves: actor.saves,
    baseFamiliarBab: 0,
    baseFamiliarSaves: { fort: 2, ref: 2, will: 0 },
    familiarOwnSkillRanks: 1,
    masterSkillRanks: actor.skillRanks ?? 0,
    withinArmsReach: state.companions.familiarWithinArmsReach,
  });

  const synthesistState = state.companions.synthesistFused
    ? evaluateSynthesistFusedState({
        summonerAbilities: actor.abilities,
        eidolonAbilities: state.companions.eidolonAbilities,
        summonerMaxHp: actor.maxHp,
        eidolonMaxHp: state.companions.eidolonMaxHp,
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
    isChanneled: true,
    afterTabooBanishment: Boolean(state.occult.mediumAfterTabooBanishment),
  });

  const hasKineticist = levels.kineticistLevel > 0;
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
  const canIncreaseInfluence = hasMedium && mediumResult.influenceAfter < 5;
  const increaseInfluenceDisabledReason = !hasMedium
    ? "Requires Medium levels."
    : mediumResult.influenceAfter >= 5
      ? "Spirit influence is already at maximum (5/5 — NPC Takeover)."
      : "";
  const canDecreaseInfluence = hasMedium && mediumResult.influenceAfter > mediumResult.minInfluence;
  const decreaseInfluenceDisabledReason = !hasMedium
    ? "Requires Medium levels."
    : mediumResult.influenceAfter <= mediumResult.minInfluence
      ? `Spirit influence is already at minimum (${mediumResult.minInfluence}/5).`
      : "";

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
  const canRestMythicPool = hasMythic && state.mythicTech.mythicPowerSpent > 0;
  const restMythicPoolDisabledReason = !hasMythic
    ? "No Mythic path configured."
    : state.mythicTech.mythicPowerSpent <= 0
      ? "Mythic Power is already full."
      : "";

  const actorTechItems = getActorTechItems(actor);
  const hasTechItem = state.mythicTech.techItemName.trim().length > 0 || actorTechItems.length > 0;
  const canUseTechCharge = hasTechItem && state.mythicTech.techChargesRemaining > 0;
  const useTechChargeDisabledReason = !hasTechItem
    ? "No technology device equipped on this character."
    : state.mythicTech.techChargesRemaining <= 0
      ? "No charges remaining."
      : "";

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
  );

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
    const mappedTables = filtered.map((t) => ({
      id: t.id,
      name: stripFoundryDocIds(t.name) || t.name,
      formula: t.formula,
      resultCount: t.results.length,
      isSelected: t.id === selectedId,
    }));
    const pagedTables = paginateItems(mappedTables, state.loot.page ?? 1, UE_TABLE_PAGE_SIZE, "tables");
    const isTruncated = pagedTables.showPager;
    const lastOutcome = state.loot.lastOutcome;
    const leaf = lastOutcome ? getLeafLootOutcome(lastOutcome) : null;
    const rawOutcomeLabel = leaf
      ? leaf.result.name || leaf.result.text || `Roll ${leaf.rolledValue}`
      : "";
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
      lastOutcomeLabel: stripFoundryDocIds(rawOutcomeLabel) || rawOutcomeLabel,
      lastOutcomeChain: formatLootOutcomeChain(lastOutcome, allTables, options.tableLookup),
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
      companionInt: state.companions.companionInt,
      linkedCompanionUuid: state.companions.linkedCompanionUuid,
      linkedActors,
      hasLinkedActors: linkedActors.length > 0,
      familiar,
      familiarWithinArmsReach: state.companions.familiarWithinArmsReach,
      synthesistFused: state.companions.synthesistFused,
      synthesistState,
      hasSynthesistViolations: Boolean(synthesistState && synthesistState.violations.length > 0),
      synthesistArmorAttempt: state.companions.synthesistArmorAttempt,
      synthesistHealAttempt: state.companions.synthesistHealAttempt,
      eidolonMaxHp: state.companions.eidolonMaxHp,
      leadership,
      leadershipModifiers: state.companions.leadershipModifiers,
      followerSummary: leadership.maxFollowersByLevel.map((count, idx) => ({
        tier: idx + 1,
        count,
      })),
    },
    occult: {
      kineticistLevel: levels.kineticistLevel,
      hasKineticist,
      kineticistCurrentBurn: state.occult.kineticistCurrentBurn,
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
      canIncreaseInfluence,
      increaseInfluenceDisabledReason,
      canDecreaseInfluence,
      decreaseInfluenceDisabledReason,
    },
    mythicTech: {
      hasMythic,
      mythicPath: state.mythicTech.mythicPath,
      mythicTier: state.mythicTech.mythicTier,
      mythicPaths: MYTHIC_PATH_SLUGS.map((slug) => ({
        slug,
        name: MYTHIC_PATH_METADATA[slug].name,
        isSelected: slug === state.mythicTech.mythicPath,
      })),
      mythicProfile,
      mythicPowerSpent: state.mythicTech.mythicPowerSpent,
      mythicPowerRemaining,
      canSpendMythicPower,
      spendMythicPowerDisabledReason,
      canRestMythicPool,
      restMythicPoolDisabledReason,
      lastSurgeRoll,
      hasLastSurgeRoll: Boolean(lastSurgeRoll),
      hasTechItem,
      techItemName: state.mythicTech.techItemName,
      techCapacity: state.mythicTech.techCapacity,
      techChargesRemaining: state.mythicTech.techChargesRemaining,
      techChargeCost: state.mythicTech.techChargeCost,
      techIsTimeworn: state.mythicTech.techIsTimeworn,
      techCanRecharge: !state.mythicTech.techIsTimeworn,
      canUseTechCharge,
      useTechChargeDisabledReason,
      lastTechUsage: state.mythicTech.lastTechUsage,
      hasLastTechUsage: Boolean(state.mythicTech.lastTechUsage),
      cybertechLoad,
      cybertechImplants: state.mythicTech.cybertechImplants,
      hasCybertechImplants: state.mythicTech.cybertechImplants.length > 0,
    },
    loot,
    original_book_verified: false,
  };
}
