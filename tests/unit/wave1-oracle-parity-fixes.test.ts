/**
 * Wave 1 — PF1e-Next Core Oracle Parity & Unmasked Differential Harness Regression Suite.
 *
 * Covers every Wave 1 RAW fix with paired negative traps and positive boundary checks:
 * 1. Tiny / Diminutive / Fine CMB uses Dex instead of Str (CRB p. 198).
 * 2. Non-canonical bonusType aliases normalized before Touch AC / CMD checks (CRB pp. 179, 199).
 * 3. Unified CMD AC projection across BonusLedger and RulesBonusLedger (CRB p. 199).
 * 4. Shadow Magic illegal slot > 9 / rod zero-EV, maxTraitReducer cap, and numeric guards.
 * 5. Mirror Image vs invisible/hidden target (CRB p. 314) & Blink/Blindsight/Concealment (CRB p. 249).
 * 6. ActorPF token-scoped AMF suppression of legacy magical `system.changes` (CRB pp. 241-242).
 * 7. Unmasked pure-TS differential evaluator assertions (`tools/differential-fuzzer/evaluators.mjs`).
 *
 * Provenance: original_book_verified: false.
 */

import { describe, expect, it } from "vitest";

import * as engineNs from "../../module/engine/index";
import * as rulesNs from "../../module/rules/index";
import * as combatNs from "../../module/combat-next/index";
import * as uxNs from "../../module/ux-next/index";
// @ts-expect-error -- JS differential fuzzer evaluator module without .d.ts declarations
import { evaluateCasePureTs } from "../../tools/differential-fuzzer/evaluators.mjs";
import { installFoundryModuleShims } from "../invariants/_foundry-stub";

const pf1eNextNs = { engine: engineNs, rules: rulesNs, combat: combatNs, ux: uxNs };

describe("Wave 1 — Core Oracle Parity & Unmasked Differential Harness Fixes", () => {
  describe("1. Tiny/Diminutive/Fine CMB uses Dex instead of Str (CRB p. 198)", () => {
    it("uses Dexterity modifier for Fine, Diminutive, and Tiny creatures in ActorPreparationPipeline", () => {
      const pipeline = rulesNs.createActorPreparationPipeline();
      const baseAbilities = { str: 8, dex: 18, con: 10, int: 10, wis: 10, cha: 10 }; // Str -1, Dex +4

      const tiny = pipeline.prepare({
        actorId: "tiny-cmb",
        rulesetVariant: "paizo_1pp",
        baseAbilities,
        baseSize: "tiny",
        bab: 4,
        rules: [],
        baseRollContext: engineNs.createRollContext(),
      });
      // Counterexample from Wave 1 audit: BAB +4 + Dex +4 + Tiny sizeSpecialMod (-2) = +6 (NOT +1 from Str)
      expect(tiny.stage4.derived.cmb).toBe(6);

      const dim = pipeline.prepare({
        actorId: "dim-cmb",
        rulesetVariant: "paizo_1pp",
        baseAbilities,
        baseSize: "dim",
        bab: 4,
        rules: [],
        baseRollContext: engineNs.createRollContext(),
      });
      // BAB +4 + Dex +4 + Diminutive (-4) = +4
      expect(dim.stage4.derived.cmb).toBe(4);

      const fine = pipeline.prepare({
        actorId: "fine-cmb",
        rulesetVariant: "paizo_1pp",
        baseAbilities,
        baseSize: "fine",
        bab: 4,
        rules: [],
        baseRollContext: engineNs.createRollContext(),
      });
      // BAB +4 + Dex +4 + Fine (-8) = 0
      expect(fine.stage4.derived.cmb).toBe(0);

      // Positive boundary: Small and Medium creatures still use Strength (-1)
      const small = pipeline.prepare({
        actorId: "sm-cmb",
        rulesetVariant: "paizo_1pp",
        baseAbilities,
        baseSize: "sm",
        bab: 4,
        rules: [],
        baseRollContext: engineNs.createRollContext(),
      });
      expect(small.stage4.derived.cmb).toBe(2); // 4 + (-1) + (-1)

      // Explicit StatReplacement override still takes precedence over Tiny Dex default
      const tinyOverride = pipeline.prepare({
        actorId: "tiny-cmb-override",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { ...baseAbilities, int: 22 }, // Int +6
        baseSize: "tiny",
        bab: 4,
        rules: [{
          key: "StatReplacement",
          target: "cmb",
          replacesAbility: "str",
          withAbility: "int",
          mode: "replace",
          sourceTag: "feat:custom-int-cmb",
          label: "Int to CMB",
        }],
        baseRollContext: engineNs.createRollContext(),
      });
      expect(tinyOverride.stage4.derived.cmb).toBe(8); // 4 + 6 - 2
    });

    it("uses Dexterity in BaseCharacterModel.prepareCMB() for size <= 2 unless explicitly overridden", async () => {
      const restore = installFoundryModuleShims();
      try {
        (globalThis as Record<string, any>).pf1 = {
          ...(globalThis as Record<string, any>).pf1,
          config: {
            ...((globalThis as Record<string, any>).pf1?.config ?? {}),
            sizeSpecialMods: { fine: -8, dim: -4, tiny: -2, sm: -1, med: 0, lg: 1, huge: 2, grg: 4, col: 8 },
          },
        };
        // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
        const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

        const makeModel = (sizeIndex: number, sourceCmbAbility?: string | null) => ({
          _source: { attributes: sourceCmbAbility !== undefined ? { cmbAbility: sourceCmbAbility } : {} },
          abilities: { str: { mod: -1 }, dex: { mod: 4 }, int: { mod: 6 } },
          traits: { size: { value: sizeIndex } },
          attributes: {
            attack: { shared: 4, general: 0 },
            cmbAbility: sourceCmbAbility ?? "str",
            cmb: { bonus: 0, total: 0 },
          },
        });

        const tiny = makeModel(2);
        BaseCharacterModel.prototype.prepareCMB.call(tiny);
        expect(tiny.attributes.cmbAbility).toBe("dex");
        expect(tiny.attributes.cmb.total).toBe(6); // 4 + 4 - 2

        const small = makeModel(3);
        BaseCharacterModel.prototype.prepareCMB.call(small);
        expect(small.attributes.cmbAbility).toBe("str");
        expect(small.attributes.cmb.total).toBe(2); // 4 + (-1) - 1

        // Explicit source override ("str" or "int") is preserved even for Tiny creatures
        const tinyExplicitStr = makeModel(2, "str");
        BaseCharacterModel.prototype.prepareCMB.call(tinyExplicitStr);
        expect(tinyExplicitStr.attributes.cmbAbility).toBe("str");
        expect(tinyExplicitStr.attributes.cmb.total).toBe(1); // 4 + (-1) - 2
      } finally {
        restore();
      }
    });
  });

  describe("2. Non-canonical bonusType aliases excluded from Touch AC & CMD", () => {
    it("normalizes bonusType aliases before Touch AC exclusion in projectTargetSelectors, evaluateFlatModifier, and pipeline", () => {
      const ctx = engineNs.createRollContext();
      const variants = [
        "naturalarmorenhancement",
        "Natural Armor Enhancement",
        "natural_armor",
        "natural",
        "armor_enhancement",
        "shieldenhancement",
      ];
      for (const rawType of variants) {
        const evaluated = rulesNs.evaluateFlatModifier(
          {
            key: "FlatModifier",
            selector: "ac",
            value: 3,
            bonusType: rawType as any,
            sourceTag: `test:${rawType}`,
            label: rawType,
          },
          ctx,
          {},
        );
        expect(evaluated).toHaveLength(1);
        const projected = rulesNs.projectTargetSelectors(evaluated[0]!);
        const targets = projected.map((p) => p.target);
        expect(targets).toContain("ac-normal");
        expect(targets).toContain("ac-ff");
        expect(targets).not.toContain("ac-touch");
        expect(targets).not.toContain("cmd");
      }

      // Direct projectTargetSelectors call with unnormalized bonusType must also exclude ac-touch
      const directProjected = rulesNs.projectTargetSelectors({
        target: "ac",
        value: 3,
        bonusType: "naturalarmorenhancement" as any,
        sourceTag: "buff:barkskin",
        sourceLabel: "Barkskin",
      });
      expect(directProjected.map((p) => p.target)).not.toContain("ac-touch");

      // Full pipeline check: +3 naturalarmorenhancement raises Normal AC to 13, keeps Touch AC at 10
      const pipeline = rulesNs.createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "touch-alias-test",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        rules: [{
          key: "FlatModifier",
          selector: "ac",
          value: 3,
          bonusType: "naturalarmorenhancement" as any,
          sourceTag: "spell:barkskin",
          label: "Barkskin",
        }],
        baseRollContext: ctx,
      });
      expect(prepared.stage4.derived.ac.normal).toBe(13);
      expect(prepared.stage4.derived.ac.touch).toBe(10);
      expect(prepared.stage4.derived.cmd.total).toBe(10);
    });
  });

  describe("3. Unified CMD AC projection across BonusLedger and RulesBonusLedger (CRB p. 199)", () => {
    it("excludes negative size AC modifiers, supports cmd-ff, and enforces strict CRB p. 199 8 AC bonus types", () => {
      const entries: engineNs.BonusLedgerEntry[] = [
        { target: "ac", bonusType: "size", value: -1, sourceTag: "size:large" },
        { target: "ac", bonusType: "penalty", value: -2, sourceTag: "cond:blinded" },
        { target: "ac", bonusType: "deflection", value: 2, sourceTag: "item:ring" },
        { target: "ac", bonusType: "dodge", value: 1, sourceTag: "feat:dodge" },
        { target: "ac", bonusType: "racial", value: 2, sourceTag: "race:bonus" },
        { target: "ac", bonusType: "untyped", value: 4, sourceTag: "class:ability_a", abilitySource: "wis" },
        { target: "cmd", bonusType: "circumstance", value: 3, sourceTag: "feat:cmd_circ" },
      ];

      // BonusLedger: CMD gets +2 deflection + 1 dodge + 3 cmd circumstance - 2 blinded = +4
      // Excludes: -1 size, +2 racial, +4 generic untyped Wis!
      const blCmd = engineNs.resolveBonusLedger("cmd", entries, { projectAcToCmd: true });
      expect(blCmd.total).toBe(4);

      // BonusLedger cmd-ff: strips +1 dodge, retains +2 deflection + 3 cmd circumstance - 2 blinded = +3
      const blCmdFf = engineNs.resolveBonusLedger("cmd-ff", entries, { projectAcToCmd: true });
      expect(blCmdFf.total).toBe(3);

      // BonusLedger cmd-ff with Uncanny Dodge retains +1 dodge => +4
      const blCmdFfUd = engineNs.resolveBonusLedger("cmd-ff", entries, {
        projectAcToCmd: true,
        hasUncannyDodge: true,
      });
      expect(blCmdFfUd.total).toBe(4);

      // RulesBonusLedger produces IDENTICAL totals for both cmd and cmd-ff!
      const rbl = new rulesNs.RulesBonusLedger();
      for (const e of entries) {
        rbl.add({
          target: e.target,
          value: e.value,
          bonusType: e.bonusType as engineNs.PF1BonusType,
          sourceTag: e.sourceTag,
          sourceLabel: e.sourceTag,
          ...(e.abilitySource ? { abilitySource: e.abilitySource } : {}),
        });
      }
      const rblRes = rbl.resolve();
      expect(rblRes.totals.get("cmd")).toBe(blCmd.total);
      expect(rblRes.totals.get("cmd-ff")).toBe(blCmdFf.total);
    });
  });

  describe("4. Shadow Magic zero-EV on illegal casts, maxTraitReducer cap, and numeric guards", () => {
    it("returns 0 EV and 0 floor for illegal slot > 9 and illegal metamagic rod usage", () => {
      const slot10 = engineNs.evaluateShadowCast({
        spellKey: "shades",
        targetWillMod: 10,
        baseValue: 50,
        solidShadows: true,
        metamagicRod: false,
        metamagicReducer: 0,
      });
      expect(slot10.legal).toBe(false);
      expect(slot10.effectiveSlotLevel).toBe(10);
      expect(slot10.expectedValue).toBe(0);
      expect(slot10.disbelievedFloorValue).toBe(0);
      expect(slot10.breakEvenVersatilityFactor).toBe(Number.POSITIVE_INFINITY);

      // Depleted rod (0 charges) is illegal with 0 EV
      const depletedRod = engineNs.evaluateShadowCast({
        spellKey: "shadow_conjuration",
        targetWillMod: 8,
        baseValue: 30,
        solidShadows: true,
        metamagicRod: true,
        metamagicRodTier: "normal",
        metamagicRodCharges: 0,
      });
      expect(depletedRod.legal).toBe(false);
      expect(depletedRod.expectedValue).toBe(0);
      expect(depletedRod.disbelievedFloorValue).toBe(0);

      // Wrong-tier rod (lesser max L3 on L4 Shadow Conjuration) is illegal with 0 EV
      const wrongTierRod = engineNs.evaluateShadowCast({
        spellKey: "shadow_conjuration",
        targetWillMod: 8,
        baseValue: 30,
        solidShadows: true,
        metamagicRod: true,
        metamagicRodTier: "lesser",
        metamagicRodCharges: 3,
      });
      expect(wrongTierRod.legal).toBe(false);
      expect(wrongTierRod.expectedValue).toBe(0);

      // effectiveShadowSlotLevel enforces maxTraitReducer = 1 for spellLevel > 3
      expect(
        engineNs.effectiveShadowSlotLevel({
          spellKey: "shades",
          solidShadows: true,
          extraMetamagicAdjustment: 2,
          metamagicReducer: 3,
        }),
      ).toBe(11); // 9 + (1 + 2 - min(3, 1)) = 11, NOT 9
    });

    it("throws RangeError on negative or non-finite numeric inputs", () => {
      expect(() =>
        engineNs.evaluateShadowCast({ spellKey: "shades", targetWillMod: 10, baseValue: -5 }),
      ).toThrow(RangeError);
      expect(() =>
        engineNs.evaluateShadowCast({ spellKey: "shades", targetWillMod: 10, baseValue: Number.NaN }),
      ).toThrow(RangeError);
      expect(() =>
        engineNs.evaluateShadowCast({ spellKey: "shades", targetWillMod: 10, metamagicReducer: -1 }),
      ).toThrow(RangeError);
      expect(() =>
        engineNs.evaluateShadowCast({ spellKey: "shades", targetWillMod: 10, mimickedSpellLevel: Number.NaN }),
      ).toThrow(RangeError);
      expect(() =>
        engineNs.evaluateShadowToolbox({ spellKey: "shadow_conjuration", targetWillMod: 9, kTools: Number.NaN }),
      ).toThrow(RangeError);
      expect(() =>
        engineNs.evaluateShadowToolbox({ spellKey: "shadow_conjuration", targetWillMod: 9, kTools: 1.5 }),
      ).toThrow(RangeError);
    });
  });

  describe("5. Mirror Image vs invisible/hidden target (CRB p. 314)", () => {
    it("bypasses Mirror Image when target is invisible/hidden and attacker cannot see invisible", () => {
      const hiddenHit = combatNs.evaluateMirrorImageHit({
        currentImages: 4,
        attackHitsTargetAc: true,
        targetHidden: true,
        attackerSeesInvisible: false,
      });
      expect(hiddenHit.bypassReason).toBe("target-invisible");
      expect(hiddenHit.outcome).toBe("bypassed-hits-real");
      expect(hiddenHit.imagesRemaining).toBe(4);
      expect(hiddenHit.requiresConcealmentHandoff).toBe(true);

      // Near-miss against invisible target does NOT pop an image
      const hiddenNearMiss = combatNs.evaluateMirrorImageHit({
        currentImages: 4,
        attackHitsTargetAc: false,
        missMargin: 2,
        targetInvisible: true,
        attackerSeesInvisible: false,
      });
      expect(hiddenNearMiss.bypassReason).toBe("target-invisible");
      expect(hiddenNearMiss.outcome).toBe("miss-all");
      expect(hiddenNearMiss.imagesRemaining).toBe(4);

      // Positive boundary: attacker with See Invisibility sees the figments and rolls normally
      const seenHit = combatNs.evaluateMirrorImageHit({
        currentImages: 4,
        attackHitsTargetAc: true,
        targetInvisible: true,
        attackerSeesInvisible: true,
        rng: combatNs.createSequenceRng([2]),
      });
      expect(seenHit.bypassReason).toBeNull();
      expect(seenHit.outcome).toBe("hits-image");
      expect(seenHit.imagesRemaining).toBe(3);
      expect(seenHit.requiresConcealmentHandoff).toBe(false);
    });
  });

  describe("6. ActorPF token-scoped AMF legacy `system.changes` suppression", () => {
    it("suppresses magical wondrous gear, Su/Sp feats, and spell buffs while preserving Ex/mundane/inherent in _prepareChanges & _preparePf1eNext", async () => {
      const restore = installFoundryModuleShims();
      const origPf1 = (globalThis as Record<string, any>).pf1;
      try {
        (globalThis as Record<string, any>).pf1 = {
          ...(origPf1 ?? {}),
          config: { ...(origPf1?.config ?? {}), bonusTypes: { untyped: "Untyped", deflection: "Deflection", enh: "Enhancement", morale: "Morale", inherent: "Inherent" } },
          registry: { conditions: { get: () => null } },
          utils: {
            ...(origPf1?.utils ?? {}),
            internal: { callOldHook: () => {}, callHook: () => {}, getBuffTargets: () => ({}) },
            Size: { getKey: () => "med" },
          },
        };
        // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
        const { ActorPF } = await import("../../module/documents/actor.mjs");

        const ring = {
          id: "item-ring",
          name: "Ring of Protection +3",
          type: "equipment",
          isActive: true,
          system: { subType: "wondrous", equipped: true },
          changes: new Set([{ uniqueId: "c1", target: "ac", type: "deflection", value: 3 }]),
        };
        const barkskin = {
          id: "buff-barkskin",
          name: "Barkskin (Su)",
          type: "buff",
          isActive: true,
          system: { active: true, abilityType: "su" },
          changes: new Set([{ uniqueId: "c2", target: "nac", type: "enh", value: 3 }]),
        };
        const rageEx = {
          id: "buff-rage",
          name: "Rage (Ex)",
          type: "buff",
          isActive: true,
          system: { active: true, abilityType: "ex" },
          changes: new Set([{ uniqueId: "c3", target: "will", type: "morale", value: 2 }]),
        };
        const inherentFeat = {
          id: "feat-wish",
          name: "Inherent +2 STR",
          type: "feat",
          isActive: true,
          system: { subType: "misc" },
          changes: new Set([{ uniqueId: "c4", target: "str", type: "inherent", value: 2 }]),
        };
        const armor = {
          id: "item-plate",
          name: "Full Plate",
          type: "equipment",
          isActive: true,
          system: { subType: "armor", equipped: true, armor: { value: 9, enh: 0 } },
          changes: new Set(),
        };

        const fakeActor: Record<string, any> = {
          id: "act-amf-legacy",
          name: "AMF Knight",
          items: [ring, barkskin, rageEx, inherentFeat, armor],
          changes: new Map(),
          changeFlags: new Set(),
          statuses: new Set(),
          flags: {},
          system: {
            abilities: {
              str: { total: 16 },
              dex: { total: 14 },
              con: { total: 14 },
              int: { total: 10 },
              wis: { total: 12 },
              cha: { total: 10 },
            },
            details: { level: { value: 6 } },
            traits: { size: { base: "med" }, stature: "tall" },
            attributes: {
              bab: { total: 6 },
              savingThrows: { fort: { base: 5 }, ref: { base: 2 }, will: { base: 2 } },
            },
          },
          _prepareChangeFlags: () => {},
          _prepareItemFlags: () => {},
          _resolveSpatialAmfState: ActorPF.prototype._resolveSpatialAmfState,
          resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
        };

        // Active AMF spatial state suppresses Ring + Barkskin (Su) while keeping Rage (Ex), Inherent +2, and mundane Armor!
        fakeActor._pf1eNextSpatialOptions = { spatialState: { inAntimagicField: true, activeRules: [] } };
        ActorPF.prototype._prepareChanges.call(fakeActor);

        expect(fakeActor.changes.has("c1")).toBe(false); // Ring suppressed
        expect(fakeActor.changes.has("c2")).toBe(false); // Barkskin (Su) suppressed
        expect(fakeActor.changes.has("c3")).toBe(true); // Rage (Ex) survives
        expect(fakeActor.changes.has("c4")).toBe(true); // Instantaneous Inherent survives
        expect(fakeActor._pf1eNextLegacySuppressedAntimagic.map((d: any) => d.itemId)).toEqual([
          "item-ring",
          "buff-barkskin",
        ]);

        ActorPF.prototype._preparePf1eNext.call(fakeActor, {
          spatialState: { inAntimagicField: true, activeRules: [] },
        });
        expect(fakeActor.pf1eNext.inAntimagicField).toBe(true);
        expect(fakeActor.pf1eNext.diagnostics.suppressedAntimagic.map((d: any) => d.itemId)).toEqual([
          "item-ring",
          "buff-barkskin",
        ]);
      } finally {
        (globalThis as Record<string, any>).pf1 = origPf1;
        restore();
      }
    });
  });

  describe("7. Unmasked differential evaluator checks", () => {
    it("asserts stage4.derived directly for derived_sheet (Tiny Dex CMB + naturalarmorenhancement Touch AC + strict CMD)", () => {
      const verdict = evaluateCasePureTs(
        {
          caseId: "w1_derived_tiny",
          family: "derived_sheet",
          subfamily: "derived_sheet",
          input: {
            name: "Tiny Scout",
            level: 4,
            size: "Tiny",
            sizeAcMod: 2,
            sizeCmbMod: -2,
            useFractionalBonuses: false,
            classLevels: { "class:fighter": 4 },
            baseAbilities: { str: 8, dex: 18, con: 10, int: 10, wis: 14, cha: 10 },
            racialAbilityBonuses: {},
            levelUpBumps: {},
            gearAbilityBonuses: {},
            inherentBonuses: {},
            armorBonus: 0,
            armorMaxDex: null,
            shieldBonus: 0,
            inAmf: false,
            bonuses: [
              { target: "ac", source: "class:ability_a", bonusType: "untyped", value: 2, abilitySource: "wis", abilityDerivation: "untypedAbilityMod", abilityKind: "su" },
              { target: "ac", source: "buff:barkskin", bonusType: "naturalarmorenhancement", value: 3, abilityKind: "su" },
            ],
            activeBuffs: [],
          },
          expected: {
            bab: 4,
            baseSaves: { fort: 4, ref: 1, will: 1 },
            finalAbilities: { str: 8, dex: 18, con: 10, int: 10, wis: 14, cha: 10 },
            cloakResistance: 0,
            ringDeflection: 0,
            amuletNaturalArmor: 0,
            indomitableFaith: 0,
            luckSaves: 0,
            // AC: 10 + 4(Dex) + 2(Tiny) + 2(untyped Wis) + 3(naturalArmorEnhancement) = 21
            ac: 21,
            // Touch AC excludes naturalarmorenhancement: 10 + 4 + 2 + 2 = 18
            touchAc: 18,
            // FF AC drops +4 Dex: 10 + 2 + 2 + 3 = 17
            flatFootedAc: 17,
            // Tiny CMB uses Dex: 4(BAB) + 4(Dex) - 2(Tiny) = 6
            cmb: 6,
            // CMD excludes generic untyped Wis AC and naturalarmorenhancement: 10 + 4 + (-1 Str) + 4(Dex) - 2(Tiny) = 15
            cmd: 15,
            totalSaves: { fort: 4, ref: 5, will: 3 },
            amfSuppressedCount: 0,
            amfSurvivedCount: 0,
          },
        },
        pf1eNextNs,
      );
      expect(verdict.status).toBe("MATCH");
    });

    it("unmasks regeneration_suppression (hpAfter, isDead, suppressedRoundsAfter), mirror_image (targetHidden), metamagic_slot_rod (2 rods / 0 charges), and shadow_magic_reality (slot > 9)", () => {
      // Unmasked regeneration_suppression catches wrong hpAfter / regenSuppressedTurns
      const regenMatch = evaluateCasePureTs(
        {
          caseId: "w1_regen",
          family: "combat_spell",
          subfamily: "regeneration_suppression",
          input: {
            kind: "regeneration_suppression",
            targetStartHp: 10,
            rawDamage: 28,
            damageType: "fire",
            weaponMaterials: [],
            regenAmount: 5,
            regenSuppress: ["fire", "acid"],
          },
          expected: {
            kind: "regeneration_suppression",
            damageDealt: 28,
            targetEndHp: -18,
            hpAfterTick: -18,
            regenSuppressedTurns: 1,
            regenSuppressed: true,
            isDead: true,
          },
        },
        pf1eNextNs,
      );
      expect(regenMatch.status).toBe("MATCH");

      // Unmasked mirror_image catches invisible/hidden target bypass
      const mirrorHidden = evaluateCasePureTs(
        {
          caseId: "w1_mirror_hidden",
          family: "combat_spell",
          subfamily: "miss_chance_mirror_image",
          input: {
            kind: "miss_chance_mirror_image",
            concealmentSources: [{ name: "Blur", missPct: 20 }, { name: "Blink", missPct: 50 }],
            mirrorImages: 4,
            attackRollTotal: 18,
            targetAc: 20,
            attackerTrueSeeing: false,
            attackerBlindsight: false,
            targetHidden: true,
            attackerSeeInvisibility: false,
          },
          expected: {
            kind: "miss_chance_mirror_image",
            effectiveMissChancePct: 50, // CRB p. 249: Blink visual concealment overlaps Blur (20%) via max-wins + independent 20% ethereal = 50%
            activeMirrorImages: 0,
            nearMissPopsImage: false,
          },
        },
        pf1eNextNs,
      );
      expect(mirrorHidden.status).toBe("MATCH");

      // Unmasked metamagic_slot_rod catches 2 rods attempted (CRB p. 536)
      const twoRods = evaluateCasePureTs(
        {
          caseId: "w1_two_rods",
          family: "combat_spell",
          subfamily: "metamagic_slot_rod",
          input: {
            kind: "metamagic_slot_rod",
            spellKey: "shadow_conjuration",
            originalSpellLevel: 4,
            solidShadows: true,
            metamagicReducer: 0,
            metamagicRod: true,
            metamagicRodTier: "normal",
            metamagicRodCharges: 3,
            rodsAttemptedCount: 2,
            rodUsed: null,
            claimedEffectiveSlot: 5,
            metamagicFeats: ["Solid Shadows"],
            metamagicAdjustments: [1],
          },
          expected: {
            kind: "metamagic_slot_rod",
            effectiveSlotLevel: 5,
            rodApplies: false,
            multipleRodsBlocked: true,
            z3Status: "PROVEN_ILLEGAL_UNSAT",
            unsatAxiomIds: ["A_METAMAGIC_04"],
          },
        },
        pf1eNextNs,
      );
      expect(twoRods.status).toBe("MATCH");

      // Unmasked shadow_magic_reality asserts expectedValue = 0 for illegal slot 10 Shades
      const slot10MismatchIfNonzero = evaluateCasePureTs(
        {
          caseId: "w1_shadow_slot10",
          family: "combat_spell",
          subfamily: "shadow_magic_reality",
          input: {
            kind: "shadow_magic_reality",
            spellKey: "shades",
            targetWillMod: 11,
            baseValue: 45,
            casterStatMod: 6,
            spellFocusBonus: 2,
            solidShadows: true,
            mimickedSpellLevel: null,
            metamagicReducer: 0,
            metamagicRod: false,
            metamagicRodTier: "greater",
            metamagicRodCharges: 0,
          },
          expected: {
            kind: "shadow_magic_reality",
            legal: false,
            blockedReason: "effective_slot_level_10_exceeds_9_requires_reducer_or_rod",
            effectiveReality: 1.0,
            effectiveSlotLevel: 10,
            dc: 27,
            pDisbelieve: 0.25,
            expectedValue: 0,
            disbelievedFloorValue: 0,
          },
        },
        pf1eNextNs,
      );
      expect(slot10MismatchIfNonzero.status).toBe("MATCH");
    });
  });
});
