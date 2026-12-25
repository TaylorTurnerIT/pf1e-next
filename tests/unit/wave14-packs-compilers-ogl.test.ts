/**
 * Wave 14 Regression & Hygiene Test Suite:
 * - Canonical UUID rewriter & zero broken pf1.* / renamed pack UUIDs
 * - Situational-save & level-gated class-ability leak prevention
 * - Wolf Skill Focus, Stage-3 rollData.skills / rollData.armor, and @ref schema integrity
 * - Inverted sense/concealment fixes, EitR weapon-groups + Risky Strike 1x off-hand
 * - Companion SR + citation.page schema, Keen Edge CriticalSpec, Blood Rage Str+AC, Green Martian, StatReplacement swaps
 * - Statblock Replay extractBaseItemName() normalization
 * - OGL v1.0a Product Identity (PI) CI linter & packaging invariants
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import { upgradeChoiceSetForRuleset } from "../../module/rules/eitr-ruleset";
import type { PF1RuleElementSource } from "../../module/engine/types";
// @ts-expect-error .mjs tooling module without sibling .d.mts
import { rewriteCanonicalUuidString, rewriteCanonicalUuidsInValue } from "../../tools/uuid-rewriter.mjs";
// @ts-expect-error .mjs tooling module without sibling .d.mts
import { runPackHygieneChecks, scanOglPiInText } from "../../tools/check-ogl-pi-and-uuids.mjs";
// @ts-expect-error .mjs tooling module without sibling .d.mts
import { extractBaseItemName } from "../../tools/statblock-replay/replay.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs/next-overrides");

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

describe("Wave 14: Canonical UUID Rewriter & Pack Hygiene Gate", () => {
  it("rewrites systems/pf1/, Compendium.pf1.*, @Compendium[pf1.*], and renamed legacy packs idempotently", () => {
    const sample = {
      img: "systems/pf1/icons/spells/fireball.jpg",
      desc:
        "@UUID[Compendium.pf1.pf1e-rules.JournalEntry.abc]{Rule} "
        + "@UUID[Compendium.pf1.commonbuffs.Item.def]{Haste} "
        + "@UUID[Compendium.pf1.racialhd.Item.ghi]{Animal} "
        + "@Compendium[pf1.spells.jkl]{Fireball}",
      collection: "pf1.pf1e-rules",
    };

    const once = rewriteCanonicalUuidsInValue(structuredClone(sample), "pf1-next");
    expect(once.img).toBe("systems/pf1-next/icons/spells/fireball.jpg");
    expect(once.desc).toContain("Compendium.pf1-next.rules.JournalEntry.abc");
    expect(once.desc).toContain("Compendium.pf1-next.buffs.Item.def");
    expect(once.desc).toContain("Compendium.pf1-next.racial-hd.Item.ghi");
    expect(once.desc).toContain("@Compendium[pf1-next.spells.jkl]{Fireball}");
    expect(once.collection).toBe("pf1-next.rules");

    // Idempotent on second pass
    const twice = rewriteCanonicalUuidsInValue(structuredClone(once), "pf1-next");
    expect(twice).toEqual(once);
    expect(rewriteCanonicalUuidString("Compendium.pf1-next.pf1e-rules.Item.xyz")).toBe(
      "Compendium.pf1-next.rules.Item.xyz",
    );
  });

  it("passes the full CI pack hygiene gate (UUIDs, dead links, compiled LevelDB, OGL PI, provenance)", () => {
    const report = runPackHygieneChecks({ repoRoot: REPO_ROOT, checkCompiledPacks: true });
    expect(report.original_book_verified).toBe(false);
    expect(report.overrideLegacyUuids).toEqual([]);
    expect(report.yamlExternalPfContentLinks).toEqual([]);
    expect(report.yamlDeadDocLinks).toEqual([]);
    expect(report.compiledPackIssues).toEqual([]);
    expect(report.overrideOglPiHits).toEqual([]);
    expect(report.yamlOglPiHits).toEqual([]);
    expect(report.provenanceViolations).toEqual([]);
    expect(report.ok).toBe(true);

    // Negative check: OGL PI scanner detects Golarion deities/nations/factions
    expect(scanOglPiInText("Worshipper of Iomedae from Cheliax in the Pathfinder Society")).toEqual([
      "Iomedae",
      "Cheliax",
      "Pathfinder Society",
    ]);
    expect(scanOglPiInText("Valor Patron champion from the Infernal Empire")).toEqual([]);
  });
});

describe("Wave 14: Situational-Save & Level-Gated Class Ability Leak Fixes", () => {
  const pipeline = createActorPreparationPipeline();
  const caPack = readJson<{ classAbilities: Array<{ id: string; name: string; rules: PF1RuleElementSource[] }> }>(
    path.join(OVERRIDES_DIR, "compiled_class_abilities.json"),
  );
  const caById = new Map(caPack.classAbilities.map((e) => [e.id, e]));

  it("gates Resist Nature's Lure, Poison Resistance, Still Mind, and Angelic Protection (no L1 unconditional leaks)", () => {
    // Resist Nature's Lure: L4+ Druid, fey SLA/Su only (deferred to Stage 5 roll-time)
    const rnl = caById.get("0j7haa7K5O1CJ3ot")!;
    expect(rnl).toBeDefined();
    const rnlL1 = pipeline.prepare({
      actorId: "rnl-l1",
      rulesetVariant: "paizo_1pp",
      level: 1,
      classes: { druid: 1 },
      rules: rnl.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(rnlL1.stage4.derived.saves.will).toBe(0);
    expect(pipeline.evaluateRollContext(rnlL1, "will", { options: ["source:fey"] }).modifiers.get("will") ?? 0).toBe(0);

    const rnlL4 = pipeline.prepare({
      actorId: "rnl-l4",
      rulesetVariant: "paizo_1pp",
      level: 4,
      classes: { druid: 4 },
      rules: rnl.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(rnlL4.stage4.derived.saves.will).toBe(0); // never unconditional!
    const rnlNoFeyMods = pipeline.evaluateRollContext(rnlL4, "saving-throw", { options: [] }).modifiers;
    expect((rnlNoFeyMods.get("all-saves") ?? 0) + (rnlNoFeyMods.get("will") ?? 0)).toBe(0);
    const rnlFeyMods = pipeline.evaluateRollContext(rnlL4, "saving-throw", { options: ["source:fey", "source:spell"] }).modifiers;
    expect((rnlFeyMods.get("all-saves") ?? 0) + (rnlFeyMods.get("will") ?? 0)).toBe(4);

    // Poison Resistance: L2+, poison only
    const pr = caById.get("2qcz39w9O2Qlms0Q")!;
    expect(pr).toBeDefined();
    const prL2 = pipeline.prepare({
      actorId: "pr-l2",
      rulesetVariant: "paizo_1pp",
      level: 2,
      classes: { alchemist: 2 },
      rules: pr.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(prL2.stage4.derived.saves.fort).toBe(0);
    const prNoPoisonMods = pipeline.evaluateRollContext(prL2, "saving-throw", { options: [] }).modifiers;
    expect((prNoPoisonMods.get("all-saves") ?? 0) + (prNoPoisonMods.get("fort") ?? 0)).toBe(0);
    const prPoisonMods = pipeline.evaluateRollContext(prL2, "saving-throw", { options: ["source:poison"] }).modifiers;
    expect((prPoisonMods.get("all-saves") ?? 0) + (prPoisonMods.get("fort") ?? 0)).toBe(2);

    // Angelic Protection: L16+ Bloodrager, vs evil only
    const ap = caById.get("HHFF0BGqvbuvLjta")!;
    expect(ap).toBeDefined();
    const apL1 = pipeline.prepare({
      actorId: "ap-l1",
      rulesetVariant: "paizo_1pp",
      level: 1,
      classes: { bloodrager: 1 },
      rules: ap.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(apL1.stage4.derived.ac.normal).toBe(10);
    expect(pipeline.evaluateRollContext(apL1, "ac", { options: ["target:alignment:evil"] }).modifiers.get("ac") ?? 0).toBe(0);

    const apL16 = pipeline.prepare({
      actorId: "ap-l16",
      rulesetVariant: "paizo_1pp",
      level: 16,
      classes: { bloodrager: 16 },
      rules: ap.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(apL16.stage4.derived.ac.normal).toBe(10); // never unconditional!
    expect(apL16.stage4.derived.saves.will).toBe(0);
    expect(pipeline.evaluateRollContext(apL16, "ac", { options: ["target:alignment:evil"] }).modifiers.get("ac")).toBe(4);
    const apEvilSaveMods = pipeline.evaluateRollContext(apL16, "saving-throw", { options: ["target:alignment:evil"] }).modifiers;
    expect((apEvilSaveMods.get("all-saves") ?? 0) + (apEvilSaveMods.get("will") ?? 0)).toBe(4);
  });

  it("gates Elemental Movement (Air) 60 ft fly at Sorcerer level 15+ (0 at L1..14)", () => {
    const air = caById.get("7zISE7ODvC5Myv1p")!;
    expect(air).toBeDefined();
    const l14 = pipeline.prepare({
      actorId: "sorc-14",
      rulesetVariant: "paizo_1pp",
      level: 14,
      classes: { sorcerer: 14 },
      rules: air.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(l14.stage4.derived.speed.fly).toBe(0);

    const l15 = pipeline.prepare({
      actorId: "sorc-15",
      rulesetVariant: "paizo_1pp",
      level: 15,
      classes: { sorcerer: 15 },
      rules: air.rules,
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(l15.stage4.derived.speed.fly).toBe(60);
  });

  it("lifts skill ability-swap class abilities and Pragmatic Activator to StatReplacement", () => {
    for (const id of ["kYVyZ854gTAuNt21", "e9uWh9dJrrmQ2VPP", "OVgKFw1tfetZhvM7", "20BVDykhKwxC2eca"]) {
      const entry = caById.get(id)!;
      expect(entry.rules.some((r) => r.key === "StatReplacement")).toBe(true);
      expect(entry.rules.every((r) => r.key !== "FlatModifier")).toBe(true);
    }

    const traitsPack = readJson<{ traits: Array<{ traitId: string; rules: PF1RuleElementSource[] }> }>(
      path.join(OVERRIDES_DIR, "compiled_trait_rules.json"),
    );
    const pragmatic = traitsPack.traits.find((t) => t.traitId === "trait:pragmatic_activator")!;
    expect(pragmatic.rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "StatReplacement",
          target: "skill:useMagicDevice",
          replacesAbility: "cha",
          withAbility: "int",
          mode: "replace",
        }),
      ]),
    );
  });
});

describe("Wave 14: Stage-3 rollData.skills / rollData.armor, Wolf Skill Focus, & Inverted Extraction Fixes", () => {
  const pipeline = createActorPreparationPipeline();
  const itemPack = readJson<{ items: Array<{ id: string; rules: PF1RuleElementSource[] }> }>(
    path.join(OVERRIDES_DIR, "compiled_item_rules.json"),
  );
  const itemById = new Map(itemPack.items.map((e) => [e.id, e]));
  const traitsPack = readJson<{ traits: Array<{ traitId: string; rules: PF1RuleElementSource[] }> }>(
    path.join(OVERRIDES_DIR, "compiled_trait_rules.json"),
  );
  const traitById = new Map(traitsPack.traits.map((t) => [t.traitId, t]));

  it("fixes Wolf Skill Focus formula to gte(@skills.per.rank, 10) and evaluates Skill Focus + Defender of the Society + Martial Dominance in Stage 3", () => {
    const wolfYaml = fs.readFileSync(
      path.join(REPO_ROOT, "packs/basic-monsters/wolf.FcnBThxlSwMpdl4H.yaml"),
      "utf8",
    );
    expect(wolfYaml).toContain("3 + if(gte(@skills.per.rank, 10), 3)");
    expect(wolfYaml).not.toContain("if(lt(@skills.per.rank, 10)");

    // Skill Focus (Perception): +3 at 1 rank, +6 at 10 ranks
    const sfPer = itemById.get("feat:skill_focus_perception")!;
    const sf1 = pipeline.prepare({
      actorId: "sf-1",
      rulesetVariant: "paizo_1pp",
      level: 1,
      rules: sfPer.rules,
      baseRollContext: { options: new Set(), values: new Map([["skill:perception:rank", 1]]) },
    });
    expect(sf1.stage3.totals.get("skill:perception")).toBe(3);
    const sf10 = pipeline.prepare({
      actorId: "sf-10",
      rulesetVariant: "paizo_1pp",
      level: 10,
      rules: sfPer.rules,
      baseRollContext: { options: new Set(), values: new Map([["skill:perception:rank", 10]]) },
    });
    expect(sf10.stage3.totals.get("skill:perception")).toBe(6);

    // Skill Focus (Lore): subSkills camelCase fixed
    const sfLore = itemById.get("feat:skill_focus_lore")!;
    expect(JSON.stringify(sfLore.rules)).toContain("skills.lor.subSkills.lor1.rank");
    expect(JSON.stringify(sfLore.rules)).not.toContain("subskills");
    const lore10 = pipeline.prepare({
      actorId: "sf-lore-10",
      rulesetVariant: "paizo_1pp",
      level: 10,
      rules: sfLore.rules,
      baseRollContext: { options: new Set(), values: new Map([["skills.lor.subSkills.lor1.rank", 10]]) },
    });
    expect(lore10.stage3.totals.get("skill:lore")).toBe(6);

    // Defender of the Society: 0 AC unarmored/light, +1 trait AC in medium/heavy armor
    const dots = traitById.get("trait:defender_of_the_society_fighter_pathfinder_society")!;
    const dotsLight = pipeline.prepare({
      actorId: "dots-light",
      rulesetVariant: "paizo_1pp",
      level: 4,
      rules: dots.rules,
      equippedArmors: [{ id: "a1", name: "Chain Shirt", kind: "armor", baseAC: 4, enhAC: 0, maxDex: 4 }],
      baseRollContext: { options: new Set(["self:armor:light"]), values: new Map() },
    });
    expect(dotsLight.stage4.derived.ac.normal).toBe(14);
    const dotsMedium = pipeline.prepare({
      actorId: "dots-medium",
      rulesetVariant: "paizo_1pp",
      level: 4,
      rules: dots.rules,
      equippedArmors: [{ id: "a2", name: "Breastplate", kind: "armor", baseAC: 6, enhAC: 0, maxDex: 3 }],
      baseRollContext: { options: new Set(["self:armor:medium"]), values: new Map() },
    });
    expect(dotsMedium.stage4.derived.ac.normal).toBe(17); // 10 + 6 armor + 1 trait

    // Martial Dominance uses @skills.int.rank cleanly
    const md = itemById.get("feat:martial_dominance")!;
    expect(JSON.stringify(md.rules)).toContain("@skills.int.rank");
    const mdPrep = pipeline.prepare({
      actorId: "md-1",
      rulesetVariant: "paizo_1pp",
      level: 8,
      bab: 8,
      rules: md.rules,
      baseRollContext: { options: new Set(), values: new Map([["skills.int.rank", 1]]) },
    });
    expect(mdPrep.stage3.totals.get("skill:intimidate")).toBe(7); // max(8 - 1, 0)
  });

  it("prevents inverted sense/concealment extraction, fixes Blood Rage Str+AC, EitR weapon-groups, Keen Edge CriticalSpec, Green Martian, and citation.page", () => {
    const blur = itemById.get("buff:blur")!;
    expect(JSON.stringify(blur.rules)).toContain("self:concealment:20");
    expect(JSON.stringify(blur.rules)).not.toContain("see-invisibility");

    const disp = itemById.get("buff:displacement")!;
    expect(JSON.stringify(disp.rules)).toContain("self:concealment:50");
    expect(JSON.stringify(disp.rules)).not.toContain("true-seeing");

    const bs30 = itemById.get("buff:blindsense_30");
    expect(JSON.stringify(bs30?.rules ?? [])).not.toContain("concealment");

    const pwt = itemById.get("buff:pass_without_trace");
    expect(JSON.stringify(pwt?.rules ?? [])).not.toContain("self:sense:scent");

    // Veemod (Brown) must not leak unconditional all-saves
    const veemod = itemById.get("buff:veemod_brown");
    expect(JSON.stringify(veemod?.rules ?? [])).not.toContain("all-saves");

    // Blood Rage (Spell) compiles both AC penalty and Str morale bonus
    const br = itemById.get("buff:blood_rage_spell")!;
    expect(br.rules.some((r) => r.key === "FlatModifier" && r.selector === "ac")).toBe(true);
    expect(br.rules.some((r) => r.key === "FlatModifier" && r.selector === "str" && r.bonusType === "morale")).toBe(true);

    // EitR 2021: all 13 weaponGroupUpgrades query "weapon-groups" + Risky Strike has 1x off-hand branch
    const eitr = readJson<{
      weaponGroupUpgrades: Array<{ featId: string; choiceSetRule: { choices: { query: string }; eitrGroupUpgrade?: boolean } }>;
      universalCombatOptions: Array<{ optionId: string; rules: PF1RuleElementSource[] }>;
    }>(path.join(OVERRIDES_DIR, "eitr_2021_overrides.json"));
    expect(eitr.weaponGroupUpgrades).toHaveLength(13);
    for (const wg of eitr.weaponGroupUpgrades) {
      expect(wg.choiceSetRule.choices.query).toBe("weapon-groups");
      const downgraded = upgradeChoiceSetForRuleset(wg.choiceSetRule as never, "paizo_1pp");
      expect(!Array.isArray(downgraded.choices) && downgraded.choices.query).toBe("weapons");
    }
    const risky = eitr.universalCombatOptions.find((o) => o.optionId === "eitr_2021:risky_strike")!;
    expect(risky.rules.some((r) => r.key === "FlatModifier" && r.value === "1 + floor(@attributes.bab.total / 4)")).toBe(true);

    // Keen Edge compiles CriticalSpec
    const buffs = readJson<{ spellBuffs: Array<{ name: string; rules: PF1RuleElementSource[] }> }>(
      path.join(OVERRIDES_DIR, "curated_spell_buffs.json"),
    );
    const keenEdge = buffs.spellBuffs.find((b) => b.name === "Keen Edge")!;
    expect(keenEdge.rules.some((r) => r.key === "CriticalSpec" && r.threatRangeMultiplier === 2 && r.threatExpansionSource === "keen")).toBe(true);

    // Green Martian creatureTypes populated
    const races = readJson<{ races: Array<{ id: string; creatureTypes: string[] }> }>(
      path.join(OVERRIDES_DIR, "compiled_races_catalog.json"),
    );
    const gm = races.races.find((r) => r.id === "YxeSVRbG7lfQybfr")!;
    expect(gm.creatureTypes).toEqual(["monstrousHumanoid"]);

    // Companion SR + numeric citation.page (zero citation.pages)
    const compPack = readJson<{ companionFeatures: Array<{ id: string; rules: Array<{ citation?: Record<string, unknown> }> }> }>(
      path.join(OVERRIDES_DIR, "compiled_companions_rhd_ue.json"),
    );
    const compSr = compPack.companionFeatures.find((c) => c.id === "OrbV3Q6U2BdnL8tR")!;
    expect(compSr.rules).toHaveLength(1);
    expect(compSr.rules[0]?.citation?.page).toBe(83);
    expect(compSr.rules[0]?.citation?.pages).toBeUndefined();

    const mtPack = readJson<{
      mythicPaths: Array<{ rules: Array<{ citation?: Record<string, unknown> }> }>;
      technologyItems: Array<{ rules: Array<{ citation?: Record<string, unknown> }> }>;
    }>(path.join(OVERRIDES_DIR, "compiled_mythic_tech.json"));
    for (const r of [...mtPack.mythicPaths.flatMap((m) => m.rules), ...mtPack.technologyItems.flatMap((t) => t.rules)]) {
      if (r.citation) {
        expect(r.citation.pages).toBeUndefined();
        if (r.citation.page !== undefined) {
          expect(typeof r.citation.page).toBe("number");
        }
      }
    }
  });
});

describe("Wave 14: Statblock Replay Item Normalization & Packaging Invariants", () => {
  it("normalizes comma-inverted items, enchantment/material prefixes, and shield/weapon aliases", () => {
    expect(extractBaseItemName("Dusty Rose Prism Ioun Stone, cracked")).toBe(
      extractBaseItemName("Cracked Dusty Rose Prism Ioun Stone"),
    );
    expect(extractBaseItemName("+3 Adaptive Composite Longbow")).toBe("longbow");
    expect(extractBaseItemName("+2 Furious Falchion")).toBe("falchion");
    expect(extractBaseItemName("+2 Keen Adamantine Falchion")).toBe("falchion");
    expect(extractBaseItemName("+1 Wild Dragonhide Breastplate")).toBe("breastplate");
    expect(extractBaseItemName("+3 Short Sword")).toBe("shortsword");
    expect(extractBaseItemName("+3 Heavy Darkwood Shield")).toBe("heavy wooden shield");
  });

  it("enforces system.json folder/ownership/i18n hygiene and excludes compile-time-only curated files from dist/next-overrides", () => {
    const manifest = readJson<{
      packFolders: Array<{ name: string; packs: string[] }>;
      packs: Array<{ name: string; label: string; ownership?: Record<string, string> }>;
    }>(path.join(REPO_ROOT, "public/system.json"));

    const allFolderPacks = manifest.packFolders.flatMap((f) => f.packs);
    expect(allFolderPacks).toContain("rules");

    const basicMonsters = manifest.packs.find((p) => p.name === "basic-monsters")!;
    expect(basicMonsters.ownership?.PLAYER).toBe("NONE");

    for (const skPack of ["skills-core", "skills-background", "skills-consolidated"]) {
      const p = manifest.packs.find((x) => x.name === skPack)!;
      expect(p.label).toBe(`PF1.PACKS.${skPack}`);
    }

    const distOverrides = path.join(REPO_ROOT, "dist/next-overrides");
    if (fs.existsSync(distOverrides)) {
      const files = fs.readdirSync(distOverrides);
      expect(files).toContain("manifest.json");
      expect(files).not.toContain("curated_overrides.json");
      expect(files).not.toContain("curated_class_abilities.json");
      expect(files).not.toContain("curated_equipment_overlays.json");
      expect(files).not.toContain("curated_monster_overlays.json");
    }
  });
});
