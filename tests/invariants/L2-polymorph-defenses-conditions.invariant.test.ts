import { describe, expect, it } from "vitest";
import {
  evaluatePolymorphState,
  filterBonusEntriesForPolymorph,
  resolveSizeIncreaseSteps,
} from "../../module/engine/polymorph-engine";
import { resolveDamage } from "../../module/engine/resistance-dr";
import { escalateCondition, compileActiveConditionRules } from "../../module/combat-next/conditions-next";
import { expectDefectWitness } from "./_defect-witness";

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
          },
        ],
      });
      const wildStatus = poly.gearStatuses.find((g) => g.itemId === "item:wild-plate")!;
      expect(wildStatus.armorAcRetained).toBe(true);
      expectDefectWitness(wildStatus.armorCheckPenaltyApplies, true, false, "L2.1-A");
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
      expectDefectWitness(activeIds, ["mod:wild-plate-ac"], ["mod:wild-plate-ac", "mod:heavy-shield-ac"], "L2.1-B");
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
