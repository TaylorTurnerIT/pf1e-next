/**
 * F11 — Automated Keyword-to-Rule-Element Completeness Audit & Regression Fuzz Suite.
 *
 * Scans all 6 compiled and curated catalogs under `packs/next-overrides/` plus live
 * canonical runtime handlers in `aura-manager.ts`, `demoralize-and-area-effects.ts`,
 * and `foundry-aura-bridge.mjs` to catch silent empty-payload stubs (`effects: []`)
 * and missing aura / toggle / demoralize rules.
 *
 * Pure Node/TypeScript — zero Foundry VTT globals.
 * Provenance: `original_book_verified: false`.
 */

import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import {
  PLACED_ZONE_PRESET_IDS,
  createPlacedZoneAuraFromPreset,
  evaluateSpatialAuras,
  type SpatialToken,
} from "../../module/combat-next/aura-manager";
import {
  DEMORALIZE_ACTION_SPECS,
  detectActorDemoralizeModifiers,
  getDemoralizeActionsForActorItems,
} from "../../module/combat-next/demoralize-and-area-effects";
import type { AuraRule, PF1RuleElementSource } from "../../module/engine/types";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import {
  CANONICAL_RUNTIME_AURA_HANDLERS,
  collectTokenAuraSources,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";
import {
  KEYWORD_SHAPE_PATTERNS,
  NARRATIVE_ONLY_ALLOWLIST,
  TARGET_CATALOG_FILES,
  auditSyntheticCatalogEntry,
  hasNonEmptyAuraEffects,
  runCatalogKeywordCompletenessAudit,
  type CatalogKeywordAuditReport,
  type TargetCatalogFilename,
} from "../../tools/corpus-audit/catalog-keyword-audit";
import { assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F11-catalog-keyword-completeness.fuzz.test.ts";

describe("F11 — Catalog Keyword-to-Rule-Element Completeness Audit & Fuzz Latch", () => {
  let report: CatalogKeywordAuditReport;

  beforeAll(() => {
    report = runCatalogKeywordCompletenessAudit();
  });

  it("scans all 6 target catalogs deterministically with honest provenance and zero invalid rules", () => {
    expect(report.original_book_verified).toBe(false);
    expect(report.summaries.map((s) => s.catalog)).toEqual([...TARGET_CATALOG_FILES]);
    expect(report.totals.provenanceViolations).toBe(0);
    expect(report.totals.invalidRules).toBe(0);
    expect(report.totals.totalEntriesScanned).toBeGreaterThanOrEqual(10000);
    expect(report.totals.totalMatched).toBeGreaterThanOrEqual(250);

    // Byte-identical determinism across repeated runs
    const secondRun = runCatalogKeywordCompletenessAudit();
    expect(secondRun.totals).toEqual(report.totals);
    expect(secondRun.matchedByShape).toEqual(report.matchedByShape);
    expect(secondRun.entries.length).toBe(report.entries.length);
    expect(secondRun.uncoveredGaps).toEqual(report.uncoveredGaps);
  });

  it("enforces zero silent empty-payload Aura stubs and zero uncovered mechanical gaps across all 6 catalogs", () => {
    expect(
      report.uncoveredGaps.map((g) => ({
        catalog: g.catalog,
        name: g.name,
        gapReasons: g.gapReasons,
        emptyAuraSlugs: g.emptyAuraSlugs,
        invalidRuleErrors: g.invalidRuleErrors,
      })),
    ).toEqual([]);
    expect(report.totals.emptyAuraStubs).toBe(0);
    expect(report.totals.uncoveredGaps).toBe(0);

    // Partition invariant: backed + allowlistedNarrative + uncoveredGaps === totalMatched
    expect(
      report.totals.backed
      + report.totals.allowlistedNarrative
      + report.totals.uncoveredGaps,
    ).toBe(report.totals.totalMatched);

    // Every target catalog has zero uncovered gaps and zero empty Aura stubs
    for (const summary of report.summaries) {
      expect(summary.uncoveredGapCount, `${summary.catalog} has uncovered gaps`).toBe(0);
      expect(summary.emptyAuraStubCount, `${summary.catalog} has empty Aura stubs`).toBe(0);
      expect(summary.invalidRuleCount, `${summary.catalog} has invalid rules`).toBe(0);
      expect(summary.originalBookVerified, `${summary.catalog} provenance must be false`).toBe(false);
    }
  });

  it("classifies allowlisted detection-only / narrative-only auras cleanly with documented RAW rationale", () => {
    expect(report.allowlistedEntries.length).toBeGreaterThanOrEqual(3);
    const allowlistedNames = new Set(report.allowlistedEntries.map((e) => e.name));
    expect(allowlistedNames.has("Aura of Good")).toBe(true);
    expect(allowlistedNames.has("Aura (Divine Guardian)")).toBe(true);

    for (const entry of report.allowlistedEntries) {
      expect(entry.classification).toBe("allowlisted-narrative");
      expect(entry.allowlistId).toBeTruthy();
      expect(entry.allowlistReason).toBeTruthy();
      expect(entry.gapReasons).toEqual([]);
    }

    // Every allowlist rule has a concrete non-empty justification
    for (const rule of NARRATIVE_ONLY_ALLOWLIST) {
      expect(rule.reason.trim().length).toBeGreaterThan(20);
    }
  });

  it("verifies recurring PF1e mechanical shapes are covered across class abilities, items, spells, and monsters", () => {
    const expectedActiveShapes = [
      "aura",
      "emanation",
      "within-feet",
      "demoralize",
      "fear-condition",
      "banner",
      "inspire",
      "raging-song",
      "zone-area",
      "cloud-fog",
      "silence",
      "consecrate-desecrate",
    ];
    for (const shapeId of expectedActiveShapes) {
      expect(
        report.matchedByShape[shapeId] ?? 0,
        `expected at least one catalog match for shape "${shapeId}"`,
      ).toBeGreaterThan(0);
    }

    const byCatalogAndName = new Map(
      report.entries.map((e) => [`${e.catalog}::${e.name}`, e]),
    );

    // Curated class abilities whose Aura.effects were previously empty stubs
    for (const name of ["Inspire Greatness", "Banner", "Banner (SAM)", "Inspired Rage"]) {
      const entry = byCatalogAndName.get(`curated_class_abilities.json::${name}`);
      expect(entry, `missing curated_class_abilities entry: ${name}`).toBeDefined();
      expect(entry?.classification).toBe("backed");
      expect(entry?.backingKinds).toContain("validated-aura-rule");
      expect(entry?.emptyAuraSlugs).toEqual([]);
    }

    // Curated spell hazards & defenses whose Aura.effects were previously empty stubs
    for (const name of ["Antimagic Field", "Silence", "Web", "Black Tentacles", "Entangle", "Cloudkill"]) {
      const entry = byCatalogAndName.get(`curated_spell_buffs.json::${name}`);
      expect(entry, `missing curated_spell_buffs entry: ${name}`).toBeDefined();
      expect(entry?.classification).toBe("backed");
      expect(entry?.backingKinds).toContain("validated-aura-rule");
      expect(entry?.emptyAuraSlugs).toEqual([]);
    }

    // Monster & template abilities upgraded or newly wired
    for (const name of [
      "Mental Static Aura",
      "Sacrilegious Aura",
      "Great Despair Aura",
      "Fear Aura (Nightmare Creature)",
      "Frightful Presence (Nightmare Creature)",
      "Poison Spore Cloud",
      "Cowering Fear",
    ]) {
      const entry = byCatalogAndName.get(`compiled_monster_catalog.json::${name}`);
      expect(entry, `missing compiled_monster_catalog entry: ${name}`).toBeDefined();
      expect(entry?.classification).toBe("backed");
      expect(entry?.emptyAuraSlugs).toEqual([]);
    }

    // Key demoralize & aura feats/abilities wired to live runtime handlers
    const dazzling = byCatalogAndName.get("compiled_item_rules.json::Dazzling Display");
    expect(dazzling?.classification).toBe("backed");
    expect(dazzling?.backingKinds).toContain("runtime-demoralize-handler");

    const frighteningApp = byCatalogAndName.get("compiled_class_abilities.json::Frightening Appearance");
    expect(frighteningApp?.classification).toBe("backed");
    expect(frighteningApp?.backingKinds).toContain("runtime-demoralize-handler");
  });

  it("verifies every canonical runtime aura factory, placed zone preset, and bridge handler produces valid non-empty Aura payloads", () => {
    expect(report.runtimeFactoryAudit.length).toBeGreaterThanOrEqual(50);
    const failedFactories = report.runtimeFactoryAudit.filter(
      (f) => !f.validSchema || !f.hasNonEmptyEffects,
    );
    expect(failedFactories).toEqual([]);

    // All 13 placed zone presets (including newly wired web/black-tentacles/entangle/cloudkill) evaluate cleanly
    expect(PLACED_ZONE_PRESET_IDS).toEqual(
      expect.arrayContaining(["web", "black-tentacles", "entangle", "cloudkill", "silence", "consecrate", "desecrate", "guarded-hearth", "demoralize-zone"]),
    );

    const targetToken: SpatialToken = {
      id: "hero-1",
      name: "Hero",
      x: 2,
      y: 2,
      elevationFt: 0,
      disposition: "friendly",
    };

    for (const presetId of PLACED_ZONE_PRESET_IDS) {
      const aura = createPlacedZoneAuraFromPreset(presetId, {
        regionId: `reg-${presetId}`,
        origin: { x: 2, y: 2, elevationFt: 0, disposition: presetId === "demoralize-zone" ? "hostile" : "friendly" },
      });
      expect(hasNonEmptyAuraEffects(aura.rule), `preset ${presetId} must have non-empty Aura.effects`).toBe(true);
      const ev = evaluateSpatialAuras([targetToken], [aura]);
      expect(ev.byTokenId["hero-1"]?.activeAuras.length).toBe(1);
    }

    // Live bridge collects newly wired monster & paladin auras without silent drops
    const mockActor = {
      name: "Test Emitter",
      statuses: new Set<string>(),
      system: {
        attributes: { hp: { value: 100 }, hd: { total: 12 } },
        abilities: { cha: { mod: 4 }, con: { mod: 3 }, wis: { mod: 3 } },
        details: { level: { value: 12 } },
      },
      items: [
        { type: "feat", name: "Aura of Faith", system: { disabled: false } },
        { type: "feat", name: "Aura of Righteousness", system: { disabled: false } },
        { type: "feat", name: "Sacrilegious Aura", system: { disabled: false } },
        { type: "feat", name: "Stench", system: { disabled: false }, flags: { "pf1-next": { auraActive: true } } },
        { type: "feat", name: "Mental Static Aura", system: { disabled: false }, flags: { "pf1-next": { auraActive: true } } },
        { type: "feat", name: "Great Despair Aura", system: { disabled: false }, flags: { "pf1-next": { auraActive: true } } },
        { type: "feat", name: "Poison Spore Cloud", system: { disabled: false }, flags: { "pf1-next": { auraActive: true } } },
      ],
    };
    const emitted = collectTokenAuraSources({ id: "tok-emitter", document: { id: "tok-emitter", disposition: -1 } }, mockActor);
    const emittedSlugs = new Set(emitted.map((s) => s.rule.slug));
    for (const slug of [
      "paladin-aura-of-faith",
      "paladin-aura-of-righteousness",
      "sacrilegious-aura",
      "stench",
      "mental-static-aura",
      "great-despair-aura",
      "poison-spore-cloud",
    ]) {
      expect(emittedSlugs.has(slug), `foundry-aura-bridge did not emit ${slug}`).toBe(true);
    }

    // Demoralize engine recognizes Frightening Appearance & Cowering Fear
    expect(DEMORALIZE_ACTION_SPECS["frightening-appearance"]).toBeDefined();
    const demActions = getDemoralizeActionsForActorItems([
      { name: "Frightening Appearance", type: "feat" },
      { name: "Dazzling Display", type: "feat" },
    ]);
    expect(demActions.map((a) => a.mode)).toContain("frightening-appearance");
    expect(demActions.map((a) => a.mode)).toContain("dazzling-display");

    const demMods = detectActorDemoralizeModifiers([
      { name: "Cowering Fear", type: "feat" },
      { name: "Shatter Defenses", type: "feat" },
    ]);
    expect(demMods.hasCoweringFear).toBe(true);
    expect(demMods.hasShatterDefenses).toBe(true);

    // Every exported runtime aura handler has a unique slug and valid RegExp
    const seenSlugs = new Set<string>();
    for (const handler of CANONICAL_RUNTIME_AURA_HANDLERS) {
      expect(seenSlugs.has(handler.slug), `duplicate runtime handler slug ${handler.slug}`).toBe(false);
      seenSlugs.add(handler.slug);
      expect(handler.matchPattern).toBeInstanceOf(RegExp);
    }
  });

  it("fuzz: synthetic silent empty-payload Aura stubs and uncovered mechanical entries are ALWAYS caught", () => {
    const catalogArb = fc.constantFrom<TargetCatalogFilename>(...TARGET_CATALOG_FILES);
    const keywordNameArb = fc.constantFrom(
      "Aura of Dread",
      "Emanation of Frost",
      "Rally Allies Within 30 Feet",
      "Shatter Enemies Within 20 Feet",
      "War Banner of Valor",
      "Inspire Ferocity",
      "Raging Song of Thunder",
      "Acidic Fog Cloud",
      "Zone of Silence",
      "Consecrate Shrine",
      "Desecrate Altar",
      "Demoralize Shout",
      "Shaken Visage",
      "Frightened Howl",
    );
    const stubKindArb = fc.constantFrom<
      "empty-effects-array" | "empty-effect-object" | "invalid-radius" | "no-rules" | "valid-aura"
    >(
      "empty-effects-array",
      "empty-effect-object",
      "invalid-radius",
      "no-rules",
      "valid-aura",
    );

    assertFuzz(
      fc.property(
        catalogArb,
        keywordNameArb,
        stubKindArb,
        fc.integer({ min: 5, max: 120 }),
        (catalog, name, stubKind, radiusFt) => {
          const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          let rules: PF1RuleElementSource[] = [];

          if (stubKind === "empty-effects-array") {
            rules = [
              {
                key: "Aura",
                id: `fuzz:${slug}`,
                label: name,
                sourceTag: `fuzz:${slug}`,
                slug,
                radiusFt,
                shape: "emanation",
                affects: "all",
                effects: [],
              } as AuraRule,
            ];
          } else if (stubKind === "empty-effect-object") {
            rules = [
              {
                key: "Aura",
                id: `fuzz:${slug}`,
                label: name,
                sourceTag: `fuzz:${slug}`,
                slug,
                radiusFt,
                shape: "emanation",
                affects: "enemies",
                effects: [{}],
              } as AuraRule,
            ];
          } else if (stubKind === "invalid-radius") {
            rules = [
              {
                key: "Aura",
                id: `fuzz:${slug}`,
                label: name,
                sourceTag: `fuzz:${slug}`,
                slug,
                radiusFt: -radiusFt,
                shape: "emanation",
                affects: "all",
                effects: [
                  {
                    inlineRules: [
                      {
                        key: "RollOption",
                        domain: "aura",
                        option: `self:aura:${slug}`,
                        toggleable: false,
                        defaultValue: true,
                        placement: "hidden",
                      },
                    ],
                  },
                ],
              } as AuraRule,
            ];
          } else if (stubKind === "valid-aura") {
            rules = [
              {
                key: "Aura",
                id: `fuzz:${slug}`,
                label: name,
                sourceTag: `fuzz:${slug}`,
                slug,
                radiusFt,
                shape: "emanation",
                affects: "self-and-allies",
                effects: [
                  {
                    inlineRules: [
                      {
                        key: "FlatModifier",
                        selector: "all-saves",
                        value: 2,
                        bonusType: "morale",
                        label: name,
                        sourceTag: `fuzz:${slug}`,
                      },
                    ],
                  },
                ],
              } as AuraRule,
            ];
          }

          const result = auditSyntheticCatalogEntry({
            catalog,
            entryId: `fuzz-${slug}`,
            name,
            rules,
          });
          expect(result).not.toBeNull();

          if (stubKind === "empty-effects-array" || stubKind === "empty-effect-object") {
            expect(result?.classification).toBe("uncovered-gap");
            expect(result?.gapReasons).toContain("empty-aura-effects");
          } else if (stubKind === "invalid-radius") {
            expect(result?.classification).toBe("uncovered-gap");
            expect(result?.gapReasons).toContain("invalid-rule-element");
          } else if (stubKind === "no-rules") {
            expect(result?.classification).toBe("uncovered-gap");
            expect(result?.gapReasons).toContain("missing-rules-and-runtime-handler");
          } else {
            expect(result?.classification).toBe("backed");
            expect(result?.backingKinds).toContain("validated-aura-rule");
            expect(result?.gapReasons).toEqual([]);
          }
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });

  it("fuzz: sampled backed Aura entries across catalogs mount cleanly through ActorPreparationPipeline without crashes or NaN", () => {
    const pipeline = createActorPreparationPipeline();
    const backedWithAura = report.entries.filter(
      (e) => e.classification === "backed" && e.auraRuleCount > 0,
    );
    expect(backedWithAura.length).toBeGreaterThanOrEqual(100);
    expect(KEYWORD_SHAPE_PATTERNS.length).toBeGreaterThanOrEqual(12);

    assertFuzz(
      fc.property(
        fc.integer({ min: 0, max: backedWithAura.length - 1 }),
        fc.integer({ min: 1, max: 20 }),
        (idx, level) => {
          const entry = backedWithAura[idx]!;
          const prep = pipeline.prepare({
            actorId: `fuzz-actor-${entry.entryId}`,
            rulesetVariant: "paizo_1pp",
            level,
            bab: level,
            casterLevel: level,
            baseAbilities: { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 16 },
            baseRollContext: { options: new Set(), values: new Map() },
            rules: [
              {
                key: "RollOption",
                domain: "aura",
                option: `self:audit-sample:${entry.entryId}`,
                toggleable: false,
                defaultValue: true,
                placement: "hidden",
              },
            ],
          });
          expect(Number.isFinite(prep.stage4.derived.ac.normal)).toBe(true);
          expect(Number.isFinite(prep.stage4.derived.ac.touch)).toBe(true);
          expect(Number.isFinite(prep.stage4.derived.ac.flatFooted)).toBe(true);
          expect(Number.isFinite(prep.stage4.derived.saves.will)).toBe(true);
          expect(entry.emptyAuraSlugs).toEqual([]);
          expect(entry.invalidRuleErrors).toEqual([]);
        },
      ),
      { baseRuns: 120, fileHint: FILE_HINT },
    );
  });
});
