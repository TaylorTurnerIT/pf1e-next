import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import {
  PF1_RULE_ELEMENT_KEYS,
  type ArchetypeReplaceRule,
  type PF1RuleElementKey,
  type PF1RuleElementSource,
  type RollContext,
} from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  evaluateArchetypeReplacements,
  evaluateRollContext,
  validateRuleElement,
  type ClassFeatureDescriptor,
} from "../../module/rules/index";
import {
  loadCompiledRuleIndex,
  type CompiledArchetypeEntry,
  type CompiledArchetypeRulesPack,
  type CompiledOverridesManifest,
} from "../../module/rules/compiled-index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs", "next-overrides");
const RULE_KEY_SET = new Set<string>(PF1_RULE_ELEMENT_KEYS);

const ALL_26_CLASSES = [
  "alchemist",
  "arcanist",
  "barbarian",
  "bard",
  "bloodrager",
  "cavalier",
  "cleric",
  "druid",
  "fighter",
  "gunslinger",
  "hunter",
  "inquisitor",
  "investigator",
  "magus",
  "monk",
  "oracle",
  "paladin",
  "ranger",
  "rogue",
  "slayer",
  "sorcerer",
  "summoner",
  "swashbuckler",
  "warpriest",
  "witch",
  "wizard",
] as const;

interface CuratedArchetypeEntry extends CompiledArchetypeEntry {
  readonly original_book_verified: false;
}

interface CuratedOverridesBundle {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly archetypes: readonly CuratedArchetypeEntry[];
  readonly ruleOverrides: readonly unknown[];
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function emptyCtx(options: readonly string[] = []): RollContext {
  return {
    options: new Set<string>(options),
    values: new Map<string, number | string>(),
  };
}

function collectRuleElements(node: unknown, out: PF1RuleElementSource[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectRuleElements(item, out);
    return;
  }
  if (node && typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if (typeof rec.key === "string" && RULE_KEY_SET.has(rec.key as PF1RuleElementKey)) {
      out.push(rec as unknown as PF1RuleElementSource);
    }
    for (const val of Object.values(rec)) collectRuleElements(val, out);
  }
}

function collectLegacyPf1Uuids(node: unknown, currentPath: string, out: string[]): void {
  if (typeof node === "string") {
    if (node.includes("Compendium.pf1.")) {
      out.push(`${currentPath}: ${node}`);
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => collectLegacyPf1Uuids(item, `${currentPath}[${i}]`, out));
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      collectLegacyPf1Uuids(v, `${currentPath}.${k}`, out);
    }
  }
}

describe("Wave C6 — Curated PF1e Archetype Expansion", () => {
  let curated: CuratedOverridesBundle;
  let compiledBaseline: CompiledArchetypeRulesPack;
  let mergedById: Map<string, CompiledArchetypeEntry>;

  beforeAll(() => {
    curated = readJson<CuratedOverridesBundle>(path.join(OVERRIDES_DIR, "curated_overrides.json"));
    compiledBaseline = readJson<CompiledArchetypeRulesPack>(
      path.join(OVERRIDES_DIR, "compiled_archetype_rules.json"),
    );

    mergedById = new Map<string, CompiledArchetypeEntry>();
    for (const entry of compiledBaseline.archetypes) {
      mergedById.set(entry.archetypeId, entry);
    }
    for (const entry of curated.archetypes) {
      mergedById.set(entry.archetypeId, entry);
    }
  });

  const requireArch = (id: string): CompiledArchetypeEntry => {
    const found = mergedById.get(id);
    if (!found) throw new Error(`Missing archetype: ${id}`);
    return found;
  };

  it("expands curated archetypes to >= 76 while leaving ruleOverrides untouched at 85", () => {
    expect(curated.archetypes.length).toBeGreaterThanOrEqual(76);
    expect(curated.ruleOverrides.length).toBe(85);
    expect(curated.original_book_verified).toBe(false);
  });

  it("contains zero duplicate curated IDs and zero collisions with the 41 base IR archetypes", () => {
    const curatedIds = new Set<string>();
    const dupes: string[] = [];
    for (const arch of curated.archetypes) {
      if (curatedIds.has(arch.archetypeId)) dupes.push(arch.archetypeId);
      curatedIds.add(arch.archetypeId);
    }
    expect(dupes).toEqual([]);

    // Identify the 41 base IR archetypes (non-curated entries in compiled_archetype_rules.json)
    // and verify Stage 2 merged all 84 curated archetypes + 41 base IR archetypes = 125 with zero duplicates.
    const compiledIds = new Set<string>();
    const compiledDupes: string[] = [];
    for (const arch of compiledBaseline.archetypes) {
      if (compiledIds.has(arch.archetypeId)) compiledDupes.push(arch.archetypeId);
      compiledIds.add(arch.archetypeId);
    }
    expect(compiledDupes).toEqual([]);

    const baseIrIds = new Set<string>(
      compiledBaseline.archetypes
        .filter((a) => !curatedIds.has(a.archetypeId))
        .map((a) => a.archetypeId),
    );
    expect(baseIrIds.size).toBe(41);

    const missingCurated = curated.archetypes
      .map((a) => a.archetypeId)
      .filter((id) => !compiledIds.has(id));
    expect(missingCurated).toEqual([]);

    expect(mergedById.size).toBe(curatedIds.size + baseIrIds.size);
    expect(mergedById.size).toBe(125);
    expect(compiledBaseline.totalCount).toBe(125);
  });

  it("covers all 26 core, base, hybrid, and unchained PF1e classes", () => {
    const countsByClass = new Map<string, number>();
    for (const arch of mergedById.values()) {
      countsByClass.set(arch.baseClassTag, (countsByClass.get(arch.baseClassTag) ?? 0) + 1);
    }
    const missing = ALL_26_CLASSES.filter((cls) => (countsByClass.get(cls) ?? 0) === 0);
    expect(missing).toEqual([]);
  });

  it("passes recursive validateRuleElement() on 100% of curated archetype rules with strict provenance and zero legacy UUIDs", () => {
    const invalid: string[] = [];
    let totalValidatedRules = 0;

    for (const arch of curated.archetypes) {
      expect(arch.original_book_verified).toBe(false);
      expect(arch.archetypeId).toBe(arch.rule.id);
      expect(arch.baseClassTag).toBe(arch.rule.baseClassTag);
      expect(arch.sourceBook.trim().length).toBeGreaterThan(0);

      const res = validateRuleElement(arch.rule);
      totalValidatedRules += 1;
      if (!res.valid) {
        invalid.push(`${arch.archetypeId}: ${res.errors.join("; ")}`);
      }

      // Explicitly validate every nested patchRule recursively
      for (let i = 0; i < arch.rule.alters.length; i += 1) {
        const patchRules = arch.rule.alters[i]!.patchRules ?? [];
        for (let j = 0; j < patchRules.length; j += 1) {
          const prRes = validateRuleElement(patchRules[j]);
          totalValidatedRules += 1;
          if (!prRes.valid) {
            invalid.push(`${arch.archetypeId}.alters[${i}].patchRules[${j}]: ${prRes.errors.join("; ")}`);
          }
        }
      }
    }

    expect(totalValidatedRules).toBeGreaterThanOrEqual(curated.archetypes.length);
    expect(invalid).toEqual([]);

    const collected: PF1RuleElementSource[] = [];
    collectRuleElements(curated.archetypes, collected);
    expect(collected.length).toBe(totalValidatedRules);

    const legacyRefs: string[] = [];
    collectLegacyPf1Uuids(curated.archetypes, "curated.archetypes", legacyRefs);
    expect(legacyRefs).toEqual([]);
  });

  it("accepts legal RAW multi-archetype combinations via evaluateArchetypeReplacements()", () => {
    const legalPairs: readonly (readonly [string, string, string])[] = [
      ["alchemist", "archetype:alchemist:beastmorph", "archetype:alchemist:vivisectionist"],
      ["rogue", "archetype:rogue:scout", "archetype:rogue:knife-master"],
      ["fighter", "archetype:fighter:eldritch-guardian", "archetype:fighter:weapon-master"],
      ["bloodrager", "archetype:bloodrager:steelblood", "archetype:bloodrager:primalist"],
      ["slayer", "archetype:slayer:deliverer", "archetype:slayer:sniper"],
      ["paladin", "archetype:paladin:hospitaler", "archetype:paladin:warrior-of-the-holy-light"],
      ["inquisitor", "archetype:inquisitor:preacher", "archetype:inquisitor:sacred-huntsmaster"],
      ["barbarian", "archetype:barbarian:dreadnought", "archetype:barbarian:invulnerable-rager"],
      ["cavalier", "archetype:cavalier:daring-champion", "archetype:cavalier:gendarme"],
      ["ranger", "archetype:ranger:guide", "archetype:ranger:infiltrator"],
    ];

    for (const [clsTag, idA, idB] of legalPairs) {
      const a = requireArch(idA);
      const b = requireArch(idB);
      const res = evaluateArchetypeReplacements(
        [a.rule, b.rule],
        [],
        { [clsTag]: 10 },
        emptyCtx(),
      );
      expect(res.conflicts, `${idA} + ${idB} should stack cleanly`).toEqual([]);
    }
  });

  it("rejects conflicting multi-archetype combinations via evaluateArchetypeReplacements()", () => {
    const conflictPairs: readonly (readonly [string, string, string, string])[] = [
      ["inquisitor", "archetype:inquisitor:sacred-huntsmaster", "archetype:inquisitor:monster-tactician", "judgment"],
      ["paladin", "archetype:paladin:hospitaler", "archetype:paladin:stonelord", "smite_evil"],
      ["paladin", "archetype:paladin:hospitaler", "archetype:paladin:sacred-servant", "smite_evil"],
      ["paladin", "archetype:paladin:oath-of-vengeance", "archetype:paladin:warrior-of-the-holy-light", "lay_on_hands"],
      ["monk", "archetype:monk:scaled-fist", "archetype:monk:zen-archer", "still_mind"],
      ["hunter", "archetype:hunter:divine-hunter", "archetype:hunter:feral-hunter", "animal_companion"],
      ["warpriest", "archetype:warpriest:arsenal-chaplain", "archetype:warpriest:sacred-fist", "sacred_weapon"],
      ["investigator", "archetype:investigator:empiricist", "archetype:investigator:lamplighter", "poison_lore"],
      ["magus", "archetype:magus:eldritch-archer", "archetype:magus:eldritch-scion", "arcane_pool"],
      ["alchemist", "archetype:alchemist:beastmorph", "archetype:alchemist:mindchemist", "mutagen"],
      ["barbarian", "archetype:barbarian:armored-hulk", "archetype:barbarian:titan-mauler", "fast_movement"],
      ["barbarian", "archetype:barbarian:mad-dog", "archetype:barbarian:titan-mauler", "uncanny_dodge"],
      ["wizard", "archetype:wizard:scrollmaster", "archetype:wizard:spellslinger", "arcane_bond"],
    ];

    for (const [clsTag, idA, idB, expectedFeature] of conflictPairs) {
      const a = requireArch(idA);
      const b = requireArch(idB);
      const res = evaluateArchetypeReplacements(
        [a.rule, b.rule],
        [],
        { [clsTag]: 10 },
        emptyCtx(),
      );
      expect(res.conflicts.length, `${idA} + ${idB} must conflict`).toBeGreaterThan(0);
      expect(
        res.conflicts.some((c) => c.featureTag.includes(expectedFeature)),
        `${idA} + ${idB} should conflict on ${expectedFeature}, got ${JSON.stringify(res.conflicts)}`,
      ).toBe(true);
    }

    // Explicit mutuallyExclusiveWith link on Monster Tactician -> Sacred Huntsmaster
    const mt = requireArch("archetype:inquisitor:monster-tactician");
    expect(mt.mutuallyExclusiveWith).toContain("archetype:inquisitor:sacred-huntsmaster");
  });

  it("prevents Scaled Fist CHA-to-AC from double-dipping with Oracle Sidestep Secret in the live pipeline", () => {
    const pipeline = createActorPreparationPipeline();
    const scaledFist = requireArch("archetype:monk:scaled-fist");

    const rules: PF1RuleElementSource[] = [
      scaledFist.rule,
      // Scaled Fist untyped CHA-to-AC (with abilitySource: "cha", abilityDerivation: "untypedAbilityMod")
      {
        key: "FlatModifier",
        selector: "ac",
        value: "max(0, @abilities.cha.mod)",
        bonusType: "untyped",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
        sourceTag: "archetype:monk:scaled-fist:ac_bonus",
        label: "Scaled Fist AC Bonus (Cha)",
      },
      // Oracle Lore Mystery Sidestep Secret (replaces Dex with Cha for AC)
      {
        key: "StatReplacement",
        target: "ac:dex",
        replacesAbility: "dex",
        withAbility: "cha",
        mode: "replace",
        sourceTag: "oracle:revelation:sidestep-secret",
        label: "Sidestep Secret",
      },
    ];

    const prepared = pipeline.prepare({
      actorId: "scaled-fist-oracle",
      rulesetVariant: "paizo_1pp",
      rules,
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 10, con: 12, int: 10, wis: 10, cha: 18 }, // +4 Cha, +0 Dex
      baseSize: "med",
      stature: "tall",
      level: 2,
      bab: 1,
      classes: { monk: 1, oracle: 1 },
      baseSaves: { fort: 2, ref: 2, will: 4 },
    });

    // Base 10 + 4 (Cha once, NOT 8!) = 14
    expect(prepared.stage4.derived.ac.ability).toBe("cha");
    expect(prepared.stage4.derived.ac.appliedAbilityMod).toBe(4);
    expect(prepared.stage4.derived.ac.normal).toBe(14);
  });

  it("enforces delayed feature unlocks and fires curated archetype patchRules accurately in ActorPreparationPipeline", () => {
    const pipeline = createActorPreparationPipeline();

    // 1. Feyspeaker delays Druid wild_shape to L6 and overrides castingAbility/babRate/skillsPerLevelDelta
    const feyspeaker = requireArch("archetype:druid:feyspeaker");
    const druidFeatures: readonly ClassFeatureDescriptor[] = [
      { classTag: "druid", featureTag: "class_feature:druid:wild_shape", minLevel: 4 },
      { classTag: "druid", featureTag: "class_feature:druid:nature_bond", minLevel: 1 },
    ];
    const feyL5 = evaluateArchetypeReplacements([feyspeaker.rule], druidFeatures, { druid: 5 }, emptyCtx());
    expect(feyL5.activeFeatures.some((f) => f.featureTag === "class_feature:druid:wild_shape")).toBe(false);
    expect(feyL5.classOverrides.get("druid")).toEqual({
      castingAbility: "cha",
      babRate: "low",
      skillsPerLevelDelta: 2,
    });
    const feyL6 = evaluateArchetypeReplacements([feyspeaker.rule], druidFeatures, { druid: 6 }, emptyCtx());
    expect(feyL6.activeFeatures.some((f) => f.featureTag === "class_feature:druid:wild_shape")).toBe(true);

    // 2. Mad Dog delays Barbarian rage to L4 and damage_reduction to L10, and replaces uncanny_dodge/improved_uncanny_dodge
    const madDog = requireArch("archetype:barbarian:mad-dog");
    const barbFeatures: readonly ClassFeatureDescriptor[] = [
      { classTag: "barbarian", featureTag: "class_feature:barbarian:rage", minLevel: 1 },
      { classTag: "barbarian", featureTag: "class_feature:barbarian:uncanny_dodge", minLevel: 2 },
      { classTag: "barbarian", featureTag: "class_feature:barbarian:improved_uncanny_dodge", minLevel: 5 },
      { classTag: "barbarian", featureTag: "class_feature:barbarian:damage_reduction", minLevel: 7 },
    ];
    const mdL3 = evaluateArchetypeReplacements([madDog.rule], barbFeatures, { barbarian: 3 }, emptyCtx());
    expect(mdL3.activeFeatures.some((f) => f.featureTag === "class_feature:barbarian:rage")).toBe(false);
    expect(mdL3.removedFeatureTags.has("class_feature:barbarian:uncanny_dodge")).toBe(true);
    expect(mdL3.removedFeatureTags.has("class_feature:barbarian:improved_uncanny_dodge")).toBe(true);
    expect(mdL3.removedFeatureTags.has("class_feature:barbarian:damage_reduction")).toBe(false);
    const mdL4 = evaluateArchetypeReplacements([madDog.rule], barbFeatures, { barbarian: 4 }, emptyCtx());
    expect(mdL4.activeFeatures.some((f) => f.featureTag === "class_feature:barbarian:rage")).toBe(true);
    expect(mdL4.activeFeatures.some((f) => f.featureTag === "class_feature:barbarian:damage_reduction")).toBe(false);
    const mdL10 = evaluateArchetypeReplacements([madDog.rule], barbFeatures, { barbarian: 10 }, emptyCtx());
    expect(mdL10.activeFeatures.some((f) => f.featureTag === "class_feature:barbarian:damage_reduction")).toBe(true);

    // 3. Polearm Master patchRule: Pole Fighting scales -4 (L2-5), -3 (L6-9), -2 (L10-13), 0 (L18+) and is 0 at L1 / when OFF
    const polearmMaster = requireArch("archetype:fighter:polearm-master");
    expect(
      polearmMaster.rule.replaces.some(
        (r) => r.featureTag === "class_feature:fighter:armor_training" && r.atLevels === undefined,
      ),
    ).toBe(true);
    for (const [lvl, expectedPenalty] of [
      [1, 0],
      [2, -4],
      [6, -3],
      [10, -2],
      [18, 0],
    ] as const) {
      const polePrep = pipeline.prepare({
        actorId: `polearm-fighter-l${lvl}`,
        rulesetVariant: "paizo_1pp",
        rules: [polearmMaster.rule as ArchetypeReplaceRule],
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        baseSize: "med",
        stature: "tall",
        level: lvl,
        bab: lvl,
        classes: { fighter: lvl },
        baseSaves: { fort: 4, ref: 1, will: 1 },
      });
      expect(evaluateRollContext(polePrep, "melee-attack", []).domainTotal).toBe(0);
      expect(evaluateRollContext(polePrep, "melee-attack", ["self:mode:pole-fighting"]).domainTotal).toBe(expectedPenalty);
    }

    // 3b. Deduplication & RAW swap spot checks (ARCH-01, ARCH-02, ARCH-05, ARCH-06)
    expect(mergedById.has("archetype:ranger:divine-marksman")).toBe(false);
    const ilsurian = requireArch("archetype:ranger:ilsurian-archer");
    expect(ilsurian.sourceBook).toBe("Inner Sea Gods");
    expect(ilsurian.rule.replaces.map((r) => r.featureTag)).toEqual([
      "class_feature:ranger:track",
      "class_feature:ranger:wild_empathy",
      "class_feature:ranger:spells",
      "class_feature:ranger:swift_tracking",
      "class_feature:ranger:quarry",
      "class_feature:ranger:improved_quarry",
    ]);
    expect(ilsurian.rule.alters.map((a) => a.featureTag)).toEqual(["class_feature:ranger:combat_style_feat"]);

    const unarmedFighter = requireArch("archetype:fighter:unarmed-fighter");
    expect(unarmedFighter.rule.replaces.some((r) => r.featureTag === "class_feature:fighter:bravery")).toBe(true);
    expect(unarmedFighter.rule.replaces.some((r) => r.featureTag === "class_feature:fighter:bonus_feats" && r.atLevels?.includes(1))).toBe(true);
    expect(unarmedFighter.rule.adds.some((a) => a.featureTag.endsWith(":tough_guy") && a.level === 3)).toBe(true);
    expect(unarmedFighter.rule.adds.some((a) => a.featureTag.endsWith(":clever_wrestler") && a.level === 7)).toBe(true);

    const daringChamp = requireArch("archetype:cavalier:daring-champion");
    expect(daringChamp.rule.replaces.some((r) => r.featureTag === "class_feature:cavalier:charge")).toBe(false);

    // 4. Tower Shield Specialist patchRule: Burst Barrier Reflex bonus scales max(0, 1 + floor((lvl - 2) / 4))
    const tss = requireArch("archetype:fighter:tower-shield-specialist");
    for (const [lvl, expectedRefBonus] of [
      [1, 0],
      [2, 1],
      [6, 2],
      [10, 3],
    ] as const) {
      const tssPrep = pipeline.prepare({
        actorId: `tss-l${lvl}`,
        rulesetVariant: "paizo_1pp",
        rules: [tss.rule],
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        baseSize: "med",
        stature: "tall",
        level: lvl,
        bab: lvl,
        classes: { fighter: lvl },
        baseSaves: { fort: 2, ref: 0, will: 0 },
      });
      expect(evaluateRollContext(tssPrep, "ref", []).domainTotal).toBe(0);
      expect(
        evaluateRollContext(tssPrep, "ref", ["self:mode:tower-shield-burst-barrier"]).domainTotal,
      ).toBe(expectedRefBonus);
    }

    // 5. Enlightened Paladin patchRule: Confident Defense = max(0, min(paladinLvl, chaMod)) dodge AC (L1, alters weapon_armor_proficiency, keeps divine_grace)
    const enlightened = requireArch("archetype:paladin:enlightened-paladin");
    expect(enlightened.rule.alters.map((a) => a.featureTag)).toEqual([
      "class_feature:paladin:weapon_armor_proficiency",
    ]);
    expect(enlightened.rule.replaces.some((r) => r.featureTag === "class_feature:paladin:divine_grace")).toBe(false);
    expect(enlightened.rule.adds.some((a) => a.featureTag.endsWith(":confident_defense") && a.level === 1)).toBe(true);
    const palCapPrep = pipeline.prepare({
      actorId: "enlightened-l2",
      rulesetVariant: "paizo_1pp",
      rules: [enlightened.rule],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 20 }, // +5 Cha, capped to L2 = +2
      baseSize: "med",
      stature: "tall",
      level: 2,
      bab: 2,
      classes: { paladin: 2 },
      baseSaves: { fort: 3, ref: 0, will: 3 },
    });
    expect(evaluateRollContext(palCapPrep, "ac-normal", []).domainTotal).toBe(0);
    expect(evaluateRollContext(palCapPrep, "ac-normal", ["self:mode:confident-defense"]).domainTotal).toBe(2);
    expect(evaluateRollContext(palCapPrep, "ac-touch", ["self:mode:confident-defense"]).domainTotal).toBe(2);
    // Dodge bonus is stripped when flat-footed
    expect(evaluateRollContext(palCapPrep, "ac-ff", ["self:mode:confident-defense"]).domainTotal).toBe(0);

    const palNegChaPrep = pipeline.prepare({
      actorId: "enlightened-neg-cha",
      rulesetVariant: "paizo_1pp",
      rules: [enlightened.rule],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, // -1 Cha clamped to 0
      baseSize: "med",
      stature: "tall",
      level: 5,
      bab: 5,
      classes: { paladin: 5 },
      baseSaves: { fort: 4, ref: 1, will: 4 },
    });
    expect(evaluateRollContext(palNegChaPrep, "ac-normal", ["self:mode:confident-defense"]).domainTotal).toBe(0);
  });

  it("exposes all 125 compiled archetypes (84 curated + 41 base IR) and 169 curated overrides via loadCompiledRuleIndex()", async () => {
    const manifest = readJson<CompiledOverridesManifest>(path.join(OVERRIDES_DIR, "manifest.json"));
    const index = await loadCompiledRuleIndex((filename) =>
      readJson(path.join(OVERRIDES_DIR, filename)),
    );

    expect(curated.archetypes).toHaveLength(84);
    expect(curated.ruleOverrides).toHaveLength(85);
    expect(manifest.counts.archetypes).toBe(125);
    expect(manifest.counts.curatedOverridesApplied).toBe(169);
    expect(manifest.counts.invalidRuleElements).toBe(0);
    expect(manifest.counts.danglingLegacyPf1Uuids).toBe(0);

    expect(index.getStats().archetypeCount).toBe(125);
    expect(index.getAllCompiledArchetypes()).toHaveLength(125);
    for (const arch of curated.archetypes) {
      const resolved = index.getCompiledArchetype(arch.archetypeId);
      expect(resolved?.archetypeId).toBe(arch.archetypeId);
      expect(resolved?.baseClassTag).toBe(arch.baseClassTag);
    }
  });
});
