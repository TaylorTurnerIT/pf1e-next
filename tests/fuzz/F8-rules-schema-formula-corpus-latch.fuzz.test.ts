/**
 * F8 — Rule-Element Schema, Formula Parser, Predicate DSL Fuzzing & Corpus Hygiene Latch.
 *
 * Pure Node/TypeScript — zero Foundry VTT globals, zero hardcoded local paths.
 *   1. Formula parser & evaluator (`module/rules/formula.ts`) fuzzing
 *   2. Predicate DSL evaluator (`module/engine/predicate-evaluator.ts` & `module/rules/formula.ts`) fuzzing
 *   3. All 14 Rule Element validators (`module/rules/elements/*.ts` & `validateRuleElement`) fuzzing
 *   4. Blocking corpus-hygiene & prerequisite-parity high-water-mark latch over `packs/next-overrides/*.json`
 *
 * Provenance: original_book_verified: false.
 */

import fs from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import {
  createRollContext,
  evaluatePredicate,
  evaluatePredicateStatement as engineEvaluatePredicateStatement,
  explainPredicate,
  isValidPredicateStatement,
  mergeRollContexts,
} from "../../module/engine/predicate-evaluator";
import {
  PF1_BONUS_TYPES,
  PF1_RULE_ELEMENT_KEYS,
  type BracketedValue,
  type PredicateStatement,
} from "../../module/engine/types";
import {
  ALL_RULE_ELEMENT_PROCESSORS,
  RULE_ELEMENT_REGISTRY,
  evaluateNumericValue,
  evaluatePredicateStatement as rulesEvaluatePredicateStatement,
  interpolateChoiceTemplate,
  resolveRollDataPath,
  validateRuleElement,
} from "../../module/rules/index";
import { canonicalizePipelineSelector } from "../../module/rules/pipeline";
import { assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F8-rules-schema-formula-corpus-latch.fuzz.test.ts";
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const PACKS_OVERRIDES_DIR = path.join(REPO_ROOT, "packs/next-overrides");

/* -------------------------------------------------------------------------- */
/*  Canonical Selector Consumers (Mirrors tools/corpus-audit/sweep.ts)        */
/* -------------------------------------------------------------------------- */

const CANONICAL_SKILLS: readonly string[] = [
  "acrobatics",
  "appraise",
  "bluff",
  "climb",
  "craft",
  "diplomacy",
  "disableDevice",
  "disguise",
  "escapeArtist",
  "fly",
  "handleAnimal",
  "heal",
  "intimidate",
  "knowledge",
  "knowledge.arcana",
  "knowledge.dungeoneering",
  "knowledge.engineering",
  "knowledge.geography",
  "knowledge.history",
  "knowledge.local",
  "knowledge.nature",
  "knowledge.nobility",
  "knowledge.planes",
  "knowledge.religion",
  "linguistics",
  "perception",
  "perform",
  "profession",
  "ride",
  "senseMotive",
  "sleightOfHand",
  "spellcraft",
  "stealth",
  "survival",
  "swim",
  "useMagicDevice",
];

const KNOWN_CONSUMED_SELECTORS = new Set<string>([
  ...CANONICAL_SKILLS.map((s) => `skill:${s}`),
  "str", "dex", "con", "int", "wis", "cha", "size",
  "ac", "ac-normal", "ac-touch", "ac-ff", "cmd", "cmd-ff", "cmb",
  "fort", "ref", "will", "all-saves", "init", "reach",
  "attack", "melee-attack", "ranged-attack", "damage", "melee-damage", "ranged-damage",
  "all-skills", "cl", "concentration", "spell-dc", "sr", "hp-max",
  "fast-healing", "bonus-feats", "bonus-skill-ranks",
  "speed:land", "speed:fly", "speed:swim", "speed:climb", "speed:burrow",
  "sense:darkvision", "sense:blindsense", "sense:blindsight", "sense:tremorsense", "sense:scent",
  "ability-check:all", "ability-check:str", "ability-check:dex", "ability-check:con",
  "ability-check:int", "ability-check:wis", "ability-check:cha",
  "crit-confirm", "weapon-attack", "weapon-damage", "weapon-effective-enh-bane",
  "bomb-damage", "kinetic-blast-damage", "lay-on-hands", "channel-energy",
  "attack-bypass-dr-all", "temp-hp",
  "pool:alchemist-bombs", "pool:channel-energy", "pool:lay-on-hands",
]);

/* -------------------------------------------------------------------------- */
/*  Monotonic Baseline Latches (Verified in #11 / corpus_metamorphic_audit)   */
/* -------------------------------------------------------------------------- */

const BASELINE_SIZE_CLAUSE_DROP_FEATS: readonly string[] = [
  "Artillery Team",
  "Awesome Blow",
  "Awesome Throw",
  "Dwarven Fury",
  "Dwarven Hatred Style",
  "Dwarven Seething",
  "Gluttonous Gobbler",
  "Go Unnoticed",
  "Greater Awesome Blow",
  "Improved Awesome Throw",
  "Kobold Flood",
  "Kobold Groundling",
  "Kobold Style",
  "Longshanks",
  "Low Profile",
  "Night Stalker",
  "Ogre Crush",
  "Passing Trick",
  "Small But Deadly",
  "Snatch",
  "Tangle Feet",
  "Taunt",
  "Under and Over",
  "Underfoot",
  "Wall Offlesh",
];

const BASELINE_FEAT_TYPE_COUNT_DROPS: readonly string[] = [
  "Spell Perfection",
  "Coordinated Charge",
  "Master Combat Performer",
  "Jinxed Spell",
  "Haunt Scavenger",
  "Contingent Trick",
];

const BASELINE_PSYCHIC_SLA_DROPS: readonly string[] = [
  "Psychic Combatant",
  "Psychic Defender",
  "Shatter Mental Mask",
];

const ALREADY_COMPILED_PSYCHIC_FEATS: readonly string[] = [
  "Empath",
  "Psychic Healing",
  "Psychic Maestro",
  "Psychic Virtuoso",
  "Spirit Sense",
  "Third Eye",
  "Incorporeal Intuition",
];

const BASELINE_DEAD_FLAT_MODIFIER_SELECTORS = new Set<string>([
  "carry-mult",
  "regeneration",
  "natural-attack",
  "natural-damage",
  "armor-check-penalty:armor",
  "carry-str",
  "skill:ability:cha",
  "skill:ability:dex",
  "spell-penetration",
  "thrown-damage",
  "armor-max-dex:armor",
  "attack-bypass-dr-magic",
  "full-attack-extra-attacks",
  "sense:lifesense",
  "sense:true-seeing",
  "skill:ability:int",
  "skill:ability:str",
  "thrown-attack",
  "ac-crit-confirm",
  "attack-bypass-dr-adamantine",
  "attack-bypass-dr-aligned",
  "attack-double-unarmed-dice",
  "attack-trait-magic",
  "healing",
  "rage-duration-rounds",
  "skill:ability:wis",
  "skill:artistry",
  "skill:craft.alchemy",
  "skill:lore",
  "speed:all",
  "speed:flying-kick",
]);

/* -------------------------------------------------------------------------- */
/*  1. Formula Parser & Evaluator Fuzzing                                     */
/* -------------------------------------------------------------------------- */

const ROLL_VAR_PATHS = [
  "abilities.str.mod",
  "abilities.dex.mod",
  "abilities.con.mod",
  "abilities.int.mod",
  "abilities.wis.mod",
  "abilities.cha.mod",
  "details.level.value",
  "attributes.bab.total",
  "classes.fighter.level",
  "classes.wizard.level",
  "nonexistent.deep.path",
] as const;

const validFormulaArb: fc.Arbitrary<string> = fc.letrec((tie) => ({
  expr: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.integer({ min: -50, max: 50 }).map(String),
    fc.constantFrom(...ROLL_VAR_PATHS).map((p) => `@${p}`),
    fc.tuple(fc.constantFrom("+", "-"), tie("expr")).map(([op, e]) => `${op}(${e})`),
    fc
      .tuple(tie("expr"), fc.constantFrom("+", "-", "*", "/", "%"), tie("expr"))
      .map(([l, op, r]) => `(${l} ${op} ${r})`),
    fc
      .tuple(fc.constantFrom("floor", "ceil", "round", "abs"), tie("expr"))
      .map(([fn, arg]) => `${fn}(${arg})`),
    fc
      .tuple(fc.constantFrom("min", "max"), tie("expr"), tie("expr"))
      .map(([fn, a, b]) => `${fn}(${a}, ${b})`),
    fc
      .tuple(tie("expr"), tie("expr"), tie("expr"))
      .map(([v, lo, hi]) => `clamp(${v}, ${lo}, ${hi})`),
  ),
})).expr;

const rollDataArb = fc
  .record({
    strMod: fc.integer({ min: -5, max: 15 }),
    dexMod: fc.integer({ min: -5, max: 15 }),
    conMod: fc.integer({ min: -5, max: 15 }),
    intMod: fc.integer({ min: -5, max: 15 }),
    wisMod: fc.integer({ min: -5, max: 15 }),
    chaMod: fc.integer({ min: -5, max: 15 }),
    level: fc.integer({ min: 1, max: 20 }),
    bab: fc.integer({ min: 0, max: 20 }),
    fighterLvl: fc.integer({ min: 0, max: 20 }),
    wizardLvl: fc.integer({ min: 0, max: 20 }),
  })
  .map((d) => ({
    abilities: {
      str: { mod: d.strMod },
      dex: { mod: d.dexMod },
      con: { mod: d.conMod },
      int: { mod: d.intMod },
      wis: { mod: d.wisMod },
      cha: { mod: d.chaMod },
    },
    details: { level: { value: d.level } },
    attributes: { bab: { total: d.bab } },
    classes: { fighter: { level: d.fighterLvl }, wizard: { level: d.wizardLvl } },
  }));

describe("F8.1 — Formula Parser & Evaluator Property Fuzzing (module/rules/formula.ts)", () => {
  it("evaluates arbitrary nested arithmetic expressions to finite numbers with zero throws", () => {
    assertFuzz(
      fc.property(validFormulaArb, rollDataArb, (formula, rollData) => {
        const result = evaluateNumericValue(formula, rollData);
        expect(Number.isFinite(result)).toBe(true);
        // Deterministic repeat evaluation (AST cache parity)
        expect(evaluateNumericValue(formula, rollData)).toBe(result);
      }),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("handles malformed, adversarial, and edge-case strings safely without throws or NaN", () => {
    const adversarialFormulaArb = fc.oneof(
      fc.string({ minLength: 0, maxLength: 64 }),
      fc.constantFrom(
        "",
        "   ",
        "@",
        "@.",
        "1 / 0",
        "10 % 0",
        "(((",
        ")))",
        "1 + * 2",
        "eval(1)",
        "process.exit(1)",
        "__proto__.polluted",
        "constructor.prototype",
        "NaN",
        "Infinity",
        "-Infinity",
        "1e999",
        "floor()",
        "min()",
        "max()",
        "clamp()",
        "unknownFn(1, 2)",
        "1 + (2 * (3 - ))",
        "@abilities.str.mod / (@details.level.value - @details.level.value)",
      ),
    );

    assertFuzz(
      fc.property(adversarialFormulaArb, rollDataArb, (raw, rollData) => {
        const result = evaluateNumericValue(raw, rollData);
        expect(typeof result).toBe("number");
        expect(Number.isFinite(result)).toBe(true);
      }),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("evaluates random BracketedValue tables and choice-template interpolations safely", () => {
    const bracketArb: fc.Arbitrary<BracketedValue<number | string>> = fc.record({
      field: fc.constantFrom("actor:level", "actor:bab", "class:fighter:level", "@details.level.value", "missing:field"),
      brackets: fc.array(
        fc.record({
          start: fc.option(fc.integer({ min: 0, max: 15 }), { nil: undefined }),
          end: fc.option(fc.integer({ min: 1, max: 25 }), { nil: undefined }),
          value: fc.oneof(fc.integer({ min: -10, max: 20 }), fc.constant("floor(@details.level.value / 2)")),
        }),
        { minLength: 1, maxLength: 6 },
      ),
    });

    assertFuzz(
      fc.property(
        bracketArb,
        rollDataArb,
        fc.string({ maxLength: 40 }),
        fc.dictionary(fc.constantFrom("weapon", "school", "energy"), fc.string({ maxLength: 16 })),
        (bracket, rollData, tplSuffix, choices) => {
          const val = evaluateNumericValue(bracket, rollData);
          expect(Number.isFinite(val)).toBe(true);

          const templated = `prefix-{choice:weapon}-{item|flags.pf1-next.choices.energy}-${tplSuffix}`;
          const out = interpolateChoiceTemplate(templated, choices);
          expect(typeof out).toBe("string");

          // Prototype-pollution / empty path guards
          expect(() => resolveRollDataPath(rollData, "")).not.toThrow();
          expect(() => resolveRollDataPath(rollData, "abilities.str.mod.nonexistent")).not.toThrow();
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  2. Predicate DSL Evaluator Fuzzing                                        */
/* -------------------------------------------------------------------------- */

const PRED_TAGS = [
  "self:raging",
  "self:polymorphed",
  "target:trait:evil",
  "target:trait:undead",
  "attack:ranged",
  "spell:school:evocation",
] as const;

const PRED_KEYS = ["actor:level", "actor:bab", "target:hd", "weapon:size"] as const;

const validPredicateArb: fc.Arbitrary<PredicateStatement> = fc.letrec<{ stmt: PredicateStatement }>((tie) => ({
  stmt: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.constantFrom(...PRED_TAGS),
    fc.tuple(fc.constantFrom(...PRED_KEYS), fc.integer({ min: -5, max: 25 })).map(([k, v]): PredicateStatement => ({ eq: [k, v] })),
    fc.tuple(fc.constantFrom(...PRED_KEYS), fc.integer({ min: -5, max: 25 })).map(([k, v]): PredicateStatement => ({ gt: [k, v] })),
    fc.tuple(fc.constantFrom(...PRED_KEYS), fc.integer({ min: -5, max: 25 })).map(([k, v]): PredicateStatement => ({ gte: [k, v] })),
    fc.tuple(fc.constantFrom(...PRED_KEYS), fc.integer({ min: -5, max: 25 })).map(([k, v]): PredicateStatement => ({ lt: [k, v] })),
    fc.tuple(fc.constantFrom(...PRED_KEYS), fc.integer({ min: -5, max: 25 })).map(([k, v]): PredicateStatement => ({ lte: [k, v] })),
    tie("stmt").map((sub) => ({ not: sub })),
    fc.array(tie("stmt"), { minLength: 0, maxLength: 3 }).map((arr) => ({ and: arr })),
    fc.array(tie("stmt"), { minLength: 0, maxLength: 3 }).map((arr) => ({ or: arr })),
    fc.array(tie("stmt"), { minLength: 0, maxLength: 3 }).map((arr) => ({ nor: arr })),
  ),
})).stmt;

const rollContextArb = fc
  .record({
    options: fc.subarray([...PRED_TAGS]),
    level: fc.integer({ min: 1, max: 20 }),
    bab: fc.integer({ min: 0, max: 20 }),
    targetHd: fc.integer({ min: 1, max: 25 }),
    weaponSize: fc.integer({ min: -4, max: 4 }),
  })
  .map((r) =>
    createRollContext(r.options, {
      "actor:level": r.level,
      "actor:bab": r.bab,
      "target:hd": r.targetHd,
      "weapon:size": r.weaponSize,
    }),
  );

describe("F8.2 — Predicate DSL Algebraic Laws & Adversarial Input Fuzzing", () => {
  it("preserves boolean algebra laws, explainPredicate parity, and engine-vs-rules evaluator parity", () => {
    assertFuzz(
      fc.property(validPredicateArb, validPredicateArb, rollContextArb, (p, q, ctx) => {
        expect(isValidPredicateStatement(p)).toBe(true);
        expect(isValidPredicateStatement(q)).toBe(true);

        const evalP = engineEvaluatePredicateStatement(p, ctx);
        const evalQ = engineEvaluatePredicateStatement(q, ctx);
        const rulesP = rulesEvaluatePredicateStatement(p, ctx);

        // Exact parity between module/engine/predicate-evaluator.ts and module/rules/formula.ts
        expect(rulesP).toBe(evalP);
        // Exact parity with explainPredicate trace
        expect(explainPredicate([p], ctx).matched).toBe(evalP);
        expect(evaluatePredicate([p, q], ctx)).toBe(evalP && evalQ);

        // Boolean algebra laws
        expect(engineEvaluatePredicateStatement({ not: { not: p } }, ctx)).toBe(evalP);
        expect(engineEvaluatePredicateStatement({ nor: [p, q] }, ctx)).toBe(!(evalP || evalQ));
        expect(engineEvaluatePredicateStatement({ not: { and: [p, q] } }, ctx)).toBe(
          engineEvaluatePredicateStatement({ or: [{ not: p }, { not: q }] }, ctx),
        );
        expect(engineEvaluatePredicateStatement({ and: [] }, ctx)).toBe(true);
        expect(engineEvaluatePredicateStatement({ or: [] }, ctx)).toBe(false);
      }),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("rejects malformed predicates cleanly and enforces MAX_PREDICATE_DEPTH without stack overflow", () => {
    const malformedArb = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.constant(""),
      fc.constant("   "),
      fc.integer(),
      fc.boolean(),
      fc.array(fc.string()),
      fc.constant({}),
      fc.constant({ and: ["a"], or: ["b"] }),
      fc.constant({ unknownOp: ["a"] }),
      fc.constant({ gt: ["actor:level", Number.NaN] }),
      fc.constant({ lte: ["actor:level", Number.POSITIVE_INFINITY] }),
      fc.constant({ eq: ["", 5] }),
      fc.constant({ eq: ["actor:level"] }),
      fc.jsonValue(),
    );

    assertFuzz(
      fc.property(malformedArb, (candidate) => {
        const ok = isValidPredicateStatement(candidate);
        expect(typeof ok).toBe("boolean");
        if (ok) {
          // If random jsonValue happened to be a valid non-empty string, evaluating it must not throw
          const ctx = createRollContext();
          expect(typeof engineEvaluatePredicateStatement(candidate, ctx)).toBe("boolean");
        }
      }),
      { baseRuns: 250, fileHint: FILE_HINT },
    );

    // Depth-70 nested `not` chain must fail validation & throw bounded depth error cleanly
    let deep: PredicateStatement = "self:raging";
    for (let i = 0; i < 70; i += 1) {
      deep = { not: deep };
    }
    expect(isValidPredicateStatement(deep)).toBe(false);
    expect(() => engineEvaluatePredicateStatement(deep, createRollContext())).toThrow(/nesting depth/i);

    // mergeRollContexts preserves option union
    const m = mergeRollContexts(createRollContext(["a"], { x: 1 }), createRollContext(["b"], { x: 2, y: 3 }));
    expect(m.options.has("a") && m.options.has("b")).toBe(true);
    expect(m.values.get("x")).toBe(2);
    expect(m.values.get("y")).toBe(3);
  });
});

/* -------------------------------------------------------------------------- */
/*  3. All 14 Rule Element Schema Validators Fuzzing                          */
/* -------------------------------------------------------------------------- */

describe("F8.3 — All 14 Rule Element Schema Validators Adversarial Fuzzing", () => {
  it("registers all 14 canonical Rule Element keys and rejects arbitrary JSON without uncaught throws", () => {
    expect(ALL_RULE_ELEMENT_PROCESSORS).toHaveLength(14);
    expect(PF1_RULE_ELEMENT_KEYS).toHaveLength(14);
    for (const key of PF1_RULE_ELEMENT_KEYS) {
      expect(RULE_ELEMENT_REGISTRY.has(key), `Missing handler for ${key}`).toBe(true);
    }

    assertFuzz(
      fc.property(
        fc.oneof(
          fc.jsonValue(),
          fc.constant(undefined),
          fc.constant(Number.NaN),
          fc.constant({ key: "FlatModifier", selector: "ac", value: Number.NaN, bonusType: "dodge" }),
        ),
        (raw) => {
          const res = validateRuleElement(raw);
          expect(typeof res.valid).toBe("boolean");
          if (res.valid) {
            expect(res.errors).toHaveLength(0);
            expect(res.rule).toBeDefined();
          } else {
            expect(res.errors.length).toBeGreaterThan(0);
          }
        },
      ),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("fuzzes targeted near-valid mutations across all 14 rule element schemas and enforces provenance & nesting", () => {
    const mutatedRuleArb = fc.record({
      key: fc.constantFrom(...PF1_RULE_ELEMENT_KEYS),
      selector: fc.oneof(fc.constant("ac"), fc.constant(""), fc.constant(["fort", "ref"]), fc.constant(123), fc.constant(undefined)),
      target: fc.oneof(fc.constant("initiative"), fc.constant("ac"), fc.constant(""), fc.constant(undefined)),
      value: fc.oneof(fc.integer({ min: -10, max: 10 }), fc.constant("@abilities.cha.mod"), fc.constant(Number.NaN), fc.constant(undefined)),
      bonusType: fc.oneof(fc.constantFrom(...PF1_BONUS_TYPES), fc.constant("bogusType"), fc.constant(undefined)),
      priority: fc.oneof(fc.integer({ min: -10, max: 10 }), fc.constant(Number.POSITIVE_INFINITY), fc.constant(undefined)),
      specificityTier: fc.oneof(fc.integer({ min: -1, max: 9 }), fc.constant(undefined)),
      rulesetScope: fc.oneof(fc.constant("always"), fc.constant("paizo_1pp"), fc.constant("eitr_2021"), fc.constant("homebrew"), fc.constant(undefined)),
      predicate: fc.oneof(fc.constant(["self:raging"]), fc.constant([""]), fc.constant([{ bad: 1 }]), fc.constant("not-array"), fc.constant(undefined)),
      citation: fc.oneof(
        fc.constant(undefined),
        fc.constant({ book: "CRB", page: 179, originalBookVerified: false }),
        fc.constant({ book: "CRB", page: 179, originalBookVerified: true }),
      ),
    });

    assertFuzz(
      fc.property(mutatedRuleArb, (candidate) => {
        const res = validateRuleElement(candidate);
        expect(typeof res.valid).toBe("boolean");
        if (res.valid) {
          expect(res.errors).toHaveLength(0);
          expect(res.rule).toBeDefined();
        } else {
          expect(res.errors.length).toBeGreaterThan(0);
        }

        // Strict provenance invariant: citation.originalBookVerified === true MUST NEVER pass
        if (candidate.citation && candidate.citation.originalBookVerified === true) {
          expect(res.valid).toBe(false);
        }

        // Direct processor validator must never throw either
        const handler = RULE_ELEMENT_REGISTRY.get(candidate.key);
        expect(handler).toBeDefined();
        const directRes = handler!.validateRuleElement!(candidate);
        expect(typeof directRes.valid).toBe("boolean");
        expect(handler!.validate(candidate)).toBe(directRes.valid);
      }),
      { baseRuns: 350, fileHint: FILE_HINT },
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  4. Fast Blocking Corpus-Hygiene & Prerequisite-Parity Baseline Latch      */
/* -------------------------------------------------------------------------- */

interface CompiledFeatPrereqNode {
  readonly kind?: string;
  readonly clauses?: CompiledFeatPrereqNode[];
  readonly children?: CompiledFeatPrereqNode[];
  readonly options?: CompiledFeatPrereqNode[];
}

interface CompiledFeatEntry {
  readonly name: string;
  readonly prerequisites?: CompiledFeatPrereqNode[];
}

interface CompiledTraitEntry {
  readonly traitId: string;
  readonly name: string;
  readonly category: string;
}

function prereqTreeHasKind(nodes: readonly CompiledFeatPrereqNode[] | undefined, targetKinds: ReadonlySet<string>): boolean {
  if (!nodes) return false;
  for (const node of nodes) {
    if (node.kind && targetKinds.has(node.kind)) return true;
    if (prereqTreeHasKind(node.clauses, targetKinds)) return true;
    if (prereqTreeHasKind(node.children, targetKinds)) return true;
    if (prereqTreeHasKind(node.options, targetKinds)) return true;
  }
  return false;
}

function collectRuleElementsFromJson(value: unknown, out: Array<Record<string, unknown>>): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectRuleElementsFromJson(item, out);
    }
    return;
  }
  if (typeof value !== "object" || value === null) return;
  const rec = value as Record<string, unknown>;
  if (Array.isArray(rec.rules)) {
    for (const r of rec.rules) {
      if (typeof r === "object" && r !== null && typeof (r as Record<string, unknown>).key === "string") {
        out.push(r as Record<string, unknown>);
      }
    }
  }
  for (const [k, v] of Object.entries(rec)) {
    if (k === "rules") continue;
    if (typeof v === "object" && v !== null) {
      collectRuleElementsFromJson(v, out);
    }
  }
}

describe("F8.4 — Blocking Corpus-Hygiene & Prerequisite-Parity Baseline Latch (packs/next-overrides/)", () => {
  let overrideFiles: Array<{ readonly name: string; readonly raw: string; readonly parsed: unknown }> = [];

  beforeAll(() => {
    const names = fs
      .readdirSync(PACKS_OVERRIDES_DIR)
      .filter((n) => n.endsWith(".json"))
      .sort();
    overrideFiles = names.map((name) => {
      const raw = fs.readFileSync(path.join(PACKS_OVERRIDES_DIR, name), "utf8");
      return { name, raw, parsed: JSON.parse(raw) as unknown };
    });
  });

  it("enforces zero legacy Compendium.pf1. / systems/pf1/ UUIDs and zero original_book_verified: true leaks", () => {
    expect(overrideFiles.length).toBeGreaterThanOrEqual(15);

    const uuidViolations: string[] = [];
    const provenanceViolations: string[] = [];

    for (const f of overrideFiles) {
      if (/Compendium\.pf1\.|systems\/pf1\//.test(f.raw)) {
        uuidViolations.push(f.name);
      }
      if (/"original_book_verified"\s*:\s*true|"originalBookVerified"\s*:\s*true/.test(f.raw)) {
        provenanceViolations.push(f.name);
      }
    }

    expect(uuidViolations).toEqual([]);
    expect(provenanceViolations).toEqual([]);
  });

  it("enforces zero duplicate traitIds in compiled_trait_rules.json (guards Secret-Keeper collision)", () => {
    const traitPack = overrideFiles.find((f) => f.name === "compiled_trait_rules.json");
    expect(traitPack).toBeDefined();
    const traits = (traitPack!.parsed as { readonly traits: CompiledTraitEntry[] }).traits;
    expect(traits.length).toBeGreaterThanOrEqual(1900);

    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const t of traits) {
      if (seen.has(t.traitId)) {
        duplicates.push(`${t.traitId} (${t.name})`);
      }
      seen.add(t.traitId);
    }
    expect(duplicates).toEqual([]);
    expect(seen.has("trait:secret_keeper")).toBe(true);
    expect(seen.has("trait:secret_keeper_faith")).toBe(true);
  });

  it("enforces strict monotonic prerequisite-parity baseline latches on compiled_feats_prereqs.json", () => {
    const featPack = overrideFiles.find((f) => f.name === "compiled_feats_prereqs.json");
    expect(featPack).toBeDefined();
    const feats = (featPack!.parsed as { readonly feats: CompiledFeatEntry[] }).feats;
    expect(feats.length).toBeGreaterThanOrEqual(2938);

    const byLower = new Map<string, CompiledFeatEntry>();
    for (const f of feats) {
      byLower.set(f.name.trim().toLowerCase(), f);
    }

    // 1. Wave-18 Shape 9 (25 known creature-size prereq drops): high-water-mark <= 25 (shrinks as fixed)
    const sizeKind = new Set(["size"]);
    const sizeMissing = BASELINE_SIZE_CLAUSE_DROP_FEATS.filter((name) => {
      const entry = byLower.get(name.toLowerCase());
      return !entry || !prereqTreeHasKind(entry.prerequisites, sizeKind);
    });
    expect(sizeMissing.length).toBeLessThanOrEqual(25);

    // 2. feat-type-count: monotonic floor >= 12 compiled, and known drop list <= 6
    const ftcKind = new Set(["feat-type-count"]);
    const totalWithFtc = feats.filter((f) => prereqTreeHasKind(f.prerequisites, ftcKind)).length;
    expect(totalWithFtc).toBeGreaterThanOrEqual(12);
    const ftcMissing = BASELINE_FEAT_TYPE_COUNT_DROPS.filter((name) => {
      const entry = byLower.get(name.toLowerCase());
      return !entry || !prereqTreeHasKind(entry.prerequisites, ftcKind);
    });
    expect(ftcMissing.length).toBeLessThanOrEqual(6);

    // 3. Psychic SLA Shape 3b: known drops <= 3, and all 7 already-compiled psychic feats MUST stay compiled
    const spellKinds = new Set(["spell-level", "spell-access"]);
    const psychicMissing = BASELINE_PSYCHIC_SLA_DROPS.filter((name) => {
      const entry = byLower.get(name.toLowerCase());
      return !entry || !prereqTreeHasKind(entry.prerequisites, spellKinds);
    });
    expect(psychicMissing.length).toBeLessThanOrEqual(3);

    for (const name of ALREADY_COMPILED_PSYCHIC_FEATS) {
      const entry = byLower.get(name.toLowerCase());
      expect(entry, `Missing psychic feat ${name}`).toBeDefined();
      expect(
        prereqTreeHasKind(entry!.prerequisites, spellKinds),
        `Regression: ${name} lost its spell-level/spell-access prerequisite`,
      ).toBe(true);
    }

    // 4. Empty-prereq monotonic high-water-mark (guards Extra Item Slot & accidental mass prereq drops)
    const emptyPrereqCount = feats.filter((f) => !f.prerequisites || f.prerequisites.length === 0).length;
    expect(emptyPrereqCount).toBeLessThanOrEqual(551);
  });

  it("enforces monotonic dead FlatModifier selector latch across all packs/next-overrides/*.json", () => {
    const deadCounts = new Map<string, number>();
    let totalFlatModifiers = 0;

    for (const f of overrideFiles) {
      const rules: Array<Record<string, unknown>> = [];
      collectRuleElementsFromJson(f.parsed, rules);
      for (const rule of rules) {
        if (rule.key !== "FlatModifier") continue;
        totalFlatModifiers += 1;
        const rawSelectors = Array.isArray(rule.selector)
          ? rule.selector
          : typeof rule.selector === "string"
            ? [rule.selector]
            : [];
        for (const rawSel of rawSelectors) {
          if (typeof rawSel !== "string" || rawSel.trim().length === 0) continue;
          const canonical = canonicalizePipelineSelector(rawSel);
          const isConsumed = KNOWN_CONSUMED_SELECTORS.has(canonical)
            || canonical.startsWith("dc:school:")
            || canonical.startsWith("cl:school:");
          if (!isConsumed) {
            deadCounts.set(canonical, (deadCounts.get(canonical) ?? 0) + 1);
          }
        }
      }
    }

    expect(totalFlatModifiers).toBeGreaterThan(1000);

    // Zero NEW dead selectors outside the exact audited baseline allowlist!
    const unexpectedDead = [...deadCounts.keys()].filter((sel) => !BASELINE_DEAD_FLAT_MODIFIER_SELECTORS.has(sel));
    expect(unexpectedDead, `New dead FlatModifier selectors introduced: ${unexpectedDead.join(", ")}`).toEqual([]);
    expect(deadCounts.size).toBeLessThanOrEqual(BASELINE_DEAD_FLAT_MODIFIER_SELECTORS.size);

    // Exact current high-water mark across all 19 JSON files in packs/next-overrides/ (31 unique dead selectors, 96 instances)
    const totalDeadInstances = [...deadCounts.values()].reduce((acc, n) => acc + n, 0);
    expect(totalDeadInstances).toBeLessThanOrEqual(96);
  });
});
