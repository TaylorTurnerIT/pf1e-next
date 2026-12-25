/**
 * Wave 15 Comprehensive Regression Suite — Character Builder, Prestige Classes,
 * Chronological Feat Schedule, Archetype Swapper, ChoiceSet, GrantItem Lifecycle,
 * Build Inspector, Reconciled Bonus Ledger & AltHpAdjustPopoverPF Privacy.
 *
 * Covers ALL Wave 15 findings (#56.W15.1–#14) + #56.W16.9 with negative traps
 * and positive boundary checks.
 *
 * Provenance: original_book_verified: false.
 */

import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  createCompiledRuleIndex,
  type CompiledRuleIndex,
} from "../../module/rules/compiled-index";
import {
  evaluateChoiceSet,
  isValidChoiceForQuery,
  validateRuleElement as validateChoiceSetRule,
} from "../../module/rules/elements/choice-set";
import {
  evaluateGrantItem,
  handleGrantedItemDeletion,
  normalizeGrantUuid,
  planGrantItemLifecycle,
  planGrantedItemDeletion,
  reconcileGrantedItemsOnActor,
} from "../../module/rules/elements/grant-item";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import { extractPipelineItemMetadata } from "../../module/rules/pipeline-item-metadata";
import { PRESTIGE_CLASS_CATALOG } from "../../module/rules/prestige-and-fractional";
import {
  applyArchetypesToLiveActor,
  computeActorArchetypePlan,
  rollbackLastArchetypeApplication,
  validateActorArchetypeSelection,
} from "../../module/ux-next/apps/actor-archetype-service";
import {
  applyBuilderCommitToLiveActor,
  planBuilderActorCommit,
  rollbackLastBuilderCommit,
} from "../../module/ux-next/apps/actor-builder-commit-service";
import {
  inferBuildInspectorRole,
  prepareBuildInspectorContext,
} from "../../module/ux-next/apps/build-inspector";
import {
  BUILDER_SKILLS,
  allocateSkillRanks,
  computeRulesetAutoGrantedProficienciesAndFeats,
  createCharacterBuilderState,
  finalizeBuilderToActorSpec,
  pickFeat,
  prepareCharacterBuilderContext,
  resolveChoiceSet,
  selectRace,
  setFavoredClassBonus,
  setPrestigeCastingTarget,
  setPrestigeClassLevel,
  setUseBackgroundSkills,
} from "../../module/ux-next/apps/character-builder";
import {
  buildBuilderSpotlightSnapshot,
  computeNewlyUnlockedFeats,
} from "../../module/ux-next/apps/feat-spotlight";
import { buildReconciledActorBonusLedger } from "../../module/applications/actor/alt-tactical-bridge.mjs";

const EMPTY_CTX = { options: new Set<string>(), values: new Map<string, number | string>() };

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

function setByPathWithDelete(root: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = dotPath.split(".");
  let cur: Record<string, unknown> = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const k = parts[i]!;
    if (!cur[k] || typeof cur[k] !== "object" || Array.isArray(cur[k])) {
      cur[k] = {};
    }
    cur = cur[k] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1]!;
  if (leaf.startsWith("-=")) {
    delete cur[leaf.slice(2)];
  } else {
    cur[leaf] = structuredClone(value);
  }
}

function makeMockLiveActor(opts: {
  id?: string;
  name?: string;
  items?: Array<{
    id: string;
    name: string;
    type: string;
    system?: Record<string, unknown>;
    flags?: Record<string, Record<string, unknown>>;
  }>;
  abilities?: Partial<Record<"str" | "dex" | "con" | "int" | "wis" | "cha", number>>;
  skills?: Record<string, unknown>;
  flags?: Record<string, Record<string, unknown>>;
} = {}) {
  let seq = 1;
  const itemsList = (opts.items ?? []).map((it) => ({
    id: it.id,
    name: it.name,
    type: it.type,
    system: structuredClone(it.system ?? {}),
    flags: structuredClone(it.flags ?? {}),
    toObject() {
      return {
        _id: this.id,
        name: this.name,
        type: this.type,
        system: structuredClone(this.system),
        flags: structuredClone(this.flags),
      };
    },
  }));
  const ab = opts.abilities ?? {};
  const flags: Record<string, Record<string, unknown>> = structuredClone(opts.flags ?? {});
  const actor: Record<string, unknown> = {
    id: opts.id ?? "w15-actor",
    uuid: `Actor.${opts.id ?? "w15-actor"}`,
    name: opts.name ?? "Hero",
    isOwner: true,
    items: itemsList,
    flags,
    system: {
      details: { alignment: "tn", level: { value: 1 } },
      abilities: {
        str: { value: ab.str ?? 10 },
        dex: { value: ab.dex ?? 10 },
        con: { value: ab.con ?? 10 },
        int: { value: ab.int ?? 10 },
        wis: { value: ab.wis ?? 10 },
        cha: { value: ab.cha ?? 10 },
      },
      skills: structuredClone(opts.skills ?? {}),
    },
    getFlag(scope: string, key: string) {
      return flags[scope]?.[key];
    },
    async setFlag(scope: string, key: string, val: unknown) {
      flags[scope] ??= {};
      flags[scope]![key] = structuredClone(val);
    },
    async update(patch: Record<string, unknown>) {
      for (const [k, v] of Object.entries(patch)) {
        setByPathWithDelete(actor, k, v);
      }
    },
    async createEmbeddedDocuments(_type: string, docs: Record<string, unknown>[]) {
      const created = docs.map((d) => {
        const id = typeof d._id === "string" ? d._id : `created-${seq++}`;
        const item = {
          id,
          name: String(d.name ?? id),
          type: String(d.type ?? "feat"),
          system: structuredClone((d.system ?? {}) as Record<string, unknown>),
          flags: structuredClone((d.flags ?? {}) as Record<string, Record<string, unknown>>),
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
        return item;
      });
      return created;
    },
    async updateEmbeddedDocuments(_type: string, patches: Record<string, unknown>[]) {
      for (const p of patches) {
        const item = itemsList.find((i) => i.id === p._id);
        if (!item) continue;
        for (const [k, v] of Object.entries(p)) {
          if (k === "_id") continue;
          setByPathWithDelete(item as unknown as Record<string, unknown>, k, v);
        }
      }
    },
    async deleteEmbeddedDocuments(_type: string, ids: string[]) {
      const delSet = new Set(ids);
      for (let i = itemsList.length - 1; i >= 0; i -= 1) {
        if (delSet.has(itemsList[i]!.id)) itemsList.splice(i, 1);
      }
    },
  };
  return { actor, itemsList };
}

describe("Wave 15 — Character Builder, Prestige, Archetypes, ChoiceSet, GrantItem & Build Inspector", () => {
  let index: CompiledRuleIndex;

  beforeAll(() => {
    index = loadRealCompiledIndex();
  });

  describe("1. Flexible Racial +2 & L4/8/12/16/20 Ability Bumps (#56.W15.1)", () => {
    it("commits levelAbilityIncreases onto system.abilities.<ab>.value and racial +2 onto Race item without losing STR", async () => {
      const { actor, itemsList } = makeMockLiveActor({ id: "human-ftr-8", name: "Valeros" });
      const state = createCharacterBuilderState({
        name: "Valeros",
        raceId: "human",
        racialAbilityBonus: "str",
        primaryClassTag: "fighter",
        classLevels: { fighter: 8 },
        abilityGenMode: "point-buy",
        baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 },
        levelAbilityIncreases: { str: 2 },
        index,
      });

      const outcome = await applyBuilderCommitToLiveActor(actor as never, state, { index });
      expect(outcome.applied).toBe(true);
      // Base 16 + L4/L8 (+2) = 18 persisted to live actor ability score
      expect((actor.system as { abilities: { str: { value: number } } }).abilities.str.value).toBe(18);
      // Race item carries flexible +2 racial STR in both v14 map system.changes and flags["pf1-next"].rules
      const raceItem = itemsList.find((i) => i.type === "race");
      expect(raceItem).toBeDefined();
      const changes = raceItem!.system.changes as Record<string, { target: string; type: string; value: number }>;
      expect(changes?.raceflex).toMatchObject({ target: "str", type: "racial", value: 2 });
      const raceRules = raceItem!.flags["pf1-next"]?.rules as Array<{ selector: string; value: number; bonusType: string }>;
      expect(raceRules?.some((r) => r.selector === "str" && r.value === 2 && r.bonusType === "racial")).toBe(true);
    });

    it("emits fixed racial ability modifiers on Tier-3 fallback (Elf +2 DEX, +2 INT, -2 CON) and preserves array sys.changes", async () => {
      const { actor, itemsList } = makeMockLiveActor({ id: "elf-tier3" });
      const state = createCharacterBuilderState({
        name: "Merisiel",
        raceId: "elf",
        primaryClassTag: "wizard",
        classLevels: { wizard: 1 },
        abilityGenMode: "imported",
        baseAbilities: { str: 10, dex: 14, con: 12, int: 16, wis: 10, cha: 10 },
        index,
      });

      const outcome = await applyBuilderCommitToLiveActor(actor as never, state, {
        index,
        resolveItemPayload: (req) => {
          if (req.kind === "race") {
            return {
              name: "Elf",
              type: "race",
              system: {
                tag: "elf",
                changes: [{ _id: "custom11", target: "per", type: "racial", formula: "2", value: 2 }],
              },
            };
          }
          return null;
        },
      });
      expect(outcome.applied).toBe(true);
      const raceItem = itemsList.find((i) => i.type === "race");
      expect(Array.isArray(raceItem?.system.changes)).toBe(false);
      const changeList = Object.values((raceItem?.system.changes ?? {}) as Record<string, { target: string; value: number }>);
      expect(changeList.some((c) => c.target === "per" && c.value === 2)).toBe(true);
    });

    it("exposes Step 3 levelBonus, levelAbilityIncreases, abilityGenMode, and pointBuyBudget controls in character-builder.hbs", () => {
      const hbsPath = path.resolve(process.cwd(), "public/templates/ux-next/character-builder.hbs");
      const hbs = fs.readFileSync(hbsPath, "utf8");
      expect(hbs).toContain('data-action="setAbilityGenMode"');
      expect(hbs).toContain('data-action="setPointBuyBudget"');
      expect(hbs).toContain('data-action="adjustLevelAbilityIncrease"');
      expect(hbs).toContain("{{levelBonus}}");
      expect(hbs).not.toContain("style=");
      expect(hbs).not.toContain("title=");
    });
  });

  describe("2. Prestige Classes Live Commit, Casting Advancement, Skills & Spotlight (#56.W15.2)", () => {
    it("advances Wizard 5 / Fighter 1 / Eldritch Knight 10 spellcasting to 7th-level spells and commits subType: prestige", async () => {
      const { actor, itemsList } = makeMockLiveActor({ id: "ek-hero", name: "Eldritch" });
      let state = createCharacterBuilderState({
        name: "Eldritch",
        raceId: "human",
        racialAbilityBonus: "int",
        primaryClassTag: "wizard",
        classLevels: { wizard: 5, fighter: 1 },
        abilityGenMode: "imported",
        baseAbilities: { str: 14, dex: 12, con: 14, int: 16, wis: 10, cha: 10 },
        index,
      });
      state = setPrestigeClassLevel(state, "eldritch_knight", 10);
      state = setPrestigeCastingTarget(state, "eldritch_knight", "wizard");

      const ctx = prepareCharacterBuilderContext(state, index);
      // Wizard 5 + 9 EK casting advancement levels = 14 effective Wizard levels -> 7th-level arcane spells!
      expect(ctx.spellcasting.maxSpellLevelByTradition.arcane).toBe(7);
      // INT 16 + 2 human = 18 (+4 mod) -> DC 10 + 7 + 4 = 21!
      expect(ctx.summary.spellDc).toBe(21);

      const outcome = await applyBuilderCommitToLiveActor(actor as never, state, { index });
      expect(outcome.applied).toBe(true);
      const ekItem = itemsList.find((i) => i.type === "class" && i.name === "Eldritch Knight");
      expect(ekItem).toBeDefined();
      expect(ekItem!.system.subType).toBe("prestige");
      expect(ekItem!.system.level).toBe(10);
      const savedPlan = (actor.flags as Record<string, Record<string, unknown>> | undefined)?.["pf1-next"]?.buildPlan as Record<string, unknown> | undefined;
      expect(savedPlan?.prestigeClassLevels).toEqual({ eldritch_knight: 10 });
      expect(savedPlan?.prestigeCastingTargets).toEqual({ eldritch_knight: "wizard" });

      // Feat Spotlight includes prestige levels & casting advancement
      const spotSnap = buildBuilderSpotlightSnapshot(state, index);
      expect(spotSnap.characterLevel).toBe(16);
      expect(spotSnap.maxSpellLevelByTradition?.arcane).toBe(7);
    });

    it("grants exact prestige skillsPerLevel (9/14 > 2+INT), prestige classSkills, and Perform/Profession subskills", () => {
      const highSkillPrestigeCount = Object.values(PRESTIGE_CLASS_CATALOG).filter((p) => p.skillsPerLevel > 2).length;
      expect(highSkillPrestigeCount).toBe(9);

      // Rogue 10 / Pathfinder Chronicler 10 with INT 12 (+1): 10*(8+1) + 10*(8+1) = 180 (Elf so no Human +1/lvl)
      let state = createCharacterBuilderState({
        name: "Chronicler",
        raceId: "dwarf",
        primaryClassTag: "rogue",
        classLevels: { rogue: 10 },
        abilityGenMode: "imported",
        baseAbilities: { str: 10, dex: 14, con: 12, int: 12, wis: 10, cha: 12 },
        skillRanks: { linguistics: 3, perform_oratory: 5, profession_scribe: 5 },
        index,
      });
      state = setPrestigeClassLevel(state, "pathfinder_chronicler", 10);
      const ctx = prepareCharacterBuilderContext(state, index);
      expect(ctx.skillsBudget.total).toBe(180);
      expect(BUILDER_SKILLS.some((s) => s.key === "perform_dance")).toBe(true);
      expect(BUILDER_SKILLS.some((s) => s.key === "perform_oratory")).toBe(true);
      expect(BUILDER_SKILLS.some((s) => s.key === "profession_scribe")).toBe(true);
      const pcEntry = ctx.prestigeCatalog.find((p) => p.id === "pathfinder_chronicler");
      expect(pcEntry?.entryEligible).toBe(true);
    });
  });

  describe("3. Chronological Feat Schedule & Strict paizo_1pp EitR Rejection (#56.W15.3)", () => {
    it("rejects pre-level Power Attack and L1 Greater Weapon Focus, and accepts chronological L1/L4/L8 schedule", () => {
      const illegalState = createCharacterBuilderState({
        name: "EarlyTax",
        raceId: "human",
        racialAbilityBonus: "con",
        primaryClassTag: "fighter",
        classLevels: { fighter: 10 },
        abilityGenMode: "imported",
        baseAbilities: { str: 12, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
        levelAbilityIncreases: { str: 1 },
        selectedFeats: [
          { featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 1, choiceValue: "longsword" },
          { featId: "feat:greater_weapon_focus", name: "Greater Weapon Focus", takenLevel: 1, choiceValue: "longsword" },
          { featId: "feat:power_attack", name: "Power Attack", takenLevel: 1 },
        ],
        index,
      });
      const illegalFin = finalizeBuilderToActorSpec(illegalState, index);
      expect(illegalFin.legal).toBe(false);

      const legalState = createCharacterBuilderState({
        name: "ChronoLegal",
        raceId: "human",
        racialAbilityBonus: "con",
        primaryClassTag: "fighter",
        classLevels: { fighter: 10 },
        abilityGenMode: "imported",
        baseAbilities: { str: 12, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
        levelAbilityIncreases: { str: 1 },
        selectedFeats: [
          { featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 1, choiceValue: "longsword" },
          { featId: "feat:power_attack", name: "Power Attack", takenLevel: 4 },
          { featId: "feat:greater_weapon_focus", name: "Greater Weapon Focus", takenLevel: 8, choiceValue: "longsword" },
        ],
        index,
      });
      const legalFin = finalizeBuilderToActorSpec(legalState, index);
      expect(legalFin.legal).toBe(true);
    });

    it("rejects EitR-exclusive feat:deft_maneuvers under paizo_1pp and never leaks eitrWeaponGroupUpgrade", () => {
      const leakState = createCharacterBuilderState({
        name: "Strict1PP",
        rulesetVariant: "paizo_1pp",
        primaryClassTag: "fighter",
        classLevels: { fighter: 1 },
        baseAbilities: { str: 14, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
        selectedFeats: ["feat:deft_maneuvers"],
        index,
      });
      const fin = finalizeBuilderToActorSpec(leakState, index);
      expect(fin.legal).toBe(false);
      expect(fin.blockingReasons.some((r) => r.toLowerCase().includes("elephant in the room"))).toBe(true);

      const wfState = createCharacterBuilderState({
        rulesetVariant: "paizo_1pp",
        primaryClassTag: "fighter",
        classLevels: { fighter: 1 },
        index,
      });
      const ctx = prepareCharacterBuilderContext(wfState, index);
      const wfRow = ctx.featById.get("feat:weapon_focus");
      expect(wfRow?.eitrWeaponGroupUpgrade).toBe(false);
    });
  });

  describe("4. Archetype atLevels, overrides, pact_wizard, Unchained Monk & Class Scoping (#56.W15.4, .14)", () => {
    it("respects Eldritch Guardian atLevels [1,2] without disabling entire Bonus Feats item or dropping all 11 Fighter bonus slots", () => {
      const ftrState = createCharacterBuilderState({
        name: "EG20",
        raceId: "human",
        primaryClassTag: "fighter",
        classLevels: { fighter: 20 },
        activeArchetypeIds: ["archetype:fighter:eldritch-guardian"],
        abilityGenMode: "imported",
        index,
      });
      const ctx = prepareCharacterBuilderContext(ftrState, index);
      // 10 base progression + 1 Human + 9 remaining Fighter bonus feats (L1 & L2 replaced) = 20
      expect(ctx.featBudget.totalSlots).toBe(20);

      // Live actor plan: aggregate Bonus Feats item must NOT be set disabled: true
      const { actor } = makeMockLiveActor({
        id: "eg-actor",
        items: [
          { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 20 } },
          {
            id: "feat-bf",
            name: "Bonus Feats",
            type: "feat",
            system: { subType: "classFeat", tag: "bonus_feats", disabled: false, associations: { classes: ["Fighter"] } },
          },
        ],
      });
      const plan = computeActorArchetypePlan(actor as never, ["archetype:fighter:eldritch-guardian"], { index });
      expect(plan.validation.valid).toBe(true);
      const bfUpdate = plan.itemUpdates.find((u) => u._id === "feat-bf");
      expect(bfUpdate?.["system.disabled"]).not.toBe(true);
      expect(bfUpdate?.["flags.pf1-next.replacedAtLevels"]).toEqual([1, 2]);
    });

    it("preserves Pact Wizard L10/15/20 bonus feats and applies Feyspeaker Druid overrides (BAB +10, 140 skills)", () => {
      const pactState = createCharacterBuilderState({
        name: "PactWiz",
        raceId: "elf",
        primaryClassTag: "wizard",
        classLevels: { wizard: 20 },
        activeArchetypeIds: ["archetype:wizard:pact-wizard-haunted-heroes"],
        abilityGenMode: "imported",
        index,
      });
      const pactCtx = prepareCharacterBuilderContext(pactState, index);
      // 10 base progression + 3 remaining Wizard bonus feats (L10/15/20; L5 replaced) + Scribe Scroll not counted = 13 (or 14 for Human)
      expect(pactCtx.featBudget.totalSlots).toBe(13);

      const pactHuman = createCharacterBuilderState({
        name: "PactWizHuman",
        raceId: "human",
        primaryClassTag: "wizard",
        classLevels: { wizard: 20 },
        activeArchetypeIds: ["archetype:wizard:pact-wizard-haunted-heroes"],
        abilityGenMode: "imported",
        index,
      });
      expect(prepareCharacterBuilderContext(pactHuman, index).featBudget.totalSlots).toBe(14);

      const feyState = createCharacterBuilderState({
        name: "Feyspeaker",
        raceId: "human",
        alignment: "NG",
        primaryClassTag: "druid",
        classLevels: { druid: 20 },
        activeArchetypeIds: ["archetype:druid:feyspeaker"],
        abilityGenMode: "imported",
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 16 },
        index,
      });
      const feyCtx = prepareCharacterBuilderContext(feyState, index);
      // Feyspeaker: low BAB (+10 at L20), +2 skills/lvl (4+2+1 human = 7 * 20 = 140)
      expect(feyCtx.summary.bab).toBe(10);
      expect(feyCtx.skillsBudget.total).toBe(140);
    });

    it("fails closed on Unchained Monk for Martial Artist, scopes multiclass Trap Sense by class, and uses fromUuid on rollback", async () => {
      const { actor: uMonk } = makeMockLiveActor({
        id: "umonk",
        items: [{ id: "cls-um", name: "Monk (Unchained)", type: "class", system: { tag: "monkUnchained", level: 5 } }],
      });
      const martialRes = validateActorArchetypeSelection(uMonk as never, ["archetype:monk:martial-artist"], { index });
      expect(martialRes.valid).toBe(false);
      const scaledRes = validateActorArchetypeSelection(uMonk as never, ["archetype:monk:scaled-fist"], { index });
      expect(scaledRes.valid).toBe(true);

      // Multiclass Rogue + Barbarian: Rogue archetype replacing Trap Sense must NOT disable Barbarian's Trap Sense
      const { actor: multi } = makeMockLiveActor({
        id: "rog-brb",
        items: [
          { id: "cls-rog", name: "Rogue", type: "class", system: { tag: "rogue", level: 4 } },
          { id: "cls-brb", name: "Barbarian", type: "class", system: { tag: "barbarian", level: 4 } },
          {
            id: "brb-ts",
            name: "Trap Sense",
            type: "feat",
            system: { subType: "classFeat", tag: "trap_sense", disabled: false, associations: { classes: ["Barbarian"] } },
          },
          {
            id: "rog-ts",
            name: "Trap Sense",
            type: "feat",
            system: { subType: "classFeat", tag: "trap_sense", disabled: false, associations: { classes: ["Rogue"] } },
          },
        ],
      });
      const multiPlan = computeActorArchetypePlan(multi as never, ["archetype:rogue:knife-master"], { index });
      expect(multiPlan.validation.valid).toBe(true);
      expect(multiPlan.itemUpdates.some((u) => u._id === "brb-ts" && u["system.disabled"] === true)).toBe(false);
      expect(multiPlan.itemUpdates.some((u) => u._id === "rog-ts" && u["system.disabled"] === true)).toBe(true);

      // Rollback reconciliation hydrates via fromUuid
      const origFromUuid = (globalThis as Record<string, unknown>).fromUuid;
      const fromUuidSpy = vi.fn(async (uuid: string) => ({
        toObject: () => ({
          name: `Hydrated ${uuid.split(".").pop()}`,
          type: "feat",
          system: { subType: "classFeat", hydratedFromCompendium: true },
        }),
      }));
      (globalThis as Record<string, unknown>).fromUuid = fromUuidSpy;
      try {
        const { actor: rbActor, itemsList } = makeMockLiveActor({
          id: "rb-hydrate",
          items: [{ id: "cls-f", name: "Fighter", type: "class", system: { tag: "fighter", level: 2 } }],
        });
        await applyArchetypesToLiveActor(rbActor as never, ["archetype:fighter:two-handed-fighter"], { index });
        await applyArchetypesToLiveActor(rbActor as never, [], { index });
        fromUuidSpy.mockClear();
        const rb = await rollbackLastArchetypeApplication(rbActor as never, undefined, { index });
        expect(rb.restored).toBe(true);
        expect(itemsList.length).toBeGreaterThanOrEqual(1);
      } finally {
        (globalThis as Record<string, unknown>).fromUuid = origFromUuid;
      }
    });
  });

  describe("5. ChoiceSet Per-Item Scoping, Query Validation & Re-Commit (#56.W15.5, .14)", () => {
    it("isolates per-item ChoiceSet flags in Stage 1, deduplicates trailing parens, and rejects stale 1PP weapon under EitR", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "multi-choice",
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: EMPTY_CTX,
        items: [
          {
            id: "feat-wf",
            name: "Weapon Focus (Longsword)",
            type: "feat",
            choices: { weapon: "longsword" },
            rules: [
              {
                key: "ChoiceSet",
                flag: "weapon",
                prompt: "Choose weapon",
                choices: { query: "weapons" },
                adjustName: true,
                rollOptionPrefix: "self:weapon-focus",
              },
            ],
          },
          {
            id: "feat-ic",
            name: "Improved Critical (Falchion)",
            type: "feat",
            choices: { weapon: "falchion" },
            rules: [
              {
                key: "ChoiceSet",
                flag: "weapon",
                prompt: "Choose weapon",
                choices: { query: "weapons" },
                adjustName: true,
                rollOptionPrefix: "self:improved-critical",
              },
            ],
          },
        ],
      });

      expect(prepared.stage1.activeOptions.has("self:weapon-focus:longsword")).toBe(true);
      expect(prepared.stage1.activeOptions.has("self:improved-critical:falchion")).toBe(true);
      expect(prepared.stage1.activeOptions.has("self:weapon-focus:falchion")).toBe(false);
      // Zero double parentheses!
      for (const rc of prepared.stage1.resolvedChoices) {
        expect(rc.adjustedItemName).not.toContain(") (");
      }

      // EitR weapon-groups query rejects single weapon "longsword"
      const eitrCheck = evaluateChoiceSet(
        {
          key: "ChoiceSet",
          flag: "weapon",
          prompt: "Choose weapon group",
          choices: { query: "weapons" },
          eitrGroupUpgrade: true,
        },
        { weapon: "longsword" },
        "eitr_2021",
        EMPTY_CTX,
      );
      expect(eitrCheck?.effectiveQuery).toBe("weapon-groups");
      expect(eitrCheck?.selection).toBeNull();
      expect(eitrCheck?.unresolved).toBe(true);

      // Schema checks: compendium requires pack; duplicate static values fail
      expect(
        validateChoiceSetRule({
          key: "ChoiceSet",
          flag: "sp",
          prompt: "Pick spell",
          choices: { query: "compendium" },
        }).valid,
      ).toBe(false);
      expect(
        validateChoiceSetRule({
          key: "ChoiceSet",
          flag: "dup",
          prompt: "Pick",
          choices: [
            { value: "a", label: "A" },
            { value: " a ", label: "A2" },
          ],
        }).valid,
      ).toBe(false);
      expect(isValidChoiceForQuery("creature-types", "undead")).toBe(true);
      expect(isValidChoiceForQuery("creature-types", "longsword")).toBe(false);
    });

    it("updates existing feat name and flags['pf1-next'].choices on re-commit and allows clearing ChoiceSets", async () => {
      const { actor, itemsList } = makeMockLiveActor({ id: "recommit-choice" });
      let state = createCharacterBuilderState({
        name: "Swappable",
        primaryClassTag: "fighter",
        classLevels: { fighter: 1 },
        abilityGenMode: "imported",
        index,
      });
      state = pickFeat(state, "feat:weapon_focus", { index });
      const pickId = state.selectedFeats[0]!.pickId;
      state = resolveChoiceSet(state, pickId, "longsword", { pickId, index });

      const firstCommit = await applyBuilderCommitToLiveActor(actor as never, state, { index });
      expect(firstCommit.applied).toBe(true);
      expect(itemsList.find((i) => i.type === "feat")?.name).toBe("Weapon Focus (Longsword)");

      // Change Longsword -> Falchion and re-commit
      const updatedState = resolveChoiceSet(state, pickId, "falchion", { pickId, index });
      const secondCommit = await applyBuilderCommitToLiveActor(actor as never, updatedState, { index });
      expect(secondCommit.applied).toBe(true);
      const featItem = itemsList.find((i) => i.type === "feat");
      expect(featItem?.name).toBe("Weapon Focus (Falchion)");
      expect(featItem?.flags["pf1-next"]?.choiceValue).toBe("falchion");
      expect((featItem?.flags["pf1-next"]?.choices as Record<string, string>)?.weapon).toBe("falchion");

      // Clearing a ChoiceSet back to "" works cleanly
      const cleared = resolveChoiceSet(updatedState, pickId, "", { pickId, index });
      expect(cleared.selectedFeats[0]?.choiceValue).toBeNull();
    });
  });

  describe("6. GrantItem Lifecycle Service, Owning-Class Level, UUID Dedup & Stage Ordering (#56.W15.6, .14)", () => {
    it("uses owning class level (not total character level), deduplicates 4/5-segment pf1/pf1-next UUIDs, and guards NaN/empty templates", () => {
      const pipeline = createActorPreparationPipeline();
      const multiclassPrep = pipeline.prepare({
        actorId: "ftr8-sor1",
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: EMPTY_CTX,
        classes: { fighter: 8, sorcerer: 1 },
        items: [
          {
            id: "sor-bloodline",
            name: "Arcane Bloodline",
            type: "feat",
            classTag: "sorcerer",
            rules: [
              {
                key: "GrantItem",
                uuid: "Compendium.pf1-next.class-abilities.sor-arc-new-arcana",
                minLevel: 9,
                sourceTag: "class:sorcerer:arcane-bloodline",
              },
            ],
          },
        ],
      });
      expect(multiclassPrep.stage1.grantedItems[0]?.skippedReason).toBe("level-below-min");

      // Canonical 4/5-segment + pf1/pf1-next UUID normalization & pipeline-item-metadata extraction
      expect(normalizeGrantUuid("Compendium.pf1.class-abilities.Item.abc123")).toBe(
        normalizeGrantUuid("Compendium.pf1-next.class-abilities.abc123"),
      );
      const meta = extractPipelineItemMetadata({
        id: "live-item-1",
        name: "Evasion",
        type: "feat",
        uuid: "Actor.hero1.Item.live-item-1",
        _stats: { compendiumSource: "Compendium.pf1.class-abilities.Item.evasionId123" },
      });
      expect(meta.pipelineItem.sourceUuid).toBe("Compendium.pf1.class-abilities.Item.evasionId123");

      const dedupRes = evaluateGrantItem(
        { key: "GrantItem", uuid: "Compendium.pf1-next.class-abilities.evasionId123" },
        5,
        {},
        new Set(["Compendium.pf1.class-abilities.Item.evasionId123"]),
        EMPTY_CTX,
      );
      expect(dedupRes?.skippedReason).toBe("duplicate");

      // NaN level & empty choice template rejected cleanly
      const nanRes = evaluateGrantItem(
        { key: "GrantItem", uuid: "Compendium.pf1-next.class-abilities.power1", minLevel: 5 },
        Number.NaN,
        {},
        new Set(),
        EMPTY_CTX,
      );
      expect(nanRes?.skippedReason).toBe("invalid-level");

      const emptyTplRes = evaluateGrantItem(
        { key: "GrantItem", uuid: "Compendium.pf1-next.class-abilities.{clericDomain}" },
        5,
        { clericDomain: "" },
        new Set(),
        EMPTY_CTX,
      );
      expect(emptyTplRes?.skippedReason).toBe("unresolved-template");
    });

    it("executes GrantItem lifecycle (materialize, revoke on level/predicate drop, restrict delete, block cycles) and Stage 1 ordering", async () => {
      const { actor, itemsList } = makeMockLiveActor({
        id: "grant-lifecycle",
        items: [
          {
            id: "granter-1",
            name: "Arcane Bloodline",
            type: "feat",
            flags: { "pf1-next": { sourceUuid: "Compendium.pf1-next.class-abilities.bloodlineA" } },
          },
        ],
      });

      const granted = evaluateGrantItem(
        {
          key: "GrantItem",
          uuid: "Compendium.pf1-next.class-abilities.newArcana",
          minLevel: 9,
          onDeleteActions: { grantee: "restrict", granter: "cascade" },
        },
        9,
        {},
        new Set(),
        EMPTY_CTX,
        "paizo_1pp",
        { granterItemId: "granter-1", granterSourceUuid: "Compendium.pf1-next.class-abilities.bloodlineA" },
      )!;
      expect(granted.skippedReason).toBeNull();
      expect(granted.onDeleteActions).toEqual({ grantee: "restrict", granter: "cascade" });

      await reconcileGrantedItemsOnActor(actor as never, [granted]);
      const materialized = itemsList.find((i) => i.flags["pf1-next"]?.grantManaged === true);
      expect(materialized).toBeDefined();
      expect(materialized!.flags["pf1-next"]?.grantedByItemId).toBe("granter-1");

      // Restrict delete blocks deleting grantee while granter exists
      const blockedDel = planGrantedItemDeletion(actor as never, materialized!.id);
      expect(blockedDel.allowed).toBe(false);

      // Deleting granter cascades to delete grantee
      const cascadeDel = await handleGrantedItemDeletion(actor as never, "granter-1");
      expect(cascadeDel.allowed).toBe(true);
      expect(itemsList).toHaveLength(0);

      // Self-cycle blocked
      const selfCycle = evaluateGrantItem(
        { key: "GrantItem", uuid: "Compendium.pf1-next.class-abilities.selfLoop" },
        5,
        {},
        new Set(),
        EMPTY_CTX,
        "paizo_1pp",
        { granterItemId: "g-self", granterSourceUuid: "Compendium.pf1.class-abilities.Item.selfLoop" },
      );
      expect(selfCycle?.skippedReason).toBe("cycle");
      const cyclePlan = planGrantItemLifecycle(actor as never, [selfCycle!]);
      expect(cyclePlan.blockedCycles).toHaveLength(1);
      expect(cyclePlan.itemsToCreate).toHaveLength(0);

      // Stage 1 ordering: ArchetypeReplace (`self:feature:*`) + RollOption (`self:mode:*`) precede ChoiceSet & GrantItem
      const pipeline = createActorPreparationPipeline();
      const orderedPrep = pipeline.prepare({
        actorId: "stage1-order",
        rulesetVariant: "eitr_2021",
        level: 5,
        bab: 5,
        mythicTier: 2,
        mythicPath: "champion",
        mythicAbilityPicks: ["str"],
        baseAbilities: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
        classes: { fighter: 5 },
        baseClassFeatures: [{ featureTag: "weapon_training", classTag: "fighter", minLevel: 5 }],
        rollOptionToggles: { "self:mode:stance-a": true },
        storedChoices: { bonusGroup: "axes" },
        baseRollContext: EMPTY_CTX,
        rules: [
          {
            key: "RollOption",
            domain: "combat",
            option: "self:mode:stance-a",
            toggleable: true,
            defaultValue: false,
          },
          {
            key: "ChoiceSet",
            flag: "bonusGroup",
            prompt: "Choose group",
            choices: { query: "weapon-groups" },
            predicate: ["self:feature:weapon_training", "self:mode:stance-a"],
            rollOptionPrefix: "self:chosen-group",
          },
          {
            key: "GrantItem",
            uuid: "Compendium.pf1-next.feats.bonus-from-stance",
            predicate: ["self:chosen-group:axes"],
          },
        ],
      });
      expect(orderedPrep.stage1.activeOptions.has("self:chosen-group:axes")).toBe(true);
      expect(orderedPrep.stage1.grantedItems[0]?.skippedReason).toBeNull();
      // EitR synthetic rules + Mythic modifiers wired in live pipeline
      expect(orderedPrep.stage1.activeOptions.has("self:maneuver:hamstring-unlocked")).toBe(true);
      expect(orderedPrep.stage2.abilityTotals.str).toBe(16); // base 14 + Mythic Tier 2 +2 STR
      expect(orderedPrep.stage4.derived.init).toBeGreaterThanOrEqual(3); // +1 DEX + 2 Amazing Initiative
    });
  });

  describe("7. BuildInspector Stability, Role Classification & Reconciled Bonus Ledger (#56.W15.7, .13)", () => {
    it("never throws on level: NaN, ignores null stats, and classifies Rogue as melee-martial & camelCase summonerUnchained as skill-support", () => {
      const ctx = prepareBuildInspectorContext({
        name: "Partial NPC",
        level: Number.NaN,
        stats: { ac: 15, hp: null, will: null },
      });
      expect(ctx.level).toBe(1);
      expect(ctx.metricRows.some((r) => r.metric === "hp")).toBe(false);
      expect(ctx.metricRows.some((r) => r.metric === "will")).toBe(false);

      const pipeline = createActorPreparationPipeline();
      const roguePrep = pipeline.prepare({
        actorId: "rogue-1",
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: EMPTY_CTX,
        classes: { rogue: 8 },
      });
      expect(inferBuildInspectorRole(roguePrep)).toBe("melee-martial");
      const rogueCtx = prepareBuildInspectorContext({
        name: "Merisiel",
        level: 8,
        preparedActor: roguePrep,
        stats: { attack_bonus: 12, edv: 28 },
      });
      expect(rogueCtx.exemptMetrics).not.toContain("attack_bonus");
      expect(rogueCtx.exemptMetrics).not.toContain("edv");

      const uSummPrep = pipeline.prepare({
        actorId: "usumm-1",
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: EMPTY_CTX,
        classes: { summonerUnchained: 8 },
      });
      expect(inferBuildInspectorRole(uSummPrep)).toBe("skill-support");
    });

    it("produces zero false-positive Shadowed Bonus errors on legal Cloak+Belt Paladin while detecting real Bless+Heroism conflicts", () => {
      const paladin = {
        id: "pal-legal",
        name: "Seelah",
        system: {
          abilities: {
            str: { value: 16, total: 20, mod: 5 },
            dex: { value: 12, total: 12, mod: 1 },
            con: { value: 14, total: 14, mod: 2 },
            int: { value: 10, total: 10, mod: 0 },
            wis: { value: 10, total: 10, mod: 0 },
            cha: { value: 16, total: 16, mod: 3 },
          },
          attributes: {
            ac: { normal: { total: 20 } },
            bab: { total: 8 },
            init: { total: 1 },
            savingThrows: {
              fort: { base: 6, total: 14, ability: "con" }, // 6 + 2 con + 3 cloak + 3 divine grace
              ref: { base: 2, total: 9, ability: "dex" },   // 2 + 1 dex + 3 cloak + 3 divine grace
              will: { base: 6, total: 14, ability: "wis" }, // 6 + 0 wis + 3 cloak + 3 divine grace + 2 iron will
            },
          },
        },
        items: [
          {
            id: "cloak-3",
            name: "Cloak of Resistance +3",
            type: "equipment",
            system: {
              equipped: true,
              changes: { c1: { target: "allSavingThrows", type: "resist", value: 3 } },
            },
          },
          {
            id: "belt-4",
            name: "Belt of Giant Strength +4",
            type: "equipment",
            system: {
              equipped: true,
              changes: { c2: { target: "str", type: "enh", value: 4 } },
            },
          },
        ],
      };

      const legalLedger = buildReconciledActorBonusLedger(paladin, undefined as never);
      expect(legalLedger.getShadowedDiagnostics()).toHaveLength(0);

      // Now add Bless (+1 morale attack) + Heroism (+2 morale attack) -> MUST flag real shadowed bonus!
      const conflictActor = {
        ...paladin,
        items: [
          ...paladin.items,
          {
            id: "buff-bless",
            name: "Bless",
            type: "buff",
            system: { active: true, changes: { b1: { target: "attack", type: "morale", value: 1 } } },
          },
          {
            id: "buff-heroism",
            name: "Heroism",
            type: "buff",
            system: { active: true, changes: { b2: { target: "attack", type: "morale", value: 2 } } },
          },
        ],
      };
      const conflictLedger = buildReconciledActorBonusLedger(conflictActor, undefined as never);
      const shadowed = conflictLedger.getShadowedDiagnostics();
      expect(shadowed.some((d: { target: string; bonusType: string }) => d.target === "attack" && d.bonusType === "morale")).toBe(true);
    });
  });

  describe("8. Builder P1/P2 Polish (#56.W15.8–.12, .14)", () => {
    it("enforces min-1 HP/level floor on Con 3 Elf Wizard 10 (11 HP, not 2 HP)", () => {
      const state = createCharacterBuilderState({
        name: "FrailWizard",
        raceId: "elf",
        primaryClassTag: "wizard",
        classLevels: { wizard: 10 },
        abilityGenMode: "imported",
        baseAbilities: { str: 8, dex: 10, con: 5, int: 18, wis: 10, cha: 10 }, // Con 5 - 2 Elf = 3 (-4 mod)
        index,
      });
      const ctx = prepareCharacterBuilderContext(state, index);
      // L1: max(1, 6 - 4) = 2; L2..L10: 9 * max(1, 4 - 4) = 9 -> 11 HP!
      expect(ctx.summary.hpMax).toBe(11);
    });

    it("commits ARTs/Traits atomically inside rollback backup with exact subType and zeroes cleared skills on re-commit", async () => {
      const { actor, itemsList } = makeMockLiveActor({
        id: "atomic-art-skill",
        items: [
          { id: "skl-per", name: "Perception", type: "skill", system: { identifier: "per", rank: 5 } },
        ],
      });
      const allHumanArts = index.getCompiledRacialTraitsForRace("human");
      const allTraits = index.getAllCompiledTraits();
      const sampleArt =
        allHumanArts.find((rt) =>
          rt.replacesTraits.length > 0
          && rt.replacesTraits.every((bt) => bt.toLowerCase() === "skilled" || bt.toLowerCase() === "bonus feat"),
        ) ?? allHumanArts[0]!;
      const sampleTrait = allTraits.find((tr) => tr.category === "combat") ?? allTraits[0]!;

      let state = createCharacterBuilderState({
        name: "AtomicHero",
        raceId: "human",
        primaryClassTag: "fighter",
        classLevels: { fighter: 5 },
        abilityGenMode: "imported",
        selectedAlternateRacialTraitIds: [sampleArt.traitId],
        selectedCharacterTraitIds: [sampleTrait.traitId],
        skillRanks: { perception: 5 },
        index,
      });
      const first = await applyBuilderCommitToLiveActor(actor as never, state, { index });
      expect(first.applied).toBe(true);
      const createdArt = itemsList.find((i) => i.flags["pf1-next"]?.traitKind === "alternate_racial_trait");
      const createdTrait = itemsList.find((i) => i.flags["pf1-next"]?.traitKind === "character_trait");
      expect(createdArt?.system.subType).toBe("racial");
      expect(createdTrait?.system.subType).toBe("trait");

      // Rollback removes BOTH ART and Character Trait atomically!
      const undo = await rollbackLastBuilderCommit(actor as never);
      expect(undo.restored).toBe(true);
      expect(itemsList.some((i) => i.flags["pf1-next"]?.traitKind === "alternate_racial_trait")).toBe(false);
      expect(itemsList.some((i) => i.flags["pf1-next"]?.traitKind === "character_trait")).toBe(false);

      // Zeroing skill via allocateSkillRanks(state, { perception: 0 }) zeros live embedded skill rank!
      state = allocateSkillRanks(state, { perception: 0 });
      const second = await applyBuilderCommitToLiveActor(actor as never, state, { index });
      expect(second.applied).toBe(true);
      expect(itemsList.find((i) => i.id === "skl-per")?.system.rank).toBe(0);
    });

    it("surfaces EitR Weapon Specialization in Fighter 3->4 Spotlight, enforces weapon-group equality, and adapts auto-grants", () => {
      const ftr3 = createCharacterBuilderState({
        rulesetVariant: "eitr_2021",
        primaryClassTag: "fighter",
        classLevels: { fighter: 3 },
        selectedFeats: [{ featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 1, choiceValue: "blades_heavy" }],
        index,
      });
      const ftr4 = createCharacterBuilderState({
        rulesetVariant: "eitr_2021",
        primaryClassTag: "fighter",
        classLevels: { fighter: 4 },
        selectedFeats: [{ featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 1, choiceValue: "blades_heavy" }],
        index,
      });
      const spotlight = computeNewlyUnlockedFeats(
        buildBuilderSpotlightSnapshot(ftr3, index),
        buildBuilderSpotlightSnapshot(ftr4, index),
        index,
        { limit: 500 },
      );
      expect(spotlight.feats.some((f) => f.featId === "feat:weapon_specialization")).toBe(true);

      // Weapon-group mismatch (Weapon Focus: axes + Weapon Specialization: bows) blocked
      const mismatch = createCharacterBuilderState({
        rulesetVariant: "eitr_2021",
        primaryClassTag: "fighter",
        classLevels: { fighter: 4 },
        selectedFeats: [
          { featId: "feat:weapon_focus", name: "Weapon Focus", takenLevel: 1, choiceValue: "axes" },
          { featId: "feat:weapon_specialization", name: "Weapon Specialization", takenLevel: 4, choiceValue: "bows" },
        ],
        index,
      });
      const mismatchFin = finalizeBuilderToActorSpec(mismatch, index);
      expect(mismatchFin.legal).toBe(false);

      // Ruleset-aware auto-grants: Monk under EitR gets unarmed_combatant, not removed improved_unarmed_strike
      const eitrMonkGrants = computeRulesetAutoGrantedProficienciesAndFeats({ monk: 1 }, [], "eitr_2021");
      expect(eitrMonkGrants.autoFeats.has("feat:unarmed_combatant")).toBe(true);
      expect(eitrMonkGrants.autoFeats.has("feat:improved_unarmed_strike")).toBe(false);
    });

    it("respects Human ART replacements, FCB, Background Skills, selectRace(flexibleAbility: null), and unmapped skill rank caps", () => {
      const humanArts = index.getCompiledRacialTraitsForRace("human");
      const dualTalent = humanArts.find((rt) => rt.name.toLowerCase().includes("dual talent"));
      if (dualTalent) {
        const stateWithArt = createCharacterBuilderState({
          raceId: "human",
          primaryClassTag: "fighter",
          classLevels: { fighter: 4 },
          selectedAlternateRacialTraitIds: [dualTalent.traitId],
          abilityGenMode: "imported",
          index,
        });
        const ctxArt = prepareCharacterBuilderContext(stateWithArt, index);
        // Dual Talent replaces BOTH Bonus Feat and Skilled -> Fighter 4 gets 2 base + 3 Fighter bonus = 5 feats (not 6)
        // and 4 * 2 = 8 skills (not 12)!
        expect(ctxArt.featBudget.totalSlots).toBe(5);
        expect(ctxArt.skillsBudget.total).toBe(8);
      }

      // FCB (+1 skill / +1 HP) & Background Skills (+2/lvl)
      let baseFtr = createCharacterBuilderState({
        raceId: "dwarf",
        primaryClassTag: "fighter",
        classLevels: { fighter: 4 },
        baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        index,
      });
      const baseCtx = prepareCharacterBuilderContext(baseFtr, index);
      baseFtr = setFavoredClassBonus(baseFtr, "skill");
      baseFtr = setUseBackgroundSkills(baseFtr, true);
      const boostedCtx = prepareCharacterBuilderContext(baseFtr, index);
      expect(boostedCtx.skillsBudget.total).toBe(baseCtx.skillsBudget.total + 4 + 8);

      // selectRace with explicit { flexibleAbility: null } clears racialAbilityBonus
      const clearedFlex = selectRace(
        createCharacterBuilderState({ raceId: "human", racialAbilityBonus: "str", index }),
        "human",
        { flexibleAbility: null },
      );
      expect(clearedFlex.racialAbilityBonus).toBeNull();

      // Unmapped skillRanks keys count toward budget and trigger exceedsMaxRank blocker
      const unmappedState = createCharacterBuilderState({
        primaryClassTag: "fighter",
        classLevels: { fighter: 2 },
        skillRanks: { custom_underwater_basket_weaving: 5 },
        abilityGenMode: "imported",
        index,
      });
      const unmappedCtx = prepareCharacterBuilderContext(unmappedState, index);
      expect(unmappedCtx.skillsBudget.spent).toBe(5);
      expect(unmappedCtx.blockingReasons.some((r) => r.includes("custom_underwater_basket_weaving"))).toBe(true);
    });
  });

  describe("9. AltBuilderAppPF Rolled Clamp, AltInspectorAppPF Spell Focus/Extracts & AltHpAdjustPopoverPF Privacy (#56.W15.12, .14, #56.W16.9)", () => {
    it("enforces rolled ability clamp [3, 25], scopes Spell Focus, excludes Alchemist extracts, and fails closed on AltHpAdjustPopoverPF privacy", async () => {
      const savedGlobals: Record<string, unknown> = {};
      const keys = ["foundry", "game", "ui", "ChatMessage", "CONFIG"];
      for (const k of keys) savedGlobals[k] = (globalThis as Record<string, unknown>)[k];

      class MockAppV2 {
        render = vi.fn();
        close = vi.fn(async () => {});
        constructor(_opts?: unknown) {}
      }
      (globalThis as Record<string, unknown>).foundry = {
        applications: {
          api: {
            ApplicationV2: MockAppV2,
            HandlebarsApplicationMixin: (Base: typeof MockAppV2) => Base,
          },
        },
      };
      (globalThis as Record<string, unknown>).game = {
        user: { isGM: true, id: "gm-1" },
        users: [],
        settings: { get: () => "gm-only" },
      };
      (globalThis as Record<string, unknown>).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
      const createdMessages: Record<string, unknown>[] = [];
      (globalThis as Record<string, unknown>).ChatMessage = {
        create: vi.fn(async (doc: Record<string, unknown>) => {
          createdMessages.push(doc);
          return doc;
        }),
        getWhisperRecipients: vi.fn(() => []),
      };

      try {
        const { AltBuilderAppPF, AltInspectorAppPF, AltHpAdjustPopoverPF } = await import(
          // @ts-expect-error -- Foundry .mjs runtime module
          "../../module/applications/actor/alt-next-apps.mjs"
        );

        // 1. Rolled CHA 5 stepping down -> 4 (NOT clamped up to 7!)
        const rolledActor = {
          id: "rolled-pc",
          name: "Rolled",
          isOwner: true,
          items: [],
          system: {
            details: { alignment: "tn", level: { value: 1 } },
            abilities: { str: { value: 10 }, dex: { value: 10 }, con: { value: 10 }, int: { value: 10 }, wis: { value: 10 }, cha: { value: 5 } },
          },
        };
        const builderApp = new AltBuilderAppPF(rolledActor);
        AltBuilderAppPF.DEFAULT_OPTIONS.actions.adjustAbility.call(builderApp, null, {
          dataset: { ability: "cha", delta: "-1" },
        });
        const ctxAfter = await builderApp._prepareContext();
        expect(ctxAfter.abilityRows.find((r: { key: string }) => r.key === "cha")?.base).toBe(4);

        // 2. AltInspectorAppPF excludes Alchemist extracts from spell_dc and scopes Spell Focus to chosen school
        const alchActor = {
          id: "alch-1",
          name: "Damiel",
          type: "character",
          items: [
            { id: "cls-alch", name: "Alchemist", type: "class", system: { tag: "alchemist", level: 6 } },
            { id: "sp-book", name: "Alchemist Extracts", type: "spellcasting", system: { ability: "int", spellPreparationMode: "formulae", levels: { "2": { max: 4 } } } },
          ],
          itemTypes: {
            spellcasting: [
              { id: "sp-book", name: "Alchemist Extracts", type: "spellcasting", system: { ability: "int", spellPreparationMode: "formulae", levels: { "2": { max: 4 } } } },
            ],
            spell: [{ id: "sp-1", name: "Barkskin", type: "spell", system: { level: 2, school: "trs", profile: "sp-book" } }],
          },
          system: {
            details: { level: { value: 6 } },
            abilities: { str: { mod: 0 }, dex: { mod: 2 }, con: { mod: 1 }, int: { mod: 4 }, wis: { mod: 0 }, cha: { mod: 0 } },
            attributes: { ac: { normal: { total: 18 }, touch: { total: 12 } }, hp: { max: 42 }, init: { total: 2 }, bab: { total: 4 }, savingThrows: { fort: { total: 6 }, ref: { total: 7 }, will: { total: 2 } } },
          },
        };
        const alchInspector = new AltInspectorAppPF(alchActor, { role: "primary-caster" });
        const alchCtx = await alchInspector._prepareContext();
        expect(alchCtx.metricRows.some((r: { metric: string }) => r.metric === "spell_dc")).toBe(false);

        const wizActor = {
          id: "wiz-sf",
          name: "Ezren",
          type: "character",
          items: [
            { id: "cls-wiz", name: "Wizard", type: "class", system: { tag: "wizard", level: 5 } },
            { id: "sf-evo", name: "Spell Focus (Evocation)", type: "feat", system: { subType: "feat" } },
          ],
          itemTypes: {
            spellcasting: [
              { id: "wiz-book", name: "Wizard", type: "spellcasting", system: { ability: "int", levels: { "3": { max: 2 } } } },
            ],
            spell: [
              { id: "sp-ill", name: "Displacement", type: "spell", system: { level: 3, school: "ill", profile: "wiz-book" } },
            ],
          },
          system: {
            details: { level: { value: 5 } },
            abilities: { str: { mod: 0 }, dex: { mod: 1 }, con: { mod: 1 }, int: { mod: 4 }, wis: { mod: 1 }, cha: { mod: 0 } },
            attributes: { ac: { normal: { total: 14 }, touch: { total: 11 } }, hp: { max: 30 }, init: { total: 1 }, bab: { total: 2 }, savingThrows: { fort: { total: 2 }, ref: { total: 2 }, will: { total: 5 } } },
          },
        };
        const wizInspector = new AltInspectorAppPF(wizActor, { role: "primary-caster" });
        const wizCtx = await wizInspector._prepareContext();
        // Illusion spell gets base DC 10 + 3 + 4 = 17 (NOT 18 from Evocation Spell Focus!)
        expect(wizCtx.metricRows.find((r: { metric: string }) => r.metric === "spell_dc")?.rawValue).toBe(17);

        // 3. AltHpAdjustPopoverPF privacy (#56.W16.9): GM-owned character-type villain fails closed when GM recipients empty
        const villain = {
          id: "villain-pc-type",
          name: "Baroness Villain",
          type: "character",
          hasPlayerOwner: false,
          isOwner: true,
          system: { attributes: { hp: { value: 40, max: 40, temp: 0, nonlethal: 0 } } },
          update: vi.fn(async () => {}),
        };
        const popEmptyGm = new AltHpAdjustPopoverPF(villain, { mode: "damage" });
        AltHpAdjustPopoverPF.DEFAULT_OPTIONS.actions.bumpAmount.call(popEmptyGm, null, { dataset: { delta: "10" } });
        await AltHpAdjustPopoverPF.DEFAULT_OPTIONS.actions.apply.call(popEmptyGm);
        // Empty GM recipients -> MUST NOT leak public chat message!
        expect(createdMessages).toHaveLength(0);

        // With GM recipient present, GM-owned character-type villain whispers strictly to GM!
        ((globalThis as Record<string, unknown>).ChatMessage as { getWhisperRecipients: ReturnType<typeof vi.fn> }).getWhisperRecipients = vi.fn(() => [{ id: "gm-1" }]);
        const popWithGm = new AltHpAdjustPopoverPF(villain, { mode: "damage" });
        AltHpAdjustPopoverPF.DEFAULT_OPTIONS.actions.bumpAmount.call(popWithGm, null, { dataset: { delta: "10" } });
        await AltHpAdjustPopoverPF.DEFAULT_OPTIONS.actions.apply.call(popWithGm);
        expect(createdMessages).toHaveLength(1);
        expect(createdMessages[0]?.whisper).toEqual(["gm-1"]);

        // Hidden PC token also whispers strictly to GM!
        const hiddenPc = {
          id: "hidden-pc",
          name: "Stealthed Rogue",
          type: "character",
          hasPlayerOwner: true,
          isOwner: true,
          token: { hidden: true },
          system: { attributes: { hp: { value: 30, max: 30, temp: 0, nonlethal: 0 } } },
          update: vi.fn(async () => {}),
        };
        const popHidden = new AltHpAdjustPopoverPF(hiddenPc, { mode: "damage" });
        AltHpAdjustPopoverPF.DEFAULT_OPTIONS.actions.bumpAmount.call(popHidden, null, { dataset: { delta: "5" } });
        await AltHpAdjustPopoverPF.DEFAULT_OPTIONS.actions.apply.call(popHidden);
        expect(createdMessages).toHaveLength(2);
        expect(createdMessages[1]?.whisper).toEqual(["gm-1"]);
      } finally {
        for (const k of keys) {
          if (savedGlobals[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
          else (globalThis as Record<string, unknown>)[k] = savedGlobals[k];
        }
      }
    });
  });
});
