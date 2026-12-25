import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  BASE_CLASS_FEATURE_UNLOCKS,
  checkFeatPrerequisites,
  computeClassFeaturesForBuild,
  computeEffectiveFighterLevel,
  type ActorPrerequisiteState,
  type FeatDefinition,
} from "../../module/engine/prerequisite-dag";
import type { ArchetypeReplaceRule } from "../../module/engine/types";
import { createCompiledRuleIndex, type CompiledRuleIndex } from "../../module/rules/compiled-index";
import { applyBuilderCommitToLiveActor } from "../../module/ux-next/apps/actor-builder-commit-service";
import {
  createCharacterBuilderState,
  pickFeat,
  selectClass,
  selectRace,
  setAbilityScores,
  setCharacterIdentity,
} from "../../module/ux-next/apps/character-builder";
import { validateRuleElement } from "../../module/rules/index";
// @ts-expect-error -- ESM replay utility has no .d.ts declaration
import { parseBestiaryResistanceString } from "../../tools/statblock-replay/replay.mjs";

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

function makeBaseState(overrides: Partial<ActorPrerequisiteState> = {}): ActorPrerequisiteState {
  return {
    rulesetVariant: "paizo_1pp",
    characterLevel: 12,
    bab: 12,
    alignment: "NG",
    abilities: { str: 16, dex: 16, con: 16, int: 12, wis: 14, cha: 14 },
    classLevels: {},
    skillRanks: { "Knowledge (religion)": 12, "Perform (oratory)": 12, Acrobatics: 12 },
    ownedFeats: [],
    ...overrides,
  };
}

function makeMockLiveActor() {
  const items: Array<{
    id: string;
    name: string;
    type: string;
    system: Record<string, unknown>;
    flags: Record<string, Record<string, unknown>>;
    toObject: () => Record<string, unknown>;
  }> = [];
  const flags: Record<string, Record<string, unknown>> = {};
  let seq = 1;

  return {
    actor: {
      id: "actor-patha-test",
      uuid: "Actor.actor-patha-test",
      name: "Test Hero",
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
        return Object.assign([...items], { get: (id: string) => items.find((i) => i.id === id) });
      },
      getFlag(scope: string, key: string) {
        return flags[scope]?.[key];
      },
      setFlag: vi.fn(async (scope: string, key: string, value: unknown) => {
        flags[scope] ??= {};
        flags[scope]![key] = structuredClone(value);
      }),
      update: vi.fn(async () => undefined),
      createEmbeddedDocuments: vi.fn(async (_type: string, data: Array<Record<string, unknown>>) => {
        const created = data.map((raw) => {
          const item = {
            id: `item-${seq++}`,
            name: String(raw.name ?? ""),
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
          items.push(item);
          return item;
        });
        return created;
      }),
      updateEmbeddedDocuments: vi.fn(async () => undefined),
      deleteEmbeddedDocuments: vi.fn(async () => undefined),
    },
    items,
  };
}

describe("Path A-2: Core Builder & Prerequisite DAG Standard-30 Fixes", () => {
  let index: CompiledRuleIndex;

  beforeAll(() => {
    index = loadRealCompiledIndex();
  });

  it("covers all 40 PF1e classes in BASE_CLASS_FEATURE_UNLOCKS without granting conditional features unconditionally", () => {
    const requiredClasses = [
      "barbarian",
      "unchained_barbarian",
      "bard",
      "cleric",
      "druid",
      "fighter",
      "monk",
      "unchained_monk",
      "paladin",
      "ranger",
      "rogue",
      "unchained_rogue",
      "sorcerer",
      "wizard",
      "alchemist",
      "cavalier",
      "gunslinger",
      "inquisitor",
      "magus",
      "oracle",
      "summoner",
      "unchained_summoner",
      "witch",
      "arcanist",
      "bloodrager",
      "brawler",
      "hunter",
      "investigator",
      "shaman",
      "skald",
      "slayer",
      "swashbuckler",
      "warpriest",
      "kineticist",
      "medium",
      "mesmerist",
      "occultist",
      "psychic",
      "spiritualist",
      "vigilante",
    ];
    for (const cls of requiredClasses) {
      expect(BASE_CLASS_FEATURE_UNLOCKS[cls]?.length ?? 0, `missing unlocks for ${cls}`).toBeGreaterThan(0);
    }

    // Negative boundaries: Oracle does not unconditionally get channel_energy; Wizard does not unconditionally get familiar
    const oracleFeats = computeClassFeaturesForBuild({ oracle: 12 }).activeFeatures;
    expect(oracleFeats.has("mystery")).toBe(true);
    expect(oracleFeats.has("channel_energy")).toBe(false);

    const wizardFeats = computeClassFeaturesForBuild({ wizard: 12 }).activeFeatures;
    expect(wizardFeats.has("arcane_bond")).toBe(true);
    expect(wizardFeats.has("familiar")).toBe(false);

    // Positive unlocks for key Standard-30 classes
    expect(computeClassFeaturesForBuild({ paladin: 3 }).activeFeatures.has("mercy")).toBe(true);
    expect(computeClassFeaturesForBuild({ paladin: 2 }).activeFeatures.has("mercy")).toBe(false);
    expect(computeClassFeaturesForBuild({ ranger: 4 }).activeFeatures.has("animal_companion")).toBe(true);
    expect(computeClassFeaturesForBuild({ ranger: 3 }).activeFeatures.has("animal_companion")).toBe(false);
    expect(computeClassFeaturesForBuild({ slayer: 3 }).activeFeatures.has("sneak_attack")).toBe(true);
    expect(computeClassFeaturesForBuild({ slayer: 2 }).activeFeatures.has("sneak_attack")).toBe(false);
    expect(computeClassFeaturesForBuild({ shaman: 2 }).activeFeatures.has("hex")).toBe(true);
    expect(computeClassFeaturesForBuild({ shaman: 1 }).activeFeatures.has("hex")).toBe(false);
  });

  it("preserves Cave Druid wild_shape delay (L4 -> L6) and archetype replacement blocking", () => {
    const naturalSpell: FeatDefinition = {
      id: "feat:natural_spell",
      name: "Natural Spell",
      prerequisites: [
        { kind: "ability", ability: "wis", min: 13 },
        { kind: "class-feature", featureTag: "wild_shape" },
      ],
    };
    const caveDruid: ArchetypeReplaceRule = {
      key: "ArchetypeReplace",
      id: "archetype:druid:cave-druid",
      baseClassTag: "druid",
      replaces: [{ featureTag: "class_feature:druid:woodland_stride" }],
      alters: [{ featureTag: "class_feature:druid:wild_shape", delayToLevel: 6 }],
      adds: [],
    };

    // Base Druid gets Wild Shape at L4
    expect(checkFeatPrerequisites(naturalSpell, makeBaseState({ classLevels: { druid: 4 }, characterLevel: 4, bab: 3 })).legal).toBe(true);
    expect(checkFeatPrerequisites(naturalSpell, makeBaseState({ classLevels: { druid: 3 }, characterLevel: 3, bab: 2 })).legal).toBe(false);

    // Cave Druid L5 MUST still be blocked, L6 MUST be legal
    expect(
      checkFeatPrerequisites(naturalSpell, makeBaseState({ classLevels: { druid: 5 }, characterLevel: 5, bab: 3, archetypes: [caveDruid] })).legal,
    ).toBe(false);
    expect(
      checkFeatPrerequisites(naturalSpell, makeBaseState({ classLevels: { druid: 6 }, characterLevel: 6, bab: 4, archetypes: [caveDruid] })).legal,
    ).toBe(true);

    // Archetype replacement (Vivisectionist replacing bombs) STILL blocks Extra Bombs
    const extraBombs: FeatDefinition = {
      id: "feat:extra_bombs",
      name: "Extra Bombs",
      prerequisites: [{ kind: "class-feature", featureTag: "bombs" }],
    };
    const vivisectionist: ArchetypeReplaceRule = {
      key: "ArchetypeReplace",
      id: "archetype:alchemist:vivisectionist",
      baseClassTag: "alchemist",
      replaces: [{ featureTag: "class_feature:alchemist:bombs" }],
      alters: [],
      adds: [{ uuid: "Compendium.pf1-next.class-abilities.sneak_attack", featureTag: "sneak_attack", level: 1 }],
    };
    expect(checkFeatPrerequisites(extraBombs, makeBaseState({ classLevels: { alchemist: 5 } })).legal).toBe(true);
    expect(checkFeatPrerequisites(extraBombs, makeBaseState({ classLevels: { alchemist: 5 }, archetypes: [vivisectionist] })).legal).toBe(false);
  });

  it("treats Bloodrager bloodrage as satisfying Raging Vitality (rage) while blocking Fighter L1", () => {
    const ragingVitality: FeatDefinition = {
      id: "feat:raging_vitality",
      name: "Raging Vitality",
      prerequisites: [
        { kind: "ability", ability: "con", min: 15 },
        { kind: "class-feature", featureTag: "rage" },
      ],
    };

    expect(checkFeatPrerequisites(ragingVitality, makeBaseState({ classLevels: { bloodrager: 1 }, characterLevel: 1, bab: 1 })).legal).toBe(true);
    expect(checkFeatPrerequisites(ragingVitality, makeBaseState({ classLevels: { barbarian: 1 }, characterLevel: 1, bab: 1 })).legal).toBe(true);
    expect(checkFeatPrerequisites(ragingVitality, makeBaseState({ classLevels: { fighter: 1 }, characterLevel: 1, bab: 1 })).legal).toBe(false);
  });

  it("enforces official PF1e Fighter-level equivalences (Warpriest/Brawler/Swashbuckler/Magus) while keeping Cleric/Cavalier/Gunslinger at 0", () => {
    expect(computeEffectiveFighterLevel({ fighter: 4 })).toBe(4);
    expect(computeEffectiveFighterLevel({ brawler: 8 })).toBe(8);
    expect(computeEffectiveFighterLevel({ swashbuckler: 12 })).toBe(12);
    // ACG p. 60: Warpriest Fighter-level equivalence applies strictly in warpriest_bonus slots
    expect(computeEffectiveFighterLevel({ warpriest: 12 })).toBe(0);
    expect(computeEffectiveFighterLevel({ warpriest: 12 }, [], { featSlotKind: "warpriest_bonus" })).toBe(12);
    expect(computeEffectiveFighterLevel({ magus: 9 })).toBe(0);
    expect(computeEffectiveFighterLevel({ magus: 10 })).toBe(5);
    expect(computeEffectiveFighterLevel({ magus: 12 })).toBe(6);
    expect(computeEffectiveFighterLevel({ cleric: 12 })).toBe(0);
    expect(computeEffectiveFighterLevel({ cavalier: 12 })).toBe(0);
    expect(computeEffectiveFighterLevel({ gunslinger: 12 })).toBe(0);
    expect(computeEffectiveFighterLevel({ wizard: 12, rogue: 12 })).toBe(0);

    const ws: FeatDefinition = {
      id: "feat:weapon_specialization",
      name: "Weapon Specialization",
      prerequisites: [
        { kind: "feat", featId: "feat:weapon_focus" },
        { kind: "class-level", classTag: "fighter", minLevel: 4 },
      ],
    };
    const gwf: FeatDefinition = {
      id: "feat:greater_weapon_focus",
      name: "Greater Weapon Focus",
      prerequisites: [
        { kind: "feat", featId: "feat:weapon_focus" },
        { kind: "class-level", classTag: "fighter", minLevel: 8 },
      ],
    };
    const gws: FeatDefinition = {
      id: "feat:greater_weapon_specialization",
      name: "Greater Weapon Specialization",
      prerequisites: [
        { kind: "feat", featId: "feat:greater_weapon_focus" },
        { kind: "feat", featId: "feat:weapon_focus" },
        { kind: "feat", featId: "feat:weapon_specialization" },
        { kind: "class-level", classTag: "fighter", minLevel: 12 },
      ],
    };

    const wpOwned = ["feat:weapon_focus", "feat:weapon_specialization", "feat:greater_weapon_focus"];
    // Warpriest qualifies inside warpriest_bonus slots, NOT in general feat slots (ACG p. 60)
    expect(checkFeatPrerequisites(ws, makeBaseState({ classLevels: { warpriest: 4 }, characterLevel: 4, bab: 3, ownedFeats: wpOwned })).legal).toBe(false);
    expect(checkFeatPrerequisites(ws, makeBaseState({ classLevels: { warpriest: 4 }, characterLevel: 4, bab: 3, ownedFeats: wpOwned, featSlotKind: "warpriest_bonus" })).legal).toBe(true);
    expect(checkFeatPrerequisites(ws, makeBaseState({ classLevels: { warpriest: 3 }, characterLevel: 3, bab: 2, ownedFeats: wpOwned, featSlotKind: "warpriest_bonus" })).legal).toBe(false);
    expect(checkFeatPrerequisites(gwf, makeBaseState({ classLevels: { warpriest: 8 }, characterLevel: 8, bab: 6, ownedFeats: wpOwned, featSlotKind: "warpriest_bonus" })).legal).toBe(true);
    expect(checkFeatPrerequisites(gws, makeBaseState({ classLevels: { warpriest: 12 }, characterLevel: 12, bab: 9, ownedFeats: wpOwned, featSlotKind: "warpriest_bonus" })).legal).toBe(true);

    // Negative boundary: Cleric L12 MUST fail all three
    expect(checkFeatPrerequisites(ws, makeBaseState({ classLevels: { cleric: 12 }, ownedFeats: wpOwned })).legal).toBe(false);
    expect(checkFeatPrerequisites(gwf, makeBaseState({ classLevels: { cleric: 12 }, ownedFeats: wpOwned })).legal).toBe(false);
    expect(checkFeatPrerequisites(gws, makeBaseState({ classLevels: { cleric: 12 }, ownedFeats: wpOwned })).legal).toBe(false);
  });

  it("matches parameterized feat prerequisites strictly by choice value AND base-feat ownership", () => {
    const augmentSummoning: FeatDefinition = {
      id: "feat:augment_summoning",
      name: "Augment Summoning",
      prerequisites: [{ kind: "feat", featId: "feat:spell_focus_conjuration" }],
    };
    const fencingGrace: FeatDefinition = {
      id: "feat:fencing_grace",
      name: "Fencing Grace",
      prerequisites: [
        { kind: "ability", ability: "dex", min: 13 },
        { kind: "feat", featId: "feat:weapon_finesse" },
        { kind: "feat", featId: "feat:weapon_focus_rapier" },
      ],
    };

    // Positive: matching choice via ownedFeatChoices WITH base feat owned
    expect(
      checkFeatPrerequisites(augmentSummoning, makeBaseState({
        classLevels: { wizard: 3 },
        ownedFeats: ["feat:spell_focus"],
        ownedFeatChoices: { "feat:spell_focus": ["conjuration"] },
      })).legal,
    ).toBe(true);
    // Negative: wrong school / missing choice
    expect(
      checkFeatPrerequisites(augmentSummoning, makeBaseState({
        classLevels: { wizard: 3 },
        ownedFeats: ["feat:spell_focus"],
        ownedFeatChoices: { "feat:spell_focus": ["evocation"] },
      })).legal,
    ).toBe(false);
    expect(
      checkFeatPrerequisites(augmentSummoning, makeBaseState({
        classLevels: { wizard: 3 },
        ownedFeats: ["feat:spell_focus"],
      })).legal,
    ).toBe(false);
    // Negative: ownedFeatChoices MUST NOT satisfy a parameterized prereq without owning the base feat
    expect(
      checkFeatPrerequisites(augmentSummoning, makeBaseState({
        classLevels: { wizard: 3 },
        ownedFeats: [],
        ownedFeatChoices: { "feat:spell_focus": ["conjuration"] },
      })).legal,
    ).toBe(false);

    // Positive: Weapon Focus (Rapier) satisfies Fencing Grace for Swashbuckler (auto Weapon Finesse)
    expect(
      checkFeatPrerequisites(fencingGrace, makeBaseState({
        classLevels: { swashbuckler: 1 },
        characterLevel: 1,
        bab: 1,
        ownedFeats: ["feat:weapon_focus"],
        ownedFeatChoices: { "feat:weapon_focus": ["rapier"] },
      })).legal,
    ).toBe(true);
    // Negative: Weapon Focus (Longsword) MUST NOT satisfy Fencing Grace
    expect(
      checkFeatPrerequisites(fencingGrace, makeBaseState({
        classLevels: { swashbuckler: 1 },
        characterLevel: 1,
        bab: 1,
        ownedFeats: ["feat:weapon_focus"],
        ownedFeatChoices: { "feat:weapon_focus": ["longsword"] },
      })).legal,
    ).toBe(false);
    // Negative: missing base Weapon Focus feat MUST fail even if choice is listed
    expect(
      checkFeatPrerequisites(fencingGrace, makeBaseState({
        classLevels: { swashbuckler: 1 },
        characterLevel: 1,
        bab: 1,
        ownedFeats: [],
        ownedFeatChoices: { "feat:weapon_focus": ["rapier"] },
      })).legal,
    ).toBe(false);
  });

  it("satisfies Twist Away via active evasion class feature (Unchained Rogue L2) while rejecting Rogue L1 / Fighter L5", () => {
    const twistAway: FeatDefinition = {
      id: "feat:twist_away",
      name: "Twist Away",
      prerequisites: [{ kind: "feat", featId: "feat:evasion" }],
    };
    expect(checkFeatPrerequisites(twistAway, makeBaseState({ classLevels: { unchained_rogue: 2 }, characterLevel: 2, bab: 1 })).legal).toBe(true);
    expect(checkFeatPrerequisites(twistAway, makeBaseState({ classLevels: { unchained_rogue: 1 }, characterLevel: 1, bab: 0 })).legal).toBe(false);
    expect(checkFeatPrerequisites(twistAway, makeBaseState({ classLevels: { fighter: 5 }, characterLevel: 5, bab: 5 })).legal).toBe(false);
  });

  it("honors permanent worn ability bonuses for Selective Channeling while rejecting insufficient Cha without gear", () => {
    const selectiveChanneling: FeatDefinition = {
      id: "feat:selective_channeling",
      name: "Selective Channeling",
      prerequisites: [
        { kind: "ability", ability: "cha", min: 13 },
        { kind: "class-feature", featureTag: "channel_energy" },
      ],
    };
    expect(
      checkFeatPrerequisites(selectiveChanneling, makeBaseState({
        classLevels: { cleric: 12 },
        abilities: { str: 10, dex: 12, con: 14, int: 10, wis: 18, cha: 11 },
      })).legal,
    ).toBe(false);
    expect(
      checkFeatPrerequisites(selectiveChanneling, makeBaseState({
        classLevels: { cleric: 12 },
        abilities: { str: 10, dex: 12, con: 14, int: 10, wis: 18, cha: 13 },
      })).legal,
    ).toBe(true);
  });

  it("parses Bestiary divine power and force resistance strings cleanly (closing BESTIARY_ER_UNPARSED)", () => {
    expect(parseBestiaryResistanceString("divine power 30 (such as from flame strike)")).toEqual({
      entries: [{ type: "divine power", value: 30 }],
      unparsed: false,
    });
    expect(parseBestiaryResistanceString("force 10")).toEqual({
      entries: [{ type: "force", value: 10 }],
      unparsed: false,
    });
    expect(parseBestiaryResistanceString("unknown energy")).toEqual({
      entries: [],
      unparsed: true,
    });
  });

  it("materializes non-core pf-content feats via Tier-3 synthetic fallback during live builder commit with valid rules and zero flags.pf1 keys", async () => {
    let state = createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
    state = setCharacterIdentity(state, { name: "Tier3 Test Hero", alignment: "NG" });
    state = selectRace(state, "human");
    state = selectClass(state, "fighter", 4);
    state = setAbilityScores(state, { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 });
    state = pickFeat(state, "feat:weapon_focus", { takenLevel: 1, choiceValue: "Rapier", index });
    state = pickFeat(state, "feat:fencing_grace", { takenLevel: 1, index, force: true });

    const { actor, items } = makeMockLiveActor();
    const outcome = await applyBuilderCommitToLiveActor(actor, state, {
      index,
      skipLegalityCheck: true,
    });

    expect(outcome.applied).toBe(true);
    expect(outcome.errors).toEqual([]);
    const committedFeats = items.filter((i) => i.type === "feat");
    expect(committedFeats.length).toBeGreaterThanOrEqual(2);

    for (const item of items) {
      expect(item.flags.pf1).toBeUndefined();
      const pf1Next = item.flags["pf1-next"];
      expect(pf1Next).toBeDefined();
      expect(pf1Next?.original_book_verified).toBe(false);
      if (item.type === "feat") {
        expect(pf1Next?.contentSource).toBe("synthetic-compiled-index");
        expect(pf1Next?.syntheticFallback).toBe(true);
      }
      const sysRules = item.system.rules;
      if (Array.isArray(sysRules)) {
        for (const r of sysRules) {
          expect(validateRuleElement(r).valid).toBe(true);
        }
      }
    }
  });
});
