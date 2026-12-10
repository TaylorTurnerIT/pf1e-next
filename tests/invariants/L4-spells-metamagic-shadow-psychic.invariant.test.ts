import { describe, expect, it } from "vitest";
import { resolveMetamagic } from "../../module/engine/metamagic-resolver";
import { evaluateShadowCast } from "../../module/engine/shadow-disbelief";
import { resolveSpellCast, computeConcentrationDC } from "../../module/combat-next/spell-resolver";
import { expectDefectWitness } from "./_defect-witness";

/**
 * Domain L4 — Spells, Metamagic, SLAs, Alchemist Extracts, Shadow Cast Gate & Psychic Concentration.
 * Grounded in formal/PF1e/AbilityTypes.lean, FeatSchedule.lean, InheritedRules.lean,
 * Tier3Systems.lean, Tier4Systems.lean, Tier5Unified.lean and Master Spec v2.5 (§4 L4.1–L4.6).
 */
describe("L4 — Spells, Metamagic, Shadow & Psychic Invariants", () => {
  describe("L4.2–L4.3 — Metamagic Rod Discipline, Quicken & SLA/Extract Restrictions", () => {
    it("enforces single rod per spell and slot floor at base spell level (holding boundaries)", () => {
      const multiRod = resolveMetamagic({
        spellName: "Fireball",
        baseSpellLevel: 3,
        maxCastableSpellLevel: 5,
        appliedMetamagic: ["empower", "maximize"],
        ownedMetamagicFeats: [],
        ownedRods: [
          { id: "r1", name: "Lesser Empower Rod", metamagic: "empower", tier: "lesser", chargesRemaining: 3 },
          { id: "r2", name: "Lesser Maximize Rod", metamagic: "maximize", tier: "lesser", chargesRemaining: 3 },
        ],
      });
      // Only 1 rod can be used per spell, so the second unowned metamagic produces a violation
      expect(multiRod.legal).toBe(false);

      const floored = resolveMetamagic({
        spellName: "Shocking Grasp",
        baseSpellLevel: 1,
        maxCastableSpellLevel: 3,
        appliedMetamagic: ["intensified"],
        ownedMetamagicFeats: ["intensified"],
        hasMagicalLineage: true,
        hasWayangSpellhunter: true,
      });
      expect(floored.legal).toBe(true);
      expect(floored.effectiveSlotLevel).toBe(1);
    });

    it("[L4.3-A] requesting a rod whose metamagic is NOT applied must NOT mark rodUsed or stay silently legal", () => {
      const res = resolveMetamagic({
        spellName: "Magic Missile",
        baseSpellLevel: 1,
        maxCastableSpellLevel: 3,
        appliedMetamagic: [],
        ownedMetamagicFeats: [],
        ownedRods: [
          { id: "rod-max", name: "Lesser Rod of Maximize", metamagic: "maximize", tier: "lesser", chargesRemaining: 1 },
        ],
        requestedRod: "maximize",
      });
      expectDefectWitness(
        { legal: res.legal, rodUsedId: res.rodUsed?.id ?? null },
        { legal: false, rodUsedId: null },
        { legal: true, rodUsedId: "rod-max" },
        "L4.3-A",
      );
    });

    it("[L4.3-B] spontaneous caster without exemption cannot cast a Quickened spell via feat", () => {
      const res = resolveMetamagic({
        spellName: "Fireball",
        baseSpellLevel: 3,
        baseCastingTime: "standard",
        isSpontaneousCaster: true,
        maxCastableSpellLevel: 7,
        appliedMetamagic: ["quicken"],
        ownedMetamagicFeats: ["quicken"],
      });
      expectDefectWitness(res.legal, false, true, "L4.3-B");
    });
  });

  describe("L4.4 — Shadow Magic Cast-Time Legality Gate (Tier3Systems.lean:281, Tier5Unified.lean:120)", () => {
    it("preserves golden oracle shadow disbelief result (tests/engine/shadow-disbelief.test.ts:194-220)", () => {
      const golden = evaluateShadowCast({
        spellKey: "shades",
        casterStatMod: 6,
        spellFocusBonus: 2,
        targetWillMod: 11,
        solidShadows: true,
        metamagicRod: false,
        metamagicReducer: 0,
        secondarySaveFailProb: 1.0,
        baseValue: 45.0,
      });
      expect(golden.legal).toBe(false);
      expect(golden.expectedValue).toBeCloseTo(45.0, 5);
    });

    it("[L4.4-A] resolveSpellCast must block illegal shadow casts (Shades + Solid Shadows slot 10) before emitting target damage", () => {
      const cast = resolveSpellCast({
        spellName: "Shades",
        spellLevel: 9,
        caster: {
          id: "wiz-1",
          name: "Shadowcaster",
          casterLevel: 17,
          spellPenetrationBonus: 0,
          isNpc: false,
        },
        sr: false,
        save: { type: "will", dc: 25, effect: "half" },
        damageParts: [{ amount: 50, damageType: "force" }],
        shadowMagic: {
          spellKey: "shades",
          solidShadows: true,
          casterStatMod: 6,
        },
        targets: [
          {
            id: "tok-target",
            name: "Target",
            disposition: "hostile",
            isNpc: true,
            saves: { fort: 8, ref: 8, will: 10 },
            sr: 0,
            defenses: {},
          },
        ],
      });
      expect(cast.shadowAnalytics?.legal).toBe(false);
      expectDefectWitness(cast.outcomes.length, 0, 1, "L4.4-A");
    });
  });

  describe("L4.5 — Psychic Thought +10 Concentration DC & Center-Self (Tier4Systems.lean:46, Tier5Unified.lean:143)", () => {
    it("[L4.5-A] computeConcentrationDC adds +10 for uncentered Thought component and +0 when centered", () => {
      const base = computeConcentrationDC({ situation: "defensive", spellLevel: 3 });
      expect(base.dc).toBe(21); // 15 + 2*3

      const uncentered = computeConcentrationDC({
        situation: "defensive",
        spellLevel: 3,
        ...({ hasThoughtComponent: true, centeredSelf: false } as Record<string, unknown>),
      });
      expectDefectWitness(uncentered.dc, 31, 21, "L4.5-A");
    });
  });
});
