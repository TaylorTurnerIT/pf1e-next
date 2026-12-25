/**
 * Track 3: Corpus-Wide Mount, No-Op, Reversibility & AMF Metamorphic Sweep.
 *
 * Loads ALL 13 compiled packs in `packs/next-overrides/` via `loadCompiledRuleIndex()`,
 * mounts every rule-bearing entry through the real pure-TS `ActorPreparationPipeline`,
 * and verifies 5 universal metamorphic laws:
 *   1. Zero Crashes / NaN / Infinity / Broken Formula Refs
 *   2. Dead-Selector & Silent No-Op Detector
 *   3. Exact Round-Trip Reversibility Law (+ Stage 5 non-mutation)
 *   4. AMF & Ability-Type Law (`ex`, `su`, `sp`, `spell`, `null`)
 *   5. Provenance (`original_book_verified === false`) & Zero Legacy `Compendium.pf1.` UUIDs
 *
 * Pure Node/TS — zero Foundry VTT globals, zero mutations to packs/ or module/.
 * Provenance: `original_book_verified: false`.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COMPILED_PACK_FILENAMES,
  loadCompiledRuleIndex,
  type CompiledArchetypeEntry,
  type CompiledClassAbilityEntry,
  type CompiledCompanionFeatureEntry,
  type CompiledEquipmentCatalogPack,
  type CompiledItemRuleEntry,
  type CompiledMonsterCatalogPack,
  type CompiledMonsterEntry,
  type CompiledMythicPathEntry,
  type CompiledOverridesManifest,
  type CompiledPackFilename,
  type CompiledRacialHdEntry,
  type CompiledRacialTraitRuleEntry,
  type CompiledSpellEffectLinkEntry,
  type CompiledTechItemEntry,
  type CompiledTraitRuleEntry,
  type CuratedConsumableEntry,
  type CuratedEquipmentOverlayEntry,
  type CuratedMonsterOverlayEntry,
  type CuratedSpellBuffEntry,
} from "../../module/rules/compiled-index";
import {
  canonicalizePipelineSelector,
  createActorPreparationPipeline,
  type ActorItemInput,
  type ActorPipelineInput,
  type PreparedActorState,
} from "../../module/rules/pipeline";
import {
  type AbilityKey,
  type AuraRule,
  type ChoiceSetRule,
  type FlatModifierRule,
  type PF1RuleElementSource,
  type PredicateStatement,
  type RollContext,
  type RollOptionRule,
  type RulesetVariant,
} from "../../module/engine/types";
import {
  normalizeAbilityType,
  type PF1AbilityType,
} from "../../module/rules/ability-type-amf";
import {
  evaluateNumericValue,
  predicateUsesRollTimeNamespace,
} from "../../module/rules/formula";

/* -------------------------------------------------------------------------- */
/*  Public Types                                                              */
/* -------------------------------------------------------------------------- */

export interface AuditFinding {
  readonly law: 1 | 2 | 3 | 4 | 5;
  readonly category: string;
  readonly pack: string;
  readonly entryId: string;
  readonly name: string;
  readonly ruleKey: string;
  readonly selector: string | null;
  readonly detail: string;
}

export interface SelectorAuditBucket {
  readonly selector: string;
  readonly count: number;
  readonly classification:
    | "PIPELINE_STAGE4_CONSUMED"
    | "DOWNSTREAM_RESOLVER_CONSUMED"
    | "UNREGISTERED_OR_DEAD_SELECTOR";
  readonly samplePack: string;
  readonly sampleEntryId: string;
  readonly sampleName: string;
  readonly note: string;
}

export interface PackSummary {
  readonly filename: CompiledPackFilename;
  readonly mountedEntries: number;
  readonly totalRules: number;
  readonly metadataRecords: number;
}

export interface CorpusMetamorphicAuditReport {
  readonly schemaVersion: "1.0.0";
  readonly original_book_verified: false;
  readonly durationMs: number;
  readonly packsDir: string;
  readonly totalPacksLoaded: number;
  readonly packsLoaded: readonly CompiledPackFilename[];
  readonly packSummaries: readonly PackSummary[];
  readonly counts: {
    readonly manifestTotalValidatedRuleElements: number;
    readonly manifestInvalidRuleElements: number;
    readonly manifestDanglingLegacyPf1Uuids: number;
    readonly loadedRuleElements: number;
    readonly nestedRulesAudited: number;
    readonly mountedEntries: number;
    readonly metadataOnlyRecords: number;
    readonly ruleKeyCounts: Readonly<Record<string, number>>;
    readonly totalPipelineRuns: number;
  };
  readonly law1FormulaAndRuntime: {
    readonly entriesChecked: number;
    readonly formulaStringsChecked: number;
    readonly abilityScoresTested: readonly number[];
    readonly levelsTested: readonly number[];
    readonly runtimeErrors: number;
    readonly nonFiniteValues: number;
    readonly formulaSyntaxErrors: number;
    readonly unsupportedFunctionErrors: number;
    readonly unresolvedAtRefCount: number;
    readonly unresolvedAtRefUnique: readonly string[];
    readonly nonNumericAtRefCount: number;
    readonly findings: readonly AuditFinding[];
  };
  readonly law2SelectorsAndNoOps: {
    readonly flatModifierSelectorInstances: number;
    readonly uniqueFlatModifierSelectors: number;
    readonly selectorClassificationCounts: Readonly<Record<string, number>>;
    readonly selectorInstanceClassificationCounts: Readonly<Record<string, number>>;
    readonly otherRuleSelectorsChecked: number;
    readonly otherDeadSelectors: number;
    readonly entryActivationCounts: Readonly<Record<string, number>>;
    readonly deadSelectorsTop25: readonly AuditFinding[];
    readonly silentNoOpsTop25: readonly AuditFinding[];
    readonly allDeadSelectorBuckets: readonly SelectorAuditBucket[];
  };
  readonly law3Reversibility: {
    readonly entriesChecked: number;
    readonly entriesPassed: number;
    readonly entriesFailed: number;
    readonly stage5NonMutationChecked: number;
    readonly stage5NonMutationPassed: number;
    readonly stage5NonMutationFailed: number;
    readonly baseContextUnmutated: boolean;
    readonly findings: readonly AuditFinding[];
  };
  readonly law4AmfAndAbilityType: {
    readonly entriesWithDeclaredAbilityType: number;
    readonly monsterCatalogMetadataCount: number;
    readonly monsterCatalogAbilityTypes: Readonly<Record<string, number>>;
    readonly mountedAbilityTypeCounts: Readonly<Record<string, number>>;
    readonly suSpSpellEntriesChecked: number;
    readonly suSpSpellRulesSuppressed: number;
    readonly suSpSpellLeaks: number;
    readonly exEntriesChecked: number;
    readonly exRulesOverSuppressed: number;
    readonly nullEntriesChecked: number;
    readonly nullEntriesWithRulesSuppressed: number;
    readonly exemptOrStructuralPreserved: number;
    readonly findings: readonly AuditFinding[];
  };
  readonly law5ProvenanceAndUuids: {
    readonly packsChecked: number;
    readonly provenanceViolations: number;
    readonly legacyPf1UuidViolations: number;
    readonly findings: readonly AuditFinding[];
  };
}

export interface RunCorpusSweepOptions {
  readonly packsDir?: string;
  readonly outputPath?: string;
  readonly writeReport?: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Canonical Constants & Selector Registry                                   */
/* -------------------------------------------------------------------------- */

const TOP_FINDINGS_LIMIT = 25;
const LEVELS_TO_TEST: readonly number[] = Object.freeze([1, 6, 12, 20]);
const ABILITY_SCORES_TO_TEST: readonly number[] = Object.freeze([8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28]);

const CANONICAL_SKILLS: readonly string[] = Object.freeze([
  "acrobatics",
  "appraise",
  "bluff",
  "climb",
  "craft",
  "diplomacy",
  "disableDevice",
  "disguise",
  "escapeArtist",
  "fly",
  "handleAnimal",
  "heal",
  "intimidate",
  "knowledge",
  "knowledge.arcana",
  "knowledge.dungeoneering",
  "knowledge.engineering",
  "knowledge.geography",
  "knowledge.history",
  "knowledge.local",
  "knowledge.nature",
  "knowledge.nobility",
  "knowledge.planes",
  "knowledge.religion",
  "linguistics",
  "perception",
  "perform",
  "profession",
  "ride",
  "senseMotive",
  "sleightOfHand",
  "spellcraft",
  "stealth",
  "survival",
  "swim",
  "useMagicDevice",
]);

const CANONICAL_SKILL_SELECTOR_SET = new Set<string>(CANONICAL_SKILLS.map((s) => `skill:${s}`));

/** Selectors directly consumed by `module/rules/pipeline.ts` Stages 2/3/4 (and `stacking.ts`). */
const PIPELINE_STAGE4_SELECTORS = new Set<string>([
  "str",
  "dex",
  "con",
  "int",
  "wis",
  "cha",
  "size",
  "ac",
  "ac-normal",
  "ac-touch",
  "ac-ff",
  "cmd",
  "cmd-ff",
  "cmb",
  "fort",
  "ref",
  "will",
  "all-saves",
  "init",
  "reach",
  "attack",
  "melee-attack",
  "ranged-attack",
  "damage",
  "melee-damage",
  "ranged-damage",
  "all-skills",
  "cl",
  "concentration",
  "spell-dc",
  "sr",
  "hp-max",
  "fast-healing",
  "bonus-feats",
  "bonus-skill-ranks",
  "speed:land",
  "speed:fly",
  "speed:swim",
  "speed:climb",
  "speed:burrow",
  "sense:darkvision",
  "sense:blindsense",
  "sense:blindsight",
  "sense:tremorsense",
  "sense:scent",
  "ability-check:all",
  "ability-check:str",
  "ability-check:dex",
  "ability-check:con",
  "ability-check:int",
  "ability-check:wis",
  "ability-check:cha",
]);

/** Selectors consumed by downstream pure-TS combat/strike/spell modules (outside Stage 4 derived totals). */
const DOWNSTREAM_RESOLVER_SELECTORS = new Set<string>([
  "crit-confirm",
  "weapon-attack",
  "weapon-damage",
  "weapon-effective-enh-bane",
  "bomb-damage",
  "kinetic-blast-damage",
  "lay-on-hands",
  "channel-energy",
  "attack-bypass-dr-all",
  "temp-hp",
  "pool:alchemist-bombs",
  "pool:channel-energy",
  "pool:lay-on-hands",
]);

const KNOWN_ALIAS_HINTS: Readonly<Record<string, string>> = Object.freeze({
  "caster-level": 'Not normalized by stacking.ts; distinct from "cl" (100 uses). Neither is read in Stage 4 derived totals.',
  "hp-temp": 'Duplicate of "temp-hp" (used by core-mechanics.ts / hp-adjustment.ts).',
  "temp-hp": 'Referenced by core-mechanics.ts / hp-adjustment.ts, not Stage 4 derived totals.',
  "cl": '100 uses in packs, but pipeline.ts Stage 4 does not compute caster level totals.',
  "skill:per": 'Legacy 3-letter abbreviation; canonical key is "skill:perception".',
  "skill:ste": 'Legacy 3-letter abbreviation; canonical key is "skill:stealth".',
  "skill:knw": 'Legacy 3-letter abbreviation; canonical key is "skill:knowledge".',
  "skill:blf": 'Legacy 3-letter abbreviation; canonical key is "skill:bluff".',
  "skill:sur": 'Legacy 3-letter abbreviation; canonical key is "skill:survival".',
  "skill:esc": 'Legacy 3-letter abbreviation; canonical key is "skill:escapeArtist".',
  "skill:sen": 'Legacy 3-letter abbreviation; canonical key is "skill:senseMotive".',
  "skill:hea": 'Legacy 3-letter abbreviation; canonical key is "skill:heal".',
  "skill:dip": 'Legacy 3-letter abbreviation; canonical key is "skill:diplomacy".',
  "skill:dis": 'Legacy 3-letter abbreviation; canonical key is "skill:disguise".',
  "skill:han": 'Legacy 3-letter abbreviation; canonical key is "skill:handleAnimal".',
  "skill:int": 'Legacy 3-letter abbreviation; canonical key is "skill:intimidate".',
  "skill:prf": 'Legacy 3-letter abbreviation; canonical key is "skill:perform".',
  "skill:umd": 'Legacy 3-letter abbreviation; canonical key is "skill:useMagicDevice".',
});

const SUPPORTED_FORMULA_FUNCTIONS = new Set<string>([
  "floor",
  "ceil",
  "round",
  "abs",
  "min",
  "max",
  "clamp",
]);

const KNOWN_QUERY_DEFAULTS: Readonly<Record<string, string>> = Object.freeze({
  weapons: "longsword",
  "weapon-groups": "heavy-blades",
  skills: "perception",
  "spell-schools": "evocation",
  "creature-types": "undead",
  "energy-types": "fire",
  compendium: "longsword",
});

const VALID_DAMAGE_DICE_SELECTORS = new Set<string>([
  "weapon-damage",
  "melee-damage",
  "ranged-damage",
  "bomb-damage",
  "kinetic-blast-damage",
  "lay-on-hands",
  "channel-energy",
]);

const VALID_CRITICAL_SPEC_SELECTORS = new Set<string>([
  "weapon-attack",
  "melee-attack",
  "ranged-attack",
]);

const VALID_STAT_REPLACEMENT_TARGETS = new Set<string>([
  "attack:melee",
  "attack:ranged",
  "damage:melee",
  "damage:ranged",
  "ac:dex",
  "cmd:dex",
  "init",
  "cmb",
  "save:fort",
  "save:ref",
  "save:will",
  "hp:con",
]);

/* -------------------------------------------------------------------------- */
/*  Internal Entry Representation                                             */
/* -------------------------------------------------------------------------- */

interface AuditMountEntry {
  readonly pack: CompiledPackFilename;
  readonly entryId: string;
  readonly name: string;
  readonly uuid?: string;
  readonly itemType?: string;
  readonly declaredAbilityType: "ex" | "su" | "sp" | "spell" | null | undefined;
  readonly rules: readonly PF1RuleElementSource[];
  readonly classes: readonly string[];
  readonly forceRulesetVariant?: RulesetVariant;
  readonly isCuratedSpellBuff?: boolean;
  readonly isArchetypeReplace?: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Helpers: Classification, Formula Parsing, Canonical Snapshots             */
/* -------------------------------------------------------------------------- */

function classifyFlatModifierSelector(selector: string): {
  classification: SelectorAuditBucket["classification"];
  note: string;
} {
  const canonical = canonicalizePipelineSelector(selector);
  const aliasNote = canonical !== selector ? ` (normalized by pipeline.ts to "${canonical}")` : "";
  if (PIPELINE_STAGE4_SELECTORS.has(canonical)) {
    return {
      classification: "PIPELINE_STAGE4_CONSUMED",
      note: `Consumed directly by pipeline.ts Stage 2/3/4 or stacking.ts projection${aliasNote}.`,
    };
  }
  if (canonical.startsWith("dc:school:") || canonical.startsWith("cl:school:")) {
    return {
      classification: "PIPELINE_STAGE4_CONSUMED",
      note: `Consumed directly by pipeline.ts Stage 4 derived.spellcasting${aliasNote}.`,
    };
  }
  if (CANONICAL_SKILL_SELECTOR_SET.has(canonical)) {
    return {
      classification: "PIPELINE_STAGE4_CONSUMED",
      note: `Canonical skill selector matched by stacking.ts knownSkills projection and Stage 3 totals${aliasNote}.`,
    };
  }
  if (DOWNSTREAM_RESOLVER_SELECTORS.has(canonical)) {
    return {
      classification: "DOWNSTREAM_RESOLVER_CONSUMED",
      note: (KNOWN_ALIAS_HINTS[canonical] ?? "Consumed by downstream combat-next / strike-factory / core-mechanics module.") + aliasNote,
    };
  }
  const hint = KNOWN_ALIAS_HINTS[selector];
  if (hint) {
    return { classification: "UNREGISTERED_OR_DEAD_SELECTOR", note: hint };
  }
  if (canonical.startsWith("skill:")) {
    return {
      classification: "UNREGISTERED_OR_DEAD_SELECTOR",
      note: "Non-canonical skill selector (not in CANONICAL_SKILLS; never projected by all-skills).",
    };
  }
  if (canonical.startsWith("speed:") || canonical.startsWith("sense:")) {
    return {
      classification: "UNREGISTERED_OR_DEAD_SELECTOR",
      note: "Movement/sense selector stored in stage3.totals only; never consumed by Stage 4 derived totals or combat-next resolvers.",
    };
  }
  if (canonical.startsWith("dc:") || canonical.startsWith("cl:") || canonical === "spell-penetration") {
    return {
      classification: "UNREGISTERED_OR_DEAD_SELECTOR",
      note: "Spellcasting selector stored in stage3.totals only; not wired into pipeline.ts Stage 4 derived totals.",
    };
  }
  return {
    classification: "UNREGISTERED_OR_DEAD_SELECTOR",
    note: "No consumer in pipeline.ts Stages 2-5 or module/combat-next/ reads this selector key.",
  };
}

function isNumericRollDataPath(atPath: string): "ok" | "non-numeric" | "unresolved" {
  if (atPath === "level" || atPath === "bab" || atPath === "size" || atPath === "cl" || atPath === "cha" || atPath === "tier") {
    return "ok";
  }
  if (atPath === "details.level.value") return "ok";
  if (atPath === "attributes.bab.total" || atPath === "attributes.hd.total" || atPath === "attributes.hp.value") {
    return "ok";
  }
  if (atPath === "item.level" || atPath === "item.unlevel" || atPath === "item.uses.value") return "ok";
  if (/^(attributes\.speed|movement)\.(land|fly|swim|climb|burrow)\.(base|total)$/.test(atPath)) return "ok";
  if (/^abilities\.(str|dex|con|int|wis|cha)\.(mod|total)$/.test(atPath)) return "ok";
  if (/^classes\.[a-zA-Z0-9_-]+\.level$/.test(atPath)) return "ok";
  if (/^skills\.[a-zA-Z0-9_]+(?:\.subSkills\.[a-zA-Z0-9_]+)?\.rank$/.test(atPath)) return "ok";
  if (atPath === "armor.type") return "ok";
  return "unresolved";
}

interface ParsedFormulaCheck {
  readonly syntaxError?: string;
  readonly unsupportedFunctions: readonly string[];
  readonly unresolvedAtRefs: readonly string[];
  readonly nonNumericAtRefs: readonly string[];
  readonly referencedClasses: readonly string[];
}

function inspectFormulaString(raw: string): ParsedFormulaCheck {
  const formula = raw.trim();
  const unsupportedFunctions: string[] = [];
  const unresolvedAtRefs: string[] = [];
  const nonNumericAtRefs: string[] = [];
  const referencedClasses: string[] = [];

  if (!formula) {
    return {
      syntaxError: "Empty formula string",
      unsupportedFunctions,
      unresolvedAtRefs,
      nonNumericAtRefs,
      referencedClasses,
    };
  }

  // Extract all @ references and function calls via lightweight tokenizer matching formula.ts
  type Tok =
    | { k: "num" }
    | { k: "var"; path: string }
    | { k: "ident"; name: string }
    | { k: "op" }
    | { k: "lp" }
    | { k: "rp" }
    | { k: "comma" };

  const tokens: Tok[] = [];
  let i = 0;
  const len = formula.length;
  while (i < len) {
    const ch = formula[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }
    if (ch === "(") { tokens.push({ k: "lp" }); i += 1; continue; }
    if (ch === ")") { tokens.push({ k: "rp" }); i += 1; continue; }
    if (ch === ",") { tokens.push({ k: "comma" }); i += 1; continue; }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%") {
      tokens.push({ k: "op" });
      i += 1;
      continue;
    }
    if (ch === "@") {
      const start = i + 1;
      i += 1;
      while (i < len && /[a-zA-Z0-9_.:-]/.test(formula[i]!)) i += 1;
      const p = formula.slice(start, i);
      if (!p) {
        return {
          syntaxError: `Empty @ variable reference in "${formula}"`,
          unsupportedFunctions,
          unresolvedAtRefs,
          nonNumericAtRefs,
          referencedClasses,
        };
      }
      const clsMatch = /^classes\.([a-zA-Z0-9_-]+)\.level$/.exec(p);
      if (clsMatch) referencedClasses.push(clsMatch[1]!);
      const status = isNumericRollDataPath(p);
      if (status === "unresolved") unresolvedAtRefs.push(p);
      else if (status === "non-numeric") nonNumericAtRefs.push(p);
      tokens.push({ k: "var", path: p });
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < len && formula[i + 1]! >= "0" && formula[i + 1]! <= "9")) {
      let sawDot = false;
      const start = i;
      while (i < len) {
        const c = formula[i]!;
        if (c >= "0" && c <= "9") i += 1;
        else if (c === "." && !sawDot) { sawDot = true; i += 1; }
        else break;
      }
      if (!Number.isFinite(Number(formula.slice(start, i)))) {
        return {
          syntaxError: `Invalid numeric literal in "${formula}"`,
          unsupportedFunctions,
          unresolvedAtRefs,
          nonNumericAtRefs,
          referencedClasses,
        };
      }
      tokens.push({ k: "num" });
      continue;
    }
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_") {
      const start = i;
      while (i < len && /[a-zA-Z0-9_]/.test(formula[i]!)) i += 1;
      tokens.push({ k: "ident", name: formula.slice(start, i) });
      continue;
    }
    return {
      syntaxError: `Unexpected character "${ch}" in "${formula}"`,
      unsupportedFunctions,
      unresolvedAtRefs,
      nonNumericAtRefs,
      referencedClasses,
    };
  }

  // Recursive-descent structural parse check
  let pos = 0;
  const peek = () => tokens[pos];
  const eat = () => {
    const t = tokens[pos];
    if (!t) throw new Error(`Unexpected end of formula "${formula}"`);
    pos += 1;
    return t;
  };
  const parseExpr = (): void => {
    parseMul();
    while (peek()?.k === "op") {
      eat();
      parseMul();
    }
  };
  const parseMul = (): void => {
    parsePrimary();
  };
  const parsePrimary = (): void => {
    const t = eat();
    if (t.k === "op") {
      parsePrimary();
      return;
    }
    if (t.k === "num" || t.k === "var") return;
    if (t.k === "lp") {
      parseExpr();
      const close = eat();
      if (close.k !== "rp") throw new Error(`Missing closing ")" in "${formula}"`);
      return;
    }
    if (t.k === "ident") {
      if (peek()?.k === "lp") {
        eat();
        const fn = t.name.toLowerCase();
        if (!SUPPORTED_FORMULA_FUNCTIONS.has(fn)) {
          unsupportedFunctions.push(t.name);
        }
        if (peek()?.k !== "rp") {
          while (true) {
            parseExpr();
            if (peek()?.k === "comma") eat();
            else break;
          }
        }
        const close = eat();
        if (close.k !== "rp") throw new Error(`Missing closing ")" for "${t.name}(" in "${formula}"`);
      }
      return;
    }
    throw new Error(`Unexpected token "${t.k}" in "${formula}"`);
  };

  try {
    parseExpr();
    if (pos < tokens.length) {
      throw new Error(`Unexpected trailing token in "${formula}"`);
    }
  } catch (err) {
    return {
      syntaxError: err instanceof Error ? err.message : String(err),
      unsupportedFunctions,
      unresolvedAtRefs,
      nonNumericAtRefs,
      referencedClasses,
    };
  }

  return { unsupportedFunctions, unresolvedAtRefs, nonNumericAtRefs, referencedClasses };
}

interface ExtractedFormula {
  readonly value: string;
  readonly ruleKey: string;
  readonly field: string;
  readonly selector: string | null;
}

function getSpellEffectLinkInlineRules(rule: PF1RuleElementSource): readonly PF1RuleElementSource[] {
  if (rule.key !== "SpellEffectLink") return [];
  const inline = (rule as { readonly inlineEffect?: { readonly rules?: readonly PF1RuleElementSource[] } }).inlineEffect;
  return Array.isArray(inline?.rules) ? inline.rules : [];
}

function getAuraInlineRules(rule: PF1RuleElementSource): readonly PF1RuleElementSource[] {
  if (rule.key !== "Aura") return [];
  const out: PF1RuleElementSource[] = [];
  for (const eff of rule.effects ?? []) {
    if (Array.isArray(eff.inlineRules) && eff.inlineRules.length > 0) {
      out.push(...eff.inlineRules);
    }
  }
  return out;
}

function getArchetypePatchRules(rule: PF1RuleElementSource): readonly PF1RuleElementSource[] {
  if (rule.key !== "ArchetypeReplace") return [];
  const out: PF1RuleElementSource[] = [];
  for (const alt of rule.alters ?? []) {
    if (Array.isArray(alt.patchRules) && alt.patchRules.length > 0) {
      out.push(...alt.patchRules);
    }
  }
  return out;
}

/** Flatten parent rules and ALL nested Rule Elements (SpellEffectLink, Aura, ArchetypeReplace). */
function collectAllRulesFlat(rules: readonly PF1RuleElementSource[]): PF1RuleElementSource[] {
  const out: PF1RuleElementSource[] = [];
  for (const r of rules) {
    out.push(r);
    const spInline = getSpellEffectLinkInlineRules(r);
    if (spInline.length > 0) out.push(...collectAllRulesFlat(spInline));
    const auraInline = getAuraInlineRules(r);
    if (auraInline.length > 0) out.push(...collectAllRulesFlat(auraInline));
    const archPatch = getArchetypePatchRules(r);
    if (archPatch.length > 0) out.push(...collectAllRulesFlat(archPatch));
  }
  return out;
}

/**
 * Rules passed into `ActorItemInput.rules` for mounting:
 * includes `SpellEffectLink.inlineEffect.rules[]` and `Aura.effects[].inlineRules[]`
 * so the pipeline actually executes them. `ArchetypeReplace.alters[].patchRules[]`
 * are NOT duplicated because Stage 1B expands them automatically.
 */
function buildMountRules(rules: readonly PF1RuleElementSource[]): PF1RuleElementSource[] {
  const out: PF1RuleElementSource[] = [];
  for (const r of rules) {
    out.push(r);
    const spInline = getSpellEffectLinkInlineRules(r);
    if (spInline.length > 0) out.push(...buildMountRules(spInline));
    const auraInline = getAuraInlineRules(r);
    if (auraInline.length > 0) out.push(...buildMountRules(auraInline));
  }
  return out;
}

function collectRuleFormulas(rules: readonly PF1RuleElementSource[]): ExtractedFormula[] {
  const out: ExtractedFormula[] = [];
  for (const r of rules) {
    if (r.key === "FlatModifier") {
      const sel = Array.isArray(r.selector) ? r.selector.join(",") : r.selector;
      if (typeof r.value === "string") {
        out.push({ value: r.value, ruleKey: r.key, field: "value", selector: sel });
      } else if (r.value && typeof r.value === "object" && "brackets" in r.value) {
        for (const b of r.value.brackets) {
          if (typeof b.value === "string") {
            out.push({ value: b.value, ruleKey: r.key, field: "value.brackets[].value", selector: sel });
          }
        }
      }
    } else if (r.key === "ResistanceDR") {
      if (typeof r.value === "string") out.push({ value: r.value, ruleKey: r.key, field: "value", selector: r.kind });
      if (typeof r.poolMax === "string") out.push({ value: r.poolMax, ruleKey: r.key, field: "poolMax", selector: r.kind });
    } else if (r.key === "Aura") {
      if (typeof r.radiusFt === "string") out.push({ value: r.radiusFt, ruleKey: r.key, field: "radiusFt", selector: r.slug });
      for (const eff of r.effects ?? []) {
        if (typeof eff.save?.dc === "string") {
          out.push({ value: eff.save.dc, ruleKey: r.key, field: "effects[].save.dc", selector: r.slug });
        }
        if (Array.isArray(eff.inlineRules) && eff.inlineRules.length > 0) {
          out.push(...collectRuleFormulas(eff.inlineRules));
        }
      }
    } else if (r.key === "SpellEffectLink") {
      const spInline = getSpellEffectLinkInlineRules(r);
      if (spInline.length > 0) {
        out.push(...collectRuleFormulas(spInline));
      }
    } else if (r.key === "ActionTrigger") {
      const outc = r.outcome;
      if ("bonus" in outc && typeof outc.bonus === "string") {
        out.push({ value: outc.bonus, ruleKey: r.key, field: "outcome.bonus", selector: r.event });
      }
      if ("save" in outc && outc.save && typeof outc.save.dc === "string") {
        out.push({ value: outc.save.dc, ruleKey: r.key, field: "outcome.save.dc", selector: r.event });
      }
    } else if (r.key === "CriticalSpec") {
      const sel = Array.isArray(r.selector) ? r.selector.join(",") : r.selector;
      if (typeof r.confirmBonus === "string") {
        out.push({ value: r.confirmBonus, ruleKey: r.key, field: "confirmBonus", selector: sel });
      }
    } else if (r.key === "ArchetypeReplace") {
      const archPatch = getArchetypePatchRules(r);
      if (archPatch.length > 0) {
        out.push(...collectRuleFormulas(archPatch));
      }
    }
  }
  return out;
}

function extractRuleChoicesAndToggles(rules: readonly PF1RuleElementSource[]): {
  choices: Record<string, string>;
  togglesOn: Record<string, boolean | string>;
  togglesOff: Record<string, boolean | string>;
  replacedFeatures: { classTag: string; featureTag: string; minLevel: number }[];
  classRefs: Set<string>;
} {
  const choices: Record<string, string> = {};
  const togglesOn: Record<string, boolean | string> = {};
  const togglesOff: Record<string, boolean | string> = {};
  const replacedFeatures: { classTag: string; featureTag: string; minLevel: number }[] = [];
  const classRefs = new Set<string>();

  for (const r of rules) {
    if (r.key === "ChoiceSet") {
      const cs = r as ChoiceSetRule;
      if (Array.isArray(cs.choices) && cs.choices.length > 0) {
        choices[cs.flag] = cs.choices[0]!.value;
      } else if (!Array.isArray(cs.choices)) {
        choices[cs.flag] = KNOWN_QUERY_DEFAULTS[cs.choices.query] ?? "default";
      }
    } else if (r.key === "RollOption") {
      const ro = r as RollOptionRule;
      if (ro.toggleable !== false) {
        if (ro.suboptions && ro.suboptions.length > 0) {
          togglesOn[ro.option] = ro.suboptions[0]!.value;
          togglesOff[ro.option] = false;
        } else {
          togglesOn[ro.option] = true;
          togglesOff[ro.option] = false;
        }
      }
    } else if (r.key === "ArchetypeReplace") {
      const clsTag = r.baseClassTag ? r.baseClassTag.trim().toLowerCase() : "fighter";
      if (r.baseClassTag) classRefs.add(clsTag);
      for (const rep of r.replaces ?? []) {
        if (rep.featureTag) {
          replacedFeatures.push({ classTag: clsTag, featureTag: rep.featureTag, minLevel: rep.atLevels?.[0] ?? 1 });
        }
      }
      for (const alt of r.alters ?? []) {
        if (alt.featureTag) {
          replacedFeatures.push({ classTag: clsTag, featureTag: alt.featureTag, minLevel: 1 });
        }
      }
    }
    const formulas = collectRuleFormulas([r]);
    for (const f of formulas) {
      for (const m of f.value.matchAll(/@classes\.([a-zA-Z0-9_-]+)\.level/g)) {
        classRefs.add(m[1]!);
      }
    }
  }

  return { choices, togglesOn, togglesOff, replacedFeatures, classRefs };
}

function predicateMentionsExternalOrContextual(predicates: readonly PredicateStatement[] | undefined): boolean {
  if (!predicates || predicates.length === 0) return false;
  if (predicateUsesRollTimeNamespace(predicates)) return true;
  const walk = (s: PredicateStatement): boolean => {
    if (typeof s === "string") {
      if (s.startsWith("self:condition:") || s.startsWith("self:class:") || s.startsWith("self:feature:")) return true;
      if (s.startsWith("self:weapon:") || s.startsWith("self:armor:") || s.startsWith("self:shield:")) return true;
      if (s.startsWith("self:size:") || s.startsWith("self:polymorph") || s.startsWith("self:denied-dex")) return true;
      if (s.startsWith("self:in-antimagic-field") || s.startsWith("self:ruleset:")) return true;
      return true; // Any external predicate tag not produced by this item's own RollOption/ChoiceSet
    }
    if ("and" in s) return s.and.some(walk);
    if ("or" in s) return s.or.some(walk);
    if ("not" in s) return walk(s.not);
    if ("nor" in s) return s.nor.some(walk);
    return true;
  };
  return predicates.some(walk);
}

function buildCanonicalSnapshot(state: PreparedActorState): string {
  const s1 = state.stage1;
  const s2 = state.stage2;
  const s3 = state.stage3;
  const s4 = state.stage4;
  const d = s4.derived;
  const sortedTotals: [string, number][] = [...s3.totals.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const sortedOptions = [...s4.rollContext.options].sort();
  const sortedValues: [string, number | string][] = [...s4.rollContext.values.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  );
  const sortedReps = [...s3.statReplacements.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => [k, v.effectiveAbility, v.effectiveMod, v.sourceTag]);
  const ledgerEntries = s3.ledger.entries.map((e) => [e.target, e.value, e.bonusType, e.sourceTag]);

  const serializedDefenses = {
    dr: d.defenses.dr,
    energyResistance: [...d.defenses.energyResistance.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    energyResistancePools: d.defenses.energyResistancePools ?? [],
    hardness: d.defenses.hardness,
    damageImmunities: [...d.defenses.damageImmunities].sort(),
    conditionImmunities: [...d.defenses.conditionImmunities].sort(),
    vulnerabilities: [...d.defenses.vulnerabilities].sort(),
    immunePrecision: d.defenses.immunePrecision ?? false,
    immuneCritical: d.defenses.immuneCritical ?? false,
    incorporeal: d.defenses.incorporeal ?? false,
    isObject: d.defenses.isObject ?? false,
    saveFeatures: d.defenses.saveFeatures ?? null,
  };

  return JSON.stringify({
    size: s2.size,
    abilityTotals: s2.abilityTotals,
    abilityMods: s2.abilityMods,
    ac: d.ac,
    cmd: d.cmd,
    cmb: d.cmb,
    saves: d.saves,
    init: d.init,
    reach: d.reach,
    attack: d.attack,
    damage: d.damage,
    hp: d.hp,
    sr: d.sr,
    bonusFeats: d.bonusFeats,
    bonusSkillRanks: d.bonusSkillRanks,
    spellcasting: d.spellcasting,
    speed: d.speed,
    senses: d.senses,
    abilityChecks: d.abilityChecks,
    totals: sortedTotals,
    ledgerEntries,
    statReplacements: sortedReps,
    defenses: serializedDefenses,
    auras: d.auras.map((a) => [a.slug, a.radiusFt, a.affects, a.suppressesMagic]),
    damageDice: d.damageDice,
    criticalSpec: d.criticalSpec,
    metamagic: d.metamagic,
    grantedItems: d.grantedItems.map((g) => [g.uuid, g.skippedReason]),
    resolvedChoices: s1.resolvedChoices.map((c) => [c.flag, c.selection, c.emittedRollOption]),
    rollOptions: s1.rollOptions.map((r) => [r.option, r.enabled, r.selectedSuboption]),
    activeClassFeatures: s1.activeClassFeatures.map((f) => [f.featureTag, f.minLevel, f.activeLevels, f.addedByArchetype ?? null]),
    suppressedAntimagicCount: s1.suppressedAntimagicCount,
    options: sortedOptions,
    values: sortedValues,
    diagnostics: {
      shadowed: d.diagnostics.shadowed.length,
      archetypeConflicts: d.diagnostics.archetypeConflicts.length,
      statReplacementAmbiguities: d.diagnostics.statReplacementAmbiguities.length,
      suppressedPolymorphs: d.diagnostics.suppressedPolymorphs.length,
      suppressedRollOptions: d.diagnostics.suppressedRollOptions.length,
      blockedAbilityCycleCount: d.diagnostics.blockedAbilityCycleCount,
    },
  });
}

function buildMechanicalSnapshot(prepared: PreparedActorState): string {
  const s1 = prepared.stage1;
  const s2 = prepared.stage2;
  const s3 = prepared.stage3;
  const d = prepared.stage4.derived;
  const sortedTotals = [...s3.totals.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const sortedReps = [...s3.statReplacements.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => [k, v.effectiveAbility, v.effectiveMod, v.sourceTag]);
  const ledgerEntries = s3.ledger.entries.map((e) => [e.target, e.value, e.bonusType, e.sourceTag]);

  const serializedDefenses = {
    dr: d.defenses.dr,
    energyResistance: [...d.defenses.energyResistance.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    energyResistancePools: d.defenses.energyResistancePools ?? [],
    hardness: d.defenses.hardness,
    damageImmunities: [...d.defenses.damageImmunities].sort(),
    conditionImmunities: [...d.defenses.conditionImmunities].sort(),
    vulnerabilities: [...d.defenses.vulnerabilities].sort(),
    immunePrecision: d.defenses.immunePrecision ?? false,
    immuneCritical: d.defenses.immuneCritical ?? false,
    incorporeal: d.defenses.incorporeal ?? false,
    isObject: d.defenses.isObject ?? false,
    saveFeatures: d.defenses.saveFeatures ?? null,
  };

  return JSON.stringify({
    size: s2.size,
    abilityTotals: s2.abilityTotals,
    abilityMods: s2.abilityMods,
    ac: d.ac,
    cmd: d.cmd,
    cmb: d.cmb,
    saves: d.saves,
    init: d.init,
    reach: d.reach,
    attack: d.attack,
    damage: d.damage,
    hp: d.hp,
    sr: d.sr,
    bonusFeats: d.bonusFeats,
    bonusSkillRanks: d.bonusSkillRanks,
    spellcasting: d.spellcasting,
    speed: d.speed,
    senses: d.senses,
    abilityChecks: d.abilityChecks,
    totals: sortedTotals,
    ledgerEntries,
    statReplacements: sortedReps,
    defenses: serializedDefenses,
    auras: d.auras.map((a) => [a.slug, a.radiusFt, a.affects, a.suppressesMagic]),
    damageDice: d.damageDice,
    criticalSpec: d.criticalSpec,
    metamagic: d.metamagic,
    grantedItems: d.grantedItems.map((g) => [g.uuid, g.skippedReason]),
    activeClassFeatures: s1.activeClassFeatures.map((f) => [f.featureTag, f.minLevel, f.activeLevels, f.addedByArchetype ?? null]),
    suppressedAntimagicCount: s1.suppressedAntimagicCount,
  });
}

function collectNonFiniteNumbers(value: unknown, pathPrefix: string, out: string[], depth = 0): void {
  if (depth > 6 || out.length >= 10) return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) out.push(`${pathPrefix}=${String(value)}`);
    return;
  }
  if (value === null || value === undefined || typeof value !== "object") return;
  if (value instanceof Map) {
    for (const [k, v] of value.entries()) collectNonFiniteNumbers(v, `${pathPrefix}.${String(k)}`, out, depth + 1);
    return;
  }
  if (value instanceof Set) return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) collectNonFiniteNumbers(value[i], `${pathPrefix}[${i}]`, out, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.startsWith("_")) continue;
    collectNonFiniteNumbers(v, `${pathPrefix}.${k}`, out, depth + 1);
  }
}

function ruleExplicitlyOverridesToAmfSurviving(rule: PF1RuleElementSource): boolean {
  if (rule.key === "ArchetypeReplace") return true;
  if (rule.key === "Aura" && (rule as AuraRule).suppressesMagic === true) return true;
  const r = rule as {
    readonly abilityType?: unknown;
    readonly powerType?: unknown;
    readonly amfExempt?: unknown;
    readonly artifactOrDeity?: unknown;
    readonly instantaneousConjurationCreation?: unknown;
  };
  if (r.amfExempt === true || r.artifactOrDeity === true || r.instantaneousConjurationCreation === true) return true;
  if (typeof r.abilityType === "string") {
    const t = normalizeAbilityType(r.abilityType);
    if (t === "ex" || t === "natural") return true;
  }
  if (r.powerType === "Ex" || r.powerType === "mundane") return true;
  return false;
}

function ruleExplicitlyOverridesToAmfSuppressed(rule: PF1RuleElementSource): boolean {
  const r = rule as {
    readonly abilityType?: unknown;
    readonly powerType?: unknown;
    readonly label?: unknown;
    readonly sourceTag?: unknown;
  };
  if (typeof r.abilityType === "string") {
    const t = normalizeAbilityType(r.abilityType);
    if (t === "su" || t === "sp" || t === "spell") return true;
  }
  if (r.powerType === "Su" || r.powerType === "Sp" || r.powerType === "spell" || r.powerType === "magic-item") return true;
  const label = String(r.label ?? "").toLowerCase();
  const tag = String(r.sourceTag ?? "").toLowerCase();
  if (/\((su|sp)\)/.test(label) || /^(su|sp|spell|buff|magic):/.test(tag)) return true;
  return false;
}

function checkProvenanceAndLegacyUuids(
  value: unknown,
  pack: string,
  jsonPath: string,
  stats: { provViolations: number; uuidViolations: number; findings: AuditFinding[] },
): void {
  if (typeof value === "string") {
    if (value.includes("Compendium.pf1.")) {
      stats.uuidViolations += 1;
      if (stats.findings.length < TOP_FINDINGS_LIMIT) {
        stats.findings.push({
          law: 5,
          category: "LEGACY_PF1_UUID",
          pack,
          entryId: jsonPath,
          name: pack,
          ruleKey: "N/A",
          selector: null,
          detail: `Legacy Compendium.pf1. UUID found: ${value.slice(0, 120)}`,
        });
      }
    }
    return;
  }
  if (value === null || value === undefined || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      checkProvenanceAndLegacyUuids(value[i], pack, `${jsonPath}[${i}]`, stats);
    }
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "original_book_verified" || k === "originalBookVerified") {
      if (v !== false) {
        stats.provViolations += 1;
        if (stats.findings.length < TOP_FINDINGS_LIMIT) {
          stats.findings.push({
            law: 5,
            category: "PROVENANCE_NOT_FALSE",
            pack,
            entryId: `${jsonPath}.${k}`,
            name: pack,
            ruleKey: "N/A",
            selector: null,
            detail: `Expected ${k} === false, got ${JSON.stringify(v)}`,
          });
        }
      }
    }
    checkProvenanceAndLegacyUuids(v, pack, `${jsonPath}.${k}`, stats);
  }
}

function countRulesRecursive(rules: readonly PF1RuleElementSource[], out: Record<string, number>): number {
  let total = 0;
  for (const r of rules) {
    total += 1;
    out[r.key] = (out[r.key] ?? 0) + 1;
    const spInline = getSpellEffectLinkInlineRules(r);
    if (spInline.length > 0) total += countRulesRecursive(spInline, out);
    const auraInline = getAuraInlineRules(r);
    if (auraInline.length > 0) total += countRulesRecursive(auraInline, out);
    const archPatch = getArchetypePatchRules(r);
    if (archPatch.length > 0) total += countRulesRecursive(archPatch, out);
  }
  return total;
}

function pushTop(arr: AuditFinding[], item: AuditFinding): void {
  if (arr.length < TOP_FINDINGS_LIMIT) arr.push(item);
}

/* -------------------------------------------------------------------------- */
/*  Canonical Actor Builder                                                   */
/* -------------------------------------------------------------------------- */

function buildBaseActorInput(options: {
  level: number;
  profile: "melee" | "ranged" | "caster";
  abilityOverride?: number;
  inAntimagicField?: boolean;
  rulesetVariant?: RulesetVariant;
  extraClasses?: Readonly<Record<string, number>>;
  extraItems?: readonly ActorItemInput[];
  storedChoices?: Readonly<Record<string, string>>;
  rollOptionToggles?: Readonly<Record<string, boolean | string>>;
  baseClassFeatures?: ActorPipelineInput["baseClassFeatures"];
  baseRollContext?: RollContext;
}): ActorPipelineInput {
  const { level, profile, abilityOverride } = options;
  const bab = profile === "caster" ? Math.floor(level / 2) : Math.floor((level * 3) / 4);
  const goodSave = 2 + Math.floor(level / 2);
  const poorSave = Math.floor(level / 3);
  const defaultScores: Record<AbilityKey, number> = profile === "melee"
    ? { str: 18, dex: 16, con: 16, int: 16, wis: 16, cha: 16 }
    : profile === "ranged"
      ? { str: 14, dex: 18, con: 14, int: 12, wis: 14, cha: 10 }
      : { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 12 };

  const baseAbilities: Record<AbilityKey, number> = abilityOverride !== undefined
    ? { str: abilityOverride, dex: abilityOverride, con: abilityOverride, int: abilityOverride, wis: abilityOverride, cha: abilityOverride }
    : defaultScores;

  const primaryClass = profile === "melee" ? "fighter" : profile === "ranged" ? "ranger" : "wizard";
  const classes: Record<string, number> = { [primaryClass]: level, ...(options.extraClasses ?? {}) };

  return {
    actorId: `audit-${profile}-l${level}`,
    rulesetVariant: options.rulesetVariant ?? "paizo_1pp",
    rules: [],
    baseRollContext: options.baseRollContext ?? { options: new Set<string>(), values: new Map<string, number | string>() },
    baseAbilities,
    baseSize: "med",
    stature: "tall",
    level,
    bab,
    baseSaves: {
      fort: profile === "caster" ? poorSave : goodSave,
      ref: profile === "ranged" ? goodSave : poorSave,
      will: profile === "caster" ? goodSave : poorSave,
    },
    classes,
    ...(options.baseClassFeatures ? { baseClassFeatures: options.baseClassFeatures } : {}),
    equippedArmors: profile === "caster"
      ? []
      : [
          {
            id: "audit-armor",
            name: "Breastplate +1",
            kind: "armor",
            baseAC: 6,
            enhAC: 1,
            maxDex: 3,
            equipped: true,
          },
          ...(profile === "melee"
            ? [{ id: "audit-shield", name: "Heavy Steel Shield +1", kind: "shield" as const, baseAC: 2, enhAC: 1, equipped: true }]
            : []),
        ],
    inAntimagicField: options.inAntimagicField ?? false,
    ...(options.storedChoices ? { storedChoices: options.storedChoices } : {}),
    ...(options.rollOptionToggles ? { rollOptionToggles: options.rollOptionToggles } : {}),
    knownSkills: CANONICAL_SKILLS,
    ...(options.extraItems ? { items: options.extraItems } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/*  Main Corpus Sweep Engine                                                  */
/* -------------------------------------------------------------------------- */

export async function runCorpusMetamorphicSweep(
  options: RunCorpusSweepOptions = {},
): Promise<CorpusMetamorphicAuditReport> {
  const startTime = performance.now();
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const packsDir = options.packsDir ?? path.join(repoRoot, "packs/next-overrides");
  const outputPath = options.outputPath ?? path.join(repoRoot, "out/corpus_metamorphic_audit.json");

  const packFilenames = Object.values(COMPILED_PACK_FILENAMES) as CompiledPackFilename[];
  const rawPacks = new Map<CompiledPackFilename, unknown>();
  for (const filename of packFilenames) {
    const filePath = path.join(packsDir, filename);
    rawPacks.set(filename, JSON.parse(fs.readFileSync(filePath, "utf8")));
  }

  // Law 5: Walk all 15 raw JSON packs for provenance & legacy UUIDs
  const law5Stats = { provViolations: 0, uuidViolations: 0, findings: [] as AuditFinding[] };
  for (const filename of packFilenames) {
    checkProvenanceAndLegacyUuids(rawPacks.get(filename), filename, "$", law5Stats);
  }

  // Load ALL 15 compiled packs through `loadCompiledRuleIndex()`
  const index = await loadCompiledRuleIndex((filename) => rawPacks.get(filename));
  const manifest = index.getManifest() as CompiledOverridesManifest;

  // Build mountable entries across all rule-bearing packs
  const entries: AuditMountEntry[] = [];
  const packSummaryMap = new Map<CompiledPackFilename, { mounted: number; rules: number; meta: number }>();
  for (const f of packFilenames) packSummaryMap.set(f, { mounted: 0, rules: 0, meta: 0 });
  const ruleKeyCounts: Record<string, number> = {};

  const registerEntry = (entry: AuditMountEntry): void => {
    entries.push(entry);
    const s = packSummaryMap.get(entry.pack)!;
    s.mounted += 1;
    s.rules += countRulesRecursive(entry.rules, ruleKeyCounts);
  };

  // 1. compiled_archetype_rules.json
  for (const a of index.getAllCompiledArchetypes() as readonly CompiledArchetypeEntry[]) {
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.archetypeRules,
      entryId: a.archetypeId,
      name: a.name,
      itemType: "archetype",
      declaredAbilityType: undefined,
      rules: [a.rule],
      classes: a.baseClassTag ? [a.baseClassTag] : [],
      isArchetypeReplace: true,
    });
  }

  // 2. compiled_class_abilities.json (2,440 entries, explicit abilityType: ex/su/sp/null)
  for (const ca of index.getAllCompiledClassAbilities() as readonly CompiledClassAbilityEntry[]) {
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.classAbilities,
      entryId: ca.id,
      name: ca.name,
      uuid: ca.uuid,
      itemType: "classFeature",
      declaredAbilityType: ca.abilityType,
      rules: ca.rules,
      classes: ca.classes,
    });
  }

  // 3. compiled_equipment_catalog.json (metadata + curatedOverlays)
  const eqPack = rawPacks.get(COMPILED_PACK_FILENAMES.equipmentCatalog) as CompiledEquipmentCatalogPack;
  packSummaryMap.get(COMPILED_PACK_FILENAMES.equipmentCatalog)!.meta =
    (eqPack.weapons?.length ?? 0)
    + (eqPack.ammo?.length ?? 0)
    + (eqPack.armors?.length ?? 0)
    + (eqPack.shields?.length ?? 0)
    + (eqPack.items?.length ?? 0);
  if (eqPack.curatedOverlays) {
    const groups: readonly (Readonly<Record<string, CuratedEquipmentOverlayEntry>> | undefined)[] = [
      eqPack.curatedOverlays.specialMaterials,
      eqPack.curatedOverlays.weaponEnchantments,
      eqPack.curatedOverlays.armorShieldEnchantments,
    ];
    for (const g of groups) {
      if (!g) continue;
      for (const e of Object.values(g)) {
        if (!e.rules || e.rules.length === 0) continue;
        registerEntry({
          pack: COMPILED_PACK_FILENAMES.equipmentCatalog,
          entryId: e.id,
          name: e.name,
          itemType: "equipment",
          declaredAbilityType: undefined,
          rules: e.rules,
          classes: [],
        });
      }
    }
  }

  // 4. compiled_item_rules.json (4,722 items/feats/buffs)
  for (const it of index.getAllCompiledItemEntries() as readonly CompiledItemRuleEntry[]) {
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.itemRules,
      entryId: it.id,
      name: it.name,
      uuid: it.uuid,
      itemType: it.kind,
      declaredAbilityType: undefined,
      rules: it.rules,
      classes: [],
    });
  }

  // 5. compiled_monster_catalog.json (430 metadata entries + curatedOverlays)
  const monPack = rawPacks.get(COMPILED_PACK_FILENAMES.monsterCatalog) as CompiledMonsterCatalogPack;
  const monsterMetaList: CompiledMonsterEntry[] = [
    ...(monPack.monsterTemplates ?? []),
    ...(monPack.templateAbilities ?? []),
    ...(monPack.monsterAbilities ?? []),
  ];
  packSummaryMap.get(COMPILED_PACK_FILENAMES.monsterCatalog)!.meta = monsterMetaList.length;
  const monsterAbilityTypeById = new Map<string, string | null>();
  const monsterAbilityTypes: Record<string, number> = {};
  for (const m of monsterMetaList) {
    monsterAbilityTypeById.set(m.id.toLowerCase(), m.abilityType);
    const label = m.abilityType === null ? "null" : m.abilityType;
    monsterAbilityTypes[label] = (monsterAbilityTypes[label] ?? 0) + 1;
  }
  for (const ov of index.getAllCuratedMonsterOverlays() as readonly CuratedMonsterOverlayEntry[]) {
    if (!ov.rules || ov.rules.length === 0) continue;
    const rawAb = monsterAbilityTypeById.get(ov.id.toLowerCase());
    const norm = rawAb ? normalizeAbilityType(rawAb) : "none";
    const declared: AuditMountEntry["declaredAbilityType"] =
      norm === "ex" || norm === "su" || norm === "sp" || norm === "spell" ? norm : rawAb === null ? null : undefined;
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.monsterCatalog,
      entryId: ov.id,
      name: ov.name,
      uuid: ov.uuid,
      itemType: "feat",
      declaredAbilityType: declared,
      rules: ov.rules,
      classes: [],
    });
  }

  // 6. compiled_spell_effect_links.json (2,594 SpellEffectLinks)
  for (const sp of index.getAllCompiledSpellEffectLinks() as readonly CompiledSpellEffectLinkEntry[]) {
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.spellEffectLinks,
      entryId: sp.spellId,
      name: sp.name,
      uuid: sp.uuid,
      itemType: "spell",
      declaredAbilityType: "spell",
      rules: [sp.effectLink],
      classes: [],
    });
  }

  // 7. compiled_trait_rules.json (traits + racialTraits)
  for (const tr of index.getAllCompiledTraits() as readonly CompiledTraitRuleEntry[]) {
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.traitRules,
      entryId: tr.traitId,
      name: tr.name,
      ...(tr.uuid ? { uuid: tr.uuid } : {}),
      itemType: "feat",
      declaredAbilityType: undefined,
      rules: tr.rules,
      classes: [],
    });
  }
  for (const rt of index.getAllCompiledRacialTraits() as readonly CompiledRacialTraitRuleEntry[]) {
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.traitRules,
      entryId: rt.traitId,
      name: rt.name,
      ...(rt.uuid ? { uuid: rt.uuid } : {}),
      itemType: "feat",
      declaredAbilityType: undefined,
      rules: rt.rules,
      classes: [],
    });
  }

  // 8. curated_consumables.json (59)
  for (const cons of index.getAllCuratedConsumables() as readonly CuratedConsumableEntry[]) {
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.curatedConsumables,
      entryId: cons.id,
      name: cons.name,
      uuid: cons.uuid,
      itemType: "consumable",
      declaredAbilityType: undefined,
      rules: cons.rules,
      classes: [],
    });
  }

  // 9. curated_spell_buffs.json (78)
  for (const sb of index.getAllCuratedSpellBuffs() as readonly CuratedSpellBuffEntry[]) {
    registerEntry({
      pack: COMPILED_PACK_FILENAMES.curatedSpellBuffs,
      entryId: sb.id,
      name: sb.name,
      uuid: sb.uuid,
      itemType: sb.sourcePack === "spells" ? "spell" : "buff",
      declaredAbilityType: "spell",
      rules: sb.rules,
      classes: [],
      isCuratedSpellBuff: true,
    });
  }

  // 10. eitr_2021_overrides.json (universalCombatOptions + weaponGroupUpgrades)
  const eitr = index.getEitrOverrides();
  if (eitr) {
    for (const opt of eitr.universalCombatOptions) {
      registerEntry({
        pack: COMPILED_PACK_FILENAMES.eitrOverrides,
        entryId: opt.optionId,
        name: opt.name,
        itemType: "feat",
        declaredAbilityType: undefined,
        rules: opt.rules,
        classes: [],
        forceRulesetVariant: "eitr_2021",
      });
    }
    for (const wg of eitr.weaponGroupUpgrades) {
      registerEntry({
        pack: COMPILED_PACK_FILENAMES.eitrOverrides,
        entryId: wg.featId,
        name: wg.name,
        itemType: "feat",
        declaredAbilityType: undefined,
        rules: [wg.choiceSetRule],
        classes: [],
        forceRulesetVariant: "eitr_2021",
      });
    }
  }

  // 11. compiled_mythic_tech.json (6 Mythic Paths + 274 Technology items)
  let mythicTechMeta = 0;
  for (const mp of index.getAllCompiledMythicPaths() as readonly CompiledMythicPathEntry[]) {
    if (mp.rules && mp.rules.length > 0) {
      registerEntry({
        pack: COMPILED_PACK_FILENAMES.mythicTech,
        entryId: mp.id,
        name: mp.name,
        uuid: mp.uuid,
        itemType: "class",
        declaredAbilityType: undefined,
        rules: mp.rules,
        classes: mp.tag ? [mp.tag] : [],
      });
    } else {
      mythicTechMeta += 1;
    }
  }
  for (const ti of index.getAllCompiledTechItems() as readonly CompiledTechItemEntry[]) {
    if (ti.rules && ti.rules.length > 0) {
      registerEntry({
        pack: COMPILED_PACK_FILENAMES.mythicTech,
        entryId: ti.id,
        name: ti.name,
        uuid: ti.uuid,
        itemType: ti.type,
        declaredAbilityType: undefined,
        rules: ti.rules,
        classes: [],
      });
    } else {
      mythicTechMeta += 1;
    }
  }
  packSummaryMap.get(COMPILED_PACK_FILENAMES.mythicTech)!.meta = mythicTechMeta;

  // 12. compiled_companions_rhd_ue.json (10 Companion Features + 13 Racial HD + 269 UE RollTables)
  let compRhdUeMeta = index.getAllCompiledUltimateEquipmentTables().length;
  for (const cf of index.getAllCompiledCompanionFeatures() as readonly CompiledCompanionFeatureEntry[]) {
    if (cf.rules && cf.rules.length > 0) {
      const norm = cf.abilityType ? normalizeAbilityType(cf.abilityType) : "none";
      const declared: AuditMountEntry["declaredAbilityType"] =
        norm === "ex" || norm === "su" || norm === "sp" || norm === "spell" ? norm : cf.abilityType === null ? null : undefined;
      registerEntry({
        pack: COMPILED_PACK_FILENAMES.companionsRhdUe,
        entryId: cf.id,
        name: cf.name,
        uuid: cf.uuid,
        itemType: cf.type,
        declaredAbilityType: declared,
        rules: cf.rules,
        classes: [],
      });
    } else {
      compRhdUeMeta += 1;
    }
  }
  for (const rhd of index.getAllCompiledRacialHd() as readonly CompiledRacialHdEntry[]) {
    if (rhd.rules && rhd.rules.length > 0) {
      registerEntry({
        pack: COMPILED_PACK_FILENAMES.companionsRhdUe,
        entryId: rhd.id,
        name: rhd.name,
        uuid: rhd.uuid,
        itemType: "class",
        declaredAbilityType: undefined,
        rules: rhd.rules,
        classes: rhd.tag ? [rhd.tag] : [],
      });
    } else {
      compRhdUeMeta += 1;
    }
  }
  packSummaryMap.get(COMPILED_PACK_FILENAMES.companionsRhdUe)!.meta = compRhdUeMeta;

  // 13-15. Metadata-only packs
  packSummaryMap.get(COMPILED_PACK_FILENAMES.featsPrereqs)!.meta = index.getAllCompiledFeatPrereqs().length;
  packSummaryMap.get(COMPILED_PACK_FILENAMES.racesCatalog)!.meta = index.getAllCompiledRaces().length;
  packSummaryMap.get(COMPILED_PACK_FILENAMES.manifest)!.meta = 1;

  // Sweep counters & findings
  const pipeline = createActorPreparationPipeline();
  let totalPipelineRuns = 0;

  const law1CriticalFindings: AuditFinding[] = [];
  const law1AtRefFindings: AuditFinding[] = [];
  let formulaStringsChecked = 0;
  let runtimeErrors = 0;
  let nonFiniteValues = 0;
  let formulaSyntaxErrors = 0;
  let unsupportedFunctionErrors = 0;
  let unresolvedAtRefCount = 0;
  let nonNumericAtRefCount = 0;
  const unresolvedAtRefUniqueSet = new Set<string>();

  const fmSelectorBuckets = new Map<string, SelectorAuditBucket>();
  const selectorInstanceClassCounts: Record<string, number> = {
    PIPELINE_STAGE4_CONSUMED: 0,
    DOWNSTREAM_RESOLVER_CONSUMED: 0,
    UNREGISTERED_OR_DEAD_SELECTOR: 0,
  };
  let flatModifierSelectorInstances = 0;
  let otherRuleSelectorsChecked = 0;
  let otherDeadSelectors = 0;
  const entryActivationCounts: Record<string, number> = {
    PRODUCED_MECHANICAL_DELTA: 0,
    METADATA_ROLL_OPTION_ONLY: 0,
    SILENT_NOOP_WHEN_ACTIVE: 0,
    EXPECTED_CONTEXTUAL_GATED: 0,
    NON_PIPELINE_METADATA_RULE: 0,
  };
  const deadSelectorFindings: AuditFinding[] = [];
  const silentNoOpFindings: AuditFinding[] = [];

  let revChecked = 0;
  let revPassed = 0;
  let revFailed = 0;
  let stage5Checked = 0;
  let stage5Passed = 0;
  let stage5Failed = 0;
  let baseContextUnmutated = true;
  const law3Findings: AuditFinding[] = [];

  let amfEntriesWithDeclared = 0;
  const mountedAbilityTypeCounts: Record<string, number> = {};
  let suSpSpellEntriesChecked = 0;
  let suSpSpellRulesSuppressed = 0;
  let suSpSpellLeaks = 0;
  let exEntriesChecked = 0;
  let exRulesOverSuppressed = 0;
  let nullEntriesChecked = 0;
  let nullEntriesWithRulesSuppressed = 0;
  let exemptOrStructuralPreserved = 0;
  const law4Findings: AuditFinding[] = [];

  // Shared immutable-check baseRollContext for Law 3
  const sharedBaseRollContext: RollContext = {
    options: new Set<string>(["audit:baseline"]),
    values: new Map<string, number | string>([["audit:version", 1]]),
  };
  const sharedBaseOptionsBefore = JSON.stringify([...sharedBaseRollContext.options].sort());
  const sharedBaseValuesBefore = JSON.stringify([...sharedBaseRollContext.values.entries()].sort());

  let nestedRulesAudited = 0;

  // Main per-entry metamorphic sweep
  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx]!;
    const variant: RulesetVariant = entry.forceRulesetVariant ?? "paizo_1pp";
    const allRulesFlat = collectAllRulesFlat(entry.rules);
    const mountRules = buildMountRules(entry.rules);
    nestedRulesAudited += Math.max(0, allRulesFlat.length - entry.rules.length);
    const meta = extractRuleChoicesAndToggles(allRulesFlat);
    const extraClasses: Record<string, number> = {};
    for (const cls of entry.classes) {
      const normalized = cls.trim().toLowerCase().replace(/\s+/g, "_");
      if (normalized) {
        extraClasses[normalized] = 12;
        if (normalized === "iron_knight") extraClasses["hellknight"] = 12;
      }
    }
    for (const cls of meta.classRefs) extraClasses[cls] = 12;
    const baseClassFeatures = meta.replacedFeatures;

    const itemInput: ActorItemInput = {
      id: `audit-item:${entry.pack}:${entry.entryId}`,
      name: entry.name,
      ...(entry.uuid ? { uuid: entry.uuid } : {}),
      ...(entry.itemType ? { type: entry.itemType } : {}),
      ...(entry.declaredAbilityType !== undefined && entry.declaredAbilityType !== null
        ? { abilityType: entry.declaredAbilityType }
        : {}),
      enabled: true,
      rules: mountRules,
      choices: meta.choices,
    };

    // --- LAW 1: Formula static check + numeric sweep across abilities 8..28 & levels 1,6,12,20 ---
    const formulas = collectRuleFormulas(entry.rules);
    for (const f of formulas) {
      formulaStringsChecked += 1;
      const check = inspectFormulaString(f.value);
      if (check.syntaxError) {
        formulaSyntaxErrors += 1;
        pushTop(law1CriticalFindings, {
          law: 1,
          category: "FORMULA_SYNTAX_ERROR",
          pack: entry.pack,
          entryId: entry.entryId,
          name: entry.name,
          ruleKey: f.ruleKey,
          selector: f.selector,
          detail: `${f.field}: ${check.syntaxError}`,
        });
      }
      if (check.unsupportedFunctions.length > 0) {
        unsupportedFunctionErrors += check.unsupportedFunctions.length;
        pushTop(law1CriticalFindings, {
          law: 1,
          category: "UNSUPPORTED_FORMULA_FUNCTION",
          pack: entry.pack,
          entryId: entry.entryId,
          name: entry.name,
          ruleKey: f.ruleKey,
          selector: f.selector,
          detail: `${f.field} "${f.value}" calls unsupported function(s): ${check.unsupportedFunctions.join(", ")}`,
        });
      }
      if (check.unresolvedAtRefs.length > 0) {
        unresolvedAtRefCount += check.unresolvedAtRefs.length;
        for (const r of check.unresolvedAtRefs) unresolvedAtRefUniqueSet.add(r);
        pushTop(law1AtRefFindings, {
          law: 1,
          category: "UNRESOLVED_AT_REF",
          pack: entry.pack,
          entryId: entry.entryId,
          name: entry.name,
          ruleKey: f.ruleKey,
          selector: f.selector,
          detail: `${f.field} "${f.value}" references path(s) absent from pipeline rollData: ${check.unresolvedAtRefs.join(", ")}`,
        });
      }
      if (check.nonNumericAtRefs.length > 0) {
        nonNumericAtRefCount += check.nonNumericAtRefs.length;
        pushTop(law1CriticalFindings, {
          law: 1,
          category: "NON_NUMERIC_AT_REF",
          pack: entry.pack,
          entryId: entry.entryId,
          name: entry.name,
          ruleKey: f.ruleKey,
          selector: f.selector,
          detail: `${f.field} "${f.value}" references non-numeric rollData path(s): ${check.nonNumericAtRefs.join(", ")}`,
        });
      }

      // Evaluate formula numerically across L1/L6/L12/L20 and ability scores 8..28
      if (!check.syntaxError && check.unsupportedFunctions.length === 0) {
        for (const lvl of LEVELS_TO_TEST) {
          const clsObj: Record<string, { level: number }> = { fighter: { level: lvl } };
          for (const cls of check.referencedClasses) clsObj[cls] = { level: lvl };
          for (const score of ABILITY_SCORES_TO_TEST) {
            const mod = Math.floor((score - 10) / 2);
            const rd = {
              abilities: {
                str: { total: score, mod },
                dex: { total: score, mod },
                con: { total: score, mod },
                int: { total: score, mod },
                wis: { total: score, mod },
                cha: { total: score, mod },
              },
              attributes: { bab: { total: lvl } },
              details: { level: { value: lvl } },
              classes: clsObj,
              level: lvl,
              bab: lvl,
              size: "med",
            };
            try {
              const v = evaluateNumericValue(f.value, rd);
              if (!Number.isFinite(v)) {
                nonFiniteValues += 1;
                pushTop(law1CriticalFindings, {
                  law: 1,
                  category: "FORMULA_NON_FINITE",
                  pack: entry.pack,
                  entryId: entry.entryId,
                  name: entry.name,
                  ruleKey: f.ruleKey,
                  selector: f.selector,
                  detail: `${f.field} "${f.value}" evaluated to ${String(v)} at L${lvl}, score=${score}`,
                });
              }
            } catch (err) {
              runtimeErrors += 1;
              pushTop(law1CriticalFindings, {
                law: 1,
                category: "FORMULA_EVAL_THROW",
                pack: entry.pack,
                entryId: entry.entryId,
                name: entry.name,
                ruleKey: f.ruleKey,
                selector: f.selector,
                detail: `${f.field} "${f.value}" threw: ${err instanceof Error ? err.message : String(err)}`,
              });
            }
          }
        }
      }
    }

    // --- LAW 2: Inspect selectors across ALL flattened rules (incl. nested SpellEffectLink, Aura, ArchetypeReplace) ---
    for (const r of allRulesFlat) {
      if (r.key === "FlatModifier") {
        const fm = r as FlatModifierRule;
        const sels = Array.isArray(fm.selector) ? fm.selector : [fm.selector];
        for (const sel of sels) {
          flatModifierSelectorInstances += 1;
          const info = classifyFlatModifierSelector(sel);
          selectorInstanceClassCounts[info.classification] =
            (selectorInstanceClassCounts[info.classification] ?? 0) + 1;
          const existing = fmSelectorBuckets.get(sel);
          if (existing) {
            fmSelectorBuckets.set(sel, { ...existing, count: existing.count + 1 });
          } else {
            fmSelectorBuckets.set(sel, {
              selector: sel,
              count: 1,
              classification: info.classification,
              samplePack: entry.pack,
              sampleEntryId: entry.entryId,
              sampleName: entry.name,
              note: info.note,
            });
          }
        }
      } else if (r.key === "DamageDice") {
        const sels = Array.isArray(r.selector) ? r.selector : [r.selector];
        for (const sel of sels) {
          otherRuleSelectorsChecked += 1;
          if (!VALID_DAMAGE_DICE_SELECTORS.has(sel)) {
            otherDeadSelectors += 1;
            pushTop(deadSelectorFindings, {
              law: 2,
              category: "UNREGISTERED_DAMAGE_DICE_SELECTOR",
              pack: entry.pack,
              entryId: entry.entryId,
              name: entry.name,
              ruleKey: r.key,
              selector: sel,
              detail: `DamageDice selector "${sel}" is not in recognized weapon/blast/healing selectors.`,
            });
          }
        }
      } else if (r.key === "CriticalSpec") {
        const sels = Array.isArray(r.selector) ? r.selector : [r.selector];
        for (const sel of sels) {
          otherRuleSelectorsChecked += 1;
          if (!VALID_CRITICAL_SPEC_SELECTORS.has(sel)) {
            otherDeadSelectors += 1;
            pushTop(deadSelectorFindings, {
              law: 2,
              category: "UNREGISTERED_CRITICAL_SPEC_SELECTOR",
              pack: entry.pack,
              entryId: entry.entryId,
              name: entry.name,
              ruleKey: r.key,
              selector: sel,
              detail: `CriticalSpec selector "${sel}" is not in recognized attack selectors.`,
            });
          }
        }
      } else if (r.key === "StatReplacement") {
        otherRuleSelectorsChecked += 1;
        const ok = VALID_STAT_REPLACEMENT_TARGETS.has(r.target) || CANONICAL_SKILL_SELECTOR_SET.has(r.target);
        if (!ok) {
          otherDeadSelectors += 1;
          pushTop(deadSelectorFindings, {
            law: 2,
            category: "UNREGISTERED_STAT_REPLACEMENT_TARGET",
            pack: entry.pack,
            entryId: entry.entryId,
            name: entry.name,
            ruleKey: r.key,
            selector: r.target,
            detail: `StatReplacement target "${r.target}" is not a canonical Stage 4 target or canonical skill.`,
          });
        }
      }
    }

    // --- LAW 1 + 2 + 3: Run ActorPreparationPipeline (baseline -> mount -> unmount) ---
    try {
      // L12 baseline (with entry's toggles/choices/classes passed so diff isolates mounted entry cleanly)
      const baselineInput = buildBaseActorInput({
        level: 12,
        profile: "melee",
        rulesetVariant: variant,
        extraClasses,
        storedChoices: meta.choices,
        rollOptionToggles: meta.togglesOn,
        baseClassFeatures,
        baseRollContext: sharedBaseRollContext,
      });
      const mountedInput = buildBaseActorInput({
        level: 12,
        profile: "melee",
        rulesetVariant: variant,
        extraClasses,
        extraItems: [itemInput],
        storedChoices: meta.choices,
        rollOptionToggles: meta.togglesOn,
        baseClassFeatures,
        baseRollContext: sharedBaseRollContext,
      });

      const basePrepared = pipeline.prepare(baselineInput);
      const mountedPrepared = pipeline.prepare(mountedInput);
      const unmountedPrepared = pipeline.prepare(baselineInput);
      totalPipelineRuns += 3;

      const baseSnap = buildCanonicalSnapshot(basePrepared);
      const mountedSnap = buildCanonicalSnapshot(mountedPrepared);
      const unmountedSnap = buildCanonicalSnapshot(unmountedPrepared);

      // Non-finite check on mounted L12 output
      const badNums: string[] = [];
      collectNonFiniteNumbers(mountedPrepared.stage4.derived, "derived", badNums);
      collectNonFiniteNumbers(mountedPrepared.stage2.abilityTotals, "abilityTotals", badNums);
      collectNonFiniteNumbers(mountedPrepared.stage2.abilityMods, "abilityMods", badNums);
      if (badNums.length > 0) {
        nonFiniteValues += badNums.length;
        pushTop(law1CriticalFindings, {
          law: 1,
          category: "PIPELINE_NON_FINITE",
          pack: entry.pack,
          entryId: entry.entryId,
          name: entry.name,
          ruleKey: entry.rules[0]?.key ?? "unknown",
          selector: null,
          detail: `Non-finite pipeline output at L12: ${badNums.join(", ")}`,
        });
      }

      // Law 3: Exact round-trip reversibility
      revChecked += 1;
      if (baseSnap === unmountedSnap) {
        revPassed += 1;
      } else {
        revFailed += 1;
        pushTop(law3Findings, {
          law: 3,
          category: "REVERSIBILITY_MISMATCH",
          pack: entry.pack,
          entryId: entry.entryId,
          name: entry.name,
          ruleKey: entry.rules[0]?.key ?? "unknown",
          selector: null,
          detail: "Snapshot after unmount diverged from baseline snapshot.",
        });
      }

      // Law 3B: Stage 5 non-mutation check
      stage5Checked += 1;
      pipeline.evaluateRollContext(mountedPrepared, "melee-attack", {
        options: ["target:evil", "attack:melee"],
        event: "on-hit",
        weapon: { isMelee: true, handedness: "1h", damageTypes: ["slashing"] },
        resourcePools: { panache: 5, "arcane-pool": 5, "ki-pool": 5 },
      });
      const mountedSnapAfterStage5 = buildCanonicalSnapshot(mountedPrepared);
      if (mountedSnap === mountedSnapAfterStage5) {
        stage5Passed += 1;
      } else {
        stage5Failed += 1;
        pushTop(law3Findings, {
          law: 3,
          category: "STAGE5_MUTATION",
          pack: entry.pack,
          entryId: entry.entryId,
          name: entry.name,
          ruleKey: entry.rules[0]?.key ?? "unknown",
          selector: null,
          detail: "Stage 5 evaluateRollContext mutated Stage 1-4 prepared state.",
        });
      }

      // Law 1 matrix: L1, L6, L20 + ranged/caster spot checks on all rule-bearing entries (incl. spells with inlineEffect.rules)
      const onlySpellEffectLinks = mountRules.length > 0 && mountRules.every((r) => r.key === "SpellEffectLink");
      if (!onlySpellEffectLinks) {
        for (const lvl of [1, 6, 20] as const) {
          const prof: "melee" | "ranged" | "caster" = lvl === 6 ? "ranged" : lvl === 20 ? "caster" : "melee";
          const m = pipeline.prepare(
            buildBaseActorInput({
              level: lvl,
              profile: prof,
              rulesetVariant: variant,
              extraClasses: Object.keys(extraClasses).length > 0
                ? Object.fromEntries(Object.keys(extraClasses).map((k) => [k, lvl]))
                : undefined,
              extraItems: [itemInput],
              storedChoices: meta.choices,
              rollOptionToggles: meta.togglesOn,
              baseClassFeatures,
            }),
          );
          totalPipelineRuns += 1;
          const mBad: string[] = [];
          collectNonFiniteNumbers(m.stage4.derived, "derived", mBad);
          if (mBad.length > 0) {
            nonFiniteValues += mBad.length;
            pushTop(law1CriticalFindings, {
              law: 1,
              category: "PIPELINE_NON_FINITE",
              pack: entry.pack,
              entryId: entry.entryId,
              name: entry.name,
              ruleKey: entry.rules[0]?.key ?? "unknown",
              selector: null,
              detail: `Non-finite output at L${lvl} (${prof}): ${mBad.join(", ")}`,
            });
          }
        }
      }

      // Law 2: Silent No-Op vs Expected Contextual Gated vs Active Effect
      // Separate genuine mechanical deltas from metadata-only RollOption stubs (#56.W14.5)
      if (onlySpellEffectLinks) {
        // SpellEffectLinks are Stage-5 roll-time descriptors
        entryActivationCounts.NON_PIPELINE_METADATA_RULE! += 1;
      } else if (baseSnap !== mountedSnap) {
        const baseMech = buildMechanicalSnapshot(basePrepared);
        const mountedMech = buildMechanicalSnapshot(mountedPrepared);
        if (baseMech !== mountedMech) {
          entryActivationCounts.PRODUCED_MECHANICAL_DELTA! += 1;
        } else {
          entryActivationCounts.METADATA_ROLL_OPTION_ONLY! += 1;
        }
      } else {
        // Also check RollOption OFF vs ON just in case toggling on was empty
        const offMounted = pipeline.prepare(
          buildBaseActorInput({
            level: 12,
            profile: "melee",
            rulesetVariant: variant,
            extraClasses,
            extraItems: [itemInput],
            storedChoices: meta.choices,
            rollOptionToggles: meta.togglesOff,
            baseClassFeatures,
          }),
        );
        totalPipelineRuns += 1;
        const offBase = pipeline.prepare(
          buildBaseActorInput({
            level: 12,
            profile: "melee",
            rulesetVariant: variant,
            extraClasses,
            storedChoices: meta.choices,
            rollOptionToggles: meta.togglesOff,
            baseClassFeatures,
          }),
        );
        totalPipelineRuns += 1;
        const stage5On = pipeline.evaluateRollContext(mountedPrepared, "melee-attack", {
          event: "on-hit",
          weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing", "slashing"] },
          resourcePools: { panache: 5, "arcane-pool": 5, "ki-pool": 5, grit: 5, resolve: 5 },
        });
        const hasStage5Active =
          stage5On.actionTriggers.length > 0
          || stage5On.spellEffectLinks.length > 0
          || stage5On.damageDice.extraDice.length > 0;
        const hasOnlyActionTriggers = allRulesFlat.length > 0 && allRulesFlat.every((r) => r.key === "ActionTrigger");
        const hasOnlyNonTriggerContextual =
          mountRules.length > 0
          && mountRules.every((r) => predicateMentionsExternalOrContextual(r.predicate));
        const hasDeferredRule = allRulesFlat.some(
          (r) => r.key === "FlatModifier" && (r.deferred === true || predicateUsesRollTimeNamespace(r.predicate)),
        );
        const hasOwnRollOption = allRulesFlat.some((r) => r.key === "RollOption");
        const allRulesIgnored = mountRules.every((r) => r.ignored === true);
        const allRulesOtherVariant = mountRules.every(
          (r) => r.rulesetScope !== undefined && r.rulesetScope !== "always" && r.rulesetScope !== variant,
        );

        if (buildMechanicalSnapshot(offMounted) !== buildMechanicalSnapshot(offBase) || hasStage5Active) {
          entryActivationCounts.PRODUCED_MECHANICAL_DELTA! += 1;
        } else if (buildCanonicalSnapshot(offMounted) !== buildCanonicalSnapshot(offBase)) {
          entryActivationCounts.METADATA_ROLL_OPTION_ONLY! += 1;
        } else if (
          hasOnlyActionTriggers
          || hasOnlyNonTriggerContextual
          || hasDeferredRule
          || allRulesIgnored
          || allRulesOtherVariant
          || (entry.isArchetypeReplace && baseClassFeatures.length === 0)
        ) {
          entryActivationCounts.EXPECTED_CONTEXTUAL_GATED! += 1;
        } else {
          // If an entry has zero external predicates, yet still produced zero delta at L12 with its own RollOptions ON
          entryActivationCounts.SILENT_NOOP_WHEN_ACTIVE! += 1;
          pushTop(silentNoOpFindings, {
            law: 2,
            category: "SILENT_NOOP_WHEN_ACTIVE",
            pack: entry.pack,
            entryId: entry.entryId,
            name: entry.name,
            ruleKey: mountRules.map((r) => r.key).join(","),
            selector: mountRules[0] && "selector" in mountRules[0]
              ? (Array.isArray(mountRules[0].selector) ? mountRules[0].selector.join(",") : String(mountRules[0].selector))
              : null,
            detail: hasOwnRollOption
              ? "Mounted with declared RollOptions ON and zero external predicates, yet Stage 1-5 produced zero delta."
              : "Mounted unconditionally at L12 with ChoiceSets populated and zero predicates, yet Stage 1-5 produced zero delta.",
          });
        }
      }

      // --- LAW 4: AMF & Ability-Type Law ---
      if (entry.declaredAbilityType !== undefined && !onlySpellEffectLinks) {
        amfEntriesWithDeclared += 1;
        const typeKey = entry.declaredAbilityType === null ? "null" : entry.declaredAbilityType;
        mountedAbilityTypeCounts[typeKey] = (mountedAbilityTypeCounts[typeKey] ?? 0) + 1;

        const amfPrepared = pipeline.prepare(
          buildBaseActorInput({
            level: 12,
            profile: "melee",
            rulesetVariant: variant,
            extraClasses,
            extraItems: [itemInput],
            storedChoices: meta.choices,
            rollOptionToggles: meta.togglesOn,
            baseClassFeatures,
            inAntimagicField: true,
          }),
        );
        totalPipelineRuns += 1;

        const suppressed = amfPrepared.stage1.suppressedAntimagicDiagnostics;
        const surviving = amfPrepared.stage1.activeRules;
        const itemSurvivingCount = surviving.length;
        // Count surviving rules contributed by THIS item (baselineInput has 0 rules)
        const expectedSuppressed = mountRules.filter(
          (r) => !r.ignored && !ruleExplicitlyOverridesToAmfSurviving(r),
        );
        const expectedPreservedInSuSp = mountRules.filter(
          (r) => !r.ignored && ruleExplicitlyOverridesToAmfSurviving(r),
        );

        if (
          entry.declaredAbilityType === "su"
          || entry.declaredAbilityType === "sp"
          || entry.declaredAbilityType === "spell"
        ) {
          suSpSpellEntriesChecked += 1;
          suSpSpellRulesSuppressed += suppressed.length;
          exemptOrStructuralPreserved += expectedPreservedInSuSp.length;
          const leakedCount = Math.max(0, itemSurvivingCount - expectedPreservedInSuSp.length);
          if (leakedCount > 0 || suppressed.length < expectedSuppressed.length) {
            suSpSpellLeaks += 1;
            pushTop(law4Findings, {
              law: 4,
              category: "AMF_LEAK_SU_SP_SPELL",
              pack: entry.pack,
              entryId: entry.entryId,
              name: entry.name,
              ruleKey: mountRules.map((r) => r.key).join(","),
              selector: null,
              detail: `abilityType=${entry.declaredAbilityType}: expected ${expectedSuppressed.length} suppressed, got ${suppressed.length} suppressed and ${itemSurvivingCount} surviving (${expectedPreservedInSuSp.length} exempt/structural).`,
            });
          }
        } else if (entry.declaredAbilityType === "ex") {
          exEntriesChecked += 1;
          const expectedSubSuppressed = mountRules.filter(
            (r) => !r.ignored && ruleExplicitlyOverridesToAmfSuppressed(r),
          );
          if (suppressed.length > expectedSubSuppressed.length) {
            exRulesOverSuppressed += suppressed.length - expectedSubSuppressed.length;
            pushTop(law4Findings, {
              law: 4,
              category: "AMF_OVER_SUPPRESSED_EX",
              pack: entry.pack,
              entryId: entry.entryId,
              name: entry.name,
              ruleKey: mountRules.map((r) => r.key).join(","),
              selector: null,
              detail: `abilityType=ex: ${suppressed.length} rule(s) suppressed in AMF (expected <= ${expectedSubSuppressed.length}): ${suppressed.map((d) => d.reason).join(", ")}`,
            });
          }
        } else {
          // abilityType === null
          nullEntriesChecked += 1;
          if (suppressed.length > 0) {
            const expectedSubSuppressed = mountRules.filter(
              (r) => !r.ignored && ruleExplicitlyOverridesToAmfSuppressed(r),
            );
            if (suppressed.length > expectedSubSuppressed.length) {
              nullEntriesWithRulesSuppressed += 1;
              pushTop(law4Findings, {
                law: 4,
                category: "AMF_SUPPRESSED_NULL_ABILITY_TYPE",
                pack: entry.pack,
                entryId: entry.entryId,
                name: entry.name,
                ruleKey: mountRules.map((r) => r.key).join(","),
                selector: null,
                detail: `abilityType=null: ${suppressed.length} rule(s) suppressed in AMF without explicit su/sp/spell override: ${suppressed.map((d) => `${d.itemName ?? "?"}:${d.reason}`).join(", ")}`,
              });
            }
          }
        }
      }
    } catch (err) {
      runtimeErrors += 1;
      pushTop(law1CriticalFindings, {
        law: 1,
        category: "PIPELINE_EXCEPTION",
        pack: entry.pack,
        entryId: entry.entryId,
        name: entry.name,
        ruleKey: entry.rules[0]?.key ?? "unknown",
        selector: null,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Verify shared baseRollContext was never mutated across the entire corpus sweep
  if (
    JSON.stringify([...sharedBaseRollContext.options].sort()) !== sharedBaseOptionsBefore
    || JSON.stringify([...sharedBaseRollContext.values.entries()].sort()) !== sharedBaseValuesBefore
  ) {
    baseContextUnmutated = false;
    revFailed += 1;
    pushTop(law3Findings, {
      law: 3,
      category: "BASE_ROLL_CONTEXT_MUTATED",
      pack: "ALL",
      entryId: "sharedBaseRollContext",
      name: "sharedBaseRollContext",
      ruleKey: "N/A",
      selector: null,
      detail: "ActorPreparationPipeline mutated the caller's baseRollContext options or values.",
    });
  }

  // Build sorted selector buckets & top-25 dead selectors
  const allSelectorBuckets = [...fmSelectorBuckets.values()].sort(
    (a, b) => b.count - a.count || a.selector.localeCompare(b.selector),
  );
  const selectorClassCounts: Record<string, number> = {
    PIPELINE_STAGE4_CONSUMED: 0,
    DOWNSTREAM_RESOLVER_CONSUMED: 0,
    UNREGISTERED_OR_DEAD_SELECTOR: 0,
  };
  for (const b of allSelectorBuckets) {
    selectorClassCounts[b.classification] = (selectorClassCounts[b.classification] ?? 0) + 1;
  }
  const deadBuckets = allSelectorBuckets.filter((b) => b.classification === "UNREGISTERED_OR_DEAD_SELECTOR");
  for (const b of deadBuckets) {
    pushTop(deadSelectorFindings, {
      law: 2,
      category: "UNREGISTERED_OR_DEAD_SELECTOR",
      pack: b.samplePack,
      entryId: b.sampleEntryId,
      name: b.sampleName,
      ruleKey: "FlatModifier",
      selector: b.selector,
      detail: `${b.count} instance(s). ${b.note}`,
    });
  }

  const packSummaries: PackSummary[] = packFilenames.map((f) => {
    const s = packSummaryMap.get(f)!;
    return {
      filename: f,
      mountedEntries: s.mounted,
      totalRules: s.rules,
      metadataRecords: s.meta,
    };
  });

  const loadedRuleElements = Object.values(ruleKeyCounts).reduce((a, b) => a + b, 0);
  const metadataOnlyRecords = packSummaries.reduce((a, b) => a + b.metadataRecords, 0);
  const sortedRuleKeyCounts = Object.fromEntries(
    Object.entries(ruleKeyCounts).sort((a, b) => a[0].localeCompare(b[0])),
  );
  const sortedMonsterAbilityTypes = Object.fromEntries(
    Object.entries(monsterAbilityTypes).sort((a, b) => a[0].localeCompare(b[0])),
  );
  const sortedMountedAbilityTypes = Object.fromEntries(
    Object.entries(mountedAbilityTypeCounts).sort((a, b) => a[0].localeCompare(b[0])),
  );

  const report: CorpusMetamorphicAuditReport = {
    schemaVersion: "1.0.0",
    original_book_verified: false,
    durationMs: Math.round(performance.now() - startTime),
    packsDir,
    totalPacksLoaded: packFilenames.length,
    packsLoaded: packFilenames,
    packSummaries,
    counts: {
      manifestTotalValidatedRuleElements: manifest?.counts?.totalValidatedRuleElements ?? 0,
      manifestInvalidRuleElements: manifest?.counts?.invalidRuleElements ?? 0,
      manifestDanglingLegacyPf1Uuids: manifest?.counts?.danglingLegacyPf1Uuids ?? 0,
      loadedRuleElements,
      nestedRulesAudited,
      mountedEntries: entries.length,
      metadataOnlyRecords,
      ruleKeyCounts: sortedRuleKeyCounts,
      totalPipelineRuns,
    },
    law1FormulaAndRuntime: {
      entriesChecked: entries.length,
      formulaStringsChecked,
      abilityScoresTested: ABILITY_SCORES_TO_TEST,
      levelsTested: LEVELS_TO_TEST,
      runtimeErrors,
      nonFiniteValues,
      formulaSyntaxErrors,
      unsupportedFunctionErrors,
      unresolvedAtRefCount,
      unresolvedAtRefUnique: [...unresolvedAtRefUniqueSet].sort(),
      nonNumericAtRefCount,
      findings: [...law1CriticalFindings, ...law1AtRefFindings].slice(0, TOP_FINDINGS_LIMIT),
    },
    law2SelectorsAndNoOps: {
      flatModifierSelectorInstances,
      uniqueFlatModifierSelectors: allSelectorBuckets.length,
      selectorClassificationCounts: selectorClassCounts,
      selectorInstanceClassificationCounts: selectorInstanceClassCounts,
      otherRuleSelectorsChecked,
      otherDeadSelectors,
      entryActivationCounts,
      deadSelectorsTop25: deadSelectorFindings.slice(0, TOP_FINDINGS_LIMIT),
      silentNoOpsTop25: silentNoOpFindings.slice(0, TOP_FINDINGS_LIMIT),
      allDeadSelectorBuckets: deadBuckets,
    },
    law3Reversibility: {
      entriesChecked: revChecked,
      entriesPassed: revPassed,
      entriesFailed: revFailed,
      stage5NonMutationChecked: stage5Checked,
      stage5NonMutationPassed: stage5Passed,
      stage5NonMutationFailed: stage5Failed,
      baseContextUnmutated,
      findings: law3Findings,
    },
    law4AmfAndAbilityType: {
      entriesWithDeclaredAbilityType: amfEntriesWithDeclared,
      monsterCatalogMetadataCount: monsterMetaList.length,
      monsterCatalogAbilityTypes: sortedMonsterAbilityTypes,
      mountedAbilityTypeCounts: sortedMountedAbilityTypes,
      suSpSpellEntriesChecked,
      suSpSpellRulesSuppressed,
      suSpSpellLeaks,
      exEntriesChecked,
      exRulesOverSuppressed,
      nullEntriesChecked,
      nullEntriesWithRulesSuppressed,
      exemptOrStructuralPreserved,
      findings: law4Findings,
    },
    law5ProvenanceAndUuids: {
      packsChecked: packFilenames.length,
      provenanceViolations: law5Stats.provViolations,
      legacyPf1UuidViolations: law5Stats.uuidViolations,
      findings: law5Stats.findings,
    },
  };

  if (options.writeReport !== false) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  }

  return report;
}

/* -------------------------------------------------------------------------- */
/*  Optional CLI Entry Point                                                  */
/* -------------------------------------------------------------------------- */

const isDirectExecution =
  typeof process !== "undefined"
  && Array.isArray(process.argv)
  && process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCorpusMetamorphicSweep()
    .then((report) => {
      console.log(
        `[corpus-sweep] Loaded ${report.totalPacksLoaded} packs, ` +
        `mounted ${report.counts.mountedEntries} entries (${report.counts.loadedRuleElements} rule elements), ` +
        `${report.counts.totalPipelineRuns} pipeline runs in ${report.durationMs} ms.`,
      );
      console.log(
        `[law1] errors=${report.law1FormulaAndRuntime.runtimeErrors} nonFinite=${report.law1FormulaAndRuntime.nonFiniteValues} ` +
        `syntax=${report.law1FormulaAndRuntime.formulaSyntaxErrors} unsupportedFn=${report.law1FormulaAndRuntime.unsupportedFunctionErrors} ` +
        `unresolvedAt=${report.law1FormulaAndRuntime.unresolvedAtRefCount} nonNumericAt=${report.law1FormulaAndRuntime.nonNumericAtRefCount}`,
      );
      console.log(
        `[law2] uniqueFmSelectors=${report.law2SelectorsAndNoOps.uniqueFlatModifierSelectors} ` +
        `deadBuckets=${report.law2SelectorsAndNoOps.allDeadSelectorBuckets.length} ` +
        `silentNoOps=${report.law2SelectorsAndNoOps.entryActivationCounts.SILENT_NOOP_WHEN_ACTIVE}`,
      );
      console.log(
        `[law3] reversibility=${report.law3Reversibility.entriesPassed}/${report.law3Reversibility.entriesChecked} ` +
        `stage5NonMutation=${report.law3Reversibility.stage5NonMutationPassed}/${report.law3Reversibility.stage5NonMutationChecked}`,
      );
      console.log(
        `[law4] suSpSpellLeaks=${report.law4AmfAndAbilityType.suSpSpellLeaks} ` +
        `exOverSuppressed=${report.law4AmfAndAbilityType.exRulesOverSuppressed} ` +
        `nullSuppressed=${report.law4AmfAndAbilityType.nullEntriesWithRulesSuppressed}`,
      );
      console.log(
        `[law5] provenanceViolations=${report.law5ProvenanceAndUuids.provenanceViolations} ` +
        `legacyPf1Uuids=${report.law5ProvenanceAndUuids.legacyPf1UuidViolations}`,
      );
    })
    .catch((err) => {
      console.error("[corpus-sweep] Failed:", err);
      process.exitCode = 1;
    });
}
