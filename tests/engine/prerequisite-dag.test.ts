import { describe, expect, it } from "vitest";

import {
  EITR_REMOVED_FEAT_IDS,
  EITR_WEAPON_GROUP_SCOPED_FEATS,
  PrerequisiteDAG,
  checkFeatPrerequisites,
  computeAutoGrantedProficienciesAndFeats,
  getEitrGtwfOffhandAttacks,
  isEitrRemovedFeat,
  isVitalStrikeLegal,
  parseAlignmentRequirement,
  resolveClassFeaturesWithArchetypes,
  validateFeatSchedule,
  type ActorPrerequisiteState,
  type ArchetypeReplaceRule,
  type FeatDefinition,
} from "../../module/engine/index";

const BASE_ABILITIES = { str: 16, dex: 14, con: 14, int: 13, wis: 12, cha: 10 } as const;

describe("PrerequisiteDAG — Prerequisites, Archetype Delays, Proficiencies & EitR 2021 Switch", () => {
  it("matches ElephantInTheRoom.lean counts (19 removed feats, 13 weapon-group scoped feats)", () => {
    expect(EITR_REMOVED_FEAT_IDS).toHaveLength(19);
    expect(EITR_WEAPON_GROUP_SCOPED_FEATS).toHaveLength(13);
    expect(isEitrRemovedFeat("Power Attack")).toBe(true);
    expect(isEitrRemovedFeat("feat:weapon_finesse")).toBe(true);
    expect(isEitrRemovedFeat("Dodge")).toBe(false);
  });

  it("enforces class levels, BAB, abilities, skills, alignment, and Unchained/Fighter equivalences", () => {
    const greaterWeaponFocus: FeatDefinition = {
      id: "feat:greater_weapon_focus",
      name: "Greater Weapon Focus",
      prerequisites: [
        { kind: "feat", featId: "Weapon Focus" },
        { kind: "class-level", classTag: "fighter", minLevel: 8 },
      ],
    };

    const fighter7: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 7,
      bab: 7,
      alignment: "LN",
      abilities: BASE_ABILITIES,
      classLevels: { fighter: 7 },
      skillRanks: {},
      ownedFeats: ["Weapon Focus"],
    };
    expect(checkFeatPrerequisites(greaterWeaponFocus, fighter7).legal).toBe(false);

    const fighter8: ActorPrerequisiteState = { ...fighter7, characterLevel: 8, bab: 8, classLevels: { fighter: 8 } };
    expect(checkFeatPrerequisites(greaterWeaponFocus, fighter8).legal).toBe(true);

    // Brawler 8 counts as Fighter 8 for combat feat prerequisites
    const brawler8: ActorPrerequisiteState = { ...fighter8, classLevels: { brawler: 8 } };
    expect(checkFeatPrerequisites(greaterWeaponFocus, brawler8).legal).toBe(true);

    // Unchained Monk counts as Monk for Monk-level prerequisites
    const monkFeat: FeatDefinition = {
      id: "feat:medusas_wrath",
      name: "Medusa's Wrath",
      prerequisites: [
        { kind: "class-level", classTag: "monk", minLevel: 10 },
        { kind: "alignment", requirement: "any lawful" },
        { kind: "skill", skill: "Acrobatics", minRanks: 5 },
      ],
    };
    const uMonk10: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 10,
      bab: 10,
      alignment: "LG",
      abilities: BASE_ABILITIES,
      classLevels: { unchained_monk: 10 },
      skillRanks: { Acrobatics: 10 },
      ownedFeats: [],
    };
    expect(checkFeatPrerequisites(monkFeat, uMonk10).legal).toBe(true);
    expect(checkFeatPrerequisites(monkFeat, { ...uMonk10, alignment: "CG" }).legal).toBe(false);
    expect(parseAlignmentRequirement("non-lawful").has("LG")).toBe(false);
    expect(parseAlignmentRequirement("non-lawful").has("CN")).toBe(true);
  });

  it("propagates archetype feature replacements, Cave Druid Wild Shape delay (L4 -> L6), and conflicts", () => {
    const caveDruid: ArchetypeReplaceRule = {
      key: "ArchetypeReplace",
      id: "archetype:druid:cave-druid",
      baseClassTag: "druid",
      replaces: [{ featureTag: "class_feature:druid:woodland_stride" }],
      alters: [{ featureTag: "class_feature:druid:wild_shape", delayToLevel: 6 }],
      adds: [{ uuid: "Compendium.pf1.class-abilities.tunnelrunner", featureTag: "tunnelrunner", level: 2 }],
    };

    const baseFeatures = [
      { classTag: "druid", featureTag: "class_feature:druid:woodland_stride", unlockLevel: 2 },
      { classTag: "druid", featureTag: "class_feature:druid:wild_shape", unlockLevel: 4 },
    ];

    const naturalSpell: FeatDefinition = {
      id: "feat:natural_spell",
      name: "Natural Spell",
      prerequisites: [
        { kind: "ability", ability: "wis", min: 13 },
        { kind: "class-feature", featureTag: "wild_shape" },
      ],
    };

    // Cave Druid level 5: Wild Shape delayed to L6 -> Natural Spell ILLEGAL!
    const druid5: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 5,
      bab: 3,
      alignment: "NG",
      abilities: { str: 10, dex: 12, con: 14, int: 10, wis: 18, cha: 10 },
      classLevels: { druid: 5 },
      skillRanks: {},
      ownedFeats: [],
      baseClassFeatures: baseFeatures,
      archetypes: [caveDruid],
    };
    expect(checkFeatPrerequisites(naturalSpell, druid5).legal).toBe(false);

    // Cave Druid level 6: Wild Shape unlocked -> Natural Spell LEGAL!
    const druid6: ActorPrerequisiteState = { ...druid5, characterLevel: 6, bab: 4, classLevels: { druid: 6 } };
    expect(checkFeatPrerequisites(naturalSpell, druid6).legal).toBe(true);

    // Conflicting second archetype also replacing Woodland Stride -> conflict detected!
    const conflictingArch: ArchetypeReplaceRule = {
      key: "ArchetypeReplace",
      id: "archetype:druid:blight-druid",
      baseClassTag: "druid",
      replaces: [{ featureTag: "class_feature:druid:woodland_stride" }],
      alters: [],
      adds: [],
    };
    const resolved = resolveClassFeaturesWithArchetypes(
      { druid: 6 },
      baseFeatures,
      [caveDruid, conflictingArch],
    );
    expect(resolved.conflicts).toHaveLength(1);
    expect(resolved.conflicts[0]?.featureTag).toBe("class_feature:druid:woodland_stride");
  });

  it("auto-grants class proficiencies and respects archetype removals (Kensai, Lore Warden, Ecclesitheurge)", () => {
    const fighterGrant = computeAutoGrantedProficienciesAndFeats({ fighter: 1 });
    expect(fighterGrant.proficiencies.has("tower_shield")).toBe(true);
    expect(fighterGrant.proficiencies.has("heavy_armor")).toBe(true);
    expect(fighterGrant.proficiencies.has("martial_weapons")).toBe(true);
    expect(fighterGrant.autoFeats.has("feat:tower_shield_proficiency")).toBe(true);

    // Lore Warden Fighter loses medium/heavy/shield/tower shield
    const loreWarden = computeAutoGrantedProficienciesAndFeats(
      { fighter: 1 },
      ["archetype:fighter:lore-warden"],
    );
    expect(loreWarden.proficiencies.has("light_armor")).toBe(true);
    expect(loreWarden.proficiencies.has("heavy_armor")).toBe(false);
    expect(loreWarden.proficiencies.has("shield")).toBe(false);
    expect(loreWarden.proficiencies.has("tower_shield")).toBe(false);

    // Magus gains Medium Armor at L7 and Heavy Armor at L13 (unless Kensai)
    expect(computeAutoGrantedProficienciesAndFeats({ magus: 6 }).proficiencies.has("medium_armor")).toBe(false);
    expect(computeAutoGrantedProficienciesAndFeats({ magus: 7 }).proficiencies.has("medium_armor")).toBe(true);
    expect(computeAutoGrantedProficienciesAndFeats({ magus: 13 }).proficiencies.has("heavy_armor")).toBe(true);
    expect(
      computeAutoGrantedProficienciesAndFeats({ magus: 13 }, ["archetype:magus:kensai"]).proficiencies.has("light_armor"),
    ).toBe(false);

    // Cleric Shield Focus prereq satisfied by auto-granted Shield Proficiency, blocked on Ecclesitheurge
    const shieldFocus: FeatDefinition = {
      id: "feat:shield_focus",
      name: "Shield Focus",
      prerequisites: [
        { kind: "bab", min: 1 },
        { kind: "feat", featId: "Shield Proficiency" },
      ],
    };
    const cleric2: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 2,
      bab: 1,
      alignment: "NG",
      abilities: BASE_ABILITIES,
      classLevels: { cleric: 2 },
      skillRanks: {},
      ownedFeats: [],
    };
    expect(checkFeatPrerequisites(shieldFocus, cleric2).legal).toBe(true);
    expect(
      checkFeatPrerequisites(shieldFocus, { ...cleric2, archetypeIds: ["archetype:cleric:ecclesitheurge"] }).legal,
    ).toBe(false);
  });

  it("switches cleanly between strict paizo_1pp and optional eitr_2021 without cross-contamination", () => {
    const powerAttack: FeatDefinition = {
      id: "feat:power_attack",
      name: "Power Attack",
      prerequisites: [
        { kind: "ability", ability: "str", min: 13 },
        { kind: "bab", min: 1 },
      ],
    };
    const cleave: FeatDefinition = {
      id: "feat:cleave",
      name: "Cleave",
      prerequisites: [
        { kind: "ability", ability: "str", min: 13 },
        { kind: "bab", min: 1 },
        { kind: "feat", featId: "Power Attack" },
      ],
    };
    const greaterTrip: FeatDefinition = {
      id: "feat:greater_trip",
      name: "Greater Trip",
      prerequisites: [
        { kind: "bab", min: 6 },
        { kind: "feat", featId: "Combat Expertise" },
        { kind: "feat", featId: "Improved Trip" },
      ],
    };

    const baseFighter6: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 6,
      bab: 6,
      alignment: "N",
      abilities: BASE_ABILITIES,
      classLevels: { fighter: 6 },
      skillRanks: {},
      ownedFeats: ["Deft Maneuvers"],
    };

    // Under strict paizo_1pp: Power Attack is legal; Cleave (without Power Attack) & Greater Trip (with Deft Maneuvers) are ILLEGAL!
    expect(checkFeatPrerequisites(powerAttack, baseFighter6).legal).toBe(true);
    expect(checkFeatPrerequisites(cleave, baseFighter6).legal).toBe(false);
    expect(checkFeatPrerequisites(greaterTrip, baseFighter6).legal).toBe(false);

    // Under eitr_2021: Power Attack is removed (blocked); Cleave satisfied universally at BAB >= 1; Greater Trip satisfied by Deft Maneuvers!
    const eitrFighter6: ActorPrerequisiteState = { ...baseFighter6, rulesetVariant: "eitr_2021" };
    const paEitr = checkFeatPrerequisites(powerAttack, eitrFighter6);
    expect(paEitr.legal).toBe(false);
    expect(paEitr.blockedByEitrRemoval).toBe(true);
    expect(checkFeatPrerequisites(cleave, eitrFighter6).legal).toBe(true);
    expect(checkFeatPrerequisites(greaterTrip, eitrFighter6).legal).toBe(true);

    // BAB 0 wizard under EitR does NOT get universal Power Attack (Risky Strike requires BAB >= 1)
    const eitrBab0: ActorPrerequisiteState = { ...eitrFighter6, bab: 0, classLevels: { wizard: 1 } };
    expect(checkFeatPrerequisites(cleave, eitrBab0).legal).toBe(false);

    // GTWF auto-scaling & Savage Charge non-interference
    expect(getEitrGtwfOffhandAttacks(6, true, true)).toBe(2);
    expect(getEitrGtwfOffhandAttacks(11, true, true)).toBe(3);
    expect(isVitalStrikeLegal("paizo_1pp", true, "charge")).toBe(false);
    expect(isVitalStrikeLegal("paizo_1pp", true, "springAttack")).toBe(false);
    expect(isVitalStrikeLegal("eitr_2021", true, "charge")).toBe(true);
    expect(isVitalStrikeLegal("eitr_2021", true, "springAttack")).toBe(true);
    expect(isVitalStrikeLegal("eitr_2021", false, "charge")).toBe(false);
  });

  it("detects cyclic feat dependencies and validates chronological schedules", () => {
    const dag = new PrerequisiteDAG();
    const featA: FeatDefinition = {
      id: "feat:cycle_a",
      name: "Cycle A",
      prerequisites: [{ kind: "feat", featId: "feat:cycle_b" }],
    };
    const featB: FeatDefinition = {
      id: "feat:cycle_b",
      name: "Cycle B",
      prerequisites: [{ kind: "feat", featId: "feat:cycle_a" }],
    };

    const res = dag.validateSchedule(
      [
        { feat: featA, takenLevel: 1 },
        { feat: featB, takenLevel: 3 },
      ],
      (level, priorFeats) => ({
        rulesetVariant: "paizo_1pp",
        characterLevel: level,
        bab: level,
        alignment: "N",
        abilities: BASE_ABILITIES,
        classLevels: { fighter: level },
        skillRanks: {},
        ownedFeats: priorFeats,
      }),
    );

    expect(res.hasCycle).toBe(true);
    expect(res.legal).toBe(false);
    expect(res.cycleNodes).toEqual(expect.arrayContaining(["feat:cycle_a", "feat:cycle_b"]));
  });
});
