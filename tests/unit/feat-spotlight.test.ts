import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createCompiledRuleIndex,
  resetDefaultCompiledRuleIndex,
  setDefaultCompiledRuleIndex,
  type CompiledArchetypeRulesPack,
  type CompiledFeatsPrereqsPack,
  type CompiledRuleIndex,
} from "../../module/rules/compiled-index";
import {
  buildActorSpotlightBaseline,
  computeBuilderFeatSpotlight,
  computeNewlyUnlockedFeats,
  normalizeSpotlightRuleset,
  type FeatSpotlightSnapshot,
} from "../../module/ux-next/apps/feat-spotlight";
import { createCharacterBuilderState } from "../../module/ux-next/apps/character-builder";

const OVERRIDES_DIR = path.resolve(process.cwd(), "packs/next-overrides");
const TEMPLATE_PATH = path.resolve(
  process.cwd(),
  "public/templates/ux-next/character-builder.hbs",
);

function makeSnapshot(overrides: Partial<FeatSpotlightSnapshot> = {}): FeatSpotlightSnapshot {
  return {
    rulesetVariant: "paizo_1pp",
    characterLevel: 1,
    bab: 0,
    alignment: "N",
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    classLevels: { wizard: 1 },
    skillRanks: {},
    ownedFeats: [],
    ...overrides,
  };
}

describe("Level-Up Newly-Unlocked Feat Spotlight Engine", () => {
  let compiledIndex: CompiledRuleIndex;

  beforeAll(() => {
    const featsPack = JSON.parse(
      fs.readFileSync(path.join(OVERRIDES_DIR, "compiled_feats_prereqs.json"), "utf8"),
    ) as CompiledFeatsPrereqsPack;
    const archPack = JSON.parse(
      fs.readFileSync(path.join(OVERRIDES_DIR, "compiled_archetype_rules.json"), "utf8"),
    ) as CompiledArchetypeRulesPack;
    compiledIndex = createCompiledRuleIndex({
      featsPrereqs: featsPack,
      archetypeRules: archPack,
    });
    expect(compiledIndex.getStats().featPrereqCount).toBe(2938);
  });

  afterAll(() => {
    resetDefaultCompiledRuleIndex();
  });

  it("unlocks Weapon Focus on BAB +0 -> +1 with crisp unlockReason", () => {
    const prev = makeSnapshot({ bab: 0, classLevels: { wizard: 1 } });
    const next = makeSnapshot({
      bab: 1,
      characterLevel: 1,
      classLevels: { fighter: 1 },
      role: "frontliner",
    });

    const result = computeNewlyUnlockedFeats(prev, next, compiledIndex, { limit: 200 });
    const wf = result.feats.find((f) => f.featId === "feat:weapon_focus");
    expect(wf).toBeDefined();
    expect(wf?.unlockReasons).toContain("BAB +1");
    expect(result.original_book_verified).toBe(false);
  });

  it("unlocks Vital Strike and Improved Two-Weapon Fighting on BAB +5 -> +6 (Paizo 1PP)", () => {
    const prev = makeSnapshot({
      characterLevel: 5,
      bab: 5,
      abilities: { str: 14, dex: 17, con: 14, int: 10, wis: 12, cha: 8 },
      classLevels: { fighter: 5 },
      ownedFeats: ["feat:two_weapon_fighting"],
      role: "flanker",
    });
    const next = makeSnapshot({
      ...prev,
      characterLevel: 6,
      bab: 6,
      classLevels: { fighter: 6 },
    });

    const result = computeNewlyUnlockedFeats(prev, next, compiledIndex, { limit: 500 });
    const vital = result.feats.find((f) => f.featId === "feat:vital_strike");
    const itwf = result.feats.find((f) => f.featId === "feat:improved_two_weapon_fighting");

    expect(vital).toBeDefined();
    expect(vital?.unlockReasons).toContain("BAB +6");
    expect(itwf).toBeDefined();
    expect(itwf?.unlockReasons).toContain("BAB +6");
  });

  it("unlocks Cleave through the Power Attack prerequisite chain", () => {
    const prev = makeSnapshot({
      characterLevel: 1,
      bab: 1,
      abilities: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
      classLevels: { fighter: 1 },
      ownedFeats: [],
    });
    const next = makeSnapshot({
      ...prev,
      ownedFeats: ["feat:power_attack"],
    });

    const result = computeNewlyUnlockedFeats(prev, next, compiledIndex, { limit: 200 });
    const cleave = result.feats.find((f) => f.featId === "feat:cleave");

    expect(cleave).toBeDefined();
    expect(cleave?.unlockReasons).toContain("Power Attack");
    // Power Attack itself is now owned and must NOT appear in newly-unlocked results
    expect(result.feats.some((f) => f.featId === "feat:power_attack")).toBe(false);
  });

  it("unlocks Power Attack on STR 12 -> 13 ability bump", () => {
    const prev = makeSnapshot({
      characterLevel: 1,
      bab: 1,
      abilities: { str: 12, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
      classLevels: { fighter: 1 },
    });
    const next = makeSnapshot({
      ...prev,
      abilities: { str: 13, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
    });

    const result = computeNewlyUnlockedFeats(prev, next, compiledIndex, { limit: 200 });
    const pa = result.feats.find((f) => f.featId === "feat:power_attack");

    expect(pa).toBeDefined();
    expect(pa?.unlockReasons).toContain("STR 13");
  });

  it("respects EitR 2021 (and 'elephant_in_the_room_2021' alias) vs strict Paizo 1PP", () => {
    expect(normalizeSpotlightRuleset("elephant_in_the_room_2021")).toBe("eitr_2021");
    expect(normalizeSpotlightRuleset("eitr_2021")).toBe("eitr_2021");
    expect(normalizeSpotlightRuleset("paizo_1pp")).toBe("paizo_1pp");

    // 1. EitR removes Power Attack and Improved Two-Weapon Fighting from unlocks
    const prevBab5 = makeSnapshot({
      characterLevel: 5,
      bab: 5,
      abilities: { str: 14, dex: 17, con: 14, int: 10, wis: 12, cha: 8 },
      classLevels: { fighter: 5 },
      ownedFeats: ["feat:two_weapon_fighting"],
    });
    const nextBab6 = makeSnapshot({
      ...prevBab5,
      characterLevel: 6,
      bab: 6,
      classLevels: { fighter: 6 },
    });

    const eitrBab = computeNewlyUnlockedFeats(prevBab5, nextBab6, compiledIndex, {
      rulesetVariant: "elephant_in_the_room_2021",
      limit: 500,
    });
    expect(eitrBab.rulesetVariant).toBe("eitr_2021");
    expect(eitrBab.feats.some((f) => f.featId === "feat:improved_two_weapon_fighting")).toBe(false);
    expect(eitrBab.feats.some((f) => f.featId === "feat:vital_strike")).toBe(true);

    // 2. STR 12 -> 13 unlocks Powerful Maneuvers & Cleave under EitR (NO Power Attack tax),
    //    whereas Paizo 1PP unlocks Power Attack and NOT Cleave or Powerful Maneuvers!
    const prevStr12 = makeSnapshot({
      characterLevel: 1,
      bab: 1,
      abilities: { str: 12, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
      classLevels: { fighter: 1 },
    });
    const nextStr13 = makeSnapshot({
      ...prevStr12,
      abilities: { str: 13, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
    });

    const ppRes = computeNewlyUnlockedFeats(prevStr12, nextStr13, compiledIndex, {
      rulesetVariant: "paizo_1pp",
      limit: 500,
    });
    const eitrRes = computeNewlyUnlockedFeats(prevStr12, nextStr13, compiledIndex, {
      rulesetVariant: "elephant_in_the_room_2021",
      limit: 500,
    });

    expect(ppRes.feats.some((f) => f.featId === "feat:power_attack")).toBe(true);
    expect(ppRes.feats.some((f) => f.featId === "feat:cleave")).toBe(false);
    expect(ppRes.feats.some((f) => f.featId === "feat:powerful_maneuvers")).toBe(false);

    expect(eitrRes.feats.some((f) => f.featId === "feat:power_attack")).toBe(false);
    expect(eitrRes.feats.some((f) => f.featId === "feat:cleave")).toBe(true);
    const pm = eitrRes.feats.find((f) => f.featId === "feat:powerful_maneuvers");
    expect(pm).toBeDefined();
    expect(pm?.isEitrConsolidated).toBe(true);
  });

  it("excludes already-owned feats and respects display limit + remainingCount", () => {
    const prev = makeSnapshot({
      characterLevel: 5,
      bab: 5,
      abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 },
      classLevels: { fighter: 5 },
      ownedFeats: ["feat:vital_strike"],
    });
    const next = makeSnapshot({
      ...prev,
      characterLevel: 6,
      bab: 6,
      classLevels: { fighter: 6 },
    });

    const full = computeNewlyUnlockedFeats(prev, next, compiledIndex, { limit: 500 });
    expect(full.feats.some((f) => f.featId === "feat:vital_strike")).toBe(false);

    const capped = computeNewlyUnlockedFeats(prev, next, compiledIndex, { limit: 12 });
    expect(capped.feats.length).toBeLessThanOrEqual(12);
    expect(capped.totalUnlockedCount).toBe(full.totalUnlockedCount);
    expect(capped.hasMore).toBe(capped.totalUnlockedCount > 12);
    expect(capped.remainingCount).toBe(Math.max(0, capped.totalUnlockedCount - capped.feats.length));
  });

  it("respects Cave Druid Wild Shape delay (L4 -> L6) during level-up spotlight", () => {
    const caveDruid = compiledIndex.getCompiledArchetype("archetype:druid:cave-druid");
    expect(caveDruid).toBeDefined();

    const baseFeatures = [
      { classTag: "druid", featureTag: "class_feature:druid:wild_shape", unlockLevel: 4 },
    ];

    const l3 = makeSnapshot({
      characterLevel: 3,
      bab: 2,
      abilities: { str: 12, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
      classLevels: { druid: 3 },
      baseClassFeatures: baseFeatures,
      archetypes: [caveDruid!.rule],
      archetypeIds: [caveDruid!.archetypeId],
    });
    const l4 = makeSnapshot({ ...l3, characterLevel: 4, bab: 3, classLevels: { druid: 4 } });
    const l5 = makeSnapshot({ ...l3, characterLevel: 5, bab: 3, classLevels: { druid: 5 } });
    const l6 = makeSnapshot({ ...l3, characterLevel: 6, bab: 4, classLevels: { druid: 6 } });

    const atL4 = computeNewlyUnlockedFeats(l3, l4, compiledIndex, { limit: 500 });
    expect(atL4.feats.some((f) => f.featId === "feat:natural_spell")).toBe(false);

    const atL6 = computeNewlyUnlockedFeats(l5, l6, compiledIndex, { limit: 500 });
    const natSpell = atL6.feats.find((f) => f.featId === "feat:natural_spell");
    expect(natSpell).toBeDefined();
    expect(natSpell?.unlockReasons).toContain("Wild Shape");
  });

  it("evaluates the full 2,938-feat DAG well under 50ms", () => {
    const prev = makeSnapshot({
      characterLevel: 5,
      bab: 5,
      abilities: { str: 16, dex: 15, con: 14, int: 13, wis: 12, cha: 10 },
      classLevels: { fighter: 5 },
      ownedFeats: ["feat:power_attack", "feat:weapon_focus"],
      role: "frontliner",
    });
    const next = makeSnapshot({
      ...prev,
      characterLevel: 6,
      bab: 6,
      classLevels: { fighter: 6 },
    });

    // Warm up JIT once, then measure median of 5 runs
    computeNewlyUnlockedFeats(prev, next, compiledIndex);
    const timings: number[] = [];
    let lastCount = 0;
    for (let i = 0; i < 5; i += 1) {
      const res = computeNewlyUnlockedFeats(prev, next, compiledIndex);
      timings.push(res.elapsedMs);
      lastCount = res.evaluatedCount;
    }
    timings.sort((a, b) => a - b);
    const medianMs = timings[Math.floor(timings.length / 2)]!;
    console.info(
      `[feat-spotlight benchmark] evaluated=${lastCount} feats, median=${medianMs.toFixed(2)}ms, all=[${timings.map((t) => t.toFixed(2)).join(", ")}]ms`,
    );
    expect(lastCount).toBe(2938);
    expect(medianMs).toBeLessThan(50);
  });

  it("returns empty/hidden spotlight for blank actors and computes diffs via AltBuilderAppPF", async () => {
    setDefaultCompiledRuleIndex(compiledIndex);

    // 1. Blank actor with no class items or buildPlan has null baseline & empty spotlight
    const blankActor = {
      id: "actor-blank",
      name: "Blank Hero",
      isOwner: true,
      items: [],
      flags: { "pf1-next": {} },
      system: {
        details: { level: { value: 1 }, alignment: "tn" },
        abilities: {
          str: { value: 14 },
          dex: { value: 12 },
          con: { value: 12 },
          int: { value: 10 },
          wis: { value: 10 },
          cha: { value: 10 },
        },
      },
      getFlag(scope: string, key: string) {
        return (this.flags as Record<string, Record<string, unknown>>)[scope]?.[key];
      },
    };
    expect(buildActorSpotlightBaseline(blankActor, compiledIndex)).toBeNull();
    const blankState = createCharacterBuilderState({
      name: "Blank Hero",
      primaryClassTag: "fighter",
      level: 1,
      baseAbilities: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
    });
    expect(computeBuilderFeatSpotlight(blankActor, blankState, compiledIndex).visible).toBe(false);
    expect(computeBuilderFeatSpotlight(null, blankState, compiledIndex).visible).toBe(false);

    // 2. Drive AltBuilderAppPF with mocked Foundry globals
    class FakeApplicationV2 {
      id: string;
      options: Record<string, unknown>;
      constructor(options: Record<string, unknown> = {}) {
        this.options = options;
        this.id = String(options.id ?? "fake");
      }
      render() {
        return this;
      }
      async close() {
        return this;
      }
    }
    const savedFoundry = (globalThis as Record<string, unknown>).foundry;
    const savedGame = (globalThis as Record<string, unknown>).game;
    const savedUi = (globalThis as Record<string, unknown>).ui;
    try {
      (globalThis as Record<string, unknown>).foundry = {
        applications: {
          api: {
            ApplicationV2: FakeApplicationV2,
            HandlebarsApplicationMixin: <T extends new (...args: unknown[]) => FakeApplicationV2>(
              Base: T,
            ) => Base,
          },
        },
      };
      (globalThis as Record<string, unknown>).game = {
        settings: { get: () => "paizo_1pp" },
      };
      (globalThis as Record<string, unknown>).ui = {
        notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      };

      const importMjs = (relPath: string): Promise<Record<string, any>> =>
        import(/* @vite-ignore */ relPath);
      const { AltBuilderAppPF } = await importMjs("../../module/applications/actor/alt-next-apps.mjs");

      const fighterActor = {
        id: "actor-valeros",
        name: "Valeros",
        isOwner: true,
        items: [
          {
            id: "cls-ftr",
            type: "class",
            name: "Fighter",
            system: { tag: "fighter", level: 5 },
          },
          { id: "feat-pa", type: "feat", name: "Power Attack", system: {} },
        ],
        flags: {
          "pf1-next": {
            lastBuilderCommitBackup: { snapshotId: "snap-123", timestamp: 12345 },
          },
        },
        system: {
          details: { level: { value: 5 }, alignment: "ng" },
          abilities: {
            str: { value: 16 },
            dex: { value: 14 },
            con: { value: 14 },
            int: { value: 10 },
            wis: { value: 10 },
            cha: { value: 8 },
          },
          attributes: { bab: { total: 5 } },
          skills: {},
        },
        getFlag(scope: string, key: string) {
          return (this.flags as Record<string, Record<string, unknown>>)[scope]?.[key];
        },
      };

      const app = new (AltBuilderAppPF as any)(fighterActor);

      // Before any edit: spotlight is hidden, undo button flag is true
      const initialCtx = await app._prepareContext();
      expect(initialCtx.featSpotlight.visible).toBe(false);
      expect(initialCtx.hasBuilderCommitUndo).toBe(true);

      // Bump Fighter 5 -> 6 via builder action handler
      (AltBuilderAppPF as any).DEFAULT_OPTIONS.actions.adjustClassLevel.call(
        app,
        {},
        { dataset: { delta: "1" } },
      );
      const leveledCtx = await app._prepareContext();
      expect(leveledCtx.featSpotlight.visible).toBe(true);
      expect(leveledCtx.featSpotlight.totalUnlockedCount).toBeGreaterThan(0);
      expect(
        leveledCtx.featSpotlight.feats.some((f: { featId: string }) => f.featId === "feat:vital_strike"),
      ).toBe(true);
      expect(
        leveledCtx.featSpotlight.feats.some((f: { featId: string }) => f.featId === "feat:power_attack"),
      ).toBe(false);

      // Non-owner actor hides undo button
      const roApp = new (AltBuilderAppPF as any)({ ...fighterActor, isOwner: false });
      const roCtx = await roApp._prepareContext();
      expect(roCtx.hasBuilderCommitUndo).toBe(false);
    } finally {
      if (savedFoundry === undefined) delete (globalThis as Record<string, unknown>).foundry;
      else (globalThis as Record<string, unknown>).foundry = savedFoundry;
      if (savedGame === undefined) delete (globalThis as Record<string, unknown>).game;
      else (globalThis as Record<string, unknown>).game = savedGame;
      if (savedUi === undefined) delete (globalThis as Record<string, unknown>).ui;
      else (globalThis as Record<string, unknown>).ui = savedUi;
    }
  });

  it("binds collapsible featSpotlight section, undoLastBuilderCommit button, and preserves E2E selectors in character-builder.hbs", () => {
    const tpl = fs.readFileSync(TEMPLATE_PATH, "utf8");

    // Collapsible spotlight (collapsed by default — no `open` attribute)
    expect(tpl).toContain('{{#if featSpotlight.visible}}');
    expect(tpl).toContain('data-section="feat-spotlight"');
    expect(tpl).toMatch(/<details[^>]*data-section="feat-spotlight"[^>]*>/);
    expect(tpl).not.toMatch(/<details[^>]*data-section="feat-spotlight"[^>]*\bopen\b/);
    expect(tpl).toContain("Newly Unlocked Feats ({{featSpotlight.totalUnlockedCount}})");
    expect(tpl).toContain("{{#each unlockReasons}}");

    // Undo last builder commit button binding
    expect(tpl).toContain("{{#if hasBuilderCommitUndo}}");
    expect(tpl).toContain('data-action="undoLastBuilderCommit"');

    // Preserve existing selectors required by shard-a-oracle-builder.mjs
    for (const selector of [
      'data-action="setBuilderStep"',
      'data-action="setRulesetVariant"',
      'data-action="selectClass"',
      'data-action="toggleArchetype"',
      'data-action="pickFeat"',
      'data-action="finalizeBuilder"',
      'data-action="undoLastArchetype"',
    ]) {
    expect(tpl).toContain(selector);
    }
  });

  it("SPOT-01: keeps featSpotlight hidden when editing a blank Level-1 hero via AltBuilderAppPF", async () => {
    setDefaultCompiledRuleIndex(compiledIndex);
    const blankActor = {
      id: "actor-blank-edit",
      name: "Fresh Hero",
      isOwner: true,
      items: [],
      flags: { "pf1-next": {} },
      system: {
        details: { level: { value: 1 }, alignment: "tn" },
        abilities: {
          str: { value: 10 },
          dex: { value: 10 },
          con: { value: 10 },
          int: { value: 10 },
          wis: { value: 10 },
          cha: { value: 10 },
        },
      },
      getFlag(scope: string, key: string) {
        return (this.flags as Record<string, Record<string, unknown>>)[scope]?.[key];
      },
    };
    const editedState = createCharacterBuilderState({
      name: "Fresh Hero",
      primaryClassTag: "fighter",
      level: 1,
      baseAbilities: { str: 14, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    });
    const baselineState = createCharacterBuilderState({
      name: "Fresh Hero",
      primaryClassTag: "fighter",
      level: 1,
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    });
    const direct = computeBuilderFeatSpotlight(blankActor, editedState, compiledIndex, {
      baselineState,
    });
    expect(direct.visible).toBe(false);
    expect(direct.totalUnlockedCount).toBe(0);

    class FakeApplicationV2 {
      id: string;
      options: Record<string, unknown>;
      constructor(options: Record<string, unknown> = {}) {
        this.options = options;
        this.id = String(options.id ?? "fake");
      }
      render() {
        return this;
      }
      async close() {
        return this;
      }
    }
    const savedFoundry = (globalThis as Record<string, unknown>).foundry;
    const savedGame = (globalThis as Record<string, unknown>).game;
    const savedUi = (globalThis as Record<string, unknown>).ui;
    try {
      (globalThis as Record<string, unknown>).foundry = {
        applications: {
          api: {
            ApplicationV2: FakeApplicationV2,
            HandlebarsApplicationMixin: <T extends new (...args: unknown[]) => FakeApplicationV2>(
              Base: T,
            ) => Base,
          },
        },
      };
      (globalThis as Record<string, unknown>).game = { settings: { get: () => "paizo_1pp" } };
      (globalThis as Record<string, unknown>).ui = {
        notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      };

      const importMjs = (relPath: string): Promise<Record<string, any>> =>
        import(/* @vite-ignore */ relPath);
      const { AltBuilderAppPF } = await importMjs("../../module/applications/actor/alt-next-apps.mjs");
      const app = new (AltBuilderAppPF as any)(blankActor);
      (AltBuilderAppPF as any).DEFAULT_OPTIONS.actions.adjustAbility.call(
        app,
        {},
        { dataset: { ability: "str", delta: "4" } },
      );
      const ctx = await app._prepareContext();
      expect(ctx.featSpotlight.visible).toBe(false);
      expect(ctx.featSpotlight.totalUnlockedCount).toBe(0);
    } finally {
      if (savedFoundry === undefined) delete (globalThis as Record<string, unknown>).foundry;
      else (globalThis as Record<string, unknown>).foundry = savedFoundry;
      if (savedGame === undefined) delete (globalThis as Record<string, unknown>).game;
      else (globalThis as Record<string, unknown>).game = savedGame;
      if (savedUi === undefined) delete (globalThis as Record<string, unknown>).ui;
      else (globalThis as Record<string, unknown>).ui = savedUi;
    }
  });

  it("SPOT-02: excludes firstLevelOnly feats (Noble Scion) on level 2+ transitions", () => {
    const wiz3 = makeSnapshot({
      characterLevel: 3,
      bab: 1,
      abilities: { str: 10, dex: 12, con: 12, int: 16, wis: 10, cha: 12 },
      classLevels: { wizard: 3 },
    });
    const wiz4 = makeSnapshot({
      ...wiz3,
      characterLevel: 4,
      bab: 2,
      abilities: { str: 10, dex: 12, con: 12, int: 16, wis: 10, cha: 13 },
      classLevels: { wizard: 4 },
    });

    const result = computeNewlyUnlockedFeats(wiz3, wiz4, compiledIndex, { limit: 1000 });
    expect(result.feats.some((f) => f.featId === "feat:noble_scion")).toBe(false);

    // Control: at character level 1, CHA 12 -> 13 DOES unlock Noble Scion
    const wiz1Low = makeSnapshot({ ...wiz3, characterLevel: 1, bab: 0, classLevels: { wizard: 1 } });
    const wiz1High = makeSnapshot({ ...wiz4, characterLevel: 1, bab: 0, classLevels: { wizard: 1 } });
    const atL1 = computeNewlyUnlockedFeats(wiz1Low, wiz1High, compiledIndex, { limit: 1000 });
    expect(atL1.feats.some((f) => f.featId === "feat:noble_scion")).toBe(true);
  });

  it("SPOT-03: excludes auto-granted class proficiencies when dipping Fighter 1", () => {
    const wiz1 = makeSnapshot({
      characterLevel: 1,
      bab: 0,
      classLevels: { wizard: 1 },
    });
    const wiz1Ftr1 = makeSnapshot({
      characterLevel: 2,
      bab: 1,
      classLevels: { wizard: 1, fighter: 1 },
    });

    const result = computeNewlyUnlockedFeats(wiz1, wiz1Ftr1, compiledIndex, { limit: 1000 });
    expect(result.feats.some((f) => f.featId === "feat:heavy_armor_proficiency")).toBe(false);
    expect(result.feats.some((f) => f.featId === "feat:medium_armor_proficiency")).toBe(false);
    expect(result.feats.some((f) => f.featId === "feat:light_armor_proficiency")).toBe(false);
    expect(result.feats.some((f) => f.featId === "feat:shield_proficiency")).toBe(false);
    expect(result.feats.some((f) => f.featId === "feat:tower_shield_proficiency")).toBe(false);
    expect(result.feats.some((f) => f.featId === "feat:martial_weapon_proficiency")).toBe(false);
  });

  it("SPOT-04: extracts v14 embedded skill items, ChoiceSet feat base IDs, and ignores extract CL", () => {
    const v14Actor = {
      items: [
        { type: "class", name: "Alchemist", system: { tag: "alchemist", level: 7 } },
        { type: "feat", name: "Weapon Focus (Longsword)", system: {} },
        {
          type: "feat",
          name: "Spell Focus (Evocation)",
          system: {},
          flags: { "pf1-next": { featId: "feat:spell_focus" } },
        },
        { type: "feat", name: "Custom Tagged Feat", system: { tag: "power_attack" } },
        { type: "skill", name: "Knowledge (Arcana)", system: { tag: "kar", rank: 5 } },
        { type: "skill", name: "Perception", system: { tag: "per", rank: 7 } },
      ],
      system: {
        details: { level: { value: 7 }, alignment: "tn" },
        abilities: {
          str: { value: 12 },
          dex: { value: 14 },
          con: { value: 14 },
          int: { value: 18 },
          wis: { value: 12 },
          cha: { value: 10 },
        },
        attributes: {
          bab: { total: 5 },
          spells: {
            spellbooks: {
              primary: { inUse: true, cl: { total: 7 }, spells: { spell3: { max: 2 } } },
            },
          },
        },
      },
      flags: { "pf1-next": {} },
      getFlag(scope: string, key: string) {
        return (this.flags as Record<string, Record<string, unknown>>)[scope]?.[key];
      },
    };

    const baseline = buildActorSpotlightBaseline(v14Actor, compiledIndex);
    expect(baseline).not.toBeNull();
    expect(baseline!.ownedFeats).toContain("feat:weapon_focus");
    expect(baseline!.ownedFeats).toContain("feat:spell_focus");
    expect(baseline!.ownedFeats).toContain("feat:power_attack");
    expect(baseline!.skillRanks["knowledge (arcana)"]).toBe(5);
    expect(baseline!.skillRanks["perception"]).toBe(7);
    // Alchemist extracts do not qualify as true casting CL (Paizo FAQ 2013)
    expect(baseline!.casterLevel).toBe(0);
    expect(baseline!.maxSpellLevelByTradition?.arcane).toBe(0);
    expect(baseline!.maxSpellLevelByTradition?.divine).toBe(0);
    expect(baseline!.maxSpellLevelByTradition?.psychic).toBe(0);
  });
});
