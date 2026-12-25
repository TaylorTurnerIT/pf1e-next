/**
 * PF1e-Next Pure-TypeScript Compiled Rule Index (`module/rules/compiled-index.ts`).
 *
 * Loads, indexes, and serves O(1) lookups over the deterministically compiled
 * `packs/next-overrides/*.json` Rule Element overlays produced by
 * `tools/compile_pf1_next_packs.py`.
 *
 * Design invariants:
 * - Zero Foundry VTT globals, zero DOM dependencies, zero Node-only top-level imports.
 * - Supports direct JSON bundle injection (Vitest / unit tests), custom sync/async
 *   loaders, and browser/Foundry asset loading via `fetch`.
 * - Bridges directly into `PrerequisiteDAG` (`toFeatDefinition`) and the 14
 *   PF1e-Next Rule Element schemas for Phase 3 Character Builder, Spellbook,
 *   and Actor preparation.
 *
 * Provenance: `original_book_verified: false`.
 */

import {
  DEFAULT_PROVENANCE,
  type ArchetypeReplaceRule,
  type ChoiceSetRule,
  type PF1RuleElementSource,
  type RulesetScope,
  type RulesetVariant,
  type SpellEffectLinkRule,
} from "../engine/types";
import {
  normalizeClassTag,
  normalizeFeatId,
  type FeatDefinition,
  type PrerequisiteClause,
} from "../engine/prerequisite-dag";
import {
  normalizeRaceSlug,
  type CompiledRaceEnergyResistance,
  type CompiledRaceEntry,
  type CompiledRaceSenses,
  type CompiledRaceSource,
  type CompiledRacesCatalogCounts,
  type CompiledRacesCatalogPack,
} from "./racial-traits-engine";

export type {
  CompiledRaceEnergyResistance,
  CompiledRaceEntry,
  CompiledRaceSenses,
  CompiledRaceSource,
  CompiledRacesCatalogCounts,
  CompiledRacesCatalogPack,
};

/* -------------------------------------------------------------------------- */
/*  Compiled Pack Filenames & JSON Contracts                                  */
/* -------------------------------------------------------------------------- */

export const COMPILED_PACK_FILENAMES = Object.freeze({
  featsPrereqs: "compiled_feats_prereqs.json",
  spellEffectLinks: "compiled_spell_effect_links.json",
  itemRules: "compiled_item_rules.json",
  traitRules: "compiled_trait_rules.json",
  archetypeRules: "compiled_archetype_rules.json",
  classAbilities: "compiled_class_abilities.json",
  equipmentCatalog: "compiled_equipment_catalog.json",
  curatedConsumables: "curated_consumables.json",
  curatedSpellBuffs: "curated_spell_buffs.json",
  monsterCatalog: "compiled_monster_catalog.json",
  racesCatalog: "compiled_races_catalog.json",
  mythicTech: "compiled_mythic_tech.json",
  companionsRhdUe: "compiled_companions_rhd_ue.json",
  eitrOverrides: "eitr_2021_overrides.json",
  manifest: "manifest.json",
} as const);

export type CompiledPackKey = keyof typeof COMPILED_PACK_FILENAMES;
export type CompiledPackFilename = (typeof COMPILED_PACK_FILENAMES)[CompiledPackKey];

export type CompiledEitrStatus =
  | "retained"
  | "removed"
  | "consolidated"
  | "altered"
  | "new";

export interface CompiledFeatPrereqNode {
  readonly featId: string;
  readonly name: string;
  readonly types: readonly string[];
  readonly prerequisites: readonly PrerequisiteClause[];
  readonly eitrPrerequisites?: readonly PrerequisiteClause[];
  readonly eitrStatus: CompiledEitrStatus;
  readonly eitrWeaponGroupUpgrade?: boolean;
  readonly firstLevelOnly?: boolean;
  readonly repeatable?: boolean;
  readonly requiresDistinctChoice?: boolean;
  readonly casterLevelMin?: number;
  readonly rulesetScope?: RulesetScope;
  readonly uuid?: string;
  readonly sourceBook?: string;
}

export interface CompiledFeatsPrereqsPack {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly excludesAlchemistExtractsForSpellCastingPrereqs?: boolean;
  readonly base1ppCount: number;
  readonly eitrNewCount: number;
  readonly totalCount: number;
  readonly shapeCounts?: Readonly<Record<string, number>>;
  readonly feats: readonly CompiledFeatPrereqNode[];
}

export interface CompiledSpellEffectLinkEntry {
  readonly spellId: string;
  readonly name: string;
  readonly uuid: string;
  readonly school: string;
  readonly level: number;
  readonly linkKind: string;
  readonly effectLink: SpellEffectLinkRule;
}

export interface CompiledSpellEffectLinksPack {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly totalCoreSpells: number;
  readonly applicableSpells: number;
  readonly compiledCount: number;
  readonly applicableCoveragePct: number;
  readonly allCoreSpellsCoveragePct: number;
  readonly spells: readonly CompiledSpellEffectLinkEntry[];
}

export interface CompiledItemRuleEntry {
  readonly id: string;
  readonly name: string;
  readonly uuid: string;
  readonly pack: string;
  readonly kind: "item" | "feat" | "buff";
  readonly wasProseOnly: boolean;
  readonly rules: readonly PF1RuleElementSource[];
}

export interface CompiledItemRulesPack {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly totalDocsAudited: number;
  readonly compiledCount: number;
  readonly primaryProseOnlyAutomationPct: number;
  readonly overallAutomationPct: number;
  readonly items: readonly CompiledItemRuleEntry[];
}

export interface CompiledTraitRuleEntry {
  readonly traitId: string;
  readonly name: string;
  readonly uuid?: string;
  readonly category: string;
  readonly rules: readonly PF1RuleElementSource[];
}

export interface CompiledRacialTraitRuleEntry {
  readonly traitId: string;
  readonly name: string;
  readonly uuid?: string;
  readonly race: string;
  readonly raceSlug: string;
  readonly isAlternate: boolean;
  readonly replacesTraits: readonly string[];
  readonly rules: readonly PF1RuleElementSource[];
}

export interface CompiledTraitRulesPack {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly compiledTraitsCount: number;
  readonly compiledRacialTraitsCount: number;
  readonly traits: readonly CompiledTraitRuleEntry[];
  readonly racialTraits: readonly CompiledRacialTraitRuleEntry[];
}

export interface CompiledArchetypeEntry {
  readonly archetypeId: string;
  readonly name: string;
  readonly baseClass: string;
  readonly baseClassTag: string;
  readonly sourceBook: string;
  readonly stackingNotes: string;
  readonly mutuallyExclusiveWith?: readonly string[];
  readonly unchainedMonkCompatible?: boolean;
  readonly rule: ArchetypeReplaceRule;
}

export interface CompiledArchetypeRulesPack {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly totalCount: number;
  readonly archetypes: readonly CompiledArchetypeEntry[];
}

export interface CompiledClassAbilityEntry {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
  readonly abilityType: "ex" | "su" | "sp" | null;
  readonly classes: readonly string[];
  readonly uuid: string;
  readonly source: string;
  readonly wasProseOnly: boolean;
  readonly original_book_verified: false;
  readonly rules: readonly PF1RuleElementSource[];
}

export interface CompiledClassAbilitiesPack {
  readonly schemaVersion: string;
  readonly compiler?: string;
  readonly original_book_verified: false;
  readonly totalYamlFiles?: number;
  readonly folderDocsSkipped?: number;
  readonly totalScanned?: number;
  readonly compiledCount: number;
  readonly curatedApplied?: number;
  readonly wasProseOnlyCount?: number;
  readonly totalRuleElements?: number;
  readonly invalidRuleElements?: number;
  readonly danglingLegacyPf1Uuids?: number;
  readonly ruleTypeCounts?: Readonly<Record<string, number>>;
  readonly byAbilityType?: Readonly<Record<string, number>>;
  readonly classAbilities: readonly CompiledClassAbilityEntry[];
}

export interface CompiledEitrUniversalOption {
  readonly optionId: string;
  readonly name: string;
  readonly minBab: number;
  readonly replaces1ppFeats: readonly string[];
  readonly rules: readonly PF1RuleElementSource[];
}

export interface CompiledEitrWeaponGroupUpgrade {
  readonly featId: string;
  readonly name: string;
  readonly groupConstraint: string;
  readonly choiceSetRule: ChoiceSetRule;
}

export interface CompiledEitrRemovedFeat {
  readonly featId: string;
  readonly name: string;
  readonly replacedBy: string;
  readonly satisfiesDownstreamPrereqs: readonly string[];
}

export interface CompiledEitrMergedOrNewFeat {
  readonly featId: string;
  readonly name: string;
  readonly status: string;
  readonly absorbs1ppFeats: readonly string[];
  readonly prerequisites: readonly PrerequisiteClause[];
  readonly summary: string;
}

export interface CompiledEitrAlteredFeat {
  readonly featId: string;
  readonly name: string;
  readonly afterPrerequisites: readonly PrerequisiteClause[];
  readonly effectNote: string;
}

export interface CompiledEitrAddedApgFeat {
  readonly featId: string;
  readonly name: string;
  readonly note: string;
}

export interface CompiledEitrClassOverride {
  readonly classId: string;
  readonly overrideKind: string;
  readonly replacedOrCompensatedFeature: string;
  readonly replacement: string;
}

export interface CompiledEitrOverridesManifest {
  readonly schemaVersion: string;
  readonly rulesetId: "elephant_in_the_room_2021";
  readonly sourceTitle: string;
  readonly printingEdition: string;
  readonly original_book_verified: false;
  readonly totalFeatsCovered: number;
  readonly catalogScope: {
    readonly totalFeatsInPdf: number;
    readonly chapter1FeatsCount: number;
    readonly appendixVMonsterFeatsCount: number;
  };
  readonly universalCombatOptions: readonly CompiledEitrUniversalOption[];
  readonly weaponGroupUpgrades: readonly CompiledEitrWeaponGroupUpgrade[];
  readonly removedFeats: readonly CompiledEitrRemovedFeat[];
  readonly consolidatedFeatAliases: Readonly<Record<string, readonly string[]>>;
  readonly mergedAndNewFeats: readonly CompiledEitrMergedOrNewFeat[];
  readonly alteredFeats: readonly CompiledEitrAlteredFeat[];
  readonly addedApgFeats: readonly CompiledEitrAddedApgFeat[];
  readonly classOverrides: readonly CompiledEitrClassOverride[];
}

export interface CompiledOverridesManifest {
  readonly schemaVersion: string;
  readonly compiler: string;
  readonly irVersion: string;
  readonly irTotalRecords: number;
  readonly original_book_verified: false;
  readonly counts: Readonly<Record<string, number>>;
  readonly files: Readonly<Record<string, { readonly bytes: number; readonly sha256?: string }>>;
}

export interface CompiledEquipmentMaterialRef {
  readonly normal: string | null;
  readonly addon: readonly string[];
}

export interface CompiledEquipmentEntry {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
  readonly pack: string;
  readonly itemType: string;
  readonly subType: string | null;
  readonly equipmentSubtype: string | null;
  readonly uuid: string;
  readonly price: number | null;
  readonly priceUnit: string | null;
  readonly weight: number | null;
  readonly hp: number | null;
  readonly hardness: number | null;
  readonly masterwork: boolean;
  readonly enh: number | null;
  readonly material: CompiledEquipmentMaterialRef;
  readonly weaponGroups: readonly string[];
  readonly weaponProperties: readonly string[];
  readonly damageFormula: string | null;
  readonly damageTypes: readonly string[];
  readonly critRange: number | null;
  readonly critMultiplier: number | null;
  readonly armorAc: number | null;
  readonly armorAcp: number | null;
  readonly armorMaxDex: number | null;
  readonly armorAsf: number | null;
  readonly equipmentSlot: string | null;
  readonly auraSchool: string | null;
  readonly cl: number | null;
  readonly original_book_verified: false;
}

export interface CuratedEquipmentOverlayEntry {
  readonly id: string;
  readonly name: string;
  readonly original_book_verified: false;
  readonly rules: readonly PF1RuleElementSource[];
  readonly [key: string]: unknown;
}

export interface CompiledEquipmentCatalogOverlays {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly specialMaterials: Readonly<Record<string, CuratedEquipmentOverlayEntry>>;
  readonly weaponEnchantments: Readonly<Record<string, CuratedEquipmentOverlayEntry>>;
  readonly armorShieldEnchantments: Readonly<Record<string, CuratedEquipmentOverlayEntry>>;
}

export interface CompiledEquipmentCatalogPack {
  readonly schemaVersion: string;
  readonly description?: string;
  readonly original_book_verified: false;
  readonly counts: Readonly<Record<string, number>>;
  readonly weapons: readonly CompiledEquipmentEntry[];
  readonly ammo: readonly CompiledEquipmentEntry[];
  readonly armors: readonly CompiledEquipmentEntry[];
  readonly shields: readonly CompiledEquipmentEntry[];
  readonly items: readonly CompiledEquipmentEntry[];
  readonly curatedOverlays: CompiledEquipmentCatalogOverlays;
}

export interface CuratedConsumableEntry {
  readonly id: string;
  readonly name: string;
  readonly uuid: string;
  readonly consumableKind: string;
  readonly priceGp?: number;
  readonly original_book_verified: false;
  readonly rules: readonly PF1RuleElementSource[];
}

export interface CuratedConsumablesPack {
  readonly schemaVersion: string;
  readonly description?: string;
  readonly original_book_verified: false;
  readonly consumables: readonly CuratedConsumableEntry[];
}

export interface CuratedSpellBuffEntry {
  readonly id: string;
  readonly name: string;
  readonly sourcePack: "spells" | "buffs";
  readonly uuid: string;
  readonly spellId: string;
  readonly spellDocId: string;
  readonly category: "buff" | "defense" | "concealment" | "hazard" | "debuff" | "utility";
  readonly original_book_verified: false;
  readonly rules: readonly PF1RuleElementSource[];
}

export interface CuratedSpellBuffsPack {
  readonly schemaVersion: string;
  readonly description?: string;
  readonly original_book_verified: false;
  readonly spellBuffs: readonly CuratedSpellBuffEntry[];
}

export interface CompiledMonsterEntry {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
  readonly pack: "monster-templates" | "template-abilities" | "monster-abilities" | string;
  readonly uuid: string;
  readonly itemType: string;
  readonly subType: string | null;
  readonly abilityType: string | null;
  readonly crOffset: string | null;
  readonly simple: boolean;
  readonly acquired: boolean;
  readonly inherited: boolean;
  readonly summons: boolean;
  readonly creatureTypes: readonly string[];
  readonly structuredChangesCount: number;
  readonly hasActions: boolean;
  readonly hasDr: boolean;
  readonly hasEres: boolean;
  readonly original_book_verified: false;
}

export interface CuratedMonsterOverlayEntry {
  readonly id: string;
  readonly name: string;
  readonly pack: "monster-templates" | "template-abilities" | "monster-abilities" | string;
  readonly uuid: string;
  readonly original_book_verified: false;
  readonly rules: readonly PF1RuleElementSource[];
  readonly [key: string]: unknown;
}

export interface CompiledMonsterCatalogOverlays {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly templates: Readonly<Record<string, CuratedMonsterOverlayEntry>>;
  readonly abilities: Readonly<Record<string, CuratedMonsterOverlayEntry>>;
}

export interface CompiledMonsterCatalogPack {
  readonly schemaVersion: string;
  readonly description?: string;
  readonly original_book_verified: false;
  readonly counts: Readonly<Record<string, number>>;
  readonly monsterTemplates: readonly CompiledMonsterEntry[];
  readonly templateAbilities: readonly CompiledMonsterEntry[];
  readonly monsterAbilities: readonly CompiledMonsterEntry[];
  readonly curatedOverlays: CompiledMonsterCatalogOverlays;
}

export interface CompiledSourceRef {
  readonly id: string;
  readonly pages?: string;
}

export interface CompiledRawChange {
  readonly formula?: string;
  readonly id?: string;
  readonly operator?: string;
  readonly target?: string;
  readonly type?: string;
}

export interface CompiledMythicSurgeTier {
  readonly die: string;
  readonly minTier: number;
  readonly maxTier: number;
}

export interface CompiledMythicUniversalUnlock {
  readonly ability: string;
  readonly tier: number;
}

export interface CompiledMythicProgression {
  readonly mythicPowerFormula: string;
  readonly original_book_verified: false;
  readonly surgeDieByTier: readonly CompiledMythicSurgeTier[];
  readonly universalUnlocksByTier: readonly CompiledMythicUniversalUnlock[];
}

export interface CompiledMythicPathEntry {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly tag: string | null;
  readonly subType: string | null;
  readonly hd: number | null;
  readonly bonusHpPerTier: number | null;
  readonly bab: string | null;
  readonly savingThrows: Readonly<{ fort: string | null; ref: string | null; will: string | null }>;
  readonly skillsPerLevel: number | null;
  readonly tags: readonly string[];
  readonly sources: readonly CompiledSourceRef[];
  readonly rawChanges: readonly CompiledRawChange[];
  readonly rules: readonly PF1RuleElementSource[];
  readonly uuid: string;
  readonly original_book_verified: false;
}

export interface CompiledTechItemEntry {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly subType: string | null;
  readonly equipmentSubtype: string | null;
  readonly weaponSubtype: string | null;
  readonly category: string;
  readonly folder: string;
  readonly slot: string | null;
  readonly artifact: boolean;
  readonly technology: boolean;
  readonly timeworn: boolean;
  readonly capacity: number | null;
  readonly implant: number | null;
  readonly install: number | null;
  readonly weight: number | null;
  readonly price: Readonly<{ base: number | null; unit: string | null }> | null;
  readonly uses: Readonly<{ maxFormula: string | null; per: string | null; value: number | null }> | null;
  readonly flags: readonly string[];
  readonly properties: readonly string[];
  readonly tags: readonly string[];
  readonly links: Readonly<Record<string, unknown>>;
  readonly sources: readonly CompiledSourceRef[];
  readonly rawChanges: readonly CompiledRawChange[];
  readonly rules: readonly PF1RuleElementSource[];
  readonly uuid: string;
  readonly original_book_verified: false;
}

export interface CompiledMythicTechPack {
  readonly schemaVersion: string;
  readonly description?: string;
  readonly original_book_verified: false;
  readonly counts: Readonly<Record<string, unknown>>;
  readonly mythicProgression: CompiledMythicProgression;
  readonly mythicPaths: readonly CompiledMythicPathEntry[];
  readonly technologyItems: readonly CompiledTechItemEntry[];
}

export interface CompiledCompanionFeatureEntry {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly subType: string | null;
  readonly abilityType: string | null;
  readonly folder: string;
  readonly tag: string | null;
  readonly uses: Readonly<{ maxFormula: string | null; per: string | null; value: number | null }> | null;
  readonly sources: readonly CompiledSourceRef[];
  readonly rawChanges: readonly CompiledRawChange[];
  readonly rules: readonly PF1RuleElementSource[];
  readonly uuid: string;
  readonly original_book_verified: false;
}

export interface CompiledRacialHdEntry {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly tag: string | null;
  readonly subType: string | null;
  readonly hd: number | null;
  readonly hdDie: string | null;
  readonly bab: string | null;
  readonly savingThrows: Readonly<{ fort: string | null; ref: string | null; will: string | null }>;
  readonly skillsPerLevel: number | null;
  readonly classSkills: readonly string[];
  readonly weaponProficiencies: readonly string[];
  readonly sources: readonly CompiledSourceRef[];
  readonly rawChanges: readonly CompiledRawChange[];
  readonly rules: readonly PF1RuleElementSource[];
  readonly uuid: string;
  readonly original_book_verified: false;
}

export interface CompiledUltimateEquipmentResultEntry {
  readonly id: string;
  readonly name: string | null;
  readonly type: string;
  readonly range: readonly [number, number];
  readonly weight: number;
  readonly text: string | null;
  readonly documentCollection: string | null;
  readonly documentId: string | null;
  readonly documentUuid: string | null;
}

export interface CompiledUltimateEquipmentTableEntry {
  readonly id: string;
  readonly name: string;
  readonly formula: string;
  readonly replacement: boolean;
  readonly results: readonly CompiledUltimateEquipmentResultEntry[];
  readonly uuid: string;
  readonly original_book_verified: false;
}

export interface CompiledCompanionsRhdUePack {
  readonly schemaVersion: string;
  readonly description?: string;
  readonly original_book_verified: false;
  readonly counts: Readonly<Record<string, number>>;
  readonly companionFeatures: readonly CompiledCompanionFeatureEntry[];
  readonly racialHd: readonly CompiledRacialHdEntry[];
  readonly ultimateEquipmentTables: readonly CompiledUltimateEquipmentTableEntry[];
}

export interface CompiledRuleIndexBundle {
  readonly featsPrereqs?: CompiledFeatsPrereqsPack;
  readonly spellEffectLinks?: CompiledSpellEffectLinksPack;
  readonly itemRules?: CompiledItemRulesPack;
  readonly traitRules?: CompiledTraitRulesPack;
  readonly archetypeRules?: CompiledArchetypeRulesPack;
  readonly classAbilities?: CompiledClassAbilitiesPack;
  readonly equipmentCatalog?: CompiledEquipmentCatalogPack;
  readonly curatedConsumables?: CuratedConsumablesPack;
  readonly curatedSpellBuffs?: CuratedSpellBuffsPack;
  readonly monsterCatalog?: CompiledMonsterCatalogPack;
  readonly racesCatalog?: CompiledRacesCatalogPack;
  readonly mythicTech?: CompiledMythicTechPack;
  readonly companionsRhdUe?: CompiledCompanionsRhdUePack;
  readonly eitrOverrides?: CompiledEitrOverridesManifest;
  readonly manifest?: CompiledOverridesManifest;
}

export interface CompiledFeatFilter {
  readonly rulesetVariant?: RulesetVariant;
  readonly featType?: string;
  readonly eitrStatus?: CompiledEitrStatus;
}

export interface CompiledRuleIndexStats {
  readonly featPrereqCount: number;
  readonly spellEffectLinkCount: number;
  readonly itemRuleEntryCount: number;
  readonly traitEntryCount: number;
  readonly racialTraitEntryCount: number;
  readonly archetypeCount: number;
  readonly classAbilityCount: number;
  readonly equipmentCatalogCount: number;
  readonly curatedConsumableCount: number;
  readonly curatedSpellBuffCount: number;
  readonly monsterCatalogCount: number;
  readonly curatedMonsterOverlayCount: number;
  readonly racesCatalogCount: number;
  readonly mythicPathsCount: number;
  readonly technologyItemsCount: number;
  readonly companionFeaturesCount: number;
  readonly racialHdCount: number;
  readonly ultimateEquipmentTablesCount: number;
  readonly eitrFeatsCovered: number;
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Normalization Helpers                                                     */
/* -------------------------------------------------------------------------- */

const UNCHAINED_TO_BASE_CLASS: Readonly<Record<string, string>> = Object.freeze({
  unchained_barbarian: "barbarian",
  unchained_monk: "monk",
  unchained_rogue: "rogue",
  unchained_summoner: "summoner",
});

function normalizeLookupName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeSpellId(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const stripped = lower.startsWith("spell:") ? lower.slice(6) : lower;
  const snake = stripped.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `spell:${snake}`;
}

function normalizeEntityId(raw: string): string {
  return raw.trim().toLowerCase();
}

function normalizeUuidKey(raw: string): string {
  const trimmed = raw.trim();
  // Transparently accept legacy Compendium.pf1.<pack>.* lookups by mapping to pf1-next
  if (trimmed.startsWith("Compendium.pf1.")) {
    return `Compendium.pf1-next.${trimmed.slice("Compendium.pf1.".length)}`;
  }
  return trimmed;
}

function expandCompendiumUuidAliases(raw: string): readonly string[] {
  const norm = normalizeUuidKey(raw);
  const aliases = [norm];
  const fourSeg = /^(Compendium\.pf1-next\.[^.]+)\.(?:Item|RollTable)\.([^.]+)$/.exec(norm);
  if (fourSeg) {
    aliases.push(`${fourSeg[1]}.${fourSeg[2]}`);
    return aliases;
  }
  const threeSeg = /^(Compendium\.pf1-next\.[^.]+)\.([^.]+)$/.exec(norm);
  if (threeSeg) {
    aliases.push(`${threeSeg[1]}.Item.${threeSeg[2]}`);
    aliases.push(`${threeSeg[1]}.RollTable.${threeSeg[2]}`);
  }
  return aliases;
}

/**
 * Convert a compiled feat prerequisite node directly into a `FeatDefinition`
 * consumable by `checkFeatPrerequisites()` in `module/engine/prerequisite-dag.ts`.
 */
export function toFeatDefinition(node: CompiledFeatPrereqNode): FeatDefinition {
  return {
    id: node.featId,
    name: node.name,
    types: node.types,
    prerequisites: node.prerequisites,
    ...(node.eitrPrerequisites !== undefined
      ? { eitrPrerequisites: node.eitrPrerequisites }
      : {}),
    ...(node.firstLevelOnly !== undefined
      ? { firstLevelOnly: node.firstLevelOnly }
      : {}),
    ...(node.repeatable !== undefined
      ? { repeatable: node.repeatable }
      : {}),
    ...(node.requiresDistinctChoice !== undefined
      ? { requiresDistinctChoice: node.requiresDistinctChoice }
      : {}),
    ...(node.casterLevelMin !== undefined
      ? { casterLevelMin: node.casterLevelMin }
      : {}),
  };
}

/* -------------------------------------------------------------------------- */
/*  O(1) CompiledRuleIndex                                                    */
/* -------------------------------------------------------------------------- */

export class CompiledRuleIndex {
  readonly original_book_verified = DEFAULT_PROVENANCE.original_book_verified;

  private readonly manifest?: CompiledOverridesManifest;
  private readonly eitrOverrides?: CompiledEitrOverridesManifest;

  private readonly allFeats: readonly CompiledFeatPrereqNode[];
  private readonly featById = new Map<string, CompiledFeatPrereqNode>();
  private readonly featByNormName = new Map<string, CompiledFeatPrereqNode>();
  private readonly featByUuid = new Map<string, CompiledFeatPrereqNode>();

  private readonly allSpells: readonly CompiledSpellEffectLinkEntry[];
  private readonly spellById = new Map<string, CompiledSpellEffectLinkEntry>();
  private readonly spellByNormName = new Map<string, CompiledSpellEffectLinkEntry>();
  private readonly spellByUuid = new Map<string, CompiledSpellEffectLinkEntry>();

  private readonly allItems: readonly CompiledItemRuleEntry[];
  private readonly itemByUuid = new Map<string, CompiledItemRuleEntry>();
  private readonly itemById = new Map<string, CompiledItemRuleEntry>();
  private readonly itemByNormName = new Map<string, CompiledItemRuleEntry>();

  private readonly allTraits: readonly CompiledTraitRuleEntry[];
  private readonly allRacialTraits: readonly CompiledRacialTraitRuleEntry[];
  private readonly traitById = new Map<string, CompiledTraitRuleEntry | CompiledRacialTraitRuleEntry>();
  private readonly traitByUuid = new Map<string, CompiledTraitRuleEntry | CompiledRacialTraitRuleEntry>();
  private readonly traitByNormName = new Map<string, CompiledTraitRuleEntry | CompiledRacialTraitRuleEntry>();
  private readonly racialTraitsByRace = new Map<string, CompiledRacialTraitRuleEntry[]>();

  private readonly allArchetypes: readonly CompiledArchetypeEntry[];
  private readonly archetypeById = new Map<string, CompiledArchetypeEntry>();
  private readonly archetypeByNormName = new Map<string, CompiledArchetypeEntry>();
  private readonly archetypesByClass = new Map<string, CompiledArchetypeEntry[]>();

  private readonly allClassAbilities: readonly CompiledClassAbilityEntry[];
  private readonly classAbilityById = new Map<string, CompiledClassAbilityEntry>();
  private readonly classAbilityByTag = new Map<string, CompiledClassAbilityEntry>();
  private readonly classAbilityByNormName = new Map<string, CompiledClassAbilityEntry>();
  private readonly classAbilityByUuid = new Map<string, CompiledClassAbilityEntry>();

  private readonly allEquipmentEntries: readonly CompiledEquipmentEntry[];
  private readonly equipmentById = new Map<string, CompiledEquipmentEntry>();
  private readonly equipmentByTag = new Map<string, CompiledEquipmentEntry>();
  private readonly equipmentByNormName = new Map<string, CompiledEquipmentEntry>();
  private readonly equipmentByUuid = new Map<string, CompiledEquipmentEntry>();
  private readonly curatedOverlayById = new Map<string, CuratedEquipmentOverlayEntry>();
  private readonly curatedOverlayByNormName = new Map<string, CuratedEquipmentOverlayEntry>();

  private readonly allCuratedConsumables: readonly CuratedConsumableEntry[];
  private readonly consumableById = new Map<string, CuratedConsumableEntry>();
  private readonly consumableByNormName = new Map<string, CuratedConsumableEntry>();
  private readonly consumableByUuid = new Map<string, CuratedConsumableEntry>();

  private readonly allCuratedSpellBuffs: readonly CuratedSpellBuffEntry[];
  private readonly spellBuffById = new Map<string, CuratedSpellBuffEntry>();
  private readonly spellBuffBySpellId = new Map<string, CuratedSpellBuffEntry>();
  private readonly spellBuffBySpellDocId = new Map<string, CuratedSpellBuffEntry>();
  private readonly spellBuffByNormName = new Map<string, CuratedSpellBuffEntry>();
  private readonly spellBuffByUuid = new Map<string, CuratedSpellBuffEntry>();

  private readonly allMonsterEntries: readonly CompiledMonsterEntry[];
  private readonly monsterById = new Map<string, CompiledMonsterEntry>();
  private readonly monsterByTag = new Map<string, CompiledMonsterEntry>();
  private readonly monsterByNormName = new Map<string, CompiledMonsterEntry>();
  private readonly monsterByUuid = new Map<string, CompiledMonsterEntry>();
  private readonly allCuratedMonsterOverlays: readonly CuratedMonsterOverlayEntry[];
  private readonly curatedMonsterOverlayById = new Map<string, CuratedMonsterOverlayEntry>();
  private readonly curatedMonsterOverlayByTag = new Map<string, CuratedMonsterOverlayEntry>();
  private readonly curatedMonsterOverlayByNormName = new Map<string, CuratedMonsterOverlayEntry>();
  private readonly curatedMonsterOverlayByUuid = new Map<string, CuratedMonsterOverlayEntry>();

  private readonly allRaces: readonly CompiledRaceEntry[];
  private readonly raceById = new Map<string, CompiledRaceEntry>();
  private readonly raceBySlug = new Map<string, CompiledRaceEntry>();
  private readonly raceByNormName = new Map<string, CompiledRaceEntry>();
  private readonly raceByUuid = new Map<string, CompiledRaceEntry>();

  private readonly allMythicPaths: readonly CompiledMythicPathEntry[];
  private readonly mythicPathById = new Map<string, CompiledMythicPathEntry>();
  private readonly mythicPathBySlug = new Map<string, CompiledMythicPathEntry>();
  private readonly mythicPathByNormName = new Map<string, CompiledMythicPathEntry>();
  private readonly mythicPathByUuid = new Map<string, CompiledMythicPathEntry>();

  private readonly allTechItems: readonly CompiledTechItemEntry[];
  private readonly techItemById = new Map<string, CompiledTechItemEntry>();
  private readonly techItemBySlug = new Map<string, CompiledTechItemEntry>();
  private readonly techItemByNormName = new Map<string, CompiledTechItemEntry>();
  private readonly techItemByUuid = new Map<string, CompiledTechItemEntry>();

  private readonly allCompanionFeatures: readonly CompiledCompanionFeatureEntry[];
  private readonly companionFeatureById = new Map<string, CompiledCompanionFeatureEntry>();
  private readonly companionFeatureBySlug = new Map<string, CompiledCompanionFeatureEntry>();
  private readonly companionFeatureByNormName = new Map<string, CompiledCompanionFeatureEntry>();
  private readonly companionFeatureByUuid = new Map<string, CompiledCompanionFeatureEntry>();

  private readonly allRacialHd: readonly CompiledRacialHdEntry[];
  private readonly racialHdById = new Map<string, CompiledRacialHdEntry>();
  private readonly racialHdBySlug = new Map<string, CompiledRacialHdEntry>();
  private readonly racialHdByNormName = new Map<string, CompiledRacialHdEntry>();
  private readonly racialHdByUuid = new Map<string, CompiledRacialHdEntry>();

  private readonly allUeTables: readonly CompiledUltimateEquipmentTableEntry[];
  private readonly ueTableById = new Map<string, CompiledUltimateEquipmentTableEntry>();
  private readonly ueTableBySlug = new Map<string, CompiledUltimateEquipmentTableEntry>();
  private readonly ueTableByNormName = new Map<string, CompiledUltimateEquipmentTableEntry>();
  private readonly ueTableByUuid = new Map<string, CompiledUltimateEquipmentTableEntry>();

  private readonly eitrRemovedSet = new Set<string>();
  private readonly eitrWeaponGroupByFeatId = new Map<string, CompiledEitrWeaponGroupUpgrade>();

  constructor(bundle: CompiledRuleIndexBundle = {}) {
    this.manifest = bundle.manifest;
    this.eitrOverrides = bundle.eitrOverrides;

    // 1. Index Feat Prerequisites DAG
    this.allFeats = bundle.featsPrereqs?.feats ?? [];
    for (let i = 0; i < this.allFeats.length; i += 1) {
      const f = this.allFeats[i]!;
      this.featById.set(normalizeFeatId(f.featId), f);
      const nn = normalizeLookupName(f.name);
      if (nn && !this.featByNormName.has(nn)) {
        this.featByNormName.set(nn, f);
      }
      if (f.uuid) {
        this.featByUuid.set(f.uuid, f);
      }
    }

    // 2. Index SpellEffectLinks
    this.allSpells = bundle.spellEffectLinks?.spells ?? [];
    for (let i = 0; i < this.allSpells.length; i += 1) {
      const sp = this.allSpells[i]!;
      this.spellById.set(normalizeSpellId(sp.spellId), sp);
      const nn = normalizeLookupName(sp.name);
      if (nn && !this.spellByNormName.has(nn)) {
        this.spellByNormName.set(nn, sp);
      }
      if (sp.uuid) {
        this.spellByUuid.set(sp.uuid, sp);
      }
    }

    // 3. Index Item / Feat / Buff Rule Elements (preferring pf1-next core pack entries on name/id collision)
    this.allItems = bundle.itemRules?.items ?? [];
    for (let i = 0; i < this.allItems.length; i += 1) {
      const it = this.allItems[i]!;
      this.itemByUuid.set(it.uuid, it);

      const idKey = normalizeEntityId(it.id);
      const existingById = this.itemById.get(idKey);
      const isCore = it.pack.startsWith("pf1-core/");
      if (!existingById || (isCore && !existingById.pack.startsWith("pf1-core/"))) {
        this.itemById.set(idKey, it);
      }

      const nn = normalizeLookupName(it.name);
      const existingByName = this.itemByNormName.get(nn);
      if (nn && (!existingByName || (isCore && !existingByName.pack.startsWith("pf1-core/")))) {
        this.itemByNormName.set(nn, it);
      }
    }

    // 4. Index Traits & Alternate Racial Traits
    this.allTraits = bundle.traitRules?.traits ?? [];
    for (let i = 0; i < this.allTraits.length; i += 1) {
      const tr = this.allTraits[i]!;
      this.traitById.set(normalizeEntityId(tr.traitId), tr);
      if (tr.uuid) {
        this.traitByUuid.set(tr.uuid, tr);
      }
      const nn = normalizeLookupName(tr.name);
      if (nn && !this.traitByNormName.has(nn)) {
        this.traitByNormName.set(nn, tr);
      }
    }

    this.allRacialTraits = bundle.traitRules?.racialTraits ?? [];
    for (let i = 0; i < this.allRacialTraits.length; i += 1) {
      const rt = this.allRacialTraits[i]!;
      this.traitById.set(normalizeEntityId(rt.traitId), rt);
      if (rt.uuid) {
        this.traitByUuid.set(rt.uuid, rt);
      }
      const nn = normalizeLookupName(rt.name);
      if (nn && !this.traitByNormName.has(nn)) {
        this.traitByNormName.set(nn, rt);
      }
      const rSlug = rt.raceSlug ? normalizeClassTag(rt.raceSlug) : normalizeClassTag(rt.race);
      if (rSlug) {
        let list = this.racialTraitsByRace.get(rSlug);
        if (!list) {
          list = [];
          this.racialTraitsByRace.set(rSlug, list);
        }
        list.push(rt);
      }
    }

    // 5. Index Archetypes
    this.allArchetypes = bundle.archetypeRules?.archetypes ?? [];
    for (let i = 0; i < this.allArchetypes.length; i += 1) {
      const arch = this.allArchetypes[i]!;
      this.archetypeById.set(normalizeEntityId(arch.archetypeId), arch);
      const nn = normalizeLookupName(arch.name);
      if (nn && !this.archetypeByNormName.has(nn)) {
        this.archetypeByNormName.set(nn, arch);
      }
      const clsTag = normalizeClassTag(arch.baseClassTag);
      let list = this.archetypesByClass.get(clsTag);
      if (!list) {
        list = [];
        this.archetypesByClass.set(clsTag, list);
      }
      list.push(arch);
    }

    // 5B. Index Class Abilities
    this.allClassAbilities = bundle.classAbilities?.classAbilities ?? [];
    for (let i = 0; i < this.allClassAbilities.length; i += 1) {
      const ca = this.allClassAbilities[i]!;
      this.classAbilityById.set(normalizeEntityId(ca.id), ca);
      if (ca.tag) {
        this.classAbilityByTag.set(normalizeEntityId(ca.tag), ca);
      }
      if (ca.uuid) {
        this.classAbilityByUuid.set(ca.uuid, ca);
      }
      const nn = normalizeLookupName(ca.name);
      if (nn && !this.classAbilityByNormName.has(nn)) {
        this.classAbilityByNormName.set(nn, ca);
      }
    }

    // 5C. Index Equipment Catalog & Curated Material/Enchantment Overlays
    const eqPack = bundle.equipmentCatalog;
    const eqEntries: CompiledEquipmentEntry[] = eqPack
      ? [
          ...(eqPack.weapons ?? []),
          ...(eqPack.ammo ?? []),
          ...(eqPack.armors ?? []),
          ...(eqPack.shields ?? []),
          ...(eqPack.items ?? []),
        ]
      : [];
    this.allEquipmentEntries = eqEntries;
    for (let i = 0; i < eqEntries.length; i += 1) {
      const eq = eqEntries[i]!;
      this.equipmentById.set(normalizeEntityId(eq.id), eq);
      if (eq.tag) {
        const tagKey = normalizeEntityId(eq.tag);
        if (!this.equipmentByTag.has(tagKey)) {
          this.equipmentByTag.set(tagKey, eq);
        }
      }
      if (eq.uuid) {
        for (const alias of expandCompendiumUuidAliases(eq.uuid)) {
          if (!this.equipmentByUuid.has(alias)) {
            this.equipmentByUuid.set(alias, eq);
          }
        }
      }
      const nn = normalizeLookupName(eq.name);
      if (nn && !this.equipmentByNormName.has(nn)) {
        this.equipmentByNormName.set(nn, eq);
      }
    }
    if (eqPack?.curatedOverlays) {
      const groups = [
        eqPack.curatedOverlays.specialMaterials,
        eqPack.curatedOverlays.weaponEnchantments,
        eqPack.curatedOverlays.armorShieldEnchantments,
      ];
      for (const group of groups) {
        if (!group) continue;
        for (const [key, entry] of Object.entries(group)) {
          this.curatedOverlayById.set(key, entry);
          this.curatedOverlayById.set(normalizeEntityId(key), entry);
          if (entry.id) {
            this.curatedOverlayById.set(entry.id, entry);
            this.curatedOverlayById.set(normalizeEntityId(entry.id), entry);
          }
          const nn = normalizeLookupName(entry.name);
          if (nn && !this.curatedOverlayByNormName.has(nn)) {
            this.curatedOverlayByNormName.set(nn, entry);
          }
        }
      }
    }

    // 5D. Index Curated Consumables
    this.allCuratedConsumables = bundle.curatedConsumables?.consumables ?? [];
    for (let i = 0; i < this.allCuratedConsumables.length; i += 1) {
      const cons = this.allCuratedConsumables[i]!;
      this.consumableById.set(normalizeEntityId(cons.id), cons);
      if (cons.uuid) {
        for (const alias of expandCompendiumUuidAliases(cons.uuid)) {
          if (!this.consumableByUuid.has(alias)) {
            this.consumableByUuid.set(alias, cons);
          }
        }
      }
      const nn = normalizeLookupName(cons.name);
      if (nn && !this.consumableByNormName.has(nn)) {
        this.consumableByNormName.set(nn, cons);
      }
    }

    // 5E. Index Curated Spell & Buff Overlays
    this.allCuratedSpellBuffs = bundle.curatedSpellBuffs?.spellBuffs ?? [];
    for (let i = 0; i < this.allCuratedSpellBuffs.length; i += 1) {
      const sb = this.allCuratedSpellBuffs[i]!;
      this.spellBuffById.set(normalizeEntityId(sb.id), sb);
      if (sb.spellId) {
        const spIdKey = normalizeSpellId(sb.spellId);
        if (!this.spellBuffBySpellId.has(spIdKey)) {
          this.spellBuffBySpellId.set(spIdKey, sb);
        }
      }
      if (sb.spellDocId) {
        const docKey = normalizeEntityId(sb.spellDocId);
        if (!this.spellBuffBySpellDocId.has(docKey)) {
          this.spellBuffBySpellDocId.set(docKey, sb);
        }
      }
      if (sb.uuid) {
        for (const alias of expandCompendiumUuidAliases(sb.uuid)) {
          if (!this.spellBuffByUuid.has(alias)) {
            this.spellBuffByUuid.set(alias, sb);
          }
        }
      }
      const nn = normalizeLookupName(sb.name);
      if (nn && !this.spellBuffByNormName.has(nn)) {
        this.spellBuffByNormName.set(nn, sb);
      }
    }
    // Second pass: index linked spells pack UUID aliases from spellDocId without overwriting direct sb.uuid entries
    for (let i = 0; i < this.allCuratedSpellBuffs.length; i += 1) {
      const sb = this.allCuratedSpellBuffs[i]!;
      if (sb.spellDocId) {
        const linkedSpellUuid = `Compendium.pf1-next.spells.${sb.spellDocId}`;
        for (const alias of expandCompendiumUuidAliases(linkedSpellUuid)) {
          if (!this.spellBuffByUuid.has(alias)) {
            this.spellBuffByUuid.set(alias, sb);
          }
        }
      }
    }

    // 5F. Index Monster Templates, Template Abilities, UMRs & Curated Monster Overlays
    const monsterPack = bundle.monsterCatalog;
    const monsterEntries: CompiledMonsterEntry[] = monsterPack
      ? [
          ...(monsterPack.monsterTemplates ?? []),
          ...(monsterPack.templateAbilities ?? []),
          ...(monsterPack.monsterAbilities ?? []),
        ]
      : [];
    this.allMonsterEntries = monsterEntries;
    for (let i = 0; i < monsterEntries.length; i += 1) {
      const m = monsterEntries[i]!;
      this.monsterById.set(normalizeEntityId(m.id), m);
      if (m.tag) {
        const tagKey = normalizeEntityId(m.tag);
        if (!this.monsterByTag.has(tagKey)) {
          this.monsterByTag.set(tagKey, m);
        }
      }
      if (m.uuid) {
        for (const alias of expandCompendiumUuidAliases(m.uuid)) {
          if (!this.monsterByUuid.has(alias)) {
            this.monsterByUuid.set(alias, m);
          }
        }
      }
      const nn = normalizeLookupName(m.name);
      if (nn && !this.monsterByNormName.has(nn)) {
        this.monsterByNormName.set(nn, m);
      }
    }
    const monsterOverlayList: CuratedMonsterOverlayEntry[] = [];
    if (monsterPack?.curatedOverlays) {
      const overlayGroups = [
        monsterPack.curatedOverlays.templates,
        monsterPack.curatedOverlays.abilities,
      ];
      for (const group of overlayGroups) {
        if (!group) continue;
        for (const [key, entry] of Object.entries(group)) {
          monsterOverlayList.push(entry);
          this.curatedMonsterOverlayById.set(key, entry);
          this.curatedMonsterOverlayById.set(normalizeEntityId(key), entry);
          if (entry.id) {
            this.curatedMonsterOverlayById.set(entry.id, entry);
            this.curatedMonsterOverlayById.set(normalizeEntityId(entry.id), entry);
          }
          const linkedEntry = this.monsterById.get(normalizeEntityId(entry.id ?? key));
          if (linkedEntry?.tag) {
            const tagKey = normalizeEntityId(linkedEntry.tag);
            if (!this.curatedMonsterOverlayByTag.has(tagKey)) {
              this.curatedMonsterOverlayByTag.set(tagKey, entry);
            }
          }
          if (entry.uuid) {
            for (const alias of expandCompendiumUuidAliases(entry.uuid)) {
              if (!this.curatedMonsterOverlayByUuid.has(alias)) {
                this.curatedMonsterOverlayByUuid.set(alias, entry);
              }
            }
          }
          const nn = normalizeLookupName(entry.name);
          if (nn && !this.curatedMonsterOverlayByNormName.has(nn)) {
            this.curatedMonsterOverlayByNormName.set(nn, entry);
          }
        }
      }
    }
    this.allCuratedMonsterOverlays = monsterOverlayList;

    // 5G. Index Races Catalog (80 races, zero prose scraping)
    this.allRaces = bundle.racesCatalog?.races ?? [];
    for (let i = 0; i < this.allRaces.length; i += 1) {
      const race = this.allRaces[i]!;
      this.raceById.set(normalizeEntityId(race.id), race);
      const slugKey = normalizeRaceSlug(race.slug);
      if (slugKey && !this.raceBySlug.has(slugKey)) {
        this.raceBySlug.set(slugKey, race);
      }
      const nameSlugKey = normalizeRaceSlug(race.name);
      if (nameSlugKey && !this.raceBySlug.has(nameSlugKey)) {
        this.raceBySlug.set(nameSlugKey, race);
      }
      const nn = normalizeLookupName(race.name);
      if (nn && !this.raceByNormName.has(nn)) {
        this.raceByNormName.set(nn, race);
      }
      if (race.uuid) {
        for (const alias of expandCompendiumUuidAliases(race.uuid)) {
          if (!this.raceByUuid.has(alias)) {
            this.raceByUuid.set(alias, race);
          }
        }
      }
    }

    // 5H. Index Mythic Paths & Technology Catalog
    this.allMythicPaths = bundle.mythicTech?.mythicPaths ?? [];
    for (let i = 0; i < this.allMythicPaths.length; i += 1) {
      const mp = this.allMythicPaths[i]!;
      this.mythicPathById.set(normalizeEntityId(mp.id), mp);
      if (mp.slug) {
        const sk = normalizeClassTag(mp.slug);
        if (sk && !this.mythicPathBySlug.has(sk)) this.mythicPathBySlug.set(sk, mp);
      }
      if (mp.tag) {
        const tk = normalizeEntityId(mp.tag);
        if (tk && !this.mythicPathBySlug.has(tk)) this.mythicPathBySlug.set(tk, mp);
      }
      const nn = normalizeLookupName(mp.name);
      if (nn && !this.mythicPathByNormName.has(nn)) this.mythicPathByNormName.set(nn, mp);
      const nameSlug = normalizeClassTag(mp.name);
      if (nameSlug && !this.mythicPathBySlug.has(nameSlug)) this.mythicPathBySlug.set(nameSlug, mp);
      if (mp.uuid) {
        for (const alias of expandCompendiumUuidAliases(mp.uuid)) {
          if (!this.mythicPathByUuid.has(alias)) this.mythicPathByUuid.set(alias, mp);
        }
      }
    }

    this.allTechItems = bundle.mythicTech?.technologyItems ?? [];
    for (let i = 0; i < this.allTechItems.length; i += 1) {
      const ti = this.allTechItems[i]!;
      this.techItemById.set(normalizeEntityId(ti.id), ti);
      const slugKey = normalizeClassTag(ti.name);
      if (slugKey && !this.techItemBySlug.has(slugKey)) this.techItemBySlug.set(slugKey, ti);
      const nn = normalizeLookupName(ti.name);
      if (nn && !this.techItemByNormName.has(nn)) this.techItemByNormName.set(nn, ti);
      if (ti.uuid) {
        for (const alias of expandCompendiumUuidAliases(ti.uuid)) {
          if (!this.techItemByUuid.has(alias)) this.techItemByUuid.set(alias, ti);
        }
      }
    }

    // 5I. Index Companion Features, Racial HD & Ultimate Equipment RollTables
    this.allCompanionFeatures = bundle.companionsRhdUe?.companionFeatures ?? [];
    for (let i = 0; i < this.allCompanionFeatures.length; i += 1) {
      const cf = this.allCompanionFeatures[i]!;
      this.companionFeatureById.set(normalizeEntityId(cf.id), cf);
      if (cf.tag) {
        const tk = normalizeClassTag(cf.tag);
        if (tk && !this.companionFeatureBySlug.has(tk)) this.companionFeatureBySlug.set(tk, cf);
      }
      const slugKey = normalizeClassTag(cf.name);
      if (slugKey && !this.companionFeatureBySlug.has(slugKey)) this.companionFeatureBySlug.set(slugKey, cf);
      const nn = normalizeLookupName(cf.name);
      if (nn && !this.companionFeatureByNormName.has(nn)) this.companionFeatureByNormName.set(nn, cf);
      if (cf.uuid) {
        for (const alias of expandCompendiumUuidAliases(cf.uuid)) {
          if (!this.companionFeatureByUuid.has(alias)) this.companionFeatureByUuid.set(alias, cf);
        }
      }
    }

    this.allRacialHd = bundle.companionsRhdUe?.racialHd ?? [];
    for (let i = 0; i < this.allRacialHd.length; i += 1) {
      const rhd = this.allRacialHd[i]!;
      this.racialHdById.set(normalizeEntityId(rhd.id), rhd);
      if (rhd.slug) {
        const sk = normalizeClassTag(rhd.slug);
        if (sk && !this.racialHdBySlug.has(sk)) this.racialHdBySlug.set(sk, rhd);
      }
      if (rhd.tag) {
        const tk = normalizeClassTag(rhd.tag);
        if (tk && !this.racialHdBySlug.has(tk)) this.racialHdBySlug.set(tk, rhd);
      }
      const nameSlug = normalizeClassTag(rhd.name);
      if (nameSlug && !this.racialHdBySlug.has(nameSlug)) this.racialHdBySlug.set(nameSlug, rhd);
      const nn = normalizeLookupName(rhd.name);
      if (nn && !this.racialHdByNormName.has(nn)) this.racialHdByNormName.set(nn, rhd);
      if (rhd.uuid) {
        for (const alias of expandCompendiumUuidAliases(rhd.uuid)) {
          if (!this.racialHdByUuid.has(alias)) this.racialHdByUuid.set(alias, rhd);
        }
      }
    }

    this.allUeTables = bundle.companionsRhdUe?.ultimateEquipmentTables ?? [];
    for (let i = 0; i < this.allUeTables.length; i += 1) {
      const tbl = this.allUeTables[i]!;
      this.ueTableById.set(normalizeEntityId(tbl.id), tbl);
      const slugKey = normalizeClassTag(tbl.name);
      if (slugKey && !this.ueTableBySlug.has(slugKey)) this.ueTableBySlug.set(slugKey, tbl);
      const nn = normalizeLookupName(tbl.name);
      if (nn && !this.ueTableByNormName.has(nn)) this.ueTableByNormName.set(nn, tbl);
      if (tbl.uuid) {
        for (const alias of expandCompendiumUuidAliases(tbl.uuid)) {
          if (!this.ueTableByUuid.has(alias)) this.ueTableByUuid.set(alias, tbl);
        }
      }
    }

    // 6. Index EitR 2021 Overrides
    if (this.eitrOverrides) {
      for (const rem of this.eitrOverrides.removedFeats) {
        this.eitrRemovedSet.add(normalizeFeatId(rem.featId));
      }
      for (const wg of this.eitrOverrides.weaponGroupUpgrades) {
        this.eitrWeaponGroupByFeatId.set(normalizeFeatId(wg.featId), wg);
      }
    }
  }

  getManifest(): CompiledOverridesManifest | undefined {
    return this.manifest;
  }

  getStats(): CompiledRuleIndexStats {
    return {
      featPrereqCount: this.allFeats.length,
      spellEffectLinkCount: this.allSpells.length,
      itemRuleEntryCount: this.allItems.length,
      traitEntryCount: this.allTraits.length,
      racialTraitEntryCount: this.allRacialTraits.length,
      archetypeCount: this.allArchetypes.length,
      classAbilityCount: this.allClassAbilities.length,
      equipmentCatalogCount: this.allEquipmentEntries.length,
      curatedConsumableCount: this.allCuratedConsumables.length,
      curatedSpellBuffCount: this.allCuratedSpellBuffs.length,
      monsterCatalogCount: this.allMonsterEntries.length,
      curatedMonsterOverlayCount: this.allCuratedMonsterOverlays.length,
      racesCatalogCount: this.allRaces.length,
      mythicPathsCount: this.allMythicPaths.length,
      technologyItemsCount: this.allTechItems.length,
      companionFeaturesCount: this.allCompanionFeatures.length,
      racialHdCount: this.allRacialHd.length,
      ultimateEquipmentTablesCount: this.allUeTables.length,
      eitrFeatsCovered: this.eitrOverrides?.totalFeatsCovered ?? 0,
      original_book_verified: false,
    };
  }

  getCompiledFeatPrereq(idOrNameOrUuid: string): CompiledFeatPrereqNode | undefined {
    if (!idOrNameOrUuid || !idOrNameOrUuid.trim()) return undefined;
    const raw = idOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.featByUuid.get(normalizeUuidKey(raw));
    }
    const byId = this.featById.get(normalizeFeatId(raw));
    if (byId) return byId;
    return this.featByNormName.get(normalizeLookupName(raw));
  }

  getAllCompiledFeatPrereqs(filter?: CompiledFeatFilter): readonly CompiledFeatPrereqNode[] {
    if (!filter) return this.allFeats;
    const typeLower = filter.featType?.trim().toLowerCase();
    return this.allFeats.filter((feat) => {
      if (filter.rulesetVariant === "paizo_1pp" && feat.rulesetScope === "eitr_2021") {
        return false;
      }
      if (filter.rulesetVariant === "eitr_2021" && feat.eitrStatus === "removed") {
        return false;
      }
      if (filter.eitrStatus !== undefined && feat.eitrStatus !== filter.eitrStatus) {
        return false;
      }
      if (typeLower && !feat.types.some((t) => t.toLowerCase() === typeLower)) {
        return false;
      }
      return true;
    });
  }

  getCompiledSpellEffectLink(idOrNameOrUuid: string): CompiledSpellEffectLinkEntry | undefined {
    if (!idOrNameOrUuid || !idOrNameOrUuid.trim()) return undefined;
    const raw = idOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.spellByUuid.get(normalizeUuidKey(raw));
    }
    const byId = this.spellById.get(normalizeSpellId(raw));
    if (byId) return byId;
    return this.spellByNormName.get(normalizeLookupName(raw));
  }

  getAllCompiledSpellEffectLinks(): readonly CompiledSpellEffectLinkEntry[] {
    return this.allSpells;
  }

  getCompiledArchetypesForClass(baseClassTag: string): readonly CompiledArchetypeEntry[] {
    if (!baseClassTag || !baseClassTag.trim()) return [];
    const norm = normalizeClassTag(baseClassTag);
    const direct = this.archetypesByClass.get(norm);
    if (direct && direct.length > 0) return direct;

    // Official Unchained-to-base archetype lookup (filtering Monk archetypes by unchainedMonkCompatible)
    const baseEq = UNCHAINED_TO_BASE_CLASS[norm];
    if (!baseEq) return [];
    const baseList = this.archetypesByClass.get(baseEq) ?? [];
    if (norm === "unchained_monk") {
      return baseList.filter((a) => a.unchainedMonkCompatible === true);
    }
    return baseList;
  }

  getCompiledArchetype(idOrName: string): CompiledArchetypeEntry | undefined {
    if (!idOrName || !idOrName.trim()) return undefined;
    const byId = this.archetypeById.get(normalizeEntityId(idOrName));
    if (byId) return byId;
    return this.archetypeByNormName.get(normalizeLookupName(idOrName));
  }

  getAllCompiledArchetypes(): readonly CompiledArchetypeEntry[] {
    return this.allArchetypes;
  }

  getCompiledClassAbility(idOrTagOrNameOrUuid: string): CompiledClassAbilityEntry | undefined {
    if (!idOrTagOrNameOrUuid || !idOrTagOrNameOrUuid.trim()) return undefined;
    const raw = idOrTagOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.classAbilityByUuid.get(normalizeUuidKey(raw));
    }
    const idKey = normalizeEntityId(raw);
    return (
      this.classAbilityById.get(idKey)
      ?? this.classAbilityByTag.get(idKey)
      ?? this.classAbilityByNormName.get(normalizeLookupName(raw))
    );
  }

  getCompiledClassAbilityRules(idOrTagOrNameOrUuid: string): readonly PF1RuleElementSource[] {
    return this.getCompiledClassAbility(idOrTagOrNameOrUuid)?.rules ?? [];
  }

  getAllCompiledClassAbilities(): readonly CompiledClassAbilityEntry[] {
    return this.allClassAbilities;
  }

  getCompiledEquipmentEntry(idOrTagOrNameOrUuid: string): CompiledEquipmentEntry | undefined {
    if (!idOrTagOrNameOrUuid || !idOrTagOrNameOrUuid.trim()) return undefined;
    const raw = idOrTagOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.equipmentByUuid.get(normalizeUuidKey(raw));
    }
    const idKey = normalizeEntityId(raw);
    return (
      this.equipmentById.get(idKey)
      ?? this.equipmentByTag.get(idKey)
      ?? this.equipmentByNormName.get(normalizeLookupName(raw))
    );
  }

  getCuratedEquipmentOverlay(idOrName: string): CuratedEquipmentOverlayEntry | undefined {
    if (!idOrName || !idOrName.trim()) return undefined;
    const raw = idOrName.trim();
    return (
      this.curatedOverlayById.get(raw)
      ?? this.curatedOverlayById.get(normalizeEntityId(raw))
      ?? this.curatedOverlayByNormName.get(normalizeLookupName(raw))
    );
  }

  getCuratedConsumable(idOrNameOrUuid: string): CuratedConsumableEntry | undefined {
    if (!idOrNameOrUuid || !idOrNameOrUuid.trim()) return undefined;
    const raw = idOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.consumableByUuid.get(normalizeUuidKey(raw));
    }
    return (
      this.consumableById.get(normalizeEntityId(raw))
      ?? this.consumableByNormName.get(normalizeLookupName(raw))
    );
  }

  getAllCuratedConsumables(): readonly CuratedConsumableEntry[] {
    return this.allCuratedConsumables;
  }

  getCuratedSpellBuff(idOrNameOrUuid: string): CuratedSpellBuffEntry | undefined {
    if (!idOrNameOrUuid || !idOrNameOrUuid.trim()) return undefined;
    const raw = idOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.spellBuffByUuid.get(normalizeUuidKey(raw));
    }
    const idKey = normalizeEntityId(raw);
    return (
      this.spellBuffById.get(idKey)
      ?? this.spellBuffBySpellId.get(normalizeSpellId(raw))
      ?? this.spellBuffBySpellDocId.get(idKey)
      ?? this.spellBuffByNormName.get(normalizeLookupName(raw))
    );
  }

  getAllCuratedSpellBuffs(): readonly CuratedSpellBuffEntry[] {
    return this.allCuratedSpellBuffs;
  }

  getCompiledMonsterEntry(idOrTagOrNameOrUuid: string): CompiledMonsterEntry | undefined {
    if (!idOrTagOrNameOrUuid || !idOrTagOrNameOrUuid.trim()) return undefined;
    const raw = idOrTagOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.monsterByUuid.get(normalizeUuidKey(raw));
    }
    const idKey = normalizeEntityId(raw);
    return (
      this.monsterById.get(idKey)
      ?? this.monsterByTag.get(idKey)
      ?? this.monsterByNormName.get(normalizeLookupName(raw))
    );
  }

  getCuratedMonsterOverlay(idOrTagOrNameOrUuid: string): CuratedMonsterOverlayEntry | undefined {
    if (!idOrTagOrNameOrUuid || !idOrTagOrNameOrUuid.trim()) return undefined;
    const raw = idOrTagOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.curatedMonsterOverlayByUuid.get(normalizeUuidKey(raw));
    }
    const idKey = normalizeEntityId(raw);
    return (
      this.curatedMonsterOverlayById.get(raw)
      ?? this.curatedMonsterOverlayById.get(idKey)
      ?? this.curatedMonsterOverlayByTag.get(idKey)
      ?? this.curatedMonsterOverlayByNormName.get(normalizeLookupName(raw))
    );
  }

  getAllCuratedMonsterOverlays(): readonly CuratedMonsterOverlayEntry[] {
    return this.allCuratedMonsterOverlays;
  }

  getCompiledRace(idOrSlugOrNameOrUuid: string): CompiledRaceEntry | undefined {
    if (!idOrSlugOrNameOrUuid || !idOrSlugOrNameOrUuid.trim()) return undefined;
    const raw = idOrSlugOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.raceByUuid.get(normalizeUuidKey(raw));
    }
    const byId = this.raceById.get(normalizeEntityId(raw));
    if (byId) return byId;
    const slugKey = normalizeRaceSlug(raw);
    if (slugKey) {
      const bySlug = this.raceBySlug.get(slugKey);
      if (bySlug) return bySlug;
    }
    return this.raceByNormName.get(normalizeLookupName(raw));
  }

  getAllCompiledRaces(): readonly CompiledRaceEntry[] {
    return this.allRaces;
  }

  getCompiledMythicPath(idOrSlugOrNameOrUuid: string): CompiledMythicPathEntry | undefined {
    if (!idOrSlugOrNameOrUuid || !idOrSlugOrNameOrUuid.trim()) return undefined;
    const raw = idOrSlugOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.mythicPathByUuid.get(normalizeUuidKey(raw));
    }
    const idKey = normalizeEntityId(raw);
    const slugKey = normalizeClassTag(raw);
    return (
      this.mythicPathById.get(idKey)
      ?? this.mythicPathBySlug.get(idKey)
      ?? (slugKey ? this.mythicPathBySlug.get(slugKey) : undefined)
      ?? this.mythicPathByNormName.get(normalizeLookupName(raw))
    );
  }

  getAllCompiledMythicPaths(): readonly CompiledMythicPathEntry[] {
    return this.allMythicPaths;
  }

  getCompiledTechItem(idOrSlugOrNameOrUuid: string): CompiledTechItemEntry | undefined {
    if (!idOrSlugOrNameOrUuid || !idOrSlugOrNameOrUuid.trim()) return undefined;
    const raw = idOrSlugOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.techItemByUuid.get(normalizeUuidKey(raw));
    }
    const slugKey = normalizeClassTag(raw);
    return (
      this.techItemById.get(normalizeEntityId(raw))
      ?? (slugKey ? this.techItemBySlug.get(slugKey) : undefined)
      ?? this.techItemByNormName.get(normalizeLookupName(raw))
    );
  }

  getAllCompiledTechItems(): readonly CompiledTechItemEntry[] {
    return this.allTechItems;
  }

  getCompiledCompanionFeature(idOrSlugOrNameOrUuid: string): CompiledCompanionFeatureEntry | undefined {
    if (!idOrSlugOrNameOrUuid || !idOrSlugOrNameOrUuid.trim()) return undefined;
    const raw = idOrSlugOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.companionFeatureByUuid.get(normalizeUuidKey(raw));
    }
    const slugKey = normalizeClassTag(raw);
    return (
      this.companionFeatureById.get(normalizeEntityId(raw))
      ?? (slugKey ? this.companionFeatureBySlug.get(slugKey) : undefined)
      ?? this.companionFeatureByNormName.get(normalizeLookupName(raw))
    );
  }

  getAllCompiledCompanionFeatures(): readonly CompiledCompanionFeatureEntry[] {
    return this.allCompanionFeatures;
  }

  getCompiledRacialHd(idOrSlugOrNameOrUuid: string): CompiledRacialHdEntry | undefined {
    if (!idOrSlugOrNameOrUuid || !idOrSlugOrNameOrUuid.trim()) return undefined;
    const raw = idOrSlugOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.racialHdByUuid.get(normalizeUuidKey(raw));
    }
    const slugKey = normalizeClassTag(raw);
    return (
      this.racialHdById.get(normalizeEntityId(raw))
      ?? (slugKey ? this.racialHdBySlug.get(slugKey) : undefined)
      ?? this.racialHdByNormName.get(normalizeLookupName(raw))
    );
  }

  getAllCompiledRacialHd(): readonly CompiledRacialHdEntry[] {
    return this.allRacialHd;
  }

  getCompiledUltimateEquipmentTable(idOrSlugOrNameOrUuid: string): CompiledUltimateEquipmentTableEntry | undefined {
    if (!idOrSlugOrNameOrUuid || !idOrSlugOrNameOrUuid.trim()) return undefined;
    const raw = idOrSlugOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.ueTableByUuid.get(normalizeUuidKey(raw));
    }
    const slugKey = normalizeClassTag(raw);
    return (
      this.ueTableById.get(normalizeEntityId(raw))
      ?? (slugKey ? this.ueTableBySlug.get(slugKey) : undefined)
      ?? this.ueTableByNormName.get(normalizeLookupName(raw))
    );
  }

  getAllCompiledUltimateEquipmentTables(): readonly CompiledUltimateEquipmentTableEntry[] {
    return this.allUeTables;
  }

  getCompiledItemEntry(idOrNameOrUuid: string): CompiledItemRuleEntry | undefined {
    if (!idOrNameOrUuid || !idOrNameOrUuid.trim()) return undefined;
    const raw = idOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.itemByUuid.get(normalizeUuidKey(raw));
    }
    const byId = this.itemById.get(normalizeEntityId(raw));
    if (byId) return byId;
    return this.itemByNormName.get(normalizeLookupName(raw));
  }

  getCompiledItemRules(idOrNameOrUuid: string): readonly PF1RuleElementSource[] {
    return this.getCompiledItemEntry(idOrNameOrUuid)?.rules ?? [];
  }

  getAllCompiledItemEntries(): readonly CompiledItemRuleEntry[] {
    return this.allItems;
  }

  getCompiledTraitEntry(
    idOrNameOrUuid: string,
  ): CompiledTraitRuleEntry | CompiledRacialTraitRuleEntry | undefined {
    if (!idOrNameOrUuid || !idOrNameOrUuid.trim()) return undefined;
    const raw = idOrNameOrUuid.trim();
    if (raw.startsWith("Compendium.")) {
      return this.traitByUuid.get(normalizeUuidKey(raw));
    }
    const byId = this.traitById.get(normalizeEntityId(raw));
    if (byId) return byId;
    return this.traitByNormName.get(normalizeLookupName(raw));
  }

  getCompiledTraitRules(idOrNameOrUuid: string): readonly PF1RuleElementSource[] {
    return this.getCompiledTraitEntry(idOrNameOrUuid)?.rules ?? [];
  }

  getCompiledRacialTraitsForRace(raceSlug: string): readonly CompiledRacialTraitRuleEntry[] {
    if (!raceSlug || !raceSlug.trim()) return [];
    return this.racialTraitsByRace.get(normalizeClassTag(raceSlug)) ?? [];
  }

  getAllCompiledTraits(): readonly CompiledTraitRuleEntry[] {
    return this.allTraits;
  }

  getAllCompiledRacialTraits(): readonly CompiledRacialTraitRuleEntry[] {
    return this.allRacialTraits;
  }

  getEitrOverrides(): CompiledEitrOverridesManifest | undefined {
    return this.eitrOverrides;
  }

  isEitrRemovedFeat(featId: string): boolean {
    return this.eitrRemovedSet.has(normalizeFeatId(featId));
  }

  getEitrWeaponGroupUpgrade(featId: string): CompiledEitrWeaponGroupUpgrade | undefined {
    return this.eitrWeaponGroupByFeatId.get(normalizeFeatId(featId));
  }
}

/* -------------------------------------------------------------------------- */
/*  Factory, Asset Loaders & Default Singleton Accessors                      */
/* -------------------------------------------------------------------------- */

export function createCompiledRuleIndex(bundle: CompiledRuleIndexBundle): CompiledRuleIndex {
  return new CompiledRuleIndex(bundle);
}

/**
 * Load all compiled rule packs using any custom synchronous or asynchronous JSON loader
 * (e.g., `fs.readFileSync` in headless Node/Vitest or custom asset cache in Foundry).
 */
export async function loadCompiledRuleIndex(
  loader: (filename: CompiledPackFilename) => Promise<unknown> | unknown,
): Promise<CompiledRuleIndex> {
  const [
    featsPrereqs,
    spellEffectLinks,
    itemRules,
    traitRules,
    archetypeRules,
    classAbilities,
    equipmentCatalog,
    curatedConsumables,
    curatedSpellBuffs,
    monsterCatalog,
    racesCatalog,
    mythicTech,
    companionsRhdUe,
    eitrOverrides,
    manifest,
  ] = await Promise.all([
    loader(COMPILED_PACK_FILENAMES.featsPrereqs),
    loader(COMPILED_PACK_FILENAMES.spellEffectLinks),
    loader(COMPILED_PACK_FILENAMES.itemRules),
    loader(COMPILED_PACK_FILENAMES.traitRules),
    loader(COMPILED_PACK_FILENAMES.archetypeRules),
    Promise.resolve()
      .then(() => loader(COMPILED_PACK_FILENAMES.classAbilities))
      .catch(() => undefined),
    Promise.resolve()
      .then(() => loader(COMPILED_PACK_FILENAMES.equipmentCatalog))
      .catch(() => undefined),
    Promise.resolve()
      .then(() => loader(COMPILED_PACK_FILENAMES.curatedConsumables))
      .catch(() => undefined),
    Promise.resolve()
      .then(() => loader(COMPILED_PACK_FILENAMES.curatedSpellBuffs))
      .catch(() => undefined),
    Promise.resolve()
      .then(() => loader(COMPILED_PACK_FILENAMES.monsterCatalog))
      .catch(() => undefined),
    Promise.resolve()
      .then(() => loader(COMPILED_PACK_FILENAMES.racesCatalog))
      .catch(() => undefined),
    Promise.resolve()
      .then(() => loader(COMPILED_PACK_FILENAMES.mythicTech))
      .catch(() => undefined),
    Promise.resolve()
      .then(() => loader(COMPILED_PACK_FILENAMES.companionsRhdUe))
      .catch(() => undefined),
    loader(COMPILED_PACK_FILENAMES.eitrOverrides),
    loader(COMPILED_PACK_FILENAMES.manifest),
  ]);

  return new CompiledRuleIndex({
    featsPrereqs: featsPrereqs as CompiledFeatsPrereqsPack,
    spellEffectLinks: spellEffectLinks as CompiledSpellEffectLinksPack,
    itemRules: itemRules as CompiledItemRulesPack,
    traitRules: traitRules as CompiledTraitRulesPack,
    archetypeRules: archetypeRules as CompiledArchetypeRulesPack,
    ...(classAbilities !== undefined ? { classAbilities: classAbilities as CompiledClassAbilitiesPack } : {}),
    ...(equipmentCatalog !== undefined ? { equipmentCatalog: equipmentCatalog as CompiledEquipmentCatalogPack } : {}),
    ...(curatedConsumables !== undefined ? { curatedConsumables: curatedConsumables as CuratedConsumablesPack } : {}),
    ...(curatedSpellBuffs !== undefined ? { curatedSpellBuffs: curatedSpellBuffs as CuratedSpellBuffsPack } : {}),
    ...(monsterCatalog !== undefined ? { monsterCatalog: monsterCatalog as CompiledMonsterCatalogPack } : {}),
    ...(racesCatalog !== undefined ? { racesCatalog: racesCatalog as CompiledRacesCatalogPack } : {}),
    ...(mythicTech !== undefined ? { mythicTech: mythicTech as CompiledMythicTechPack } : {}),
    ...(companionsRhdUe !== undefined ? { companionsRhdUe: companionsRhdUe as CompiledCompanionsRhdUePack } : {}),
    eitrOverrides: eitrOverrides as CompiledEitrOverridesManifest,
    manifest: manifest as CompiledOverridesManifest,
  });
}

export type FetchLike = (input: string) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}>;

/**
 * Load all compiled rule packs over HTTP / Foundry VTT static assets
 * (e.g. `loadCompiledRuleIndexFromBaseUrl("systems/pf1-next/next-overrides")`).
 * Zero Foundry globals required.
 */
export async function loadCompiledRuleIndexFromBaseUrl(
  baseUrl = "systems/pf1-next/next-overrides",
  fetchImpl?: FetchLike,
): Promise<CompiledRuleIndex> {
  const fetcher: FetchLike | undefined = fetchImpl ?? (typeof globalThis.fetch === "function"
    ? (url: string) => globalThis.fetch(url)
    : undefined);
  if (!fetcher) {
    throw new Error("No fetch implementation available for loadCompiledRuleIndexFromBaseUrl");
  }

  const normalizedBase = baseUrl.replace(/\/+$/, "");
  return loadCompiledRuleIndex(async (filename) => {
    const url = `${normalizedBase}/${filename}`;
    const res = await fetcher(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch compiled rule pack "${url}" (HTTP ${res.status})`);
    }
    return res.json();
  });
}

let defaultCompiledRuleIndex: CompiledRuleIndex = new CompiledRuleIndex();
let defaultIndexInitialized = false;
let pendingDefaultIndexLoad: Promise<CompiledRuleIndex> | null = null;

export function setDefaultCompiledRuleIndex(
  indexOrBundle: CompiledRuleIndex | CompiledRuleIndexBundle,
): CompiledRuleIndex {
  defaultCompiledRuleIndex = indexOrBundle instanceof CompiledRuleIndex
    ? indexOrBundle
    : new CompiledRuleIndex(indexOrBundle);
  defaultIndexInitialized = true;
  pendingDefaultIndexLoad = null;
  return defaultCompiledRuleIndex;
}

export function ensureDefaultCompiledRuleIndex(
  baseUrl = "systems/pf1-next/next-overrides",
  fetchImpl?: FetchLike,
): Promise<CompiledRuleIndex> {
  if (defaultIndexInitialized) return Promise.resolve(defaultCompiledRuleIndex);
  if (!pendingDefaultIndexLoad) {
    pendingDefaultIndexLoad = loadCompiledRuleIndexFromBaseUrl(baseUrl, fetchImpl)
      .then((loaded) => setDefaultCompiledRuleIndex(loaded))
      .catch((err) => {
        pendingDefaultIndexLoad = null;
        throw err;
      });
  }
  return pendingDefaultIndexLoad;
}

export function getDefaultCompiledRuleIndex(): CompiledRuleIndex {
  return defaultCompiledRuleIndex;
}

export function hasDefaultCompiledRuleIndex(): boolean {
  return defaultIndexInitialized;
}

export function resetDefaultCompiledRuleIndex(): void {
  defaultCompiledRuleIndex = new CompiledRuleIndex();
  defaultIndexInitialized = false;
  pendingDefaultIndexLoad = null;
}

/* -------------------------------------------------------------------------- */
/*  Top-Level Convenience Lookup APIs                                         */
/* -------------------------------------------------------------------------- */

export function getCompiledFeatPrereq(
  idOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledFeatPrereqNode | undefined {
  return index.getCompiledFeatPrereq(idOrNameOrUuid);
}

export function getAllCompiledFeatPrereqs(
  filter?: CompiledFeatFilter,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledFeatPrereqNode[] {
  return index.getAllCompiledFeatPrereqs(filter);
}

export function getCompiledSpellEffectLink(
  idOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledSpellEffectLinkEntry | undefined {
  return index.getCompiledSpellEffectLink(idOrNameOrUuid);
}

export function getCompiledArchetypesForClass(
  baseClassTag: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledArchetypeEntry[] {
  return index.getCompiledArchetypesForClass(baseClassTag);
}

export function getCompiledArchetype(
  idOrName: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledArchetypeEntry | undefined {
  return index.getCompiledArchetype(idOrName);
}

export function getCompiledClassAbility(
  idOrTagOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledClassAbilityEntry | undefined {
  return index.getCompiledClassAbility(idOrTagOrNameOrUuid);
}

export function getCompiledClassAbilityRules(
  idOrTagOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly PF1RuleElementSource[] {
  return index.getCompiledClassAbilityRules(idOrTagOrNameOrUuid);
}

export function getAllCompiledClassAbilities(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledClassAbilityEntry[] {
  return index.getAllCompiledClassAbilities();
}

export function getCompiledEquipmentEntry(
  idOrTagOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledEquipmentEntry | undefined {
  return index.getCompiledEquipmentEntry(idOrTagOrNameOrUuid);
}

export function getCuratedEquipmentOverlay(
  idOrName: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CuratedEquipmentOverlayEntry | undefined {
  return index.getCuratedEquipmentOverlay(idOrName);
}

export function getCuratedConsumable(
  idOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CuratedConsumableEntry | undefined {
  return index.getCuratedConsumable(idOrNameOrUuid);
}

export function getAllCuratedConsumables(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CuratedConsumableEntry[] {
  return index.getAllCuratedConsumables();
}

export function getCuratedSpellBuff(
  idOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CuratedSpellBuffEntry | undefined {
  return index.getCuratedSpellBuff(idOrNameOrUuid);
}

export function getAllCuratedSpellBuffs(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CuratedSpellBuffEntry[] {
  return index.getAllCuratedSpellBuffs();
}

export function getCompiledMonsterEntry(
  idOrTagOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledMonsterEntry | undefined {
  return index.getCompiledMonsterEntry(idOrTagOrNameOrUuid);
}

export function getCuratedMonsterOverlay(
  idOrTagOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CuratedMonsterOverlayEntry | undefined {
  return index.getCuratedMonsterOverlay(idOrTagOrNameOrUuid);
}

export function getAllCuratedMonsterOverlays(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CuratedMonsterOverlayEntry[] {
  return index.getAllCuratedMonsterOverlays();
}

export function getCompiledRace(
  idOrSlugOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledRaceEntry | undefined {
  return index.getCompiledRace(idOrSlugOrNameOrUuid);
}

export function getAllCompiledRaces(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledRaceEntry[] {
  return index.getAllCompiledRaces();
}

export function getCompiledMythicPath(
  idOrSlugOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledMythicPathEntry | undefined {
  return index.getCompiledMythicPath(idOrSlugOrNameOrUuid);
}

export function getAllCompiledMythicPaths(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledMythicPathEntry[] {
  return index.getAllCompiledMythicPaths();
}

export function getCompiledTechItem(
  idOrSlugOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledTechItemEntry | undefined {
  return index.getCompiledTechItem(idOrSlugOrNameOrUuid);
}

export function getAllCompiledTechItems(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledTechItemEntry[] {
  return index.getAllCompiledTechItems();
}

export function getCompiledCompanionFeature(
  idOrSlugOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledCompanionFeatureEntry | undefined {
  return index.getCompiledCompanionFeature(idOrSlugOrNameOrUuid);
}

export function getAllCompiledCompanionFeatures(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledCompanionFeatureEntry[] {
  return index.getAllCompiledCompanionFeatures();
}

export function getCompiledRacialHd(
  idOrSlugOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledRacialHdEntry | undefined {
  return index.getCompiledRacialHd(idOrSlugOrNameOrUuid);
}

export function getAllCompiledRacialHd(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledRacialHdEntry[] {
  return index.getAllCompiledRacialHd();
}

export function getCompiledUltimateEquipmentTable(
  idOrSlugOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledUltimateEquipmentTableEntry | undefined {
  return index.getCompiledUltimateEquipmentTable(idOrSlugOrNameOrUuid);
}

export function getAllCompiledUltimateEquipmentTables(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledUltimateEquipmentTableEntry[] {
  return index.getAllCompiledUltimateEquipmentTables();
}

export function getCompiledItemRules(
  idOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly PF1RuleElementSource[] {
  return index.getCompiledItemRules(idOrNameOrUuid);
}

export function getCompiledItemEntry(
  idOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledItemRuleEntry | undefined {
  return index.getCompiledItemEntry(idOrNameOrUuid);
}

export function getCompiledTraitRules(
  idOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly PF1RuleElementSource[] {
  return index.getCompiledTraitRules(idOrNameOrUuid);
}

export function getCompiledTraitEntry(
  idOrNameOrUuid: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledTraitRuleEntry | CompiledRacialTraitRuleEntry | undefined {
  return index.getCompiledTraitEntry(idOrNameOrUuid);
}

export function getCompiledRacialTraitsForRace(
  raceSlug: string,
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): readonly CompiledRacialTraitRuleEntry[] {
  return index.getCompiledRacialTraitsForRace(raceSlug);
}

export function getEitrOverrides(
  index: CompiledRuleIndex = defaultCompiledRuleIndex,
): CompiledEitrOverridesManifest | undefined {
  return index.getEitrOverrides();
}
