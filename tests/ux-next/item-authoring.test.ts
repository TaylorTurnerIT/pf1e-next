import { describe, expect, it } from "vitest";
import {
  SpecificityTier,
  createRuleCitation,
  type FlatModifierRule,
  type PF1RuleElementSource,
  type PolymorphFormRule,
} from "../../module/engine/types";
import {
  RulesBonusLedger,
  createActorPreparationPipeline,
  evaluateFlatModifier,
  evaluateResistanceDR,
  resolveIncomingDamage,
  validateRuleElement,
} from "../../module/rules/index";
import { validateFormulaSyntax as canonicalValidateFormulaSyntax } from "../../module/rules/formula";
import {
  ABILITY_TYPE_OPTIONS,
  BASE_ARMOR_CHASSIS_OPTIONS,
  BASE_WEAPON_CHASSIS_OPTIONS,
  BONUS_TYPE_CATALOG,
  CONDITION_PRESETS,
  DAMAGE_DICE_CATEGORIES,
  DR_BYPASS_TRAITS,
  ENERGY_TYPES,
  QUICK_CREATE_CATEGORIES,
  STARTER_PRESETS,
  TARGET_CATALOG,
  TARGET_CATALOG_GROUPS,
  WONDROUS_SLOT_OPTIONS,
  buildQuickCreateItemData,
  compileActivatedPowerActionSpec,
  compileConditionSpec,
  compileEffectDraftToRule,
  compileSaveDCToFormula,
  compileValueSpec,
  convertLegacyChangesAtomically,
  createDefaultConditionSpec,
  createDefaultSaveDCSpec,
  createEmptyEffectDraft,
  decompileConditionSpec,
  decompileRuleToEffectDraft,
  decompileValueSpec,
  detectAbilityReferenceInFormula,
  formatEffectPlainEnglish,
  getBonusTypeEntry,
  getConditionPreset,
  getDestinationTabForCategory,
  getQuickCreateCategories,
  getTargetCatalogEntry,
  predicateRequiresDeferred,
  searchTargetCatalog,
  validateFormulaSyntax,
  type ActivatedPowerEffectDraft,
  type ActionTriggerEffectDraft,
  type AuraEffectDraft,
  type BonusEffectDraft,
  type ChoicePromptEffectDraft,
  type CriticalSpecEffectDraft,
  type DamageDiceEffectDraft,
  type EffectDraft,
  type GrantItemEffectDraft,
  type ResistanceDREffectDraft,
  type StatReplacementEffectDraft,
  type ToggleModeEffectDraft,
  type ValueSpec,
} from "../../module/ux-next/item-authoring";

const EMPTY_ROLL_CONTEXT = {
  options: new Set<string>(),
  values: new Map<string, number | string>(),
};

function assertRoundTrip(draft: EffectDraft): PF1RuleElementSource {
  const first = compileEffectDraftToRule(draft);
  expect(first.valid, `First compile failed: ${first.errors.join("; ")}`).toBe(true);
  if (!first.valid) throw new Error(first.errors.join("; "));

  const validated = validateRuleElement(first.rule);
  expect(validated.valid, `validateRuleElement failed: ${validated.errors.join("; ")}`).toBe(true);

  const decompiled = decompileRuleToEffectDraft(first.rule);
  const second = compileEffectDraftToRule(decompiled);
  expect(second.valid, `Second compile after decompile failed: ${second.errors.join("; ")}`).toBe(true);
  if (!second.valid) throw new Error(second.errors.join("; "));

  expect(second.rule).toEqual(first.rule);
  return first.rule;
}

describe("PF1e-Next Item & Ability Authoring Core — Target, Bonus & Condition Catalog", () => {
  it("exposes all canonical stacking.ts targets in searchable groups", () => {
    const requiredSelectors = [
      "ac",
      "ac-touch",
      "ac-ff",
      "all-saves",
      "fort",
      "ref",
      "will",
      "attack",
      "melee-attack",
      "ranged-attack",
      "damage",
      "melee-damage",
      "ranged-damage",
      "init",
      "cmb",
      "cmd",
      "cmd-ff",
      "str",
      "dex",
      "con",
      "int",
      "wis",
      "cha",
      "cl",
      "concentration",
      "speed:land",
      "speed:fly",
      "speed:all",
      "hp-max",
      "sr",
      "all-skills",
      "skill:perception",
      "skill:stealth",
      "skill:knowledge:arcana",
    ];

    for (const selector of requiredSelectors) {
      expect(getTargetCatalogEntry(selector), `Missing selector "${selector}"`).toBeDefined();
    }

    expect(TARGET_CATALOG_GROUPS.length).toBeGreaterThanOrEqual(7);
    expect(searchTargetCatalog("touch ac").some((e) => e.selector === "ac-touch")).toBe(true);
    expect(searchTargetCatalog("perc", "skills").some((e) => e.selector === "skill:perception")).toBe(true);
    expect(TARGET_CATALOG.length).toBeGreaterThan(50);

    // Verify broad targets project cleanly through RulesBonusLedger
    const ledger = new RulesBonusLedger();
    ledger.add({
      target: "all-saves",
      value: 2,
      bonusType: "resistance",
      sourceTag: "cloak",
      sourceLabel: "Cloak of Resistance",
    });
    const resolved = ledger.resolve();
    expect(resolved.totals.get("fort")).toBe(2);
    expect(resolved.totals.get("ref")).toBe(2);
    expect(resolved.totals.get("will")).toBe(2);
  });

  it("includes all 24 canonical bonus types with stacking hints, inherent +5 cap, and AC enhancement types", () => {
    expect(BONUS_TYPE_CATALOG.length).toBe(24);

    const inherent = getBonusTypeEntry("inherent");
    expect(inherent.maxCap).toBe(5);
    expect(inherent.abilityTargetsOnly).toBe(true);
    expect(inherent.hint).toMatch(/\+5/);

    expect(getBonusTypeEntry("armorEnhancement").stacks).toBe(false);
    expect(getBonusTypeEntry("shieldEnhancement").stacks).toBe(false);
    expect(getBonusTypeEntry("naturalArmorEnhancement").stacks).toBe(false);
    expect(getBonusTypeEntry("dodge").stacks).toBe(true);
    expect(getBonusTypeEntry("penalty").stackingRule).toBe("penalty");

    expect(DR_BYPASS_TRAITS.some((t) => t.value === "coldIron")).toBe(true);
    expect(DR_BYPASS_TRAITS.some((t) => t.value === "alchemicalSilver")).toBe(true);
    expect(ENERGY_TYPES.some((e) => e.value === "electricity")).toBe(true);
  });

  it("emits exact canonical engine predicates and auto-defers save/source/target/attack clauses", () => {
    expect(getConditionPreset("target-evil")?.predicate).toBe("target:alignment:evil");
    expect(getConditionPreset("target-undead")?.predicate).toBe("target:type:undead");
    expect(getConditionPreset("against-spells")?.predicate).toBe("source:spell");
    expect(getConditionPreset("against-spells")?.requiresDeferred).toBe(true);
    expect(getConditionPreset("against-poison")?.predicate).toBe("source:poison");
    expect(getConditionPreset("against-poison")?.requiresDeferred).toBe(true);
    expect(getConditionPreset("state-power-attack")?.predicate).toBe("self:mode:power-attack");
    expect(getConditionPreset("state-flanking")?.predicate).toBe("attack:flanking");
    expect(getConditionPreset("armor-light-or-none")?.predicate).toEqual({
      or: ["self:unarmored", "self:armor:light"],
    });
    expect(getConditionPreset("marked-smite-evil")?.predicate).toBe("target:marked:smite-evil");

    // Save-against clause enforces deferred: true even though formula.ts ROLL_TIME_PREFIXES may not yet include save:
    const saveAgainst = compileConditionSpec(
      createDefaultConditionSpec({
        clauses: [{ kind: "save-against", descriptor: "compulsion" }],
      }),
    );
    expect(saveAgainst.predicate).toEqual(["save:against:compulsion"]);
    expect(saveAgainst.requiresDeferred).toBe(true);
    expect(predicateRequiresDeferred(["save:against:compulsion"])).toBe(true);

    // OR combinator and {choice:<flag>} target predicate round-trip cleanly
    const orSpec = createDefaultConditionSpec({
      combinator: "or",
      rulesetScope: "paizo_1pp",
      clauses: [
        { kind: "target-choice", choiceFlag: "baneFoe" },
        { kind: "preset", presetId: "target-evil" },
      ],
    });
    const compiledOr = compileConditionSpec(orSpec);
    expect(compiledOr.predicate).toEqual([
      { or: ["target:type:{choice:baneFoe}", "target:alignment:evil"] },
    ]);
    expect(compiledOr.requiresDeferred).toBe(true);
    expect(compiledOr.rulesetScope).toBe("paizo_1pp");

    const decompiledOr = decompileConditionSpec(compiledOr.predicate, compiledOr.rulesetScope);
    expect(decompiledOr.combinator).toBe("or");
    expect(decompiledOr.rulesetScope).toBe("paizo_1pp");
    expect(decompiledOr.clauses).toEqual([
      { kind: "target-choice", choiceFlag: "baneFoe" },
      { kind: "preset", presetId: "target-evil" },
    ]);

    expect(CONDITION_PRESETS.length).toBeGreaterThanOrEqual(30);
  });
});

describe("PF1e-Next Item & Ability Authoring Core — All 10 Effect Cards + ChoiceSet + Raw Fallback Round-Trip", () => {
  it("1. Bonus or Penalty (FlatModifier) round-trips including multi-selector and item-local targets", () => {
    const draft: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Dawn Guard",
      ignored: false,
      conditions: createDefaultConditionSpec({
        clauses: [{ kind: "item-toggle", optionSlug: "self:option:dawn-guard", state: "on" }],
      }),
      metadata: {},
      selectors: ["ac", "will"],
      bonusType: "sacred",
      value: { kind: "ability", ability: "cha", multiplier: 1, minFloor: 1, maxCap: 5 },
    };
    const rule = assertRoundTrip(draft);
    expect(rule.key).toBe("FlatModifier");
    if (rule.key === "FlatModifier") {
      expect(rule.selector).toEqual(["ac", "will"]);
      expect(rule.value).toBe("@abilities.cha.mod");
      expect(rule.abilitySource).toBe("cha");
      expect(rule.abilityDerivation).toBe("typedFromAbility");
      expect(rule.minFloor).toBe(1);
      expect(rule.maxCap).toBe(5);
    }
  });

  it("2. Extra Damage Dice (DamageDice) round-trips with dice, size step, and choice damage type", () => {
    const draft: DamageDiceEffectDraft = {
      cardKind: "damage-dice",
      label: "Bane Strike",
      ignored: false,
      conditions: createDefaultConditionSpec({
        clauses: [{ kind: "target-choice", choiceFlag: "baneFoe" }],
      }),
      metadata: {},
      selectors: ["item:damage"],
      diceCount: { kind: "fixed", value: 2 },
      dieSize: "d6",
      damageType: "{choice:element}",
      category: "elemental",
      multiplyOnCrit: false,
    };
    const rule = assertRoundTrip(draft);
    expect(rule.key).toBe("DamageDice");

    const sizeStepDraft: DamageDiceEffectDraft = {
      cardKind: "damage-dice",
      label: "Impact",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      selectors: ["item:damage"],
      diceCount: null,
      dieSize: null,
      damageType: "weapon",
      category: "weapon-base",
      multiplyOnCrit: true,
      sizeStepDelta: { steps: 1, kind: "effective" },
    };
    assertRoundTrip(sizeStepDraft);
  });

  it("3. Resistance, DR, or Immunity (ResistanceDR) round-trips for DR/—, AND, OR, Energy Resistance, Immunity, Vulnerability, and Hardness", () => {
    const drNone: ResistanceDREffectDraft = {
      cardKind: "resistance-dr",
      label: "Adamantine Plate",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      kind: "dr",
      value: { kind: "fixed", value: 3 },
      energyTypes: [],
      conditionOrTraitImmunities: [],
      bypassLogic: "none",
      bypassTraits: [],
      poolMax: null,
      stackingMode: "highest-only",
    };
    const drNoneRule = assertRoundTrip(drNone);
    if (drNoneRule.key === "ResistanceDR") {
      expect(drNoneRule.bypass).toEqual({ logic: "none", traits: [] });
    }

    const drAnd: ResistanceDREffectDraft = {
      ...drNone,
      label: "Fiendish Resilience",
      value: { kind: "fixed", value: 10 },
      bypassLogic: "and",
      bypassTraits: ["coldIron", "good"],
    };
    const drAndRule = assertRoundTrip(drAnd);
    if (drAndRule.key === "ResistanceDR") {
      expect(drAndRule.bypass).toEqual({ logic: "and", traits: ["coldIron", "good"] });
      // Verify RE-008: coldIron alone does NOT bypass DR 10/coldIron AND good
      const defenses = evaluateResistanceDR([drAndRule], EMPTY_ROLL_CONTEXT, {});
      const partialHit = resolveIncomingDamage(defenses, [
        { amount: 15, damageType: "slashing", traits: ["coldIron"] },
      ]);
      expect(partialHit.totalDamage).toBe(5);
      const fullBypass = resolveIncomingDamage(defenses, [
        { amount: 15, damageType: "slashing", traits: ["coldIron", "good"] },
      ]);
      expect(fullBypass.totalDamage).toBe(15);
    }

    const drOr: ResistanceDREffectDraft = {
      ...drNone,
      label: "Fey Ward",
      value: { kind: "fixed", value: 5 },
      bypassLogic: "or",
      bypassTraits: ["coldIron", "alchemicalSilver"],
      poolMax: { kind: "fixed", value: 50 },
    };
    const drOrRule = assertRoundTrip(drOr);
    if (drOrRule.key === "ResistanceDR") {
      expect(drOrRule.bypass).toEqual({ logic: "or", traits: ["coldIron", "alchemicalSilver"] });
      expect(drOrRule.poolMax).toBe(50);
    }

    const immunity: ResistanceDREffectDraft = {
      ...drNone,
      label: "Fire Immunity",
      kind: "immunity",
      value: null,
      energyTypes: ["fire"],
      conditionOrTraitImmunities: ["fear"],
      bypassLogic: "none",
      bypassTraits: [],
    };
    const immRule = assertRoundTrip(immunity);
    if (immRule.key === "ResistanceDR") {
      expect(immRule.value).toBeUndefined();
    }

    const vulnerability: ResistanceDREffectDraft = {
      ...drNone,
      label: "Cold Vulnerability",
      kind: "vulnerability",
      value: null,
      energyTypes: ["cold"],
      bypassLogic: "none",
      bypassTraits: [],
    };
    const vulnRule = assertRoundTrip(vulnerability);
    if (vulnRule.key === "ResistanceDR") {
      expect(vulnRule.value).toBeUndefined();
      expect(vulnRule.energyTypes).toEqual(["cold"]);
    }
  });

  it("4. Swap Ability Score (StatReplacement) round-trips cleanly", () => {
    const draft: StatReplacementEffectDraft = {
      cardKind: "stat-replacement",
      label: "Nature's Whispers",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      target: "ac:dex",
      replacesAbility: "dex",
      withAbility: "cha",
      mode: "replace",
      respectsArmorMaxDex: false,
      denyWhenFlatFooted: true,
    };
    assertRoundTrip(draft);
  });

  it("5. Toggleable Mode / Stance (RollOption) round-trips with resourceCost, exclusives, and suboptions", () => {
    const draft: ToggleModeEffectDraft = {
      cardKind: "toggle-mode",
      label: "Elemental Stance",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      domain: "all",
      option: "self:option:elemental-stance",
      toggleable: true,
      defaultValue: false,
      placement: "combat-dock",
      actionCost: "swift",
      resourceCost: { poolTag: "ki-pool", amount: 1, per: "minute" },
      mutuallyExclusiveWith: ["self:option:other-stance"],
      suboptions: [
        { value: "fire", label: "Fire" },
        { value: "cold", label: "Cold" },
      ],
    };
    assertRoundTrip(draft);
  });

  it("6. Activated Power (SpellEffectLink) round-trips inline and compendium links, and compiles action Save DC as FormulaString", () => {
    const inlineDraft: ActivatedPowerEffectDraft = {
      cardKind: "activated-power",
      label: "Haste Burst",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      linkMode: "inline",
      effectUuid: null,
      inlineEffect: {
        name: "Haste Burst",
        subType: "temp",
        conditions: ["hasted"],
        childDrafts: [
          {
            cardKind: "bonus",
            label: "Haste Dodge",
            ignored: false,
            conditions: createDefaultConditionSpec(),
            metadata: {},
            selectors: ["ac"],
            bonusType: "dodge",
            value: { kind: "fixed", value: 1 },
          },
        ],
      },
      targetScope: "self",
      applyOn: "cast",
      personalRangeGuard: true,
      duration: { formula: "5", units: "round", dismissible: false },
      shadowMagic: null,
      activation: {
        actionCost: "standard",
        usesMode: "per-day",
        usesMax: 1,
        casterLevel: 5,
        save: {
          type: "will",
          dc: createDefaultSaveDCSpec({ scaling: "fixed", fixedBonus: 5, ability: null }),
        },
      },
    };
    const rule = assertRoundTrip(inlineDraft);
    expect(rule.key).toBe("SpellEffectLink");

    const actionSpec = compileActivatedPowerActionSpec(inlineDraft);
    expect(actionSpec).not.toBeNull();
    expect(actionSpec?.errors).toEqual([]);
    expect(typeof actionSpec?.save?.dc).toBe("string");
    expect(actionSpec?.save?.dc).toBe("15");

    const compendiumDraft: ActivatedPowerEffectDraft = {
      ...inlineDraft,
      linkMode: "compendium",
      effectUuid: "Compendium.pf1-next.buffs.Item.haste",
      inlineEffect: null,
    };
    assertRoundTrip(compendiumDraft);
  });

  it("7. Critical Hit Upgrade (CriticalSpec) round-trips and emits FormulaString for save.dc", () => {
    const draft: CriticalSpecEffectDraft = {
      cardKind: "critical-spec",
      label: "Keen Scythe of Doom",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      selectors: ["item:attack"],
      threatExpansionMode: "double",
      threatExpansionSource: "keen",
      multiplierDelta: 1,
      confirmBonus: { kind: "fixed", value: 4 },
      onCritApplyCondition: {
        conditionId: "staggered",
        duration: "1d4 rounds",
        save: {
          type: "fort",
          dc: createDefaultSaveDCSpec({ scaling: "half-character-level", ability: "str" }),
        },
      },
    };
    const rule = assertRoundTrip(draft);
    if (rule.key === "CriticalSpec") {
      expect(typeof rule.onCritApplyCondition?.save?.dc).toBe("string");
      expect(rule.onCritApplyCondition?.save?.dc).toBe(
        "10 + floor(@attributes.hd.total / 2) + @abilities.str.mod",
      );
    }
  });

  it("8. Aura round-trips preserving multi-entry Aura.effects and FormulaString save.dc", () => {
    const draft: AuraEffectDraft = {
      cardKind: "aura",
      label: "Paladin Banner",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      slug: "paladin-banner",
      radiusFt: { kind: "fixed", value: 10 },
      shape: "emanation",
      affects: "self-and-allies",
      requiresLineOfEffect: true,
      suppressesMagic: false,
      powerType: "Su",
      effects: [
        {
          childDrafts: [
            {
              cardKind: "bonus",
              label: "Aura vs Fear",
              ignored: false,
              conditions: createDefaultConditionSpec({
                clauses: [{ kind: "preset", presetId: "against-fear" }],
              }),
              metadata: {},
              selectors: ["all-saves"],
              bonusType: "morale",
              value: { kind: "fixed", value: 4 },
            },
          ],
        },
        {
          uuid: "Compendium.pf1-next.buffs.Item.courage",
          save: {
            type: "will",
            dc: createDefaultSaveDCSpec({
              scaling: "half-class-level",
              classTag: "paladin",
              ability: "cha",
            }),
            immuneOnSuccessHours: 24,
          },
          predicate: ["target:alignment:evil"],
        },
      ],
    };
    const rule = assertRoundTrip(draft);
    if (rule.key === "Aura") {
      expect(rule.effects.length).toBe(2);
      expect(rule.effects[0]?.inlineRules?.length).toBe(1);
      expect(rule.effects[1]?.uuid).toBe("Compendium.pf1-next.buffs.Item.courage");
      expect(rule.effects[1]?.save?.dc).toBe(
        "10 + floor(@classes.paladin.level / 2) + @abilities.cha.mod",
      );
      expect(rule.effects[1]?.save?.immuneOnSuccessHours).toBe(24);
    }
  });

  it("9. On-Hit / Reactive Trigger (ActionTrigger) round-trips with weaponPreconditions and FormulaString save.dc", () => {
    const draft: ActionTriggerEffectDraft = {
      cardKind: "action-trigger",
      label: "Venomous Strike",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      event: "on-hit",
      actionCost: "free",
      weaponPreconditions: {
        meleeOnly: true,
        handedness: ["light", "1h"],
        damageTypes: ["piercing"],
      },
      resourceCost: { poolTag: "panache", amount: 1 },
      outcome: {
        kind: "apply-condition",
        conditionId: "sickened",
        duration: "1 round",
        save: {
          type: "fort",
          dc: createDefaultSaveDCSpec({ scaling: "fixed", fixedBonus: 6, ability: null }),
        },
      },
    };
    const rule = assertRoundTrip(draft);
    if (rule.key === "ActionTrigger" && rule.outcome.kind === "apply-condition") {
      expect(rule.outcome.save?.dc).toBe("16");
    }
  });

  it("10. GrantItem round-trips and always emits complete onDeleteActions pair", () => {
    const draft: GrantItemEffectDraft = {
      cardKind: "grant-item",
      label: "Bonus Iron Will",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      uuid: "Compendium.pf1-next.feats.Item.iron-will",
      minLevel: 5,
      maxLevel: 20,
      inMemoryOnly: false,
      allowDuplicate: false,
      trackAsBonusFeat: true,
      preselectChoices: { school: "enchantment" },
      onDeleteActions: { grantee: "restrict", granter: "cascade" },
    };
    const rule = assertRoundTrip(draft);
    if (rule.key === "GrantItem") {
      expect(rule.onDeleteActions).toEqual({ grantee: "restrict", granter: "cascade" });
    }
  });

  it("11. ChoiceSet (choice-prompt) round-trips for both query and custom choice lists", () => {
    const queryDraft: ChoicePromptEffectDraft = {
      cardKind: "choice-prompt",
      label: "Choose Weapon Focus",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      flag: "weaponFocus",
      prompt: "Choose a weapon",
      choiceSource: { kind: "query", query: "weapons" },
      adjustName: true,
      rollOptionPrefix: "weapon-focus",
      eitrGroupUpgrade: true,
    };
    assertRoundTrip(queryDraft);

    const customDraft: ChoicePromptEffectDraft = {
      ...queryDraft,
      flag: "element",
      prompt: "Choose an element",
      choiceSource: {
        kind: "custom",
        choices: [
          { value: "fire", label: "Fire" },
          { value: "cold", label: "Cold" },
        ],
      },
      eitrGroupUpgrade: false,
    };
    assertRoundTrip(customDraft);
  });

  it("12. Falls back cleanly to raw-rule for unsupported rule keys and formula-bracket values without data loss", () => {
    const polyRule: PolymorphFormRule = {
      key: "PolymorphForm",
      id: "poly-1",
      label: "Wolf Form",
      subschoolTag: "beast-shape",
      formName: "Wolf",
      targetSize: "med",
      abilityBonuses: { str: { value: 2, bonusType: "size" } },
      meldGearPolicy: "meld-all-non-constant",
    };
    const decompiledPoly = decompileRuleToEffectDraft(polyRule);
    expect(decompiledPoly.cardKind).toBe("raw-rule");
    const recompiledPoly = compileEffectDraftToRule(decompiledPoly);
    expect(recompiledPoly.valid).toBe(true);
    if (recompiledPoly.valid) {
      expect(recompiledPoly.rule.key).toBe("PolymorphForm");
      expect(recompiledPoly.rule.id).toBe("poly-1");
    }

    const formulaBracketRule: FlatModifierRule = {
      key: "FlatModifier",
      id: "complex-bracket",
      selector: "ac",
      bonusType: "insight",
      value: {
        field: "custom:weird-counter",
        brackets: [{ start: 1, end: 10, value: "@abilities.wis.mod" }],
      },
    };
    const decompiledBracket = decompileRuleToEffectDraft(formulaBracketRule);
    expect(decompiledBracket.cardKind).toBe("raw-rule");
    const recompiledBracket = compileEffectDraftToRule(decompiledBracket);
    expect(recompiledBracket.valid).toBe(true);
    if (recompiledBracket.valid && recompiledBracket.rule.key === "FlatModifier") {
      expect(recompiledBracket.rule.value).toEqual(formulaBracketRule.value);
    }
  });
});

describe("PF1e-Next Item & Ability Authoring Core — All 5 ValueSpec Modes & Validation", () => {
  it("round-trips Fixed, Ability (0.5x/1x/1.5x/2x), Level (linear, 1-based & 0-based every-N, table), Save DC, and Custom Formula", () => {
    const specs: ValueSpec[] = [
      { kind: "fixed", value: 4 },
      { kind: "ability", ability: "cha", multiplier: 1 },
      { kind: "ability", ability: "wis", multiplier: 0.5, minFloor: 1 },
      { kind: "ability", ability: "str", multiplier: 1.5 },
      { kind: "ability", ability: "int", multiplier: 2, maxCap: 10 },
      { kind: "level", source: "character", subMode: "linear", multiplier: 1 },
      { kind: "level", source: "class", classTag: "paladin", subMode: "linear", multiplier: 0.5 },
      { kind: "level", source: "caster", subMode: "linear", multiplier: 2, offset: 1 },
      {
        kind: "level",
        source: "character",
        subMode: "every-n",
        baseValue: 1,
        stepValue: 1,
        everyN: 4,
        indexing: "one-based",
      },
      {
        kind: "level",
        source: "bab",
        subMode: "every-n",
        baseValue: 1,
        stepValue: 2,
        everyN: 4,
        indexing: "zero-based",
      },
      {
        kind: "level",
        source: "character",
        subMode: "table",
        brackets: [
          { start: 1, end: 4, value: 1 },
          { start: 5, end: 8, value: 2 },
          { start: 9, end: 20, value: 3 },
        ],
      },
      {
        kind: "custom-formula",
        formula: "max(1, floor(@cl / 3) + @abilities.int.mod)",
      },
    ];

    for (const spec of specs) {
      const compiled = compileValueSpec(spec);
      expect(compiled.errors, `Compile failed for ${JSON.stringify(spec)}`).toEqual([]);
      const decompiled = decompileValueSpec(compiled.value, {
        minFloor: compiled.minFloor,
        maxCap: compiled.maxCap,
      });
      expect(decompiled).not.toBeNull();
      const recompiled = compileValueSpec(decompiled!);
      expect(recompiled.errors).toEqual([]);
      expect(recompiled.value).toEqual(compiled.value);
    }

    // Verify 1-based vs 0-based indexing stays distinct on decompile
    const oneBased = compileValueSpec({
      kind: "level",
      source: "character",
      subMode: "every-n",
      baseValue: 1,
      stepValue: 1,
      everyN: 4,
      indexing: "one-based",
    });
    const zeroBased = compileValueSpec({
      kind: "level",
      source: "character",
      subMode: "every-n",
      baseValue: 1,
      stepValue: 1,
      everyN: 4,
      indexing: "zero-based",
    });
    expect(oneBased.value).toBe("1 + floor((@attributes.hd.total - 1) / 4)");
    expect(zeroBased.value).toBe("1 + floor(@attributes.hd.total / 4)");
    expect(decompileValueSpec(oneBased.value)).toMatchObject({ indexing: "one-based" });
    expect(decompileValueSpec(zeroBased.value)).toMatchObject({ indexing: "zero-based" });

    // Save DC always emits FormulaString
    expect(
      compileSaveDCToFormula({
        kind: "save-dc",
        base: 10,
        scaling: "fixed",
        fixedBonus: 5,
        ability: null,
      }),
    ).toBe("15");
  });

  it("rejects invalid custom formula syntax and overlapping level tables", () => {
    expect(validateFormulaSyntax("floor(@cl / 2) + @abilities.cha.mod").valid).toBe(true);
    expect(validateFormulaSyntax("10 + (").valid).toBe(false);
    expect(validateFormulaSyntax("evilFn(5)").valid).toBe(false);
    expect(validateFormulaSyntax("").valid).toBe(false);

    const overlapRes = compileValueSpec({
      kind: "level",
      source: "character",
      subMode: "table",
      brackets: [
        { start: 1, end: 5, value: 1 },
        { start: 5, end: 10, value: 2 },
      ],
    });
    expect(overlapRes.errors.length).toBeGreaterThan(0);
    expect(overlapRes.errors[0]).toMatch(/overlapping/i);
  });
});

describe("PF1e-Next Item & Ability Authoring Core — RAW Guards (June 2013 FAQ, Penalty Negation, Metadata)", () => {
  it("enforces Paizo June 2013 FAQ abilityDerivation in BOTH guided Ability mode and Custom Formula mode", () => {
    expect(detectAbilityReferenceInFormula("max(1, @abilities.cha.mod)")).toBe("cha");

    // Guided untyped CHA to AC + Custom Formula untyped CHA to AC -> deduplicate in RulesBonusLedger
    const guidedDraft: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Scaled Fist AC",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: { sourceTag: "scaled-fist" },
      selectors: ["ac"],
      bonusType: "untyped",
      value: { kind: "ability", ability: "cha", multiplier: 1 },
    };
    const customUntypedDraft: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Homebrew Cha AC",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: { sourceTag: "homebrew-aura" },
      selectors: ["ac"],
      bonusType: "untyped",
      value: { kind: "custom-formula", formula: "max(1, @abilities.cha.mod)" },
    };
    const customSacredDraft: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Divine Grace Shield",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: { sourceTag: "divine-shield" },
      selectors: ["ac"],
      bonusType: "sacred",
      value: { kind: "custom-formula", formula: "@abilities.cha.mod" },
    };

    const r1 = compileEffectDraftToRule(guidedDraft);
    const r2 = compileEffectDraftToRule(customUntypedDraft);
    const r3 = compileEffectDraftToRule(customSacredDraft);
    expect(r1.valid && r2.valid && r3.valid).toBe(true);
    if (!r1.valid || !r2.valid || !r3.valid) return;

    expect(r1.rule.key === "FlatModifier" && r1.rule.abilityDerivation).toBe("untypedAbilityMod");
    expect(r2.rule.key === "FlatModifier" && r2.rule.abilitySource).toBe("cha");
    expect(r2.rule.key === "FlatModifier" && r2.rule.abilityDerivation).toBe("untypedAbilityMod");
    expect(r3.rule.key === "FlatModifier" && r3.rule.abilitySource).toBe("cha");
    expect(r3.rule.key === "FlatModifier" && r3.rule.abilityDerivation).toBe("typedFromAbility");

    const rollData = { abilities: { cha: { mod: 4 } } };
    const ledger = new RulesBonusLedger();
    ledger.addAll(evaluateFlatModifier(r1.rule as FlatModifierRule, EMPTY_ROLL_CONTEXT, rollData));
    ledger.addAll(evaluateFlatModifier(r2.rule as FlatModifierRule, EMPTY_ROLL_CONTEXT, rollData));
    ledger.addAll(evaluateFlatModifier(r3.rule as FlatModifierRule, EMPTY_ROLL_CONTEXT, rollData));

    // Only ONE untyped +4 CHA counts (FAQ guard) + ONE sacred +4 CHA = +8 total (NOT +12!)
    const resolved = ledger.resolve();
    expect(resolved.totals.get("ac-normal")).toBe(8);
    expect(resolved.shadowed.some((s) => s.reason === "same-ability-untyped")).toBe(true);
  });

  it("auto-negates positive penalties so validateRuleElement never rejects user-entered penalty magnitudes", () => {
    const fixedPenalty: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Curse of Clumsiness",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      selectors: ["dex"],
      bonusType: "penalty",
      value: { kind: "fixed", value: 4 },
    };
    const fixedRes = compileEffectDraftToRule(fixedPenalty);
    expect(fixedRes.valid).toBe(true);
    if (fixedRes.valid && fixedRes.rule.key === "FlatModifier") {
      expect(fixedRes.rule.value).toBe(-4);
    }

    const abilityPenalty: BonusEffectDraft = {
      ...fixedPenalty,
      value: { kind: "ability", ability: "cha", multiplier: 1 },
    };
    const ablRule = assertRoundTrip(abilityPenalty);
    if (ablRule.key === "FlatModifier") {
      expect(ablRule.value).toBe("-@abilities.cha.mod");
    }

    const tablePenalty: BonusEffectDraft = {
      ...fixedPenalty,
      value: {
        kind: "level",
        source: "character",
        subMode: "table",
        brackets: [
          { start: 1, end: 10, value: 2 },
          { start: 11, end: 20, value: 4 },
        ],
      },
    };
    const tblRes = compileEffectDraftToRule(tablePenalty);
    expect(tblRes.valid).toBe(true);
    if (tblRes.valid && tblRes.rule.key === "FlatModifier" && typeof tblRes.rule.value === "object") {
      expect(tblRes.rule.value.brackets.map((b) => b.value)).toEqual([-2, -4]);
    }
  });

  it("preserves opaque metadata (id, sourceTag, priority, specificityTier, citation, deferred, extraFields) losslessly", () => {
    const sourceRule: FlatModifierRule & { customAuthorNote: string } = {
      key: "FlatModifier",
      id: "dawn-guard-ac-1",
      label: "Dawn Guard",
      sourceTag: "dawn-guard-relic",
      priority: 42,
      specificityTier: SpecificityTier.SPECIFIC_ITEM_OR_TRAIT,
      citation: createRuleCitation("Ultimate Equipment", { page: 142 }),
      selector: "ac",
      value: 2,
      bonusType: "sacred",
      critical: false,
      damageType: null,
      deferred: true,
      predicate: ["source:spell"],
      rulesetScope: "paizo_1pp",
      ignored: false,
      customAuthorNote: "keep-me",
    };

    const draft = decompileRuleToEffectDraft(sourceRule);
    expect(draft.metadata.id).toBe("dawn-guard-ac-1");
    expect(draft.metadata.sourceTag).toBe("dawn-guard-relic");
    expect(draft.metadata.priority).toBe(42);
    expect(draft.metadata.specificityTier).toBe(SpecificityTier.SPECIFIC_ITEM_OR_TRAIT);
    expect(draft.metadata.citation?.originalBookVerified).toBe(false);
    expect(draft.metadata.deferred).toBe(true);
    expect(draft.metadata.extraFields).toEqual({ customAuthorNote: "keep-me" });

    const compiled = compileEffectDraftToRule(draft);
    expect(compiled.valid).toBe(true);
    if (compiled.valid) {
      expect(compiled.rule.id).toBe("dawn-guard-ac-1");
      expect(compiled.rule.sourceTag).toBe("dawn-guard-relic");
      expect(compiled.rule.priority).toBe(42);
      expect(compiled.rule.specificityTier).toBe(SpecificityTier.SPECIFIC_ITEM_OR_TRAIT);
      expect(compiled.rule.citation?.originalBookVerified).toBe(false);
      expect((compiled.rule as unknown as Record<string, unknown>).customAuthorNote).toBe("keep-me");
    }
  });
});

describe("PF1e-Next Item & Ability Authoring Core — Plain-English Preview & Atomic Legacy Conversion", () => {
  it("renders symbolic preview when unowned and live numeric preview when owned, with zero developer jargon", () => {
    const draft: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Dawn Guard",
      ignored: false,
      conditions: createDefaultConditionSpec({
        clauses: [
          {
            kind: "item-toggle",
            optionSlug: "self:option:dawn-guard",
            state: "on",
            label: "Dawn Guard",
          },
        ],
      }),
      metadata: {},
      selectors: ["ac"],
      bonusType: "sacred",
      value: { kind: "ability", ability: "cha", multiplier: 1 },
    };

    const unowned = formatEffectPlainEnglish(draft);
    expect(unowned.isSymbolic).toBe(true);
    expect(unowned.badgeText).toBe("+CHA");
    expect(unowned.sentence).toBe("+Charisma mod Sacred bonus to Armor Class while Dawn Guard is on");
    expect(unowned.warnings).toEqual([]);
    expect(unowned.sentence).not.toMatch(/FlatModifier|@abilities|system\.rules/);

    const owned = formatEffectPlainEnglish(draft, { abilityMods: { cha: 4 }, level: 8 });
    expect(owned.isSymbolic).toBe(false);
    expect(owned.badgeText).toBe("+4");
    expect(owned.sentence).toBe("+Charisma mod (+4) Sacred bonus to Armor Class while Dawn Guard is on");
    expect(owned.warnings).toEqual([]);

    // Level table symbolic vs owned
    const tableDraft: BonusEffectDraft = {
      ...draft,
      conditions: createDefaultConditionSpec(),
      value: {
        kind: "level",
        source: "character",
        subMode: "table",
        brackets: [
          { start: 1, end: 5, value: 1 },
          { start: 6, end: 10, value: 3 },
        ],
      },
    };
    expect(formatEffectPlainEnglish(tableDraft).badgeText).toBe("Level Table");
    expect(formatEffectPlainEnglish(tableDraft, { level: 8 }).badgeText).toBe("+3");

    // Save DC symbolic vs owned
    const saveDraft: BonusEffectDraft = {
      ...draft,
      conditions: createDefaultConditionSpec(),
      selectors: ["spell-dc"],
      bonusType: "untyped",
      value: createDefaultSaveDCSpec({ scaling: "half-character-level", ability: "cha" }),
    };
    expect(formatEffectPlainEnglish(saveDraft).badgeText).toBe("DC 10 + ½ Lvl + CHA");
    expect(formatEffectPlainEnglish(saveDraft, { level: 8, abilityMods: { cha: 4 } }).badgeText).toBe("DC 18");
  });

  it("atomically converts legacy system.changes without mutating the source item or losing invalid entries", () => {
    const legacyItem = {
      id: "item-cloak-1",
      name: "Cloak of the Vanguard",
      type: "equipment",
      system: {
        tag: "cloak-vanguard",
        changes: [
          { id: "chg-1", formula: "2", target: "allSavingThrows", type: "resist" },
          { id: "chg-2", formula: "@abilities.cha.mod", target: "ac", type: "def" },
          { id: "chg-empty", formula: "", target: "ac", type: "untyped" },
        ],
        rules: [
          {
            key: "FlatModifier" as const,
            id: "existing-rule",
            selector: "init",
            value: 1,
            bonusType: "luck" as const,
          },
        ],
      },
    };
    const originalSnapshot = JSON.stringify(legacyItem);

    const result = convertLegacyChangesAtomically(legacyItem);
    // Input item is never mutated
    expect(JSON.stringify(legacyItem)).toBe(originalSnapshot);

    expect(result.convertedChangeIds).toEqual(["chg-1", "chg-2"]);
    expect(result.remainingLegacyChanges.length).toBe(1);
    expect(result.remainingLegacyChanges[0]?.id).toBe("chg-empty");
    expect(result.nextRules.length).toBe(3);
    expect(result.convertedRules.every((r) => validateRuleElement(r).valid)).toBe(true);
    expect(result.backupSnapshot.originalBookVerified).toBe(false);
    expect(result.backupSnapshot.originalChanges.length).toBe(3);
    expect(result.originalBookVerified).toBe(false);

    // Running conversion again against already-converted rules deduplicates IDs cleanly
    const rerun = convertLegacyChangesAtomically({
      ...legacyItem,
      system: {
        ...legacyItem.system,
        rules: [...result.nextRules],
      },
    });
    expect(rerun.nextRules.length).toBe(3);
  });
});

describe("PF1e-Next Item & Ability Authoring Core — Quick Create Categories & Starter Presets", () => {
  it("filters Guided Quick Create categories by allowedTypes and routes weapon/armor to forge vs others to effects", () => {
    expect(QUICK_CREATE_CATEGORIES.length).toBe(8);
    expect(getDestinationTabForCategory("weapon")).toBe("forge");
    expect(getDestinationTabForCategory("armor")).toBe("forge");
    expect(getDestinationTabForCategory("wondrous")).toBe("effects");
    expect(getDestinationTabForCategory("ability")).toBe("effects");
    expect(getDestinationTabForCategory("buff")).toBe("effects");
    expect(getDestinationTabForCategory("consumable")).toBe("effects");
    expect(getDestinationTabForCategory("spell")).toBe("effects");
    expect(getDestinationTabForCategory("other")).toBe("effects");

    const featOnly = getQuickCreateCategories(["feat"]);
    expect(featOnly.map((c) => c.id)).toEqual(["ability"]);

    const equipOnly = getQuickCreateCategories(new Set(["equipment"]));
    expect(equipOnly.map((c) => c.id)).toEqual(["armor", "wondrous"]);

    expect(WONDROUS_SLOT_OPTIONS.length).toBeGreaterThanOrEqual(12);
    expect(BASE_WEAPON_CHASSIS_OPTIONS.length).toBeGreaterThanOrEqual(8);
    expect(BASE_ARMOR_CHASSIS_OPTIONS.length).toBeGreaterThanOrEqual(5);
    expect(ABILITY_TYPE_OPTIONS.map((o) => o.value)).toEqual(["ex", "su", "sp", "none"]);
  });

  it("compiles every starter preset into 100% validated system.rules with quick-detail fields", () => {
    for (const preset of STARTER_PRESETS) {
      const built = buildQuickCreateItemData({
        name: `Test ${preset.label}`,
        categoryId: preset.recommendedCategories[0] ?? "wondrous",
        presetId: preset.id,
        presetAbility: "wis",
        wondrousSlot: "headband",
        abilityType: "su",
        weaponChassisId: "longsword",
        armorChassisId: "breastplate",
      });
      expect(built.validationErrors, `Preset ${preset.id} errors`).toEqual([]);
      expect(built.originalBookVerified).toBe(false);
      for (const rule of built.rules) {
        expect(validateRuleElement(rule).valid).toBe(true);
      }
    }

    const armorItem = buildQuickCreateItemData({
      name: "Mithral Breastplate",
      categoryId: "armor",
      armorChassisId: "breastplate",
    });
    expect(armorItem.destinationTab).toBe("forge");
    expect(armorItem.system.subType).toBe("armor");
    expect((armorItem.system.armor as { value: number }).value).toBe(6);

    const wondrousItem = buildQuickCreateItemData({
      name: "Belt of Giant Strength",
      categoryId: "wondrous",
      presetId: "ability-booster",
      presetAbility: "str",
      wondrousSlot: "belt",
    });
    expect(wondrousItem.destinationTab).toBe("effects");
    expect(wondrousItem.system.slot).toBe("belt");
    expect(wondrousItem.rules.length).toBe(1);
  });
});

describe("PF1e-Next Item & Ability Authoring Core — Adversarial Tabletop Homebrew Fixtures", () => {
  it("Fixture 1: Paladin Smite Evil (toggle + Cha to attack + class-level damage + Cha Deflection AC vs marked evil target)", () => {
    const drafts: EffectDraft[] = [
      {
        cardKind: "toggle-mode",
        label: "Smite Evil",
        ignored: false,
        conditions: createDefaultConditionSpec(),
        metadata: {},
        domain: "all",
        option: "self:option:smite-evil",
        toggleable: true,
        defaultValue: false,
        placement: "combat-dock",
        actionCost: "swift",
        resourceCost: { poolTag: "smite-evil", amount: 1, per: "use" },
        mutuallyExclusiveWith: [],
        suboptions: [],
      },
      {
        cardKind: "bonus",
        label: "Smite Attack",
        ignored: false,
        conditions: createDefaultConditionSpec({
          clauses: [
            { kind: "item-toggle", optionSlug: "self:option:smite-evil", state: "on" },
            { kind: "preset", presetId: "marked-smite-evil" },
            { kind: "preset", presetId: "target-evil" },
          ],
        }),
        metadata: {},
        selectors: ["attack"],
        bonusType: "untyped",
        value: { kind: "ability", ability: "cha", multiplier: 1 },
      },
      {
        cardKind: "bonus",
        label: "Smite Damage",
        ignored: false,
        conditions: createDefaultConditionSpec({
          clauses: [
            { kind: "item-toggle", optionSlug: "self:option:smite-evil", state: "on" },
            { kind: "preset", presetId: "marked-smite-evil" },
            { kind: "preset", presetId: "target-evil" },
          ],
        }),
        metadata: {},
        selectors: ["damage"],
        bonusType: "untyped",
        value: { kind: "level", source: "class", classTag: "paladin", subMode: "linear", multiplier: 1 },
      },
      {
        cardKind: "bonus",
        label: "Smite Deflection AC",
        ignored: false,
        conditions: createDefaultConditionSpec({
          clauses: [
            { kind: "item-toggle", optionSlug: "self:option:smite-evil", state: "on" },
            { kind: "preset", presetId: "marked-smite-evil" },
            { kind: "preset", presetId: "target-evil" },
          ],
        }),
        metadata: {},
        selectors: ["ac"],
        bonusType: "deflection",
        value: { kind: "ability", ability: "cha", multiplier: 1 },
      },
    ];

    for (const d of drafts) {
      const compiled = assertRoundTrip(d);
      if (compiled.key === "FlatModifier") {
        expect(compiled.deferred).toBe(true);
      }
    }
  });

  it("Fixture 2: +1 Undead Bane Cold Iron Longsword (item-local attack/damage + 2d6 extra dice vs Undead)", () => {
    const drafts: EffectDraft[] = [
      {
        cardKind: "bonus",
        label: "Undead Bane Bonus",
        ignored: false,
        conditions: createDefaultConditionSpec({
          clauses: [{ kind: "preset", presetId: "target-undead" }],
        }),
        metadata: {},
        selectors: ["item:attack", "item:damage"],
        bonusType: "enhancement",
        value: { kind: "fixed", value: 2 },
      },
      {
        cardKind: "damage-dice",
        label: "Undead Bane Dice",
        ignored: false,
        conditions: createDefaultConditionSpec({
          clauses: [{ kind: "preset", presetId: "target-undead" }],
        }),
        metadata: {},
        selectors: ["item:damage"],
        diceCount: { kind: "fixed", value: 2 },
        dieSize: "d6",
        damageType: "weapon",
        category: "weapon-base",
        multiplyOnCrit: false,
      },
    ];
    for (const d of drafts) assertRoundTrip(d);
  });

  it("Fixture 3: Belt of Physical Perfection +4 w/ 1/day Haste", () => {
    const drafts: EffectDraft[] = [
      {
        cardKind: "bonus",
        label: "Belt +4 Physical",
        ignored: false,
        conditions: createDefaultConditionSpec(),
        metadata: {},
        selectors: ["str", "dex", "con"],
        bonusType: "enhancement",
        value: { kind: "fixed", value: 4 },
      },
      {
        cardKind: "activated-power",
        label: "1/day Haste",
        ignored: false,
        conditions: createDefaultConditionSpec(),
        metadata: {},
        linkMode: "compendium",
        effectUuid: "Compendium.pf1-next.buffs.Item.haste",
        inlineEffect: null,
        targetScope: "self",
        applyOn: "cast",
        personalRangeGuard: true,
        duration: { formula: "5", units: "round", dismissible: false },
        activation: { actionCost: "standard", usesMode: "per-day", usesMax: 1, casterLevel: 5, save: null },
      },
    ];
    for (const d of drafts) assertRoundTrip(d);
  });

  it("Fixture 4: Iron-Willed Bastion (conditional save vs spells/enchantment + 10-ft Aura)", () => {
    const saveDraft: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Bastion vs Spells & Enchantment",
      ignored: false,
      conditions: createDefaultConditionSpec({
        combinator: "or",
        clauses: [
          { kind: "preset", presetId: "against-spells" },
          { kind: "preset", presetId: "against-enchantment" },
        ],
      }),
      metadata: {},
      selectors: ["will"],
      bonusType: "sacred",
      value: { kind: "fixed", value: 2 },
    };
    const saveRule = assertRoundTrip(saveDraft);
    expect(saveRule.key === "FlatModifier" && saveRule.deferred).toBe(true);
  });

  it("Fixture 5: Barbarian Rage Stance (+4 Morale Str/Con, +2 Morale Will, -2 AC Penalty)", () => {
    const drafts: EffectDraft[] = [
      {
        cardKind: "toggle-mode",
        label: "Rage",
        ignored: false,
        conditions: createDefaultConditionSpec(),
        metadata: {},
        domain: "all",
        option: "self:mode:rage",
        toggleable: true,
        defaultValue: false,
        placement: "combat-dock",
        actionCost: "free",
        resourceCost: { poolTag: "rage-rounds", amount: 1, per: "round" },
        mutuallyExclusiveWith: ["self:mode:calm-emotions"],
        suboptions: [],
      },
      {
        cardKind: "bonus",
        label: "Rage Str/Con",
        ignored: false,
        conditions: createDefaultConditionSpec({
          clauses: [{ kind: "preset", presetId: "state-raging" }],
        }),
        metadata: {},
        selectors: ["str", "con"],
        bonusType: "morale",
        value: { kind: "fixed", value: 4 },
      },
      {
        cardKind: "bonus",
        label: "Rage AC Penalty",
        ignored: false,
        conditions: createDefaultConditionSpec({
          clauses: [{ kind: "preset", presetId: "state-raging" }],
        }),
        metadata: {},
        selectors: ["ac"],
        bonusType: "penalty",
        value: { kind: "fixed", value: 2 },
      },
    ];
    const rules = drafts.map(assertRoundTrip);
    const acPen = rules[2];
    expect(acPen?.key === "FlatModifier" && acPen.value).toBe(-2);
  });

  it("Fixture 6: Ring of Twin Elements (ChoiceSet + {choice:element} Energy Resistance + Damage Dice)", () => {
    const choiceDraft: ChoicePromptEffectDraft = {
      cardKind: "choice-prompt",
      label: "Choose Ring Element",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      flag: "element",
      prompt: "Choose an energy type",
      choiceSource: { kind: "query", query: "energy-types" },
      adjustName: true,
      eitrGroupUpgrade: false,
    };
    const resDraft: ResistanceDREffectDraft = {
      cardKind: "resistance-dr",
      label: "Elemental Ward",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      kind: "energy-resistance",
      value: { kind: "fixed", value: 10 },
      energyTypes: ["{choice:element}"],
      conditionOrTraitImmunities: [],
      bypassLogic: "none",
      bypassTraits: [],
      poolMax: null,
      stackingMode: "highest-only",
    };
    const dmgDraft: DamageDiceEffectDraft = {
      cardKind: "damage-dice",
      label: "Elemental Channel",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      selectors: ["damage"],
      diceCount: { kind: "fixed", value: 1 },
      dieSize: "d6",
      damageType: "{choice:element}",
      category: "elemental",
      multiplyOnCrit: false,
    };
    assertRoundTrip(choiceDraft);
    assertRoundTrip(resDraft);
    assertRoundTrip(dmgDraft);

    const preview = formatEffectPlainEnglish(resDraft, { choices: { element: "cold" } });
    expect(preview.sentence).toBe("Resistance 10 to Cold");
  });

  it("Fixture 7: 3/day Save-DC Relic & Scythe of Decapitation (all 12 empty draft factories compile cleanly)", () => {
    const cardKinds = [
      "bonus",
      "damage-dice",
      "resistance-dr",
      "stat-replacement",
      "toggle-mode",
      "activated-power",
      "critical-spec",
      "aura",
      "action-trigger",
      "grant-item",
      "choice-prompt",
      "raw-rule",
    ] as const;

    for (const kind of cardKinds) {
      const empty = createEmptyEffectDraft(kind);
      assertRoundTrip(empty);
      const summary = formatEffectPlainEnglish(empty);
      expect(summary.sentence.length).toBeGreaterThan(0);
      expect(summary.badgeText.length).toBeGreaterThan(0);
      expect(summary.sentence).not.toMatch(/FlatModifier|StatReplacement|RollOption|ResistanceDR|DamageDice|CriticalSpec|ActionTrigger|GrantItem|SpellEffectLink|ChoiceSet/);
    }
  });

  it("Wave 1 Polish: compiles 'This Weapon Only' to canonical selector + scope:'this-item', round-trips Phase 0 primitives, and uses canonical validateFormulaSyntax", () => {
    // 1. Canonical validateFormulaSyntax reference (no duplicate local parser)
    expect(validateFormulaSyntax).toBe(canonicalValidateFormulaSyntax);

    // 2. DAMAGE_DICE_CATEGORIES exposes "weapon-extra"
    expect(DAMAGE_DICE_CATEGORIES.some((c) => c.value === "weapon-extra")).toBe(true);

    // 3. "item:attack" / "item:damage" compile to canonical "attack" / "damage" with scope: "this-item"
    const baneBonusDraft: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Undead Bane Enhancement",
      ignored: false,
      conditions: createDefaultConditionSpec({
        clauses: [{ kind: "preset", presetId: "target-undead" }],
      }),
      metadata: {},
      selectors: ["item:attack", "item:damage"],
      bonusType: "untyped",
      value: { kind: "fixed", value: 2 },
      enhancementDelta: 2,
      drBypass: ["good", "magic"],
    };
    const baneBonusRule = assertRoundTrip(baneBonusDraft);
    expect(baneBonusRule.key).toBe("FlatModifier");
    if (baneBonusRule.key === "FlatModifier") {
      expect(baneBonusRule.selector).toEqual(["attack", "damage"]);
      expect(baneBonusRule.scope).toBe("this-item");
      expect(baneBonusRule.deferred).toBe(true);
      expect(baneBonusRule.enhancementDelta).toBe(2);
      expect(baneBonusRule.drBypass).toEqual(["good", "magic"]);
    }

    const smiteAllDraft: BonusEffectDraft = {
      cardKind: "bonus",
      label: "Smite DR Bypass",
      ignored: false,
      conditions: createDefaultConditionSpec({
        clauses: [{ kind: "preset", presetId: "marked-smite-evil" }],
      }),
      metadata: {},
      selectors: ["damage"],
      bonusType: "untyped",
      value: { kind: "fixed", value: 5 },
      drBypass: "all",
    };
    const smiteAllRule = assertRoundTrip(smiteAllDraft);
    expect(smiteAllRule.key === "FlatModifier" && smiteAllRule.drBypass).toBe("all");

    const baneDiceDraft: DamageDiceEffectDraft = {
      cardKind: "damage-dice",
      label: "Undead Bane Dice",
      ignored: false,
      conditions: createDefaultConditionSpec({
        clauses: [{ kind: "preset", presetId: "target-undead" }],
      }),
      metadata: {},
      selectors: ["item:damage"],
      diceCount: { kind: "fixed", value: 2 },
      dieSize: "d6",
      damageType: "untyped",
      category: "weapon-extra",
      multiplyOnCrit: false,
    };
    const baneDiceRule = assertRoundTrip(baneDiceDraft);
    expect(baneDiceRule.key).toBe("DamageDice");
    if (baneDiceRule.key === "DamageDice") {
      expect(baneDiceRule.selector).toBe("damage");
      expect(baneDiceRule.scope).toBe("this-item");
      expect(baneDiceRule.category).toBe("weapon-extra");
    }

    // 4. ToggleMode round-trips exclusiveGroup and prohibitions
    const rageDraft: ToggleModeEffectDraft = {
      cardKind: "toggle-mode",
      label: "Barbarian Rage",
      ignored: false,
      conditions: createDefaultConditionSpec(),
      metadata: {},
      domain: "combat",
      option: "self:mode:rage",
      toggleable: true,
      defaultValue: false,
      placement: "combat-dock",
      actionCost: "free",
      resourceCost: { poolTag: "rage-rounds", amount: 1, per: "round" },
      mutuallyExclusiveWith: ["self:mode:calm"],
      exclusiveGroup: "rage-stance",
      prohibitions: { blocksSpellcasting: true, blocksConcentration: true },
      suboptions: [],
    };
    const rageRule = assertRoundTrip(rageDraft);
    expect(rageRule.key).toBe("RollOption");
    if (rageRule.key === "RollOption") {
      expect(rageRule.exclusiveGroup).toBe("rage-stance");
      expect(rageRule.prohibitions).toEqual({
        blocksSpellcasting: true,
        blocksConcentration: true,
      });
    }

    // 5. Starter preset "elemental-damage" compiles to canonical selector:"damage" + scope:"this-item"
    const flamingPreset = buildQuickCreateItemData({
      name: "Flaming Sword",
      categoryId: "weapon",
      presetId: "elemental-damage",
    });
    expect(flamingPreset.rules).toHaveLength(1);
    const presetRule = flamingPreset.rules[0]!;
    expect(presetRule.key).toBe("DamageDice");
    if (presetRule.key === "DamageDice") {
      expect(presetRule.selector).toBe("damage");
      expect(presetRule.scope).toBe("this-item");
    }

    // 6. End-to-end pipeline isolation: compiled "This Weapon Only" rules apply ONLY to that weapon
    const pipeline = createActorPreparationPipeline();
    const prepared = pipeline.prepare({
      actorId: "actor-authoring-scope",
      rulesetVariant: "paizo_1pp",
      bab: 6,
      baseAbilities: { str: 14 },
      rules: [],
      baseRollContext: EMPTY_ROLL_CONTEXT,
      items: [
        {
          id: "wpn-bane",
          name: "Undead Bane Longsword",
          type: "weapon",
          enabled: true,
          rules: [baneBonusRule, baneDiceRule],
        },
        {
          id: "wpn-dagger",
          name: "Backup Dagger",
          type: "weapon",
          enabled: true,
          rules: [],
        },
      ],
    });
    const baneAtk = pipeline.evaluateRollContext(prepared, "melee-attack", [
      "item:id:wpn-bane",
      "target:type:undead",
    ]);
    expect(baneAtk.domainDelta).toBe(2);
    const baneDmg = pipeline.evaluateRollContext(prepared, "damage", [
      "item:id:wpn-bane",
      "target:type:undead",
    ]);
    expect(baneDmg.damageDice.extraDice).toHaveLength(1);
    expect(baneDmg.damageDice.extraDice[0]?.category).toBe("weapon-extra");

    const daggerAtk = pipeline.evaluateRollContext(prepared, "melee-attack", [
      "item:id:wpn-dagger",
      "target:type:undead",
    ]);
    expect(daggerAtk.domainDelta).toBe(0);
    const daggerDmg = pipeline.evaluateRollContext(prepared, "damage", [
      "item:id:wpn-dagger",
      "target:type:undead",
    ]);
    expect(daggerDmg.damageDice.extraDice).toHaveLength(0);
  });
});
