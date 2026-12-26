import { describe, expect, it } from "vitest";
import {
  SpecificityTier,
  type DamageDiceRule,
  type FlatModifierRule,
  type RollContext,
  type RollOptionRule,
  type SpellEffectLinkRule,
} from "../../module/engine/types";
import {
  assertValidFormulaSyntax,
  predicateUsesRollTimeNamespace,
  validateFormulaSyntax,
} from "../../module/rules/formula";
import {
  evaluateFlatModifier,
  isDeferredFlatModifier,
  validateFlatModifier,
} from "../../module/rules/elements/flat-modifier";
import {
  evaluateDamageDice,
  validateDamageDice,
} from "../../module/rules/elements/damage-dice";
import {
  evaluateRollOptions,
  validateRollOption,
} from "../../module/rules/elements/roll-option";
import {
  createActorPreparationPipeline,
  interpolateRuleChoices,
} from "../../module/rules/pipeline";
import {
  extractArmorEnchantmentsAndMaterial,
  extractPipelineItemMetadata,
} from "../../module/rules/pipeline-item-metadata";
import { validateRuleElement } from "../../module/rules/index";
import { resolveDamagePipeline } from "../../module/combat-next/damage-pipeline";

function emptyContext(
  options: Iterable<string> = [],
  values: Record<string, number | string> = {},
): RollContext {
  return {
    options: new Set(options),
    values: new Map(Object.entries(values)),
  };
}

describe("Item Authoring Phase 0 — Engine & Rules Prerequisites", () => {
  describe("1. formula.ts: strict validateFormulaSyntax and save: roll-time deferral", () => {
    it("accepts valid PF1e arithmetic formulas, variables, and supported functions", () => {
      const validFormulas = [
        "2",
        "-4",
        "0.5",
        "@abilities.cha.mod",
        "10 + floor(@classes.paladin.level / 2) + @abilities.cha.mod",
        "max(1, min(5, ceil(@attributes.hd.total / 4)))",
        "clamp(@abilities.wis.mod, 0, 5)",
        "abs(-@abilities.str.mod) + round(cl / 3)",
        "(@attributes.bab.total % 4) * 2",
      ];

      for (const expr of validFormulas) {
        expect(validateFormulaSyntax(expr), expr).toEqual({ valid: true });
        expect(() => assertValidFormulaSyntax(expr), expr).not.toThrow();
      }
    });

    it("rejects syntax errors, empty input, unsupported functions, and bad arity instead of silently returning 0", () => {
      const invalidFormulas = [
        "",
        "   ",
        "1 +",
        "1 + * 2",
        "(1 + 2",
        "1 + 2)",
        "@",
        "1 $ 2",
        "1 2",
        "1..2",
        "pow(2, 3)",
        "eval(1)",
        "floor()",
        "floor(1, 2)",
        "min()",
        "max()",
        "clamp(1, 2)",
        "clamp(1, 2, 3, 4)",
      ];

      for (const expr of invalidFormulas) {
        const res = validateFormulaSyntax(expr);
        expect(res.valid, `expected invalid: ${JSON.stringify(expr)}`).toBe(false);
        if (!res.valid) {
          expect(res.error.length).toBeGreaterThan(0);
        }
        expect(() => assertValidFormulaSyntax(expr), `expected throw: ${JSON.stringify(expr)}`).toThrow();
      }
    });

    it("treats save:* predicates as roll-time and auto-defers FlatModifier rules to Stage 5", () => {
      expect(predicateUsesRollTimeNamespace(["save:against:fear"])).toBe(true);
      expect(predicateUsesRollTimeNamespace([{ or: ["save:against:poison", "self:condition:sickened"] }])).toBe(true);
      expect(predicateUsesRollTimeNamespace([{ eq: ["save:type", "will"] }])).toBe(true);
      expect(predicateUsesRollTimeNamespace(["self:mode:rage"])).toBe(false);

      const rule: FlatModifierRule = {
        key: "FlatModifier",
        selector: "will",
        value: 2,
        bonusType: "morale",
        predicate: ["save:against:fear"],
      };
      expect(isDeferredFlatModifier(rule)).toBe(true);

      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-save-defer",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { wis: 14 },
        baseSaves: { will: 3 },
        rules: [rule],
        baseRollContext: emptyContext(),
      });

      // Stage 4 base Will save must NOT include conditional vs-fear bonus
      expect(prepared.stage4.derived.saves.will).toBe(5);

      // Stage 5 with save:against:fear must include +2 morale bonus
      const fearSave = pipeline.evaluateRollContext(prepared, "will", ["save:against:fear"]);
      expect(fearSave.domainDelta).toBe(2);

      // Stage 5 without save:against:fear has zero delta
      const normalSave = pipeline.evaluateRollContext(prepared, "will", ["save:against:poison"]);
      expect(normalSave.domainDelta).toBe(0);
    });
  });

  describe("2. RollOption exclusiveGroup & prohibitions", () => {
    it("validates exclusiveGroup and prohibitions cleanly and rejects malformed shapes", () => {
      const valid = validateRollOption({
        key: "RollOption",
        domain: "combat",
        option: "self:mode:rage",
        toggleable: true,
        exclusiveGroup: "  barbarian-stance  ",
        prohibitions: { blocksSpellcasting: true, blocksConcentration: true },
      });
      expect(valid.valid).toBe(true);
      expect(valid.rule?.exclusiveGroup).toBe("barbarian-stance");
      expect(valid.rule?.prohibitions).toEqual({
        blocksSpellcasting: true,
        blocksConcentration: true,
      });

      expect(
        validateRollOption({
          key: "RollOption",
          domain: "combat",
          option: "self:mode:bad-group",
          exclusiveGroup: "   ",
        }).valid,
      ).toBe(false);

      expect(
        validateRollOption({
          key: "RollOption",
          domain: "combat",
          option: "self:mode:bad-prohib",
          prohibitions: { blocksSpellcasting: "yes" },
        }).valid,
      ).toBe(false);

      expect(
        validateRollOption({
          key: "RollOption",
          domain: "combat",
          option: "self:mode:bad-prohib-2",
          prohibitions: "none",
        }).valid,
      ).toBe(false);
    });

    it("enforces exclusiveGroup mutual exclusion deterministically alongside mutuallyExclusiveWith", () => {
      const stanceA: RollOptionRule = {
        key: "RollOption",
        domain: "combat",
        option: "self:stance:dragon",
        toggleable: true,
        priority: 20,
        exclusiveGroup: "style-stance",
      };
      const stanceB: RollOptionRule = {
        key: "RollOption",
        domain: "combat",
        option: "self:stance:crane",
        toggleable: true,
        priority: 10,
        exclusiveGroup: "style-stance",
      };
      const rage: RollOptionRule = {
        key: "RollOption",
        domain: "combat",
        option: "self:mode:rage",
        toggleable: true,
        specificityTier: SpecificityTier.CLASS_FEATURE,
        exclusiveGroup: "rage-state",
        mutuallyExclusiveWith: ["self:mode:calm"],
        prohibitions: { blocksSpellcasting: true, blocksConcentration: true },
      };
      const calm: RollOptionRule = {
        key: "RollOption",
        domain: "combat",
        option: "self:mode:calm",
        toggleable: true,
      };

      const res = evaluateRollOptions(
        [stanceB, stanceA, calm, rage],
        {
          "self:stance:dragon": true,
          "self:stance:crane": true,
          "self:mode:rage": true,
          "self:mode:calm": true,
        },
        emptyContext(),
      );

      expect(res.activeOptions.has("self:stance:dragon")).toBe(true);
      expect(res.activeOptions.has("self:stance:crane")).toBe(false);
      expect(res.activeOptions.has("self:mode:rage")).toBe(true);
      expect(res.activeOptions.has("self:mode:calm")).toBe(false);

      expect(res.suppressedConflicts).toEqual([
        { option: "self:stance:crane", suppressedBy: "self:stance:dragon" },
        { option: "self:mode:calm", suppressedBy: "self:mode:rage" },
      ]);

      const rageEntry = res.entries.find((e) => e.option === "self:mode:rage");
      expect(rageEntry?.exclusiveGroup).toBe("rage-state");
      expect(rageEntry?.prohibitions).toEqual({
        blocksSpellcasting: true,
        blocksConcentration: true,
      });

      const craneEntry = res.entries.find((e) => e.option === "self:stance:crane");
      expect(craneEntry?.suppressedBy).toBe("self:stance:dragon");
    });
  });

  describe("3. FlatModifier & DamageDice Phase 0 primitives (scope, weapon-extra, enhancementDelta, drBypass)", () => {
    it("validates FlatModifier scope, enhancementDelta, and drBypass", () => {
      const baneAtk = validateFlatModifier({
        key: "FlatModifier",
        selector: "attack",
        value: 2,
        bonusType: "enhancement",
        scope: "this-item",
        enhancementDelta: 2,
        predicate: ["target:type:undead"],
      });
      expect(baneAtk.valid).toBe(true);
      expect(baneAtk.rule?.scope).toBe("this-item");
      expect(baneAtk.rule?.enhancementDelta).toBe(2);

      const smiteAll = validateFlatModifier({
        key: "FlatModifier",
        selector: "damage",
        value: "@classes.paladin.level",
        bonusType: "untyped",
        drBypass: "all",
        predicate: ["target:marked:smite-evil"],
      });
      expect(smiteAll.valid).toBe(true);
      expect(smiteAll.rule?.drBypass).toBe("all");

      const holyBypass = validateFlatModifier({
        key: "FlatModifier",
        selector: "damage",
        value: 0,
        bonusType: "untyped",
        drBypass: [" good ", "magic"],
      });
      expect(holyBypass.valid).toBe(true);
      expect(holyBypass.rule?.drBypass).toEqual(["good", "magic"]);

      const evaluatedPureBypass = evaluateFlatModifier(
        holyBypass.rule!,
        emptyContext(),
        {},
      );
      expect(evaluatedPureBypass).toHaveLength(1);
      expect(evaluatedPureBypass[0]?.drBypass).toEqual(["good", "magic"]);

      // Invalid boundary cases
      expect(
        validateFlatModifier({
          key: "FlatModifier",
          selector: "attack",
          value: 2,
          bonusType: "enhancement",
          scope: "weapon",
        }).valid,
      ).toBe(false);

      expect(
        validateFlatModifier({
          key: "FlatModifier",
          selector: "attack",
          value: 2,
          bonusType: "enhancement",
          enhancementDelta: 0,
        }).valid,
      ).toBe(false);

      expect(
        validateFlatModifier({
          key: "FlatModifier",
          selector: "attack",
          value: 2,
          bonusType: "enhancement",
          enhancementDelta: 1.5,
        }).valid,
      ).toBe(false);

      expect(
        validateFlatModifier({
          key: "FlatModifier",
          selector: "damage",
          value: 2,
          bonusType: "untyped",
          drBypass: [],
        }).valid,
      ).toBe(false);

      expect(
        validateFlatModifier({
          key: "FlatModifier",
          selector: "damage",
          value: 2,
          bonusType: "untyped",
          drBypass: ["good", ""],
        }).valid,
      ).toBe(false);

      expect(
        validateFlatModifier({
          key: "FlatModifier",
          selector: "damage",
          value: 2,
          bonusType: "untyped",
          drBypass: "none",
        }).valid,
      ).toBe(false);
    });

    it("validates DamageDice category 'weapon-extra' and scope 'this-item'", () => {
      const baneDiceRes = validateRuleElement({
        key: "DamageDice",
        selector: "weapon-damage",
        diceNumber: 2,
        dieSize: "d6",
        damageType: "untyped",
        category: "weapon-extra",
        scope: "this-item",
        predicate: ["target:type:undead"],
      });
      expect(baneDiceRes.valid).toBe(true);
      const baneDice = baneDiceRes.rule as DamageDiceRule;
      expect(baneDice.category).toBe("weapon-extra");
      expect(baneDice.scope).toBe("this-item");
      expect(baneDice.multiplyOnCrit).toBe(false);

      const evaluated = evaluateDamageDice(
        [baneDice],
        emptyContext(["target:type:undead"]),
        {},
      );
      expect(evaluated.extraDice).toHaveLength(1);
      expect(evaluated.extraDice[0]).toMatchObject({
        formula: "2d6",
        damageType: "untyped",
        category: "weapon-extra",
        multiplyOnCrit: false,
        scope: "this-item",
      });

      expect(
        validateDamageDice({
          key: "DamageDice",
          selector: "weapon-damage",
          diceNumber: 2,
          dieSize: "d6",
          damageType: "untyped",
          category: "weapon-extra",
          scope: "invalid-scope",
        }).valid,
      ).toBe(false);

      // Verify weapon-extra is NOT treated as precision damage (not suppressed by precision-immune targets)
      // and is not multiplied on a critical hit by default
      const dmgResult = resolveDamagePipeline({
        isCritical: true,
        critMultiplier: 2,
        instances: [
          {
            id: "base",
            label: "Longsword",
            damageType: "slashing",
            category: "weapon-base",
            flatBonus: 5,
          },
          {
            id: "bane",
            label: "Bane",
            damageType: "untyped",
            category: "weapon-extra",
            flatBonus: 7,
          },
          {
            id: "sneak",
            label: "Sneak Attack",
            damageType: "slashing",
            category: "precision",
            flatBonus: 10,
          },
        ],
        targetDefense: {
          immunePrecision: true,
        },
      });
      // Base: 5 * 2 = 10; Bane (weapon-extra): +7 (unmultiplied, NOT blocked by immunePrecision); Sneak: 0
      expect(dmgResult.finalHpDamage).toBe(17);
      expect(dmgResult.defenseAudit.precisionStripped).toBe(10);
    });

    it("keeps scope: 'this-item' weapon rules isolated to that weapon in the pipeline", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-bane-isolation",
        rulesetVariant: "paizo_1pp",
        bab: 6,
        baseAbilities: { str: 14 },
        rules: [],
        baseRollContext: emptyContext(),
        items: [
          {
            id: "wpn-bane-sword",
            name: "+1 Undead-Bane Longsword",
            type: "weapon",
            enabled: true,
            rules: [
              {
                key: "FlatModifier",
                selector: "melee-attack",
                value: 2,
                bonusType: "enhancement",
                scope: "this-item",
                enhancementDelta: 2,
                predicate: ["target:type:undead"],
              },
              {
                key: "DamageDice",
                selector: "melee-damage",
                diceNumber: 2,
                dieSize: "d6",
                damageType: "untyped",
                category: "weapon-extra",
                scope: "this-item",
                predicate: ["target:type:undead"],
              },
            ],
          },
          {
            id: "wpn-dagger",
            name: "Masterwork Dagger",
            type: "weapon",
            enabled: true,
            rules: [],
          },
        ],
      });

      // Stage 4 actor-wide totals must not include item-local Bane bonuses
      expect(prepared.stage4.derived.attack.melee).toBe(8); // BAB 6 + STR 2
      expect(prepared.stage4.derived.damageDice.extraDice).toHaveLength(0);

      // Stage 5 attacking undead WITH the Bane sword applies +2 attack and 2d6 extra dice
      const baneAttack = pipeline.evaluateRollContext(prepared, "melee-attack", [
        "item:id:wpn-bane-sword",
        "target:type:undead",
      ]);
      expect(baneAttack.domainDelta).toBe(2);

      const baneDamage = pipeline.evaluateRollContext(prepared, "melee-damage", [
        "item:id:wpn-bane-sword",
        "target:type:undead",
      ]);
      expect(baneDamage.damageDice.extraDice).toHaveLength(1);
      expect(baneDamage.damageDice.extraDice[0]?.formula).toBe("2d6");
      expect(baneDamage.damageDice.extraDice[0]?.category).toBe("weapon-extra");

      // Stage 5 attacking undead WITH the offhand dagger gets ZERO bleed from Bane sword
      const daggerAttack = pipeline.evaluateRollContext(prepared, "melee-attack", [
        "item:id:wpn-dagger",
        "target:type:undead",
      ]);
      expect(daggerAttack.domainDelta).toBe(0);

      const daggerDamage = pipeline.evaluateRollContext(prepared, "melee-damage", [
        "item:id:wpn-dagger",
        "target:type:undead",
      ]);
      expect(daggerDamage.damageDice.extraDice).toHaveLength(0);
    });

    it("matches generic selector: 'damage' with scope: 'this-item' on melee/ranged strike queries but not kinetic-blast-damage", () => {
      const rule: DamageDiceRule = {
        key: "DamageDice",
        selector: "damage",
        diceNumber: 1,
        dieSize: "d6",
        damageType: "fire",
        category: "elemental",
        scope: "this-item",
      };

      const melee = evaluateDamageDice([rule], emptyContext(), {}, { selectorFilter: "melee-damage" });
      expect(melee.extraDice).toHaveLength(1);
      expect(melee.extraDice[0]).toMatchObject({
        formula: "1d6",
        damageType: "fire",
        scope: "this-item",
      });

      const ranged = evaluateDamageDice([rule], emptyContext(), {}, { selectorFilter: "ranged-damage" });
      expect(ranged.extraDice).toHaveLength(1);
      expect(ranged.extraDice[0]).toMatchObject({
        formula: "1d6",
        damageType: "fire",
        scope: "this-item",
      });

      const blast = evaluateDamageDice([rule], emptyContext(), {}, { selectorFilter: "kinetic-blast-damage" });
      expect(blast.extraDice).toHaveLength(0);
    });
  });

  describe("4. pipeline.ts: per-item {choice:<flag>} interpolation before Stages 2-5", () => {
    it("interpolates DamageDice.damageType, ResistanceDR.energyTypes, FlatModifier.selector, and predicates with per-item isolation", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-choice-interp",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { wis: 12 },
        knownSkills: ["perception", "stealth"],
        rules: [],
        baseRollContext: emptyContext(),
        items: [
          {
            id: "ring-fire",
            name: "Ring of Energy Resistance",
            type: "equipment",
            enabled: true,
            choices: { element: "fire" },
            rules: [
              {
                key: "ChoiceSet",
                flag: "element",
                prompt: "Select Energy Type",
                choices: { query: "energy-types" },
              },
              {
                key: "ResistanceDR",
                kind: "energy-resistance",
                value: 20,
                energyTypes: ["{choice:element}"],
              },
            ],
          },
          {
            id: "sword-cold",
            name: "Elemental Blade",
            type: "weapon",
            enabled: true,
            choices: { element: "cold", baneFoe: "undead" },
            rules: [
              {
                key: "ChoiceSet",
                flag: "element",
                prompt: "Select Blade Element",
                choices: { query: "energy-types" },
              },
              {
                key: "ChoiceSet",
                flag: "baneFoe",
                prompt: "Select Bane Foe",
                choices: { query: "creature-types" },
              },
              {
                key: "DamageDice",
                selector: "weapon-damage",
                diceNumber: 1,
                dieSize: "d6",
                damageType: "{choice:element}",
                category: "elemental",
              },
              {
                key: "FlatModifier",
                selector: "melee-attack",
                value: 2,
                bonusType: "enhancement",
                predicate: [{ and: ["target:type:{choice:baneFoe}", "attack:melee"] }],
              },
            ],
          },
          {
            id: "feat-skill-focus",
            name: "Custom Skill Focus",
            type: "feat",
            enabled: true,
            choices: { focusSkill: "per" },
            rules: [
              {
                key: "ChoiceSet",
                flag: "focusSkill",
                prompt: "Select Skill",
                choices: { query: "skills" },
              },
              {
                key: "FlatModifier",
                selector: "skill:{choice:focusSkill}",
                value: 3,
                bonusType: "untyped",
              },
            ],
          },
        ],
      });

      // Ring of Fire got fire resistance 20 (NOT cold!)
      expect(prepared.stage4.derived.defenses.energyResistance.get("fire")).toBe(20);
      expect(prepared.stage4.derived.defenses.energyResistance.get("cold")).toBeUndefined();

      // Sword got cold damage dice (NOT fire!)
      expect(prepared.stage4.derived.damageDice.extraDice).toHaveLength(1);
      expect(prepared.stage4.derived.damageDice.extraDice[0]?.damageType).toBe("cold");

      // Skill selector interpolated & canonicalized from skill:per -> skill:perception
      expect(prepared.stage4.derived.skills.perception?.modifier).toBe(3);
      expect(prepared.stage4.derived.skills.stealth?.modifier).toBe(0);

      // Interpolated predicate target:type:undead activates in Stage 5 ONLY against undead
      const vsUndead = pipeline.evaluateRollContext(prepared, "melee-attack", ["target:type:undead"]);
      expect(vsUndead.domainDelta).toBe(2);

      const vsDragon = pipeline.evaluateRollContext(prepared, "melee-attack", ["target:type:dragon"]);
      expect(vsDragon.domainDelta).toBe(0);
    });

    it("does not interpolate invalid ChoiceSet selections", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-invalid-choice",
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: emptyContext(),
        items: [
          {
            id: "ring-bad",
            name: "Ring of Invalid Element",
            type: "equipment",
            enabled: true,
            choices: { element: "not-an-energy" },
            rules: [
              {
                key: "ChoiceSet",
                flag: "element",
                prompt: "Select Energy Type",
                choices: { query: "energy-types" },
              },
              {
                key: "DamageDice",
                selector: "weapon-damage",
                diceNumber: 1,
                dieSize: "d6",
                damageType: "{choice:element}",
                category: "elemental",
              },
            ],
          },
        ],
      });

      expect(prepared.stage4.derived.damageDice.extraDice[0]?.damageType).toBe("{choice:element}");
    });

    it("supports {item|flags.pf1-next.choices.<flag>} templates in interpolateRuleChoices", () => {
      const interpolated = interpolateRuleChoices(
        {
          key: "FlatModifier",
          selector: "skill:{item|flags.pf1-next.choices.skillKey}",
          value: 2,
          bonusType: "competence",
          predicate: ["target:type:{choice:foe}"],
        },
        { skillKey: "stealth", foe: "dragon" },
      );
      expect(interpolated.selector).toBe("skill:stealth");
      expect(interpolated.predicate).toEqual(["target:type:dragon"]);
    });
  });

  describe("5. pipeline-item-metadata.ts: passive spell/consumable/ammo guard", () => {
    const passiveAcRule: FlatModifierRule = {
      key: "FlatModifier",
      selector: "ac",
      value: 4,
      bonusType: "shield",
      label: "Shield AC",
    };
    const passiveStrRule: FlatModifierRule = {
      key: "FlatModifier",
      selector: "str",
      value: 4,
      bonusType: "enhancement",
      label: "Bull's Strength",
    };
    const ammoDiceRule: DamageDiceRule = {
      key: "DamageDice",
      selector: "ranged-damage",
      diceNumber: 1,
      dieSize: "d6",
      damageType: "fire",
      category: "elemental",
      label: "Flaming Arrow",
    };
    const spellLinkRule: SpellEffectLinkRule = {
      key: "SpellEffectLink",
      targetScope: "self",
      applyOn: "cast",
      duration: { formula: "@cl", units: "minute" },
      inlineEffect: {
        name: "Shield",
        subType: "spell",
        rules: [passiveAcRule],
      },
    };

    it("forces enabled = false for passive rules on spellbook spells, backpack potions, and ammo", () => {
      const spellMeta = extractPipelineItemMetadata({
        id: "spell-shield",
        name: "Shield",
        type: "spell",
        isActive: true, // prepared spell in Foundry spellbook
        system: { rules: [passiveAcRule] },
      });
      expect(spellMeta.enabled).toBe(false);
      expect(spellMeta.pipelineItem.enabled).toBe(false);
      expect(spellMeta.pipelineItem.rules).toEqual([]);

      const potionMeta = extractPipelineItemMetadata({
        id: "pot-bulls-str",
        name: "Potion of Bull's Strength",
        type: "consumable",
        system: { subType: "potion", rules: [passiveStrRule] },
      });
      expect(potionMeta.enabled).toBe(false);
      expect(potionMeta.pipelineItem.enabled).toBe(false);
      expect(potionMeta.pipelineItem.rules).toEqual([]);

      const ammoMeta = extractPipelineItemMetadata({
        id: "ammo-flaming",
        name: "+1 Flaming Arrows",
        type: "ammo",
        system: { rules: [ammoDiceRule] },
      });
      expect(ammoMeta.enabled).toBe(false);
      expect(ammoMeta.pipelineItem.enabled).toBe(false);
      expect(ammoMeta.pipelineItem.rules).toEqual([]);
      expect(ammoMeta.isPhysicalGear).toBe(true);

      const legacyLootAmmoMeta = extractPipelineItemMetadata({
        id: "loot-ammo",
        name: "Flaming Bolts",
        type: "loot",
        system: { subType: "ammo", rules: [ammoDiceRule] },
      });
      expect(legacyLootAmmoMeta.enabled).toBe(false);
      expect(legacyLootAmmoMeta.pipelineItem.enabled).toBe(false);

      // End-to-end check: none of them apply passively in the pipeline
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-no-passive-spell",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 10, dex: 10 },
        rules: [],
        baseRollContext: emptyContext(),
        items: [
          spellMeta.pipelineItem,
          potionMeta.pipelineItem,
          ammoMeta.pipelineItem,
          legacyLootAmmoMeta.pipelineItem,
        ],
      });
      expect(prepared.stage4.derived.ac.normal).toBe(10);
      expect(prepared.stage2.abilityTotals.str).toBe(10);
      expect(prepared.stage4.derived.damageDice.extraDice).toHaveLength(0);
    });

    it("keeps SpellEffectLink rules enabled on spells while filtering out any stray passive rules", () => {
      const mixedSpellMeta = extractPipelineItemMetadata({
        id: "spell-shield-link",
        name: "Shield",
        type: "spell",
        isActive: true,
        system: { rules: [spellLinkRule, passiveAcRule] },
      });
      expect(mixedSpellMeta.enabled).toBe(true);
      expect(mixedSpellMeta.pipelineItem.enabled).toBe(true);
      expect(mixedSpellMeta.pipelineItem.rules).toHaveLength(1);
      expect(mixedSpellMeta.pipelineItem.rules?.[0]?.key).toBe("SpellEffectLink");

      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "actor-spell-link",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { dex: 10 },
        rules: [],
        baseRollContext: emptyContext(),
        items: [mixedSpellMeta.pipelineItem],
      });

      // Passive AC rule was filtered out so spellbook Shield never grants passive AC
      expect(prepared.stage4.derived.ac.normal).toBe(10);

      // Stage 5 SpellEffectLink remains available when casting
      const castRes = pipeline.evaluateRollContext(prepared, "spell", { targetIsSelf: true });
      expect(castRes.spellEffectLinks).toHaveLength(1);
      expect(castRes.spellEffectLinks[0]?.inlineEffectName).toBe("Shield");
    });

    it("does not block active buffs from applying passive modifiers", () => {
      const buffMeta = extractPipelineItemMetadata({
        id: "buff-shield",
        name: "Shield (Active Buff)",
        type: "buff",
        system: { active: true, rules: [passiveAcRule] },
      });
      expect(buffMeta.enabled).toBe(true);
      expect(buffMeta.pipelineItem.enabled).toBe(true);
      expect(buffMeta.pipelineItem.rules).toHaveLength(1);
    });

    it("skips fallback Invulnerability DR and Energy Resistance extraction when explicit forge:* ResistanceDR rules exist", () => {
      // Steel Full Plate of Invulnerability with explicit forge:* DR rule -> no duplicate fallback DR
      const forgedSteel = extractArmorEnchantmentsAndMaterial({
        id: "armor-forged-invuln",
        name: "+1 Full Plate of Invulnerability",
        type: "equipment",
        flags: { "pf1-next": { enchantments: ["invulnerability"] } },
        system: {
          subType: "armor",
          equipmentSubtype: "heavyArmor",
          armor: { value: 9, enh: 1 },
          rules: [
            {
              key: "ResistanceDR",
              id: "forge:armor:invulnerability:dr",
              sourceTag: "forge:armor:invulnerability",
              kind: "dr",
              value: 5,
              bypass: { logic: "or", traits: ["magic"] },
            },
          ],
        },
      });
      expect(forgedSteel.dr).toEqual([]);
      expect(forgedSteel.enchantments).toContain("invulnerability");

      // Adamantine Full Plate of Invulnerability with explicit forge:* DR 5/magic -> preserves Adamantine DR 3/— without duplicating DR 5/magic
      const forgedAdamantine = extractArmorEnchantmentsAndMaterial({
        id: "armor-adamantine-invuln",
        name: "+1 Adamantine Full Plate of Invulnerability",
        type: "equipment",
        flags: { "pf1-next": { enchantments: ["invulnerability"], material: "adamantine" } },
        system: {
          subType: "armor",
          equipmentSubtype: "heavyArmor",
          armor: { value: 9, enh: 1 },
          rules: [
            {
              key: "ResistanceDR",
              id: "forge:armor:invulnerability:dr",
              sourceTag: "forge:armor:invulnerability",
              kind: "dr",
              value: 5,
              bypass: { logic: "or", traits: ["magic"] },
            },
          ],
        },
      });
      expect(forgedAdamantine.dr).toHaveLength(1);
      expect(forgedAdamantine.dr[0]?.value).toBe(3);
      expect(forgedAdamantine.dr[0]?.bypassLogic).toBe("none");

      // Forged Fire Resistance armor with explicit forge:* ER rule -> no duplicate fallback ER
      const forgedEr = extractArmorEnchantmentsAndMaterial({
        id: "armor-forged-fire-res",
        name: "+1 Breastplate of Improved Fire Resistance",
        type: "equipment",
        flags: { "pf1-next": { enchantments: ["energyResistanceFireImproved"] } },
        system: {
          subType: "armor",
          equipmentSubtype: "mediumArmor",
          armor: { value: 6, enh: 1 },
          rules: [
            {
              key: "ResistanceDR",
              id: "forge:armor:energyResistanceImproved:er",
              sourceTag: "forge:armor:energyResistanceImproved",
              kind: "energy-resistance",
              value: 20,
              energyTypes: ["fire"],
            },
          ],
        },
      });
      expect(forgedEr.energyResistance).toEqual([]);
      expect(forgedEr.enchantments).toContain("energyResistanceFireImproved");

      // Legacy armor without forge:* ResistanceDR rules still extracts fallback DR & ER cleanly
      const legacyArmor = extractArmorEnchantmentsAndMaterial({
        id: "armor-legacy-invuln-fire",
        name: "+1 Full Plate of Invulnerability and Fire Resistance",
        type: "equipment",
        system: {
          subType: "armor",
          equipmentSubtype: "heavyArmor",
          armor: { value: 9, enh: 1 },
        },
      });
      expect(legacyArmor.dr).toHaveLength(1);
      expect(legacyArmor.dr[0]?.value).toBe(5);
      expect(legacyArmor.energyResistance).toEqual([
        { energyType: "fire", value: 10, sourceLabel: "ER 10 (fire)" },
      ]);
    });
  });
});
