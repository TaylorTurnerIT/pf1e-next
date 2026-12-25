import { describe, expect, it } from "vitest";

import {
  SHADOW_SPELLS,
  ShadowDisbeliefResolver,
  effectiveRealityFraction,
  evaluateShadowCast,
  evaluateShadowToolbox,
  type ShadowSpellKey,
} from "../../module/engine/index";

/**
 * Exact golden vectors computed from `pf1e-algebraic-engine/engine/shadow_magic.py`.
 * Every floating-point output MUST agree to `< 1e-9`.
 */
const PYTHON_ORACLE_VECTORS: ReadonlyArray<{
  readonly label: string;
  readonly input: Parameters<typeof evaluateShadowCast>[0];
  readonly expected: {
    readonly effectiveSlotLevel: number;
    readonly legal: boolean;
    readonly dc: number;
    readonly pDisbelieve: number;
    readonly effectiveReality: number;
    readonly expectedMultiplier: number;
    readonly expectedValue: number;
    readonly variance: number;
    readonly stdDev: number;
    readonly disbelievedFloorValue: number;
    readonly cvarTail10Pct: number;
    readonly breakEvenVersatilityFactor: number;
  };
}> = [
  {
    label: "Shadow Conjuration (20%, base)",
    input: {
      spellKey: "shadow_conjuration",
      targetWillMod: 11,
      baseValue: 45.0,
      casterStatMod: 6,
      spellFocusBonus: 2,
      solidShadows: false,
      secondarySaveFailProb: 1.0,
    },
    expected: {
      effectiveSlotLevel: 4,
      legal: true,
      dc: 22,
      pDisbelieve: 0.5,
      effectiveReality: 0.2,
      expectedMultiplier: 0.6,
      expectedValue: 27.0,
      variance: 324.0,
      stdDev: 18.0,
      disbelievedFloorValue: 9.0,
      cvarTail10Pct: 9.0,
      breakEvenVersatilityFactor: 1.6666666666666667,
    },
  },
  {
    label: "Shadow Evocation + Solid Shadows + Reflex Half (p_sec_fail=0.55)",
    input: {
      spellKey: "shadow_evocation",
      targetWillMod: 11,
      baseValue: 45.0,
      casterStatMod: 6,
      spellFocusBonus: 2,
      solidShadows: true,
      secondarySaveFailProb: 0.55,
      secondaryPartialMult: 0.5,
    },
    expected: {
      effectiveSlotLevel: 6,
      legal: true,
      dc: 23,
      pDisbelieve: 0.45,
      effectiveReality: 0.4,
      expectedMultiplier: 0.5657500000000001,
      expectedValue: 25.458750000000002,
      variance: 186.30392343750003,
      stdDev: 13.64931952287366,
      disbelievedFloorValue: 9.0,
      cvarTail10Pct: 9.0,
      breakEvenVersatilityFactor: 1.767565178965974,
    },
  },
  {
    label: "Greater Shadow Conjuration (60%)",
    input: {
      spellKey: "greater_shadow_conjuration",
      targetWillMod: 11,
      baseValue: 45.0,
      casterStatMod: 6,
      spellFocusBonus: 2,
      solidShadows: false,
      secondarySaveFailProb: 1.0,
    },
    expected: {
      effectiveSlotLevel: 7,
      legal: true,
      dc: 25,
      pDisbelieve: 0.35,
      effectiveReality: 0.6,
      expectedMultiplier: 0.86,
      expectedValue: 38.7,
      variance: 73.71,
      stdDev: 8.58545281275251,
      disbelievedFloorValue: 27.0,
      cvarTail10Pct: 27.0,
      breakEvenVersatilityFactor: 1.1627906976744187,
    },
  },
  {
    label: "Greater Shadow Evocation + Solid Shadows (80%) + secondary save",
    input: {
      spellKey: "greater_shadow_evocation",
      targetWillMod: 11,
      baseValue: 45.0,
      casterStatMod: 6,
      spellFocusBonus: 2,
      solidShadows: true,
      secondarySaveFailProb: 0.6,
      secondaryPartialMult: 0.5,
    },
    expected: {
      effectiveSlotLevel: 9,
      legal: true,
      dc: 26,
      pDisbelieve: 0.3,
      effectiveReality: 0.8,
      expectedMultiplier: 0.7519999999999999,
      expectedValue: 33.839999999999996,
      variance: 119.2644,
      stdDev: 10.920824144724609,
      disbelievedFloorValue: 18.0,
      cvarTail10Pct: 18.0,
      breakEvenVersatilityFactor: 1.3297872340425534,
    },
  },
  {
    label: "Shades (80%)",
    input: {
      spellKey: "shades",
      targetWillMod: 11,
      baseValue: 45.0,
      casterStatMod: 6,
      spellFocusBonus: 2,
      solidShadows: false,
      secondarySaveFailProb: 1.0,
    },
    expected: {
      effectiveSlotLevel: 9,
      legal: true,
      dc: 27,
      pDisbelieve: 0.25,
      effectiveReality: 0.8,
      expectedMultiplier: 0.95,
      expectedValue: 42.75,
      variance: 15.187499999999995,
      stdDev: 3.897114317029973,
      disbelievedFloorValue: 36.0,
      cvarTail10Pct: 36.0,
      breakEvenVersatilityFactor: 1.0526315789473684,
    },
  },
  {
    label: "Shades + Solid Shadows + Rod (100% reality, L9 legal)",
    input: {
      spellKey: "shades",
      targetWillMod: 11,
      baseValue: 45.0,
      casterStatMod: 6,
      spellFocusBonus: 2,
      solidShadows: true,
      metamagicRod: true,
      secondarySaveFailProb: 1.0,
    },
    expected: {
      effectiveSlotLevel: 9,
      legal: true,
      dc: 27,
      pDisbelieve: 0.25,
      effectiveReality: 1.0,
      expectedMultiplier: 1.0,
      expectedValue: 45.0,
      variance: 0.0,
      stdDev: 0.0,
      disbelievedFloorValue: 45.0,
      cvarTail10Pct: 45.0,
      breakEvenVersatilityFactor: 1.0,
    },
  },
  {
    // RAW (CRB pp. 340-341; UM p. 156; engine/shadow_magic.py Round-10 hardening):
    // Casting Shades (9th) + Solid Shadows (+1) without a rod or reducer requires a 10th-level slot,
    // which is illegal and produces strictly 0.0 expectedValue, 0.0 disbelievedFloorValue, and Infinity break-even.
    label: "Shades + Solid Shadows without rod/reducer (L10 illegal)",
    input: {
      spellKey: "shades",
      targetWillMod: 11,
      baseValue: 45.0,
      casterStatMod: 6,
      spellFocusBonus: 2,
      solidShadows: true,
      metamagicRod: false,
      metamagicReducer: 0,
      secondarySaveFailProb: 1.0,
    },
    expected: {
      effectiveSlotLevel: 10,
      legal: false,
      dc: 27,
      pDisbelieve: 0.25,
      effectiveReality: 1.0,
      expectedMultiplier: 0.0,
      expectedValue: 0.0,
      variance: 0.0,
      stdDev: 0.0,
      disbelievedFloorValue: 0.0,
      cvarTail10Pct: 0.0,
      breakEvenVersatilityFactor: Number.POSITIVE_INFINITY,
    },
  },
  {
    label: "Nat-1 floor clamp (p_disbelieve = 0.95)",
    input: {
      spellKey: "shadow_conjuration",
      targetWillMod: 50,
      baseValue: 10.0,
      casterStatMod: 4,
      solidShadows: false,
      secondarySaveFailProb: 1.0,
    },
    expected: {
      effectiveSlotLevel: 4,
      legal: true,
      dc: 18,
      pDisbelieve: 0.95,
      effectiveReality: 0.2,
      expectedMultiplier: 0.24000000000000005,
      expectedValue: 2.4000000000000004,
      variance: 3.0400000000000027,
      stdDev: 1.7435595774162702,
      disbelievedFloorValue: 2.0,
      cvarTail10Pct: 2.0,
      breakEvenVersatilityFactor: 4.166666666666666,
    },
  },
  {
    label: "Nat-20 ceiling clamp (p_disbelieve = 0.05, blended CVaR_10%)",
    input: {
      spellKey: "shadow_conjuration",
      targetWillMod: -20,
      baseValue: 10.0,
      casterStatMod: 8,
      solidShadows: false,
      secondarySaveFailProb: 1.0,
    },
    expected: {
      effectiveSlotLevel: 4,
      legal: true,
      dc: 22,
      pDisbelieve: 0.05,
      effectiveReality: 0.2,
      expectedMultiplier: 0.96,
      expectedValue: 9.6,
      variance: 3.04,
      stdDev: 1.7435595774162693,
      disbelievedFloorValue: 2.0,
      cvarTail10Pct: 5.999999999999999,
      breakEvenVersatilityFactor: 1.0416666666666667,
    },
  },
];

describe("ShadowDisbeliefResolver — Exact Parity with engine/shadow_magic.py (< 1e-9)", () => {
  it("catalogs all 5 PF1e Shadow Magic spells with exact reality fractions and Solid Shadows caps", () => {
    const keys: ShadowSpellKey[] = [
      "shadow_conjuration",
      "shadow_evocation",
      "greater_shadow_conjuration",
      "greater_shadow_evocation",
      "shades",
    ];
    expect(Object.keys(SHADOW_SPELLS)).toEqual(keys);
    expect(effectiveRealityFraction("shadow_conjuration", false)).toBe(0.2);
    expect(effectiveRealityFraction("shadow_conjuration", true)).toBe(0.4);
    expect(effectiveRealityFraction("shadow_evocation", false)).toBe(0.2);
    expect(effectiveRealityFraction("greater_shadow_conjuration", false)).toBe(0.6);
    expect(effectiveRealityFraction("greater_shadow_evocation", true)).toBe(0.8);
    expect(effectiveRealityFraction("shades", false)).toBe(0.8);
    expect(effectiveRealityFraction("shades", true)).toBe(1.0);
  });

  for (const vec of PYTHON_ORACLE_VECTORS) {
    it(`matches shadow_magic.py within 1e-9: ${vec.label}`, () => {
      const actual = evaluateShadowCast(vec.input);
      expect(actual.effectiveSlotLevel).toBe(vec.expected.effectiveSlotLevel);
      expect(actual.legal).toBe(vec.expected.legal);
      expect(actual.dc).toBe(vec.expected.dc);
      expect(Math.abs(actual.pDisbelieve - vec.expected.pDisbelieve)).toBeLessThan(1e-9);
      expect(Math.abs(actual.effectiveReality - vec.expected.effectiveReality)).toBeLessThan(1e-9);
      expect(Math.abs(actual.expectedMultiplier - vec.expected.expectedMultiplier)).toBeLessThan(1e-9);
      expect(Math.abs(actual.expectedValue - vec.expected.expectedValue)).toBeLessThan(1e-9);
      expect(Math.abs(actual.variance - vec.expected.variance)).toBeLessThan(1e-9);
      expect(Math.abs(actual.stdDev - vec.expected.stdDev)).toBeLessThan(1e-9);
      expect(Math.abs(actual.disbelievedFloorValue - vec.expected.disbelievedFloorValue)).toBeLessThan(1e-9);
      expect(Math.abs(actual.cvarTail10Pct - vec.expected.cvarTail10Pct)).toBeLessThan(1e-9);
      if (Number.isFinite(vec.expected.breakEvenVersatilityFactor)) {
        expect(
          Math.abs(actual.breakEvenVersatilityFactor - vec.expected.breakEvenVersatilityFactor),
        ).toBeLessThan(1e-9);
      } else {
        expect(actual.breakEvenVersatilityFactor).toBe(vec.expected.breakEvenVersatilityFactor);
      }
      expect(actual.originalBookVerified).toBe(false);
    });
  }

  it("matches shadow_magic.py toolbox_expected_value to < 1e-9 and blocks illegal mimicked levels", () => {
    const resolver = new ShadowDisbeliefResolver();
    const tb = resolver.evaluateToolbox({
      spellKey: "shadow_conjuration",
      targetWillMod: 9,
      baseValue: 1.0,
      kTools: 6,
      pSingle: 0.12,
    });

    expect(Math.abs(tb.pApplicableToolbox - 0.535595913216)).toBeLessThan(1e-9);
    expect(Math.abs(tb.expectedMultiplier - 0.6)).toBeLessThan(1e-9);
    expect(Math.abs(tb.toolboxExpectedValue - 0.3213575479296)).toBeLessThan(1e-9);
    expect(Math.abs(tb.versatilityNetLift - 0.20135754792959998)).toBeLessThan(1e-9);
    expect(Math.abs(tb.toolboxVsSingleRatio - 2.67797956608)).toBeLessThan(1e-9);
    expect(tb.breakEvenKTools).toBe(2);

    // Shadow Conjuration cannot mimic 4th-level spells (max is 3)
    const illegalMimic = evaluateShadowCast({
      spellKey: "shadow_conjuration",
      targetWillMod: 9,
      mimickedSpellLevel: 4,
    });
    expect(illegalMimic.legal).toBe(false);
    expect(illegalMimic.expectedValue).toBe(0);
    expect(illegalMimic.blockedReason).toContain("exceeds_cap_3");
  });
});
