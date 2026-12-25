import { describe, expect, it } from "vitest";
import {
  CREATURE_TYPE_TO_KNOWLEDGE,
  buildMonsterFactCatalog,
  computeKnowledgeFactsUnlocked,
  computeMonsterIdentificationDc,
  computeProgressiveRecallDcAdjustment,
  createKnowledgeSequenceRng,
  resolveCanonicalCreatureKnowledgeSkill,
  resolveKnowledgeCheck,
  resolvePlayerRequestedFacts,
  sanitizeRevealedFactsForPlayers,
  type KnowledgeActorSkillOption,
  type KnowledgeTargetProfile,
} from "../../module/engine/knowledge-engine";

function makeSkill(overrides: Partial<KnowledgeActorSkillOption> = {}): KnowledgeActorSkillOption {
  return {
    id: "knowledge.arcana",
    label: "Knowledge (arcana)",
    fullName: "Knowledge (arcana)",
    grouping: "knowledge",
    rank: 5,
    mod: 11,
    ability: "int",
    requiresTraining: true,
    isKnowledge: true,
    isProfession: false,
    isLore: false,
    appliedSourceTags: [],
    ...overrides,
  };
}

const DRAGON_TARGET: KnowledgeTargetProfile = {
  targetId: "npc-dragon",
  speciesKey: "young_red_dragon",
  name: "Young Red Dragon",
  cr: 10,
  creatureTypes: ["dragon"],
  creatureSubtypes: ["fire"],
  rarity: "standard",
};

describe("PF1e RAW Knowledge Check & Creature Identification Engine", () => {
  it("routes all 13 PF1e creature types (including Foundry camelCase) to canonical Knowledge sub-skills", () => {
    const expected: Record<string, string> = {
      aberration: "knowledge.dungeoneering",
      animal: "knowledge.nature",
      construct: "knowledge.arcana",
      dragon: "knowledge.arcana",
      fey: "knowledge.nature",
      humanoid: "knowledge.local",
      magicalBeast: "knowledge.arcana",
      "magical beast": "knowledge.arcana",
      monstrousHumanoid: "knowledge.nature",
      "monstrous humanoid": "knowledge.nature",
      ooze: "knowledge.dungeoneering",
      outsider: "knowledge.planes",
      plant: "knowledge.nature",
      undead: "knowledge.religion",
      vermin: "knowledge.nature",
    };

    expect(Object.keys(CREATURE_TYPE_TO_KNOWLEDGE)).toHaveLength(13);
    for (const [ctype, expectedSkillId] of Object.entries(expected)) {
      const routing = resolveCanonicalCreatureKnowledgeSkill([ctype]);
      expect(routing.canonicalSkillId).toBe(expectedSkillId);
    }

    const consolidatedDragon = resolveCanonicalCreatureKnowledgeSkill(["dragon"], { consolidated: true });
    expect(consolidatedDragon.effectiveSkillId).toBe("spellcraft");
  });

  it("computes exact PF1e RAW rarity and fractional CR DCs (rounding down)", () => {
    expect(computeMonsterIdentificationDc({ cr: 0.5, rarity: "standard" }).dc).toBe(10);
    expect(computeMonsterIdentificationDc({ cr: 0.33, rarity: "common" }).dc).toBe(5);
    expect(computeMonsterIdentificationDc({ cr: 5, rarity: "common" }).dc).toBe(10);
    expect(computeMonsterIdentificationDc({ cr: 5, rarity: "standard" }).dc).toBe(15);
    expect(computeMonsterIdentificationDc({ cr: 5, rarity: "rare" }).dc).toBe(20);
    expect(computeMonsterIdentificationDc({ cr: 5, rarity: "common", kirinStyle: true }).dc).toBe(20);
    expect(computeMonsterIdentificationDc({ cr: 5, rarity: "standard", gmModifier: 2 }).dc).toBe(17);
    expect(computeMonsterIdentificationDc({ cr: 10, manualDc: 22 }).dc).toBe(22);

    expect(computeKnowledgeFactsUnlocked(19, 20, false)).toBe(0);
    expect(computeKnowledgeFactsUnlocked(20, 20, true)).toBe(1);
    expect(computeKnowledgeFactsUnlocked(24, 20, true)).toBe(1);
    expect(computeKnowledgeFactsUnlocked(25, 20, true)).toBe(2);
    expect(computeKnowledgeFactsUnlocked(35, 20, true)).toBe(4);
  });

  it("does NOT auto-fail on natural 1 or auto-succeed on natural 20 (PF1e skill RAW)", () => {
    const nat1Pass = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: makeSkill({ mod: 20 }),
      target: DRAGON_TARGET,
      rng: createKnowledgeSequenceRng([1]),
    });
    expect(nat1Pass.total).toBe(21);
    expect(nat1Pass.passed).toBe(true);
    expect(nat1Pass.factsUnlocked).toBe(1);

    const nat20Fail = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: makeSkill({ mod: -1, rank: 1 }),
      target: DRAGON_TARGET, // DC 20
      rng: createKnowledgeSequenceRng([20]),
    });
    expect(nat20Fail.total).toBe(19);
    expect(nat20Fail.passed).toBe(false);
    expect(nat20Fail.factsUnlocked).toBe(0);
  });

  it("enforces the untrained DC 10 ceiling on Knowledge checks and honors RAW bypasses", () => {
    const untrained = makeSkill({ rank: 0, mod: 4 });

    // Blocked on DC 20 without bypass
    const blocked = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-ftr",
      actorName: "Valeros",
      selectedSkill: untrained,
      target: DRAGON_TARGET,
      rng: createKnowledgeSequenceRng([20]),
    });
    expect(blocked.eligibility.eligible).toBe(false);
    expect(blocked.eligibility.blockReasons).toContain("untrained-dc-exceeds-10");
    expect(blocked.passed).toBe(false);

    // Allowed untrained on standard CR 1/2 (DC 10)
    const allowedFractional = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-ftr",
      actorName: "Valeros",
      selectedSkill: makeSkill({ id: "knowledge.local", label: "Knowledge (local)", rank: 0, mod: 2 }),
      target: {
        speciesKey: "goblin",
        name: "Goblin",
        cr: 0.5,
        creatureTypes: ["humanoid"],
        rarity: "standard",
      },
      rng: createKnowledgeSequenceRng([10]),
    });
    expect(allowedFractional.eligibility.eligible).toBe(true);
    expect(allowedFractional.dc).toBe(10);
    expect(allowedFractional.total).toBe(12);
    expect(allowedFractional.passed).toBe(true);

    // Allowed untrained on DC 20 with Bardic Knowledge (and avoids double-counting when already in skill.mod)
    const bardic = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-brd",
      actorName: "Lem",
      selectedSkill: makeSkill({ rank: 0, mod: 8, appliedSourceTags: ["Bardic Knowledge"] }),
      capabilities: { hasBardicKnowledge: true, bardicKnowledgeLevel: 10 },
      target: DRAGON_TARGET,
      rng: createKnowledgeSequenceRng([15]),
    });
    expect(bardic.eligibility.eligible).toBe(true);
    expect(bardic.eligibility.untrainedBypassSource).toBe("Bardic Knowledge");
    expect(bardic.situationalDelta).toBe(0);
    expect(bardic.total).toBe(23);
    expect(bardic.passed).toBe(true);

    // Allowed untrained with Library research + circumstance bonus
    const library = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-ftr",
      actorName: "Valeros",
      selectedSkill: untrained,
      target: DRAGON_TARGET,
      useLibrary: true,
      libraryBonus: 4,
      rng: createKnowledgeSequenceRng([14]),
    });
    expect(library.eligibility.eligible).toBe(true);
    expect(library.effectiveModifier).toBe(8);
    expect(library.total).toBe(22);
    expect(library.passed).toBe(true);
  });

  it("supports arbitrary alternate skills such as Profession (sailor) with Trained-Only & -5 partial penalty rules", () => {
    const sailorTrained: KnowledgeActorSkillOption = {
      id: "profession.sailor",
      label: "Profession (sailor)",
      fullName: "Profession (sailor)",
      grouping: "profession",
      rank: 6,
      mod: 12,
      ability: "wis",
      requiresTraining: true,
      isKnowledge: false,
      isProfession: true,
      isLore: false,
    };

    const seaSerpent: KnowledgeTargetProfile = {
      speciesKey: "sea_serpent",
      name: "Sea Serpent",
      cr: 12,
      creatureTypes: ["magicalBeast"],
      creatureSubtypes: ["aquatic"],
      rarity: "standard",
    };

    const sailorCheck = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-pirate",
      actorName: "Besmara's Mate",
      selectedSkill: sailorTrained,
      target: seaSerpent, // DC 22
      applyPartialRelatednessPenalty: true,
      rng: createKnowledgeSequenceRng([16]),
    });
    expect(sailorCheck.skillSource).toBe("alternate");
    expect(sailorCheck.canonicalSkillId).toBe("knowledge.arcana");
    expect(sailorCheck.selectedSkillId).toBe("profession.sailor");
    expect(sailorCheck.partialPenaltyApplied).toBe(true);
    expect(sailorCheck.effectiveModifier).toBe(7); // 12 - 5
    expect(sailorCheck.total).toBe(23);
    expect(sailorCheck.passed).toBe(true);
    expect(sailorCheck.factsUnlocked).toBe(1);

    // Untrained Profession (sailor) is blocked unless Breadth of Experience or GM override
    const sailorUntrained = { ...sailorTrained, rank: 0, mod: 2 };
    const blockedProf = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-landlubber",
      actorName: "Landlubber",
      selectedSkill: sailorUntrained,
      target: seaSerpent,
      rng: createKnowledgeSequenceRng([20]),
    });
    expect(blockedProf.eligibility.eligible).toBe(false);
    expect(blockedProf.eligibility.blockReasons).toContain("trained-only-skill");

    const breadthProf = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-elf",
      actorName: "Ancient Elf",
      selectedSkill: sailorUntrained,
      capabilities: { hasBreadthOfExperience: true },
      target: seaSerpent,
      rng: createKnowledgeSequenceRng([20]),
    });
    expect(breadthProf.eligibility.eligible).toBe(true);
    expect(breadthProf.effectiveModifier).toBe(4); // 2 + 2 Breadth of Experience
  });

  it("enforces no retries, Take 10 / Take 20 rules, Monster Lore, Inspiration, and Aid Another eligibility", () => {
    // 1. Retry blocked at same modifier, unlocked when modifier increases
    const retryBlocked = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: makeSkill({ mod: 11 }),
      target: DRAGON_TARGET,
      priorAttempt: { actorId: "pc-wiz", targetKey: "young_red_dragon", lastModifier: 11, passed: false, factsUnlocked: 0 },
      rng: createKnowledgeSequenceRng([20]),
    });
    expect(retryBlocked.eligibility.retryBlocked).toBe(true);
    expect(retryBlocked.eligibility.eligible).toBe(false);

    const retryUnlocked = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: makeSkill({ mod: 13 }),
      target: DRAGON_TARGET,
      priorAttempt: { actorId: "pc-wiz", targetKey: "young_red_dragon", lastModifier: 11, passed: false, factsUnlocked: 0 },
      rng: createKnowledgeSequenceRng([10]),
    });
    expect(retryUnlocked.eligibility.eligible).toBe(true);
    expect(retryUnlocked.passed).toBe(true);

    // 2. Take 10 blocked in combat without Lore Master, allowed with Lore Master
    const take10Blocked = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: makeSkill({ mod: 11 }),
      target: DRAGON_TARGET,
      inCombat: true,
      takeMode: "take10",
    });
    expect(take10Blocked.eligibility.eligible).toBe(false);
    expect(take10Blocked.eligibility.blockReasons).toContain("take10-blocked-in-combat");

    const take20LoreMaster = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-brd",
      actorName: "Lem",
      selectedSkill: makeSkill({ mod: 10, rank: 5 }),
      capabilities: { hasLoreMaster: true, loreMasterUsesRemaining: 1 },
      target: DRAGON_TARGET,
      inCombat: true,
      takeMode: "take20",
    });
    expect(take20LoreMaster.eligibility.eligible).toBe(true);
    expect(take20LoreMaster.d20).toBe(20);
    expect(take20LoreMaster.total).toBe(30);
    expect(take20LoreMaster.factsUnlocked).toBe(3); // 1 + floor((30-20)/5) = 3
    expect(take20LoreMaster.resourceDebit).toEqual({
      resource: "lore_master",
      amount: 1,
      label: "Lore Master (Take 20)",
    });

    // 3. Inquisitor Monster Lore (+Wis) + Investigator Free Inspiration + Aid Another
    const inquisitorRes = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "pc-inq",
      actorName: "Imrijka",
      selectedSkill: makeSkill({ mod: 10, rank: 5 }),
      capabilities: {
        intMod: 1,
        wisMod: 4,
        hasMonsterLore: true,
        hasInspiration: true,
        inspirationDieSides: 6,
        inspirationFreeOnKnowledge: true,
        favoredEnemies: [{ creatureType: "dragon", bonus: 2 }],
      },
      target: DRAGON_TARGET,
      useInspiration: true,
      aidHelpers: [
        {
          actorId: "helper-untrained",
          actorName: "Untrained Fighter",
          skill: makeSkill({ rank: 0, mod: 1 }),
        },
        {
          actorId: "helper-trained",
          actorName: "Trained Wizard",
          skill: makeSkill({ rank: 5, mod: 10 }),
        },
      ],
      // Sequence: helper-trained d20=12 (succeeds DC 10 -> +2), main d20=11, inspiration d6=5
      rng: createKnowledgeSequenceRng([12, 11, 5]),
    });
    expect(inquisitorRes.aidResults[0]!.eligible).toBe(false);
    expect(inquisitorRes.aidResults[1]!.succeeded).toBe(true);
    expect(inquisitorRes.effectiveModifier).toBe(18); // 10 base + 4 Wis + 2 Favored Enemy + 2 Aid
    expect(inquisitorRes.inspirationRoll).toBe(5);
    expect(inquisitorRes.resourceDebit).toBeNull(); // Free on trained Knowledge
    expect(inquisitorRes.total).toBe(34); // 11 + 18 + 5
    expect(inquisitorRes.factsUnlocked).toBe(3); // 1 + floor((34 - 20) / 5) = 3
  });

  it("extracts 4-tier BeliefBoardV2 facts with intrinsic immunities and sanitizes player reveals", () => {
    const catalog = buildMonsterFactCatalog({
      speciesKey: "lich",
      name: "Lich",
      creatureTypes: ["undead"],
      creatureSubtypes: ["augmented humanoid"],
      ac: 23,
      touchAc: 14,
      flatFootedAc: 21,
      saves: { fort: 8, ref: 7, will: 14 },
      sr: 22,
      dr: [{ amount: 15, bypassTypes: ["bludgeoning", "magic"], bypassLogic: "and" }],
      energyImmunity: ["cold", "electricity"],
      specialAbilities: [{ name: "Paralyzing Touch", summary: "SU" }],
    });

    const imm = catalog.find((f) => f.id === "defenses:immunities");
    expect(imm).toBeDefined();
    expect(imm!.tier).toBe(1);
    expect(imm!.detail).toContain("Mind-Affecting");
    expect(imm!.detail).toContain("Cold");

    const dr = catalog.find((f) => f.id === "defenses:dr");
    expect(dr!.detail).toBe("DR 15/Bludgeoning and Magic");

    const sanitized = sanitizeRevealedFactsForPlayers({
      catalog,
      selectedFactIds: ["defenses:dr", "saves:profile"],
      customNote: "Weakest against positive energy.",
    });
    expect(sanitized).toHaveLength(3);
    const json = JSON.stringify(sanitized);
    expect(json).not.toContain("SR 22");
    expect(json).not.toContain("AC 23");
    expect(json).toContain("DR 15/Bludgeoning and Magic");
    expect(json).toContain("Weakest save: Reflex");
  });

  it("supports optional PF2e-style progressive recall (escalating DC until failure) and player topic matching", () => {
    expect(computeProgressiveRecallDcAdjustment(0)).toBe(0);
    expect(computeProgressiveRecallDcAdjustment(1)).toBe(2);
    expect(computeProgressiveRecallDcAdjustment(2)).toBe(5);
    expect(computeProgressiveRecallDcAdjustment(3)).toBe(10);
    expect(computeProgressiveRecallDcAdjustment(4)).toBe(15);

    const skill = makeSkill({ mod: 15, rank: 8 });
    // Attempt 1 (DC 20): passes (10 + 15 = 25)
    const a1 = resolveKnowledgeCheck({
      mode: "identify-creature",
      rulesMode: "pf2e_progressive",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: skill,
      target: DRAGON_TARGET,
      rng: createKnowledgeSequenceRng([10]),
    });
    expect(a1.dc).toBe(20);
    expect(a1.attemptNumber).toBe(1);
    expect(a1.passed).toBe(true);

    // Attempt 2 (DC 22 = +2): allowed and passes (10 + 15 = 25)
    const a2 = resolveKnowledgeCheck({
      mode: "identify-creature",
      rulesMode: "pf2e_progressive",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: skill,
      target: DRAGON_TARGET,
      priorAttempt: { actorId: "pc-wiz", targetKey: "young_red_dragon", lastModifier: 15, passed: true, factsUnlocked: 2, successCount: 1, failed: false },
      rng: createKnowledgeSequenceRng([10]),
    });
    expect(a2.eligibility.eligible).toBe(true);
    expect(a2.dc).toBe(22);
    expect(a2.attemptNumber).toBe(2);
    expect(a2.passed).toBe(true);

    // Attempt 3 (DC 25 = +5): allowed and fails (5 + 15 = 20 < 25)
    const a3 = resolveKnowledgeCheck({
      mode: "identify-creature",
      rulesMode: "pf2e_progressive",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: skill,
      target: DRAGON_TARGET,
      priorAttempt: { actorId: "pc-wiz", targetKey: "young_red_dragon", lastModifier: 15, passed: true, factsUnlocked: 1, successCount: 2, failed: false },
      rng: createKnowledgeSequenceRng([5]),
    });
    expect(a3.eligibility.eligible).toBe(true);
    expect(a3.dc).toBe(25);
    expect(a3.passed).toBe(false);

    // Attempt 4 after failure: BLOCKED!
    const a4 = resolveKnowledgeCheck({
      mode: "identify-creature",
      rulesMode: "pf2e_progressive",
      actorId: "pc-wiz",
      actorName: "Ezren",
      selectedSkill: skill,
      target: DRAGON_TARGET,
      priorAttempt: { actorId: "pc-wiz", targetKey: "young_red_dragon", lastModifier: 15, passed: true, factsUnlocked: 2, successCount: 2, failed: true },
      rng: createKnowledgeSequenceRng([20]),
    });
    expect(a4.eligibility.eligible).toBe(false);
    expect(a4.eligibility.retryBlocked).toBe(true);

    // Player-requested topic matching + absent-trait confirmation
    const simpleCatalog = buildMonsterFactCatalog({
      speciesKey: "ogre",
      name: "Ogre",
      creatureTypes: ["humanoid"],
      saves: { fort: 6, ref: 0, will: 1 },
    });
    const matched = resolvePlayerRequestedFacts({
      catalog: simpleCatalog,
      requestedTopicIds: ["saves", "spell_resistance"],
    });
    expect(matched.matchedFactIds.has("saves:profile")).toBe(true);
    expect(matched.matchedFactIds.has("absent:spell_resistance")).toBe(true);
    expect(matched.augmentedCatalog.some((f) => f.id === "absent:spell_resistance")).toBe(true);

    // Mindless creatures (Int: —) cannot make Knowledge checks by PF1e RAW unless GM overrides
    const mindlessBlocked = resolveKnowledgeCheck({
      mode: "identify-creature",
      actorId: "npc-ooze",
      actorName: "Gelatinous Cube",
      selectedSkill: makeSkill({ id: "knowledge.local", label: "Knowledge (local)", rank: 0, mod: 0 }),
      capabilities: { isMindless: true },
      target: { speciesKey: "human_pc", name: "Valeros", cr: 1, creatureTypes: ["humanoid"], rarity: "common" },
      rng: createKnowledgeSequenceRng([20]),
    });
    expect(mindlessBlocked.eligibility.eligible).toBe(false);
    expect(mindlessBlocked.eligibility.blockReasons).toContain("mindless-creature");
  });
});
