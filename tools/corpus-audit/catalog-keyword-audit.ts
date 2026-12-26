/**
 * Automated Keyword-to-Rule-Element Completeness Auditor for `packs/next-overrides/`.
 *
 * Scans all 6 compiled and curated rule catalogs for recurring PF1e mechanical shapes
 * (`aura`, `emanation`, `within X feet`, `allies within`, `enemies within`, `demoralize`,
 * `shaken`, `frightened`, `banner`, `inspire`, `raging song`, `zone`, `cloud`, `silence`,
 * `consecrate`, `desecrate`, etc.) and any emitted `Aura` Rule Element.
 *
 * Classifies every matched entry into:
 *   1. `"backed"` — backed by validated non-empty Rule Elements (`Aura`, `FlatModifier`,
 *      `ResistanceDR`, `ActionTrigger`, `RollOption`, `SpellEffectLink`) and/or a live
 *      canonical runtime handler in `foundry-aura-bridge.mjs` / `demoralize-and-area-effects.ts`.
 *   2. `"allowlisted-narrative"` — explicitly allowlisted detection-only / narrative-only aura
 *      or incidental non-mechanical name (e.g. `Aura of Good`, `Aura of Law`, `Aura (Divine Guardian)`).
 *   3. `"uncovered-gap"` — silent empty-payload `Aura` (`effects: []`), schema-invalid rule,
 *      or keyword-matched entry with zero rules and no runtime handler.
 *
 * Pure TypeScript / Node only — zero Foundry VTT globals.
 * Provenance: `original_book_verified: false`.
 */

import * as fs from "node:fs";
import * as path from "node:path";

import {
  PLACED_ZONE_PRESET_IDS,
  CANONICAL_AURA_TEMPLATES,
  createAntimagicField,
  createAntipaladinAuraOfCowardice,
  createAntipaladinAuraOfDespair,
  createAuraOfDoom,
  createAuraOfHeroism,
  createAuraOfMenace,
  createAuraOfProtection,
  createBardicDirgeOfDoom,
  createBardicInspireCourage,
  createBardicInspireGreatness,
  createBardicInspireHeroics,
  createBlessAura,
  createCavalierBanner,
  createDeflectionAura,
  createDestructiveAura,
  createDraconicMaliceAura,
  createFearAura,
  createFlagbearerAura,
  createFrightfulPresenceAura,
  createGreatDespairAura,
  createHolyOrUnholyAura,
  createMagicCircleAgainstChaos,
  createMagicCircleAgainstEvil,
  createMagicCircleAgainstGood,
  createMagicCircleAgainstLaw,
  createMentalStaticAura,
  createPaladinAuraOfCourage,
  createPaladinAuraOfFaith,
  createPaladinAuraOfJustice,
  createPaladinAuraOfResolve,
  createPaladinAuraOfRighteousness,
  createPlacedZoneAuraFromPreset,
  createPoisonSporeCloudAura,
  createPrayerAura,
  createProtectiveWardAura,
  createSacrilegiousAura,
  createSkaldInspiredRage,
  createStenchAura,
  type SpatialAuraSource,
} from "../../module/combat-next/aura-manager";
import {
  DEMORALIZE_ACTION_SPECS,
  type DemoralizeActionMode,
} from "../../module/combat-next/demoralize-and-area-effects";
import type { AuraRule, PF1RuleElementSource } from "../../module/engine/types";
import { validateRuleElement } from "../../module/rules/index";
import { CANONICAL_RUNTIME_AURA_HANDLERS } from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";

/* -------------------------------------------------------------------------- */
/*  Target Catalogs & Keyword Shapes                                          */
/* -------------------------------------------------------------------------- */

export const TARGET_CATALOG_FILES = Object.freeze([
  "compiled_class_abilities.json",
  "curated_class_abilities.json",
  "compiled_item_rules.json",
  "compiled_spell_effect_links.json",
  "curated_spell_buffs.json",
  "compiled_monster_catalog.json",
] as const);

export type TargetCatalogFilename = (typeof TARGET_CATALOG_FILES)[number];

export interface KeywordShapeRule {
  readonly id: string;
  readonly pattern: RegExp;
  readonly description: string;
}

export const KEYWORD_SHAPE_PATTERNS: readonly KeywordShapeRule[] = Object.freeze([
  { id: "aura", pattern: /\baura\b/i, description: "Explicit aura keyword" },
  { id: "emanation", pattern: /\bemanation\b/i, description: "Spatial emanation keyword" },
  {
    id: "within-feet",
    pattern: /\bwithin\s+\d+\s*(?:feet|ft\.?)\b|\b\d+-ft\.?\s*(?:aura|radius|spread|emanation)\b/i,
    description: "Explicit spatial radius clause",
  },
  { id: "allies-within", pattern: /\ballies\s+within\b/i, description: "Ally spatial aura clause" },
  { id: "enemies-within", pattern: /\benemies\s+within\b/i, description: "Enemy spatial aura clause" },
  {
    id: "demoralize",
    pattern: /\b(?:demoralize|dazzling\s+display|dreadful\s+carnage|gory\s+finish|violent\s+display|cornugon\s+smash|enforcer|menacing\s+swordplay|intimidating\s+glare|blistering\s+invective|soulless\s+gaze|shatter\s+defenses|frightening\s+appearance)\b/i,
    description: "Demoralize and Intimidate action shapes",
  },
  {
    id: "fear-condition",
    pattern: /\b(?:shaken|frightened|panicked|cowering|frightful\s+presence|fear\s+aura|dirge\s+of\s+doom|aura\s+of\s+doom|draconic\s+malice)\b/i,
    description: "Fear condition and fear-aura shapes",
  },
  { id: "banner", pattern: /\b(?:banner|flagbearer)\b/i, description: "Banner / Flagbearer morale aura shapes" },
  { id: "inspire", pattern: /\binspir(?:e|ing|ed)\b/i, description: "Bardic / Skald inspiration shapes" },
  { id: "raging-song", pattern: /\braging\s+song\b/i, description: "Skald Raging Song shape" },
  {
    id: "zone-area",
    pattern: /\b(?:zone|guarded\s+hearth|protective\s+ward|magic\s+circle|antimagic\s+field)\b/i,
    description: "Placed zone / ward / magic circle / AMF shapes",
  },
  { id: "cloud-fog", pattern: /\b(?:cloud|fog|mist|stench|spore\s+cloud)\b/i, description: "Cloud / fog / mist / stench hazard shapes" },
  { id: "silence", pattern: /\bsilence\b/i, description: "Silence area suppression shape" },
  {
    id: "consecrate-desecrate",
    pattern: /\b(?:consecrate|desecrate|hallow|unhallow|sacrilegious)\b/i,
    description: "Consecrate / Desecrate / Hallow / Sacrilegious zone shapes",
  },
]);

/* -------------------------------------------------------------------------- */
/*  Explicit Narrative-Only / Detection-Only Allowlist                        */
/* -------------------------------------------------------------------------- */

export interface NarrativeAllowlistEntry {
  readonly id: string;
  readonly matchPattern: RegExp;
  readonly catalogs?: readonly TargetCatalogFilename[];
  readonly reason: string;
}

/**
 * Explicitly allowlisted detection-only auras and incidental non-mechanical names.
 * Every entry MUST have a concrete PF1e RAW justification for carrying no combat
 * bonus/condition payload (or empty `Aura.effects: []`).
 */
export const NARRATIVE_ONLY_ALLOWLIST: readonly NarrativeAllowlistEntry[] = Object.freeze([
  {
    id: "alignment-detection-aura",
    matchPattern: /^aura\s+of\s+(?:good|evil|law|chaos)$/i,
    catalogs: ["compiled_class_abilities.json", "curated_class_abilities.json"],
    reason: "CRB p. 40 / p. 60 / APG p. 119: alignment detection aura only registers to Detect Good/Evil/Law/Chaos with zero combat modifiers.",
  },
  {
    id: "divine-guardian-detection-aura",
    matchPattern: /^aura\s+\(divine\s+guardian\)$/i,
    catalogs: ["compiled_monster_catalog.json"],
    reason: "Bestiary / PZO1127 p. 61: Divine Guardian Aura only registers as an aligned outsider to Detect alignment spells.",
  },
  {
    id: "mongrel-giant-cloud-subtype",
    matchPattern: /^mongrel\s+giant\s*\(/i,
    catalogs: ["compiled_monster_catalog.json"],
    reason: "Monster template name incidentally mentions 'Cloud' giant heritage; not a spatial cloud hazard.",
  },
]);

/* -------------------------------------------------------------------------- */
/*  Audit Classification Types                                                */
/* -------------------------------------------------------------------------- */

export type CatalogAuditClassification =
  | "backed"
  | "allowlisted-narrative"
  | "uncovered-gap";

export type BackingKind =
  | "validated-aura-rule"
  | "validated-flat-modifier"
  | "validated-resistance-dr"
  | "validated-action-trigger"
  | "validated-roll-option"
  | "validated-other-rule"
  | "validated-spell-effect-link"
  | "runtime-aura-handler"
  | "runtime-demoralize-handler";

export type UncoveredGapReason =
  | "empty-aura-effects"
  | "invalid-rule-element"
  | "missing-rules-and-runtime-handler";

export interface AuditedCatalogEntry {
  readonly catalog: TargetCatalogFilename;
  readonly entryId: string;
  readonly name: string;
  readonly subCategory: string;
  readonly matchedShapes: readonly string[];
  readonly classification: CatalogAuditClassification;
  readonly backingKinds: readonly BackingKind[];
  readonly runtimeHandlers: readonly string[];
  readonly allowlistId: string | null;
  readonly allowlistReason: string | null;
  readonly gapReasons: readonly UncoveredGapReason[];
  readonly emptyAuraSlugs: readonly string[];
  readonly invalidRuleErrors: readonly string[];
  readonly ruleCount: number;
  readonly auraRuleCount: number;
}

export interface RuntimeFactoryAuditItem {
  readonly factoryName: string;
  readonly slug: string;
  readonly validSchema: boolean;
  readonly hasNonEmptyEffects: boolean;
  readonly errors: readonly string[];
}

export interface CatalogSummaryCounts {
  readonly catalog: TargetCatalogFilename;
  readonly totalEntries: number;
  readonly matchedEntries: number;
  readonly backedCount: number;
  readonly allowlistedCount: number;
  readonly uncoveredGapCount: number;
  readonly emptyAuraStubCount: number;
  readonly invalidRuleCount: number;
  readonly originalBookVerified: unknown;
}

export interface CatalogKeywordAuditReport {
  readonly schemaVersion: "1.0.0";
  readonly original_book_verified: false;
  readonly catalogsDir: string;
  readonly summaries: readonly CatalogSummaryCounts[];
  readonly totals: {
    readonly totalEntriesScanned: number;
    readonly totalMatched: number;
    readonly backed: number;
    readonly allowlistedNarrative: number;
    readonly uncoveredGaps: number;
    readonly emptyAuraStubs: number;
    readonly invalidRules: number;
    readonly provenanceViolations: number;
  };
  readonly matchedByShape: Readonly<Record<string, number>>;
  readonly runtimeFactoryAudit: readonly RuntimeFactoryAuditItem[];
  readonly uncoveredGaps: readonly AuditedCatalogEntry[];
  readonly allowlistedEntries: readonly AuditedCatalogEntry[];
  readonly entries: readonly AuditedCatalogEntry[];
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                   */
/* -------------------------------------------------------------------------- */

const DEMORALIZE_MODIFIER_PATTERNS: readonly { readonly id: string; readonly pattern: RegExp }[] = Object.freeze([
  { id: "demoralize-mod:soulless-gaze", pattern: /\bsoulless\s+gaze\b/i },
  { id: "demoralize-mod:thug-frightening", pattern: /\bfrightening\b.*\bthug\b|\bthug\b.*\bfrightening\b|^frightening$/i },
  { id: "demoralize-mod:shatter-defenses", pattern: /\bshatter\s+defenses\b/i },
  { id: "demoralize-mod:draconic-malice", pattern: /\bdraconic\s+malice\b/i },
  { id: "demoralize-mod:banner-of-doom", pattern: /\bbanner\s+of\s+doom\b/i },
  { id: "demoralize-mod:cowering-fear", pattern: /\bcowering\s+fear\b/i },
]);

export function hasNonEmptyAuraEffects(rule: AuraRule): boolean {
  if (!Array.isArray(rule.effects) || rule.effects.length === 0) {
    return false;
  }
  return rule.effects.some((eff) => {
    if (!eff || typeof eff !== "object") return false;
    const hasInline = Array.isArray(eff.inlineRules) && eff.inlineRules.length > 0;
    const hasSave = Boolean(eff.save && typeof eff.save.type === "string" && typeof eff.save.dc === "string" && eff.save.dc.trim().length > 0);
    const hasUuid = typeof eff.uuid === "string" && eff.uuid.trim().length > 0;
    return hasInline || hasSave || hasUuid;
  });
}

function collectRuleSearchText(rules: readonly PF1RuleElementSource[]): string {
  const parts: string[] = [];
  for (const r of rules) {
    if (!r || typeof r !== "object") continue;
    if (typeof r.label === "string") parts.push(r.label);
    if ("slug" in r && typeof r.slug === "string") parts.push(r.slug);
    if ("option" in r && typeof r.option === "string") parts.push(r.option);
  }
  return parts.join(" ");
}

function matchKeywordShapes(text: string, hasAuraRule: boolean): string[] {
  const matched: string[] = [];
  for (const shape of KEYWORD_SHAPE_PATTERNS) {
    if (shape.pattern.test(text)) {
      matched.push(shape.id);
    }
  }
  if (hasAuraRule && !matched.includes("aura")) {
    matched.push("aura-rule-element");
  }
  return matched;
}

function findRuntimeHandlers(name: string): { readonly auraHandlers: string[]; readonly demoralizeHandlers: string[] } {
  const trimmed = name.trim();
  const auraHandlers: string[] = [];
  const demoralizeHandlers: string[] = [];

  for (const h of CANONICAL_RUNTIME_AURA_HANDLERS) {
    if (h.matchPattern.test(trimmed)) {
      auraHandlers.push(`${h.kind}:${h.slug}`);
    }
  }

  for (const mode of Object.keys(DEMORALIZE_ACTION_SPECS) as DemoralizeActionMode[]) {
    const spec = DEMORALIZE_ACTION_SPECS[mode];
    if (spec.matchPattern && spec.matchPattern.test(trimmed)) {
      demoralizeHandlers.push(`demoralize:${spec.mode}`);
    }
  }

  for (const mod of DEMORALIZE_MODIFIER_PATTERNS) {
    if (mod.pattern.test(trimmed)) {
      demoralizeHandlers.push(mod.id);
    }
  }

  return { auraHandlers, demoralizeHandlers };
}

function findAllowlistMatch(
  catalog: TargetCatalogFilename,
  name: string,
): NarrativeAllowlistEntry | null {
  const trimmed = name.trim();
  for (const entry of NARRATIVE_ONLY_ALLOWLIST) {
    if (entry.catalogs && !entry.catalogs.includes(catalog)) continue;
    if (entry.matchPattern.test(trimmed)) {
      return entry;
    }
  }
  return null;
}

export interface SyntheticCatalogEntryInput {
  readonly catalog: TargetCatalogFilename;
  readonly entryId: string;
  readonly name: string;
  readonly subCategory?: string;
  readonly rules: readonly PF1RuleElementSource[];
  readonly spellEffectHasPayload?: boolean;
  readonly searchHint?: string;
}

/**
 * Runs the exact keyword-shape classification logic on an in-memory catalog entry
 * (used by property-based fuzz tests to verify stub detection and regression latches).
 */
export function auditSyntheticCatalogEntry(
  input: SyntheticCatalogEntryInput,
): AuditedCatalogEntry | null {
  return evaluateCatalogItem({
    catalog: input.catalog,
    entryId: input.entryId,
    name: input.name,
    subCategory: input.subCategory ?? "synthetic",
    rules: input.rules,
    spellEffectHasPayload: input.spellEffectHasPayload,
    searchHint: input.searchHint,
  });
}

interface NormalizedCatalogItem {
  readonly catalog: TargetCatalogFilename;
  readonly entryId: string;
  readonly name: string;
  readonly subCategory: string;
  readonly rules: readonly PF1RuleElementSource[];
  readonly spellEffectHasPayload?: boolean;
  readonly searchHint?: string;
}

function evaluateCatalogItem(item: NormalizedCatalogItem): AuditedCatalogEntry | null {
  const auraRules = item.rules.filter((r): r is AuraRule => Boolean(r && r.key === "Aura"));
  const searchText = [item.name, item.searchHint ?? "", collectRuleSearchText(item.rules)]
    .filter(Boolean)
    .join(" ");
  const matchedShapes = matchKeywordShapes(searchText, auraRules.length > 0);
  if (matchedShapes.length === 0) {
    return null;
  }

  const invalidRuleErrors: string[] = [];
  const emptyAuraSlugs: string[] = [];
  const backingKinds = new Set<BackingKind>();

  for (const rule of item.rules) {
    const res = validateRuleElement(rule);
    if (!res.valid) {
      invalidRuleErrors.push(`${rule.key}:${rule.id ?? rule.label ?? "?"}: ${res.errors.join("; ")}`);
      continue;
    }
    switch (rule.key) {
      case "Aura": {
        if (hasNonEmptyAuraEffects(rule)) {
          backingKinds.add("validated-aura-rule");
        } else {
          emptyAuraSlugs.push(rule.slug);
        }
        break;
      }
      case "FlatModifier":
        backingKinds.add("validated-flat-modifier");
        break;
      case "ResistanceDR":
        backingKinds.add("validated-resistance-dr");
        break;
      case "ActionTrigger":
        backingKinds.add("validated-action-trigger");
        break;
      case "RollOption":
        backingKinds.add("validated-roll-option");
        break;
      default:
        backingKinds.add("validated-other-rule");
        break;
    }
  }

  if (item.spellEffectHasPayload) {
    backingKinds.add("validated-spell-effect-link");
  }

  const { auraHandlers, demoralizeHandlers } = findRuntimeHandlers(item.name);
  if (auraHandlers.length > 0) backingKinds.add("runtime-aura-handler");
  if (demoralizeHandlers.length > 0) backingKinds.add("runtime-demoralize-handler");
  const runtimeHandlers = [...auraHandlers, ...demoralizeHandlers];

  const allowlist = findAllowlistMatch(item.catalog, item.name);
  const gapReasons: UncoveredGapReason[] = [];
  if (invalidRuleErrors.length > 0) {
    gapReasons.push("invalid-rule-element");
  }
  if (emptyAuraSlugs.length > 0 && !allowlist) {
    gapReasons.push("empty-aura-effects");
  }
  if (backingKinds.size === 0 && !allowlist) {
    gapReasons.push("missing-rules-and-runtime-handler");
  }

  let classification: CatalogAuditClassification;
  if (gapReasons.length > 0) {
    classification = "uncovered-gap";
  } else if (allowlist && (emptyAuraSlugs.length > 0 || backingKinds.size === 0 || (backingKinds.size === 1 && backingKinds.has("validated-roll-option")))) {
    classification = "allowlisted-narrative";
  } else {
    classification = "backed";
  }

  return Object.freeze({
    catalog: item.catalog,
    entryId: item.entryId,
    name: item.name,
    subCategory: item.subCategory,
    matchedShapes: Object.freeze(matchedShapes),
    classification,
    backingKinds: Object.freeze([...backingKinds].sort()),
    runtimeHandlers: Object.freeze(runtimeHandlers.sort()),
    allowlistId: allowlist?.id ?? null,
    allowlistReason: allowlist?.reason ?? null,
    gapReasons: Object.freeze(gapReasons),
    emptyAuraSlugs: Object.freeze(emptyAuraSlugs),
    invalidRuleErrors: Object.freeze(invalidRuleErrors),
    ruleCount: item.rules.length,
    auraRuleCount: auraRules.length,
  });
}

/* -------------------------------------------------------------------------- */
/*  Runtime Aura Factory Integrity Audit                                      */
/* -------------------------------------------------------------------------- */

export function auditCanonicalRuntimeAuraFactories(): readonly RuntimeFactoryAuditItem[] {
  const sampleOrigin = { x: 2, y: 2, elevationFt: 0, levelId: null, disposition: "friendly" as const };
  const factories: Array<readonly [string, SpatialAuraSource]> = [
    ["createPaladinAuraOfCourage", createPaladinAuraOfCourage("tok-1")],
    ["createPaladinAuraOfFaith", createPaladinAuraOfFaith("tok-1")],
    ["createPaladinAuraOfResolve", createPaladinAuraOfResolve("tok-1")],
    ["createPaladinAuraOfRighteousness", createPaladinAuraOfRighteousness("tok-1")],
    ["createPaladinAuraOfJustice", createPaladinAuraOfJustice("tok-1", { paladinChaMod: 4, paladinLevel: 11 })],
    ["createAntipaladinAuraOfCowardice", createAntipaladinAuraOfCowardice("tok-1")],
    ["createAntipaladinAuraOfDespair", createAntipaladinAuraOfDespair("tok-1")],
    ["createBardicInspireCourage", createBardicInspireCourage("tok-1", 2)],
    ["createBardicInspireGreatness", createBardicInspireGreatness("tok-1")],
    ["createBardicInspireHeroics", createBardicInspireHeroics("tok-1")],
    ["createBardicDirgeOfDoom", createBardicDirgeOfDoom("tok-1")],
    ["createSkaldInspiredRage", createSkaldInspiredRage("tok-1", 8)],
    ["createCavalierBanner", createCavalierBanner("tok-1", 10)],
    ["createFlagbearerAura", createFlagbearerAura("tok-1")],
    ["createDestructiveAura", createDestructiveAura("tok-1", 8)],
    ["createDeflectionAura", createDeflectionAura("tok-1")],
    ["createAuraOfProtection", createAuraOfProtection("tok-1", 8)],
    ["createAuraOfHeroism", createAuraOfHeroism("tok-1")],
    ["createAuraOfMenace", createAuraOfMenace("tok-1", { saveDc: 18 })],
    ["createProtectiveWardAura", createProtectiveWardAura("tok-1", 10)],
    ["createDraconicMaliceAura", createDraconicMaliceAura("tok-1")],
    ["createHolyOrUnholyAura(holy)", createHolyOrUnholyAura("tok-1", "holy")],
    ["createHolyOrUnholyAura(unholy)", createHolyOrUnholyAura("tok-1", "unholy")],
    ["createBlessAura", createBlessAura("tok-1")],
    ["createPrayerAura", createPrayerAura("tok-1")],
    ["createAuraOfDoom", createAuraOfDoom("tok-1", { saveDc: 18 })],
    ["createMagicCircleAgainstEvil", createMagicCircleAgainstEvil("tok-1")],
    ["createMagicCircleAgainstGood", createMagicCircleAgainstGood("tok-1")],
    ["createMagicCircleAgainstLaw", createMagicCircleAgainstLaw("tok-1")],
    ["createMagicCircleAgainstChaos", createMagicCircleAgainstChaos("tok-1")],
    ["createAntimagicField", createAntimagicField("tok-1")],
    ["createFearAura", createFearAura("tok-1", { monsterHd: 10, chaMod: 4 })],
    ["createFrightfulPresenceAura", createFrightfulPresenceAura("tok-1", { monsterHd: 12, chaMod: 4 })],
    ["createStenchAura", createStenchAura("tok-1", { monsterHd: 8, conMod: 3 })],
    ["createMentalStaticAura", createMentalStaticAura("tok-1", { monsterHd: 10, chaMod: 3 })],
    ["createGreatDespairAura", createGreatDespairAura("tok-1", { monsterHd: 12, chaMod: 5 })],
    ["createSacrilegiousAura", createSacrilegiousAura("tok-1")],
    ["createPoisonSporeCloudAura", createPoisonSporeCloudAura("tok-1", { monsterHd: 6, conMod: 3 })],
    ...PLACED_ZONE_PRESET_IDS.map(
      (presetId): readonly [string, SpatialAuraSource] => [
        `createPlacedZoneAuraFromPreset(${presetId})`,
        createPlacedZoneAuraFromPreset(presetId, { regionId: `reg-${presetId}`, origin: sampleOrigin }),
      ],
    ),
  ];

  const out: RuntimeFactoryAuditItem[] = [];
  for (const [factoryName, src] of factories) {
    const res = validateRuleElement(src.rule);
    const nonEmpty = hasNonEmptyAuraEffects(src.rule);
    const errors = [...res.errors];
    if (!nonEmpty) {
      errors.push("Aura.effects is empty");
    }
    out.push(Object.freeze({
      factoryName,
      slug: src.rule.slug,
      validSchema: res.valid,
      hasNonEmptyEffects: nonEmpty,
      errors: Object.freeze(errors),
    }));
  }

  for (const tmpl of CANONICAL_AURA_TEMPLATES) {
    const res = validateRuleElement(tmpl);
    const nonEmpty = hasNonEmptyAuraEffects(tmpl);
    const errors = [...res.errors];
    if (!nonEmpty) {
      errors.push("CANONICAL_AURA_TEMPLATES Aura.effects is empty");
    }
    out.push(Object.freeze({
      factoryName: `CANONICAL_AURA_TEMPLATES:${tmpl.slug}`,
      slug: tmpl.slug,
      validSchema: res.valid,
      hasNonEmptyEffects: nonEmpty,
      errors: Object.freeze(errors),
    }));
  }

  return Object.freeze(out);
}

/* -------------------------------------------------------------------------- */
/*  Main Catalog Keyword Completeness Auditor                                 */
/* -------------------------------------------------------------------------- */

function readJsonFile<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

export function runCatalogKeywordCompletenessAudit(
  options: { readonly catalogsDir?: string } = {},
): CatalogKeywordAuditReport {
  const catalogsDir = path.resolve(
    options.catalogsDir ?? path.resolve(import.meta.dirname, "../../packs/next-overrides"),
  );

  const summaries: CatalogSummaryCounts[] = [];
  const entries: AuditedCatalogEntry[] = [];
  const matchedByShape: Record<string, number> = {};
  let provenanceViolations = 0;

  const processItems = (
    catalog: TargetCatalogFilename,
    originalBookVerified: unknown,
    items: readonly NormalizedCatalogItem[],
  ): void => {
    if (originalBookVerified !== false) {
      provenanceViolations += 1;
    }
    let matchedCount = 0;
    let backedCount = 0;
    let allowlistedCount = 0;
    let uncoveredGapCount = 0;
    let emptyAuraStubCount = 0;
    let invalidRuleCount = 0;

    for (const item of items) {
      const result = evaluateCatalogItem(item);
      if (!result) continue;
      matchedCount += 1;
      entries.push(result);

      for (const shape of result.matchedShapes) {
        matchedByShape[shape] = (matchedByShape[shape] ?? 0) + 1;
      }
      if (result.classification === "backed") backedCount += 1;
      else if (result.classification === "allowlisted-narrative") allowlistedCount += 1;
      else uncoveredGapCount += 1;

      if (result.emptyAuraSlugs.length > 0 && result.classification === "uncovered-gap") {
        emptyAuraStubCount += result.emptyAuraSlugs.length;
      }
      invalidRuleCount += result.invalidRuleErrors.length;
    }

    summaries.push(Object.freeze({
      catalog,
      totalEntries: items.length,
      matchedEntries: matchedCount,
      backedCount,
      allowlistedCount,
      uncoveredGapCount,
      emptyAuraStubCount,
      invalidRuleCount,
      originalBookVerified,
    }));
  };

  // 1. compiled_class_abilities.json
  {
    const raw = readJsonFile<{
      original_book_verified?: unknown;
      classAbilities: Array<{
        id: string;
        name: string;
        tag?: string;
        source?: string;
        classes?: string[];
        rules?: PF1RuleElementSource[];
      }>;
    }>(path.join(catalogsDir, "compiled_class_abilities.json"));
    processItems(
      "compiled_class_abilities.json",
      raw.original_book_verified,
      raw.classAbilities.map((a) => ({
        catalog: "compiled_class_abilities.json",
        entryId: a.id,
        name: a.name,
        subCategory: a.source ?? "compiled",
        rules: Array.isArray(a.rules) ? a.rules : [],
        searchHint: a.tag ?? "",
      })),
    );
  }

  // 2. curated_class_abilities.json
  {
    const raw = readJsonFile<{
      original_book_verified?: unknown;
      classAbilities: Array<{
        id: string;
        name: string;
        tag?: string;
        classes?: string[];
        rules?: PF1RuleElementSource[];
      }>;
    }>(path.join(catalogsDir, "curated_class_abilities.json"));
    processItems(
      "curated_class_abilities.json",
      raw.original_book_verified,
      raw.classAbilities.map((a) => ({
        catalog: "curated_class_abilities.json",
        entryId: a.id,
        name: a.name,
        subCategory: (a.classes ?? []).join(",") || "curated",
        rules: Array.isArray(a.rules) ? a.rules : [],
        searchHint: a.tag ?? "",
      })),
    );
  }

  // 3. compiled_item_rules.json
  {
    const raw = readJsonFile<{
      original_book_verified?: unknown;
      items: Array<{
        id: string;
        name: string;
        kind?: string;
        pack?: string;
        rules?: PF1RuleElementSource[];
      }>;
    }>(path.join(catalogsDir, "compiled_item_rules.json"));
    processItems(
      "compiled_item_rules.json",
      raw.original_book_verified,
      raw.items.map((it) => ({
        catalog: "compiled_item_rules.json",
        entryId: it.id,
        name: it.name,
        subCategory: it.kind ?? it.pack ?? "item",
        rules: Array.isArray(it.rules) ? it.rules : [],
      })),
    );
  }

  // 4. compiled_spell_effect_links.json
  {
    const raw = readJsonFile<{
      original_book_verified?: unknown;
      spells: Array<{
        spellId: string;
        name: string;
        linkKind?: string;
        effectLink?: {
          effectUuid?: string | null;
          inlineEffect?: {
            rules?: PF1RuleElementSource[];
            conditions?: string[];
          } | null;
        };
      }>;
    }>(path.join(catalogsDir, "compiled_spell_effect_links.json"));
    processItems(
      "compiled_spell_effect_links.json",
      raw.original_book_verified,
      raw.spells.map((sp) => {
        const inlineRules = Array.isArray(sp.effectLink?.inlineEffect?.rules)
          ? sp.effectLink!.inlineEffect!.rules!
          : [];
        const conditions = Array.isArray(sp.effectLink?.inlineEffect?.conditions)
          ? sp.effectLink!.inlineEffect!.conditions!
          : [];
        const hasUuid = typeof sp.effectLink?.effectUuid === "string" && sp.effectLink.effectUuid.trim().length > 0;
        const hasPayload = hasUuid || conditions.length > 0 || inlineRules.length > 0;
        return {
          catalog: "compiled_spell_effect_links.json",
          entryId: sp.spellId,
          name: sp.name,
          subCategory: sp.linkKind ?? "spell",
          rules: inlineRules,
          spellEffectHasPayload: hasPayload,
        };
      }),
    );
  }

  // 5. curated_spell_buffs.json
  {
    const raw = readJsonFile<{
      original_book_verified?: unknown;
      spellBuffs: Array<{
        id: string;
        name: string;
        category?: string;
        rules?: PF1RuleElementSource[];
      }>;
    }>(path.join(catalogsDir, "curated_spell_buffs.json"));
    processItems(
      "curated_spell_buffs.json",
      raw.original_book_verified,
      raw.spellBuffs.map((sb) => ({
        catalog: "curated_spell_buffs.json",
        entryId: sb.id,
        name: sb.name,
        subCategory: sb.category ?? "buff",
        rules: Array.isArray(sb.rules) ? sb.rules : [],
      })),
    );
  }

  // 6. compiled_monster_catalog.json
  {
    const raw = readJsonFile<{
      original_book_verified?: unknown;
      monsterAbilities?: Array<{ id: string; name: string; tag?: string; pack?: string }>;
      templateAbilities?: Array<{ id: string; name: string; tag?: string; pack?: string }>;
      monsterTemplates?: Array<{ id: string; name: string; tag?: string; pack?: string }>;
      curatedOverlays?: {
        abilities?: Record<string, { rules?: PF1RuleElementSource[] }>;
        templates?: Record<string, { rules?: PF1RuleElementSource[] }>;
      };
    }>(path.join(catalogsDir, "compiled_monster_catalog.json"));
    const abilOverlays = raw.curatedOverlays?.abilities ?? {};
    const tmplOverlays = raw.curatedOverlays?.templates ?? {};
    const combined: NormalizedCatalogItem[] = [];

    for (const a of raw.monsterAbilities ?? []) {
      combined.push({
        catalog: "compiled_monster_catalog.json",
        entryId: a.id,
        name: a.name,
        subCategory: a.pack ?? "monster-abilities",
        rules: Array.isArray(abilOverlays[a.id]?.rules) ? abilOverlays[a.id]!.rules! : [],
        searchHint: a.tag ?? "",
      });
    }
    for (const a of raw.templateAbilities ?? []) {
      combined.push({
        catalog: "compiled_monster_catalog.json",
        entryId: a.id,
        name: a.name,
        subCategory: a.pack ?? "template-abilities",
        rules: Array.isArray(abilOverlays[a.id]?.rules) ? abilOverlays[a.id]!.rules! : [],
        searchHint: a.tag ?? "",
      });
    }
    for (const t of raw.monsterTemplates ?? []) {
      combined.push({
        catalog: "compiled_monster_catalog.json",
        entryId: t.id,
        name: t.name,
        subCategory: t.pack ?? "monster-templates",
        rules: Array.isArray(tmplOverlays[t.id]?.rules) ? tmplOverlays[t.id]!.rules! : [],
        searchHint: t.tag ?? "",
      });
    }
    processItems("compiled_monster_catalog.json", raw.original_book_verified, combined);
  }

  entries.sort((a, b) =>
    a.catalog.localeCompare(b.catalog)
    || a.name.localeCompare(b.name)
    || a.entryId.localeCompare(b.entryId),
  );

  const runtimeFactoryAudit = auditCanonicalRuntimeAuraFactories();
  const uncoveredGaps = entries.filter((e) => e.classification === "uncovered-gap");
  const allowlistedEntries = entries.filter((e) => e.classification === "allowlisted-narrative");

  const sortedMatchedByShape: Record<string, number> = {};
  for (const key of Object.keys(matchedByShape).sort()) {
    sortedMatchedByShape[key] = matchedByShape[key]!;
  }

  return Object.freeze({
    schemaVersion: "1.0.0",
    original_book_verified: false,
    catalogsDir,
    summaries: Object.freeze(summaries),
    totals: Object.freeze({
      totalEntriesScanned: summaries.reduce((acc, s) => acc + s.totalEntries, 0),
      totalMatched: entries.length,
      backed: entries.filter((e) => e.classification === "backed").length,
      allowlistedNarrative: allowlistedEntries.length,
      uncoveredGaps: uncoveredGaps.length,
      emptyAuraStubs: summaries.reduce((acc, s) => acc + s.emptyAuraStubCount, 0),
      invalidRules: summaries.reduce((acc, s) => acc + s.invalidRuleCount, 0),
      provenanceViolations,
    }),
    matchedByShape: Object.freeze(sortedMatchedByShape),
    runtimeFactoryAudit,
    uncoveredGaps: Object.freeze(uncoveredGaps),
    allowlistedEntries: Object.freeze(allowlistedEntries),
    entries: Object.freeze(entries),
  });
}
