import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error -- Foundry .mjs module without .d.ts declarations
import { getHighestChanges, getHighestChangesWithEffectiveTotals } from "../../module/utils/apply-changes.mjs";
import { resolveBonusLedger } from "../../module/engine/bonus-ledger";
import {
  computeIncrementalLegacyChangeDelta,
  normalizeLegacyBucketKey,
} from "../../module/engine/legacy-change-reducer";

/**
 * Domain L1.4 (Wave 1B) — Legacy Core Reducer Numeric Parity Harness.
 * Compares native `getHighestChanges` directly against canonical `resolveBonusLedger`
 * (formal/PF1e/BonusAlgebra.lean:152-202, 252, 406, 418, 781, 787).
 */
describe("L1b — Legacy Core Reducer Numeric Parity Harness", () => {
  const prevPf1 = (globalThis as Record<string, unknown>).pf1;

  beforeAll(() => {
    (globalThis as Record<string, unknown>).pf1 = {
      config: {
        stackingBonusTypes: new Set(["untyped", "untypedPerm", "dodge", "racial", "circumstance"]),
      },
    };
  });

  afterAll(() => {
    if (prevPf1 === undefined) {
      delete (globalThis as Record<string, unknown>).pf1;
    } else {
      (globalThis as Record<string, unknown>).pf1 = prevPf1;
    }
  });

  function sumNumericChanges(changes: readonly { value: unknown }[]): number {
    return changes.reduce((acc, c) => acc + (typeof c.value === "number" ? c.value : 0), 0);
  }

  it("preserves existing getHighestChanges caller contracts (original instances, includeZeroValues, formulas, set filter, fresh array)", () => {
    const chFormula = { id: "f1", isActive: true, operator: "add", type: "morale", value: "1d6", formulaPart: "1d6[Inspire]" };
    const chZero = { id: "z1", isActive: true, operator: "add", type: "enhancement", value: 0, _id: "_bab" };
    const chSet = { id: "s1", isActive: true, operator: "set", type: "untyped", value: 10 };
    const input = [chFormula, chZero, chSet];

    const withoutZero = getHighestChanges(input);
    expect(withoutZero).not.toBe(input);
    expect(withoutZero).toEqual([chFormula]);
    expect(withoutZero[0]).toBe(chFormula);

    const withZero = getHighestChanges(input, { includeZeroValues: true });
    expect(withZero).toEqual([chFormula, chZero]);
    expect(withZero[1]).toBe(chZero);
  });

  it("[L1b-A] preserves negative typed penalties alongside higher positive bonuses of the same type ([+3 morale, -2 morale] == +1)", () => {
    const pos = { id: "c1", isActive: true, operator: "add", type: "morale", value: 3, document: { uuid: "Item.heroism" } };
    const neg = { id: "c2", isActive: true, operator: "add", type: "morale", value: -2, document: { uuid: "Cond.shaken" } };

    const leanTotal = resolveBonusLedger("will", [
      { target: "will", bonusType: "morale", value: 3, sourceTag: "Item.heroism" },
      { target: "will", bonusType: "morale", value: -2, sourceTag: "Cond.shaken" },
    ]).total;
    expect(leanTotal).toBe(1);

    const legacySumAB = sumNumericChanges(getHighestChanges([pos, neg]));
    const legacySumBA = sumNumericChanges(getHighestChanges([neg, pos]));
    expect({ legacySumAB, legacySumBA }).toEqual({ legacySumAB: 1, legacySumBA: 1 });
  });

  it("[L1b-B] deduplicates two untyped changes owned by the SAME Item (change.document.uuid) to max, not sum (Opus B1)", () => {
    const sharedDoc = { uuid: "Actor.pc1.Item.magicRing1" };
    const c1 = { id: "c1", uniqueId: "magicRing1-c1", isActive: true, operator: "add", type: "untyped", value: 3, document: sharedDoc };
    const c2 = { id: "c2", uniqueId: "magicRing1-c2", isActive: true, operator: "add", type: "untyped", value: 2, document: sharedDoc };

    const leanTotal = resolveBonusLedger("ac", [
      { target: "ac", bonusType: "untyped", value: 3, sourceTag: sharedDoc.uuid },
      { target: "ac", bonusType: "untyped", value: 2, sourceTag: sharedDoc.uuid },
    ]).total;
    expect(leanTotal).toBe(3);

    const legacySum = sumNumericChanges(getHighestChanges([c1, c2]));
    expect(legacySum).toBe(3);
  });

  it("[L1b-C] deduplicates cross-stacking same-source bonuses (untyped +4 and dodge +3 on same Item -> max 4, CRACK-07)", () => {
    const sharedDoc = { uuid: "Actor.pc1.Item.featStance" };
    const c1 = { id: "c1", uniqueId: "featStance-c1", isActive: true, operator: "add", type: "untyped", value: 4, document: sharedDoc };
    const c2 = { id: "c2", uniqueId: "featStance-c2", isActive: true, operator: "add", type: "dodge", value: 3, document: sharedDoc };

    const leanTotal = resolveBonusLedger("ac", [
      { target: "ac", bonusType: "untyped", value: 4, sourceTag: sharedDoc.uuid },
      { target: "ac", bonusType: "dodge", value: 3, sourceTag: sharedDoc.uuid },
    ]).total;
    expect(leanTotal).toBe(4);

    const legacySum = sumNumericChanges(getHighestChanges([c1, c2]));
    expect(legacySum).toBe(4);
  });

  it("[L1b-D] clamps +7 inherent to +5 effective strictly on ability targets while keeping original Change intact, maps untypedPerm -> untyped, and keeps base/haste non-stacking", () => {
    const inhStr = { id: "inh1", isActive: true, operator: "add", type: "inherent", value: 7, target: "system.abilities.str.total", document: { uuid: "Spell.wish" } };
    const abilityRes = getHighestChangesWithEffectiveTotals([inhStr], { targetPath: "system.abilities.str.total" });
    expect(abilityRes.selected[0]).toBe(inhStr);
    expect(inhStr.value).toBe(7); // original Change instance metadata untouched
    expect(abilityRes.effectiveValues.get(inhStr)).toBe(5);
    expect(abilityRes.total).toBe(5);

    // CRB pp. 15, 537; BonusAlgebra.lean:105-113 (clampEntryValue); Z3 A_ABILITY_CAP_01:
    // Positive inherent bonuses on non-ability targets (such as Will saves) are zeroed/rejected.
    const inhWill = { id: "inh2", isActive: true, operator: "add", type: "inherent", value: 7, target: "system.attributes.savingThrows.will.total", document: { uuid: "Spell.custom" } };
    const nonAbilityRes = getHighestChangesWithEffectiveTotals([inhWill], { targetPath: "system.attributes.savingThrows.will.total" });
    expect(nonAbilityRes.total).toBe(0);
    expect(nonAbilityRes.selected).toHaveLength(0);
    expect(
      resolveBonusLedger("will", [
        { target: "will", bonusType: "inherent", value: 7, sourceTag: "Spell.custom" },
      ]).total,
    ).toBe(0);

    // untypedPerm -> untyped same-source dedup
    const sharedDoc = { uuid: "Item.permBuff" };
    const p1 = { id: "p1", isActive: true, operator: "add", type: "untypedPerm", value: 4, document: sharedDoc };
    const p2 = { id: "p2", isActive: true, operator: "add", type: "untyped", value: 2, document: sharedDoc };
    expect(getHighestChangesWithEffectiveTotals([p1, p2]).total).toBe(4);

    // PF1 core `base` and `haste` remain non-stacking (`max` across distinct sources)
    const base1 = { id: "b1", isActive: true, operator: "add", type: "base", value: 5, document: { uuid: "Item.armor1" } };
    const base2 = { id: "b2", isActive: true, operator: "add", type: "base", value: 8, document: { uuid: "Item.armor2" } };
    expect(getHighestChangesWithEffectiveTotals([base1, base2]).total).toBe(8);
    expect(normalizeLegacyBucketKey("haste")).toBe("haste");

    // Incremental Change#applyChange delta is permutation-invariant across all 6 orders of [+3 morale, -2 morale, +2 morale]
    const ops = [
      { value: 3, sourceKey: "Item.heroism", bonusType: "morale" },
      { value: -2, sourceKey: "Cond.shaken", bonusType: "morale" },
      { value: 2, sourceKey: "Spell.bless", bonusType: "morale" },
    ];
    const perms = [
      [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
    ];
    for (const p of perms) {
      let running = 5;
      const applied = [];
      for (const idx of p) {
        const op = ops[idx]!;
        running += computeIncrementalLegacyChangeDelta("system.attributes.savingThrows.will.total", applied, op);
        applied.push(op);
      }
      expect(running).toBe(6); // 5 + max(3, 2) - 2 = 6
    }
  });
});
