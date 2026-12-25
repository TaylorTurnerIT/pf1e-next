import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { assertFuzz } from "./_fuzz-config";
import {
  EITR_FEAT_ALIASES,
  EITR_REMOVED_FEAT_IDS,
  PF1_ALIGNMENTS,
  checkFeatPrerequisites,
  computeEffectiveFighterLevel,
  isEitrUniversalPrereqSatisfied,
  validateFeatSchedule,
  type ActorPrerequisiteState,
  type FeatDefinition,
  type PrerequisiteClause,
  type ScheduledFeatPick,
} from "../../module/engine/prerequisite-dag";
import type { AbilityKey, RulesetVariant } from "../../module/engine/types";
import {
  PRESTIGE_CLASS_CATALOG,
  PRESTIGE_CLASS_IDS,
  computeFractionalBaseBonuses,
  evaluatePrestigeClassProgression,
  type BabProgressionRate,
  type ClassProgressionEntry,
  type SaveProgressionRate,
} from "../../module/rules/prestige-and-fractional";
import { CompiledRuleIndex } from "../../module/rules/compiled-index";
import {
  createCharacterBuilderState,
  pickFeat,
  prepareCharacterBuilderContext,
  unpickFeat,
} from "../../module/ux-next/apps/character-builder";
import {
  BODY_SLOTS,
  COMPANION_BODY_FORMS,
  EIDOLON_BASE_FORMS,
  FAMILIAR_SPECIES_SLUGS,
  computeAnimalCompanionProfile,
  computeFamiliarProfile,
  deriveEidolonBaseStats,
  evaluateEidolonProfile,
  evaluateLeadership,
  evaluateShadowCompanion,
  evaluateSpiritualistPhantom,
  evaluateSynthesistFusedState,
  isCompanionBodySlotAllowed,
} from "../../module/rules/multibody-companion-engine";
import { allocateOccultistFocus } from "../../module/rules/occult-subsystems-engine";
import {
  CONSUMABLE_KINDS,
  METAMAGIC_ROD_MAX_SPELL_LEVEL,
  computePotionPriceGp,
  computeScrollPriceGp,
  computeWandPriceGp,
  evaluateAcceleratedDrinker,
  evaluateAlchemicalAllocation,
  evaluateAlchemicalAllocationSlotBudget,
  evaluateBrewPotionLegality,
  evaluateMetamagicRodUse,
  evaluateWeaponBlanch,
  normalizeConsumableKind,
  normalizeTargetRange,
} from "../../module/rules/consumables-engine";

const FILE_HINT = "tests/fuzz/F7-builder-prereqs-fractional-companions.fuzz.test.ts";

const POINT_BUY_COST_TABLE: Readonly<Record<number, number>> = {
  7: -4,
  8: -2,
  9: -1,
  10: 0,
  11: 1,
  12: 2,
  13: 3,
  14: 5,
  15: 7,
  16: 10,
  17: 13,
  18: 17,
};

const COMPACT_BUILDER_INDEX = new CompiledRuleIndex({
  featsPrereqs: {
    schemaVersion: "pf1-next-feats-prereqs-v1",
    original_book_verified: false,
    base1ppCount: 5,
    eitrNewCount: 0,
    totalCount: 5,
    feats: [
      {
        featId: "feat:power_attack",
        name: "Power Attack",
        types: ["combat"],
        eitrStatus: "removed",
        prerequisites: [
          { kind: "ability", ability: "str", min: 13 },
          { kind: "bab", min: 1 },
        ],
      },
      {
        featId: "feat:cleave",
        name: "Cleave",
        types: ["combat"],
        eitrStatus: "retained",
        prerequisites: [
          { kind: "ability", ability: "str", min: 13 },
          { kind: "bab", min: 1 },
          { kind: "feat", featId: "feat:power_attack" },
        ],
      },
      {
        featId: "feat:toughness",
        name: "Toughness",
        types: ["general"],
        eitrStatus: "retained",
        prerequisites: [],
      },
      {
        featId: "feat:extra_rage",
        name: "Extra Rage",
        types: ["general"],
        eitrStatus: "retained",
        repeatable: true,
        requiresDistinctChoice: false,
        prerequisites: [{ kind: "class-feature", featureTag: "rage" }],
      },
      {
        featId: "feat:weapon_focus",
        name: "Weapon Focus",
        types: ["combat"],
        eitrStatus: "altered",
        eitrWeaponGroupUpgrade: true,
        repeatable: true,
        requiresDistinctChoice: true,
        prerequisites: [
          { kind: "bab", min: 1 },
          { kind: "proficiency", proficiency: "weapon:selected" },
        ],
      },
    ],
  },
});

function fisherYatesShuffle<T>(items: readonly T[], swapIndices: readonly number[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.abs(swapIndices[i % swapIndices.length] ?? 0) % (i + 1);
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function makeBasePrereqState(overrides: Partial<ActorPrerequisiteState> = {}): ActorPrerequisiteState {
  return {
    rulesetVariant: "paizo_1pp",
    bab: 10,
    alignment: "N",
    abilities: { str: 16, dex: 16, con: 14, int: 14, wis: 14, cha: 14 },
    skillRanks: { perception: 10, spellcraft: 10 },
    classLevels: { fighter: 10 },
    characterLevel: 10,
    ownedFeats: [],
    archetypes: [],
    baseClassFeatures: [],
    ...overrides,
  };
}

describe("F7 — Builder, Prerequisite DAG, Fractional Multiclass, Companions & Consumables Fuzz", () => {
  /* ------------------------------------------------------------------------ */
  /*  1. Prerequisite DAG (`module/engine/prerequisite-dag.ts`)               */
  /* ------------------------------------------------------------------------ */
  describe("1. prerequisite-dag.ts — Schedules, Chronology, EitR vs 1PP & Disjunctive OR", () => {
    it("is permutation-invariant for multi-level and same-level feat schedules and rejects chronological inversions", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 1, max: 6 }),
          fc.array(fc.integer({ min: 1, max: 20 }), { minLength: 4, maxLength: 4 }),
          fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 6, maxLength: 6 }),
          fc.constantFrom("paizo_1pp" as RulesetVariant, "eitr_2021" as RulesetVariant),
          (chainLen, rawLevels, permSeeds, variant) => {
            const levels = [...rawLevels].sort((a, b) => a - b);
            // Build a 4-node DAG chain F0 -> F1 -> F2 -> F3 with BAB prerequisites
            const allFeats: readonly FeatDefinition[] = [
              { id: "feat:chain_0", name: "Chain 0", prerequisites: [{ kind: "bab", min: 1 }] },
              {
                id: "feat:chain_1",
                name: "Chain 1",
                prerequisites: [{ kind: "feat", featId: "feat:chain_0" }, { kind: "bab", min: 1 }],
              },
              {
                id: "feat:chain_2",
                name: "Chain 2",
                prerequisites: [{ kind: "feat", featId: "feat:chain_1" }, { kind: "bab", min: 3 }],
              },
              {
                id: "feat:chain_3",
                name: "Chain 3",
                prerequisites: [{ kind: "feat", featId: "feat:chain_2" }, { kind: "bab", min: 6 }],
              },
            ];
            const feats: FeatDefinition[] = allFeats.slice(0, Math.min(4, Math.max(2, chainLen)));

            const picks: ScheduledFeatPick[] = feats.map((feat, idx) => ({
              feat,
              takenLevel: levels[idx]!,
            }));
            const shuffled = fisherYatesShuffle(picks, permSeeds);

            const stateAt = (lvl: number, priorFeats: readonly string[]): ActorPrerequisiteState =>
              makeBasePrereqState({
                rulesetVariant: variant,
                bab: lvl,
                characterLevel: lvl,
                classLevels: { fighter: lvl },
                ownedFeats: [...priorFeats],
              });

            const resOrig = validateFeatSchedule(picks, stateAt);
            const resShuf = validateFeatSchedule(shuffled, stateAt);

            expect(resShuf.legal).toBe(resOrig.legal);
            expect(resShuf.hasCycle).toBe(resOrig.hasCycle);
            expect(resOrig.hasCycle).toBe(false);

            // Chronological inversion: taking F1 strictly BEFORE F0 must ALWAYS be illegal
            const lowLvl = levels[0]!;
            const highLvl = Math.min(20, lowLvl + 2);
            if (highLvl > lowLvl) {
              const inverted: ScheduledFeatPick[] = [
                { feat: feats[0]!, takenLevel: highLvl },
                { feat: feats[1]!, takenLevel: lowLvl },
              ];
              const invRes = validateFeatSchedule(inverted, stateAt);
              expect(invRes.legal).toBe(false);
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("detects cycles, rejects out-of-range takenLevels, firstLevelOnly > 1, non-repeatable duplicates & duplicate choices", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: -3, max: 25 }),
          fc.boolean(),
          fc.constantFrom("longsword", "dagger", "rapier", ""),
          (lvl, duplicateChoice, choice) => {
            const stateAt = (l: number, priorFeats: readonly string[]): ActorPrerequisiteState =>
              makeBasePrereqState({
                bab: Math.max(1, l),
                characterLevel: Math.max(1, l),
                classLevels: { fighter: Math.max(1, l) },
                ownedFeats: [...priorFeats],
              });

            // Cycle A <-> B always flagged
            const cycA: FeatDefinition = { id: "feat:cyc_a", name: "Cyc A", prerequisites: [{ kind: "feat", featId: "feat:cyc_b" }] };
            const cycB: FeatDefinition = { id: "feat:cyc_b", name: "Cyc B", prerequisites: [{ kind: "feat", featId: "feat:cyc_a" }] };
            const cycRes = validateFeatSchedule(
              [{ feat: cycA, takenLevel: 1 }, { feat: cycB, takenLevel: 1 }],
              stateAt,
            );
            expect(cycRes.hasCycle).toBe(true);
            expect(cycRes.legal).toBe(false);

            // takenLevel bounds [1, 20] & firstLevelOnly
            const flFeat: FeatDefinition = { id: "feat:first_only", name: "First Only", firstLevelOnly: true, prerequisites: [] };
            const flRes = validateFeatSchedule([{ feat: flFeat, takenLevel: lvl }], stateAt);
            expect(flRes.legal).toBe(lvl === 1);

            // Non-repeatable duplicate rejected
            const uniqueFeat: FeatDefinition = { id: "feat:unique_x", name: "Unique X", prerequisites: [] };
            const dupRes = validateFeatSchedule(
              [{ feat: uniqueFeat, takenLevel: 1 }, { feat: uniqueFeat, takenLevel: 3 }],
              stateAt,
            );
            expect(dupRes.legal).toBe(false);

            // requiresDistinctChoice enforcement
            const choiceFeat: FeatDefinition = {
              id: "feat:choice_x",
              name: "Choice X",
              repeatable: true,
              requiresDistinctChoice: true,
              prerequisites: [],
            };
            const c2 = duplicateChoice ? choice : (choice === "longsword" ? "dagger" : "longsword");
            const chRes = validateFeatSchedule(
              [
                { feat: choiceFeat, takenLevel: 1, choiceValue: choice },
                { feat: choiceFeat, takenLevel: 3, choiceValue: c2 },
              ],
              stateAt,
            );
            const expectedLegal = choice.length > 0 && c2.length > 0 && choice !== c2;
            expect(chRes.legal).toBe(expectedLegal);
          },
        ),
        { baseRuns: 250, fileHint: FILE_HINT },
      );
    });

    it("isolates EitR 2021 removed feats, universal prereqs, and consolidated aliases from paizo_1pp", () => {
      const aliasEntries = Object.entries(EITR_FEAT_ALIASES);

      assertFuzz(
        fc.property(
          fc.constantFrom(...EITR_REMOVED_FEAT_IDS),
          fc.integer({ min: 0, max: 12 }),
          fc.constantFrom(...aliasEntries),
          (removedId, bab, [consolidatedFeatId, satisfiedIds]) => {
            const removedFeat: FeatDefinition = {
              id: removedId,
              name: removedId,
              prerequisites: [],
            };
            const eitrCheck = checkFeatPrerequisites(
              removedFeat,
              makeBasePrereqState({ rulesetVariant: "eitr_2021", bab }),
            );
            expect(eitrCheck.legal).toBe(false);
            expect(eitrCheck.blockedByEitrRemoval).toBe(true);

            const ppCheck = checkFeatPrerequisites(
              removedFeat,
              makeBasePrereqState({ rulesetVariant: "paizo_1pp", bab }),
            );
            expect(ppCheck.blockedByEitrRemoval).toBe(false);

            // Universal prereqs exact BAB boundary
            expect(isEitrUniversalPrereqSatisfied(bab, "feat:weapon_finesse")).toBe(true);
            expect(isEitrUniversalPrereqSatisfied(bab, "feat:power_attack")).toBe(bab >= 1);
            expect(isEitrUniversalPrereqSatisfied(bab, "feat:deadly_aim")).toBe(bab >= 1);
            expect(isEitrUniversalPrereqSatisfied(bab, "feat:combat_expertise")).toBe(bab >= 1);

            // Consolidated alias satisfies downstream 1PP feat under EitR ONLY (not 1PP)
            const aliasTarget = satisfiedIds.find((id) => id !== consolidatedFeatId);
            if (aliasTarget) {
              const downstream: FeatDefinition = {
                id: "feat:downstream_probe",
                name: "Downstream Probe",
                prerequisites: [{ kind: "feat", featId: aliasTarget }],
              };
              const resEitr = checkFeatPrerequisites(
                downstream,
                makeBasePrereqState({
                  rulesetVariant: "eitr_2021",
                  bab: 0,
                  classLevels: { wizard: 1 },
                  characterLevel: 1,
                  ownedFeats: [consolidatedFeatId],
                }),
              );
              expect(resEitr.legal).toBe(true);

              const res1pp = checkFeatPrerequisites(
                downstream,
                makeBasePrereqState({
                  rulesetVariant: "paizo_1pp",
                  bab: 0,
                  classLevels: { wizard: 1 },
                  characterLevel: 1,
                  ownedFeats: [consolidatedFeatId],
                }),
              );
              expect(res1pp.legal).toBe(false);
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });

    it("obeys exact boolean disjunction for any-of clauses and Fighter/Unchained equivalences", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 8, max: 20 }),
          fc.integer({ min: 0, max: 12 }),
          fc.integer({ min: 0, max: 10 }),
          fc.integer({ min: 0, max: 10 }),
          fc.constantFrom(...PF1_ALIGNMENTS),
          (strScore, bab, ftrLvl, swashLvl, alignment) => {
            const c1: PrerequisiteClause = { kind: "ability", ability: "str", min: 15 };
            const c2: PrerequisiteClause = { kind: "bab", min: 6 };
            const c3: PrerequisiteClause = { kind: "class-level", classTag: "fighter", minLevel: 8 };
            const c4: PrerequisiteClause = { kind: "alignment", requirement: "lawful" };

            const state = makeBasePrereqState({
              bab,
              alignment,
              abilities: { str: strScore, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
              classLevels: {
                ...(ftrLvl > 0 ? { fighter: ftrLvl } : {}),
                ...(swashLvl > 0 ? { swashbuckler: swashLvl } : {}),
              },
              characterLevel: Math.max(1, ftrLvl + swashLvl),
            });

            const checkClause = (cl: PrerequisiteClause) =>
              checkFeatPrerequisites({ id: "feat:p", name: "P", prerequisites: [cl] }, state).legal;

            const orRes = checkClause({ kind: "any-of", clauses: [c1, c2, c3, c4] });
            const expectedOr = checkClause(c1) || checkClause(c2) || checkClause(c3) || checkClause(c4);
            expect(orRes).toBe(expectedOr);

            // Fighter + Swashbuckler additive equivalence
            const effFtr = computeEffectiveFighterLevel(state.classLevels);
            expect(effFtr).toBe(ftrLvl + swashLvl);

            // Unchained Barbarian satisfies base Barbarian class-level prereq
            if (ftrLvl >= 1) {
              const barbPrereq = checkFeatPrerequisites(
                {
                  id: "feat:barb_probe",
                  name: "Barb Probe",
                  prerequisites: [{ kind: "class-level", classTag: "barbarian", minLevel: ftrLvl }],
                },
                makeBasePrereqState({
                  classLevels: { unchained_barbarian: ftrLvl },
                  characterLevel: ftrLvl,
                }),
              );
              expect(barbPrereq.legal).toBe(true);
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  2. Prestige & Fractional Multiclass (`prestige-and-fractional.ts`)      */
  /* ------------------------------------------------------------------------ */
  describe("2. prestige-and-fractional.ts — Exact Integer-Rational Fractional Math & Prestige Binding", () => {
    it("computes exact denominator-4 BAB and denominator-6 saves with single +2 good-save, level-0 immunity, order invariance & monotonicity", () => {
      const babRateArb = fc.constantFrom<BabProgressionRate>("high", "med", "low");
      const saveRateArb = fc.constantFrom<SaveProgressionRate>("good", "poor");
      const entryArb = fc.oneof(
        fc.record({
          classSlug: fc.constantFrom("fighter", "cleric", "wizard", "rogue", "monk", "vigilante"),
          level: fc.integer({ min: 0, max: 6 }),
          babRate: babRateArb,
          fortRate: saveRateArb,
          refRate: saveRateArb,
          willRate: saveRateArb,
          isPrestige: fc.constant(false),
          vigilanteSpecialization: fc.constantFrom("avenger" as const, "stalker" as const),
        }),
        fc.constantFrom(...PRESTIGE_CLASS_IDS).chain((pid) => {
          const spec = PRESTIGE_CLASS_CATALOG[pid]!;
          return fc.integer({ min: 0, max: 5 }).map((level): ClassProgressionEntry => ({
            classSlug: pid,
            level,
            babRate: spec.babRate,
            fortRate: spec.fortRate,
            refRate: spec.refRate,
            willRate: spec.willRate,
            isPrestige: true,
          }));
        }),
      );

      assertFuzz(
        fc.property(
          fc.array(entryArb, { minLength: 1, maxLength: 6 }),
          fc.array(fc.integer({ min: 0, max: 50 }), { minLength: 6, maxLength: 6 }),
          (rawEntries, permSeeds) => {
            // Cap total levels to <= 20
            let budget = 20;
            const entries: ClassProgressionEntry[] = rawEntries.map((e) => {
              const lvl = Math.min(budget, e.level);
              budget -= lvl;
              return { ...e, level: lvl };
            });

            const res = computeFractionalBaseBonuses(entries);

            // Exact integer-rational BAB (denominator 4) & saves (denominator 6)
            let expBab4 = 0;
            let expFort6 = 0;
            let expRef6 = 0;
            let expWill6 = 0;
            let hasGoodFort = false;
            let hasGoodRef = false;
            let hasGoodWill = false;
            let expTotalLvl = 0;

            for (const e of entries) {
              if (e.level <= 0) continue;
              expTotalLvl += e.level;
              const effBab =
                e.classSlug === "vigilante" && e.vigilanteSpecialization
                  ? (e.vigilanteSpecialization === "avenger" ? "high" : "med")
                  : e.babRate;
              expBab4 += (effBab === "high" ? 4 : effBab === "med" ? 3 : 2) * e.level;
              expFort6 += (e.fortRate === "good" ? 3 : 2) * e.level;
              expRef6 += (e.refRate === "good" ? 3 : 2) * e.level;
              expWill6 += (e.willRate === "good" ? 3 : 2) * e.level;
              if (e.fortRate === "good") hasGoodFort = true;
              if (e.refRate === "good") hasGoodRef = true;
              if (e.willRate === "good") hasGoodWill = true;
            }

            if (hasGoodFort) expFort6 += 12;
            if (hasGoodRef) expRef6 += 12;
            if (hasGoodWill) expWill6 += 12;

            expect(res.totalLevel).toBe(expTotalLvl);
            expect(res.fractionalBabRational).toEqual({ numerator: expBab4, denominator: 4 });
            expect(res.fractionalBab).toBe(Math.floor(expBab4 / 4));
            expect(res.fractionalSaveRationals.fort).toEqual({ numerator: expFort6, denominator: 6 });
            expect(res.fractionalSaveRationals.ref).toEqual({ numerator: expRef6, denominator: 6 });
            expect(res.fractionalSaveRationals.will).toEqual({ numerator: expWill6, denominator: 6 });
            expect(res.fractionalSaves.fort).toBe(Math.floor(expFort6 / 6));
            expect(res.fractionalSaves.ref).toBe(Math.floor(expRef6 / 6));
            expect(res.fractionalSaves.will).toBe(Math.floor(expWill6 / 6));

            // Level-0 good-save class NEVER triggers +2 good-save bonus
            const withZeroDip = computeFractionalBaseBonuses([
              ...entries,
              {
                classSlug: "monk",
                level: 0,
                babRate: "med",
                fortRate: "good",
                refRate: "good",
                willRate: "good",
              },
            ]);
            expect(withZeroDip.fractionalBab).toBe(res.fractionalBab);
            expect(withZeroDip.fractionalSaves).toEqual(res.fractionalSaves);
            expect(withZeroDip.goodSaveOneTimeBonusApplied).toEqual(res.goodSaveOneTimeBonusApplied);

            // Permutation invariance
            const shuffled = fisherYatesShuffle(entries, permSeeds);
            const shufRes = computeFractionalBaseBonuses(shuffled);
            expect(shufRes.fractionalBab).toBe(res.fractionalBab);
            expect(shufRes.fractionalBabRational).toEqual(res.fractionalBabRational);
            expect(shufRes.fractionalSaves).toEqual(res.fractionalSaves);
            expect(shufRes.fractionalSaveRationals).toEqual(res.fractionalSaveRationals);

            // Monotonicity on adding +1 level to first entry
            const boosted = computeFractionalBaseBonuses([
              { ...entries[0]!, level: entries[0]!.level + 1 },
              ...entries.slice(1),
            ]);
            expect(boosted.fractionalBab).toBeGreaterThanOrEqual(res.fractionalBab);
            expect(boosted.fractionalSaves.fort).toBeGreaterThanOrEqual(res.fractionalSaves.fort);
            expect(boosted.fractionalSaves.ref).toBeGreaterThanOrEqual(res.fractionalSaves.ref);
            expect(boosted.fractionalSaves.will).toBeGreaterThanOrEqual(res.fractionalSaves.will);
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });

    it("rejects SLA-only casting advancement, enforces single-vs-dual prestige binding, and caps Prestigious Spellcaster", () => {
      assertFuzz(
        fc.property(
          fc.constantFrom(...PRESTIGE_CLASS_IDS),
          fc.integer({ min: 0, max: 11 }),
          fc.boolean(),
          fc.integer({ min: 0, max: 5 }),
          fc.boolean(),
          (prestigeId, pLvl, isSlaOnly, psCount, bindTwo) => {
            const spec = PRESTIGE_CLASS_CATALOG[prestigeId]!;
            const targets =
              spec.castingMode === "none"
                ? (bindTwo ? ["wizard"] : [])
                : spec.castingMode === "dual_arcane_divine"
                  ? (bindTwo ? ["wizard", "cleric"] : ["wizard"])
                  : (bindTwo ? ["wizard", "sorcerer"] : ["wizard"]);

            const res = evaluatePrestigeClassProgression({
              candidate: {
                bab: 10,
                alignment: "N",
                skillRanks: {
                  disable_device: 10,
                  escape_artist: 10,
                  knowledge_arcana: 10,
                  knowledge_religion: 10,
                  knowledge_geography: 10,
                  knowledge_planes: 10,
                  perform_dance: 10,
                  stealth: 10,
                  disguise: 10,
                  acrobatics: 10,
                  perform: 10,
                  intimidate: 10,
                  linguistics: 10,
                  perform_oratory: 10,
                  profession_scribe: 10,
                },
                feats: [
                  "combat_reflexes",
                  "dodge",
                  "mobility",
                  "weapon_finesse",
                  "point_blank_shot",
                  "precise_shot",
                  "weapon_focus_longbow",
                  "endurance",
                  "toughness",
                  "heavy_armor_proficiency",
                  "deific_obedience",
                  "skill_focus_knowledge",
                  "favored_prestige_class",
                  "prestigious_spellcaster",
                  "empower_spell",
                  "extend_spell",
                  "quicken_spell",
                ],
                sneakAttackDice: 3,
                hasAllMartialWeaponProficiency: true,
                hasLightAndMediumArmorProficiency: true,
                knownSpells: ["mage_hand"],
                divinationSpellCount: 7,
                race: "elf",
                passedHellknightTest: true,
                completedAssassinKill: true,
                castingClasses: [
                  { classSlug: "wizard", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3, isSpellLikeAbility: isSlaOnly },
                  { classSlug: "sorcerer", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3, isSpontaneous: true, isSpellLikeAbility: isSlaOnly },
                  { classSlug: "cleric", tradition: "divine", baseLevels: 5, maxSpellLevel: 3, isSpellLikeAbility: isSlaOnly },
                ],
              },
              advancement: {
                prestigeClassId: prestigeId,
                prestigeLevels: pLvl,
                boundTargetClasses: targets,
              },
              favoredPrestigeClass: prestigeId,
              prestigiousSpellcasterCount: psCount,
            });

            // SLA-only casting NEVER satisfies casting entry or advancement
            if (isSlaOnly && spec.castingMode !== "none" && !spec.allowNonCastingAlignedClass) {
              expect(res.legal).toBe(false);
            }
            // Single-target casting prestige cannot bind 2 classes simultaneously
            if (
              spec.castingMode !== "none"
              && spec.castingMode !== "dual_arcane_divine"
              && bindTwo
            ) {
              expect(res.legal).toBe(false);
            }
            // Prestigious Spellcaster cannot recover more than actually taken dead levels
            if (psCount > res.deadLevelsTaken.length) {
              expect(res.legal).toBe(false);
            }
            expect(res.totalAdvancementLevels).toBe(res.baseAdvancementLevels + res.deadLevelsRecovered);
            expect(res.totalAdvancementLevels).toBeLessThanOrEqual(Math.max(0, Math.min(10, pLvl)));
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  3. Character Builder (`module/ux-next/apps/character-builder.ts`)       */
  /* ------------------------------------------------------------------------ */
  describe("3. character-builder.ts — Point-Buy [7, 18] Budget Laws & Pick/Unpick Round-Trip", () => {
    it("enforces exact PF1e point-buy cost table, [7, 18] gate in point-buy mode, and [3, 25] hard bounds", () => {
      const scoreArb = fc.integer({ min: 2, max: 27 });

      assertFuzz(
        fc.property(
          fc.tuple(scoreArb, scoreArb, scoreArb, scoreArb, scoreArb, scoreArb),
          fc.constantFrom(10, 15, 20, 25),
          fc.constantFrom("point-buy" as const, "rolled" as const, "imported" as const),
          ([str, dex, con, int, wis, cha], budget, mode) => {
            const abilities: Record<AbilityKey, number> = { str, dex, con, int, wis, cha };
            const vals = [str, dex, con, int, wis, cha];

            const state = createCharacterBuilderState({
              name: "Fuzz Hero",
              alignment: "N",
              abilityGenMode: mode,
              pointBuyBudget: budget,
              classLevels: { fighter: 1 },
              baseAbilities: abilities,
              index: COMPACT_BUILDER_INDEX,
            });
            const ctx = prepareCharacterBuilderContext(state, COMPACT_BUILDER_INDEX);

            const allInPointBuyRange = vals.every((v) => v >= 7 && v <= 18);
            const allInHardRange = vals.every((v) => v >= 3 && v <= 25);

            if (allInPointBuyRange) {
              const expectedSpent = vals.reduce((acc, v) => acc + (POINT_BUY_COST_TABLE[v] ?? 0), 0);
              expect(ctx.pointBuy.spent).toBe(expectedSpent);
              expect(ctx.pointBuy.remaining).toBe(budget - expectedSpent);
              expect(ctx.pointBuy.overBudget).toBe(expectedSpent > budget);
              if (mode === "point-buy" && expectedSpent > budget) {
                expect(ctx.canFinalize).toBe(false);
              }
            } else if (mode === "point-buy") {
              // Scores < 7 or > 18 MUST NOT bypass point-buy legality
              expect(ctx.canFinalize).toBe(false);
            }

            if (!allInHardRange) {
              expect(ctx.canFinalize).toBe(false);
            }
          },
        ),
        { baseRuns: 250, fileHint: FILE_HINT },
      );
    });

    it("preserves exact state on pickFeat -> unpickFeat round-trip without clobbering siblings or mutating input", () => {
      const pickOpArb = fc.constantFrom(
        { featId: "feat:toughness", takenLevel: 1, choiceValue: undefined },
        { featId: "feat:power_attack", takenLevel: 1, choiceValue: undefined },
        { featId: "feat:extra_rage", takenLevel: 1, choiceValue: undefined },
        { featId: "feat:extra_rage", takenLevel: 3, choiceValue: undefined },
        { featId: "feat:weapon_focus", takenLevel: 1, choiceValue: "longsword" },
        { featId: "feat:weapon_focus", takenLevel: 2, choiceValue: "dagger" },
        { featId: "feat:weapon_focus", takenLevel: 3, choiceValue: "rapier" },
      );

      assertFuzz(
        fc.property(
          fc.array(pickOpArb, { minLength: 1, maxLength: 6 }),
          (ops) => {
            let state = createCharacterBuilderState({
              name: "RoundTrip Fuzz",
              alignment: "CN",
              classLevels: { barbarian: 4, fighter: 2 },
              baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
              index: COMPACT_BUILDER_INDEX,
            });

            for (const op of ops) {
              const beforeSnapshot = JSON.stringify({
                selectedFeats: state.selectedFeats,
                choiceSelections: state.choiceSelections,
              });

              const picked = pickFeat(state, op.featId, {
                takenLevel: op.takenLevel,
                ...(op.choiceValue ? { choiceValue: op.choiceValue } : {}),
                index: COMPACT_BUILDER_INDEX,
              });

              // Input state must never be mutated
              expect(
                JSON.stringify({
                  selectedFeats: state.selectedFeats,
                  choiceSelections: state.choiceSelections,
                }),
              ).toBe(beforeSnapshot);

              if (picked.selectedFeats.length === state.selectedFeats.length + 1) {
                const added = picked.selectedFeats[picked.selectedFeats.length - 1]!;
                // Immediate unpick restores exact prior selectedFeats & choiceSelections
                const unpicked = unpickFeat(picked, added.pickId);
                expect(unpicked.selectedFeats).toEqual(state.selectedFeats);
                expect(unpicked.choiceSelections).toEqual(state.choiceSelections);

                // Keep the valid pick to test multi-pick sibling preservation
                state = picked;
              }
            }

            // Unpicking all accumulated picks in reverse order empties selectedFeats cleanly
            let drain = state;
            for (let i = state.selectedFeats.length - 1; i >= 0; i -= 1) {
              const target = state.selectedFeats[i]!;
              drain = unpickFeat(drain, target.pickId);
              expect(drain.selectedFeats).toHaveLength(i);
            }
            expect(drain.selectedFeats).toHaveLength(0);
          },
        ),
        { baseRuns: 200, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  4. Multi-Body Companions (`multibody-companion-engine.ts`)              */
  /* ------------------------------------------------------------------------ */
  describe("4. multibody-companion-engine.ts — Eidolons, SLA Exclusion, Boon Companion, Slots & Leadership", () => {
    it("enforces Eidolon + Summon Monster SLA exclusion, max attacks, evolution pool, shared slots, Unchained Str & KO/AMF", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 20 }),
          fc.boolean(),
          fc.boolean(),
          fc.constantFrom(...EIDOLON_BASE_FORMS),
          fc.integer({ min: -5, max: 80 }),
          fc.boolean(),
          fc.integer({ min: 0, max: 4 }),
          fc.integer({ min: 0, max: 10 }),
          fc.integer({ min: 0, max: 30 }),
          fc.boolean(),
          fc.boolean(),
          fc.subarray([...BODY_SLOTS], { minLength: 0, maxLength: 4 }),
          fc.subarray([...BODY_SLOTS], { minLength: 0, maxLength: 4 }),
          fc.boolean(),
          (
            sumLvl,
            isUnchained,
            isMasterSummoner,
            baseForm,
            sumHp,
            eidActiveReq,
            activeSla,
            natAttacks,
            epSpent,
            hasLarge,
            hasHuge,
            sumSlots,
            eidSlots,
            inAmf,
          ) => {
            const prof = evaluateEidolonProfile({
              summonerLevel: sumLvl,
              isUnchained,
              isMasterSummoner,
              baseForm,
              summonerCurrentHp: sumHp,
              eidolonActive: eidActiveReq,
              activeSlaSummons: activeSla,
              naturalAttackCount: natAttacks,
              evolutionPointsSpent: epSpent,
              hasLargeEvolution: hasLarge,
              hasHugeEvolution: hasHuge,
              summonerEquippedSlots: sumSlots,
              eidolonEquippedSlots: eidSlots,
              inAntimagicField: inAmf,
            });

            if (sumLvl < 1) {
              expect(prof.hasEidolon).toBe(false);
              return;
            }

            // Master Summoner Lesser Eidolon scaling & SLA concurrency
            if (isMasterSummoner) {
              expect(prof.effectiveEidolonLevel).toBe(Math.max(1, Math.floor(sumLvl / 2)));
              expect(prof.maxConcurrentSlaWhileEidolonActive).toBe(1);
            } else {
              expect(prof.effectiveEidolonLevel).toBe(sumLvl);
              expect(prof.maxConcurrentSlaWhileEidolonActive).toBe(0);
            }

            // Summoner KO or AMF suppresses Eidolon
            if (sumHp <= 0) {
              expect(prof.banishedBySummonerKo).toBe(true);
              expect(prof.eidolonActive).toBe(false);
            }
            if (inAmf) {
              expect(prof.suppressedByAntimagicField).toBe(true);
              expect(prof.eidolonActive).toBe(false);
            }

            // Eidolon + Summon Monster SLA mutual exclusion
            if (prof.eidolonActive && activeSla > prof.maxConcurrentSlaWhileEidolonActive) {
              expect(prof.concurrencyLegal).toBe(false);
              expect(prof.legal).toBe(false);
            }

            // Max natural attacks & evolution pool caps
            if (natAttacks > prof.maxNaturalAttacks) {
              expect(prof.legal).toBe(false);
            }
            if (prof.evolutionPointsSpent > prof.evolutionPoolMax) {
              expect(prof.legal).toBe(false);
            }

            // Shared magic item slot conflicts (max 2 rings, max 1 per other slot)
            const counts = new Map<string, number>();
            for (const s of [...sumSlots, ...eidSlots]) {
              counts.set(s, (counts.get(s) ?? 0) + 1);
            }
            const hasExpectedConflict = [...counts.entries()].some(
              ([slot, cnt]) => cnt > (slot === "ring" ? 2 : 1),
            );
            expect(prof.sharedSlotConflicts.length > 0).toBe(hasExpectedConflict);
            if (hasExpectedConflict) {
              expect(prof.legal).toBe(false);
            }

            // Unchained Large/Huge Str (+4/+8) vs Chained Large/Huge Str (+8/+16)
            if (hasLarge) {
              const chainedStats = deriveEidolonBaseStats(prof.effectiveEidolonLevel, baseForm, true, hasHuge, false);
              const unchainedStats = deriveEidolonBaseStats(prof.effectiveEidolonLevel, baseForm, true, hasHuge, true);
              const expectedStrDelta = hasHuge ? 8 : 4;
              expect(chainedStats.abilities.str - unchainedStats.abilities.str).toBe(expectedStrDelta);
            }
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });

    it("enforces Boon Companion +4/totalLevel caps on Animal Companions & Familiars and non-biped weapon/shield slot bans", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: 0, max: 12 }),
          fc.integer({ min: 0, max: 12 }),
          fc.integer({ min: 0, max: 12 }),
          fc.integer({ min: 0, max: 10 }),
          fc.boolean(),
          fc.constantFrom(...COMPANION_BODY_FORMS),
          fc.constantFrom(...BODY_SLOTS),
          fc.constantFrom(...FAMILIAR_SPECIES_SLUGS),
          (druidLvl, rangerLvl, paladinLvl, fighterLvl, hasBoon, bodyForm, slot, species) => {
            const totalLvl = Math.max(1, druidLvl + rangerLvl + paladinLvl + fighterLvl);
            const comp = computeAnimalCompanionProfile({
              classLevels: [
                { classSlug: "druid", level: druidLvl },
                { classSlug: "ranger", level: rangerLvl },
                { classSlug: "paladin", level: paladinLvl },
                { classSlug: "fighter", level: fighterLvl },
              ],
              totalCharacterLevel: totalLvl,
              hasBoonCompanion: hasBoon,
            });

            const expectedBase =
              druidLvl
              + (rangerLvl >= 4 ? rangerLvl - 3 : 0)
              + (paladinLvl >= 5 ? paladinLvl : 0);
            expect(comp.baseEffectiveDruidLevel).toBe(expectedBase);
            expect(comp.effectiveDruidLevel).toBeLessThanOrEqual(Math.min(20, totalLvl));
            expect(comp.boonCompanionBonus).toBeLessThanOrEqual(4);
            expect(comp.boonCompanionBonus).toBeGreaterThanOrEqual(0);
            if (expectedBase === 0) {
              expect(comp.hasCompanion).toBe(false);
              expect(comp.boonCompanionBonus).toBe(0);
              expect(comp.effectiveDruidLevel).toBe(0);
            }

            // Familiar Boon Companion cap + Sorcerer without Arcane Bloodline never leaks familiar levels
            const fam = computeFamiliarProfile({
              masterClassLevels: [
                { classSlug: "wizard", level: druidLvl },
                { classSlug: "sorcerer", level: rangerLvl }, // lacks feature token -> 0 contribution!
                { classSlug: "fighter", level: fighterLvl },
              ],
              totalCharacterLevel: totalLvl,
              masterMaxHp: 40,
              masterBab: 5,
              masterSaves: { fort: 3, ref: 3, will: 5 },
              species,
              hasBoonCompanion: hasBoon,
            });
            expect(fam.effectiveMasterLevel).toBeLessThanOrEqual(Math.min(20, totalLvl));
            expect(fam.boonCompanionBonus).toBeLessThanOrEqual(4);
            if (druidLvl === 0) {
              expect(fam.hasFamiliar).toBe(false);
              expect(fam.effectiveMasterLevel).toBe(0);
            }

            // Non-biped body forms NEVER allow weapon or shield slots even with Extra Item Slot
            if (bodyForm !== "biped" && (slot === "weapon" || slot === "shield")) {
              expect(isCompanionBodySlotAllowed(bodyForm, slot, ["weapon", "shield"])).toBe(false);
            }
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });

    it("enforces Synthesist fusion, Leadership caps, Phantom/Shadow companions, and 4*CL undead HD pool (including CL <= 0 traps)", () => {
      assertFuzz(
        fc.property(
          fc.integer({ min: -5, max: 20 }),
          fc.integer({ min: -4, max: 12 }),
          fc.integer({ min: -3, max: 10 }),
          fc.boolean(),
          fc.constantFrom("none" as const, "cure_spell" as const, "rejuvenate_eidolon" as const, "life_link" as const),
          fc.boolean(),
          (lvl, chaMod, leadMods, wearsArmor, healKind, inAmf) => {
            // Synthesist fused state
            const synth = evaluateSynthesistFusedState({
              summonerAbilities: { str: 8, dex: 10, con: 12, int: 14, wis: 12, cha: 18 },
              eidolonAbilities: { str: 20, dex: 14, con: 16, int: 7, wis: 10, cha: 11 },
              summonerMaxHp: 45,
              eidolonMaxHp: 60,
              wearsPhysicalArmorWhileFused: wearsArmor,
              claimedArmorAcBonus: wearsArmor ? 6 : 0,
              healingAttemptKind: healKind,
              inAntimagicField: inAmf,
            });
            if (inAmf) {
              expect(synth.fusedActive).toBe(false);
              expect(synth.fusedAbilities.str).toBe(8);
              expect(synth.tempHpPool).toBe(0);
            } else {
              expect(synth.fusedAbilities.str).toBe(20);
              expect(synth.fusedAbilities.cha).toBe(18);
              expect(synth.tempHpPool).toBe(60);
            }
            if (wearsArmor) {
              expect(synth.effectiveArmorAcBonus).toBe(0);
              expect(synth.legal).toBe(false);
            }
            if (healKind === "cure_spell") {
              expect(synth.tempHpHealingAllowed).toBe(false);
              expect(synth.legal).toBe(false);
            }

            // Leadership caps
            const lead = evaluateLeadership({
              characterLevel: lvl,
              hasLeadershipFeat: true,
              chaMod,
              modifiers: leadMods,
            });
            if (lvl < 7) {
              expect(lead.eligible).toBe(false);
              expect(lead.maxCohortLevel).toBe(0);
            } else {
              expect(lead.maxCohortLevel).toBeLessThanOrEqual(lvl - 2);
            }
            if (leadMods > 6) {
              expect(lead.legal).toBe(false);
            }

            // Spiritualist Phantom & Shadowdancer Shadow Companion
            const phantom = evaluateSpiritualistPhantom({
              spiritualistLevel: lvl,
              manifestation: wearsArmor ? "incorporeal" : "ectoplasmic",
              inAntimagicField: inAmf,
            });
            if (lvl < 1) expect(phantom.hasPhantom).toBe(false);
            if (inAmf) expect(phantom.activeManifestation).toBe(false);

            const shadow = evaluateShadowCompanion({
              shadowdancerLevel: lvl,
              masterMaxHp: 50,
              masterBab: 7,
              masterBaseSaves: { fort: 3, ref: 6, will: 3 },
              inAntimagicField: inAmf,
            });
            expect(shadow.hasShadowCompanion).toBe(lvl >= 3);
            expect(shadow.active).toBe(lvl >= 3 && !inAmf);

            // 4 * CL controlled undead HD pool trap (including CL = 0 and negative CL!)
            const undeadFocus = allocateOccultistFocus({
              occultistLevel: lvl,
              intMod: Math.max(0, chaMod),
              bonusFocus: 40,
              allocations: [{ school: "necromancy", points: Math.max(0, lvl * 3) }],
            });
            const necro = undeadFocus.resonantPowers[0];
            if (lvl <= 0) {
              expect(undeadFocus.totalFocusPool).toBe(0);
              expect(necro?.resonantBonus ?? 0).toBe(0);
            } else {
              expect(necro!.resonantBonus).toBeLessThanOrEqual(4 * lvl);
            }
          },
        ),
        { baseRuns: 300, fileHint: FILE_HINT },
      );
    });
  });

  /* ------------------------------------------------------------------------ */
  /*  5. Consumables Engine (`module/rules/consumables-engine.ts`)            */
  /* ------------------------------------------------------------------------ */
  describe("5. consumables-engine.ts — Brew Potion, Alchemical Allocation & Accelerated Drinker", () => {
    it("enforces Brew Potion 3rd-level cap, non-personal range, non-extract gate, and exact GP pricing", () => {
      const rangeArb = fc.constantFrom("personal", "self", "touch", "close", "medium", "long", "unknown_range");

      assertFuzz(
        fc.property(
          fc.integer({ min: -2, max: 9 }),
          rangeArb,
          fc.boolean(),
          fc.boolean(),
          fc.integer({ min: -2, max: 20 }),
          fc.integer({ min: -1, max: 15 }),
          fc.boolean(),
          (spellLvl, targetRange, hasFeat, onList, cl, minCl, isExtract) => {
            const res = evaluateBrewPotionLegality({
              spellLevel: spellLvl,
              targetRange,
              casterHasBrewPotion: hasFeat,
              spellOnCasterList: onList,
              casterLevel: cl,
              minSpellCl: minCl,
              isExtract,
            });

            const normRange = normalizeTargetRange(targetRange);
            const expectedLegal =
              hasFeat
              && !isExtract
              && onList
              && spellLvl >= 0
              && spellLvl <= 3
              && normRange !== null
              && normRange !== "personal"
              && minCl >= 1
              && cl >= minCl;

            expect(res.legal).toBe(expectedLegal);
            if (res.legal) {
              const factor = spellLvl === 0 ? 0.5 : spellLvl;
              expect(res.marketPriceGp).toBe(50 * factor * cl);
              expect(res.craftCostGp).toBe(res.marketPriceGp! / 2);
              expect(res.craftHours).toBeGreaterThanOrEqual(2);
            } else {
              expect(res.reasons.length).toBeGreaterThan(0);
              expect(res.marketPriceGp).toBeNull();
            }

            // Pricing helpers return null outside valid domains and positive finite GP inside
            const potPrice = computePotionPriceGp(spellLvl, cl);
            expect(potPrice !== null).toBe(spellLvl >= 0 && spellLvl <= 3 && cl >= 1);
            const scrPrice = computeScrollPriceGp(spellLvl, cl);
            expect(scrPrice !== null).toBe(spellLvl >= 0 && spellLvl <= 9 && cl >= 1);
            const wandPrice = computeWandPriceGp(spellLvl, cl, 50);
            expect(wandPrice !== null).toBe(spellLvl >= 0 && spellLvl <= 4 && cl >= 1);
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });

    it("enforces Alchemical Allocation 2nd-level extract slot conservation and rejects extracts/other kinds", () => {
      const kindArb = fc.constantFrom(...CONSUMABLE_KINDS, "alchemist_extract", "unknown_kind");

      assertFuzz(
        fc.property(
          kindArb,
          fc.integer({ min: -3, max: 12 }),
          fc.integer({ min: -1, max: 20 }),
          fc.integer({ min: -3, max: 12 }),
          fc.integer({ min: -2, max: 15 }),
          (kind, remSlots, alchLvl, intMod, usesClaimed) => {
            const res = evaluateAlchemicalAllocation({
              consumableKind: kind,
              remaining2ndLevelExtractSlots: remSlots,
            });
            const normKind = normalizeConsumableKind(kind);
            const expectedLegal = (normKind === "potion" || normKind === "elixir") && remSlots >= 1;

            expect(res.legal).toBe(expectedLegal);
            if (res.legal) {
              expect(res.slotsConsumed).toBe(1);
              expect(res.remainingSlotsAfter).toBe(remSlots - 1);
              expect(res.remainingSlotsAfter).toBeGreaterThanOrEqual(0);
            } else {
              expect(res.slotsConsumed).toBe(0);
            }
            if (normKind === "extract") {
              expect(res.legal).toBe(false);
            }

            // Daily 2nd-level slot budget conservation & monotonicity
            const budget = evaluateAlchemicalAllocationSlotBudget({
              alchLevel: alchLvl,
              intMod,
              usesClaimed,
            });
            if (alchLvl < 4 || intMod < 1) {
              expect(budget.total2ndSlots).toBe(0);
            }
            expect(budget.legal).toBe(usesClaimed >= 0 && usesClaimed <= budget.total2ndSlots);

            const nextLvlBudget = evaluateAlchemicalAllocationSlotBudget({
              alchLevel: Math.max(0, alchLvl) + 1,
              intMod: Math.max(0, intMod),
              usesClaimed: 0,
            });
            expect(nextLvlBudget.total2ndSlots).toBeGreaterThanOrEqual(budget.total2ndSlots);
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });

    it("enforces Accelerated Drinker potion-only/in-hand exclusions, Metamagic Rod caps & Weapon Blanch conservation", () => {
      const kindArb = fc.constantFrom(...CONSUMABLE_KINDS, "alchemist-extract", "garbage");
      const tierArb = fc.constantFrom("lesser", "normal", "greater", "bogus");
      const blanchArb = fc.constantFrom("silver", "coldIron", "adamantine", "ghostSalt", "mud");

      assertFuzz(
        fc.property(
          fc.boolean(),
          kindArb,
          fc.boolean(),
          tierArb,
          fc.integer({ min: 0, max: 9 }),
          fc.integer({ min: 0, max: 4 }),
          fc.boolean(),
          fc.boolean(),
          blanchArb,
          fc.integer({ min: -1, max: 12 }),
          (hasTrait, kind, startsInHand, rodTier, spellLvl, dailyUsed, isExtract, alreadyRod, blanchMat, hitsConsumed) => {
            // Accelerated Drinker: strictly potion + hasTrait + startsInHand (NEVER extract/elixir/oil)
            const ad = evaluateAcceleratedDrinker({
              hasTrait,
              consumableKind: kind,
              startsInHand,
            });
            const normKind = normalizeConsumableKind(kind);
            const expectedEligible = hasTrait && normKind === "potion" && startsInHand;
            expect(ad.eligible).toBe(expectedEligible);
            expect(ad.actionCost).toBe(expectedEligible ? "move" : "standard");

            // Metamagic Rod: slotLevelAdjustment === 0, rejects extracts/double-rod/over-tier/exhausted
            const rod = evaluateMetamagicRodUse({
              tier: rodTier,
              spellLevel: spellLvl,
              dailyUsesUsed: dailyUsed,
              isAlchemistExtract: isExtract,
              alreadyAppliedRodThisCast: alreadyRod,
            });
            expect(rod.slotLevelAdjustment).toBe(0);
            if (rodTier === "bogus" || isExtract || alreadyRod || dailyUsed >= 3) {
              expect(rod.legal).toBe(false);
            } else {
              const cap = METAMAGIC_ROD_MAX_SPELL_LEVEL[rodTier];
              expect(rod.legal).toBe(spellLvl <= cap);
              if (rod.legal) {
                expect(rod.remainingDailyUsesAfter).toBe(3 - dailyUsed - 1);
              }
            }

            // Weapon Blanch conservation
            const blanch = evaluateWeaponBlanch({
              blanchMaterial: blanchMat,
              hitsConsumed,
              isAmmo: startsInHand,
            });
            if (blanchMat === "mud" || hitsConsumed < 0) {
              expect(blanch.valid).toBe(false);
            } else {
              expect(blanch.valid).toBe(true);
              const maxHits = startsInHand ? 10 : 1;
              expect(blanch.remainingHits).toBe(Math.max(0, maxHits - hitsConsumed));
              expect(blanch.active).toBe(blanch.remainingHits > 0);
              if (blanch.active && blanch.normalizedMaterial === "ghostSalt") {
                expect(blanch.grantsIncorporealFullDamage).toBe(true);
                expect(blanch.bypassesDR).toHaveLength(0);
              }
            }
          },
        ),
        { baseRuns: 400, fileHint: FILE_HINT },
      );
    });
  });
});
