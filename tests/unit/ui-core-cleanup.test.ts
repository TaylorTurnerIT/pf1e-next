import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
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

interface CompiledTraitEntry {
  traitId: string;
  name: string;
  category?: string;
}

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const PIPELINE = createActorPreparationPipeline();

const CURATED_OVERRIDES = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "packs/next-overrides/curated_overrides.json"), "utf8"),
) as { original_book_verified: boolean; ruleOverrides: CuratedRuleOverride[] };

const COMPILED_TRAITS = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "packs/next-overrides/compiled_trait_rules.json"), "utf8"),
) as { traits: CompiledTraitEntry[]; racialTraits: CompiledTraitEntry[] };

const COMPILER_SOURCE = fs.readFileSync(
  path.join(REPO_ROOT, "tools/compile_pf1_next_packs.py"),
  "utf8",
);

const CAMPAIGN4_MISSING_TRAITS: readonly {
  name: string;
  id: string;
  uuid: string;
  category: "combat" | "magic";
}[] = [
  {
    name: "Radiant Healer",
    id: "trait:radiant_healer",
    uuid: "Compendium.pf1-next.feats.Item.trait_radiant_healer",
    category: "magic",
  },
  {
    name: "Aeromantic Affinity",
    id: "trait:aeromantic_affinity",
    uuid: "Compendium.pf1-next.feats.Item.trait_aeromantic_affinity",
    category: "magic",
  },
  {
    name: "Red Mantis Bleeding",
    id: "trait:red_mantis_bleeding",
    uuid: "Compendium.pf1-next.feats.Item.trait_red_mantis_bleeding",
    category: "combat",
  },
  {
    name: "Dirty Fighter",
    id: "trait:dirty_fighter",
    uuid: "Compendium.pf1-next.feats.Item.trait_dirty_fighter",
    category: "combat",
  },
  {
    name: "Enduring Mutagen",
    id: "trait:enduring_mutagen",
    uuid: "Compendium.pf1-next.feats.Item.trait_enduring_mutagen",
    category: "magic",
  },
  {
    name: "Kin Guardian",
    id: "trait:kin_guardian",
    uuid: "Compendium.pf1-next.feats.Item.trait_kin_guardian",
    category: "combat",
  },
  {
    name: "Resilient Caster",
    id: "trait:resilient_caster",
    uuid: "Compendium.pf1-next.feats.Item.trait_resilient_caster",
    category: "magic",
  },
  {
    name: "Blackjacket Weapon Flair",
    id: "trait:blackjacket_weapon_flair",
    uuid: "Compendium.pf1-next.feats.Item.trait_blackjacket_weapon_flair",
    category: "combat",
  },
  {
    name: "Dormant Defense",
    id: "trait:dormant_defense",
    uuid: "Compendium.pf1-next.feats.Item.trait_dormant_defense",
    category: "combat",
  },
  {
    name: "Hedge Magician",
    id: "trait:hedge_magician",
    uuid: "Compendium.pf1-next.feats.Item.trait_hedge_magician",
    category: "magic",
  },
  {
    name: "Low Blow",
    id: "trait:low_blow",
    uuid: "Compendium.pf1-next.feats.Item.trait_low_blow",
    category: "magic",
  },
  {
    name: "Martial Performer",
    id: "trait:martial_performer",
    uuid: "Compendium.pf1-next.feats.Item.trait_martial_performer",
    category: "combat",
  },
  {
    name: "Outer Dragon Blood",
    id: "trait:outer_dragon_blood",
    uuid: "Compendium.pf1-next.feats.Item.trait_outer_dragon_blood",
    category: "magic",
  },
  {
    name: "Roving Range",
    id: "trait:roving_range",
    uuid: "Compendium.pf1-next.feats.Item.trait_roving_range",
    category: "combat",
  },
  {
    name: "Scorned by Magic",
    id: "trait:scorned_by_magic",
    uuid: "Compendium.pf1-next.feats.Item.trait_scorned_by_magic",
    category: "magic",
  },
  {
    name: "Shrouded Casting",
    id: "trait:shrouded_casting",
    uuid: "Compendium.pf1-next.feats.Item.trait_shrouded_casting",
    category: "magic",
  },
  {
    name: "Splash Attack",
    id: "trait:splash_attack",
    uuid: "Compendium.pf1-next.feats.Item.trait_splash_attack",
    category: "combat",
  },
  {
    name: "Strong Arm, Supple Wrist",
    id: "trait:strong_arm_supple_wrist",
    uuid: "Compendium.pf1-next.feats.Item.trait_strong_arm_supple_wrist",
    category: "combat",
  },
  {
    name: "Sun-Blessed",
    id: "trait:sun_blessed",
    uuid: "Compendium.pf1-next.feats.Item.trait_sun_blessed",
    category: "magic",
  },
  {
    name: "Sworn Enemy",
    id: "trait:sworn_enemy",
    uuid: "Compendium.pf1-next.feats.Item.trait_sworn_enemy",
    category: "combat",
  },
  {
    name: "Undergrowth Specialist",
    id: "trait:undergrowth_specialist",
    uuid: "Compendium.pf1-next.feats.Item.trait_undergrowth_specialist",
    category: "combat",
  },
] as const;

function emptyRollContext(): RollContext {
  return {
    options: new Set(),
    values: new Map(),
  };
}

describe("Wave UI-1C: Campaign-4 character traits cleanup", () => {
  it("contains all 21 Campaign-4 missing traits with valid rules, zero legacy UUIDs, and verified provenance", () => {
    expect(CAMPAIGN4_MISSING_TRAITS).toHaveLength(21);

    for (const expected of CAMPAIGN4_MISSING_TRAITS) {
      const matches = CURATED_OVERRIDES.ruleOverrides.filter(
        (ov) => ov.id === expected.id || ov.name.toLowerCase() === expected.name.toLowerCase(),
      );
      expect(matches, `Expected exactly 1 entry for ${expected.name}`).toHaveLength(1);
      const entry = matches[0]!;

      expect(entry.id).toBe(expected.id);
      expect(entry.name).toBe(expected.name);
      expect(entry.kind).toBe("feat");
      expect(entry.pack).toBe("pf1-content/pf-traits");
      expect(entry.category).toBe(expected.category);
      expect(entry.uuid).toBe(expected.uuid);
      expect(entry.original_book_verified).toBe(false);
      expect(JSON.stringify(entry)).not.toContain("Compendium.pf1.");
      expect(entry.rules.length).toBeGreaterThan(0);

      for (const rule of entry.rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `Invalid rule in ${entry.name}: ${res.errors.join("; ")}`).toBe(true);
        expect(res.errors).toEqual([]);
      }
    }
  });

  it("has zero duplicate ids or names across curated_overrides and compiled_trait_rules", () => {
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    for (const ov of CURATED_OVERRIDES.ruleOverrides) {
      const idKey = ov.id.toLowerCase();
      expect(seenIds.has(idKey), `Duplicate override id: ${ov.id}`).toBe(false);
      seenIds.add(idKey);

      if (ov.pack === "pf1-content/pf-traits") {
        const nameKey = ov.name.toLowerCase();
        expect(seenNames.has(nameKey), `Duplicate curated trait name: ${ov.name}`).toBe(false);
        seenNames.add(nameKey);
      }
    }

    const traitIdCounts = new Map<string, number>();
    const traitNameCounts = new Map<string, number>();
    for (const t of COMPILED_TRAITS.traits) {
      const idKey = t.traitId.toLowerCase();
      const nameKey = t.name.toLowerCase();
      expect(traitIdCounts.has(idKey), `Duplicate compiled traitId: ${t.traitId}`).toBe(false);
      traitIdCounts.set(idKey, (traitIdCounts.get(idKey) ?? 0) + 1);
      traitNameCounts.set(nameKey, (traitNameCounts.get(nameKey) ?? 0) + 1);
    }

    const racialTraitIds = new Set(COMPILED_TRAITS.racialTraits.map((t) => t.traitId.toLowerCase()));

    for (const expected of CAMPAIGN4_MISSING_TRAITS) {
      expect(traitIdCounts.get(expected.id.toLowerCase()) ?? 0, `Multiple compiled traitId entries: ${expected.id}`).toBeLessThanOrEqual(1);
      expect(traitNameCounts.get(expected.name.toLowerCase()) ?? 0, `Multiple compiled trait name entries: ${expected.name}`).toBeLessThanOrEqual(1);
      expect(racialTraitIds.has(expected.id.toLowerCase()), `Collides with racialTraits: ${expected.id}`).toBe(false);
    }
  });

  it("applies Dirty Fighter +1 trait damage only when toggled on", () => {
    const dirtyFighter = CURATED_OVERRIDES.ruleOverrides.find((ov) => ov.id === "trait:dirty_fighter");
    expect(dirtyFighter).toBeDefined();

    const run = (flankingActive: boolean) =>
      PIPELINE.prepare({
        actorId: `dirty-fighter-${flankingActive ? "on" : "off"}`,
        rulesetVariant: "paizo_1pp",
        rules: [],
        baseRollContext: emptyRollContext(),
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level: 3,
        classes: { fighter: 3 },
        items: [
          {
            id: dirtyFighter!.id,
            name: dirtyFighter!.name,
            type: "feat",
            enabled: true,
            rules: dirtyFighter!.rules,
          },
        ],
        rollOptionToggles: { "self:trait:dirty-fighter": flankingActive },
      });

    const offPrepared = run(false);
    const onPrepared = run(true);
    expect(offPrepared.stage1.activeOptions.has("self:trait:dirty-fighter")).toBe(false);
    expect(onPrepared.stage1.activeOptions.has("self:trait:dirty-fighter")).toBe(true);
    expect(offPrepared.stage3.totals.get("damage") ?? 0).toBe(0);
    expect(onPrepared.stage3.totals.get("damage")).toBe(1);
  });
});

describe("Wave UI-1C: Extract-gated item predicate live check", () => {
  it("compiler replaces dead self:feature:extracts with live Alchemist/Investigator predicate", () => {
    expect(COMPILER_SOURCE).not.toContain('self:feature:extracts');
    expect(COMPILER_SOURCE).toContain('{"or": ["self:class:alchemist", "self:class:investigator"]}');
  });

  it("enables extract-gated items for Alchemist and Investigator and blocks Fighter", () => {
    const extractItems: readonly { id: string; name: string; option: string; actionCost: "passive" | "standard" }[] = [
      { id: "item:boro_bead_1st_level", name: "Boro Bead 1st Level", option: "self:item-active:boro-bead-1st-level", actionCost: "standard" },
      { id: "item:boro_bead_4th_level", name: "Boro Bead 4th Level", option: "self:item-active:boro-bead-4th-level", actionCost: "standard" },
      { id: "item:boro_bead_5th_level", name: "Boro Bead 5th Level", option: "self:item-active:boro-bead-5th-level", actionCost: "standard" },
      { id: "item:boro_bead_6th_level", name: "Boro Bead 6th Level", option: "self:item-active:boro-bead-6th-level", actionCost: "standard" },
      { id: "item:formula_alembic", name: "Formula Alembic", option: "self:item-active:formula-alembic", actionCost: "standard" },
      { id: "item:preserving_flask_2nd_level", name: "Preserving Flask 2nd-level", option: "self:item-active:preserving-flask-2nd-level", actionCost: "passive" },
      { id: "item:preserving_flask_4th_level", name: "Preserving Flask 4th-level", option: "self:item-active:preserving-flask-4th-level", actionCost: "passive" },
      { id: "item:preserving_flask_5th_level", name: "Preserving Flask 5th-level", option: "self:item-active:preserving-flask-5th-level", actionCost: "passive" },
      { id: "item:preserving_flask_6th_level", name: "Preserving Flask 6th-level", option: "self:item-active:preserving-flask-6th-level", actionCost: "passive" },
    ];

    for (const item of extractItems) {
      const rule: PF1RuleElementSource = {
        key: "RollOption",
        domain: "all",
        option: item.option,
        toggleable: true,
        defaultValue: false,
        placement: "sheet-actions",
        actionCost: item.actionCost,
        label: item.name,
        sourceTag: item.id,
        predicate: [{ or: ["self:class:alchemist", "self:class:investigator"] }],
      };
      const val = validateRuleElement(rule);
      expect(val.valid, `${item.id}: ${val.errors.join("; ")}`).toBe(true);

      const run = (classes: Record<string, number>, level: number) =>
        PIPELINE.prepare({
          actorId: `${item.id}-${Object.keys(classes).join("_")}`,
          rulesetVariant: "paizo_1pp",
          rules: [],
          baseRollContext: emptyRollContext(),
          baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
          level,
          classes,
          items: [{ id: item.id, name: item.name, type: "equipment", enabled: true, rules: [rule] }],
          rollOptionToggles: { [item.option]: true },
        });

      expect(run({ alchemist: 1 }, 1).stage1.activeOptions.has(item.option), `${item.name} for Alchemist`).toBe(true);
      expect(run({ investigator: 1 }, 1).stage1.activeOptions.has(item.option), `${item.name} for Investigator`).toBe(true);
      expect(run({ fighter: 5 }, 5).stage1.activeOptions.has(item.option), `${item.name} blocked for Fighter`).toBe(false);
    }
  });
});
