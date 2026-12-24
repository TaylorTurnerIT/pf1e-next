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

  it("sweeps all 13 compiled packs through ActorPreparationPipeline and writes out/corpus_metamorphic_audit.json", async () => {
    report = await runCorpusMetamorphicSweep({
      outputPath: OUTPUT_REPORT_PATH,
      writeReport: true,
    });

    expect(report.totalPacksLoaded).toBe(13);
    expect(report.counts.mountedEntries).toBe(12782);
    expect(report.counts.manifestTotalValidatedRuleElements).toBe(19542);
    expect(report.counts.loadedRuleElements).toBe(report.counts.manifestTotalValidatedRuleElements);
    expect(report.counts.nestedRulesAudited).toBe(2744);
    expect(report.counts.totalPipelineRuns).toBeGreaterThan(80000);
    expect(report.durationMs).toBeLessThan(30000);
    expect(fs.existsSync(OUTPUT_REPORT_PATH)).toBe(true);

    const parsedOnDisk = JSON.parse(
      fs.readFileSync(OUTPUT_REPORT_PATH, "utf8"),
    ) as CorpusMetamorphicAuditReport;
    expect(parsedOnDisk.original_book_verified).toBe(false);
    expect(parsedOnDisk.totalPacksLoaded).toBe(13);
    expect(parsedOnDisk.counts.loadedRuleElements).toBe(report.counts.loadedRuleElements);
  }, 60000);

  it("Law 1: enforces zero runtime crashes, zero NaN/Infinity values, zero unsupported functions, and tracks real formula defects", () => {
    expect(report.law1FormulaAndRuntime.formulaStringsChecked).toBe(438);
    expect(report.law1FormulaAndRuntime.runtimeErrors).toBe(0);
    expect(report.law1FormulaAndRuntime.nonFiniteValues).toBe(0);
    expect(report.law1FormulaAndRuntime.unsupportedFunctionErrors).toBe(0);
    // Real corpus formula defects surfaced honestly (do NOT weaken/hide — update when fixed):
    // - 2 dice-in-numeric FlatModifiers: item:perilous_gloves ("1d8"), item:torc_of_enmity ("min(20, 1d8)")
    // - 1 non-numeric @size ref: racial_trait:wyrwood:construct:hlqzhv ("min(3, @size - 2) * 10")
    // - 190 unresolved @ rollData refs across 32 unique paths (incl. @cl from nested SpellEffectLink inline rules,
    //   @item.level, @attributes.hd.total, @cha, etc.)
    expect(report.law1FormulaAndRuntime.formulaSyntaxErrors).toBe(2);
    expect(report.law1FormulaAndRuntime.nonNumericAtRefCount).toBe(1);
    expect(report.law1FormulaAndRuntime.unresolvedAtRefCount).toBe(190);
    expect(report.law1FormulaAndRuntime.unresolvedAtRefUnique.length).toBe(32);
    expect(report.law1FormulaAndRuntime.unresolvedAtRefUnique).toContain("cl");
  });

  it("Law 2: records exact dead-selector, silent-no-op, and contextual-gated classifications without hiding findings", () => {
    expect(report.law2SelectorsAndNoOps.uniqueFlatModifierSelectors).toBe(149);
    expect(report.law2SelectorsAndNoOps.flatModifierSelectorInstances).toBe(9164);
    expect(report.law2SelectorsAndNoOps.allDeadSelectorBuckets.length).toBe(80);
    expect(report.law2SelectorsAndNoOps.selectorInstanceClassificationCounts.UNREGISTERED_OR_DEAD_SELECTOR).toBe(1161);
    expect(report.law2SelectorsAndNoOps.otherRuleSelectorsChecked).toBe(220);
    expect(report.law2SelectorsAndNoOps.otherDeadSelectors).toBe(0);
    expect(report.law2SelectorsAndNoOps.deadSelectorsTop25.length).toBe(25);
    expect(report.law2SelectorsAndNoOps.silentNoOpsTop25.length).toBe(25);
    expect(report.law2SelectorsAndNoOps.entryActivationCounts.PRODUCED_EFFECT).toBe(11741);
    expect(report.law2SelectorsAndNoOps.entryActivationCounts.NON_PIPELINE_METADATA_RULE).toBe(556);
    expect(report.law2SelectorsAndNoOps.entryActivationCounts.SILENT_NOOP_WHEN_ACTIVE).toBe(46);
    const totalClassified =
      (report.law2SelectorsAndNoOps.entryActivationCounts.PRODUCED_EFFECT ?? 0)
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
    expect(report.law4AmfAndAbilityType.entriesWithDeclaredAbilityType).toBe(4618);
    expect(report.law4AmfAndAbilityType.suSpSpellEntriesChecked).toBe(3734);
    expect(report.law4AmfAndAbilityType.suSpSpellRulesSuppressed).toBe(6809);
    expect(report.law4AmfAndAbilityType.exemptOrStructuralPreserved).toBe(2);
    expect(report.law4AmfAndAbilityType.exEntriesChecked).toBe(487);
    expect(report.law4AmfAndAbilityType.nullEntriesChecked).toBe(397);
    expect(report.law4AmfAndAbilityType.suSpSpellLeaks).toBe(0);
    expect(report.law4AmfAndAbilityType.exRulesOverSuppressed).toBe(0);
    expect(report.law4AmfAndAbilityType.nullEntriesWithRulesSuppressed).toBe(0);
  });

  it("Law 5: enforces original_book_verified === false and zero legacy Compendium.pf1. UUIDs across all 13 packs", () => {
    expect(report.law5ProvenanceAndUuids.packsChecked).toBe(13);
    expect(report.law5ProvenanceAndUuids.provenanceViolations).toBe(0);
    expect(report.law5ProvenanceAndUuids.legacyPf1UuidViolations).toBe(0);
  });
});
