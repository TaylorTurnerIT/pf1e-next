import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { normalizeClassTag } from "../../module/engine/class-tags";
import { createCompiledRuleIndex, type CompiledRuleIndex } from "../../module/rules/compiled-index";
import {
  PRESTIGE_CLASS_ABILITIES_MANIFEST,
  WAVE_A_CLASS_PACK_UUIDS,
  applyBuilderCommitToLiveActor,
  computePrestigeSpellbookAdvancements,
  planBuilderActorCommit,
  rollbackLastBuilderCommit,
} from "../../module/ux-next/apps/actor-builder-commit-service";
import {
  BUILDER_CLASSES,
  allocateSkillRanks,
  createCharacterBuilderState,
  finalizeBuilderToActorSpec,
  pickFeat,
  prepareCharacterBuilderContext,
  selectClass,
  setFavoredPrestigeClass,
  setPrestigeCastingTarget,
  setPrestigeClassLevel,
  setPrestigiousSpellcasterCount,
  setVigilanteSpecialization,
} from "../../module/ux-next/apps/character-builder";
import {
  buildSmartRestSummary,
  buildSubsystemsHubRestPatch,
  computeRawRestRecoveryPlan,
  detectKineticistBurn,
} from "../../module/ux-next/apps/smart-rest-helpers";
import {
  PHANTOM_EMOTIONAL_FOCI,
  buildSubsystemsHubFlagPayload,
  computeKineticistNonlethalFloorUpdate,
  createSubsystemsHubState,
  detectRecommendedSubsystemTabs,
  dispatchSubsystemsHubAction,
  mediumSpiritSurgeDie,
  prepareSubsystemsHubContext,
  type SubsystemsHubActorSnapshot,
} from "../../module/ux-next/apps/subsystems-hub";
// @ts-expect-error Wave B .mjs application wrapper has no sibling .d.mts file.
import * as subsystemsHubAppRaw from "../../module/applications/ux-next/alt-subsystems-hub-app.mjs";

const { AltSubsystemsHubAppPF } = subsystemsHubAppRaw as {
  AltSubsystemsHubAppPF: {
    new (options?: Record<string, unknown>): {
      _prepareContext: () => Promise<Record<string, unknown>>;
      dispatchAction: (
        action: string | Record<string, unknown>,
        event?: unknown,
        target?: Record<string, unknown>,
      ) => Promise<{ ok: boolean; error: string | null; state: Record<string, unknown>; result?: unknown } | null>;
    };
  };
};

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

interface MockLiveItem {
  id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  flags: Record<string, Record<string, unknown>>;
  toObject: () => Record<string, unknown>;
}

function makeLiveMockActor(opts: {
  id?: string;
  name?: string;
  level?: number;
  hp?: number;
  maxHp?: number;
  nonlethal?: number;
  abilities?: Partial<Record<"str" | "dex" | "con" | "int" | "wis" | "cha", number>>;
  spellbooks?: Record<string, Record<string, unknown>>;
  items?: Array<{
    id: string;
    name: string;
    type: string;
    system?: Record<string, unknown>;
    flags?: Record<string, Record<string, unknown>>;
  }>;
  flags?: Record<string, Record<string, unknown>>;
} = {}) {
  let seq = 1;
  const itemsList: MockLiveItem[] = (opts.items ?? []).map((raw) => ({
    id: raw.id,
    name: raw.name,
    type: raw.type,
    system: structuredClone(raw.system ?? {}),
    flags: structuredClone(raw.flags ?? {}),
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
  const level = opts.level ?? 10;
  const maxHp = opts.maxHp ?? 80;
  const actor: Record<string, unknown> = {
    id: opts.id ?? "wb-actor-1",
    uuid: `Actor.${opts.id ?? "wb-actor-1"}`,
    name: opts.name ?? "Wave B Hero",
    type: "character",
    documentName: "Actor",
    isOwner: true,
    flags,
    system: {
      details: { alignment: "tn", level: { value: level }, skillRanks: { value: level } },
      abilities: {
        str: { value: ab.str ?? 12 },
        dex: { value: ab.dex ?? 14 },
        con: { value: ab.con ?? 16 },
        int: { value: ab.int ?? 16 },
        wis: { value: ab.wis ?? 16 },
        cha: { value: ab.cha ?? 14 },
      },
      skills: {},
      attributes: {
        hd: { total: level },
        hp: { value: opts.hp ?? maxHp, max: maxHp, nonlethal: opts.nonlethal ?? 0 },
        bab: { total: Math.floor((level * 3) / 4) },
        savingThrows: {
          fort: { total: 6, base: 5 },
          ref: { total: 6, base: 5 },
          will: { total: 8, base: 6 },
        },
        conditions: {},
        spells: {
          spellbooks: structuredClone(opts.spellbooks ?? { primary: { inUse: true } }),
        },
      },
    },
    effects: [],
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
      for (const [k, v] of Object.entries(patch)) {
        setByPathWithDelete(actor, k, v);
      }
    }),
    createEmbeddedDocuments: vi.fn(
      async (_type: string, docs: Record<string, unknown>[], options?: Record<string, unknown>) => {
        const created: MockLiveItem[] = [];
        for (const raw of docs) {
          const id = options?.keepId && typeof raw._id === "string" ? raw._id : `item-${seq++}`;
          const item: MockLiveItem = {
            id,
            name: String(raw.name ?? id),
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
      },
    ),
    updateEmbeddedDocuments: vi.fn(async (_type: string, patches: Record<string, unknown>[]) => {
      for (const p of patches) {
        const target = itemsList.find((i) => i.id === p._id);
        if (!target) continue;
        for (const [k, v] of Object.entries(p)) {
          if (k === "_id") continue;
          setByPathWithDelete(target as unknown as Record<string, unknown>, k, v);
        }
      }
    }),
    deleteEmbeddedDocuments: vi.fn(async (_type: string, ids: string[]) => {
      const delSet = new Set(ids);
      for (let i = itemsList.length - 1; i >= 0; i -= 1) {
        if (delSet.has(itemsList[i]!.id)) itemsList.splice(i, 1);
      }
    }),
  };
  return { actor, itemsList, flags };
}

function makeHubRuntime(isGM = false) {
  return {
    CONST: { DICE_ROLL_MODES: { BLIND: "blindroll" } },
    game: {
      user: { id: isGM ? "gm-1" : "player-1", isGM },
      users: [
        { id: "gm-1", isGM: true },
        { id: "player-1", isGM: false },
      ],
      actors: [],
    },
    ui: { notifications: { warn: vi.fn() } },
    ChatMessage: { create: vi.fn(async (p: unknown) => p) },
  };
}

function makeHubSnapshot(overrides: Partial<SubsystemsHubActorSnapshot> = {}): SubsystemsHubActorSnapshot {
  return {
    actorId: "hub-hero",
    actorName: "Hub Hero",
    actorType: "character",
    totalCharacterLevel: 10,
    currentHp: 80,
    maxHp: 80,
    bab: 7,
    abilities: { str: 12, dex: 16, con: 16, int: 18, wis: 14, cha: 16 },
    saves: { fort: 6, ref: 6, will: 8 },
    baseSaves: { fort: 4, ref: 4, will: 6 },
    skillRanks: 10,
    classes: [{ slug: "fighter", name: "Fighter", level: 10 }],
    feats: [],
    items: [],
    activeConditions: [],
    ...overrides,
  };
}

describe("Wave B: 54-Class Builder, Prestige Commit, Live Subsystems Hub & Smart Rest", () => {
  let index: CompiledRuleIndex;

  beforeAll(() => {
    index = loadRealCompiledIndex();
  });

  describe("1. BUILDER_CLASSES 54-Class Expansion & Progression Accuracy Fixes", () => {
    it("contains all 54 PF1e classes (44 non-prestige + 10 prestige) with unique tags and exact RAW stats", () => {
      expect(BUILDER_CLASSES).toHaveLength(54);
      const tags = BUILDER_CLASSES.map((c) => c.tag);
      expect(new Set(tags).size).toBe(54);

      const nonPrestige = BUILDER_CLASSES.filter((c) => !c.isPrestige);
      const prestige = BUILDER_CLASSES.filter((c) => c.isPrestige === true);
      expect(nonPrestige).toHaveLength(44);
      expect(prestige).toHaveLength(10);

      // Verify all 18 newly added non-prestige classes
      const added18 = [
        "unchained_barbarian",
        "unchained_summoner",
        "antipaladin",
        "cavalier",
        "ninja",
        "samurai",
        "bloodrager",
        "hunter",
        "investigator",
        "shaman",
        "skald",
        "kineticist",
        "medium",
        "mesmerist",
        "occultist",
        "psychic",
        "spiritualist",
        "shifter",
      ];
      for (const tag of added18) {
        const cls = BUILDER_CLASSES.find((c) => c.tag === tag);
        expect(cls, `missing non-prestige class ${tag}`).toBeDefined();
        expect(cls!.baseFeatures.length).toBeGreaterThan(0);
      }

      // Spot-check exact Paizo 1PP RAW mechanics
      const antipaladin = BUILDER_CLASSES.find((c) => c.tag === "antipaladin")!;
      expect(antipaladin.hd).toBe(10);
      expect(antipaladin.babRate).toBe("high");
      expect(antipaladin.alignmentRequirement).toBe("CE");
      expect(antipaladin.spellcasting?.tradition).toBe("divine");

      const bloodrager = BUILDER_CLASSES.find((c) => c.tag === "bloodrager")!;
      expect(bloodrager.hd).toBe(10);
      expect(bloodrager.babRate).toBe("high");
      expect(bloodrager.spellcasting?.progression).toBe("low4");

      const investigator = BUILDER_CLASSES.find((c) => c.tag === "investigator")!;
      expect(investigator.spellcasting?.tradition).toBe("extracts");
      expect(investigator.goodSaves).toEqual({ fort: false, ref: true, will: true });

      const psychic = BUILDER_CLASSES.find((c) => c.tag === "psychic")!;
      expect(psychic.hd).toBe(6);
      expect(psychic.babRate).toBe("low");
      expect(psychic.spellcasting?.tradition).toBe("psychic");
      expect(psychic.spellcasting?.progression).toBe("full9-spont");

      const kineticist = BUILDER_CLASSES.find((c) => c.tag === "kineticist")!;
      expect(kineticist.hd).toBe(8);
      expect(kineticist.isTouchAttacker).toBe(true);
      expect(kineticist.spellcasting).toBeNull();

      const shifter = BUILDER_CLASSES.find((c) => c.tag === "shifter")!;
      expect(shifter.hd).toBe(10);
      expect(shifter.babRate).toBe("high");
      expect(shifter.alignmentRequirement).toBe("neutral");

      // Verify all 10 Prestige Classes and exact spellcasting advancement rules
      const expectedPrCs = [
        "arcane_trickster",
        "assassin",
        "dragon_disciple",
        "duelist",
        "eldritch_knight",
        "hellknight",
        "horizon_walker",
        "mystic_theurge",
        "shadowdancer",
        "stalwart_defender",
      ];
      for (const pTag of expectedPrCs) {
        const prc = BUILDER_CLASSES.find((c) => c.tag === pTag);
        expect(prc, `missing prestige class ${pTag}`).toBeDefined();
        expect(prc!.isPrestige).toBe(true);
        expect(prc!.category).toBe("prestige");
        expect(prc!.maxLevels).toBe(10);
        expect(prc!.prestigePrereqs).toBeDefined();
      }

      const at = BUILDER_CLASSES.find((c) => c.tag === "arcane_trickster")!;
      expect(at.spellcastingAdvancement?.advancingLevels).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(at.spellcastingAdvancement?.skippedLevels).toEqual([]);

      const ek = BUILDER_CLASSES.find((c) => c.tag === "eldritch_knight")!;
      expect(ek.spellcastingAdvancement?.advancingLevels).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(ek.spellcastingAdvancement?.skippedLevels).toEqual([1]);

      const dd = BUILDER_CLASSES.find((c) => c.tag === "dragon_disciple")!;
      expect(dd.spellcastingAdvancement?.advancingLevels).toEqual([2, 3, 4, 6, 7, 8, 10]);
      expect(dd.spellcastingAdvancement?.skippedLevels).toEqual([1, 5, 9]);

      const mt = BUILDER_CLASSES.find((c) => c.tag === "mystic_theurge")!;
      expect(mt.spellcastingAdvancement?.mode).toBe("dual_arcane_divine");
      expect(mt.spellcastingAdvancement?.advancingLevels).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    it("fixes Unchained Monk L3 Ki Pool, Unchained Rogue L3 Danger Sense, Slayer L14 Quarry, and Vigilante Avenger vs Stalker BAB", () => {
      const uMonk = BUILDER_CLASSES.find((c) => c.tag === "unchained_monk")!;
      const kiPool = uMonk.baseFeatures.find((f) => f.name === "Ki Pool");
      expect(kiPool?.minLevel).toBe(3);

      const uRogue = BUILDER_CLASSES.find((c) => c.tag === "unchained_rogue")!;
      const dangerSense = uRogue.baseFeatures.find((f) => f.name === "Danger Sense");
      expect(dangerSense?.featureTag).toBe("class_feature:unchained_rogue:danger_sense");
      expect(dangerSense?.minLevel).toBe(3);

      const slayer = BUILDER_CLASSES.find((c) => c.tag === "slayer")!;
      const quarry = slayer.baseFeatures.find((f) => f.name === "Quarry");
      expect(quarry?.minLevel).toBe(14);

      // Vigilante Stalker (default: 3/4 BAB + Hidden Strike) vs Avenger (full BAB)
      let vigState = createCharacterBuilderState({
        name: "Masked Hero",
        raceId: "human",
        primaryClassTag: "vigilante",
        level: 10,
        baseAbilities: { str: 14, dex: 16, con: 14, int: 10, wis: 10, cha: 12 },
        index,
      });
      const stalkerCtx = prepareCharacterBuilderContext(vigState, index);
      expect(stalkerCtx.hasVigilante).toBe(true);
      expect(stalkerCtx.vigilanteSpecialization).toBe("stalker");
      expect(stalkerCtx.summary.bab).toBe(7);
      expect(stalkerCtx.summary.activeClassFeatures.some((f) => /Hidden Strike/i.test(f))).toBe(true);

      vigState = setVigilanteSpecialization(vigState, "avenger");
      const avengerCtx = prepareCharacterBuilderContext(vigState, index);
      expect(avengerCtx.vigilanteSpecialization).toBe("avenger");
      expect(avengerCtx.summary.bab).toBe(10);
      expect(avengerCtx.summary.activeClassFeatures.some((f) => /Hidden Strike/i.test(f))).toBe(false);
    });
  });

  describe("2. Prestige Class Spellcasting Advancement, Pack Features & Unchained Tag Normalization on Commit", () => {
    it("normalizes all 4 Unchained class tags canonically and resolves Wave A packs/classes UUIDs", async () => {
      const pairs: Array<[string, string]> = [
        ["barbarianUnchained", "unchained_barbarian"],
        ["monkUnchained", "unchained_monk"],
        ["rogueUnchained", "unchained_rogue"],
        ["summonerUnchained", "unchained_summoner"],
      ];
      for (const [rawPackTag, canonical] of pairs) {
        expect(normalizeClassTag(rawPackTag)).toBe(canonical);
        expect(WAVE_A_CLASS_PACK_UUIDS[canonical]).toMatch(/^Compendium\.pf1-next\.classes\.Item\./);

        // Existing actor item using camelCase pack tag matches cleanly without creating a duplicate
        const { actor } = makeLiveMockActor({
          id: `uc-${canonical}`,
          items: [
            { id: "cls-existing", name: rawPackTag, type: "class", system: { tag: rawPackTag, level: 2 } },
          ],
        });
        const state = createCharacterBuilderState({
          name: `Hero ${canonical}`,
          raceId: "human",
          alignment: canonical === "unchained_monk" ? "LG" : "CN",
          primaryClassTag: canonical,
          level: 5,
          baseAbilities: { str: 14, dex: 14, con: 14, int: 10, wis: 12, cha: 12 },
          index,
        });
        const plan = planBuilderActorCommit(actor as never, state, { index });
        expect(plan.valid).toBe(true);
        expect(plan.summary.classesCreated).toBe(0);
        expect(plan.summary.classesUpdated).toBe(1);
        expect(plan.itemUpdates.some((u) => u._id === "cls-existing" && u["system.level"] === 5)).toBe(true);

        // Fresh actor gets creation request carrying exact Wave A UUID
        const { actor: freshActor } = makeLiveMockActor({ id: `fresh-${canonical}` });
        const freshPlan = planBuilderActorCommit(freshActor as never, state, { index });
        const clsReq = freshPlan.itemsToCreateRequests.find((r) => r.kind === "class");
        expect(clsReq?.tag).toBe(canonical);
        expect(clsReq?.uuid).toBe(WAVE_A_CLASS_PACK_UUIDS[canonical]);
      }
    });

    it("commits Eldritch Knight (9/10 skipping L1), Arcane Trickster (10/10), Dragon Disciple (7/10 skipping L1/5/9), and dual Mystic Theurge (10/10) onto bound spellbooks & materializes Wave A class abilities", async () => {
      // 1. Eldritch Knight 5 (skipping L1 -> +4 CL/classOffset) on embedded Wizard spellcasting profile
      let ekState = createCharacterBuilderState({
        name: "EK Hero",
        raceId: "human",
        baseAbilities: { str: 14, dex: 12, con: 14, int: 16, wis: 10, cha: 8 },
        index,
      });
      ekState = selectClass(ekState, "fighter", 1, { mode: "replace", index });
      ekState = selectClass(ekState, "wizard", 5, { mode: "set", index });
      ekState = setPrestigeClassLevel(ekState, "eldritch_knight", 5);
      ekState = setPrestigeCastingTarget(ekState, "eldritch_knight", "wizard");

      expect(computePrestigeSpellbookAdvancements(ekState)).toEqual({ wizard: 4 });

      const { actor: ekActor, itemsList: ekItems } = makeLiveMockActor({
        id: "ek-actor",
        items: [
          {
            id: "sc-wizard",
            name: "Wizard Spellcasting",
            type: "spellcasting",
            system: { identifier: "primary", class: "wizard", classOffset: "", cl: { formula: "" } },
          },
        ],
      });
      const ekOutcome = await applyBuilderCommitToLiveActor(ekActor as never, ekState, { index });
      expect(ekOutcome.applied).toBe(true);
      expect(ekOutcome.summary.spellbooksAdvanced).toBe(1);
      expect(ekOutcome.summary.classAbilitiesCreated).toBe(2); // L1 Bonus Combat Feat (EK) + Diverse Training; L10 Spell Critical NOT yet unlocked!
      const scWizard = ekItems.find((i) => i.id === "sc-wizard")!;
      expect(scWizard.system.classOffset).toBe("4");
      expect((scWizard.system.cl as { formula: string }).formula).toBe("4");
      expect(ekItems.some((i) => i.name === "Diverse Training" && i.system.subType === "classFeat")).toBe(true);
      expect(ekItems.some((i) => i.name === "Spell Critical")).toBe(false);

      // Rollback cleanly restores embedded spellbook formula & removes created prestige abilities
      const ekUndo = await rollbackLastBuilderCommit(ekActor as never);
      expect(ekUndo.restored).toBe(true);
      expect(scWizard.system.classOffset).toBe("");
      expect((scWizard.system.cl as { formula: string }).formula).toBe("");
      expect(ekItems.some((i) => i.name === "Diverse Training")).toBe(false);

      // Prestigious Spellcaster recovers EK dead L1 (+5 total at EK 5)
      let ekPs = pickFeat(ekState, "feat:favored_prestige_class", { index });
      ekPs = pickFeat(ekPs, "feat:prestigious_spellcaster", { index });
      ekPs = setFavoredPrestigeClass(ekPs, "eldritch_knight");
      ekPs = setPrestigiousSpellcasterCount(ekPs, 1);
      expect(computePrestigeSpellbookAdvancements(ekPs)).toEqual({ wizard: 5 });

      // 2. Arcane Trickster 5 (10/10 -> +5)
      let atState = createCharacterBuilderState({
        name: "AT Hero",
        raceId: "human",
        alignment: "CG",
        baseAbilities: { str: 10, dex: 16, con: 12, int: 16, wis: 10, cha: 10 },
        index,
      });
      atState = selectClass(atState, "rogue", 3, { mode: "replace", index });
      atState = selectClass(atState, "wizard", 3, { mode: "set", index });
      atState = allocateSkillRanks(atState, { disable_device: 4, escape_artist: 4, knowledge_arcana: 4 });
      atState = setPrestigeClassLevel(atState, "arcane_trickster", 5);
      atState = setPrestigeCastingTarget(atState, "arcane_trickster", "wizard");
      expect(computePrestigeSpellbookAdvancements(atState)).toEqual({ wizard: 5 });

      // 3. Dragon Disciple 8 (7/10 skipping L1, L5, L9 -> 6 advancing levels at L8, 7 at L10)
      let ddState = createCharacterBuilderState({
        name: "DD Hero",
        raceId: "human",
        baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 16 },
        index,
      });
      ddState = selectClass(ddState, "sorcerer", 5, { mode: "replace", index });
      ddState = setPrestigeClassLevel(ddState, "dragon_disciple", 8);
      ddState = setPrestigeCastingTarget(ddState, "dragon_disciple", "sorcerer");
      expect(computePrestigeSpellbookAdvancements(ddState)).toEqual({ sorcerer: 6 });
      const dd10 = setPrestigeClassLevel(ddState, "dragon_disciple", 10);
      expect(computePrestigeSpellbookAdvancements(dd10)).toEqual({ sorcerer: 7 });

      // 4. Mystic Theurge 5 (10/10 DUAL arcane + divine -> +5 on BOTH Wizard AND Cleric spellbooks!)
      let mtState = createCharacterBuilderState({
        name: "Theurge Hero",
        raceId: "human",
        baseAbilities: { str: 8, dex: 10, con: 12, int: 16, wis: 16, cha: 10 },
        index,
      });
      mtState = selectClass(mtState, "wizard", 3, { mode: "replace", index });
      mtState = selectClass(mtState, "cleric", 3, { mode: "set", index });
      mtState = allocateSkillRanks(mtState, { knowledge_arcana: 3, knowledge_religion: 3 });
      mtState = setPrestigeClassLevel(mtState, "mystic_theurge", 5);
      mtState = setPrestigeCastingTarget(mtState, "mystic_theurge", "wizard,cleric");
      expect(computePrestigeSpellbookAdvancements(mtState)).toEqual({ wizard: 5, cleric: 5 });

      const { actor: mtActor, itemsList: mtItems } = makeLiveMockActor({
        id: "mt-actor",
        items: [
          {
            id: "sc-arc",
            name: "Wizard Spells",
            type: "spellcasting",
            system: { identifier: "primary", class: "wizard", classOffset: "", cl: { formula: "" } },
          },
          {
            id: "sc-div",
            name: "Cleric Spells",
            type: "spellcasting",
            system: { identifier: "secondary", class: "cleric", classOffset: "", cl: { formula: "" } },
          },
        ],
      });
      const mtOutcome = await applyBuilderCommitToLiveActor(mtActor as never, mtState, { index });
      expect(mtOutcome.applied).toBe(true);
      expect(mtOutcome.summary.spellbooksAdvanced).toBe(2);
      const scArc = mtItems.find((i) => i.id === "sc-arc")!;
      const scDiv = mtItems.find((i) => i.id === "sc-div")!;
      expect(scArc.system.classOffset).toBe("5");
      expect((scArc.system.cl as { formula: string }).formula).toBe("5");
      expect(scDiv.system.classOffset).toBe("5");
      expect((scDiv.system.cl as { formula: string }).formula).toBe("5");
      expect(mtItems.some((i) => i.name === "Combined Spells")).toBe(true);

      // 5. Legacy actor.system.attributes.spells.spellbooks fallback (no embedded spellcasting items)
      const { actor: legacyMtActor } = makeLiveMockActor({
        id: "mt-legacy",
        spellbooks: {
          primary: { inUse: true, class: "wizard" },
          secondary: { inUse: true, class: "cleric" },
        },
      });
      const legacyMtOutcome = await applyBuilderCommitToLiveActor(legacyMtActor as never, mtState, { index });
      expect(legacyMtOutcome.applied).toBe(true);
      expect(legacyMtOutcome.summary.spellbooksAdvanced).toBe(2);
      const legacyBooks = (legacyMtActor.system as {
        attributes: { spells: { spellbooks: Record<string, { classOffset?: string; cl?: { formula?: string } }> } };
      }).attributes.spells.spellbooks;
      expect(legacyBooks.primary?.classOffset).toBe("5");
      expect(legacyBooks.primary?.cl?.formula).toBe("5");
      expect(legacyBooks.secondary?.classOffset).toBe("5");
      expect(legacyBooks.secondary?.cl?.formula).toBe("5");

      // 6. All 10 Prestige classes have Wave A pack UUIDs + manifest entries
      for (const pId of Object.keys(PRESTIGE_CLASS_ABILITIES_MANIFEST)) {
        expect(WAVE_A_CLASS_PACK_UUIDS[pId]).toMatch(/^Compendium\.pf1-next\.classes\.Item\./);
        expect(PRESTIGE_CLASS_ABILITIES_MANIFEST[pId]!.length).toBeGreaterThan(0);
      }
    });
  });

  describe("3. Live Subsystems Hub + Smart Rest Integration (Kineticist, Medium, Psychic, Companions)", () => {
    it("syncs Kineticist Burn to flags['pf1-next'].subsystemsHub.kineticist, raises nonlethal floor without lowering higher NL, and clears Burn + internal buffer on 8h Smart Rest", async () => {
      // Pure helper guard: never lowers existing higher nonlethal
      expect(computeKineticistNonlethalFloorUpdate(0, 2, 10, 0)).toBe(20);
      expect(computeKineticistNonlethalFloorUpdate(35, 2, 10, 0)).toBe(35);
      expect(computeKineticistNonlethalFloorUpdate(35, 0, 10, 2)).toBe(15);

      const { actor, flags } = makeLiveMockActor({
        id: "kin-live",
        name: "Pyra",
        level: 10,
        hp: 85,
        maxHp: 85,
        nonlethal: 0,
        abilities: { con: 18 },
        items: [{ id: "c-kin", name: "Kineticist", type: "class", system: { tag: "kineticist", level: 10 } }],
      });
      const app = new AltSubsystemsHubAppPF({ actor, runtime: makeHubRuntime(false) });

      // Accept 2 burn -> nonlethal floor immediately jumps to 2 * 10 = 20
      const accepted = await app.dispatchAction({
        type: "kineticistAcceptBurn",
        gatherMode: "none",
        rawInfusionBurn: 4, // L10 Infusion Spec reduces by 2 -> net 2 burn
        internalBufferSpent: 1, // spends 1 internal buffer -> net 1 burn (wait: let's test rawInfusionBurn 5 - 2 spec - 1 buf = 2 net burn)
      });
      // L10 Infusion Spec = 2 -> 4 - 2 - 1 = 1 burn -> NL 10
      expect(accepted?.ok).toBe(true);
      const hubFlag = flags["pf1-next"]?.subsystemsHub as {
        kineticist?: { burn: number; internalBufferSpent: number; nonlethalFloor: number };
      };
      expect(hubFlag.kineticist?.burn).toBe(1);
      expect(hubFlag.kineticist?.internalBufferSpent).toBe(1);
      expect(hubFlag.kineticist?.nonlethalFloor).toBe(10);
      expect((actor.system as { attributes: { hp: { nonlethal: number } } }).attributes.hp.nonlethal).toBe(10);

      // Simulate existing higher combat nonlethal (28) then accept another 1 burn (total burn 2 -> floor 20 < 28): MUST NOT lower 28!
      (actor.system as { attributes: { hp: { nonlethal: number } } }).attributes.hp.nonlethal = 28;
      const accepted2 = await app.dispatchAction({
        type: "kineticistAcceptBurn",
        gatherMode: "none",
        rawInfusionBurn: 3, // 3 - 2 spec = 1 net burn -> total burn 2 (floor 20)
        internalBufferSpent: 0,
      });
      expect(accepted2?.ok).toBe(true);
      expect((actor.system as { attributes: { hp: { nonlethal: number } } }).attributes.hp.nonlethal).toBe(28);

      // Smart Rest integration: detectKineticistBurn reads subsystemsHub.kineticist.burn
      expect(detectKineticistBurn(actor as never)).toEqual({ burnPoints: 2, burnNonlethal: 20, hd: 10 });

      // Short rest (< 8h): heals only ordinary nonlethal (8), NEVER clears burn or internal buffer!
      const shortRest = computeRawRestRecoveryPlan(actor as never, {
        hours: 2,
        restoreHealth: true,
        restoreDailyUses: true,
      });
      expect(shortRest.clearKineticistBurn).toBe(false);
      expect(shortRest.nextNonlethalHp).toBe(20); // 28 - 8 ordinary = 20 burn floor remains!
      expect(shortRest.subsystemsHubReset.hasAnyReset).toBe(false);
      expect(shortRest.subsystemsHubReset.flagPatch).toEqual({});

      // Full 8h Smart Rest: clears all burn, clears nonlethal, and resets internalBufferSpent = 0!
      const fullRest = computeRawRestRecoveryPlan(actor as never, {
        hours: 8,
        restoreHealth: true,
        restoreDailyUses: true,
      });
      expect(fullRest.clearKineticistBurn).toBe(true);
      expect(fullRest.nextNonlethalHp).toBe(0);
      expect(fullRest.subsystemsHubReset.resetKineticist).toBe(true);
      expect(fullRest.subsystemsHubReset.kineticistBurnCleared).toBe(2);
      expect(fullRest.subsystemsHubReset.flagPatch["flags.pf1-next.subsystemsHub.kineticist.burn"]).toBe(0);
      expect(fullRest.subsystemsHubReset.flagPatch["flags.pf1-next.subsystemsHub.kineticist.internalBufferSpent"]).toBe(0);
      expect(fullRest.subsystemsHubReset.flagPatch["flags.pf1-next.subsystemsHub.occult.kineticistCurrentBurn"]).toBe(0);
    });

    it("persists Medium Spirit selector, Influence 0-5 with NPC lock at 5, Spirit Surge trigger, and resets cleanly on Smart Rest", async () => {
      expect(mediumSpiritSurgeDie(1)).toBe("1d6");
      expect(mediumSpiritSurgeDie(10)).toBe("1d8");
      expect(mediumSpiritSurgeDie(20)).toBe("1d10");

      const { actor, flags } = makeLiveMockActor({
        id: "med-live",
        name: "Channeler",
        level: 10,
        items: [{ id: "c-med", name: "Medium", type: "class", system: { tag: "medium", level: 10 } }],
      });
      const app = new AltSubsystemsHubAppPF({ actor, runtime: makeHubRuntime(false) });

      // Select Guardian spirit
      const setSpirit = await app.dispatchAction({
        type: "mediumAdjustInfluence",
        spirit: "guardian",
        apply: false,
      });
      expect(setSpirit?.ok).toBe(true);
      let hub = flags["pf1-next"]?.subsystemsHub as {
        medium?: { spirit: string; influence: number; npcTakeoverLocked: boolean; spiritSurgesUsed: number; surgeDie: string };
      };
      expect(hub.medium?.spirit).toBe("guardian");
      expect(hub.medium?.influence).toBe(1);
      expect(hub.medium?.surgeDie).toBe("1d8");

      // Trigger Spirit Surge repeatedly up to 5/5 NPC lock
      for (let expected = 2; expected <= 5; expected += 1) {
        const surge = await app.dispatchAction({ type: "mediumSpiritSurge" });
        expect(surge?.ok).toBe(true);
        hub = flags["pf1-next"]?.subsystemsHub as typeof hub;
        expect(hub.medium?.influence).toBe(expected);
      }
      expect(hub.medium?.npcTakeoverLocked).toBe(true);
      expect(hub.medium?.spiritSurgesUsed).toBe(4);

      // Additional Spirit Surge blocked while NPC locked at 5/5
      const blockedSurge = await app.dispatchAction({ type: "mediumSpiritSurge" });
      expect(blockedSurge?.ok).toBe(false);
      expect(blockedSurge?.error).toBe("medium_npc_takeover_locked");

      // Smart Rest 8h resets Medium influence to 0, clears NPC lock & surges
      const summary = buildSmartRestSummary(actor as never, { hours: 8 });
      expect(summary.dirtyResources.hasDirtyDailyUses).toBe(true);

      const restPatch = buildSubsystemsHubRestPatch(actor as never, { hours: 8, restoreDailyUses: true });
      expect(restPatch.resetMedium).toBe(true);
      expect(restPatch.flagPatch["flags.pf1-next.subsystemsHub.medium.influence"]).toBe(0);
      expect(restPatch.flagPatch["flags.pf1-next.subsystemsHub.medium.npcTakeoverLocked"]).toBe(false);
      expect(restPatch.flagPatch["flags.pf1-next.subsystemsHub.medium.spiritSurgesUsed"]).toBe(0);
      expect(restPatch.flagPatch["flags.pf1-next.subsystemsHub.occult.mediumCurrentInfluence"]).toBe(0);
    });

    it("persists Psychic Phrenic Pool, Amplification selector, Centered/Logical/Intuitive toggles, and recovers on Smart Rest", async () => {
      const { actor, flags } = makeLiveMockActor({
        id: "psy-live",
        name: "Mindweaver",
        level: 8,
        abilities: { int: 18, wis: 14, cha: 16 },
        items: [{ id: "c-psy", name: "Psychic", type: "class", system: { tag: "psychic", level: 8 } }],
      });
      const app = new AltSubsystemsHubAppPF({ actor, runtime: makeHubRuntime(false) });

      // Select Focused Force amplification and toggle Centered + Logical + Intuitive
      await app.dispatchAction({
        type: "psychicSpendPhrenic",
        amplification: "focused_force",
        centered: true,
        hasLogicalSpell: true,
        hasIntuitiveSpell: true,
        points: 0,
        apply: false,
      });
      const spent = await app.dispatchAction({
        type: "psychicSpendPhrenic",
        amplification: "focused_force",
        points: 1,
      });
      expect(spent?.ok).toBe(true);

      const hub = flags["pf1-next"]?.subsystemsHub as {
        psychic?: {
          centered: boolean;
          logicalSpell: boolean;
          intuitiveSpell: boolean;
          phrenicPoolMax: number;
          phrenicPoolRemaining: number;
          phrenicPriorSpent: number;
          selectedAmplification: string;
        };
      };
      // L8 Psychic +3 CHA -> max phrenic = floor(8/2) + 3 = 7, spent 1 -> 6 remaining
      expect(hub.psychic?.centered).toBe(true);
      expect(hub.psychic?.logicalSpell).toBe(true);
      expect(hub.psychic?.intuitiveSpell).toBe(true);
      expect(hub.psychic?.selectedAmplification).toBe("focused_force");
      expect(hub.psychic?.phrenicPoolMax).toBe(7);
      expect(hub.psychic?.phrenicPoolRemaining).toBe(6);
      expect(hub.psychic?.phrenicPriorSpent).toBe(1);

      // Major amplification blocked below L11
      const blockedMajor = await app.dispatchAction({
        type: "psychicSpendPhrenic",
        amplification: "dispelling_pulse",
        points: 2,
      });
      expect(blockedMajor?.ok).toBe(false);
      expect(blockedMajor?.error).toContain("major_phrenic_amplification_requires_level_11");

      // Smart Rest 8h recovers Phrenic Pool to max (7)
      const restPatch = buildSubsystemsHubRestPatch(actor as never, { hours: 8, restoreDailyUses: true });
      expect(restPatch.resetPsychic).toBe(true);
      expect(restPatch.psychicPhrenicRestored).toBe(1);
      expect(restPatch.flagPatch["flags.pf1-next.subsystemsHub.psychic.phrenicPriorSpent"]).toBe(0);
      expect(restPatch.flagPatch["flags.pf1-next.subsystemsHub.psychic.phrenicPoolRemaining"]).toBe(7);
      expect(restPatch.flagPatch["flags.pf1-next.subsystemsHub.occult.psychicPriorPhrenicSpent"]).toBe(0);
    });

    it("builds Spiritualist Phantom & Shadowdancer Shadow Companion view models with strict progressive disclosure", () => {
      // Non-occult Fighter: progressive disclosure hides Phantom & Shadow cards when showAllTabs is false
      const fighter = makeHubSnapshot();
      const fighterState = createSubsystemsHubState(fighter);
      const fighterCtx = prepareSubsystemsHubContext(fighter, fighterState, { authorized: true });
      expect(fighterCtx.companions?.showPhantomCard).toBe(false);
      expect(fighterCtx.companions?.showShadowCompanionCard).toBe(false);

      // Spiritualist L8: Ectoplasmic vs Incorporeal vs Harbored (Shared Consciousness)
      const spiritualist = makeHubSnapshot({
        totalCharacterLevel: 8,
        classes: [{ slug: "spiritualist", name: "Spiritualist", level: 8 }],
      });
      expect(detectRecommendedSubsystemTabs(spiritualist)).toContain("companions");

      let spState = createSubsystemsHubState(spiritualist);
      let spCtx = prepareSubsystemsHubContext(spiritualist, spState, { authorized: true });
      expect(spCtx.companions?.showPhantomCard).toBe(true);
      expect(spCtx.companions?.phantomEmotionalFocusOptions).toHaveLength(PHANTOM_EMOTIONAL_FOCI.length);
      expect(spCtx.companions?.phantom.hasPhantom).toBe(true);
      expect(spCtx.companions?.phantom.isIncorporeal).toBe(false);
      expect(spCtx.companions?.phantom.drSlashing).toBe(5);
      expect(spCtx.companions?.phantom.naturalArmorBonus).toBe(8);

      // Switch to Incorporeal manifestation + Despair focus
      spState = dispatchSubsystemsHubAction(
        spState,
        { type: "updateCompanionConfig", phantomEmotionalFocus: "despair", phantomManifestation: "incorporeal" },
        spiritualist,
      ).state;
      spCtx = prepareSubsystemsHubContext(spiritualist, spState, { authorized: true });
      expect(spCtx.companions?.phantomEmotionalFocus).toBe("despair");
      expect(spCtx.companions?.phantom.isIncorporeal).toBe(true);
      expect(spCtx.companions?.phantom.deflectionAcBonus).toBeGreaterThanOrEqual(1);
      expect(spCtx.companions?.phantom.naturalArmorBonus).toBe(0);

      // Switch to Harbored -> Shared Consciousness active (+4 Will vs mind-affecting)
      spState = dispatchSubsystemsHubAction(
        spState,
        { type: "updateCompanionConfig", phantomManifestation: "harbored" },
        spiritualist,
      ).state;
      spCtx = prepareSubsystemsHubContext(spiritualist, spState, { authorized: true });
      expect(spCtx.companions?.phantom.sharedConsciousnessActive).toBe(true);
      expect(spCtx.companions?.phantom.sharedConsciousnessWillBonus).toBe(4);

      // Shadowdancer L3 (Total L8, 86 max HP): auto-recommended Companions tab, 1/2 master HP (43), 1d6 Str touch
      const shadowdancer = makeHubSnapshot({
        totalCharacterLevel: 8,
        maxHp: 86,
        currentHp: 86,
        bab: 6,
        baseSaves: { fort: 3, ref: 6, will: 3 },
        classes: [
          { slug: "rogue", name: "Rogue", level: 5 },
          { slug: "shadowdancer", name: "Shadowdancer", level: 3 },
        ],
      });
      expect(detectRecommendedSubsystemTabs(shadowdancer)).toContain("companions");
      const sdState = createSubsystemsHubState(shadowdancer);
      const sdCtx = prepareSubsystemsHubContext(shadowdancer, sdState, { authorized: true });
      expect(sdCtx.companions?.showShadowCompanionCard).toBe(true);
      expect(sdCtx.companions?.hasShadowCompanion).toBe(true);
      expect(sdCtx.companions?.shadowMasterHd).toBe(8);
      expect(sdCtx.companions?.shadowCompanion.maxHp).toBe(43);
      expect(sdCtx.companions?.shadowCompanion.strengthDamageDie).toBe("1d6");
      expect(sdCtx.companions?.shadowCompanion.isIncorporeal).toBe(true);
      expect(sdCtx.companions?.shadowCompanion.isUndead).toBe(true);
      expect(sdCtx.companions?.shadowCompanion.canCreateSpawn).toBe(false);

      // Persisted flag payload always preserves original_book_verified: false & strips loot
      const payload = buildSubsystemsHubFlagPayload(spState, spiritualist);
      expect(payload.original_book_verified).toBe(false);
      expect(payload.loot.lastOutcome).toBeNull();
    });
  });
});
