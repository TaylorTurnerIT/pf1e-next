import { describe, expect, it } from "vitest";
import { installFoundryModuleShims } from "./_foundry-stub";
import {
  evaluatePolymorphState,
  filterBonusEntriesForPolymorph,
  resolveSizeIncreaseSteps,
} from "../../module/engine/polymorph-engine";
import { extractPipelineItemMetadata } from "../../module/rules/pipeline-item-metadata";
import { evaluateDamageDice } from "../../module/rules/elements/damage-dice";
import { evaluatePolymorphForms } from "../../module/rules/elements/polymorph-form";
import { createRollContext } from "../../module/engine/predicate-evaluator";
import { resolveDamage } from "../../module/engine/resistance-dr";
import { escalateCondition, compileActiveConditionRules } from "../../module/combat-next/conditions-next";

/**
 * Domain L2 — Polymorph Wild Armor, Size Stacking, Single-Pass Defenses, Undead/Dhampir Polarity & Conditions.
 * Grounded in formal/PF1e/FeatSchedule.lean, InheritedRules.lean, CombatRules.lean, CegarHardening.lean,
 * AbilityTypes.lean and Master Spec v2.5 (§2 L2.1–L2.6).
 */
describe("L2 — Polymorph, Defenses & Conditions Invariants", () => {
  const beastShapeForm = {
    key: "PolymorphForm" as const,
    id: "form:beast-shape-2",
    label: "Beast Shape II (Dire Tiger)",
    formName: "Dire Tiger",
    sourceTag: "spell:beast-shape-2",
    subschoolTag: "beast-shape" as const,
    targetSize: "lg" as const,
    abilityBonuses: {
      str: { value: 4, bonusType: "size" as const },
      dex: { value: -2, bonusType: "size" as const },
    },
    meldGearPolicy: "meld-all-non-constant" as const,
    respectsWildArmorEnchant: true,
    suppressSizeSpells: true,
  };

  describe("L2.1 — Wild Armor ACP/ASF/Speed & Per-Item Provenance (FeatSchedule.lean:215)", () => {
    it("[L2.1-A] Wild armor retains ACP, ASF, and speed penalty while melded during Wild Shape", () => {
      const poly = evaluatePolymorphState({
        baseSize: "med",
        forms: [beastShapeForm],
        gear: [
          {
            id: "item:wild-plate",
            name: "+1 Wild Full Plate",
            slot: "armor",
            activationMode: "constant",
            hasWildEnchant: true,
            armorBonus: 9,
            enhancementBonus: 1,
            armorCheckPenalty: -6,
            arcaneSpellFailure: 35,
            speedPenalty: 10,
          },
        ],
      });
      const wildStatus = poly.gearStatuses.find((g) => g.itemId === "item:wild-plate")!;
      expect(wildStatus.armorAcRetained).toBe(true);
      expect(wildStatus.armorCheckPenaltyApplies).toBe(true);
      expect(wildStatus.arcaneSpellFailureApplies).toBe(true);
      expect(wildStatus.speedPenaltyApplies).toBe(true);
      expect(wildStatus.effectiveArmorCheckPenalty).toBe(-6);
      expect(wildStatus.effectiveArcaneSpellFailure).toBe(35);
      expect(wildStatus.effectiveSpeedPenalty).toBe(10);
    });

    it("[L2.1-B] owning one Wild armor must NOT exempt a separate non-Wild shield from melding suppression", () => {
      const poly = evaluatePolymorphState({
        baseSize: "med",
        forms: [beastShapeForm],
        gear: [
          {
            id: "item:wild-plate",
            name: "+1 Wild Full Plate",
            slot: "armor",
            activationMode: "constant",
            hasWildEnchant: true,
            armorBonus: 9,
          },
          {
            id: "item:heavy-shield",
            name: "Heavy Wooden Shield",
            slot: "shield",
            activationMode: "held",
            hasWildEnchant: false,
            armorBonus: 2,
          },
        ],
      });
      const filtered = filterBonusEntriesForPolymorph(
        [
          {
            id: "mod:wild-plate-ac",
            target: "ac",
            bonusType: "armor",
            value: 9,
            sourceTag: "item:wild-plate",
          },
          {
            id: "mod:heavy-shield-ac",
            target: "ac",
            bonusType: "shield",
            value: 2,
            sourceTag: "item:heavy-shield",
          },
        ],
        poly,
      );
      const activeIds = filtered.activeEntries.map((e) => e.id);
      expect(activeIds).toEqual(["mod:wild-plate-ac"]);
    });
  });

  describe("L2.2 — Unified Item Metadata Helper, Polymorph/Size Suppression & Ambiguity", () => {
    it("extractPipelineItemMetadata detects Wild armor, size spells, constant worn magic, Armor Training + encumbrance Max Dex, and deduplicates rules by id", () => {
      const actor = {
        system: { attributes: { encumbrance: { level: 1 } } }, // Medium encumbrance: cap +3
        items: [
          { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 7 } },
          { id: "ft-at", name: "Armor Training 2", type: "feat", isActive: true, system: {} },
        ],
      };
      const wildPlate = extractPipelineItemMetadata(
        {
          id: "eq-1",
          name: "+1 Wild Full Plate",
          type: "equipment",
          isPhysical: true,
          system: {
            subType: "armor",
            equipped: true,
            armor: { value: 9, enh: 1, dex: 1 }, // +2 Armor Training => 3, Medium enc cap => min(3, 3) = 3
            rules: [
              { key: "FlatModifier", id: "r-dup", selector: "ac", value: 1, bonusType: "untyped" },
              { key: "FlatModifier", id: "r-sys", selector: "fort", value: 1, bonusType: "untyped" },
            ],
          },
          flags: {
            "pf1-next": {
              rules: [
                { key: "FlatModifier", id: "r-dup", selector: "ac", value: 2, bonusType: "untyped" },
              ],
            },
          },
        },
        actor,
      );
      expect(wildPlate.hasWildEnchant).toBe(true);
      expect(wildPlate.equippedArmor?.maxDex).toBe(3);
      expect(wildPlate.rules).toHaveLength(2);
      expect((wildPlate.rules[0] as { value?: number }).value).toBe(2); // flags["pf1-next"] wins over system.rules

      const enlarge = extractPipelineItemMetadata({
        id: "buff-ep",
        name: "Enlarge Person",
        type: "buff",
        system: { active: true },
      });
      expect(enlarge.isSizeSpell).toBe(true);

      const cloak = extractPipelineItemMetadata({
        id: "eq-clk",
        name: "Cloak of Resistance +2",
        type: "equipment",
        system: { subType: "wondrous", slot: "shoulders", equipped: true },
      });
      expect(cloak.isConstantMagicBonus).toBe(true);
    });

    it("evaluateDamageDice suppresses actual size steps under polymorphActive while keeping effective steps and reports same-tier override ambiguity", () => {
      const dd = evaluateDamageDice(
        [
          {
            key: "DamageDice",
            selector: "weapon-damage",
            category: "weapon-base",
            damageType: "slashing",
            sizeStepDelta: { steps: 1, kind: "actual" },
          },
          {
            key: "DamageDice",
            selector: "weapon-damage",
            category: "weapon-base",
            damageType: "slashing",
            sizeStepDelta: { steps: 2, kind: "effective" },
          },
          {
            key: "DamageDice",
            selector: "weapon-damage",
            category: "weapon-base",
            damageType: "slashing",
            overrideBaseDie: "1d10",
            specificityTier: 3,
          },
          {
            key: "DamageDice",
            selector: "weapon-damage",
            category: "weapon-base",
            damageType: "slashing",
            overrideBaseDie: "2d6",
            specificityTier: 3,
          },
        ],
        createRollContext(),
        {},
        { polymorphActive: true },
      );
      expect(dd.actualSizeSteps).toBe(0);
      expect(dd.effectiveSizeSteps).toBe(2);
      expect(dd.totalSizeSteps).toBe(2);
      expect(dd.outcome).toBe("ambiguous-gm-ruling");

      const pfRes = evaluatePolymorphForms(
        [
          { ...beastShapeForm, id: "p1", formName: "Tiger", specificityTier: 4 },
          { ...beastShapeForm, id: "p2", formName: "Bear", specificityTier: 4 },
        ],
        [],
        createRollContext(),
      );
      expect(pfRes.outcome).toBe("ambiguous-gm-ruling");
      expect(pfRes.ambiguities).toHaveLength(1);
    });
  });

  describe("L2.2 — Polymorph Actual vs Effective Size Stacking (CombatRules.lean:119-142)", () => {
    it("Polymorph suppresses Enlarge Person (actual size) while preserving Strong Jaw (+2 effective steps)", () => {
      const res = resolveSizeIncreaseSteps({
        polymorphActive: true,
        polymorphSteps: 1,
        actualSizeSpells: [1],
        effectiveSizeEffects: [2],
      });
      expect(res.actualSteps).toBe(1);
      expect(res.effectiveSteps).toBe(2);
      expect(res.totalSteps).toBe(3);
    });
  });

  describe("L2.3 — Compound DR AND/OR, Hardness < 20 & Finite Energy Pools (CegarHardening.lean:449-483)", () => {
    it("enforces compound DR AND vs OR bypass semantics and Adamantine Hardness < 20 boundary", () => {
      const andBlocked = resolveDamage(
        {
          parts: [{ amount: 15, damageType: "slashing" }],
          traits: ["coldIron"],
        },
        { dr: [{ value: 10, bypassTraits: ["coldIron", "good"], bypassLogic: "and" }] },
      );
      expect(andBlocked.finalHpDamage).toBe(5);

      const andBypassed = resolveDamage(
        {
          parts: [{ amount: 15, damageType: "slashing" }],
          traits: ["coldIron", "good"],
        },
        { dr: [{ value: 10, bypassTraits: ["coldIron", "good"], bypassLogic: "and" }] },
      );
      expect(andBypassed.finalHpDamage).toBe(15);

      const hard15 = resolveDamage(
        {
          parts: [{ amount: 25, damageType: "slashing" }],
          traits: ["adamantine"],
          isActualAdamantine: true,
        },
        { hardness: 15, isObject: true },
      );
      expect(hard15.finalHpDamage).toBe(25);

      const hard20 = resolveDamage(
        {
          parts: [{ amount: 25, damageType: "slashing" }],
          traits: ["adamantine"],
          isActualAdamantine: true,
        },
        { hardness: 20, isObject: true },
      );
      expect(hard20.finalHpDamage).toBe(5);
    });

    it("depletes finite Protection from Energy pool BEFORE constant Energy Resistance", () => {
      const res = resolveDamage(
        {
          parts: [{ amount: 20, damageType: "fire" }],
          isSpellOrSupernatural: true,
        },
        {
          energyResistance: [
            { energyType: "fire", value: 12, poolRemaining: 12, sourceLabel: "Protection from Energy" },
            { energyType: "fire", value: 10, sourceLabel: "Resist Energy" },
          ],
        },
      );
      expect(res.finalHpDamage).toBe(0);
    });

    it("[L2.3-SINGLE-PASS] ApplyDamage enforces Adamantine < 20, preserves manual bonus, avoids double-DR reduction, and hoists regen normalization", async () => {
      const restore = installFoundryModuleShims();
      const updates: Record<string, unknown>[] = [];
      try {
        // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
        const { ApplyDamage } = await import("../../module/applications/apply-damage.mjs");
        // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
        const { ActorPF } = await import("../../module/documents/actor.mjs");

        // Adamantine threshold strictly < 20
        const dialogShim = {
          constructor: { ADAMANTINE_THRESHOLD: 20 },
          adamantine: true,
          value: 20,
          bonus: 5,
          bonusType: "slashing",
          isHealing: false,
          isMagic: false,
          materials: new Set(["coldIron"]),
          reduction: 0,
          damageOptions: {},
          extraOptions: {},
          instances: [{ value: 20, types: ["slashing"] }],
          targets: new Map<string, Record<string, unknown>>(),
        };
        expect(ApplyDamage.prototype._needsHardnessAdjust.call(dialogShim, {}, 19)).toBe(true);
        expect(ApplyDamage.prototype._needsHardnessAdjust.call(dialogShim, {}, 20)).toBe(false);
        expect(ApplyDamage.prototype._applyHardnessAdjust.call(dialogShim, {}, 19)).toBe(0);
        expect(ApplyDamage.prototype._applyHardnessAdjust.call(dialogShim, {}, 20)).toBe(20);

        // Single canonical defense pass with AND DR + manual bonus + manual reduction delta (zero double reduction)
        (globalThis as Record<string, unknown>).pf1 = {
          utils: {
            deepClone: <T>(x: T): T => JSON.parse(JSON.stringify(x)),
            internal: { callOldHook: () => {} },
          },
          registry: {
            damageTypes: { get: (t: string) => ({ id: t, isPhysical: t === "slashing", isEnergy: t === "fire" }) },
          },
        };

        const targetActor: Record<string, unknown> = {
          name: "Pit Fiend",
          uuid: "Actor.pf1",
          isOwner: true,
          system: {
            attributes: { hp: { value: 100, max: 100, temp: 0, nonlethal: 0 } },
            traits: {
              dr: [{ amount: 10, types: ["coldIron", "good"], operator: false }], // PF1 schema: operator=false => AND compound DR 10/cold iron AND good
              regen: "",
            },
          },
          flags: {
            "pf1-next": {
              regeneration: {
                suppressedByDamageTypes: ["Alchemical Silver", "cold_iron"],
              },
            },
          },
          update: async (patch: Record<string, unknown>) => {
            updates.push(patch);
            return targetActor;
          },
        };
        targetActor.resolveDamageDefenses = ActorPF.prototype.resolveDamageDefenses.bind(targetActor);
        targetActor.applyDamage = ActorPF.prototype.applyDamage.bind(targetActor);

        const targetEntry: Record<string, unknown> = {
          uuid: "Actor.pf1",
          actor: targetActor,
          ratio: 1,
          reduction: { manual: 2, total: 0 },
          amplification: { total: 0 },
        };
        dialogShim.targets.set("Actor.pf1", targetEntry);

        ApplyDamage.prototype._refreshTarget.call(dialogShim, "Actor.pf1");
        // Raw 20 + bonus 5 = 25 slashing (coldIron only -> blocked by DR 10/coldIron AND good -> 15) - manual 2 = 13
        expect(targetEntry.total).toBe(13);

        const opts = ApplyDamage.prototype._getTargetDamageOptions.call(dialogShim, targetEntry);
        expect(opts.reduction).toBe(2); // ONLY manual delta, NOT 12!

        await (targetActor.applyDamage as (v: number, o: Record<string, unknown>) => Promise<unknown>)(25, opts);
        expect(updates).toHaveLength(1);
        // 100 - 13 = 87 HP (proves bonus preserved, AND DR enforced ONCE, zero double reduction!)
        expect(updates[0]!["system.attributes.hp.value"]).toBe(87);
        // Hoisted normalizeBypassToken normalized "cold_iron" -> "cold-iron" and matched incoming coldIron damage!
        expect((updates[0]!["flags.pf1-next.regenSuppressed"] as { suppressedBy?: string })?.suppressedBy).toBe("cold-iron");
      } finally {
        restore();
      }
    });
  });

  describe("L2.5 — Conditions: Nauseated, Staggered, Fear Escalation & Demoralize Non-Escalation", () => {
    it("emits move-only tag for Nauseated and cannot-full-round tag for Staggered", () => {
      const nauseated = compileActiveConditionRules(["nauseated"]);
      expect(nauseated.rollOptions.has("self:action:move-only")).toBe(true);

      const staggered = compileActiveConditionRules(["staggered"]);
      expect(staggered.rollOptions.has("self:cannot-full-round")).toBe(true);
    });

    it("escalates ordinary shaken + shaken -> frightened, while Demoralize (allowFearEscalation: false) keeps shaken", () => {
      const ordinary = escalateCondition(["shaken"], "shaken", { allowFearEscalation: true });
      expect(ordinary.applied).toBe("frightened");

      const demoralize = escalateCondition(["shaken"], "shaken", { allowFearEscalation: false });
      expect(demoralize.conditions).toEqual(["shaken"]);
    });
  });
});
