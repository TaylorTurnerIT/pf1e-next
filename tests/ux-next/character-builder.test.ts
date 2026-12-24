import fs from "node:fs";
import path from "node:path";
import { transform as lightningTransform } from "lightningcss";
import { describe, expect, it } from "vitest";

import {
  createCompiledRuleIndex,
  type CompiledArchetypeRulesPack,
  type CompiledEitrOverridesManifest,
  type CompiledFeatsPrereqsPack,
  type CompiledItemRulesPack,
  type CompiledSpellEffectLinksPack,
  type CompiledTraitRulesPack,
  type CompiledRuleIndex,
} from "../../module/rules/compiled-index";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import {
  BUILDER_STEPS,
  CHARACTER_BUILDER_APP_OPTIONS,
  CHARACTER_BUILDER_TEMPLATE,
  allocateSkillRanks,
  createCharacterBuilderActionHandlers,
  createCharacterBuilderState,
  finalizeBuilderToActorSpec,
  nextBuilderStep,
  pickFeat,
  prepareCharacterBuilderContext,
  prevBuilderStep,
  resolveChoiceSet,
  selectClass,
  selectRace,
  setAbilityScores,
  setBenchpressingStatOverrides,
  setBuilderStep,
  setFeatBrowserFilter,
  setRulesetVariant,
  toggleArchetype,
  toggleBuilderSpell,
  unpickFeat,
} from "../../module/ux-next/apps/character-builder";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PACKS_DIR = path.join(ROOT, "packs/next-overrides");

function readPackJson<T>(filename: string): T {
  return JSON.parse(fs.readFileSync(path.join(PACKS_DIR, filename), "utf8")) as T;
}

const REAL_FEATS_PACK = readPackJson<CompiledFeatsPrereqsPack>("compiled_feats_prereqs.json");
const REAL_ARCHETYPE_PACK = readPackJson<CompiledArchetypeRulesPack>("compiled_archetype_rules.json");
const REAL_EITR_PACK = readPackJson<CompiledEitrOverridesManifest>("eitr_2021_overrides.json");
const REAL_ITEM_RULES_PACK = readPackJson<CompiledItemRulesPack>("compiled_item_rules.json");
const REAL_TRAIT_RULES_PACK = readPackJson<CompiledTraitRulesPack>("compiled_trait_rules.json");
const REAL_SPELL_LINKS_PACK = readPackJson<CompiledSpellEffectLinksPack>("compiled_spell_effect_links.json");

const THREE_PACK_INDEX: CompiledRuleIndex = createCompiledRuleIndex({
  featsPrereqs: REAL_FEATS_PACK,
  archetypeRules: REAL_ARCHETYPE_PACK,
  eitrOverrides: REAL_EITR_PACK,
});

const FULL_INDEX: CompiledRuleIndex = createCompiledRuleIndex({
  featsPrereqs: REAL_FEATS_PACK,
  archetypeRules: REAL_ARCHETYPE_PACK,
  eitrOverrides: REAL_EITR_PACK,
  itemRules: REAL_ITEM_RULES_PACK,
  traitRules: REAL_TRAIT_RULES_PACK,
  spellEffectLinks: REAL_SPELL_LINKS_PACK,
});

describe("Phase 3-1: Guided WotR-Style Character Builder & Archetype Diff Swapper", () => {
  it("loads the real 2,938-feat DAG, 183 compiled archetypes, and EitR manifest cleanly", () => {
    const stats = THREE_PACK_INDEX.getStats();
    expect(stats.featPrereqCount).toBe(2938);
    expect(stats.archetypeCount).toBe(183);
    expect(stats.eitrFeatsCovered).toBeGreaterThanOrEqual(180);
    expect(stats.original_book_verified).toBe(false);
  });

  it("renders Cave Druid diff delaying Wild Shape L4 -> L6, blocks Natural Spell at L5 with exact message, and qualifies at L6", () => {
    let state = createCharacterBuilderState({
      name: "Underdark Warden",
      alignment: "N",
      activeStep: "class-archetypes",
    });
    state = selectRace(state, "dwarf");
    state = selectClass(state, "druid", 5, { index: THREE_PACK_INDEX });
    state = setAbilityScores(state, { str: 12, dex: 12, con: 14, int: 10, wis: 15, cha: 8 });
    state = toggleArchetype(state, "archetype:druid:cave-druid", THREE_PACK_INDEX);

    const ctxL5 = prepareCharacterBuilderContext(state, THREE_PACK_INDEX);

    // Step 2: Visual Archetype Diff Matrix checks
    expect(ctxL5.archetypeDiff.hasConflicts).toBe(false);
    expect(ctxL5.archetypeDiff.delayedFeatures).toHaveLength(1);
    expect(ctxL5.archetypeDiff.delayedFeatures[0]).toMatchObject({
      featureTag: "class_feature:druid:wild_shape",
      fromLevel: 4,
      toLevel: 6,
      archetypeName: "Cave Druid",
    });

    const level4Row = ctxL5.archetypeDiff.timeline.find((r) => r.level === 4);
    const level6Row = ctxL5.archetypeDiff.timeline.find((r) => r.level === 6);
    expect(level4Row).toBeDefined();
    expect(level6Row).toBeDefined();

    // Level 4 shows Wild Shape altered/delayed to L6 and Resist Nature's Lure replaced + Resist Subterranean Corruption added
    const wsL4 = level4Row!.entries.find((e) => e.featureTag === "class_feature:druid:wild_shape");
    expect(wsL4?.status).toBe("altered");
    expect(wsL4?.delayedFromLevel).toBe(4);
    expect(wsL4?.delayedToLevel).toBe(6);
    expect(wsL4?.unlockedAtCurrentLevel).toBe(false);

    const rnlL4 = level4Row!.entries.find(
      (e) => e.featureTag === "class_feature:druid:resist_natures_lure",
    );
    expect(rnlL4?.status).toBe("replaced");

    const rscL4 = level4Row!.entries.find((e) =>
      e.featureTag.includes("resist_subterranean_corruption"),
    );
    expect(rscL4?.status).toBe("added");

    // Level 6 shows Wild Shape unlocked at L6 (altered) + Ooze Wild Shape added
    const wsL6 = level6Row!.entries.find((e) => e.featureTag === "class_feature:druid:wild_shape");
    expect(wsL6?.status).toBe("altered");
    expect(wsL6?.unlockedAtCurrentLevel).toBe(false); // still Level 5

    const oozeL6 = level6Row!.entries.find((e) => e.featureTag.includes("ooze_wild_shape"));
    expect(oozeL6?.status).toBe("added");

    // Natural Spell blocked at Druid L5 with exact Cave Druid delay explanation!
    const natSpellL5 = ctxL5.featById.get("feat:natural_spell");
    expect(natSpellL5).toBeDefined();
    expect(natSpellL5?.status).toBe("unavailable");
    expect(natSpellL5?.legal).toBe(false);
    expect(natSpellL5?.selectable).toBe(false);
    expect(natSpellL5?.missingPrerequisites).toContain(
      "Requires Wild Shape — delayed to Level 6 by Cave Druid",
    );

    // Attempting pickFeat at L5 is rejected cleanly
    const rejectedPick = pickFeat(state, "feat:natural_spell", { index: THREE_PACK_INDEX });
    expect(rejectedPick.selectedFeats).toHaveLength(0);
    expect(rejectedPick.lastFeedback?.kind).toBe("blocked");
    expect(rejectedPick.lastFeedback?.reasons).toContain(
      "Requires Wild Shape — delayed to Level 6 by Cave Druid",
    );

    // Leveling Druid from 5 -> 6 preserves Cave Druid and unlocks Wild Shape & Natural Spell!
    let stateL6 = selectClass(state, "druid", 6, { index: THREE_PACK_INDEX });
    const ctxL6 = prepareCharacterBuilderContext(stateL6, THREE_PACK_INDEX);
    const wsL6Unlocked = ctxL6.archetypeDiff.timeline
      .find((r) => r.level === 6)!
      .entries.find((e) => e.featureTag === "class_feature:druid:wild_shape");
    expect(wsL6Unlocked?.unlockedAtCurrentLevel).toBe(true);

    const natSpellL6 = ctxL6.featById.get("feat:natural_spell");
    expect(natSpellL6?.legal).toBe(true);
    expect(natSpellL6?.selectable).toBe(true);
    expect(["recommended", "available"]).toContain(natSpellL6?.status);
    expect(natSpellL6?.missingPrerequisites).toEqual([]);

    stateL6 = pickFeat(stateL6, "feat:natural_spell", { index: THREE_PACK_INDEX });
    expect(stateL6.selectedFeats.map((f) => f.featId)).toContain("feat:natural_spell");
  });

  it("triggers hard red archetype conflict blocker when two archetypes collide and allows non-overlapping stacks", () => {
    // 1. Conflicting pair: Alchemist Beastmorph + Grenadier (collide on poison_resistance & poison_immunity)
    let conflictState = createCharacterBuilderState({
      name: "Broken Alchemist",
      activeStep: "class-archetypes",
    });
    conflictState = selectClass(conflictState, "alchemist", 6, { index: THREE_PACK_INDEX });
    conflictState = toggleArchetype(conflictState, "archetype:alchemist:beastmorph", THREE_PACK_INDEX);

    // Before clicking Grenadier, picker already warns Grenadier conflicts with Beastmorph
    const preCtx = prepareCharacterBuilderContext(conflictState, THREE_PACK_INDEX);
    const grenadierChoice = preCtx.archetypeDiff.availableArchetypes.find(
      (a) => a.archetypeId === "archetype:alchemist:grenadier",
    );
    expect(grenadierChoice?.conflictsWithActive).toBe(true);
    expect(grenadierChoice?.conflictingWithNames).toContain("Beastmorph");

    // Toggle Grenadier ON -> triggers hard conflict block & red "conflict" timeline rows!
    conflictState = toggleArchetype(conflictState, "archetype:alchemist:grenadier", THREE_PACK_INDEX);
    expect(conflictState.lastFeedback?.kind).toBe("conflict");

    const conflictCtx = prepareCharacterBuilderContext(conflictState, THREE_PACK_INDEX);
    expect(conflictCtx.archetypeDiff.hasConflicts).toBe(true);
    expect(conflictCtx.archetypeDiff.conflicts.length).toBeGreaterThanOrEqual(2);
    expect(
      conflictCtx.archetypeDiff.conflicts.some(
        (c) => c.featureTag === "class_feature:alchemist:poison_resistance",
      ),
    ).toBe(true);

    const prRow = conflictCtx.archetypeDiff.timeline
      .find((r) => r.level === 2)!
      .entries.find((e) => e.featureTag === "class_feature:alchemist:poison_resistance");
    expect(prRow?.status).toBe("conflict");
    expect(prRow?.statusClass).toBe("is-conflict");

    // Hard blocker prevents advancing Step 2 and finalizing!
    expect(conflictCtx.canGoNext).toBe(false);
    expect(conflictCtx.canFinalize).toBe(false);

    const blockedSpec = finalizeBuilderToActorSpec(conflictState, THREE_PACK_INDEX);
    expect(blockedSpec.legal).toBe(false);
    expect(blockedSpec.blocked).toBe(true);
    expect(blockedSpec.archetypeConflicts.length).toBeGreaterThanOrEqual(2);

    // 2. Second conflicting pair: Inquisitor Sacred Huntsmaster + Sanctified Slayer (judgment + mutuallyExclusiveWith)
    let inqState = selectClass(createCharacterBuilderState(), "inquisitor", 5, {
      index: THREE_PACK_INDEX,
    });
    inqState = toggleArchetype(inqState, "archetype:inquisitor:sacred-huntsmaster", THREE_PACK_INDEX);
    inqState = toggleArchetype(inqState, "archetype:inquisitor:sanctified-slayer", THREE_PACK_INDEX);
    const inqCtx = prepareCharacterBuilderContext(inqState, THREE_PACK_INDEX);
    expect(inqCtx.archetypeDiff.hasConflicts).toBe(true);
    expect(inqCtx.canFinalize).toBe(false);

    // 3. Legal non-overlapping stack: Barbarian Invulnerable Rager + Urban Barbarian
    let legalStack = createCharacterBuilderState({ alignment: "CG" });
    legalStack = selectClass(legalStack, "barbarian", 6, { index: THREE_PACK_INDEX });
    legalStack = toggleArchetype(legalStack, "archetype:barbarian:invulnerable-rager", THREE_PACK_INDEX);
    legalStack = toggleArchetype(legalStack, "archetype:barbarian:urban-barbarian", THREE_PACK_INDEX);
    const legalCtx = prepareCharacterBuilderContext(legalStack, THREE_PACK_INDEX);
    expect(legalCtx.archetypeDiff.hasConflicts).toBe(false);
    expect(legalCtx.canFinalize).toBe(true);
  });

  it("blocks Fighter L7 from Greater Weapon Focus ('Requires Fighter level 8') and qualifies at Fighter L8", () => {
    let fighter7 = createCharacterBuilderState({
      name: "Valeros",
      activeStep: "feats-choices",
    });
    fighter7 = selectRace(fighter7, "human", { flexibleAbility: "str" });
    fighter7 = selectClass(fighter7, "fighter", 7, { index: THREE_PACK_INDEX });
    fighter7 = setAbilityScores(fighter7, { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 });
    fighter7 = pickFeat(fighter7, "feat:weapon_focus", {
      choiceValue: "longsword",
      index: THREE_PACK_INDEX,
    });

    const ctx7 = prepareCharacterBuilderContext(fighter7, THREE_PACK_INDEX);
    const gwf7 = ctx7.featById.get("feat:greater_weapon_focus");
    expect(gwf7).toBeDefined();
    expect(gwf7?.status).toBe("unavailable");
    expect(gwf7?.legal).toBe(false);
    expect(gwf7?.missingPrerequisites).toContain("Requires Fighter level 8");

    // Pick is blocked at Fighter 7
    const blockedPick = pickFeat(fighter7, "feat:greater_weapon_focus", { index: THREE_PACK_INDEX });
    expect(blockedPick.selectedFeats.some((f) => f.featId === "feat:greater_weapon_focus")).toBe(false);
    expect(blockedPick.lastFeedback?.reasons).toContain("Requires Fighter level 8");

    // Also verify plain-English BAB missing prerequisite formatting (e.g., Vital Strike at BAB +5 -> Requires BAB +6)
    const fighter5 = selectClass(fighter7, "fighter", 5, { index: THREE_PACK_INDEX });
    const ctx5 = prepareCharacterBuilderContext(fighter5, THREE_PACK_INDEX);
    const vs5 = ctx5.featById.get("feat:vital_strike");
    expect(vs5?.status).toBe("unavailable");
    expect(vs5?.missingPrerequisites).toContain("Requires BAB +6");

    // Fighter L8 qualifies for Greater Weapon Focus!
    let fighter8 = selectClass(fighter7, "fighter", 8, { index: THREE_PACK_INDEX });
    const ctx8 = prepareCharacterBuilderContext(fighter8, THREE_PACK_INDEX);
    const gwf8 = ctx8.featById.get("feat:greater_weapon_focus");
    expect(gwf8?.legal).toBe(true);
    expect(gwf8?.selectable).toBe(true);
    expect(gwf8?.missingPrerequisites).toEqual([]);

    fighter8 = pickFeat(fighter8, "feat:greater_weapon_focus", {
      choiceValue: "longsword",
      index: THREE_PACK_INDEX,
    });
    expect(fighter8.selectedFeats.some((f) => f.featId === "feat:greater_weapon_focus")).toBe(true);

    // Class-equivalence check: Swashbuckler L8 also satisfies Fighter level 8!
    let swash8 = selectClass(createCharacterBuilderState(), "swashbuckler", 8, {
      index: THREE_PACK_INDEX,
    });
    swash8 = pickFeat(swash8, "feat:weapon_focus", { choiceValue: "rapier", index: THREE_PACK_INDEX });
    const swashCtx = prepareCharacterBuilderContext(swash8, THREE_PACK_INDEX);
    expect(swashCtx.featById.get("feat:greater_weapon_focus")?.legal).toBe(true);
  });

  it("blocks Alchemist L7 from 3rd-level arcane spells feat per Paizo FAQ 2013 while Wizard L5 qualifies", () => {
    let alchemist7 = createCharacterBuilderState({
      name: "Damiel",
      activeStep: "feats-choices",
    });
    alchemist7 = selectClass(alchemist7, "alchemist", 7, { index: THREE_PACK_INDEX });
    alchemist7 = setAbilityScores(alchemist7, { str: 10, dex: 16, con: 14, int: 18, wis: 12, cha: 8 });
    alchemist7 = pickFeat(alchemist7, "feat:extend_spell", { index: THREE_PACK_INDEX });
    alchemist7 = pickFeat(alchemist7, "feat:nameless_one", { index: THREE_PACK_INDEX });

    const alcCtx = prepareCharacterBuilderContext(alchemist7, THREE_PACK_INDEX);
    expect(alcCtx.spellcasting.isExtractUser).toBe(true);
    expect(alcCtx.spellcasting.maxExtractLevel).toBe(3);
    expect(alcCtx.spellcasting.maxSpellLevelByTradition.arcane).toBe(0);
    expect(alcCtx.spellcasting.extractFaqNote).toContain("Paizo FAQ 2013");

    // Mask Focus requires 3rd-level arcane spells in compiled_feats_prereqs.json!
    const maskFocusAlc = alcCtx.featById.get("feat:mask_focus");
    expect(maskFocusAlc).toBeDefined();
    expect(maskFocusAlc?.status).toBe("unavailable");
    expect(maskFocusAlc?.legal).toBe(false);
    expect(maskFocusAlc?.missingPrerequisites).toContain(
      "Requires 3rd-level arcane spells — Alchemist extracts do not qualify",
    );

    const alcBlocked = pickFeat(alchemist7, "feat:mask_focus", { index: THREE_PACK_INDEX });
    expect(alcBlocked.selectedFeats.some((f) => f.featId === "feat:mask_focus")).toBe(false);
    expect(alcBlocked.lastFeedback?.reasons).toContain(
      "Requires 3rd-level arcane spells — Alchemist extracts do not qualify",
    );

    // True arcane caster contrast: Wizard L5 (INT 18 -> 3rd-level arcane spells) qualifies!
    let wizard5 = createCharacterBuilderState({ activeStep: "feats-choices" });
    wizard5 = selectClass(wizard5, "wizard", 5, { index: THREE_PACK_INDEX });
    wizard5 = setAbilityScores(wizard5, { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 });
    wizard5 = pickFeat(wizard5, "feat:extend_spell", { index: THREE_PACK_INDEX });
    wizard5 = pickFeat(wizard5, "feat:nameless_one", { index: THREE_PACK_INDEX });

    const wizCtx = prepareCharacterBuilderContext(wizard5, THREE_PACK_INDEX);
    expect(wizCtx.spellcasting.maxSpellLevelByTradition.arcane).toBe(3);
    expect(wizCtx.featById.get("feat:mask_focus")?.legal).toBe(true);
  });

  it("upgrades Weapon Focus ChoiceSet to Fighter Weapon Groups and removes Power Attack / Weapon Finesse taxes in EitR 2021 mode", () => {
    // Test with BOTH the 3-pack subset AND the full 6-pack index!
    for (const index of [THREE_PACK_INDEX, FULL_INDEX]) {
      let state = createCharacterBuilderState({
        name: "EitR Duelist",
        rulesetVariant: "paizo_1pp",
        activeStep: "feats-choices",
      });
      state = selectClass(state, "fighter", 4, { index });
      state = setAbilityScores(
        state,
        { str: 16, dex: 16, con: 14, int: 10, wis: 12, cha: 10 },
        { pointBuyBudget: 27 },
      );

      // Under strict Paizo 1PP: Power Attack & Weapon Finesse are legal, EitR-exclusive feats hidden, Weapon Focus uses single weapon
      state = pickFeat(state, "feat:power_attack", { index });
      state = pickFeat(state, "feat:weapon_finesse", { index });
      state = pickFeat(state, "feat:weapon_focus", { choiceValue: "longsword", index });

      const ctx1pp = prepareCharacterBuilderContext(state, index);
      expect(ctx1pp.isPaizo1pp).toBe(true);
      expect(ctx1pp.featById.has("feat:deft_maneuvers")).toBe(false); // zero EitR leakage in 1PP!
      expect(ctx1pp.featById.get("feat:power_attack")?.selected).toBe(true);
      expect(ctx1pp.featById.get("feat:weapon_finesse")?.selected).toBe(true);

      const wfPrompt1pp = ctx1pp.activeChoiceSets.find((c) => c.featId === "feat:weapon_focus");
      expect(wfPrompt1pp?.effectiveQuery).toBe("weapons");
      expect(wfPrompt1pp?.upgradedToWeaponGroup).toBe(false);
      expect(wfPrompt1pp?.selectedValue).toBe("longsword");
      expect(wfPrompt1pp?.adjustedFeatName).toBe("Weapon Focus (Longsword)");

      // Switch to EitR 2021!
      let eitrState = setRulesetVariant(state, "eitr_2021", index);

      // Power Attack & Weapon Finesse were pruned from selectedFeats and are classified "eitr-removed"
      expect(eitrState.selectedFeats.some((f) => f.featId === "feat:power_attack")).toBe(false);
      expect(eitrState.selectedFeats.some((f) => f.featId === "feat:weapon_finesse")).toBe(false);

      const ctxEitr = prepareCharacterBuilderContext(eitrState, index);
      expect(ctxEitr.isEitr2021).toBe(true);
      expect(ctxEitr.featById.get("feat:power_attack")?.status).toBe("eitr-removed");
      expect(ctxEitr.featById.get("feat:power_attack")?.selectable).toBe(false);
      expect(ctxEitr.featById.get("feat:weapon_finesse")?.status).toBe("eitr-removed");
      expect(ctxEitr.featById.get("feat:weapon_finesse")?.selectable).toBe(false);

      // Attempting to pick removed feat tax in EitR is rejected!
      const blockedPA = pickFeat(eitrState, "feat:power_attack", { index });
      expect(blockedPA.selectedFeats.some((f) => f.featId === "feat:power_attack")).toBe(false);
      expect(blockedPA.lastFeedback?.code).toBe("eitr-removed");

      // Consolidated EitR feats appear as "eitr-consolidated"
      expect(ctxEitr.featById.get("feat:deft_maneuvers")?.status).toBe("eitr-consolidated");
      expect(ctxEitr.featById.get("feat:powerful_maneuvers")?.status).toBe("eitr-consolidated");
      expect(ctxEitr.featById.get("feat:dodge")?.status).toBe("eitr-consolidated");

      // Weapon Focus ChoiceSet automatically upgraded to Fighter Weapon Group & awaits group selection
      const wfPromptEitr = ctxEitr.activeChoiceSets.find((c) => c.featId === "feat:weapon_focus");
      expect(wfPromptEitr?.effectiveQuery).toBe("weapon-groups");
      expect(wfPromptEitr?.upgradedToWeaponGroup).toBe(true);
      expect(wfPromptEitr?.unresolved).toBe(true); // old "longsword" cleared for weapon group choice!
      expect(wfPromptEitr?.options.some((o) => o.value === "blades_heavy")).toBe(true);

      // Resolving the ChoiceSet to Heavy Blades completes cleanly
      eitrState = resolveChoiceSet(eitrState, "feat:weapon_focus", "blades_heavy", { index });
      const ctxResolved = prepareCharacterBuilderContext(eitrState, index);
      const wfResolved = ctxResolved.activeChoiceSets.find((c) => c.featId === "feat:weapon_focus");
      expect(wfResolved?.unresolved).toBe(false);
      expect(wfResolved?.selectedValue).toBe("blades_heavy");
      expect(wfResolved?.selectedLabel).toBe("Heavy Blades");
      expect(wfResolved?.adjustedFeatName).toBe("Weapon Focus (Heavy Blades)");
      expect(ctxResolved.canFinalize).toBe(true);

      // Switching back to paizo_1pp restores strict 1PP cleanly
      eitrState = pickFeat(eitrState, "feat:deft_maneuvers", { index });
      const backTo1pp = setRulesetVariant(eitrState, "paizo_1pp", index);
      expect(backTo1pp.selectedFeats.some((f) => f.featId === "feat:deft_maneuvers")).toBe(false);
    }
  });

  it("downgrades Dodge & Shield Focus to NOT RECOMMENDED (Defense Imbalance) and prioritizes Iron Will on an AC-39 / Will-+4 Fighter", () => {
    let state = createCharacterBuilderState({
      name: "Glass Fortress Fighter 12",
      activeStep: "identity-race",
    });
    state = selectRace(state, "human", { flexibleAbility: "str" });
    state = selectClass(state, "fighter", 12, { index: FULL_INDEX });
    state = setAbilityScores(state, { str: 18, dex: 14, con: 14, int: 10, wis: 10, cha: 8 });
    state = setBenchpressingStatOverrides(state, {
      ac: 39, // CR 12 Blue >= 35
      touch_ac: 16,
      fort: 15, // Green
      ref: 10, // Orange
      will: 4, // RED (< 11; fails 80% of CR 12 DC 21!)
      hp: 120,
      attack_bonus: 22,
      edv: 62,
      initiative: 6,
    });

    // Progressive disclosure invariant: advisor is HIDDEN on Steps 1, 2, and 3!
    expect(prepareCharacterBuilderContext(setBuilderStep(state, "identity-race"), FULL_INDEX).showBenchpressingAdvisor).toBe(false);
    expect(prepareCharacterBuilderContext(setBuilderStep(state, "class-archetypes"), FULL_INDEX).showBenchpressingAdvisor).toBe(false);
    expect(prepareCharacterBuilderContext(setBuilderStep(state, "abilities-skills"), FULL_INDEX).showBenchpressingAdvisor).toBe(false);

    // Step 4: Advisor is VISIBLE inside the Builder Feats step
    const step4State = setBuilderStep(state, "feats-choices");
    const ctx = prepareCharacterBuilderContext(step4State, FULL_INDEX);

    expect(ctx.showBenchpressingAdvisor).toBe(true);
    expect(ctx.benchpressing.hasDefenseImbalance).toBe(true);
    expect(ctx.benchpressing.imbalanceHeadline).toBe("NOT RECOMMENDED (Defense Imbalance)");
    expect(ctx.benchpressing.evaluation.grades.ac?.grade).toBe("BLUE");
    expect(ctx.benchpressing.evaluation.grades.will?.grade).toBe("RED");
    expect(ctx.benchpressing.imbalanceReasons[0]).toContain("80%");
    expect(ctx.benchpressing.imbalanceReasons[0]).toContain("DC 21");

    // Dodge & Shield Focus downgraded to NOT RECOMMENDED (Defense Imbalance) with exact CR failure reason!
    const dodge = ctx.featById.get("feat:dodge");
    const shieldFocus = ctx.featById.get("feat:shield_focus");
    expect(dodge?.recommendationBadge).toBe("NOT RECOMMENDED (Defense Imbalance)");
    expect(dodge?.isDowngradedForImbalance).toBe(true);
    expect(dodge?.status).not.toBe("recommended");
    expect(dodge?.recommendationReason).toContain("80%");
    expect(dodge?.recommendationReason).toContain("DC 21");

    expect(shieldFocus?.recommendationBadge).toBe("NOT RECOMMENDED (Defense Imbalance)");
    expect(shieldFocus?.isDowngradedForImbalance).toBe(true);
    expect(shieldFocus?.status).not.toBe("recommended");

    // Iron Will promoted to RECOMMENDED (Closes Defense Hole) and sorted at the top!
    const ironWill = ctx.featById.get("feat:iron_will");
    expect(ironWill?.recommendationBadge).toBe("RECOMMENDED (Closes Defense Hole)");
    expect(ironWill?.isPromotedForDefenseHole).toBe(true);
    expect(ironWill?.status).toBe("recommended");

    const allVisible = prepareCharacterBuilderContext(
      setFeatBrowserFilter(step4State, { maxVisible: 3000 }),
      FULL_INDEX,
    ).visibleFeats;
    const ironWillIdx = allVisible.findIndex((f) => f.featId === "feat:iron_will");
    const dodgeIdx = allVisible.findIndex((f) => f.featId === "feat:dodge");
    const shieldFocusIdx = allVisible.findIndex((f) => f.featId === "feat:shield_focus");
    expect(ironWillIdx).toBeGreaterThanOrEqual(0);
    expect(ironWillIdx).toBeLessThan(dodgeIdx);
    expect(ironWillIdx).toBeLessThan(shieldFocusIdx);

    // Pure martial Fighter exempts Spell Save DC cleanly
    expect(ctx.benchpressing.exemptMetrics).toEqual(["spell_dc"]);
  });

  it("exempts sword To-Hit/EDV for Wizard L12 summary, preserves provenance, and finalizes to a runnable pipeline spec", () => {
    let wizard = createCharacterBuilderState({
      name: "Ezren",
      activeStep: "spells-summary",
    });
    wizard = selectRace(wizard, "elf");
    wizard = selectClass(wizard, "wizard", 12, { index: FULL_INDEX });
    wizard = setAbilityScores(
      wizard,
      { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 },
      { levelAbilityIncreases: { int: 3 }, pointBuyBudget: 27 },
    );
    wizard = allocateSkillRanks(wizard, {
      spellcraft: 12,
      knowledge_arcana: 12,
      perception: 12,
    });
    wizard = pickFeat(wizard, "feat:improved_initiative", { index: FULL_INDEX });
    wizard = pickFeat(wizard, "feat:spell_focus", {
      choiceValue: "conjuration",
      index: FULL_INDEX,
    });
    wizard = toggleBuilderSpell(wizard, "spell:fireball");

    const ctx = prepareCharacterBuilderContext(wizard, FULL_INDEX);

    expect(ctx.showBenchpressingAdvisor).toBe(true);
    expect(ctx.role).toBe("controller");
    expect(ctx.benchpressing.exemptMetrics).toEqual(["attack_bonus", "edv"]);
    expect(ctx.benchpressing.exemptMetricLabels).toEqual(["Attack Bonus", "Weapon EDV"]);
    expect(ctx.benchpressing.metricRows.some((r) => r.metric === "attack_bonus")).toBe(false);
    expect(ctx.benchpressing.metricRows.some((r) => r.metric === "edv")).toBe(false);
    expect(ctx.benchpressing.metricRows.some((r) => r.metric === "spell_dc")).toBe(true);
    expect(ctx.original_book_verified).toBe(false);
    expect(ctx.originalBookVerified).toBe(false);

    // Finalize to ActorSpec & verify it runs cleanly through the 5-stage ActorPreparationPipeline!
    const spec = finalizeBuilderToActorSpec(wizard, FULL_INDEX);
    expect(spec.legal).toBe(true);
    expect(spec.blocked).toBe(false);
    expect(spec.original_book_verified).toBe(false);
    expect(spec.provenance.original_book_verified).toBe(false);
    expect(spec.abilities.int).toBe(23); // 18 base + 2 Elf + 3 level
    expect(spec.maxSpellLevelByTradition.arcane).toBe(6);
    expect(spec.feats.find((f) => f.featId === "feat:spell_focus")?.adjustedName).toBe(
      "Spell Focus (Conjuration)",
    );

    const pipeline = createActorPreparationPipeline();
    const prepared = pipeline.prepare(spec.pipelineInput);
    expect(prepared.stage2.abilityTotals.int).toBe(23);
    expect(prepared.stage4.derived.init).toBeGreaterThanOrEqual(7); // +3 Dex + 4 Improved Initiative
    expect(prepared.stage4.derived.diagnostics.archetypeConflicts).toEqual([]);
  });

  it("supports step navigation, point-buy math, skill budgets, and ApplicationV2 action handlers", () => {
    let state = createCharacterBuilderState();
    expect(state.activeStep).toBe("identity-race");
    state = nextBuilderStep(state);
    expect(state.activeStep).toBe("class-archetypes");
    state = nextBuilderStep(state);
    expect(state.activeStep).toBe("abilities-skills");
    state = prevBuilderStep(state);
    expect(state.activeStep).toBe("class-archetypes");

    state = setAbilityScores(state, { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 });
    state = allocateSkillRanks(state, { perception: 1, climb: 1 });
    state = unpickFeat(pickFeat(state, "feat:toughness", { index: THREE_PACK_INDEX }), "feat:toughness");

    const ctx = prepareCharacterBuilderContext(state, THREE_PACK_INDEX);
    // 16 (10) + 14 (5) + 14 (5) + 10 (0) + 10 (0) + 10 (0) = 20 pts exactly!
    expect(ctx.pointBuy.spent).toBe(20);
    expect(ctx.pointBuy.remaining).toBe(0);
    expect(ctx.pointBuy.overBudget).toBe(false);
    expect(ctx.skillsBudget.spent).toBe(2);
    expect(ctx.steps.map((s) => s.title)).toEqual(BUILDER_STEPS.map((s) => s.title));

    const events: string[] = [];
    const handlers = createCharacterBuilderActionHandlers({
      onSetStep: (s) => events.push(`step:${s}`),
      onSetRulesetVariant: (v) => events.push(`ruleset:${v}`),
      onSelectRace: (r) => events.push(`race:${r}`),
      onSelectClass: (c) => events.push(`class:${c}`),
      onToggleArchetype: (a) => events.push(`arch:${a}`),
      onPickFeat: (f) => events.push(`feat:${f}`),
      onResolveChoiceSet: (f, v) => events.push(`choice:${f}=${v}`),
      onFinalize: () => events.push("finalize"),
      onClose: () => events.push("close"),
    });

    handlers.setBuilderStep?.({}, { dataset: { step: "feats-choices" } });
    handlers.setRulesetVariant?.({}, { dataset: { ruleset: "eitr_2021" } });
    handlers.selectRace?.({}, { dataset: { raceId: "elf" } });
    handlers.selectClass?.({}, { dataset: { classTag: "druid" } });
    handlers.toggleArchetype?.({}, { dataset: { archetypeId: "archetype:druid:cave-druid" } });
    handlers.pickFeat?.({}, { dataset: { featId: "feat:weapon_focus" } });
    handlers.resolveChoiceSet?.({}, { dataset: { featId: "feat:weapon_focus" }, value: "blades_heavy" });
    handlers.finalizeBuilder?.({}, {});
    handlers.closeCharacterBuilder?.({}, {});

    expect(events).toEqual([
      "step:feats-choices",
      "ruleset:eitr_2021",
      "race:elf",
      "class:druid",
      "arch:archetype:druid:cave-druid",
      "feat:feat:weapon_focus",
      "choice:feat:weapon_focus=blades_heavy",
      "finalize",
      "close",
    ]);
  });

  it("enforces zero-clutter Handlebars template hygiene, opt-in app metadata, and zero-warning lightningcss dark/light CSS", () => {
    const builderHbs = fs.readFileSync(
      path.join(ROOT, "public/templates/ux-next/character-builder.hbs"),
      "utf8",
    );
    const builderCss = fs.readFileSync(path.join(ROOT, "css/next/builder.css"), "utf8");

    // Opt-in Builder metadata (never leaked onto combat sheet)
    expect(CHARACTER_BUILDER_TEMPLATE).toBe(
      "systems/pf1-next/templates/ux-next/character-builder.hbs",
    );
    expect(CHARACTER_BUILDER_APP_OPTIONS.optInOnly).toBe(true);
    expect(CHARACTER_BUILDER_APP_OPTIONS.renderOnCombatSheet).toBe(false);

    // Zero-clutter Handlebars template checks
    expect(builderHbs).toContain('role="dialog"');
    expect(builderHbs).not.toContain("data-tooltip");
    expect(builderHbs).not.toMatch(/\btitle="/);
    expect(builderHbs).not.toMatch(/rules\s+(?:loaded|scanned|evaluated)/i);
    expect(builderHbs).not.toMatch(/modifiers?\s+(?:loaded|scanned|evaluated)/i);
    expect(builderHbs).not.toMatch(/2,938\s+(?:rules|feats)/i);

    // Focused 5-step sections & key action attributes present
    expect(builderHbs).toContain('data-section="identity-race"');
    expect(builderHbs).toContain('data-section="class-archetypes"');
    expect(builderHbs).toContain('data-section="archetype-diff-matrix"');
    expect(builderHbs).toContain('data-section="archetype-conflict-blocker"');
    expect(builderHbs).toContain('data-section="abilities-skills"');
    expect(builderHbs).toContain('data-section="feats-choices"');
    expect(builderHbs).toContain('data-section="choice-sets"');
    expect(builderHbs).toContain('data-section="benchpressing-advisor"');
    expect(builderHbs).toContain('data-section="spells-summary"');
    expect(builderHbs).toContain('data-action="toggleArchetype"');
    expect(builderHbs).toContain('data-action="resolveChoiceSet"');
    expect(builderHbs).toContain('data-action="setRulesetVariant"');
    expect(builderHbs).toContain('data-action="finalizeBuilder"');

    // Unified root-token CSS assigned to layer(pf1n.surfaces) via _index.css (no nested @layer)
    const cssIndex = fs.readFileSync(path.join(ROOT, "css/next/_index.css"), "utf8");
    expect(cssIndex).toContain('@import "builder.css" layer(pf1n.surfaces);');
    expect(builderCss).not.toMatch(/@layer\s+pf1n\.surfaces\b/);
    expect(builderCss).toContain(".pf1-next-character-builder");
    expect(builderCss).toContain("var(--pf1n-");
    expect(builderCss).not.toContain("--pf1b-");
    expect(builderCss).toContain("tabular-nums");
    expect(builderCss).toContain("prefers-reduced-motion");
    expect(builderHbs).toContain("pf1n-app-shell");
    expect(builderHbs).toContain("pf1n-stepper-rail");
    expect(builderHbs).toContain("pf1n-segmented");
    expect(builderHbs).toContain('{{> "systems/pf1-next/templates/ux-next/parts/benchpressing-matrix.hbs"');

    const compiled = lightningTransform({
      filename: "css/next/builder.css",
      code: Buffer.from(builderCss),
      minify: true,
      targets: { chrome: 146 << 16, firefox: 150 << 16 },
    });
    expect(compiled.warnings).toEqual([]);
    expect(compiled.code.byteLength).toBeGreaterThan(0);
  });

  it("enforces Phase 3A playability fixes: humanized ARTs, active multiclass badges, mutually exclusive step states, class-filtered searchable spells, and Step-2 blocker jumps", () => {
    let state = createCharacterBuilderState({
      name: "Multiclass Wizard",
      raceId: "human",
      baseAbilities: { str: 12, dex: 14, con: 12, int: 18, wis: 10, cha: 10 },
      index: FULL_INDEX,
    });
    state = selectClass(state, "wizard", 4, { mode: "replace", index: FULL_INDEX });
    state = selectClass(state, "fighter", 3, { mode: "set", index: FULL_INDEX });
    state = setBuilderStep(state, "spells-summary");

    // Build a spell class map covering Wizard vs Cleric spells plus >40 Wizard spells for truncation check
    const allSpells = FULL_INDEX.getAllCompiledSpellEffectLinks();
    const spellClassMap: Record<string, Record<string, number>> = {
      "abadar's truthtelling": { cleric: 1, oracle: 1, paladin: 1, inquisitor: 1 },
      "haste": { wizard: 3, sorcerer: 3, magus: 3 },
    };
    for (const sp of allSpells.slice(0, 60)) {
      if (sp.name.toLowerCase() === "abadar's truthtelling") continue;
      spellClassMap[sp.name.toLowerCase()] = { wizard: 1 };
    }

    const ctx = prepareCharacterBuilderContext(state, FULL_INDEX, {
      spellClassMap,
      spellSearch: "",
    });

    // Step 1 ARTs humanized (zero raw snake_case)
    const artWithBonusFeat = ctx.artOptions.find((a) =>
      a.replacesTraits.some((t) => t.toLowerCase().includes("bonus_feat")),
    );
    expect(artWithBonusFeat).toBeDefined();
    expect(artWithBonusFeat!.replacesSummary).toContain("Bonus Feat");
    expect(artWithBonusFeat!.replacesSummary).not.toContain("bonus_feat");

    // Step 2 active multiclass badges
    expect(ctx.hasMultipleActiveClasses).toBe(true);
    expect(ctx.activeClasses.map((c) => `${c.name} ${c.currentLevel}`)).toEqual(
      expect.arrayContaining(["Wizard 4", "Fighter 3"]),
    );

    // Mutually exclusive step rail stateClass (every step has exactly one state)
    for (const step of ctx.steps) {
      expect(["is-active", "is-error", "is-completed", "is-upcoming"]).toContain(step.stateClass);
      if (step.stateClass === "is-error") {
        expect(step.completed).toBe(false);
      }
    }

    // Step 5 spells strictly filtered to Wizard list (no divine Abadar's Truthtelling!) + truncation banner
    expect(ctx.spellcasting.spellListFilteredByClass).toBe(true);
    expect(ctx.spellcasting.availableSpells.some((s) => s.name === "Abadar's Truthtelling")).toBe(false);
    expect(ctx.spellcasting.spellsTruncated).toBe(true);
    expect(ctx.spellcasting.spellTruncationLabel).toContain("Showing 40 of");

    // Wizard 4 casts up to 2nd-level spells -> Haste (L3) excluded; Wizard 5 -> Haste (L3) found via search
    const wiz4Search = prepareCharacterBuilderContext(state, FULL_INDEX, {
      spellClassMap,
      spellSearch: "haste",
    });
    expect(wiz4Search.spellcasting.availableSpells.some((s) => s.name.toLowerCase() === "haste")).toBe(false);

    const wiz5State = selectClass(state, "wizard", 5, { mode: "set", index: FULL_INDEX });
    const wiz5Search = prepareCharacterBuilderContext(wiz5State, FULL_INDEX, {
      spellClassMap,
      spellSearch: "haste",
    });
    expect(wiz5Search.spellcasting.availableSpells.some((s) => s.name.toLowerCase() === "haste")).toBe(true);
    expect(wiz5Search.spellcasting.spellsTruncated).toBe(false);
  });
});
