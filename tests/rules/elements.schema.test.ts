import { describe, expect, it } from "vitest";

import {
  PF1_RULE_ELEMENT_KEYS,
  SpecificityTier,
  type RollContext,
} from "../../module/engine/types";
import {
  ACTION_TRIGGER_SCHEMA,
  ALL_RULE_ELEMENT_PROCESSORS,
  ARCHETYPE_REPLACE_SCHEMA,
  AURA_SCHEMA,
  CHOICE_SET_SCHEMA,
  CRITICAL_SPEC_SCHEMA,
  DAMAGE_DICE_SCHEMA,
  FLAT_MODIFIER_SCHEMA,
  GRANT_ITEM_SCHEMA,
  METAMAGIC_MODIFIER_SCHEMA,
  POLYMORPH_FORM_SCHEMA,
  RESISTANCE_DR_SCHEMA,
  ROLL_OPTION_SCHEMA,
  RULE_ELEMENT_REGISTRY,
  SPELL_EFFECT_LINK_SCHEMA,
  STAT_REPLACEMENT_SCHEMA,
  evaluateActionTriggers,
  evaluateChoiceSet,
  evaluateCriticalSpec,
  evaluateDamageDice,
  evaluateMetamagicModifiers,
  evaluateResistanceDR,
  evaluateRollOptions,
  evaluateSpellEffectLink,
  resolveIncomingDamage,
  stepDamageDie,
  validateRuleElement,
} from "../../module/rules/index";

const EMPTY_CTX: RollContext = {
  options: new Set<string>(),
  values: new Map<string, number | string>(),
};

describe("All 14 PF1e-Next Rule Element Schemas & Validators", () => {
  it("registers all 14 canonical Rule Element processors with stage and specificityTier metadata", () => {
    expect(ALL_RULE_ELEMENT_PROCESSORS).toHaveLength(14);
    expect(RULE_ELEMENT_REGISTRY.keys()).toHaveLength(14);

    for (const key of PF1_RULE_ELEMENT_KEYS) {
      expect(RULE_ELEMENT_REGISTRY.has(key)).toBe(true);
      const handler = RULE_ELEMENT_REGISTRY.get(key);
      expect(handler).toBeDefined();
      expect(handler!.key).toBe(key);
      expect(handler!.primaryStage).toBeGreaterThanOrEqual(1);
      expect(handler!.primaryStage).toBeLessThanOrEqual(5);
    }

    expect(FLAT_MODIFIER_SCHEMA.stage).toBe(3);
    expect(STAT_REPLACEMENT_SCHEMA.stage).toBe(3);
    expect(ROLL_OPTION_SCHEMA.stage).toBe(1);
    expect(CHOICE_SET_SCHEMA.stage).toBe(1);
    expect(GRANT_ITEM_SCHEMA.stage).toBe(1);
    expect(ARCHETYPE_REPLACE_SCHEMA.stage).toBe(1);
    expect(DAMAGE_DICE_SCHEMA.stage).toBe(4);
    expect(CRITICAL_SPEC_SCHEMA.stage).toBe(3);
    expect(RESISTANCE_DR_SCHEMA.stage).toBe(3);
    expect(AURA_SCHEMA.stage).toBe(4);
    expect(POLYMORPH_FORM_SCHEMA.stage).toBe(2);
    expect(SPELL_EFFECT_LINK_SCHEMA.stage).toBe(5);
    expect(ACTION_TRIGGER_SCHEMA.stage).toBe(5);
    expect(METAMAGIC_MODIFIER_SCHEMA.stage).toBe(4);
  });

  it("rejects non-objects, unknown keys, and malformed base fields", () => {
    expect(validateRuleElement(null).valid).toBe(false);
    expect(validateRuleElement("FlatModifier").valid).toBe(false);
    expect(validateRuleElement({ key: "NotARealElement" }).valid).toBe(false);

    // Reject originalBookVerified: true (honest provenance invariant)
    const badCitation = validateRuleElement({
      key: "FlatModifier",
      selector: "ac",
      value: 2,
      bonusType: "deflection",
      citation: { book: "CRB", page: 208, originalBookVerified: true },
    });
    expect(badCitation.valid).toBe(false);

    // Reject unknown predicate operator
    const badPred = validateRuleElement({
      key: "FlatModifier",
      selector: "ac",
      value: 2,
      bonusType: "deflection",
      predicate: [{ xor: ["a", "b"] }],
    });
    expect(badPred.valid).toBe(false);
  });

  it("1. FlatModifier: validates valid rules and rejects malformed rules", () => {
    const valid = validateRuleElement({
      key: "FlatModifier",
      selector: ["weapon-attack", "weapon-damage"],
      value: "(1 + floor(@attributes.bab.total / 4)) * 2",
      bonusType: "untyped",
      predicate: ["self:mode:power-attack", { gte: ["actor:bab", 1] }],
    });
    expect(valid.valid).toBe(true);
    expect(valid.rule?.key).toBe("FlatModifier");

    const validBracket = validateRuleElement({
      key: "FlatModifier",
      selector: "ac",
      value: {
        field: "actor:level",
        brackets: [
          { start: 1, end: 7, value: 1 },
          { start: 8, value: 2 },
        ],
      },
      bonusType: "naturalArmorEnhancement",
    });
    expect(validBracket.valid).toBe(true);

    // Invalid bonus type
    expect(validateRuleElement({
      key: "FlatModifier",
      selector: "ac",
      value: 2,
      bonusType: "haste-not-canonical",
    }).valid).toBe(false);

    // Positive numeric literal with bonusType "penalty" rejected
    expect(validateRuleElement({
      key: "FlatModifier",
      selector: "ac",
      value: 2,
      bonusType: "penalty",
    }).valid).toBe(false);

    // Empty selector array rejected
    expect(validateRuleElement({
      key: "FlatModifier",
      selector: [],
      value: 1,
      bonusType: "morale",
    }).valid).toBe(false);

    // minFloor > maxCap rejected
    expect(validateRuleElement({
      key: "FlatModifier",
      selector: "ac",
      value: 2,
      bonusType: "morale",
      minFloor: 5,
      maxCap: 2,
    }).valid).toBe(false);
  });

  it("2. StatReplacement: validates valid rules and rejects malformed rules", () => {
    const valid = validateRuleElement({
      key: "StatReplacement",
      target: "ac:dex",
      replacesAbility: "dex",
      withAbility: "cha",
      mode: "replace",
      respectsArmorMaxDex: true,
    });
    expect(valid.valid).toBe(true);

    const validSkill = validateRuleElement({
      key: "StatReplacement",
      target: "skill:intimidate",
      replacesAbility: "cha",
      withAbility: "str",
      mode: "replace-if-higher",
    });
    expect(validSkill.valid).toBe(true);

    expect(validateRuleElement({
      key: "StatReplacement",
      target: "invalid:target",
      replacesAbility: "dex",
      withAbility: "cha",
      mode: "replace",
    }).valid).toBe(false);

    expect(validateRuleElement({
      key: "StatReplacement",
      target: "ac:dex",
      replacesAbility: "dex",
      withAbility: "luck",
      mode: "replace",
    }).valid).toBe(false);
  });

  it("3. RollOption: validates toggles, suboptions, and enforces mutual exclusivity", () => {
    const valid = validateRuleElement({
      key: "RollOption",
      domain: "attack",
      option: "self:mode:power-attack",
      toggleable: true,
      defaultValue: false,
      placement: "combat-dock",
      mutuallyExclusiveWith: ["self:mode:piranha-strike"],
      actionCost: "free",
    });
    expect(valid.valid).toBe(true);

    expect(validateRuleElement({
      key: "RollOption",
      domain: "",
      option: "self:mode:x",
    }).valid).toBe(false);

    expect(validateRuleElement({
      key: "RollOption",
      domain: "attack",
      option: "self:mode:x",
      resourceCost: { poolTag: "panache", amount: 0, per: "use" },
    }).valid).toBe(false);

    const r1 = validateRuleElement({
      key: "RollOption",
      domain: "attack",
      option: "self:mode:power-attack",
      toggleable: true,
      priority: 10,
      mutuallyExclusiveWith: ["self:mode:piranha-strike"],
    }).rule!;
    const r2 = validateRuleElement({
      key: "RollOption",
      domain: "attack",
      option: "self:mode:piranha-strike",
      toggleable: true,
      priority: 5,
      mutuallyExclusiveWith: ["self:mode:power-attack"],
    }).rule!;

    if (r1.key === "RollOption" && r2.key === "RollOption") {
      const res = evaluateRollOptions(
        [r1, r2],
        { "self:mode:power-attack": true, "self:mode:piranha-strike": true },
        EMPTY_CTX,
      );
      expect(res.activeOptions.has("self:mode:power-attack")).toBe(true);
      expect(res.activeOptions.has("self:mode:piranha-strike")).toBe(false);
      expect(res.suppressedConflicts).toHaveLength(1);
    }
  });

  it("4. ChoiceSet: validates static/query choices and handles EitR weapon-group upgrade", () => {
    const validQuery = validateRuleElement({
      key: "ChoiceSet",
      flag: "weaponFocus",
      prompt: "PF1.Choice.WeaponFocus",
      choices: { query: "weapons" },
      adjustName: true,
      rollOptionPrefix: "self:weapon-focus",
      eitrGroupUpgrade: true,
    });
    expect(validQuery.valid).toBe(true);

    expect(validateRuleElement({
      key: "ChoiceSet",
      flag: "wf",
      prompt: "Choose",
      choices: [],
    }).valid).toBe(false);

    expect(validateRuleElement({
      key: "ChoiceSet",
      flag: "wf",
      prompt: "Choose",
      choices: { query: "invalid-query" },
    }).valid).toBe(false);

    if (validQuery.rule?.key === "ChoiceSet") {
      const eitr = evaluateChoiceSet(validQuery.rule, { weaponFocus: "heavy-blades" }, "eitr_2021", EMPTY_CTX, "Weapon Focus");
      expect(eitr?.effectiveQuery).toBe("weapon-groups");
      expect(eitr?.emittedRollOption).toBe("self:weapon-focus:heavy-blades");
      expect(eitr?.adjustedItemName).toBe("Weapon Focus (heavy-blades)");

      const raw1pp = evaluateChoiceSet(validQuery.rule, { weaponFocus: "longsword" }, "paizo_1pp", EMPTY_CTX, "Weapon Focus");
      expect(raw1pp?.effectiveQuery).toBe("weapons");
    }
  });

  it("5. GrantItem: validates level bounds, delete actions, and rejects minLevel > maxLevel", () => {
    const valid = validateRuleElement({
      key: "GrantItem",
      uuid: "Compendium.pf1.feats.Item.{item|flags.pf1.choices.bonusFeat}",
      minLevel: 2,
      maxLevel: 10,
      trackAsBonusFeat: true,
      onDeleteActions: { grantee: "cascade", granter: "detach" },
    });
    expect(valid.valid).toBe(true);

    expect(validateRuleElement({
      key: "GrantItem",
      uuid: "Compendium.pf1.feats.Item.abc",
      minLevel: 8,
      maxLevel: 4,
    }).valid).toBe(false);

    expect(validateRuleElement({
      key: "GrantItem",
      uuid: "",
    }).valid).toBe(false);
  });

  it("6. ArchetypeReplace: validates swaps/delays and recursively validates patchRules", () => {
    const valid = validateRuleElement({
      key: "ArchetypeReplace",
      baseClassTag: "druid",
      replaces: [{ featureTag: "class_feature:druid:woodland_stride" }],
      alters: [
        {
          featureTag: "class_feature:druid:wild_shape",
          delayToLevel: 6,
          patchRules: [
            {
              key: "FlatModifier",
              selector: "skill:know-dungeoneering",
              value: 2,
              bonusType: "untyped",
            },
          ],
        },
      ],
      adds: [{ uuid: "Compendium.pf1.class-abilities.Item.cave-sense", featureTag: "cave_sense", level: 1 }],
      overrides: { hd: 8, babRate: "med", castingAbility: "wis" },
    });
    expect(valid.valid).toBe(true);

    // Invalid nested patchRule fails recursive validation
    const invalidNested = validateRuleElement({
      key: "ArchetypeReplace",
      baseClassTag: "druid",
      replaces: [],
      alters: [
        {
          featureTag: "class_feature:druid:wild_shape",
          patchRules: [
            {
              key: "FlatModifier",
              selector: "",
              value: 2,
              bonusType: "not-a-type",
            },
          ],
        },
      ],
      adds: [],
    });
    expect(invalidNested.valid).toBe(false);
  });

  it("7. DamageDice: validates rules and enforces Paizo Size-Increase FAQ (1 actual + 1 effective)", () => {
    const valid = validateRuleElement({
      key: "DamageDice",
      selector: "weapon-damage",
      diceNumber: 2,
      dieSize: "d6",
      damageType: "fire",
      category: "elemental",
      multiplyOnCrit: false,
    });
    expect(valid.valid).toBe(true);

    expect(validateRuleElement({
      key: "DamageDice",
      selector: "weapon-damage",
      dieSize: "d20",
      damageType: "fire",
      category: "elemental",
    }).valid).toBe(false);

    expect(validateRuleElement({
      key: "DamageDice",
      selector: "weapon-damage",
      damageType: "bludgeoning",
      category: "weapon-base",
      overrideBaseDie: "not-dice",
    }).valid).toBe(false);

    const enlarge = validateRuleElement({
      key: "DamageDice",
      selector: "weapon-damage",
      damageType: "weapon",
      category: "weapon-base",
      sizeStepDelta: { steps: 1, kind: "actual" },
    }).rule!;
    const leadBlades = validateRuleElement({
      key: "DamageDice",
      selector: "weapon-damage",
      damageType: "weapon",
      category: "weapon-base",
      sizeStepDelta: { steps: 1, kind: "effective" },
    }).rule!;
    const impact = validateRuleElement({
      key: "DamageDice",
      selector: "weapon-damage",
      damageType: "weapon",
      category: "weapon-base",
      sizeStepDelta: { steps: 1, kind: "effective" },
    }).rule!;

    if (enlarge.key === "DamageDice" && leadBlades.key === "DamageDice" && impact.key === "DamageDice") {
      // Lead Blades + Impact (two effective increases) do NOT stack; Enlarge (actual) + Lead Blades (effective) DO stack (+2 steps)
      const res = evaluateDamageDice([enlarge, leadBlades, impact], EMPTY_CTX, {});
      expect(res.actualSizeSteps).toBe(1);
      expect(res.effectiveSizeSteps).toBe(1);
      expect(res.totalSizeSteps).toBe(2);
      expect(stepDamageDie("1d8", res.totalSizeSteps)).toBe("2d6");
    }
  });

  it("8. CriticalSpec: validates rules and blocks Keen + Improved Critical stacking", () => {
    const keen = validateRuleElement({
      key: "CriticalSpec",
      selector: "weapon-attack",
      label: "Keen",
      threatExpansionSource: "keen",
      threatRangeMultiplier: 2,
    });
    const impCrit = validateRuleElement({
      key: "CriticalSpec",
      selector: "weapon-attack",
      label: "Improved Critical",
      threatExpansionSource: "improved-critical",
      threatRangeMultiplier: 2,
      confirmBonus: 4,
    });
    expect(keen.valid).toBe(true);
    expect(impCrit.valid).toBe(true);

    expect(validateRuleElement({
      key: "CriticalSpec",
      selector: "weapon-attack",
      threatRangeMultiplier: 3,
    }).valid).toBe(false);

    if (keen.rule?.key === "CriticalSpec" && impCrit.rule?.key === "CriticalSpec") {
      // Scimitar 18-20/x2 -> doubled once to 15-20/x2 (NOT 9-20!)
      const res = evaluateCriticalSpec([keen.rule, impCrit.rule], 18, 2, EMPTY_CTX, {});
      expect(res.threatRangeMultiplier).toBe(2);
      expect(res.effectiveThreatMin).toBe(15);
      expect(res.confirmBonus).toBe(4);
      expect(res.shadowedThreatExpansions).toHaveLength(1);
    }
  });

  it("9. ResistanceDR: validates schemas and enforces DR AND/OR, +1..+5 bypass, Vulnerability +50%, and Hardness", () => {
    const drGoodAndSilver = validateRuleElement({
      key: "ResistanceDR",
      kind: "dr",
      value: 15,
      bypass: { logic: "and", traits: ["good", "alchemicalSilver"] },
    });
    const erFire = validateRuleElement({
      key: "ResistanceDR",
      kind: "energy-resistance",
      value: 10,
      energyTypes: ["fire"],
    });
    const vulnCold = validateRuleElement({
      key: "ResistanceDR",
      kind: "vulnerability",
      energyTypes: ["cold"],
    });
    const hardness10 = validateRuleElement({
      key: "ResistanceDR",
      kind: "hardness",
      value: 10,
    });
    expect(drGoodAndSilver.valid).toBe(true);
    expect(erFire.valid).toBe(true);
    expect(vulnCold.valid).toBe(true);
    expect(hardness10.valid).toBe(true);

    // Malformed: AND bypass with empty traits; energy-resistance missing energyTypes
    expect(validateRuleElement({
      key: "ResistanceDR",
      kind: "dr",
      value: 10,
      bypass: { logic: "and", traits: [] },
    }).valid).toBe(false);
    expect(validateRuleElement({
      key: "ResistanceDR",
      kind: "energy-resistance",
      value: 10,
    }).valid).toBe(false);

    if (
      drGoodAndSilver.rule?.key === "ResistanceDR"
      && erFire.rule?.key === "ResistanceDR"
      && vulnCold.rule?.key === "ResistanceDR"
    ) {
      const defenses = evaluateResistanceDR(
        [drGoodAndSilver.rule, erFire.rule, vulnCold.rule],
        EMPTY_CTX,
        {},
      );

      // Non-magical silver dagger does NOT bypass DR 15/good and silver (fixes RE-008!)
      const silverOnly = resolveIncomingDamage(defenses, [
        { amount: 25, damageType: "piercing", traits: ["alchemicalSilver"], enhancementBonus: 0 },
      ]);
      expect(silverOnly.totalDamage).toBe(10);
      expect(silverOnly.instances[0]!.drAbsorbed).toBe(15);

      // +5 weapon bypasses both silver (+3) and good (+5)
      const plusFive = resolveIncomingDamage(defenses, [
        { amount: 25, damageType: "piercing", enhancementBonus: 5 },
      ]);
      expect(plusFive.totalDamage).toBe(25);
      expect(plusFive.instances[0]!.drAbsorbed).toBe(0);

      // Vulnerability +50% on cold (fixes RE-001!)
      const coldHit = resolveIncomingDamage(defenses, [
        { amount: 20, damageType: "cold" },
      ]);
      expect(coldHit.totalDamage).toBe(30);
      expect(coldHit.instances[0]!.vulnerabilityBonus).toBe(10);

      // Energy resistance on fire
      const fireHit = resolveIncomingDamage(defenses, [
        { amount: 22, damageType: "fire" },
      ]);
      expect(fireHit.totalDamage).toBe(12);
    }

    if (hardness10.rule?.key === "ResistanceDR") {
      const hardDef = evaluateResistanceDR([hardness10.rule], EMPTY_CTX, {});
      // Hardness applies to untyped damage (RE-019)
      expect(resolveIncomingDamage(hardDef, [{ amount: 18, damageType: "untyped" }]).totalDamage).toBe(8);
      // Adamantine bypasses Hardness < 20
      expect(
        resolveIncomingDamage(hardDef, [{ amount: 18, damageType: "slashing", traits: ["adamantine"] }]).totalDamage,
      ).toBe(18);
    }
  });

  it("10. Aura: validates spatial emanations, suppressesMagic tier, and nested inlineRules", () => {
    const valid = validateRuleElement({
      key: "Aura",
      slug: "antimagic-field",
      radiusFt: 10,
      affects: "all",
      suppressesMagic: true,
      effects: [
        {
          inlineRules: [
            { key: "RollOption", domain: "all", option: "self:in-antimagic-field" },
          ],
        },
      ],
      visual: { color: "#4466ff", opacity: 0.25, showToPlayers: true },
    });
    expect(valid.valid).toBe(true);
    expect(valid.rule?.specificityTier).toBe(SpecificityTier.EXPLICIT_PROHIBITION_OR_ERRATA);

    expect(validateRuleElement({
      key: "Aura",
      slug: "bad-aura",
      radiusFt: 0,
      affects: "allies",
      effects: [],
    }).valid).toBe(false);

    expect(validateRuleElement({
      key: "Aura",
      slug: "bad-visual",
      radiusFt: 10,
      affects: "allies",
      effects: [],
      visual: { color: "#fff", opacity: 1.5, showToPlayers: true },
    }).valid).toBe(false);
  });

  it("11. PolymorphForm: validates Beast Shape / Wild Shape rules and rejects invalid forms", () => {
    const valid = validateRuleElement({
      key: "PolymorphForm",
      subschoolTag: "beast-shape",
      formName: "Dire Tiger",
      targetSize: "lg",
      abilityBonuses: {
        str: { value: 4, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
      },
      naturalArmorBonus: 4,
      reachFt: 10,
      naturalAttacks: [
        { name: "Bite", dice: "2d6", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "mouth" },
      ],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: true,
      suppressNonPolymorphSizeSpells: true,
    });
    expect(valid.valid).toBe(true);

    expect(validateRuleElement({
      key: "PolymorphForm",
      subschoolTag: "not-polymorph",
      formName: "Blob",
      targetSize: "lg",
      abilityBonuses: {},
      meldGearPolicy: "keep-all",
    }).valid).toBe(false);
  });

  it("12. SpellEffectLink: validates Personal-range guard and Shadow Magic reality scaling", () => {
    const shadowLink = validateRuleElement({
      key: "SpellEffectLink",
      inlineEffect: {
        name: "Shadow Evocation",
        subType: "figment",
        rules: [
          { key: "FlatModifier", selector: "ac", value: 4, bonusType: "shield" },
        ],
      },
      targetScope: "self",
      applyOn: "cast",
      personalRangeGuard: true,
      duration: { formula: "@level", units: "minute" },
      shadowMagic: {
        spellKey: "shadow_evocation",
        baseReality: 0.2,
        allowSolidShadows: true,
      },
    });
    expect(shadowLink.valid).toBe(true);

    // Missing both effectUuid and inlineEffect rejected
    expect(validateRuleElement({
      key: "SpellEffectLink",
      targetScope: "self",
      applyOn: "cast",
      duration: { formula: "1", units: "round" },
    }).valid).toBe(false);

    if (shadowLink.rule?.key === "SpellEffectLink") {
      // Personal-range guard blocks targeting an ally
      const blocked = evaluateSpellEffectLink(shadowLink.rule, EMPTY_CTX, { level: 10 }, { targetIsSelf: false });
      expect(blocked?.blocked).toBe(true);
      expect(blocked?.blockReason).toBe("personal-range-non-self");

      // Self cast with Solid Shadows (+20% -> 40% reality)
      const allowed = evaluateSpellEffectLink(
        shadowLink.rule,
        EMPTY_CTX,
        { level: 10 },
        { targetIsSelf: true, solidShadowsActive: true },
      );
      expect(allowed?.blocked).toBe(false);
      expect(allowed?.durationValue).toBe(10);
      expect(allowed?.shadowReality).toBe(0.4);
    }
  });

  it("13. ActionTrigger: validates Swashbuckler Parry preconditions (allows Rapier, blocks Longbow)", () => {
    const parry = validateRuleElement({
      key: "ActionTrigger",
      label: "Opportune Parry and Riposte",
      event: "on-attack-roll",
      actionCost: "immediate",
      weaponPreconditions: {
        meleeOnly: true,
        handedness: ["light", "1h"],
        damageTypes: ["piercing"],
      },
      resourceCost: { poolTag: "panache", amount: 1 },
      outcome: {
        kind: "prompt-reaction",
        promptLabel: "Opportune Parry",
        opposedRoll: "attack",
        onSuccess: "negate-attack",
      },
    });
    expect(parry.valid).toBe(true);

    expect(validateRuleElement({
      key: "ActionTrigger",
      event: "on-coffee-break",
      actionCost: "free",
      outcome: { kind: "apply-damage", formula: "1d6", damageType: "fire" },
    }).valid).toBe(false);

    if (parry.rule?.key === "ActionTrigger") {
      // Longbow is blocked!
      const longbow = evaluateActionTriggers([parry.rule], "on-attack-roll", EMPTY_CTX, {
        weapon: { isMelee: false, handedness: "2h", damageTypes: ["piercing"] },
        resourcePools: { panache: 2 },
      });
      expect(longbow).toHaveLength(0);

      // Rapier with Panache fires!
      const rapier = evaluateActionTriggers([parry.rule], "on-attack-roll", EMPTY_CTX, {
        weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
        resourcePools: { panache: 2 },
      });
      expect(rapier).toHaveLength(1);

      // Rapier with 0 Panache blocked!
      const noPanache = evaluateActionTriggers([parry.rule], "on-attack-roll", EMPTY_CTX, {
        weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
        resourcePools: { panache: 0 },
      });
      expect(noPanache).toHaveLength(0);
    }
  });

  it("14. MetamagicModifier: validates rules, slot <= 9 cap, reducer floor >= 0, and Quicken swift override", () => {
    const empower = validateRuleElement({
      key: "MetamagicModifier",
      metamagicId: "empower",
      slotLevelAdjust: 2,
      spontaneousCastingTime: "full-round",
      effects: { damageDiceMultiplier: 1.5 },
    });
    const quicken = validateRuleElement({
      key: "MetamagicModifier",
      metamagicId: "quicken",
      slotLevelAdjust: 4,
      spontaneousCastingTime: "swift",
      effects: {},
    });
    expect(empower.valid).toBe(true);
    expect(quicken.valid).toBe(true);

    expect(validateRuleElement({
      key: "MetamagicModifier",
      metamagicId: "too-big",
      slotLevelAdjust: 10,
      effects: {},
    }).valid).toBe(false);

    if (empower.rule?.key === "MetamagicModifier" && quicken.rule?.key === "MetamagicModifier") {
      // Spontaneous Empower Fireball (L3 + 2 - 1 Magical Lineage = L4, full-round)
      const spontEmp = evaluateMetamagicModifiers([empower.rule], 3, EMPTY_CTX, {
        isSpontaneous: true,
        slotLevelReduction: 1,
      });
      expect(spontEmp.effectiveSpellLevel).toBe(4);
      expect(spontEmp.exceedsMaxSpellSlot).toBe(false);
      expect(spontEmp.castingTime).toBe("full-round");
      expect(spontEmp.damageDiceMultiplier).toBe(1.5);

      // Reducer floor >= 0: reduction 5 cannot drop below base spell level
      const floored = evaluateMetamagicModifiers([empower.rule], 3, EMPTY_CTX, {
        slotLevelReduction: 5,
      });
      expect(floored.netSlotAdjust).toBe(0);
      expect(floored.effectiveSpellLevel).toBe(3);

      // Quicken overrides spontaneous full-round casting to swift; L6 + 4 = L10 exceeds slot cap!
      const quickenedTooHigh = evaluateMetamagicModifiers([empower.rule, quicken.rule], 6, EMPTY_CTX, {
        isSpontaneous: true,
      });
      expect(quickenedTooHigh.castingTime).toBe("swift");
      expect(quickenedTooHigh.effectiveSpellLevel).toBe(12);
      expect(quickenedTooHigh.exceedsMaxSpellSlot).toBe(true);
    }
  });
});
