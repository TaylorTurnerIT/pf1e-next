/**
 * PF1e-Next Level-Up Newly-Unlocked Feat Spotlight Engine (`module/ux-next/apps/feat-spotlight.ts`).
 *
 * Pure-TypeScript diff engine over the compiled 2,938-feat prerequisite DAG:
 * - Evaluates eligibility across `prevSnapshot` (existing actor baseline) vs
 *   `nextSnapshot` (target builder state after level-up, class bump, feat pick,
 *   ability increase, skill bump, or archetype change).
 * - Returns ONLY feats that transitioned from ineligible -> eligible (excluding
 *   already-owned feats) while respecting strict `paizo_1pp` vs optional
 *   `eitr_2021` / `elephant_in_the_room_2021` isolation.
 * - Pre-resolves class features, proficiencies, auto-granted feats, aliases,
 *   and alignment tables ONCE per snapshot for <25ms full-DAG evaluation.
 * - Zero Foundry VTT globals, zero DOM dependencies, zero Node-only imports.
 *
 * Provenance: `original_book_verified: false`.
 */

import {
  EITR_REMOVED_FEAT_IDS,
  checkFeatPrerequisites,
  computeAutoGrantedProficienciesAndFeats,
  hasCanonicalProficiency,
  isEitrUniversalPrereqSatisfied,
  normalizeClassTag,
  normalizeFeatId,
  normalizeFeatureTag,
  parseAlignmentRequirement,
  resolveClassFeaturesWithArchetypes,
  type ActorPrerequisiteState,
  type BaseClassFeatureUnlock,
  type PF1Alignment,
  type PrerequisiteClause,
  type ProficiencyKind,
  type ProficiencyRequirementCode,
} from "../../engine/prerequisite-dag";
import {
  ABILITY_KEYS,
  DEFAULT_PROVENANCE,
  type AbilityKey,
  type ArchetypeReplaceRule,
  type RulesetVariant,
} from "../../engine/types";
import type { BenchpressingRole } from "../../engine/benchpressing-advisor";
import {
  getDefaultCompiledRuleIndex,
  type CompiledFeatPrereqNode,
  type CompiledRuleIndex,
} from "../../rules/compiled-index";
import {
  EITR_EXCLUSIVE_FEAT_IDS,
  EITR_EXTENDED_FEAT_ALIASES,
} from "../../rules/eitr-ruleset";
import {
  PRESTIGE_CLASS_CATALOG,
  normalizePrestigeClassId,
} from "../../rules/prestige-and-fractional";
import {
  BUILDER_CLASSES,
  BUILDER_RACES,
  type BuilderClassDefinition,
  type BuilderClassSpellcastingSpec,
  type BuilderRaceDefinition,
  type CharacterBuilderState,
} from "./character-builder";

/* -------------------------------------------------------------------------- */
/*  Public Types & Constants                                                  */
/* -------------------------------------------------------------------------- */

export type SpotlightRulesetInput = RulesetVariant | "elephant_in_the_room_2021";

export interface FeatSpotlightSnapshot {
  readonly rulesetVariant?: SpotlightRulesetInput;
  readonly characterLevel: number;
  readonly bab: number;
  readonly alignment: PF1Alignment;
  readonly abilities: Readonly<Record<AbilityKey, number>>;
  readonly classLevels: Readonly<Record<string, number>>;
  readonly effectiveClassLevels?: Readonly<Record<string, number>>;
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly ownedFeats: readonly string[];
  readonly baseClassFeatures?: readonly BaseClassFeatureUnlock[];
  readonly archetypes?: readonly ArchetypeReplaceRule[];
  readonly archetypeIds?: readonly string[];
  readonly extraClassFeatures?: readonly string[];
  readonly extraProficiencies?: readonly ProficiencyKind[];
  readonly maxSpellLevelByTradition?: Readonly<{
    readonly arcane?: number;
    readonly divine?: number;
    readonly psychic?: number;
  }>;
  readonly casterLevel?: number;
  readonly role?: BenchpressingRole | null;
}

export interface ComputeNewlyUnlockedFeatsOptions {
  readonly limit?: number;
  readonly rulesetVariant?: SpotlightRulesetInput;
  readonly role?: BenchpressingRole | null;
  readonly excludeOwned?: boolean;
}

export interface UnlockedFeatSpotlightEntry {
  readonly featId: string;
  readonly name: string;
  readonly types: readonly string[];
  readonly primaryType: string;
  readonly unlockReasons: readonly string[];
  readonly score: number;
  readonly eitrStatus: CompiledFeatPrereqNode["eitrStatus"];
  readonly isEitrConsolidated: boolean;
  readonly sourceBook: string | null;
}

export interface FeatSpotlightResult {
  readonly visible: boolean;
  readonly rulesetVariant: RulesetVariant;
  readonly totalUnlockedCount: number;
  readonly hasMore: boolean;
  readonly remainingCount: number;
  readonly limit: number;
  readonly feats: readonly UnlockedFeatSpotlightEntry[];
  readonly evaluatedCount: number;
  readonly elapsedMs: number;
  readonly original_book_verified: false;
}

export interface SpotlightLiveActorLike {
  readonly items?: Iterable<{
    readonly type?: string;
    readonly name?: string;
    readonly system?: {
      readonly tag?: string;
      readonly level?: number;
      readonly rank?: number;
      readonly casting?: { readonly type?: string };
    };
    readonly flags?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly getFlag?: (scope: string, key: string) => unknown;
  }>;
  readonly system?: {
    readonly details?: {
      readonly level?: { readonly value?: number };
      readonly alignment?: string;
    };
    readonly abilities?: Partial<
      Record<AbilityKey, { readonly value?: number; readonly total?: number }>
    >;
    readonly attributes?: {
      readonly bab?: { readonly total?: number };
      readonly spells?: {
        readonly spellbooks?: Readonly<
          Record<
            string,
            {
              readonly inUse?: boolean;
              readonly cl?: { readonly total?: number };
              readonly spells?: Readonly<Record<string, { readonly max?: number }>>;
            }
          >
        >;
      };
    };
    readonly skills?: Readonly<
      Record<
        string,
        {
          readonly rank?: number;
          readonly subSkills?: Readonly<Record<string, { readonly rank?: number }>>;
        }
      >
    >;
  };
  readonly flags?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly getFlag?: (scope: string, key: string) => unknown;
}

const DEFAULT_SPOTLIGHT_LIMIT = 12;

const EITR_REMOVED_SET: ReadonlySet<string> = new Set(EITR_REMOVED_FEAT_IDS);
const EITR_EXCLUSIVE_SET: ReadonlySet<string> = new Set(EITR_EXCLUSIVE_FEAT_IDS);

const UNCHAINED_EQUIV: Readonly<Record<string, string>> = Object.freeze({
  unchained_barbarian: "barbarian",
  unchained_monk: "monk",
  unchained_rogue: "rogue",
  unchained_summoner: "summoner",
});

const CLASS_BY_TAG = new Map<string, BuilderClassDefinition>(
  BUILDER_CLASSES.map((c) => [normalizeClassTag(c.tag), c]),
);

const RACE_BY_ID = new Map<string, BuilderRaceDefinition>(
  BUILDER_RACES.map((r) => [r.id, r]),
);

const PF1_TO_ALIGN: Readonly<Record<string, PF1Alignment>> = Object.freeze({
  lg: "LG",
  ng: "NG",
  cg: "CG",
  ln: "LN",
  tn: "N",
  n: "N",
  cn: "CN",
  le: "LE",
  ne: "NE",
  ce: "CE",
});

const SKILL_ABBR_TO_NAME: Readonly<Record<string, string>> = Object.freeze({
  acr: "acrobatics",
  apr: "appraise",
  blf: "bluff",
  clm: "climb",
  crf: "craft",
  dip: "diplomacy",
  dev: "disable device",
  dis: "disguise",
  esc: "escape artist",
  fly: "fly",
  han: "handle animal",
  hea: "heal",
  int: "intimidate",
  kar: "knowledge (arcana)",
  kdu: "knowledge (dungeoneering)",
  ken: "knowledge (engineering)",
  kge: "knowledge (geography)",
  khi: "knowledge (history)",
  klo: "knowledge (local)",
  kna: "knowledge (nature)",
  kno: "knowledge (nobility)",
  kpl: "knowledge (planes)",
  kre: "knowledge (religion)",
  lin: "linguistics",
  per: "perception",
  prf: "perform",
  pro: "profession",
  rid: "ride",
  sen: "sense motive",
  slt: "sleight of hand",
  spl: "spellcraft",
  ste: "stealth",
  sur: "survival",
  swm: "swim",
  umd: "use magic device",
});

const ALIGNMENT_PARSE_CACHE = new Map<string, ReadonlySet<PF1Alignment>>();

const PROFICIENCY_LABELS: Readonly<Partial<Record<ProficiencyRequirementCode, string>>> = Object.freeze({
  simple_weapons: "Simple Weapons",
  martial_weapons: "Martial Weapons",
  light_armor: "Light Armor",
  medium_armor: "Medium Armor",
  heavy_armor: "Heavy Armor",
  shield: "Shields",
  tower_shield: "Tower Shields",
  buckler: "Bucklers",
});

const CORE_SOURCE_BOOSTS: Readonly<Record<string, number>> = Object.freeze({
  "pfrpg core": 22,
  "advanced player's guide": 16,
  "ultimate combat": 18,
  "ultimate magic": 16,
  "advanced class guide": 14,
  "ultimate intrigue": 10,
  "weapon master's handbook": 12,
  "armor master's handbook": 10,
  "the elephant in the room: feat taxes in pathfinder (2021)": 18,
});

const ROLE_KEYWORDS: Readonly<Record<BenchpressingRole, readonly string[]>> = Object.freeze({
  frontliner: ["power", "cleave", "vital", "strike", "weapon", "critical", "furious", "smash", "charge", "combat"],
  tank: ["armor", "shield", "dodge", "iron will", "fortitude", "stalwart", "tough", "guard", "defen", "reflex"],
  ranged: ["shot", "bow", "ranged", "aim", "volley", "point-blank", "precise", "cluster", "crossbow", "snipe"],
  flanker: ["two-weapon", "finesse", "flank", "feint", "sneak", "mobility", "step", "trip", "disarm", "piranha"],
  gish: ["arcane", "spell", "combat casting", "strike", "metamagic", "focus", "channel", "smite"],
  support: ["channel", "heal", "aura", "inspire", "flagbearer", "aid", "teamwork", "craft", "brew", "leadership"],
  controller: ["spell", "metamagic", "quicken", "dazing", "persistent", "heighten", "extend", "reach", "initiative", "hex"],
});

/* -------------------------------------------------------------------------- */
/*  Internal Helpers                                                          */
/* -------------------------------------------------------------------------- */

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function normalizeSpotlightRuleset(
  raw: SpotlightRulesetInput | undefined | null,
): RulesetVariant {
  if (raw === "eitr_2021" || raw === "elephant_in_the_room_2021") {
    return "eitr_2021";
  }
  return "paizo_1pp";
}

function fastNormalizeFeatId(raw: string): string {
  // Fast path avoids regex work on already-canonical IDs from compiled_feats_prereqs.json
  if (raw.startsWith("feat:") && raw.length > 5) {
    let clean = true;
    for (let i = 5; i < raw.length; i += 1) {
      const code = raw.charCodeAt(i);
      const isLower = code >= 97 && code <= 122;
      const isDigit = code >= 48 && code <= 57;
      if (!isLower && !isDigit && code !== 95) {
        clean = false;
        break;
      }
    }
    if (clean) return raw;
  }
  return normalizeFeatId(raw);
}

function getCachedAlignmentSet(requirement: string): ReadonlySet<PF1Alignment> {
  const key = requirement.trim().toLowerCase();
  let cached = ALIGNMENT_PARSE_CACHE.get(key);
  if (!cached) {
    cached = parseAlignmentRequirement(requirement);
    ALIGNMENT_PARSE_CACHE.set(key, cached);
  }
  return cached;
}

function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function formatSlugLabel(raw: string): string {
  const tail = raw.includes(":") ? raw.slice(raw.lastIndexOf(":") + 1) : raw;
  return tail
    .split(/[_\-\s]+/)
    .filter((w) => w.length > 0)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

function normalizeSkillKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/_/g, " ");
}

interface PreparedPrereqContext {
  readonly rulesetVariant: RulesetVariant;
  readonly characterLevel: number;
  readonly bab: number;
  readonly alignment: PF1Alignment;
  readonly abilities: Readonly<Record<AbilityKey, number>>;
  readonly effectiveClassLevels: ReadonlyMap<string, number>;
  readonly skillRanks: ReadonlyMap<string, number>;
  readonly rawOwnedFeats: ReadonlySet<string>;
  readonly autoGrantedFeats: ReadonlySet<string>;
  readonly ownedFeats: ReadonlySet<string>;
  readonly activeFeatures: ReadonlySet<string>;
  readonly proficiencies: ReadonlySet<ProficiencyRequirementCode>;
  readonly actorState: ActorPrerequisiteState;
  readonly maxSpellArcane: number;
  readonly maxSpellDivine: number;
  readonly maxSpellPsychic: number;
  readonly maxSpellAny: number;
  readonly casterLevel: number;
  readonly hasArchetypeConflict: boolean;
}

function preparePrereqContext(
  snapshot: FeatSpotlightSnapshot,
  rulesetVariant: RulesetVariant,
): PreparedPrereqContext {
  const classLevels: Record<string, number> = {};
  for (const [rawCls, lv] of Object.entries(snapshot.classLevels)) {
    const num = Math.max(0, Math.trunc(Number(lv) || 0));
    if (num <= 0) continue;
    const norm = normalizeClassTag(rawCls);
    classLevels[norm] = (classLevels[norm] ?? 0) + num;
  }

  const archIds = [
    ...(snapshot.archetypeIds ?? []),
    ...(snapshot.archetypes ?? []).map((a) => a.id ?? a.sourceTag ?? a.label ?? ""),
  ].filter((x) => x.length > 0);

  const featureRes = resolveClassFeaturesWithArchetypes(
    classLevels,
    snapshot.baseClassFeatures ?? [],
    snapshot.archetypes ?? [],
  );

  const activeFeatures = new Set<string>();
  for (const f of featureRes.activeFeatures) {
    activeFeatures.add(f);
  }
  if (snapshot.extraClassFeatures) {
    for (const extra of snapshot.extraClassFeatures) {
      const nf = normalizeFeatureTag(extra);
      activeFeatures.add(nf);
      const colonIdx = nf.lastIndexOf(":");
      if (colonIdx >= 0) {
        activeFeatures.add(nf.slice(colonIdx + 1));
      }
    }
  }

  const autoGrant = computeAutoGrantedProficienciesAndFeats(classLevels, archIds);
  const profs = new Set<ProficiencyRequirementCode>(autoGrant.proficiencies);
  if (snapshot.extraProficiencies) {
    for (const ep of snapshot.extraProficiencies) {
      profs.add(ep);
    }
  }

  const rawOwnedFeats = new Set<string>();
  const ownedFeats = new Set<string>();
  const expandEitrAliasesForFeat = (norm: string): void => {
    const aliases = EITR_EXTENDED_FEAT_ALIASES[norm];
    if (aliases) {
      for (let i = 0; i < aliases.length; i += 1) {
        ownedFeats.add(aliases[i]!);
      }
    }
    if (norm === "feat:weapon_focus") {
      ownedFeats.add("feat:weapon_focus_selected_weapon_group");
    } else if (norm === "feat:greater_weapon_focus") {
      ownedFeats.add("feat:greater_weapon_focus_selected_weapon_group");
    } else if (norm === "feat:weapon_specialization") {
      ownedFeats.add("feat:weapon_specialization_selected_weapon_group");
    } else if (norm === "feat:greater_weapon_specialization") {
      ownedFeats.add("feat:greater_weapon_specialization_selected_weapon_group");
    } else if (norm === "feat:improved_critical") {
      ownedFeats.add("feat:improved_critical_selected_weapon_group");
    }
  };

  for (const raw of snapshot.ownedFeats) {
    const norm = fastNormalizeFeatId(raw);
    rawOwnedFeats.add(norm);
    ownedFeats.add(norm);
    if (rulesetVariant === "eitr_2021") {
      expandEitrAliasesForFeat(norm);
    }
  }
  for (const af of autoGrant.autoFeats) {
    if (rulesetVariant === "eitr_2021") {
      if (af === "feat:improved_unarmed_strike") {
        ownedFeats.add("feat:unarmed_combatant");
        ownedFeats.add("feat:improved_unarmed_strike");
      } else if (af === "feat:weapon_finesse") {
        ownedFeats.add("feat:deft_maneuvers");
        ownedFeats.add("feat:weapon_finesse");
      } else {
        ownedFeats.add(af);
      }
      expandEitrAliasesForFeat(af);
    } else {
      ownedFeats.add(af);
    }
  }

  // Lift explicit proficiency feats into proficiency set (exact parity with prerequisite-dag.ts)
  if (ownedFeats.has("feat:heavy_armor_proficiency")) {
    profs.add("heavy_armor");
    profs.add("medium_armor");
    profs.add("light_armor");
  } else if (ownedFeats.has("feat:medium_armor_proficiency")) {
    profs.add("medium_armor");
    profs.add("light_armor");
  } else if (ownedFeats.has("feat:light_armor_proficiency")) {
    profs.add("light_armor");
  }
  if (ownedFeats.has("feat:tower_shield_proficiency")) {
    profs.add("tower_shield");
    profs.add("shield");
    profs.add("buckler");
  } else if (ownedFeats.has("feat:shield_proficiency")) {
    profs.add("shield");
    profs.add("buckler");
  } else if (ownedFeats.has("feat:shield_proficiency_buckler")) {
    profs.add("buckler");
  }
  if (ownedFeats.has("feat:martial_weapon_proficiency")) {
    profs.add("martial_weapons");
  }
  if (ownedFeats.has("feat:simple_weapon_proficiency")) {
    profs.add("simple_weapons");
  }

  // Precompute effective class levels including Unchained & Fighter/Monk equivalences
  const effectiveClassLevels = new Map<string, number>();
  let brawlerLv = 0;
  let swashLv = 0;
  let magusLv = 0;
  for (const [norm, lv] of Object.entries(classLevels)) {
    effectiveClassLevels.set(norm, (effectiveClassLevels.get(norm) ?? 0) + lv);
    const baseEq = UNCHAINED_EQUIV[norm];
    if (baseEq) {
      effectiveClassLevels.set(baseEq, (effectiveClassLevels.get(baseEq) ?? 0) + lv);
    }
    if (norm === "brawler") brawlerLv += lv;
    else if (norm === "swashbuckler") swashLv += lv;
    else if (norm === "magus") magusLv += lv;
  }
  const fighterBonus = brawlerLv + swashLv + (magusLv >= 10 ? Math.floor(magusLv / 2) : 0);
  if (fighterBonus > 0) {
    effectiveClassLevels.set("fighter", (effectiveClassLevels.get("fighter") ?? 0) + fighterBonus);
  }
  if (brawlerLv > 0) {
    effectiveClassLevels.set("monk", (effectiveClassLevels.get("monk") ?? 0) + brawlerLv);
  }
  if (snapshot.effectiveClassLevels) {
    for (const [rawCls, lv] of Object.entries(snapshot.effectiveClassLevels)) {
      const norm = normalizeClassTag(rawCls);
      const cur = effectiveClassLevels.get(norm) ?? 0;
      if (lv > cur) effectiveClassLevels.set(norm, lv);
    }
  }

  // Pre-normalize skill ranks (support both snake_case and space-separated keys)
  const skillRanks = new Map<string, number>();
  for (const [rawKey, rawRanks] of Object.entries(snapshot.skillRanks)) {
    const ranks = Math.max(0, Math.trunc(Number(rawRanks) || 0));
    if (ranks <= 0) continue;
    const lower = rawKey.trim().toLowerCase();
    const spaced = normalizeSkillKey(rawKey);
    skillRanks.set(lower, Math.max(skillRanks.get(lower) ?? 0, ranks));
    if (spaced !== lower) {
      skillRanks.set(spaced, Math.max(skillRanks.get(spaced) ?? 0, ranks));
    }
  }

  const maxSpellArcane = Math.max(0, Number(snapshot.maxSpellLevelByTradition?.arcane ?? 0));
  const maxSpellDivine = Math.max(0, Number(snapshot.maxSpellLevelByTradition?.divine ?? 0));
  const maxSpellPsychic = Math.max(0, Number(snapshot.maxSpellLevelByTradition?.psychic ?? 0));
  const maxSpellAny = Math.max(maxSpellArcane, maxSpellDivine, maxSpellPsychic);

  const actorState: ActorPrerequisiteState = {
    rulesetVariant,
    characterLevel: Math.max(1, Math.trunc(Number(snapshot.characterLevel) || 1)),
    bab: Math.trunc(Number(snapshot.bab) || 0),
    alignment: snapshot.alignment,
    abilities: snapshot.abilities,
    classLevels,
    ...(snapshot.effectiveClassLevels !== undefined ? { effectiveClassLevels: snapshot.effectiveClassLevels } : {}),
    skillRanks: snapshot.skillRanks,
    ownedFeats: snapshot.ownedFeats,
    ...(snapshot.baseClassFeatures !== undefined ? { baseClassFeatures: snapshot.baseClassFeatures } : {}),
    ...(snapshot.archetypes !== undefined ? { archetypes: snapshot.archetypes } : {}),
    ...(snapshot.archetypeIds !== undefined ? { archetypeIds: snapshot.archetypeIds } : {}),
    ...(snapshot.extraClassFeatures !== undefined ? { extraClassFeatures: snapshot.extraClassFeatures } : {}),
    ...(snapshot.extraProficiencies !== undefined ? { extraProficiencies: snapshot.extraProficiencies } : {}),
    ...(snapshot.maxSpellLevelByTradition !== undefined ? { maxSpellLevelByTradition: snapshot.maxSpellLevelByTradition } : {}),
    ...(snapshot.casterLevel !== undefined ? { casterLevel: snapshot.casterLevel } : {}),
  };

  return {
    rulesetVariant,
    characterLevel: actorState.characterLevel,
    bab: actorState.bab,
    alignment: snapshot.alignment,
    abilities: snapshot.abilities,
    effectiveClassLevels,
    skillRanks,
    rawOwnedFeats,
    autoGrantedFeats: autoGrant.autoFeats,
    ownedFeats,
    activeFeatures,
    proficiencies: profs,
    actorState,
    maxSpellArcane,
    maxSpellDivine,
    maxSpellPsychic,
    maxSpellAny,
    casterLevel: Math.max(0, Math.trunc(Number(snapshot.casterLevel ?? 0))),
    hasArchetypeConflict: featureRes.conflicts.length > 0,
  };
}

function evaluateClauseFast(clause: PrerequisiteClause, ctx: PreparedPrereqContext): boolean {
  switch (clause.kind) {
    case "bab":
      return ctx.bab >= clause.min;
    case "ability":
      return ctx.abilities[clause.ability] >= clause.min;
    case "skill": {
      const lower = clause.skill.trim().toLowerCase();
      const ranks = ctx.skillRanks.get(lower) ?? ctx.skillRanks.get(normalizeSkillKey(lower)) ?? 0;
      return ranks >= clause.minRanks;
    }
    case "class-level": {
      const tag = normalizeClassTag(clause.classTag);
      return (ctx.effectiveClassLevels.get(tag) ?? 0) >= clause.minLevel;
    }
    case "character-level":
      return ctx.characterLevel >= clause.minLevel;
    case "feat": {
      const normFeat = fastNormalizeFeatId(clause.featId);
      if (ctx.ownedFeats.has(normFeat)) return true;
      if (
        normFeat === "feat:weapon_proficiency_crossbow_type_chosen" &&
        hasCanonicalProficiency("weapon:crossbow", ctx.actorState, ctx.proficiencies, ctx.ownedFeats)
      ) {
        return true;
      }
      if (
        (normFeat === "feat:exotic_weapon_proficiency_firearm" ||
          normFeat === "feat:exotic_weapon_proficiency_firearms") &&
        hasCanonicalProficiency("weapon:firearm", ctx.actorState, ctx.proficiencies, ctx.ownedFeats)
      ) {
        return true;
      }
      return (
        ctx.rulesetVariant === "eitr_2021" &&
        isEitrUniversalPrereqSatisfied(ctx.bab, normFeat)
      );
    }
    case "class-feature": {
      const raw = clause.featureTag;
      if (ctx.activeFeatures.has(raw)) return true;
      const norm = normalizeFeatureTag(raw);
      if (ctx.activeFeatures.has(norm)) return true;
      const colonIdx = norm.lastIndexOf(":");
      return colonIdx >= 0 && ctx.activeFeatures.has(norm.slice(colonIdx + 1));
    }
    case "not-class-feature": {
      const raw = clause.featureTag;
      if (ctx.activeFeatures.has(raw)) return false;
      const norm = normalizeFeatureTag(raw);
      if (ctx.activeFeatures.has(norm)) return false;
      const colonIdx = norm.lastIndexOf(":");
      return !(colonIdx >= 0 && ctx.activeFeatures.has(norm.slice(colonIdx + 1)));
    }
    case "caster-level":
      return ctx.casterLevel >= clause.min;
    case "spell-access":
    case "race":
    case "base-save":
    case "feature-dice":
    case "feat-type-count":
      return checkFeatPrerequisites(
        { id: "feat:_spotlight_clause", name: "_spotlight_clause", prerequisites: [clause] },
        ctx.actorState,
      ).legal;
    case "proficiency":
      return hasCanonicalProficiency(clause.proficiency, ctx.actorState, ctx.proficiencies, ctx.ownedFeats);
    case "alignment":
      return getCachedAlignmentSet(clause.requirement).has(ctx.alignment);
    case "spell-level": {
      const trad = clause.tradition ?? "any";
      const best =
        trad === "any"
          ? ctx.maxSpellAny
          : trad === "arcane"
            ? ctx.maxSpellArcane
            : trad === "divine"
              ? ctx.maxSpellDivine
              : ctx.maxSpellPsychic;
      return best >= clause.minSpellLevel;
    }
    case "any-of": {
      const sub = clause.clauses;
      for (let i = 0; i < sub.length; i += 1) {
        if (evaluateClauseFast(sub[i]!, ctx)) return true;
      }
      return false;
    }
    case "all-of": {
      const sub = clause.clauses;
      for (let i = 0; i < sub.length; i += 1) {
        if (!evaluateClauseFast(sub[i]!, ctx)) return false;
      }
      return true;
    }
  }
}

function isNodeEligible(node: CompiledFeatPrereqNode, ctx: PreparedPrereqContext): boolean {
  if (ctx.hasArchetypeConflict) return false;
  const normId = fastNormalizeFeatId(node.featId);

  if (ctx.rulesetVariant === "paizo_1pp") {
    if (node.rulesetScope === "eitr_2021" || EITR_EXCLUSIVE_SET.has(normId)) {
      return false;
    }
  } else if (node.eitrStatus === "removed" || EITR_REMOVED_SET.has(normId)) {
    return false;
  }

  if (node.firstLevelOnly && ctx.characterLevel > 1) {
    return false;
  }

  if (node.casterLevelMin !== undefined && ctx.casterLevel < node.casterLevelMin) {
    return false;
  }

  const clauses =
    ctx.rulesetVariant === "eitr_2021" && node.eitrPrerequisites !== undefined
      ? node.eitrPrerequisites
      : node.prerequisites;

  for (let i = 0; i < clauses.length; i += 1) {
    if (!evaluateClauseFast(clauses[i]!, ctx)) {
      return false;
    }
  }
  return true;
}

function formatClauseReason(
  clause: PrerequisiteClause,
  nextCtx: PreparedPrereqContext,
  compiledIndex: CompiledRuleIndex,
): string {
  switch (clause.kind) {
    case "bab":
      return `BAB +${clause.min}`;
    case "ability":
      return `${clause.ability.toUpperCase()} ${clause.min}`;
    case "skill":
      return `${clause.skill} ${clause.minRanks}`;
    case "class-level":
      return `${formatSlugLabel(clause.classTag)} ${clause.minLevel}`;
    case "character-level":
      return `Level ${clause.minLevel}`;
    case "feat": {
      const normFeat = fastNormalizeFeatId(clause.featId);
      const label = compiledIndex.getCompiledFeatPrereq(normFeat)?.name ?? formatSlugLabel(normFeat);
      if (
        nextCtx.rulesetVariant === "eitr_2021" &&
        !nextCtx.ownedFeats.has(normFeat) &&
        isEitrUniversalPrereqSatisfied(nextCtx.bab, normFeat)
      ) {
        return normFeat === "feat:weapon_finesse" ? `${label} (EitR)` : "BAB +1 (EitR)";
      }
      return label;
    }
    case "class-feature":
      return formatSlugLabel(clause.featureTag);
    case "not-class-feature":
      return `No ${formatSlugLabel(clause.featureTag)}`;
    case "caster-level":
      return `CL ${clause.min}`;
    case "spell-access":
      return `Cast ${clause.spellName}`;
    case "race":
      return clause.races.map(formatSlugLabel).join(" / ");
    case "base-save":
      return `Base ${clause.save.toUpperCase()} +${clause.min}`;
    case "feature-dice":
      return `${formatSlugLabel(clause.feature)} ${clause.minDice}d6`;
    case "feat-type-count":
      return `${clause.minCount} ${clause.featType} feat(s)`;
    case "proficiency":
      return PROFICIENCY_LABELS[clause.proficiency] ?? formatSlugLabel(clause.proficiency);
    case "alignment":
      return nextCtx.alignment;
    case "spell-level": {
      const trad = clause.tradition && clause.tradition !== "any" ? ` ${clause.tradition}` : "";
      return `${formatOrdinal(clause.minSpellLevel)}-lvl${trad} spells`;
    }
    case "any-of":
    case "all-of":
      return "";
  }
}

function collectUnlockReasons(
  node: CompiledFeatPrereqNode,
  prevCtx: PreparedPrereqContext,
  nextCtx: PreparedPrereqContext,
  compiledIndex: CompiledRuleIndex,
): string[] {
  const reasons: string[] = [];
  const seen = new Set<string>();
  const push = (label: string) => {
    if (!label || seen.has(label)) return;
    seen.add(label);
    reasons.push(label);
  };

  const prevRemoved =
    prevCtx.rulesetVariant === "eitr_2021"
      ? node.eitrStatus === "removed" || EITR_REMOVED_SET.has(fastNormalizeFeatId(node.featId))
      : node.rulesetScope === "eitr_2021" || EITR_EXCLUSIVE_SET.has(fastNormalizeFeatId(node.featId));

  if (prevRemoved && prevCtx.rulesetVariant !== nextCtx.rulesetVariant) {
    push(nextCtx.rulesetVariant === "eitr_2021" ? "EitR 2021" : "Paizo 1PP");
  }

  if (
    node.casterLevelMin !== undefined &&
    prevCtx.casterLevel < node.casterLevelMin &&
    nextCtx.casterLevel >= node.casterLevelMin
  ) {
    push(`CL ${node.casterLevelMin}`);
  }

  const visit = (clause: PrerequisiteClause) => {
    const prevOk = evaluateClauseFast(clause, prevCtx);
    const nextOk = evaluateClauseFast(clause, nextCtx);
    if (prevOk || !nextOk) return;

    if (clause.kind === "all-of") {
      for (const sub of clause.clauses) visit(sub);
      return;
    }
    if (clause.kind === "any-of") {
      const newlySatisfied = clause.clauses.filter(
        (sub) => !evaluateClauseFast(sub, prevCtx) && evaluateClauseFast(sub, nextCtx),
      );
      if (newlySatisfied.length > 0) {
        push(formatClauseReason(newlySatisfied[0]!, nextCtx, compiledIndex));
      } else {
        const winner = clause.clauses.find((sub) => evaluateClauseFast(sub, nextCtx));
        if (winner) push(formatClauseReason(winner, nextCtx, compiledIndex));
      }
      return;
    }
    push(formatClauseReason(clause, nextCtx, compiledIndex));
  };

  const clauses =
    nextCtx.rulesetVariant === "eitr_2021" && node.eitrPrerequisites !== undefined
      ? node.eitrPrerequisites
      : node.prerequisites;

  for (let i = 0; i < clauses.length; i += 1) {
    visit(clauses[i]!);
  }

  if (reasons.length === 0 && prevCtx.rulesetVariant !== nextCtx.rulesetVariant) {
    push(nextCtx.rulesetVariant === "eitr_2021" ? "EitR 2021" : "Paizo 1PP");
  }

  return reasons;
}

function scoreUnlockedFeat(
  node: CompiledFeatPrereqNode,
  unlockReasons: readonly string[],
  role: BenchpressingRole | null,
  rulesetVariant: RulesetVariant,
): number {
  let score = 0;
  const types = node.types;
  const nameLower = node.name.toLowerCase();

  // Base sourceBook familiarity boost
  const srcLower = node.sourceBook?.toLowerCase() ?? "";
  score += CORE_SOURCE_BOOSTS[srcLower] ?? 0;

  // Penalize monster-only feats so player builds surface PC feats first
  if (types.includes("monster")) {
    score -= 40;
  }
  if (types.includes("story") || types.includes("achievement")) {
    score -= 10;
  }

  // Reward deeper prerequisite chains (feat chains, class levels, BAB breakpoints, class features)
  const clauses =
    rulesetVariant === "eitr_2021" && node.eitrPrerequisites !== undefined
      ? node.eitrPrerequisites
      : node.prerequisites;
  score += Math.min(20, clauses.length * 5);

  for (let i = 0; i < clauses.length; i += 1) {
    const c = clauses[i]!;
    if (c.kind === "class-level") score += 12;
    else if (c.kind === "class-feature") score += 10;
    else if (c.kind === "bab") score += c.min >= 6 ? 12 : 6;
    else if (c.kind === "feat") score += 8;
    else if (c.kind === "spell-level") score += 10;
  }

  // Reward EitR consolidated feats when EitR is active
  if (rulesetVariant === "eitr_2021" && node.eitrStatus === "consolidated") {
    score += 18;
  }

  // Slight boost for iconic multi-reason unlocks (e.g., Power Attack + BAB +1)
  if (unlockReasons.length >= 2) {
    score += 6;
  }

  // Role-fit keyword & type relevance
  if (role) {
    const isCombatRole =
      role === "frontliner" || role === "tank" || role === "ranged" || role === "flanker";
    const isCasterRole = role === "controller" || role === "support";

    if (isCombatRole && types.includes("combat")) score += 16;
    if (isCasterRole && (types.includes("metamagic") || types.includes("item creation"))) {
      score += 16;
    }
    if (role === "gish" && (types.includes("combat") || types.includes("metamagic"))) {
      score += 12;
    }

    const keywords = ROLE_KEYWORDS[role];
    for (let i = 0; i < keywords.length; i += 1) {
      if (nameLower.includes(keywords[i]!)) {
        score += 12;
        break;
      }
    }
  } else if (types.includes("combat")) {
    score += 8;
  }

  return score;
}

/* -------------------------------------------------------------------------- */
/*  Core Public API: computeNewlyUnlockedFeats                                */
/* -------------------------------------------------------------------------- */

/**
 * Evaluates the full compiled feat prerequisite DAG on `prevSnapshot` vs `nextSnapshot`
 * and returns ONLY newly-unlocked feats (ineligible before, eligible now), excluding
 * already-owned feats, annotated with crisp `unlockReasons` and ranked by relevance/role fit.
 */
export function computeNewlyUnlockedFeats(
  prevSnapshot: FeatSpotlightSnapshot,
  nextSnapshot: FeatSpotlightSnapshot,
  compiledIndex: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
  options: ComputeNewlyUnlockedFeatsOptions = {},
): FeatSpotlightResult {
  const start = nowMs();

  const hasExplicitRuleset = options.rulesetVariant !== undefined;
  const prevVariant = normalizeSpotlightRuleset(
    hasExplicitRuleset ? options.rulesetVariant : (prevSnapshot.rulesetVariant ?? nextSnapshot.rulesetVariant),
  );
  const nextVariant = normalizeSpotlightRuleset(
    hasExplicitRuleset ? options.rulesetVariant : (nextSnapshot.rulesetVariant ?? prevSnapshot.rulesetVariant),
  );

  const prevCtx = preparePrereqContext(prevSnapshot, prevVariant);
  const nextCtx = preparePrereqContext(nextSnapshot, nextVariant);
  const excludeOwned = options.excludeOwned !== false;
  const role = options.role ?? nextSnapshot.role ?? prevSnapshot.role ?? null;
  const limit = Math.max(1, Math.trunc(Number(options.limit ?? DEFAULT_SPOTLIGHT_LIMIT)));

  const allNodes = compiledIndex.getAllCompiledFeatPrereqs();
  const unlocked: UnlockedFeatSpotlightEntry[] = [];

  for (let i = 0; i < allNodes.length; i += 1) {
    const node = allNodes[i]!;
    const normId = fastNormalizeFeatId(node.featId);

    if (
      excludeOwned &&
      (nextCtx.rawOwnedFeats.has(normId) || nextCtx.autoGrantedFeats.has(normId))
    ) {
      continue;
    }

    // Fast rejection: skip checking `prev` if `next` isn't eligible!
    if (!isNodeEligible(node, nextCtx)) {
      continue;
    }

    // Skip if already eligible in `prev`
    if (isNodeEligible(node, prevCtx)) {
      continue;
    }

    const unlockReasons = collectUnlockReasons(node, prevCtx, nextCtx, compiledIndex);
    const score = scoreUnlockedFeat(node, unlockReasons, role, nextVariant);

    unlocked.push({
      featId: normId,
      name: node.name,
      types: node.types,
      primaryType: node.types[0] ?? "general",
      unlockReasons,
      score,
      eitrStatus: node.eitrStatus,
      isEitrConsolidated:
        nextVariant === "eitr_2021" &&
        (node.eitrStatus === "consolidated" || Boolean(EITR_EXTENDED_FEAT_ALIASES[normId])),
      sourceBook: node.sourceBook ?? null,
    });
  }

  unlocked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.name.localeCompare(b.name);
  });

  const totalUnlockedCount = unlocked.length;
  const feats = unlocked.slice(0, limit);
  const elapsedMs = Math.round((nowMs() - start) * 100) / 100;

  return {
    visible: feats.length > 0,
    rulesetVariant: nextVariant,
    totalUnlockedCount,
    hasMore: totalUnlockedCount > feats.length,
    remainingCount: Math.max(0, totalUnlockedCount - feats.length),
    limit,
    feats,
    evaluatedCount: allNodes.length,
    elapsedMs,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

/* -------------------------------------------------------------------------- */
/*  Builder & Live-Actor Snapshot Adapters                                    */
/* -------------------------------------------------------------------------- */

function computeClassBab(rate: "high" | "med" | "low", level: number): number {
  if (level <= 0) return 0;
  if (rate === "high") return level;
  if (rate === "med") return Math.floor((level * 3) / 4);
  return Math.floor(level / 2);
}

function computeMaxSpellLevelForClass(
  spec: BuilderClassSpellcastingSpec | null,
  classLevel: number,
  castingAbilityScore: number,
): number {
  if (!spec || classLevel <= 0 || spec.tradition === "extracts") return 0;
  let tableMax = 0;
  switch (spec.progression) {
    case "full9-prep":
      tableMax = Math.min(9, Math.ceil(classLevel / 2));
      break;
    case "full9-spont":
      tableMax = classLevel < 4 ? 1 : Math.min(9, Math.floor(classLevel / 2));
      break;
    case "mid6":
      tableMax =
        classLevel < 4 ? 1 : classLevel < 7 ? 2 : classLevel < 10 ? 3 : classLevel < 13 ? 4 : classLevel < 16 ? 5 : 6;
      break;
    case "low4":
      tableMax = classLevel < 4 ? 0 : classLevel < 7 ? 1 : classLevel < 10 ? 2 : classLevel < 13 ? 3 : 4;
      break;
  }
  return Math.min(tableMax, Math.max(0, castingAbilityScore - 10));
}

function collectBaseFeaturesForClassLevels(
  classLevels: Readonly<Record<string, number>>,
): BaseClassFeatureUnlock[] {
  const out: BaseClassFeatureUnlock[] = [];
  for (const [rawCls, lv] of Object.entries(classLevels)) {
    if (lv <= 0) continue;
    const def = CLASS_BY_TAG.get(normalizeClassTag(rawCls));
    if (!def) continue;
    for (const bf of def.baseFeatures) {
      out.push({
        classTag: def.tag,
        featureTag: bf.featureTag,
        unlockLevel: bf.minLevel,
      });
    }
  }
  return out;
}

function resolveArchetypeRules(
  archetypeIds: readonly string[],
  compiledIndex: CompiledRuleIndex,
): ArchetypeReplaceRule[] {
  const rules: ArchetypeReplaceRule[] = [];
  for (const id of archetypeIds) {
    const entry = compiledIndex.getCompiledArchetype(id);
    if (entry?.rule) {
      rules.push(entry.rule);
    }
  }
  return rules;
}

/**
 * Projects a `CharacterBuilderState` into a `FeatSpotlightSnapshot` using exact
 * builder class, race, BAB, spellcasting, and archetype rules.
 */
export function buildBuilderSpotlightSnapshot(
  state: CharacterBuilderState,
  compiledIndex: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
): FeatSpotlightSnapshot {
  const race = RACE_BY_ID.get(state.raceId);
  const abilities: Record<AbilityKey, number> = {
    str: 10,
    dex: 10,
    con: 10,
    int: 10,
    wis: 10,
    cha: 10,
  };
  for (const key of ABILITY_KEYS) {
    const base = Number(state.baseAbilities[key] ?? 10);
    const racialMod = Number(race?.abilityMods[key] ?? 0);
    const flexBonus =
      race && race.flexibleBonusCount > 0 && state.racialAbilityBonus === key ? 2 : 0;
    const lvlBonus = Number(state.levelAbilityIncreases[key] ?? 0);
    abilities[key] = base + racialMod + flexBonus + lvlBonus;
  }

  let totalLevel = 0;
  let bab = 0;
  let fracBabNum4 = 0;
  let maxArcane = 0;
  let maxDivine = 0;
  let maxPsychic = 0;
  let maxCasterLevel = 0;

  const combinedClassLevels: Record<string, number> = {};
  const castingAdvancementByClass = new Map<string, number>();

  // Include taken prestige classes in total level, BAB, class levels, and casting advancement
  const prestigeLevels = state.prestigeClassLevels ?? {};
  const prestigeTargets = state.prestigeCastingTargets ?? {};
  const favoredPrestigeId = state.favoredPrestigeClassId
    ? normalizePrestigeClassId(state.favoredPrestigeClassId)
    : null;
  const prestigiousSpellcasterCount = Math.max(0, Math.trunc(Number(state.prestigiousSpellcasterCount ?? 0) || 0));

  for (const [rawPrestigeId, rawPLv] of Object.entries(prestigeLevels)) {
    const pId = normalizePrestigeClassId(rawPrestigeId);
    const pLv = Math.max(0, Math.trunc(Number(rawPLv) || 0));
    if (!pId || pLv <= 0) continue;
    const spec = PRESTIGE_CLASS_CATALOG[pId];
    if (!spec) continue;
    const clampedPLv = Math.min(spec.maxLevels, pLv);
    totalLevel += clampedPLv;
    combinedClassLevels[pId] = (combinedClassLevels[pId] ?? 0) + clampedPLv;
    if (state.useFractionalBaseBonuses) {
      fracBabNum4 += (spec.babRate === "high" ? 4 : spec.babRate === "med" ? 3 : 2) * clampedPLv;
    } else {
      bab += computeClassBab(spec.babRate, clampedPLv);
    }

    if (spec.castingMode !== "none") {
      const baseAdv = spec.castingAdvancementLevels.filter((lv) => lv <= clampedPLv).length;
      const deadTaken = spec.deadLevels.filter((lv) => lv <= clampedPLv).length;
      const recovered = favoredPrestigeId === pId ? Math.min(deadTaken, prestigiousSpellcasterCount) : 0;
      const totalAdv = baseAdv + recovered;
      if (totalAdv > 0) {
        const rawTargetStr = prestigeTargets[pId] ?? "";
        const targets = rawTargetStr
          .split(",")
          .map((t) => normalizeClassTag(t))
          .filter(Boolean);
        for (const t of targets) {
          castingAdvancementByClass.set(t, (castingAdvancementByClass.get(t) ?? 0) + totalAdv);
        }
      }
    }
  }

  for (const [rawCls, rawLv] of Object.entries(state.classLevels)) {
    const lv = Math.max(0, Math.trunc(Number(rawLv) || 0));
    if (lv <= 0) continue;
    const normCls = normalizeClassTag(rawCls);
    totalLevel += lv;
    combinedClassLevels[normCls] = (combinedClassLevels[normCls] ?? 0) + lv;
    const def = CLASS_BY_TAG.get(normCls);
    if (!def) continue;
    if (state.useFractionalBaseBonuses) {
      fracBabNum4 += (def.babRate === "high" ? 4 : def.babRate === "med" ? 3 : 2) * lv;
    } else {
      bab += computeClassBab(def.babRate, lv);
    }
    if (def.spellcasting && def.spellcasting.tradition !== "extracts") {
      const effectiveCastLvl = lv + (castingAdvancementByClass.get(normCls) ?? 0);
      const cap = computeMaxSpellLevelForClass(
        def.spellcasting,
        effectiveCastLvl,
        abilities[def.spellcasting.ability],
      );
      if (def.spellcasting.tradition === "arcane") maxArcane = Math.max(maxArcane, cap);
      else if (def.spellcasting.tradition === "divine") maxDivine = Math.max(maxDivine, cap);
      else if (def.spellcasting.tradition === "psychic") maxPsychic = Math.max(maxPsychic, cap);
      const cl = def.spellcasting.progression === "low4" ? Math.max(0, effectiveCastLvl - 3) : effectiveCastLvl;
      maxCasterLevel = Math.max(maxCasterLevel, cl);
    }
  }
  if (state.useFractionalBaseBonuses) {
    bab = Math.floor(fracBabNum4 / 4);
  }

  const primaryClassDef = CLASS_BY_TAG.get(normalizeClassTag(state.primaryClassTag));
  const ekLevels = combinedClassLevels.eldritch_knight ?? 0;
  const effectiveClassLevelsOverride: Record<string, number> = {};
  if (ekLevels > 0) {
    effectiveClassLevelsOverride.fighter = (combinedClassLevels.fighter ?? 0) + ekLevels;
  }

  return {
    rulesetVariant: state.rulesetVariant,
    characterLevel: Math.max(1, totalLevel),
    bab,
    alignment: state.alignment,
    abilities,
    classLevels: combinedClassLevels,
    ...(Object.keys(effectiveClassLevelsOverride).length > 0
      ? { effectiveClassLevels: effectiveClassLevelsOverride }
      : {}),
    skillRanks: { ...state.skillRanks },
    ownedFeats: state.selectedFeats.map((f) => normalizeFeatId(f.featId)),
    baseClassFeatures: collectBaseFeaturesForClassLevels(state.classLevels),
    archetypes: resolveArchetypeRules(state.activeArchetypeIds, compiledIndex),
    archetypeIds: [...state.activeArchetypeIds],
    maxSpellLevelByTradition: {
      arcane: maxArcane,
      divine: maxDivine,
      psychic: maxPsychic,
    },
    casterLevel: maxCasterLevel,
    role: state.roleOverride ?? primaryClassDef?.defaultRole ?? null,
  };
}

function readActorFlag(actor: SpotlightLiveActorLike, key: string): unknown {
  return actor.getFlag?.("pf1-next", key) ?? actor.flags?.["pf1-next"]?.[key];
}

/**
 * Extracts a `FeatSpotlightSnapshot` baseline from a live Foundry-like actor document,
 * returning `null` if the actor has no prior class items and no saved buildPlan
 * (blank Level 1 character creation).
 */
export function buildActorSpotlightBaseline(
  actor: SpotlightLiveActorLike | null | undefined,
  compiledIndex: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
): FeatSpotlightSnapshot | null {
  if (!actor) return null;

  const sys = actor.system ?? {};
  const classLevels: Record<string, number> = {};
  const ownedFeats: string[] = [];
  const castingTypes = new Set<string>();
  let hasClassItem = false;

  const skillRanks: Record<string, number> = {};
  const setSkillRank = (key: string, rank: number) => {
    if (!key || rank <= 0) return;
    skillRanks[key] = Math.max(skillRanks[key] ?? 0, rank);
  };

  for (const item of actor.items ?? []) {
    if (!item) continue;
    if (item.type === "class") {
      const tag = normalizeClassTag(item.system?.tag || item.name || "");
      if (!tag) continue;
      const lv = Math.max(1, Math.min(20, Number(item.system?.level ?? 1)));
      classLevels[tag] = (classLevels[tag] ?? 0) + lv;
      hasClassItem = true;
      const cType = String(item.system?.casting?.type ?? "").toLowerCase();
      if (cType === "arcane" || cType === "divine" || cType === "psychic") {
        castingTypes.add(cType);
      }
    } else if (item.type === "feat") {
      const flagFeatId = item.getFlag?.("pf1-next", "featId") ?? item.flags?.["pf1-next"]?.featId;
      if (typeof flagFeatId === "string" && flagFeatId.trim().length > 0) {
        ownedFeats.push(normalizeFeatId(flagFeatId));
      } else if (typeof item.system?.tag === "string" && item.system.tag.trim().length > 0) {
        ownedFeats.push(normalizeFeatId(item.system.tag));
      } else if (item.name) {
        const directId = normalizeFeatId(item.name);
        if (compiledIndex.getCompiledFeatPrereq(directId)) {
          ownedFeats.push(directId);
        } else {
          const baseName = item.name.replace(/\s*\([^)]*\)\s*$/, "").trim();
          const baseId = baseName ? normalizeFeatId(baseName) : "";
          if (baseId && compiledIndex.getCompiledFeatPrereq(baseId)) {
            ownedFeats.push(baseId);
          } else {
            ownedFeats.push(directId);
          }
        }
      }
    } else if (item.type === "skill") {
      const rank = Math.max(0, Math.trunc(Number(item.system?.rank ?? 0)));
      if (rank > 0) {
        const rawTag = String(item.system?.tag ?? "").trim().toLowerCase();
        if (rawTag) {
          const mappedTag = SKILL_ABBR_TO_NAME[rawTag] ?? rawTag;
          setSkillRank(mappedTag, rank);
        }
        if (item.name) {
          const lowerName = item.name.trim().toLowerCase();
          setSkillRank(SKILL_ABBR_TO_NAME[lowerName] ?? lowerName, rank);
        }
      }
    }
  }

  const savedPlan = readActorFlag(actor, "buildPlan") as Record<string, unknown> | undefined;
  const hasSavedPlan = Boolean(savedPlan && typeof savedPlan === "object");

  if (!hasClassItem && !hasSavedPlan) {
    return null;
  }

  const effectiveClassLevels: Record<string, number> = { ...classLevels };
  if (!hasClassItem && savedPlan?.classLevels && typeof savedPlan.classLevels === "object") {
    for (const [k, v] of Object.entries(savedPlan.classLevels as Record<string, unknown>)) {
      const num = Math.max(0, Math.trunc(Number(v) || 0));
      if (num > 0) effectiveClassLevels[normalizeClassTag(k)] = num;
    }
  }

  const classLevelSum = Object.values(effectiveClassLevels).reduce((acc, lv) => acc + lv, 0);
  const characterLevel = Math.max(
    1,
    Number(sys.details?.level?.value ?? classLevelSum ?? 1),
    classLevelSum,
  );

  const abilities: Record<AbilityKey, number> = {
    str: Number(sys.abilities?.str?.value ?? 10),
    dex: Number(sys.abilities?.dex?.value ?? 10),
    con: Number(sys.abilities?.con?.value ?? 10),
    int: Number(sys.abilities?.int?.value ?? 10),
    wis: Number(sys.abilities?.wis?.value ?? 10),
    cha: Number(sys.abilities?.cha?.value ?? 10),
  };

  let bab = 0;
  if (typeof sys.attributes?.bab?.total === "number" && Number.isFinite(sys.attributes.bab.total)) {
    bab = Math.trunc(sys.attributes.bab.total);
  } else {
    for (const [tag, lv] of Object.entries(effectiveClassLevels)) {
      const def = CLASS_BY_TAG.get(tag);
      if (def) bab += computeClassBab(def.babRate, lv);
    }
  }

  const rawAlign = String(sys.details?.alignment ?? "tn").toLowerCase();
  const alignment: PF1Alignment = PF1_TO_ALIGN[rawAlign] ?? "N";

  if (sys.skills && typeof sys.skills === "object") {
    for (const [skKey, skData] of Object.entries(sys.skills)) {
      const fullName = SKILL_ABBR_TO_NAME[skKey.toLowerCase()] ?? skKey.toLowerCase();
      const rank = Math.max(0, Math.trunc(Number(skData?.rank ?? 0)));
      if (rank > 0) {
        setSkillRank(fullName, rank);
      }
      if (skData?.subSkills && typeof skData.subSkills === "object") {
        for (const [subKey, subData] of Object.entries(skData.subSkills)) {
          const subRank = Math.max(0, Math.trunc(Number(subData?.rank ?? 0)));
          if (subRank > 0) {
            setSkillRank(`${skKey.toLowerCase()} (${subKey.toLowerCase()})`, subRank);
          }
        }
      }
    }
  }

  // Determine spell levels from live spellbooks (fallback to class progression)
  let maxArcane = 0;
  let maxDivine = 0;
  let maxPsychic = 0;
  let maxCasterLevel = 0;
  const spellbooks = sys.attributes?.spells?.spellbooks;
  if (spellbooks && typeof spellbooks === "object") {
    let bookMax = 0;
    for (const book of Object.values(spellbooks)) {
      if (!book || book.inUse === false) continue;
      if (castingTypes.size > 0 && typeof book.cl?.total === "number") {
        maxCasterLevel = Math.max(maxCasterLevel, Math.trunc(book.cl.total));
      }
      if (book.spells && typeof book.spells === "object") {
        for (const [slotKey, slotVal] of Object.entries(book.spells)) {
          const m = /^spell([1-9])$/.exec(slotKey);
          if (m && Number(slotVal?.max ?? 0) > 0) {
            bookMax = Math.max(bookMax, Number(m[1]));
          }
        }
      }
    }
    if (bookMax > 0) {
      if (castingTypes.has("arcane")) maxArcane = bookMax;
      if (castingTypes.has("divine")) maxDivine = bookMax;
      if (castingTypes.has("psychic")) maxPsychic = bookMax;
    }
  }
  if (maxArcane === 0 && maxDivine === 0 && maxPsychic === 0) {
    for (const [tag, lv] of Object.entries(effectiveClassLevels)) {
      const def = CLASS_BY_TAG.get(tag);
      if (!def?.spellcasting || def.spellcasting.tradition === "extracts") continue;
      const cap = computeMaxSpellLevelForClass(def.spellcasting, lv, abilities[def.spellcasting.ability]);
      if (def.spellcasting.tradition === "arcane") maxArcane = Math.max(maxArcane, cap);
      else if (def.spellcasting.tradition === "divine") maxDivine = Math.max(maxDivine, cap);
      else if (def.spellcasting.tradition === "psychic") maxPsychic = Math.max(maxPsychic, cap);
      const cl = def.spellcasting.progression === "low4" ? Math.max(0, lv - 3) : lv;
      maxCasterLevel = Math.max(maxCasterLevel, cl);
    }
  }

  const rawArchIds = readActorFlag(actor, "activeArchetypeIds");
  const archetypeIds = Array.isArray(rawArchIds)
    ? rawArchIds.map((x) => String(x))
    : Array.isArray(savedPlan?.activeArchetypeIds)
      ? (savedPlan.activeArchetypeIds as unknown[]).map((x) => String(x))
      : [];

  const rulesetVariant = normalizeSpotlightRuleset(
    (savedPlan?.rulesetVariant as SpotlightRulesetInput | undefined) ?? "paizo_1pp",
  );

  return {
    rulesetVariant,
    characterLevel,
    bab,
    alignment,
    abilities,
    classLevels: effectiveClassLevels,
    skillRanks,
    ownedFeats,
    baseClassFeatures: collectBaseFeaturesForClassLevels(effectiveClassLevels),
    archetypes: resolveArchetypeRules(archetypeIds, compiledIndex),
    archetypeIds,
    maxSpellLevelByTradition: {
      arcane: maxArcane,
      divine: maxDivine,
      psychic: maxPsychic,
    },
    casterLevel: maxCasterLevel,
  };
}

function mapsDiffer(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if ((a[k] ?? 0) !== (b[k] ?? 0)) return true;
  }
  return false;
}

function setsDiffer(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return true;
  for (const item of sa) {
    if (!sb.has(item)) return true;
  }
  return false;
}

export function createEmptyFeatSpotlight(
  rulesetVariant: RulesetVariant = "paizo_1pp",
  limit = DEFAULT_SPOTLIGHT_LIMIT,
): FeatSpotlightResult {
  return {
    visible: false,
    rulesetVariant,
    totalUnlockedCount: 0,
    hasMore: false,
    remainingCount: 0,
    limit,
    feats: [],
    evaluatedCount: 0,
    elapsedMs: 0,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

export interface ComputeBuilderFeatSpotlightOptions extends ComputeNewlyUnlockedFeatsOptions {
  /** Initial immutable `CharacterBuilderState` captured when the Builder opened (prevents default-race/flex-bonus false positives). */
  readonly baselineState?: CharacterBuilderState;
}

/**
 * Convenience helper for `AltBuilderAppPF._prepareContext()`:
 * Computes `featSpotlight` only when the actor has a live baseline and the
 * target builder state differs meaningfully from the initial actor baseline.
 */
export function computeBuilderFeatSpotlight(
  actor: SpotlightLiveActorLike | null | undefined,
  state: CharacterBuilderState,
  compiledIndex: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
  options: ComputeBuilderFeatSpotlightOptions = {},
): FeatSpotlightResult {
  const rulesetVariant = normalizeSpotlightRuleset(options.rulesetVariant ?? state.rulesetVariant);
  const limit = Math.max(1, Math.trunc(Number(options.limit ?? DEFAULT_SPOTLIGHT_LIMIT)));

  if (!actor) {
    return createEmptyFeatSpotlight(rulesetVariant, limit);
  }

  // Zero-cost short-circuit when the builder state has not changed since open
  if (options.baselineState && state === options.baselineState) {
    return createEmptyFeatSpotlight(rulesetVariant, limit);
  }

  const actorBaseline = buildActorSpotlightBaseline(actor, compiledIndex);
  if (!actorBaseline) {
    return createEmptyFeatSpotlight(rulesetVariant, limit);
  }

  let baseline: FeatSpotlightSnapshot;
  let next: FeatSpotlightSnapshot = buildBuilderSpotlightSnapshot(state, compiledIndex);

  if (options.baselineState) {
    const stateBaseline = buildBuilderSpotlightSnapshot(options.baselineState, compiledIndex);
    // Carry live actor feats not tracked in savedPlan.selectedFeats into both snapshots
    const extraActorFeats = actorBaseline.ownedFeats.filter(
      (f) => !stateBaseline.ownedFeats.includes(f),
    );
    if (extraActorFeats.length > 0) {
      const mergedPrevFeats = [...new Set([...stateBaseline.ownedFeats, ...extraActorFeats])];
      const mergedNextFeats = [...new Set([...next.ownedFeats, ...extraActorFeats])];
      baseline = { ...stateBaseline, ownedFeats: mergedPrevFeats };
      next = { ...next, ownedFeats: mergedNextFeats };
    } else {
      baseline = stateBaseline;
    }
    // Preserve live actor skill ranks when builder didn't override them
    const mergedPrevSkills = { ...actorBaseline.skillRanks, ...stateBaseline.skillRanks };
    const mergedNextSkills = { ...actorBaseline.skillRanks, ...next.skillRanks };
    baseline = { ...baseline, skillRanks: mergedPrevSkills };
    next = { ...next, skillRanks: mergedNextSkills };
  } else {
    baseline = actorBaseline;
  }

  const hasProgressionDiff =
    next.characterLevel !== baseline.characterLevel ||
    mapsDiffer(baseline.classLevels, next.classLevels) ||
    ABILITY_KEYS.some((ab) => baseline.abilities[ab] !== next.abilities[ab]) ||
    setsDiffer(baseline.ownedFeats, next.ownedFeats) ||
    setsDiffer(baseline.archetypeIds ?? [], next.archetypeIds ?? []) ||
    mapsDiffer(baseline.skillRanks, next.skillRanks) ||
    baseline.rulesetVariant !== next.rulesetVariant ||
    baseline.alignment !== next.alignment;

  if (!hasProgressionDiff) {
    return createEmptyFeatSpotlight(rulesetVariant, limit);
  }

  return computeNewlyUnlockedFeats(baseline, next, compiledIndex, {
    ...options,
    limit,
  });
}

// Re-export type compatibility check helper so callers can pass ActorPrerequisiteState directly
export type { ActorPrerequisiteState };
