import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import {
  PF1_RULE_ELEMENT_KEYS,
  type PF1RuleElementKey,
  type PF1RuleElementSource,
  type RollContext,
} from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  evaluateRollContext,
  validateRuleElement,
} from "../../module/rules/index";
import {
  COMPILED_PACK_FILENAMES,
  getAllCuratedSpellBuffs,
  getCuratedSpellBuff,
  loadCompiledRuleIndex,
  resetDefaultCompiledRuleIndex,
  setDefaultCompiledRuleIndex,
  type CompiledOverridesManifest,
  type CompiledSpellEffectLinksPack,
} from "../../module/rules/compiled-index";
import {
  SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
  computeMirrorImageCount,
  computeSpellTurningLevels,
  evaluateConcealmentMissChance,
  evaluateMirrorImageHit,
  evaluateSpellDefenseProtections,
  evaluateSpellHazardZone,
  evaluateSpellTurning,
} from "../../module/combat-next/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs", "next-overrides");
const REPORT_PATH = path.join(REPO_ROOT, "out", "compiler_coverage_report.json");
const RULE_KEY_SET = new Set<string>(PF1_RULE_ELEMENT_KEYS);

interface CuratedSpellBuffEntry {
  readonly id: string;
  readonly name: string;
  readonly sourcePack: "spells" | "buffs";
  readonly uuid: string;
  readonly spellId: string;
  readonly spellDocId: string;
  readonly category: "buff" | "defense" | "concealment" | "hazard" | "debuff" | "utility";
  readonly original_book_verified: false;
  readonly rules: readonly PF1RuleElementSource[];
}

interface CuratedSpellBuffsBundle {
  readonly schemaVersion: string;
  readonly original_book_verified: false;
  readonly spellBuffs: readonly CuratedSpellBuffEntry[];
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function scanPackIds(packDir: string): Map<string, string> {
  const ids = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(".yaml") && !entry.name.endsWith(".yml")) continue;
      const text = fs.readFileSync(full, "utf8");
      if (/^_key:\s*['"]?!folders!/m.test(text)) continue;
      const idMatch = /^_id:\s*['"]?([A-Za-z0-9]+)['"]?/m.exec(text);
      const nameMatch = /^name:\s*['"]?([^'"\n]+)['"]?/m.exec(text);
      if (idMatch?.[1]) {
        ids.set(idMatch[1], nameMatch?.[1]?.trim() ?? "");
      }
    }
  };
  walk(packDir);
  return ids;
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

function emptyCtx(): RollContext {
  return { options: new Set<string>(), values: new Map<string, number | string>() };
}

describe("Wave C4 (Part 2) — Curated Spells & Buffs Overlay + Structured Spell Link Expansion", () => {
  let curated: CuratedSpellBuffsBundle;
  let spellsPack: CompiledSpellEffectLinksPack;
  let report: Record<string, any>;
  let byName: Map<string, CuratedSpellBuffEntry>;
  let spellPackIds: Map<string, string>;
  let buffPackIds: Map<string, string>;

  beforeAll(() => {
    curated = readJson<CuratedSpellBuffsBundle>(
      path.join(OVERRIDES_DIR, "curated_spell_buffs.json"),
    );
    spellsPack = readJson<CompiledSpellEffectLinksPack>(
      path.join(OVERRIDES_DIR, "compiled_spell_effect_links.json"),
    );
    report = readJson<Record<string, any>>(REPORT_PATH);
    byName = new Map(curated.spellBuffs.map((e) => [e.name, e]));
    spellPackIds = scanPackIds(path.join(REPO_ROOT, "packs", "spells"));
    buffPackIds = scanPackIds(path.join(REPO_ROOT, "packs", "buffs"));
  });

  it("curates >= 65 verified PF1e spells/buffs with exact YAML IDs, honest provenance, and 0 legacy UUIDs", () => {
    expect(curated.original_book_verified).toBe(false);
    expect(curated.spellBuffs.length).toBeGreaterThanOrEqual(65);

    const seenUuids = new Set<string>();
    const missingIds: string[] = [];
    for (const entry of curated.spellBuffs) {
      expect(entry.original_book_verified).toBe(false);
      expect(entry.uuid).toBe(`Compendium.pf1-next.${entry.sourcePack}.${entry.id}`);
      expect(seenUuids.has(entry.uuid)).toBe(false);
      seenUuids.add(entry.uuid);

      const pool = entry.sourcePack === "spells" ? spellPackIds : buffPackIds;
      if (!pool.has(entry.id)) {
        missingIds.push(`${entry.sourcePack}:${entry.id} (${entry.name})`);
      }
      if (!spellPackIds.has(entry.spellDocId)) {
        missingIds.push(`spells:${entry.spellDocId} (${entry.name} spellDocId)`);
      }
    }
    expect(missingIds).toEqual([]);

    const legacyRefs: string[] = [];
    collectLegacyPf1Uuids({ curated, spellsPack }, "root", legacyRefs);
    expect(legacyRefs).toEqual([]);
  });

  it("validates 100% of curated Rule Elements (including nested Aura inlineRules) with 0 invalid rules", () => {
    const allRules: PF1RuleElementSource[] = [];
    collectRuleElements(curated.spellBuffs, allRules);
    expect(allRules.length).toBeGreaterThanOrEqual(curated.spellBuffs.length);

    const failures: string[] = [];
    for (let i = 0; i < allRules.length; i += 1) {
      const rule = allRules[i]!;
      const res = validateRuleElement(rule);
      if (!res.valid) {
        failures.push(`[${i}] ${rule.key} (${rule.id ?? rule.label ?? "?"}): ${res.errors.join("; ")}`);
      }
      if (rule.citation) {
        expect(rule.citation.originalBookVerified).toBe(false);
      }
    }
    expect(failures).toEqual([]);
  });

  it("expands structured Stage 2B SpellEffectLink coverage to >= 2,480 (>= 89.0% applicable) with 0 errors", () => {
    expect(spellsPack.original_book_verified).toBe(false);
    expect(spellsPack.compiledCount).toBeGreaterThanOrEqual(2480);
    expect(spellsPack.applicableCoveragePct).toBeGreaterThanOrEqual(89.0);
    expect(report.domains.spellEffectLinks.compiledSpellLinks).toBe(spellsPack.compiledCount);
    expect(report.domains.spellEffectLinks.applicableCoveragePct).toBeGreaterThanOrEqual(89.0);
    expect(report.domains.spellEffectLinks.validationErrors).toBe(0);
    expect(report.validationGate.invalidRuleElements).toBe(0);
    expect(report.validationGate.danglingLegacyPf1Uuids).toBe(0);
    expect(report.semanticParityGate.passed).toBe(11);
    expect(report.semanticParityGate.total).toBe(11);

    // Every curated spell's spellId is now covered by compiled_spell_effect_links.json
    // (normalizing hyphenated slugs like spell:angelic-aspect to canonical spell:angelic_aspect).
    const normSpellId = (s: string) => s.replace(/-/g, "_");
    const compiledSpellIds = new Set(spellsPack.spells.map((s) => normSpellId(s.spellId)));
    const missingCurated = curated.spellBuffs
      .filter((e) => !compiledSpellIds.has(normSpellId(e.spellId)))
      .map((e) => e.name);
    expect(missingCurated).toEqual([]);
  });

  it("enforces morale non-stacking (Heroism + Bless) and luck stacking (Prayer + Heroism)", () => {
    const pipeline = createActorPreparationPipeline();
    const heroism = byName.get("Heroism")!;
    const bless = byName.get("Bless")!;
    const prayer = byName.get("Prayer")!;

    const prepared = pipeline.prepare({
      actorId: "buff-stack-test",
      rulesetVariant: "paizo_1pp",
      rules: [...heroism.rules, ...bless.rules, ...prayer.rules],
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      level: 5,
      bab: 5,
      baseSaves: { fort: 0, ref: 0, will: 0 },
      rollOptionToggles: {
        "self:spell-active:heroism": true,
        "self:spell-active:bless": true,
        "self:spell-active:prayer": true,
      },
    });

    // Morale: max(Heroism +2, Bless +1) = +2; Luck (Prayer +1) stacks -> +3 total attack!
    expect(prepared.stage4.derived.attack.melee).toBe(5 + 3);
    expect(prepared.stage4.derived.damage.melee).toBe(1);
    expect(prepared.stage4.derived.saves.fort).toBe(3);
    expect(prepared.stage4.derived.saves.ref).toBe(3);
    expect(prepared.stage4.derived.saves.will).toBe(3);
  });

  it("scales Barkskin (naturalArmorEnhancement) and Shield of Faith (deflection) and shadows weaker same-type bonuses", () => {
    const pipeline = createActorPreparationPipeline();
    const barkskin = byName.get("Barkskin")!;
    const sof = byName.get("Shield of Faith")!;

    const runAtLevel = (level: number) =>
      pipeline.prepare({
        actorId: `scale-l${level}`,
        rulesetVariant: "paizo_1pp",
        rules: [
          ...barkskin.rules,
          ...sof.rules,
          {
            key: "FlatModifier",
            id: "weak-amulet-na",
            label: "Amulet of Natural Armor +1",
            selector: "ac",
            value: 1,
            bonusType: "naturalArmorEnhancement",
          },
          {
            key: "FlatModifier",
            id: "weak-ring-prot",
            label: "Ring of Protection +1",
            selector: "ac",
            value: 1,
            bonusType: "deflection",
          },
        ],
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level,
        rollOptionToggles: {
          "self:spell-active:barkskin": true,
          "self:spell-active:shield-of-faith": true,
        },
      });

    // L1: Barkskin +2, Shield of Faith +2 -> AC 14, Touch 12
    expect(runAtLevel(1).stage4.derived.ac.normal).toBe(14);
    expect(runAtLevel(1).stage4.derived.ac.touch).toBe(12);
    // L6: Barkskin +3, Shield of Faith +3 -> AC 16, Touch 13
    expect(runAtLevel(6).stage4.derived.ac.normal).toBe(16);
    expect(runAtLevel(6).stage4.derived.ac.touch).toBe(13);
    // L9: Barkskin +4, Shield of Faith +3 -> AC 17, Touch 13
    expect(runAtLevel(9).stage4.derived.ac.normal).toBe(17);
    expect(runAtLevel(9).stage4.derived.ac.touch).toBe(13);
    // L12: Barkskin +5, Shield of Faith +4 -> AC 19, Touch 14
    expect(runAtLevel(12).stage4.derived.ac.normal).toBe(19);
    expect(runAtLevel(12).stage4.derived.ac.touch).toBe(14);
    // L18: Barkskin +5, Shield of Faith +5 -> AC 20, Touch 15
    expect(runAtLevel(18).stage4.derived.ac.normal).toBe(20);
    expect(runAtLevel(18).stage4.derived.ac.touch).toBe(15);
    // L20 capped at +5 / +5 -> AC 20
    expect(runAtLevel(20).stage4.derived.ac.normal).toBe(20);
  });

  it("enforces Mage Armor non-stacking with worn armor and touch AC exclusion", () => {
    const pipeline = createActorPreparationPipeline();
    const mageArmor = byName.get("Mage Armor")!;

    const unarmored = pipeline.prepare({
      actorId: "ma-unarmored",
      rulesetVariant: "paizo_1pp",
      rules: mageArmor.rules,
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      rollOptionToggles: { "self:spell-active:mage-armor": true },
    });
    expect(unarmored.stage4.derived.ac.normal).toBe(14);
    expect(unarmored.stage4.derived.ac.touch).toBe(10);

    const armored = pipeline.prepare({
      actorId: "ma-armored",
      rulesetVariant: "paizo_1pp",
      rules: mageArmor.rules,
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      equippedArmors: [
        { id: "full-plate", name: "Full Plate", kind: "armor", baseAC: 9, enhAC: 0, equipped: true },
      ],
      rollOptionToggles: { "self:spell-active:mage-armor": true },
    });
    // Full Plate (+9 armor) shadows Mage Armor (+4 armor)
    expect(armored.stage4.derived.ac.normal).toBe(19);
  });

  it("applies Haste dodge AC/Ref/attack and strips dodge AC when denied Dex", () => {
    const pipeline = createActorPreparationPipeline();
    const haste = byName.get("Haste")!;

    const active = pipeline.prepare({
      actorId: "haste-active",
      rulesetVariant: "paizo_1pp",
      rules: haste.rules,
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
      level: 5,
      bab: 5,
      baseSaves: { fort: 0, ref: 2, will: 0 },
      rollOptionToggles: { "self:mode:haste": true },
    });
    expect(active.stage4.derived.ac.normal).toBe(13); // 10 + 2 Dex + 1 dodge
    expect(active.stage4.derived.ac.touch).toBe(13);
    expect(active.stage4.derived.ac.flatFooted).toBe(10);
    expect(active.stage4.derived.saves.ref).toBe(5); // 2 base + 2 Dex + 1 untyped
    expect(active.stage4.derived.attack.melee).toBe(6); // 5 BAB + 1 untyped
    expect(active.stage3.ledger.resolve("speed:land").total).toBe(30);

    const denied = pipeline.prepare({
      actorId: "haste-denied",
      rulesetVariant: "paizo_1pp",
      rules: haste.rules,
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
      loseDexToAC: true,
      rollOptionToggles: { "self:mode:haste": true },
    });
    expect(denied.stage4.derived.ac.normal).toBe(10);
  });

  it("evaluates Stoneskin DR pool, Resist Energy scaling, Death Ward, Mind Blank, Slow, and AMF", () => {
    const pipeline = createActorPreparationPipeline();
    const stoneskin = byName.get("Stoneskin")!;
    const resistEnergy = byName.get("Resist Energy")!;
    const deathWard = byName.get("Death Ward")!;
    const mindBlank = byName.get("Mind Blank")!;
    const heroism = byName.get("Heroism")!;
    const slow = byName.get("Slow")!;
    const amf = byName.get("Antimagic Field")!;

    const prepareDef = (level: number, extraRules: readonly PF1RuleElementSource[] = [], toggles: Record<string, boolean> = {}) =>
      pipeline.prepare({
        actorId: `def-l${level}`,
        rulesetVariant: "paizo_1pp",
        rules: [...stoneskin.rules, ...resistEnergy.rules, ...deathWard.rules, ...mindBlank.rules, ...extraRules],
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level,
        bab: level,
        baseSaves: { fort: 0, ref: 0, will: 0 },
        rollOptionToggles: {
          "self:spell-active:stoneskin": true,
          "self:spell-active:resist-energy": true,
          "self:spell-active:death-ward": true,
          "self:spell-active:mind-blank": true,
          ...toggles,
        },
      });

    // Resist Energy scaling: L3 -> 10, L7 -> 20, L11 -> 30, L20 -> 30
    expect(prepareDef(3).stage4.derived.defenses.energyResistance.get("fire")).toBe(10);
    expect(prepareDef(7).stage4.derived.defenses.energyResistance.get("fire")).toBe(20);
    const l11 = prepareDef(11, [...heroism.rules, ...slow.rules, ...amf.rules], {
      "self:spell-active:heroism": true,
      "self:spell-active:slow": true,
      "self:spell-active:antimagic-field": true,
    });
    expect(l11.stage4.derived.defenses.energyResistance.get("fire")).toBe(30);
    expect(prepareDef(20).stage4.derived.defenses.energyResistance.get("fire")).toBe(30);

    // Stoneskin DR 10/adamantine pool scales CL * 10 capped at 150
    const sDr7 = prepareDef(7).stage4.derived.defenses.dr[0];
    expect(sDr7?.value).toBe(10);
    expect(sDr7?.bypassTraits).toEqual(["adamantine"]);
    expect(sDr7?.poolMax).toBe(70);
    expect(prepareDef(20).stage4.derived.defenses.dr[0]?.poolMax).toBe(150);

    // Death Ward + Mind Blank immunities (Mind Blank grants +8 resistance vs mind-affecting, NOT blanket immunity)
    expect(l11.stage4.derived.defenses.conditionImmunities.has("death-effect")).toBe(true);
    expect(l11.stage4.derived.defenses.conditionImmunities.has("energy-drain")).toBe(true);
    expect(l11.stage4.derived.defenses.conditionImmunities.has("negative-energy")).toBe(true);
    expect(l11.stage4.derived.defenses.conditionImmunities.has("divination-information")).toBe(true);
    expect(l11.stage4.derived.defenses.conditionImmunities.has("mind-affecting")).toBe(false);

    // Situational saves: Death Ward (+4 morale vs negative-energy) does NOT stack with Heroism (+2 morale) -> +4 total
    const vsNeg = evaluateRollContext(l11, "fort", ["source:negative-energy"]);
    expect(vsNeg.domainTotal).toBe(4);
    // Mind Blank (+8 resistance vs mind-affecting) stacks with Heroism (+2 morale) -> +10 total
    const vsMind = evaluateRollContext(l11, "will", ["source:mind-affecting"]);
    expect(vsMind.domainTotal).toBe(10);
    // Without situational source tag, neither +4 nor +8 applies (only Heroism +2 morale)
    const plainWill = evaluateRollContext(l11, "will", []);
    expect(plainWill.domainTotal).toBe(2);

    // Slow imposes -1 penalty to ref (stacks with Heroism +2 -> +1)
    expect(l11.stage4.derived.saves.ref).toBe(1);
    // Antimagic Field aura suppresses magic
    const amfAura = l11.stage4.derived.auras.find((a) => a.slug === "antimagic-field");
    expect(amfAura?.suppressesMagic).toBe(true);
    expect(amfAura?.radiusFt).toBe(10);
  });

  it("enforces P2-01/P2-02 audit fixes (alignment predicates, deferred aura rules, PfA live DR, Haste dodge Ref, Righteous Might, PfE single pool)", () => {
    const pipeline = createActorPreparationPipeline();

    // P2-01: Protection from Evil/Good/Law/Chaos use canonical source:alignment:* predicates
    const alignmentSpecs: Array<[string, string, string]> = [
      ["Protection from Evil", "protection-from-evil", "source:alignment:evil"],
      ["Protection from Good", "protection-from-good", "source:alignment:good"],
      ["Protection from Law", "protection-from-law", "source:alignment:lawful"],
      ["Protection from Chaos", "protection-from-chaos", "source:alignment:chaotic"],
    ];
    for (const [spellName, slug, canonicalPred] of alignmentSpecs) {
      const entry = byName.get(spellName)!;
      const prepared = pipeline.prepare({
        actorId: `prot-${slug}`,
        rulesetVariant: "paizo_1pp",
        rules: entry.rules,
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        baseSaves: { fort: 0, ref: 0, will: 0 },
        rollOptionToggles: { [`self:spell-active:${slug}`]: true },
      });
      // Positive: canonical source:alignment:* applies +2 deflection AC and +2 resistance saves
      expect(evaluateRollContext(prepared, "ac-normal", [canonicalPred]).domainTotal).toBe(2);
      expect(evaluateRollContext(prepared, "will", [canonicalPred]).domainTotal).toBe(2);
      // Negative: legacy bare source:<align> must NOT fire
      const legacyPred = canonicalPred.replace("source:alignment:", "source:");
      expect(evaluateRollContext(prepared, "ac-normal", [legacyPred]).domainTotal).toBe(0);
      expect(evaluateRollContext(prepared, "will", [legacyPred]).domainTotal).toBe(0);
    }

    // P2-01: Magic Circle against Evil Aura inlineRules use source:alignment:evil and deferred: true
    const magicCircle = byName.get("Magic Circle against Evil")!;
    const mcAura = magicCircle.rules.find((r) => r.key === "Aura");
    expect(mcAura && mcAura.key === "Aura").toBe(true);
    if (mcAura && mcAura.key === "Aura") {
      const inlineRules = mcAura.effects[0]?.inlineRules ?? [];
      expect(inlineRules).toHaveLength(2);
      for (const ir of inlineRules) {
        expect(ir.key).toBe("FlatModifier");
        if (ir.key === "FlatModifier") {
          expect(ir.deferred).toBe(true);
          expect(ir.predicate).toContain("source:alignment:evil");
        }
      }
    }

    // P2-01: Protection from Arrows emits live Stage-3 DR 10/magic pool (no dead attack:ranged predicate)
    const pfa = byName.get("Protection from Arrows")!;
    const pfaPrep = (level: number) =>
      pipeline.prepare({
        actorId: `pfa-l${level}`,
        rulesetVariant: "paizo_1pp",
        rules: pfa.rules,
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level,
        rollOptionToggles: { "self:spell-active:protection-from-arrows": true },
      });
    const pfaDr5 = pfaPrep(5).stage4.derived.defenses.dr[0];
    expect(pfaDr5?.value).toBe(10);
    expect(pfaDr5?.bypassTraits).toEqual(["magic"]);
    expect(pfaDr5?.poolMax).toBe(50);
    expect(pfaPrep(15).stage4.derived.defenses.dr[0]?.poolMax).toBe(100);

    // P2-02: Haste ref is dodge (attack stays untyped)
    const haste = byName.get("Haste")!;
    const hasteRef = haste.rules.find((r) => r.id === "haste-ref");
    const hasteAtk = haste.rules.find((r) => r.id === "haste-attack");
    expect(hasteRef?.key === "FlatModifier" && hasteRef.bonusType).toBe("dodge");
    expect(hasteAtk?.key === "FlatModifier" && hasteAtk.bonusType).toBe("untyped");

    // P2-02: Righteous Might naturalArmorEnhancement non-stacking with Barkskin, DR 5/evil (L1..14) -> 10/evil (L15+), penalty tags
    const rm = byName.get("Righteous Might")!;
    const barkskin = byName.get("Barkskin")!;
    const enlarge = byName.get("Enlarge Person")!;
    const reduce = byName.get("Reduce Person")!;
    expect(rm.rules.find((r) => r.id === "righteous-might-dex")).toMatchObject({ bonusType: "penalty" });
    expect(enlarge.rules.find((r) => r.id === "enlarge-person-dex")).toMatchObject({ bonusType: "penalty" });
    expect(reduce.rules.find((r) => r.id === "reduce-person-str")).toMatchObject({ bonusType: "penalty" });

    const rmPrep = (level: number, withBarkskin = false) =>
      pipeline.prepare({
        actorId: `rm-l${level}`,
        rulesetVariant: "paizo_1pp",
        rules: [...rm.rules, ...(withBarkskin ? barkskin.rules : [])],
        baseRollContext: emptyCtx(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level,
        rollOptionToggles: {
          "self:spell-active:righteous-might": true,
          "self:spell-active:barkskin": withBarkskin,
        },
      });
    // L14: DR 5/evil; L15 & L20: DR 10/evil (max 10)
    expect(rmPrep(10).stage4.derived.defenses.dr[0]?.value).toBe(5);
    expect(rmPrep(14).stage4.derived.defenses.dr[0]?.value).toBe(5);
    expect(rmPrep(15).stage4.derived.defenses.dr[0]?.value).toBe(10);
    expect(rmPrep(20).stage4.derived.defenses.dr[0]?.value).toBe(10);
    // Natural armor enhancement does NOT stack: Barkskin +3 (L6) shadows Righteous Might +2 -> AC 10 - 1 (Dex 8) + 3 = 12
    expect(rmPrep(6, false).stage4.derived.ac.normal).toBe(11);
    expect(rmPrep(6, true).stage4.derived.ac.normal).toBe(12);

    // P2-02: Protection From Energy emits ONE chosen energy pool (fire), NOT 5 simultaneous pools
    const pfe = byName.get("Protection From Energy")!;
    const pfePrep = pipeline.prepare({
      actorId: "pfe-l10",
      rulesetVariant: "paizo_1pp",
      rules: pfe.rules,
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      level: 10,
      rollOptionToggles: { "self:spell-active:protection-from-energy": true },
    });
    const erPools = pfePrep.stage4.derived.defenses.energyResistancePools ?? [];
    expect(erPools).toHaveLength(1);
    expect(erPools[0]?.energyType).toBe("fire");
    expect(erPools[0]?.poolMax).toBe(120);
  });

  it("loads all 126 curated spell/buffs via loadCompiledRuleIndex() with O(1) lookup and barrel exports spell-defense-mechanics", async () => {
    const manifest = readJson<CompiledOverridesManifest>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.manifest),
    );
    const index = await loadCompiledRuleIndex((filename) =>
      readJson(path.join(OVERRIDES_DIR, filename)),
    );

    expect(manifest.files[COMPILED_PACK_FILENAMES.curatedSpellBuffs]?.bytes).toBeGreaterThan(0);
    expect(manifest.counts.curatedSpellBuffs).toBe(126);
    expect(manifest.counts.curatedSpellBuffRules).toBe(284);
    expect(manifest.counts.totalValidatedRuleElements).toBe(
      report.validationGate.totalRuleElementsValidated,
    );
    expect(report.domains.curatedSpellBuffs.curatedSpellBuffs).toBe(126);
    expect(report.domains.curatedSpellBuffs.curatedSpellBuffRules).toBe(284);

    expect(index.getStats().curatedSpellBuffCount).toBe(126);
    expect(index.getAllCuratedSpellBuffs()).toHaveLength(126);

    const haste = byName.get("Haste")!;
    const threeSegUuid = haste.uuid;
    const fourSegUuid = haste.uuid.replace(
      /^(Compendium\.pf1-next\.[^.]+)\.([^.]+)$/,
      "$1.Item.$2",
    );
    expect(fourSegUuid).not.toBe(threeSegUuid);

    for (const entry of curated.spellBuffs) {
      expect(index.getCuratedSpellBuff(entry.id)?.id).toBe(entry.id);
      expect(index.getCuratedSpellBuff(entry.name)?.id).toBe(entry.id);
      expect(index.getCuratedSpellBuff(entry.spellDocId)?.id).toBe(entry.id);
      expect(index.getCuratedSpellBuff(entry.uuid)?.id).toBe(entry.id);
      const entryFourSeg = entry.uuid.replace(
        /^(Compendium\.pf1-next\.[^.]+)\.([^.]+)$/,
        "$1.Item.$2",
      );
      expect(index.getCuratedSpellBuff(entryFourSeg)?.id).toBe(entry.id);
      // Legacy pf1 UUID lookup transparently maps to pf1-next
      expect(
        index.getCuratedSpellBuff(entry.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."))?.id,
      ).toBe(entry.id);
      // Cross-pack lookup via compiled_spell_effect_links.json spellId and linked spell UUID (3-seg, 4-seg, legacy)
      expect(index.getCuratedSpellBuff(entry.spellId)?.id).toBe(entry.id);
      const link = index.getCompiledSpellEffectLink(entry.spellId);
      expect(link).toBeDefined();
      expect(index.getCuratedSpellBuff(link!.spellId)?.id).toBe(entry.id);
      expect(index.getCuratedSpellBuff(link!.uuid)?.id).toBe(entry.id);
      expect(
        index.getCuratedSpellBuff(link!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."))?.id,
      ).toBe(entry.id);
    }

    // Explicit regression checks for buff-backed entries (Haste, Barkskin, Mage Armor) + unknown lookup
    for (const spellName of ["Haste", "Barkskin", "Mage Armor"]) {
      const link = index.getCompiledSpellEffectLink(spellName)!;
      expect(index.getCuratedSpellBuff(link.uuid)?.name).toBe(spellName);
      expect(index.getCuratedSpellBuff(link.spellId)?.name).toBe(spellName);
    }
    expect(index.getCuratedSpellBuff("spell:definitely_not_a_real_spell")).toBeUndefined();
    expect(index.getCuratedSpellBuff("Compendium.pf1-next.spells.Item.DOESNOTEXIST")).toBeUndefined();

    setDefaultCompiledRuleIndex(index);
    expect(getAllCuratedSpellBuffs()).toHaveLength(126);
    expect(getCuratedSpellBuff("Haste")?.id).toBe(haste.id);
    resetDefaultCompiledRuleIndex();
    expect(getCuratedSpellBuff("Haste")).toBeUndefined();

    // Barrel exports from module/combat-next/index.ts
    expect(SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED).toBe(false);
    expect(computeMirrorImageCount(9, 4)).toBe(7);
    expect(computeSpellTurningLevels(4)).toBe(10);
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "blur" }, { kind: "displacement" }],
        attackMode: "melee",
      }).effectiveMissChance,
    ).toBe(50);
    expect(
      evaluateMirrorImageHit({
        currentImages: 4,
        attackHitsTargetAc: true,
        isMagicMissile: true,
      }).outcome,
    ).toBe("bypassed-hits-real");
    expect(
      evaluateSpellDefenseProtections({
        freedomOfMovement: true,
        mindBlank: true,
      }).freedomOfMovement.blocksGrapple,
    ).toBe(true);
    expect(
      evaluateSpellTurning({ remainingLevels: 7, incomingSpellLevel: 4 }).outcome,
    ).toBe("fully-turned");
    expect(
      evaluateSpellHazardZone({ kind: "grease", saveDc: 15, saveRollTotal: 10 }).appliesConditions,
    ).toEqual(["prone"]);
  });
});
