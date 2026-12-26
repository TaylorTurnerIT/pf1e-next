/**
 * F16 — Magic Item Forge, Guided Effects Authoring (`system.rules`), & Automatic Bonus Progression Fuzz Suite.
 *
 * Pure Node/TypeScript — zero Foundry VTT globals, zero hardcoded local paths.
 * Property-fuzzes:
 *   1. Magic Item Forge (`module/ux-next/item-authoring/magic-item-forge.ts` & `module/rules/materials-and-enchantments.ts`):
 *      - Monotonic pricing across quality steps (`mundane..+5`) & craft-cost conservation
 *      - Exact `+10` total enhancement cap (`<= +5` base + specials) & alignment-conflict enforcement
 *      - Cold Iron `+2,000 gp` enchantment surcharge vs non-surcharge materials
 *      - Mithral / Adamantine / Darkwood material validation & `magic`/`epic` addon exclusion
 *      - Aura school / CL / strength monotonicity
 *      - Forge DR/ER deduplication (`buildForgeItemUpdate` -> `extractPipelineItemMetadata` -> `ActorPreparationPipeline`)
 *   2. Guided Effects / `system.rules` Authoring (`module/ux-next/item-authoring/`):
 *      - Lossless round-trip validation (`compile -> validateRuleElement -> decompile -> compile`)
 *        across `FlatModifier`, `DamageDice`, `Resistance` (`energy-resistance`), `DamageReduction` (`dr`),
 *        `GrantItem`, and `ChoiceSet`
 *      - Real `ActorPreparationPipeline` execution with `0` crashes/`NaN` and exact add/remove reversibility
 *   3. Automatic Bonus Progression (`module/rules/abp-engine.ts` & `module/rules/multibody-companion-engine.ts`):
 *      - Table 5-2 monotonicity across `L1..L22` & split <= single bounds
 *      - `no_magic_items` exact `+2` effective level shift capped at `22`
 *      - `raw_subtract` vs `separate_budget` vs `no_weapon_armor_abp` attunement & parity invariants
 *      - `stacking_only` vs `suppress_big_six_bonuses` non-stacking invariants through `ActorPreparationPipeline`
 *      - Companion `edl_minus_4` floor at `0` & all 4 companion ABP modes
 *      - `abpAdjustedWblGp` bounds & monotonicity across levels `1..20`
 *
 * Provenance: original_book_verified: false.
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  ABILITY_KEYS,
  PF1_BONUS_TYPES,
  type AbilityKey,
  type PF1BonusType,
  type PF1RuleElementSource,
} from "../../module/engine/types";
import {
  ABP_TABLE_5_2,
  ARMOR_SHIELD_ENCHANTMENTS,
  CRB_WBL_GP_BY_LEVEL,
  SPECIAL_MATERIALS,
  WEAPON_ENCHANTMENTS,
  computeAbpWblGp,
  createActorPreparationPipeline,
  evaluateAbpProfile,
  evaluateEnchantmentBudget,
  extractPipelineItemMetadata,
  normalizeAbpConfig,
  resolveAbpEffectiveLevel,
  resolveArmorAttunementForSlot,
  resolveCompanionAbp,
  resolveWeaponAttunementForItem,
  validateRuleElement,
  type AbpBigSixItemPolicy,
  type AbpCompanionAbpMode,
  type AbpMode,
  type AbpSpecialAbilityTaxMode,
  type ArmorCategory,
  type ArmorShieldEnchantmentId,
  type AuraStrength,
  type CanonicalMaterialId,
  type EquipmentKind,
  type WeaponEnchantmentId,
} from "../../module/rules/index";
import {
  extractArmorEnchantmentsAndMaterial,
} from "../../module/rules/pipeline-item-metadata";
import {
  ENERGY_RESISTANCE_TYPE_CHOICES,
  FORGE_QUALITY_STEPS,
  addSpecialAbility,
  buildForgeItemUpdate,
  compileEffectDraftToRule,
  createDefaultConditionSpec,
  createInitialForgeState,
  decompileRuleToEffectDraft,
  evaluateForgeState,
  getGroupedMaterialsForForge,
  setForgeMaterial,
  setForgeQuality,
  type BonusEffectDraft,
  type ChoicePromptEffectDraft,
  type DamageDiceEffectDraft,
  type EffectDraft,
  type ForgeItemSnapshot,
  type ForgeQualityStep,
  type GrantItemEffectDraft,
  type ResistanceDREffectDraft,
  type ValueSpec,
} from "../../module/ux-next/item-authoring/index";
import { assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F16-forge-authoring-abp.fuzz.test.ts";

const AURA_STRENGTH_RANK: Readonly<Record<AuraStrength, number>> = Object.freeze({
  none: 0,
  faint: 1,
  moderate: 2,
  strong: 3,
  overwhelming: 4,
});

const WEAPON_ABILITY_IDS = Object.keys(WEAPON_ENCHANTMENTS) as WeaponEnchantmentId[];
const ARMOR_ABILITY_IDS = (Object.keys(ARMOR_SHIELD_ENCHANTMENTS) as ArmorShieldEnchantmentId[]).filter(
  (id) => ARMOR_SHIELD_ENCHANTMENTS[id].allowedOn.armor,
);
const SHIELD_ABILITY_IDS = (Object.keys(ARMOR_SHIELD_ENCHANTMENTS) as ArmorShieldEnchantmentId[]).filter(
  (id) => ARMOR_SHIELD_ENCHANTMENTS[id].allowedOn.shield,
);

const ALL_MATERIAL_IDS = Object.keys(SPECIAL_MATERIALS) as CanonicalMaterialId[];
const ENERGY_TYPES = ENERGY_RESISTANCE_TYPE_CHOICES.map((c) => c.value);

const EMPTY_ROLL_CONTEXT = {
  options: new Set<string>(),
  values: new Map<string, number | string>(),
};

function makeForgeSnapshot(params: {
  readonly kind: EquipmentKind;
  readonly basePriceGp: number;
  readonly baseWeightLb: number;
  readonly armorCategory?: ArmorCategory;
  readonly weaponHandedness?: "light" | "1h" | "2h";
  readonly damageTypes?: readonly string[];
  readonly isRanged?: boolean;
}): ForgeItemSnapshot {
  if (params.kind === "weapon") {
    return {
      id: "fuzz-weapon-1",
      name: "Fuzz Blade",
      type: "weapon",
      system: {
        subType: params.isRanged ? "ranged" : "martial",
        weaponSubtype: params.weaponHandedness ?? "1h",
        masterwork: false,
        enh: null,
        price: { base: params.basePriceGp, unit: "gp" },
        weight: { value: params.baseWeightLb },
        damageTypes: params.damageTypes ?? ["slashing", "piercing"],
        properties: params.isRanged ? ["rng"] : ["fin"],
        material: {
          base: { value: "steel" },
          normal: { value: "" },
          addon: [],
        },
        mods: {},
        rules: [],
      },
    };
  }

  const eqSub =
    params.kind === "shield"
      ? "heavyShield"
      : params.armorCategory === "heavy"
        ? "heavyArmor"
        : params.armorCategory === "medium"
          ? "mediumArmor"
          : "lightArmor";

  return {
    id: `fuzz-${params.kind}-1`,
    name: params.kind === "shield" ? "Fuzz Shield" : "Fuzz Armor",
    type: "equipment",
    system: {
      subType: params.kind,
      equipmentSubtype: eqSub,
      masterwork: false,
      price: { base: params.basePriceGp, unit: "gp" },
      weight: { value: params.baseWeightLb },
      armor: {
        value: params.kind === "shield" ? 2 : 6,
        dex: params.kind === "shield" ? null : 3,
        acp: params.kind === "shield" ? 2 : 4,
        enh: null,
        material: {
          base: { value: params.kind === "shield" ? "wood" : "steel" },
          normal: { value: "" },
          addon: [],
        },
      },
      mods: {},
      rules: [],
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  1. Magic Item Forge & Special Materials Property Fuzzing                  */
/* -------------------------------------------------------------------------- */

describe("F16.1 — Magic Item Forge & Materials Property Fuzzing", () => {
  it("enforces monotonic pricing across quality steps mundane..+5, craft cost conservation, and exact +10 cap", () => {
    const kindArb = fc.constantFrom<EquipmentKind>("weapon", "armor", "shield");
    const armorCatArb = fc.constantFrom<ArmorCategory>("light", "medium", "heavy");
    const handednessArb = fc.constantFrom<"light" | "1h" | "2h">("light", "1h", "2h");

    assertFuzz(
      fc.property(
        kindArb,
        fc.integer({ min: 1, max: 2_000 }),
        fc.integer({ min: 1, max: 50 }),
        armorCatArb,
        handednessArb,
        fc.constantFrom<CanonicalMaterialId | null>(null, "steel", "mithral", "adamantine", "coldIron", "darkwood"),
        fc.array(fc.integer({ min: 0, max: 40 }), { minLength: 0, maxLength: 10 }),
        (kind, basePriceGp, baseWeightLb, armorCategory, weaponHandedness, maybeMat, abilityIdxList) => {
          const snap = makeForgeSnapshot({
            kind,
            basePriceGp,
            baseWeightLb,
            armorCategory,
            weaponHandedness,
          });
          let baseState = createInitialForgeState(snap);

          // Apply material only when allowed on this equipment kind
          if (maybeMat && SPECIAL_MATERIALS[maybeMat].allowed[kind]) {
            baseState = setForgeMaterial(baseState, maybeMat);
          }

          // 1) Monotonic pricing & CL/Aura across quality steps mundane -> masterwork -> +1 -> +2 -> +3 -> +4 -> +5
          let prevMarket = -1;
          let prevCraft = -1;
          let prevCl = -1;
          let prevAuraRank = -1;

          for (const step of FORGE_QUALITY_STEPS) {
            const stepped = setForgeQuality(baseState, step);
            const view = evaluateForgeState(stepped);
            const b = view.budget;

            expect(b.legal).toBe(true);
            expect(Number.isFinite(b.marketPriceGp)).toBe(true);
            expect(Number.isFinite(b.craftCostGp)).toBe(true);
            expect(b.marketPriceGp).toBeGreaterThanOrEqual(prevMarket);
            expect(b.craftCostGp).toBeGreaterThanOrEqual(prevCraft);
            expect(b.craftCostGp).toBeLessThanOrEqual(b.marketPriceGp);
            expect(b.craftCostGp).toBe(b.mundaneCostGp + Math.floor((b.marketPriceGp - b.mundaneCostGp) / 2));

            // Strict increase across numeric enhancement steps +1..+5
            if (typeof step === "number" && step >= 2) {
              expect(b.marketPriceGp).toBeGreaterThan(prevMarket);
            }

            // Aura CL and strength band are monotonically non-decreasing across quality steps
            expect(b.casterLevel).toBeGreaterThanOrEqual(prevCl);
            const auraRank = AURA_STRENGTH_RANK[b.auraStrength];
            expect(auraRank).toBeGreaterThanOrEqual(prevAuraRank);
            if (typeof step === "number") {
              expect(b.casterLevel).toBeGreaterThanOrEqual(step * 3);
              expect(b.auraSchool).not.toBeNull();
              expect(auraRank).toBeGreaterThanOrEqual(1);
            } else {
              expect(b.casterLevel).toBe(0);
              expect(b.auraStrength).toBe("none");
              expect(b.auraSchool).toBeNull();
            }

            prevMarket = b.marketPriceGp;
            prevCraft = b.craftCostGp;
            prevCl = b.casterLevel;
            prevAuraRank = auraRank;
          }

          // 2) Random sequence of special ability additions on a +1..+5 item NEVER violates +10 cap or aura monotonicity
          const pool =
            kind === "weapon"
              ? WEAPON_ABILITY_IDS
              : kind === "armor"
                ? ARMOR_ABILITY_IDS
                : SHIELD_ABILITY_IDS;

          let forged = setForgeQuality(baseState, 2);
          let lastCl = evaluateForgeState(forged).budget.casterLevel;
          let lastAura = AURA_STRENGTH_RANK[evaluateForgeState(forged).budget.auraStrength];

          for (const rawIdx of abilityIdxList) {
            const abilityId = pool[rawIdx % pool.length]!;
            const res = addSpecialAbility(forged, abilityId);
            const afterView = evaluateForgeState(res.state);
            expect(afterView.budget.totalEffectiveBonus).toBeLessThanOrEqual(10);
            expect(afterView.budget.baseEnhancement).toBeLessThanOrEqual(5);
            if (res.changed) {
              expect(afterView.budget.legal).toBe(true);
              if (!res.replacedAbilityId) {
                expect(afterView.budget.casterLevel).toBeGreaterThanOrEqual(lastCl);
                expect(AURA_STRENGTH_RANK[afterView.budget.auraStrength]).toBeGreaterThanOrEqual(lastAura);
              }
              lastCl = afterView.budget.casterLevel;
              lastAura = AURA_STRENGTH_RANK[afterView.budget.auraStrength];
              forged = res.state;
            }
          }

          // Verify buildForgeItemUpdate never overwrites mundane base price with computed market price
          const update = buildForgeItemUpdate(forged, snap);
          expect(update.updateData["system.price.base"]).toBeUndefined();
          expect(update.evaluation.original_book_verified).toBe(false);
          for (const rule of update.emittedForgeRules) {
            expect(validateRuleElement(rule).valid).toBe(true);
          }
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });

  it("enforces exact Cold Iron +2,000 gp enchantment surcharge, +5 base / +10 total cap rejections, Mithral/Adamantine/Darkwood validation & magic/epic exclusion", () => {
    assertFuzz(
      fc.property(
        fc.integer({ min: 5, max: 1_000 }),
        fc.integer({ min: 1, max: 20 }),
        fc.constantFrom<ForgeQualityStep>(...FORGE_QUALITY_STEPS),
        fc.constantFrom<EquipmentKind>("weapon", "armor", "shield"),
        fc.constantFrom<CanonicalMaterialId>(...ALL_MATERIAL_IDS),
        fc.integer({ min: 6, max: 10 }),
        (basePriceGp, baseWeightLb, quality, kind, randomMat, illegalBaseEnh) => {
          // 1) Cold Iron weapon surcharge law: +2,000 gp strictly when enchanted, 0 when mundane/masterwork
          const coldIronSnap = makeForgeSnapshot({ kind: "weapon", basePriceGp, baseWeightLb });
          let ciState = createInitialForgeState(coldIronSnap);
          ciState = setForgeMaterial(ciState, "coldIron");
          ciState = setForgeQuality(ciState, quality);
          const ciBudget = evaluateForgeState(ciState).budget;
          expect(ciBudget.legal).toBe(true);
          expect(ciBudget.materialBaseCostGp).toBe(basePriceGp); // 2x base price -> +1x delta
          if (typeof quality === "number" && quality >= 1) {
            expect(ciBudget.materialSurchargeGp).toBe(2_000);
          } else {
            expect(ciBudget.materialSurchargeGp).toBe(0);
          }

          // 2) Base enhancement > +5 is strictly illegal in evaluateEnchantmentBudget
          const overBase = evaluateEnchantmentBudget({
            kind,
            baseEnhancement: illegalBaseEnh,
            specialAbilityIds: [],
            basePriceGp,
            baseWeightLb,
          });
          expect(overBase.legal).toBe(false);

          // 3) Mithral / Adamantine / Darkwood masterworkIncluded upgrade law & material allowed check
          for (const mwkMat of ["mithral", "adamantine", "darkwood"] as const) {
            if (!SPECIAL_MATERIALS[mwkMat].allowed[kind]) continue;
            const mSnap = makeForgeSnapshot({ kind, basePriceGp, baseWeightLb, armorCategory: "medium" });
            let mState = createInitialForgeState(mSnap);
            mState = setForgeMaterial(mState, mwkMat);
            expect(mState.quality).toBe("masterwork");
            // Attempting to downgrade back to mundane keeps masterwork
            expect(setForgeQuality(mState, "mundane").quality).toBe("masterwork");
            const mBudget = evaluateForgeState(mState).budget;
            expect(mBudget.legal).toBe(true);
            expect(mBudget.masterworkCostGp).toBe(0);
            expect(mBudget.materialSurchargeGp).toBe(0);
          }

          // 4) `magic` and `epic` are ALWAYS excluded from Forge picker and rejected by setForgeMaterial
          const grouped = getGroupedMaterialsForForge(kind, randomMat);
          const allShownIds = grouped.flatMap((g) => g.options.map((o) => o.id));
          expect(allShownIds).not.toContain("magic");
          expect(allShownIds).not.toContain("epic");

          const testSnap = makeForgeSnapshot({ kind, basePriceGp, baseWeightLb, armorCategory: "light" });
          const initState = createInitialForgeState(testSnap);
          expect(setForgeMaterial(initState, "magic")).toBe(initState);
          expect(setForgeMaterial(initState, "epic")).toBe(initState);

          // 5) Disallowed material for kind fails evaluateEnchantmentBudget cleanly
          if (!SPECIAL_MATERIALS[randomMat].allowed[kind]) {
            const badMatRes = evaluateEnchantmentBudget({
              kind,
              baseEnhancement: 0,
              specialAbilityIds: [],
              basePriceGp,
              materialId: randomMat,
            });
            expect(badMatRes.legal).toBe(false);
          }
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });

  it("deduplicates Forge DR (Invulnerability) and ER (Energy Resistance) against fallback armor extraction with zero double-counting in ActorPreparationPipeline", () => {
    const pipeline = createActorPreparationPipeline();

    assertFuzz(
      fc.property(
        fc.constantFrom<ArmorCategory>("light", "medium", "heavy"),
        fc.constantFrom<null | "adamantine" | "mithral">(null, "adamantine", "mithral"),
        fc.boolean(),
        fc.constantFrom<null | "energyResistanceMinor" | "energyResistanceImproved" | "energyResistanceGreater">(
          null,
          "energyResistanceMinor",
          "energyResistanceImproved",
          "energyResistanceGreater",
        ),
        fc.constantFrom(...ENERGY_TYPES),
        fc.integer({ min: 1, max: 3 }),
        (armorCategory, matId, addInvuln, erTier, energyType, baseEnh) => {
          const snap = makeForgeSnapshot({
            kind: "armor",
            basePriceGp: 200,
            baseWeightLb: 30,
            armorCategory,
          });
          let state = createInitialForgeState(snap);
          if (matId) state = setForgeMaterial(state, matId);
          state = setForgeQuality(state, baseEnh as ForgeQualityStep);
          if (addInvuln) {
            const r = addSpecialAbility(state, "invulnerability");
            expect(r.changed).toBe(true);
            state = r.state;
          }
          if (erTier) {
            const r = addSpecialAbility(state, erTier, energyType);
            expect(r.changed).toBe(true);
            state = r.state;
          }

          const update = buildForgeItemUpdate(state, snap);
          // Reconstruct post-update item snapshot and pass to real extractPipelineItemMetadata
          const forgedItem = {
            id: snap.id!,
            name: `${matId === "adamantine" ? "Adamantine " : ""}${addInvuln ? "Invulnerability " : ""}Armor`,
            type: "equipment",
            system: {
              ...snap.system,
              equipped: true,
              masterwork: update.updateData["system.masterwork"] as boolean,
              armor: {
                ...snap.system?.armor,
                enh: update.updateData["system.armor.enh"] as number | null,
                material: {
                  base: { value: "steel" },
                  normal: { value: (update.updateData["system.armor.material.normal.value"] as string) ?? "" },
                  addon: [],
                },
              },
              rules: update.mergedRules,
            },
            flags: {
              "pf1-next": {
                forge: update.updateData["flags.pf1-next.forge"] as Record<string, unknown>,
                enchantments: update.updateData["flags.pf1-next.enchantments"] as string[],
              },
            },
          };

          const armorMeta = extractArmorEnchantmentsAndMaterial(forgedItem);
          const meta = extractPipelineItemMetadata(forgedItem);
          const fallbackDrs = armorMeta.dr;
          const fallbackErs = armorMeta.energyResistance;

          // Invulnerability fallback DR must NEVER duplicate explicit forge:armor:invulnerability DR rule
          if (addInvuln) {
            expect(fallbackDrs.some((d) => d.bypassTraits.includes("magic"))).toBe(false);
          }
          // Adamantine unbypassed DR/- must still be extracted cleanly
          const expectedAdamDr =
            matId === "adamantine"
              ? (armorCategory === "heavy" ? 3 : armorCategory === "medium" ? 2 : 1)
              : 0;
          if (expectedAdamDr > 0) {
            expect(fallbackDrs.some((d) => d.value === expectedAdamDr && d.bypassLogic === "none")).toBe(true);
          }
          // Energy Resistance fallback ER must NEVER duplicate explicit forge:armor:energyResistance* rule
          if (erTier) {
            expect(fallbackErs).toHaveLength(0);
          }

          // Run through real ActorPreparationPipeline and verify exact single-counted DR/ER
          const prepared = pipeline.prepare({
            actorId: "fuzz-forge-dedup",
            rulesetVariant: "paizo_1pp",
            rules: [],
            items: [meta.pipelineItem],
            baseRollContext: EMPTY_ROLL_CONTEXT,
            baseAbilities: { str: 14, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
            level: 10,
            bab: 10,
            baseSaves: { fort: 7, ref: 3, will: 3 },
          });

          const expectedErValue =
            erTier === "energyResistanceGreater"
              ? 30
              : erTier === "energyResistanceImproved"
                ? 20
                : erTier === "energyResistanceMinor"
                  ? 10
                  : 0;
          expect(prepared.stage3.defenses.energyResistance.get(energyType) ?? 0).toBe(expectedErValue);
          if (addInvuln) {
            const magicDrEntries = prepared.stage3.defenses.dr.filter((d) =>
              d.bypassTraits.includes("magic"),
            );
            expect(magicDrEntries).toHaveLength(1);
            expect(magicDrEntries[0]!.value).toBe(5);
          }
        },
      ),
      { baseRuns: 150, fileHint: FILE_HINT },
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  2. Guided Effects / `system.rules` Authoring Fuzzing                      */
/* -------------------------------------------------------------------------- */

describe("F16.2 — Guided Effects Authoring Round-Trip & ActorPreparationPipeline Reversibility Fuzz", () => {
  const safeBonusTypes = PF1_BONUS_TYPES.filter(
    (bt) => bt !== "inherent" && bt !== "armor" && bt !== "shield" && bt !== "naturalArmor",
  );

  const valueSpecArb: fc.Arbitrary<ValueSpec> = fc.oneof(
    fc.integer({ min: 1, max: 8 }).map((value): ValueSpec => ({ kind: "fixed", value })),
    fc.record({
      kind: fc.constant("ability" as const),
      ability: fc.constantFrom<AbilityKey>(...ABILITY_KEYS),
      multiplier: fc.constantFrom<0.5 | 1 | 1.5 | 2>(0.5, 1, 1.5, 2),
      minFloor: fc.option(fc.integer({ min: 0, max: 2 }), { nil: null }),
      maxCap: fc.option(fc.integer({ min: 3, max: 10 }), { nil: null }),
    }),
    fc.record({
      kind: fc.constant("level" as const),
      source: fc.constantFrom<"character" | "bab">("character", "bab"),
      subMode: fc.constant("linear" as const),
      multiplier: fc.constantFrom<0.5 | 1>(0.5, 1),
      minFloor: fc.option(fc.integer({ min: 1, max: 2 }), { nil: null }),
      maxCap: fc.option(fc.integer({ min: 4, max: 10 }), { nil: null }),
    }),
  );

  const bonusDraftArb: fc.Arbitrary<BonusEffectDraft> = fc
    .record({
      label: fc.constantFrom("Sacred Ward", "Battle Focus", "Iron Resolve", "Nimble Step"),
      selectors: fc.subarray(["ac", "fort", "ref", "will", "attack", "damage", "cmb", "cmd"], {
        minLength: 1,
        maxLength: 2,
      }),
      bonusType: fc.constantFrom<PF1BonusType>(...safeBonusTypes),
      value: valueSpecArb,
    })
    .map((r) => ({
      cardKind: "bonus",
      label: r.label,
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      selectors: r.selectors,
      bonusType: r.bonusType,
      // Ensure penalty bonusType carries negative fixed value when fixed
      value:
        r.bonusType === "penalty" && r.value.kind === "fixed"
          ? { kind: "fixed", value: -Math.abs(r.value.value) }
          : r.value,
    }));

  const damageDiceDraftArb: fc.Arbitrary<DamageDiceEffectDraft> = fc
    .record({
      label: fc.constantFrom("Elemental Strike", "Precision Edge", "Holy Surge"),
      diceCount: fc.integer({ min: 1, max: 4 }),
      dieSize: fc.constantFrom<"d4" | "d6" | "d8" | "d10" | "d12">("d4", "d6", "d8", "d10", "d12"),
      damageType: fc.constantFrom("fire", "cold", "acid", "electricity", "sonic", "force"),
      category: fc.constantFrom<"elemental" | "precision" | "weapon-extra" | "energy">(
        "elemental",
        "precision",
        "weapon-extra",
        "energy",
      ),
      multiplyOnCrit: fc.boolean(),
    })
    .map((r) => ({
      cardKind: "damage-dice",
      label: r.label,
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      selectors: ["damage"],
      scope: "this-item",
      diceCount: { kind: "fixed", value: r.diceCount },
      dieSize: r.dieSize,
      damageType: r.damageType,
      category: r.category,
      multiplyOnCrit: r.multiplyOnCrit,
    }));

  const resistanceDraftArb: fc.Arbitrary<ResistanceDREffectDraft> = fc
    .record({
      label: fc.constantFrom("Elemental Ward", "Energy Shield"),
      value: fc.integer({ min: 5, max: 30 }),
      energyTypes: fc.subarray(["acid", "cold", "electricity", "fire", "sonic"], { minLength: 1, maxLength: 2 }),
    })
    .map((r) => ({
      cardKind: "resistance-dr",
      label: r.label,
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      kind: "energy-resistance",
      value: { kind: "fixed", value: r.value },
      energyTypes: r.energyTypes,
      conditionOrTraitImmunities: [],
      bypassLogic: "none",
      bypassTraits: [],
      poolMax: null,
      stackingMode: "highest-only",
    }));

  const drDraftArb: fc.Arbitrary<ResistanceDREffectDraft> = fc
    .record({
      label: fc.constantFrom("Stone Skin", "Fey Ward", "Fiendish Hide"),
      value: fc.integer({ min: 1, max: 15 }),
      bypassLogic: fc.constantFrom<"none" | "or" | "and">("none", "or", "and"),
      bypassTraits: fc.subarray(["magic", "coldIron", "alchemicalSilver", "adamantine", "good"], {
        minLength: 1,
        maxLength: 2,
      }),
    })
    .map((r) => ({
      cardKind: "resistance-dr",
      label: r.label,
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      kind: "dr",
      value: { kind: "fixed", value: r.value },
      energyTypes: [],
      conditionOrTraitImmunities: [],
      bypassLogic: r.bypassLogic,
      bypassTraits: r.bypassLogic === "none" ? [] : r.bypassTraits,
      poolMax: null,
      stackingMode: "highest-only",
    }));

  const grantItemDraftArb: fc.Arbitrary<GrantItemEffectDraft> = fc
    .record({
      label: fc.constantFrom("Bonus Feat", "Granted Power"),
      slug: fc.constantFrom("power-attack", "iron-will", "toughness", "dodge"),
      minLevel: fc.option(fc.integer({ min: 1, max: 10 }), { nil: undefined }),
      inMemoryOnly: fc.boolean(),
      allowDuplicate: fc.boolean(),
      trackAsBonusFeat: fc.boolean(),
    })
    .map((r) => ({
      cardKind: "grant-item",
      label: r.label,
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      uuid: `Compendium.pf1-next.feats.Item.${r.slug}`,
      ...(r.minLevel !== undefined ? { minLevel: r.minLevel } : {}),
      inMemoryOnly: r.inMemoryOnly,
      allowDuplicate: r.allowDuplicate,
      trackAsBonusFeat: r.trackAsBonusFeat,
      onDeleteActions: { grantee: "detach", granter: "cascade" },
    }));

  const choiceSetDraftArb: fc.Arbitrary<ChoicePromptEffectDraft> = fc
    .record({
      label: fc.constantFrom("Elemental Choice", "Favored Focus"),
      flag: fc.constantFrom("element", "focus", "weaponChoice"),
      useQuery: fc.boolean(),
      adjustName: fc.boolean(),
    })
    .map((r) => ({
      cardKind: "choice-prompt",
      label: r.label,
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      flag: r.flag,
      prompt: `Choose ${r.flag}`,
      choiceSource: r.useQuery
        ? { kind: "query" as const, query: "energy-types" as const }
        : {
            kind: "custom" as const,
            choices: [
              { value: "fire", label: "Fire" },
              { value: "cold", label: "Cold" },
            ],
          },
      adjustName: r.adjustName,
      eitrGroupUpgrade: false,
    }));

  const anyAuthoringDraftArb: fc.Arbitrary<EffectDraft> = fc.oneof(
    bonusDraftArb,
    damageDiceDraftArb,
    resistanceDraftArb,
    drDraftArb,
    grantItemDraftArb,
    choiceSetDraftArb,
  );

  it("round-trips FlatModifier, DamageDice, Resistance, DamageReduction, GrantItem, and ChoiceSet cleanly and reverses 100% through ActorPreparationPipeline", () => {
    const pipeline = createActorPreparationPipeline();

    assertFuzz(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 8, max: 22 }),
        fc.integer({ min: 8, max: 22 }),
        fc.array(anyAuthoringDraftArb, { minLength: 1, maxLength: 8 }),
        (level, baseStr, baseDex, drafts) => {
          const compiledRules: PF1RuleElementSource[] = [];

          for (const draft of drafts) {
            // 1) Compile draft -> canonical RuleElement
            const first = compileEffectDraftToRule(draft);
            expect(first.valid, `compile failed: ${first.errors.join("; ")}`).toBe(true);
            if (!first.valid) continue;

            // 2) Validate against canonical PF1e-Next RuleElement schema registry
            const schemaCheck = validateRuleElement(first.rule);
            expect(schemaCheck.valid, `schema validation failed: ${schemaCheck.errors.join("; ")}`).toBe(true);

            // 3) Lossless round-trip: decompile -> recompile equals first compiled rule
            const decompiled = decompileRuleToEffectDraft(first.rule);
            const second = compileEffectDraftToRule(decompiled);
            expect(second.valid, `recompile failed: ${second.errors.join("; ")}`).toBe(true);
            if (second.valid) {
              expect(second.rule).toEqual(first.rule);
            }

            compiledRules.push(first.rule);
          }

          const baseInput = {
            actorId: "fuzz-authoring-actor",
            rulesetVariant: "paizo_1pp" as const,
            rules: [] as PF1RuleElementSource[],
            items: [] as { id: string; name: string; type: string; rules: PF1RuleElementSource[] }[],
            baseRollContext: EMPTY_ROLL_CONTEXT,
            baseAbilities: { str: baseStr, dex: baseDex, con: 14, int: 12, wis: 12, cha: 14 },
            level,
            bab: level,
            baseSaves: { fort: 4, ref: 3, will: 3 },
          };

          // 4) Baseline -> Add authored item -> Remove authored item (clean reversibility & 0 NaN)
          const baseline = pipeline.prepare(baseInput);
          const withAuthored = pipeline.prepare({
            ...baseInput,
            items: [{
              id: "authored-custom-item",
              name: "Authored Custom Item",
              type: "equipment",
              rules: compiledRules,
            }],
          });
          const afterRemove = pipeline.prepare(baseInput);

          // Zero NaN across all derived numeric fields
          const d = withAuthored.stage4.derived;
          for (const n of [
            d.ac.normal,
            d.ac.touch,
            d.ac.flatFooted,
            d.cmd.total,
            d.cmd.flatFooted,
            d.cmb,
            d.saves.fort,
            d.saves.ref,
            d.saves.will,
            withAuthored.stage2.abilityTotals.str,
            withAuthored.stage2.abilityTotals.dex,
            withAuthored.stage2.abilityTotals.con,
            withAuthored.stage2.abilityTotals.int,
            withAuthored.stage2.abilityTotals.wis,
            withAuthored.stage2.abilityTotals.cha,
          ]) {
            expect(Number.isFinite(n)).toBe(true);
          }
          for (const erVal of withAuthored.stage3.defenses.energyResistance.values()) {
            expect(Number.isFinite(erVal)).toBe(true);
            expect(erVal).toBeGreaterThanOrEqual(0);
          }
          for (const drEntry of withAuthored.stage3.defenses.dr) {
            expect(Number.isFinite(drEntry.value)).toBe(true);
            expect(drEntry.value).toBeGreaterThanOrEqual(0);
          }

          // Exact reversibility after removing the authored item
          expect(afterRemove.stage2.abilityTotals).toEqual(baseline.stage2.abilityTotals);
          expect(afterRemove.stage4.derived).toEqual(baseline.stage4.derived);
          expect(Object.fromEntries(afterRemove.stage3.totals)).toEqual(
            Object.fromEntries(baseline.stage3.totals),
          );
          expect(Object.fromEntries(afterRemove.stage3.defenses.energyResistance)).toEqual(
            Object.fromEntries(baseline.stage3.defenses.energyResistance),
          );
          expect(afterRemove.stage3.defenses.dr).toEqual(baseline.stage3.defenses.dr);
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  3. Automatic Bonus Progression (ABP) Property Fuzzing                     */
/* -------------------------------------------------------------------------- */

describe("F16.3 — Automatic Bonus Progression (abp-engine.ts) Property Fuzzing", () => {
  it("enforces Table 5-2 monotonicity across L1..L22, split <= single, and no_magic_items exact +2 shift capped at 22", () => {
    assertFuzz(
      fc.property(
        fc.integer({ min: 1, max: 22 }),
        fc.integer({ min: 1, max: 22 }),
        fc.integer({ min: 1, max: 20 }),
        (a, b, charLevel) => {
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          const rowLo = ABP_TABLE_5_2[lo]!;
          const rowHi = ABP_TABLE_5_2[hi]!;

          // Monotonicity across every Table 5-2 column
          expect(rowHi.resistance).toBeGreaterThanOrEqual(rowLo.resistance);
          expect(rowHi.armorAttunementSingle).toBeGreaterThanOrEqual(rowLo.armorAttunementSingle);
          expect(rowHi.armorAttunementSplit).toBeGreaterThanOrEqual(rowLo.armorAttunementSplit);
          expect(rowHi.weaponAttunementSingle).toBeGreaterThanOrEqual(rowLo.weaponAttunementSingle);
          expect(rowHi.weaponAttunementSplit).toBeGreaterThanOrEqual(rowLo.weaponAttunementSplit);
          expect(rowHi.deflection).toBeGreaterThanOrEqual(rowLo.deflection);
          expect(rowHi.mentalProwessSlots).toBeGreaterThanOrEqual(rowLo.mentalProwessSlots);
          expect(rowHi.mentalProwessCap).toBeGreaterThanOrEqual(rowLo.mentalProwessCap);
          expect(rowHi.physicalProwessSlots).toBeGreaterThanOrEqual(rowLo.physicalProwessSlots);
          expect(rowHi.physicalProwessCap).toBeGreaterThanOrEqual(rowLo.physicalProwessCap);
          expect(rowHi.toughening).toBeGreaterThanOrEqual(rowLo.toughening);
          expect(rowHi.legendaryGiftsTotal).toBeGreaterThanOrEqual(rowLo.legendaryGiftsTotal);

          // Split attunement never exceeds single attunement
          expect(rowLo.weaponAttunementSplit).toBeLessThanOrEqual(rowLo.weaponAttunementSingle);
          expect(rowLo.armorAttunementSplit).toBeLessThanOrEqual(rowLo.armorAttunementSingle);
          expect(rowLo.weaponAttunementSingle).toBeLessThanOrEqual(5);
          expect(rowLo.armorAttunementSingle).toBeLessThanOrEqual(5);

          // no_magic_items exact +2 shift capped at 22 vs standard vs disabled
          const stdCfg = normalizeAbpConfig({ mode: "standard" });
          const noMagicCfg = normalizeAbpConfig({ mode: "no_magic_items" });
          const disCfg = normalizeAbpConfig({ mode: "disabled" });

          const effStd = resolveAbpEffectiveLevel(charLevel, stdCfg);
          const effNoMagic = resolveAbpEffectiveLevel(charLevel, noMagicCfg);
          const effDis = resolveAbpEffectiveLevel(charLevel, disCfg);

          expect(effDis).toBe(0);
          expect(effStd).toBe(charLevel);
          expect(effNoMagic).toBe(Math.min(22, charLevel + 2));

          const profStd = evaluateAbpProfile(charLevel, stdCfg);
          const profNoMagic = evaluateAbpProfile(charLevel, noMagicCfg);
          expect(profNoMagic.resistance).toBeGreaterThanOrEqual(profStd.resistance);
          expect(profNoMagic.deflection).toBeGreaterThanOrEqual(profStd.deflection);
          expect(profNoMagic.toughening).toBeGreaterThanOrEqual(profStd.toughening);
          expect(profNoMagic.tableRow.legendaryGiftsTotal).toBeGreaterThanOrEqual(
            profStd.tableRow.legendaryGiftsTotal,
          );
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("enforces raw_subtract vs separate_budget vs no_weapon_armor_abp attunement invariants across weapon & armor slots", () => {
    assertFuzz(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.constantFrom<Exclude<AbpMode, "disabled">>("standard", "no_magic_items"),
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 5 }),
        fc.boolean(),
        (level, mode, isSplit, fullParity, specialEquiv, itemEnh, isLegendary) => {
          const mkCfg = (taxMode: AbpSpecialAbilityTaxMode) =>
            normalizeAbpConfig({
              mode,
              scope: "pc",
              preset: "custom",
              tweaks: {
                specialAbilityTaxMode: taxMode,
                weaponAttunementScope: fullParity ? "twf_full_parity" : "raw_single_or_split",
                armorShieldAttunementScope: fullParity ? "shield_full_parity" : "raw_single_or_split",
                bigSixItemPolicy: "stacking_only",
              },
            });

          const sel = {
            weaponAttunement: {
              mode: isSplit ? ("split" as const) : ("single" as const),
              primaryItemId: "wpn-1",
              secondaryItemId: "wpn-2",
            },
            armorAttunement: {
              mode: isSplit ? ("split" as const) : ("single" as const),
              primaryItemId: "arm-1",
              secondaryItemId: "arm-2",
            },
            legendaryGifts: isLegendary
              ? [{ giftId: "legendary_weapon" as const }, { giftId: "legendary_armor" as const }]
              : [],
          };

          const pRaw = evaluateAbpProfile(level, mkCfg("raw_subtract"), sel);
          const pSep = evaluateAbpProfile(level, mkCfg("separate_budget"), sel);
          const pNone = evaluateAbpProfile(level, mkCfg("no_weapon_armor_abp"), sel);

          const wItem = {
            itemId: isSplit ? "wpn-2" : "wpn-1",
            name: "Fuzz Longsword",
            itemEnhancement: itemEnh,
            specialAbilityEquiv: specialEquiv,
            equipped: true,
          };
          const aItem = {
            kind: isSplit ? ("shield" as const) : ("armor" as const),
            itemId: isSplit ? "arm-2" : "arm-1",
            name: isSplit ? "Fuzz Shield" : "Fuzz Armor",
            itemEnhancement: itemEnh,
            specialAbilityEquiv: specialEquiv,
            equipped: true,
          };

          const wRaw = resolveWeaponAttunementForItem(pRaw, wItem);
          const wSep = resolveWeaponAttunementForItem(pSep, wItem);
          const wNone = resolveWeaponAttunementForItem(pNone, wItem);

          const aRaw = resolveArmorAttunementForSlot(pRaw, aItem);
          const aSep = resolveArmorAttunementForSlot(pSep, aItem);
          const aNone = resolveArmorAttunementForSlot(pNone, aItem);

          for (const [rRaw, rSep, rNone] of [
            [wRaw, wSep, wNone],
            [aRaw, aSep, aNone],
          ] as const) {
            // no_weapon_armor_abp disables attunement completely and preserves item's native enhancement
            expect(rNone.applies).toBe(false);
            expect(rNone.rawAttunementBonus).toBe(0);
            expect(rNone.abpFlatEnhancement).toBe(0);
            expect(rNone.effectiveEnhancement).toBe(itemEnh);

            // raw_subtract and separate_budget see identical raw attunement budget
            expect(rRaw.rawAttunementBonus).toBe(rSep.rawAttunementBonus);
            expect(rRaw.abpFlatEnhancement).toBeLessThanOrEqual(5);
            expect(rSep.abpFlatEnhancement).toBeLessThanOrEqual(5);

            // separate_budget never taxes flat attunement and always yields >= raw_subtract flat bonus
            expect(rSep.specialAbilitiesSuppressed).toBe(false);
            expect(rSep.abpFlatEnhancement).toBe(Math.min(5, rSep.rawAttunementBonus));
            expect(rSep.abpFlatEnhancement).toBeGreaterThanOrEqual(rRaw.abpFlatEnhancement);

            // raw_subtract exact tax / suppression conservation
            if (rRaw.rawAttunementBonus > 0) {
              if (specialEquiv > rRaw.rawAttunementBonus) {
                expect(rRaw.specialAbilitiesSuppressed).toBe(true);
                expect(rRaw.abpFlatEnhancement).toBe(0);
              } else {
                expect(rRaw.specialAbilitiesSuppressed).toBe(false);
                expect(rRaw.abpFlatEnhancement).toBe(Math.min(5, rRaw.rawAttunementBonus - specialEquiv));
              }
            }
          }
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("enforces stacking_only vs suppress_big_six_bonuses non-stacking invariants (never double-stacking Resistance/Deflection/Natural Armor/Prowess)", () => {
    const pipeline = createActorPreparationPipeline();

    assertFuzz(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.constantFrom<Exclude<AbpMode, "disabled">>("standard", "no_magic_items"),
        fc.constantFrom<AbpBigSixItemPolicy>("stacking_only", "suppress_big_six_bonuses"),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 5 }),
        fc.constantFrom(0, 2, 4, 6),
        (level, mode, bigSixPolicy, cloakRes, ringDefl, amuletNa, beltStr) => {
          const config = normalizeAbpConfig({
            mode,
            scope: "pc",
            preset: "custom",
            tweaks: { bigSixItemPolicy: bigSixPolicy },
          });
          const selections = {
            physicalProwess: ["str" as const],
          };
          const profile = evaluateAbpProfile(level, config, selections);

          const items = [];
          if (cloakRes > 0) {
            items.push({
              id: "cloak",
              name: `Cloak of Resistance +${cloakRes}`,
              type: "equipment",
              rules: [{
                key: "FlatModifier" as const,
                id: "item-cloak",
                selector: "allsaves",
                value: cloakRes,
                bonusType: "resistance" as const,
                sourceTag: "item:cloak",
                label: "Cloak of Resistance",
              }],
            });
          }
          if (ringDefl > 0) {
            items.push({
              id: "ring",
              name: `Ring of Protection +${ringDefl}`,
              type: "equipment",
              rules: [{
                key: "FlatModifier" as const,
                id: "item-ring",
                selector: "ac",
                value: ringDefl,
                bonusType: "deflection" as const,
                sourceTag: "item:ring",
                label: "Ring of Protection",
              }],
            });
          }
          if (amuletNa > 0) {
            items.push({
              id: "amulet",
              name: `Amulet of Natural Armor +${amuletNa}`,
              type: "equipment",
              rules: [{
                key: "FlatModifier" as const,
                id: "item-amulet",
                selector: "ac",
                value: amuletNa,
                bonusType: "naturalArmorEnhancement" as const,
                sourceTag: "item:amulet",
                label: "Amulet of Natural Armor",
              }],
            });
          }
          if (beltStr > 0) {
            items.push({
              id: "belt",
              name: `Belt of Giant Strength +${beltStr}`,
              type: "equipment",
              rules: [{
                key: "FlatModifier" as const,
                id: "item-belt",
                selector: "str",
                value: beltStr,
                bonusType: "enhancement" as const,
                sourceTag: "item:belt",
                label: "Belt of Giant Strength",
              }],
            });
          }

          const prepared = pipeline.prepare({
            actorId: "fuzz-abp-bigsix",
            rulesetVariant: "paizo_1pp",
            rules: [],
            items,
            baseRollContext: EMPTY_ROLL_CONTEXT,
            baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
            level,
            bab: 0,
            baseSaves: { fort: 0, ref: 0, will: 0 },
            abp: { config, selections, actorKind: "pc" },
          });

          const resActual = prepared.stage4.derived.saves.fort;
          const deflActual = prepared.stage4.derived.ac.touch - 10;
          const naActual = prepared.stage4.derived.ac.normal - prepared.stage4.derived.ac.touch;
          const strBonusActual = prepared.stage2.abilityTotals.str - 10;

          if (bigSixPolicy === "suppress_big_six_bonuses") {
            expect(resActual).toBe(profile.resistance);
            expect(deflActual).toBe(profile.deflection);
            expect(naActual).toBe(profile.toughening);
            expect(strBonusActual).toBe(profile.prowessBonuses.str);
          } else {
            // stacking_only: strictly max(ABP, item) — NEVER double-stacked!
            expect(resActual).toBe(Math.max(profile.resistance, cloakRes));
            expect(deflActual).toBe(Math.max(profile.deflection, ringDefl));
            expect(naActual).toBe(Math.max(profile.toughening, amuletNa));
            expect(strBonusActual).toBe(Math.max(profile.prowessBonuses.str, beltStr));
          }
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("enforces companion edl_minus_4 floor at 0 across all 4 companion modes and abpAdjustedWblGp bounds", () => {
    assertFuzz(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 0, max: 20 }),
        fc.constantFrom<Exclude<AbpMode, "disabled">>("standard", "no_magic_items"),
        fc.constantFrom<AbpCompanionAbpMode>(
          "none",
          "edl_minus_4",
          "shared_master_attunement",
          "companion_items_allowed",
        ),
        (masterLevel, companionEdl, mode, companionAbpMode) => {
          const cfg = normalizeAbpConfig({
            mode,
            scope: "pc_and_companions",
            preset: "custom",
            tweaks: { companionAbpMode },
          });

          const comp = resolveCompanionAbp({
            hasCompanion: companionEdl > 0,
            companionEdlOrHd: companionEdl,
            masterLevel,
            abpConfig: cfg,
          });

          expect(comp.original_book_verified).toBe(false);
          expect(comp.companionEffectiveAbpLevel).toBeGreaterThanOrEqual(0);
          expect(comp.companionEffectiveAbpLevel).toBeLessThanOrEqual(22);

          if (companionEdl <= 0 || companionAbpMode === "none" || companionAbpMode === "companion_items_allowed") {
            expect(comp.companionEffectiveAbpLevel).toBe(0);
          } else if (companionAbpMode === "edl_minus_4") {
            const base = Math.max(0, companionEdl - 4);
            if (base === 0) {
              // Strictly floored at 0 (even under no_magic_items!)
              expect(comp.companionEffectiveAbpLevel).toBe(0);
            } else {
              const expected = mode === "no_magic_items" ? Math.min(22, base + 2) : Math.min(20, base);
              expect(comp.companionEffectiveAbpLevel).toBe(expected);
            }
          } else {
            // shared_master_attunement tracks master's effective ABP level
            const expectedMaster = resolveAbpEffectiveLevel(masterLevel, cfg);
            expect(comp.companionEffectiveAbpLevel).toBe(expectedMaster);
          }

          // WBL bounds & ordering: 0 (no_magic_items) <= 50% (standard) <= 75% (no_weapon_armor_abp) <= 100% (disabled)
          const crbWbl = CRB_WBL_GP_BY_LEVEL[masterLevel]!;
          const wblDis = computeAbpWblGp(masterLevel, normalizeAbpConfig({ mode: "disabled" }));
          const wblBig4 = computeAbpWblGp(
            masterLevel,
            normalizeAbpConfig({ mode: "standard", preset: "big_four_only" }),
          );
          const wblStd = computeAbpWblGp(masterLevel, normalizeAbpConfig({ mode: "standard" }));
          const wblNoMagic = computeAbpWblGp(masterLevel, normalizeAbpConfig({ mode: "no_magic_items" }));

          expect(wblDis).toBe(crbWbl);
          expect(wblNoMagic).toBe(0);
          expect(wblStd).toBe(Math.round(crbWbl * 0.5));
          expect(wblBig4).toBe(Math.round(crbWbl * 0.75));
          expect(wblNoMagic).toBeLessThanOrEqual(wblStd);
          expect(wblStd).toBeLessThanOrEqual(wblBig4);
          expect(wblBig4).toBeLessThanOrEqual(wblDis);

          if (masterLevel < 20) {
            const nextStd = computeAbpWblGp(masterLevel + 1, normalizeAbpConfig({ mode: "standard" }));
            expect(nextStd).toBeGreaterThanOrEqual(wblStd);
          }
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });
});
