import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  normalizeBonusType,
  resolveBonusLedger,
  type BonusLedgerEntry,
} from "../../module/engine/bonus-ledger";
import {
  CORE_LOSE_DEX_STATUS_IDS,
  EFFECTIVE_DEX_ZERO_CAUSES,
  UNCANNY_DODGE_EXEMPT_CAUSES,
  collectDenyDexCauses,
  effectiveDenyDex,
  flatFootedDeniesDex,
  hasEffectiveDexZeroCause,
  type DenyDexCause,
} from "../../module/engine/deny-dex";
import {
  computeIncrementalLegacyChangeDelta,
  computeLegacyBucketTotal,
  reduceLegacyChanges,
  replayOrderedSaveOperations,
  type LegacyChangeLike,
  type SaveReplayOperation,
  type SaveReplaySegment,
} from "../../module/engine/legacy-change-reducer";
import {
  ABILITY_KEYS,
  PF1_BONUS_TYPES,
  SpecificityTier,
  createRuleCitation,
  type AbilityDerivation,
  type AbilityKey,
  type FlatModifierRule,
  type PF1BonusType,
  type RollContext,
  type StatReplacementRule,
} from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  evaluateRollContext,
  type ActorPipelineInput,
} from "../../module/rules/pipeline";
import {
  RulesBonusLedger,
  type LedgerModifierEntry,
} from "../../module/rules/stacking";
import { assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F1-bonus-algebra-parity.fuzz.test.ts";

const BONUS_TYPE_WITH_ALIASES: readonly string[] = [
  ...PF1_BONUS_TYPES,
  "enh",
  "untypedPerm",
  "nac",
  "natural_armor",
  "natural_armor_enhancement",
  "armor_enhancement",
  "shield_enhancement",
  "resist",
  "deflect",
  "",
];

const SOURCE_TAG_POOL = [
  "spell:heroism",
  "spell:bless",
  "spell:barkskin",
  "item:cloak_res",
  "item:ring_prot",
  "item:belt_str",
  "feat:dodge",
  "feat:iron_will",
  "cond:shaken",
  "cond:sickened",
  "class:paladin_grace",
  "class:monk_ac",
] as const;

const DERIVATION_POOL: readonly AbilityDerivation[] = [
  "none",
  "untypedAbilityMod",
  "typedFromAbility",
];

const ALL_DENY_DEX_CAUSES: readonly DenyDexCause[] = [
  ...CORE_LOSE_DEX_STATUS_IDS,
  "invisible-attacker",
  "feinted",
  "other",
];

function fisherYatesPermute<T>(items: readonly T[], swapSeed: readonly number[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const raw = swapSeed[i] ?? 0;
    const j = Math.abs(raw) % (i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

const extremeValueArb = fc.oneof(
  { weight: 10, arbitrary: fc.integer({ min: -12, max: 12 }) },
  { weight: 2, arbitrary: fc.constantFrom(0, -100, 100, 999, -999) },
  { weight: 1, arbitrary: fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY) },
);

const finiteValueArb = fc.oneof(
  { weight: 10, arbitrary: fc.integer({ min: -10, max: 10 }) },
  { weight: 2, arbitrary: fc.constantFrom(0, -25, 25) },
);

const ledgerEntryArb = (targetArb: fc.Arbitrary<string>): fc.Arbitrary<BonusLedgerEntry> =>
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 8 }),
    target: targetArb,
    bonusType: fc.constantFrom(...BONUS_TYPE_WITH_ALIASES),
    value: extremeValueArb,
    sourceTag: fc.constantFrom(...SOURCE_TAG_POOL),
    abilitySource: fc.option(fc.constantFrom<AbilityKey>(...ABILITY_KEYS), { nil: null }),
    abilityDerivation: fc.constantFrom(...DERIVATION_POOL),
    isStatReplacement: fc.boolean(),
    replacesAbility: fc.option(fc.constantFrom<AbilityKey>(...ABILITY_KEYS), { nil: null }),
    replacementMode: fc.constantFrom<"replace" | "replace-if-higher">("replace", "replace-if-higher"),
    denyWhenFlatFooted: fc.boolean(),
    enabled: fc.boolean(),
  });

const emptyRollContext: RollContext = {
  options: new Set(),
  values: new Map(),
};

describe("F1 — Bonus Algebra, Legacy Reducer, Deny-Dex & 5-Stage Pipeline Fuzz", () => {
  it("resolveBonusLedger is Fisher-Yates permutation invariant and NaN/crash-free across all 23 types, penalty, aliases & StatReplacement", () => {
    const targetArb = fc.constantFrom("ac", "fort", "str", "attack");
    assertFuzz(
      fc.property(
        targetArb,
        fc.array(ledgerEntryArb(targetArb), { minLength: 0, maxLength: 24 }),
        fc.array(fc.nat({ max: 1000 }), { minLength: 24, maxLength: 24 }),
        fc.subarray([...ALL_DENY_DEX_CAUSES]),
        fc.boolean(),
        (target, entries, swaps, denyCausesArr, hasUncannyDodge) => {
          const permuted = fisherYatesPermute(entries, swaps);
          const denyDexCauses = new Set<DenyDexCause>(denyCausesArr);
          const opts = { denyDexCauses, hasUncannyDodge };

          const a = resolveBonusLedger(target, entries, opts);
          const b = resolveBonusLedger(target, permuted, opts);

          expect(Number.isFinite(a.total)).toBe(true);
          expect(Number.isFinite(a.positiveTotal)).toBe(true);
          expect(Number.isFinite(a.penaltyTotal)).toBe(true);
          expect(a.total).toBe(b.total);
          expect(a.positiveTotal).toBe(b.positiveTotal);
          expect(a.penaltyTotal).toBe(b.penaltyTotal);
          expect(a.winningModifiers.length).toBe(b.winningModifiers.length);
          expect(a.shadowedModifiers.length).toBe(b.shadowedModifiers.length);
          expect(a.total).toBe(a.positiveTotal + a.penaltyTotal);
        },
      ),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("maintains exact 3-way numeric parity across resolveBonusLedger, RulesBonusLedger, reduceLegacyChanges & incremental deltas", () => {
    const simpleEntryArb = fc.record({
      bonusType: fc.constantFrom<PF1BonusType>(...PF1_BONUS_TYPES),
      value: finiteValueArb,
      sourceTag: fc.constantFrom(...SOURCE_TAG_POOL),
      abilitySource: fc.option(fc.constantFrom<AbilityKey>(...ABILITY_KEYS), { nil: null }),
      abilityDerivation: fc.constantFrom(...DERIVATION_POOL),
    });

    assertFuzz(
      fc.property(
        fc.constantFrom<"fort" | "attack" | "str" | "dex">("fort", "attack", "str", "dex"),
        fc.array(simpleEntryArb, { minLength: 0, maxLength: 20 }),
        fc.array(fc.nat({ max: 1000 }), { minLength: 20, maxLength: 20 }),
        (target, rawEntries, swaps) => {
          // Canonicalize penalty entries with positive values to negative so all 3 APIs see identical inputs.
          const ledgerEntries: BonusLedgerEntry[] = rawEntries.map((e, idx) => ({
            id: `e${idx}`,
            target,
            bonusType: e.bonusType,
            value: e.bonusType === "penalty" && e.value > 0 ? -e.value : e.value,
            sourceTag: e.sourceTag,
            abilitySource: e.abilitySource,
            abilityDerivation: e.abilityDerivation,
          }));

          const canonical = resolveBonusLedger(target, ledgerEntries);

          // 1) RulesBonusLedger parity
          const rulesLedger = new RulesBonusLedger();
          const rulesTarget = target === "attack" ? "melee-attack" : target;
          for (const e of ledgerEntries) {
            const lme: LedgerModifierEntry = {
              target: rulesTarget,
              value: e.value,
              bonusType: normalizeBonusType(e.bonusType),
              sourceTag: e.sourceTag,
              sourceLabel: e.sourceTag,
              abilitySource: e.abilitySource,
              abilityDerivation: e.abilityDerivation,
            };
            rulesLedger.add(lme);
          }
          const rulesTotal = rulesLedger.resolve().totals.get(rulesTarget) ?? 0;
          expect(rulesTotal).toBe(canonical.total);

          // 2) reduceLegacyChanges parity (when no positive inherent on non-ability targets, which legacy also rejects)
          const targetPath =
            target === "str" || target === "dex"
              ? `system.abilities.${target}.total`
              : target === "fort"
                ? "system.attributes.savingThrows.fort.total"
                : "system.attributes.attack.general";

          const legacyChanges: LegacyChangeLike[] = ledgerEntries.map((e, idx) => ({
            id: `lc_${idx}`,
            uniqueId: e.sourceTag,
            document: { uuid: e.sourceTag },
            target: targetPath,
            type: e.bonusType,
            operator: "add",
            value: e.value,
            isActive: true,
            abilitySource: e.abilitySource,
            abilityDerivation: e.abilityDerivation,
          }));
          const legacyRes = reduceLegacyChanges(legacyChanges, { targetPath });
          expect(legacyRes.total).toBe(canonical.total);

          // 3) Incremental delta sum matches batch total under arbitrary permutation
          const ops: SaveReplayOperation[] = fisherYatesPermute(
            ledgerEntries.map((e) => ({
              value: e.value,
              sourceKey: e.sourceTag,
              bonusType: e.bonusType,
              abilitySource: e.abilitySource,
              abilityDerivation: e.abilityDerivation,
            })),
            swaps,
          );
          let running = 0;
          const prior: SaveReplayOperation[] = [];
          for (const op of ops) {
            const delta = computeIncrementalLegacyChangeDelta(targetPath, prior, op);
            expect(Number.isFinite(delta)).toBe(true);
            running += delta;
            prior.push(op);
          }
          expect(running).toBe(computeLegacyBucketTotal(targetPath, ops));
          expect(running).toBe(canonical.total);
        },
      ),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("replayOrderedSaveOperations is NaN-free, zero-delta on empty context, and matches batch delta when unclamped", () => {
    const saveOpArb: fc.Arbitrary<SaveReplayOperation> = fc.record({
      value: fc.integer({ min: -8, max: 8 }),
      sourceKey: fc.constantFrom(...SOURCE_TAG_POOL),
      bonusType: fc.constantFrom<string>(...PF1_BONUS_TYPES, "base", "haste"),
      abilitySource: fc.option(fc.constantFrom<AbilityKey>(...ABILITY_KEYS), { nil: null }),
      abilityDerivation: fc.constantFrom(...DERIVATION_POOL),
    });

    assertFuzz(
      fc.property(
        fc.integer({ min: -5, max: 20 }),
        fc.array(saveOpArb, { minLength: 0, maxLength: 10 }),
        fc.array(saveOpArb, { minLength: 0, maxLength: 6 }),
        fc.option(fc.integer({ min: 0, max: 15 }), { nil: null }),
        (baseValue, nativeOps, contextualOps, clampMax) => {
          const targetPath = "system.attributes.savingThrows.will.total";
          const opsWithOptClamp: SaveReplayOperation[] = nativeOps.map((op, i) =>
            clampMax !== null && i === nativeOps.length - 1
              ? { ...op, constraints: { max: clampMax } }
              : op,
          );

          // Compute preparedTotal by replaying nativeOps alone
          let prepared = baseValue;
          const acc: SaveReplayOperation[] = [];
          for (const op of opsWithOptClamp) {
            const before = computeLegacyBucketTotal(targetPath, acc);
            acc.push(op);
            const after = computeLegacyBucketTotal(targetPath, acc);
            prepared += after - before;
            if (op.constraints?.max !== undefined && op.constraints.max !== null) {
              prepared = Math.min(prepared, op.constraints.max);
            }
          }

          const segment: SaveReplaySegment = {
            targetPath,
            baseValue,
            orderedOperations: opsWithOptClamp,
            preparedTotal: prepared,
          };

          // Empty contextual ops must always yield exact 0 delta
          expect(replayOrderedSaveOperations(segment, [])).toBe(0);

          const ctxDelta = replayOrderedSaveOperations(segment, contextualOps);
          expect(Number.isFinite(ctxDelta)).toBe(true);

          // Without clamps, ordered replay matches batch difference exactly
          if (clampMax === null) {
            const batchExpected =
              computeLegacyBucketTotal(targetPath, [...nativeOps, ...contextualOps])
              - computeLegacyBucketTotal(targetPath, nativeOps);
            expect(ctxDelta).toBe(batchExpected);
          }
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("enforces Paizo June 2013 FAQ double-ability-mod non-stacking and +5 inherent cap laws", () => {
    assertFuzz(
      fc.property(
        fc.constantFrom<AbilityKey>(...ABILITY_KEYS),
        fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 2, maxLength: 6 }),
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 1, max: 12 }),
        (ability, untypedValues, deflectionVal, inherentVal) => {
          const entries: BonusLedgerEntry[] = untypedValues.map((v, i) => ({
            id: `u_${i}`,
            target: "ac",
            bonusType: "untyped",
            value: v,
            sourceTag: `class:feature_${i}`,
            abilitySource: ability,
            abilityDerivation: "untypedAbilityMod",
          }));
          // Typed bonus derived from the same ability (e.g. Smite Evil deflection) MUST stack legally.
          entries.push({
            id: "typed_ab",
            target: "ac",
            bonusType: "deflection",
            value: deflectionVal,
            sourceTag: "class:smite_deflection",
            abilitySource: ability,
            abilityDerivation: "typedFromAbility",
          });
          // Positive inherent bonus on non-ability target ("ac") must contribute 0 by default.
          entries.push({
            id: "inh_non_ab",
            target: "ac",
            bonusType: "inherent",
            value: inherentVal,
            sourceTag: "item:manual_ac_bug",
          });

          const resAc = resolveBonusLedger("ac", entries);
          const expectedMaxUntyped = Math.max(...untypedValues);
          expect(resAc.total).toBe(expectedMaxUntyped + deflectionVal);

          // Inherent on an actual ability target caps strictly at +5.
          const resAb = resolveBonusLedger(ability, [
            {
              id: "inh_ab",
              target: ability,
              bonusType: "inherent",
              value: inherentVal,
              sourceTag: "spell:wish",
            },
          ]);
          expect(resAb.total).toBe(Math.min(5, inherentVal));
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("enforces all-12 Deny-Dex lattice laws with Uncanny Dodge and Touch/FF/CMD subset invariants", () => {
    const acEntryArb = fc.record({
      bonusType: fc.constantFrom<PF1BonusType>(
        "armor",
        "armorEnhancement",
        "shield",
        "shieldEnhancement",
        "naturalArmor",
        "naturalArmorEnhancement",
        "dodge",
        "deflection",
        "sacred",
        "insight",
        "luck",
        "morale",
        "size",
        "penalty",
      ),
      value: fc.integer({ min: 1, max: 8 }),
      sourceTag: fc.constantFrom(...SOURCE_TAG_POOL),
    });

    assertFuzz(
      fc.property(
        fc.subarray([...CORE_LOSE_DEX_STATUS_IDS]),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.array(acEntryArb, { minLength: 1, maxLength: 14 }),
        fc.integer({ min: -6, max: -1 }),
        (statuses, hasNonStatusLoseDexFlag, hasUncannyDodge, addInvisibleAttacker, posEntries, sizePenalty) => {
          const causes = collectDenyDexCauses({
            statusIds: statuses,
            hasNonStatusLoseDexFlag,
            extraCauses: addInvisibleAttacker ? ["invisible-attacker"] : [],
          });

          // Deny-Dex lattice invariants
          expect(effectiveDenyDex(causes, false)).toBe(causes.size > 0);
          const allExempt = [...causes].every((c) => UNCANNY_DODGE_EXEMPT_CAUSES.has(c));
          expect(effectiveDenyDex(causes, true)).toBe(causes.size > 0 && !allExempt);

          const hasNonExempt = [...causes].some((c) => !UNCANNY_DODGE_EXEMPT_CAUSES.has(c));
          expect(flatFootedDeniesDex(causes, hasUncannyDodge)).toBe(!hasUncannyDodge || hasNonExempt);

          const expectedZero = [...causes].some((c) => EFFECTIVE_DEX_ZERO_CAUSES.has(c));
          expect(hasEffectiveDexZeroCause(causes)).toBe(expectedZero);

          // Touch / FF / CMD subset laws for strictly positive AC bonuses (excluding penalty)
          const positiveOnly = posEntries.filter((e) => e.bonusType !== "penalty");
          const ledger = new RulesBonusLedger({ denyDexCauses: causes, hasUncannyDodge });
          for (const e of positiveOnly) {
            ledger.add({
              target: "ac",
              value: e.value,
              bonusType: e.bonusType,
              sourceTag: e.sourceTag,
              sourceLabel: e.sourceTag,
            });
          }
          const totals = ledger.resolve().totals;
          const acNormal = totals.get("ac-normal") ?? 0;
          const acTouch = totals.get("ac-touch") ?? 0;
          const acFf = totals.get("ac-ff") ?? 0;
          const cmd = totals.get("cmd") ?? 0;
          const cmdFf = totals.get("cmd-ff") ?? 0;

          expect(acTouch).toBeLessThanOrEqual(acNormal);
          expect(acFf).toBeLessThanOrEqual(acNormal);
          expect(cmd).toBeLessThanOrEqual(acTouch);
          expect(cmdFf).toBeLessThanOrEqual(cmd);

          // Negative size AC penalty must NEVER leak into CMD / FF-CMD, whereas non-size AC penalty MUST project.
          const penLedger = new RulesBonusLedger({ denyDexCauses: causes, hasUncannyDodge });
          penLedger.add({
            target: "ac",
            value: sizePenalty,
            bonusType: "size",
            sourceTag: "size:large",
            sourceLabel: "Size",
          });
          const penTotals = penLedger.resolve().totals;
          expect(penTotals.get("ac-normal") ?? 0).toBe(sizePenalty);
          expect(penTotals.get("cmd") ?? 0).toBe(0);
          expect(penTotals.get("cmd-ff") ?? 0).toBe(0);

          penLedger.add({
            target: "ac",
            value: -2,
            bonusType: "penalty",
            sourceTag: "cond:charge",
            sourceLabel: "Charge",
          });
          const penTotals2 = penLedger.resolve().totals;
          expect(penTotals2.get("cmd") ?? 0).toBe(-2);
          expect(penTotals2.get("cmd-ff") ?? 0).toBe(-2);
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("5-stage pipeline enforces Drain-before-Penalty, StatReplacement, item-order permutation invariance & Stage-5 non-mutation", () => {
    const pipeline = createActorPreparationPipeline();
    const citation = createRuleCitation("Core Rulebook", { page: 208 });

    const flatRuleArb = fc.record({
      selector: fc.constantFrom("ac", "fort", "ref", "will", "attack", "cmd"),
      bonusType: fc.constantFrom<PF1BonusType>(
        "morale",
        "deflection",
        "resistance",
        "dodge",
        "sacred",
        "penalty",
        "untyped",
      ),
      value: fc.integer({ min: -4, max: 6 }),
      sourceTag: fc.constantFrom(...SOURCE_TAG_POOL),
      deferred: fc.boolean(),
    });

    assertFuzz(
      fc.property(
        fc.integer({ min: 6, max: 22 }),
        fc.integer({ min: 6, max: 22 }),
        fc.integer({ min: 0, max: 14 }),
        fc.integer({ min: 0, max: 14 }),
        fc.boolean(),
        fc.constantFrom<"none" | "paralyzed" | "blinded" | "flat-footed">("none", "paralyzed", "blinded", "flat-footed"),
        fc.array(flatRuleArb, { minLength: 1, maxLength: 8 }),
        fc.array(fc.nat({ max: 1000 }), { minLength: 8, maxLength: 8 }),
        (baseStr, baseDex, strDrain, strPenalty, useStatReplace, cond, rawRules, swaps) => {
          const rules: (FlatModifierRule | StatReplacementRule)[] = rawRules.map((r, i) => ({
            key: "FlatModifier",
            id: `fm_${i}`,
            label: `Rule ${i}`,
            sourceTag: r.sourceTag,
            specificityTier: SpecificityTier.FEAT_OR_SPELL_EXCEPTION,
            selector: r.selector,
            bonusType: r.bonusType,
            value: r.bonusType === "penalty" && r.value > 0 ? -r.value : r.value,
            deferred: r.deferred,
            predicate: r.deferred ? ["target:evil"] : undefined,
            citation,
          }));

          if (useStatReplace) {
            rules.push({
              key: "StatReplacement",
              id: "sr_cha_ac",
              label: "Sidestep Secret",
              sourceTag: "class:sidestep_secret",
              specificityTier: SpecificityTier.CLASS_FEATURE,
              target: "ac:dex",
              withAbility: "cha",
              replacesAbility: "dex",
              mode: "replace",
              respectsArmorMaxDex: false,
              denyWhenFlatFooted: false,
              citation,
            });
          }

          const mkInput = (orderedRules: readonly (FlatModifierRule | StatReplacementRule)[]): ActorPipelineInput => ({
            actorId: "fuzz-actor-1",
            rulesetVariant: "paizo_1pp",
            rules: orderedRules,
            baseRollContext: emptyRollContext,
            baseAbilities: { str: baseStr, dex: baseDex, con: 14, int: 12, wis: 12, cha: 18 },
            abilityDamage: strDrain > 0 ? { str: strDrain } : undefined,
            abilityPenalty: strPenalty > 0 ? { str: strPenalty } : undefined,
            conditions: cond === "none" ? [] : [cond],
            level: 5,
            bab: 5,
            baseSaves: { fort: 4, ref: 1, will: 1 },
          });

          const preparedA = pipeline.prepare(mkInput(rules));
          const preparedB = pipeline.prepare(mkInput(fisherYatesPermute(rules, swaps)));

          // Zero NaN across derived stats
          const dA = preparedA.stage4.derived;
          const dB = preparedB.stage4.derived;
          for (const val of [
            dA.ac.normal,
            dA.ac.touch,
            dA.ac.flatFooted,
            dA.cmd.total,
            dA.cmd.flatFooted,
            dA.saves.fort,
            dA.saves.ref,
            dA.saves.will,
          ]) {
            expect(Number.isFinite(val)).toBe(true);
          }

          // Permutation invariance across Stage 1-4
          expect(dA.ac.normal).toBe(dB.ac.normal);
          expect(dA.ac.touch).toBe(dB.ac.touch);
          expect(dA.ac.flatFooted).toBe(dB.ac.flatFooted);
          expect(dA.cmd.total).toBe(dB.cmd.total);
          expect(dA.saves.fort).toBe(dB.saves.fort);
          expect(dA.saves.ref).toBe(dB.saves.ref);
          expect(dA.saves.will).toBe(dB.saves.will);

          // Ability penalty alone (when no drain & not paralyzed) clamps at >= 1 per CRB p. 555
          if (strDrain === 0 && cond !== "paralyzed") {
            expect(preparedA.stage2.abilityTotals.str).toBeGreaterThanOrEqual(1);
          }

          // Stage-5 roll evaluation MUST NOT mutate Stage 3 or Stage 4 snapshots
          const stage3Before = Object.fromEntries(preparedA.stage3.totals);
          const stage4Before = structuredClone(preparedA.stage4.derived);
          const s5 = evaluateRollContext(preparedA, "ac", { options: ["target:evil"] });
          expect(Number.isFinite(s5.domainTotal)).toBe(true);
          expect(Object.fromEntries(preparedA.stage3.totals)).toEqual(stage3Before);
          expect(preparedA.stage4.derived).toEqual(stage4Before);
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });
});
