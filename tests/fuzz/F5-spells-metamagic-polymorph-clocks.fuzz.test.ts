import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  SECONDS_PER_ROUND,
  addTimedBuff,
  advanceCombatTurn,
  advanceWorldTime,
  createBuffClockState,
  updateCombatantInitiative,
} from "../../module/combat-next/buff-clock-manager";
import {
  buildCombatAnchor,
  evaluateNextEffectTurnExpiry,
  matchAnchorIdentity,
  parseBleedSpec,
  resolveSimpleBuffFormulaValue,
} from "../../module/combat-next/foundry-clock-bridge.mjs";
import {
  PSYCHIC_EMOTION_BLOCKING_CONDITIONS,
  computeConcentrationDC,
  evaluatePsychicEmotionRestriction,
  type ConcentrationSituation,
} from "../../module/combat-next/spell-resolver";
import {
  METAMAGIC_ADJUSTMENTS,
  resolveMetamagic,
  type BaseCastingTime,
  type MetamagicRodTier,
  type OwnedMetamagicRod,
} from "../../module/engine/metamagic-resolver";
import {
  evaluatePolymorphState,
  filterBonusEntriesForPolymorph,
  type ActiveSizeEffect,
  type EquippedGearItem,
} from "../../module/engine/polymorph-engine";
import {
  evaluateShadowCast,
  type ShadowMetamagicRodTier,
  type ShadowSpellKey,
} from "../../module/engine/shadow-disbelief";
import {
  SIZE_KEYS,
  SpecificityTier,
  createRuleCitation,
  type PolymorphFormRule,
  type SizeKey,
} from "../../module/engine/types";
import { assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F5-spells-metamagic-polymorph-clocks.fuzz.test.ts";

const METAMAGIC_KEYS = Object.keys(METAMAGIC_ADJUSTMENTS).filter((k) => k !== "heighten spell");
const CASTING_TIMES: readonly BaseCastingTime[] = ["swift", "immediate", "standard", "full-round", "longer"];
const ROD_TIERS: readonly MetamagicRodTier[] = ["lesser", "normal", "greater"];
const CONCENTRATION_SITUATIONS: readonly ConcentrationSituation[] = [
  "injury",
  "defensive",
  "grappled",
  "vigorous",
  "violent",
  "entangled",
  "continuous-damage",
  "extremely-violent",
  "distracting-spell",
  "weather-wind-rain",
  "weather-wind-hail",
];
const SHADOW_KEYS: readonly ShadowSpellKey[] = [
  "shadow_conjuration",
  "shadow_evocation",
  "greater_shadow_conjuration",
  "greater_shadow_evocation",
  "shades",
];

describe("F5 — Spells, Metamagic, Shadow Magic, Polymorph & Buff Clocks Fuzz", () => {
  it("resolveMetamagic enforces effectiveSlotLevel bounds, Spell Perfection 9th cap, rod/SLA/extract bans & unbacked reducer rejection", () => {
    const rodArb: fc.Arbitrary<OwnedMetamagicRod> = fc.record({
      id: fc.constantFrom("rod_1", "rod_2"),
      name: fc.constantFrom("Lesser Empower Rod", "Normal Quicken Rod", "Greater Maximize Rod"),
      metamagic: fc.constantFrom("empower spell", "quicken spell", "maximize spell", "extend spell"),
      tier: fc.constantFrom(...ROD_TIERS),
      chargesRemaining: fc.integer({ min: 0, max: 3 }),
    });

    assertFuzz(
      fc.property(
        fc.integer({ min: 0, max: 9 }),
        fc.subarray(METAMAGIC_KEYS, { minLength: 0, maxLength: 3 }),
        fc.boolean(),
        fc.array(rodArb, { minLength: 0, maxLength: 2 }),
        fc.integer({ min: 0, max: 3 }),
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 0, max: 4 }),
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom(...CASTING_TIMES),
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 1, max: 9 }),
        (
          baseSpellLevel,
          appliedMetamagic,
          ownsAllFeats,
          ownedRods,
          rodsAttemptedCount,
          hasMagicalLineage,
          hasWayangSpellhunter,
          claimedReducer,
          useSpellPerfection,
          isSpontaneousCaster,
          baseCastingTime,
          isSpellLike,
          isAlchemyExtract,
          maxCastableSpellLevel,
        ) => {
          const ownedMetamagicFeats = ownsAllFeats
            ? [...new Set([...appliedMetamagic, "empower spell", "quicken spell", "extend spell"])]
            : [];

          const res = resolveMetamagic({
            spellName: "Fireball",
            baseSpellLevel,
            appliedMetamagic,
            ownedMetamagicFeats,
            ownedRods,
            rodsAttemptedCount: rodsAttemptedCount > 0 ? rodsAttemptedCount : undefined,
            hasMagicalLineage,
            hasWayangSpellhunter,
            claimedReducer: claimedReducer > 0 ? claimedReducer : undefined,
            spellPerfection: useSpellPerfection
              ? {
                  spellName: "Fireball",
                  spellcraftRanks: 15,
                  ownedMetamagicFeats: ["empower spell", "quicken spell", "extend spell"],
                }
              : undefined,
            isSpontaneousCaster,
            baseCastingTime,
            isSpellLike,
            isAlchemyExtract,
            maxCastableSpellLevel,
          });

          expect(Number.isFinite(res.effectiveSlotLevel)).toBe(true);
          expect(Number.isFinite(res.effectiveDcSpellLevel)).toBe(true);

          if (res.legal) {
            expect(res.violations).toHaveLength(0);
            expect(res.effectiveSlotLevel).toBeGreaterThanOrEqual(baseSpellLevel);
            expect(res.effectiveSlotLevel).toBeLessThanOrEqual(Math.min(9, maxCastableSpellLevel));
          }

          if (isSpellLike && appliedMetamagic.length > 0) {
            expect(res.legal).toBe(false);
            expect(res.violations.some((v) => v.code === "SLA_METAMAGIC_FORBIDDEN")).toBe(true);
          }

          if (isAlchemyExtract && appliedMetamagic.length > 0) {
            expect(res.legal).toBe(false);
            expect(res.violations.some((v) => v.code === "EXTRACT_METAMAGIC_FORBIDDEN")).toBe(true);
          }

          if (rodsAttemptedCount > 1) {
            expect(res.legal).toBe(false);
            expect(res.violations.some((v) => v.code === "MULTIPLE_RODS_FORBIDDEN")).toBe(true);
          }

          const hasNonQuicken = appliedMetamagic.some((m) => m !== "quicken spell");
          if (
            appliedMetamagic.includes("quicken spell")
            && (baseCastingTime === "longer" || (isSpontaneousCaster && baseCastingTime === "full-round" && hasNonQuicken))
          ) {
            expect(res.legal).toBe(false);
            expect(res.violations.some((v) => v.code === "LONG_CAST_QUICKEN_FORBIDDEN")).toBe(true);
          }

          // Spell Perfection 9th-level cap (APG p. 170 + Paizo Magical Lineage FAQ):
          // pre-waiver level after non-Perfection reductions (rods/traits) MUST NOT exceed 9th.
          if (res.spellPerfectionActive && res.spellPerfectionAdjustmentSaved > 0 && !isSpellLike && !isAlchemyExtract) {
            const rawSum = appliedMetamagic.reduce((s, k) => s + (METAMAGIC_ADJUSTMENTS[k] ?? 0), 0);
            const prePerfectionLevel =
              baseSpellLevel + Math.max(0, rawSum - res.rodAdjustmentSaved - res.effectiveReducerApplied);
            if (prePerfectionLevel > 9) {
              expect(res.legal).toBe(false);
              expect(res.violations.some((v) => v.code === "SPELL_PERFECTION_EXCEEDS_9TH")).toBe(true);
            }
          }
        },
      ),
      { baseRuns: 350, fileHint: FILE_HINT },
    );
  });

  it("computeConcentrationDC matches CRB p. 206 Table 9-1 (10 + damage + SL), guards NaN/Infinity & evaluates Psychic lockouts", () => {
    const weirdNumArb = fc.oneof(
      { weight: 8, arbitrary: fc.integer({ min: -5, max: 60 }) },
      { weight: 2, arbitrary: fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY) },
    );

    assertFuzz(
      fc.property(
        fc.constantFrom(...CONCENTRATION_SITUATIONS),
        weirdNumArb,
        weirdNumArb,
        weirdNumArb,
        weirdNumArb,
        fc.boolean(),
        fc.boolean(),
        fc.subarray(["shaken", "frightened", "panicked", "cowering", "confused", "rage", "dazzled", "prone"]),
        (situation, sl, dmg, cmb, distractDc, hasThought, centeredSelf, conditions) => {
          const res = computeConcentrationDC({
            situation,
            spellLevel: sl,
            damageTaken: dmg,
            enemyCmb: cmb,
            distractingSpellDc: distractDc,
            hasThoughtComponent: hasThought,
            centeredSelf,
          });

          expect(Number.isFinite(res.dc)).toBe(true);
          expect(res.dc).toBeGreaterThanOrEqual(0);

          const thoughtAdd = hasThought && !centeredSelf ? 10 : 0;
          const safeSl = typeof sl === "number" && Number.isFinite(sl) ? Math.max(0, Math.trunc(sl)) : 0;

          if (situation === "injury") {
            const safeDmg = typeof dmg === "number" && Number.isFinite(dmg) ? Math.max(0, Math.trunc(dmg)) : 0;
            // Exact CRB p. 206: 10 + damage + SL (never +5 off!)
            expect(res.dc).toBe(10 + safeDmg + safeSl + thoughtAdd);
          } else if (situation === "defensive") {
            expect(res.dc).toBe(15 + 2 * safeSl + thoughtAdd);
          } else if (situation === "weather-wind-rain") {
            expect(res.dc).toBe(5 + safeSl + thoughtAdd);
          } else if (situation === "weather-wind-hail" || situation === "vigorous") {
            expect(res.dc).toBe(10 + safeSl + thoughtAdd);
          } else if (situation === "violent" || situation === "entangled") {
            expect(res.dc).toBe(15 + safeSl + thoughtAdd);
          }

          // Psychic emotion restriction blocks iff any blocking fear condition is active
          const emo = evaluatePsychicEmotionRestriction(conditions, true);
          const expectedBlocked = conditions.some((c) => PSYCHIC_EMOTION_BLOCKING_CONDITIONS.has(c));
          expect(emo.allowed).toBe(!expectedBlocked);
        },
      ),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("evaluateShadowCast preserves pDisbelieve in [0, 1], zero EV on illegal slot > 9, object auto-disbelief & monotonicity", () => {
    assertFuzz(
      fc.property(
        fc.constantFrom(...SHADOW_KEYS),
        fc.integer({ min: -5, max: 30 }),
        fc.integer({ min: 0, max: 15 }),
        fc.integer({ min: 1, max: 120 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 2 }),
        fc.boolean(),
        fc.constantFrom<ShadowMetamagicRodTier | null>("lesser", "normal", "greater", null),
        fc.integer({ min: 0, max: 3 }),
        fc.boolean(),
        fc.boolean(),
        (
          spellKey,
          targetWillMod,
          casterStatMod,
          baseValue,
          solidShadows,
          extraMetamagicAdjustment,
          metamagicReducer,
          metamagicRod,
          metamagicRodTier,
          metamagicRodCharges,
          isDamaging,
          isObjectTarget,
        ) => {
          const res = evaluateShadowCast({
            spellKey,
            targetWillMod,
            casterStatMod,
            baseValue,
            solidShadows,
            extraMetamagicAdjustment,
            metamagicReducer,
            metamagicRod,
            metamagicRodTier,
            metamagicRodCharges,
            isDamaging,
            isObjectTarget,
          });

          expect(Number.isFinite(res.pDisbelieve)).toBe(true);
          expect(res.pDisbelieve).toBeGreaterThanOrEqual(0);
          expect(res.pDisbelieve).toBeLessThanOrEqual(1);
          expect(Number.isFinite(res.expectedValue)).toBe(true);
          expect(res.expectedValue).toBeGreaterThanOrEqual(0);

          if (!res.legal) {
            // Round-10 RAW parity: illegal casts (slot > 9, reducer > 1, invalid rod) yield 0 EV & 0 floor
            expect(res.expectedValue).toBe(0);
            expect(res.disbelievedFloorValue).toBe(0);
          } else {
            expect(res.effectiveSlotLevel).toBeLessThanOrEqual(9);
            if (isObjectTarget) {
              expect(res.pDisbelieve).toBe(1);
            }
          }

          // Monotonicity: higher casterStatMod never increases pDisbelieve
          const higherDc = evaluateShadowCast({
            spellKey,
            targetWillMod,
            casterStatMod: casterStatMod + 3,
            baseValue,
            solidShadows,
            isDamaging,
            isObjectTarget,
          });
          const baseClean = evaluateShadowCast({
            spellKey,
            targetWillMod,
            casterStatMod,
            baseValue,
            solidShadows,
            isDamaging,
            isObjectTarget,
          });
          expect(higherDc.pDisbelieve).toBeLessThanOrEqual(baseClean.pDisbelieve);
        },
      ),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("evaluatePolymorphState enforces Enlarge non-stacking, Wild-Shape-only armor melding & exact toggle reversibility", () => {
    const citation = createRuleCitation("Core Rulebook", { page: 211 });
    const gearArb: fc.Arbitrary<EquippedGearItem> = fc.record({
      id: fc.constantFrom("armor_1", "shield_1", "cloak_1", "boots_1", "mage_armor_1"),
      name: fc.constantFrom("Full Plate", "Heavy Shield", "Cloak of Resistance", "Boots of Speed", "Mage Armor"),
      slot: fc.constantFrom<EquippedGearItem["slot"]>("armor", "shield", "shoulders", "feet", "body"),
      activationMode: fc.constantFrom<EquippedGearItem["activationMode"]>("constant", "activated", "held"),
      hasWildEnchant: fc.boolean(),
      isSpellEffect: fc.boolean(),
      armorBonus: fc.integer({ min: 0, max: 9 }),
      enhancementBonus: fc.integer({ min: 0, max: 5 }),
      armorCheckPenalty: fc.integer({ min: -6, max: 0 }),
      arcaneSpellFailure: fc.integer({ min: 0, max: 35 }),
      speedPenalty: fc.constantFrom(0, 10),
    });

    const sizeEffectArb: fc.Arbitrary<ActiveSizeEffect> = fc.record({
      id: fc.constantFrom("enlarge", "strong_jaw", "lead_blades", "reduce"),
      name: fc.constantFrom("Enlarge Person", "Strong Jaw", "Lead Blades", "Reduce Person"),
      sourceTag: fc.constantFrom("spell:enlarge_person", "spell:strong_jaw", "spell:lead_blades", "spell:reduce_person"),
      kind: fc.constantFrom<"actual" | "effective">("actual", "effective"),
      sizeStepDelta: fc.constantFrom(-1, 1, 2),
      isPolymorphSource: fc.constant(false),
    });

    assertFuzz(
      fc.property(
        fc.constantFrom<SizeKey>(...SIZE_KEYS),
        fc.constantFrom<SizeKey>("sm", "med", "lg", "huge"),
        fc.constantFrom<"wild-shape" | "spell">("wild-shape", "spell"),
        fc.array(gearArb, { minLength: 1, maxLength: 5 }),
        fc.array(sizeEffectArb, { minLength: 0, maxLength: 4 }),
        (baseSize, targetSize, activationSource, rawGear, sizeEffects) => {
          // Ensure unique item IDs
          const gear: EquippedGearItem[] = rawGear.map((g, i) => ({ ...g, id: `${g.id}_${i}` }));

          const form: PolymorphFormRule = {
            key: "PolymorphForm",
            id: "poly_beast",
            label: "Beast Shape II",
            sourceTag: "spell:beast_shape_ii",
            specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
            subschoolTag: activationSource === "wild-shape" ? "wild-shape" : "beast-shape",
            formName: "Dire Tiger",
            targetSize,
            abilityBonuses: { str: { value: 4, bonusType: "size" } },
            naturalArmorBonus: 4,
            meldGearPolicy: "meld-all-non-constant",
            respectsWildArmorEnchant: true,
            suppressNonPolymorphSizeSpells: true,
            citation,
          };

          const baseline = evaluatePolymorphState({
            baseSize,
            forms: [],
            gear,
            sizeEffects,
            activationSource,
          });
          const active = evaluatePolymorphState({
            baseSize,
            forms: [form],
            gear,
            sizeEffects,
            activationSource,
          });
          const reverted = evaluatePolymorphState({
            baseSize,
            forms: [],
            gear,
            sizeEffects,
            activationSource,
          });

          // Toggle reversibility: exiting polymorph matches pre-polymorph baseline identically
          expect(reverted).toEqual(baseline);
          expect(active.polymorphActive).toBe(true);
          expect(active.effectiveSize).toBe(targetSize);

          // Actual non-polymorph size spells (e.g. Enlarge Person) are ALWAYS suppressed under polymorph
          for (const se of active.sizeEffectStatuses) {
            if (se.kind === "actual") {
              expect(se.active).toBe(false);
              expect(se.reason).toBe("suppressed-by-polymorph");
            }
          }

          // Wild armor retains AC ONLY under "wild-shape", never under general polymorph "spell"
          for (const gs of active.gearStatuses) {
            const src = gear.find((g) => g.id === gs.itemId)!;
            if ((src.slot === "armor" || src.slot === "shield") && !src.isSpellEffect) {
              if (src.hasWildEnchant && activationSource === "wild-shape") {
                expect(gs.armorAcRetained).toBe(true);
                expect(gs.effectiveArmorCheckPenalty).toBe(src.armorCheckPenalty ?? 0);
              } else {
                expect(gs.armorAcRetained).toBe(false);
              }
            }
          }

          // filterBonusEntriesForPolymorph never mutates input or throws
          const sampleEntries = [
            { target: "ac", bonusType: "armor", value: 8, sourceTag: "item:full_plate" },
            { target: "str", bonusType: "size", value: 2, sourceTag: "spell:enlarge_person" },
          ];
          const beforeCopy = JSON.stringify(sampleEntries);
          const filtered = filterBonusEntriesForPolymorph(sampleEntries, active);
          expect(JSON.stringify(sampleEntries)).toBe(beforeCopy);
          expect(filtered.suppressedEntries.length).toBeGreaterThanOrEqual(1);
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("BuffClockManager preserves Delay/Ready initiative-tie expiry conservation and headless clock-bridge helpers never crash", () => {
    assertFuzz(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 25 }),
        fc.integer({ min: 1, max: 25 }),
        fc.integer({ min: 1, max: 25 }),
        fc.integer({ min: 1, max: 25 }),
        fc.integer({ min: 0, max: 20 }),
        (durationRounds, initA, initB, initC, delayedInitA, worldJumpRounds) => {
          const order = ["caster", "ally", "foe"];
          let state = createBuffClockState({
            inCombat: true,
            round: 1,
            initiativeOrder: order,
            initiativeScores: { caster: initA, ally: initB, foe: initC },
            activeTurnIndex: 0,
          });

          state = addTimedBuff(state, {
            id: "buff_timed",
            name: "Haste",
            targetId: "ally",
            casterId: "caster",
            duration: { kind: "fixed-rounds", rounds: durationRounds },
            expiryTiming: "caster-turn-start",
          });
          state = addTimedBuff(state, {
            id: "buff_perm",
            name: "Permanent Darkvision",
            targetId: "ally",
            casterId: "caster",
            duration: { kind: "permanent" },
          });

          // Simulate caster Delay/Ready changing its initiative score mid-combat
          const delayed = updateCombatantInitiative(state, "caster", delayedInitA);
          let cur = delayed;
          let expiredRound: number | null = null;
          const maxSteps = (durationRounds + 3) * order.length;

          for (let step = 0; step < maxSteps; step += 1) {
            const res = advanceCombatTurn(cur);
            cur = res.state;
            if (res.expiredBuffs.some((b) => b.id === "buff_timed")) {
              expiredRound = cur.round;
            }
            // Permanent buffs NEVER expire on combat turns
            expect(cur.buffs.some((b) => b.id === "buff_perm")).toBe(true);
          }

          // Expiry conservation: never expires before round 1 + durationRounds, always expires by 2 + durationRounds
          expect(expiredRound).not.toBeNull();
          expect(expiredRound!).toBeGreaterThanOrEqual(1 + durationRounds);
          expect(expiredRound!).toBeLessThanOrEqual(2 + durationRounds);

          // World-time advance expires timed buff iff jump >= durationRounds * SECONDS_PER_ROUND, never permanent
          const wtRes = advanceWorldTime(state, { seconds: worldJumpRounds * SECONDS_PER_ROUND });
          const stillHasTimed = wtRes.state.buffs.some((b) => b.id === "buff_timed");
          expect(stillHasTimed).toBe(worldJumpRounds < durationRounds);
          expect(wtRes.state.buffs.some((b) => b.id === "buff_perm")).toBe(true);
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );

    // Headless foundry-clock-bridge pure helpers fuzz
    assertFuzz(
      fc.property(
        fc.oneof(
          fc.integer({ min: -10, max: 30 }),
          fc.constantFrom("1d6", "2d4+2", "3d6-1", "10", "", "invalid", "NaN", "0d0", "1d6 + 100"),
          fc.string({ maxLength: 20 }),
        ),
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 1, max: 10 }),
        (rawBleedOrFormula, roundNow, expiresRound) => {
          const parsed = parseBleedSpec(rawBleedOrFormula);
          expect(Number.isFinite(parsed.average)).toBe(true);
          expect(parsed.average).toBeGreaterThanOrEqual(0);

          const formulaVal = resolveSimpleBuffFormulaValue(rawBleedOrFormula, { system: { level: 5 } });
          expect(typeof formulaVal).toBe("number");

          const anchor = buildCombatAnchor({ combatantId: "c1", tokenId: "t1", actorUuid: "Actor.a1" });
          expect(matchAnchorIdentity(anchor, null, anchor)).toBe(true);

          const expired = evaluateNextEffectTurnExpiry(
            {
              flags: {
                "pf1-next": {
                  expiryTiming: "caster-turn-start",
                  expiresOnRound: expiresRound,
                  casterAnchor: anchor,
                  originCombatId: "combat1",
                },
              },
            },
            {
              event: "turnStart",
              combat: { id: "combat1" },
              activeCombatantId: "c1",
              activeTokenId: "t1",
              activeActorUuid: "Actor.a1",
              round: roundNow,
            },
          );
          expect(expired).toBe(roundNow >= expiresRound);
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });
});
