import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { assertFuzz } from "../fuzz/_fuzz-config";

import {
  ABILITY_KEYS,
  BonusLedger,
  PF1_BONUS_TYPES,
  PF1_CANONICAL_BONUS_TYPES,
  resolveBonusLedger,
  type AbilityKey,
  type BonusLedgerEntry,
  type PF1BonusType,
} from "../../module/engine/index";

describe("BonusLedger — PF1e Join-Semilattice Stacking Algebra", () => {
  it("handles all 23 canonical PF1e bonus types distinctly and takes max per non-stacking bucket", () => {
    const ledger = new BonusLedger();
    for (let i = 0; i < PF1_CANONICAL_BONUS_TYPES.length; i += 1) {
      const bt = PF1_CANONICAL_BONUS_TYPES[i]!;
      ledger.add({
        target: "ac",
        bonusType: bt,
        value: 2,
        sourceTag: `src_${bt}_low`,
      });
      ledger.add({
        target: "ac",
        bonusType: bt,
        value: 3,
        sourceTag: `src_${bt}_high`,
      });
    }

    // 4 stacking types (dodge, untyped, circumstance, racial) sum 2+3=5 each (=20).
    // 18 non-stacking non-inherent types take max(2, 3)=3 each (=54).
    // Positive inherent bonuses on non-ability targets ("ac") are rejected by default per
    // CRB pp. 15, 537, BonusAlgebra.lean:105-113 (clampEntryValue), and Z3 A_ABILITY_CAP_01.
    const res = ledger.resolve("ac");
    expect(res.total).toBe(20 + 54);
    expect(res.positiveTotal).toBe(74);
    expect(res.penaltyTotal).toBe(0);
    expect(res.shadowedModifiers).toHaveLength(18);
    expect(res.shadowedModifiers.every((s) => s.reason === "non-stacking-type")).toBe(true);
    expect(res.rejectedModifiers).toHaveLength(2);
    expect(res.rejectedModifiers.every((r) => r.reason === "inherent-non-ability-target")).toBe(true);

    // Explicit opt-out still allows synthetic non-ability inherent testing when requested.
    const optOut = ledger.resolve("ac", { rejectInherentOnNonAbility: false });
    expect(optOut.total).toBe(20 + 57);
    expect(optOut.shadowedModifiers).toHaveLength(19);
  });

  it("separates naturalArmor and naturalArmorEnhancement (Barkskin stacks with natural armor, shadows Amulet)", () => {
    const ledger = new BonusLedger([
      { target: "ac", bonusType: "naturalArmor", value: 4, sourceTag: "race:dragon", sourceLabel: "Racial Natural Armor" },
      { target: "ac", bonusType: "naturalArmorEnhancement", value: 5, sourceTag: "spell:barkskin", sourceLabel: "Barkskin" },
      { target: "ac", bonusType: "naturalArmorEnhancement", value: 2, sourceTag: "item:amulet_na", sourceLabel: "Amulet of Natural Armor +2" },
    ]);

    const res = ledger.resolve("ac");
    expect(res.total).toBe(9);
    expect(res.shadowedModifiers).toHaveLength(1);
    expect(res.shadowedModifiers[0]).toMatchObject({
      target: "ac",
      bonusType: "naturalArmorEnhancement",
      lostValue: 2,
      sourceTag: "item:amulet_na",
      shadowedByTag: "spell:barkskin",
      winningValue: 5,
      reason: "non-stacking-type",
    });
  });

  it("fixes RE-003: typed penalties are strictly order-independent and distinct penalties stack", () => {
    const plusMorale: BonusLedgerEntry = { target: "attack", bonusType: "morale", value: 2, sourceTag: "spell:heroism" };
    const minusMorale: BonusLedgerEntry = { target: "attack", bonusType: "morale", value: -2, sourceTag: "cond:crushing_despair" };
    const sizePenA: BonusLedgerEntry = { target: "attack", bonusType: "size", value: -2, sourceTag: "size:huge" };
    const sizePenB: BonusLedgerEntry = { target: "attack", bonusType: "size", value: -1, sourceTag: "effect:shrink_curse" };
    const explicitPenPos: BonusLedgerEntry = { target: "attack", bonusType: "penalty", value: 2, sourceTag: "cond:shaken" };

    const resForward = resolveBonusLedger("attack", [plusMorale, minusMorale]);
    const resReverse = resolveBonusLedger("attack", [minusMorale, plusMorale]);
    expect(resForward.total).toBe(0);
    expect(resReverse.total).toBe(0);
    expect(resForward).toEqual(resReverse);

    const resTwoPens = resolveBonusLedger("attack", [sizePenA, sizePenB, explicitPenPos]);
    expect(resTwoPens.total).toBe(-5);
    expect(resTwoPens.penaltyTotal).toBe(-5);

    // Same-source penalties take worst (min), never stack.
    const sameSrcPen = resolveBonusLedger("attack", [
      { target: "attack", bonusType: "penalty", value: -2, sourceTag: "cond:shaken" },
      { target: "attack", bonusType: "penalty", value: -4, sourceTag: "cond:shaken" },
    ]);
    expect(sameSrcPen.total).toBe(-4);
    expect(sameSrcPen.shadowedModifiers).toHaveLength(1);
    expect(sameSrcPen.shadowedModifiers[0]?.reason).toBe("same-source");
  });

  it("enforces same-source deduplication (Trap_135 Orange Prism Ioun Stone & CRACK-07 split derivation)", () => {
    const trap135 = resolveBonusLedger("cl", [
      { target: "cl", bonusType: "untyped", value: 1, sourceTag: "Orange Prism Ioun Stone #1" },
      { target: "cl", bonusType: "untyped", value: 1, sourceTag: "Orange Prism Ioun Stone #2" },
    ]);
    expect(trap135.total).toBe(1);
    expect(trap135.shadowedModifiers).toHaveLength(1);
    expect(trap135.shadowedModifiers[0]?.reason).toBe("same-source");

    // CRACK-07: Same source emitting both untypedAbilityMod and none must not double-stack.
    const crack07 = resolveBonusLedger("ac", [
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "feature:scaled_fist",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "ac",
        bonusType: "dodge",
        value: 3,
        sourceTag: "feature:scaled_fist",
        abilitySource: null,
        abilityDerivation: "none",
      },
    ]);
    expect(crack07.total).toBe(4);
    expect(crack07.shadowedModifiers).toHaveLength(1);
    expect(crack07.shadowedModifiers[0]?.reason).toBe("same-source");
  });

  it("enforces Paizo FAQ #v5748eaic9sgk double-ability-mod guard (Trap_118) while allowing typed ability bonuses", () => {
    // Illegal double untyped Cha to AC: Scaled Fist + Nature's Whispers -> max(4, 4) = 4, never 8.
    const trap118 = resolveBonusLedger("ac", [
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "class:scaled_fist",
        sourceLabel: "Scaled Fist AC Bonus",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "mystery:natures_whispers",
        sourceLabel: "Nature's Whispers",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
    ]);
    expect(trap118.total).toBe(4);
    expect(trap118.shadowedModifiers).toHaveLength(1);
    expect(trap118.shadowedModifiers[0]?.reason).toBe("same-ability-untyped");

    // Legal: Smite Evil Deflection AC (= Cha, typedFromAbility) DOES stack with untyped Cha AC!
    const legalSmite = resolveBonusLedger("ac", [
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "class:scaled_fist",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "ac",
        bonusType: "deflection",
        value: 4,
        sourceTag: "class:paladin:smite_evil",
        abilitySource: "cha",
        abilityDerivation: "typedFromAbility",
      },
    ]);
    expect(legalSmite.total).toBe(8);
    expect(legalSmite.shadowedModifiers).toHaveLength(0);
  });

  it("enforces inherent +5 clamp on ability scores and hierarchical projections (Trap_119, AC family, attacks, CMD)", () => {
    // Inherent +5 clamp on Str
    const inherentRes = resolveBonusLedger("str", [
      { target: "str", bonusType: "inherent", value: 7, sourceTag: "wish_manual" },
    ]);
    expect(inherentRes.total).toBe(5);
    expect(inherentRes.shadowedModifiers).toHaveLength(1);
    expect(inherentRes.shadowedModifiers[0]).toMatchObject({
      reason: "inherent-cap",
      lostValue: 2,
      winningValue: 5,
    });

    // Trap_119: allsaves Cloak +5 shadows fort Resistance +1
    const ledger = new BonusLedger([
      { target: "allsaves", bonusType: "resistance", value: 5, sourceTag: "item:cloak_5" },
      { target: "fort", bonusType: "resistance", value: 1, sourceTag: "spell:resistance" },
      { target: "allattacks", bonusType: "morale", value: 2, sourceTag: "spell:heroism" },
      { target: "melee", bonusType: "morale", value: 1, sourceTag: "spell:bless" },
      { target: "ranged", bonusType: "untyped", value: 1, sourceTag: "feat:pbs" },
    ]);

    const saves = ledger.resolveAllSaves();
    expect(saves.fort.total).toBe(5);
    expect(saves.ref.total).toBe(5);
    expect(saves.will.total).toBe(5);
    expect(saves.fort.shadowedModifiers).toHaveLength(1);
    expect(saves.fort.shadowedModifiers[0]?.sourceTag).toBe("spell:resistance");

    const attacks = ledger.resolveAttacks();
    expect(attacks.melee.total).toBe(2);
    expect(attacks.ranged.total).toBe(3);

    // AC -> touch & flatFooted + RE-006 AC penalty to CMD
    const acLedger = new BonusLedger([
      { target: "ac", bonusType: "armor", value: 9, sourceTag: "item:full_plate" },
      { target: "ac", bonusType: "shield", value: 2, sourceTag: "item:heavy_shield" },
      { target: "ac", bonusType: "naturalArmor", value: 3, sourceTag: "item:amulet" },
      { target: "ac", bonusType: "deflection", value: 2, sourceTag: "item:ring_prot" },
      { target: "ac", bonusType: "dodge", value: 1, sourceTag: "feat:dodge" },
      { target: "ac", bonusType: "untyped", value: 3, sourceTag: "ability:dex", abilitySource: "dex" },
      { target: "ac", bonusType: "penalty", value: -2, sourceTag: "cond:blinded" },
    ]);

    const acFam = acLedger.resolveACFamily();
    expect(acFam.ac.total).toBe(9 + 2 + 3 + 2 + 1 + 3 - 2);
    expect(acFam.touch.total).toBe(2 + 1 + 3 - 2);
    expect(acFam.touch.rejectedModifiers.map((r) => r.reason)).toEqual([
      "ineligible-for-touch-ac",
      "ineligible-for-touch-ac",
      "ineligible-for-touch-ac",
    ]);
    expect(acFam.flatFooted.total).toBe(9 + 2 + 3 + 2 - 2);
    expect(acFam.flatFooted.rejectedModifiers).toHaveLength(2);

    const uncannyFam = acLedger.resolveACFamily({ hasUncannyDodge: true });
    expect(uncannyFam.flatFooted.total).toBe(9 + 2 + 3 + 2 + 1 + 3 - 2);

    // RE-006: AC penalties propagate cleanly to CMD when requested
    const cmdWithAc = acLedger.resolve("cmd", { projectAcToCmd: true });
    expect(cmdWithAc.total).toBe(2 + 1 + 3 - 2);
  });

  it("enforces StatReplacement order-independently (Trap_130 Noble Scion War vs Dex on Initiative)", () => {
    const dexInit: BonusLedgerEntry = {
      target: "init",
      bonusType: "untyped",
      value: 3,
      sourceTag: "ability:dex_mod",
      abilitySource: "dex",
      abilityDerivation: "untypedAbilityMod",
    };
    const nobleScion: BonusLedgerEntry = {
      target: "init",
      bonusType: "untyped",
      value: 4,
      sourceTag: "feat:noble_scion_war",
      abilitySource: "cha",
      abilityDerivation: "untypedAbilityMod",
      isStatReplacement: true,
      replacesAbility: "dex",
    };

    const fwd = resolveBonusLedger("init", [dexInit, nobleScion]);
    const rev = resolveBonusLedger("init", [nobleScion, dexInit]);
    expect(fwd.total).toBe(4);
    expect(rev.total).toBe(4);
    expect(fwd).toEqual(rev);
    expect(fwd.rejectedModifiers).toHaveLength(1);
    expect(fwd.rejectedModifiers[0]?.reason).toBe("stat-replaced");
  });

  it("proves strict permutation invariance across 10,000 random fast-check permutations", () => {
    const bonusTypeArb = fc.constantFrom<PF1BonusType>(...PF1_BONUS_TYPES);
    const targetArb = fc.constantFrom("ac", "fort", "allsaves", "str", "melee", "allattacks");
    const sourceArb = fc.constantFrom("src_a", "src_b", "src_c", "src_d", "src_e", "item #1", "item #2");
    const abilityArb = fc.constantFrom<AbilityKey | null>(null, null, ...ABILITY_KEYS);

    const entryArb: fc.Arbitrary<BonusLedgerEntry> = fc.record({
      target: targetArb,
      bonusType: bonusTypeArb,
      value: fc.integer({ min: -8, max: 10 }),
      sourceTag: sourceArb,
      abilitySource: abilityArb,
      abilityDerivation: fc.constantFrom("none", "untypedAbilityMod", "typedFromAbility"),
    });

    const queryTargetArb = fc.constantFrom("ac", "touch", "flatFooted", "fort", "str", "melee");

    assertFuzz(
      fc.property(
        fc.array(entryArb, { minLength: 1, maxLength: 14 }),
        queryTargetArb,
        fc.integer({ min: 1, max: 1_000_000 }),
        (entries, queryTarget, seed) => {
          // Deterministic Fisher-Yates shuffle driven by fast-check seed
          const permuted = [...entries];
          let s = seed >>> 0;
          for (let i = permuted.length - 1; i > 0; i -= 1) {
            s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
            const j = s % (i + 1);
            const tmp = permuted[i]!;
            permuted[i] = permuted[j]!;
            permuted[j] = tmp;
          }

          const resA = resolveBonusLedger(queryTarget, entries);
          const resB = resolveBonusLedger(queryTarget, permuted);

          expect(resA.total).toBe(resB.total);
          expect(resA.positiveTotal).toBe(resB.positiveTotal);
          expect(resA.penaltyTotal).toBe(resB.penaltyTotal);
          expect(resA.byType).toEqual(resB.byType);
          expect(resA.winningModifiers).toEqual(resB.winningModifiers);
          expect(resA.shadowedModifiers).toEqual(resB.shadowedModifiers);
          expect(resA.rejectedModifiers).toEqual(resB.rejectedModifiers);
        },
      ),
      { baseRuns: 10_000, fileHint: "tests/engine/bonus-ledger.test.ts" },
    );
  });
});
