import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { extractActorDefenses } from "../../module/combat-next/target-defense-adapter";
import type { PF1RuleElementSource, RollContext } from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  validateRuleElement,
} from "../../module/rules/index";

interface CuratedRuleOverride {
  id: string;
  name: string;
  kind: string;
  pack: string;
  category?: string;
  uuid: string;
  wasProseOnly?: boolean;
  original_book_verified: boolean;
  rules: PF1RuleElementSource[];
}

interface CuratedClassAbility {
  id: string;
  name: string;
  tag: string;
  abilityType: string;
  classes: string[];
  uuid: string;
  original_book_verified: boolean;
  rules: PF1RuleElementSource[];
}

interface CuratedEquipmentOverlays {
  original_book_verified: boolean;
  weaponEnchantments: Record<string, {
    id: string;
    name: string;
    equivalentBonus: number;
    effectiveEnhancementDelta?: number;
    original_book_verified: boolean;
    rules: PF1RuleElementSource[];
  }>;
  armorShieldEnchantments: Record<string, {
    id: string;
    name: string;
    equivalentBonus: number;
    original_book_verified: boolean;
    rules: PF1RuleElementSource[];
  }>;
}

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const PIPELINE = createActorPreparationPipeline();

const CURATED_OVERRIDES = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "packs/next-overrides/curated_overrides.json"), "utf8"),
) as { original_book_verified: boolean; ruleOverrides: CuratedRuleOverride[] };
const CURATED_CLASS_ABILITIES = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "packs/next-overrides/curated_class_abilities.json"), "utf8"),
) as { original_book_verified: boolean; classAbilities: CuratedClassAbility[] };
const CURATED_EQUIPMENT_OVERLAYS = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "packs/next-overrides/curated_equipment_overlays.json"), "utf8"),
) as CuratedEquipmentOverlays;

const CAMPAIGN3_MISSING_TRAITS = [
  "Unscathed",
  "Weapon of Peace",
  "Bloodthirsty",
  "Merciful Scimitar",
  "Shadow Trained",
  "Acadamae Neophyte",
  "Ascendant Recollection",
  "Axe to Grind",
  "Balancer's Banishing",
  "Born under the Stranger",
  "Desperate Speed",
  "Diabolical Dabbler",
  "Faith's Hunter",
  "Greater Link",
  "Horrifying Mind",
  "Jacket Training",
  "Larger Than Life",
  "Less Effort",
  "Never Stop Shooting",
  "Pathfinder's Focus",
  "Scholar of the Analects",
  "Tenacious Shifting",
  "Threatening Defender",
  "Volatile Fuse",
  "Wary Eye",
] as const;

const CORE_TABLE_ITEM_IDS = [
  "item:runestone_of_power_1st_level",
  "item:runestone_of_power_2nd_level",
  "item:runestone_of_power_3rd_level",
  "item:runestone_of_power_4th_level",
  "item:runestone_of_power_5th_level",
  "item:page_of_spell_knowledge_1st_level",
  "item:page_of_spell_knowledge_2nd_level",
  "item:page_of_spell_knowledge_3rd_level",
  "item:boro_bead_1st_level",
  "item:boro_bead_2nd_level",
  "item:boro_bead_3rd_level",
  "item:wand_of_cure_light_wounds",
  "item:metamagic_rod_reach_lesser",
] as const;

const FIXED_CLASS_ABILITY_IDS = [
  "K3aX1o5greborn8s", // Snakeskin
  "g2t1NFYbyCGvr4dF", // Herbal Compound
  "2Og23i3rRXu5QQlg", // Ki Pool
  "CVyecjW52RuSAD1p", // Eyes of the Hawk
  "deyqr0ldP3O9qlV3", // Child of Winter
  "bzsr39prsg5a1Ory", // Torag's Boon
  "EeqvtQ3P2kuIHmRm", // Wings of Terror
  "HvK3Jn0trqpsDBO6", // Safekeeping
  "Gd8xhOE25nKMyDzX", // Inspiring Command
  "8hVa9HwekAWpgHid", // Inspiring Word (Domain Power)
  "dcCZW51UewXFLLGo", // Bolster
  "FzpintpqgZUnzCGE", // Ghoul Curse
  "K5ODcIH3UVny1bDU", // Silver Tongue
  "kFCiYXU4EgqwHDER", // Master of Disguise
  "DedYkveglWkTAvEp", // Acrobatic Master
] as const;

function emptyRollContext(): RollContext {
  return {
    options: new Set(),
    values: new Map(),
  };
}

function getOverrideById(id: string): CuratedRuleOverride {
  const entry = CURATED_OVERRIDES.ruleOverrides.find((ov) => ov.id === id);
  if (!entry) throw new Error(`Missing curated override: ${id}`);
  return entry;
}

function getAbilityById(id: string): CuratedClassAbility {
  const entry = CURATED_CLASS_ABILITIES.classAbilities.find((ab) => ab.id === id);
  if (!entry) throw new Error(`Missing curated class ability: ${id}`);
  return entry;
}

function runPipelineWithAbility(
  ability: CuratedClassAbility,
  options: {
    classSlug: string;
    classLevel: number;
    toggles?: Record<string, boolean>;
    inAntimagicField?: boolean;
  },
) {
  return PIPELINE.prepare({
    actorId: `test:${ability.id}:L${options.classLevel}`,
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: emptyRollContext(),
    baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    level: options.classLevel,
    bab: 0,
    baseSaves: { fort: 0, ref: 0, will: 0 },
    classes: { [options.classSlug]: options.classLevel },
    inAntimagicField: options.inAntimagicField ?? false,
    rollOptionToggles: options.toggles ?? {},
    items: [
      {
        id: ability.id,
        name: ability.name,
        tag: ability.tag,
        type: "feat",
        enabled: true,
        abilityType: ability.abilityType,
        rules: ability.rules,
      },
    ],
  });
}

function getTotal(
  prepared: ReturnType<typeof PIPELINE.prepare>,
  selector: string,
): number {
  return prepared.stage3.totals.get(selector) ?? 0;
}

describe("Path A-3: Campaign-3 trait hydration closure", () => {
  it("contains all 25 previously missing traits with valid rules, APG category, and zero legacy UUIDs", () => {
    for (const traitName of CAMPAIGN3_MISSING_TRAITS) {
      const entry = CURATED_OVERRIDES.ruleOverrides.find(
        (ov) => ov.name === traitName && ov.pack === "pf1-content/pf-traits",
      );
      expect(entry, `missing trait ${traitName}`).toBeDefined();
      expect(entry!.id.startsWith("trait:")).toBe(true);
      expect(entry!.kind).toBe("feat");
      expect(["combat", "magic"]).toContain(entry!.category);
      expect(entry!.original_book_verified).toBe(false);
      expect(entry!.uuid).toContain("Compendium.pf1-next.");
      expect(JSON.stringify(entry)).not.toContain("Compendium.pf1.");
      for (const rule of entry!.rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `invalid rule in ${traitName}: ${res.errors.join("; ")}`).toBe(true);
        expect(res.errors).toEqual([]);
      }
    }
  });

  it("gates Axe to Grind +1 trait damage behind its active RollOption toggle", () => {
    const axe = getOverrideById("trait:axe_to_grind");
    const offRes = PIPELINE.prepare({
      actorId: "axe-off",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      level: 1,
      items: [{ id: axe.id, name: axe.name, type: "feat", enabled: true, rules: axe.rules }],
      rollOptionToggles: { "self:trait:axe-to-grind": false },
    });
    const onRes = PIPELINE.prepare({
      actorId: "axe-on",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      level: 1,
      items: [{ id: axe.id, name: axe.name, type: "feat", enabled: true, rules: axe.rules }],
      rollOptionToggles: { "self:trait:axe-to-grind": true },
    });
    expect(getTotal(offRes, "damage")).toBe(0);
    expect(getTotal(onRes, "damage")).toBe(1);
  });
});

describe("Path A-3: Standard-30 core table items & enchantments", () => {
  it("contains all 13 core table items with valid rules and zero legacy UUIDs", () => {
    for (const id of CORE_TABLE_ITEM_IDS) {
      const entry = getOverrideById(id);
      expect(entry.original_book_verified).toBe(false);
      expect(entry.uuid).toContain("Compendium.pf1-next.");
      expect(JSON.stringify(entry)).not.toContain("Compendium.pf1.");
      for (const rule of entry.rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `invalid rule in ${id}: ${res.errors.join("; ")}`).toBe(true);
        expect(res.errors).toEqual([]);
      }
    }
  });

  it("keeps Furious (+1 equiv, +2 while raging) and Wild (+3 equiv) overlays valid", () => {
    const furious = CURATED_EQUIPMENT_OVERLAYS.weaponEnchantments.furious!;
    const wild = CURATED_EQUIPMENT_OVERLAYS.armorShieldEnchantments.wild!;
    expect(furious.equivalentBonus).toBe(1);
    expect(furious.effectiveEnhancementDelta).toBe(2);
    expect(furious.original_book_verified).toBe(false);
    expect(wild.equivalentBonus).toBe(3);
    expect(wild.original_book_verified).toBe(false);
    for (const rule of [...furious.rules, ...wild.rules]) {
      const res = validateRuleElement(rule);
      expect(res.valid, res.errors.join("; ")).toBe(true);
      expect(res.errors).toEqual([]);
    }
  });

  it("gates Boro Beads (1st-3rd) to live Alchemist/Investigator class predicates and blocks Fighter L5", () => {
    const boroIds = [
      ["item:boro_bead_1st_level", "self:item-active:boro-bead-1st-level"],
      ["item:boro_bead_2nd_level", "self:item-active:boro-bead-2nd-level"],
      ["item:boro_bead_3rd_level", "self:item-active:boro-bead-3rd-level"],
    ] as const;

    for (const [itemId, optionKey] of boroIds) {
      const item = getOverrideById(itemId);
      expect(JSON.stringify(item)).not.toContain("self:feature:extracts");

      const run = (classes: Record<string, number>, level: number) =>
        PIPELINE.prepare({
          actorId: `boro-${itemId}-${Object.keys(classes).join("_")}`,
          rulesetVariant: "paizo_1pp",
          rules: [],
          baseRollContext: emptyRollContext(),
          baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
          level,
          classes,
          items: [{ id: item.id, name: item.name, type: "equipment", enabled: true, rules: item.rules }],
          rollOptionToggles: { [optionKey]: true },
        });

      expect(run({ alchemist: 1 }, 1).stage1.activeOptions.has(optionKey)).toBe(true);
      expect(run({ investigator: 1 }, 1).stage1.activeOptions.has(optionKey)).toBe(true);
      expect(run({ fighter: 5 }, 5).stage1.activeOptions.has(optionKey)).toBe(false);
    }
  });
});

describe("Path A-3: Semantic-delta class ability fixes", () => {
  it("validates all 15 curated class ability fixes with zero legacy UUIDs", () => {
    for (const id of FIXED_CLASS_ABILITY_IDS) {
      const ab = getAbilityById(id);
      expect(ab.original_book_verified).toBe(false);
      expect(ab.uuid).toContain("Compendium.pf1-next.");
      expect(JSON.stringify(ab)).not.toContain("Compendium.pf1.");
      for (const rule of ab.rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `invalid rule in ${ab.name}: ${res.errors.join("; ")}`).toBe(true);
        expect(res.errors).toEqual([]);
      }
    }
  });

  it("fixes Snakeskin negative-AC bug at level 1 and scales cleanly at levels 9 and 17 (Ex in AMF)", () => {
    const snakeskin = getAbilityById("K3aX1o5greborn8s");
    const l1 = runPipelineWithAbility(snakeskin, { classSlug: "sorcerer", classLevel: 1 });
    const l9 = runPipelineWithAbility(snakeskin, { classSlug: "sorcerer", classLevel: 9 });
    const l17 = runPipelineWithAbility(snakeskin, {
      classSlug: "sorcerer",
      classLevel: 17,
      inAntimagicField: true,
    });
    expect(getTotal(l1, "ac-normal")).toBe(0);
    expect(getTotal(l1, "skill:escapeArtist")).toBe(0);
    expect(getTotal(l9, "ac-normal")).toBe(1);
    expect(getTotal(l9, "skill:escapeArtist")).toBe(2);
    expect(getTotal(l17, "ac-normal")).toBe(3);
    expect(getTotal(l17, "skill:escapeArtist")).toBe(4);
  });

  it("gates Torag's Boon deflection AC scaling, DR 2/chaos at L19, and suppresses in AMF (Su)", () => {
    const torag = getAbilityById("bzsr39prsg5a1Ory");
    const off = runPipelineWithAbility(torag, { classSlug: "oracle", classLevel: 15 });
    const l3 = runPipelineWithAbility(torag, {
      classSlug: "oracle",
      classLevel: 3,
      toggles: { "self:ability:torag-s-boon": true },
    });
    const l19 = runPipelineWithAbility(torag, {
      classSlug: "oracle",
      classLevel: 19,
      toggles: { "self:ability:torag-s-boon": true },
    });
    const amf = runPipelineWithAbility(torag, {
      classSlug: "oracle",
      classLevel: 19,
      toggles: { "self:ability:torag-s-boon": true },
      inAntimagicField: true,
    });
    expect(getTotal(off, "ac-normal")).toBe(0);
    expect(getTotal(l3, "ac-normal")).toBe(4);
    expect(l3.stage3.defenses.dr).toHaveLength(0);
    expect(getTotal(l19, "ac-normal")).toBe(7);
    expect(l19.stage3.defenses.dr).toHaveLength(1);
    expect(l19.stage3.defenses.dr[0]!.value).toBe(2);
    expect(getTotal(amf, "ac-normal")).toBe(0);
    expect(amf.stage3.defenses.dr).toHaveLength(0);
  });

  it("gates Child of Winter (Init+Ref), Herbal Compound (-2 AC/Ref, +4 Will), and Ki Pool dodge AC (L4+)", () => {
    const winter = getAbilityById("deyqr0ldP3O9qlV3");
    const winterOff = runPipelineWithAbility(winter, { classSlug: "oracle", classLevel: 1 });
    const winterOn = runPipelineWithAbility(winter, {
      classSlug: "oracle",
      classLevel: 1,
      toggles: { "self:env:winter": true },
    });
    expect(getTotal(winterOff, "init")).toBe(0);
    expect(getTotal(winterOff, "ref")).toBe(0);
    expect(getTotal(winterOn, "init")).toBe(2);
    expect(getTotal(winterOn, "ref")).toBe(2);

    const herbal = getAbilityById("g2t1NFYbyCGvr4dF");
    const herbalOn = runPipelineWithAbility(herbal, {
      classSlug: "ninja",
      classLevel: 2,
      toggles: { "self:ability:herbal-compound": true },
    });
    expect(getTotal(herbalOn, "ac-normal")).toBe(-2);
    expect(getTotal(herbalOn, "ref")).toBe(-2);
    expect(getTotal(herbalOn, "will")).toBe(4);

    const ki = getAbilityById("2Og23i3rRXu5QQlg");
    const kiL3 = runPipelineWithAbility(ki, {
      classSlug: "monk",
      classLevel: 3,
      toggles: { "self:ability:ki-pool:dodge-ac": true },
    });
    const kiL4 = runPipelineWithAbility(ki, {
      classSlug: "monk",
      classLevel: 4,
      toggles: { "self:ability:ki-pool:dodge-ac": true },
    });
    expect(getTotal(kiL3, "ac-normal")).toBe(0);
    expect(getTotal(kiL4, "ac-normal")).toBe(4);
  });

  it("gates Ghoul Curse immunities to Oracle 10+ and Wings of Terror Intimidate to Oracle 7+/10+", () => {
    const ghoul = getAbilityById("FzpintpqgZUnzCGE");
    const g9 = runPipelineWithAbility(ghoul, { classSlug: "oracle", classLevel: 9 });
    const g10 = runPipelineWithAbility(ghoul, {
      classSlug: "oracle",
      classLevel: 10,
      toggles: { "self:ability:ghoul-curse:fed": true },
    });
    expect(g9.stage3.defenses.conditionImmunities.has("paralysis")).toBe(false);
    expect(g10.stage3.defenses.conditionImmunities.has("paralysis")).toBe(true);
    expect(g10.stage3.defenses.conditionImmunities.has("disease")).toBe(true);
    expect(getTotal(g10, "fort")).toBe(1);
    expect(getTotal(g10, "ref")).toBe(1);
    expect(getTotal(g10, "will")).toBe(1);

    const wings = getAbilityById("EeqvtQ3P2kuIHmRm");
    const w6 = runPipelineWithAbility(wings, {
      classSlug: "oracle",
      classLevel: 6,
      toggles: { "self:ability:wings-of-terror": true },
    });
    const w7 = runPipelineWithAbility(wings, {
      classSlug: "oracle",
      classLevel: 7,
      toggles: { "self:ability:wings-of-terror": true },
    });
    const w10 = runPipelineWithAbility(wings, {
      classSlug: "oracle",
      classLevel: 10,
      toggles: { "self:ability:wings-of-terror": true },
    });
    expect(getTotal(w6, "skill:intimidate")).toBe(0);
    expect(getTotal(w7, "skill:intimidate")).toBe(4);
    expect(getTotal(w10, "skill:intimidate")).toBe(8);
  });

  it("applies toggleable bonuses cleanly for Eyes of the Hawk, Safekeeping, Inspiring Command, Inspiring Word, Bolster, Silver Tongue, Master of Disguise, and Acrobatic Master", () => {
    const eyes = getAbilityById("CVyecjW52RuSAD1p");
    expect(getTotal(runPipelineWithAbility(eyes, { classSlug: "cleric", classLevel: 6 }), "init")).toBe(0);
    expect(getTotal(runPipelineWithAbility(eyes, { classSlug: "cleric", classLevel: 6, toggles: { "self:condition:surprise-round": true } }), "init")).toBe(2);
    expect(getTotal(runPipelineWithAbility(eyes, { classSlug: "cleric", classLevel: 6 }), "skill:perception")).toBe(3);

    const safe = getAbilityById("HvK3Jn0trqpsDBO6");
    expect(getTotal(runPipelineWithAbility(safe, { classSlug: "sorcerer", classLevel: 1 }), "ac-normal")).toBe(0);
    expect(getTotal(runPipelineWithAbility(safe, { classSlug: "sorcerer", classLevel: 1, toggles: { "self:ability:safekeeping": true } }), "ac-normal")).toBe(2);

    const cmd = getAbilityById("Gd8xhOE25nKMyDzX");
    const cmdOn = runPipelineWithAbility(cmd, { classSlug: "cleric", classLevel: 1, toggles: { "self:ability:inspiring-command": true } });
    expect(getTotal(cmdOn, "attack")).toBe(2);
    expect(getTotal(cmdOn, "ac-normal")).toBe(2);
    expect(getTotal(cmdOn, "cmd")).toBe(2);

    const word = getAbilityById("8hVa9HwekAWpgHid");
    const wordOn = runPipelineWithAbility(word, { classSlug: "cleric", classLevel: 1, toggles: { "self:ability:inspiring-word-domain-power": true } });
    expect(getTotal(wordOn, "attack")).toBe(2);
    expect(getTotal(wordOn, "fort")).toBe(2);
    expect(getTotal(wordOn, "ref")).toBe(2);
    expect(getTotal(wordOn, "will")).toBe(2);

    const bolster = getAbilityById("dcCZW51UewXFLLGo");
    const bolsterOn = runPipelineWithAbility(bolster, { classSlug: "wizard", classLevel: 10, toggles: { "self:ability:bolster": true } });
    expect(getTotal(bolsterOn, "attack")).toBe(3);
    expect(getTotal(bolsterOn, "fort")).toBe(3);
    expect(getTotal(bolsterOn, "ref")).toBe(3);
    expect(getTotal(bolsterOn, "will")).toBe(3);

    const tongue = getAbilityById("K5ODcIH3UVny1bDU");
    expect(getTotal(runPipelineWithAbility(tongue, { classSlug: "sorcerer", classLevel: 1, toggles: { "self:ability:silver-tongue": true } }), "skill:bluff")).toBe(5);

    const disguise = getAbilityById("kFCiYXU4EgqwHDER");
    expect(getTotal(runPipelineWithAbility(disguise, { classSlug: "rogue", classLevel: 1, toggles: { "self:ability:master-of-disguise": true } }), "skill:disguise")).toBe(10);

    const acro = getAbilityById("DedYkveglWkTAvEp");
    expect(getTotal(runPipelineWithAbility(acro, { classSlug: "ninja", classLevel: 1, toggles: { "self:ability:acrobatic-master": true } }), "skill:acrobatics")).toBe(20);
  });
});

describe("Path A-3: Zero .tag warning regression & ER adapter handling", () => {
  it("never accesses deprecated SkillModel.tag inside extractActorDefenses()", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const skillWithWarn = {
      id: "skl-per",
      name: "Perception",
      type: "skill",
      system: {
        fullIdentifier: "per",
        get tag() {
          console.warn("use .fullIdentifier instead of .tag");
          return "per";
        },
      },
    };
    extractActorDefenses({
      items: [skillWithWarn],
      system: {
        traits: {
          eres: [{ formula: "30", types: new Set(["divine power"]) }],
        },
      },
    });
    const tagWarnings = warnSpy.mock.calls.filter(
      (call) => call[0] === "use .fullIdentifier instead of .tag",
    );
    warnSpy.mockRestore();
    expect(tagWarnings).toHaveLength(0);
  });

  it("extracts custom Bestiary energy resistance entries cleanly in extractActorDefenses()", () => {
    const defs = extractActorDefenses({
      items: [],
      system: {
        traits: {
          eres: [{ amount: 30, types: new Set(["divine power"]) }],
        },
      },
    });
    expect(defs.energyResistance.length).toBe(1);
    expect(defs.energyResistance[0]!.value).toBe(30);
  });
});
