import { describe, expect, it } from "vitest";
import {
  createCharacterBuilderState,
  prepareCharacterBuilderContext,
  finalizeBuilderToActorSpec,
  pickFeat,
} from "../../module/ux-next/apps/character-builder";
import { validateFeatSchedule, type FeatDefinition } from "../../module/engine/prerequisite-dag";
import { expectDefectWitness } from "./_defect-witness";

/**
 * Domain L5 — Character Legality, Multiclass Alignment/Exclusions, Point-Buy [7, 18] Gate,
 * Fractional Bonuses, Per-Pick Repeatable Feats & Schedule Order.
 * Grounded in formal/PF1e/CharacterLegality.lean, FeatSchedule.lean, Tier3Systems.lean and Spec v2.5 (§5 L5.1–L5.3).
 */
describe("L5 — Character Legality, Budgets & Feat Schedule Invariants", () => {
  describe("L5.1 — Multiclass Alignment & Mutually Exclusive Classes (CharacterLegality.lean:509-534)", () => {
    it("[L5.1-A] Paladin 1 / Antipaladin 1 at LG must be rejected on finalize", () => {
      const state = createCharacterBuilderState({
        name: "Illegal Hybrid",
        alignment: "LG",
        classLevels: { paladin: 1, antipaladin: 1 },
        baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 14 },
      });
      const ctx = prepareCharacterBuilderContext(state);
      expectDefectWitness(ctx.canFinalize, false, true, "L5.1-A");
    });

    it("[L5.1-B] Fighter 1 / Monk 1 at N must be rejected because secondary Monk requires Lawful", () => {
      const state = createCharacterBuilderState({
        name: "Chaotic Monk Dip",
        alignment: "N",
        classLevels: { fighter: 1, monk: 1 },
        baseAbilities: { str: 14, dex: 14, con: 14, int: 10, wis: 14, cha: 8 },
      });
      const ctx = prepareCharacterBuilderContext(state);
      expectDefectWitness(ctx.canFinalize, false, true, "L5.1-B");
    });
  });

  describe("L5.2 — Point-Buy [7, 18] Gate, Over-Budget Blocker & Fractional Bonuses", () => {
    it("[L5.2-A] base score 25 in point-buy mode must NOT bypass overBudget via customRange", () => {
      const state = createCharacterBuilderState({
        name: "Point Buy Exploit",
        alignment: "N",
        classLevels: { fighter: 1 },
        pointBuyBudget: 20,
        baseAbilities: { str: 25, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      });
      const ctx = prepareCharacterBuilderContext(state);
      expectDefectWitness(
        { overBudget: ctx.pointBuy.overBudget, canFinalize: ctx.canFinalize },
        { overBudget: true, canFinalize: false },
        { overBudget: false, canFinalize: true },
        "L5.2-A",
      );
    });

    it("[L5.2-B] over-budget point-buy (all 18s) must block finalize deterministically", () => {
      const state = createCharacterBuilderState({
        name: "All 18s",
        alignment: "N",
        classLevels: { fighter: 1 },
        pointBuyBudget: 20,
        baseAbilities: { str: 18, dex: 18, con: 18, int: 18, wis: 18, cha: 18 },
      });
      const ctx = prepareCharacterBuilderContext(state);
      expect(ctx.pointBuy.overBudget).toBe(true);
      expectDefectWitness(ctx.canFinalize, false, true, "L5.2-B");
    });
  });

  describe("L5.3 — Repeatable Feats, Per-Pick Identity & Same-Level Schedule Invariance", () => {
    it("[L5.3-A] pickFeat permits two picks of Extra Rage (choice-free repeatable feat)", () => {
      let state = createCharacterBuilderState({
        name: "Rager",
        alignment: "CN",
        classLevels: { barbarian: 3 },
        baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      });
      state = pickFeat(state, "extra-rage", { takenLevel: 1 });
      state = pickFeat(state, "extra-rage", { takenLevel: 3 });
      expectDefectWitness(state.selectedFeats.length, 2, 1, "L5.3-A");
    });

    it("[L5.3-B] validateFeatSchedule is permutation-invariant for same-level Human Level-1 PA + Cleave chain", () => {
      const powerAttackFeat: FeatDefinition = {
        id: "power-attack",
        name: "Power Attack",
        prerequisites: [
          { kind: "ability", ability: "str", min: 13 },
          { kind: "bab", min: 1 },
        ],
      };
      const cleaveFeat: FeatDefinition = {
        id: "cleave",
        name: "Cleave",
        prerequisites: [
          { kind: "ability", ability: "str", min: 13 },
          { kind: "bab", min: 1 },
          { kind: "feat", featId: "power-attack" },
        ],
      };
      const stateAt = (_lvl: number, priorFeats: readonly string[]) => ({
        rulesetVariant: "paizo_1pp" as const,
        bab: 1,
        alignment: "N" as const,
        abilities: { str: 15, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
        skillRanks: {},
        classLevels: { fighter: 1 },
        characterLevel: 1,
        ownedFeats: [...priorFeats],
        activeArchetypes: [],
        baseClassFeatures: [],
      });

      const resAB = validateFeatSchedule(
        [
          { feat: powerAttackFeat, takenLevel: 1 },
          { feat: cleaveFeat, takenLevel: 1 },
        ],
        stateAt,
      );
      const resBA = validateFeatSchedule(
        [
          { feat: cleaveFeat, takenLevel: 1 },
          { feat: powerAttackFeat, takenLevel: 1 },
        ],
        stateAt,
      );
      expect(resAB.legal).toBe(true);
      expectDefectWitness(resBA.legal, true, false, "L5.3-B");
    });

    it("finalizeBuilderToActorSpec produces valid spec for legal 20-pt Fighter (holding boundary)", () => {
      const state = createCharacterBuilderState({
        name: "Legal Fighter",
        alignment: "N",
        classLevels: { fighter: 1 },
        pointBuyBudget: 20,
        baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      });
      const spec = finalizeBuilderToActorSpec(state);
      expect(spec.name).toBe("Legal Fighter");
      expect(spec.level).toBe(1);
    });
  });
});
