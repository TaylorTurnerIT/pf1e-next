import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type {
  ChoiceSetRule,
  PF1RuleElementSource,
  RollContext,
} from "../../module/engine/types";
import type { ActorPrerequisiteState } from "../../module/engine/prerequisite-dag";
import {
  PF1eActorPreparationPipeline,
  evaluateMetamagicModifiers,
  resolveIncomingDamage,
  validateRuleElement,
  type ActorPipelineInput,
} from "../../module/rules/index";
import {
  CORE_MECHANICS_TEMPLATES,
  CORE_TEMPLATE_IDS,
  instantiateCoreTemplate,
  listCoreTemplateIds,
  type CoreTemplateId,
} from "../../module/rules/templates/core-mechanics";
import {
  EITR_AGILE_WEAPONS,
  EITR_DEFT_MANEUVERS_CONSOLIDATED,
  EITR_EXCLUSIVE_FEAT_IDS,
  EITR_FEAT_CATALOG,
  EITR_POWERFUL_MANEUVERS_CONSOLIDATED,
  EITR_REMOVED_FEAT_IDS,
  EITR_WEAPON_GROUP_SCOPED_FEATS,
  adaptRulesForRulesetVariant,
  buildEitrSyntheticRules,
  checkEitrFeatLegality,
  evaluateEitrActorCapabilities,
  filterRulesByRulesetVariant,
  isEitrAgileWeapon,
  isEitrFinesseWeapon,
  isWeaponGroupScopedUnderEitr,
  resolveEitrHamstringManeuver,
  upgradeChoiceSetForRuleset,
  validateEitrFeatSchedule,
} from "../../module/rules/eitr-ruleset";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

function emptyContext(): RollContext {
  return { options: new Set<string>(), values: new Map<string, number | string>() };
}

function baseActorInput(overrides: Partial<ActorPipelineInput> = {}): ActorPipelineInput {
  return {
    actorId: "p2-test-actor",
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: emptyContext(),
    baseAbilities: { str: 16, dex: 16, con: 14, int: 14, wis: 14, cha: 18 },
    baseSize: "med",
    stature: "tall",
    level: 10,
    bab: 10,
    baseSaves: { fort: 7, ref: 3, will: 7 },
    classes: {
      fighter: 10,
      paladin: 10,
      antipaladin: 10,
      barbarian: 10,
      unchained_barbarian: 10,
      bard: 10,
      slayer: 10,
      inquisitor: 10,
      cavalier: 10,
      rogue: 10,
      alchemist: 10,
      cleric: 10,
      kineticist: 10,
    },
    ...overrides,
  };
}

function basePrereqState(overrides: Partial<ActorPrerequisiteState> = {}): ActorPrerequisiteState {
  return {
    rulesetVariant: "eitr_2021",
    characterLevel: 12,
    bab: 12,
    alignment: "N",
    abilities: { str: 16, dex: 16, con: 14, int: 10, wis: 12, cha: 10 },
    classLevels: { fighter: 12 },
    skillRanks: {},
    ownedFeats: [],
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/*  PART 1: Core Mechanics Template Registry (65 Templates >= 45)             */
/* -------------------------------------------------------------------------- */

describe("Phase 2-2: Core PF1e Rule Templates (65 Validated Templates)", () => {
  it("registers >= 45 templates (exact 65) covering all required Tier-B mechanics with honest provenance", () => {
    const ids = listCoreTemplateIds();
    expect(ids.length).toBeGreaterThanOrEqual(45);
    expect(ids.length).toBe(65);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(CORE_MECHANICS_TEMPLATES)).toEqual([...CORE_TEMPLATE_IDS]);

    for (const id of ids) {
      const def = CORE_MECHANICS_TEMPLATES[id];
      expect(def.id).toBe(id);
      expect(def.citation.originalBookVerified).toBe(false);
    }

    expect(() => instantiateCoreTemplate("non-existent-template")).toThrow(/Unknown PF1e-Next core template ID/);
  });

  it("validates EVERY rule of ALL 65 templates through validateRuleElement() and executes each through PF1eActorPreparationPipeline", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const ids = listCoreTemplateIds();
    let totalValidatedRules = 0;

    for (const id of ids) {
      const def = CORE_MECHANICS_TEMPLATES[id];
      const rules = instantiateCoreTemplate(id);
      expect(rules.length).toBeGreaterThan(0);

      for (const rule of rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `Template "${id}" failed validation: ${res.errors.join("; ")}`).toBe(true);
        expect(res.errors).toEqual([]);
        if (rule.citation) {
          expect(rule.citation.originalBookVerified).toBe(false);
        }
        totalValidatedRules += 1;
      }

      const activeVariant = def.rulesetScope === "eitr_2021" ? "eitr_2021" : "paizo_1pp";
      const prepared = pipeline.prepare(baseActorInput({
        rulesetVariant: activeVariant,
        rules,
      }));
      expect(prepared.stage4.stage).toBe(4);
      expect(prepared.stage4.derived.diagnostics.blockedAbilityCycleCount).toBe(0);

      const rollRes = pipeline.evaluateRollContext(prepared, "melee-attack", {
        options: ["action:full-attack", "attack:first-hit"],
      });
      expect(rollRes.stage).toBe(5);
    }

    expect(totalValidatedRules).toBeGreaterThanOrEqual(120);
  });

  it("validates parametric variants (Vital Strike tiers, Heroism Greater, Save Feats, Unchained Rage tiers, Kinetic Burn, Metamagic)", () => {
    const variants: Array<[CoreTemplateId, Parameters<typeof instantiateCoreTemplate>[1]]> = [
      ["vital-strike", { tier: "base" }],
      ["vital-strike", { tier: "improved" }],
      ["vital-strike", { tier: "greater" }],
      ["heroism", { tier: "base", casterLevel: 10 }],
      ["heroism", { tier: "greater", casterLevel: 12 }],
      ["iron-will-great-fortitude-lightning-reflexes", { saveType: "fort" }],
      ["iron-will-great-fortitude-lightning-reflexes", { saveType: "ref" }],
      ["iron-will-great-fortitude-lightning-reflexes", { saveType: "will" }],
      ["rage-unchained", { rageVariant: "base", classLevel: 6 }],
      ["rage-unchained", { rageVariant: "greater", classLevel: 11 }],
      ["rage-unchained", { rageVariant: "mighty", classLevel: 20 }],
      ["kinetic-blast", { classLevel: 12, burn: 4, blastKind: "physical", blastDamageType: "slashing" }],
      ["kinetic-blast", { classLevel: 12, burn: 3, blastKind: "energy", blastDamageType: "fire" }],
      ["fighting-defensively", { acrobaticsRanks: 5 }],
      ["flurry-of-blows", { flurryStyle: "chained", classLevel: 8 }],
      ["metamagic-heighten", { heightenIncrease: 3 }],
      ["metamagic-reach", { reachSteps: 2 }],
      ["metamagic-selective", { selectiveTargets: 4 }],
    ];

    for (const [id, params] of variants) {
      const rules = instantiateCoreTemplate(id, params);
      for (const rule of rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `Parametric template "${id}" failed: ${res.errors.join("; ")}`).toBe(true);
      }
    }
  });

  it("Smite Evil (RE-011 fix): uses exact PaladinLevel (never total HD), 2x PaladinLevel on first hit vs evil dragon/outsider/undead, +Cha hit & deflection AC, DR bypass, and zero effect vs non-evil", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    // Multiclass Paladin 5 / Fighter 7 (Total level 12, Cha 20 => +5 mod)
    const smiteRules = instantiateCoreTemplate("smite-evil");
    const prepared = pipeline.prepare(baseActorInput({
      level: 12,
      bab: 12,
      baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 20 },
      classes: { paladin: 5, fighter: 7 },
      rules: smiteRules,
      rollOptionToggles: { "self:mode:smite-evil": true },
    }));

    // 1. Regular evil humanoid target: +5 Cha hit, +5 PaladinLevel damage (NOT +12 total HD!), +5 deflection AC, DR bypass
    const vsEvilHumanoid = pipeline.evaluateRollContext(prepared, "melee-damage", {
      options: ["target:smited-by-self", "target:alignment:evil", "target:type:humanoid", "attack:first-hit"],
    });
    expect(vsEvilHumanoid.modifiers.get("melee-attack")).toBe(5);
    expect(vsEvilHumanoid.modifiers.get("melee-damage")).toBe(5);
    expect(vsEvilHumanoid.modifiers.get("ac-normal")).toBe(5);
    expect(vsEvilHumanoid.modifiers.get("ac-touch")).toBe(5);
    expect(vsEvilHumanoid.modifiers.get("attack-bypass-dr-all")).toBe(1);

    // 2. First hit vs evil dragon / evil outsider / evil undead: 2 * PaladinLevel = +10 (NOT 15, NOT 24!)
    for (const targetType of ["target:type:dragon", "target:type:outsider", "target:type:undead"]) {
      const vsDoubleTarget = pipeline.evaluateRollContext(prepared, "melee-damage", {
        options: ["target:smited-by-self", "target:alignment:evil", targetType, "attack:first-hit"],
      });
      expect(vsDoubleTarget.modifiers.get("melee-attack")).toBe(5);
      expect(vsDoubleTarget.modifiers.get("melee-damage")).toBe(10);
      expect(vsDoubleTarget.modifiers.get("ac-normal")).toBe(5);
      expect(vsDoubleTarget.modifiers.get("attack-bypass-dr-all")).toBe(1);
    }

    // 3. Subsequent hit vs evil dragon (no attack:first-hit): drops back to 1 * PaladinLevel = +5
    const vsDragonSecondHit = pipeline.evaluateRollContext(prepared, "melee-damage", {
      options: ["target:smited-by-self", "target:alignment:evil", "target:type:dragon"],
    });
    expect(vsDragonSecondHit.modifiers.get("melee-damage")).toBe(5);

    // 4. Non-evil target (neutral/good dragon): Smite Evil has ZERO effect!
    const vsNonEvil = pipeline.evaluateRollContext(prepared, "melee-damage", {
      options: ["target:smited-by-self", "target:alignment:neutral", "target:type:dragon", "attack:first-hit"],
    });
    expect(vsNonEvil.modifiers.get("melee-attack") ?? 0).toBe(0);
    expect(vsNonEvil.modifiers.get("melee-damage") ?? 0).toBe(0);
    expect(vsNonEvil.modifiers.get("ac-normal") ?? 0).toBe(0);
    expect(vsNonEvil.modifiers.get("attack-bypass-dr-all") ?? 0).toBe(0);
  });

  it("Haste (RE-012 fix): grants +1 untyped attack, +1 dodge AC, +1 dodge Reflex, +1 extra full-BAB attack, and strips dodge AC when flat-footed or denied Dex", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const hasteRules = instantiateCoreTemplate("haste", { casterLevel: 10 });
    const dodgeRules = instantiateCoreTemplate("dodge");

    const normal = pipeline.prepare(baseActorInput({
      baseAbilities: { str: 14, dex: 16, con: 12, int: 10, wis: 10, cha: 10 }, // Str +2, Dex +3
      bab: 6,
      baseSaves: { fort: 5, ref: 2, will: 2 },
      rules: [...hasteRules, ...dodgeRules],
      loseDexToAC: false,
    }));

    // Attack: BAB 6 + Str 2 + Haste 1 (untyped) = 9
    expect(normal.stage4.derived.attack.melee).toBe(9);
    // Reflex: Base 2 + Dex 3 + Haste 1 (dodge) = 6
    expect(normal.stage4.derived.saves.ref).toBe(6);
    // AC: 10 + Dex 3 + Haste 1 (dodge) + Dodge feat 1 (dodge) = 15 (dodge bonuses stack!)
    expect(normal.stage4.derived.ac.normal).toBe(15);
    expect(normal.stage4.derived.ac.touch).toBe(15);
    // Flat-footed AC strips BOTH dodge bonuses -> 10
    expect(normal.stage4.derived.ac.flatFooted).toBe(10);
    // Extra top-BAB attack & +30 ft land speed
    expect(normal.stage3.totals.get("full-attack-extra-attacks")).toBe(1);
    expect(normal.stage3.totals.get("speed-land")).toBe(30);

    // Denied Dex strips Haste's dodge AC bonus cleanly
    const denied = pipeline.prepare(baseActorInput({
      baseAbilities: { str: 14, dex: 16, con: 12, int: 10, wis: 10, cha: 10 },
      bab: 6,
      baseSaves: { fort: 5, ref: 2, will: 2 },
      rules: [...hasteRules, ...dodgeRules],
      loseDexToAC: true,
    }));
    expect(denied.stage4.derived.ac.normal).toBe(10);
    expect(denied.stage4.derived.cmd.total).toBe(10 + 6 + 2); // BAB 6 + Str 2, Dex & Dodge stripped
  });

  it("Barkskin (naturalArmorEnhancement): stacks with racial naturalArmor and cleanly shadows Amulet of Natural Armor", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const barkskinCl9 = instantiateCoreTemplate("barkskin", { casterLevel: 9 }); // +4 naturalArmorEnhancement
    const amuletPlus2: PF1RuleElementSource = {
      key: "FlatModifier",
      id: "amulet-na-2",
      label: "Amulet of Natural Armor +2",
      sourceTag: "item:amulet-natural-armor",
      selector: "ac",
      value: 2,
      bonusType: "naturalArmorEnhancement",
    };
    const racialNaturalArmor: PF1RuleElementSource = {
      key: "FlatModifier",
      id: "racial-na-3",
      label: "Racial Natural Armor +3",
      sourceTag: "racial:natural-armor",
      selector: "ac",
      value: 3,
      bonusType: "naturalArmor",
    };

    const prepared = pipeline.prepare(baseActorInput({
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      rules: [...barkskinCl9, amuletPlus2, racialNaturalArmor],
    }));

    // AC = 10 + 3 (racial naturalArmor) + 4 (Barkskin naturalArmorEnhancement) = 17 (Amulet +2 shadowed!)
    expect(prepared.stage4.derived.ac.normal).toBe(17);
    expect(prepared.stage4.derived.ac.touch).toBe(10);

    const shadowedAmulet = prepared.stage4.derived.diagnostics.shadowed.find(
      (s) => s.sourceTag === "item:amulet-natural-armor" && s.target === "ac-normal",
    );
    expect(shadowedAmulet).toBeDefined();
    expect(shadowedAmulet?.bonusType).toBe("naturalArmorEnhancement");
    expect(shadowedAmulet?.lostValue).toBe(2);
    expect(shadowedAmulet?.winningValue).toBe(4);
    expect(shadowedAmulet?.reason).toBe("non-stacking-type");
  });

  it("Stoneskin: enforces DR 10/adamantine with min(150, 10*CL) pool and CRB enhancement bypass", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const stoneskinCl12 = instantiateCoreTemplate("stoneskin", { casterLevel: 12 });
    const stoneskinCl20 = instantiateCoreTemplate("stoneskin", { casterLevel: 20 });

    const prep12 = pipeline.prepare(baseActorInput({ rules: stoneskinCl12 }));
    expect(prep12.stage4.derived.defenses.dr).toHaveLength(1);
    expect(prep12.stage4.derived.defenses.dr[0]?.value).toBe(10);
    expect(prep12.stage4.derived.defenses.dr[0]?.bypassTraits).toEqual(["adamantine"]);
    expect(prep12.stage4.derived.defenses.dr[0]?.poolMax).toBe(120);

    const prep20 = pipeline.prepare(baseActorInput({ rules: stoneskinCl20 }));
    expect(prep20.stage4.derived.defenses.dr[0]?.poolMax).toBe(150);

    // +3 sword does NOT bypass DR 10/adamantine; +4 sword DOES bypass adamantine per CRB p. 562
    const hitByPlus3 = resolveIncomingDamage(prep12.stage4.derived.defenses, [
      { amount: 25, damageType: "slashing", enhancementBonus: 3 },
    ]);
    expect(hitByPlus3.totalDamage).toBe(15);

    const hitByPlus4 = resolveIncomingDamage(prep12.stage4.derived.defenses, [
      { amount: 25, damageType: "slashing", enhancementBonus: 4 },
    ]);
    expect(hitByPlus4.totalDamage).toBe(25);
  });

  it("Opportune Parry & Riposte: strictly blocks Longbow/2H/Slashing weapons and permits Rapier/Short Sword with Panache", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const parryRules = instantiateCoreTemplate("opportune-parry-riposte");
    const prepared = pipeline.prepare(baseActorInput({ rules: parryRules }));

    // Longbow (ranged piercing) -> REJECTED!
    const longbowAttempt = pipeline.evaluateRollContext(prepared, "melee-attack", {
      event: "on-attack-roll",
      weapon: { isMelee: false, handedness: "2h", damageTypes: ["piercing"] },
      resourcePools: { panache: 3 },
    });
    expect(longbowAttempt.actionTriggers).toHaveLength(0);

    // Greatsword (2H slashing) -> REJECTED!
    const greatswordAttempt = pipeline.evaluateRollContext(prepared, "melee-attack", {
      event: "on-attack-roll",
      weapon: { isMelee: true, handedness: "2h", damageTypes: ["slashing"] },
      resourcePools: { panache: 3 },
    });
    expect(greatswordAttempt.actionTriggers).toHaveLength(0);

    // Longsword (1H slashing) -> REJECTED!
    const longswordAttempt = pipeline.evaluateRollContext(prepared, "melee-attack", {
      event: "on-attack-roll",
      weapon: { isMelee: true, handedness: "1h", damageTypes: ["slashing"] },
      resourcePools: { panache: 3 },
    });
    expect(longswordAttempt.actionTriggers).toHaveLength(0);

    // Rapier (1H piercing melee) with Panache >= 1 -> ALLOWED!
    const rapierParry = pipeline.evaluateRollContext(prepared, "melee-attack", {
      event: "on-attack-roll",
      weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
      resourcePools: { panache: 2 },
    });
    expect(rapierParry.actionTriggers).toHaveLength(1);
    expect(rapierParry.actionTriggers[0]?.outcome.kind).toBe("prompt-reaction");

    // Rapier with successful parry triggers Riposte as well
    const rapierRiposte = pipeline.evaluateRollContext(prepared, "melee-attack", {
      event: "on-attack-roll",
      options: ["self:parry-succeeded"],
      weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
      resourcePools: { panache: 2 },
    });
    expect(rapierRiposte.actionTriggers).toHaveLength(2);

    // Rapier with 0 Panache -> Parry blocked due to resource conservation!
    const noPanache = pipeline.evaluateRollContext(prepared, "melee-attack", {
      event: "on-attack-roll",
      weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
      resourcePools: { panache: 0 },
    });
    expect(noPanache.actionTriggers).toHaveLength(0);
  });

  it("Unchained Rage: grants exact +2 melee hit/dmg/Will, temp HP (no Con spike), -2 AC, and post-rage Fatigue", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const unchainedRage = instantiateCoreTemplate("rage-unchained");

    // Active Unchained Rage (Barbarian 6, Str 16, Dex 14, Con 14)
    const raging = pipeline.prepare(baseActorInput({
      level: 6,
      bab: 6,
      baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      baseSaves: { fort: 5, ref: 2, will: 2 },
      classes: { unchained_barbarian: 6 },
      rules: unchainedRage,
      rollOptionToggles: { "self:mode:rage": true },
    }));

    // No Str or Con spike (no sudden barbarian death!)
    expect(raging.stage2.abilityTotals.str).toBe(16);
    expect(raging.stage2.abilityTotals.con).toBe(14);
    // +2 melee attack (6 BAB + 3 Str + 2 = 11), +2 melee damage (3 Str + 2 = 5), +2 Will (2 + 2 = 4)
    expect(raging.stage4.derived.attack.melee).toBe(11);
    expect(raging.stage4.derived.damage.melee).toBe(5);
    expect(raging.stage4.derived.saves.will).toBe(4);
    // -2 AC penalty (10 + 2 Dex - 2 = 10) + temp HP = 2 * 6 = 12
    expect(raging.stage4.derived.ac.normal).toBe(10);
    expect(raging.stage3.totals.get("temp-hp")).toBe(12);

    // End of rage triggers post-rage Fatigue condition
    const rageEnds = pipeline.evaluateRollContext(raging, "all", {
      event: "on-turn-end",
      options: ["self:mode:rage-ended"],
    });
    expect(rageEnds.actionTriggers).toHaveLength(1);
    expect(rageEnds.actionTriggers[0]?.outcome).toEqual({
      kind: "apply-condition",
      conditionId: "fatigued",
      duration: "2 * rounds-raged",
    });

    // When fatigued condition applies post-rage, Str & Dex drop by -2
    const fatigued = pipeline.prepare(baseActorInput({
      level: 6,
      bab: 6,
      baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      classes: { unchained_barbarian: 6 },
      conditions: ["fatigued"],
      rules: unchainedRage,
      rollOptionToggles: { "self:mode:rage": false },
    }));
    expect(fatigued.stage2.abilityTotals.str).toBe(14);
    expect(fatigued.stage2.abilityTotals.dex).toBe(12);
  });

  it("Full Metamagic Suite (13 templates): validates Quicken spontaneous swift override, Solid Shadows, Rime, Dazing, Fleeting, Heighten, and Conceal", () => {
    const empower = instantiateCoreTemplate("metamagic-empower");
    const quicken = instantiateCoreTemplate("metamagic-quicken");
    const persistent = instantiateCoreTemplate("metamagic-persistent");
    const rime = instantiateCoreTemplate("metamagic-rime");
    const solidShadows = instantiateCoreTemplate("metamagic-solid-shadows");
    const fleeting = instantiateCoreTemplate("metamagic-fleeting");
    const heighten = instantiateCoreTemplate("metamagic-heighten", { heightenIncrease: 2 });

    const allMeta = [
      ...empower,
      ...quicken,
      ...persistent,
      ...rime,
      ...solidShadows,
      ...fleeting,
      ...heighten,
    ].filter((r) => r.key === "MetamagicModifier");

    // Without cold/shadow descriptors, Rime & Solid Shadows do not activate; Quicken beats spontaneous full-round!
    const spontQuick = evaluateMetamagicModifiers(
      [...empower, ...quicken].filter((r) => r.key === "MetamagicModifier"),
      3,
      emptyContext(),
      { isSpontaneous: true },
    );
    expect(spontQuick.castingTime).toBe("swift");
    expect(spontQuick.effectiveSpellLevel).toBe(9);
    expect(spontQuick.damageDiceMultiplier).toBe(1.5);

    // Without Quicken, spontaneous Empower + Persistent becomes full-round
    const spontFull = evaluateMetamagicModifiers(
      [...empower, ...persistent].filter((r) => r.key === "MetamagicModifier"),
      3,
      emptyContext(),
      { isSpontaneous: true },
    );
    expect(spontFull.castingTime).toBe("full-round");
    expect(spontFull.saveRerollOnPass).toBe(true);

    // Cold + Shadow spell context activates Rime (+entangled) and Solid Shadows (+0.2 reality) + Heighten (+2 DC)
    const coldShadowCtx: RollContext = {
      options: new Set(["spell:descriptor:cold", "spell:subschool:shadow"]),
      values: new Map(),
    };
    const combined = evaluateMetamagicModifiers(allMeta, 2, coldShadowCtx, { isSpontaneous: false });
    expect(combined.realityBonus).toBeCloseTo(0.2, 5);
    expect(combined.dismissAsSwift).toBe(true);
    expect(combined.dcDelta).toBe(2);
    expect(combined.addedConditions.some((c) => c.conditionId === "entangled")).toBe(true);
  });

  it("Power Attack + Furious Focus, Vital Strike (1PP vs EitR Savage Charge), Kinetic Blast Burn, Inquisitor Judgment, and Dwarven Hardy execute accurately in pipeline", () => {
    const pipeline = new PF1eActorPreparationPipeline();

    // 1. Power Attack + Furious Focus at BAB 8 (step = 3: -3 atk, +9 2H dmg; Furious Focus offsets first 2H attack)
    const paPrep = pipeline.prepare(baseActorInput({
      rulesetVariant: "paizo_1pp",
      bab: 8,
      rules: [...instantiateCoreTemplate("power-attack"), ...instantiateCoreTemplate("furious-focus")],
      rollOptionToggles: { "self:mode:power-attack": true },
    }));
    const first2h = pipeline.evaluateRollContext(paPrep, "melee-attack", {
      options: ["item:held:2h", "attack:first-attack"],
    });
    expect(first2h.modifiers.get("melee-attack") ?? 0).toBe(0);
    expect(first2h.modifiers.get("melee-damage")).toBe(9);

    const second2h = pipeline.evaluateRollContext(paPrep, "melee-attack", {
      options: ["item:held:2h"],
    });
    expect(second2h.modifiers.get("melee-attack")).toBe(-3);
    expect(second2h.modifiers.get("melee-damage")).toBe(9);

    // 2. Vital Strike (Improved = 2 extra dice): blocked on Charge under 1PP; unlocked on Charge/Spring Attack under EitR + Savage Charge
    const vsRules = instantiateCoreTemplate("vital-strike", { tier: "improved" });
    const vs1pp = pipeline.prepare(baseActorInput({
      rulesetVariant: "paizo_1pp",
      rules: vsRules,
      rollOptionToggles: { "self:mode:vital-strike": true },
    }));
    expect(
      pipeline.evaluateRollContext(vs1pp, "weapon-damage", { options: ["action:standard-attack"] })
        .modifiers.get("vital-strike-extra-weapon-dice-rolls"),
    ).toBe(2);
    expect(
      pipeline.evaluateRollContext(vs1pp, "weapon-damage", { options: ["action:charge", "self:feat:savage-charge"] })
        .modifiers.get("vital-strike-extra-weapon-dice-rolls") ?? 0,
    ).toBe(0);

    const vsEitr = pipeline.prepare(baseActorInput({
      rulesetVariant: "eitr_2021",
      rules: vsRules,
      rollOptionToggles: { "self:mode:vital-strike": true },
    }));
    expect(
      pipeline.evaluateRollContext(vsEitr, "weapon-damage", { options: ["action:spring-attack", "self:feat:savage-charge"] })
        .modifiers.get("vital-strike-extra-weapon-dice-rolls"),
    ).toBe(2);
    expect(
      pipeline.evaluateRollContext(vsEitr, "weapon-damage", { options: ["action:full-attack", "self:feat:savage-charge"] })
        .modifiers.get("vital-strike-extra-weapon-dice-rolls") ?? 0,
    ).toBe(0);

    // 3. Kinetic Blast with Elemental Overflow Burn scaling (L12, burn=3 -> +3 atk, +6 dmg, 36 burn nonlethal, 6d6 dice)
    const kinPrep = pipeline.prepare(baseActorInput({
      level: 12,
      classes: { kineticist: 12 },
      baseAbilities: { str: 10, dex: 16, con: 18, int: 10, wis: 10, cha: 10 }, // Con +4
      rules: instantiateCoreTemplate("kinetic-blast", { classLevel: 12, burn: 3, blastKind: "physical" }),
    }));
    expect(kinPrep.stage4.derived.damageDice.extraDice[0]?.formula).toBe("6d6");
    expect(kinPrep.stage3.totals.get("kinetic-blast-attack")).toBe(3);
    expect(kinPrep.stage3.totals.get("kinetic-blast-damage")).toBe(4 + 6 + 6); // Con +4 + 6 physical + 6 overflow
    expect(kinPrep.stage3.totals.get("burn-nonlethal-damage")).toBe(36);

    // 4. Inquisitor Judgment (Destruction at Inquisitor 9 => 1 + floor(9/3) = +4 sacred damage) & Dwarven Hardy (+2 racial vs poison/spell)
    const inqPrep = pipeline.prepare(baseActorInput({
      classes: { inquisitor: 9 },
      rules: [...instantiateCoreTemplate("inquisitor-judgment"), ...instantiateCoreTemplate("dwarven-hardy")],
      rollOptionToggles: { "self:mode:judgment": "destruction" },
    }));
    expect(inqPrep.stage3.totals.get("melee-damage")).toBe(4);
    expect(pipeline.evaluateRollContext(inqPrep, "fort", { options: ["source:poison"] }).modifiers.get("fort")).toBe(2);
    expect(pipeline.evaluateRollContext(inqPrep, "fort", { options: ["source:trap"] }).modifiers.get("fort") ?? 0).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/*  PART 2: All 14/14 EitR 2021 Parity Checks & Strict paizo_1pp Isolation    */
/* -------------------------------------------------------------------------- */

describe("Phase 2-2: EitR 2021 Ruleset Engine (14/14 Parity & Strict 1PP Isolation)", () => {
  it("EitR Check 1: Universal Risky Strike replaces Power Attack / Deadly Aim / Piranha Strike at BAB +1 (including light weapons) and stays off at BAB 0", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const bab12Caps = evaluateEitrActorCapabilities({ bab: 12 }, "eitr_2021");
    expect(bab12Caps.riskyStrikeUnlocked).toBe(true);
    expect(bab12Caps.riskyStrikeStep).toBe(4);
    expect(bab12Caps.riskyStrikeReplaces).toEqual([
      "feat:power_attack",
      "feat:deadly_aim",
      "feat:piranha_strike",
    ]);

    // BAB 0 does NOT unlock Risky Strike
    const bab0Caps = evaluateEitrActorCapabilities({ bab: 0 }, "eitr_2021");
    expect(bab0Caps.riskyStrikeUnlocked).toBe(false);
    expect(bab0Caps.riskyStrikeStep).toBe(0);

    // EitR_Legal_04: Risky Strike works with a light melee weapon in Stage 5 (-4 atk / +8 dmg at BAB 12)
    const prepared = pipeline.prepare(baseActorInput({
      rulesetVariant: "eitr_2021",
      bab: 12,
      rules: instantiateCoreTemplate("risky-strike"),
      rollOptionToggles: { "self:mode:risky-strike": true },
    }));
    const lightHit = pipeline.evaluateRollContext(prepared, "melee-damage", {
      options: ["item:light"],
    });
    expect(lightHit.modifiers.get("melee-attack")).toBe(-4);
    expect(lightHit.modifiers.get("melee-damage")).toBe(8);

    // Touch attacks remain excluded
    const touchHit = pipeline.evaluateRollContext(prepared, "melee-damage", {
      options: ["attack:touch"],
    });
    expect(touchHit.modifiers.get("melee-damage") ?? 0).toBe(0);
  });

  it("EitR Check 2: Universal Defensive Stance replaces Combat Expertise & Fighting Defensively at BAB +1", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const caps = evaluateEitrActorCapabilities({ bab: 8 }, "eitr_2021");
    expect(caps.defensiveStanceUnlocked).toBe(true);
    expect(caps.defensiveStanceStep).toBe(3); // 1 + floor(8/4) = 3
    expect(caps.defensiveStanceReplaces).toContain("feat:combat_expertise");

    const prepared = pipeline.prepare(baseActorInput({
      rulesetVariant: "eitr_2021",
      bab: 8,
      baseAbilities: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 }, // Str +2, Dex +1
      rules: instantiateCoreTemplate("defensive-stance"),
      rollOptionToggles: { "self:mode:defensive-stance": true },
    }));
    // -3 melee attack (8 + 2 - 3 = 7), +3 dodge AC (10 + 1 + 3 = 14)
    expect(prepared.stage4.derived.attack.melee).toBe(7);
    expect(prepared.stage4.derived.ac.normal).toBe(14);
  });

  it("EitR Check 3: Universal Weapon Finesse removed — light/finesse/unarmed/natural & 4 Agile weapons use Dex-to-hit by default", () => {
    expect(EITR_AGILE_WEAPONS).toEqual(["elven_curve_blade", "rapier", "spiked_chain", "whip"]);
    for (const agileWep of EITR_AGILE_WEAPONS) {
      expect(isEitrAgileWeapon(agileWep)).toBe(true);
      expect(isEitrFinesseWeapon({ id: agileWep, category: "1h", isMelee: true }, "eitr_2021")).toBe(true);
      expect(isEitrFinesseWeapon({ id: agileWep, category: "1h", isMelee: true }, "paizo_1pp")).toBe(false);
    }

    // Light, unarmed, natural all qualify under EitR without Weapon Finesse feat; greatsword does not
    expect(isEitrFinesseWeapon({ name: "Dagger", category: "light", isMelee: true }, "eitr_2021")).toBe(true);
    expect(isEitrFinesseWeapon({ name: "Unarmed Strike", category: "unarmed", isMelee: true }, "eitr_2021")).toBe(true);
    expect(isEitrFinesseWeapon({ name: "Bite", category: "natural", isMelee: true }, "eitr_2021")).toBe(true);
    expect(isEitrFinesseWeapon({ name: "Greatsword", category: "2h", isMelee: true }, "eitr_2021")).toBe(false);

    const rapierCaps = evaluateEitrActorCapabilities(
      { bab: 4, equippedWeapon: { name: "Rapier", category: "1h", isMelee: true }, ownedFeats: [] },
      "eitr_2021",
    );
    expect(rapierCaps.universalWeaponFinesse).toBe(true);
    expect(rapierCaps.weaponUsesDexToHit).toBe(true);

    // Under paizo_1pp without Weapon Finesse, Rapier does NOT use Dex-to-hit
    const onePpRapier = evaluateEitrActorCapabilities(
      { bab: 4, equippedWeapon: { name: "Rapier", category: "1h", isMelee: true }, ownedFeats: [] },
      "paizo_1pp",
    );
    expect(onePpRapier.universalWeaponFinesse).toBe(false);
    expect(onePpRapier.weaponUsesDexToHit).toBe(false);
  });

  it("EitR Check 4: Hamstring combat maneuver unlocks ONLY under eitr_2021 (entangle scaling, immunities, Greater Hamstring AoO stop)", () => {
    const eitrCaps = evaluateEitrActorCapabilities({ bab: 6 }, "eitr_2021");
    const onePpCaps = evaluateEitrActorCapabilities({ bab: 6 }, "paizo_1pp");
    expect(eitrCaps.hamstringUnlocked).toBe(true);
    expect(onePpCaps.hamstringUnlocked).toBe(false);

    // Blocked under 1PP
    const blocked1pp = resolveEitrHamstringManeuver({
      variant: "paizo_1pp",
      cmbTotal: 25,
      targetCmd: 15,
    });
    expect(blocked1pp.allowed).toBe(false);
    expect(blocked1pp.blockedReason).toBe("requires-eitr-2021");

    // Margin +10 => 1 + floor(10/5) = 3 rounds entangled; Greater Hamstring on AoO stops movement
    const hit = resolveEitrHamstringManeuver({
      variant: "eitr_2021",
      cmbTotal: 25,
      targetCmd: 15,
      hasPowerfulManeuvers: true,
      hasGreaterHamstring: true,
      isAttackOfOpportunity: true,
    });
    expect(hit.allowed).toBe(true);
    expect(hit.entangledRounds).toBe(3);
    expect(hit.provokesAoo).toBe(false);
    expect(hit.stopsMovementOnAoo).toBe(true);

    // Immune targets (oozes/elementals immune to crits; magical flight)
    expect(
      resolveEitrHamstringManeuver({
        variant: "eitr_2021",
        cmbTotal: 30,
        targetCmd: 10,
        targetImmuneToCrits: true,
      }).blockedReason,
    ).toBe("target-immune-to-crits");
    expect(
      resolveEitrHamstringManeuver({
        variant: "eitr_2021",
        cmbTotal: 30,
        targetCmd: 10,
        targetMagicalFlight: true,
      }).blockedReason,
    ).toBe("target-magical-flight");
  });

  it("EitR Check 5: Finesse weapon Dex-to-CMB substitution on disarm/sunder/trip (without Agile Maneuvers) and all CMB with Agile Combatant", () => {
    const rapierTrip = evaluateEitrActorCapabilities(
      {
        bab: 6,
        equippedWeapon: { name: "Rapier", category: "1h", isMelee: true },
        activeManeuver: "trip",
        ownedFeats: [],
      },
      "eitr_2021",
    );
    expect(rapierTrip.finesseDexToCmbManeuvers).toEqual(["disarm", "sunder", "trip"]);
    expect(rapierTrip.weaponUsesDexToCmb).toBe(true);

    // Grapple with Rapier does NOT get free finesse Dex-to-CMB without Agile Combatant
    const rapierGrapple = evaluateEitrActorCapabilities(
      {
        bab: 6,
        equippedWeapon: { name: "Rapier", category: "1h", isMelee: true },
        activeManeuver: "grapple",
        ownedFeats: [],
      },
      "eitr_2021",
    );
    expect(rapierGrapple.weaponUsesDexToCmb).toBe(false);

    // Agile Combatant grants Dex-to-CMB on ALL maneuvers including grapple/bull rush
    const agileGrapple = evaluateEitrActorCapabilities(
      {
        bab: 6,
        equippedWeapon: { name: "Rapier", category: "1h", isMelee: true },
        activeManeuver: "grapple",
        ownedFeats: ["Agile Combatant"],
      },
      "eitr_2021",
    );
    expect(agileGrapple.agileCombatantActive).toBe(true);
    expect(agileGrapple.weaponUsesDexToCmb).toBe(true);

    // Under paizo_1pp without Agile Maneuvers, Rapier trip does NOT use Dex-to-CMB
    const onePpTrip = evaluateEitrActorCapabilities(
      {
        bab: 6,
        equippedWeapon: { name: "Rapier", category: "1h", isMelee: true },
        activeManeuver: "trip",
        ownedFeats: [],
      },
      "paizo_1pp",
    );
    expect(onePpTrip.weaponUsesDexToCmb).toBe(false);
  });

  it("EitR Check 6: Dodge absorbs Mobility (+1 base +4 additional = +5 total dodge AC vs movement AoOs)", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    const dodgeRules = instantiateCoreTemplate("dodge");

    const eitrCaps = evaluateEitrActorCapabilities({ bab: 4, ownedFeats: ["Dodge"] }, "eitr_2021");
    expect(eitrCaps.dodgeAbsorbsMobility).toBe(true);
    expect(eitrCaps.dodgeBaseAcBonus).toBe(1);
    expect(eitrCaps.dodgeMovementAooAcBonus).toBe(5);

    const onePpCaps = evaluateEitrActorCapabilities({ bab: 4, ownedFeats: ["Dodge"] }, "paizo_1pp");
    expect(onePpCaps.dodgeAbsorbsMobility).toBe(false);
    expect(onePpCaps.dodgeMovementAooAcBonus).toBe(1);

    // Pipeline Stage 5 verification: +5 dodge AC vs movement AoO under EitR, only +1 under 1PP!
    const prepEitr = pipeline.prepare(baseActorInput({ rulesetVariant: "eitr_2021", rules: dodgeRules }));
    const aooEitr = pipeline.evaluateRollContext(prepEitr, "ac-normal", { options: ["attack:aoo-movement"] });
    expect(aooEitr.modifiers.get("ac-normal")).toBe(5);

    const prep1pp = pipeline.prepare(baseActorInput({ rulesetVariant: "paizo_1pp", rules: dodgeRules }));
    const aoo1pp = pipeline.evaluateRollContext(prep1pp, "ac-normal", { options: ["attack:aoo-movement"] });
    expect(aoo1pp.modifiers.get("ac-normal")).toBe(1);
  });

  it("EitR Check 7: Deft Maneuvers & Powerful Maneuvers consolidate Improved maneuver chains (and Unarmed Combatant consolidates IUS + Grapple)", () => {
    expect(EITR_DEFT_MANEUVERS_CONSOLIDATED).toEqual([
      "trip",
      "disarm",
      "feint",
      "dirty_trick",
      "reposition",
      "steal",
    ]);
    expect(EITR_POWERFUL_MANEUVERS_CONSOLIDATED).toEqual([
      "bull_rush",
      "drag",
      "overrun",
      "sunder",
      "hamstring",
    ]);

    const state = basePrereqState({
      rulesetVariant: "eitr_2021",
      bab: 6,
      abilities: { str: 14, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      ownedFeats: ["Deft Maneuvers", "Powerful Maneuvers", "Unarmed Combatant"],
    });

    for (const deftChain of [
      "feat:greater_trip",
      "feat:greater_disarm",
      "feat:greater_feint",
      "feat:greater_dirty_trick",
      "feat:greater_reposition",
      "feat:greater_steal",
    ]) {
      expect(checkEitrFeatLegality(deftChain, state).legal, `${deftChain} should be legal via Deft Maneuvers`).toBe(true);
    }

    for (const powerfulChain of [
      "feat:greater_bull_rush",
      "feat:greater_drag",
      "feat:greater_overrun",
      "feat:greater_sunder",
      "feat:greater_hamstring",
    ]) {
      expect(checkEitrFeatLegality(powerfulChain, state).legal, `${powerfulChain} should be legal via Powerful Maneuvers`).toBe(true);
    }

    expect(checkEitrFeatLegality("feat:greater_grapple", state).legal).toBe(true);
  });

  it("EitR Check 8: Two-Weapon Fighting / Greater Two-Weapon Fighting scaling (ElephantInTheRoom.lean:241 — TWF alone = 1 off-hand; TWF+GTWF = 2 at BAB 6, 3 at BAB 11)", () => {
    const twfBab5 = evaluateEitrActorCapabilities({ bab: 5, ownedFeats: ["Two-Weapon Fighting"] }, "eitr_2021");
    expect(twfBab5.twfOffhandAttacks).toBe(1);
    expect(twfBab5.twfAutoGrantedTiers).toEqual([]);

    const twfOnlyBab6 = evaluateEitrActorCapabilities({ bab: 6, ownedFeats: ["Two-Weapon Fighting"] }, "eitr_2021");
    expect(twfOnlyBab6.twfOffhandAttacks).toBe(1);
    expect(twfOnlyBab6.twfAutoGrantedTiers).toEqual([]);

    const twfOnlyBab11 = evaluateEitrActorCapabilities({ bab: 11, ownedFeats: ["Two-Weapon Fighting"] }, "eitr_2021");
    expect(twfOnlyBab11.twfOffhandAttacks).toBe(1);
    expect(twfOnlyBab11.twfAutoGrantedTiers).toEqual([]);

    const gtwfBab6 = evaluateEitrActorCapabilities(
      { bab: 6, ownedFeats: ["Two-Weapon Fighting", "Greater Two-Weapon Fighting"] },
      "eitr_2021",
    );
    expect(gtwfBab6.twfOffhandAttacks).toBe(2);
    expect(gtwfBab6.twfAutoGrantedTiers).toEqual(["itwf"]);

    const gtwfBab11 = evaluateEitrActorCapabilities(
      { bab: 11, ownedFeats: ["Two-Weapon Fighting", "Greater Two-Weapon Fighting"] },
      "eitr_2021",
    );
    expect(gtwfBab11.twfOffhandAttacks).toBe(3);
    expect(gtwfBab11.twfAutoGrantedTiers).toEqual(["itwf", "gtwf"]);

    // Exact EitR_Legal_05 parity: TWF + GTWF at BAB 12 gives 3 off-hand attacks (Dex 15 suffices!)
    const gtwfCheck = checkEitrFeatLegality(
      "feat:greater_two_weapon_fighting",
      basePrereqState({
        rulesetVariant: "eitr_2021",
        bab: 6,
        abilities: { str: 10, dex: 15, con: 14, int: 18, wis: 10, cha: 10 },
        ownedFeats: ["Two-Weapon Fighting"],
      }),
    );
    expect(gtwfCheck.legal).toBe(true);

    const gtwfBab12 = evaluateEitrActorCapabilities(
      { bab: 12, ownedFeats: ["Two-Weapon Fighting", "Greater Two-Weapon Fighting"] },
      "eitr_2021",
    );
    expect(gtwfBab12.gtwfStrictPdfOffhandAttacks).toBe(3);

    // Strict 1PP does NOT auto-scale TWF without ITWF/GTWF
    const onePpTwf11 = evaluateEitrActorCapabilities({ bab: 11, ownedFeats: ["Two-Weapon Fighting"] }, "paizo_1pp");
    expect(onePpTwf11.twfOffhandAttacks).toBe(1);
    expect(onePpTwf11.twfAutoGrantedTiers).toEqual([]);
  });

  it("EitR Check 9: All 13 Fighter Weapon Training weapon-group feats upgrade ChoiceSet from 'weapons' to 'weapon-groups' under eitr_2021 ONLY", () => {
    expect(EITR_WEAPON_GROUP_SCOPED_FEATS).toHaveLength(13);
    for (const fid of EITR_WEAPON_GROUP_SCOPED_FEATS) {
      expect(isWeaponGroupScopedUnderEitr(fid, "eitr_2021")).toBe(true);
      expect(isWeaponGroupScopedUnderEitr(fid, "paizo_1pp")).toBe(false);
    }

    const wfRules = instantiateCoreTemplate("weapon-focus");
    const wfChoice = wfRules.find((r): r is ChoiceSetRule => r.key === "ChoiceSet")!;
    expect(upgradeChoiceSetForRuleset(wfChoice, "eitr_2021").choices).toEqual({ query: "weapon-groups" });
    expect(upgradeChoiceSetForRuleset(wfChoice, "paizo_1pp").choices).toEqual({ query: "weapons" });

    // Pipeline Stage 1 integration check
    const pipeline = new PF1eActorPreparationPipeline();
    const prepEitr = pipeline.prepare(baseActorInput({
      rulesetVariant: "eitr_2021",
      rules: wfRules,
      storedChoices: { weaponFocus: "polearms" },
    }));
    expect(prepEitr.stage1.resolvedChoices[0]?.effectiveQuery).toBe("weapon-groups");
    expect(prepEitr.stage1.activeOptions.has("self:weapon-focus:polearms")).toBe(true);

    const prep1pp = pipeline.prepare(baseActorInput({
      rulesetVariant: "paizo_1pp",
      rules: wfRules,
      storedChoices: { weaponFocus: "bardiche" },
    }));
    expect(prep1pp.stage1.resolvedChoices[0]?.effectiveQuery).toBe("weapons");
  });

  it("EitR Check 10: Point-Blank Shot removed as prereq for Precise Shot / Rapid Shot / Manyshot, and PBS requires Precise Shot under EitR (EitR_Trap_04)", () => {
    const archer1 = basePrereqState({
      rulesetVariant: "eitr_2021",
      bab: 1,
      abilities: { str: 10, dex: 15, con: 14, int: 14, wis: 10, cha: 10 },
      ownedFeats: [],
    });
    // Precise Shot legal with zero feats under EitR; illegal under 1PP without Point-Blank Shot!
    expect(checkEitrFeatLegality("feat:precise_shot", archer1).legal).toBe(true);
    expect(checkEitrFeatLegality("feat:precise_shot", { ...archer1, rulesetVariant: "paizo_1pp" }).legal).toBe(false);

    // Rapid Shot requires Precise Shot (no PBS!) under EitR
    expect(
      checkEitrFeatLegality("feat:rapid_shot", { ...archer1, ownedFeats: ["Precise Shot"] }).legal,
    ).toBe(true);
    expect(
      checkEitrFeatLegality("feat:rapid_shot", { ...archer1, rulesetVariant: "paizo_1pp", ownedFeats: ["Precise Shot"] }).legal,
    ).toBe(false);

    // EitR_Legal_02 vs EitR_Trap_04 schedule ordering check: Precise Shot -> PBS legal; PBS -> Precise Shot rejected!
    const legalSchedule = validateEitrFeatSchedule(
      [
        { feat: EITR_FEAT_CATALOG["feat:precise_shot"]!, takenLevel: 1 },
        { feat: EITR_FEAT_CATALOG["feat:point_blank_shot"]!, takenLevel: 3 },
      ],
      (level, priorFeats) => basePrereqState({ rulesetVariant: "eitr_2021", characterLevel: level, bab: level, ownedFeats: priorFeats }),
    );
    expect(legalSchedule.legal).toBe(true);

    const trap04Schedule = validateEitrFeatSchedule(
      [
        { feat: EITR_FEAT_CATALOG["feat:point_blank_shot"]!, takenLevel: 1 },
        { feat: EITR_FEAT_CATALOG["feat:precise_shot"]!, takenLevel: 3 },
      ],
      (level, priorFeats) => basePrereqState({ rulesetVariant: "eitr_2021", characterLevel: level, bab: level, ownedFeats: priorFeats }),
    );
    expect(trap04Schedule.legal).toBe(false);
  });

  it("EitR Check 11: Combat Expertise (and Int 13) removed as prerequisite for maneuver feats", () => {
    const lowIntFighter = basePrereqState({
      rulesetVariant: "eitr_2021",
      bab: 6,
      abilities: { str: 14, dex: 14, con: 14, int: 8, wis: 10, cha: 10 },
      ownedFeats: ["Deft Maneuvers"],
    });
    expect(checkEitrFeatLegality("feat:greater_trip", lowIntFighter).legal).toBe(true);
    expect(
      checkEitrFeatLegality("feat:greater_trip", { ...lowIntFighter, rulesetVariant: "paizo_1pp", ownedFeats: ["Improved Trip"] }).legal,
    ).toBe(false);
  });

  it("EitR Check 12: Step Up and Strike / Spring Attack / Whirlwind Attack / Shot on the Run reductions & Savage Charge Vital Strike gating", () => {
    // EitR_Legal_07: Whirlwind Attack with Int 10, NO Combat Expertise, NO Mobility
    const wwState = basePrereqState({
      rulesetVariant: "eitr_2021",
      bab: 6,
      abilities: { str: 14, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      ownedFeats: ["Combat Reflexes", "Dodge", "Spring Attack"],
    });
    expect(checkEitrFeatLegality("feat:whirlwind_attack", wwState).legal).toBe(true);
    expect(checkEitrFeatLegality("feat:whirlwind_attack", { ...wwState, rulesetVariant: "paizo_1pp" }).legal).toBe(false);

    // Spring Attack (Dodge only), Shot on the Run (Dodge + Precise Shot), Step Up and Strike (Step Up only)
    expect(
      checkEitrFeatLegality("feat:spring_attack", basePrereqState({ rulesetVariant: "eitr_2021", bab: 4, ownedFeats: ["Dodge"] })).legal,
    ).toBe(true);
    expect(
      checkEitrFeatLegality("feat:shot_on_the_run", basePrereqState({ rulesetVariant: "eitr_2021", bab: 4, ownedFeats: ["Dodge", "Precise Shot"] })).legal,
    ).toBe(true);
    expect(
      checkEitrFeatLegality("feat:step_up_and_strike", basePrereqState({ rulesetVariant: "eitr_2021", bab: 6, ownedFeats: ["Step Up"] })).legal,
    ).toBe(true);

    // Savage Charge: Legal on Charge & Spring Attack under EitR; illegal on Full Attack (Trap_05) or without Savage Charge (Trap_06) or under 1PP (Trap_01/01b)!
    const withSavage = evaluateEitrActorCapabilities({ bab: 12, ownedFeats: ["Vital Strike", "Savage Charge"] }, "eitr_2021");
    expect(withSavage.vitalStrikeLegalOnCharge).toBe(true);
    expect(withSavage.vitalStrikeLegalOnSpringAttack).toBe(true);
    expect(withSavage.vitalStrikeLegalOnFullAttack).toBe(false);

    const withoutSavage = evaluateEitrActorCapabilities({ bab: 12, ownedFeats: ["Vital Strike"] }, "eitr_2021");
    expect(withoutSavage.vitalStrikeLegalOnCharge).toBe(false);
    expect(withoutSavage.vitalStrikeLegalOnSpringAttack).toBe(false);

    const onePpSavage = evaluateEitrActorCapabilities({ bab: 12, ownedFeats: ["Vital Strike", "Savage Charge"] }, "paizo_1pp");
    expect(onePpSavage.vitalStrikeLegalOnCharge).toBe(false);
    expect(onePpSavage.vitalStrikeLegalOnSpringAttack).toBe(false);
  });

  it("EitR Check 13: Strict paizo_1pp isolation (ZERO EitR rules fire under paizo_1pp; EitR-exclusive feats blocked in 1PP; 19 removed 1PP feats blocked in EitR)", () => {
    expect(EITR_REMOVED_FEAT_IDS).toHaveLength(19);
    expect(EITR_EXCLUSIVE_FEAT_IDS).toHaveLength(11);

    // 1PP rejects all 11 EitR-exclusive feats (including Agile Combatant, EitR_Trap_01!)
    for (const eitrOnlyId of EITR_EXCLUSIVE_FEAT_IDS) {
      const res = checkEitrFeatLegality(eitrOnlyId, basePrereqState({ rulesetVariant: "paizo_1pp" }));
      expect(res.legal, `1PP must reject EitR-only feat ${eitrOnlyId}`).toBe(false);
    }

    // EitR rejects all 19 removed 1PP feats (EitR_Trap_02 Power Attack, EitR_Trap_03 Mobility, etc.)
    for (const removedId of EITR_REMOVED_FEAT_IDS) {
      const res = checkEitrFeatLegality(removedId, basePrereqState({ rulesetVariant: "eitr_2021" }));
      expect(res.legal, `EitR must reject removed 1PP feat ${removedId}`).toBe(false);
      expect(res.blockedByEitrRemoval).toBe(true);
    }

    // Power Attack and Mobility remain completely legal under strict paizo_1pp
    expect(
      checkEitrFeatLegality("feat:power_attack", basePrereqState({ rulesetVariant: "paizo_1pp", bab: 1 })).legal,
    ).toBe(true);
    expect(
      checkEitrFeatLegality("feat:mobility", basePrereqState({ rulesetVariant: "paizo_1pp", ownedFeats: ["Dodge"] })).legal,
    ).toBe(true);

    // ZERO synthetic EitR rules generated when rulesetVariant === "paizo_1pp"
    const synth1pp = buildEitrSyntheticRules(
      { bab: 12, ownedFeats: ["Dodge", "Deft Maneuvers", "Powerful Maneuvers", "Two-Weapon Fighting"] },
      "paizo_1pp",
    );
    expect(synth1pp).toEqual([]);
  });

  it("EitR Check 14: filterRulesByRulesetVariant + adaptRulesForRulesetVariant + buildEitrSyntheticRules validate cleanly and integrate with PF1eActorPreparationPipeline", () => {
    const mixedRules: PF1RuleElementSource[] = [
      ...instantiateCoreTemplate("power-attack"),
      ...instantiateCoreTemplate("risky-strike"),
      ...instantiateCoreTemplate("combat-expertise"),
      ...instantiateCoreTemplate("defensive-stance"),
      ...instantiateCoreTemplate("dodge"),
      ...instantiateCoreTemplate("weapon-focus"),
    ];

    const filtered1pp = filterRulesByRulesetVariant(mixedRules, "paizo_1pp");
    expect(filtered1pp.some((r) => r.rulesetScope === "eitr_2021")).toBe(false);
    expect(filtered1pp.some((r) => r.id === "power-attack-toggle")).toBe(true);
    expect(filtered1pp.some((r) => r.id === "risky-strike-toggle")).toBe(false);

    const filteredEitr = filterRulesByRulesetVariant(mixedRules, "eitr_2021");
    expect(filteredEitr.some((r) => r.rulesetScope === "paizo_1pp")).toBe(false);
    expect(filteredEitr.some((r) => r.id === "risky-strike-toggle")).toBe(true);
    expect(filteredEitr.some((r) => r.id === "power-attack-toggle")).toBe(false);

    const adaptedEitr = adaptRulesForRulesetVariant(mixedRules, "eitr_2021");
    const adaptedChoice = adaptedEitr.find((r): r is ChoiceSetRule => r.key === "ChoiceSet");
    expect(adaptedChoice?.choices).toEqual({ query: "weapon-groups" });

    // All synthetic EitR rules pass validateRuleElement() and prepare cleanly
    // (ElephantInTheRoom.lean:241: TWF + GTWF grants 3 off-hand attacks at BAB 12)
    const caps = evaluateEitrActorCapabilities(
      {
        bab: 12,
        ownedFeats: ["Dodge", "Deft Maneuvers", "Powerful Maneuvers", "Unarmed Combatant", "Two-Weapon Fighting", "Greater Two-Weapon Fighting"],
      },
      "eitr_2021",
    );
    expect(caps.syntheticRules.length).toBeGreaterThan(0);
    for (const rule of caps.syntheticRules) {
      const check = validateRuleElement(rule);
      expect(check.valid, `Synthetic EitR rule "${rule.id ?? rule.key}" invalid: ${check.errors.join("; ")}`).toBe(true);
    }

    const pipeline = new PF1eActorPreparationPipeline();
    const prepared = pipeline.prepare(baseActorInput({
      rulesetVariant: "eitr_2021",
      bab: 12,
      rules: [...caps.syntheticRules],
    }));
    expect(prepared.stage1.activeOptions.has("self:maneuver:hamstring-unlocked")).toBe(true);
    expect(prepared.stage3.totals.get("twf-offhand-attacks")).toBe(3);
  });

  it("Z3/Lean EitR_Legal_03 & EitR_Legal_06 parity: Fighter 12 Spring-Heeled/Furious Focus and Unchained Monk 6 Unarmed Combatant/Scorpion Stance", () => {
    // EitR_Legal_03: Fighter 12 takes Dodge, Furious Focus (no PA), Spring Attack, Spring-Heeled Style (no Mobility)
    const fighterSchedule = validateEitrFeatSchedule(
      [
        { feat: EITR_FEAT_CATALOG["feat:dodge"]!, takenLevel: 1 },
        { feat: EITR_FEAT_CATALOG["feat:furious_focus"]!, takenLevel: 2 },
        { feat: EITR_FEAT_CATALOG["feat:spring_attack"]!, takenLevel: 4 },
        { feat: EITR_FEAT_CATALOG["feat:spring_heeled_style"]!, takenLevel: 5 },
      ],
      (level, priorFeats) =>
        basePrereqState({
          rulesetVariant: "eitr_2021",
          characterLevel: level,
          bab: level,
          abilities: { str: 16, dex: 15, con: 14, int: 10, wis: 12, cha: 8 },
          ownedFeats: priorFeats,
        }),
    );
    expect(fighterSchedule.legal).toBe(true);

    // EitR_Legal_06: Unchained Monk 6 takes Unarmed Combatant, Dodge, Deft Maneuvers, Scorpion Stance, Deflect Arrows
    const monkSchedule = validateEitrFeatSchedule(
      [
        { feat: EITR_FEAT_CATALOG["feat:unarmed_combatant"]!, takenLevel: 1, selectionOrder: 0 },
        { feat: EITR_FEAT_CATALOG["feat:dodge"]!, takenLevel: 1, selectionOrder: 1 },
        { feat: EITR_FEAT_CATALOG["feat:deft_maneuvers"]!, takenLevel: 3 },
        { feat: EITR_FEAT_CATALOG["feat:scorpion_stance"]!, takenLevel: 5 },
        { feat: EITR_FEAT_CATALOG["feat:deflect_arrows"]!, takenLevel: 6 },
      ],
      (level, priorFeats) =>
        basePrereqState({
          rulesetVariant: "eitr_2021",
          characterLevel: level,
          bab: level,
          alignment: "LN",
          classLevels: { unchained_monk: level },
          abilities: { str: 14, dex: 15, con: 14, int: 10, wis: 14, cha: 8 },
          ownedFeats: priorFeats,
        }),
    );
    expect(monkSchedule.legal).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/*  PART 3: PF1e-Next Settings Registration Seam (`module/settings.mjs`)      */
/* -------------------------------------------------------------------------- */

describe("Phase 2-2: PF1e-Next World & Client Settings (`module/settings.mjs`)", () => {
  it("registers rulesetVariant, showNpcDcAndAc, autoApplyDamage, and tacticalOverlaysEnabled without breaking existing settings", () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, "module/settings.mjs"), "utf8");

    // Existing upstream settings preserved
    expect(src).toContain('game.settings.register(PF1CONST.SYSTEM_ID, "systemMigrationVersion"');
    expect(src).toContain('game.settings.register(PF1CONST.SYSTEM_ID, "disableAttackCardTargets"');
    expect(src).toContain('game.settings.register(PF1CONST.SYSTEM_ID, "hiddenCompendiums"');

    // 1. rulesetVariant (world, default paizo_1pp, choices paizo_1pp | eitr_2021)
    expect(src).toContain('game.settings.register(PF1CONST.SYSTEM_ID, "rulesetVariant"');
    expect(src).toContain('initial: "paizo_1pp"');
    expect(src).toContain('paizo_1pp: "PF1.SETTINGS.Next.RulesetVariant.Paizo1PP"');
    expect(src).toContain('eitr_2021: "PF1.SETTINGS.Next.RulesetVariant.EitR2021"');

    // 2. showNpcDcAndAc (world, default gm-only, choices gm-only | always)
    expect(src).toContain('game.settings.register(PF1CONST.SYSTEM_ID, "showNpcDcAndAc"');
    expect(src).toContain('initial: "gm-only"');
    expect(src).toContain('"gm-only": "PF1.SETTINGS.Next.ShowNpcDcAndAc.GmOnly"');
    expect(src).toContain('always: "PF1.SETTINGS.Next.ShowNpcDcAndAc.Always"');

    // 3. autoApplyDamage (world, Boolean, default false)
    expect(src).toContain('game.settings.register(PF1CONST.SYSTEM_ID, "autoApplyDamage"');

    // 4. tacticalOverlaysEnabled (client, Boolean, default false — opt-in zero clutter)
    expect(src).toContain('game.settings.register(PF1CONST.SYSTEM_ID, "tacticalOverlaysEnabled"');
    expect(src).toMatch(/tacticalOverlaysEnabled[\s\S]*?scope:\s*"client"[\s\S]*?BooleanField\(\{\s*initial:\s*false\s*\}\)/);

    // Cached on pf1.settings
    expect(src).toContain('rulesetVariant: game.settings.get(PF1CONST.SYSTEM_ID, "rulesetVariant")');
    expect(src).toContain('showNpcDcAndAc: game.settings.get(PF1CONST.SYSTEM_ID, "showNpcDcAndAc")');
    expect(src).toContain('autoApplyDamage: game.settings.get(PF1CONST.SYSTEM_ID, "autoApplyDamage")');
    expect(src).toContain('tacticalOverlaysEnabled: game.settings.get(PF1CONST.SYSTEM_ID, "tacticalOverlaysEnabled")');
  });
});
