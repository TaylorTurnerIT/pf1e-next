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
  evaluateNumericValue,
  evaluateRollContext,
  validateRuleElement,
} from "../../module/rules/index";
import {
  COMPILED_PACK_FILENAMES,
  loadCompiledRuleIndex,
  setDefaultCompiledRuleIndex,
  type CompiledArchetypeEntry,
  type CompiledArchetypeRulesPack,
  type CompiledItemRulesPack,
  type CompiledOverridesManifest,
  type CompiledRuleIndex,
} from "../../module/rules/compiled-index";
import {
  applyArchetypesToLiveActor,
  validateActorArchetypeSelection,
  type LiveActorItemLike,
  type LiveActorLike,
} from "../../module/ux-next/apps/actor-archetype-service";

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
  readonly archetypes: readonly (CompiledArchetypeEntry & { readonly original_book_verified: false })[];
  readonly ruleOverrides: readonly CuratedRuleOverride[];
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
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

function collectDanglingPf1Refs(node: unknown, currentPath: string, out: string[]): void {
  if (typeof node === "string") {
    if (node.includes("Compendium.pf1.")) {
      out.push(`${currentPath}: ${node}`);
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => collectDanglingPf1Refs(item, `${currentPath}[${i}]`, out));
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      collectDanglingPf1Refs(v, `${currentPath}.${k}`, out);
    }
  }
}

function makeActorForClass(classTag: string, className: string, level = 8): LiveActorLike {
  const items: LiveActorItemLike[] = [
    {
      id: `cls-${classTag}`,
      name: className,
      type: "class",
      system: { tag: classTag, level },
      flags: {},
    },
  ];
  return {
    id: `actor-${classTag}`,
    name: `${className} Test`,
    isOwner: true,
    items,
    flags: {},
  };
}

describe("Curated Overrides & Iconic Archetype Coverage Expansion", () => {
  let manifest: CompiledOverridesManifest;
  let curated: CuratedOverridesBundle;
  let archetypesPack: CompiledArchetypeRulesPack;
  let itemsPack: CompiledItemRulesPack;
  let index: CompiledRuleIndex;

  beforeAll(async () => {
    manifest = readJson<CompiledOverridesManifest>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.manifest),
    );
    curated = readJson<CuratedOverridesBundle>(
      path.join(OVERRIDES_DIR, "curated_overrides.json"),
    );
    archetypesPack = readJson<CompiledArchetypeRulesPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.archetypeRules),
    );
    itemsPack = readJson<CompiledItemRulesPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.itemRules),
    );
    index = await loadCompiledRuleIndex((filename) =>
      readJson(path.join(OVERRIDES_DIR, filename)),
    );
    setDefaultCompiledRuleIndex(index);
  });

  it("expands compiled archetypes >= 61 and applies >= 30 curated overrides with zero duplicates", () => {
    expect(curated.archetypes.length).toBeGreaterThanOrEqual(20);
    expect(curated.ruleOverrides.length).toBeGreaterThanOrEqual(10);

    expect(manifest.counts.archetypes).toBeGreaterThanOrEqual(61);
    expect(manifest.counts.curatedOverridesApplied).toBeGreaterThanOrEqual(30);
    expect(manifest.counts.curatedOverridesApplied).toBe(
      curated.archetypes.length + curated.ruleOverrides.length,
    );
    expect(manifest.counts.invalidRuleElements).toBe(0);
    expect(manifest.counts.danglingLegacyPf1Uuids).toBe(0);

    expect(archetypesPack.totalCount).toBe(manifest.counts.archetypes);
    expect(archetypesPack.archetypes.length).toBe(archetypesPack.totalCount);
    expect(index.getStats().archetypeCount).toBe(archetypesPack.totalCount);

    const seenIds = new Set<string>();
    for (const arch of archetypesPack.archetypes) {
      expect(seenIds.has(arch.archetypeId)).toBe(false);
      seenIds.add(arch.archetypeId);
    }

    // Verify all curated archetypes are resolvable through CompiledRuleIndex
    for (const arch of curated.archetypes) {
      const resolved = index.getCompiledArchetype(arch.archetypeId);
      expect(resolved).toBeDefined();
      expect(resolved?.name).toBe(arch.name);
      expect(resolved?.baseClassTag).toBe(arch.baseClassTag);
    }
  });

  it("maintains strict original_book_verified: false provenance everywhere and zero dangling pf1 UUIDs", () => {
    expect(manifest.original_book_verified).toBe(false);
    expect(curated.original_book_verified).toBe(false);
    expect(archetypesPack.original_book_verified).toBe(false);
    expect(itemsPack.original_book_verified).toBe(false);
    expect(index.getStats().original_book_verified).toBe(false);

    for (const arch of curated.archetypes) {
      expect(arch.original_book_verified).toBe(false);
    }
    for (const ov of curated.ruleOverrides) {
      expect(ov.original_book_verified).toBe(false);
    }

    const dangling: string[] = [];
    collectDanglingPf1Refs({ curated, archetypesPack, itemsPack, manifest }, "root", dangling);
    expect(dangling).toEqual([]);
  });

  it("passes validateRuleElement() for 100% of curated Rule Elements, itemsPack rules, and compiled archetypes", () => {
    const curatedRules: PF1RuleElementSource[] = [];
    collectRuleElements(curated, curatedRules);
    expect(curatedRules.length).toBeGreaterThanOrEqual(
      curated.archetypes.length + curated.ruleOverrides.length,
    );

    const failures: string[] = [];
    for (let i = 0; i < curatedRules.length; i += 1) {
      const rule = curatedRules[i]!;
      const res = validateRuleElement(rule);
      if (!res.valid) {
        failures.push(`curated[${i}] (${rule.key} / ${rule.sourceTag ?? rule.label ?? "?"}): ${res.errors.join("; ")}`);
      }
    }

    for (const item of itemsPack.items) {
      for (let i = 0; i < item.rules.length; i += 1) {
        const rule = item.rules[i]!;
        const res = validateRuleElement(rule);
        if (!res.valid) {
          failures.push(`itemsPack:${item.id}[${i}] (${rule.key}): ${res.errors.join("; ")}`);
          if (failures.length >= 25) break;
        }
      }
      if (failures.length >= 25) break;
    }

    for (const arch of archetypesPack.archetypes) {
      const res = validateRuleElement(arch.rule);
      if (!res.valid) {
        failures.push(`${arch.archetypeId}: ${res.errors.join("; ")}`);
      }
    }

    expect(failures).toEqual([]);
  });

  it("merges high-impact curated feat Rule Element overrides into the live CompiledRuleIndex", () => {
    // Combat Reflexes must NOT impose the legacy bogus -5 attack penalty
    const combatReflexes = index.getCompiledItemRules("feat:combat_reflexes");
    expect(combatReflexes.some((r) => r.key === "RollOption" && r.option === "self:feature:combat-reflexes")).toBe(true);
    expect(combatReflexes.some((r) => r.key === "FlatModifier" && r.value === -5)).toBe(false);

    // Precise Shot must NOT grant bogus +2 AC/attack or -4 attack penalty
    const preciseShot = index.getCompiledItemRules("feat:precise_shot");
    expect(preciseShot.some((r) => r.key === "RollOption" && r.option === "self:feature:precise-shot")).toBe(true);
    expect(preciseShot.some((r) => r.key === "FlatModifier")).toBe(false);

    // Furious Focus offsets Power Attack / Risky Strike penalty on first two-handed melee attack
    const furiousFocus = index.getCompiledItemRules("feat:furious_focus");
    expect(
      furiousFocus.some(
        (r) =>
          r.key === "FlatModifier"
          && r.selector === "melee-attack"
          && Array.isArray(r.predicate)
          && r.predicate.includes("attack:first-attack"),
      ),
    ).toBe(true);

    // Arcane Strike adds capped scaling damage using @details.level.value + magic DR bypass
    const arcaneStrike = index.getCompiledItemRules("feat:arcane_strike");
    const arcaneDmgRule = arcaneStrike.find((r) => r.key === "FlatModifier" && r.selector === "damage");
    expect(arcaneDmgRule).toBeDefined();
    if (arcaneDmgRule && arcaneDmgRule.key === "FlatModifier") {
      expect(arcaneDmgRule.value).toBe("min(5, 1 + floor(@details.level.value / 5))");
      expect(arcaneDmgRule.minFloor).toBe(1);
      expect(arcaneDmgRule.maxCap).toBe(5);
    }
    expect(
      arcaneStrike.some((r) => r.key === "FlatModifier" && r.selector === "attack-trait-magic" && r.value === 1),
    ).toBe(true);

    // Shield Focus & Armor Focus stack as untyped AC with default-on toggleable RollOptions
    const shieldFocus = index.getCompiledItemRules("feat:shield_focus");
    expect(shieldFocus.some((r) => r.key === "RollOption" && r.option === "self:mode:shield-focus" && r.defaultValue === true)).toBe(true);
    expect(
      shieldFocus.some(
        (r) => r.key === "FlatModifier" && r.selector === "ac" && r.bonusType === "untyped" && r.predicate?.includes("self:mode:shield-focus"),
      ),
    ).toBe(true);
    const armorFocus = index.getCompiledItemRules("feat:armor_focus");
    expect(armorFocus.some((r) => r.key === "RollOption" && r.option === "self:mode:armor-focus" && r.defaultValue === true)).toBe(true);
    expect(
      armorFocus.some(
        (r) => r.key === "FlatModifier" && r.selector === "ac" && r.bonusType === "untyped" && r.predicate?.includes("self:mode:armor-focus"),
      ),
    ).toBe(true);

    // Lunge is toggleable with -2 AC penalty and +5 reach
    const lunge = index.getCompiledItemRules("feat:lunge");
    expect(lunge.some((r) => r.key === "RollOption" && r.option === "self:mode:lunge")).toBe(true);
    expect(lunge.some((r) => r.key === "FlatModifier" && r.selector === "ac" && r.value === -2)).toBe(true);
    expect(lunge.some((r) => r.key === "FlatModifier" && r.selector === "reach" && r.value === 5)).toBe(true);

    // Core baseline feats remain cleanly present and valid
    for (const id of [
      "feat:toughness",
      "feat:improved_initiative",
      "feat:iron_will",
      "feat:great_fortitude",
      "feat:lightning_reflexes",
      "feat:power_attack",
      "feat:deadly_aim",
      "feat:piranha_strike",
      "feat:weapon_finesse",
    ]) {
      expect(index.getCompiledItemRules(id).length).toBeGreaterThan(0);
    }
  });

  it("enforces archetype stacking conflicts and clean stacks on newly added iconic archetypes", () => {
    // Ranger: Trapper + Skirmisher conflict on spells; Trapper + Divine Tracker stack cleanly
    const ranger = makeActorForClass("ranger", "Ranger", 6);
    const rangerConflict = validateActorArchetypeSelection(
      ranger,
      ["archetype:ranger:trapper", "archetype:ranger:skirmisher"],
      { index },
    );
    expect(rangerConflict.valid).toBe(false);
    expect(rangerConflict.conflicts.some((c) => c.featureTag.includes("spells"))).toBe(true);

    const rangerStack = validateActorArchetypeSelection(
      ranger,
      ["archetype:ranger:trapper", "archetype:ranger:divine-tracker"],
      { index },
    );
    expect(rangerStack.valid).toBe(true);
    expect(rangerStack.conflicts).toEqual([]);

    // Rogue: Knife Master + Eldritch Scoundrel conflict; Knife Master + Scout stack cleanly
    const rogue = makeActorForClass("rogue", "Rogue", 8);
    const rogueConflict = validateActorArchetypeSelection(
      rogue,
      ["archetype:rogue:knife-master", "archetype:rogue:eldritch-scoundrel"],
      { index },
    );
    expect(rogueConflict.valid).toBe(false);
    expect(rogueConflict.conflicts.some((c) => c.featureTag.includes("trapfinding"))).toBe(true);

    const rogueStack = validateActorArchetypeSelection(
      rogue,
      ["archetype:rogue:knife-master", "archetype:rogue:scout"],
      { index },
    );
    expect(rogueStack.valid).toBe(true);
    expect(rogueStack.conflicts).toEqual([]);

    // Fighter: Weapon Master + Two-Handed Fighter conflict
    const fighter = makeActorForClass("fighter", "Fighter", 8);
    const fighterConflict = validateActorArchetypeSelection(
      fighter,
      ["archetype:fighter:weapon-master", "archetype:fighter:two-handed-fighter"],
      { index },
    );
    expect(fighterConflict.valid).toBe(false);
    expect(fighterConflict.conflicts.length).toBeGreaterThan(0);

    // Cavalier: Gendarme + Beast Rider stack cleanly
    const cavalier = makeActorForClass("cavalier", "Cavalier", 6);
    const cavalierStack = validateActorArchetypeSelection(
      cavalier,
      ["archetype:cavalier:gendarme", "archetype:cavalier:beast-rider"],
      { index },
    );
    expect(cavalierStack.valid).toBe(true);
    expect(cavalierStack.conflicts).toEqual([]);

    // Druid: Goliath Druid delays wild_shape to L6 and conflicts with Cave Druid
    const druid = makeActorForClass("druid", "Druid", 6);
    const goliath = index.getCompiledArchetype("archetype:druid:goliath-druid");
    expect(
      goliath?.rule.alters.some(
        (a) => a.featureTag === "class_feature:druid:wild_shape" && a.delayToLevel === 6,
      ),
    ).toBe(true);
    const druidConflict = validateActorArchetypeSelection(
      druid,
      ["archetype:druid:goliath-druid", "archetype:druid:cave-druid"],
      { index },
    );
    expect(druidConflict.valid).toBe(false);
    expect(druidConflict.conflicts.some((c) => c.featureTag.includes("wild_shape"))).toBe(true);

    // Bloodrager: Primalist + Crossblooded Rager conflict on bloodline
    const bloodrager = makeActorForClass("bloodrager", "Bloodrager", 6);
    const brConflict = validateActorArchetypeSelection(
      bloodrager,
      ["archetype:bloodrager:primalist", "archetype:bloodrager:crossblooded-rager"],
      { index },
    );
    expect(brConflict.valid).toBe(false);
    expect(brConflict.conflicts.some((c) => c.featureTag.includes("bloodline"))).toBe(true);
  });

  it("evaluates curated feat rules through the real ActorPreparationPipeline and formula engine", () => {
    const arcaneStrike = index.getCompiledItemRules("feat:arcane_strike");
    const arcaneDmgRule = arcaneStrike.find((r) => r.key === "FlatModifier" && r.selector === "damage");
    expect(arcaneDmgRule && arcaneDmgRule.key === "FlatModifier").toBe(true);
    if (arcaneDmgRule && arcaneDmgRule.key === "FlatModifier") {
      expect(evaluateNumericValue(arcaneDmgRule.value, { details: { level: { value: 1 } } })).toBe(1);
      expect(evaluateNumericValue(arcaneDmgRule.value, { details: { level: { value: 10 } } })).toBe(3);
      expect(evaluateNumericValue(arcaneDmgRule.value, { details: { level: { value: 20 } } })).toBe(5);
      expect(evaluateNumericValue(arcaneDmgRule.value, { details: { level: { value: 25 } } })).toBe(5);
    }

    const pipeline = createActorPreparationPipeline();
    const emptyCtx = (): RollContext => ({
      options: new Set<string>(),
      values: new Map<string, number | string>(),
    });

    const combinedRules: PF1RuleElementSource[] = [
      ...index.getCompiledItemRules("feat:power_attack"),
      ...index.getCompiledItemRules("feat:furious_focus"),
      ...index.getCompiledItemRules("feat:arcane_strike"),
      ...index.getCompiledItemRules("feat:shield_focus"),
      ...index.getCompiledItemRules("feat:armor_focus"),
    ];

    const prepared = pipeline.prepare({
      actorId: "curated-eval-hero",
      rulesetVariant: "paizo_1pp",
      rules: combinedRules,
      baseRollContext: emptyCtx(),
      baseAbilities: { str: 18, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      baseSize: "med",
      stature: "tall",
      level: 10,
      bab: 8,
      baseSaves: { fort: 7, ref: 3, will: 3 },
    });

    // Shield Focus (+1 untyped) + Armor Focus (+1 untyped) both fire by default -> +2 AC delta
    const acEntry = prepared.stage3.ledger.resolve("ac");
    expect(acEntry.total).toBe(2);

    // Furious Focus offsets Power Attack (-3 at BAB 8) on the first 2H attack -> net 0
    const firstAtk = evaluateRollContext(prepared, "melee-attack", [
      "self:mode:power-attack",
      "item:held:2h",
      "attack:first-attack",
    ]);
    expect(firstAtk.domainTotal).toBe(0);

    // Subsequent attack still takes the -3 Power Attack penalty
    const secondAtk = evaluateRollContext(prepared, "melee-attack", [
      "self:mode:power-attack",
      "item:held:2h",
    ]);
    expect(secondAtk.domainTotal).toBe(-3);

    // EitR Risky Strike also triggers Furious Focus (+3 offset)
    const eitrFirstAtk = evaluateRollContext(prepared, "melee-attack", [
      "self:mode:risky-strike",
      "item:held:2h",
      "attack:first-attack",
    ]);
    expect(eitrFirstAtk.domainTotal).toBe(3);

    // Arcane Strike at L10 grants +3 damage and magic DR bypass when toggled on
    const asDmg = evaluateRollContext(prepared, "damage", ["self:mode:arcane-strike"]);
    expect(asDmg.domainTotal).toBe(3);
    const asMagic = evaluateRollContext(prepared, "attack-trait-magic", ["self:mode:arcane-strike"]);
    expect(asMagic.domainTotal).toBe(1);
    const asOff = evaluateRollContext(prepared, "damage", []);
    expect(asOff.domainTotal).toBe(0);
  });

  it("applies curated archetype Goliath Druid live via applyArchetypesToLiveActor with L6 wild shape delay", async () => {
    const createMutableActor = (level: number) => {
      let nextId = 1;
      const items: any[] = [
        {
          id: "cls-druid",
          name: "Druid",
          type: "class",
          system: { tag: "druid", level },
          flags: {},
        },
        {
          id: "feat-wild-shape",
          name: "Wild Shape",
          type: "feat",
          system: { subType: "classFeat", tag: "wild_shape", disabled: false, associations: { classes: ["druid"] } },
          flags: { "pf1-next": { featureTag: "class_feature:druid:wild_shape" } },
        },
      ];
      const flags: Record<string, Record<string, unknown>> = {};
      const actor: LiveActorLike & { _items: any[]; _flags: typeof flags } = {
        id: "actor-goliath-druid",
        name: "Goliath Test Druid",
        isOwner: true,
        items,
        _items: items,
        flags,
        _flags: flags,
        getFlag(scope, key) {
          return flags[scope]?.[key];
        },
        async setFlag(scope, key, value) {
          flags[scope] = flags[scope] ?? {};
          flags[scope]![key] = value;
        },
        async update(patch) {
          for (const [k, v] of Object.entries(patch)) {
            if (k.startsWith("flags.pf1-next.")) {
              flags["pf1-next"] = flags["pf1-next"] ?? {};
              flags["pf1-next"]![k.slice("flags.pf1-next.".length)] = v;
            }
          }
        },
        async updateEmbeddedDocuments(_type, updates) {
          for (const u of updates) {
            const target = items.find((it) => it.id === u._id);
            if (!target) continue;
            for (const [k, v] of Object.entries(u)) {
              if (k === "_id") continue;
              if (k === "system.disabled") target.system.disabled = v;
              else if (k.startsWith("flags.pf1-next.-=")) {
                if (target.flags["pf1-next"]) delete target.flags["pf1-next"][k.slice("flags.pf1-next.-=".length)];
              } else if (k.startsWith("flags.pf1-next.")) {
                target.flags["pf1-next"] = target.flags["pf1-next"] ?? {};
                target.flags["pf1-next"][k.slice("flags.pf1-next.".length)] = v;
              }
            }
          }
        },
        async createEmbeddedDocuments(_type, docs) {
          const created: LiveActorItemLike[] = docs.map((d) => {
            const copy = {
              ...d,
              id: `managed-${nextId++}`,
              name: String(d.name ?? ""),
              type: String(d.type ?? "feat"),
            } as LiveActorItemLike;
            items.push(copy);
            return copy;
          });
          return created;
        },
        async deleteEmbeddedDocuments(_type, ids) {
          for (const id of ids) {
            const idx = items.findIndex((it) => it.id === id);
            if (idx >= 0) items.splice(idx, 1);
          }
        },
      };
      return actor;
    };

    // At level 4, Goliath Druid delays wild_shape until level 6 and does not grant L6 giant_wild_shape yet
    const druidL4 = createMutableActor(4);
    const outcomeL4 = await applyArchetypesToLiveActor(druidL4, ["archetype:druid:goliath-druid"], { index });
    expect(outcomeL4.applied).toBe(true);
    const wsL4 = druidL4._items.find((i) => i.id === "feat-wild-shape");
    expect(wsL4.system.disabled).toBe(true);
    expect(wsL4.flags["pf1-next"]?.delayedUntilLevel).toBe(6);
    expect(druidL4._items.some((i) => i.flags["pf1-next"]?.featureTag?.includes("giant_wild_shape"))).toBe(false);

    // At level 6, wild_shape unlocks and giant_wild_shape is granted as an archetype-managed feature
    const druidL6 = createMutableActor(6);
    const outcomeL6 = await applyArchetypesToLiveActor(druidL6, ["archetype:druid:goliath-druid"], { index });
    expect(outcomeL6.applied).toBe(true);
    const wsL6 = druidL6._items.find((i) => i.id === "feat-wild-shape");
    expect(wsL6.system.disabled).toBe(false);
    expect(wsL6.flags["pf1-next"]?.delayedUntilLevel).toBeUndefined();
    expect(druidL6._items.some((i) => i.flags["pf1-next"]?.featureTag?.includes("giant_wild_shape"))).toBe(true);
  });
});
