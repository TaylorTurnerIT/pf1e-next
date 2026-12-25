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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const COMPILED_PATH = path.join(REPO_ROOT, "packs", "next-overrides", "compiled_class_abilities.json");
const CURATED_PATH = path.join(REPO_ROOT, "packs", "next-overrides", "curated_class_abilities.json");
const RULE_KEY_SET = new Set<string>(PF1_RULE_ELEMENT_KEYS);

interface CompiledClassAbilityEntry {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
  readonly abilityType: "ex" | "su" | "sp" | null;
  readonly classes: readonly string[];
  readonly uuid: string;
  readonly source: "curated" | "compiled";
  readonly wasProseOnly: boolean;
  readonly original_book_verified: false;
  readonly rules: readonly PF1RuleElementSource[];
}

interface CompiledClassAbilitiesPack {
  readonly schemaVersion: string;
  readonly compiler: string;
  readonly original_book_verified: false;
  readonly totalYamlFiles: number;
  readonly folderDocsSkipped: number;
  readonly totalScanned: number;
  readonly subfolderYamlFiles?: number;
  readonly subfolderFolderDocsSkipped?: number;
  readonly subfolderScanned?: number;
  readonly subfolderCount?: number;
  readonly compiledCount: number;
  readonly curatedApplied: number;
  readonly wasProseOnlyCount: number;
  readonly totalRuleElements: number;
  readonly invalidRuleElements: number;
  readonly danglingLegacyPf1Uuids: number;
  readonly ruleTypeCounts: Readonly<Record<string, number>>;
  readonly byAbilityType: Readonly<Record<string, number>>;
  readonly classAbilities: readonly CompiledClassAbilityEntry[];
}

function emptyRollContext(options: readonly string[] = [], values?: Record<string, number | string>): RollContext {
  return {
    options: new Set(options),
    values: new Map(values ? Object.entries(values) : []),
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
    if (Array.isArray(rec.inlineRules)) {
      collectRuleElements(rec.inlineRules, out);
    }
    if (Array.isArray(rec.effects)) {
      collectRuleElements(rec.effects, out);
    }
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

describe("Class Abilities Compiler (Wave C1)", () => {
  let pack: CompiledClassAbilitiesPack;
  let byId: Map<string, CompiledClassAbilityEntry>;
  let byName: Map<string, CompiledClassAbilityEntry>;
  const pipeline = createActorPreparationPipeline();

  beforeAll(() => {
    pack = JSON.parse(fs.readFileSync(COMPILED_PATH, "utf8")) as CompiledClassAbilitiesPack;
    byId = new Map();
    byName = new Map();
    for (const entry of pack.classAbilities) {
      byId.set(entry.id, entry);
      if (!byName.has(entry.name)) {
        byName.set(entry.name, entry);
      }
    }
  });

  function mustEntryById(id: string): CompiledClassAbilityEntry {
    const entry = byId.get(id);
    if (!entry) throw new Error(`Missing compiled class ability with id "${id}"`);
    return entry;
  }

  it("meets all Wave C1 coverage, provenance, UUID hygiene, and determinism thresholds", () => {
    expect(pack.original_book_verified).toBe(false);
    expect(pack.totalYamlFiles).toBeGreaterThanOrEqual(3999);
    expect(pack.totalScanned).toBeGreaterThanOrEqual(3900);
    expect(pack.compiledCount).toBeGreaterThanOrEqual(1000);
    expect(pack.compiledCount).toBe(pack.classAbilities.length);
    expect(pack.curatedApplied).toBeGreaterThanOrEqual(40);
    expect(pack.invalidRuleElements).toBe(0);
    expect(pack.danglingLegacyPf1Uuids).toBe(0);

    expect(pack.ruleTypeCounts.GrantItem ?? 0).toBeGreaterThanOrEqual(8);
    expect(pack.ruleTypeCounts.ActionTrigger ?? 0).toBeGreaterThanOrEqual(5);
    expect(pack.ruleTypeCounts.StatReplacement ?? 0).toBeGreaterThanOrEqual(5);
    expect(pack.ruleTypeCounts.Aura ?? 0).toBeGreaterThanOrEqual(5);
    expect(pack.ruleTypeCounts.DamageDice ?? 0).toBeGreaterThanOrEqual(5);

    const dangling: string[] = [];
    collectDanglingPf1Refs(pack, "compiled_class_abilities", dangling);
    expect(dangling).toEqual([]);

    // Ensure sorted deterministically by unique id and every curated entry has valid abilityType (null allowed on structural containers only)
    const curatedDoc = JSON.parse(fs.readFileSync(CURATED_PATH, "utf8")) as {
      readonly original_book_verified: false;
      readonly classAbilities: readonly { readonly id: string; readonly abilityType: string | null }[];
    };
    const structuralContainerIds = new Set([
      "3j7RxplJSeXVt0X1", "1Mut8aiSxsfRO8Xd", "ctFPHquS2GydVoZV", "Sy1M5VOCitnDDNKw",
      "vDbEHvI9kgPiz4Za", "nsWeJ5PtP8GgRaw2", "EclIoodZh17RhZul", "029BrJWpmO7rMlPC",
      "YibSkrURB0yHprQK", "Y926YHNobEojovx4", "HW0ddoaMHSRjyewo", "VZ2jTGlF8JwmvJfz",
      "yHDVCenLfvduBVM7",
      "RL0hOHIz4MnsVgv9", "NjMyfBFJ42xbUpwC", "qQMqUdWYnnwvCym7", "7a930CN37xb968mP",
      "T1zx6IZMFgUOTKuC", "j4VAabAOxzPbyUUY",
      "8ByMgl2JF8eypYgc", "0hZcMVeCISThwZPp", "r3WmhyQ79ll1a7G4", "tr6KU8PdeppXLy9F",
      "h1n0Na5xSayi4x0M",
      "UGsZPQqUYwvkKeBq", // Precise Bombs (APG p. 31): untyped discovery (no abilityType in core YAML)
    ]);
    expect(curatedDoc.original_book_verified).toBe(false);
    expect(curatedDoc.classAbilities.length).toBeGreaterThanOrEqual(40);
    for (const c of curatedDoc.classAbilities) {
      if (structuralContainerIds.has(c.id)) {
        expect(c.abilityType).toBeNull();
      } else {
        expect(["ex", "su", "sp"]).toContain(c.abilityType);
      }
      const compiled = byId.get(c.id);
      expect(compiled?.source).toBe("curated");
      expect(compiled?.abilityType).toBe(c.abilityType);
    }

    let prevId = "";
    for (const entry of pack.classAbilities) {
      expect(entry.original_book_verified).toBe(false);
      expect(entry.uuid).toBe(`Compendium.pf1-next.class-abilities.${entry.id}`);
      expect(entry.id > prevId).toBe(true);
      prevId = entry.id;
    }
  });

  it("validates 100% of emitted Rule Elements (including nested Aura inlineRules) with zero errors", () => {
    const allRules: PF1RuleElementSource[] = [];
    for (const entry of pack.classAbilities) {
      collectRuleElements(entry.rules, allRules);
    }
    expect(allRules.length).toBeGreaterThanOrEqual(2000);
    expect(allRules.length).toBe(pack.totalRuleElements);

    const failures: string[] = [];
    for (const rule of allRules) {
      const res = validateRuleElement(rule);
      if (!res.valid) {
        failures.push(`${rule.id ?? rule.key}: ${res.errors.join("; ")}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("executes Divine Grace through ActorPreparationPipeline (+Cha to all saves)", () => {
    const divineGrace = mustEntryById("eYuNS8kf9Z3V6kjO");
    const prepared = pipeline.prepare({
      actorId: "paladin-dg",
      rulesetVariant: "paizo_1pp",
      rules: divineGrace.rules,
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 18 },
      baseSaves: { fort: 5, ref: 2, will: 5 },
      classes: { paladin: 6 },
      level: 6,
      bab: 6,
    });
    // Base + stat mod + Cha(+4): Fort 5+2+4=11, Ref 2+1+4=7, Will 5+1+4=10
    expect(prepared.stage4.derived.saves.fort).toBe(11);
    expect(prepared.stage4.derived.saves.ref).toBe(7);
    expect(prepared.stage4.derived.saves.will).toBe(10);
  });

  it("executes Smite Evil accurately (evil target, first-hit outsider 2x, non-evil 0)", () => {
    const smite = mustEntryById("2TsDfK0SKC8IGVx4");
    const prepared = pipeline.prepare({
      actorId: "paladin-smite",
      rulesetVariant: "paizo_1pp",
      rules: smite.rules,
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 16, dex: 10, con: 14, int: 10, wis: 10, cha: 18 },
      classes: { paladin: 8 },
      level: 8,
      bab: 8,
      rollOptionToggles: { "self:mode:smite-evil": true },
    });

    const vsNeutral = evaluateRollContext(prepared, "attack", [
      "target:smited-by-self",
      "target:alignment:neutral",
    ]);
    expect(vsNeutral.modifiers.get("attack") ?? 0).toBe(0);
    expect(vsNeutral.modifiers.get("damage") ?? 0).toBe(0);
    expect(vsNeutral.modifiers.get("ac-normal") ?? 0).toBe(0);

    const vsEvilHumanoid = evaluateRollContext(prepared, "attack", [
      "target:smited-by-self",
      "target:alignment:evil",
      "target:type:humanoid",
    ]);
    expect(vsEvilHumanoid.modifiers.get("melee-attack")).toBe(4);
    expect(vsEvilHumanoid.modifiers.get("melee-damage")).toBe(8);
    expect(vsEvilHumanoid.modifiers.get("ac-normal")).toBe(4);

    const vsEvilOutsiderFirst = evaluateRollContext(prepared, "attack", [
      "target:smited-by-self",
      "target:alignment:evil",
      "target:type:outsider",
      "attack:first-hit",
    ]);
    expect(vsEvilOutsiderFirst.modifiers.get("melee-damage")).toBe(16);
  });

  it("executes Sneak Attack scaling precision dice (flanked vs unflanked)", () => {
    const sneak = mustEntryById("6pjr8jMFSKqXkBKk");
    const prepared = pipeline.prepare({
      actorId: "rogue-sa",
      rulesetVariant: "paizo_1pp",
      rules: sneak.rules,
      baseRollContext: emptyRollContext(),
      classes: { rogue: 7 },
      level: 7,
      bab: 5,
    });

    const normal = evaluateRollContext(prepared, "damage", []);
    expect(normal.damageDice.extraDice.length).toBe(0);

    const flanked = evaluateRollContext(prepared, "damage", ["target:flanked"]);
    expect(flanked.damageDice.extraDice.length).toBe(1);
    expect(flanked.damageDice.extraDice[0]?.formula).toBe("4d6");
    expect(flanked.damageDice.extraDice[0]?.damageType).toBe("precision");
    expect(flanked.damageDice.extraDice[0]?.multiplyOnCrit).toBe(false);
  });

  it("executes Barbarian Core Rage and post-rage Fatigue trigger", () => {
    const rage = mustEntryById("WSqWT9ZIshtC5vlV");
    const off = pipeline.prepare({
      actorId: "barb-off",
      rulesetVariant: "paizo_1pp",
      rules: rage.rules,
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      baseSaves: { fort: 4, ref: 1, will: 1 },
      classes: { barbarian: 5 },
      level: 5,
      bab: 5,
    });
    expect(off.stage2.abilityTotals.str).toBe(16);
    expect(off.stage4.derived.saves.will).toBe(1);

    const on = pipeline.prepare({
      actorId: "barb-on",
      rulesetVariant: "paizo_1pp",
      rules: rage.rules,
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      baseSaves: { fort: 4, ref: 1, will: 1 },
      classes: { barbarian: 5 },
      level: 5,
      bab: 5,
      rollOptionToggles: { "self:mode:rage": true },
    });
    expect(on.stage2.abilityTotals.str).toBe(20);
    expect(on.stage2.abilityTotals.con).toBe(18);
    expect(on.stage4.derived.saves.will).toBe(3);
    expect(on.stage4.derived.ac.normal).toBe(9); // 10 + 1(Dex) - 2(Rage penalty)

    const ended = evaluateRollContext(on, "all", {
      options: ["self:mode:rage-ended"],
      event: "on-turn-end",
    });
    expect(ended.actionTriggers.length).toBe(1);
    expect(ended.actionTriggers[0]?.outcome.kind).toBe("apply-condition");
  });

  it("executes Inspire Courage scaling bonus and 30-ft Aura emanation", () => {
    const ic = mustEntryById("h56K6HEBOItImPPL");
    const prepared = pipeline.prepare({
      actorId: "bard-ic",
      rulesetVariant: "paizo_1pp",
      rules: ic.rules,
      baseRollContext: emptyRollContext(),
      classes: { bard: 11 },
      level: 11,
      bab: 8,
      rollOptionToggles: { "self:mode:inspire-courage": true },
    });
    expect(prepared.stage4.derived.auras.length).toBe(1);
    expect(prepared.stage4.derived.auras[0]?.radiusFt).toBe(30);
    expect(prepared.stage4.derived.auras[0]?.affects).toBe("self-and-allies");
    expect(prepared.stage3.totals.get("melee-attack")).toBe(3);
    expect(prepared.stage3.totals.get("melee-damage")).toBe(3);

    const vsFear = evaluateRollContext(prepared, "save", ["source:fear"]);
    expect(vsFear.modifiers.get("will")).toBe(3);
  });

  it("executes Fighter Weapon Training bracket scaling", () => {
    const wt = mustEntryById("RzEzudurxQFirFoF");
    const prepared = pipeline.prepare({
      actorId: "fighter-wt",
      rulesetVariant: "paizo_1pp",
      rules: wt.rules,
      baseRollContext: { options: new Set(["weapon:group:heavy-blades"]), values: new Map() },
      classes: { fighter: 13 },
      level: 13,
      bab: 13,
      storedChoices: { weaponTrainingGroup: "heavy-blades" },
    });
    expect(prepared.stage3.totals.get("melee-attack")).toBe(3);
    expect(prepared.stage3.totals.get("melee-damage")).toBe(3);
    expect(prepared.stage3.totals.get("cmb")).toBe(3);
    expect(prepared.stage1.activeOptions.has("self:weapon-training:heavy-blades")).toBe(true);
  });

  it("executes Slayer Studied Target scaling only against studied target", () => {
    const st = mustEntryById("JnXrphJlr1ULx1MK");
    const prepared = pipeline.prepare({
      actorId: "slayer-st",
      rulesetVariant: "paizo_1pp",
      rules: st.rules,
      baseRollContext: emptyRollContext(),
      classes: { slayer: 10 },
      level: 10,
      bab: 10,
      rollOptionToggles: { "self:mode:studied-target": true },
    });

    const unst = evaluateRollContext(prepared, "attack", []);
    expect(unst.modifiers.get("melee-attack") ?? 0).toBe(0);

    const studied = evaluateRollContext(prepared, "attack", ["target:studied-by-self"]);
    expect(studied.modifiers.get("melee-attack")).toBe(3);
    expect(studied.modifiers.get("melee-damage")).toBe(3);
    expect(studied.modifiers.get("skill:per")).toBe(3);
  });

  it("executes Monk AC Bonus when unarmored/no-shield/light-load and suppresses when armored", () => {
    const monkAc = mustEntryById("4zVndIJ8NMWWzl1T");
    const unarmored = pipeline.prepare({
      actorId: "monk-free",
      rulesetVariant: "paizo_1pp",
      rules: monkAc.rules,
      baseRollContext: emptyRollContext(["self:unarmored", "self:no-shield", "self:load:light"]),
      baseAbilities: { str: 14, dex: 14, con: 12, int: 10, wis: 18, cha: 10 },
      classes: { monk: 8 },
      level: 8,
      bab: 6,
    });
    // Wis(+4) + floor(8/4)=2 -> +6 AC & +6 CMD; Dex(+2) -> AC 10+2+6 = 18
    expect(unarmored.stage4.derived.ac.normal).toBe(18);
    // CMD: 10 + 6(BAB) + 2(Str) + 2(Dex) + 4(Wis) + 2(Monk lvl) = 26
    expect(unarmored.stage4.derived.cmd.total).toBe(26);
    const armored = pipeline.prepare({
      actorId: "monk-armored",
      rulesetVariant: "paizo_1pp",
      rules: monkAc.rules,
      baseRollContext: emptyRollContext(["self:no-shield", "self:load:light"]),
      baseAbilities: { str: 14, dex: 14, con: 12, int: 10, wis: 18, cha: 10 },
      classes: { monk: 8 },
      level: 8,
      bab: 6,
    });
    expect(armored.stage4.derived.ac.normal).toBe(12);
    expect(unarmored.stage4.derived.ac.normal - armored.stage4.derived.ac.normal).toBe(6);
  });

  it("executes Opportune Parry and Riposte weapon gates (blocks Longbow, allows Rapier)", () => {
    const deeds = mustEntryById("Drj7Yp0Ymke4lFZb");
    const prepared = pipeline.prepare({
      actorId: "swa-deeds",
      rulesetVariant: "paizo_1pp",
      rules: deeds.rules,
      baseRollContext: emptyRollContext(),
      classes: { swashbuckler: 7 },
      level: 7,
      bab: 7,
    });

    const rapierParry = evaluateRollContext(prepared, "defense", {
      event: "on-attack-roll",
      weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
      resourcePools: { panache: 2 },
    });
    expect(rapierParry.actionTriggers.map((a) => a.label)).toEqual([
      "Opportune Parry and Riposte (Parry)",
    ]);

    const longbowParry = evaluateRollContext(prepared, "defense", {
      event: "on-attack-roll",
      weapon: { isMelee: false, handedness: "2h", damageTypes: ["piercing"] },
      resourcePools: { panache: 2 },
    });
    expect(longbowParry.actionTriggers).toEqual([]);

    const greatswordParry = evaluateRollContext(prepared, "defense", {
      event: "on-attack-roll",
      weapon: { isMelee: true, handedness: "2h", damageTypes: ["slashing"] },
      resourcePools: { panache: 2 },
    });
    expect(greatswordParry.actionTriggers).toEqual([]);

    const noPanache = evaluateRollContext(prepared, "defense", {
      event: "on-attack-roll",
      weapon: { isMelee: true, handedness: "light", damageTypes: ["piercing"] },
      resourcePools: { panache: 0 },
    });
    expect(noPanache.actionTriggers).toEqual([]);
  });

  it("executes Sidestep Secret & auto-lifted Prophetic Armor StatReplacements + GrantItem packages", () => {
    const sidestep = mustEntryById("OxFf0dxqeyRdeWB3");
    const oracle = pipeline.prepare({
      actorId: "oracle-ss",
      rulesetVariant: "paizo_1pp",
      rules: sidestep.rules,
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 10, dex: 10, con: 12, int: 10, wis: 12, cha: 20 },
      baseSaves: { fort: 2, ref: 2, will: 5 },
      armorMaxDex: 3,
      classes: { oracle: 6 },
      level: 6,
      bab: 4,
    });
    expect(oracle.stage4.derived.ac.ability).toBe("cha");
    expect(oracle.stage4.derived.ac.appliedAbilityMod).toBe(3); // capped by armor maxDex 3
    expect(oracle.stage4.derived.saves.ref).toBe(7); // base 2 + Cha(+5)

    // Auto-lifted StatReplacement from system.changes (Prophetic Armor)
    const prophetic = byName.get("Prophetic Armor");
    expect(prophetic?.source).toBe("compiled");
    expect(prophetic?.rules.some((r) => r.key === "StatReplacement")).toBe(true);

    // GrantItem subclass package resolution (Cleric Domains + Oracle Lore Mystery)
    const domains = mustEntryById("zrUJt7YpAJkf2NC6");
    const lore = mustEntryById("a4CHHSYgHGOvJfhB");
    const pkgPrepared = pipeline.prepare({
      actorId: "pkg-grant",
      rulesetVariant: "paizo_1pp",
      rules: [...domains.rules, ...lore.rules],
      baseRollContext: emptyRollContext(),
      level: 3,
      storedChoices: { clericDomain: "Rjh7zvCZr2BEgioo" },
    });
    const grantedUuids = pkgPrepared.stage1.grantedItems
      .filter((g) => g.skippedReason === null)
      .map((g) => g.uuid);
    expect(grantedUuids).toContain("Compendium.pf1-next.class-abilities.Rjh7zvCZr2BEgioo");
    expect(grantedUuids).toContain("Compendium.pf1-next.class-abilities.OxFf0dxqeyRdeWB3");
  });

  it("enforces CA-01..CA-06 regression guards (zero false-positive bonuses, auras, grants, penalties, or Slayer SA bleed)", () => {
    // CA-01: Object/ally/mount/situational prose must NOT emit unconditional self bonuses or grants
    for (const id of [
      "8wPhoiyqd0HQvMl5", // Utility Shot (lock AC)
      "7McdLINwwFaUzVsa", // Battle Lust (ally buff)
      "FZgtnF8xHyunw4tj", // Stalwart Mount (mount Toughness/saves)
      "3JYJzQ47K9v3h6If", // Primal Mastery
      "7O9cKyFmInM4P9XP", // Drug Resistance
      "8oQuSvbVSc3nYIlu", // Armored Mind
      "1el4phZmU3yahAQu", // Emboldening Strike
      "EkwKzbYNAWVzoea0", // Flat of the Blade
      "E8KYLVS0XB119ADA", // Protective Partner
    ]) {
      const entry = byId.get(id);
      if (!entry) continue;
      const badRules = entry.rules.filter(
        (r) => r.key === "FlatModifier" || r.key === "GrantItem",
      );
      expect(badRules, `Unexpected bonus/grant on ${entry.name} (${id})`).toEqual([]);
    }

    // Ki Pool (2Og23i3rRXu5QQlg) is curated and MUST gate its dodge AC bonus on toggle + monk level >= 4
    const kiPool = mustEntryById("2Og23i3rRXu5QQlg");
    const kiFlatMods = kiPool.rules.filter((r) => r.key === "FlatModifier");
    expect(kiFlatMods.length).toBeGreaterThan(0);
    for (const r of kiFlatMods) {
      expect(r.predicate ?? []).toContain("self:ability:ki-pool:dodge-ac");
      expect(r.predicate ?? []).toContainEqual({ gte: ["class:monk:level", 4] });
    }

    // Inspiring Command (Gd8xhOE25nKMyDzX) is curated and MUST gate its insight bonus on its toggle
    const inspiringCommand = mustEntryById("Gd8xhOE25nKMyDzX");
    const icFlatMods = inspiringCommand.rules.filter((r) => r.key === "FlatModifier");
    expect(icFlatMods.length).toBeGreaterThan(0);
    for (const r of icFlatMods) {
      expect(r.predicate ?? []).toContain("self:ability:inspiring-command");
    }

    // Active-toggle prose modifiers must be gated on their RollOption toggle
    for (const id of ["GJfDLPTOLUpl3ke9", "042BafLhw5SsMsg6"]) {
      const entry = mustEntryById(id);
      const toggle = entry.rules.find((r) => r.key === "RollOption");
      expect(toggle?.key).toBe("RollOption");
      if (toggle?.key !== "RollOption") continue;
      for (const r of entry.rules) {
        if (r.key === "FlatModifier") {
          expect(r.predicate ?? []).toContain(toggle.option);
        }
      }
    }

    // CA-02: No source:* predicate bleed onto ER or attack rules
    const demonRes = mustEntryById("Q0rRzB0zUWSPM3JC");
    const elecEr = demonRes.rules.find(
      (r) => r.key === "ResistanceDR" && r.kind === "energy-resistance",
    );
    expect(elecEr).toBeDefined();
    expect(elecEr?.predicate ?? []).not.toContain("source:poison");

    const bloodOfHeroes = mustEntryById("A12owyXrgsSYpHGf");
    const bohAtk = bloodOfHeroes.rules.find(
      (r) => r.key === "FlatModifier" && r.selector === "attack",
    );
    expect(bohAtk?.predicate ?? []).not.toContain("source:fear");
    expect(bohAtk?.predicate ?? []).toContain("self:ability:blood-of-heroes");

    // CA-03: Instantaneous blasts must NOT compile as persistent Auras
    for (const id of ["Kg7ZR8GtSyM67ctl", "SDMF55h3qjABNUhQ", "nCYMi6znklN57vCz"]) {
      const entry = byId.get(id);
      if (!entry) continue;
      expect(entry.rules.some((r) => r.key === "Aura")).toBe(false);
    }

    // CA-04: Cognatogen executes all 3 suboptions (+4 mental / -2 physical / +2 NA)
    const cognatogen = mustEntryById("PUgOMIt9TXNUDUkv");
    const cogInt = pipeline.prepare({
      actorId: "alch-cog-int",
      rulesetVariant: "paizo_1pp",
      rules: cognatogen.rules,
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 10, dex: 12, con: 12, int: 16, wis: 10, cha: 10 },
      classes: { alchemist: 5 },
      level: 5,
      bab: 3,
      rollOptionToggles: { "self:mode:cognatogen": "int" },
    });
    expect(cogInt.stage2.abilityTotals.int).toBe(20);
    expect(cogInt.stage2.abilityTotals.str).toBe(8);
    expect(cogInt.stage4.derived.ac.normal).toBe(13); // 10 + 1(Dex) + 2(NA)

    const cogWis = pipeline.prepare({
      actorId: "alch-cog-wis",
      rulesetVariant: "paizo_1pp",
      rules: cognatogen.rules,
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 10, dex: 12, con: 12, int: 16, wis: 10, cha: 10 },
      classes: { alchemist: 5 },
      level: 5,
      bab: 3,
      rollOptionToggles: { "self:mode:cognatogen": "wis" },
    });
    expect(cogWis.stage2.abilityTotals.wis).toBe(14);
    expect(cogWis.stage2.abilityTotals.dex).toBe(10);

    const cogCha = pipeline.prepare({
      actorId: "alch-cog-cha",
      rulesetVariant: "paizo_1pp",
      rules: cognatogen.rules,
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 10, dex: 12, con: 12, int: 16, wis: 10, cha: 10 },
      classes: { alchemist: 5 },
      level: 5,
      bab: 3,
      rollOptionToggles: { "self:mode:cognatogen": "cha" },
    });
    expect(cogCha.stage2.abilityTotals.cha).toBe(14);
    expect(cogCha.stage2.abilityTotals.con).toBe(10);

    // CA-05: Negative auto-lifted changes use bonusType "penalty"; single-ability formulas set abilitySource/abilityDerivation
    for (const entry of pack.classAbilities) {
      if (entry.source !== "compiled") continue;
      for (const r of entry.rules) {
        if (r.key === "FlatModifier" && typeof r.value === "number" && r.value < 0) {
          expect(r.bonusType, `${entry.name} negative modifier must be penalty`).toBe("penalty");
        }
      }
    }
    const toweringEgo = byName.get("Towering Ego");
    expect(toweringEgo).toBeDefined();
    const teMod = toweringEgo?.rules.find((r) => r.key === "FlatModifier");
    expect(teMod?.key === "FlatModifier" ? teMod.abilitySource : undefined).toBe("cha");
    expect(teMod?.key === "FlatModifier" ? teMod.abilityDerivation : undefined).toBe("untypedAbilityMod");

    // CA-06: Rogue Sneak Attack excludes Slayer; Slayer Sneak Attack uses floor(level/3); no false-positive prose DamageDice
    const rogueSa = mustEntryById("6pjr8jMFSKqXkBKk");
    const slayerWithRogueSa = pipeline.prepare({
      actorId: "slayer-no-rogue-sa",
      rulesetVariant: "paizo_1pp",
      rules: rogueSa.rules,
      baseRollContext: emptyRollContext(),
      classes: { slayer: 18 },
      level: 18,
      bab: 18,
    });
    expect(
      evaluateRollContext(slayerWithRogueSa, "damage", ["target:flanked"]).damageDice.extraDice,
    ).toEqual([]);

    const slayerSa = mustEntryById("Wl3FUflcmvQP0PaQ");
    const slayer18 = pipeline.prepare({
      actorId: "slayer-sa-18",
      rulesetVariant: "paizo_1pp",
      rules: slayerSa.rules,
      baseRollContext: emptyRollContext(),
      classes: { slayer: 18 },
      level: 18,
      bab: 18,
    });
    const slayerFlanked = evaluateRollContext(slayer18, "damage", ["target:flanked"]);
    expect(slayerFlanked.damageDice.extraDice.length).toBe(1);
    expect(slayerFlanked.damageDice.extraDice[0]?.formula).toBe("6d6");

    for (const id of [
      "vTE94sQboMmdAakT", // Vigilante Specialization
      "xrruZUG1zqIHe35h", // Vengeance Strike
      "YWGDFLzEYJr9B53M", // Demolition Charge
      "joWH7Q3PmXUm7N12", // Sucker Punch
    ]) {
      const entry = byId.get(id);
      if (!entry) continue;
      expect(entry.rules.some((r) => r.key === "DamageDice")).toBe(false);
    }
  });

  it("enforces Rage (UC) untyped Will bonus (stacks with Heroism per PU p. 10) and bracketed temp HP scaling (L5/L11/L20)", () => {
    const rageUc = mustEntryById("2Az38ZPYwjYBKZd2");
    const combatRule = rageUc.rules.find((r) => r.id === "rage-uc-combat");
    const willRule = rageUc.rules.find((r) => r.id === "rage-uc-will");
    expect(combatRule?.key === "FlatModifier" ? combatRule.bonusType : undefined).toBe("untyped");
    expect(combatRule?.key === "FlatModifier" ? combatRule.selector : undefined).toEqual([
      "melee-attack",
      "melee-damage",
      "thrown-damage",
    ]);
    expect(willRule?.key === "FlatModifier" ? willRule.bonusType : undefined).toBe("untyped");
    expect(willRule?.key === "FlatModifier" ? willRule.selector : undefined).toBe("will");

    const heroismWill: PF1RuleElementSource = {
      key: "FlatModifier",
      id: "heroism-will",
      label: "Heroism (Will)",
      sourceTag: "spell:heroism",
      selector: "will",
      value: 2,
      bonusType: "morale",
    };

    const withHeroism = pipeline.prepare({
      actorId: "ucbarb-heroism",
      rulesetVariant: "paizo_1pp",
      rules: [...rageUc.rules, heroismWill],
      baseRollContext: emptyRollContext(),
      baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      baseSaves: { fort: 4, ref: 1, will: 1 },
      classes: { unchained_barbarian: 5 },
      level: 5,
      bab: 5,
      rollOptionToggles: { "self:mode:rage": true },
    });
    // Pathfinder Unchained p. 10: Unchained Rage Will bonus is untyped and stacks with Morale +2 Heroism (1 + 2 + 2 = 5)
    expect(withHeroism.stage4.derived.saves.will).toBe(5);
    expect(withHeroism.stage3.totals.get("melee-attack")).toBe(2);
    expect(withHeroism.stage3.totals.get("melee-damage")).toBe(2);
    expect(withHeroism.stage3.totals.get("thrown-damage")).toBe(2);

    // Temp HP scales 2*lvl (L1-10), 3*lvl (L11-19), 4*lvl (L20)
    const runTempHp = (cls: Record<string, number>, lvl: number) =>
      pipeline.prepare({
        actorId: `ucbarb-thp-${lvl}`,
        rulesetVariant: "paizo_1pp",
        rules: rageUc.rules,
        baseRollContext: emptyRollContext(),
        classes: cls,
        level: lvl,
        bab: lvl,
        rollOptionToggles: { "self:mode:rage": true },
      }).stage3.totals.get("temp-hp");

    expect(runTempHp({ unchained_barbarian: 5 }, 5)).toBe(10);
    expect(runTempHp({ unchained_barbarian: 10 }, 10)).toBe(20);
    expect(runTempHp({ unchained_barbarian: 11 }, 11)).toBe(33);
    expect(runTempHp({ unchained_barbarian: 19 }, 19)).toBe(57);
    expect(runTempHp({ unchained_barbarian: 20 }, 20)).toBe(80);
    expect(runTempHp({ barbarian: 11 }, 11)).toBe(33);
    expect(runTempHp({ barbarian: 20 }, 20)).toBe(80);
  });

  it("curates Defensive Instinct with armor gating and blocks Monk/Shifter WIS double-dip", () => {
    const defInstinct = mustEntryById("l52geoeGQcQz84AE");
    expect(defInstinct.source).toBe("curated");
    expect(defInstinct.abilityType).toBe("ex");
    expect(defInstinct.original_book_verified).toBe(false);

    const monkAc = mustEntryById("4zVndIJ8NMWWzl1T");

    // Unarmored Shifter 4 (WIS 18 => +4, floor(4/4) => +1, DEX 14 => +2)
    const unarmored = pipeline.prepare({
      actorId: "shifter-free",
      rulesetVariant: "paizo_1pp",
      rules: defInstinct.rules,
      baseRollContext: emptyRollContext(["self:unarmored", "self:no-shield", "self:load:light"]),
      baseAbilities: { str: 14, dex: 14, con: 12, int: 10, wis: 18, cha: 10 },
      classes: { shifter: 4 },
      level: 4,
      bab: 4,
    });
    expect(unarmored.stage4.derived.ac.normal).toBe(17); // 10 + 2(Dex) + 4(Wis) + 1(lvl)
    expect(unarmored.stage4.derived.cmd.total).toBe(23); // 10 + 4(BAB) + 2(Str) + 2(Dex) + 4(Wis) + 1(lvl)

    // Full-Plate Shifter 4 receives 0 Defensive Instinct bonus
    const fullPlate = pipeline.prepare({
      actorId: "shifter-plate",
      rulesetVariant: "paizo_1pp",
      rules: defInstinct.rules,
      baseRollContext: emptyRollContext(["self:no-shield", "self:load:light"]),
      baseAbilities: { str: 14, dex: 14, con: 12, int: 10, wis: 18, cha: 10 },
      classes: { shifter: 4 },
      level: 4,
      bab: 4,
    });
    expect(fullPlate.stage4.derived.ac.normal).toBe(12); // 10 + 2(Dex)
    expect(fullPlate.stage4.derived.cmd.total).toBe(18); // 10 + 4 + 2 + 2

    // Nonmetal armor Shifter 4 receives half WIS (+2) to AC only
    const nonmetal = pipeline.prepare({
      actorId: "shifter-nonmetal",
      rulesetVariant: "paizo_1pp",
      rules: defInstinct.rules,
      baseRollContext: emptyRollContext(["self:armor:nonmetal", "self:no-shield", "self:load:light"]),
      baseAbilities: { str: 14, dex: 14, con: 12, int: 10, wis: 18, cha: 10 },
      classes: { shifter: 4 },
      level: 4,
      bab: 4,
    });
    expect(nonmetal.stage4.derived.ac.normal).toBe(14); // 10 + 2(Dex) + floor(4/2)

    // Monk 1 / Shifter 4 unarmored cannot double-dip WIS (only +4 WIS + 1 Shifter level, NOT +9)
    const monkShifter = pipeline.prepare({
      actorId: "monk1-shifter4",
      rulesetVariant: "paizo_1pp",
      rules: [...monkAc.rules, ...defInstinct.rules],
      baseRollContext: emptyRollContext(["self:unarmored", "self:no-shield", "self:load:light"]),
      baseAbilities: { str: 14, dex: 14, con: 12, int: 10, wis: 18, cha: 10 },
      classes: { monk: 1, shifter: 4 },
      level: 5,
      bab: 4,
    });
    expect(monkShifter.stage4.derived.ac.normal).toBe(17); // 10 + 2(Dex) + 4(Wis once) + 1(Shifter/4)
    expect(monkShifter.stage4.derived.cmd.total).toBe(23); // 10 + 4 + 2 + 2 + 4(Wis once) + 1(Shifter/4)
  });

  it("meets Wave C6 recursive subfolder coverage, zero prose bloat, and curated expansion thresholds", () => {
    expect(pack.totalYamlFiles).toBeGreaterThanOrEqual(4714);
    expect(pack.totalScanned).toBeGreaterThanOrEqual(4600);
    expect(pack.subfolderYamlFiles ?? 0).toBeGreaterThanOrEqual(715);
    expect(pack.subfolderCount ?? 0).toBeGreaterThanOrEqual(400);
    expect(pack.compiledCount).toBeGreaterThanOrEqual(2200);
    expect(pack.curatedApplied).toBeGreaterThanOrEqual(110);
    expect(pack.wasProseOnlyCount).toBe(304);
    expect(pack.invalidRuleElements).toBe(0);
    expect(pack.danglingLegacyPf1Uuids).toBe(0);
  });

  it("executes curated Inquisitor Judgments (Destruction, Justice, Protection, Purity, Resiliency, Resistance)", () => {
    const destruction = mustEntryById("LaSR2WkVuqgG1C6L");
    const justice = mustEntryById("j6ZSm23YrshsdfBt");
    const protection = mustEntryById("APjE7Cvu9fQFYKca");
    const purity = mustEntryById("asMZBthOLKiIF4bM");
    const resiliency = mustEntryById("yta6JuJRGAR0UEE7");
    const resistance = mustEntryById("zkcLVRBuqCmo7EKx");

    const allRules = [
      ...destruction.rules,
      ...justice.rules,
      ...protection.rules,
      ...purity.rules,
      ...resiliency.rules,
      ...resistance.rules,
    ];

    // All toggled OFF -> zero bonuses
    const off = pipeline.prepare({
      actorId: "inq-off",
      rulesetVariant: "paizo_1pp",
      rules: allRules,
      baseRollContext: emptyRollContext(),
      classes: { inquisitor: 6 },
      level: 6,
      bab: 4,
    });
    expect(off.stage3.totals.get("damage") ?? 0).toBe(0);
    expect(off.stage3.totals.get("attack") ?? 0).toBe(0);
    expect(off.stage3.totals.get("ac-normal") ?? 0).toBe(0);
    expect(off.stage3.totals.get("all-saves") ?? 0).toBe(0);

    // L6 ON: Destruction +3 dmg, Justice +2 atk, Protection +2 AC, Purity +2 saves, Resiliency DR 2/magic, Resistance Fire 6
    const inq6 = pipeline.prepare({
      actorId: "inq-6",
      rulesetVariant: "paizo_1pp",
      rules: [
        ...allRules,
        {
          key: "FlatModifier",
          id: "other-sacred-atk",
          label: "Competing Sacred Attack",
          sourceTag: "spell:competing-sacred",
          selector: "attack",
          value: 2,
          bonusType: "sacred",
        },
      ],
      baseRollContext: emptyRollContext(),
      baseSaves: { fort: 5, ref: 2, will: 5 },
      classes: { inquisitor: 6 },
      level: 6,
      bab: 4,
      storedChoices: { judgmentResistanceElement: "fire" },
      rollOptionToggles: {
        "self:judgment:destruction": true,
        "self:judgment:justice": true,
        "self:judgment:protection": true,
        "self:judgment:purity": true,
        "self:judgment:resiliency": "magic",
        "self:judgment:resistance": true,
      },
    });
    // Sacred +2 does NOT stack with competing sacred +2
    expect(inq6.stage3.totals.get("melee-attack")).toBe(2);
    expect(inq6.stage3.totals.get("melee-damage")).toBe(3);
    expect(inq6.stage4.derived.ac.normal).toBe(12);
    expect(inq6.stage4.derived.saves.fort).toBe(7);
    expect(inq6.stage3.defenses.energyResistance.get("fire")).toBe(6);
    expect(inq6.stage3.defenses.energyResistance.get("cold") ?? 0).toBe(0);
    expect(inq6.stage3.defenses.dr.length).toBe(1);
    expect(inq6.stage3.defenses.dr[0]?.value).toBe(2);
    expect(inq6.stage3.defenses.dr[0]?.bypassTraits).toEqual(["magic"]);

    // L6 cannot pick opposite-alignment DR (requires L10+)
    const inq6BadAlign = pipeline.prepare({
      actorId: "inq-6-bad-align",
      rulesetVariant: "paizo_1pp",
      rules: resiliency.rules,
      baseRollContext: emptyRollContext(),
      classes: { inquisitor: 6 },
      level: 6,
      bab: 4,
      rollOptionToggles: { "self:judgment:resiliency": "chaotic" },
    });
    expect(inq6BadAlign.stage3.defenses.dr).toEqual([]);

    // Smiting L5 vs L6 vs L10 boundaries (L1 magic, L6 alignment, L10 adamantine)
    const smiting = mustEntryById("BNP9ZzsT0hEy2V31");
    const smite5 = pipeline.prepare({
      actorId: "inq-smite-5",
      rulesetVariant: "paizo_1pp",
      rules: smiting.rules,
      baseRollContext: emptyRollContext(),
      classes: { inquisitor: 5 },
      level: 5,
      bab: 3,
      rollOptionToggles: { "self:judgment:smiting": true },
    });
    expect(smite5.stage3.totals.get("attack-bypass-dr-magic")).toBe(1);
    expect(smite5.stage3.totals.get("attack-bypass-dr-aligned") ?? 0).toBe(0);
    expect(smite5.stage3.totals.get("attack-bypass-dr-adamantine") ?? 0).toBe(0);

    const smite6 = pipeline.prepare({
      actorId: "inq-smite-6",
      rulesetVariant: "paizo_1pp",
      rules: smiting.rules,
      baseRollContext: emptyRollContext(),
      classes: { inquisitor: 6 },
      level: 6,
      bab: 4,
      rollOptionToggles: { "self:judgment:smiting": true },
    });
    expect(smite6.stage3.totals.get("attack-bypass-dr-magic")).toBe(1);
    expect(smite6.stage3.totals.get("attack-bypass-dr-aligned")).toBe(1);
    expect(smite6.stage3.totals.get("attack-bypass-dr-adamantine") ?? 0).toBe(0);

    // L10 boundary: doubled crit-confirm (+6), ac-crit-confirm (+6), saves vs poison (+6), DR switches to chosen alignment, Smiting gains adamantine
    const inq10 = pipeline.prepare({
      actorId: "inq-10",
      rulesetVariant: "paizo_1pp",
      rules: [...allRules, ...smiting.rules],
      baseRollContext: emptyRollContext(),
      baseSaves: { fort: 7, ref: 3, will: 7 },
      classes: { inquisitor: 10 },
      level: 10,
      bab: 7,
      rollOptionToggles: {
        "self:judgment:justice": true,
        "self:judgment:protection": true,
        "self:judgment:purity": true,
        "self:judgment:resiliency": "chaotic",
        "self:judgment:smiting": true,
      },
    });
    expect(inq10.stage3.totals.get("crit-confirm")).toBe(6);
    expect(inq10.stage3.totals.get("ac-crit-confirm")).toBe(6);
    expect(inq10.stage3.defenses.dr.length).toBe(1);
    expect(inq10.stage3.defenses.dr[0]?.value).toBe(3);
    expect(inq10.stage3.defenses.dr[0]?.bypassTraits).toEqual(["chaotic"]);
    expect(inq10.stage3.totals.get("attack-bypass-dr-magic")).toBe(1);
    expect(inq10.stage3.totals.get("attack-bypass-dr-aligned")).toBe(1);
    expect(inq10.stage3.totals.get("attack-bypass-dr-adamantine")).toBe(1);
    const vsPoison = evaluateRollContext(inq10, "save", ["source:poison"]);
    expect(vsPoison.modifiers.get("fort")).toBe(6);
    expect(vsPoison.modifiers.get("ref")).toBe(6);
    expect(vsPoison.modifiers.get("will")).toBe(6);
  });

  it("executes curated Swashbuckler subfolder Deeds (Initiative, Dodging Panache, Menacing Swordplay, Evasive)", () => {
    const swaInit = mustEntryById("3ckhIMVoW97itujC");
    const dodging = mustEntryById("itRpFgpHNpJnjz0p");
    const menacing = mustEntryById("GpKn2Soo0Etttd3R");
    const evasive = mustEntryById("4GS5Ub6AilRW3pU9");

    // Panache = 0 -> Initiative +0, Dodging Panache AC +0 & reaction blocked, Evasive skipped, Menacing blocked
    const noPanache = pipeline.prepare({
      actorId: "swa-no-panache",
      rulesetVariant: "paizo_1pp",
      rules: [...swaInit.rules, ...dodging.rules, ...menacing.rules, ...evasive.rules],
      baseRollContext: emptyRollContext([], { "self:panache": 0 }),
      baseAbilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 16 },
      classes: { swashbuckler: 11 },
      level: 11,
      bab: 11,
      rollOptionToggles: { "self:deed:dodging-panache": true },
    });
    expect(noPanache.stage3.totals.get("init") ?? 0).toBe(0);
    expect(noPanache.stage4.derived.ac.normal).toBe(13); // 10 + 3(Dex) only; 0 panache blocks Dodging Panache
    expect(
      evaluateRollContext(noPanache, "defense", { event: "on-attack-roll" }).actionTriggers,
    ).toEqual([]);
    expect(noPanache.stage1.grantedItems.filter((g) => g.skippedReason === null)).toEqual([]);
    expect(
      evaluateRollContext(noPanache, "attack", {
        event: "on-hit",
        weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
      }).actionTriggers,
    ).toEqual([]);

    // Panache = 2, light armor -> Init +2, Dodging Panache +3 dodge AC, Evasive grants 3 features, Rapier triggers Menacing
    const active = pipeline.prepare({
      actorId: "swa-active",
      rulesetVariant: "paizo_1pp",
      rules: [...swaInit.rules, ...dodging.rules, ...menacing.rules, ...evasive.rules],
      baseRollContext: emptyRollContext([], { "self:panache": 2 }),
      baseAbilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 16 },
      classes: { swashbuckler: 11 },
      level: 11,
      bab: 11,
      rollOptionToggles: { "self:deed:dodging-panache": true },
    });
    expect(active.stage3.totals.get("init")).toBe(2);
    expect(active.stage4.derived.ac.normal).toBe(16); // 10 + 3(Dex) + 3(Cha dodge)
    expect(active.stage1.grantedItems.filter((g) => g.skippedReason === null).length).toBe(3);

    const rapierHit = evaluateRollContext(active, "attack", {
      event: "on-hit",
      weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
    });
    expect(rapierHit.actionTriggers.map((t) => t.label)).toEqual([
      "Menacing Swordplay (Swift Demoralize)",
    ]);

    const bowHit = evaluateRollContext(active, "attack", {
      event: "on-hit",
      weapon: { isMelee: false, handedness: "2h", damageTypes: ["piercing"] },
    });
    expect(bowHit.actionTriggers).toEqual([]);

    // Heavy armor blocks Dodging Panache AC bonus
    const heavy = pipeline.prepare({
      actorId: "swa-heavy",
      rulesetVariant: "paizo_1pp",
      rules: dodging.rules,
      baseRollContext: emptyRollContext(["self:armor:heavy"], { "self:panache": 2 }),
      baseAbilities: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 16 },
      classes: { swashbuckler: 5 },
      level: 5,
      bab: 5,
      rollOptionToggles: { "self:deed:dodging-panache": true },
    });
    expect(heavy.stage4.derived.ac.normal).toBe(13); // 10 + 3(Dex) only
    expect(
      evaluateRollContext(active, "defense", { event: "on-attack-roll" }).actionTriggers.map(
        (t) => t.actionCost,
      ),
    ).toEqual(["immediate"]);
  });

  it("executes curated Unchained Monk Style Strikes (Flying Kick, Defensive Spin, Leg Sweep, Shattering Punch)", () => {
    const flyingKick = mustEntryById("pPXZX0giw2dZHQRr");
    const defensiveSpin = mustEntryById("BjYCnQAOGPsT7Y4P");
    const legSweep = mustEntryById("lH7wU4npB9phIUyD");
    const shattering = mustEntryById("7hBNgSsYXUjx0G1C");

    const rules = [
      ...flyingKick.rules,
      ...defensiveSpin.rules,
      ...legSweep.rules,
      ...shattering.rules,
    ];

    const noFlurry = pipeline.prepare({
      actorId: "ucmonk-no-flurry",
      rulesetVariant: "paizo_1pp",
      rules,
      baseRollContext: emptyRollContext(),
      classes: { unchained_monk: 9 },
      level: 9,
      bab: 9,
      rollOptionToggles: { "self:style-strike:flying-kick": true },
    });
    expect(noFlurry.stage3.totals.get("speed:flying-kick") ?? 0).toBe(0);

    const active = pipeline.prepare({
      actorId: "ucmonk-style",
      rulesetVariant: "paizo_1pp",
      rules,
      baseRollContext: emptyRollContext(["self:mode:flurry"]),
      classes: { unchained_monk: 9 },
      level: 9,
      bab: 9,
      rollOptionToggles: {
        "self:style-strike:flying-kick": true,
        "self:style-strike:defensive-spin": true,
        "self:style-strike:leg-sweep": true,
        "self:style-strike:shattering-punch": true,
      },
    });
    expect(active.stage3.totals.get("speed:flying-kick")).toBe(30);
    // Situational attack:style-strike-hit bonus stays deferred out of base AC and applies at roll time
    const noHitSpin = evaluateRollContext(active, "defense", []);
    expect(noHitSpin.modifiers.get("ac-normal") ?? 0).toBe(0);
    const hitSpin = evaluateRollContext(active, "defense", ["attack:style-strike-hit"]);
    expect(hitSpin.modifiers.get("ac-normal")).toBe(4);
    expect(active.stage3.totals.get("attack-bypass-dr-all")).toBe(1);
    const sweepHit = evaluateRollContext(active, "attack", { event: "on-hit" });
    expect(sweepHit.actionTriggers.some((t) => t.outcome.kind === "free-maneuver")).toBe(true);
  });

  it("executes curated Wizard School, Sorcerer Bloodlines, Travel Domain, and compiled Protection Domain grants/bonuses", () => {
    const divination = mustEntryById("ctFPHquS2GydVoZV");
    const draconic = mustEntryById("HW0ddoaMHSRjyewo");
    const arcane = mustEntryById("Y926YHNobEojovx4");
    const travel = mustEntryById("7a930CN37xb968mP");
    const protectionDom = mustEntryById("nO0zMK4hEqV4QHwz");

    // Divination School at L5 grants L1 powers only (skips L8 Scrying Adept)
    const wiz5 = pipeline.prepare({
      actorId: "wiz-div-5",
      rulesetVariant: "paizo_1pp",
      rules: divination.rules,
      baseRollContext: emptyRollContext(),
      classes: { wizard: 5 },
      level: 5,
      bab: 2,
    });
    const wizGranted = wiz5.stage1.grantedItems
      .filter((g) => g.skippedReason === null)
      .map((g) => g.uuid);
    expect(wizGranted).toContain("Compendium.pf1-next.class-abilities.S0CoHzJwn5NlgQU9"); // Forewarned
    expect(wizGranted).not.toContain("Compendium.pf1-next.class-abilities.ID7tKA56K3gOoWBM"); // Scrying Adept (L8)

    // Draconic Bloodline at L5 grants Claws + Dragon Resistances (skips L9 Breath Weapon)
    const sor5 = pipeline.prepare({
      actorId: "sor-dra-5",
      rulesetVariant: "paizo_1pp",
      rules: draconic.rules,
      baseRollContext: emptyRollContext(),
      classes: { sorcerer: 5 },
      level: 5,
      bab: 2,
    });
    const sorGranted = sor5.stage1.grantedItems
      .filter((g) => g.skippedReason === null)
      .map((g) => g.uuid);
    expect(sorGranted).toContain("Compendium.pf1-next.class-abilities.CEjHiIRIDWGrJjMX");
    expect(sorGranted).toContain("Compendium.pf1-next.class-abilities.zRjCUXkADqaG0hXj");
    expect(sorGranted).not.toContain("Compendium.pf1-next.class-abilities.VH05vtasBdGaUaju");

    // Arcane Bloodline at L3 grants Arcane Bond + Metamagic Adept
    const arc3 = pipeline.prepare({
      actorId: "sor-arc-3",
      rulesetVariant: "paizo_1pp",
      rules: arcane.rules,
      baseRollContext: emptyRollContext(),
      classes: { sorcerer: 3 },
      level: 3,
      bab: 1,
    });
    expect(arc3.stage1.grantedItems.filter((g) => g.skippedReason === null).length).toBe(2);

    // Travel Domain gives +10 land speed + Agile Feet (skips L8 Dimensional Hop at L5)
    const clerTravel = pipeline.prepare({
      actorId: "cleric-travel-5",
      rulesetVariant: "paizo_1pp",
      rules: travel.rules,
      baseRollContext: emptyRollContext(),
      classes: { cleric: 5 },
      level: 5,
      bab: 3,
    });
    expect(clerTravel.stage3.totals.get("speed:land")).toBe(10);
    const travelGranted = clerTravel.stage1.grantedItems
      .filter((g) => g.skippedReason === null)
      .map((g) => g.uuid);
    expect(travelGranted).toContain("Compendium.pf1-next.class-abilities.Rjh7zvCZr2BEgioo");
    expect(travelGranted).not.toContain("Compendium.pf1-next.class-abilities.fkjS3pJidUdLWsFF");

    // Compiled Protection Domain (structured YAML change + supplement links) gives +2 resistance to all saves at L5 and does NOT stack with Cloak of Resistance +2
    expect(protectionDom.source).toBe("compiled");
    const clerProt = pipeline.prepare({
      actorId: "cleric-prot-5",
      rulesetVariant: "paizo_1pp",
      rules: [
        ...protectionDom.rules,
        {
          key: "FlatModifier",
          id: "cloak-of-res-2",
          label: "Cloak of Resistance +2",
          sourceTag: "item:cloak-of-resistance",
          selector: "all-saves",
          value: 2,
          bonusType: "resistance",
        },
      ],
      baseRollContext: emptyRollContext(),
      baseSaves: { fort: 4, ref: 1, will: 4 },
      classes: { cleric: 5 },
      level: 5,
      bab: 3,
    });
    expect(clerProt.stage4.derived.saves.fort).toBe(6); // 4 + max(2, 2) = 6, NOT 8
    expect(clerProt.stage4.derived.saves.will).toBe(6);

    // CA-C6-02: Fey Bloodline grants Laughing Touch at L1 and Woodland Stride at L3 (CRB p. 76)
    const fey = mustEntryById("VZ2jTGlF8JwmvJfz");
    const fey1 = pipeline.prepare({
      actorId: "sor-fey-1",
      rulesetVariant: "paizo_1pp",
      rules: fey.rules,
      baseRollContext: emptyRollContext(),
      classes: { sorcerer: 1 },
      level: 1,
      bab: 0,
    }).stage1.grantedItems.filter((g) => g.skippedReason === null).map((g) => g.uuid);
    expect(fey1).toContain("Compendium.pf1-next.class-abilities.rmvMcgMGQT2fzoQf");
    expect(fey1).not.toContain("Compendium.pf1-next.class-abilities.5iXq1igb1Cq0qobT");

    const fey3 = pipeline.prepare({
      actorId: "sor-fey-3",
      rulesetVariant: "paizo_1pp",
      rules: fey.rules,
      baseRollContext: emptyRollContext(),
      classes: { sorcerer: 3 },
      level: 3,
      bab: 1,
    }).stage1.grantedItems.filter((g) => g.skippedReason === null).map((g) => g.uuid);
    expect(fey3).toContain("Compendium.pf1-next.class-abilities.rmvMcgMGQT2fzoQf");
    expect(fey3).toContain("Compendium.pf1-next.class-abilities.5iXq1igb1Cq0qobT");

    // CA-C6-01: Structural containers (abilityType: null) survive AMF while (Su) abilities like Judgment: Destruction are suppressed
    const destruction = mustEntryById("LaSR2WkVuqgG1C6L");
    const inAmf = pipeline.prepare({
      actorId: "amf-check",
      rulesetVariant: "paizo_1pp",
      items: [
        { id: travel.id, name: travel.name, abilityType: travel.abilityType ?? undefined, rules: travel.rules },
        { id: draconic.id, name: draconic.name, abilityType: draconic.abilityType ?? undefined, rules: draconic.rules },
        { id: destruction.id, name: destruction.name, abilityType: destruction.abilityType ?? undefined, rules: destruction.rules },
      ],
      rules: [],
      baseRollContext: emptyRollContext(),
      classes: { cleric: 5, sorcerer: 5, inquisitor: 6 },
      level: 16,
      bab: 10,
      inAntimagicField: true,
      rollOptionToggles: { "self:judgment:destruction": true },
    });
    expect(inAmf.stage3.totals.get("speed:land")).toBe(10);
    const amfGranted = inAmf.stage1.grantedItems
      .filter((g) => g.skippedReason === null)
      .map((g) => g.uuid);
    expect(amfGranted).toContain("Compendium.pf1-next.class-abilities.zRjCUXkADqaG0hXj"); // Dragon Resistances (Ex)
    expect(amfGranted).toContain("Compendium.pf1-next.class-abilities.Rjh7zvCZr2BEgioo"); // Travel Agile Feet
    expect(inAmf.stage3.totals.get("melee-damage") ?? 0).toBe(0); // Judgment: Destruction (Su) suppressed in AMF
  });
});
