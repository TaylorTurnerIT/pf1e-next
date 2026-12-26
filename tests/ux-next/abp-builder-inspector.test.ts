import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  evaluateBuilderUpgrade,
  evaluateCharacterBenchpressing,
  getBenchpressingSuggestedFixes,
} from "../../module/engine/benchpressing-advisor";
import type { RollContext } from "../../module/engine/types";
import {
  computeAbpWblGp,
  normalizeAbpConfig,
  type AbpRulesConfig,
} from "../../module/rules/abp-engine";
import { createCompiledRuleIndex, type CompiledRuleIndex } from "../../module/rules/compiled-index";
import {
  createActorPreparationPipeline,
  type ActorItemInput,
} from "../../module/rules/pipeline";
import {
  applyBuilderCommitToLiveActor,
  planBuilderActorCommit,
  rollbackLastBuilderCommit,
} from "../../module/ux-next/apps/actor-builder-commit-service";
import {
  BUILD_INSPECTOR_APP_OPTIONS,
  createBuildInspectorState,
  prepareBuildInspectorContext,
} from "../../module/ux-next/apps/build-inspector";
import {
  createCharacterBuilderActionHandlers,
  createCharacterBuilderState,
  finalizeBuilderToActorSpec,
  prepareCharacterBuilderContext,
  resetAbpSelectionsIfAllowed,
  selectClass,
  setAbpConfig,
  setAbpIntProwessSkills,
  setAbpLegendaryGifts,
  setAbpProwessSelections,
} from "../../module/ux-next/apps/character-builder";

function loadRealCompiledIndex(): CompiledRuleIndex {
  const dir = path.resolve(process.cwd(), "packs/next-overrides");
  const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  return createCompiledRuleIndex({
    featsPrereqs: readJson("compiled_feats_prereqs.json"),
    spellEffectLinks: readJson("compiled_spell_effect_links.json"),
    itemRules: readJson("compiled_item_rules.json"),
    traitRules: readJson("compiled_trait_rules.json"),
    archetypeRules: readJson("compiled_archetype_rules.json"),
    eitrOverrides: readJson("eitr_2021_overrides.json"),
    manifest: readJson("manifest.json"),
  });
}

function emptyRollContext(): RollContext {
  return { options: new Set<string>(), values: new Map<string, number | string>() };
}

function setByPathWithDelete(root: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = dotPath.split(".");
  let cur: Record<string, unknown> = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!cur[key] || typeof cur[key] !== "object" || Array.isArray(cur[key])) {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1]!;
  if (leaf.startsWith("-=")) {
    delete cur[leaf.slice(2)];
  } else {
    cur[leaf] = structuredClone(value);
  }
}

interface MockItem {
  id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  flags: Record<string, Record<string, unknown>>;
  toObject: () => Record<string, unknown>;
}

function makeMockLiveActor(opts: {
  id?: string;
  name?: string;
  flags?: Record<string, Record<string, unknown>>;
  failOnActorUpdate?: boolean;
} = {}) {
  let idSeq = 1;
  const itemsList: MockItem[] = [];
  const flags: Record<string, Record<string, unknown>> = structuredClone(opts.flags ?? {});
  const actorUpdatePatches: Array<Record<string, unknown>> = [];

  const actor = {
    id: opts.id ?? "abp-actor-1",
    uuid: `Actor.${opts.id ?? "abp-actor-1"}`,
    name: opts.name ?? "Valeros",
    isOwner: true,
    flags,
    system: {
      details: { alignment: "tn", level: { value: 1 } },
      abilities: {
        str: { value: 10 },
        dex: { value: 10 },
        con: { value: 10 },
        int: { value: 10 },
        wis: { value: 10 },
        cha: { value: 10 },
      },
      skills: {},
      attributes: { spells: { spellbooks: { primary: { inUse: true } } } },
    },
    get items() {
      return Object.assign([...itemsList], {
        get: (id: string) => itemsList.find((i) => i.id === id),
      });
    },
    getFlag(scope: string, key: string) {
      return flags[scope]?.[key];
    },
    setFlag: vi.fn(async (scope: string, key: string, value: unknown) => {
      flags[scope] ??= {};
      flags[scope]![key] = structuredClone(value);
    }),
    update: vi.fn(async (patch: Record<string, unknown>) => {
      actorUpdatePatches.push(structuredClone(patch));
      if (opts.failOnActorUpdate) {
        throw new Error("Simulated actor update failure");
      }
      for (const [k, v] of Object.entries(patch)) {
        setByPathWithDelete(actor as unknown as Record<string, unknown>, k, v);
      }
    }),
    createEmbeddedDocuments: vi.fn(async (_type: string, data: Array<Record<string, unknown>>, options?: Record<string, unknown>) => {
      const created: MockItem[] = [];
      for (const raw of data) {
        const id = options?.keepId && typeof raw._id === "string" ? raw._id : `item-${idSeq++}`;
        const item: MockItem = {
          id,
          name: String(raw.name ?? "Unnamed"),
          type: String(raw.type ?? "feat"),
          system: structuredClone((raw.system as Record<string, unknown>) ?? {}),
          flags: structuredClone((raw.flags as Record<string, Record<string, unknown>>) ?? {}),
          toObject() {
            return {
              _id: this.id,
              name: this.name,
              type: this.type,
              system: structuredClone(this.system),
              flags: structuredClone(this.flags),
            };
          },
        };
        itemsList.push(item);
        created.push(item);
      }
      return created;
    }),
    updateEmbeddedDocuments: vi.fn(async (_type: string, updates: Array<Record<string, unknown>>) => {
      for (const patch of updates) {
        const target = itemsList.find((i) => i.id === patch._id);
        if (!target) continue;
        for (const [k, v] of Object.entries(patch)) {
          if (k === "_id") continue;
          setByPathWithDelete(target as unknown as Record<string, unknown>, k, v);
        }
      }
    }),
    deleteEmbeddedDocuments: vi.fn(async (_type: string, ids: string[]) => {
      for (const id of ids) {
        const idx = itemsList.findIndex((i) => i.id === id);
        if (idx >= 0) itemsList.splice(idx, 1);
      }
    }),
  };

  return { actor, itemsList, actorUpdatePatches };
}

const BIG_SIX_FORBIDDEN_REGEX =
  /\b(cloak of resistance|ring of protection|amulet of natural armor|belt of (giant strength|incredible dexterity|mighty constitution|physical might|physical perfection)|headband of (vast intelligence|inspired wisdom|alluring charisma|mental prowess|mental superiority))\b/i;

describe("Phase 4A: ABP Character Builder, Commit Service, Bench-Pressing & Build Inspector", () => {
  let index: CompiledRuleIndex;

  beforeAll(() => {
    index = loadRealCompiledIndex();
  });

  describe("1. Strict Disabled Isolation & Zero-Clutter Invariants", () => {
    it("emits ZERO ABP controls, badges, or flags when abpMode is disabled (default)", async () => {
      const state = createCharacterBuilderState({
        name: "Classic Fighter",
        raceId: "human",
        primaryClassTag: "fighter",
        level: 10,
        baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 },
        index,
      });

      const ctx = prepareCharacterBuilderContext(state, index);
      expect(ctx.abpEnabled).toBe(false);
      expect(ctx.abp).toBeNull();
      expect(ctx.skillsBudget.abpIntBonusRanks).toBeUndefined();
      expect(ctx.abilityRows.every((r) => r.abpBonus === undefined)).toBe(true);
      expect(ctx.original_book_verified).toBe(false);

      const finalized = finalizeBuilderToActorSpec(state, index);
      expect(finalized.abpConfig).toBeUndefined();
      expect(finalized.abpSelections).toBeUndefined();
      expect(finalized.pipelineInput.abp).toBeUndefined();

      // Template gates every ABP section strictly behind {{#if abpEnabled}}
      const hbs = fs.readFileSync(
        path.resolve(process.cwd(), "public/templates/ux-next/character-builder.hbs"),
        "utf8",
      );
      expect(hbs).toContain("{{#if abpEnabled}}");
      expect(hbs).toContain('data-section="abp-prowess"');
      expect(hbs).toContain('data-section="abp-wbl-guidance"');
      expect(hbs).toContain('data-section="abp-legendary-gifts"');
      expect(hbs).not.toMatch(/style\s*=/i);

      // Commit service writes ZERO flags["pf1-next"].abp or flags.pf1.* when disabled
      const { actor, actorUpdatePatches } = makeMockLiveActor({ id: "classic-1" });
      const plan = planBuilderActorCommit(actor, state, { index });
      expect(plan.abpActive).toBe(false);
      expect(plan.abpSelectionsToPersist).toBeNull();
      const outcome = await applyBuilderCommitToLiveActor(actor, state, { index });
      expect(outcome.applied).toBe(true);
      expect(actor.getFlag("pf1-next", "abp")).toBeUndefined();
      for (const patch of actorUpdatePatches) {
        expect(Object.keys(patch).some((k) => k.startsWith("flags.pf1."))).toBe(false);
        expect(Object.keys(patch)).not.toContain("flags.pf1-next.abp");
      }

      // Build Inspector emits zero ABP Big Six flags when disabled
      const inspectorCtx = prepareBuildInspectorContext({
        name: "Classic Fighter",
        level: 12,
        role: "melee-martial",
        stats: { ac: 39, fort: 15, ref: 10, will: 4, hp: 120, attack_bonus: 22, edv: 60 },
        equippedItems: [
          { id: "cloak-3", name: "Cloak of Resistance +3", type: "equipment" },
        ],
      });
      expect(inspectorCtx.abpEnabled).toBe(false);
      expect(inspectorCtx.abpBigSixIssues).toHaveLength(0);
      expect(inspectorCtx.stackingIssues).toHaveLength(0);
      expect(inspectorCtx.stackingAuditExpanded).toBe(false);
      // Standard 1PP still recommends Cloak of Resistance for weak Will
      const willNotice = inspectorCtx.defenseImbalanceNotices.find((n) => n.vulnerableDefense === "will");
      expect(willNotice?.suggestedFixes).toContain("Cloak of Resistance");
      expect(BUILD_INSPECTOR_APP_OPTIONS.renderOnCombatSheet).toBe(false);
      expect(BUILD_INSPECTOR_APP_OPTIONS.optInOnly).toBe(true);
      expect(inspectorCtx.original_book_verified).toBe(false);
    });
  });

  describe("2. Character Builder Step 3 Prowess, Timing, Unified Pool, Int Skill Ranks & Retraining", () => {
    it("respects prowessTimingMode (raw_unchained L6/L7 vs smoothed_early L4/L5) and split pools", () => {
      const rawAbp = normalizeAbpConfig({ mode: "standard", preset: "raw_unchained" });
      const smoothAbp = normalizeAbpConfig({
        mode: "standard",
        preset: "custom",
        tweaks: { prowessTimingMode: "smoothed_early" },
      });

      // Level 5 RAW: no prowess unlocked yet
      const lvl5Raw = createCharacterBuilderState({
        name: "Valeros",
        primaryClassTag: "fighter",
        level: 5,
        abpConfig: rawAbp,
        index,
      });
      const ctx5Raw = prepareCharacterBuilderContext(lvl5Raw, index);
      expect(ctx5Raw.abpEnabled).toBe(true);
      expect(ctx5Raw.abp?.showProwessPicker).toBe(false);
      expect(ctx5Raw.abp?.mentalProwessSlots).toBe(0);
      expect(ctx5Raw.abp?.physicalProwessSlots).toBe(0);

      // Level 4 smoothed_early: Mental unlocks at L4, Physical still locked
      const lvl4Smooth = createCharacterBuilderState({
        name: "Valeros",
        primaryClassTag: "fighter",
        level: 4,
        abpConfig: smoothAbp,
        index,
      });
      const ctx4Smooth = prepareCharacterBuilderContext(lvl4Smooth, index);
      expect(ctx4Smooth.abp?.showProwessPicker).toBe(true);
      expect(ctx4Smooth.abp?.showMentalProwessPicker).toBe(true);
      expect(ctx4Smooth.abp?.showPhysicalProwessPicker).toBe(false);
      expect(ctx4Smooth.abp?.mentalProwessSlots).toBe(1);

      // Level 5 smoothed_early: both Mental and Physical unlocked
      const lvl5Smooth = selectClass(lvl4Smooth, "fighter", 5, { index });
      const ctx5Smooth = prepareCharacterBuilderContext(lvl5Smooth, index);
      expect(ctx5Smooth.abp?.showMentalProwessPicker).toBe(true);
      expect(ctx5Smooth.abp?.showPhysicalProwessPicker).toBe(true);
      expect(ctx5Smooth.abp?.physicalProwessSlots).toBe(1);

      // Level 7 RAW: 1 Mental + 1 Physical slot, cap +2
      let lvl7Raw = selectClass(lvl5Raw, "fighter", 7, { index });
      lvl7Raw = setAbpProwessSelections(lvl7Raw, {
        mentalProwess: ["wis"],
        physicalProwess: ["str"],
      });
      expect(lvl7Raw.lastFeedback?.kind).toBe("accepted");
      const ctx7Raw = prepareCharacterBuilderContext(lvl7Raw, index);
      expect(ctx7Raw.abp?.mentalProwessUsed).toBe(1);
      expect(ctx7Raw.abp?.physicalProwessUsed).toBe(1);
      expect(ctx7Raw.canFinalize).toBe(true);
      const strRow = ctx7Raw.abilityRows.find((r) => r.key === "str");
      expect(strRow?.abpBonus).toBe(2);

      // Over-budget physical pick blocks finalization
      const invalidProwess = setAbpProwessSelections(lvl7Raw, {
        mentalProwess: ["wis"],
        physicalProwess: ["str", "con"],
      });
      expect(invalidProwess.lastFeedback?.kind).toBe("blocked");
      const invalidCtx = prepareCharacterBuilderContext(invalidProwess, index);
      expect(invalidCtx.canFinalize).toBe(false);
      expect(invalidCtx.abp?.hasValidationErrors).toBe(true);
      expect(finalizeBuilderToActorSpec(invalidProwess, index).legal).toBe(false);
    });

    it("supports unified_flexible_pool allocation and enforces per-stat cap & pool budget", () => {
      const unifiedConfig = normalizeAbpConfig({
        mode: "standard",
        preset: "custom",
        tweaks: { prowessAllocationMode: "unified_flexible_pool" },
      });

      // Level 12: 2 mental + 2 physical = 4 unified slots, cap +4 per ability
      let state = createCharacterBuilderState({
        name: "MAD Paladin",
        primaryClassTag: "paladin",
        alignment: "LG",
        level: 12,
        abpConfig: unifiedConfig,
        index,
      });

      state = setAbpProwessSelections(state, {
        unifiedProwess: { str: 4, cha: 4 },
      });
      expect(state.lastFeedback?.kind).toBe("accepted");

      const ctx = prepareCharacterBuilderContext(state, index);
      expect(ctx.abp?.isUnifiedProwessPool).toBe(true);
      expect(ctx.abp?.unifiedProwessSlots).toBe(4);
      expect(ctx.abp?.unifiedProwessCap).toBe(4);
      expect(ctx.abp?.unifiedProwessUsed).toBe(4);
      expect(ctx.abp?.unifiedProwessRemaining).toBe(0);
      expect(ctx.canFinalize).toBe(true);

      // Exceeding per-stat cap (+6 at L12 where cap is +4) blocks finalization
      const overCap = setAbpProwessSelections(state, {
        unifiedProwess: { str: 6, cha: 2 },
      });
      expect(overCap.lastFeedback?.kind).toBe("blocked");
      expect(prepareCharacterBuilderContext(overCap, index).canFinalize).toBe(false);
    });

    it("adds retroactive Int skill ranks under headband_tied_skills & free_permanent_ranks, but NOT raw_no_extra_ranks", () => {
      const baseInput = {
        name: "Tactical Fighter",
        raceId: "dwarf", // no Human Skilled bonus
        primaryClassTag: "fighter", // 2 skills/lvl
        level: 10,
        baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
        index,
      } as const;

      // 1. raw_no_extra_ranks: +2 Int Prowess grants 0 extra skill ranks (2 * 10 = 20)
      let rawState = createCharacterBuilderState({
        ...baseInput,
        abpConfig: normalizeAbpConfig({
          mode: "standard",
          preset: "raw_unchained",
        }),
      });
      rawState = setAbpProwessSelections(rawState, { mentalProwess: ["int"] });
      const rawCtx = prepareCharacterBuilderContext(rawState, index);
      expect(rawCtx.skillsBudget.total).toBe(20);
      expect(rawCtx.skillsBudget.abpIntBonusRanks).toBeUndefined();
      expect(rawCtx.abp?.intProwessBonusRanksTotal).toBe(0);
      expect(rawCtx.abp?.showIntProwessSkillPicker).toBe(false);

      // 2. headband_tied_skills: +2 Int Prowess grants +10 ranks (1/lvl * 10 = 30 total) + tied skill picker
      let tiedState = setAbpConfig(rawState, {
        mode: "standard",
        preset: "custom",
        tweaks: { intProwessSkillRanks: "headband_tied_skills" },
      });
      tiedState = setAbpIntProwessSkills(tiedState, ["perception"]);
      const tiedCtx = prepareCharacterBuilderContext(tiedState, index);
      expect(tiedCtx.skillsBudget.total).toBe(30);
      expect(tiedCtx.skillsBudget.abpIntBonusRanks).toBe(10);
      expect(tiedCtx.abp?.showIntProwessSkillPicker).toBe(true);
      expect(tiedCtx.abp?.intProwessTiedSkills).toEqual(["perception"]);
      expect(tiedCtx.abp?.intProwessSkillSlotsRemaining).toBe(0);

      // 3. free_permanent_ranks: +2 Int Prowess grants +10 free ranks without tied skill picker
      const freeState = setAbpConfig(rawState, {
        mode: "standard",
        preset: "community_recommended",
      });
      const freeCtx = prepareCharacterBuilderContext(freeState, index);
      expect(freeCtx.skillsBudget.total).toBe(30);
      expect(freeCtx.skillsBudget.abpIntBonusRanks).toBe(10);
      expect(freeCtx.abp?.showIntProwessSkillPicker).toBe(false);
    });

    it("enforces prowessRetrainingPolicy in resetAbpSelectionsIfAllowed", () => {
      let lockedState = createCharacterBuilderState({
        name: "Locked Hero",
        primaryClassTag: "fighter",
        level: 8,
        abpConfig: normalizeAbpConfig({ mode: "standard", preset: "raw_unchained" }),
        index,
      });
      lockedState = setAbpProwessSelections(lockedState, {
        mentalProwess: ["wis"],
        physicalProwess: ["str"],
      });

      // raw_locked: blocked and selections preserved
      const lockedReset = resetAbpSelectionsIfAllowed(lockedState, { reason: "level_up" });
      expect(lockedReset.lastFeedback?.kind).toBe("blocked");
      expect(lockedReset.lastFeedback?.code).toBe("abp-retrain-locked");
      expect(lockedReset.abpSelections?.mentalProwess).toEqual(["wis"]);
      expect(lockedReset.abpSelections?.physicalProwess).toEqual(["str"]);

      // downtime_retrain: blocked on level_up, allowed on downtime
      const downtimeState = setAbpConfig(lockedState, {
        mode: "standard",
        preset: "custom",
        tweaks: { prowessRetrainingPolicy: "downtime_retrain" },
      });
      const blockedOnLvlUp = resetAbpSelectionsIfAllowed(downtimeState, { reason: "level_up" });
      expect(blockedOnLvlUp.lastFeedback?.kind).toBe("blocked");
      expect(blockedOnLvlUp.abpSelections?.mentalProwess).toEqual(["wis"]);

      const allowedOnDowntime = resetAbpSelectionsIfAllowed(downtimeState, { reason: "downtime" });
      expect(allowedOnDowntime.lastFeedback?.kind).toBe("accepted");
      expect(allowedOnDowntime.abpSelections?.mentalProwess).toEqual([]);
      expect(allowedOnDowntime.abpSelections?.physicalProwess).toEqual([]);

      // level_up_respec: allowed on level_up
      const respecState = setAbpConfig(lockedState, {
        mode: "standard",
        preset: "community_recommended",
      });
      const allowedOnLvlUp = resetAbpSelectionsIfAllowed(respecState, { reason: "level_up" });
      expect(allowedOnLvlUp.lastFeedback?.kind).toBe("accepted");
      expect(allowedOnLvlUp.abpSelections?.mentalProwess).toEqual([]);
      expect(allowedOnLvlUp.abpSelections?.physicalProwess).toEqual([]);
    });
  });

  describe("3. Step 5 Legendary Gifts (Effective Level >= 19), WBL Guidance & Pipeline Round-Trip", () => {
    it("shows Legendary Gifts ONLY at effective level >= 19 with exact 3/8/10/12 budgets and per-gift caps", () => {
      const stdConfig = normalizeAbpConfig({ mode: "standard", preset: "raw_unchained" });
      const noMagicConfig = normalizeAbpConfig({ mode: "no_magic_items", preset: "raw_unchained" });

      // Effective level 18 -> hidden
      const l18 = createCharacterBuilderState({
        name: "Veteran",
        primaryClassTag: "fighter",
        level: 18,
        abpConfig: stdConfig,
        index,
      });
      expect(prepareCharacterBuilderContext(l18, index).abp?.showLegendaryGiftsPicker).toBe(false);

      // Standard L19 -> eff 19, budget 3
      const l19Std = selectClass(l18, "fighter", 19, { index });
      const ctx19Std = prepareCharacterBuilderContext(l19Std, index);
      expect(ctx19Std.abp?.showLegendaryGiftsPicker).toBe(true);
      expect(ctx19Std.abp?.legendaryGiftsBudget).toBe(3);

      // Standard L20 -> eff 20, budget 8
      const l20Std = selectClass(l18, "fighter", 20, { index });
      expect(prepareCharacterBuilderContext(l20Std, index).abp?.legendaryGiftsBudget).toBe(8);

      // no_magic_items L17 -> eff 19, budget 3; L19 -> eff 21, budget 10; L20 -> eff 22, budget 12
      const l17NoMagic = createCharacterBuilderState({
        name: "Ascetic",
        primaryClassTag: "fighter",
        level: 17,
        abpConfig: noMagicConfig,
        index,
      });
      expect(prepareCharacterBuilderContext(l17NoMagic, index).abp?.showLegendaryGiftsPicker).toBe(true);
      expect(prepareCharacterBuilderContext(l17NoMagic, index).abp?.legendaryGiftsBudget).toBe(3);

      const l19NoMagic = selectClass(l17NoMagic, "fighter", 19, { index });
      expect(prepareCharacterBuilderContext(l19NoMagic, index).abp?.legendaryGiftsBudget).toBe(10);

      const l20NoMagic = selectClass(l17NoMagic, "fighter", 20, { index });
      expect(prepareCharacterBuilderContext(l20NoMagic, index).abp?.legendaryGiftsBudget).toBe(12);

      // Valid Legendary Gifts within budget: +5 inherent STR + Legendary Body + Body II + Shieldmaster = 8
      const validGifts = setAbpLegendaryGifts(l20Std, [
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_body" },
        { giftId: "legendary_body_2" },
        { giftId: "legendary_shieldmaster" },
      ]);
      expect(validGifts.lastFeedback?.kind).toBe("accepted");
      const validCtx = prepareCharacterBuilderContext(validGifts, index);
      expect(validCtx.abp?.legendaryGiftsSpent).toBe(8);
      expect(validCtx.abp?.legendaryGiftsRemaining).toBe(0);
      expect(validCtx.canFinalize).toBe(true);

      // Exceeding +5 inherent cap (6th Legendary Ability on STR) blocks finalization
      const overCapGifts = setAbpLegendaryGifts(l20NoMagic, [
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
      ]);
      expect(overCapGifts.lastFeedback?.kind).toBe("blocked");
      expect(prepareCharacterBuilderContext(overCapGifts, index).canFinalize).toBe(false);

      // Missing prerequisite (legendary_body_2 without legendary_body) blocks finalization
      const missingPrereq = setAbpLegendaryGifts(l19Std, [{ giftId: "legendary_body_2" }]);
      expect(missingPrereq.lastFeedback?.kind).toBe("blocked");
      expect(prepareCharacterBuilderContext(missingPrereq, index).canFinalize).toBe(false);
    });

    it("computes adjusted WBL guidance (50% / 75% / 0%) and produces non-double-counted pipelineInput", () => {
      const stdCfg = normalizeAbpConfig({ mode: "standard", preset: "raw_unchained" });
      const bigFourCfg = normalizeAbpConfig({ mode: "standard", preset: "big_four_only" });
      const noMagicCfg = normalizeAbpConfig({ mode: "no_magic_items", preset: "raw_unchained" });

      let state = createCharacterBuilderState({
        name: "ABP Champion",
        raceId: "human",
        racialAbilityBonus: "str",
        primaryClassTag: "fighter",
        level: 10,
        baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 },
        abpConfig: stdCfg,
        index,
      });
      state = setAbpProwessSelections(state, {
        mentalProwess: ["wis"],
        physicalProwess: ["str"],
      });

      const ctxStd = prepareCharacterBuilderContext(state, index);
      expect(ctxStd.abp?.wblGp).toBe(computeAbpWblGp(10, stdCfg));
      expect(ctxStd.abp?.wblGp).toBe(31_000);
      expect(ctxStd.abp?.wblPct).toBe(50);

      const ctxBigFour = prepareCharacterBuilderContext(setAbpConfig(state, bigFourCfg), index);
      expect(ctxBigFour.abp?.wblGp).toBe(46_500);
      expect(ctxBigFour.abp?.wblPct).toBe(75);

      const ctxNoMagic = prepareCharacterBuilderContext(setAbpConfig(state, noMagicCfg), index);
      expect(ctxNoMagic.abp?.wblGp).toBe(0);
      expect(ctxNoMagic.abp?.wblPct).toBe(0);

      // Finalized spec + live pipeline round-trip: STR = 16 base + 2 Human + 2 ABP Physical Prowess = 20 (NOT 22!)
      const finalized = finalizeBuilderToActorSpec(state, index);
      expect(finalized.legal).toBe(true);
      expect(finalized.abpConfig).toEqual(stdCfg);
      expect(finalized.abpSelections?.physicalProwess).toEqual(["str"]);
      expect(finalized.abpSelections?.mentalProwess).toEqual(["wis"]);
      expect(finalized.abilities.str).toBe(20);
      expect(finalized.abilities.wis).toBe(14);
      expect(finalized.pipelineInput.baseAbilities?.str).toBe(18); // pre-ABP (16 + 2 Human)
      expect(finalized.pipelineInput.abp?.config.mode).toBe("standard");

      const prepared = createActorPreparationPipeline().prepare(finalized.pipelineInput);
      expect(prepared.stage2.abilityTotals.str).toBe(20);
      expect(prepared.stage2.abilityTotals.wis).toBe(14);
      expect(prepared.stage4.abpSummary?.enabled).toBe(true);
      expect(prepared.stage4.abpSummary?.profile.resistance).toBe(3);

      // Pure action handler adapters dispatch cleanly
      const onAdjust = vi.fn();
      const onGift = vi.fn();
      const onReset = vi.fn();
      const handlers = createCharacterBuilderActionHandlers({
        onAdjustAbpProwess: onAdjust,
        onToggleAbpLegendaryGift: onGift,
        onResetAbpSelections: onReset,
      });
      handlers.adjustAbpProwess!(null, { dataset: { pool: "physical", ability: "str", delta: "2" } });
      handlers.toggleAbpLegendaryGift!(null, { dataset: { giftId: "legendary_ability", targetAbility: "str" } });
      handlers.resetAbpSelections!(null, {});
      expect(onAdjust).toHaveBeenCalledWith("physical", "str", 2);
      expect(onGift).toHaveBeenCalledWith("legendary_ability", "str");
      expect(onReset).toHaveBeenCalledTimes(1);
    });
  });

  describe("4. Atomic Commit & Rollback of flags['pf1-next'].abp", () => {
    it("persists flags['pf1-next'].abp atomically (never flags.pf1.*) and removes it on fresh rollback", async () => {
      const { actor, actorUpdatePatches } = makeMockLiveActor({ id: "abp-fresh-1" });
      const abpConfig = normalizeAbpConfig({ mode: "standard", preset: "community_recommended" });

      let state = createCharacterBuilderState({
        name: "Amiri",
        raceId: "human",
        racialAbilityBonus: "str",
        primaryClassTag: "fighter",
        level: 10,
        baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 },
        abpConfig,
        index,
      });
      state = setAbpProwessSelections(state, {
        mentalProwess: ["wis"],
        physicalProwess: ["str"],
      });

      const outcome = await applyBuilderCommitToLiveActor(actor, state, { index });
      expect(outcome.applied).toBe(true);
      expect(outcome.summary.abpPersisted).toBe(true);

      // Raw base abilities committed without double-counting ABP Prowess (+2 STR)
      expect(actor.system.abilities.str.value).toBe(16);
      expect(actor.system.abilities.wis.value).toBe(10);

      // Persisted strictly under flags["pf1-next"].abp (never flags.pf1.*)
      const savedAbp = actor.getFlag("pf1-next", "abp") as Record<string, unknown>;
      expect(savedAbp).toBeDefined();
      expect(savedAbp.mentalProwess).toEqual(["wis"]);
      expect(savedAbp.physicalProwess).toEqual(["str"]);
      for (const patch of actorUpdatePatches) {
        expect(Object.keys(patch).some((k) => k.startsWith("flags.pf1."))).toBe(false);
      }

      // Explicit rollback cleanly deletes flags["pf1-next"].abp since actor had none before commit
      const undo = await rollbackLastBuilderCommit(actor);
      expect(undo.restored).toBe(true);
      expect(actor.getFlag("pf1-next", "abp")).toBeUndefined();
    });

    it("snapshots and restores previous flags['pf1-next'].abp on rollback and mid-commit failure", async () => {
      const priorAbp = {
        mentalProwess: ["cha"],
        physicalProwess: ["dex"],
        intProwessSkills: ["diplomacy"],
        legendaryGifts: [],
      };
      const { actor } = makeMockLiveActor({
        id: "abp-existing-1",
        flags: { "pf1-next": { abp: priorAbp } },
      });

      const abpConfig = normalizeAbpConfig({ mode: "standard", preset: "raw_unchained" });
      let state = createCharacterBuilderState({
        name: "Seelah",
        raceId: "human",
        racialAbilityBonus: "str",
        primaryClassTag: "fighter",
        level: 10,
        baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
        abpConfig,
        index,
      });
      state = setAbpProwessSelections(state, {
        mentalProwess: ["wis"],
        physicalProwess: ["str"],
      });

      const commit = await applyBuilderCommitToLiveActor(actor, state, { index });
      expect(commit.applied).toBe(true);
      expect((actor.getFlag("pf1-next", "abp") as Record<string, unknown>).mentalProwess).toEqual(["wis"]);
      expect((actor.getFlag("pf1-next", "abp") as Record<string, unknown>).physicalProwess).toEqual(["str"]);

      const rollback = await rollbackLastBuilderCommit(actor);
      expect(rollback.restored).toBe(true);
      expect(actor.getFlag("pf1-next", "abp")).toEqual(priorAbp);

      // Mid-commit actor.update failure leaves prior flags["pf1-next"].abp untouched
      const { actor: failingActor } = makeMockLiveActor({
        id: "abp-fail-1",
        flags: { "pf1-next": { abp: priorAbp } },
        failOnActorUpdate: true,
      });
      const failedOutcome = await applyBuilderCommitToLiveActor(failingActor, state, { index });
      expect(failedOutcome.applied).toBe(false);
      expect(failingActor.getFlag("pf1-next", "abp")).toEqual(priorAbp);
    });
  });

  describe("5. Bench-Pressing Advisor & Build Inspector ABP Adaptation & Big Six Audit", () => {
    it("replaces Big Six recommendations with ABP-legal fixes across Bench-Pressing Advisor and Build Inspector", () => {
      const abpConfig = normalizeAbpConfig({ mode: "standard", preset: "raw_unchained" });
      const bigFourConfig = normalizeAbpConfig({ mode: "standard", preset: "big_four_only" });

      const evalAbp = evaluateCharacterBenchpressing({
        name: "Glass Fortress",
        level: 12,
        role: "frontliner",
        stats: { ac: 40, fort: 16, ref: 10, will: 4, hp: 120, attack_bonus: 22, edv: 60 },
        abpEnabled: true,
        abpConfig,
      });
      expect(evalAbp.defenseImbalanceWarnings.length).toBeGreaterThan(0);
      for (const warn of evalAbp.defenseImbalanceWarnings) {
        expect(warn.recommendation).not.toMatch(BIG_SIX_FORBIDDEN_REGEX);
        expect(warn.suggestedFixes?.join(" ")).not.toMatch(BIG_SIX_FORBIDDEN_REGEX);
      }

      // Check all defense fix lists under standard ABP never mention Big Six items
      for (const metric of ["will", "fort", "ref", "ac", "touch_ac", "hp"] as const) {
        const fixes = getBenchpressingSuggestedFixes(metric, { abpEnabled: true, abpConfig });
        expect(fixes.join(" ")).not.toMatch(BIG_SIX_FORBIDDEN_REGEX);
      }
      // Under big_four_only (no_weapon_armor_abp), magic armor/weapon upgrades remain legal, while Big Four are still forbidden
      const bigFourAcFixes = getBenchpressingSuggestedFixes("ac", { abpEnabled: true, abpConfig: bigFourConfig });
      expect(bigFourAcFixes.some((f) => /armor/i.test(f))).toBe(true);
      expect(bigFourAcFixes.join(" ")).not.toMatch(BIG_SIX_FORBIDDEN_REGEX);

      // evaluateBuilderUpgrade refuses Big Six item candidates under ABP while still promoting Iron Will
      const cloakAdvice = evaluateBuilderUpgrade(evalAbp, {
        id: "item-cloak-res-4",
        name: "Cloak of Resistance +4",
        improvesMetrics: ["fort", "ref", "will"],
      });
      expect(cloakAdvice.badge).not.toBe("RECOMMENDED (Closes Defense Hole)");
      expect(cloakAdvice.reason).toMatch(/Automatic Bonus Progression/i);

      const ironWillAdvice = evaluateBuilderUpgrade(evalAbp, {
        id: "feat:iron_will",
        name: "Iron Will",
        improvesMetrics: ["will"],
      });
      expect(ironWillAdvice.badge).toBe("RECOMMENDED (Closes Defense Hole)");

      // Build Inspector surfaces ABP-legal Defense Imbalance notices with zero Big Six item advice
      const inspCtx = prepareBuildInspectorContext({
        name: "Glass Fortress",
        level: 12,
        role: "melee-martial",
        stats: { ac: 40, fort: 16, ref: 10, will: 4, hp: 120, attack_bonus: 22, edv: 60 },
        abpEnabled: true,
        abpConfig,
        upgradeCandidates: [
          { id: "cloak-4", name: "Cloak of Resistance +4", improvesMetrics: ["will"] },
          { id: "iron-will", name: "Iron Will", improvesMetrics: ["will"] },
        ],
      });
      expect(inspCtx.abpEnabled).toBe(true);
      expect(inspCtx.hasDefenseImbalance).toBe(true);
      for (const notice of inspCtx.defenseImbalanceNotices) {
        expect(notice.suggestedFixes.join(" ")).not.toMatch(BIG_SIX_FORBIDDEN_REGEX);
        expect(notice.fixSummary).not.toMatch(BIG_SIX_FORBIDDEN_REGEX);
      }
      expect(inspCtx.upgradeAdvice[0]?.badge).not.toBe("RECOMMENDED (Closes Defense Hole)");
      expect(inspCtx.upgradeAdvice[1]?.badge).toBe("RECOMMENDED (Closes Defense Hole)");
    });

    it("flags equipped Big Six items in Stacking & Errata Audit under ABP and collapses cleanly when zero issues exist", () => {
      const abpStackingConfig: AbpRulesConfig = normalizeAbpConfig({
        mode: "standard",
        preset: "raw_unchained",
        tweaks: { bigSixItemPolicy: "stacking_only" },
      });
      const abpSuppressConfig: AbpRulesConfig = normalizeAbpConfig({
        mode: "standard",
        preset: "custom",
        tweaks: { bigSixItemPolicy: "suppress_big_six_bonuses" },
      });
      const bigFourConfig: AbpRulesConfig = normalizeAbpConfig({
        mode: "standard",
        preset: "big_four_only",
      });

      const itemsWithBigSix: ActorItemInput[] = [
        {
          id: "item-cloak-2",
          name: "Cloak of Resistance +2",
          tag: "item:cloak_of_resistance_2",
          type: "equipment",
          enabled: true,
          rules: [
            {
              key: "FlatModifier",
              selector: "all-saves",
              value: 2,
              bonusType: "resistance",
              sourceTag: "item:cloak_of_resistance_2",
              label: "Cloak of Resistance +2",
            },
          ],
        },
        {
          id: "item-ring-1",
          name: "Ring of Protection +1",
          tag: "item:ring_of_protection_1",
          type: "equipment",
          enabled: true,
          rules: [
            {
              key: "FlatModifier",
              selector: "ac",
              value: 1,
              bonusType: "deflection",
              sourceTag: "item:ring_of_protection_1",
              label: "Ring of Protection +1",
            },
          ],
        },
      ];

      const pipeline = createActorPreparationPipeline();

      // 1. stacking_only mode: Cloak +2 & Ring +1 shadowed by L10 ABP (+3 Res, +2 Def) -> flagged cleanly (no duplicate rows)
      const preparedStacking = pipeline.prepare({
        actorId: "abp-audit-1",
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: emptyRollContext(),
        items: itemsWithBigSix,
        equippedArmors: [
          { id: "armor-fp-2", name: "+2 Full Plate", kind: "armor", baseAC: 9, enhAC: 2, equipped: true },
        ],
        baseAbilities: { str: 18, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
        level: 10,
        bab: 10,
        baseSaves: { fort: 7, ref: 3, will: 3 },
        classes: { fighter: 10 },
        abp: { config: abpStackingConfig, actorKind: "pc" },
      });

      const ctxStacking = prepareBuildInspectorContext({
        name: "ABP Audit Hero",
        preparedActor: preparedStacking,
        uiState: createBuildInspectorState("melee-martial"),
      });
      expect(ctxStacking.abpEnabled).toBe(true);
      expect(ctxStacking.hasStackingIssues).toBe(true);
      expect(ctxStacking.stackingAuditExpanded).toBe(true);
      expect(ctxStacking.abpBigSixIssues.map((i) => i.shadowedLabel)).toEqual(
        expect.arrayContaining(["Cloak of Resistance +2", "Ring of Protection +1", "+2 Full Plate"]),
      );
      expect(ctxStacking.abpBigSixIssues.every((i) => i.category === "abp-big-six")).toBe(true);
      // Cloak & Ring should not produce duplicate raw shadowed-bonus rows alongside their abp-big-six rows
      const cloakRows = ctxStacking.stackingIssues.filter((i) => i.shadowedLabel === "Cloak of Resistance +2");
      expect(cloakRows).toHaveLength(1);

      // 2. suppress_big_six_bonuses mode: suppressed Big Six items flagged as "ABP Suppressed Big Six"
      const preparedSuppressed = pipeline.prepare({
        actorId: "abp-audit-2",
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: emptyRollContext(),
        items: itemsWithBigSix,
        baseAbilities: { str: 18, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
        level: 10,
        bab: 10,
        baseSaves: { fort: 7, ref: 3, will: 3 },
        classes: { fighter: 10 },
        abp: { config: abpSuppressConfig, actorKind: "pc" },
      });
      const ctxSuppressed = prepareBuildInspectorContext({
        name: "ABP Suppressed Hero",
        preparedActor: preparedSuppressed,
      });
      expect(ctxSuppressed.abpBigSixIssues.some((i) => i.tag === "ABP Suppressed Big Six")).toBe(true);

      // 3. big_four_only (`no_weapon_armor_abp`): magic armor is NOT flagged, while Cloak still is
      const ctxBigFour = prepareBuildInspectorContext({
        name: "Big Four Hero",
        level: 10,
        abpConfig: bigFourConfig,
        equippedItems: [
          { id: "wpn-1", name: "+2 Longsword", kind: "weapon", enh: 2 },
          { id: "arm-1", name: "+2 Full Plate", kind: "armor", enhAC: 2 },
          { id: "clk-1", name: "Cloak of Resistance +2", type: "equipment" },
        ],
      });
      expect(ctxBigFour.abpBigSixIssues.map((i) => i.shadowedLabel)).toEqual(["Cloak of Resistance +2"]);

      // 4. Clean ABP actor with zero Big Six items and zero stacking conflicts collapses cleanly
      const preparedClean = pipeline.prepare({
        actorId: "abp-clean-1",
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: emptyRollContext(),
        items: [],
        baseAbilities: { str: 18, dex: 14, con: 14, int: 10, wis: 12, cha: 10 },
        level: 10,
        bab: 10,
        baseSaves: { fort: 7, ref: 3, will: 3 },
        classes: { fighter: 10 },
        abp: { config: abpStackingConfig, actorKind: "pc" },
      });
      const ctxClean = prepareBuildInspectorContext({
        name: "Clean ABP Hero",
        preparedActor: preparedClean,
      });
      expect(ctxClean.abpEnabled).toBe(true);
      expect(ctxClean.abpBigSixIssues).toHaveLength(0);
      expect(ctxClean.stackingIssues).toHaveLength(0);
      expect(ctxClean.hasStackingIssues).toBe(false);
      expect(ctxClean.stackingAuditExpanded).toBe(false);
      expect(ctxClean.optInOnly).toBe(true);
      expect(ctxClean.original_book_verified).toBe(false);
    });
  });
});
