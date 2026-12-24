import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { PF1RuleElementSource, RollContext } from "../../module/engine/types";
import {
  MONSTER_TEMPLATES,
  MONSTER_TEMPLATE_IDS,
  adjustChallengeRating,
  evaluateTemplateApplication,
  normalizeTemplateId,
  stepTemplateSize,
} from "../../module/rules/monster-templates-engine";
import {
  COMPILED_PACK_FILENAMES,
  MONSTER_TEMPLATES as BARREL_MONSTER_TEMPLATES,
  createActorPreparationPipeline,
  evaluateTemplateApplication as barrelEvaluateTemplateApplication,
  loadCompiledRuleIndex,
  validateRuleElement,
} from "../../module/rules/index";
import {
  SWARM_CONSTITUENT_SIZES as BARREL_SWARM_CONSTITUENT_SIZES,
  evaluateRegenerationTick as barrelEvaluateRegenerationTick,
  evaluateSwarmDefenses as barrelEvaluateSwarmDefenses,
} from "../../module/combat-next/index";

const CATALOG_PATH = path.resolve(
  process.cwd(),
  "packs/next-overrides/compiled_monster_catalog.json",
);

interface CompiledCatalogEntry {
  id: string;
  name: string;
  tag: string;
  pack: string;
  uuid: string;
  itemType: string;
  subType: string | null;
  abilityType: string | null;
  crOffset: string | null;
  original_book_verified: boolean;
}

interface CuratedOverlayEntry {
  id: string;
  name: string;
  pack: string;
  uuid: string;
  original_book_verified: boolean;
  rules: PF1RuleElementSource[];
}

interface CompiledMonsterCatalog {
  schemaVersion: string;
  original_book_verified: boolean;
  counts: {
    monsterTemplates: number;
    templateAbilities: number;
    monsterAbilities: number;
    curatedTemplates: number;
    curatedAbilities: number;
    curatedOverlayRules: number;
    invalidCuratedIds: number;
    legacyUuidCount: number;
  };
  monsterTemplates: CompiledCatalogEntry[];
  templateAbilities: CompiledCatalogEntry[];
  monsterAbilities: CompiledCatalogEntry[];
  curatedOverlays: {
    original_book_verified: boolean;
    templates: Record<string, CuratedOverlayEntry>;
    abilities: Record<string, CuratedOverlayEntry>;
  };
}

const rawCatalogText = fs.readFileSync(CATALOG_PATH, "utf8");
const catalog = JSON.parse(rawCatalogText) as CompiledMonsterCatalog;

function emptyContext(options: readonly string[] = []): RollContext {
  return {
    options: new Set(options),
    values: new Map(),
  };
}

describe("Wave C5 compiled monster catalog invariants", () => {
  it("meets exact pack and curated overlay count minimums with zero legacy UUIDs", () => {
    expect(catalog.original_book_verified).toBe(false);
    expect(catalog.curatedOverlays.original_book_verified).toBe(false);

    expect(catalog.monsterTemplates.length).toBeGreaterThanOrEqual(190);
    expect(catalog.templateAbilities.length).toBeGreaterThanOrEqual(180);
    expect(catalog.monsterAbilities.length).toBeGreaterThanOrEqual(40);
    expect(Object.keys(catalog.curatedOverlays.templates).length).toBeGreaterThanOrEqual(20);
    expect(Object.keys(catalog.curatedOverlays.abilities).length).toBeGreaterThanOrEqual(30);

    expect(catalog.counts.monsterTemplates).toBe(catalog.monsterTemplates.length);
    expect(catalog.counts.templateAbilities).toBe(catalog.templateAbilities.length);
    expect(catalog.counts.monsterAbilities).toBe(catalog.monsterAbilities.length);
    expect(catalog.counts.curatedTemplates).toBe(Object.keys(catalog.curatedOverlays.templates).length);
    expect(catalog.counts.curatedAbilities).toBe(Object.keys(catalog.curatedOverlays.abilities).length);
    expect(catalog.counts.invalidCuratedIds).toBe(0);
    expect(catalog.counts.legacyUuidCount).toBe(0);

    expect(rawCatalogText.includes("Compendium.pf1.")).toBe(false);
  });

  it("verifies every curated _id exists in the scanned packs and every record keeps original_book_verified: false", () => {
    const templateIds = new Set(catalog.monsterTemplates.map((r) => r.id));
    const templateAbilityIds = new Set(catalog.templateAbilities.map((r) => r.id));
    const monsterAbilityIds = new Set(catalog.monsterAbilities.map((r) => r.id));

    for (const rec of [
      ...catalog.monsterTemplates,
      ...catalog.templateAbilities,
      ...catalog.monsterAbilities,
    ]) {
      expect(rec.original_book_verified).toBe(false);
      expect(rec.uuid.startsWith("Compendium.pf1-next.")).toBe(true);
    }

    for (const [id, entry] of Object.entries(catalog.curatedOverlays.templates)) {
      expect(entry.original_book_verified).toBe(false);
      expect(entry.id).toBe(id);
      expect(entry.pack).toBe("monster-templates");
      expect(templateIds.has(id)).toBe(true);
    }

    for (const [id, entry] of Object.entries(catalog.curatedOverlays.abilities)) {
      expect(entry.original_book_verified).toBe(false);
      expect(entry.id).toBe(id);
      if (entry.pack === "monster-abilities") {
        expect(monsterAbilityIds.has(id)).toBe(true);
      } else {
        expect(entry.pack).toBe("template-abilities");
        expect(templateAbilityIds.has(id)).toBe(true);
      }
    }

    // Verify all non-null MONSTER_TEMPLATES packIds exist in monster-templates pack
    for (const spec of Object.values(MONSTER_TEMPLATES)) {
      expect(spec.original_book_verified).toBe(false);
      if (spec.packId !== null) {
        expect(templateIds.has(spec.packId)).toBe(true);
      }
    }
  });

  it("passes validateRuleElement() on 100% of curated template and UMR overlay rules", () => {
    let checked = 0;
    const failures: string[] = [];

    for (const [id, entry] of Object.entries(catalog.curatedOverlays.templates)) {
      for (let i = 0; i < entry.rules.length; i += 1) {
        checked += 1;
        const res = validateRuleElement(entry.rules[i]);
        if (!res.valid) {
          failures.push(`template:${id}[${i}]: ${res.errors.join("; ")}`);
        }
      }
    }

    for (const [id, entry] of Object.entries(catalog.curatedOverlays.abilities)) {
      for (let i = 0; i < entry.rules.length; i += 1) {
        checked += 1;
        const res = validateRuleElement(entry.rules[i]);
        if (!res.valid) {
          failures.push(`ability:${id}[${i}]: ${res.errors.join("; ")}`);
        }
      }
    }

    expect(checked).toBe(catalog.counts.curatedOverlayRules);
    expect(checked).toBeGreaterThanOrEqual(100);
    expect(failures).toEqual([]);
  });
});

describe("Wave C5 pure-TS monster templates engine", () => {
  it("contains >= 20 iconic templates and normalizes aliases/variants fail-closed", () => {
    expect(MONSTER_TEMPLATE_IDS.length).toBeGreaterThanOrEqual(20);

    expect(normalizeTemplateId("Advanced (Quick)")).toBe("advanced");
    expect(normalizeTemplateId("Advanced (Rebuild)")).toBe("advanced");
    expect(normalizeTemplateId("young_quick")).toBe("young");
    expect(normalizeTemplateId("Giant-Rebuild")).toBe("giant");
    expect(normalizeTemplateId("halfDragon")).toBe("half-dragon");
    expect(normalizeTemplateId("Half_Fiend")).toBe("half-fiend");
    expect(normalizeTemplateId("Half Celestial")).toBe("half-celestial");
    expect(normalizeTemplateId("feyCreature")).toBe("fey-creature");
    expect(normalizeTemplateId("shadow_creature")).toBe("shadow-creature");
    expect(normalizeTemplateId("Counterpoised")).toBe("counterpoised");
    expect(normalizeTemplateId("Clockwork")).toBe("clockwork");
    expect(normalizeTemplateId("Mighty")).toBe("mighty");

    // Fail-closed negatives
    expect(normalizeTemplateId("")).toBeNull();
    expect(normalizeTemplateId("   ")).toBeNull();
    expect(normalizeTemplateId("unknown-template")).toBeNull();
    expect(normalizeTemplateId(" (Quick) ")).toBeNull();
    expect(normalizeTemplateId(null)).toBeNull();
    expect(normalizeTemplateId(123)).toBeNull();
  });

  it("handles fractional CR ladder and size clamping accurately", () => {
    expect(adjustChallengeRating(0.125, -1)).toBe(0.125);
    expect(adjustChallengeRating(0.5, -1)).toBeCloseTo(1 / 3, 5);
    expect(adjustChallengeRating(1, -1)).toBe(0.5);
    expect(adjustChallengeRating(0.5, 1)).toBe(1);
    expect(adjustChallengeRating(4, 1)).toBe(5);
    expect(adjustChallengeRating(4, -1)).toBe(3);

    expect(stepTemplateSize("fine", -1)).toBe("fine");
    expect(stepTemplateSize("col", 1)).toBe("col");
    expect(stepTemplateSize("med", 1)).toBe("lg");
    expect(stepTemplateSize("med", -1)).toBe("sm");
  });

  it("evaluates Advanced, Young, and Giant templates accurately", () => {
    const advanced = evaluateTemplateApplication({
      baseCr: 4,
      baseHd: 6,
      baseSize: "med",
      baseCreatureType: "humanoid",
      baseAbilities: { str: 10, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
      templateIds: ["Advanced (Rebuild)"],
    });
    expect(advanced.ok).toBe(true);
    expect(advanced.newCr).toBe(5);
    expect(advanced.naturalArmorDelta).toBe(2);
    expect(advanced.abilityScores).toEqual({ str: 14, dex: 16, con: 16, int: 14, wis: 14, cha: 14 });

    // Advanced skips +4 Int when Int <= 2
    const advancedAnimal = evaluateTemplateApplication({
      baseCr: 2,
      baseHd: 3,
      baseSize: "med",
      baseCreatureType: "animal",
      baseAbilities: { str: 14, dex: 12, con: 14, int: 2, wis: 12, cha: 6 },
      templateIds: ["advanced"],
    });
    expect(advancedAnimal.ok).toBe(true);
    expect(advancedAnimal.abilityScores.int).toBe(2);
    expect(advancedAnimal.abilityScores.str).toBe(18);

    const young = evaluateTemplateApplication({
      baseCr: 1,
      baseHd: 2,
      baseSize: "med",
      baseCreatureType: "humanoid",
      baseAbilities: { str: 12, dex: 10, con: 12, int: 10, wis: 10, cha: 10 },
      templateIds: ["Young (Quick)"],
    });
    expect(young.ok).toBe(true);
    expect(young.newCr).toBe(0.5);
    expect(young.newSize).toBe("sm");
    expect(young.naturalArmorDelta).toBe(-2);
    expect(young.abilityScores).toEqual({ str: 8, dex: 14, con: 8, int: 10, wis: 10, cha: 10 });

    const youngMinCr = evaluateTemplateApplication({
      baseCr: 0.125,
      baseHd: 1,
      baseSize: "fine",
      baseCreatureType: "vermin",
      baseAbilities: { str: 6, dex: 12, con: 10, int: null, wis: 10, cha: 6 },
      templateIds: ["young"],
    });
    expect(youngMinCr.ok).toBe(true);
    expect(youngMinCr.newCr).toBe(0.125);
    expect(youngMinCr.newSize).toBe("fine");
    expect(youngMinCr.abilityScores.int).toBeNull();

    const giant = evaluateTemplateApplication({
      baseCr: 3,
      baseHd: 4,
      baseSize: "lg",
      baseCreatureType: "animal",
      baseAbilities: { str: 16, dex: 12, con: 14, int: 2, wis: 12, cha: 6 },
      templateIds: ["giant"],
    });
    expect(giant.ok).toBe(true);
    expect(giant.newCr).toBe(4);
    expect(giant.newSize).toBe("huge");
    expect(giant.naturalArmorDelta).toBe(3);
    expect(giant.abilityScores).toEqual({ str: 20, dex: 10, con: 18, int: 2, wis: 12, cha: 6 });
  });

  it("scales Celestial and Fiendish CR/DR/ER/SR accurately at 3 HD, 7 HD, and 12 HD", () => {
    const cel3 = evaluateTemplateApplication({
      baseCr: 2, baseHd: 3, baseSize: "med", baseCreatureType: "animal",
      baseAbilities: { str: 14 }, templateIds: ["celestial"],
    });
    expect(cel3.ok).toBe(true);
    expect(cel3.newCr).toBe(2);
    expect(cel3.dr).toEqual([]);
    expect(cel3.energyResistance).toEqual({ acid: 5, cold: 5, electricity: 5 });
    expect(cel3.spellResistance).toBe(7);
    expect(cel3.flags.smiteEvil).toBe(true);

    const cel7 = evaluateTemplateApplication({
      baseCr: 5, baseHd: 7, baseSize: "lg", baseCreatureType: "animal",
      baseAbilities: { str: 18 }, templateIds: ["celestial"],
    });
    expect(cel7.ok).toBe(true);
    expect(cel7.newCr).toBe(6);
    expect(cel7.dr).toEqual([{ value: 5, bypassLogic: "or", bypassTraits: ["evil"] }]);
    expect(cel7.energyResistance).toEqual({ acid: 10, cold: 10, electricity: 10 });
    expect(cel7.spellResistance).toBe(11);

    const fiend12 = evaluateTemplateApplication({
      baseCr: 9, baseHd: 12, baseSize: "huge", baseCreatureType: "magical-beast",
      baseAbilities: { str: 22 }, templateIds: ["fiendish"],
    });
    expect(fiend12.ok).toBe(true);
    expect(fiend12.newCr).toBe(10);
    expect(fiend12.dr).toEqual([{ value: 10, bypassLogic: "or", bypassTraits: ["good"] }]);
    expect(fiend12.energyResistance).toEqual({ cold: 15, fire: 15 });
    expect(fiend12.spellResistance).toBe(15);
    expect(fiend12.flags.smiteGood).toBe(true);
  });

  it("handles Half-Fiend, Half-Celestial, Fey Creature, Shadow Creature, Half-Dragon, and Clockwork templates", () => {
    const hf4 = evaluateTemplateApplication({
      baseCr: 3, baseHd: 4, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["half-fiend"],
    });
    expect(hf4.newCr).toBe(4);
    expect(hf4.newCreatureType).toBe("outsider");
    expect(hf4.immunities).toContain("poison");
    expect(hf4.dr).toEqual([{ value: 5, bypassLogic: "or", bypassTraits: ["magic"] }]);
    expect(hf4.spellResistance).toBe(15);

    const hf7 = evaluateTemplateApplication({
      baseCr: 5, baseHd: 7, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["halfFiend"],
    });
    expect(hf7.newCr).toBe(7);
    expect(hf7.spellResistance).toBe(18);

    const hc12 = evaluateTemplateApplication({
      baseCr: 9, baseHd: 12, baseSize: "lg", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["half-celestial"],
    });
    expect(hc12.newCr).toBe(12);
    expect(hc12.newCreatureType).toBe("outsider");
    expect(hc12.immunities).toContain("disease");
    expect(hc12.dr).toEqual([{ value: 10, bypassLogic: "or", bypassTraits: ["magic"] }]);
    expect(hc12.energyResistance).toEqual({ acid: 10, cold: 10, electricity: 10 });
    expect(hc12.spellResistance).toBe(23);
    expect(hc12.flags.smiteEvil).toBe(true);

    const fey = evaluateTemplateApplication({
      baseCr: 8, baseHd: 12, baseSize: "med", baseCreatureType: "vermin",
      baseAbilities: { str: 10, dex: 10, con: 10, int: null, wis: 10, cha: 10 },
      templateIds: ["fey-creature"],
    });
    expect(fey.ok).toBe(true);
    expect(fey.newCreatureType).toBe("fey");
    expect(fey.newCr).toBe(10);
    expect(fey.abilityScores.int).toBe(3);
    expect(fey.dr).toEqual([{ value: 10, bypassLogic: "or", bypassTraits: ["coldIron"] }]);

    const shadow = evaluateTemplateApplication({
      baseCr: 6, baseHd: 8, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["shadow-creature"],
    });
    expect(shadow.newCr).toBe(7);
    expect(shadow.spellResistance).toBe(13);
    expect(shadow.dr).toEqual([{ value: 5, bypassLogic: "or", bypassTraits: ["magic"] }]);

    const hd = evaluateTemplateApplication({
      baseCr: 4, baseHd: 6, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: { str: 10, con: 10, int: 10, cha: 10 }, templateIds: ["half-dragon"],
    });
    expect(hd.newCr).toBe(6);
    expect(hd.newCreatureType).toBe("dragon");
    expect(hd.immunities).toEqual(["paralysis", "sleep"]);
    expect(hd.abilityScores.str).toBe(18);
    expect(hd.abilityScores.con).toBe(16);
    expect(hd.flags.breathWeapon).toBe(true);
    expect(hd.flags.flight).toBe(true);

    const cw = evaluateTemplateApplication({
      baseCr: 5, baseHd: 6, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: { con: 14, dex: 10 }, templateIds: ["clockwork"],
    });
    expect(cw.ok).toBe(true);
    expect(cw.newCreatureType).toBe("construct");
    expect(cw.abilityScores.con).toBeNull();
    expect(cw.abilityScores.dex).toBe(12);
  });

  it("handles Vampire, Lich, Ghost, Skeleton, and Zombie undead transitions and non-stacking merges", () => {
    const vampire = evaluateTemplateApplication({
      baseCr: 5, baseHd: 7, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: { str: 12, dex: 12, con: 12, int: 10, wis: 10, cha: 12 },
      templateIds: ["vampire"],
    });
    expect(vampire.ok).toBe(true);
    expect(vampire.newCr).toBe(7);
    expect(vampire.newCreatureType).toBe("undead");
    expect(vampire.usesChaForHpAndFort).toBe(true);
    expect(vampire.abilityScores.con).toBeNull();
    expect(vampire.abilityScores.str).toBe(18);
    expect(vampire.abilityScores.cha).toBe(16);
    expect(vampire.dr).toEqual([{ value: 10, bypassLogic: "and", bypassTraits: ["alchemicalSilver", "magic"] }]);
    expect(vampire.flags.channelResistance).toBe(4);
    expect(vampire.flags.fastHealing).toBe(5);

    const lich = evaluateTemplateApplication({
      baseCr: 10, baseHd: 11, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: { con: 14, int: 20, wis: 12, cha: 14 },
      templateIds: ["lich"],
    });
    expect(lich.ok).toBe(true);
    expect(lich.newCr).toBe(12);
    expect(lich.newCreatureType).toBe("undead");
    expect(lich.usesChaForHpAndFort).toBe(true);
    expect(lich.abilityScores.con).toBeNull();
    expect(lich.dr).toEqual([{ value: 15, bypassLogic: "and", bypassTraits: ["bludgeoning", "magic"] }]);
    expect(lich.immunities).toContain("cold");
    expect(lich.immunities).toContain("electricity");

    const ghost = evaluateTemplateApplication({
      baseCr: 6, baseHd: 8, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: { con: 14, cha: 14 },
      templateIds: ["advanced", "ghost"],
    });
    expect(ghost.ok).toBe(true);
    expect(ghost.newCreatureType).toBe("undead");
    expect(ghost.usesChaForHpAndFort).toBe(true);
    expect(ghost.abilityScores.con).toBeNull();
    expect(ghost.flags.incorporeal).toBe(true);
    expect(ghost.setsNaturalArmorToZero).toBe(true);
    expect(ghost.naturalArmorDelta).toBe(0);

    const skel = evaluateTemplateApplication({
      baseCr: 1, baseHd: 2, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: { str: 12, dex: 12, con: 12, int: 10, wis: 12, cha: 14 },
      templateIds: ["skeleton"],
    });
    expect(skel.newCreatureType).toBe("undead");
    expect(skel.abilityScores.con).toBeNull();
    expect(skel.abilityScores.int).toBeNull();
    expect(skel.abilityScores.wis).toBe(10);
    expect(skel.abilityScores.cha).toBe(10);
    expect(skel.dr).toEqual([{ value: 5, bypassLogic: "or", bypassTraits: ["bludgeoning"] }]);

    // Non-stacking ER/SR across multiple compatible templates (max, never sum)
    const stacked = evaluateTemplateApplication({
      baseCr: 6, baseHd: 8, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["celestial", "shadow-creature"],
    });
    expect(stacked.ok).toBe(true);
    expect(stacked.newCr).toBe(8);
    expect(stacked.energyResistance.cold).toBe(10); // max(10, 10), NOT 20!
    expect(stacked.spellResistance).toBe(14); // max(8+5=13, 8+6=14), NOT 27!
  });

  it("rejects incompatible pairs, invalid base types, duplicates, and unknown templates", () => {
    const celFiend = evaluateTemplateApplication({
      baseCr: 5, baseHd: 5, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["celestial", "fiendish"],
    });
    expect(celFiend.ok).toBe(false);
    expect(celFiend.errors.length).toBeGreaterThan(0);

    const entRes = evaluateTemplateApplication({
      baseCr: 5, baseHd: 5, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["entropic", "resolute"],
    });
    expect(entRes.ok).toBe(false);

    const skelZom = evaluateTemplateApplication({
      baseCr: 2, baseHd: 2, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["skeleton", "zombie"],
    });
    expect(skelZom.ok).toBe(false);

    const youngGiant = evaluateTemplateApplication({
      baseCr: 2, baseHd: 2, baseSize: "med", baseCreatureType: "animal",
      baseAbilities: {}, templateIds: ["young", "giant"],
    });
    expect(youngGiant.ok).toBe(false);

    const skelConstruct = evaluateTemplateApplication({
      baseCr: 5, baseHd: 6, baseSize: "lg", baseCreatureType: "construct",
      baseAbilities: { con: null }, templateIds: ["skeleton"],
    });
    expect(skelConstruct.ok).toBe(false);

    const lichUndead = evaluateTemplateApplication({
      baseCr: 5, baseHd: 6, baseSize: "med", baseCreatureType: "undead",
      baseAbilities: { con: null }, templateIds: ["lich"],
    });
    expect(lichUndead.ok).toBe(false);

    // T2-01 regressions: half-* templates blocked on undead/construct; clockwork incompatible with undead templates
    for (const tpl of ["half-dragon", "half-fiend", "half-celestial"]) {
      for (const bt of ["undead", "construct"]) {
        expect(
          evaluateTemplateApplication({
            baseCr: 4, baseHd: 5, baseSize: "med", baseCreatureType: bt,
            baseAbilities: { con: null }, templateIds: [tpl],
          }).ok,
        ).toBe(false);
      }
    }
    expect(
      evaluateTemplateApplication({
        baseCr: 4, baseHd: 5, baseSize: "med", baseCreatureType: "humanoid",
        baseAbilities: {}, templateIds: ["skeleton", "clockwork"],
      }).ok,
    ).toBe(false);
    expect(
      evaluateTemplateApplication({
        baseCr: 4, baseHd: 5, baseSize: "med", baseCreatureType: "humanoid",
        baseAbilities: {}, templateIds: ["vampire", "clockwork"],
      }).ok,
    ).toBe(false);

    const dupVariant = evaluateTemplateApplication({
      baseCr: 5, baseHd: 6, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["Advanced (Quick)", "Advanced (Rebuild)"],
    });
    expect(dupVariant.ok).toBe(false);

    const unknown = evaluateTemplateApplication({
      baseCr: 5, baseHd: 6, baseSize: "med", baseCreatureType: "humanoid",
      baseAbilities: {}, templateIds: ["totally-bogus-template"],
    });
    expect(unknown.ok).toBe(false);
  });
});

describe("Wave C5 live ActorPreparationPipeline execution of curated overlays", () => {
  const pipeline = createActorPreparationPipeline();

  it("executes Celestial HD-scaled DR/ER and deferred Smite Evil toggle in Stage 5", () => {
    const celestialRules = catalog.curatedOverlays.templates["8kHcvgFNoGObDhQ8"]!.rules;

    const prep3 = pipeline.prepare({
      actorId: "cel-3",
      rulesetVariant: "paizo_1pp",
      rules: celestialRules,
      baseRollContext: emptyContext(),
      level: 3,
      bab: 3,
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 16 },
    });
    expect(prep3.stage4.derived.defenses.dr).toEqual([]);
    expect(prep3.stage4.derived.defenses.energyResistance.get("acid")).toBe(5);
    expect(prep3.stage4.derived.defenses.energyResistance.get("cold")).toBe(5);
    expect(prep3.stage4.derived.defenses.energyResistance.get("electricity")).toBe(5);

    const prep7 = pipeline.prepare({
      actorId: "cel-7",
      rulesetVariant: "paizo_1pp",
      rules: celestialRules,
      baseRollContext: emptyContext(),
      level: 7,
      bab: 7,
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 16 },
    });
    expect(prep7.stage4.derived.defenses.dr).toHaveLength(1);
    expect(prep7.stage4.derived.defenses.dr[0]!.value).toBe(5);
    expect(prep7.stage4.derived.defenses.dr[0]!.bypassTraits).toEqual(["evil"]);
    expect(prep7.stage4.derived.defenses.energyResistance.get("acid")).toBe(10);

    const prep12 = pipeline.prepare({
      actorId: "cel-12",
      rulesetVariant: "paizo_1pp",
      rules: celestialRules,
      baseRollContext: emptyContext(),
      level: 12,
      bab: 12,
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 16 },
    });
    expect(prep12.stage4.derived.defenses.dr[0]!.value).toBe(10);
    expect(prep12.stage4.derived.defenses.energyResistance.get("electricity")).toBe(15);

    // Stage 5 Smite Evil off vs on (+3 Cha to attack, +12 HD to damage)
    const smiteOffAtk = pipeline.evaluateRollContext(prep12, "melee-attack");
    const smiteOnAtk = pipeline.evaluateRollContext(prep12, "melee-attack", ["template:celestial:smite-evil"]);
    expect(smiteOffAtk.domainDelta).toBe(0);
    expect(smiteOnAtk.domainDelta).toBe(3);

    const smiteOnDmg = pipeline.evaluateRollContext(prep12, "melee-damage", ["template:celestial:smite-evil"]);
    expect(smiteOnDmg.domainDelta).toBe(12);
  });

  it("executes Advanced (Rebuild) Int gate, Ghost deflection AC, and Lich DR 15/bludgeoning and magic", () => {
    const advRules = catalog.curatedOverlays.templates["68lE3FXyBY9P6I7o"]!.rules;
    const advSentient = pipeline.prepare({
      actorId: "adv-sentient",
      rulesetVariant: "paizo_1pp",
      rules: advRules,
      baseRollContext: emptyContext(),
      level: 5,
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      rollOptionToggles: { "template:advanced-rebuild:int-above-2": true },
    });
    expect(advSentient.stage2.abilityTotals.int).toBe(14);
    expect(advSentient.stage2.abilityTotals.str).toBe(14);
    expect(advSentient.stage4.derived.ac.normal).toBe(14); // 10 + 2 (Dex +4 -> +2) + 2 (NA)

    const advAnimal = pipeline.prepare({
      actorId: "adv-animal",
      rulesetVariant: "paizo_1pp",
      rules: advRules,
      baseRollContext: emptyContext(),
      level: 5,
      baseAbilities: { str: 10, dex: 10, con: 10, int: 2, wis: 10, cha: 10 },
      rollOptionToggles: { "template:advanced-rebuild:int-above-2": false },
    });
    expect(advAnimal.stage2.abilityTotals.int).toBe(2);
    expect(advAnimal.stage2.abilityTotals.str).toBe(14);

    const ghostRules = catalog.curatedOverlays.templates["718KMxAaTejfY2co"]!.rules;
    const ghostPrep = pipeline.prepare({
      actorId: "ghost-1",
      rulesetVariant: "paizo_1pp",
      rules: ghostRules,
      baseRollContext: emptyContext(),
      level: 8,
      baseAbilities: { str: 10, dex: 12, con: 10, int: 10, wis: 10, cha: 14 },
    });
    // Cha becomes 18 (+4 mod) -> Deflection AC +4; Dex +1 -> AC 15
    expect(ghostPrep.stage2.abilityTotals.cha).toBe(18);
    expect(ghostPrep.stage4.derived.ac.normal).toBe(15);
    expect(ghostPrep.stage4.derived.ac.touch).toBe(15);
    expect(ghostPrep.stage1.activeOptions.has("self:trait:incorporeal")).toBe(true);

    const lichRules = catalog.curatedOverlays.templates["honQfTrmEEvFQ3hp"]!.rules;
    const lichPrep = pipeline.prepare({
      actorId: "lich-1",
      rulesetVariant: "paizo_1pp",
      rules: lichRules,
      baseRollContext: emptyContext(),
      level: 11,
      baseAbilities: { int: 20, wis: 12, cha: 14 },
    });
    expect(lichPrep.stage4.derived.defenses.dr[0]).toMatchObject({
      value: 15,
      bypassLogic: "and",
      bypassTraits: ["bludgeoning", "magic"],
    });
    expect(lichPrep.stage4.derived.defenses.damageImmunities.has("cold")).toBe(true);
    expect(lichPrep.stage4.derived.defenses.damageImmunities.has("electricity")).toBe(true);
  });

  it("executes curated UMR overlays (Frightful Presence aura, Grab trigger, Channel Resistance)", () => {
    const frightRules = catalog.curatedOverlays.abilities["tbYOVRDBl2uywz2o"]!.rules;
    const grabRules = catalog.curatedOverlays.abilities["gliqmaokX6kcR9eU"]!.rules;
    const channelResRules = catalog.curatedOverlays.abilities["1e5wGWxYWt0maxmB"]!.rules;

    const prep = pipeline.prepare({
      actorId: "dragon-1",
      rulesetVariant: "paizo_1pp",
      rules: [...frightRules, ...grabRules, ...channelResRules],
      baseRollContext: emptyContext(),
      level: 10,
      baseAbilities: { cha: 16, str: 20, con: 18 },
    });

    // Aura DC = 10 + floor(10/2) + 3 = 18
    expect(prep.stage4.derived.auras).toHaveLength(1);
    expect(prep.stage4.derived.auras[0]!.slug).toBe("frightful-presence");
    expect(prep.stage4.derived.auras[0]!.effects[0]!.save!.dc).toBe(18);

    // Grab fires for natural melee weapon, blocked for ranged weapon
    const grabHit = pipeline.evaluateRollContext(prep, "melee-attack", {
      event: "on-hit",
      weapon: { isMelee: true, handedness: "natural", damageTypes: ["bludgeoning"] },
    });
    expect(grabHit.actionTriggers).toHaveLength(1);
    expect(grabHit.actionTriggers[0]!.outcome.kind).toBe("free-maneuver");

    const grabRanged = pipeline.evaluateRollContext(prep, "ranged-attack", {
      event: "on-hit",
      weapon: { isMelee: false, handedness: "2h", damageTypes: ["piercing"] },
    });
    expect(grabRanged.actionTriggers).toHaveLength(0);

    // Channel Resistance gated behind save:vs:channel-energy
    expect(pipeline.evaluateRollContext(prep, "will").domainDelta).toBe(0);
    expect(pipeline.evaluateRollContext(prep, "will", ["save:vs:channel-energy"]).domainDelta).toBe(4);
  });

  it("enforces T2-02 Giant/Young Quick splits, T2-03 signed Cha save DCs, and T2-04 planar smites + Freeze marker", () => {
    // T2-02: Giant (Quick) — no bogus AC bonus, melee +2 / ranged -1 / melee-damage +2
    const giantQuickRules = catalog.curatedOverlays.templates["bBZEesM8WLIGPhKw"]!.rules;
    const giantPrep = pipeline.prepare({
      actorId: "giant-q",
      rulesetVariant: "paizo_1pp",
      rules: giantQuickRules,
      baseRollContext: emptyContext(),
      level: 6,
      bab: 6,
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    });
    expect(giantPrep.stage4.derived.ac.normal).toBe(10);
    expect(giantPrep.stage4.derived.attack.melee).toBe(8);
    expect(giantPrep.stage4.derived.attack.ranged).toBe(5);
    expect(giantPrep.stage4.derived.damage.melee).toBe(2);
    expect(giantPrep.stage4.derived.damage.ranged).toBe(0);

    // T2-02: Young (Quick) — no bogus AC bonus, melee -2 / ranged +2 / will -2 / melee-damage -2
    const youngQuickRules = catalog.curatedOverlays.templates["44qA5JCwx2Cii3hx"]!.rules;
    const youngPrep = pipeline.prepare({
      actorId: "young-q",
      rulesetVariant: "paizo_1pp",
      rules: youngQuickRules,
      baseRollContext: emptyContext(),
      level: 4,
      bab: 4,
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    });
    expect(youngPrep.stage4.derived.ac.normal).toBe(10);
    expect(youngPrep.stage4.derived.attack.melee).toBe(2);
    expect(youngPrep.stage4.derived.attack.ranged).toBe(6);
    expect(youngPrep.stage4.derived.damage.melee).toBe(-2);
    expect(youngPrep.stage4.derived.saves.will).toBe(-2);
    expect(youngPrep.stage4.derived.saves.fort).toBe(-2);
    expect(youngPrep.stage4.derived.saves.ref).toBe(2);

    // T2-03: Signed Cha mod in Save DCs for Frightful Presence, Fear Aura, Paralyzing Touch (Cha 6 -> -2)
    const frightRules = catalog.curatedOverlays.abilities["tbYOVRDBl2uywz2o"]!.rules;
    const fearRules = catalog.curatedOverlays.abilities["7oahBi33JdZ1DjAn"]!.rules;
    const paraRules = catalog.curatedOverlays.abilities["FFUzHo7zlM6B0Xsw"]!.rules;
    const lowChaPrep = pipeline.prepare({
      actorId: "low-cha",
      rulesetVariant: "paizo_1pp",
      rules: [...frightRules, ...fearRules, ...paraRules],
      baseRollContext: emptyContext(),
      level: 10,
      baseAbilities: { cha: 6 },
    });
    // DC = 10 + floor(10/2) + (-2) = 13
    const frightAura = lowChaPrep.stage4.derived.auras.find((a) => a.slug === "frightful-presence")!;
    const fearAura = lowChaPrep.stage4.derived.auras.find((a) => a.slug === "fear-aura")!;
    expect(frightAura.effects[0]!.save!.dc).toBe(13);
    expect(fearAura.effects[0]!.save!.dc).toBe(13);
    const paraRule = paraRules[0] as { outcome?: { save?: { dc?: string } } };
    expect(paraRule.outcome?.save?.dc).toBe("10 + floor(@details.level.value / 2) + @abilities.cha.mod");

    // T2-04: Entropic / Resolute / Counterpoised Smite Damage & Attack
    for (const [id, opt] of [
      ["pF1B9lqYMsFF7mie", "template:entropic:smite-law"],
      ["cNJjgY50ypSjk2zk", "template:resolute:smite-chaos"],
      ["M8xes1clRb7IzKfE", "template:counterpoised:smite-bias"],
    ] as const) {
      const prep = pipeline.prepare({
        actorId: id,
        rulesetVariant: "paizo_1pp",
        rules: catalog.curatedOverlays.templates[id]!.rules,
        baseRollContext: emptyContext(),
        level: 8,
        bab: 8,
        baseAbilities: { cha: 16 },
      });
      expect(pipeline.evaluateRollContext(prep, "melee-attack", [opt]).domainDelta).toBe(3);
      expect(pipeline.evaluateRollContext(prep, "melee-damage", [opt]).domainDelta).toBe(8);
    }

    // T2-04: Freeze has no +20 Stealth FlatModifier
    const freezeRules = catalog.curatedOverlays.abilities["P3r81I2PlyyDXkzL"]!.rules;
    expect(freezeRules.some((r) => r.key === "FlatModifier")).toBe(false);
    expect(freezeRules[0]!.key).toBe("RollOption");
  });
});

describe("Wave C5 Stage-2 CompiledRuleIndex & barrel integration", () => {
  it("loads all 15 compiled packs via loadCompiledRuleIndex() and indexes monster entries & overlays in O(1)", async () => {
    const overridesDir = path.resolve(process.cwd(), "packs/next-overrides");
    const requested: string[] = [];
    const loadedIndex = await loadCompiledRuleIndex((filename) => {
      requested.push(filename);
      return JSON.parse(fs.readFileSync(path.join(overridesDir, filename), "utf8"));
    });

    expect(requested).toHaveLength(Object.keys(COMPILED_PACK_FILENAMES).length);
    expect(requested).toContain(COMPILED_PACK_FILENAMES.monsterCatalog);

    const stats = loadedIndex.getStats();
    expect(stats.monsterCatalogCount).toBe(430);
    expect(stats.curatedMonsterOverlayCount).toBe(108);
    expect(loadedIndex.getAllCuratedMonsterOverlays()).toHaveLength(108);

    // O(1) lookup by ID, tag, name, 4-seg UUID, 3-seg UUID, and legacy Compendium.pf1.* UUID
    const celEntry = loadedIndex.getCompiledMonsterEntry("8kHcvgFNoGObDhQ8");
    expect(celEntry).toBeDefined();
    expect(celEntry?.name).toBe("Celestial");
    expect(loadedIndex.getCompiledMonsterEntry(celEntry!.tag)?.id).toBe("8kHcvgFNoGObDhQ8");
    expect(loadedIndex.getCompiledMonsterEntry("celestial")?.id).toBe("8kHcvgFNoGObDhQ8");
    expect(loadedIndex.getCompiledMonsterEntry(celEntry!.uuid)?.id).toBe("8kHcvgFNoGObDhQ8");
    const celThreeSeg = celEntry!.uuid.replace(".Item.", ".");
    const celLegacy = celEntry!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1.");
    expect(loadedIndex.getCompiledMonsterEntry(celThreeSeg)?.id).toBe("8kHcvgFNoGObDhQ8");
    expect(loadedIndex.getCompiledMonsterEntry(celLegacy)?.id).toBe("8kHcvgFNoGObDhQ8");

    const celOverlay = loadedIndex.getCuratedMonsterOverlay("8kHcvgFNoGObDhQ8");
    expect(celOverlay).toBeDefined();
    expect(celOverlay?.rules.length).toBeGreaterThan(0);
    expect(loadedIndex.getCuratedMonsterOverlay(celEntry!.tag)?.id).toBe("8kHcvgFNoGObDhQ8");
    expect(loadedIndex.getCuratedMonsterOverlay("Celestial")?.id).toBe("8kHcvgFNoGObDhQ8");
    expect(loadedIndex.getCuratedMonsterOverlay(celEntry!.uuid)?.id).toBe("8kHcvgFNoGObDhQ8");
    expect(loadedIndex.getCuratedMonsterOverlay(celThreeSeg)?.id).toBe("8kHcvgFNoGObDhQ8");
    expect(loadedIndex.getCuratedMonsterOverlay(celLegacy)?.id).toBe("8kHcvgFNoGObDhQ8");

    // UMR overlay lookup by ID, name, and legacy UUID
    const frightOverlay = loadedIndex.getCuratedMonsterOverlay("tbYOVRDBl2uywz2o");
    expect(frightOverlay?.name).toBe("Frightful Presence");
    expect(loadedIndex.getCuratedMonsterOverlay("frightful presence")?.id).toBe("tbYOVRDBl2uywz2o");
    expect(
      loadedIndex.getCuratedMonsterOverlay(
        frightOverlay!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."),
      )?.id,
    ).toBe("tbYOVRDBl2uywz2o");
  });

  it("re-exports monster-templates-engine from module/rules/index.ts and universal-monster-rules from module/combat-next/index.ts", () => {
    expect(BARREL_MONSTER_TEMPLATES).toBe(MONSTER_TEMPLATES);
    expect(barrelEvaluateTemplateApplication).toBe(evaluateTemplateApplication);
    expect(BARREL_SWARM_CONSTITUENT_SIZES).toEqual(["fine", "diminutive", "tiny"]);
    expect(typeof barrelEvaluateRegenerationTick).toBe("function");
    expect(barrelEvaluateSwarmDefenses({ constituentSize: "fine" })?.weaponDamageMultiplier).toBe(0);
  });
});
