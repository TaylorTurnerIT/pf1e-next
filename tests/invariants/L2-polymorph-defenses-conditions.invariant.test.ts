import { describe, expect, it } from "vitest";
import { installFoundryModuleShims } from "./_foundry-stub";
import {
  evaluatePolymorphState,
  filterBonusEntriesForPolymorph,
  resolveSizeIncreaseSteps,
} from "../../module/engine/polymorph-engine";
import { extractPipelineItemMetadata } from "../../module/rules/pipeline-item-metadata";
import { evaluateDamageDice } from "../../module/rules/elements/damage-dice";
import { evaluatePolymorphForms } from "../../module/rules/elements/polymorph-form";
import { createRollContext } from "../../module/engine/predicate-evaluator";
import { resolveDamage } from "../../module/engine/resistance-dr";
import {
  escalateCondition,
  compileActiveConditionRules,
  evaluateActionConditionRestrictions,
  evaluateNonlethalThresholds,
  mergeBleedAmounts,
} from "../../module/combat-next/conditions-next";
import {
  resolveActionEnergyPolarity,
  resolveSpellCast,
} from "../../module/combat-next/spell-resolver";
import {
  TokenSpatialRegistry,
  createAntimagicField,
  createAntipaladinAuraOfCowardice,
  createPaladinAuraOfCourage,
  evaluateSpatialAuras,
  isAuthoritativeSpatialWriterReady,
} from "../../module/combat-next/aura-manager";
import { resolveContextualSaveDeltaForActor } from "../../module/combat-next/target-defense-adapter";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import {
  migrateLegacyAuraManagedEffects,
  syncCanvasAuras,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";

/**
 * Domain L2 — Polymorph Wild Armor, Size Stacking, Single-Pass Defenses, Undead/Dhampir Polarity & Conditions.
 * Grounded in formal/PF1e/FeatSchedule.lean, InheritedRules.lean, CombatRules.lean, CegarHardening.lean,
 * AbilityTypes.lean and Master Spec v2.5 (§2 L2.1–L2.6).
 */
describe("L2 — Polymorph, Defenses & Conditions Invariants", () => {
  const beastShapeForm = {
    key: "PolymorphForm" as const,
    id: "form:beast-shape-2",
    label: "Beast Shape II (Dire Tiger)",
    formName: "Dire Tiger",
    sourceTag: "spell:beast-shape-2",
    subschoolTag: "beast-shape" as const,
    targetSize: "lg" as const,
    abilityBonuses: {
      str: { value: 4, bonusType: "size" as const },
      dex: { value: -2, bonusType: "size" as const },
    },
    meldGearPolicy: "meld-all-non-constant" as const,
    respectsWildArmorEnchant: true,
    suppressSizeSpells: true,
  };

  describe("L2.1 — Wild Armor ACP/ASF/Speed & Per-Item Provenance (FeatSchedule.lean:215)", () => {
    it("[L2.1-A] Wild armor retains ACP, ASF, and speed penalty while melded during Wild Shape", () => {
      const poly = evaluatePolymorphState({
        baseSize: "med",
        forms: [beastShapeForm],
        gear: [
          {
            id: "item:wild-plate",
            name: "+1 Wild Full Plate",
            slot: "armor",
            activationMode: "constant",
            hasWildEnchant: true,
            armorBonus: 9,
            enhancementBonus: 1,
            armorCheckPenalty: -6,
            arcaneSpellFailure: 35,
            speedPenalty: 10,
          },
        ],
      });
      const wildStatus = poly.gearStatuses.find((g) => g.itemId === "item:wild-plate")!;
      expect(wildStatus.armorAcRetained).toBe(true);
      expect(wildStatus.armorCheckPenaltyApplies).toBe(true);
      expect(wildStatus.arcaneSpellFailureApplies).toBe(true);
      expect(wildStatus.speedPenaltyApplies).toBe(true);
      expect(wildStatus.effectiveArmorCheckPenalty).toBe(-6);
      expect(wildStatus.effectiveArcaneSpellFailure).toBe(35);
      expect(wildStatus.effectiveSpeedPenalty).toBe(10);
    });

    it("[L2.1-B] owning one Wild armor must NOT exempt a separate non-Wild shield from melding suppression", () => {
      const poly = evaluatePolymorphState({
        baseSize: "med",
        forms: [beastShapeForm],
        gear: [
          {
            id: "item:wild-plate",
            name: "+1 Wild Full Plate",
            slot: "armor",
            activationMode: "constant",
            hasWildEnchant: true,
            armorBonus: 9,
          },
          {
            id: "item:heavy-shield",
            name: "Heavy Wooden Shield",
            slot: "shield",
            activationMode: "held",
            hasWildEnchant: false,
            armorBonus: 2,
          },
        ],
      });
      const filtered = filterBonusEntriesForPolymorph(
        [
          {
            id: "mod:wild-plate-ac",
            target: "ac",
            bonusType: "armor",
            value: 9,
            sourceTag: "item:wild-plate",
          },
          {
            id: "mod:heavy-shield-ac",
            target: "ac",
            bonusType: "shield",
            value: 2,
            sourceTag: "item:heavy-shield",
          },
        ],
        poly,
      );
      const activeIds = filtered.activeEntries.map((e) => e.id);
      expect(activeIds).toEqual(["mod:wild-plate-ac"]);
    });
  });

  describe("L2.2 — Unified Item Metadata Helper, Polymorph/Size Suppression & Ambiguity", () => {
    it("extractPipelineItemMetadata detects Wild armor, size spells, constant worn magic, Armor Training + encumbrance Max Dex, and deduplicates rules by id", () => {
      const actor = {
        system: { attributes: { encumbrance: { level: 1 } } }, // Medium encumbrance: cap +3
        items: [
          { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 7 } },
          { id: "ft-at", name: "Armor Training 2", type: "feat", isActive: true, system: {} },
        ],
      };
      const wildPlate = extractPipelineItemMetadata(
        {
          id: "eq-1",
          name: "+1 Wild Full Plate",
          type: "equipment",
          isPhysical: true,
          system: {
            subType: "armor",
            equipped: true,
            armor: { value: 9, enh: 1, dex: 1 }, // +2 Armor Training => 3, Medium enc cap => min(3, 3) = 3
            rules: [
              { key: "FlatModifier", id: "r-dup", selector: "ac", value: 1, bonusType: "untyped" },
              { key: "FlatModifier", id: "r-sys", selector: "fort", value: 1, bonusType: "untyped" },
            ],
          },
          flags: {
            "pf1-next": {
              rules: [
                { key: "FlatModifier", id: "r-dup", selector: "ac", value: 2, bonusType: "untyped" },
              ],
            },
          },
        },
        actor,
      );
      expect(wildPlate.hasWildEnchant).toBe(true);
      expect(wildPlate.equippedArmor?.maxDex).toBe(3);
      expect(wildPlate.rules).toHaveLength(2);
      expect((wildPlate.rules[0] as { value?: number }).value).toBe(2); // flags["pf1-next"] wins over system.rules

      const enlarge = extractPipelineItemMetadata({
        id: "buff-ep",
        name: "Enlarge Person",
        type: "buff",
        system: { active: true },
      });
      expect(enlarge.isSizeSpell).toBe(true);

      const cloak = extractPipelineItemMetadata({
        id: "eq-clk",
        name: "Cloak of Resistance +2",
        type: "equipment",
        system: { subType: "wondrous", slot: "shoulders", equipped: true },
      });
      expect(cloak.isConstantMagicBonus).toBe(true);
    });

    it("evaluateDamageDice suppresses actual size steps under polymorphActive while keeping effective steps and reports same-tier override ambiguity", () => {
      const dd = evaluateDamageDice(
        [
          {
            key: "DamageDice",
            selector: "weapon-damage",
            category: "weapon-base",
            damageType: "slashing",
            sizeStepDelta: { steps: 1, kind: "actual" },
          },
          {
            key: "DamageDice",
            selector: "weapon-damage",
            category: "weapon-base",
            damageType: "slashing",
            sizeStepDelta: { steps: 2, kind: "effective" },
          },
          {
            key: "DamageDice",
            selector: "weapon-damage",
            category: "weapon-base",
            damageType: "slashing",
            overrideBaseDie: "1d10",
            specificityTier: 3,
          },
          {
            key: "DamageDice",
            selector: "weapon-damage",
            category: "weapon-base",
            damageType: "slashing",
            overrideBaseDie: "2d6",
            specificityTier: 3,
          },
        ],
        createRollContext(),
        {},
        { polymorphActive: true },
      );
      expect(dd.actualSizeSteps).toBe(0);
      expect(dd.effectiveSizeSteps).toBe(2);
      expect(dd.totalSizeSteps).toBe(2);
      expect(dd.outcome).toBe("ambiguous-gm-ruling");

      const pfRes = evaluatePolymorphForms(
        [
          { ...beastShapeForm, id: "p1", formName: "Tiger", specificityTier: 4 },
          { ...beastShapeForm, id: "p2", formName: "Bear", specificityTier: 4 },
        ],
        [],
        createRollContext(),
      );
      expect(pfRes.outcome).toBe("ambiguous-gm-ruling");
      expect(pfRes.ambiguities).toHaveLength(1);
    });
  });

  describe("L2.2 — Polymorph Actual vs Effective Size Stacking (CombatRules.lean:119-142)", () => {
    it("Polymorph suppresses Enlarge Person (actual size) while preserving Strong Jaw (+2 effective steps)", () => {
      const res = resolveSizeIncreaseSteps({
        polymorphActive: true,
        polymorphSteps: 1,
        actualSizeSpells: [1],
        effectiveSizeEffects: [2],
      });
      expect(res.actualSteps).toBe(1);
      expect(res.effectiveSteps).toBe(2);
      expect(res.totalSteps).toBe(3);
    });
  });

  describe("L2.3 — Compound DR AND/OR, Hardness < 20 & Finite Energy Pools (CegarHardening.lean:449-483)", () => {
    it("enforces compound DR AND vs OR bypass semantics and Adamantine Hardness < 20 boundary", () => {
      const andBlocked = resolveDamage(
        {
          parts: [{ amount: 15, damageType: "slashing" }],
          traits: ["coldIron"],
        },
        { dr: [{ value: 10, bypassTraits: ["coldIron", "good"], bypassLogic: "and" }] },
      );
      expect(andBlocked.finalHpDamage).toBe(5);

      const andBypassed = resolveDamage(
        {
          parts: [{ amount: 15, damageType: "slashing" }],
          traits: ["coldIron", "good"],
        },
        { dr: [{ value: 10, bypassTraits: ["coldIron", "good"], bypassLogic: "and" }] },
      );
      expect(andBypassed.finalHpDamage).toBe(15);

      const hard15 = resolveDamage(
        {
          parts: [{ amount: 25, damageType: "slashing" }],
          traits: ["adamantine"],
          isActualAdamantine: true,
        },
        { hardness: 15, isObject: true },
      );
      expect(hard15.finalHpDamage).toBe(25);

      const hard20 = resolveDamage(
        {
          parts: [{ amount: 25, damageType: "slashing" }],
          traits: ["adamantine"],
          isActualAdamantine: true,
        },
        { hardness: 20, isObject: true },
      );
      expect(hard20.finalHpDamage).toBe(5);
    });

    it("depletes finite Protection from Energy pool BEFORE constant Energy Resistance", () => {
      const res = resolveDamage(
        {
          parts: [{ amount: 20, damageType: "fire" }],
          isSpellOrSupernatural: true,
        },
        {
          energyResistance: [
            { energyType: "fire", value: 12, poolRemaining: 12, sourceLabel: "Protection from Energy" },
            { energyType: "fire", value: 10, sourceLabel: "Resist Energy" },
          ],
        },
      );
      expect(res.finalHpDamage).toBe(0);
    });

    it("[L2.3-SINGLE-PASS] ApplyDamage enforces Adamantine < 20, preserves manual bonus, avoids double-DR reduction, and hoists regen normalization", async () => {
      const restore = installFoundryModuleShims();
      const updates: Record<string, unknown>[] = [];
      try {
        // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
        const { ApplyDamage } = await import("../../module/applications/apply-damage.mjs");
        // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
        const { ActorPF } = await import("../../module/documents/actor.mjs");

        // Adamantine threshold strictly < 20
        const dialogShim = {
          constructor: { ADAMANTINE_THRESHOLD: 20 },
          adamantine: true,
          value: 20,
          bonus: 5,
          bonusType: "slashing",
          isHealing: false,
          isMagic: false,
          materials: new Set(["coldIron"]),
          reduction: 0,
          damageOptions: {},
          extraOptions: {},
          instances: [{ value: 20, types: ["slashing"] }],
          targets: new Map<string, Record<string, unknown>>(),
        };
        expect(ApplyDamage.prototype._needsHardnessAdjust.call(dialogShim, {}, 19)).toBe(true);
        expect(ApplyDamage.prototype._needsHardnessAdjust.call(dialogShim, {}, 20)).toBe(false);
        expect(ApplyDamage.prototype._applyHardnessAdjust.call(dialogShim, {}, 19)).toBe(0);
        expect(ApplyDamage.prototype._applyHardnessAdjust.call(dialogShim, {}, 20)).toBe(20);

        // Single canonical defense pass with AND DR + manual bonus + manual reduction delta (zero double reduction)
        (globalThis as Record<string, unknown>).pf1 = {
          utils: {
            deepClone: <T>(x: T): T => JSON.parse(JSON.stringify(x)),
            internal: { callOldHook: () => {} },
          },
          registry: {
            damageTypes: { get: (t: string) => ({ id: t, isPhysical: t === "slashing", isEnergy: t === "fire" }) },
          },
        };

        const targetActor: Record<string, unknown> = {
          name: "Pit Fiend",
          uuid: "Actor.pf1",
          isOwner: true,
          system: {
            attributes: { hp: { value: 100, max: 100, temp: 0, nonlethal: 0 } },
            traits: {
              dr: [{ amount: 10, types: ["coldIron", "good"], operator: false }], // PF1 schema: operator=false => AND compound DR 10/cold iron AND good
              regen: "",
            },
          },
          flags: {
            "pf1-next": {
              regeneration: {
                suppressedByDamageTypes: ["Alchemical Silver", "cold_iron"],
              },
            },
          },
          update: async (patch: Record<string, unknown>) => {
            updates.push(patch);
            return targetActor;
          },
        };
        targetActor.resolveDamageDefenses = ActorPF.prototype.resolveDamageDefenses.bind(targetActor);
        targetActor.applyDamage = ActorPF.prototype.applyDamage.bind(targetActor);

        const targetEntry: Record<string, unknown> = {
          uuid: "Actor.pf1",
          actor: targetActor,
          ratio: 1,
          reduction: { manual: 2, total: 0 },
          amplification: { total: 0 },
        };
        dialogShim.targets.set("Actor.pf1", targetEntry);

        ApplyDamage.prototype._refreshTarget.call(dialogShim, "Actor.pf1");
        // Raw 20 + bonus 5 = 25 slashing (coldIron only -> blocked by DR 10/coldIron AND good -> 15) - manual 2 = 13
        expect(targetEntry.total).toBe(13);

        const opts = ApplyDamage.prototype._getTargetDamageOptions.call(dialogShim, targetEntry);
        expect(opts.reduction).toBe(2); // ONLY manual delta, NOT 12!

        await (targetActor.applyDamage as (v: number, o: Record<string, unknown>) => Promise<unknown>)(25, opts);
        expect(updates).toHaveLength(1);
        // 100 - 13 = 87 HP (proves bonus preserved, AND DR enforced ONCE, zero double reduction!)
        expect(updates[0]!["system.attributes.hp.value"]).toBe(87);
        // Hoisted normalizeBypassToken normalized "cold_iron" -> "cold-iron" and matched incoming coldIron damage!
        expect((updates[0]!["flags.pf1-next.regenSuppressed"] as { suppressedBy?: string })?.suppressedBy).toBe("cold-iron");
      } finally {
        restore();
      }
    });
  });

  describe("L2.5 — Conditions: Nauseated, Staggered, Fear Escalation & Demoralize Non-Escalation", () => {
    it("emits move-only tag for Nauseated and cannot-full-round tag for Staggered", () => {
      const nauseated = compileActiveConditionRules(["nauseated"]);
      expect(nauseated.rollOptions.has("self:action:move-only")).toBe(true);

      const staggered = compileActiveConditionRules(["staggered"]);
      expect(staggered.rollOptions.has("self:cannot-full-round")).toBe(true);
    });

    it("escalates ordinary shaken + shaken -> frightened, while Demoralize (allowFearEscalation: false) keeps shaken", () => {
      const ordinary = escalateCondition(["shaken"], "shaken", { allowFearEscalation: true });
      expect(ordinary.applied).toBe("frightened");

      const demoralize = escalateCondition(["shaken"], "shaken", { allowFearEscalation: false });
      expect(demoralize.conditions).toEqual(["shaken"]);
    });

    it("[L2.5-ACTIONS] Nauseated permits move-only; Staggered blocks full-round while permitting standard & restricted Charge", () => {
      expect(evaluateActionConditionRestrictions(["nauseated"], "move").allowed).toBe(true);
      expect(evaluateActionConditionRestrictions(["nauseated"], "standard").allowed).toBe(false);
      expect(evaluateActionConditionRestrictions(["nauseated"], "spell-standard").allowed).toBe(false);
      expect(evaluateActionConditionRestrictions(["nauseated"], "swift").allowed).toBe(false);

      expect(evaluateActionConditionRestrictions(["staggered"], "standard").allowed).toBe(true);
      expect(evaluateActionConditionRestrictions(["staggered"], "spell-standard").allowed).toBe(true);
      expect(evaluateActionConditionRestrictions(["staggered"], "full").allowed).toBe(false);
      expect(evaluateActionConditionRestrictions(["staggered"], "spell-full").allowed).toBe(false);
      const staggeredCharge = evaluateActionConditionRestrictions(["staggered"], "charge");
      expect(staggeredCharge.allowed).toBe(true);
      expect(staggeredCharge.restrictedChargeHalfMove).toBe(true);
    });

    it("[L2.5-NONLETHAL-BLEED] enforces nonlethal == HP staggered, > HP unconscious, bleed max-not-sum, and magical healing stops bleed", async () => {
      expect(evaluateNonlethalThresholds(10, 9).conditionToApply).toBeNull();
      expect(evaluateNonlethalThresholds(10, 10).conditionToApply).toBe("staggered");
      expect(evaluateNonlethalThresholds(10, 11).conditionToApply).toBe("unconscious");
      expect(mergeBleedAmounts(3, 5)).toBe(5);
      expect(mergeBleedAmounts(5, 2)).toBe(5);

      const restore = installFoundryModuleShims();
      const g = globalThis as Record<string, unknown>;
      const prevPf1 = g.pf1;
      const prevHooks = g.Hooks;
      try {
        g.pf1 = {
          utils: { internal: { callOldHook: () => {} } },
          documents: {
            ActiveEffectPF: {
              fromStatusEffect: async (id: string) => ({
                id: `ae-${id}`,
                toObject: () => ({ id: `ae-${id}`, statuses: [id], flags: {} }),
                updateSource: () => {},
              }),
            },
          },
          registry: {
            conditions: {
              get: (id: string) => ({ id, name: id, track: id === "shaken" ? "fear" : null }),
              trackedConditions: () => [["shaken", "frightened", "panicked"]],
            },
          },
        };
        g.Hooks = { callAll: () => {} };
        g.ActiveEffect = {
          implementation: {
            fromStatusEffect: async (id: string) => ({
              id: `ae-${id}`,
              toObject: () => ({ id: `ae-${id}`, statuses: [id], flags: {} }),
              updateSource: () => {},
            }),
          },
        };
        // @ts-expect-error Foundry ESM module lacks ambient types in tsconfig.next.json
        const { ActorPF } = await import("../../module/documents/actor.mjs");
        const updates: Record<string, unknown>[] = [];
        const condCalls: Record<string, unknown>[] = [];
        const bleedingActor: Record<string, unknown> = {
          id: "act-bleed",
          name: "Valeros",
          isOwner: true,
          statuses: new Set(["bleed"]),
          flags: { "pf1-next": { bleedAmount: 4 } },
          system: { attributes: { hp: { value: 15, max: 30, temp: 0, nonlethal: 0 } } },
          update: async (patch: Record<string, unknown>) => {
            updates.push(patch);
            return bleedingActor;
          },
          setConditions: async (conds: Record<string, unknown>) => {
            condCalls.push(conds);
            return conds;
          },
        };
        const healOpts: Record<string, unknown> = {};
        await ActorPF.prototype.applyDamage.call(bleedingActor, -5, healOpts);
        expect(healOpts.bleedStopped).toBe(true);
        expect(updates[0]!["flags.pf1-next.-=bleedAmount"]).toBeNull();
        expect(condCalls).toContainEqual({ bleed: false });

        // Nonlethal == HP triggers staggered cleanly
        const nldConds: Record<string, unknown>[] = [];
        const nldActor: Record<string, unknown> = {
          id: "act-nld",
          name: "Bandit",
          isOwner: true,
          statuses: new Set(),
          flags: {},
          system: { attributes: { hp: { value: 10, max: 20, temp: 0, nonlethal: 0 } } },
          update: async () => nldActor,
          setConditions: async (conds: Record<string, unknown>) => {
            nldConds.push(conds);
            return conds;
          },
        };
        await ActorPF.prototype.applyDamage.call(nldActor, 10, { asNonlethal: true });
        expect(nldConds).toContainEqual({ staggered: true });
      } finally {
        g.pf1 = prevPf1;
        g.Hooks = prevHooks;
        restore();
      }
    });
  });

  describe("L2.4 — Opt-In Action-Layer Energy Polarity (CegarHardening.lean:588, [PF1-RAW])", () => {
    it("resolves Dhampir negative energy affinity, Construct immunity, Harm 1-HP floor, and mixed living/undead AoE channel once", () => {
      // Dhampir healed by negative energy, harmed by positive energy
      const dhampirNeg = resolveActionEnergyPolarity({
        energyPolarity: "harm-living-heal-undead",
        amount: 6,
        target: { isUndead: false, negativeEnergyAffinity: true, currentHp: 12, maxHp: 20 },
      });
      expect(dhampirNeg.effect).toBe("heal");
      expect(dhampirNeg.hpHealAmount).toBe(6);
      expect(dhampirNeg.resultingHp).toBe(18);

      const dhampirPos = resolveActionEnergyPolarity({
        energyPolarity: "heal-living-harm-undead",
        amount: 6,
        target: { isUndead: false, negativeEnergyAffinity: true, currentHp: 12, maxHp: 20 },
      });
      expect(dhampirPos.effect).toBe("damage");
      expect(dhampirPos.finalHpDamage).toBe(6);

      // Construct immune to positive/negative energy healing and damage
      const golem = resolveActionEnergyPolarity({
        energyPolarity: "heal-living-harm-undead",
        amount: 20,
        target: { isConstruct: true, currentHp: 40, maxHp: 60 },
      });
      expect(golem.effect).toBe("immune-construct");
      expect(golem.finalHpDamage).toBe(0);
      expect(golem.hpHealAmount).toBe(0);

      // Harm minHpFloor: 1 never drops a living target below 1 HP
      const harmRes = resolveActionEnergyPolarity({
        energyPolarity: "harm-living-heal-undead",
        amount: 110,
        minHpFloor: 1,
        target: { isUndead: false, currentHp: 50, maxHp: 50 },
      });
      expect(harmRes.effect).toBe("damage");
      expect(harmRes.finalHpDamage).toBe(49);
      expect(harmRes.resultingHp).toBe(1);
      expect(harmRes.floorApplied).toBe(true);

      // Mixed living / undead / dhampir AoE Channel Positive Energy resolves per target in one cast
      const channel = resolveSpellCast({
        spellName: "Channel Positive Energy",
        spellLevel: 0,
        caster: { name: "Kyra", casterLevel: 5 },
        sr: false,
        energyPolarity: "heal-living-harm-undead",
        damageParts: [{ amount: 12, damageType: "positive" }],
        targets: [
          { id: "pc-liv", name: "Valeros", disposition: "friendly", saves: { fort: 5, ref: 3, will: 2 }, isUndead: false, currentHp: 25, maxHp: 30 },
          { id: "npc-und", name: "Skeleton", disposition: "hostile", saves: { fort: 0, ref: 1, will: 2 }, isUndead: true, currentHp: 20, maxHp: 20 },
          { id: "pc-dhamp", name: "Dhampir", disposition: "friendly", saves: { fort: 3, ref: 4, will: 3 }, negativeEnergyAffinity: true, currentHp: 20, maxHp: 20 },
        ],
      });
      expect(channel.outcomes[0]!.polarityOutcome).toBe("heal");
      expect(channel.outcomes[0]!.hpHealAmount).toBe(5); // clamped at maxHp 30!
      expect(channel.outcomes[0]!.finalHpDamage).toBe(0);
      expect(channel.outcomes[1]!.polarityOutcome).toBe("damage");
      expect(channel.outcomes[1]!.finalHpDamage).toBe(12);
      expect(channel.outcomes[2]!.polarityOutcome).toBe("damage");
      expect(channel.outcomes[2]!.finalHpDamage).toBe(12);
    });
  });

  describe("L2.6 — Strict Token-Scoped AMF & Spatial Auras (AbilityTypes.lean:193)", () => {
    it("[L2.6-W1] two linked tokens of one actor — one inside AMF, one outside AMF — resolve bonuses independently", () => {
      const pipeline = createActorPreparationPipeline();
      const baseInput = {
        actorId: "actor-linked-1",
        rulesetVariant: "paizo_1pp" as const,
        rules: [],
        baseRollContext: { options: new Set<string>(), values: new Map<string, number>() },
        baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        equippedArmors: [
          { id: "arm-1", name: "+3 Full Plate", kind: "armor" as const, baseAC: 9, enhAC: 3, maxDex: 1, equipped: true },
        ],
        items: [
          {
            id: "buff-shield",
            name: "Shield of Faith",
            type: "buff",
            enabled: true,
            rules: [
              { key: "FlatModifier" as const, id: "r-sof", selector: "ac", value: 3, bonusType: "deflection" as const },
            ],
          },
          {
            id: "feat-dodge",
            name: "Dodge",
            type: "feat",
            enabled: true,
            rules: [
              { key: "FlatModifier" as const, id: "r-dodge", selector: "ac", value: 1, bonusType: "dodge" as const },
            ],
          },
        ],
      };

      const outsideAmf = pipeline.prepare({ ...baseInput, inAntimagicField: false });
      const insideAmf = pipeline.prepare({ ...baseInput, inAntimagicField: true });

      // Outside AMF: 10 + 9 (armor) + 3 (enh) + 1 (dex cap) + 3 (deflection) + 1 (dodge) = 27
      expect(outsideAmf.stage4.derived.ac.normal).toBe(27);
      // Inside AMF: spell deflection (+3) & armor enh (+3) suppressed; mundane armor (+9), dex (+1), & Dodge feat (+1) survive -> 21!
      expect(insideAmf.stage4.derived.ac.normal).toBe(21);
      expect(insideAmf.stage1.inAntimagicField).toBe(true);
      expect(insideAmf.stage1.suppressedAntimagicCount).toBe(1);
    });

    it("[L2.6-W2] linked tokens with identical AMF (false) but different spatial auras refuse fallback without explicit token selection, and Wave 2 gates player spatial actions", () => {
      expect(isAuthoritativeSpatialWriterReady()).toBe(false);
      const registry = new TokenSpatialRegistry();
      const evalRes = evaluateSpatialAuras(
        [
          { id: "tok-pal", name: "Seelah", x: 0, y: 0, disposition: "friendly" },
          { id: "tok-a", name: "Valeros Near", x: 1, y: 0, disposition: "friendly" },
          { id: "tok-b", name: "Valeros Far", x: 10, y: 0, disposition: "friendly" },
        ],
        [createPaladinAuraOfCourage("tok-pal")],
      );
      registry.setSceneStates("scene-1", [
        { sceneId: "scene-1", tokenId: "tok-a", actorKey: "Actor.valeros", hidden: false, state: evalRes.byTokenId["tok-a"]!, publicProjection: null },
        { sceneId: "scene-1", tokenId: "tok-b", actorKey: "Actor.valeros", hidden: false, state: evalRes.byTokenId["tok-b"]!, publicProjection: null },
      ]);

      // Both tokens have AMF=false, yet tok-a has Aura of Courage while tok-b does not -> MUST refuse fallback!
      const ambiguous = resolveContextualSaveDeltaForActor(
        { uuid: "Actor.valeros", id: "valeros" },
        "will",
        { descriptors: ["fear"] },
        { spatialRegistry: registry },
      );
      expect(ambiguous.ok).toBe(false);
      if (!ambiguous.ok) expect(ambiguous.reason).toBe("ambiguous-linked-tokens");

      // Explicit token selection succeeds per token independently!
      const nearRes = resolveContextualSaveDeltaForActor(
        { uuid: "Actor.valeros", id: "valeros" },
        "will",
        { descriptors: ["fear"] },
        { spatialRegistry: registry, tokenRef: { sceneId: "scene-1", tokenId: "tok-a" } },
      );
      const farRes = resolveContextualSaveDeltaForActor(
        { uuid: "Actor.valeros", id: "valeros" },
        "will",
        { descriptors: ["fear"] },
        { spatialRegistry: registry, tokenRef: { sceneId: "scene-1", tokenId: "tok-b" } },
      );
      expect(nearRes).toEqual({ ok: true, delta: 4 });
      expect(farRes).toEqual({ ok: true, delta: 0 });

      // Wave 2 rollout gate: authoritative player spatial actions refuse until Wave 3A GM writer is ready!
      const playerBlocked = resolveContextualSaveDeltaForActor(
        { uuid: "Actor.valeros", id: "valeros" },
        "will",
        { descriptors: ["fear"] },
        { spatialRegistry: registry, tokenRef: { sceneId: "scene-1", tokenId: "tok-a" }, isPlayerAction: true },
      );
      expect(playerBlocked.ok).toBe(false);
      if (!playerBlocked.ok) expect(playerBlocked.reason).toBe("authoritative-writer-unavailable");
    });

    it("[L2.6-W3] condition immunity and immunity stripping evaluate per token on two linked tokens independently", async () => {
      const restore = installFoundryModuleShims();
      const g = globalThis as Record<string, unknown>;
      const prevPf1 = g.pf1;
      const prevHooks = g.Hooks;
      try {
        g.pf1 = {
          utils: { internal: { callOldHook: () => {} } },
          documents: {
            ActiveEffectPF: {
              fromStatusEffect: async (id: string) => ({
                id: `ae-${id}`,
                toObject: () => ({ id: `ae-${id}`, statuses: [id], flags: {} }),
                updateSource: () => {},
              }),
            },
          },
          registry: {
            conditions: {
              get: (id: string) => ({ id, name: id, track: id === "shaken" ? "fear" : null }),
              trackedConditions: () => [["shaken", "frightened", "panicked"]],
            },
          },
        };
        g.Hooks = { callAll: () => {} };
        g.ActiveEffect = {
          implementation: {
            fromStatusEffect: async (id: string) => ({
              id: `ae-${id}`,
              toObject: () => ({ id: `ae-${id}`, statuses: [id], flags: {} }),
              updateSource: () => {},
            }),
          },
        };
        // @ts-expect-error Foundry ESM module lacks ambient types in tsconfig.next.json
        const { ActorPF } = await import("../../module/documents/actor.mjs");
        const registry = new TokenSpatialRegistry();
        const evalRes = evaluateSpatialAuras(
          [
            { id: "tok-antipal", name: "Antipaladin", x: 0, y: 0, disposition: "hostile" },
            { id: "tok-pal-near", name: "Seelah Near", x: 1, y: 0, disposition: "friendly", baseImmunities: ["fear"] },
            { id: "tok-pal-far", name: "Seelah Far", x: 10, y: 0, disposition: "friendly", baseImmunities: ["fear"] },
          ],
          [createAntipaladinAuraOfCowardice("tok-antipal"), createAntimagicField("tok-amf-none")],
        );
        registry.setSceneStates("scene-imm", [
          { sceneId: "scene-imm", tokenId: "tok-pal-near", actorKey: "Actor.seelah", hidden: false, state: evalRes.byTokenId["tok-pal-near"]!, publicProjection: null },
          { sceneId: "scene-imm", tokenId: "tok-pal-far", actorKey: "Actor.seelah", hidden: false, state: evalRes.byTokenId["tok-pal-far"]!, publicProjection: null },
        ]);

        const created: unknown[] = [];
        const seelah: Record<string, unknown> = {
          id: "seelah",
          uuid: "Actor.seelah",
          name: "Seelah",
          statuses: new Set(),
          effects: [],
          flags: {},
          getConditionImmunities: () => new Set(["fear"]),
          getNonAuraManagedStatuses: ActorPF.prototype.getNonAuraManagedStatuses,
          _conditionToggleNotify: () => {},
          createEmbeddedDocuments: async (_type: string, docs: unknown[]) => {
            created.push(...docs);
            return docs;
          },
          deleteEmbeddedDocuments: async () => [],
        };

        // Without token selection -> ambiguous refusal!
        const ambigCtx: { pf1: Record<string, unknown> } = { pf1: { spatialRegistry: registry } };
        const ambigRes = await ActorPF.prototype.setConditions.call(seelah, { shaken: true }, ambigCtx);
        expect(ambigRes).toEqual({});
        expect(ambigCtx.pf1.spatialRefusalReason).toBe("ambiguous-linked-tokens");

        // Token FAR from Antipaladin stays immune to fear!
        const farRes = await ActorPF.prototype.setConditions.call(seelah, { shaken: true }, {
          pf1: { spatialRegistry: registry, spatialTokenRef: { sceneId: "scene-imm", tokenId: "tok-pal-far" } },
        });
        expect(farRes).toEqual({});
        expect(created).toHaveLength(0);

        // Token NEAR Antipaladin has fear immunity stripped -> shaken applies!
        const nearRes = await ActorPF.prototype.setConditions.call(seelah, { shaken: true }, {
          pf1: { spatialRegistry: registry, spatialTokenRef: { sceneId: "scene-imm", tokenId: "tok-pal-near" } },
        });
        expect(nearRes).toMatchObject({ shaken: true });
        expect(created).toHaveLength(1);
      } finally {
        g.pf1 = prevPf1;
        g.Hooks = prevHooks;
        restore();
      }
    });

    it("[L2.6-W4] legacy auraManaged effects are excluded from actor-wide prep and cleaned idempotently while ordinary effects remain intact", async () => {
      const restore = installFoundryModuleShims();
      const g = globalThis as Record<string, unknown>;
      const prevPf1 = g.pf1;
      const prevHooks = g.Hooks;
      try {
        g.pf1 = {
          utils: { internal: { callOldHook: () => {} } },
          documents: {
            ActiveEffectPF: {
              fromStatusEffect: async (id: string) => ({
                id: `ae-${id}`,
                toObject: () => ({ id: `ae-${id}`, statuses: [id], flags: {} }),
                updateSource: () => {},
              }),
            },
          },
          registry: {
            conditions: {
              get: (id: string) => ({ id, name: id, track: id === "shaken" ? "fear" : null }),
              trackedConditions: () => [["shaken", "frightened", "panicked"]],
            },
          },
        };
        g.Hooks = { callAll: () => {} };
        g.ActiveEffect = {
          implementation: {
            fromStatusEffect: async (id: string) => ({
              id: `ae-${id}`,
              toObject: () => ({ id: `ae-${id}`, statuses: [id], flags: {} }),
              updateSource: () => {},
            }),
          },
        };
        // @ts-expect-error Foundry ESM module lacks ambient types in tsconfig.next.json
        const { ActorPF } = await import("../../module/documents/actor.mjs");
        const linkedActor: Record<string, any> = {
          id: "act-legacy",
          uuid: "Actor.legacy",
          name: "Valeros",
          statuses: new Set(["shaken", "blind"]),
          items: [],
          effects: [
            { id: "ae-legacy-aura", statuses: new Set(["shaken"]), flags: { "pf1-next": { auraManaged: true } } },
            { id: "ae-ordinary-blind", statuses: new Set(["blind"]), flags: {} },
          ],
          flags: {
            "pf1-next": {
              auraRules: [{ key: "FlatModifier", selector: "ac", value: 99, bonusType: "untyped" }],
              auraState: { activeAuraIds: ["legacy"], grantedImmunities: ["fear"] },
            },
          },
          update: async function (patch: Record<string, unknown>) {
            if ("flags.pf1-next.-=auraRules" in patch) delete this.flags["pf1-next"].auraRules;
            if ("flags.pf1-next.-=auraState" in patch) delete this.flags["pf1-next"].auraState;
            return this;
          },
          deleteEmbeddedDocuments: async function (_type: string, ids: string[]) {
            const drop = new Set(ids);
            this.effects = this.effects.filter((ae: any) => !drop.has(ae.id));
            return ids;
          },
        };

        // 1. Before migration runs, actor-wide prep & statuses EXCLUDE legacy `auraManaged` (`shaken`) while keeping ordinary `blind`!
        const nonManaged = ActorPF.prototype.getNonAuraManagedStatuses.call(linkedActor);
        expect(nonManaged.has("shaken")).toBe(false);
        expect(nonManaged.has("blind")).toBe(true);

        // 2. Idempotent GM migration removes ONLY legacy `auraManaged` effects & `auraRules`/`auraState` flags, keeping ordinary effects intact!
        const firstMig = await migrateLegacyAuraManagedEffects([linkedActor], { game: { user: { isActiveGM: true } } });
        expect(firstMig).toEqual({ migrated: true, cleanedActors: 1, removedEffects: 1, clearedFlags: 2 });
        expect(linkedActor.effects.map((e: any) => e.id)).toEqual(["ae-ordinary-blind"]);
        expect(linkedActor.flags["pf1-next"].auraRules).toBeUndefined();
        expect(linkedActor.flags["pf1-next"].auraState).toBeUndefined();

        // Second run is a clean idempotent no-op!
        const secondMig = await migrateLegacyAuraManagedEffects([linkedActor], { game: { user: { isActiveGM: true } } });
        expect(secondMig).toEqual({ migrated: true, cleanedActors: 0, removedEffects: 0, clearedFlags: 0 });

        // 3. Running syncCanvasAuras never re-creates actor-wide flags or auraManaged effects
        const syncRes = await syncCanvasAuras({
          sceneId: "scene-mig",
          registry: new TokenSpatialRegistry(),
          game: { user: { isActiveGM: true } },
          canvas: { scene: { id: "scene-mig", grid: { size: 100, distance: 5 } }, tokens: { placeables: [] } },
        });
        expect(syncRes.synced).toBe(true);
        expect(syncRes.updatedActors).toBe(0);
      } finally {
        g.pf1 = prevPf1;
        g.Hooks = prevHooks;
        restore();
      }
    });
  });
});
