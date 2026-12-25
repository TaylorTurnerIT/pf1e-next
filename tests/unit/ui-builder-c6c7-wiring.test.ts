import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { transform as lightningTransform } from "lightningcss";
import {
  loadCompiledRuleIndex,
} from "../../module/rules/compiled-index";
import {
  PRESTIGE_CLASS_IDS,
} from "../../module/rules/prestige-and-fractional";
import {
  allocateSkillRanks,
  createCharacterBuilderState,
  finalizeBuilderToActorSpec,
  formatPrestigeReasonForDisplay,
  pickFeat,
  prepareCharacterBuilderContext,
  selectClass,
  selectRace,
  setAbilityScores,
  setBuilderStep,
  setDrawbackCount,
  setFavoredPrestigeClass,
  setPrestigeCastingTarget,
  setPrestigeClassLevel,
  setPrestigiousSpellcasterCount,
  setUseFractionalBaseBonuses,
  toggleAlternateRacialTrait,
  toggleCharacterTrait,
} from "../../module/ux-next/apps/character-builder";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs/next-overrides");
const TEMPLATE_PATH = path.join(REPO_ROOT, "public/templates/ux-next/character-builder.hbs");
const CSS_PATH = path.join(REPO_ROOT, "css/next/builder.css");

async function loadRealIndex() {
  return loadCompiledRuleIndex((filename) =>
    JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, filename), "utf8")),
  );
}

describe("Wave UI-1A — Live Character Builder UI Wiring (ARTs, Traits, Fractional, Prestige)", () => {
  it("keeps backward-compatible defaults with zero new blockers when prestige/ART/trait state is empty", async () => {
    const index = await loadRealIndex();
    const state = createCharacterBuilderState({
      name: "Baseline Hero",
      raceId: "human",
      primaryClassTag: "fighter",
      level: 1,
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      index,
    });

    expect(state.prestigeClassLevels).toEqual({});
    expect(state.prestigeCastingTargets).toEqual({});
    expect(state.favoredPrestigeClassId).toBeNull();
    expect(state.prestigiousSpellcasterCount).toBe(0);
    expect(state.useFractionalBaseBonuses).toBe(false);

    const ctx = prepareCharacterBuilderContext(state, index);
    expect(ctx.canFinalize).toBe(true);
    expect(ctx.blockingReasons).toEqual([]);
    expect(ctx.prestigeCatalog).toHaveLength(PRESTIGE_CLASS_IDS.length);
    expect(ctx.prestigeCatalog).toHaveLength(14);
    expect(ctx.prestigeEvaluation.hasSelectedPrestigeClasses).toBe(false);
    expect(ctx.prestigeEvaluation.legal).toBe(true);
    expect(ctx.hasArtConflict).toBe(false);
    expect(ctx.hasCharacterTraitConflict).toBe(false);
    expect(ctx.characterTraitBudgetLabel).toBe("0 / 2");
    expect(ctx.original_book_verified).toBe(false);

    const finalized = finalizeBuilderToActorSpec(state, index);
    expect(finalized.legal).toBe(true);
    expect(finalized.prestigeClassLevels).toEqual({});
    expect(finalized.prestigeCastingTargets).toEqual({});
    expect(finalized.favoredPrestigeClassId).toBeNull();
    expect(finalized.prestigiousSpellcasterCount).toBe(0);
    expect(finalized.useFractionalBaseBonuses).toBe(false);
    expect(finalized.selectedAlternateRacialTraitIds).toEqual([]);
    expect(finalized.selectedCharacterTraitIds).toEqual([]);
    expect(finalized.drawbackCount).toBe(0);
  });

  it("handles immutable prestige helpers, clamping, clearing targets, and fail-closed unknown IDs", () => {
    const base = createCharacterBuilderState({ name: "Immutable Test" });
    const withEk = setPrestigeClassLevel(base, "eldritch_knight", 15);
    expect(base.prestigeClassLevels).toEqual({});
    expect(withEk.prestigeClassLevels?.eldritch_knight).toBe(10);

    const withTarget = setPrestigeCastingTarget(withEk, "eldritch_knight", "Wizard");
    expect(withTarget.prestigeCastingTargets?.eldritch_knight).toBe("wizard");

    const withFavored = setFavoredPrestigeClass(withTarget, "eldritch_knight");
    expect(withFavored.favoredPrestigeClassId).toBe("eldritch_knight");
    expect(setFavoredPrestigeClass(withFavored, "totally_fake_prestige")).toBe(withFavored);
    expect(setFavoredPrestigeClass(withFavored, null).favoredPrestigeClassId).toBeNull();

    const withPs = setPrestigiousSpellcasterCount(withFavored, -3);
    expect(withPs.prestigiousSpellcasterCount).toBe(0);
    expect(setPrestigiousSpellcasterCount(withPs, 2).prestigiousSpellcasterCount).toBe(2);

    const cleared = setPrestigeClassLevel(withTarget, "eldritch_knight", 0);
    expect(cleared.prestigeClassLevels?.eldritch_knight).toBeUndefined();
    expect(cleared.prestigeCastingTargets?.eldritch_knight).toBeUndefined();

    expect(setPrestigeClassLevel(base, "unknown_prc", 2)).toBe(base);
    expect(setPrestigeCastingTarget(base, "unknown_prc", "wizard")).toBe(base);
  });

  it("enforces prestige entry prerequisites, single-target casting, and Prestigious Spellcaster recovery", async () => {
    const index = await loadRealIndex();

    // FAIL: Fighter 1 / Wizard 4 only casts 2nd-level arcane spells (Eldritch Knight needs 3rd-level)
    let tooEarly = createCharacterBuilderState({
      name: "Early EK",
      raceId: "human",
      baseAbilities: { str: 14, dex: 12, con: 14, int: 16, wis: 10, cha: 8 },
      index,
    });
    tooEarly = selectClass(tooEarly, "fighter", 1, { mode: "replace", index });
    tooEarly = selectClass(tooEarly, "wizard", 4, { mode: "set", index });
    tooEarly = setPrestigeClassLevel(tooEarly, "eldritch_knight", 2);
    tooEarly = setPrestigeCastingTarget(tooEarly, "eldritch_knight", "wizard");

    const earlyCtx = prepareCharacterBuilderContext(tooEarly, index);
    expect(earlyCtx.prestigeEvaluation.legal).toBe(false);
    expect(earlyCtx.canFinalize).toBe(false);
    expect(earlyCtx.blockingReasons.some((r) => r.includes("arcane_spell_level_below_min"))).toBe(true);
    expect(
      earlyCtx.blockingReasonsDisplay.some(
        (r) => r === "Eldritch Knight — Requires 3rd-level arcane spells (current: 2nd-level)",
      ),
    ).toBe(true);
    expect(earlyCtx.blockingReasonsDisplay.every((r) => !r.includes("arcane_spell_level_below_min"))).toBe(true);
    const earlyEk = earlyCtx.prestigeCatalog.find((p) => p.id === "eldritch_knight")!;
    expect(earlyEk.entryEligible).toBe(false);

    // PASS: Fighter 1 / Wizard 5 meets Martial Weapon Proficiency + 3rd-level arcane spells
    let legalEk = selectClass(tooEarly, "wizard", 5, { mode: "set", index });
    let legalCtx = prepareCharacterBuilderContext(legalEk, index);
    expect(legalCtx.prestigeEvaluation.legal).toBe(true);
    expect(legalCtx.canFinalize).toBe(true);
    let ekView = legalCtx.prestigeCatalog.find((p) => p.id === "eldritch_knight")!;
    expect(ekView.entryEligible).toBe(true);
    expect(ekView.baseAdvancementLevels).toBe(1); // EK L1 is a dead level!
    expect(ekView.deadLevelsTaken).toEqual([1]);
    expect(ekView.totalAdvancementLevels).toBe(1);

    // Prestigious Spellcaster recovers EK's dead L1 ONLY when favoredPrestigeClassId === "eldritch_knight"
    // and the character owns both Favored Prestige Class and Prestigious Spellcaster feats (Paths of the Righteous).
    legalEk = pickFeat(legalEk, "feat:favored_prestige_class", { index });
    legalEk = pickFeat(legalEk, "feat:prestigious_spellcaster", { index });
    legalEk = setFavoredPrestigeClass(legalEk, "eldritch_knight");
    legalEk = setPrestigiousSpellcasterCount(legalEk, 1);
    legalCtx = prepareCharacterBuilderContext(legalEk, index);
    ekView = legalCtx.prestigeCatalog.find((p) => p.id === "eldritch_knight")!;
    expect(legalCtx.prestigeEvaluation.legal).toBe(true);
    expect(ekView.deadLevelsRecovered).toBe(1);
    expect(ekView.totalAdvancementLevels).toBe(2);

    // Unbound casting target fails closed
    const unboundEk = setPrestigeCastingTarget(legalEk, "eldritch_knight", "");
    const unboundCtx = prepareCharacterBuilderContext(unboundEk, index);
    expect(unboundCtx.prestigeEvaluation.legal).toBe(false);
    expect(unboundCtx.blockingReasons.some((r) => r.includes("single_target_prestige_requires_exactly_1_class"))).toBe(true);
    expect(
      unboundCtx.blockingReasonsDisplay.some(
        (r) => r === "Eldritch Knight — Select 1 base spellcasting class to advance",
      ),
    ).toBe(true);
    expect(
      unboundCtx.blockingReasonsDisplay.every((r) => !r.includes("single_target_prestige_requires_exactly_1_class")),
    ).toBe(true);

    // Direct human-readable formatter checks for additional prestige codes
    expect(formatPrestigeReasonForDisplay("bab_below_min:4<6")).toBe("Requires BAB +6 (current: +4)");
    expect(formatPrestigeReasonForDisplay("missing_feat:martial_weapon_proficiency")).toBe(
      "Requires feat: Martial Weapon Proficiency",
    );
    expect(formatPrestigeReasonForDisplay("skill_below_min:knowledge_arcana:2<5")).toBe(
      "Requires 5 ranks in Knowledge Arcana (current: 2)",
    );
    expect(formatPrestigeReasonForDisplay("dual_prestige_requires_1_arcane_and_1_divine:got_0")).toBe(
      "Select 2 distinct spellcasting classes (1 arcane and 1 divine)",
    );
    expect(formatPrestigeReasonForDisplay("arcane_spell_level_below_min:0<2")).toBe(
      "Requires 2nd-level arcane spells (current: none)",
    );

    // Dual-target check: Mystic Theurge accepts 1 arcane + 1 divine, rejects single target
    let mt = createCharacterBuilderState({
      name: "Theurge",
      raceId: "human",
      baseAbilities: { str: 8, dex: 12, con: 12, int: 16, wis: 16, cha: 10 },
      index,
    });
    mt = selectClass(mt, "wizard", 3, { mode: "replace", index });
    mt = selectClass(mt, "cleric", 3, { mode: "set", index });
    mt = allocateSkillRanks(mt, { knowledge_arcana: 3, knowledge_religion: 3 });
    mt = setPrestigeClassLevel(mt, "mystic_theurge", 2);
    mt = setPrestigeCastingTarget(mt, "mystic_theurge", "wizard");
    expect(prepareCharacterBuilderContext(mt, index).prestigeEvaluation.legal).toBe(false);

    mt = setPrestigeCastingTarget(mt, "mystic_theurge", "wizard,cleric");
    const mtCtx = prepareCharacterBuilderContext(mt, index);
    expect(mtCtx.prestigeEvaluation.legal).toBe(true);
    const mtView = mtCtx.prestigeCatalog.find((p) => p.id === "mystic_theurge")!;
    expect(mtView.targetArcaneTag).toBe("wizard");
    expect(mtView.targetDivineTag).toBe("cleric");
    expect(mtView.totalAdvancementLevels).toBe(2);
  });

  it("computes live Fractional Multiclass (PU p. 96) BAB and save deltas on toggle", async () => {
    const index = await loadRealIndex();
    let state = createCharacterBuilderState({
      name: "Frac Toggle",
      raceId: "human",
      useFractionalBaseBonuses: false,
      index,
    });
    state = setAbilityScores(state, { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 });
    state = selectClass(state, "rogue", 1, { mode: "replace", index });
    state = selectClass(state, "cleric", 1, { mode: "set", index });
    state = selectClass(state, "bard", 1, { mode: "set", index });

    const stdCtx = prepareCharacterBuilderContext(state, index);
    expect(stdCtx.useFractionalBaseBonuses).toBe(false);
    expect(stdCtx.summary.bab).toBe(0);
    expect(stdCtx.fractionalBaseSummary.standardBab).toBe(0);
    expect(stdCtx.fractionalBaseSummary.fractionalBab).toBe(2);

    const fracState = setUseFractionalBaseBonuses(state, true);
    const fracCtx = prepareCharacterBuilderContext(fracState, index);
    expect(fracCtx.useFractionalBaseBonuses).toBe(true);
    expect(fracCtx.summary.bab).toBe(2);
    expect(finalizeBuilderToActorSpec(fracState, index).useFractionalBaseBonuses).toBe(true);
  });

  it("surfaces ART and APG Character Trait conflict badges and budget counters in context", async () => {
    const index = await loadRealIndex();
    let state = createCharacterBuilderState({
      name: "Trait UI Hero",
      raceId: "elf",
      primaryClassTag: "fighter",
      level: 1,
      baseAbilities: { str: 14, dex: 14, con: 12, int: 12, wis: 10, cha: 10 },
      index,
    });

    // Two conflicting Elf ARTs replacing keen_senses
    state = toggleAlternateRacialTrait(state, "racial_trait:elf:blended_view_elf:e14a3n");
    state = toggleAlternateRacialTrait(state, "racial_trait:elf:dusksight_elf:axfkjg");
    // Two conflicting Combat traits
    state = toggleCharacterTrait(state, "trait:reactionary");
    state = toggleCharacterTrait(state, "trait:anatomist");
    // Drawback increases budget 2 -> 3
    state = setDrawbackCount(state, 1);

    const ctx = prepareCharacterBuilderContext(state, index);
    expect(ctx.hasArtConflict).toBe(true);
    expect(ctx.selectedArtOptions).toHaveLength(2);
    expect(ctx.selectedArtOptions.every((o) => o.hasConflict)).toBe(true);

    expect(ctx.hasCharacterTraitConflict).toBe(true);
    expect(ctx.characterTraitBudgetLabel).toBe("2 / 3");
    expect(ctx.selectedCharacterTraitOptions).toHaveLength(2);
    expect(ctx.selectedCharacterTraitOptions.every((o) => o.hasConflict)).toBe(true);
    expect(ctx.characterTraitGroups.length).toBeGreaterThanOrEqual(8);

    const finalized = finalizeBuilderToActorSpec(state, index);
    expect(finalized.selectedAlternateRacialTraitIds).toEqual([
      "racial_trait:elf:blended_view_elf:e14a3n",
      "racial_trait:elf:dusksight_elf:axfkjg",
    ]);
    expect(finalized.selectedCharacterTraitIds).toEqual(["trait:reactionary", "trait:anatomist"]);
    expect(finalized.drawbackCount).toBe(1);
    expect(finalized.blocked).toBe(true);

    // Additional Traits feat raises budget by +2
    const withAdditional = pickFeat(selectRace(state, "human"), "feat:additional_traits", { index });
    const addCtx = prepareCharacterBuilderContext(withAdditional, index);
    expect(addCtx.characterTraitValidation.budget).toBe(5);
  });

  it("validates balanced Handlebars blocks, lightningcss dark/light CSS, and all required hooks", async () => {
    const index = await loadRealIndex();
    const rawTemplate = fs.readFileSync(TEMPLATE_PATH, "utf8");

    // Balanced Handlebars block tags (#if, #unless, #each)
    const blockStack: string[] = [];
    const blockRe = /\{\{(#(?:if|unless|each)\b|\/(?:if|unless|each)\b)/g;
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(rawTemplate)) !== null) {
      const tok = m[1]!;
      if (tok.startsWith("#")) {
        blockStack.push(tok.slice(1));
      } else {
        const expected = blockStack.pop();
        expect(expected).toBe(tok.slice(1));
      }
    }
    expect(blockStack).toEqual([]);

    // Zero inline style hacks
    expect(rawTemplate.includes('style="')).toBe(false);

    // Preserves Shard A & existing hooks + adds all Wave UI-1A hooks
    for (const marker of [
      'data-action="setBuilderStep"',
      'data-action="selectClass"',
      'data-action="toggleArchetype"',
      'data-action="setRulesetVariant"',
      'data-action="finalizeBuilder"',
      'data-action="toggleAlternateRacialTrait"',
      'data-action="toggleCharacterTrait"',
      'data-action="setDrawbackCount"',
      'data-action="toggleFractionalBaseBonuses"',
      'data-action="setPrestigeClassLevel"',
      'data-action="setPrestigeCastingTarget"',
      'data-action="setFavoredPrestigeClass"',
      'data-action="setPrestigiousSpellcasterCount"',
      'data-section="alternate-racial-traits"',
      'data-section="character-traits"',
      'data-section="fractional-multiclass"',
      'data-section="prestige-classes"',
      'data-section="summary-option-chips"',
      "Fractional Multiclass (PU p. 96)",
      "Favored Prestige Class",
      "Prestigious Spellcaster",
      "{{characterTraitBudgetLabel}}",
      "{{../prestigiousSpellcasterCount}}",
    ]) {
      expect(rawTemplate.includes(marker)).toBe(true);
    }

    // Verify rendered contexts contain every property referenced by the new template blocks
    let state = createCharacterBuilderState({
      name: "Template Hero",
      raceId: "elf",
      baseAbilities: { str: 14, dex: 12, con: 12, int: 16, wis: 10, cha: 10 },
      index,
    });
    state = selectClass(state, "fighter", 1, { mode: "replace", index });
    state = selectClass(state, "wizard", 5, { mode: "set", index });
    state = setUseFractionalBaseBonuses(state, true);
    state = setPrestigeClassLevel(state, "eldritch_knight", 2);
    state = setPrestigeCastingTarget(state, "eldritch_knight", "wizard");
    state = setFavoredPrestigeClass(state, "eldritch_knight");
    state = toggleAlternateRacialTrait(state, "racial_trait:elf:blended_view_elf:e14a3n");
    state = toggleCharacterTrait(state, "trait:reactionary");

    const ctx1 = prepareCharacterBuilderContext(setBuilderStep(state, "identity-race"), index);
    expect(ctx1.characterTraitBudgetLabel).toBe("1 / 2");
    expect(ctx1.selectedArtOptions).toHaveLength(1);
    expect(ctx1.characterTraitGroups.length).toBeGreaterThanOrEqual(8);

    const ctx2 = prepareCharacterBuilderContext(setBuilderStep(state, "class-archetypes"), index);
    expect(ctx2.prestigeEvaluation.hasSelectedPrestigeClasses).toBe(true);
    expect(ctx2.prestigeCatalog.some((p) => p.id === "eldritch_knight" && p.selected && p.isFavored)).toBe(true);

    const ctx5 = prepareCharacterBuilderContext(setBuilderStep(state, "spells-summary"), index);
    expect(ctx5.prestigeEvaluation.advancementChips.some((c) => c.includes("Eldritch Knight 2"))).toBe(true);

    // CSS compiles cleanly via lightningcss with zero warnings + enforces unslop tokens/overflow invariants
    const css = fs.readFileSync(CSS_PATH, "utf8");
    const compiled = lightningTransform({
      filename: "builder.css",
      code: Buffer.from(css),
      minify: false,
    });
    expect(compiled.warnings).toEqual([]);
    expect(css).toContain("font-variant-numeric: tabular-nums");
    expect(css).toContain("overflow-wrap: anywhere");
    expect(css).not.toContain("overflow-y: auto");
    expect(css).toContain("min-width: 0");
    expect(css).toContain("--pf1n-accent");
    expect(css).toContain("animation: none");
    expect(css).toContain("scroll-behavior: auto");
    expect(css).toContain(".pf1b-disclosure-summary:active");
    expect(css).toContain(".pf1b-btn:active:not(:disabled)");

    // Template hygiene: zero-scroll tabbed ARTs/Traits/Prestige, no false-red on unselected prestige rows
    expect(rawTemplate.includes('data-action="setBuilderSubTab"')).toBe(true);
    expect(rawTemplate.includes('data-action="setBuilderPage"')).toBe(true);
    expect(rawTemplate.includes("{{#if selected}} is-active{{#unless legal}} is-conflict{{/unless}}{{/if}}")).toBe(true);
    expect(rawTemplate.includes("{{#if selectedCount}} open{{/if}}{{#if hasConflict}} open{{/if}}")).toBe(false);
  });

  it("wires live AltBuilderAppPF actions, buildPlan persistence, and ART/trait item materialization", async () => {
    const index = await loadRealIndex();
    const createdItems: any[] = [];
    const updatedPayloads: any[] = [];

    // Minimal Foundry globals for importing alt-next-apps.mjs
    class MockApplicationV2 {
      element = null;
      actor = null;
      constructor(_opts?: any) {}
      render() {}
      async close() {}
    }
    (globalThis as any).foundry = {
      applications: {
        api: {
          ApplicationV2: MockApplicationV2,
          HandlebarsApplicationMixin: (Base: any) => Base,
        },
      },
    };
    (globalThis as any).ui = {
      notifications: { info: vi.fn(), warn: vi.fn() },
    };
    (globalThis as any).game = {
      settings: { get: () => "paizo_1pp" },
    };

    // Prime compiled index for alt-next-apps.mjs via module cache
    const compiledIndexMod = await import("../../module/rules/compiled-index");
    compiledIndexMod.setDefaultCompiledRuleIndex(index);

    // @ts-expect-error ESM module has no .d.ts declaration
    const { AltBuilderAppPF } = await import("../../module/applications/actor/alt-next-apps.mjs");
    const actor: any = {
      id: "actor-ui-1a",
      name: "Live Builder Hero",
      isOwner: true,
      items: [
        { id: "cls-f", name: "Fighter", type: "class", system: { tag: "fighter", level: 1 } },
        { id: "cls-w", name: "Wizard", type: "class", system: { tag: "wizard", level: 5 } },
      ],
      system: {
        details: { alignment: "tn", level: { value: 6 } },
        abilities: {
          str: { value: 14 },
          dex: { value: 12 },
          con: { value: 12 },
          int: { value: 16 },
          wis: { value: 10 },
          cha: { value: 10 },
        },
      },
      flags: {},
      getFlag(ns: string, key: string) {
        return this.flags?.[ns]?.[key];
      },
      async update(data: Record<string, unknown>) {
        updatedPayloads.push(data);
        if (data["flags.pf1-next.buildPlan"]) {
          this.flags["pf1-next"] = {
            ...(this.flags["pf1-next"] ?? {}),
            buildPlan: data["flags.pf1-next.buildPlan"],
          };
        }
      },
      async createEmbeddedDocuments(_type: string, payloads: any[]) {
        const docs = payloads.map((p, idx) => ({ ...p, id: `created-${createdItems.length + idx}` }));
        createdItems.push(...docs);
        this.items.push(...docs);
        return docs;
      },
      async updateEmbeddedDocuments() {},
      async deleteEmbeddedDocuments() {},
    };

    const app = new AltBuilderAppPF(actor);
    const actions = AltBuilderAppPF.DEFAULT_OPTIONS.actions;

    for (const key of [
      "toggleAlternateRacialTrait",
      "toggleCharacterTrait",
      "setDrawbackCount",
      "toggleFractionalBaseBonuses",
      "setPrestigeClassLevel",
      "setPrestigeCastingTarget",
      "setFavoredPrestigeClass",
      "setPrestigiousSpellcasterCount",
    ]) {
      expect(typeof actions[key]).toBe("function");
    }

    actions.toggleFractionalBaseBonuses.call(app, {}, { dataset: {} });
    actions.toggleCharacterTrait.call(app, {}, { dataset: { traitId: "trait:reactionary" } });
    actions.setDrawbackCount.call(app, {}, { dataset: { delta: "1" } });
    actions.pickFeat.call(app, {}, { dataset: { featId: "feat:favored_prestige_class" } });
    actions.pickFeat.call(app, {}, { dataset: { featId: "feat:prestigious_spellcaster" } });
    actions.setPrestigeClassLevel.call(app, {}, { dataset: { prestigeId: "eldritch_knight", delta: "1" } });
    actions.setPrestigeCastingTarget.call(app, {}, { dataset: { prestigeId: "eldritch_knight", targetClass: "wizard" } });
    actions.setFavoredPrestigeClass.call(app, {}, { dataset: { prestigeId: "eldritch_knight" } });
    actions.setPrestigiousSpellcasterCount.call(app, {}, { dataset: { delta: "1" } });

    await actions.finalizeBuilder.call(app);

    const savedPlan = actor.flags["pf1-next"]?.buildPlan;
    expect(savedPlan).toBeDefined();
    expect(savedPlan.useFractionalBaseBonuses).toBe(true);
    expect(savedPlan.selectedCharacterTraitIds).toEqual(["trait:reactionary"]);
    expect(savedPlan.drawbackCount).toBe(1);
    expect(savedPlan.prestigeClassLevels).toEqual({ eldritch_knight: 1 });
    expect(savedPlan.prestigeCastingTargets).toEqual({ eldritch_knight: "wizard" });
    expect(savedPlan.favoredPrestigeClassId).toBe("eldritch_knight");
    expect(savedPlan.prestigiousSpellcasterCount).toBe(1);
    expect(createdItems.some((i) => i.flags?.["pf1-next"]?.traitKind === "character_trait")).toBe(true);

    // Reopening restores saved state accurately
    const reopened = new AltBuilderAppPF(actor);
    const reopenedCtx = await reopened._prepareContext();
    expect(reopenedCtx.useFractionalBaseBonuses).toBe(true);
    expect(reopenedCtx.selectedCharacterTraitIds).toEqual(["trait:reactionary"]);
    expect(reopenedCtx.drawbackCount).toBe(1);
    expect(reopenedCtx.prestigeClassLevels).toEqual({ eldritch_knight: 1 });
    expect(reopenedCtx.favoredPrestigeClassId).toBe("eldritch_knight");
    expect(reopenedCtx.prestigiousSpellcasterCount).toBe(1);

    // Regression: clicking a prestige <select> must NOT re-render or clobber Mystic Theurge dual target
    const renderSpy = vi.spyOn(reopened, "render");
    actions.setPrestigeClassLevel.call(reopened, {}, { dataset: { prestigeId: "mystic_theurge", level: "1" } });
    actions.setPrestigeCastingTarget.call(reopened, {}, { dataset: { prestigeId: "mystic_theurge", targetClass: "wizard,cleric" } });
    renderSpy.mockClear();

    actions.setPrestigeCastingTarget.call(
      reopened,
      { type: "click" },
      { tagName: "SELECT", dataset: { prestigeId: "mystic_theurge", targetSlot: "arcane" }, value: "wizard" },
    );
    expect(renderSpy).not.toHaveBeenCalled();
    const afterClickCtx = await reopened._prepareContext();
    expect(afterClickCtx.prestigeCastingTargets.mystic_theurge).toBe("wizard,cleric");
  });
});
