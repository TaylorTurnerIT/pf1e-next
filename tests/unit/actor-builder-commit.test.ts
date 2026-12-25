import { beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  applyBuilderCommitToLiveActor,
  planBuilderActorCommit,
  rollbackLastBuilderCommit,
  type BuilderItemResolutionRequest,
} from "../../module/ux-next/apps/actor-builder-commit-service";
import {
  allocateSkillRanks,
  createCharacterBuilderState,
  pickFeat,
  resolveChoiceSet,
  selectClass,
  selectRace,
  setAbilityScores,
  setCharacterIdentity,
  toggleArchetype,
  toggleBuilderSpell,
} from "../../module/ux-next/apps/character-builder";
import { createCompiledRuleIndex, type CompiledRuleIndex } from "../../module/rules/compiled-index";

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
  for (let i = 0; i < parts.length - 1; i++) {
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

function getByPath(root: unknown, dotPath: string): unknown {
  const parts = dotPath.split(".");
  let cur: unknown = root;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

interface MockItem {
  id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  flags: Record<string, Record<string, unknown>>;
  toObject: () => Record<string, unknown>;
}

interface MockActorOptions {
  id?: string;
  name?: string;
  isOwner?: boolean;
  alignment?: string;
  abilities?: Partial<Record<"str" | "dex" | "con" | "int" | "wis" | "cha", number>>;
  skills?: Record<string, unknown>;
  spellbooks?: Record<string, { inUse?: boolean }>;
  items?: Array<{
    id: string;
    name: string;
    type: string;
    system?: Record<string, unknown>;
    flags?: Record<string, Record<string, unknown>>;
  }>;
  flags?: Record<string, Record<string, unknown>>;
}

function makeLiveMockActor(opts: MockActorOptions = {}) {
  let idSeq = 1;
  const itemsList: MockItem[] = (opts.items ?? []).map((raw) => {
    const item: MockItem = {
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
    };
    return item;
  });

  const actorUpdatePatches: Array<Record<string, unknown>> = [];
  const createBatches: Array<Array<Record<string, unknown>>> = [];
  const updateBatches: Array<Array<Record<string, unknown>>> = [];
  const deleteBatches: Array<string[]> = [];

  const hooks = {
    failOnCreate: null as Error | null,
    failOnUpdateItems: null as Error | null,
    failOnDelete: null as Error | null,
    failOnActorUpdate: null as Error | null,
    failOnSetFlag: null as Error | null,
    createDelayMs: 0,
  };

  const ab = opts.abilities ?? {};
  const flags: Record<string, Record<string, unknown>> = structuredClone(opts.flags ?? {});

  const actor = {
    id: opts.id ?? `actor-${Math.random().toString(36).slice(2, 7)}`,
    uuid: `Actor.${opts.id ?? "test"}`,
    name: opts.name ?? "Unnamed Hero",
    isOwner: opts.isOwner ?? true,
    flags,
    system: {
      details: {
        alignment: opts.alignment ?? "tn",
        level: { value: 1 },
      },
      abilities: {
        str: { value: ab.str ?? 10 },
        dex: { value: ab.dex ?? 10 },
        con: { value: ab.con ?? 10 },
        int: { value: ab.int ?? 10 },
        wis: { value: ab.wis ?? 10 },
        cha: { value: ab.cha ?? 10 },
      },
      skills: structuredClone(opts.skills ?? {}),
      attributes: {
        spells: {
          spellbooks: structuredClone(opts.spellbooks ?? { primary: { inUse: true } }),
        },
      },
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
      if (hooks.failOnSetFlag) throw hooks.failOnSetFlag;
      flags[scope] ??= {};
      flags[scope]![key] = structuredClone(value);
    }),
    update: vi.fn(async (patch: Record<string, unknown>) => {
      actorUpdatePatches.push(structuredClone(patch));
      if (hooks.failOnActorUpdate) throw hooks.failOnActorUpdate;
      for (const [k, v] of Object.entries(patch)) {
        setByPathWithDelete(actor as unknown as Record<string, unknown>, k, v);
      }
    }),
    createEmbeddedDocuments: vi.fn(
      async (_type: string, data: Array<Record<string, unknown>>, options?: Record<string, unknown>) => {
        if (hooks.createDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, hooks.createDelayMs));
        }
        createBatches.push(structuredClone(data));
        if (hooks.failOnCreate) throw hooks.failOnCreate;
        const created: MockItem[] = [];
        for (const raw of data) {
          const id = options?.keepId && typeof raw._id === "string"
            ? raw._id
            : `item-${idSeq++}`;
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
      },
    ),
    updateEmbeddedDocuments: vi.fn(async (_type: string, updates: Array<Record<string, unknown>>) => {
      updateBatches.push(structuredClone(updates));
      if (hooks.failOnUpdateItems) throw hooks.failOnUpdateItems;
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
      deleteBatches.push([...ids]);
      if (hooks.failOnDelete) throw hooks.failOnDelete;
      for (const id of ids) {
        const idx = itemsList.findIndex((i) => i.id === id);
        if (idx >= 0) itemsList.splice(idx, 1);
      }
    }),
  };

  return {
    actor,
    itemsList,
    actorUpdatePatches,
    createBatches,
    updateBatches,
    deleteBatches,
    hooks,
  };
}

describe("actor-builder-commit-service", () => {
  let index: CompiledRuleIndex;

  beforeAll(() => {
    index = loadRealCompiledIndex();
  });

  it("commits Level 1 fresh character creation with non-double-counted base abilities, ChoiceSets under flags['pf1-next'].choices, skills, spells, and pluggable resolver", async () => {
    const { actor, itemsList, actorUpdatePatches } = makeLiveMockActor({
      id: "lvl1-hero",
      name: "Blank Sheet",
      skills: {
        knowledge: { subSkills: { nature: { rank: 3 } } },
        customLore: { rank: 2 },
      },
    });

    let state = createCharacterBuilderState({
      name: "Valeros",
      alignment: "N",
      raceId: "human",
      racialAbilityBonus: "str",
      primaryClassTag: "fighter",
      classLevels: { fighter: 1 },
      abilityGenMode: "point-buy",
      baseAbilities: { str: 15, dex: 14, con: 14, int: 10, wis: 10, cha: 8 },
      index,
    });
    state = pickFeat(state, "feat:weapon_focus", { index });
    const pick = state.selectedFeats[0]!;
    state = resolveChoiceSet(state, pick.pickId, "longsword", { pickId: pick.pickId, index });
    state = allocateSkillRanks(state, { perception: 1, disable_device: 1, knowledge_arcana: 1 });
    state = toggleBuilderSpell(state, "spell:shield");

    const resolverCalls: BuilderItemResolutionRequest[] = [];
    const resolveItemPayload = vi.fn((req: BuilderItemResolutionRequest) => {
      resolverCalls.push(req);
      if (req.kind === "feat") {
        return {
          name: req.name,
          type: "feat",
          system: { subType: "feat", tag: req.tag, description: { value: "<p>From Wave 2 resolver</p>" } },
          flags: {
            "pf1-next": { contentSource: "synthetic-compiled-index" },
            pf1: { shouldBeStripped: true },
          },
        };
      }
      return null; // Fall back cleanly to default payload builder
    });

    const outcome = await applyBuilderCommitToLiveActor(actor, state, {
      index,
      resolveItemPayload,
    });

    expect(outcome.applied).toBe(true);
    expect(outcome.rolledBack).toBe(false);
    expect(outcome.errors).toEqual([]);
    expect(outcome.summary.raceCreated).toBe(1);
    expect(outcome.summary.classesCreated).toBe(1);
    expect(outcome.summary.featsCreated).toBe(1);
    expect(outcome.summary.spellsCreated).toBe(1);
    expect(outcome.summary.skillsUpdated).toBe(3);
    expect(outcome.summary.choicesPersisted).toBeGreaterThanOrEqual(1);

    // Non-double-counting: base STR is 15 (NOT 17 with Human +2 flexible bonus!)
    expect(actor.system.abilities.str.value).toBe(15);
    expect(actor.system.details.alignment).toBe("tn");
    expect(actor.name).toBe("Valeros");

    // ChoiceSets persisted strictly under flags["pf1-next"].choices — ZERO writes to flags.pf1!
    expect(Object.values(actor.flags["pf1-next"]?.choices as Record<string, string>)).toContain("longsword");
    expect(actor.flags.pf1).toBeUndefined();
    for (const patch of actorUpdatePatches) {
      expect(Object.keys(patch).filter((k) => k.startsWith("flags.pf1."))).toEqual([]);
    }

    // Skill paths use canonical PF1e v14 camelCase & subSkills while preserving existing subskills/custom skills
    expect(getByPath(actor, "system.skills.perception.rank")).toBe(1);
    expect(getByPath(actor, "system.skills.disableDevice.rank")).toBe(1);
    expect(getByPath(actor, "system.skills.knowledge.subSkills.arcana.rank")).toBe(1);
    expect(getByPath(actor, "system.skills.knowledge.subSkills.nature.rank")).toBe(3);
    expect(getByPath(actor, "system.skills.customLore.rank")).toBe(2);

    // Pluggable resolver invoked for every created item; flags.pf1 stripped from resolved payload
    expect(resolverCalls.map((c) => c.kind).sort()).toEqual(["class", "feat", "race", "spell"]);
    const wfItem = itemsList.find((i) => i.type === "feat");
    expect(wfItem).toBeTruthy();
    expect(wfItem!.flags.pf1).toBeUndefined();
    expect(wfItem!.flags["pf1-next"]?.contentSource).toBe("synthetic-compiled-index");
    expect(wfItem!.flags["pf1-next"]?.original_book_verified).toBe(false);
    expect(wfItem!.flags["pf1-next"]?.choiceValue).toBe("longsword");

    const raceItem = itemsList.find((i) => i.type === "race");
    expect(Array.isArray(raceItem?.system.changes)).toBe(false);
    expect((raceItem?.system.changes as Record<string, { target: string; type: string; value: number }>)?.raceflex).toMatchObject({
      target: "str",
      type: "racial",
      value: 2,
    });
    expect(raceItem?.system.subType).toBeUndefined();

    const spellItem = itemsList.find((i) => i.type === "spell");
    expect(spellItem?.system.profile).toBe("primary");
    expect(spellItem?.system.spellbook).toBeUndefined();
    expect(spellItem?.system.tag).toBeUndefined();
    expect(spellItem?.system.subType).toBeUndefined();
    expect(String(spellItem?.system.school ?? "")).toMatch(/^[a-z]{3}$/);
    expect(spellItem?.system.preparation).toEqual({ value: 0, max: 0 });
    expect(spellItem?.flags["pf1-next"]?.original_book_verified).toBe(false);
  });

  it("handles Level 1 -> Level 2 single-class level-up without duplicating items or deleting custom items", async () => {
    const { actor, itemsList } = makeLiveMockActor({
      id: "lvlup-hero",
      name: "Seelah",
      alignment: "lg",
      abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 14 },
      items: [
        { id: "race-human", name: "Human", type: "race", system: { tag: "human" }, flags: { "pf1-next": { builderManaged: true, compiledId: "human" } } },
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 1 } },
        { id: "feat-pa", name: "Power Attack", type: "feat", system: { tag: "feat:power_attack" } },
        { id: "custom-boon", name: "DM Campaign Boon", type: "feat", system: { subType: "feat" } },
      ],
    });

    let state = createCharacterBuilderState({
      name: "Seelah",
      alignment: "LG",
      raceId: "human",
      racialAbilityBonus: "str",
      primaryClassTag: "fighter",
      classLevels: { fighter: 2 },
      abilityGenMode: "imported",
      baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 14 },
      index,
    });
    state = pickFeat(state, "feat:power_attack", { index });
    state = allocateSkillRanks(state, { perception: 2 });

    const outcome = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(outcome.applied).toBe(true);
    expect(outcome.summary.raceCreated).toBe(0);
    expect(outcome.summary.classesCreated).toBe(0);
    expect(outcome.summary.classesUpdated).toBe(1);
    expect(outcome.summary.featsCreated).toBe(0);
    expect(outcome.summary.featsSkipped).toBe(1);

    expect(itemsList.find((i) => i.id === "cls-ftr")?.system.level).toBe(2);
    expect(itemsList.find((i) => i.id === "custom-boon")).toBeTruthy();
    expect(itemsList.filter((i) => i.type === "feat")).toHaveLength(2);
  });

  it("commits multiclass Fighter 1 / Wizard 1 cleanly while keeping unrelated custom classes intact", async () => {
    const { actor, itemsList } = makeLiveMockActor({
      id: "multi-hero",
      name: "Alden",
      abilities: { str: 14, dex: 12, con: 12, int: 16, wis: 10, cha: 10 },
      items: [
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 1 } },
        { id: "cls-npc", name: "Aristocrat", type: "class", system: { tag: "aristocrat", level: 1 } },
      ],
    });

    const state = createCharacterBuilderState({
      name: "Alden",
      alignment: "NG",
      raceId: "elf",
      primaryClassTag: "fighter",
      classLevels: { fighter: 1, wizard: 1 },
      abilityGenMode: "imported",
      baseAbilities: { str: 14, dex: 12, con: 12, int: 16, wis: 10, cha: 10 },
      index,
    });

    const outcome = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(outcome.applied).toBe(true);
    expect(outcome.summary.classesCreated).toBe(1);
    expect(outcome.summary.classesUpdated).toBe(0);

    expect(itemsList.filter((i) => i.type === "class").map((c) => c.system.tag).sort()).toEqual([
      "aristocrat",
      "fighter",
      "wizard",
    ]);
  });

  it("deduplicates feats idempotently across repeated commits and strips prototype-pollution keys", async () => {
    const { actor, itemsList } = makeLiveMockActor({
      id: "idemp-hero",
      name: "Kyra",
      abilities: { str: 14, dex: 12, con: 12, int: 10, wis: 16, cha: 12 },
    });

    const rawChoices = Object.create(null) as Record<string, string>;
    rawChoices["__proto__"] = "polluted";
    rawChoices["constructor"] = "bad";
    rawChoices["prototype"] = "bad";

    let state = createCharacterBuilderState({
      name: "Kyra",
      alignment: "NG",
      raceId: "human",
      racialAbilityBonus: "wis",
      primaryClassTag: "fighter",
      classLevels: { fighter: 1 },
      abilityGenMode: "imported",
      baseAbilities: { str: 14, dex: 12, con: 12, int: 10, wis: 16, cha: 12 },
      choiceSelections: rawChoices,
      index,
    });
    state = pickFeat(state, "feat:power_attack", { index });
    state = toggleBuilderSpell(state, "spell:shield");

    const first = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(first.applied).toBe(true);
    expect(first.summary.featsCreated).toBe(1);
    expect(first.summary.spellsCreated).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const storedChoices = (actor.flags["pf1-next"]?.choices ?? {}) as Record<string, string>;
    expect(Object.prototype.hasOwnProperty.call(storedChoices, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(storedChoices, "constructor")).toBe(false);

    const second = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(second.applied).toBe(true);
    expect(second.summary.raceCreated).toBe(0);
    expect(second.summary.classesCreated).toBe(0);
    expect(second.summary.featsCreated).toBe(0);
    expect(second.summary.featsSkipped).toBe(1);
    expect(second.summary.spellsCreated).toBe(0);
    expect(second.summary.spellsSkipped).toBe(1);
    expect(itemsList.filter((i) => i.type === "feat")).toHaveLength(1);
    expect(itemsList.filter((i) => i.type === "spell")).toHaveLength(1);
    expect(itemsList.filter((i) => i.type === "race")).toHaveLength(1);
  });

  it("replaces builder-managed race when changed, but preserves non-builder-managed custom race with warning", async () => {
    const managed = makeLiveMockActor({
      id: "race-swap-managed",
      name: "Swapper",
      items: [
        { id: "r-old", name: "Human", type: "race", system: { tag: "human" }, flags: { "pf1-next": { builderManaged: true, compiledId: "human" } } },
      ],
    });
    const toElf = createCharacterBuilderState({
      name: "Swapper",
      raceId: "elf",
      primaryClassTag: "fighter",
      classLevels: { fighter: 1 },
      abilityGenMode: "imported",
      index,
    });
    const res1 = await applyBuilderCommitToLiveActor(managed.actor, toElf, { index });
    expect(res1.applied).toBe(true);
    expect(res1.summary.raceReplaced).toBe(1);
    expect(res1.summary.raceCreated).toBe(1);
    expect(managed.itemsList.filter((i) => i.type === "race").map((i) => i.name)).toEqual(["Elf"]);

    const manual = makeLiveMockActor({
      id: "race-swap-manual",
      name: "Dragonkin",
      items: [{ id: "r-custom", name: "Custom Dragonkin", type: "race", system: { tag: "dragonkin" } }],
    });
    const res2 = await applyBuilderCommitToLiveActor(manual.actor, toElf, { index });
    expect(res2.applied).toBe(true);
    expect(res2.summary.raceReplaced).toBe(0);
    expect(res2.summary.raceCreated).toBe(0);
    expect(res2.warnings.some((w) => w.includes("Custom Dragonkin"))).toBe(true);
    expect(manual.itemsList.filter((i) => i.type === "race").map((i) => i.name)).toEqual(["Custom Dragonkin"]);
  });

  it("skips negative, non-finite, and fractional skill ranks cleanly with warnings", () => {
    const { actor } = makeLiveMockActor({ id: "bad-skills", name: "Test" });
    const state = {
      ...createCharacterBuilderState({
        name: "Test",
        raceId: "human",
        racialAbilityBonus: "str",
        primaryClassTag: "fighter",
        classLevels: { fighter: 1 },
        abilityGenMode: "imported",
        index,
      }),
      skillRanks: {
        perception: 2,
        stealth: -1,
        acrobatics: 1.5,
        climb: Number.NaN,
      },
    };
    const plan = planBuilderActorCommit(actor, state, { index });
    expect(plan.skillUpdates).toEqual({ "system.skills.perception.rank": 2 });
    expect(plan.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("creates class item then syncs archetypes without lock re-entrancy violation, and supports full explicit rollback", async () => {
    const { actor, itemsList } = makeLiveMockActor({
      id: "arch-hero",
      name: "Bane",
      alignment: "tn",
      abilities: { str: 14, dex: 12, con: 14, int: 14, wis: 10, cha: 10 },
    });

    let state = createCharacterBuilderState({
      name: "Bane",
      alignment: "CN",
      raceId: "human",
      racialAbilityBonus: "int",
      primaryClassTag: "alchemist",
      classLevels: { alchemist: 1 },
      abilityGenMode: "imported",
      baseAbilities: { str: 14, dex: 12, con: 14, int: 16, wis: 10, cha: 10 },
      index,
    });
    state = toggleArchetype(state, "archetype:alchemist:grenadier", index);

    const outcome = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(outcome.applied).toBe(true);
    expect(outcome.summary.classesCreated).toBe(1);
    expect(outcome.summary.archetypesSynced).toBe(true);
    expect(actor.flags["pf1-next"]?.activeArchetypeIds).toEqual(["archetype:alchemist:grenadier"]);

    // Now roll back the full builder commit explicitly
    const undo = await rollbackLastBuilderCommit(actor);
    expect(undo.restored).toBe(true);
    expect(undo.summary.archetypeRolledBack).toBe(true);
    expect(undo.summary.deletedCount).toBeGreaterThanOrEqual(2);
    expect(itemsList).toHaveLength(0);
    expect(actor.name).toBe("Bane");
    expect(actor.system.details.alignment).toBe("tn");
    expect(actor.system.abilities.int.value).toBe(14);
    expect(actor.flags["pf1-next"]?.lastBuilderCommitBackup).toBeUndefined();
    expect(actor.flags["pf1-next"]?.buildPlan).toBeUndefined();
    expect(actor.flags["pf1-next"]?.choices).toBeUndefined();
  });

  it("automatically rolls back all created, updated, and deleted items when actor.update or updateEmbeddedDocuments fails midway", async () => {
    const { actor, itemsList, hooks } = makeLiveMockActor({
      id: "fail-mid",
      name: "Original Name",
      alignment: "ln",
      abilities: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
      skills: { perception: { rank: 1 } },
      items: [
        { id: "r-old", name: "Human", type: "race", system: { tag: "human" }, flags: { "pf1-next": { builderManaged: true, compiledId: "human" } } },
        { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 1 } },
      ],
    });

    let state = createCharacterBuilderState({
      name: "Updated Name",
      alignment: "CG",
      raceId: "elf",
      primaryClassTag: "fighter",
      classLevels: { fighter: 2 },
      abilityGenMode: "imported",
      baseAbilities: { str: 16, dex: 14, con: 12, int: 12, wis: 12, cha: 10 },
      index,
    });
    state = pickFeat(state, "feat:power_attack", { index });
    state = allocateSkillRanks(state, { perception: 2 });

    // 1. Fail on actor.update after creates + updates + deletes already ran
    hooks.failOnActorUpdate = new Error("DB write denied");
    const out1 = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(out1.applied).toBe(false);
    expect(out1.rolledBack).toBe(true);
    expect(out1.errors).toContain("DB write denied");

    expect(actor.name).toBe("Original Name");
    expect(actor.system.details.alignment).toBe("ln");
    expect(actor.system.abilities.str.value).toBe(12);
    expect(getByPath(actor, "system.skills.perception.rank")).toBe(1);
    expect(itemsList.find((i) => i.id === "cls-ftr")?.system.level).toBe(1);
    expect(itemsList.find((i) => i.id === "r-old")?.name).toBe("Human");
    expect(itemsList.find((i) => i.type === "feat")).toBeUndefined();
    expect(itemsList.find((i) => i.name === "Elf")).toBeUndefined();

    // 2. Fail on updateEmbeddedDocuments after createEmbeddedDocuments already ran
    hooks.failOnActorUpdate = null;
    hooks.failOnUpdateItems = new Error("Embedded update failed");
    const out2 = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(out2.applied).toBe(false);
    expect(out2.rolledBack).toBe(true);
    expect(out2.errors).toContain("Embedded update failed");
    expect(itemsList.find((i) => i.name === "Elf")).toBeUndefined();
    expect(itemsList.find((i) => i.type === "feat")).toBeUndefined();
    expect(itemsList.find((i) => i.id === "cls-ftr")?.system.level).toBe(1);
  });

  it("serializes concurrent double-commits with a per-actor FIFO lock so items are never double-created", async () => {
    const { actor, itemsList, hooks } = makeLiveMockActor({
      id: "lock-hero",
      name: "LockTest",
      abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    });
    hooks.createDelayMs = 20;

    let state = createCharacterBuilderState({
      name: "LockTest",
      alignment: "N",
      raceId: "human",
      racialAbilityBonus: "str",
      primaryClassTag: "fighter",
      classLevels: { fighter: 1 },
      abilityGenMode: "imported",
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      index,
    });
    state = pickFeat(state, "feat:power_attack", { index });
    state = toggleBuilderSpell(state, "spell:shield");

    const [first, second] = await Promise.all([
      applyBuilderCommitToLiveActor(actor, state, { index }),
      applyBuilderCommitToLiveActor(actor, state, { index }),
    ]);

    expect(first.applied).toBe(true);
    expect(second.applied).toBe(true);
    expect(itemsList.filter((i) => i.type === "race")).toHaveLength(1);
    expect(itemsList.filter((i) => i.type === "class")).toHaveLength(1);
    expect(itemsList.filter((i) => i.type === "feat")).toHaveLength(1);
    expect(itemsList.filter((i) => i.type === "spell")).toHaveLength(1);
  });

  it("aborts cleanly with zero mutations if resolveItemPayload throws before writing", async () => {
    const { actor, itemsList } = makeLiveMockActor({ id: "resolver-err", name: "Untouched" });
    const state = createCharacterBuilderState({
      name: "Changed",
      raceId: "human",
      racialAbilityBonus: "str",
      primaryClassTag: "fighter",
      classLevels: { fighter: 1 },
      abilityGenMode: "imported",
      index,
    });
    const res = await applyBuilderCommitToLiveActor(actor, state, {
      index,
      resolveItemPayload: () => {
        throw new Error("Pack lookup exploded");
      },
    });
    expect(res.applied).toBe(false);
    expect(res.rolledBack).toBe(false);
    expect(res.errors[0]).toContain("Pack lookup exploded");
    expect(actor.update).not.toHaveBeenCalled();
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(itemsList).toHaveLength(0);
    expect(actor.name).toBe("Untouched");
  });

  it("updates embedded PF1e v14 skill items without emitting system.skills.* in actor.update and rolls back cleanly (BC-01)", async () => {
    const { actor, itemsList, actorUpdatePatches } = makeLiveMockActor({
      id: "v14-skills",
      name: "Merisiel",
      items: [
        { id: "skl-per", name: "Perception", type: "skill", system: { identifier: "perception", rank: 1 } },
        { id: "skl-dev", name: "Disable Device", type: "skill", system: { identifier: "disableDevice" } },
        { id: "skl-kar", name: "Arcana", type: "skill", system: { identifier: "arcana", grouping: "knowledge", rank: 0 } },
        { id: "skl-kna", name: "Nature", type: "skill", system: { identifier: "nature", grouping: "knowledge", rank: 3 } },
      ],
    });

    let state = createCharacterBuilderState({
      name: "Merisiel",
      raceId: "elf",
      primaryClassTag: "fighter",
      classLevels: { fighter: 2 },
      abilityGenMode: "imported",
      index,
    });
    state = allocateSkillRanks(state, { perception: 2, disable_device: 1, knowledge_arcana: 1 });

    const outcome = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(outcome.applied).toBe(true);
    expect(outcome.summary.skillsUpdated).toBe(3);

    // ZERO system.skills.* keys emitted on actor.update!
    for (const patch of actorUpdatePatches) {
      expect(Object.keys(patch).filter((k) => k.startsWith("system.skills"))).toEqual([]);
    }
    expect(itemsList.find((i) => i.id === "skl-per")?.system.rank).toBe(2);
    expect(itemsList.find((i) => i.id === "skl-dev")?.system.rank).toBe(1);
    expect(itemsList.find((i) => i.id === "skl-kar")?.system.rank).toBe(1);
    expect(itemsList.find((i) => i.id === "skl-kna")?.system.rank).toBe(3);

    // Explicit rollback restores prior ranks AND deletes previously unset rank
    const undo = await rollbackLastBuilderCommit(actor);
    expect(undo.restored).toBe(true);
    expect(itemsList.find((i) => i.id === "skl-per")?.system.rank).toBe(1);
    expect(itemsList.find((i) => i.id === "skl-dev")?.system.rank).toBeUndefined();
    expect(itemsList.find((i) => i.id === "skl-kar")?.system.rank).toBe(0);
    expect(itemsList.find((i) => i.id === "skl-kna")?.system.rank).toBe(3);
  });

  it("deletes old builder-managed race BEFORE creating new race so RaceModel._preCreate auto-delete never breaks swap (BC-02)", async () => {
    const { actor, itemsList, createBatches, deleteBatches } = makeLiveMockActor({
      id: "precreate-race",
      name: "SwapperV14",
      items: [
        { id: "r-old", name: "Human", type: "race", system: { tag: "human" }, flags: { "pf1-next": { builderManaged: true, compiledId: "human" } } },
      ],
    });
    const opOrder: string[] = [];
    const origDelete = actor.deleteEmbeddedDocuments;
    const origCreate = actor.createEmbeddedDocuments;
    actor.deleteEmbeddedDocuments = vi.fn(async (type: string, ids: string[]) => {
      opOrder.push(`delete:${ids.join(",")}`);
      for (const id of ids) {
        if (!itemsList.some((i) => i.id === id)) throw new Error(`Document ${id} does not exist`);
      }
      return origDelete(type, ids);
    });
    actor.createEmbeddedDocuments = vi.fn(async (type: string, data: Array<Record<string, unknown>>, options?: Record<string, unknown>) => {
      opOrder.push(`create:${data.map((d) => String(d.type)).join(",")}`);
      // Simulate Foundry v14 RaceModel._preCreate auto-deleting any existing race still on actor
      if (data.some((d) => d.type === "race")) {
        const idx = itemsList.findIndex((i) => i.type === "race");
        if (idx >= 0) itemsList.splice(idx, 1);
      }
      return origCreate(type, data, options);
    });

    const state = createCharacterBuilderState({
      name: "SwapperV14",
      raceId: "elf",
      primaryClassTag: "fighter",
      classLevels: { fighter: 1 },
      abilityGenMode: "imported",
      index,
    });
    const res = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(res.applied).toBe(true);
    expect(res.rolledBack).toBe(false);
    expect(opOrder[0]).toBe("delete:r-old");
    expect(opOrder[1]).toContain("create:");
    expect(deleteBatches).toHaveLength(1);
    expect(createBatches).toHaveLength(1);
    expect(itemsList.filter((i) => i.type === "race").map((i) => i.name)).toEqual(["Elf"]);
  });

  it("removes newly added ChoiceSet keys on rollback without leaking merged keys and catches rollback DB errors (BC-04)", async () => {
    const { actor, hooks } = makeLiveMockActor({
      id: "choice-merge-rollback",
      name: "MergeTest",
      flags: {
        "pf1-next": {
          choices: { oldPick: "dagger" },
          buildPlan: { name: "MergeTest", oldKey: "keep" },
        },
      },
    });
    // Simulate recursive plain-object merge (Foundry v14 update semantics without ForcedReplacement)
    const recursiveMerge = (target: Record<string, unknown>, patch: Record<string, unknown>) => {
      for (const [dotPath, val] of Object.entries(patch)) {
        const parts = dotPath.split(".");
        let cur: Record<string, unknown> = target;
        for (let i = 0; i < parts.length - 1; i++) {
          const k = parts[i]!;
          if (!cur[k] || typeof cur[k] !== "object") cur[k] = {};
          cur = cur[k] as Record<string, unknown>;
        }
        const leaf = parts[parts.length - 1]!;
        if (leaf.startsWith("-=")) {
          delete cur[leaf.slice(2)];
        } else if (val && typeof val === "object" && !Array.isArray(val) && cur[leaf] && typeof cur[leaf] === "object") {
          Object.assign(cur[leaf] as Record<string, unknown>, structuredClone(val));
        } else {
          cur[leaf] = structuredClone(val);
        }
      }
    };
    actor.update = vi.fn(async (patch: Record<string, unknown>) => {
      if (hooks.failOnActorUpdate) throw hooks.failOnActorUpdate;
      recursiveMerge(actor as unknown as Record<string, unknown>, patch);
    });

    let state = createCharacterBuilderState({
      name: "MergeTest",
      raceId: "human",
      racialAbilityBonus: "str",
      primaryClassTag: "fighter",
      classLevels: { fighter: 1 },
      abilityGenMode: "imported",
      choiceSelections: { newPick: "longsword" },
      index,
    });
    state = pickFeat(state, "feat:weapon_focus", { index });
    const wf = state.selectedFeats[0]!;
    state = resolveChoiceSet(state, wf.pickId, "longsword", { pickId: wf.pickId, index });

    const commitRes = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(commitRes.applied).toBe(true);
    expect(Object.values(actor.flags["pf1-next"]?.choices as Record<string, string>)).toContain("longsword");
    expect((actor.flags["pf1-next"]?.choices as Record<string, string>).oldPick).toBe("dagger");
    expect(Object.keys(actor.flags["pf1-next"]?.choices as Record<string, string>).length).toBeGreaterThan(1);

    // DB failure during rollback returns { restored: false, error } instead of throwing unhandled rejection
    hooks.failOnActorUpdate = new Error("Rollback DB failure");
    const failedUndo = await rollbackLastBuilderCommit(actor);
    expect(failedUndo.restored).toBe(false);
    expect(failedUndo.error).toContain("Rollback DB failure");

    // Successful rollback removes added ChoiceSet keys while preserving prior key
    hooks.failOnActorUpdate = null;
    const undo = await rollbackLastBuilderCommit(actor);
    expect(undo.restored).toBe(true);
    expect(actor.flags["pf1-next"]?.choices).toEqual({ oldPick: "dagger" });
    expect(actor.flags["pf1-next"]?.buildPlan).toEqual({ name: "MergeTest", oldKey: "keep" });
  });

  it("rejects non-owner actors on both commit and rollback with zero mutations", async () => {
    const { actor, itemsList } = makeLiveMockActor({
      id: "ro-hero",
      name: "Locked",
      isOwner: false,
      flags: { "pf1-next": { lastBuilderCommitBackup: { snapshotId: "snap-1" } } },
    });

    const state = setCharacterIdentity(
      createCharacterBuilderState({
        name: "Hacked",
        raceId: "human",
        racialAbilityBonus: "str",
        primaryClassTag: "fighter",
        classLevels: { fighter: 1 },
        abilityGenMode: "imported",
        index,
      }),
      { name: "Hacked" },
    );

    const commitRes = await applyBuilderCommitToLiveActor(actor, state, { index });
    expect(commitRes.applied).toBe(false);
    expect(commitRes.rolledBack).toBe(false);
    expect(commitRes.errors[0]).toContain("Only the GM or owner");
    expect(actor.update).not.toHaveBeenCalled();
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(itemsList).toHaveLength(0);

    const undoRes = await rollbackLastBuilderCommit(actor);
    expect(undoRes.restored).toBe(false);
    expect(undoRes.error).toContain("Only the GM or owner");
    expect(actor.update).not.toHaveBeenCalled();
  });
});
