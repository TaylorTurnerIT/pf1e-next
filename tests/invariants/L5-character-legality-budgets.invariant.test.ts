import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createCharacterBuilderState,
  prepareCharacterBuilderContext,
  finalizeBuilderToActorSpec,
  pickFeat,
  unpickFeat,
  resolveChoiceSet,
  validateModificationPurchasePrice,
} from "../../module/ux-next/apps/character-builder";
import {
  checkFeatPrerequisites,
  validateFeatSchedule,
  type FeatDefinition,
} from "../../module/engine/prerequisite-dag";
import { CompiledRuleIndex, type CompiledFeatsPrereqsPack } from "../../module/rules/compiled-index";

const COMPILED_FEATS_PACK: CompiledFeatsPrereqsPack = JSON.parse(
  readFileSync(resolve(process.cwd(), "packs/next-overrides/compiled_feats_prereqs.json"), "utf8"),
);
const LIVE_COMPILED_INDEX = new CompiledRuleIndex({ featsPrereqs: COMPILED_FEATS_PACK });

/**
 * Domain L5 — Character Legality, Multiclass Alignment/Exclusions, Point-Buy [7, 18] Gate,
 * Fractional Bonuses, Compiled Repeatable Metadata, Per-Pick Identity, Build-Plan Persistence & Schedule Order.
 * Grounded in formal/PF1e/CharacterLegality.lean, FeatSchedule.lean, Tier3Systems.lean and Spec v2.5 (§5 L5.1–L5.3).
 */
describe("L5 — Character Legality, Budgets & Feat Schedule Invariants", () => {
  describe("L5.1 — Multiclass Alignment, Ex-Class Policy & Mutually Exclusive Classes (CharacterLegality.lean:509-534)", () => {
    it("[L5.1-A] Paladin 1 / Antipaladin 1 at LG is rejected on finalize", () => {
      const state = createCharacterBuilderState({
        name: "Illegal Hybrid",
        alignment: "LG",
        classLevels: { paladin: 1, antipaladin: 1 },
        baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 14 },
      });
      const ctx = prepareCharacterBuilderContext(state);
      expect(ctx.canFinalize).toBe(false);
      expect(ctx.blockingReasons.some((r) => r.includes("mutually exclusive"))).toBe(true);
    });

    it("[L5.1-B] Fighter 1 / Monk 1 at N is rejected under strict policy and warned under allow-existing", () => {
      const strictState = createCharacterBuilderState({
        name: "Chaotic Monk Dip",
        alignment: "N",
        exClassPolicy: "strict",
        classLevels: { fighter: 1, monk: 1 },
        baseAbilities: { str: 14, dex: 14, con: 14, int: 10, wis: 14, cha: 8 },
      });
      const strictCtx = prepareCharacterBuilderContext(strictState);
      expect(strictCtx.canFinalize).toBe(false);

      const exClassState = createCharacterBuilderState({
        name: "CN Ex-Monk",
        alignment: "CN",
        abilityGenMode: "imported",
        exClassPolicy: "allow-existing",
        classLevels: { fighter: 1, monk: 1 },
        baseAbilities: { str: 14, dex: 14, con: 14, int: 10, wis: 14, cha: 8 },
      });
      const exCtx = prepareCharacterBuilderContext(exClassState);
      expect(exCtx.canFinalize).toBe(true);
      expect(exCtx.warnings.some((w) => w.includes("Ex-class"))).toBe(true);
    });
  });

  describe("L5.2 — Point-Buy [7, 18] Gate, Over-Budget Blocker, Hard Bounds & Fractional Bonuses", () => {
    it("[L5.2-A] base score 25 in point-buy mode cannot bypass overBudget via customRange", () => {
      const state = createCharacterBuilderState({
        name: "Point Buy Exploit",
        alignment: "N",
        classLevels: { fighter: 1 },
        pointBuyBudget: 20,
        baseAbilities: { str: 25, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      });
      const ctx = prepareCharacterBuilderContext(state);
      expect({ overBudget: ctx.pointBuy.overBudget, canFinalize: ctx.canFinalize }).toEqual({
        overBudget: true,
        canFinalize: false,
      });
    });

    it("[L5.2-B] over-budget point-buy (all 18s) blocks finalize deterministically while rolled/imported permits within [3, 25]", () => {
      const pbState = createCharacterBuilderState({
        name: "All 18s",
        alignment: "N",
        abilityGenMode: "point-buy",
        classLevels: { fighter: 1 },
        pointBuyBudget: 20,
        baseAbilities: { str: 18, dex: 18, con: 18, int: 18, wis: 18, cha: 18 },
      });
      const pbCtx = prepareCharacterBuilderContext(pbState);
      expect(pbCtx.pointBuy.overBudget).toBe(true);
      expect(pbCtx.canFinalize).toBe(false);

      const rolledState = createCharacterBuilderState({
        name: "Lucky Rolled",
        alignment: "N",
        abilityGenMode: "rolled",
        classLevels: { fighter: 1 },
        baseAbilities: { str: 18, dex: 18, con: 18, int: 18, wis: 18, cha: 18 },
      });
      expect(prepareCharacterBuilderContext(rolledState).canFinalize).toBe(true);

      // Hard [3, 25] bound still rejects score 26 even in rolled/imported mode
      const outOfBounds = createCharacterBuilderState({
        name: "Illegal 26",
        alignment: "N",
        abilityGenMode: "imported",
        classLevels: { fighter: 1 },
        baseAbilities: { str: 26, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      });
      expect(prepareCharacterBuilderContext(outOfBounds).canFinalize).toBe(false);
    });

    it("honors useFractionalBaseBonuses with single +2 initial good-save bonus (Tier3Systems.lean:202,221)", () => {
      // Cleric 1 (0.75 BAB, good Fort/Will) + Monk 1 (0.75 BAB, good Fort/Ref/Will) -> fractional BAB = floor(1.5) = 1;
      // Fort = floor(0.5 + 0.5) + 2 = 3 (NOT 4 from standard +2/+2 stacking!).
      const frac = createCharacterBuilderState({
        name: "Fractional Multiclass",
        alignment: "LG",
        useFractionalBaseBonuses: true,
        classLevels: { cleric: 1, monk: 1 },
        baseAbilities: { str: 14, dex: 14, con: 12, int: 10, wis: 14, cha: 10 },
      });
      const fracCtx = prepareCharacterBuilderContext(frac);
      expect(fracCtx.summary.bab).toBe(1);
      expect(fracCtx.summary.fort).toBe(3 + 1); // base 3 + Con +1
    });
  });

  describe("L5.3 — Compiled Repeatable Metadata, Per-Pick Identity, Schedule Order & Build-Plan Persistence", () => {
    it("[L5.3-A] compiled pack permits Extra Rage x2, permits Weapon Focus (Longsword + Dagger), blocks Weapon Focus (Longsword x2) and Power Attack x2", () => {
      // Verify compiled pack flags directly
      expect(LIVE_COMPILED_INDEX.getCompiledFeatPrereq("feat:extra_rage")?.repeatable).toBe(true);
      expect(LIVE_COMPILED_INDEX.getCompiledFeatPrereq("feat:extra_rage")?.requiresDistinctChoice).toBe(false);
      expect(LIVE_COMPILED_INDEX.getCompiledFeatPrereq("feat:weapon_focus")?.repeatable).toBe(true);
      expect(LIVE_COMPILED_INDEX.getCompiledFeatPrereq("feat:weapon_focus")?.requiresDistinctChoice).toBe(true);
      expect(LIVE_COMPILED_INDEX.getCompiledFeatPrereq("feat:power_attack")?.repeatable).toBeUndefined();

      // (a) Extra Rage x2 legal with distinct pickIds
      let rager = createCharacterBuilderState({
        name: "Rager",
        alignment: "CN",
        classLevels: { barbarian: 3 },
        baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
        index: LIVE_COMPILED_INDEX,
      });
      rager = pickFeat(rager, "feat:extra_rage", { takenLevel: 1, index: LIVE_COMPILED_INDEX });
      rager = pickFeat(rager, "feat:extra_rage", { takenLevel: 3, index: LIVE_COMPILED_INDEX });
      expect(rager.selectedFeats).toHaveLength(2);
      expect(rager.selectedFeats[0]!.pickId).not.toBe(rager.selectedFeats[1]!.pickId);
      expect(finalizeBuilderToActorSpec(rager, LIVE_COMPILED_INDEX).legal).toBe(true);

      // (b) Weapon Focus (Longsword) + Weapon Focus (Dagger) legal; duplicate Longsword blocked; unpick removes only one
      let ftr = createCharacterBuilderState({
        name: "Weapon Master",
        alignment: "N",
        classLevels: { fighter: 4 },
        baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
        index: LIVE_COMPILED_INDEX,
      });
      ftr = pickFeat(ftr, "feat:weapon_focus", { takenLevel: 1, choiceValue: "longsword", index: LIVE_COMPILED_INDEX });
      const dupWf = pickFeat(ftr, "feat:weapon_focus", { takenLevel: 2, choiceValue: "longsword", index: LIVE_COMPILED_INDEX });
      expect(dupWf.selectedFeats).toHaveLength(1);
      expect(dupWf.lastFeedback?.code).toBe("duplicate-feat-choice");

      ftr = pickFeat(ftr, "feat:weapon_focus", { takenLevel: 2, choiceValue: "dagger", index: LIVE_COMPILED_INDEX });
      expect(ftr.selectedFeats).toHaveLength(2);
      const specTwoWf = finalizeBuilderToActorSpec(ftr, LIVE_COMPILED_INDEX);
      expect(specTwoWf.legal).toBe(true);
      expect(specTwoWf.feats.map((f) => f.adjustedName)).toEqual([
        "Weapon Focus (Longsword)",
        "Weapon Focus (Dagger)",
      ]);

      // Removing pick 1 leaves pick 2 (Dagger) completely intact!
      const afterUnpick = unpickFeat(ftr, ftr.selectedFeats[0]!.pickId);
      expect(afterUnpick.selectedFeats).toHaveLength(1);
      expect(afterUnpick.selectedFeats[0]!.choiceValue).toBe("dagger");

      // Changing choice on pick 2 to another weapon keeps sibling intact
      const edited = resolveChoiceSet(ftr, ftr.selectedFeats[1]!.pickId, "rapier", { index: LIVE_COMPILED_INDEX });
      expect(edited.selectedFeats[0]!.choiceValue).toBe("longsword");
      expect(edited.selectedFeats[1]!.choiceValue).toBe("rapier");

      // (c) Non-repeatable Power Attack x2 rejected
      let paFtr = pickFeat(ftr, "feat:power_attack", { takenLevel: 1, index: LIVE_COMPILED_INDEX });
      const countBefore = paFtr.selectedFeats.length;
      paFtr = pickFeat(paFtr, "feat:power_attack", { takenLevel: 3, index: LIVE_COMPILED_INDEX });
      expect(paFtr.selectedFeats).toHaveLength(countBefore);
      expect(paFtr.lastFeedback?.code).toBe("feat-already-selected");
    });

    it("[L5.3-B] validateFeatSchedule is permutation-invariant for same-level chains, rejects firstLevelOnly at level > 1, and sums Fighter equivalents", () => {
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
      const feyFoundling: FeatDefinition = {
        id: "fey-foundling",
        name: "Fey Foundling",
        firstLevelOnly: true,
        prerequisites: [],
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
      expect(resBA.legal).toBe(true);

      // firstLevelOnly rejected at level 3
      const lateFey = validateFeatSchedule([{ feat: feyFoundling, takenLevel: 3 }], stateAt);
      expect(lateFey.legal).toBe(false);

      // F9: Fighter + Swashbuckler stack additively (Fighter 4 + Swashbuckler 4 = Fighter 8); Magus 10 = Fighter 5
      const gwf: FeatDefinition = {
        id: "greater-weapon-focus",
        name: "Greater Weapon Focus",
        prerequisites: [{ kind: "class-level", classTag: "fighter", minLevel: 8 }],
      };
      expect(
        checkFeatPrerequisites(gwf, {
          ...stateAt(8, []),
          characterLevel: 8,
          bab: 8,
          classLevels: { fighter: 4, swashbuckler: 4 },
        }).legal,
      ).toBe(true);
      expect(
        checkFeatPrerequisites(gwf, {
          ...stateAt(10, []),
          characterLevel: 10,
          bab: 7,
          classLevels: { magus: 10 }, // floor(10/2) = 5 < 8
        }).legal,
      ).toBe(false);
    });

    it("legacy choice migration re-keys unambiguous choices to pickId and leaves ambiguous multi-pick choices unresolved", () => {
      const migratedSingle = createCharacterBuilderState({
        classLevels: { fighter: 1 },
        selectedFeats: [{ featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 1 }],
        choiceSelections: { "feat:weapon_focus::weapon": "longsword" },
        index: LIVE_COMPILED_INDEX,
      });
      const solePick = migratedSingle.selectedFeats[0]!;
      expect(solePick.choiceValue).toBe("longsword");
      expect(migratedSingle.choiceSelections[`${solePick.pickId}::weapon`]).toBe("longsword");

      const ambiguousMulti = createCharacterBuilderState({
        classLevels: { fighter: 2 },
        selectedFeats: [
          { featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 1 },
          { featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 2 },
        ],
        choiceSelections: { "feat:weapon_focus::weapon": "longsword" },
        index: LIVE_COMPILED_INDEX,
      });
      expect(ambiguousMulti.selectedFeats[0]!.choiceValue).toBeUndefined();
      expect(ambiguousMulti.selectedFeats[1]!.choiceValue).toBeUndefined();
      expect(prepareCharacterBuilderContext(ambiguousMulti, LIVE_COMPILED_INDEX).unresolvedChoiceSetCount).toBe(2);
    });

    it("AltBuilderAppPF round-trips saved point-buy / rolled / imported plans, repeatable picks, and switches to imported on live ability divergence", async () => {
      const origFoundry = (globalThis as Record<string, unknown>).foundry;
      const origUi = (globalThis as Record<string, unknown>).ui;
      const warnSpy = vi.fn();

      class StubAppV2 {
        constructor(_opts?: unknown) {}
        render() {}
        async close() {}
      }
      (globalThis as Record<string, unknown>).foundry = {
        applications: {
          api: {
            ApplicationV2: StubAppV2,
            HandlebarsApplicationMixin: (Base: typeof StubAppV2) => Base,
          },
        },
      };
      (globalThis as Record<string, unknown>).ui = {
        notifications: { warn: warnSpy, info: vi.fn() },
      };

      try {
        // @ts-expect-error Foundry ESM module
        const { AltBuilderAppPF } = await import("../../module/applications/actor/alt-next-apps.mjs");

        const savedPlan = {
          name: "RoundTrip Barbarian",
          rulesetVariant: "paizo_1pp",
          abilityGenMode: "point-buy",
          pointBuyBudget: 25,
          baseAbilities: { str: 17, dex: 14, con: 14, int: 10, wis: 12, cha: 8 },
          levelAbilityIncreases: { str: 1, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
          alignment: "CN",
          raceId: "human",
          classLevels: { barbarian: 4 },
          selectedFeats: [
            { pickId: "pick:extra_rage:1", featId: "feat:extra_rage", name: "Extra Rage", takenLevel: 1 },
            { pickId: "pick:extra_rage:2", featId: "feat:extra_rage", name: "Extra Rage", takenLevel: 3 },
            { pickId: "pick:weapon_focus:1", featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 1, choiceValue: "greataxe" },
            { pickId: "pick:weapon_focus:2", featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 3, choiceValue: "longbow" },
          ],
          choiceSelections: {
            "pick:weapon_focus:1::weapon": "greataxe",
            "pick:weapon_focus:2::weapon": "longbow",
          },
        };

        const makeActor = (liveStr: number, modeOverride?: string) => ({
          id: "act-rt",
          name: "RoundTrip Barbarian",
          isOwner: true,
          items: [{ id: "cls-1", type: "class", name: "Barbarian", system: { tag: "barbarian", level: 4 } }],
          system: {
            details: { alignment: "cn", level: { value: 4 } },
            abilities: {
              str: { value: liveStr },
              dex: { value: 14 },
              con: { value: 14 },
              int: { value: 10 },
              wis: { value: 12 },
              cha: { value: 8 },
            },
          },
          flags: {
            "pf1-next": {
              buildPlan: { ...savedPlan, ...(modeOverride ? { abilityGenMode: modeOverride } : {}) },
            },
          },
          getFlag(_ns: string, key: string) {
            return key === "buildPlan" ? this.flags["pf1-next"].buildPlan : undefined;
          },
        });

        // 1. Saved point-buy plan with nondefault budget 25 + 2x Extra Rage + 2x Weapon Focus restores cleanly
        const pbApp = new AltBuilderAppPF(makeActor(17));
        const pbCtx = await pbApp._prepareContext();
        expect(pbCtx.abilityGenMode).toBe("point-buy");
        expect(pbCtx.pointBuy.budget).toBe(25);
        expect(pbCtx.selectedFeats).toHaveLength(4);

        // Unpick pick:weapon_focus:1 -> leaves pick:weapon_focus:2 (Longbow) and both Extra Rages intact!
        AltBuilderAppPF.DEFAULT_OPTIONS.actions.unpickFeat.call(pbApp, {}, { dataset: { pickId: "pick:weapon_focus:1" } });
        const afterUnpickCtx = await pbApp._prepareContext();
        expect(afterUnpickCtx.selectedFeats).toHaveLength(3);
        expect(afterUnpickCtx.activeChoiceSets).toHaveLength(1);
        expect(afterUnpickCtx.activeChoiceSets[0]!.selectedValue).toBe("longbow");

        // 2. Saved rolled & imported plans restore their modes
        const rolledCtx = await new AltBuilderAppPF(makeActor(17, "rolled"))._prepareContext();
        expect(rolledCtx.abilityGenMode).toBe("rolled");
        const importedCtx = await new AltBuilderAppPF(makeActor(17, "imported"))._prepareContext();
        expect(importedCtx.abilityGenMode).toBe("imported");

        // 3. Live ability divergence switches to imported mode + warns user
        warnSpy.mockClear();
        const divergedCtx = await new AltBuilderAppPF(makeActor(20))._prepareContext();
        expect(divergedCtx.abilityGenMode).toBe("imported");
        expect(divergedCtx.warnings.some((w: string) => w.includes("imported mode"))).toBe(true);
        expect(warnSpy).toHaveBeenCalled();
      } finally {
        (globalThis as Record<string, unknown>).foundry = origFoundry;
        (globalThis as Record<string, unknown>).ui = origUi;
      }
    });

    it("validateModificationPurchasePrice rejects negative prices non-destructively while allowing non-negative and nullish values", () => {
      expect(validateModificationPurchasePrice(500).valid).toBe(true);
      expect(validateModificationPurchasePrice(0).valid).toBe(true);
      expect(validateModificationPurchasePrice(undefined).valid).toBe(true);
      expect(validateModificationPurchasePrice(-100).valid).toBe(false);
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
      expect(spec.legal).toBe(true);
      expect(spec.name).toBe("Legal Fighter");
      expect(spec.level).toBe(1);
    });
  });
});
