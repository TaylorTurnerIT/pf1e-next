import { describe, expect, it } from "vitest";
import { resolveBonusLedger } from "../../module/engine/bonus-ledger";
import {
  CORE_LOSE_DEX_STATUS_IDS,
  collectDenyDexCauses,
  effectiveDenyDex,
  flatFootedDeniesDex,
  hasUncannyDodge,
  normalizeDenyDexStatusId,
} from "../../module/engine/deny-dex";
import { RulesBonusLedger } from "../../module/rules/stacking";
import { evaluateFlatModifier } from "../../module/rules/elements/flat-modifier";
import { evaluateStatReplacements } from "../../module/rules/elements/stat-replacement";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import { createRollContext } from "../../module/engine/predicate-evaluator";
import { computeContextualSaveDeltaForActor } from "../../module/combat-next/target-defense-adapter";
import { expectDefectWitness } from "./_defect-witness";

/**
 * Domain L1 — Bonus Algebra, Stacking, Same-Ability Guard, Dex Denial, Contextual Saves & Rule Override.
 * Grounded in formal/PF1e/BonusAlgebra.lean, CegarHardening.lean, CharacterLegality.lean, RuleOverride.lean
 * and Master Spec v2.5 (§1 L1.1–L1.5).
 */
describe("L1 — Bonus Algebra, Stacking & Dex-Denial Invariants", () => {
  describe("L1.1 — Single Canonical Bonus Algebra (BonusAlgebra.lean:110-202, CRACK-06, CRACK-07)", () => {
    it("canonical resolveBonusLedger preserves Lean cross-type non-stacking and cross-stacking same-source semantics", () => {
      // Distinct non-stacking typed bonuses from the SAME source stack (naturalArmor + naturalArmorEnhancement)
      const natRes = resolveBonusLedger("ac", [
        { target: "ac", bonusType: "naturalArmor", value: 2, sourceTag: "feature:dragon-scales" },
        { target: "ac", bonusType: "naturalArmorEnhancement", value: 3, sourceTag: "feature:dragon-scales" },
      ]);
      expect(natRes.total).toBe(5);

      // Same-source stacking types ({dodge, untyped, circumstance, racial}) deduplicate across all 4 types (CRACK-07)
      const cr7Res = resolveBonusLedger("ac", [
        { target: "ac", bonusType: "untyped", value: 4, sourceTag: "feat:same-src" },
        { target: "ac", bonusType: "dodge", value: 3, sourceTag: "feat:same-src" },
      ]);
      expect(cr7Res.total).toBe(4);

      // Inherent +7 clamps to +5 on ability target only
      const inhAbility = resolveBonusLedger("str", [
        { target: "str", bonusType: "inherent", value: 7, sourceTag: "spell:wish" },
      ]);
      expect(inhAbility.total).toBe(5);

      // Penalties: same-source min(-), distinct-source additive, order-independent with positive typed bonuses
      const mixedA = resolveBonusLedger("fort", [
        { target: "fort", bonusType: "morale", value: 3, sourceTag: "spell:heroism" },
        { target: "fort", bonusType: "morale", value: -2, sourceTag: "cond:shaken" },
      ]);
      const mixedB = resolveBonusLedger("fort", [
        { target: "fort", bonusType: "morale", value: -2, sourceTag: "cond:shaken" },
        { target: "fort", bonusType: "morale", value: 3, sourceTag: "spell:heroism" },
      ]);
      expect(mixedA.total).toBe(1);
      expect(mixedB.total).toBe(1);
    });

    it("[L1.1-A] RulesBonusLedger must NOT dedup distinct non-stacking bonus types from the same source", () => {
      const ledger = new RulesBonusLedger();
      ledger.add({
        target: "ac",
        bonusType: "naturalArmor",
        value: 2,
        sourceTag: "feature:dragon-scales",
        sourceLabel: "Dragon Scales (Natural Armor)",
      });
      ledger.add({
        target: "ac",
        bonusType: "naturalArmorEnhancement",
        value: 3,
        sourceTag: "feature:dragon-scales",
        sourceLabel: "Dragon Scales (Enhancement)",
      });
      const resolved = ledger.resolve();
      expect(resolved.totals.get("ac-normal") ?? 0).toBe(5);
    });

    it("[L1.1-B] RulesBonusLedger must allow typedFromAbility deflection and untypedAbilityMod from the same source", () => {
      const ledger = new RulesBonusLedger();
      ledger.add({
        target: "ac",
        bonusType: "deflection",
        value: 4,
        sourceTag: "class:paladin-smite",
        sourceLabel: "Smite Evil",
        abilitySource: "cha",
        abilityDerivation: "typedFromAbility",
      });
      ledger.add({
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "class:paladin-smite",
        sourceLabel: "Cha to AC",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      });
      const resolved = ledger.resolve();
      expect(resolved.totals.get("ac-normal") ?? 0).toBe(8);
    });
  });

  describe("L1.2 — Same-Ability Guard, Core-Normalized DenyDexCauses & Uncanny Dodge", () => {
    it("[L1.2-A] evaluateFlatModifier defaults stacking types with abilitySource to untypedAbilityMod", () => {
      const ctx = createRollContext();
      const evaluated = evaluateFlatModifier(
        {
          key: "FlatModifier",
          selector: "ac",
          value: 4,
          bonusType: "dodge",
          abilitySource: "cha",
          sourceTag: "feat:cha-dodge",
          label: "Cha Dodge",
        },
        ctx,
        {},
      );
      expect(evaluated).toHaveLength(1);
      expect(evaluated[0]!.abilityDerivation).toBe("untypedAbilityMod");
    });

    it("[L1.2-HELPERS] pure deny-dex helpers normalize all 12 core loseDexToAC statuses, preserve independent non-status flags, and enforce Uncanny Dodge exemptions", () => {
      expect(CORE_LOSE_DEX_STATUS_IDS).toHaveLength(12);
      for (const id of CORE_LOSE_DEX_STATUS_IDS) {
        expect(normalizeDenyDexStatusId(id)).toBe(id);
      }
      expect(normalizeDenyDexStatusId("flat-footed")).toBe("flatFooted");
      expect(normalizeDenyDexStatusId("flat_footed")).toBe("flatFooted");
      expect(normalizeDenyDexStatusId("blinded")).toBe("blind");

      // Uncanny Dodge exempts flatFooted and invisible-attacker
      const ffOnly = collectDenyDexCauses({ statusIds: ["flat-footed", "invisible-attacker"] });
      expect(effectiveDenyDex(ffOnly, false)).toBe(true);
      expect(effectiveDenyDex(ffOnly, true)).toBe(false);
      expect(flatFootedDeniesDex(ffOnly, true)).toBe(false);

      // Uncanny Dodge does NOT exempt blind, cowering, pinned, stunned, helpless, etc.
      for (const nonExempt of ["blind", "cowering", "dying", "helpless", "paralyzed", "petrified", "pinned", "sleep", "stable", "stunned", "unconscious", "feinted"] as const) {
        const set = collectDenyDexCauses({ statusIds: [nonExempt] });
        expect(effectiveDenyDex(set, true)).toBe(true);
        expect(flatFootedDeniesDex(set, true)).toBe(true);
      }

      // Independent non-status loseDexToAC flag survives even when flatFooted is also active
      const ffPlusBuff = collectDenyDexCauses({
        statusIds: ["flatFooted"],
        hasNonStatusLoseDexFlag: true,
      });
      expect(ffPlusBuff.has("flatFooted")).toBe(true);
      expect(ffPlusBuff.has("other")).toBe(true);
      expect(effectiveDenyDex(ffPlusBuff, true)).toBe(true);
      expect(flatFootedDeniesDex(ffPlusBuff, true)).toBe(true);

      // Shared hasUncannyDodge detects active feature item OR roll option
      expect(hasUncannyDodge(["self:feature:uncanny-dodge"])).toBe(true);
      expect(hasUncannyDodge({ items: [{ name: "Uncanny Dodge", isActive: true }] })).toBe(true);
      expect(hasUncannyDodge({ items: [{ name: "Uncanny Dodge", isActive: false }] })).toBe(false);
    });

    it("[L1.2-B] pipeline registers base AC ability contribution in untypedAbilityMod bucket (no double Dex)", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-l12b",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 10, dex: 18, con: 10, int: 10, wis: 10, cha: 10 },
        baseRollContext: createRollContext(),
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: 4,
            bonusType: "untyped",
            abilitySource: "dex",
            abilityDerivation: "untypedAbilityMod",
            sourceTag: "feature:extra-dex-to-ac",
            label: "Extra Dex to AC",
          },
        ],
      });
      // Base 10 + Dex 4 = 14 (untyped Dex bonus must NOT double-stack to 18)
      expectDefectWitness(prepared.stage4.derived.ac.normal, 14, 18, "L1.2-B");
    });

    it("[L1.2-C] Uncanny Dodge retains positive Dex and Dodge while flat-footed in pipeline", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-l12c",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 10 },
        bab: 5,
        conditions: ["flat-footed"],
        baseRollContext: createRollContext(["self:feature:uncanny-dodge"]),
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: 1,
            bonusType: "dodge",
            sourceTag: "feat:dodge",
            label: "Dodge",
          },
        ],
      });
      expectDefectWitness(
        {
          acNormal: prepared.stage4.derived.ac.normal,
          acFlatFooted: prepared.stage4.derived.ac.flatFooted,
          cmd: prepared.stage4.derived.cmd.total,
          hasDeniedDexOpt: prepared.stage1.activeOptions.has("self:denied-dex"),
        },
        {
          acNormal: 15,
          acFlatFooted: 15,
          cmd: 22,
          hasDeniedDexOpt: false,
        },
        {
          acNormal: 10,
          acFlatFooted: 10,
          cmd: 17,
          hasDeniedDexOpt: true,
        },
        "L1.2-C",
      );
    });

    it("Uncanny Dodge + blinded boundary still denies Dex and Dodge in pipeline", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-l12-blind",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 10 },
        bab: 5,
        conditions: ["blinded"],
        baseRollContext: createRollContext(["self:feature:uncanny-dodge"]),
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: 1,
            bonusType: "dodge",
            sourceTag: "feat:dodge",
            label: "Dodge",
          },
        ],
      });
      // Blinded also applies -2 AC penalty: 10 - 2 = 8 (Dex +4 and Dodge +1 denied)
      expect(prepared.stage4.derived.ac.normal).toBe(8);
    });

    it("[L1.2-E] Helpless sets effective Dex to 0 (-5 modifier) instead of clamping at 0", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-l12e-helpless",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 10, dex: 16, con: 10, int: 10, wis: 10, cha: 10 },
        bab: 3,
        conditions: ["helpless"],
        baseRollContext: createRollContext(),
        rules: [],
      });
      // Effective Dex 0 (-5 mod): AC = 10 + (-5) = 5; currently pipeline clamps min(0, +3) = 0 -> AC 10
      expectDefectWitness(prepared.stage4.derived.ac.normal, 5, 10, "L1.2-E");
    });
  });

  describe("L1.3 — Contextual Save Delta Owned by Effective Native Save Baseline", () => {
    it("[L1.3-A] Heroism (+2 morale in actor.changes) + Aura of Courage (+4 morale vs fear) yields +2 delta, not +4", () => {
      const actor = {
        id: "actor-l13a",
        system: {
          attributes: {
            savingThrows: {
              fort: { total: 5 },
              ref: { total: 5 },
              will: { total: 7 },
            },
          },
        },
        changes: [
          {
            id: "chg-heroism",
            target: "allSavingThrows",
            type: "morale",
            operator: "add",
            value: 2,
            isActive: true,
            document: { uuid: "Actor.a1.Item.heroism" },
          },
        ],
        flags: {
          "pf1-next": {
            auraRules: [
              {
                key: "FlatModifier",
                selector: "will",
                bonusType: "morale",
                value: 4,
                sourceTag: "aura:courage",
                label: "Aura of Courage",
                deferred: true,
                predicate: ["save:against:fear"],
              },
            ],
          },
        },
      };
      const delta = computeContextualSaveDeltaForActor(actor, "will", {
        descriptors: ["fear"],
      });
      expectDefectWitness(delta, 2, 4, "L1.3-A");
    });
  });

  describe("L1.5 — Specificity-Tier Conflict Ambiguity (RuleOverride.lean:81-121)", () => {
    it("[L1.5-A] evaluateStatReplacements emits explicit outcome: 'ambiguous-gm-ruling' on same-tier conflict", () => {
      const res = evaluateStatReplacements(
        [
          {
            key: "StatReplacement",
            target: "ac:dex",
            replacesAbility: "dex",
            withAbility: "cha",
            mode: "replace",
            sourceTag: "oracle:sidestep-secret",
            label: "Sidestep Secret",
            specificityTier: 3,
          },
          {
            key: "StatReplacement",
            target: "ac:dex",
            replacesAbility: "dex",
            withAbility: "wis",
            mode: "replace",
            sourceTag: "monk:custom-wis-replace",
            label: "Custom Wis Replace",
            specificityTier: 3,
          },
        ],
        { str: 0, dex: 2, con: 0, int: 0, wis: 4, cha: 4 },
        createRollContext(),
      );
      expect(res.ambiguities).toHaveLength(1);
      expect(res.outcome).toBe("ambiguous-gm-ruling");
    });
  });
});
