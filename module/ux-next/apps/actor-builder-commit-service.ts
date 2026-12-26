/**
 * Transactional Guided Character Builder Live-Actor Commit & Rollback Service.
 *
 * Commits a validated `CharacterBuilderState` cleanly onto a live Foundry VTT v14
 * `ActorPF` document — creating or updating:
 * - Identity (name, alignment `N <-> tn`), and raw base ability scores (`system.abilities.<ab>.value`,
 *   never derived totals so racial/gear/buff bonuses are never double-counted).
 * - Selected Race item (idempotent; replaces an existing builder-managed race only when changed,
 *   preserving non-builder-managed custom race items).
 * - Class & multiclass levels (creates new `class` items or updates `system.level` on matching
 *   existing class items without deleting unrelated custom class items).
 * - Selected Feats (deduplicated by `compiledId`, `pickId`, `tag`, and normalized name/choice)
 *   and ChoiceSet selections persisted strictly under **`flags["pf1-next"].choices`**
 *   (NEVER writes `flags.pf1.choices` or any `flags.pf1.*` key).
 * - Skill ranks written per-skill to canonical PF1e v14 paths (`system.skills.<skl>.rank` /
 *   `system.skills.knowledge.subSkills.<topic>.rank`) guarded to non-negative finite integers,
 *   preserving existing subskills and custom skills.
 * - Selected Spells created into the actor's primary spellbook without duplicating known spells.
 * - Archetypes synchronized via `applyArchetypesToLiveActor` AFTER class items exist.
 *
 * Safety invariants:
 * - Strictly enforces `actor.isOwner !== false`.
 * - Serializes concurrent commits/rollbacks per actor via a FIFO mutex (strictly ordered outside
 *   `withActorLock` so calling `applyArchetypesToLiveActor` never triggers lock re-entrancy).
 * - Stores a compact pre-commit snapshot in `flags["pf1-next"].lastBuilderCommitBackup`.
 * - Automatically rolls back all created/updated/deleted items and actor fields if any step fails midway.
 * - Supports explicit undo via `rollbackLastBuilderCommit(actor)`.
 * - Honest provenance: `original_book_verified: false`.
 */

import {
  ABILITY_KEYS,
  DEFAULT_PROVENANCE,
  type AbilityKey,
  type PF1RuleElementSource,
  type RulesetVariant,
} from "../../engine/types";
import { normalizeClassTag } from "../../engine/class-tags";
import { normalizeFeatId } from "../../engine/prerequisite-dag";
import {
  DEFAULT_ACTOR_ABP_SELECTIONS,
  normalizeAbpConfig,
  type ActorAbpSelections,
} from "../../rules/abp-engine";
import {
  getDefaultCompiledRuleIndex,
  type CompiledRuleIndex,
} from "../../rules/compiled-index";
import {
  PRESTIGE_CLASS_CATALOG,
  normalizePrestigeClassId,
  type PrestigeClassSpec,
} from "../../rules/prestige-and-fractional";
import { getActorLockKey, withActorLock } from "../actor-lock";
import {
  applyArchetypesToLiveActor,
  rollbackLastArchetypeApplication,
  validateActorArchetypeSelection,
  type LiveActorItemLike,
  type LiveActorLike,
} from "./actor-archetype-service";
import {
  BUILDER_CLASSES,
  BUILDER_RACES,
  finalizeBuilderToActorSpec,
  type BuilderClassDefinition,
  type BuilderRaceDefinition,
  type CharacterBuilderState,
  type FinalizedBuilderActorSpec,
  type FinalizedFeatSpec,
  type FinalizedSpellSpec,
} from "./character-builder";
import { resolveBuilderContentItem } from "./content-resolver";

/* -------------------------------------------------------------------------- */
/*  Public Types & Pluggable Content Resolver Contract                        */
/* -------------------------------------------------------------------------- */

export type BuilderContentItemKind =
  | "race"
  | "class"
  | "class-ability"
  | "feat"
  | "spell"
  | "racial-trait"
  | "trait";

export interface BuilderItemResolutionRequest {
  readonly kind: BuilderContentItemKind;
  readonly id: string;
  readonly name: string;
  readonly tag?: string;
  readonly uuid?: string;
  readonly level?: number;
  readonly school?: string;
  readonly choiceValue?: string;
  readonly rulesetVariant: RulesetVariant;
  readonly spellbook?: string;
  readonly rules?: readonly PF1RuleElementSource[];
  readonly raceDef?: BuilderRaceDefinition;
  readonly racialAbilityBonus?: AbilityKey | null;
  readonly classDef?: BuilderClassDefinition;
  readonly prestigeDef?: PrestigeClassSpec;
  readonly isPrestige?: boolean;
  readonly prestigeClassTag?: string;
  readonly prestigeClassName?: string;
  readonly featSpec?: FinalizedFeatSpec;
  readonly spellSpec?: FinalizedSpellSpec;
  readonly traitKind?: "alternate_racial_trait" | "character_trait";
  readonly traitCategory?: string;
}

export type ResolveBuilderItemPayload = (
  request: BuilderItemResolutionRequest,
) => Promise<Record<string, unknown> | null | undefined> | Record<string, unknown> | null | undefined;

export interface BuilderSkillRankPriorState {
  readonly path: string;
  readonly hadPrevious: boolean;
  readonly value: number | undefined;
}

export interface BuilderItemPriorState {
  readonly id: string;
  readonly itemType: string;
  readonly patch: Readonly<Record<string, unknown>>;
}

export interface BuilderActorFieldPriorState {
  readonly path: string;
  readonly hadPrevious: boolean;
  readonly value: unknown;
}

export interface BuilderCommitBackupSnapshot {
  readonly snapshotId: string;
  readonly timestamp: number;
  readonly previousName: string;
  readonly previousAlignment: string;
  readonly previousBaseAbilities: Readonly<Record<AbilityKey, number>>;
  readonly previousSkillRanks: readonly BuilderSkillRankPriorState[];
  readonly previousSpellbookFields?: readonly BuilderActorFieldPriorState[];
  readonly hadPreviousChoices: boolean;
  readonly previousChoices: Readonly<Record<string, string>> | null;
  readonly hadPreviousBuildPlan: boolean;
  readonly previousBuildPlan: Readonly<Record<string, unknown>> | null;
  readonly abpModified?: boolean;
  readonly hadPreviousAbp?: boolean;
  readonly previousAbp?: Readonly<Record<string, unknown>> | null;
  readonly hadPreviousBackup: boolean;
  readonly previousBackup: BuilderCommitBackupSnapshot | null;
  readonly previousArchetypeIds: readonly string[];
  readonly archetypesApplied: boolean;
  readonly archetypeSnapshotId: string | null;
  readonly createdItemIds: readonly string[];
  readonly updatedItemPriorStates: readonly BuilderItemPriorState[];
  readonly deletedItemData: readonly Record<string, unknown>[];
}

export interface BuilderCommitPlanSummary {
  readonly raceCreated: number;
  readonly raceReplaced: number;
  readonly classesCreated: number;
  readonly classesUpdated: number;
  readonly classAbilitiesCreated?: number;
  readonly spellbooksAdvanced?: number;
  readonly featsCreated: number;
  readonly featsSkipped: number;
  readonly traitsCreated?: number;
  readonly spellsCreated: number;
  readonly spellsSkipped: number;
  readonly skillsUpdated: number;
  readonly choicesPersisted: number;
  readonly abpPersisted?: boolean;
  readonly archetypesPending: boolean;
}

export interface BuilderCommitPlan {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly name: string;
  readonly pf1Alignment: string;
  readonly alignment: string;
  readonly rulesetVariant: RulesetVariant;
  readonly baseAbilities: Readonly<Record<AbilityKey, number>>;
  readonly skillUpdates: Readonly<Record<string, number>>;
  readonly skillPriorStates: readonly BuilderSkillRankPriorState[];
  readonly prestigeSpellbookAdvancements: Readonly<Record<string, number>>;
  readonly spellbookUpdates: Readonly<Record<string, unknown>>;
  readonly spellbookPriorStates: readonly BuilderActorFieldPriorState[];
  readonly mergedChoices: Readonly<Record<string, string>>;
  readonly hasChoiceUpdates: boolean;
  readonly abpActive: boolean;
  readonly abpSelectionsToPersist: Readonly<Record<string, unknown>> | null;
  readonly primarySpellbook: string;
  readonly itemsToCreateRequests: readonly BuilderItemResolutionRequest[];
  readonly itemUpdates: readonly Record<string, unknown>[];
  readonly updatedItemPriorStates: readonly BuilderItemPriorState[];
  readonly itemIdsToDelete: readonly string[];
  readonly hasArchetypeWork: boolean;
  readonly targetArchetypeIds: readonly string[];
  readonly summary: BuilderCommitPlanSummary;
}

export interface BuilderCommitOptions {
  readonly index?: CompiledRuleIndex;
  readonly rulesetVariant?: RulesetVariant;
  readonly finalized?: FinalizedBuilderActorSpec;
  readonly buildPlan?: Readonly<Record<string, unknown>>;
  readonly spellbookKey?: string;
  readonly resolveItemPayload?: ResolveBuilderItemPayload;
  readonly skipLegalityCheck?: boolean;
}

export interface BuilderCommitOutcome {
  readonly applied: boolean;
  readonly rolledBack: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly snapshotId: string | null;
  readonly summary: BuilderCommitPlanSummary & {
    readonly archetypesSuppressed: number;
    readonly archetypesDelayed: number;
    readonly archetypesCreated: number;
    readonly archetypesSynced: boolean;
  };
}

export interface BuilderRollbackOutcome {
  readonly restored: boolean;
  readonly error?: string;
  readonly errors?: readonly string[];
  readonly snapshotId: string | null;
  readonly summary: {
    readonly deletedCount: number;
    readonly restoredItemCount: number;
    readonly recreatedCount: number;
    readonly archetypeRolledBack: boolean;
  };
}

interface ExtendedLiveActorLike extends LiveActorLike {
  readonly system?: {
    readonly details?: { readonly alignment?: string; readonly level?: { readonly value?: number } };
    readonly abilities?: Partial<Record<AbilityKey, { readonly value?: number }>>;
    readonly skills?: Record<string, unknown>;
    readonly attributes?: {
      readonly spells?: {
        readonly spellbooks?: Record<string, { readonly inUse?: boolean } | undefined>;
      };
    };
  };
  createEmbeddedDocuments?(
    type: string,
    data: Record<string, unknown>[],
    options?: Record<string, unknown>,
  ): Promise<readonly LiveActorItemLike[]>;
}

/* -------------------------------------------------------------------------- */
/*  Constants & Safe Helpers                                                  */
/* -------------------------------------------------------------------------- */

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const BUILDER_TO_PF1_ALIGNMENT: Readonly<Record<string, string>> = Object.freeze({
  LG: "lg",
  NG: "ng",
  CG: "cg",
  LN: "ln",
  N: "tn",
  CN: "cn",
  LE: "le",
  NE: "ne",
  CE: "ce",
});

const BUILDER_TO_PF1_SKILL_PATH: Readonly<Record<string, string>> = Object.freeze({
  acrobatics: "acrobatics",
  appraise: "appraise",
  bluff: "bluff",
  climb: "climb",
  craft: "craft",
  diplomacy: "diplomacy",
  disable_device: "disableDevice",
  disguise: "disguise",
  escape_artist: "escapeArtist",
  fly: "fly",
  handle_animal: "handleAnimal",
  heal: "heal",
  intimidate: "intimidate",
  knowledge_arcana: "knowledge.subSkills.arcana",
  knowledge_dungeoneering: "knowledge.subSkills.dungeoneering",
  knowledge_engineering: "knowledge.subSkills.engineering",
  knowledge_geography: "knowledge.subSkills.geography",
  knowledge_history: "knowledge.subSkills.history",
  knowledge_local: "knowledge.subSkills.local",
  knowledge_nature: "knowledge.subSkills.nature",
  knowledge_nobility: "knowledge.subSkills.nobility",
  knowledge_planes: "knowledge.subSkills.planes",
  knowledge_religion: "knowledge.subSkills.religion",
  linguistics: "linguistics",
  perception: "perception",
  perform: "perform",
  perform_dance: "perform.subSkills.dance",
  perform_oratory: "perform.subSkills.oratory",
  profession: "profession",
  profession_scribe: "profession.subSkills.scribe",
  ride: "ride",
  sense_motive: "senseMotive",
  sleight_of_hand: "sleightOfHand",
  spellcraft: "spellcraft",
  stealth: "stealth",
  survival: "survival",
  swim: "swim",
  use_magic_device: "useMagicDevice",
});

const SPELL_SCHOOL_TO_CODE: Readonly<Record<string, string>> = Object.freeze({
  abj: "abj",
  abjuration: "abj",
  con: "con",
  conjuration: "con",
  div: "div",
  divination: "div",
  enc: "enc",
  enchantment: "enc",
  evo: "evo",
  evocation: "evo",
  ill: "ill",
  illusion: "ill",
  nec: "nec",
  necromancy: "nec",
  trs: "trs",
  transmutation: "trs",
  uni: "uni",
  universal: "uni",
});

function normalizeSpellSchoolCode(raw: unknown): string {
  const key = String(raw ?? "").trim().toLowerCase();
  if (!key) return "uni";
  return SPELL_SCHOOL_TO_CODE[key] ?? (key.length === 3 ? key : "uni");
}

function parsePf1SkillIdentifier(pf1Path: string): { identifier: string; grouping: string } {
  const subIdx = pf1Path.indexOf(".subSkills.");
  if (subIdx > 0) {
    return {
      grouping: pf1Path.slice(0, subIdx),
      identifier: pf1Path.slice(subIdx + ".subSkills.".length),
    };
  }
  return { grouping: "", identifier: pf1Path };
}

function findMatchingEmbeddedSkillItem(
  skillItems: readonly LiveActorItemLike[],
  rawKey: string,
  pf1Path: string,
): LiveActorItemLike | undefined {
  const { identifier, grouping } = parsePf1SkillIdentifier(pf1Path);
  const normId = identifier.trim().toLowerCase();
  const normGrp = grouping.trim().toLowerCase();
  const normRaw = rawKey.trim().toLowerCase().replaceAll(/[_\s]+/g, "");
  const normFull = normGrp ? `${normGrp}.${normId}` : normId;

  for (const item of skillItems) {
    const sys = (item.system ?? {}) as Record<string, unknown>;
    const itemId = typeof sys.identifier === "string" ? sys.identifier.trim().toLowerCase() : "";
    const itemGrp = typeof sys.grouping === "string" ? sys.grouping.trim().toLowerCase() : "";
    const itemFull = typeof sys.fullIdentifier === "string" ? sys.fullIdentifier.trim().toLowerCase() : "";
    if (itemId && itemId === normId && itemGrp === normGrp) return item;
    if (itemFull && itemFull === normFull) return item;
  }
  return skillItems.find((item) => {
    const nameNorm = normalizeNameKey(item.name).replaceAll(/[^a-z0-9]+/g, "");
    return nameNorm === normRaw || (normGrp && nameNorm === `${normGrp}${normId}`);
  });
}

const RACE_BY_ID = new Map<string, BuilderRaceDefinition>(BUILDER_RACES.map((r) => [r.id.toLowerCase(), r]));
const CLASS_BY_TAG = new Map<string, BuilderClassDefinition>(BUILDER_CLASSES.map((c) => [normalizeClassTag(c.tag), c]));

/**
 * Canonical Wave A `packs/classes/*.yaml` UUIDs for all 4 Unchained classes and
 * all 10 Prestige Classes so commit resolution resolves directly to native packs.
 */
export const WAVE_A_CLASS_PACK_UUIDS: Readonly<Record<string, string>> = Object.freeze({
  unchained_barbarian: "Compendium.pf1-next.classes.Item.W3EjUgYLJ1D9qDKw",
  unchained_monk: "Compendium.pf1-next.classes.Item.5mQIOIw4hDhlREPo",
  unchained_rogue: "Compendium.pf1-next.classes.Item.5tsZI6zk29yX1ckA",
  unchained_summoner: "Compendium.pf1-next.classes.Item.5iDrtRQMuIhLymUA",
  arcane_trickster: "Compendium.pf1-next.classes.Item.asv6Vef4UdFv9CK7",
  assassin: "Compendium.pf1-next.classes.Item.BN0iSbsSYBKpFcV1",
  dragon_disciple: "Compendium.pf1-next.classes.Item.z7pIxYW43EaQPzq8",
  duelist: "Compendium.pf1-next.classes.Item.pwp6SiRU8fuwFDlr",
  eldritch_knight: "Compendium.pf1-next.classes.Item.ReubY7PMB2jKGtLf",
  hellknight: "Compendium.pf1-next.classes.Item.Q5JojcejoJ7d1E86",
  horizon_walker: "Compendium.pf1-next.classes.Item.qqWGtgvUFnh9KXxU",
  mystic_theurge: "Compendium.pf1-next.classes.Item.kreXVm0yMgxCAILy",
  shadowdancer: "Compendium.pf1-next.classes.Item.pypfeOqCgVBOejZX",
  stalwart_defender: "Compendium.pf1-next.classes.Item.v4ts0K4OiHsH4TYj",
});

export interface PrestigePackAbilitySpec {
  readonly level: number;
  readonly uuid: string;
  readonly name: string;
  readonly tag: string;
}

/**
 * Exact Wave A `packs/class-abilities/*.yaml` supplements linked by each of the
 * 10 Prestige Classes (`packs/classes/*.yaml` `links.supplements`).
 */
export const PRESTIGE_CLASS_ABILITIES_MANIFEST: Readonly<Record<string, readonly PrestigePackAbilitySpec[]>> =
  Object.freeze({
    arcane_trickster: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.gqH9ftrFYn07DiFC", name: "Ranged Legerdemain", tag: "rangedLegerdemain" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.sWvG2ksgBWOOK8zb", name: "Sneak Attack (AT)", tag: "sneakAttackAt" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.UOaryGjvHueaXbQY", name: "Impromptu Sneak Attack", tag: "impromptuSneakAttack" },
      { level: 5, uuid: "Compendium.pf1-next.class-abilities.Item.iXYUJqBkebbocVqn", name: "Tricky Spells", tag: "trickySpells" },
      { level: 10, uuid: "Compendium.pf1-next.class-abilities.Item.r25Fa3dUO5iOWaci", name: "Surprise Spells", tag: "surpriseSpells" },
    ]),
    assassin: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.4vfFKmQqnMgN4MxG", name: "Death Attack", tag: "deathAttack" },
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.A54sLfcyoR5HGNbP", name: "Poison Use", tag: "poisonUse" },
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.xY12ZvXpPPzfHTzM", name: "Sneak Attack (ASN)", tag: "sneakAttackAsn" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.7WaQxnVaaoL4AGr8", name: "Uncanny Dodge", tag: "uncannyDodge" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.H234FwVkpLGSbiiu", name: "Save Bonus against Poison", tag: "saveBonusAgainstPoisonAsn" },
      { level: 5, uuid: "Compendium.pf1-next.class-abilities.Item.ZfnHhhTFQVo0Lj4P", name: "Improved Uncanny Dodge", tag: "improvedUncannyDodge" },
      { level: 8, uuid: "Compendium.pf1-next.class-abilities.Item.x5saFjs2SuFBLFZe", name: "Hide in Plain Sight (ASN)", tag: "hideInPlainSightAsn" },
      { level: 10, uuid: "Compendium.pf1-next.class-abilities.Item.b3WjuG7uB3iv1YJ8", name: "Angel of Death", tag: "angelOfDeath" },
    ]),
    dragon_disciple: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.GxjgVZuQlQCkXh3L", name: "Blood of Dragons", tag: "bloodOfDragons" },
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.okjQ77jSa3ZCywD5", name: "Natural Armor Increase", tag: "naturalArmorIncreaseDd" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.MnM4XxtBoVRlkLNw", name: "Ability Boost (DD)", tag: "abilityBoostDd" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.TCZ54c5RIOXPCNaw", name: "Dragon Bite", tag: "dragonBiteDd" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.3NoSpB82LTmE5aTu", name: "Breath Weapon (DD)", tag: "breathWeaponDd" },
      { level: 5, uuid: "Compendium.pf1-next.class-abilities.Item.VlNI5yLtcwzciTYx", name: "Blindsense (DD)", tag: "blindsenseDd" },
      { level: 7, uuid: "Compendium.pf1-next.class-abilities.Item.WAWmAfco2jBbkKr0", name: "Dragon Form (DD)", tag: "dragonFormDd" },
    ]),
    duelist: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.pfDyCIrkgu01QUBl", name: "Precise Strike (DUE)", tag: "preciseStrikeDue" },
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.slkhahdUVIOO2T69", name: "Canny Defense", tag: "cannyDefense" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.aEHy8xQ3embz6YTc", name: "Improved Reaction", tag: "improvedReaction" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.n76xySnThiCe1Bx3", name: "Parry (DUE)", tag: "parryDue" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.bf0IpkTRQLLAUuoK", name: "Enhanced Mobility", tag: "enhancedMobility" },
      { level: 5, uuid: "Compendium.pf1-next.class-abilities.Item.duNhQQIdQ32QiAWU", name: "Riposte (DUE)", tag: "riposteDue" },
      { level: 7, uuid: "Compendium.pf1-next.class-abilities.Item.dMbujkLYK3vWC4pB", name: "Elaborate Defense", tag: "elaborateDefense" },
    ]),
    eldritch_knight: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.3SZqCUNrp2HWHuhz", name: "Bonus Combat Feat (EK)", tag: "bonusCombatFeatEk" },
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.DIjGGbp14Z9JVRRC", name: "Diverse Training", tag: "diverseTraining" },
      { level: 10, uuid: "Compendium.pf1-next.class-abilities.Item.jt8On30RNz0Cd0Ci", name: "Spell Critical", tag: "spellCritical" },
    ]),
    hellknight: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.6QYWxa2kGlRlRg5X", name: "Detect Chaos", tag: "detectChaosHk" },
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.9Us43XsCkSCnUIM7", name: "Aura of Law", tag: "auraOfLawHk" },
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.kxAi5fSWizpfE4vY", name: "Smite Chaos", tag: "smiteChaos" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.4hETcedcf0hpm7oC", name: "Discern Lies (Iron Knight)", tag: "discernLiesHk" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.pUO9Nn5TiAThJP5g", name: "Iron Knight Armor", tag: "ironKnightArmor" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.PFv0rXXqybhqKYYo", name: "Force of Will (Iron Knight)", tag: "forceOfWillHk" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.tV96T9shWgXEmYdi", name: "Order Disciplines", tag: "orderDisciplines" },
      { level: 9, uuid: "Compendium.pf1-next.class-abilities.Item.emhVRywZKJhIDGib", name: "Infernal Armor", tag: "infernalArmor" },
    ]),
    horizon_walker: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.l0fOhTxi2Rme5T7Z", name: "Favored Terrain (HW)", tag: "favoredTerrainHw" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.usCjK4ug98hBUFHZ", name: "Terrain Mastery (HW)", tag: "terrainMasteryHw" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.zxKQETM0tALg77LB", name: "Terrain Dominance", tag: "terrainDominance" },
      { level: 10, uuid: "Compendium.pf1-next.class-abilities.Item.SvyznZk8H87KDa3L", name: "Master of All Lands", tag: "masterOfAllLands" },
    ]),
    mystic_theurge: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.56KbC0l1vRlrtkem", name: "Combined Spells", tag: "combinedSpells" },
      { level: 10, uuid: "Compendium.pf1-next.class-abilities.Item.TBEYCyLcTR5oJITs", name: "Spell Synthesis", tag: "spellSynthesis" },
    ]),
    shadowdancer: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.vfHfbU8054xqvz4K", name: "Hide in Plain Sight (SD)", tag: "hideInPlainSightSd" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.7WaQxnVaaoL4AGr8", name: "Uncanny Dodge", tag: "uncannyDodge" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.KQYCRLEdD4bGA5ak", name: "Evasion", tag: "evasion" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.p9koG7J03jg4WmyX", name: "Darkvision (SD)", tag: "darkvisionSd" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.ajANy4UICi3LcRpM", name: "Summon Shadow", tag: "summonShadow" },
      { level: 4, uuid: "Compendium.pf1-next.class-abilities.Item.hDrsGBv7qSuDf93e", name: "Shadow Jump", tag: "shadowJump" },
      { level: 5, uuid: "Compendium.pf1-next.class-abilities.Item.ZfnHhhTFQVo0Lj4P", name: "Improved Uncanny Dodge", tag: "improvedUncannyDodge" },
      { level: 7, uuid: "Compendium.pf1-next.class-abilities.Item.yPccV66H2s3uM0wA", name: "Slippery Mind", tag: "slipperyMind" },
    ]),
    stalwart_defender: Object.freeze([
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.RS93O0xYUXMKsznd", name: "AC Bonus (SDEF)", tag: "acBonusSdef" },
      { level: 1, uuid: "Compendium.pf1-next.class-abilities.Item.XUrjZ0gSC9gUxOIM", name: "Defensive Stance", tag: "defensiveStance" },
      { level: 2, uuid: "Compendium.pf1-next.class-abilities.Item.f1DlE5AV9dIdSZCu", name: "Defensive Powers", tag: "defensivePowers" },
      { level: 3, uuid: "Compendium.pf1-next.class-abilities.Item.7WaQxnVaaoL4AGr8", name: "Uncanny Dodge", tag: "uncannyDodge" },
      { level: 5, uuid: "Compendium.pf1-next.class-abilities.Item.6p6aRXir6fLHxtau", name: "Damage Reduction (SDEF)", tag: "damageReductionSdef" },
      { level: 7, uuid: "Compendium.pf1-next.class-abilities.Item.ZfnHhhTFQVo0Lj4P", name: "Improved Uncanny Dodge", tag: "improvedUncannyDodge" },
      { level: 8, uuid: "Compendium.pf1-next.class-abilities.Item.dS7M0CmG9odBM5ZD", name: "Mobile Defense", tag: "mobileDefense" },
    ]),
  });

/**
 * Computes exact RAW Prestige Class spellcasting advancement levels per bound base class
 * (including dual arcane+divine binding for Mystic Theurge and Prestigious Spellcaster recovery).
 */
export function computePrestigeSpellbookAdvancements(
  builderState: CharacterBuilderState,
): Readonly<Record<string, number>> {
  const totals: Record<string, number> = {};
  const prestigeLevels = builderState.prestigeClassLevels ?? {};
  const targets = builderState.prestigeCastingTargets ?? {};
  const favoredId = builderState.favoredPrestigeClassId
    ? normalizePrestigeClassId(builderState.favoredPrestigeClassId)
    : null;
  const ownedFeatIds = new Set(
    (builderState.selectedFeats ?? []).map((f) => normalizeFeatId(f.featId)),
  );
  const canRecoverDeadLevels =
    ownedFeatIds.has("feat:favored_prestige_class")
    && ownedFeatIds.has("feat:prestigious_spellcaster");
  const psCount = canRecoverDeadLevels
    ? Math.max(0, Math.floor(Number(builderState.prestigiousSpellcasterCount ?? 0)))
    : 0;

  for (const [rawId, rawLvl] of Object.entries(prestigeLevels)) {
    const pId = normalizePrestigeClassId(rawId);
    const takenLevel = Math.floor(Number(rawLvl));
    if (!pId || !Number.isFinite(takenLevel) || takenLevel <= 0) continue;
    const spec = PRESTIGE_CLASS_CATALOG[pId];
    if (!spec || spec.castingMode === "none") continue;

    const clampedLvl = Math.min(spec.maxLevels, takenLevel);
    const baseAdv = spec.castingAdvancementLevels.filter((lv) => lv <= clampedLvl).length;
    const deadTaken = spec.deadLevels.filter((lv) => lv <= clampedLvl).length;
    const recovered = favoredId === pId ? Math.min(psCount, deadTaken) : 0;
    const totalAdv = baseAdv + recovered;
    if (totalAdv <= 0) continue;

    const rawTarget = String(targets[pId] ?? targets[rawId] ?? "").trim();
    const targetTags = rawTarget
      .split(",")
      .map((s) => normalizeClassTag(s))
      .filter((s) => s.length > 0);
    const uniqueTargets = [...new Set(targetTags)];
    if (spec.castingMode === "dual_arcane_divine") {
      for (const t of uniqueTargets.slice(0, 2)) {
        totals[t] = (totals[t] ?? 0) + totalAdv;
      }
    } else if (uniqueTargets.length >= 1) {
      const t = uniqueTargets[0]!;
      totals[t] = (totals[t] ?? 0) + totalAdv;
    }
  }
  return totals;
}

const BUILDER_COMMIT_QUEUES = new Map<string, Promise<unknown>>();

function withBuilderCommitLock<T>(actorKey: string, task: () => Promise<T>): Promise<T> {
  const prev = BUILDER_COMMIT_QUEUES.get(actorKey) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.catch(() => undefined).then(() => gate);
  BUILDER_COMMIT_QUEUES.set(actorKey, tail);

  return prev
    .catch(() => undefined)
    .then(async () => {
      try {
        return await task();
      } finally {
        release();
        if (BUILDER_COMMIT_QUEUES.get(actorKey) === tail) {
          BUILDER_COMMIT_QUEUES.delete(actorKey);
        }
      }
    });
}

function isSafeKey(key: string): boolean {
  return key.length > 0 && !UNSAFE_KEYS.has(key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => sanitizeValue(v, depth + 1));
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (!isSafeKey(k)) continue;
    out[k] = sanitizeValue(v, depth + 1);
  }
  return out;
}

function cloneRecord(obj: unknown): Record<string, unknown> {
  try {
    return sanitizeValue(structuredClone(obj)) as Record<string, unknown>;
  } catch {
    return sanitizeValue(JSON.parse(JSON.stringify(obj ?? {}))) as Record<string, unknown>;
  }
}

function getNestedValue(root: unknown, dotPath: string): unknown {
  const parts = dotPath.split(".");
  let cur: unknown = root;
  for (const part of parts) {
    if (!isSafeKey(part) || cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function getActorFlag(actor: LiveActorLike | null | undefined, scope: string, key: string): unknown {
  if (!actor) return undefined;
  if (typeof actor.getFlag === "function") {
    const val = actor.getFlag(scope, key);
    if (val !== undefined) return val;
  }
  return actor.flags?.[scope]?.[key];
}

function getActorItems(actor: LiveActorLike | null | undefined): LiveActorItemLike[] {
  return actor?.items ? Array.from(actor.items) : [];
}

function normalizeNameKey(raw: string): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, " ");
}

function canonicalClassTag(raw: string): string {
  return normalizeClassTag(String(raw ?? ""));
}

function getPf1SkillPath(rawKey: string): string | null {
  const trimmed = String(rawKey ?? "").trim();
  if (!trimmed || !isSafeKey(trimmed)) return null;
  const mapped = BUILDER_TO_PF1_SKILL_PATH[trimmed.toLowerCase()];
  if (mapped) return mapped;
  // Support custom or already-v14 keys cleanly while rejecting unsafe path segments
  const segments = trimmed.split(".");
  if (segments.some((s) => !isSafeKey(s) || !/^[a-zA-Z0-9_]+$/.test(s))) return null;
  return trimmed;
}

function resolvePrimarySpellbookKey(actor: ExtendedLiveActorLike, explicitKey?: string): string {
  if (explicitKey && isSafeKey(explicitKey)) return explicitKey;
  const items = getActorItems(actor);
  const spellcastingItem = items.find((i) => i.type === "spellcasting");
  if (spellcastingItem) {
    const sysRec = spellcastingItem.system as Record<string, unknown> | undefined;
    const id = typeof sysRec?.identifier === "string" && sysRec.identifier.trim().length > 0
      ? sysRec.identifier.trim()
      : spellcastingItem.id;
    if (id && isSafeKey(id)) return id;
  }
  const books = actor.system?.attributes?.spells?.spellbooks;
  if (books && typeof books === "object") {
    if (books.primary && books.primary.inUse !== false) return "primary";
    for (const [key, book] of Object.entries(books)) {
      if (isSafeKey(key) && book && typeof book === "object" && book.inUse !== false) return key;
    }
  }
  return "primary";
}

function extractItemPf1NextFlags(item: LiveActorItemLike): Record<string, unknown> {
  const raw = item.flags?.["pf1-next"];
  return isPlainObject(raw) ? raw : {};
}

function extractExistingChoices(actor: LiveActorLike): { hadPrevious: boolean; choices: Record<string, string> } {
  const raw = getActorFlag(actor, "pf1-next", "choices");
  if (!isPlainObject(raw)) {
    return { hadPrevious: false, choices: {} };
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isSafeKey(k) || typeof v !== "string") continue;
    out[k] = v;
  }
  return { hadPrevious: true, choices: out };
}

function serializeItemForBackup(item: LiveActorItemLike): Record<string, unknown> {
  if (typeof item.toObject === "function") {
    const full = cloneRecord(item.toObject());
    full._id = item.id;
    return full;
  }
  return {
    _id: item.id,
    name: item.name,
    type: item.type,
    system: cloneRecord(item.system ?? {}),
    flags: cloneRecord(item.flags ?? {}),
  };
}

function sanitizeAbpSelectionsForFlag(raw?: ActorAbpSelections | null): Record<string, unknown> {
  const src = raw ?? DEFAULT_ACTOR_ABP_SELECTIONS;
  const out: Record<string, unknown> = {
    mentalProwess: Array.isArray(src.mentalProwess) ? [...src.mentalProwess] : [],
    physicalProwess: Array.isArray(src.physicalProwess) ? [...src.physicalProwess] : [],
    intProwessSkills: Array.isArray(src.intProwessSkills) ? [...src.intProwessSkills] : [],
    armorAttunement: {
      mode: src.armorAttunement?.mode === "split" ? "split" : "single",
      primaryItemId: src.armorAttunement?.primaryItemId ?? null,
      secondaryItemId: src.armorAttunement?.secondaryItemId ?? null,
      attuneClothing: src.armorAttunement?.attuneClothing === true,
    },
    weaponAttunement: {
      mode: src.weaponAttunement?.mode === "split" ? "split" : "single",
      primaryItemId: src.weaponAttunement?.primaryItemId ?? null,
      secondaryItemId: src.weaponAttunement?.secondaryItemId ?? null,
      weaponTypeGroup: src.weaponAttunement?.weaponTypeGroup ?? null,
      naturalTypes: Array.isArray(src.weaponAttunement?.naturalTypes)
        ? [...src.weaponAttunement.naturalTypes]
        : [],
    },
    legendaryGifts: Array.isArray(src.legendaryGifts)
      ? src.legendaryGifts.map((g) => ({
          giftId: g.giftId,
          ...(g.target ? { target: g.target } : {}),
        }))
      : [],
    pendingAttunement: src.pendingAttunement ? sanitizeValue(src.pendingAttunement) : null,
  };
  if (src.unifiedProwess && Object.keys(src.unifiedProwess).length > 0) {
    out.unifiedProwess = sanitizeValue(src.unifiedProwess);
  }
  return sanitizeValue(out) as Record<string, unknown>;
}

function buildDefaultBuildPlan(state: CharacterBuilderState, finalized: FinalizedBuilderActorSpec): Record<string, unknown> {
  const abpConfig = normalizeAbpConfig(state.abpConfig ?? finalized.abpConfig);
  const abpActive = abpConfig.mode !== "disabled";
  return {
    name: finalized.name,
    rulesetVariant: finalized.rulesetVariant,
    abilityGenMode: state.abilityGenMode,
    exClassPolicy: state.exClassPolicy,
    useFractionalBaseBonuses: state.useFractionalBaseBonuses,
    pointBuyBudget: state.pointBuyBudget,
    baseAbilities: { ...state.baseAbilities },
    levelAbilityIncreases: { ...state.levelAbilityIncreases },
    alignment: finalized.alignment,
    raceId: finalized.raceId,
    raceName: finalized.raceName,
    racialAbilityBonus: state.racialAbilityBonus ?? null,
    selectedAlternateRacialTraitIds: [...(state.selectedAlternateRacialTraitIds ?? [])],
    selectedCharacterTraitIds: [...(state.selectedCharacterTraitIds ?? [])],
    drawbackCount: state.drawbackCount ?? 0,
    prestigeClassLevels: sanitizeValue(state.prestigeClassLevels ?? {}) as Record<string, number>,
    prestigeCastingTargets: sanitizeValue(state.prestigeCastingTargets ?? {}) as Record<string, string>,
    favoredPrestigeClassId: state.favoredPrestigeClassId ?? null,
    prestigiousSpellcasterCount: state.prestigiousSpellcasterCount ?? 0,
    vigilanteSpecialization: state.vigilanteSpecialization ?? "stalker",
    startingClassTag: state.startingClassTag ?? state.primaryClassTag,
    favoredClassTag: state.favoredClassTag ?? null,
    favoredClassBonus: state.favoredClassBonus ?? "none",
    useBackgroundSkills: Boolean(state.useBackgroundSkills),
    roleOverride: state.roleOverride ?? null,
    classLevels: { ...state.classLevels },
    activeArchetypeIds: [...state.activeArchetypeIds],
    selectedFeats: state.selectedFeats.map((f) => ({
      pickId: f.pickId,
      featId: f.featId,
      name: f.name,
      takenLevel: f.takenLevel,
      ...(f.choiceValue ? { choiceValue: f.choiceValue } : {}),
    })),
    choiceSelections: sanitizeValue(state.choiceSelections) as Record<string, string>,
    skillRanks: sanitizeValue(state.skillRanks) as Record<string, number>,
    selectedSpellIds: [...state.selectedSpellIds],
    ...(abpActive
      ? {
          abpConfig: sanitizeValue(abpConfig),
          abpSelections: sanitizeAbpSelectionsForFlag(finalized.abpSelections ?? state.abpSelections),
        }
      : {}),
  };
}

function emptySummary(): BuilderCommitOutcome["summary"] {
  return {
    raceCreated: 0,
    raceReplaced: 0,
    classesCreated: 0,
    classesUpdated: 0,
    classAbilitiesCreated: 0,
    spellbooksAdvanced: 0,
    featsCreated: 0,
    featsSkipped: 0,
    traitsCreated: 0,
    spellsCreated: 0,
    spellsSkipped: 0,
    skillsUpdated: 0,
    choicesPersisted: 0,
    archetypesPending: false,
    archetypesSuppressed: 0,
    archetypesDelayed: 0,
    archetypesCreated: 0,
    archetypesSynced: false,
  };
}

function matchesExistingFeat(
  existing: LiveActorItemLike,
  feat: FinalizedFeatSpec,
  normFeatId: string,
  hasMultiplePicksOfSameFeat: boolean,
): boolean {
  if (existing.type !== "feat") return false;
  const flags = extractItemPf1NextFlags(existing);
  const existingPickId = typeof flags.pickId === "string" ? flags.pickId : "";
  if (existingPickId && feat.pickId && existingPickId === feat.pickId) return true;

  const existingCompiledId = typeof flags.compiledId === "string" ? normalizeFeatId(flags.compiledId) : "";
  const existingTag = typeof existing.system?.tag === "string" ? normalizeFeatId(existing.system.tag) : "";
  const existingChoice = typeof flags.choiceValue === "string" ? normalizeNameKey(flags.choiceValue) : "";
  const existingName = normalizeNameKey(existing.name);
  const targetAdjustedName = normalizeNameKey(feat.adjustedName);
  const targetBaseName = normalizeNameKey(feat.name);
  const targetChoice = typeof feat.choiceValue === "string" ? normalizeNameKey(feat.choiceValue) : "";

  // Exact adjusted-name match (handles "Weapon Focus (Longsword)" vs "Weapon Focus (Shortbow)")
  if (targetChoice && existingName === targetAdjustedName) return true;
  if (targetChoice && (existingCompiledId === normFeatId || existingTag === normFeatId)) {
    if (existingChoice && existingChoice === targetChoice) return true;
    // Only collide an un-scoped existing feat if this feat was NOT picked multiple times with distinct choices
    if (!existingChoice && !hasMultiplePicksOfSameFeat && existingName === targetBaseName) return true;
    return false;
  }
  if (!targetChoice) {
    if (existingCompiledId === normFeatId || existingTag === normFeatId) return true;
    if (existingName === targetBaseName || existingName === targetAdjustedName) return true;
  }
  return false;
}

function matchesExistingRace(existing: LiveActorItemLike, raceId: string, raceName: string): boolean {
  if (existing.type !== "race") return false;
  const flags = extractItemPf1NextFlags(existing);
  const normTargetId = raceId.trim().toLowerCase();
  const normTargetName = normalizeNameKey(raceName);
  const existingCompiled = typeof flags.compiledId === "string" ? flags.compiledId.trim().toLowerCase() : "";
  const existingTag = typeof existing.system?.tag === "string" ? existing.system.tag.trim().toLowerCase() : "";
  if (existingCompiled && (existingCompiled === normTargetId || existingCompiled === `race:${normTargetId}`)) return true;
  if (existingTag && existingTag === normTargetId) return true;
  return normalizeNameKey(existing.name) === normTargetName;
}

function matchesExistingClass(existing: LiveActorItemLike, classTag: string, className: string): boolean {
  if (existing.type !== "class") return false;
  const normTarget = canonicalClassTag(classTag);
  const flags = extractItemPf1NextFlags(existing);
  const existingCompiled = typeof flags.compiledId === "string" ? canonicalClassTag(flags.compiledId) : "";
  const existingTag = canonicalClassTag(existing.system?.tag || "");
  if (existingCompiled && existingCompiled === normTarget) return true;
  if (existingTag && existingTag === normTarget) return true;
  return canonicalClassTag(existing.name) === normTarget || normalizeNameKey(existing.name) === normalizeNameKey(className);
}

function matchesExistingSpell(existing: LiveActorItemLike, spell: FinalizedSpellSpec): boolean {
  if (existing.type !== "spell") return false;
  const flags = extractItemPf1NextFlags(existing);
  const normTargetId = spell.spellId.trim().toLowerCase();
  const existingCompiled = typeof flags.compiledId === "string" ? flags.compiledId.trim().toLowerCase() : "";
  const existingSpellId = typeof flags.spellId === "string" ? flags.spellId.trim().toLowerCase() : "";
  const existingTag = typeof existing.system?.tag === "string" ? existing.system.tag.trim().toLowerCase() : "";
  if (existingCompiled && existingCompiled === normTargetId) return true;
  if (existingSpellId && existingSpellId === normTargetId) return true;
  if (existingTag && existingTag === normTargetId) return true;
  return normalizeNameKey(existing.name) === normalizeNameKey(spell.name);
}

/* -------------------------------------------------------------------------- */
/*  Default Structured Item Payload Builder (With Optional `fromUuid`)        */
/* -------------------------------------------------------------------------- */

function toValidChangeKey(rawId: string, fallbackIdx: number): string {
  const clean = rawId.replaceAll(/[^a-zA-Z0-9]/g, "");
  if (clean.length >= 8) return clean.slice(0, 16);
  return `rc${String(fallbackIdx).padStart(2, "0")}${clean}`.padEnd(8, "x").slice(0, 16);
}

function normalizeChangesToRecord(raw: unknown): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 1) {
      const entry = raw[i];
      if (!isPlainObject(entry)) continue;
      const key = toValidChangeKey(String(entry._id ?? `chg${i}`), i);
      out[key] = { ...entry, _id: key };
    }
  } else if (isPlainObject(raw)) {
    let idx = 0;
    for (const [k, entry] of Object.entries(raw)) {
      if (!isSafeKey(k) || !isPlainObject(entry)) continue;
      const key = toValidChangeKey(String(entry._id ?? k), idx);
      out[key] = { ...entry, _id: key };
      idx += 1;
    }
  }
  return out;
}

function buildRacialAbilityChangesAndRules(
  raceDef: BuilderRaceDefinition | undefined,
  racialAbilityBonus: AbilityKey | null | undefined,
  includeFixedMods: boolean,
): {
  readonly changes: Record<string, Record<string, unknown>>;
  readonly rules: PF1RuleElementSource[];
} {
  const changes: Record<string, Record<string, unknown>> = {};
  const rules: PF1RuleElementSource[] = [];
  const raceSlug = raceDef?.slug ?? raceDef?.id ?? "race";
  const raceName = raceDef?.name ?? "Race";

  if (includeFixedMods && raceDef?.abilityMods) {
    let idx = 0;
    for (const [abKey, rawMod] of Object.entries(raceDef.abilityMods)) {
      const mod = Math.trunc(Number(rawMod) || 0);
      if (!mod) continue;
      const key = toValidChangeKey(`race${abKey}mod`, idx);
      changes[key] = {
        _id: key,
        formula: String(mod),
        value: mod,
        target: abKey,
        type: "racial",
        operator: "add",
      };
      rules.push({
        key: "FlatModifier",
        id: `race-${raceSlug}-ability-${abKey}`,
        selector: abKey,
        value: mod,
        bonusType: "racial",
        sourceTag: `race:${raceSlug}:${abKey}`,
        label: `${raceName} (${abKey.toUpperCase()})`,
      });
      idx += 1;
    }
  }

  if (raceDef && raceDef.flexibleBonusCount > 0 && racialAbilityBonus && ABILITY_KEYS.includes(racialAbilityBonus)) {
    const key = "raceflex";
    changes[key] = {
      _id: key,
      formula: "2",
      value: 2,
      target: racialAbilityBonus,
      type: "racial",
      operator: "add",
    };
    rules.push({
      key: "FlatModifier",
      id: `race-${raceSlug}-flex-ability`,
      selector: racialAbilityBonus,
      value: 2,
      bonusType: "racial",
      sourceTag: `race:${raceSlug}:flexible-${racialAbilityBonus}`,
      label: `${raceName} Flexible +2 (${racialAbilityBonus.toUpperCase()})`,
    });
  }

  return { changes, rules };
}

function buildBasePf1NextFlags(req: BuilderItemResolutionRequest): Record<string, unknown> {
  const base: Record<string, unknown> = {
    builderManaged: true,
    compiledId: req.id,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    ...(req.uuid ? { sourceUuid: req.uuid } : {}),
  };
  if (req.kind === "class" && req.tag) {
    base.classTag = req.tag;
    if (req.isPrestige) base.isPrestige = true;
  } else if (req.kind === "class-ability") {
    if (req.prestigeClassTag) base.prestigeClassTag = req.prestigeClassTag;
    if (req.level !== undefined) base.unlockedAtLevel = req.level;
    if (req.rules && req.rules.length > 0) {
      base.rules = sanitizeValue(req.rules);
    }
  } else if (req.kind === "feat" && req.featSpec) {
    base.pickId = req.featSpec.pickId;
    if (req.choiceValue) base.choiceValue = req.choiceValue;
    if (Object.keys(req.featSpec.choiceSelections).length > 0) {
      base.choices = sanitizeValue(req.featSpec.choiceSelections);
    }
    if (req.rules && req.rules.length > 0) {
      base.rules = sanitizeValue(req.rules);
    }
  } else if (req.kind === "racial-trait" || req.kind === "trait") {
    base.sourceId = req.id;
    base.traitKind = req.traitKind ?? (req.kind === "racial-trait" ? "alternate_racial_trait" : "character_trait");
    if (req.traitCategory) base.traitCategory = req.traitCategory;
    if (req.rules && req.rules.length > 0) {
      base.rules = sanitizeValue(req.rules);
    }
  } else if (req.kind === "spell") {
    base.spellId = req.id;
  } else if (req.kind === "race" && req.raceDef) {
    base.raceId = req.raceDef.id;
    base.racialAbilityBonus = req.racialAbilityBonus ?? null;
  }
  return base;
}

function buildDefaultItemPayload(req: BuilderItemResolutionRequest): Record<string, unknown> {
  const pf1NextFlags = buildBasePf1NextFlags(req);

  if (req.kind === "race") {
    const race = req.raceDef;
    const { changes, rules } = buildRacialAbilityChangesAndRules(race, req.racialAbilityBonus, true);
    if (rules.length > 0) {
      pf1NextFlags.rules = sanitizeValue(rules);
    }
    return {
      name: req.name,
      type: "race",
      system: {
        tag: req.tag ?? req.id,
        size: race?.size ?? "med",
        ...(Object.keys(changes).length > 0 ? { changes } : {}),
        description: {
          value: race ? `<p>${race.name} (${race.speedFt} ft.)</p>` : "",
        },
      },
      flags: { "pf1-next": pf1NextFlags },
    };
  }

  if (req.kind === "class") {
    if (req.prestigeDef) {
      const p = req.prestigeDef;
      return {
        name: req.name,
        type: "class",
        system: {
          tag: req.tag ?? p.id,
          subType: "prestige",
          level: Math.max(1, Math.min(p.maxLevels, Math.floor(Number(req.level ?? 1)))),
          hd: p.hitDie,
          bab: p.babRate,
          savingThrows: {
            fort: { value: p.fortRate === "good" ? "high" : "low" },
            ref: { value: p.refRate === "good" ? "high" : "low" },
            will: { value: p.willRate === "good" ? "high" : "low" },
          },
          skillsPerLevel: p.skillsPerLevel,
        },
        flags: { "pf1-next": pf1NextFlags },
      };
    }
    const cls = req.classDef;
    const bab = cls?.babRate ?? "med";
    const fort = cls?.goodSaves.fort ? "high" : "low";
    const ref = cls?.goodSaves.ref ? "high" : "low";
    const will = cls?.goodSaves.will ? "high" : "low";
    return {
      name: req.name,
      type: "class",
      system: {
        tag: req.tag ?? req.id,
        subType: "base",
        level: Math.max(1, Math.min(20, Math.floor(Number(req.level ?? 1)))),
        hd: cls?.hd ?? 8,
        bab,
        savingThrows: {
          fort: { value: fort },
          ref: { value: ref },
          will: { value: will },
        },
        skillsPerLevel: cls?.skillsPerLevel ?? 2,
      },
      flags: { "pf1-next": pf1NextFlags },
    };
  }

  if (req.kind === "class-ability") {
    return {
      name: req.name,
      type: "feat",
      system: {
        subType: "classFeat",
        tag: req.tag ?? req.id,
        ...(req.prestigeClassName ? { associations: { classes: [req.prestigeClassName] } } : {}),
      },
      flags: { "pf1-next": pf1NextFlags },
    };
  }

  if (req.kind === "feat") {
    return {
      name: req.featSpec?.adjustedName ?? req.name,
      type: "feat",
      system: {
        subType: "feat",
        tag: req.tag ?? req.id,
      },
      flags: { "pf1-next": pf1NextFlags },
    };
  }

  if (req.kind === "racial-trait" || req.kind === "trait") {
    return {
      name: req.name,
      type: "feat",
      system: {
        subType: req.kind === "racial-trait" ? "racial" : "trait",
        tag: req.tag ?? req.id,
      },
      flags: { "pf1-next": pf1NextFlags },
    };
  }

  // Spell (strict PF1e v14 SpellModel: no subType/tag/spellbook; 3-letter school; preparation { value, max })
  const rawSpellLvl = Number(req.level);
  const safeSpellLvl = Number.isFinite(rawSpellLvl) ? Math.max(0, Math.min(9, Math.floor(rawSpellLvl))) : 1;
  return {
    name: req.name,
    type: "spell",
    system: {
      level: safeSpellLvl,
      school: normalizeSpellSchoolCode(req.school),
      profile: req.spellbook ?? "primary",
      preparation: {
        value: 0,
        max: 0,
      },
    },
    flags: { "pf1-next": pf1NextFlags },
  };
}

function finalizeItemPayload(
  rawPayload: Record<string, unknown>,
  req: BuilderItemResolutionRequest,
): Record<string, unknown> {
  const sanitized = cloneRecord(rawPayload);
  delete sanitized._id;

  // Enforce strict flags["pf1-next"] provenance and NEVER write flags.pf1
  const rawFlags = isPlainObject(sanitized.flags) ? sanitized.flags : {};
  const nextFlags: Record<string, unknown> = {};
  for (const [scope, scopeVal] of Object.entries(rawFlags)) {
    if (scope === "pf1" || !isSafeKey(scope)) continue;
    nextFlags[scope] = sanitizeValue(scopeVal);
  }
  const existingPf1Next = isPlainObject(nextFlags["pf1-next"])
    ? (nextFlags["pf1-next"] as Record<string, unknown>)
    : {};
  nextFlags["pf1-next"] = {
    ...existingPf1Next,
    ...buildBasePf1NextFlags(req),
  };
  sanitized.flags = nextFlags;

  // Preserve essential live values (level on class, profile/school/prep on spell, adjusted name on feat, racial mods on race)
  if (!sanitized.type) {
    sanitized.type =
      req.kind === "racial-trait" || req.kind === "trait" || req.kind === "class-ability"
        ? "feat"
        : req.kind;
  }
  if (!sanitized.name) sanitized.name = req.featSpec?.adjustedName ?? req.name;
  const sys = isPlainObject(sanitized.system) ? { ...sanitized.system } : {};
  if (req.kind === "class") {
    const maxClassLvl = req.prestigeDef ? req.prestigeDef.maxLevels : 20;
    const rawLvl = Number(req.level ?? sys.level ?? 1);
    sys.level = Number.isFinite(rawLvl) ? Math.max(1, Math.min(maxClassLvl, Math.floor(rawLvl))) : 1;
    if (req.isPrestige || req.prestigeDef) {
      sys.subType = "prestige";
    }
    if (!sys.tag && req.tag) sys.tag = req.tag;
  } else if (req.kind === "class-ability") {
    sanitized.type = "feat";
    if (!sys.subType) sys.subType = "classFeat";
    if (!sys.tag && req.tag) sys.tag = req.tag;
  } else if (req.kind === "spell") {
    const sb = req.spellbook ?? "primary";
    sys.profile = sb;
    delete sys.spellbook;
    delete sys.subType;
    delete sys.tag;
    sys.school = normalizeSpellSchoolCode(req.school ?? sys.school);
    const rawLvl = Number(req.level ?? sys.level ?? 1);
    sys.level = Number.isFinite(rawLvl) ? Math.max(0, Math.min(9, Math.floor(rawLvl))) : 1;
    const rawPrep = isPlainObject(sys.preparation) ? sys.preparation : {};
    const prepVal = Number(rawPrep.value ?? 0);
    const prepMax = Number(rawPrep.max ?? 0);
    sys.preparation = {
      value: Number.isFinite(prepVal) ? Math.max(0, Math.floor(prepVal)) : 0,
      max: Number.isFinite(prepMax) ? Math.max(0, Math.floor(prepMax)) : 0,
    };
  } else if (req.kind === "feat" && req.featSpec) {
    sanitized.name = req.featSpec.adjustedName;
    if (!sys.subType) sys.subType = "feat";
    if (!sys.tag && req.tag) sys.tag = req.tag;
  } else if (req.kind === "racial-trait" || req.kind === "trait") {
    sanitized.type = "feat";
    sys.subType = req.kind === "racial-trait" ? "racial" : "trait";
    if (!sys.tag && req.tag) sys.tag = req.tag;
  } else if (req.kind === "race") {
    delete sys.subType;
    if (!sys.tag && req.tag) sys.tag = req.tag;
    // NEVER strip existing pack `sys.changes` (convert legacy array into v14 TypedObjectField map instead of deleting!)
    const existingChanges = normalizeChangesToRecord(sys.changes);
    const existingTargets = new Set(
      Object.values(existingChanges)
        .filter((c) => typeof c.target === "string")
        .map((c) => String(c.target).toLowerCase()),
    );
    const includeFixed = existingTargets.size === 0;
    const { changes: extraChanges, rules: extraRules } = buildRacialAbilityChangesAndRules(
      req.raceDef,
      req.racialAbilityBonus,
      includeFixed,
    );
    for (const [ck, ch] of Object.entries(extraChanges)) {
      const target = String(ch.target ?? "").toLowerCase();
      if (!existingTargets.has(target)) {
        existingChanges[ck] = ch;
        existingTargets.add(target);
      }
    }
    if (Object.keys(existingChanges).length > 0) {
      sys.changes = existingChanges;
    } else {
      delete sys.changes;
    }
    if (extraRules.length > 0) {
      const pf1NextObj = nextFlags["pf1-next"] as Record<string, unknown>;
      const existingRules = Array.isArray(pf1NextObj.rules) ? [...(pf1NextObj.rules as PF1RuleElementSource[])] : [];
      const seenRuleIds = new Set(existingRules.map((r) => r?.id).filter(Boolean));
      for (const r of extraRules) {
        if (!r.id || !seenRuleIds.has(r.id)) {
          existingRules.push(r);
        }
      }
      pf1NextObj.rules = sanitizeValue(existingRules);
    }
  }
  sanitized.system = sys;
  return sanitized;
}

async function resolvePayloadForRequest(
  req: BuilderItemResolutionRequest,
  customResolver?: ResolveBuilderItemPayload,
  index?: CompiledRuleIndex,
): Promise<Record<string, unknown>> {
  if (typeof customResolver === "function") {
    const resolved = await customResolver(req);
    if (resolved && isPlainObject(resolved)) {
      return finalizeItemPayload(resolved, req);
    }
  }

  const fromUuidFn = (globalThis as {
    fromUuid?: (uuid: string) => Promise<{ toObject?: () => Record<string, unknown> } | null>;
  }).fromUuid;
  if (req.uuid && typeof fromUuidFn === "function") {
    try {
      const doc = await fromUuidFn(req.uuid);
      if (doc && typeof doc.toObject === "function") {
        return finalizeItemPayload(doc.toObject(), req);
      }
    } catch {
      // Fall back cleanly to Tier 1 -> Tier 2 -> Tier 3 content resolver
    }
  }

  // Tier 1 -> Tier 2 -> Tier 3 resolution (supports pf-content fallback with validated system.rules)
  try {
    const resolverKind = req.kind === "class-ability" ? "feat" : req.kind;
    const resolved = await resolveBuilderContentItem(
      {
        kind: resolverKind,
        id: req.id,
        ...(req.tag ? { slug: req.tag } : {}),
        name: req.name,
        ...(req.uuid ? { uuid: req.uuid } : {}),
        ...(req.level === undefined ? {} : { level: req.level }),
        ...(req.school ? { school: req.school } : {}),
        ...(req.featSpec?.choiceSelections && Object.keys(req.featSpec.choiceSelections).length > 0
          ? { choices: req.featSpec.choiceSelections }
          : {}),
        ...(req.rules && req.rules.length > 0 ? { extraRules: req.rules } : {}),
      },
      index ? { compiledIndex: index } : {},
    );
    if (resolved.syntheticFallback && (req.kind === "class" || req.kind === "race" || req.kind === "class-ability")) {
      // Preserve exact classDef/raceDef/class-ability schema on Tier-3 fallback
      return buildDefaultItemPayload(req);
    }
    return finalizeItemPayload(resolved.itemData as Record<string, unknown>, req);
  } catch {
    return buildDefaultItemPayload(req);
  }
}

/* -------------------------------------------------------------------------- */
/*  Pure-TS Diff Planner (`planBuilderActorCommit`)                           */
/* -------------------------------------------------------------------------- */

export function planBuilderActorCommit(
  actorSnapshot: LiveActorLike | null | undefined,
  builderState: CharacterBuilderState,
  options: Pick<BuilderCommitOptions, "index" | "rulesetVariant" | "finalized" | "spellbookKey" | "skipLegalityCheck"> = {},
): BuilderCommitPlan {
  const index = options.index ?? getDefaultCompiledRuleIndex();
  const finalized = options.finalized ?? finalizeBuilderToActorSpec(builderState, index);
  const rulesetVariant = options.rulesetVariant ?? finalized.rulesetVariant;
  const actor = (actorSnapshot ?? {}) as ExtendedLiveActorLike;
  const existingItems = getActorItems(actor);

  const errors: string[] = [];
  const warnings: string[] = [];

  if (!options.skipLegalityCheck && !finalized.legal) {
    for (const reason of finalized.blockingReasons) {
      errors.push(reason);
    }
  }

  // 1. Base abilities + permanent L4/8/12/16/20 ability increases (never derived racial/gear/buff totals!)
  const baseAbilities: Record<AbilityKey, number> = {
    str: 10,
    dex: 10,
    con: 10,
    int: 10,
    wis: 10,
    cha: 10,
  };
  for (const ab of ABILITY_KEYS) {
    const raw = Number(builderState.baseAbilities?.[ab] ?? 10);
    const rawLevelInc = Number(builderState.levelAbilityIncreases?.[ab] ?? 0);
    const levelInc = Number.isFinite(rawLevelInc) && rawLevelInc > 0 ? Math.floor(rawLevelInc) : 0;
    if (!Number.isFinite(raw) || raw < 1 || raw > 50) {
      errors.push(`Invalid base ability score for ${ab.toUpperCase()}: ${String(builderState.baseAbilities?.[ab])}.`);
      baseAbilities[ab] = 10;
    } else {
      baseAbilities[ab] = Math.floor(raw) + levelInc;
    }
  }

  const pf1Alignment = BUILDER_TO_PF1_ALIGNMENT[finalized.alignment] ?? "tn";
  const primarySpellbook = resolvePrimarySpellbookKey(actor, options.spellbookKey);

  const itemsToCreateRequests: BuilderItemResolutionRequest[] = [];
  const itemUpdates: Record<string, unknown>[] = [];
  const updatedItemPriorStates: BuilderItemPriorState[] = [];
  const itemIdsToDelete: string[] = [];

  let raceCreated = 0;
  let raceReplaced = 0;
  let classesCreated = 0;
  let classesUpdated = 0;
  let classAbilitiesCreated = 0;
  let spellbooksAdvanced = 0;
  let featsCreated = 0;
  let featsSkipped = 0;
  let traitsCreated = 0;
  let spellsCreated = 0;
  let spellsSkipped = 0;

  // 2. Race item (idempotent; replace old builder-managed race when changed; sync flexible racial +2 bonus!)
  const raceDef = RACE_BY_ID.get(finalized.raceId.toLowerCase());
  const existingRaces = existingItems.filter((i) => i.type === "race");
  const matchedRace = existingRaces.find((r) => matchesExistingRace(r, finalized.raceId, finalized.raceName));
  if (!matchedRace) {
    const manualRaces = existingRaces.filter((r) => extractItemPf1NextFlags(r).builderManaged !== true);
    const managedRaces = existingRaces.filter((r) => extractItemPf1NextFlags(r).builderManaged === true);
    if (manualRaces.length > 0) {
      warnings.push(
        `Preserved existing custom race item '${manualRaces[0]!.name}' instead of overwriting it with '${finalized.raceName}'.`,
      );
    } else {
      for (const oldRace of managedRaces) {
        itemIdsToDelete.push(oldRace.id);
        raceReplaced += 1;
      }
      itemsToCreateRequests.push({
        kind: "race",
        id: finalized.raceId,
        name: finalized.raceName,
        tag: finalized.raceId,
        rulesetVariant,
        ...(raceDef ? { raceDef } : {}),
        racialAbilityBonus: builderState.racialAbilityBonus ?? null,
      });
      raceCreated += 1;
    }
  } else if (
    extractItemPf1NextFlags(matchedRace).builderManaged === true
    && raceDef
    && raceDef.flexibleBonusCount > 0
  ) {
    const raceFlags = extractItemPf1NextFlags(matchedRace);
    const prevFlex = typeof raceFlags.racialAbilityBonus === "string" ? raceFlags.racialAbilityBonus : null;
    const nextFlex = builderState.racialAbilityBonus ?? null;
    if (prevFlex !== nextFlex) {
      const { changes, rules } = buildRacialAbilityChangesAndRules(raceDef, nextFlex, false);
      const raceSys = (matchedRace.system ?? {}) as Record<string, unknown>;
      const prevChanges = raceSys.changes !== undefined ? cloneRecord({ v: raceSys.changes }).v : null;
      const prevRules = Array.isArray(raceFlags.rules) ? cloneRecord({ v: raceFlags.rules }).v : null;
      const nextChanges = normalizeChangesToRecord(raceSys.changes);
      delete nextChanges.raceflex;
      Object.assign(nextChanges, changes);
      const nextRules = [
        ...(Array.isArray(raceFlags.rules)
          ? (raceFlags.rules as PF1RuleElementSource[]).filter(
              (r) => !String(r?.id ?? "").endsWith("-flex-ability"),
            )
          : []),
        ...rules,
      ];
      itemUpdates.push({
        _id: matchedRace.id,
        "system.changes": nextChanges,
        "flags.pf1-next.racialAbilityBonus": nextFlex,
        "flags.pf1-next.rules": nextRules,
      });
      updatedItemPriorStates.push({
        id: matchedRace.id,
        itemType: "race",
        patch: {
          ...(prevChanges !== null ? { "system.changes": prevChanges } : { "system.-=changes": null }),
          "flags.pf1-next.racialAbilityBonus": prevFlex,
          ...(prevRules !== null ? { "flags.pf1-next.rules": prevRules } : { "flags.pf1-next.-=rules": null }),
        },
      });
    }
  }

  // 3. Base Classes AND Prestige Classes (never delete unrelated custom class items; reconcile removed builder-managed ones)
  const projectedItems: LiveActorItemLike[] = [...existingItems.filter((i) => !itemIdsToDelete.includes(i.id))];
  const matchedClassItemIds = new Set<string>();
  const rawClassEntries = Object.entries(builderState.classLevels ?? {});
  for (const [rawTag, rawLvl] of rawClassEntries) {
    if (!isSafeKey(rawTag)) continue;
    const lvlNum = Number(rawLvl);
    if (!Number.isFinite(lvlNum) || lvlNum <= 0) continue;
    const targetLevel = Math.max(1, Math.min(20, Math.floor(lvlNum)));
    const normTag = normalizeClassTag(rawTag);
    const classDef = CLASS_BY_TAG.get(normTag);
    const className = classDef?.name ?? rawTag.replaceAll(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

    const existingClass = existingItems.find((i) => matchesExistingClass(i, normTag, className));
    if (existingClass) {
      matchedClassItemIds.add(existingClass.id);
      const currentLevel = Math.floor(Number(existingClass.system?.level ?? 0));
      if (currentLevel !== targetLevel) {
        itemUpdates.push({
          _id: existingClass.id,
          "system.level": targetLevel,
        });
        updatedItemPriorStates.push({
          id: existingClass.id,
          itemType: existingClass.type,
          patch: { "system.level": currentLevel },
        });
        classesUpdated += 1;
        const projIdx = projectedItems.findIndex((p) => p.id === existingClass.id);
        if (projIdx >= 0) {
          projectedItems[projIdx] = {
            ...existingClass,
            system: { ...existingClass.system, level: targetLevel },
          };
        }
      }
    } else {
      const packUuid = WAVE_A_CLASS_PACK_UUIDS[normTag];
      itemsToCreateRequests.push({
        kind: "class",
        id: normTag,
        name: className,
        tag: normTag,
        ...(packUuid ? { uuid: packUuid } : {}),
        level: targetLevel,
        rulesetVariant,
        ...(classDef ? { classDef } : {}),
      });
      classesCreated += 1;
      projectedItems.push({
        id: `__projected_class_${normTag}`,
        name: className,
        type: "class",
        system: { tag: normTag, level: targetLevel },
      });
    }
  }

  // 3b. Prestige Classes (`subType: "prestige"`) + Wave A `packs/class-abilities/*.yaml` features
  const matchedPrestigeAbilityIds = new Set<string>();
  const seenPrestigeAbilityKeys = new Set<string>();
  const rawPrestigeEntries = Object.entries(builderState.prestigeClassLevels ?? {});
  for (const [rawPrestigeId, rawLvl] of rawPrestigeEntries) {
    if (!isSafeKey(rawPrestigeId)) continue;
    const pId = normalizePrestigeClassId(rawPrestigeId);
    const lvlNum = Number(rawLvl);
    if (!pId || !Number.isFinite(lvlNum) || lvlNum <= 0) continue;
    const prestigeDef = PRESTIGE_CLASS_CATALOG[pId];
    if (!prestigeDef) continue;
    const targetLevel = Math.max(1, Math.min(prestigeDef.maxLevels, Math.floor(lvlNum)));

    const existingPrestige = existingItems.find((i) => matchesExistingClass(i, pId, prestigeDef.name));
    if (existingPrestige) {
      matchedClassItemIds.add(existingPrestige.id);
      const currentLevel = Math.floor(Number(existingPrestige.system?.level ?? 0));
      const currentSubType = existingPrestige.system?.subType;
      if (currentLevel !== targetLevel || currentSubType !== "prestige") {
        itemUpdates.push({
          _id: existingPrestige.id,
          "system.level": targetLevel,
          "system.subType": "prestige",
        });
        updatedItemPriorStates.push({
          id: existingPrestige.id,
          itemType: existingPrestige.type,
          patch: {
            "system.level": currentLevel,
            ...(currentSubType !== undefined ? { "system.subType": currentSubType } : { "system.-=subType": null }),
          },
        });
        classesUpdated += 1;
        const projIdx = projectedItems.findIndex((p) => p.id === existingPrestige.id);
        if (projIdx >= 0) {
          projectedItems[projIdx] = {
            ...existingPrestige,
            system: { ...existingPrestige.system, level: targetLevel, subType: "prestige" },
          };
        }
      }
    } else {
      const prestigePackUuid = WAVE_A_CLASS_PACK_UUIDS[pId];
      itemsToCreateRequests.push({
        kind: "class",
        id: pId,
        name: prestigeDef.name,
        tag: pId,
        ...(prestigePackUuid ? { uuid: prestigePackUuid } : {}),
        level: targetLevel,
        rulesetVariant,
        prestigeDef,
        isPrestige: true,
      });
      classesCreated += 1;
      projectedItems.push({
        id: `__projected_prestige_${pId}`,
        name: prestigeDef.name,
        type: "class",
        system: { tag: pId, subType: "prestige", level: targetLevel },
      });
    }

    // Resolve & materialize unlocked Wave A `packs/class-abilities/*.yaml` features for this Prestige Class
    const packAbilities = PRESTIGE_CLASS_ABILITIES_MANIFEST[pId] ?? [];
    for (const ability of packAbilities) {
      if (ability.level > targetLevel) continue;
      const compiledAbilityId = `class_ability:${pId}:${ability.tag}`;
      const existingAbility = existingItems.find((item) => {
        if (item.type !== "feat") return false;
        const fl = extractItemPf1NextFlags(item);
        if (typeof fl.sourceUuid === "string" && fl.sourceUuid === ability.uuid) return true;
        if (typeof fl.compiledId === "string" && fl.compiledId === compiledAbilityId) return true;
        const itemTag = typeof item.system?.tag === "string" ? item.system.tag.trim().toLowerCase() : "";
        if (itemTag && itemTag === ability.tag.toLowerCase()) return true;
        return normalizeNameKey(item.name) === normalizeNameKey(ability.name);
      });
      if (existingAbility) {
        matchedPrestigeAbilityIds.add(existingAbility.id);
        continue;
      }
      if (seenPrestigeAbilityKeys.has(ability.uuid)) continue;
      seenPrestigeAbilityKeys.add(ability.uuid);
      itemsToCreateRequests.push({
        kind: "class-ability",
        id: compiledAbilityId,
        name: ability.name,
        tag: ability.tag,
        uuid: ability.uuid,
        level: ability.level,
        rulesetVariant,
        prestigeClassTag: pId,
        prestigeClassName: prestigeDef.name,
      });
      classAbilitiesCreated += 1;
    }
  }

  // 3c. Prestige Class Spellcasting Advancement onto bound base class spellbook(s)
  // (`system.classOffset` + `system.cl.formula`, supporting dual advancement for Mystic Theurge)
  const prestigeSpellbookAdvancements = computePrestigeSpellbookAdvancements(builderState);
  const spellbookUpdates: Record<string, unknown> = {};
  const spellbookPriorStates: BuilderActorFieldPriorState[] = [];
  const embeddedSpellcastingItems = existingItems.filter((i) => i.type === "spellcasting");
  const matchedSpellcastingItemIds = new Set<string>();
  const legacySpellbooksObj = isPlainObject(actor.system?.attributes?.spells?.spellbooks)
    ? (actor.system!.attributes!.spells!.spellbooks as Record<string, Record<string, unknown> | undefined>)
    : {};
  const claimedLegacyBookKeys = new Set<string>();
  const legacyBookSlotOrder = ["primary", "secondary", "tertiary", "spelllike"];

  const recordLegacyFieldUpdate = (dotPath: string, nextValue: unknown): void => {
    const curVal = getNestedValue(actor, dotPath);
    const hadPrevious = curVal !== undefined;
    if (hadPrevious && curVal === nextValue) return;
    spellbookUpdates[dotPath] = nextValue;
    spellbookPriorStates.push({
      path: dotPath,
      hadPrevious,
      value: hadPrevious ? cloneRecord({ v: curVal }).v : undefined,
    });
  };

  for (const [targetClassTag, advLevels] of Object.entries(prestigeSpellbookAdvancements)) {
    if (!Number.isFinite(advLevels) || advLevels <= 0) continue;
    const formulaStr = String(advLevels);

    // Prefer live Foundry v14 embedded `type: "spellcasting"` profile items
    const matchedProfile = embeddedSpellcastingItems.find((sc) => {
      if (matchedSpellcastingItemIds.has(sc.id)) return false;
      const scSys = (sc.system ?? {}) as Record<string, unknown>;
      const scClass = typeof scSys.class === "string" ? normalizeClassTag(scSys.class) : "";
      const scIdent = typeof scSys.identifier === "string" ? normalizeClassTag(scSys.identifier) : "";
      const scName = normalizeClassTag(sc.name);
      return scClass === targetClassTag || scIdent === targetClassTag || scName === targetClassTag;
    });

    if (matchedProfile) {
      matchedSpellcastingItemIds.add(matchedProfile.id);
      const scSys = (matchedProfile.system ?? {}) as Record<string, unknown>;
      const scCl = isPlainObject(scSys.cl) ? (scSys.cl as Record<string, unknown>) : {};
      const prevClassOffset = scSys.classOffset;
      const prevClFormula = scCl.formula;
      const prevFlagOffset = extractItemPf1NextFlags(matchedProfile).prestigeClassOffset;
      if (String(prevClassOffset ?? "") !== formulaStr || String(prevClFormula ?? "") !== formulaStr || prevFlagOffset !== advLevels) {
        itemUpdates.push({
          _id: matchedProfile.id,
          "system.classOffset": formulaStr,
          "system.cl.formula": formulaStr,
          "flags.pf1-next.prestigeClassOffset": advLevels,
        });
        updatedItemPriorStates.push({
          id: matchedProfile.id,
          itemType: "spellcasting",
          patch: {
            ...(prevClassOffset !== undefined ? { "system.classOffset": prevClassOffset } : { "system.-=classOffset": null }),
            ...(prevClFormula !== undefined ? { "system.cl.formula": prevClFormula } : { "system.cl.-=formula": null }),
            ...(prevFlagOffset !== undefined
              ? { "flags.pf1-next.prestigeClassOffset": prevFlagOffset }
              : { "flags.pf1-next.-=prestigeClassOffset": null }),
          },
        });
      }
      spellbooksAdvanced += 1;
      continue;
    }

    // Fallback: legacy/normalized `actor.system.attributes.spells.spellbooks.<bookKey>`
    let targetBookKey: string | null = null;
    for (const [bk, rawBook] of Object.entries(legacySpellbooksObj)) {
      if (!isSafeKey(bk) || claimedLegacyBookKeys.has(bk) || !isPlainObject(rawBook)) continue;
      const bookClass = typeof rawBook.class === "string" ? normalizeClassTag(rawBook.class) : "";
      if (bookClass === targetClassTag) {
        targetBookKey = bk;
        break;
      }
    }
    if (!targetBookKey) {
      for (const candidateKey of legacyBookSlotOrder) {
        if (claimedLegacyBookKeys.has(candidateKey)) continue;
        const candidateBook = legacySpellbooksObj[candidateKey];
        const candidateClass = isPlainObject(candidateBook) && typeof candidateBook.class === "string"
          ? normalizeClassTag(candidateBook.class)
          : "";
        if (!candidateClass || candidateClass === targetClassTag) {
          targetBookKey = candidateKey;
          break;
        }
      }
    }
    if (!targetBookKey) targetBookKey = "primary";
    claimedLegacyBookKeys.add(targetBookKey);

    const basePath = `system.attributes.spells.spellbooks.${targetBookKey}`;
    recordLegacyFieldUpdate(`${basePath}.inUse`, true);
    recordLegacyFieldUpdate(`${basePath}.class`, targetClassTag);
    recordLegacyFieldUpdate(`${basePath}.classOffset`, formulaStr);
    recordLegacyFieldUpdate(`${basePath}.cl.formula`, formulaStr);
    recordLegacyFieldUpdate(`flags.pf1-next.prestigeSpellbookOffsets.${targetBookKey}`, advLevels);
    spellbooksAdvanced += 1;
  }

  // Clear previously committed prestige offsets on embedded spellcasting profiles if PrC was removed
  for (const sc of embeddedSpellcastingItems) {
    if (matchedSpellcastingItemIds.has(sc.id)) continue;
    const prevFlagOffset = extractItemPf1NextFlags(sc).prestigeClassOffset;
    if (typeof prevFlagOffset === "number" && prevFlagOffset > 0) {
      const scSys = (sc.system ?? {}) as Record<string, unknown>;
      const scCl = isPlainObject(scSys.cl) ? (scSys.cl as Record<string, unknown>) : {};
      itemUpdates.push({
        _id: sc.id,
        "system.classOffset": "",
        "system.cl.formula": "",
        "flags.pf1-next.prestigeClassOffset": 0,
      });
      updatedItemPriorStates.push({
        id: sc.id,
        itemType: "spellcasting",
        patch: {
          "system.classOffset": scSys.classOffset ?? "",
          "system.cl.formula": scCl.formula ?? "",
          "flags.pf1-next.prestigeClassOffset": prevFlagOffset,
        },
      });
    }
  }

  // Delete builder-managed class/prestige items that were removed on re-commit
  for (const item of existingItems) {
    if (item.type !== "class") continue;
    if (matchedClassItemIds.has(item.id)) continue;
    if (extractItemPf1NextFlags(item).builderManaged === true) {
      itemIdsToDelete.push(item.id);
    }
  }

  // 4. Feats (deduplicated + re-commit ChoiceSet/name updates!) & ChoiceSets (strictly under flags["pf1-next"].choices)
  const featCounts = new Map<string, number>();
  for (const f of finalized.feats) {
    const nf = normalizeFeatId(f.featId);
    featCounts.set(nf, (featCounts.get(nf) ?? 0) + 1);
  }
  const seenInPlan = new Set<string>();
  const matchedFeatItemIds = new Set<string>();
  const existingChoicesInfo = extractExistingChoices(actor);
  const mergedChoices: Record<string, string> = {};
  const activePickIds = new Set(finalized.feats.map((f) => f.pickId));
  // Preserve unrelated non-builder choice keys; prune stale keys for active or removed builder picks
  for (const [k, v] of Object.entries(existingChoicesInfo.choices)) {
    if (!isSafeKey(k) || typeof v !== "string") continue;
    if (k.startsWith("pick:")) {
      const subject = k.includes("::") ? k.split("::")[0]! : k;
      if (!activePickIds.has(subject)) continue;
    }
    mergedChoices[k] = v;
  }
  let choicesPersisted = 0;

  for (const [k, v] of Object.entries(builderState.choiceSelections ?? {})) {
    if (!isSafeKey(k) || typeof v !== "string" || v.length === 0) continue;
    if (existingChoicesInfo.choices[k] !== v) choicesPersisted += 1;
    mergedChoices[k] = v;
  }

  for (const feat of finalized.feats) {
    const normFeatId = normalizeFeatId(feat.featId);
    const hasMultiple = (featCounts.get(normFeatId) ?? 0) > 1;
    const planDedupKey = `${normFeatId}::${normalizeNameKey(feat.choiceValue ?? "")}::${feat.pickId}`;
    const existingFeat = existingItems.find(
      (item) => !matchedFeatItemIds.has(item.id) && matchesExistingFeat(item, feat, normFeatId, hasMultiple),
    );
    if (existingFeat) {
      matchedFeatItemIds.add(existingFeat.id);
      featsSkipped += 1;
      // Re-commit sync: update existing feat's adjusted name and `flags["pf1-next"].choices` when choice changed!
      const prevFlags = extractItemPf1NextFlags(existingFeat);
      const prevChoiceVal = typeof prevFlags.choiceValue === "string" ? prevFlags.choiceValue : "";
      const prevChoicesObj = isPlainObject(prevFlags.choices) ? (prevFlags.choices as Record<string, unknown>) : {};
      const nextChoiceVal = feat.choiceValue ?? "";
      const nextChoicesObj = sanitizeValue(feat.choiceSelections ?? {}) as Record<string, string>;
      const nameChanged = existingFeat.name !== feat.adjustedName;
      const choiceValChanged = prevChoiceVal !== nextChoiceVal;
      const choicesObjChanged = JSON.stringify(prevChoicesObj) !== JSON.stringify(nextChoicesObj);
      if (nameChanged || choiceValChanged || choicesObjChanged) {
        const patch: Record<string, unknown> = {
          _id: existingFeat.id,
          name: feat.adjustedName,
          "flags.pf1-next.choices": nextChoicesObj,
        };
        if (nextChoiceVal) {
          patch["flags.pf1-next.choiceValue"] = nextChoiceVal;
        } else {
          patch["flags.pf1-next.-=choiceValue"] = null;
        }
        itemUpdates.push(patch);
        updatedItemPriorStates.push({
          id: existingFeat.id,
          itemType: "feat",
          patch: {
            name: existingFeat.name,
            "flags.pf1-next.choices": cloneRecord(prevChoicesObj),
            ...(prevChoiceVal ? { "flags.pf1-next.choiceValue": prevChoiceVal } : { "flags.pf1-next.-=choiceValue": null }),
          },
        });
      }
    } else if (seenInPlan.has(planDedupKey)) {
      featsSkipped += 1;
    } else {
      seenInPlan.add(planDedupKey);
      const compiledNode = index.getCompiledFeatPrereq(normFeatId);
      itemsToCreateRequests.push({
        kind: "feat",
        id: normFeatId,
        name: feat.name,
        tag: normFeatId,
        ...(compiledNode?.uuid ? { uuid: compiledNode.uuid } : {}),
        ...(feat.choiceValue ? { choiceValue: feat.choiceValue } : {}),
        rulesetVariant,
        rules: feat.rules,
        featSpec: feat,
      });
      featsCreated += 1;
    }

    for (const [ck, cv] of Object.entries(feat.choiceSelections ?? {})) {
      if (!isSafeKey(ck) || typeof cv !== "string" || cv.length === 0) continue;
      if (existingChoicesInfo.choices[ck] !== cv) choicesPersisted += 1;
      mergedChoices[ck] = cv;
    }
  }

  // 4b. Atomic Alternate Racial Traits (`kind: "racial-trait"`) & Character Traits (`kind: "trait"`)
  const matchedTraitItemIds = new Set<string>();
  const existingTraitSourceMap = new Map<string, LiveActorItemLike>();
  for (const item of existingItems) {
    if (item.type !== "feat") continue;
    const fl = extractItemPf1NextFlags(item);
    const srcId = typeof fl.sourceId === "string" ? fl.sourceId.trim().toLowerCase() : "";
    if (srcId) existingTraitSourceMap.set(srcId, item);
  }

  const allCompiledRacialTraits = index.getAllCompiledRacialTraits();
  const seenTraitIdsInPlan = new Set<string>();
  for (const rawArtId of builderState.selectedAlternateRacialTraitIds ?? []) {
    const idLow = String(rawArtId).trim().toLowerCase();
    if (!idLow || seenTraitIdsInPlan.has(idLow)) continue;
    seenTraitIdsInPlan.add(idLow);
    const existingArt = existingTraitSourceMap.get(idLow);
    if (existingArt) {
      matchedTraitItemIds.add(existingArt.id);
      continue;
    }
    const entry = allCompiledRacialTraits.find((rt) => rt.traitId.toLowerCase() === idLow);
    if (!entry) continue;
    const existingByName = existingItems.find(
      (i) => i.type === "feat" && normalizeNameKey(i.name) === normalizeNameKey(entry.name),
    );
    if (existingByName) {
      matchedTraitItemIds.add(existingByName.id);
      continue;
    }
    itemsToCreateRequests.push({
      kind: "racial-trait",
      id: entry.traitId,
      tag: entry.traitId,
      name: entry.name,
      ...(entry.uuid ? { uuid: entry.uuid } : {}),
      rulesetVariant,
      ...(Array.isArray(entry.rules) && entry.rules.length > 0 ? { rules: entry.rules } : {}),
      traitKind: "alternate_racial_trait",
    });
    traitsCreated += 1;
  }

  const allCompiledCharTraits = index.getAllCompiledTraits();
  for (const rawTraitId of builderState.selectedCharacterTraitIds ?? []) {
    const idLow = String(rawTraitId).trim().toLowerCase();
    if (!idLow || seenTraitIdsInPlan.has(idLow)) continue;
    seenTraitIdsInPlan.add(idLow);
    const existingTrait = existingTraitSourceMap.get(idLow);
    if (existingTrait) {
      matchedTraitItemIds.add(existingTrait.id);
      continue;
    }
    const entry = allCompiledCharTraits.find((tr) => tr.traitId.toLowerCase() === idLow);
    if (!entry) continue;
    const existingByName = existingItems.find(
      (i) => i.type === "feat" && normalizeNameKey(i.name) === normalizeNameKey(entry.name),
    );
    if (existingByName) {
      matchedTraitItemIds.add(existingByName.id);
      continue;
    }
    itemsToCreateRequests.push({
      kind: "trait",
      id: entry.traitId,
      tag: entry.traitId,
      name: entry.name,
      ...(entry.uuid ? { uuid: entry.uuid } : {}),
      rulesetVariant,
      ...(Array.isArray(entry.rules) && entry.rules.length > 0 ? { rules: entry.rules } : {}),
      traitKind: "character_trait",
      traitCategory: entry.category,
    });
    traitsCreated += 1;
  }

  // Delete builder-managed feats/ARTs/traits/prestige abilities that were removed on re-commit (never touch manual/archetype items!)
  for (const item of existingItems) {
    if (item.type !== "feat") continue;
    const fl = extractItemPf1NextFlags(item);
    if (fl.builderManaged !== true) continue;
    if (fl.archetypeManaged === true) continue;
    if (typeof fl.prestigeClassTag === "string" && fl.prestigeClassTag.length > 0) {
      if (!matchedPrestigeAbilityIds.has(item.id)) itemIdsToDelete.push(item.id);
      continue;
    }
    const isTraitItem = fl.traitKind === "alternate_racial_trait" || fl.traitKind === "character_trait";
    if (isTraitItem) {
      if (!matchedTraitItemIds.has(item.id)) itemIdsToDelete.push(item.id);
    } else if (!matchedFeatItemIds.has(item.id)) {
      itemIdsToDelete.push(item.id);
    }
  }

  const hasChoiceUpdates =
    choicesPersisted > 0
    || existingChoicesInfo.hadPrevious
    || JSON.stringify(existingChoicesInfo.choices) !== JSON.stringify(mergedChoices);

  // 5. Skill ranks (including zeroing cleared skills from `clearedSkillKeys` or previous `buildPlan.skillRanks`!)
  // PF1e v14 stores skills as embedded `type: "skill"` items (BaseCharacterModel._preUpdate deletes `system.skills`!).
  // Use embedded skill item updates whenever the actor owns any `type: "skill"` items; keep `system.skills.<path>.rank`
  // strictly as fallback for legacy/minimal mock actors without embedded skill items.
  const skillUpdates: Record<string, number> = {};
  const skillPriorStates: BuilderSkillRankPriorState[] = [];
  const embeddedSkillItems = existingItems.filter((i) => i.type === "skill");
  const useEmbeddedSkills = embeddedSkillItems.length > 0;
  let embeddedSkillsUpdatedCount = 0;
  const existingSkills = actor.system?.skills ?? {};

  const effectiveSkillEntries = new Map<string, number>();
  for (const [rawKey, rawRank] of Object.entries(builderState.skillRanks ?? {})) {
    effectiveSkillEntries.set(rawKey, Number(rawRank));
  }
  for (const clearedKey of builderState.clearedSkillKeys ?? []) {
    if (!effectiveSkillEntries.has(clearedKey)) {
      effectiveSkillEntries.set(clearedKey, 0);
    }
  }
  const prevSavedPlan = getActorFlag(actor, "pf1-next", "buildPlan");
  if (isPlainObject(prevSavedPlan) && isPlainObject(prevSavedPlan.skillRanks)) {
    for (const prevSk of Object.keys(prevSavedPlan.skillRanks)) {
      if (!effectiveSkillEntries.has(prevSk)) {
        effectiveSkillEntries.set(prevSk, 0);
      }
    }
  }

  for (const [rawKey, numRank] of effectiveSkillEntries.entries()) {
    const pf1Path = getPf1SkillPath(rawKey);
    if (!pf1Path) {
      warnings.push(`Skipped invalid skill key '${rawKey}'.`);
      continue;
    }
    if (!Number.isFinite(numRank) || !Number.isInteger(numRank) || numRank < 0) {
      warnings.push(`Skipped invalid rank '${String(numRank)}' for skill '${rawKey}' (must be a non-negative integer).`);
      continue;
    }

    if (useEmbeddedSkills) {
      const skillItem = findMatchingEmbeddedSkillItem(embeddedSkillItems, rawKey, pf1Path);
      if (!skillItem) {
        if (numRank > 0) {
          warnings.push(`Skill '${rawKey}' not found among actor's embedded skill items; skipped.`);
        }
        continue;
      }
      const sysRec = (skillItem.system ?? {}) as Record<string, unknown>;
      const rawCur = sysRec.rank;
      const curNum = rawCur !== undefined && Number.isFinite(Number(rawCur)) ? Math.floor(Number(rawCur)) : 0;
      if (rawCur !== undefined && curNum === numRank) continue;
      if (rawCur === undefined && numRank === 0) continue;
      itemUpdates.push({
        _id: skillItem.id,
        "system.rank": numRank,
      });
      updatedItemPriorStates.push({
        id: skillItem.id,
        itemType: "skill",
        patch: rawCur !== undefined ? { "system.rank": curNum } : { "system.-=rank": null },
      });
      embeddedSkillsUpdatedCount += 1;
      continue;
    }

    const rankPath = `${pf1Path}.rank`;
    const curVal = getNestedValue(existingSkills, rankPath);
    const hadPrevious = curVal !== undefined;
    const curNum = typeof curVal === "number" ? curVal : Number(curVal);
    if (hadPrevious && Number.isFinite(curNum) && curNum === numRank) {
      continue;
    }
    if (!hadPrevious && numRank === 0) {
      continue;
    }
    skillUpdates[`system.skills.${rankPath}`] = numRank;
    skillPriorStates.push({
      path: `system.skills.${rankPath}`,
      hadPrevious,
      value: hadPrevious && Number.isFinite(curNum) ? curNum : undefined,
    });
  }

  // 6. Selected spells (into primary spellbook, deduplicated; delete removed builder-managed spells on re-commit)
  const seenSpellsInPlan = new Set<string>();
  const matchedSpellItemIds = new Set<string>();
  for (const spell of finalized.spells) {
    const normSpellId = spell.spellId.trim().toLowerCase();
    const existingSpell = existingItems.find((i) => matchesExistingSpell(i, spell));
    if (existingSpell) {
      matchedSpellItemIds.add(existingSpell.id);
      spellsSkipped += 1;
      continue;
    }
    if (seenSpellsInPlan.has(normSpellId)) {
      spellsSkipped += 1;
      continue;
    }
    seenSpellsInPlan.add(normSpellId);
    itemsToCreateRequests.push({
      kind: "spell",
      id: spell.spellId,
      name: spell.name,
      tag: spell.spellId,
      ...(spell.uuid ? { uuid: spell.uuid } : {}),
      level: spell.level,
      school: spell.school,
      spellbook: primarySpellbook,
      rulesetVariant,
      spellSpec: spell,
    });
    spellsCreated += 1;
  }
  for (const item of existingItems) {
    if (item.type !== "spell") continue;
    if (matchedSpellItemIds.has(item.id)) continue;
    if (extractItemPf1NextFlags(item).builderManaged === true) {
      itemIdsToDelete.push(item.id);
    }
  }

  // 7. Archetype pre-flight validation against projected class items
  const prevArchRaw = getActorFlag(actor, "pf1-next", "activeArchetypeIds");
  const prevArchetypeIds = Array.isArray(prevArchRaw) ? prevArchRaw.map((id) => String(id)) : [];
  const targetArchetypeIds = [...builderState.activeArchetypeIds];
  const projectedHasClasses = projectedItems.some((i) => i.type === "class");
  const hasArchetypeWork = projectedHasClasses && (targetArchetypeIds.length > 0 || prevArchetypeIds.length > 0);
  if (hasArchetypeWork) {
    const projectedActor: LiveActorLike = {
      ...actor,
      items: projectedItems,
    };
    const archValidation = validateActorArchetypeSelection(projectedActor, targetArchetypeIds, {
      index,
      rulesetVariant,
    });
    if (!archValidation.valid) {
      for (const err of archValidation.errors) {
        errors.push(err);
      }
    }
  }

  const abpConfig = normalizeAbpConfig(builderState.abpConfig ?? finalized.abpConfig);
  const abpActive = abpConfig.mode !== "disabled";
  const abpSelectionsToPersist = abpActive
    ? sanitizeAbpSelectionsForFlag(finalized.abpSelections ?? builderState.abpSelections)
    : null;

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    name: finalized.name,
    pf1Alignment,
    alignment: finalized.alignment,
    rulesetVariant,
    baseAbilities,
    skillUpdates,
    skillPriorStates,
    prestigeSpellbookAdvancements,
    spellbookUpdates,
    spellbookPriorStates,
    mergedChoices,
    hasChoiceUpdates,
    abpActive,
    abpSelectionsToPersist,
    primarySpellbook,
    itemsToCreateRequests,
    itemUpdates,
    updatedItemPriorStates,
    itemIdsToDelete,
    hasArchetypeWork,
    targetArchetypeIds,
    summary: {
      raceCreated,
      raceReplaced,
      classesCreated,
      classesUpdated,
      classAbilitiesCreated,
      spellbooksAdvanced,
      featsCreated,
      featsSkipped,
      traitsCreated,
      spellsCreated,
      spellsSkipped,
      skillsUpdated: useEmbeddedSkills ? embeddedSkillsUpdatedCount : Object.keys(skillUpdates).length,
      choicesPersisted,
      ...(abpActive ? { abpPersisted: true } : {}),
      archetypesPending: hasArchetypeWork,
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Transactional Live-Actor Commit & Automatic Rollback                      */
/* -------------------------------------------------------------------------- */

function applyObjectFlagReplacement(
  patch: Record<string, unknown>,
  dotPath: string,
  previousObj: Record<string, unknown>,
  currentObj: unknown,
): void {
  const clonedPrev = cloneRecord(previousObj);
  const ForcedReplacement = (globalThis as {
    foundry?: { data?: { operators?: { ForcedReplacement?: { create?: (val: unknown) => unknown } } } };
  }).foundry?.data?.operators?.ForcedReplacement;
  if (typeof ForcedReplacement?.create === "function") {
    patch[dotPath] = ForcedReplacement.create(clonedPrev);
    return;
  }
  // Fallback for non-Foundry merge mocks: write previous map AND explicitly delete keys added since backup
  patch[dotPath] = clonedPrev;
  if (isPlainObject(currentObj)) {
    for (const key of Object.keys(currentObj)) {
      if (!isSafeKey(key)) continue;
      if (!Object.prototype.hasOwnProperty.call(clonedPrev, key)) {
        patch[`${dotPath}.-=${key}`] = null;
      }
    }
  }
}

function buildActorRestorePatch(
  backup: BuilderCommitBackupSnapshot,
  currentActor?: LiveActorLike,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    name: backup.previousName,
    "system.details.alignment": backup.previousAlignment,
  };
  for (const ab of ABILITY_KEYS) {
    patch[`system.abilities.${ab}.value`] = Number(backup.previousBaseAbilities[ab] ?? 10);
  }
  for (const sk of backup.previousSkillRanks) {
    if (sk.hadPrevious && sk.value !== undefined) {
      patch[sk.path] = sk.value;
    } else {
      const lastDot = sk.path.lastIndexOf(".");
      if (lastDot > 0) {
        const parent = sk.path.slice(0, lastDot);
        const leaf = sk.path.slice(lastDot + 1);
        patch[`${parent}.-=${leaf}`] = null;
      }
    }
  }
  for (const sb of backup.previousSpellbookFields ?? []) {
    if (sb.hadPrevious && sb.value !== undefined) {
      patch[sb.path] = cloneRecord({ v: sb.value }).v;
    } else {
      const lastDot = sb.path.lastIndexOf(".");
      if (lastDot > 0) {
        const parent = sb.path.slice(0, lastDot);
        const leaf = sb.path.slice(lastDot + 1);
        patch[`${parent}.-=${leaf}`] = null;
      }
    }
  }
  if (backup.hadPreviousChoices && backup.previousChoices) {
    applyObjectFlagReplacement(
      patch,
      "flags.pf1-next.choices",
      backup.previousChoices as Record<string, unknown>,
      getActorFlag(currentActor, "pf1-next", "choices"),
    );
  } else {
    patch["flags.pf1-next.-=choices"] = null;
  }
  if (backup.hadPreviousBuildPlan && backup.previousBuildPlan) {
    applyObjectFlagReplacement(
      patch,
      "flags.pf1-next.buildPlan",
      backup.previousBuildPlan as Record<string, unknown>,
      getActorFlag(currentActor, "pf1-next", "buildPlan"),
    );
  } else {
    patch["flags.pf1-next.-=buildPlan"] = null;
  }
  if (backup.abpModified) {
    if (backup.hadPreviousAbp && backup.previousAbp) {
      applyObjectFlagReplacement(
        patch,
        "flags.pf1-next.abp",
        backup.previousAbp as Record<string, unknown>,
        getActorFlag(currentActor, "pf1-next", "abp"),
      );
    } else {
      patch["flags.pf1-next.-=abp"] = null;
    }
  }
  if (backup.hadPreviousBackup && backup.previousBackup) {
    applyObjectFlagReplacement(
      patch,
      "flags.pf1-next.lastBuilderCommitBackup",
      backup.previousBackup as unknown as Record<string, unknown>,
      getActorFlag(currentActor, "pf1-next", "lastBuilderCommitBackup"),
    );
  } else {
    patch["flags.pf1-next.-=lastBuilderCommitBackup"] = null;
  }
  return patch;
}

async function performBestEffortRevert(
  actor: ExtendedLiveActorLike,
  backup: BuilderCommitBackupSnapshot,
  flags: {
    didActorUpdate: boolean;
    didUpdateItems: boolean;
    didDeleteItems: boolean;
    createdItemIds: readonly string[];
  },
): Promise<string[]> {
  const rollbackErrors: string[] = [];

  await withActorLock(getActorLockKey(actor), async () => {
    const liveIds = new Set(getActorItems(actor).map((i) => i.id));

    if (flags.didActorUpdate && typeof actor.update === "function") {
      try {
        await actor.update(buildActorRestorePatch(backup, actor));
      } catch (err) {
        rollbackErrors.push(`Actor field rollback failed: ${(err as Error)?.message ?? String(err)}`);
      }
    }

    if (flags.createdItemIds.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
      const toDelete = flags.createdItemIds.filter((id) => liveIds.has(id));
      if (toDelete.length > 0) {
        try {
          await actor.deleteEmbeddedDocuments("Item", toDelete);
          for (const id of toDelete) liveIds.delete(id);
        } catch (err) {
          rollbackErrors.push(`Created item cleanup failed: ${(err as Error)?.message ?? String(err)}`);
        }
      }
    }

    if (flags.didDeleteItems && backup.deletedItemData.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
      const toRecreate = backup.deletedItemData
        .filter((d) => typeof d._id !== "string" || !liveIds.has(d._id))
        .map((d) => cloneRecord(d));
      if (toRecreate.length > 0) {
        try {
          await actor.createEmbeddedDocuments("Item", toRecreate, { keepId: true });
        } catch (err) {
          rollbackErrors.push(`Deleted item restore failed: ${(err as Error)?.message ?? String(err)}`);
        }
      }
    }

    if (flags.didUpdateItems && backup.updatedItemPriorStates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
      const revertUpdates = backup.updatedItemPriorStates
        .filter((st) => liveIds.has(st.id))
        .map((st) => ({
          _id: st.id,
          ...cloneRecord(st.patch),
        }));
      if (revertUpdates.length > 0) {
        try {
          await actor.updateEmbeddedDocuments("Item", revertUpdates);
        } catch (err) {
          rollbackErrors.push(`Updated item rollback failed: ${(err as Error)?.message ?? String(err)}`);
        }
      }
    }
  });

  return rollbackErrors;
}

export async function applyBuilderCommitToLiveActor(
  actor: ExtendedLiveActorLike | null | undefined,
  builderState: CharacterBuilderState,
  options: BuilderCommitOptions = {},
): Promise<BuilderCommitOutcome> {
  if (!actor || actor.isOwner === false) {
    return {
      applied: false,
      rolledBack: false,
      errors: ["Only the GM or owner can commit changes to this character."],
      warnings: [],
      snapshotId: null,
      summary: emptySummary(),
    };
  }

  return withBuilderCommitLock(getActorLockKey(actor), async () => {
    const index = options.index ?? getDefaultCompiledRuleIndex();
    const finalized = options.finalized ?? finalizeBuilderToActorSpec(builderState, index);
    const plan = planBuilderActorCommit(actor, builderState, {
      index,
      rulesetVariant: options.rulesetVariant ?? finalized.rulesetVariant,
      finalized,
      spellbookKey: options.spellbookKey,
      skipLegalityCheck: options.skipLegalityCheck,
    });

    if (!plan.valid) {
      return {
        applied: false,
        rolledBack: false,
        errors: plan.errors,
        warnings: plan.warnings,
        snapshotId: null,
        summary: {
          ...plan.summary,
          archetypesSuppressed: 0,
          archetypesDelayed: 0,
          archetypesCreated: 0,
          archetypesSynced: false,
        },
      };
    }

    // Resolve all new item payloads concurrently BEFORE mutating any actor state
    let resolvedPayloads: Record<string, unknown>[];
    try {
      resolvedPayloads = await Promise.all(
        plan.itemsToCreateRequests.map((req) => resolvePayloadForRequest(req, options.resolveItemPayload, index)),
      );
    } catch (err) {
      return {
        applied: false,
        rolledBack: false,
        errors: [`Item resolution failed: ${(err as Error)?.message ?? String(err)}`],
        warnings: plan.warnings,
        snapshotId: null,
        summary: {
          ...plan.summary,
          archetypesSuppressed: 0,
          archetypesDelayed: 0,
          archetypesCreated: 0,
          archetypesSynced: false,
        },
      };
    }

    // Capture exact pre-commit backup snapshot
    const sys = actor.system ?? {};
    const existingItems = getActorItems(actor);
    const itemsById = new Map(existingItems.map((i) => [i.id, i]));
    const previousBaseAbilities: Record<AbilityKey, number> = {
      str: Number(sys.abilities?.str?.value ?? 10),
      dex: Number(sys.abilities?.dex?.value ?? 10),
      con: Number(sys.abilities?.con?.value ?? 10),
      int: Number(sys.abilities?.int?.value ?? 10),
      wis: Number(sys.abilities?.wis?.value ?? 10),
      cha: Number(sys.abilities?.cha?.value ?? 10),
    };
    const prevChoicesInfo = extractExistingChoices(actor);
    const rawPrevPlan = getActorFlag(actor, "pf1-next", "buildPlan");
    const rawPrevAbp = getActorFlag(actor, "pf1-next", "abp");
    const rawPrevBackup = getActorFlag(actor, "pf1-next", "lastBuilderCommitBackup");
    const rawPrevArchIds = getActorFlag(actor, "pf1-next", "activeArchetypeIds");
    const snapshotId = `bcommit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const deletedItemData: Record<string, unknown>[] = plan.itemIdsToDelete
      .map((id) => itemsById.get(id))
      .filter((i): i is LiveActorItemLike => Boolean(i))
      .map((i) => serializeItemForBackup(i));

    const canCreateItems = typeof actor.createEmbeddedDocuments === "function";
    const canUpdateItems = typeof actor.updateEmbeddedDocuments === "function";
    const canDeleteItems = typeof actor.deleteEmbeddedDocuments === "function";

    const backup: BuilderCommitBackupSnapshot = {
      snapshotId,
      timestamp: Date.now(),
      previousName: String(actor.name ?? ""),
      previousAlignment: String(sys.details?.alignment ?? "tn").toLowerCase(),
      previousBaseAbilities,
      previousSkillRanks: plan.skillPriorStates,
      previousSpellbookFields: plan.spellbookPriorStates,
      hadPreviousChoices: prevChoicesInfo.hadPrevious,
      previousChoices: prevChoicesInfo.hadPrevious ? { ...prevChoicesInfo.choices } : null,
      hadPreviousBuildPlan: isPlainObject(rawPrevPlan),
      previousBuildPlan: isPlainObject(rawPrevPlan) ? cloneRecord(rawPrevPlan) : null,
      ...(plan.abpActive
        ? {
            abpModified: true,
            hadPreviousAbp: isPlainObject(rawPrevAbp),
            previousAbp: isPlainObject(rawPrevAbp) ? cloneRecord(rawPrevAbp) : null,
          }
        : {}),
      hadPreviousBackup: isPlainObject(rawPrevBackup),
      previousBackup: isPlainObject(rawPrevBackup)
        ? (cloneRecord(rawPrevBackup) as unknown as BuilderCommitBackupSnapshot)
        : null,
      previousArchetypeIds: Array.isArray(rawPrevArchIds) ? rawPrevArchIds.map((x) => String(x)) : [],
      archetypesApplied: false,
      archetypeSnapshotId: null,
      createdItemIds: [],
      updatedItemPriorStates: canUpdateItems ? plan.updatedItemPriorStates : [],
      deletedItemData: canDeleteItems ? deletedItemData : [],
    };

    const buildPlan = options.buildPlan
      ? cloneRecord(options.buildPlan)
      : buildDefaultBuildPlan(builderState, finalized);

    const createdItemIds: string[] = [];
    let didUpdateItems = false;
    let didDeleteItems = false;
    let didActorUpdate = false;
    let appliedArchetypeSnapshotId: string | null = null;
    let archetypesSuppressed = 0;
    let archetypesDelayed = 0;
    let archetypesCreated = 0;
    let archetypesSynced = false;

    try {
      // Phase 1: Embedded deletes FIRST (so Foundry v14 RaceModel._preCreate auto-delete never collides),
      // then creates, then updates, then actor field update (inside withActorLock)
      await withActorLock(getActorLockKey(actor), async () => {
        if (plan.itemIdsToDelete.length > 0 && canDeleteItems) {
          const liveIds = new Set(getActorItems(actor).map((i) => i.id));
          const idsToDelete = plan.itemIdsToDelete.filter((id) => liveIds.has(id));
          if (idsToDelete.length > 0) {
            await actor.deleteEmbeddedDocuments!("Item", idsToDelete);
            didDeleteItems = true;
          }
        }

        if (resolvedPayloads.length > 0 && canCreateItems) {
          const created = await actor.createEmbeddedDocuments!("Item", resolvedPayloads);
          for (const doc of created ?? []) {
            const docId = doc?.id ?? (doc as { _id?: string } | undefined)?._id;
            if (typeof docId === "string" && docId.length > 0) createdItemIds.push(docId);
          }
        }

        if (plan.itemUpdates.length > 0 && canUpdateItems) {
          await actor.updateEmbeddedDocuments!("Item", [...plan.itemUpdates]);
          didUpdateItems = true;
        }

        if (typeof actor.update === "function") {
          const backupWithCreated: BuilderCommitBackupSnapshot = {
            ...backup,
            createdItemIds: [...createdItemIds],
          };
          const updateData: Record<string, unknown> = {
            name: plan.name,
            "system.details.alignment": plan.pf1Alignment,
            "flags.pf1-next.buildPlan": buildPlan,
            "flags.pf1-next.lastBuilderCommitBackup": backupWithCreated,
          };
          // Base abilities ONLY (never derived totals)
          for (const ab of ABILITY_KEYS) {
            updateData[`system.abilities.${ab}.value`] = plan.baseAbilities[ab];
          }
          // Per-skill flattened rank updates (preserves subskills/custom skills)
          for (const [skillPath, rank] of Object.entries(plan.skillUpdates)) {
            updateData[skillPath] = rank;
          }
          // Prestige Class spellcasting advancement onto bound spellbook(s)
          for (const [sbPath, sbVal] of Object.entries(plan.spellbookUpdates)) {
            updateData[sbPath] = sbVal;
          }
          // ChoiceSets persisted strictly under flags["pf1-next"].choices (NEVER flags.pf1.choices!)
          if (plan.hasChoiceUpdates) {
            updateData["flags.pf1-next.choices"] = { ...plan.mergedChoices };
          }
          // Automatic Bonus Progression selections persisted strictly under flags["pf1-next"].abp (NEVER flags.pf1.*)
          if (plan.abpActive && plan.abpSelectionsToPersist) {
            updateData["flags.pf1-next.abp"] = cloneRecord(plan.abpSelectionsToPersist);
          }
          await actor.update(updateData);
          didActorUpdate = true;
        }
      });

      // Phase 2: Archetypes (AFTER class items exist; lock released so applyArchetypesToLiveActor acquires withActorLock cleanly)
      if (plan.hasArchetypeWork) {
        const archOutcome = await applyArchetypesToLiveActor(actor, plan.targetArchetypeIds, {
          index,
          rulesetVariant: plan.rulesetVariant,
        });
        if (!archOutcome.applied) {
          const rollbackErrors = await performBestEffortRevert(actor, { ...backup, createdItemIds }, {
            didActorUpdate,
            didUpdateItems,
            didDeleteItems,
            createdItemIds,
          });
          return {
            applied: false,
            rolledBack: didActorUpdate || didUpdateItems || didDeleteItems || createdItemIds.length > 0,
            errors: [...archOutcome.errors, ...rollbackErrors],
            warnings: plan.warnings,
            snapshotId: null,
            summary: {
              ...plan.summary,
              archetypesSuppressed: 0,
              archetypesDelayed: 0,
              archetypesCreated: 0,
              archetypesSynced: false,
            },
          };
        }

        archetypesSuppressed = archOutcome.summary.suppressedCount;
        archetypesDelayed = archOutcome.summary.delayedCount;
        archetypesCreated = archOutcome.summary.createdCount;
        archetypesSynced = true;
        appliedArchetypeSnapshotId = archOutcome.snapshotId;

        // Record archetype rollback metadata on the saved backup snapshot
        const updatedBackup: BuilderCommitBackupSnapshot = {
          ...backup,
          createdItemIds: [...createdItemIds],
          archetypesApplied: Boolean(archOutcome.snapshotId),
          archetypeSnapshotId: archOutcome.snapshotId,
        };
        if (typeof actor.setFlag === "function") {
          await actor.setFlag("pf1-next", "lastBuilderCommitBackup", updatedBackup);
        } else if (typeof actor.update === "function") {
          await actor.update({ "flags.pf1-next.lastBuilderCommitBackup": updatedBackup });
        }
      }

      return {
        applied: true,
        rolledBack: false,
        errors: [],
        warnings: plan.warnings,
        snapshotId,
        summary: {
          ...plan.summary,
          archetypesSuppressed,
          archetypesDelayed,
          archetypesCreated,
          archetypesSynced,
        },
      };
    } catch (err) {
      const rollbackErrors: string[] = [];
      let anyMutated = didActorUpdate || didUpdateItems || didDeleteItems || createdItemIds.length > 0;
      if (appliedArchetypeSnapshotId) {
        anyMutated = true;
        try {
          const archUndo = await rollbackLastArchetypeApplication(actor, appliedArchetypeSnapshotId);
          if (!archUndo.restored && archUndo.error) {
            rollbackErrors.push(`Archetype rollback failed: ${archUndo.error}`);
          }
        } catch (archErr) {
          rollbackErrors.push(`Archetype rollback failed: ${(archErr as Error)?.message ?? String(archErr)}`);
        }
      }
      if (anyMutated) {
        rollbackErrors.push(
          ...(await performBestEffortRevert(actor, { ...backup, createdItemIds }, {
            didActorUpdate,
            didUpdateItems,
            didDeleteItems,
            createdItemIds,
          })),
        );
      }
      return {
        applied: false,
        rolledBack: anyMutated,
        errors: [(err as Error)?.message ?? String(err), ...rollbackErrors],
        warnings: plan.warnings,
        snapshotId: null,
        summary: {
          ...plan.summary,
          archetypesSuppressed: 0,
          archetypesDelayed: 0,
          archetypesCreated: 0,
          archetypesSynced: false,
        },
      };
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Explicit Rollback of Last Builder Commit                                  */
/* -------------------------------------------------------------------------- */

export async function rollbackLastBuilderCommit(
  actor: ExtendedLiveActorLike | null | undefined,
): Promise<BuilderRollbackOutcome> {
  if (!actor || actor.isOwner === false) {
    return {
      restored: false,
      error: "Only the GM or owner can undo the last builder commit.",
      snapshotId: null,
      summary: { deletedCount: 0, restoredItemCount: 0, recreatedCount: 0, archetypeRolledBack: false },
    };
  }

  return withBuilderCommitLock(getActorLockKey(actor), async () => {
    const rawBackup = getActorFlag(actor, "pf1-next", "lastBuilderCommitBackup");
    if (!isPlainObject(rawBackup) || typeof rawBackup.snapshotId !== "string") {
      return {
        restored: false,
        error: "No builder commit backup available to undo.",
        snapshotId: null,
        summary: { deletedCount: 0, restoredItemCount: 0, recreatedCount: 0, archetypeRolledBack: false },
      };
    }

    const backup = cloneRecord(rawBackup) as unknown as BuilderCommitBackupSnapshot;
    const errors: string[] = [];
    let archetypeRolledBack = false;
    let deletedCount = 0;
    let restoredItemCount = 0;
    let recreatedCount = 0;

    try {
      // 1. Revert archetype application FIRST (while committed class items still exist!)
      if (backup.archetypesApplied) {
        const archHistRaw = getActorFlag(actor, "pf1-next", "archetypeHistory");
        const topSnap = Array.isArray(archHistRaw) && archHistRaw.length > 0
          ? (archHistRaw[archHistRaw.length - 1] as { snapshotId?: string } | undefined)
          : undefined;
        if (!backup.archetypeSnapshotId || topSnap?.snapshotId === backup.archetypeSnapshotId) {
          const archUndo = await rollbackLastArchetypeApplication(actor, backup.archetypeSnapshotId ?? undefined);
          if (archUndo.restored) {
            archetypeRolledBack = true;
          } else if (archUndo.error) {
            errors.push(`Archetype rollback warning: ${archUndo.error}`);
          }
        } else {
          errors.push("Skipped archetype rollback because newer archetype changes were applied afterward.");
        }
      }

      // 2. Revert embedded items and actor fields inside withActorLock
      await withActorLock(getActorLockKey(actor), async () => {
        const liveItems = getActorItems(actor);
        const liveIds = new Set(liveItems.map((i) => i.id));

        const idsToDelete = (backup.createdItemIds ?? []).filter((id) => liveIds.has(id));
        if (idsToDelete.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
          await actor.deleteEmbeddedDocuments("Item", idsToDelete);
          deletedCount = idsToDelete.length;
          for (const id of idsToDelete) liveIds.delete(id);
        }

        const toRecreate = (backup.deletedItemData ?? [])
          .filter((d) => typeof d._id !== "string" || !liveIds.has(d._id))
          .map((d) => cloneRecord(d));
        if (toRecreate.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
          await actor.createEmbeddedDocuments("Item", toRecreate, { keepId: true });
          recreatedCount = toRecreate.length;
          for (const d of toRecreate) {
            if (typeof d._id === "string") liveIds.add(d._id);
          }
        }

        const updatesToRestore = (backup.updatedItemPriorStates ?? [])
          .filter((st) => liveIds.has(st.id))
          .map((st) => ({ _id: st.id, ...cloneRecord(st.patch) }));
        if (updatesToRestore.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
          await actor.updateEmbeddedDocuments("Item", updatesToRestore);
          restoredItemCount = updatesToRestore.length;
        }

        if (typeof actor.update === "function") {
          await actor.update(buildActorRestorePatch(backup, actor));
        }
      });

      return {
        restored: true,
        ...(errors.length > 0 ? { errors } : {}),
        snapshotId: backup.snapshotId,
        summary: {
          deletedCount,
          restoredItemCount,
          recreatedCount,
          archetypeRolledBack,
        },
      };
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err);
      return {
        restored: false,
        error: msg,
        errors: [msg, ...errors],
        snapshotId: backup.snapshotId,
        summary: {
          deletedCount,
          restoredItemCount,
          recreatedCount,
          archetypeRolledBack,
        },
      };
    }
  });
}
