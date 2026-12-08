import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as yaml from "js-yaml";
import { describe, expect, it } from "vitest";

import {
  LegacyChangeAdapter,
  adaptLegacyItem,
  normalizeLegacyBonusType,
  normalizeLegacyTarget,
  type LegacyActorTraitsInput,
  type LegacyItemDocumentInput,
} from "../../module/compat/index";
import type {
  FlatModifierRule,
  ResistanceDRRule,
  RollOptionRule,
} from "../../module/engine/types";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

function loadPackYaml<T = Record<string, unknown>>(relativePath: string): T {
  const fullPath = path.join(REPO_ROOT, relativePath);
  const raw = fs.readFileSync(fullPath, "utf8");
  return yaml.load(raw) as T;
}

describe("LegacyChangeAdapter", () => {
  const adapter = new LegacyChangeAdapter();

  it("maps legacy pf1 bonus type aliases and negative typed penalties cleanly", () => {
    expect(normalizeLegacyBonusType("enh").bonusType).toBe("enhancement");
    expect(normalizeLegacyBonusType("enh", { rawTarget: "nac" }).bonusType).toBe(
      "naturalArmorEnhancement",
    );
    expect(normalizeLegacyBonusType("enh", { rawTarget: "aac" }).bonusType).toBe(
      "armorEnhancement",
    );
    expect(normalizeLegacyBonusType("enh", { rawTarget: "sac" }).bonusType).toBe(
      "shieldEnhancement",
    );
    expect(normalizeLegacyBonusType("nat").bonusType).toBe("naturalArmor");
    expect(normalizeLegacyBonusType("nac").bonusType).toBe("naturalArmor");
    expect(normalizeLegacyBonusType("def").bonusType).toBe("deflection");
    expect(normalizeLegacyBonusType("res").bonusType).toBe("resistance");
    expect(normalizeLegacyBonusType("resist").bonusType).toBe("resistance");
    expect(normalizeLegacyBonusType("untyped").bonusType).toBe("untyped");
    expect(normalizeLegacyBonusType("untypedPerm").bonusType).toBe("untyped");

    const haste = normalizeLegacyBonusType("haste");
    expect(haste.bonusType).toBe("dodge");
    expect(haste.diagnosticCode).toBe("non-raw-haste-bonus-type");
    expect(haste.diagnosticSeverity).toBe("warning");

    const negMorale = normalizeLegacyBonusType("morale", { formula: "-2" });
    expect(negMorale.bonusType).toBe("penalty");
    expect(negMorale.isNegativePenalty).toBe(true);
    expect(negMorale.diagnosticCode).toBe("negative-modifier-promoted-to-penalty");

    const negSize = normalizeLegacyBonusType("size", { formula: "-(4)" });
    expect(negSize.bonusType).toBe("penalty");
    expect(negSize.diagnosticCode).toBe("negative-modifier-promoted-to-penalty");

    const penTarget = normalizeLegacyTarget("strPen");
    expect(penTarget.selector).toBe("str");
    expect(penTarget.isPenaltyTarget).toBe(true);
    expect(
      normalizeLegacyBonusType("untyped", {
        rawTarget: "strPen",
        formula: "2",
        isPenaltyTarget: true,
      }).bonusType,
    ).toBe("penalty");
  });

  it("lifts real packs/buffs/spells/haste YAML with dodge normalization, RollOption, and non-RAW warning", () => {
    const hasteDoc = loadPackYaml<LegacyItemDocumentInput>(
      "packs/buffs/spells/haste.NWImcWGTjCtw1Zf0.yaml",
    );
    const snapshotBefore = structuredClone(hasteDoc);

    const result = adapter.adaptItem(hasteDoc);

    // Zero mutation of original legacy document
    expect(hasteDoc).toEqual(snapshotBefore);
    expect(result.originalBookVerified).toBe(false);
    expect(result.original_book_verified).toBe(false);

    const flatRules = result.rules.filter(
      (r): r is FlatModifierRule => r.key === "FlatModifier",
    );
    const rollOptionRules = result.rules.filter(
      (r): r is RollOptionRule => r.key === "RollOption",
    );

    // 8 changes: 5 movement speeds (enh) + AC, attack, ref (haste -> dodge)
    expect(flatRules).toHaveLength(8);
    expect(rollOptionRules).toHaveLength(1);
    expect(rollOptionRules[0]?.option).toBe("self:mode:haste");
    expect(rollOptionRules[0]?.placement).toBe("combat-dock");

    const acRule = flatRules.find((r) => r.selector === "ac");
    const atkRule = flatRules.find((r) => r.selector === "attack");
    const refRule = flatRules.find((r) => r.selector === "ref");
    const landRule = flatRules.find((r) => r.selector === "speed:land");

    expect(acRule?.bonusType).toBe("dodge");
    expect(acRule?.value).toBe(1);
    expect(atkRule?.bonusType).toBe("dodge");
    expect(refRule?.bonusType).toBe("dodge");
    expect(landRule?.bonusType).toBe("enhancement");
    expect(landRule?.value).toBe("min(@movement.land.base, 30)");

    const hasteWarnings = result.diagnostics.filter(
      (d) => d.code === "non-raw-haste-bonus-type",
    );
    expect(hasteWarnings).toHaveLength(3);
    expect(result.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("lifts real packs/buffs/spells/barkskin YAML to naturalArmorEnhancement on ac", () => {
    const barkskinDoc = loadPackYaml<LegacyItemDocumentInput>(
      "packs/buffs/spells/barkskin.kG8EriOOSJmDmYZd.yaml",
    );
    const snapshotBefore = structuredClone(barkskinDoc);

    const result = adaptLegacyItem(barkskinDoc);
    expect(barkskinDoc).toEqual(snapshotBefore);

    expect(result.rules).toHaveLength(1);
    const rule = result.rules[0] as FlatModifierRule;
    expect(rule.key).toBe("FlatModifier");
    expect(rule.selector).toBe("ac");
    expect(rule.bonusType).toBe("naturalArmorEnhancement");
    expect(rule.value).toBe("clamp(2 + floor((@item.level - 3) / 3), 2, 5)");
    expect(result.warnings).toHaveLength(0);
  });

  it("lifts real packs/feats YAML (Dodge, Iron Will, Power Attack, Wave Strike scriptCall)", () => {
    const dodgeDoc = loadPackYaml<LegacyItemDocumentInput>(
      "packs/feats/dodge.JreaiTHdyWFNj3Tb.yaml",
    );
    const ironWillDoc = loadPackYaml<LegacyItemDocumentInput>(
      "packs/feats/iron-will.iAbIGhm7T2OK9Brt.yaml",
    );
    const powerAttackDoc = loadPackYaml<LegacyItemDocumentInput>(
      "packs/feats/power-attack.FUW5mIXHNBBIQ1Sq.yaml",
    );
    const waveStrikeDoc = loadPackYaml<LegacyItemDocumentInput>(
      "packs/feats/wave-strike.TEK26tHXdje9NV4Y.yaml",
    );

    const dodgeRes = adapter.adaptItem(dodgeDoc);
    expect(dodgeRes.rules).toHaveLength(1);
    expect(dodgeRes.rules[0]).toMatchObject({
      key: "FlatModifier",
      selector: "ac",
      value: 1,
      bonusType: "dodge",
    });

    const ironWillRes = adapter.adaptItem(ironWillDoc);
    expect(ironWillRes.rules).toHaveLength(1);
    expect(ironWillRes.rules[0]).toMatchObject({
      key: "FlatModifier",
      selector: "will",
      value: 2,
      bonusType: "untyped",
    });

    const paRes = adapter.adaptItem(powerAttackDoc);
    expect(paRes.rules).toHaveLength(1);
    expect(paRes.rules[0]).toMatchObject({
      key: "RollOption",
      domain: "attack",
      option: "self:mode:power-attack",
      toggleable: true,
      placement: "combat-dock",
      mutuallyExclusiveWith: ["self:mode:piranha-strike"],
    });

    const wsRes = adapter.adaptItem(waveStrikeDoc);
    expect(wsRes.rules).toHaveLength(0);
    expect(wsRes.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "unmapped-script-call",
          severity: "warning",
          sourceKind: "scriptCall",
          itemName: "Wave Strike",
        }),
      ]),
    );
  });

  it("handles real packs/class-abilities/smite-evil YAML cleanly without mutation", () => {
    const smiteDoc = loadPackYaml<LegacyItemDocumentInput>(
      "packs/class-abilities/smite-evil.2TsDfK0SKC8IGVx4.yaml",
    );
    const snapshot = structuredClone(smiteDoc);
    const res = adapter.adaptItem(smiteDoc);
    expect(smiteDoc).toEqual(snapshot);
    // Stock pf1-core Smite Evil is prose-only (0 changes) — adapter emits 0 fabricated rules
    expect(res.rules).toHaveLength(0);
    expect(res.originalBookVerified).toBe(false);
  });

  it("lifts real Aura of Protection eres and Human Skeleton actor traits (DR/DI/CI) into ResistanceDR", () => {
    const auraDoc = loadPackYaml<LegacyItemDocumentInput>(
      "packs/buffs/class-abilities/cleric/aura-of-protection.7ReQuzKvSVUtwuC9.yaml",
    );
    const auraRes = adapter.adaptItem(auraDoc);
    const erRules = auraRes.rules.filter(
      (r): r is ResistanceDRRule => r.key === "ResistanceDR" && r.kind === "energy-resistance",
    );
    expect(erRules).toHaveLength(5);
    const energySet = new Set(erRules.flatMap((r) => r.energyTypes ?? []));
    expect(energySet).toEqual(new Set(["acid", "cold", "electricity", "fire", "sonic"]));

    const skeletonDoc = loadPackYaml<{
      name: string;
      system: { traits: LegacyActorTraitsInput };
      items: LegacyItemDocumentInput[];
    }>("packs/basic-monsters/human-skeleton.qFh0gRGK3cjczkiR.yaml");

    const traitsRes = adapter.adaptActorTraits(
      "human-skeleton",
      skeletonDoc.name,
      skeletonDoc.system.traits,
    );
    const drRule = traitsRes.rules.find(
      (r): r is ResistanceDRRule => r.key === "ResistanceDR" && r.kind === "dr",
    );
    const diRule = traitsRes.rules.find(
      (r): r is ResistanceDRRule =>
        r.key === "ResistanceDR" && r.kind === "immunity" && (r.energyTypes?.length ?? 0) > 0,
    );
    const ciRule = traitsRes.rules.find(
      (r): r is ResistanceDRRule =>
        r.key === "ResistanceDR" &&
        r.kind === "immunity" &&
        (r.conditionOrTraitImmunities?.length ?? 0) > 0,
    );

    expect(drRule).toMatchObject({
      kind: "dr",
      value: 5,
      bypass: { logic: "or", traits: ["bludgeoning"] },
      stackingMode: "highest-only",
    });
    expect(diRule?.energyTypes).toEqual(expect.arrayContaining(["cold", "nonlethal"]));
    expect(ciRule?.conditionOrTraitImmunities).toEqual(
      expect.arrayContaining(["mindAffecting", "poison", "sleep"]),
    );
  });

  it("preserves DR AND vs OR bypass logic and flags RE-008 ambiguous multi-trait DR", () => {
    const res = adapter.adaptResistances("pit-fiend", "Pit Fiend", {
      dr: [
        { formula: "15", types: ["good", "silver"], operator: false },
        { formula: "10", types: ["cold iron", "magic"], operator: true },
        { formula: "5", types: ["good", "coldIron"] },
      ],
      dv: ["cold"],
    });

    const drRules = res.rules.filter(
      (r): r is ResistanceDRRule => r.key === "ResistanceDR" && r.kind === "dr",
    );
    expect(drRules).toHaveLength(3);
    expect(drRules[0]?.bypass).toEqual({
      logic: "and",
      traits: ["good", "alchemicalSilver"],
    });
    expect(drRules[1]?.bypass).toEqual({
      logic: "or",
      traits: ["coldIron", "magic"],
    });
    expect(drRules[2]?.bypass).toEqual({
      logic: "or",
      traits: ["good", "coldIron"],
    });

    const dvRule = res.rules.find(
      (r): r is ResistanceDRRule => r.key === "ResistanceDR" && r.kind === "vulnerability",
    );
    expect(dvRule?.energyTypes).toEqual(["cold"]);

    expect(res.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "ambiguous-dr-bypass-logic",
          severity: "warning",
        }),
      ]),
    );
  });

  it("lifts legacy boolean changeFlags map and structured vs freeform contextNotes from real Battle Mage", () => {
    const flagRes = adapter.adaptChangeFlags("armor-training", "Armor Training", {
      loseDexToAC: true,
      noMediumEncumbrance: true,
      heavyArmorFullSpeed: true,
      "noAblScore.con": true,
      disabledFlag: false,
    });
    const options = flagRes.rules.map((r) => (r as RollOptionRule).option);
    expect(options).toEqual([
      "self:condition:denied-dex",
      "self:encumbrance:ignore-medium",
      "self:armor:heavy-full-speed",
      "self:no-ability-score:con",
    ]);

    const battleMage = loadPackYaml<{ items: LegacyItemDocumentInput[] }>(
      "packs/basic-monsters/battle-mage.oD0nCSr4SCXk09r1.yaml",
    );
    const elfRace = battleMage.items.find((i) => i.name === "Elf");
    expect(elfRace).toBeDefined();

    const elfRes = adapter.adaptItem(elfRace!);
    const liftedNoteRule = elfRes.rules.find(
      (r): r is FlatModifierRule => r.key === "FlatModifier" && r.selector === "all-saves",
    );
    expect(liftedNoteRule).toMatchObject({
      selector: "all-saves",
      value: 2,
      bonusType: "racial",
      predicate: ["spell:school:enchantment"],
      deferred: true,
    });

    // Freeform lines ("Immune to Magic Sleep", "+2 to Identify Magic Items", etc.) stay flagged
    const unmappedNotes = elfRes.diagnostics.filter(
      (d) => d.code === "unmapped-context-note",
    );
    expect(unmappedNotes.length).toBeGreaterThanOrEqual(2);
  });

  it("handles legacy operator='set', priority preservation, and ability-derived untyped FAQ metadata", () => {
    const res = adapter.adaptItemChanges("scaled-fist-ac", "Scaled Fist AC Bonus", [
      {
        id: "sf-cha-ac",
        formula: "@abilities.cha.mod",
        target: "ac",
        type: "untyped",
        priority: 10,
      },
      {
        id: "speed-set",
        formula: "40",
        target: "landSpeed",
        type: "base",
        operator: "set",
        priority: 1,
      },
    ]);

    expect(res.rules).toHaveLength(2);
    const chaRule = res.rules[0] as FlatModifierRule;
    expect(chaRule.abilitySource).toBe("cha");
    expect(chaRule.abilityDerivation).toBe("untypedAbilityMod");
    expect(chaRule.priority).toBe(10);

    const speedRule = res.rules[1] as FlatModifierRule;
    expect(speedRule.selector).toBe("speed:land");
    expect(speedRule.value).toBe(40);
    expect(speedRule.priority).toBe(1);

    expect(res.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "legacy-set-operator",
          severity: "warning",
        }),
      ]),
    );
  });
});
