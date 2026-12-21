import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import {
  checkFeatPrerequisites,
  type ActorPrerequisiteState,
} from "../../module/engine/prerequisite-dag";
import {
  PF1_RULE_ELEMENT_KEYS,
  type CriticalSpecRule,
  type MetamagicModifierRule,
  type PF1RuleElementKey,
  type PF1RuleElementSource,
  type RollContext,
} from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  evaluateCriticalSpec,
  evaluateMetamagicModifiers,
  evaluateRollContext,
  validateRuleElement,
} from "../../module/rules/index";
import {
  COMPILED_PACK_FILENAMES,
  createCompiledRuleIndex,
  setDefaultCompiledRuleIndex,
  toFeatDefinition,
  type CompiledArchetypeRulesPack,
  type CompiledEitrOverridesManifest,
  type CompiledFeatsPrereqsPack,
  type CompiledItemRulesPack,
  type CompiledOverridesManifest,
  type CompiledRuleIndex,
  type CompiledSpellEffectLinksPack,
  type CompiledTraitRulesPack,
} from "../../module/rules/compiled-index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs", "next-overrides");
const RULE_KEY_SET = new Set<string>(PF1_RULE_ELEMENT_KEYS);

interface CuratedRuleOverride {
  readonly id: string;
  readonly name: string;
  readonly kind: "item" | "feat" | "buff";
  readonly pack: string;
  readonly uuid: string;
  readonly original_book_verified: false;
  readonly rules: readonly PF1RuleElementSource[];
}

interface CuratedOverridesBundle {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly archetypes: readonly unknown[];
  readonly ruleOverrides: readonly CuratedRuleOverride[];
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

function collectDanglingPf1Refs(node: unknown, currentPath: string, out: string[]): void {
  if (typeof node === "string") {
    if (node.includes("Compendium.pf1.")) out.push(`${currentPath}: ${node}`);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => collectDanglingPf1Refs(v, `${currentPath}[${i}]`, out));
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      collectDanglingPf1Refs(v, `${currentPath}.${k}`, out);
    }
  }
}

describe("Content Wave C2: Curated Feats & Textual Proficiency Prerequisites", () => {
  let curated: CuratedOverridesBundle;
  let featsPack: CompiledFeatsPrereqsPack;
  let itemsPack: CompiledItemRulesPack;
  let manifest: CompiledOverridesManifest;
  let index: CompiledRuleIndex;

  beforeAll(() => {
    curated = readJson<CuratedOverridesBundle>(path.join(OVERRIDES_DIR, "curated_overrides.json"));
    featsPack = readJson<CompiledFeatsPrereqsPack>(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.featsPrereqs));
    itemsPack = readJson<CompiledItemRulesPack>(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.itemRules));
    manifest = readJson<CompiledOverridesManifest>(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.manifest));
    const spellsPack = readJson<CompiledSpellEffectLinksPack>(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.spellEffectLinks));
    const traitsPack = readJson<CompiledTraitRulesPack>(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.traitRules));
    const archetypesPack = readJson<CompiledArchetypeRulesPack>(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.archetypeRules));
    const eitrPack = readJson<CompiledEitrOverridesManifest>(path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.eitrOverrides));

    index = createCompiledRuleIndex({
      featsPrereqs: featsPack,
      spellEffectLinks: spellsPack,
      itemRules: itemsPack,
      traitRules: traitsPack,
      archetypeRules: archetypesPack,
      eitrOverrides: eitrPack,
      manifest,
    });
    setDefaultCompiledRuleIndex(index);
  });

  it("lifts Stage 2A structured proficiency prerequisites from 7 to >= 95 across weapon/armor/shield patterns", () => {
    const profCount = featsPack.shapeCounts?.proficiency ?? 0;
    const orProfCount = featsPack.shapeCounts?.["or:proficiency"] ?? 0;
    expect(profCount).toBeGreaterThanOrEqual(95);
    expect(orProfCount).toBeGreaterThanOrEqual(15);

    const expectProf = (featName: string, expectedCode: string) => {
      const node = index.getCompiledFeatPrereq(featName);
      expect(node, `Missing feat prereq node for ${featName}`).toBeDefined();
      expect(node?.prerequisites).toContainEqual({
        kind: "proficiency",
        proficiency: expectedCode,
      });
    };

    expectProf("Weapon Focus", "weapon:selected");
    expectProf("Improved Critical", "weapon:selected");
    expectProf("Weapon Specialization", "weapon:selected");
    expectProf("Greater Weapon Focus", "weapon:selected");
    expectProf("Shield Focus", "shield:standard");
    expectProf("Armor Focus", "armor:selected");
    expectProf("Dervish Dance", "weapon:scimitar");
    expectProf("Savior's Arrow", "weapon:longbow");
    expectProf("Blessed Hammer", "weapon:warhammer");
    expectProf("Agile Maiden", "armor:heavy");
    expectProf("Mobile Bulwark Style", "shield:tower");
    expectProf("Taldan Duelist", "weapon:falcata");
    expectProf("Taldan Duelist", "shield:buckler");

    // Verify disjunctive `or` proficiency lists parse into `any-of`
    const artilleryTeam = index.getCompiledFeatPrereq("Artillery Team");
    expect(artilleryTeam?.prerequisites).toContainEqual({
      kind: "any-of",
      clauses: [
        { kind: "proficiency", proficiency: "weapon:light_crossbow" },
        { kind: "proficiency", proficiency: "weapon:heavy_crossbow" },
        { kind: "proficiency", proficiency: "weapon:musket" },
      ],
    });
    const shieldBrace = index.getCompiledFeatPrereq("Shield Brace");
    expect(shieldBrace?.prerequisites).toContainEqual({
      kind: "any-of",
      clauses: [
        { kind: "proficiency", proficiency: "shield:light" },
        { kind: "proficiency", proficiency: "shield:heavy" },
        { kind: "proficiency", proficiency: "shield:tower" },
      ],
    });
    // Ensure Taldan Duelist does not emit a redundant generic shield:standard alongside shield:buckler
    const taldan = index.getCompiledFeatPrereq("Taldan Duelist");
    expect(taldan?.prerequisites).not.toContainEqual({
      kind: "proficiency",
      proficiency: "shield:standard",
    });
  });

  it("enforces RAW weapon, armor, and shield proficiency checks in prerequisite-dag.ts (positive + negative traps)", () => {
    const baseState = (overrides: Partial<ActorPrerequisiteState>): ActorPrerequisiteState => ({
      rulesetVariant: "paizo_1pp",
      characterLevel: 8,
      bab: 8,
      alignment: "N",
      abilities: { str: 16, dex: 16, con: 14, int: 14, wis: 14, cha: 14 },
      classLevels: { fighter: 8 },
      skillRanks: { "Perform (dance)": 2 },
      ownedFeats: [],
      ...overrides,
    });

    const wfDef = toFeatDefinition(index.getCompiledFeatPrereq("Weapon Focus")!);
    const sfDef = toFeatDefinition(index.getCompiledFeatPrereq("Shield Focus")!);
    const afDef = toFeatDefinition(index.getCompiledFeatPrereq("Armor Focus")!);
    const ddDef = toFeatDefinition(index.getCompiledFeatPrereq("Dervish Dance")!);
    const taldanDef = toFeatDefinition(index.getCompiledFeatPrereq("Taldan Duelist")!);
    const longbowDef = toFeatDefinition(index.getCompiledFeatPrereq("Savior's Arrow")!);

    // Positive: Fighter 8 passes weapon:selected, shield:standard, armor:selected, weapon:scimitar
    expect(checkFeatPrerequisites(wfDef, baseState({})).legal).toBe(true);
    expect(checkFeatPrerequisites(sfDef, baseState({})).legal).toBe(true);
    expect(checkFeatPrerequisites(afDef, baseState({})).legal).toBe(true);
    expect(
      checkFeatPrerequisites(ddDef, baseState({ ownedFeats: ["feat:weapon_finesse"] })).legal,
    ).toBe(true);

    // Negative: Actor with zero weapon/shield/armor proficiencies fails Weapon Focus, Shield Focus, Armor Focus
    const unproficient = baseState({ classLevels: {}, bab: 1 });
    expect(checkFeatPrerequisites(wfDef, unproficient).legal).toBe(false);
    expect(checkFeatPrerequisites(sfDef, unproficient).legal).toBe(false);
    expect(checkFeatPrerequisites(afDef, unproficient).legal).toBe(false);

    // Negative: Wizard cannot satisfy weapon:longbow, weapon:scimitar, or shield:standard
    const wizard = baseState({ classLevels: { wizard: 8 }, bab: 4 });
    expect(checkFeatPrerequisites(longbowDef, wizard).legal).toBe(false);
    expect(
      checkFeatPrerequisites(ddDef, { ...wizard, ownedFeats: ["feat:weapon_finesse"] }).legal,
    ).toBe(false);
    expect(checkFeatPrerequisites(sfDef, wizard).legal).toBe(false);

    // Positive vs Negative: Druid has scimitar proficiency (passes Dervish Dance) but NOT longbow
    const druid = baseState({ classLevels: { druid: 8 }, bab: 6 });
    expect(
      checkFeatPrerequisites(ddDef, { ...druid, ownedFeats: ["feat:weapon_finesse"] }).legal,
    ).toBe(true);
    expect(checkFeatPrerequisites(longbowDef, druid).legal).toBe(false);

    // Explicit selectedWeapon check: Fighter WITHOUT Exotic Weapon Proficiency (bastard sword) fails weapon:selected for bastard sword
    expect(checkFeatPrerequisites(wfDef, baseState({ selectedWeapon: "bastard_sword" })).legal).toBe(false);
    expect(
      checkFeatPrerequisites(
        wfDef,
        baseState({
          selectedWeapon: "bastard_sword",
          ownedFeats: ["feat:exotic_weapon_proficiency_bastard_sword"],
        }),
      ).legal,
    ).toBe(true);

    // Exotic weapon + buckler check on Taldan Duelist (WITHOUT manually adding extraProficiencies!)
    expect(
      checkFeatPrerequisites(
        taldanDef,
        baseState({ ownedFeats: ["feat:weapon_focus_falcata"] }),
      ).legal,
    ).toBe(false);
    expect(
      checkFeatPrerequisites(
        taldanDef,
        baseState({
          ownedFeats: [
            "feat:exotic_weapon_proficiency_falcata",
            "feat:shield_proficiency_buckler",
            "feat:weapon_focus_falcata",
          ],
        }),
      ).legal,
    ).toBe(true);

    // FC2-01: Rapid Reload (weapon:crossbow OR weapon:firearm) passes for Fighter/Wizard & Gunslinger passes weapon:musket
    const rrDef = toFeatDefinition(index.getCompiledFeatPrereq("Rapid Reload")!);
    expect(checkFeatPrerequisites(rrDef, baseState({})).legal).toBe(true);
    expect(checkFeatPrerequisites(rrDef, wizard).legal).toBe(true);
    expect(checkFeatPrerequisites(rrDef, unproficient).legal).toBe(false);
    const gunslinger = baseState({ classLevels: { gunslinger: 5 }, bab: 5 });
    expect(
      checkFeatPrerequisites(
        { id: "test:musket", name: "Musket Test", prerequisites: [{ kind: "proficiency", proficiency: "weapon:musket" }] },
        gunslinger,
      ).legal,
    ).toBe(true);
    expect(
      checkFeatPrerequisites(
        { id: "test:musket", name: "Musket Test", prerequisites: [{ kind: "proficiency", proficiency: "weapon:musket" }] },
        wizard,
      ).legal,
    ).toBe(false);

    // FC2-02: No stack overflow on selectedArmor:"armor:selected" / selectedShield:"shield:selected"; bare slugs work
    expect(checkFeatPrerequisites(afDef, baseState({ selectedArmor: "armor:selected" })).legal).toBe(false);
    expect(checkFeatPrerequisites(afDef, baseState({ selectedArmor: "heavy" })).legal).toBe(true);
    expect(checkFeatPrerequisites(afDef, wizard && { ...wizard, selectedArmor: "heavy" }).legal).toBe(false);
    expect(
      checkFeatPrerequisites(
        { id: "test:shield_sel", name: "Shield Sel", prerequisites: [{ kind: "proficiency", proficiency: "shield:selected" }] },
        baseState({ selectedShield: "shield:selected" }),
      ).legal,
    ).toBe(false);
    expect(
      checkFeatPrerequisites(
        { id: "test:shield_sel", name: "Shield Sel", prerequisites: [{ kind: "proficiency", proficiency: "shield:selected" }] },
        baseState({ selectedShield: "tower" }),
      ).legal,
    ).toBe(true);
    expect(
      checkFeatPrerequisites(
        { id: "test:shield_sel", name: "Shield Sel", prerequisites: [{ kind: "proficiency", proficiency: "shield:selected" }] },
        { ...wizard, selectedShield: "tower" },
      ).legal,
    ).toBe(false);
  });

  it("expands curated_overrides.json to >= 65 valid feat overrides with zero dangling pf1 UUIDs and honest provenance", () => {
    expect(curated.ruleOverrides.length).toBeGreaterThanOrEqual(65);
    expect(curated.original_book_verified).toBe(false);
    expect(manifest.original_book_verified).toBe(false);
    expect(manifest.counts.invalidRuleElements).toBe(0);
    expect(manifest.counts.danglingLegacyPf1Uuids).toBe(0);
    expect(manifest.counts.curatedOverridesApplied).toBe(
      curated.archetypes.length + curated.ruleOverrides.length,
    );

    const invalid: string[] = [];
    for (const ov of curated.ruleOverrides) {
      expect(ov.original_book_verified).toBe(false);
      for (const rule of ov.rules) {
        expect(RULE_KEY_SET.has(rule.key as PF1RuleElementKey)).toBe(true);
        const res = validateRuleElement(rule);
        if (!res.valid) {
          invalid.push(`${ov.id} (${rule.key}): ${res.errors.join("; ")}`);
        }
      }
    }
    expect(invalid).toEqual([]);

    const dangling: string[] = [];
    collectDanglingPf1Refs({ curated, featsPack, manifest }, "root", dangling);
    expect(dangling).toEqual([]);

    // Confirm notorious legacy auto-compiler false positives are eliminated
    const outflank = index.getCompiledItemRules("feat:outflank");
    expect(outflank.some((r) => r.key === "ResistanceDR")).toBe(false);
    const fencingGrace = index.getCompiledItemRules("feat:fencing_grace");
    expect(fencingGrace.some((r) => r.key === "FlatModifier" && r.selector === "cmd")).toBe(false);
    const starryGrace = index.getCompiledItemRules("feat:starry_grace");
    expect(starryGrace.some((r) => r.key === "FlatModifier" && r.selector === "speed:land")).toBe(false);
    const spellPen = index.getCompiledItemRules("feat:spell_penetration");
    expect(spellPen.some((r) => r.key === "FlatModifier" && r.selector === "cl")).toBe(false);
    const nobleScion = index.getCompiledItemRules("feat:noble_scion");
    expect(nobleScion.some((r) => r.key === "FlatModifier")).toBe(false);
  });

  it("executes StatReplacement, Maneuver, Teamwork, Critical, ActionTrigger, Spell, and Metamagic feats through the real pipeline", () => {
    const pipeline = createActorPreparationPipeline();

    // 1. Fencing Grace, Agile Maneuvers, Intimidating Prowess, Steadfast Personality, Noble Scion (War)
    const dexHero = pipeline.prepare({
      actorId: "wave-c2-dex-hero",
      rulesetVariant: "paizo_1pp",
      rules: [
        ...index.getCompiledItemRules("feat:fencing_grace"),
        ...index.getCompiledItemRules("feat:agile_maneuvers"),
        ...index.getCompiledItemRules("feat:intimidating_prowess"),
        ...index.getCompiledItemRules("feat:steadfast_personality"),
        ...index.getCompiledItemRules("feat:noble_scion"),
      ],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 18, con: 12, int: 10, wis: 10, cha: 16 },
      baseSaves: { fort: 2, ref: 5, will: 2 },
      level: 5,
      bab: 5,
      storedChoices: { nobleScionBenefit: "war" },
    });
    expect(dexHero.stage4.derived.damage.melee).toBe(4); // Dex +4 replaces Str +0
    expect(dexHero.stage4.derived.cmb).toBe(9); // BAB 5 + Dex 4
    expect(dexHero.stage4.derived.init).toBe(3); // Noble Scion of War uses Cha +3
    expect(dexHero.stage4.derived.saves.will).toBe(2); // Steadfast off by default (non-mind-affecting)

    const dexHeroMind = pipeline.prepare({
      actorId: "wave-c2-dex-hero-mind",
      rulesetVariant: "paizo_1pp",
      rules: [
        ...index.getCompiledItemRules("feat:fencing_grace"),
        ...index.getCompiledItemRules("feat:steadfast_personality"),
      ],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 18, con: 12, int: 10, wis: 10, cha: 16 },
      baseSaves: { fort: 2, ref: 5, will: 2 },
      level: 5,
      bab: 5,
      rollOptionToggles: {
        "self:mode:fencing-grace": false,
        "self:mode:steadfast-personality": true,
      },
    });
    expect(dexHeroMind.stage4.derived.damage.melee).toBe(0); // Fencing Grace toggled off
    expect(dexHeroMind.stage4.derived.saves.will).toBe(5); // Base 2 + Cha 3

    // 2. Intimidating Prowess + Improved/Greater Trip + Fury's Fall + Outflank + Cornugon Smash + Power Attack
    const tripper = pipeline.prepare({
      actorId: "wave-c2-tripper",
      rulesetVariant: "paizo_1pp",
      rules: [
        ...index.getCompiledItemRules("feat:intimidating_prowess"),
        ...index.getCompiledItemRules("feat:improved_trip"),
        ...index.getCompiledItemRules("feat:greater_trip"),
        ...index.getCompiledItemRules("feat:fury_s_fall"),
        ...index.getCompiledItemRules("feat:outflank"),
        ...index.getCompiledItemRules("feat:power_attack"),
        ...index.getCompiledItemRules("feat:cornugon_smash"),
      ],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 18, dex: 16, con: 14, int: 13, wis: 10, cha: 10 },
      level: 8,
      bab: 8,
      rollOptionToggles: { "self:mode:power-attack": true },
    });
    // Intimidating Prowess adds Str mod (+4) to Intimidate
    expect(evaluateRollContext(tripper, "skill:intimidate").domainTotal).toBe(4);
    // Trip CMB gets Improved (+2) + Greater (+2) + Fury's Fall (Dex +3) - Power Attack (-3) = +4
    expect(evaluateRollContext(tripper, "cmb", ["maneuver:trip"]).domainTotal).toBe(4);
    // Grapple CMB does NOT receive trip feat bonuses (only Power Attack -3)
    expect(evaluateRollContext(tripper, "cmb", ["maneuver:grapple"]).domainTotal).toBe(-3);
    // Trip CMD defense gets +2 from Improved Trip (NOT +4 from Greater Trip)
    expect(evaluateRollContext(tripper, "cmd", ["defense:vs-trip"]).domainTotal).toBe(2);
    // Greater Trip on-hit ActionTrigger fires on trip maneuver
    const tripHit = evaluateRollContext(tripper, "cmb", { options: ["maneuver:trip"], event: "on-hit" });
    expect(tripHit.actionTriggers.some((t) => t.label.includes("Greater Trip"))).toBe(true);
    // Outflank fires ONLY when flanking with an Outflank ally
    expect(evaluateRollContext(tripper, "melee-attack", ["attack:flanking"]).domainTotal).toBe(-3);
    expect(
      evaluateRollContext(tripper, "melee-attack", ["attack:flanking", "target:flanked-by-outflank-ally"]).domainTotal,
    ).toBe(-1); // -3 PA + 2 Outflank
    // Cornugon Smash fires on-hit while Power Attack is active
    const csOn = evaluateRollContext(tripper, "melee-attack", { event: "on-hit" });
    expect(csOn.actionTriggers.some((t) => t.label.includes("Cornugon Smash"))).toBe(true);

    // Cornugon Smash also fires under eitr_2021 with Risky Strike active (and not when inactive)
    const eitrRisky = pipeline.prepare({
      actorId: "wave-c2-cs-eitr",
      rulesetVariant: "eitr_2021",
      rules: [...index.getCompiledItemRules("feat:cornugon_smash")],
      baseRollContext: emptyCtx(["self:mode:risky-strike"]),
      baseAbilities: { str: 18, dex: 14, con: 14, int: 10, wis: 10, cha: 12 },
      level: 8,
      bab: 8,
    });
    expect(
      evaluateRollContext(eitrRisky, "melee-attack", { event: "on-hit" }).actionTriggers.some((t) =>
        t.label.includes("Cornugon Smash"),
      ),
    ).toBe(true);

    const eitrOff = pipeline.prepare({
      actorId: "wave-c2-cs-eitr-off",
      rulesetVariant: "eitr_2021",
      rules: [...index.getCompiledItemRules("feat:cornugon_smash")],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 18, dex: 14, con: 14, int: 10, wis: 10, cha: 12 },
      level: 8,
      bab: 8,
    });
    expect(
      evaluateRollContext(eitrOff, "melee-attack", { event: "on-hit" }).actionTriggers.some((t) =>
        t.label.includes("Cornugon Smash"),
      ),
    ).toBe(false);
    expect(
      evaluateRollContext(eitrOff, "melee-attack", {
        options: ["self:mode:risky-strike"],
        event: "on-hit",
      }).actionTriggers.some((t) => t.label.includes("Cornugon Smash")),
    ).toBe(true);

    // 3. Improved Critical + Critical Focus + Blinding Critical (plus Keen non-stacking!)
    const critRules: CriticalSpecRule[] = [
      ...index.getCompiledItemRules("feat:improved_critical").filter((r): r is CriticalSpecRule => r.key === "CriticalSpec"),
      ...index.getCompiledItemRules("feat:critical_focus").filter((r): r is CriticalSpecRule => r.key === "CriticalSpec"),
      ...index.getCompiledItemRules("feat:blinding_critical").filter((r): r is CriticalSpecRule => r.key === "CriticalSpec"),
      {
        key: "CriticalSpec",
        selector: "weapon-attack",
        threatExpansionSource: "keen",
        threatRangeMultiplier: 2,
        label: "Keen Edge",
      },
    ];
    const critEval = evaluateCriticalSpec(
      critRules,
      18,
      2,
      emptyCtx(["item:matches:improved-critical"]),
      { attributes: { bab: { total: 12 } } },
      { selectorFilter: "weapon-attack" },
    );
    expect(critEval.effectiveThreatMin).toBe(15); // 18-20 doubled ONCE to 15-20 (never 12-20!)
    expect(critEval.shadowedThreatExpansions).toHaveLength(1);
    expect(critEval.confirmBonus).toBe(4);
    expect(critEval.onCritConditions.some((c) => c.conditionId === "blinded" && c.save?.dc === 22)).toBe(true);

    // 4. Spell Focus, Greater Spell Focus, Spell Penetration, Greater Spell Penetration, Dazing Spell, Piercing Spell
    const caster = pipeline.prepare({
      actorId: "wave-c2-caster",
      rulesetVariant: "paizo_1pp",
      rules: [
        ...index.getCompiledItemRules("feat:spell_focus"),
        ...index.getCompiledItemRules("feat:greater_spell_focus"),
        ...index.getCompiledItemRules("feat:spell_penetration"),
        ...index.getCompiledItemRules("feat:greater_spell_penetration"),
        ...index.getCompiledItemRules("feat:dazing_spell"),
        ...index.getCompiledItemRules("feat:piercing_spell"),
      ],
      baseRollContext: emptyCtx(),
      level: 10,
      bab: 5,
    });
    expect(
      evaluateRollContext(caster, "spell-dc", ["spell:matches:spell-focus", "spell:matches:greater-spell-focus"]).domainTotal,
    ).toBe(2);
    expect(evaluateRollContext(caster, "spell-penetration").domainTotal).toBe(4);
    expect(evaluateRollContext(caster, "spell-penetration", ["metamagic:piercing"]).domainTotal).toBe(9);

    const mmRules = index
      .getCompiledItemRules("feat:dazing_spell")
      .filter((r): r is MetamagicModifierRule => r.key === "MetamagicModifier");
    const dazingEval = evaluateMetamagicModifiers(mmRules, 3, emptyCtx(), { isSpontaneous: true });
    expect(dazingEval.effectiveSpellLevel).toBe(6);
    expect(dazingEval.castingTime).toBe("full-round");
    expect(dazingEval.addedConditions).toContainEqual({
      conditionId: "dazed",
      durationFormula: "@spell.level",
    });

    // 5. Dragon Style + Dragon Ferocity unarmed Str bonus scaling
    const monk = pipeline.prepare({
      actorId: "wave-c2-monk",
      rulesetVariant: "paizo_1pp",
      rules: [
        ...index.getCompiledItemRules("feat:dragon_style"),
        ...index.getCompiledItemRules("feat:dragon_ferocity"),
      ],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 18, dex: 14, con: 14, int: 10, wis: 16, cha: 8 },
      level: 6,
      bab: 6,
      rollOptionToggles: { "self:stance:dragon-style": true },
    });
    expect(
      evaluateRollContext(monk, "melee-damage", ["item:unarmed", "attack:first-attack"]).domainTotal,
    ).toBe(4); // +2 Dragon Style + +2 Dragon Ferocity (2x Str total)
    expect(evaluateRollContext(monk, "melee-damage", ["item:unarmed"]).domainTotal).toBe(2); // 1.5x Str on follow-up
    expect(evaluateRollContext(monk, "melee-damage", ["item:longsword"]).domainTotal).toBe(0); // unarmed only

    // 6. FC2-03..FC2-05 regressions: Toughness scaling, EitR Dodge, Pack Flanking non-stacking, Boar Style bleed, Guided Hand ranged, Combat Expertise vs Rage
    const fc2Hero = pipeline.prepare({
      actorId: "wave-c2-fc2-hero",
      rulesetVariant: "eitr_2021",
      rules: [
        ...index.getCompiledItemRules("feat:toughness"),
        ...index.getCompiledItemRules("feat:dodge"),
        ...index.getCompiledItemRules("feat:pack_flanking"),
        ...index.getCompiledItemRules("feat:boar_style"),
        ...index.getCompiledItemRules("feat:guided_hand"),
      ],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 12, con: 10, int: 10, wis: 18, cha: 10 },
      level: 12,
      bab: 9,
      rollOptionToggles: { "self:stance:boar-style": true },
    });
    expect(evaluateRollContext(fc2Hero, "hp-max").domainTotal).toBe(12); // max(3, @details.level.value)
    expect(evaluateRollContext(fc2Hero, "ac-normal", ["attack:aoo-movement"]).domainTotal).toBe(5); // +1 Dodge + +4 EitR Mobility
    expect(evaluateRollContext(fc2Hero, "ac-touch", ["attack:aoo-movement"]).domainTotal).toBe(5);
    expect(evaluateRollContext(fc2Hero, "ac-ff", ["attack:aoo-movement"]).domainTotal).toBe(0); // dodge AC stripped when flat-footed
    // Pack Flanking gives +2 untyped when NOT already flanking, 0 extra when already flanking
    expect(
      evaluateRollContext(fc2Hero, "melee-attack", ["attack:adjacent-to-companion", "target:threatened-by-both"]).domainTotal,
    ).toBe(2);
    expect(
      evaluateRollContext(fc2Hero, "melee-attack", ["attack:adjacent-to-companion", "target:threatened-by-both", "attack:flanking"]).domainTotal,
    ).toBe(0);
    // Boar Style emits bleed category 2d6
    const boarDice = evaluateRollContext(fc2Hero, "melee-damage", ["item:unarmed", "attack:two-hits-this-round"]).damageDice.extraDice;
    expect(boarDice.some((d) => d.category === "bleed" && d.formula === "2d6")).toBe(true);
    // Guided Hand replaces both melee (Str -> Wis) and ranged (Dex -> Wis) attack abilities
    expect(fc2Hero.stage4.derived.attack.melee).toBe(13); // BAB 9 + Wis 4
    expect(fc2Hero.stage4.derived.attack.ranged).toBe(13); // BAB 9 + Wis 4
    // Combat Expertise RollOption is mutually exclusive with rage/bloodrage
    const ceToggle = index.getCompiledItemRules("feat:combat_expertise").find((r) => r.key === "RollOption");
    expect(ceToggle?.key === "RollOption" && ceToggle.mutuallyExclusiveWith).toEqual(
      expect.arrayContaining(["self:mode:rage", "self:mode:bloodrage"]),
    );
  });
});
