import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error -- Foundry .mjs module without .d.ts declarations
import { getHighestChanges } from "../../module/utils/apply-changes.mjs";
import { resolveBonusLedger } from "../../module/engine/bonus-ledger";
import { expectDefectWitness } from "./_defect-witness";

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
    expectDefectWitness(
      { legacySumAB, legacySumBA },
      { legacySumAB: 1, legacySumBA: 1 },
      { legacySumAB: 3, legacySumBA: 3 },
      "L1b-A",
    );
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
    expectDefectWitness(legacySum, 3, 5, "L1b-B");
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
    expectDefectWitness(legacySum, 4, 7, "L1b-C");
  });
});
