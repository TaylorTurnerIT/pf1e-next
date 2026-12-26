/**
 * Permanent All-54-Class Normal Operation Vitest Suite (`tests/unit/all54-class-normal-ops.test.ts`).
 *
 * Imports `runAll54ClassAudit` from `tools/class-operation-audit/run-all54-audit.ts` and
 * verifies all 54 unique playable PF1e classes (plus BOTH Vigilante `avenger` and `stalker`
 * specializations = 55 operational profiles) pass all 6 operational checks end-to-end:
 *   1. `BUILDER_CLASSES` + `actor-builder-commit-service.ts` commit/rollback + Prestige CL & Wave A UUIDs
 *   2. Canonical `normalizeClassTag()` <-> real `packs/classes/*.yaml`
 *   3. Full `ActorPreparationPipeline` derivation + mounted `compiled_class_abilities.json`
 *   4. `buildUnifiedStrikes` + `prepareStrikesContext` executable primary strike synthesis
 *   5. Signature class mechanic / toggle / subsystem via real Wave A/B dispatchers
 *   6. Smart Rest recovery plan + Undo snapshot lossless round-trip (0 drift)
 *
 * Provenance: `original_book_verified: false`.
 */

import { beforeAll, describe, expect, it } from "vitest";
import {
  ALL_54_CLASS_PROFILES,
  ALL_54_UNIQUE_CLASS_TAGS,
} from "../../tools/class-operation-audit/all54-class-fixtures";
import {
  runAll54ClassAudit,
  type All54AuditReport,
} from "../../tools/class-operation-audit/run-all54-audit";

describe("All-54-Class Normal Operation Suite (55 Profiles across 54 Unique PF1e Classes)", () => {
  let report: All54AuditReport;

  beforeAll(async () => {
    report = await runAll54ClassAudit();
  }, 150_000);

  it("covers all 54 unique playable PF1e classes (55 operational profiles with Vigilante Avenger + Stalker) and honest provenance", () => {
    expect(ALL_54_UNIQUE_CLASS_TAGS).toHaveLength(54);
    expect(ALL_54_CLASS_PROFILES).toHaveLength(55);
    expect(report.uniqueClassCount).toBe(54);
    expect(report.profileCount).toBe(55);
    expect(report.original_book_verified).toBe(false);

    const byCategory = {
      core: ALL_54_CLASS_PROFILES.filter((p) => p.category === "core"),
      base_alt: ALL_54_CLASS_PROFILES.filter((p) => p.category === "base_alt"),
      unchained: ALL_54_CLASS_PROFILES.filter((p) => p.category === "unchained"),
      hybrid: ALL_54_CLASS_PROFILES.filter((p) => p.category === "hybrid"),
      occult_wilderness: ALL_54_CLASS_PROFILES.filter((p) => p.category === "occult_wilderness"),
      prestige: ALL_54_CLASS_PROFILES.filter((p) => p.category === "prestige"),
    };

    expect(byCategory.core).toHaveLength(11);
    expect(byCategory.base_alt).toHaveLength(11);
    expect(byCategory.unchained).toHaveLength(4);
    expect(byCategory.hybrid).toHaveLength(10);
    expect(byCategory.occult_wilderness).toHaveLength(9); // 8 classes, vigilante avenger + stalker
    expect(byCategory.prestige).toHaveLength(10);

    for (const profile of ALL_54_CLASS_PROFILES) {
      expect(profile.original_book_verified).toBe(false);
    }
  });

  it("differentiates Vigilante Avenger (full BAB = 10 at L10) vs Stalker (3/4 BAB = 7 + Hidden Strike)", () => {
    const avenger = report.results.find((r) => r.profileId === "vigilante_avenger");
    const stalker = report.results.find((r) => r.profileId === "vigilante_stalker");
    expect(avenger).toBeDefined();
    expect(stalker).toBeDefined();
    expect(avenger!.derivedSummary?.bab).toBe(10);
    expect(stalker!.derivedSummary?.bab).toBe(7);
    expect(report.vigilanteDifferentiationOk).toBe(true);
  });

  for (const profile of ALL_54_CLASS_PROFILES) {
    it(`[${profile.category}] ${profile.displayName} (${profile.profileId}) passes all 6 normal operation checks`, () => {
      const entry = report.results.find((r) => r.profileId === profile.profileId);
      expect(entry, `missing audit entry for ${profile.profileId}`).toBeDefined();
      expect(entry!.original_book_verified).toBe(false);

      expect(entry!.checks.builderCommit.errors, `Check 1 (Builder Commit) failed for ${profile.profileId}`).toEqual([]);
      expect(entry!.checks.builderCommit.ok).toBe(true);

      expect(entry!.checks.packYamlNormalization.errors, `Check 2 (Pack YAML & Normalization) failed for ${profile.profileId}`).toEqual([]);
      expect(entry!.checks.packYamlNormalization.ok).toBe(true);

      expect(entry!.checks.pipelineAndAbilities.errors, `Check 3 (Pipeline & Compiled Abilities) failed for ${profile.profileId}`).toEqual([]);
      expect(entry!.checks.pipelineAndAbilities.ok).toBe(true);
      expect(entry!.mountedCompiledAbilityCount).toBeGreaterThanOrEqual(1);

      expect(entry!.checks.primaryStrike.errors, `Check 4 (Primary Strike Synthesis) failed for ${profile.profileId}`).toEqual([]);
      expect(entry!.checks.primaryStrike.ok).toBe(true);

      expect(entry!.checks.signatureMechanic.errors, `Check 5 (Signature Mechanic) failed for ${profile.profileId}`).toEqual([]);
      expect(entry!.checks.signatureMechanic.ok).toBe(true);

      expect(entry!.checks.smartRestUndo.errors, `Check 6 (Smart Rest & Undo Round-Trip) failed for ${profile.profileId}`).toEqual([]);
      expect(entry!.checks.smartRestUndo.ok).toBe(true);

      expect(entry!.ok).toBe(true);
    });
  }

  it("reports 54/54 unique classes and 55/55 operational profiles green", () => {
    expect(report.failedProfiles).toBe(0);
    expect(report.failedUniqueClasses).toBe(0);
    expect(report.passedProfiles).toBe(55);
    expect(report.passedUniqueClasses).toBe(54);
    expect(report.ok).toBe(true);
  });
});
