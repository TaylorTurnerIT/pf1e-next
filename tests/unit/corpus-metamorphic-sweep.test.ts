/**
 * Automated Regression & Audit Test for Track 3:
 * Corpus-Wide Mount, No-Op, Reversibility & AMF Metamorphic Sweep.
 *
 * Executes the full 13-pack sweep via `runCorpusMetamorphicSweep()`,
 * persists `out/corpus_metamorphic_audit.json`, and asserts hard invariants
 * while honestly surfacing real dead-selector, silent-no-op, formula, and
 * AMF findings for triage.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import {
  runCorpusMetamorphicSweep,
  type CorpusMetamorphicAuditReport,
} from "../../tools/corpus-audit/sweep";

const OUTPUT_REPORT_PATH = path.resolve(
  import.meta.dirname,
  "../../out/corpus_metamorphic_audit.json",
);

describe("Corpus-Wide Mount, No-Op, Reversibility & AMF Metamorphic Sweep", () => {
  let report: CorpusMetamorphicAuditReport;

  it("sweeps all 15 compiled packs through ActorPreparationPipeline and writes out/corpus_metamorphic_audit.json", async () => {
    report = await runCorpusMetamorphicSweep({
      outputPath: OUTPUT_REPORT_PATH,
      writeReport: true,
    });

    expect(report.totalPacksLoaded).toBe(15);
    expect(report.counts.mountedEntries).toBe(13880);
    expect(report.counts.manifestTotalValidatedRuleElements).toBe(19018);
    expect(report.counts.loadedRuleElements).toBe(report.counts.manifestTotalValidatedRuleElements);
    expect(report.counts.nestedRulesAudited).toBe(2659);
    expect(report.counts.totalPipelineRuns).toBeGreaterThan(80000);
    const maxDurationMs = process.env.CI ? 120_000 : 30_000;
    expect(report.durationMs).toBeLessThan(maxDurationMs);
    expect(fs.existsSync(OUTPUT_REPORT_PATH)).toBe(true);

    const parsedOnDisk = JSON.parse(
      fs.readFileSync(OUTPUT_REPORT_PATH, "utf8"),
    ) as CorpusMetamorphicAuditReport;
    expect(parsedOnDisk.original_book_verified).toBe(false);
    expect(parsedOnDisk.totalPacksLoaded).toBe(15);
    expect(parsedOnDisk.counts.loadedRuleElements).toBe(report.counts.loadedRuleElements);
  }, 150_000);

  it("Law 1: enforces zero runtime crashes, zero NaN/Infinity values, zero unsupported functions, and zero unresolved @refs", () => {
    expect(report.law1FormulaAndRuntime.formulaStringsChecked).toBe(457);
    expect(report.law1FormulaAndRuntime.runtimeErrors).toBe(0);
    expect(report.law1FormulaAndRuntime.nonFiniteValues).toBe(0);
    expect(report.law1FormulaAndRuntime.unsupportedFunctionErrors).toBe(0);
    // Wave 14: fixed Martial Dominance (@skills.int.rank), companion SR (@classes.familiar.level),
    // and rejected 3 actor-external unresolvable @refs at compile time (4 -> 0).
    expect(report.law1FormulaAndRuntime.formulaSyntaxErrors).toBe(0);
    expect(report.law1FormulaAndRuntime.nonNumericAtRefCount).toBe(0);
    expect(report.law1FormulaAndRuntime.unresolvedAtRefCount).toBe(0);
    expect(report.law1FormulaAndRuntime.unresolvedAtRefUnique).toEqual([]);
  });

  it("Law 2: records exact dead-selector, silent-no-op, mechanical-delta vs roll-option-only, and contextual-gated classifications", () => {
    expect(report.law2SelectorsAndNoOps.uniqueFlatModifierSelectors).toBe(151);
    expect(report.law2SelectorsAndNoOps.flatModifierSelectorInstances).toBe(7992);
    expect(report.law2SelectorsAndNoOps.allDeadSelectorBuckets.length).toBe(31);
    expect(report.law2SelectorsAndNoOps.selectorInstanceClassificationCounts.UNREGISTERED_OR_DEAD_SELECTOR).toBe(76);
    expect(report.law2SelectorsAndNoOps.otherRuleSelectorsChecked).toBe(270);
    expect(report.law2SelectorsAndNoOps.otherDeadSelectors).toBe(0);
    expect(report.law2SelectorsAndNoOps.deadSelectorsTop25.length).toBe(25);
    expect(report.law2SelectorsAndNoOps.silentNoOpsTop25.length).toBe(1);
    // Wave 14 + Wave A (10 Prestige packs + curated class abilities + canonical Unchained normalization):
    expect(report.law2SelectorsAndNoOps.entryActivationCounts.PRODUCED_MECHANICAL_DELTA).toBe(5499);
    expect(report.law2SelectorsAndNoOps.entryActivationCounts.METADATA_ROLL_OPTION_ONLY).toBe(5954);
    expect(report.law2SelectorsAndNoOps.entryActivationCounts.NON_PIPELINE_METADATA_RULE).toBe(575);
    expect(report.law2SelectorsAndNoOps.entryActivationCounts.SILENT_NOOP_WHEN_ACTIVE).toBe(1);
    const totalClassified =
      (report.law2SelectorsAndNoOps.entryActivationCounts.PRODUCED_MECHANICAL_DELTA ?? 0)
      + (report.law2SelectorsAndNoOps.entryActivationCounts.METADATA_ROLL_OPTION_ONLY ?? 0)
      + (report.law2SelectorsAndNoOps.entryActivationCounts.SILENT_NOOP_WHEN_ACTIVE ?? 0)
      + (report.law2SelectorsAndNoOps.entryActivationCounts.EXPECTED_CONTEXTUAL_GATED ?? 0)
      + (report.law2SelectorsAndNoOps.entryActivationCounts.NON_PIPELINE_METADATA_RULE ?? 0);
    expect(totalClassified).toBe(report.counts.mountedEntries);
  });

  it("Law 3: guarantees 100% exact round-trip reversibility, Stage 5 non-mutation, and immutable baseRollContext", () => {
    expect(report.law3Reversibility.entriesChecked).toBe(report.counts.mountedEntries);
    expect(report.law3Reversibility.entriesFailed).toBe(0);
    expect(report.law3Reversibility.entriesPassed).toBe(report.law3Reversibility.entriesChecked);
    expect(report.law3Reversibility.stage5NonMutationChecked).toBe(report.counts.mountedEntries);
    expect(report.law3Reversibility.stage5NonMutationFailed).toBe(0);
    expect(report.law3Reversibility.baseContextUnmutated).toBe(true);
  });

  it("Law 4: checks AMF suppression across all abilityType-declared entries (Su/Sp/spell vs Ex vs null)", () => {
    expect(report.law4AmfAndAbilityType.monsterCatalogMetadataCount).toBe(430);
    expect(report.law4AmfAndAbilityType.entriesWithDeclaredAbilityType).toBe(4761);
    expect(report.law4AmfAndAbilityType.suSpSpellEntriesChecked).toBe(3804);
    expect(report.law4AmfAndAbilityType.suSpSpellRulesSuppressed).toBe(6902);
    expect(report.law4AmfAndAbilityType.exemptOrStructuralPreserved).toBe(2);
    expect(report.law4AmfAndAbilityType.exEntriesChecked).toBe(537);
    expect(report.law4AmfAndAbilityType.nullEntriesChecked).toBe(420);
    expect(report.law4AmfAndAbilityType.suSpSpellLeaks).toBe(0);
    expect(report.law4AmfAndAbilityType.exRulesOverSuppressed).toBe(0);
    expect(report.law4AmfAndAbilityType.nullEntriesWithRulesSuppressed).toBe(0);
  });

  it("Law 5: enforces original_book_verified === false and zero legacy Compendium.pf1. UUIDs across all 15 packs", () => {
    expect(report.law5ProvenanceAndUuids.packsChecked).toBe(15);
    expect(report.law5ProvenanceAndUuids.provenanceViolations).toBe(0);
    expect(report.law5ProvenanceAndUuids.legacyPf1UuidViolations).toBe(0);
  });

  it("verifies P1 pipeline rollData paths, alias deduplication, Stage-4 derived totals, and curated class-ability gates", async () => {
    const { createActorPreparationPipeline } = await import("../../module/rules/pipeline");
    const pipeline = createActorPreparationPipeline();
    const packsDir = path.resolve(import.meta.dirname, "../../packs/next-overrides");
    const itemRules = JSON.parse(fs.readFileSync(path.join(packsDir, "compiled_item_rules.json"), "utf8")) as {
      items: { id: string }[];
    };
    const traitRules = JSON.parse(fs.readFileSync(path.join(packsDir, "compiled_trait_rules.json"), "utf8")) as {
      traits: { traitId: string }[];
      racialTraits: { traitId: string }[];
    };
    const classAbilitiesPack = JSON.parse(fs.readFileSync(path.join(packsDir, "compiled_class_abilities.json"), "utf8")) as {
      classAbilities: { id: string; rules: import("../../module/engine/types").PF1RuleElementSource[] }[];
    };

    // 1. Zero duplicate IDs in compiled item rules and trait rules packs
    const itemIds = new Set(itemRules.items.map((x) => x.id));
    expect(itemIds.size).toBe(itemRules.items.length);
    const traitIds = new Set(traitRules.traits.map((x) => x.traitId));
    expect(traitIds.size).toBe(traitRules.traits.length);
    const racialIds = new Set(traitRules.racialTraits.map((x) => x.traitId));
    expect(racialIds.size).toBe(traitRules.racialTraits.length);

    // 2. Stage-3 numeric @size / @item.level / @cl / @cha / @tier / @attributes.hd.total / @attributes.speed.land.base
    //    + Stage-4 derived totals + single-key stacking across aliases
    const prep = pipeline.prepare({
      actorId: "p1-verify",
      rulesetVariant: "paizo_1pp",
      baseSize: "lg", // index 5 -> min(3, 5-2)*10 = 30
      level: 10,
      bab: 10,
      casterLevel: 8,
      mythicTier: 3,
      speeds: { land: 30 },
      baseAbilities: { str: 14, dex: 12, con: 10, int: 10, wis: 10, cha: 18 },
      baseRollContext: { options: new Set(), values: new Map() },
      rules: [
        { key: "FlatModifier", selector: "hp-max", value: "min(3, @size - 2) * 10", bonusType: "untyped", sourceTag: "test:size" },
        { key: "FlatModifier", selector: "cl", value: 2, bonusType: "trait", sourceTag: "test:cl1" },
        { key: "FlatModifier", selector: "caster-level", value: 1, bonusType: "trait", sourceTag: "test:cl2" },
        { key: "FlatModifier", selector: "concentration", value: "@tier", bonusType: "untyped", sourceTag: "test:conc" },
        { key: "FlatModifier", selector: "spell-dc", value: 1, bonusType: "untyped", sourceTag: "test:dc" },
        { key: "FlatModifier", selector: "dc:school:enc", value: 2, bonusType: "untyped", sourceTag: "test:dc-enc" },
        { key: "FlatModifier", selector: "sr", value: "10 + @cl", bonusType: "untyped", sourceTag: "test:sr" },
        { key: "FlatModifier", selector: "fast-healing", value: 5, bonusType: "untyped", sourceTag: "test:fh" },
        { key: "FlatModifier", selector: "bonus-feats", value: 1, bonusType: "untyped", sourceTag: "test:bf" },
        { key: "FlatModifier", selector: "bonus-skill-ranks", value: "@attributes.hd.total", bonusType: "untyped", sourceTag: "test:bsr" },
        { key: "FlatModifier", selector: "speed:land", value: "min(@attributes.speed.land.base, 30)", bonusType: "enhancement", sourceTag: "test:spd" },
        { key: "FlatModifier", selector: "sense:darkvision", value: 60, bonusType: "untyped", sourceTag: "test:dv" },
        { key: "FlatModifier", selector: "ability-check:all", value: -2, bonusType: "penalty", sourceTag: "test:ac-all" },
        { key: "FlatModifier", selector: "ability-check:cha", value: "@cha", bonusType: "untyped", sourceTag: "test:ac-cha" },
        { key: "FlatModifier", selector: "skill:per", value: 4, bonusType: "competence", sourceTag: "test:per1" },
        { key: "FlatModifier", selector: "skill:perception", value: 2, bonusType: "competence", sourceTag: "test:per2" },
        { key: "FlatModifier", selector: "hp-temp", value: 10, bonusType: "untyped", sourceTag: "test:thp" },
      ],
    });
    const d = prep.stage4.derived;
    expect(d.hp.maxBonus).toBe(30);
    expect(d.hp.fastHealing).toBe(5);
    expect(d.sr).toBe(18);
    expect(d.bonusFeats).toBe(1);
    expect(d.bonusSkillRanks).toBe(10);
    // Same trait bonus on cl (2) and caster-level (1) MUST NOT stack (max = 2)
    expect(d.spellcasting.casterLevelBonus).toBe(2);
    expect(d.spellcasting.casterLevel).toBe(10);
    expect(d.spellcasting.concentrationBonus).toBe(3);
    expect(d.spellcasting.spellDcBonus).toBe(1);
    expect(d.spellcasting.dcBySchool.enc).toBe(2);
    expect(d.speed.land).toBe(60);
    expect(d.senses.darkvision).toBe(60);
    expect(d.abilityChecks.all).toBe(-2);
    expect(d.abilityChecks.str).toBe(0); // +2 str mod - 2 all
    expect(d.abilityChecks.cha).toBe(6); // +4 cha mod - 2 all + 4 (@cha)
    // Same competence bonus on skill:per (4) and skill:perception (2) MUST NOT stack (max = 4)
    expect(prep.stage3.totals.get("skill:perception")).toBe(4);
    expect(prep.stage3.totals.get("skill:per")).toBe(4);
    expect(prep.stage3.totals.get("temp-hp")).toBe(10);
    expect(prep.stage3.totals.get("hp-temp")).toBe(10);

    // 3. Curated class-ability semantic-delta fixes (positive + negative boundaries)
    const caById = new Map(classAbilitiesPack.classAbilities.map((e) => [e.id, e]));
    const feralMutagen = caById.get("4R0YV2SQZvZWsjoV")!;
    const fmOff = pipeline.prepare({
      actorId: "alc-off",
      rulesetVariant: "paizo_1pp",
      level: 4,
      classes: { alchemist: 4 },
      rules: feralMutagen.rules,
      baseRollContext: { options: new Set(), values: new Map() },
      rollOptionToggles: { "self:mode:mutagen": false },
    });
    expect(fmOff.stage3.totals.get("skill:intimidate") ?? 0).toBe(0);
    const fmOn = pipeline.prepare({
      actorId: "alc-on",
      rulesetVariant: "paizo_1pp",
      level: 4,
      classes: { alchemist: 4 },
      rules: feralMutagen.rules,
      baseRollContext: { options: new Set(["self:mode:mutagen"]), values: new Map() },
    });
    expect(fmOn.stage3.totals.get("skill:intimidate")).toBe(2);

    const divineGrace = caById.get("eYuNS8kf9Z3V6kjO")!;
    const dg1 = pipeline.prepare({
      actorId: "pal-1",
      rulesetVariant: "paizo_1pp",
      level: 1,
      classes: { paladin: 1 },
      baseAbilities: { cha: 18 },
      rules: divineGrace.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(dg1.stage4.derived.saves.fort).toBe(0);
    const dg2 = pipeline.prepare({
      actorId: "pal-2",
      rulesetVariant: "paizo_1pp",
      level: 2,
      classes: { paladin: 2 },
      baseAbilities: { cha: 18 },
      rules: divineGrace.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(dg2.stage4.derived.saves.fort).toBe(4);

    const auraRight = caById.get("iFq0EX4yovswIox9")!;
    const ar16 = pipeline.prepare({
      actorId: "pal-16",
      rulesetVariant: "paizo_1pp",
      level: 16,
      classes: { paladin: 16 },
      rules: auraRight.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(ar16.stage4.derived.defenses.dr).toHaveLength(0);
    expect(ar16.stage4.derived.auras).toHaveLength(0);
    const ar17 = pipeline.prepare({
      actorId: "pal-17",
      rulesetVariant: "paizo_1pp",
      level: 17,
      classes: { paladin: 17 },
      rules: auraRight.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(ar17.stage4.derived.defenses.dr).toHaveLength(1);
    expect(ar17.stage4.derived.defenses.dr[0]?.value).toBe(5);
    expect(ar17.stage4.derived.auras).toHaveLength(1);
  });
});
