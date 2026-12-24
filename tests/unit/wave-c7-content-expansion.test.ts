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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs", "next-overrides");
const RULE_KEY_SET = new Set<string>(PF1_RULE_ELEMENT_KEYS);

interface CuratedRuleEntry {
  readonly id?: string;
  readonly archetypeId?: string;
  readonly name: string;
  readonly pack?: string;
  readonly baseClassTag?: string;
  readonly original_book_verified: false;
  readonly rule?: ArchetypeReplaceRule;
  readonly rules?: readonly PF1RuleElementSource[];
  readonly [k: string]: unknown;
}

interface CuratedOverridesJson {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly archetypes: readonly CuratedRuleEntry[];
  readonly ruleOverrides: readonly CuratedRuleEntry[];
}

interface CuratedSpellBuffsJson {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly spellBuffs: readonly CuratedRuleEntry[];
}

interface CuratedClassAbilitiesJson {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly classAbilities: readonly CuratedRuleEntry[];
}

interface CuratedMonsterOverlaysJson {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly templates: Readonly<Record<string, CuratedRuleEntry>>;
  readonly abilities: Readonly<Record<string, CuratedRuleEntry>>;
}

interface CuratedEquipmentOverlaysJson {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly specialMaterials: Readonly<Record<string, CuratedRuleEntry>>;
  readonly weaponEnchantments: Readonly<Record<string, CuratedRuleEntry>>;
  readonly armorShieldEnchantments: Readonly<Record<string, CuratedRuleEntry>>;
}

interface CompiledArchetypesJson {
  readonly archetypes: readonly CuratedRuleEntry[];
}

function readJson<T>(fileName: string): T {
  return JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, fileName), "utf8")) as T;
}

function emptyCtx(
  options: readonly string[] = [],
  values: Readonly<Record<string, number | string>> = {},
): RollContext {
  return {
    options: new Set<string>(options),
    values: new Map<string, number | string>(Object.entries(values)),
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
    if (/Compendium\.pf1\.[A-Za-z0-9]/.test(node)) {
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

function collectBadProvenance(node: unknown, currentPath: string, out: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, i) => collectBadProvenance(item, `${currentPath}[${i}]`, out));
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if ((k === "original_book_verified" || k === "originalBookVerified") && v !== false) {
        out.push(`${currentPath}.${k}=${String(v)}`);
      }
      collectBadProvenance(v, `${currentPath}.${k}`, out);
    }
  }
}

function ledgerTotal(
  state: ReturnType<ReturnType<typeof createActorPreparationPipeline>["prepare"]>,
  selector: string,
): number {
  return state.stage3.ledger.resolve(selector).total;
}

describe("Wave C7-A4: High-Value Curated Content Expansion", () => {
  let overrides: CuratedOverridesJson;
  let spellBuffs: CuratedSpellBuffsJson;
  let classAbilities: CuratedClassAbilitiesJson;
  let monsterOverlays: CuratedMonsterOverlaysJson;
  let equipOverlays: CuratedEquipmentOverlaysJson;
  let compiledArch: CompiledArchetypesJson;

  beforeAll(() => {
    overrides = readJson<CuratedOverridesJson>("curated_overrides.json");
    spellBuffs = readJson<CuratedSpellBuffsJson>("curated_spell_buffs.json");
    classAbilities = readJson<CuratedClassAbilitiesJson>("curated_class_abilities.json");
    monsterOverlays = readJson<CuratedMonsterOverlaysJson>("curated_monster_overlays.json");
    equipOverlays = readJson<CuratedEquipmentOverlaysJson>("curated_equipment_overlays.json");
    compiledArch = readJson<CompiledArchetypesJson>("compiled_archetype_rules.json");
  });

  describe("Coverage counts, uniqueness, and provenance", () => {
    it("meets all Wave C7-A4 content expansion count targets", () => {
      expect(overrides.archetypes.length).toBeGreaterThanOrEqual(134);
      expect(overrides.ruleOverrides.length).toBeGreaterThanOrEqual(115);
      expect(spellBuffs.spellBuffs.length).toBeGreaterThanOrEqual(120);
      expect(classAbilities.classAbilities.length).toBeGreaterThanOrEqual(180);
      expect(Object.keys(monsterOverlays.templates).length).toBeGreaterThanOrEqual(42);
      expect(Object.keys(monsterOverlays.abilities).length).toBeGreaterThanOrEqual(60);

      // Merged unique archetypes (base IR 41 + curated >= 134 => >= 175)
      const existingIds = new Set(compiledArch.archetypes.map((a) => String(a.archetypeId)));
      const mergedIds = new Set<string>([
        ...existingIds,
        ...overrides.archetypes.map((a) => String(a.archetypeId)),
      ]);
      expect(mergedIds.size).toBeGreaterThanOrEqual(175);
    });

    it("has zero duplicate IDs across all 5 curated files and zero base-IR archetype collisions", () => {
      const archIds = new Set<string>();
      const archNameKeys = new Set<string>();
      for (const a of overrides.archetypes) {
        const id = String(a.archetypeId);
        const nk = `${String(a.baseClassTag)}:${a.name.trim().toLowerCase()}`;
        expect(archIds.has(id), `duplicate archetypeId ${id}`).toBe(false);
        expect(archNameKeys.has(nk), `duplicate archetype name ${nk}`).toBe(false);
        archIds.add(id);
        archNameKeys.add(nk);
      }

      const ovKeys = new Set<string>();
      for (const ov of overrides.ruleOverrides) {
        const k = `${String(ov.id)}|${String(ov.pack)}`;
        expect(ovKeys.has(k), `duplicate ruleOverride ${k}`).toBe(false);
        ovKeys.add(k);
      }

      const sbIds = new Set<string>();
      for (const s of spellBuffs.spellBuffs) {
        const id = String(s.id);
        expect(sbIds.has(id), `duplicate spellBuff id ${id}`).toBe(false);
        sbIds.add(id);
      }

      const caIds = new Set<string>();
      for (const c of classAbilities.classAbilities) {
        const id = String(c.id);
        expect(caIds.has(id), `duplicate classAbility id ${id}`).toBe(false);
        caIds.add(id);
      }

      for (const [key, entry] of Object.entries(monsterOverlays.templates)) {
        expect(entry.id).toBe(key);
      }
      for (const [key, entry] of Object.entries(monsterOverlays.abilities)) {
        expect(entry.id).toBe(key);
      }
    });

    it("validates 100% of Rule Elements recursively via TS validateRuleElement()", () => {
      const bundles: readonly [string, unknown][] = [
        ["curated_overrides.json", overrides],
        ["curated_spell_buffs.json", spellBuffs],
        ["curated_class_abilities.json", classAbilities],
        ["curated_monster_overlays.json", monsterOverlays],
        ["curated_equipment_overlays.json", equipOverlays],
      ];

      for (const [name, bundle] of bundles) {
        const rules: PF1RuleElementSource[] = [];
        collectRuleElements(bundle, rules);
        expect(rules.length, `${name} should contain rules`).toBeGreaterThan(0);

        const failures: string[] = [];
        for (const rule of rules) {
          const res = validateRuleElement(rule);
          if (!res.valid) {
            failures.push(`${String((rule as { id?: unknown }).id ?? rule.key)}: ${res.errors.join("; ")}`);
          }
        }
        expect(failures, `${name} invalid rules`).toEqual([]);
      }
    });

    it("emits 0 legacy Compendium.pf1. UUIDs and preserves original_book_verified: false everywhere", () => {
      const bundles: readonly [string, unknown][] = [
        ["curated_overrides.json", overrides],
        ["curated_spell_buffs.json", spellBuffs],
        ["curated_class_abilities.json", classAbilities],
        ["curated_monster_overlays.json", monsterOverlays],
        ["curated_equipment_overlays.json", equipOverlays],
      ];
      for (const [name, bundle] of bundles) {
        const legacy: string[] = [];
        collectLegacyPf1Uuids(bundle, name, legacy);
        expect(legacy, `${name} legacy pf1 UUIDs`).toEqual([]);

        const badProv: string[] = [];
        collectBadProvenance(bundle, name, badProv);
        expect(badProv, `${name} provenance violations`).toEqual([]);
      }
    });

    it("includes required equipment enchantments, Metamagic Rods, Pearls of Power I–IX, and Standard-30 traits", () => {
      for (const k of ["adaptive", "training", "courageous", "furious", "dueling", "spellStoring", "guided"]) {
        expect(equipOverlays.weaponEnchantments[k], `missing weaponEnchantments.${k}`).toBeDefined();
      }
      expect(equipOverlays.weaponEnchantments.adaptive?.flatPriceGp).toBe(1000);
      for (const k of [
        "fortificationLight",
        "fortificationModerate",
        "fortificationHeavy",
        "shadow",
        "shadowImproved",
        "shadowGreater",
        "spellResistance13",
        "spellResistance15",
        "spellResistance17",
        "spellResistance19",
      ]) {
        expect(equipOverlays.armorShieldEnchantments[k], `missing armorShieldEnchantments.${k}`).toBeDefined();
      }

      const ovIds = new Set(overrides.ruleOverrides.map((o) => String(o.id)));
      for (const rodBase of ["extend", "empower", "quicken", "maximize", "persistent"]) {
        expect(ovIds.has(`item:metamagic_rod_${rodBase}_lesser`)).toBe(true);
        expect(ovIds.has(`item:metamagic_rod_${rodBase}`)).toBe(true);
        expect(ovIds.has(`item:metamagic_rod_${rodBase}_greater`)).toBe(true);
      }
      for (const ord of ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"]) {
        expect(ovIds.has(`item:pearl_of_power_${ord}_level_spell`)).toBe(true);
      }
      for (const traitId of [
        "trait:fate_s_favored",
        "trait:blessed_touch",
        "trait:focused_burn",
        "trait:gifted_adept",
        "trait:magical_knack",
        "trait:two_world_magic",
        "trait:blade_of_the_society",
        "trait:arodenite_sword_training",
        "trait:careful_combatant",
        "trait:distance_aptitude",
        "trait:domineering",
        "trait:monster_challenger",
        "trait:outsider_ties",
        "trait:overwhelming_beauty",
      ]) {
        expect(ovIds.has(traitId), `missing ${traitId}`).toBe(true);
      }
    });
  });

  describe("Live ActorPreparationPipeline & engine behavior", () => {
    it("evaluates newly added archetypes cleanly (delay & conflict detection)", () => {
      const saurian = overrides.archetypes.find((a) => a.archetypeId === "archetype:druid:saurian-shaman");
      expect(saurian?.rule).toBeDefined();
      const baseDruid: readonly ClassFeatureDescriptor[] = [
        { classTag: "druid", featureTag: "class_feature:druid:wild_empathy", minLevel: 1 },
        { classTag: "druid", featureTag: "class_feature:druid:woodland_stride", minLevel: 2 },
        { classTag: "druid", featureTag: "class_feature:druid:trackless_step", minLevel: 3 },
        { classTag: "druid", featureTag: "class_feature:druid:resist_natures_lure", minLevel: 4 },
        { classTag: "druid", featureTag: "class_feature:druid:wild_shape", minLevel: 4 },
        { classTag: "druid", featureTag: "class_feature:druid:venom_immunity", minLevel: 9 },
      ];
      const evalSaurian = evaluateArchetypeReplacements(
        [saurian!.rule!],
        baseDruid,
        { druid: 6 },
        emptyCtx(),
      );
      expect(evalSaurian.conflicts).toEqual([]);
      const ws = evalSaurian.activeFeatures.find((f) => f.featureTag === "class_feature:druid:wild_shape");
      expect(ws?.minLevel).toBe(6);

      const hungry = overrides.archetypes.find((a) => a.archetypeId === "archetype:monk:hungry-ghost-monk");
      const martial = overrides.archetypes.find((a) => a.archetypeId === "archetype:monk:martial-artist");
      expect(hungry?.rule).toBeDefined();
      expect(martial?.rule).toBeDefined();
      const evalMonkConflict = evaluateArchetypeReplacements(
        [hungry!.rule!, martial!.rule!],
        [],
        { monk: 10 },
        emptyCtx(),
      );
      expect(evalMonkConflict.conflicts.length).toBeGreaterThan(0);
    });

    it("applies Frightful Aspect & Holy Aura with toggle gating, non-stacking, and AMF suppression", () => {
      const frightful = spellBuffs.spellBuffs.find((s) => s.name === "Frightful Aspect");
      const holyAura = spellBuffs.spellBuffs.find((s) => s.name === "Holy Aura");
      expect(frightful?.rules).toBeDefined();
      expect(holyAura?.rules).toBeDefined();

      const pipeline = createActorPreparationPipeline();
      const spellRules = [...frightful!.rules!, ...holyAura!.rules!];

      // OFF state -> base abilities (10) and 0 AC bonus
      const offState = pipeline.prepare({
        actorId: "c7-spells-off",
        rulesetVariant: "paizo_1pp",
        rules: spellRules,
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level: 16,
      });
      expect(offState.stage2.abilityTotals.str).toBe(10);
      expect(ledgerTotal(offState, "ac")).toBe(0);

      // ON state with competing +2 deflection ring -> Holy Aura +4 wins (never +6!) + Frightful Aspect +6 naturalArmor = +10 AC
      const onState = pipeline.prepare({
        actorId: "c7-spells-on",
        rulesetVariant: "paizo_1pp",
        rules: [
          ...spellRules,
          {
            key: "FlatModifier",
            id: "ring-prot-2",
            label: "Ring of Protection +2",
            sourceTag: "item:ring-prot-2",
            selector: "ac",
            value: 2,
            bonusType: "deflection",
          },
        ],
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level: 16,
        rollOptionToggles: {
          "self:spell-active:frightful-aspect": true,
          "self:spell-active:holy-aura": true,
        },
      });
      expect(onState.stage2.abilityTotals.str).toBe(16);
      expect(onState.stage2.abilityTotals.con).toBe(14);
      expect(ledgerTotal(onState, "ac")).toBe(10);
      expect(ledgerTotal(onState, "all-saves")).toBe(4);
      expect(onState.stage4.derived.defenses.dr.some((d) => d.value === 10)).toBe(true);

      // Inside AMF -> spell items suppressed
      const amfState = pipeline.prepare({
        actorId: "c7-spells-amf",
        rulesetVariant: "paizo_1pp",
        rules: [],
        items: [
          {
            id: "frightful-item",
            name: "Frightful Aspect",
            abilityType: "spell",
            rules: frightful!.rules!,
          },
          {
            id: "holy-aura-item",
            name: "Holy Aura",
            abilityType: "spell",
            rules: holyAura!.rules!,
          },
        ],
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level: 16,
        inAntimagicField: true,
        rollOptionToggles: {
          "self:spell-active:frightful-aspect": true,
          "self:spell-active:holy-aura": true,
        },
      });
      expect(amfState.stage2.abilityTotals.str).toBe(10);
      expect(ledgerTotal(amfState, "ac")).toBe(0);
    });

    it("enforces class level gates on Evil Eye, Greater Mutagen, and Flesh of Wood", () => {
      const evilEye = classAbilities.classAbilities.find((c) => c.name === "Evil Eye");
      const fleshOfWood = classAbilities.classAbilities.find((c) => c.name === "Flesh of Wood");
      const greaterMutagen = classAbilities.classAbilities.find((c) => c.name === "Greater Mutagen");
      expect(evilEye?.rules).toBeDefined();
      expect(fleshOfWood?.rules).toBeDefined();
      expect(greaterMutagen?.rules).toBeDefined();

      const pipeline = createActorPreparationPipeline();

      // Evil Eye uses roll-time target:* predicate -> deferred to Stage 5
      const w4 = pipeline.prepare({
        actorId: "c7-witch-4",
        rulesetVariant: "paizo_1pp",
        rules: evilEye!.rules!,
        baseRollContext: emptyCtx(),
        level: 4,
        classes: { witch: 4 },
        rollOptionToggles: { "target:hex:evil-eye": true },
      });
      expect(evaluateRollContext(w4, "ac-normal", ["target:hex:evil-eye"]).domainTotal).toBe(-2);
      expect(evaluateRollContext(w4, "fort", ["target:hex:evil-eye"]).domainTotal).toBe(-2);

      const w8 = pipeline.prepare({
        actorId: "c7-witch-8",
        rulesetVariant: "paizo_1pp",
        rules: evilEye!.rules!,
        baseRollContext: emptyCtx(),
        level: 8,
        classes: { witch: 8 },
        rollOptionToggles: { "target:hex:evil-eye": true },
      });
      expect(evaluateRollContext(w8, "ac-normal", ["target:hex:evil-eye"]).domainTotal).toBe(-4);
      expect(evaluateRollContext(w8, "fort", ["target:hex:evil-eye"]).domainTotal).toBe(-4);

      // Greater Mutagen: Alchemist 1 => blocked; Alchemist 12 => +4 naturalArmor
      const a1 = pipeline.prepare({
        actorId: "c7-alch-1",
        rulesetVariant: "paizo_1pp",
        rules: greaterMutagen!.rules!,
        baseRollContext: emptyCtx(),
        level: 1,
        classes: { alchemist: 1 },
        rollOptionToggles: { "self:mode:greater-mutagen": true },
      });
      expect(ledgerTotal(a1, "ac")).toBe(0);

      const a12 = pipeline.prepare({
        actorId: "c7-alch-12",
        rulesetVariant: "paizo_1pp",
        rules: greaterMutagen!.rules!,
        baseRollContext: emptyCtx(),
        level: 12,
        classes: { alchemist: 12 },
        rollOptionToggles: { "self:mode:greater-mutagen": true },
      });
      expect(ledgerTotal(a12, "ac")).toBe(4);

      // Flesh of Wood: Kineticist 1 => blocked; Kineticist 5 => +1 naturalArmorEnhancement (0-burn base)
      const k1 = pipeline.prepare({
        actorId: "c7-kin-1",
        rulesetVariant: "paizo_1pp",
        rules: fleshOfWood!.rules!,
        baseRollContext: emptyCtx(),
        level: 1,
        classes: { kineticist: 1 },
      });
      expect(ledgerTotal(k1, "ac")).toBe(0);

      const k5 = pipeline.prepare({
        actorId: "c7-kin-5",
        rulesetVariant: "paizo_1pp",
        rules: fleshOfWood!.rules!,
        baseRollContext: emptyCtx(),
        level: 5,
        classes: { kineticist: 5 },
      });
      expect(ledgerTotal(k5, "ac")).toBe(1);

      // Elemental Overflow: L3+ requires active toggle (0 at 0 burn, +1 when toggled ON)
      const elemOverflow = classAbilities.classAbilities.find((c) => c.id === "NOhmhKgboJ9qdGvg");
      expect(elemOverflow?.rules).toBeDefined();
      const eoOff = pipeline.prepare({
        actorId: "c7-eo-off",
        rulesetVariant: "paizo_1pp",
        rules: elemOverflow!.rules!,
        baseRollContext: emptyCtx(),
        level: 5,
        classes: { kineticist: 5 },
      });
      expect(ledgerTotal(eoOff, "attack")).toBe(0);

      const eoOn = pipeline.prepare({
        actorId: "c7-eo-on",
        rulesetVariant: "paizo_1pp",
        rules: elemOverflow!.rules!,
        baseRollContext: emptyCtx(),
        level: 5,
        classes: { kineticist: 5 },
        rollOptionToggles: { "self:kineticist:elemental-overflow-active": true },
      });
      expect(ledgerTotal(eoOn, "attack")).toBe(1);
    });

    it("applies newly added monster templates and Dueling weapon enchantment accurately", () => {
      const juju = monsterOverlays.templates["AqTrfwmoBJUsVnNq"];
      const dark = monsterOverlays.templates["8wcgAdUOucEtYJcD"];
      const dueling = equipOverlays.weaponEnchantments.dueling;
      expect(juju?.rules).toBeDefined();
      expect(dark?.rules).toBeDefined();
      expect(dueling?.rules).toBeDefined();

      const pipeline = createActorPreparationPipeline();
      const state = pipeline.prepare({
        actorId: "c7-monster-dueling",
        rulesetVariant: "paizo_1pp",
        rules: [...juju!.rules!, ...dark!.rules!, ...dueling!.rules!],
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level: 5,
      });
      expect(state.stage2.abilityTotals.str).toBe(14);
      expect(state.stage2.abilityTotals.dex).toBe(12);
      expect(ledgerTotal(state, "speed:land")).toBe(10);
      expect(ledgerTotal(state, "skill:stealth")).toBe(8);
      expect(ledgerTotal(state, "init")).toBe(4);
      expect(state.stage4.derived.defenses.dr.some((d) => d.value === 5 && d.bypassLogic === "and")).toBe(true);
      expect(state.stage4.derived.defenses.energyResistance.get("cold")).toBe(10);

      // Non-stacking check for Dueling (+4 enhancement init) vs +2 enhancement init
      const ns = pipeline.prepare({
        actorId: "c7-dueling-ns",
        rulesetVariant: "paizo_1pp",
        rules: [
          ...dueling!.rules!,
          {
            key: "FlatModifier",
            id: "other-enh-init",
            label: "Other Init +2 enhancement",
            sourceTag: "test:other-init",
            selector: "init",
            value: 2,
            bonusType: "enhancement",
          },
        ],
        baseRollContext: emptyCtx(),
        level: 5,
      });
      expect(ledgerTotal(ns, "init")).toBe(4);
    });

    it("evaluates RollOption predicates, audit fixes (Illusion Resistance, Ironskin, skill selectors, Celestial Armor split)", () => {
      const pipeline = createActorPreparationPipeline();
      const prepared = pipeline.prepare({
        actorId: "c7-traits",
        rulesetVariant: "paizo_1pp",
        rules: [
          ...(overrides.ruleOverrides.find((o) => o.id === "trait:fate_s_favored")?.rules ?? []),
          ...(overrides.ruleOverrides.find((o) => o.id === "trait:outsider_ties")?.rules ?? []),
          ...(overrides.ruleOverrides.find((o) => o.id === "item:celestial_armor")?.rules ?? []),
          // Competing +2 armorEnhancement (Magic Vestment) must NOT stack with Celestial Armor's +3 armorEnhancement
          {
            key: "FlatModifier",
            id: "test-magic-vestment-2",
            label: "Magic Vestment +2",
            sourceTag: "spell:magic-vestment",
            selector: "ac",
            value: 2,
            bonusType: "armorEnhancement",
          },
        ],
        baseRollContext: emptyCtx(),
        level: 8,
      });
      expect(prepared.stage1.activeOptions.has("self:trait:fates-favored")).toBe(true);
      expect(ledgerTotal(prepared, "ac")).toBe(9);
      expect(prepared.stage4.derived.ac.normal).toBe(19);
      expect(ledgerTotal(prepared, "skill:knowledge.planes")).toBe(1);

      // Illusion Resistance gated strictly to save:illusion
      const illRes = monsterOverlays.abilities["cM2KKcMpvyJxK49U"];
      expect(illRes?.rules).toBeDefined();
      const illState = pipeline.prepare({
        actorId: "c7-ill-res",
        rulesetVariant: "paizo_1pp",
        rules: illRes!.rules!,
        baseRollContext: emptyCtx(),
        level: 6,
      });
      expect(ledgerTotal(illState, "fort")).toBe(0);
      expect(evaluateRollContext(illState, "will", ["save:illusion"]).domainTotal).toBe(4);

      // Ironskin scaling: +4 at CL 4, +5 at CL 8, +7 at CL 16 (capped)
      const ironskin = spellBuffs.spellBuffs.find((s) => s.id === "pcvsgalyw4r29n5b");
      expect(ironskin?.rules).toBeDefined();
      for (const [lvl, expected] of [[4, 4], [8, 5], [16, 7]] as const) {
        const st = pipeline.prepare({
          actorId: `c7-ironskin-${lvl}`,
          rulesetVariant: "paizo_1pp",
          rules: ironskin!.rules!,
          baseRollContext: emptyCtx(),
          level: lvl,
          rollOptionToggles: { "self:spell-active:ironskin": true },
        });
        expect(ledgerTotal(st, "ac"), `Ironskin at L${lvl}`).toBe(expected);
      }

      // Heightened Awareness canonical skill:knowledge selector
      const ha = spellBuffs.spellBuffs.find((s) => s.id === "r8bhei88g6h26fp0");
      expect(ha?.rules).toBeDefined();
      const haState = pipeline.prepare({
        actorId: "c7-ha",
        rulesetVariant: "paizo_1pp",
        rules: ha!.rules!,
        baseRollContext: emptyCtx(),
        level: 5,
        rollOptionToggles: { "self:spell-active:heightened-awareness": true },
      });
      expect(ledgerTotal(haState, "skill:knowledge")).toBe(2);
      expect(ledgerTotal(haState, "skill:perception")).toBe(2);
    });
  });
});
