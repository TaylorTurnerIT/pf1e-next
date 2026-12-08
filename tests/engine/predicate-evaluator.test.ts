import { describe, expect, it } from "vitest";

import {
  PredicateEvaluator,
  createRollContext,
  evaluatePredicate,
  explainPredicate,
  isValidPredicateStatement,
  mergeRollContexts,
  type PredicateStatement,
} from "../../module/engine/index";

describe("PredicateEvaluator — Declarative PF2e-Style Predicate DSL", () => {
  it("treats empty or undefined predicate arrays as always active", () => {
    const emptyCtx = createRollContext();
    expect(evaluatePredicate(undefined, emptyCtx)).toBe(true);
    expect(evaluatePredicate([], emptyCtx)).toBe(true);
  });

  it("evaluates boolean operators (string, and, or, not, nor) accurately", () => {
    const ctx = createRollContext([
      "self:mode:power-attack",
      "item:melee",
      "item:held:2h",
      "source:poison",
    ]);

    // Power Attack 2H melee predicate
    expect(
      evaluatePredicate(["self:mode:power-attack", "item:melee", "item:held:2h"], ctx),
    ).toBe(true);

    // Dwarven Hardy: poison OR spell OR sla
    expect(
      evaluatePredicate([{ or: ["source:poison", "source:spell", "source:sla"] }], ctx),
    ).toBe(true);

    // Negation and NOR
    expect(evaluatePredicate([{ not: "self:condition:fatigued" }], ctx)).toBe(true);
    expect(evaluatePredicate([{ not: "item:melee" }], ctx)).toBe(false);
    expect(
      evaluatePredicate([{ nor: ["self:condition:blinded", "self:condition:dazzled"] }], ctx),
    ).toBe(true);
    expect(
      evaluatePredicate([{ nor: ["self:condition:blinded", "item:melee"] }], ctx),
    ).toBe(false);

    // Nested AND / OR / NOT
    const complex: PredicateStatement[] = [
      {
        and: [
          "item:melee",
          { or: ["item:held:2h", "item:finesse"] },
          { not: { or: ["self:condition:paralyzed", "self:condition:helpless"] } },
        ],
      },
    ];
    expect(evaluatePredicate(complex, ctx)).toBe(true);
  });

  it("evaluates numeric and equality comparators (eq, gt, gte, lt, lte)", () => {
    const ctx = createRollContext(
      ["self:mode:point-blank-shot", "self:size:med", "target:hp-pct:50"],
      {
        "target:distance-ft": 30,
        "actor:bab": 12,
        "target:alignment": "evil",
      },
    );

    expect(evaluatePredicate([{ lte: ["target:distance-ft", 30] }], ctx)).toBe(true);
    expect(evaluatePredicate([{ lt: ["target:distance-ft", 30] }], ctx)).toBe(false);
    expect(evaluatePredicate([{ gte: ["actor:bab", 12] }], ctx)).toBe(true);
    expect(evaluatePredicate([{ gt: ["actor:bab", 12] }], ctx)).toBe(false);
    expect(evaluatePredicate([{ eq: ["target:alignment", "evil"] }], ctx)).toBe(true);
    expect(evaluatePredicate([{ eq: ["target:alignment", "good"] }], ctx)).toBe(false);
    // Colon-delimited option fallback for eq and numeric comparisons
    expect(evaluatePredicate([{ eq: ["self:size", "med"] }], ctx)).toBe(true);
    expect(evaluatePredicate([{ gte: ["target:hp-pct", 50] }], ctx)).toBe(true);
    // Missing numeric domain values return false cleanly
    expect(evaluatePredicate([{ gt: ["missing:key", 0] }], ctx)).toBe(false);
  });

  it("merges layered roll contexts and builds readable explanation traces", () => {
    const actorCtx = createRollContext(["self:mode:smite-evil"], { "actor:level": 12 });
    const targetCtx = createRollContext(["target:alignment:evil", "target:smited-by-self"], {
      "target:distance-ft": 15,
    });
    const merged = mergeRollContexts(actorCtx, targetCtx);

    const evaluator = new PredicateEvaluator();
    const smitePredicate: PredicateStatement[] = [
      "self:mode:smite-evil",
      "target:smited-by-self",
      "target:alignment:evil",
      { lte: ["target:distance-ft", 30] },
    ];

    expect(evaluator.evaluate(smitePredicate, merged)).toBe(true);
    const trace = explainPredicate(smitePredicate, merged);
    expect(trace.matched).toBe(true);
    expect(trace.nodes).toHaveLength(4);
    expect(trace.nodes[3]?.detail).toContain("(15) <= 30");
  });

  it("validates PredicateStatement schemas strictly and rejects malformed objects", () => {
    expect(isValidPredicateStatement("self:mode:rage")).toBe(true);
    expect(isValidPredicateStatement({ gte: ["actor:bab", 6] })).toBe(true);
    expect(isValidPredicateStatement({ and: ["a", { not: "b" }] })).toBe(true);
    expect(isValidPredicateStatement("")).toBe(false);
    expect(isValidPredicateStatement(null)).toBe(false);
    expect(isValidPredicateStatement({ and: ["a"], or: ["b"] })).toBe(false);
    expect(isValidPredicateStatement({ gt: ["actor:bab", Number.NaN] })).toBe(false);
    expect(isValidPredicateStatement({ unknownOp: ["a"] })).toBe(false);
  });
});
