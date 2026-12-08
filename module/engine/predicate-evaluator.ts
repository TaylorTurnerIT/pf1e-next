/**
 * Pure-TypeScript PF2e-style declarative Predicate DSL evaluator.
 *
 * Zero Foundry VTT globals. Evaluates boolean and numeric predicates over an
 * immutable RollContext (`Set<string>` roll options + numeric/string domain values),
 * replacing plain-text `contextNotes` and unsandboxed JS `scriptCalls`.
 */

import type { PredicateStatement, RollContext } from "./types";

const MAX_PREDICATE_DEPTH = 64;
const NUMERIC_SUFFIX_RE = /^-?\d+(?:\.\d+)?$/;

export interface PredicateTraceNode {
  readonly statement: PredicateStatement;
  readonly matched: boolean;
  readonly detail: string;
  readonly children?: readonly PredicateTraceNode[];
}

export interface PredicateEvaluationTrace {
  readonly matched: boolean;
  readonly nodes: readonly PredicateTraceNode[];
}

/**
 * Creates an immutable RollContext from an iterable of roll option strings and an
 * optional Map or plain record of domain values.
 */
export function createRollContext(
  options: Iterable<string> = [],
  values: ReadonlyMap<string, number | string> | Readonly<Record<string, number | string>> = {},
): RollContext {
  const optionSet = new Set<string>();
  for (const opt of options) {
    const trimmed = opt.trim();
    if (trimmed.length > 0) {
      optionSet.add(trimmed);
    }
  }

  const valueMap = new Map<string, number | string>();
  if (values instanceof Map) {
    for (const [k, v] of values.entries()) {
      valueMap.set(k, v);
    }
  } else {
    for (const [k, v] of Object.entries(values)) {
      if (v !== undefined) {
        valueMap.set(k, v);
      }
    }
  }

  return {
    options: optionSet,
    values: valueMap,
  };
}

/**
 * Merges multiple RollContexts left-to-right (later domain values override earlier ones;
 * options are unioned).
 */
export function mergeRollContexts(...contexts: readonly RollContext[]): RollContext {
  const options = new Set<string>();
  const values = new Map<string, number | string>();

  for (const ctx of contexts) {
    for (const opt of ctx.options) {
      options.add(opt);
    }
    for (const [k, v] of ctx.values.entries()) {
      values.set(k, v);
    }
  }

  return { options, values };
}

function resolveNumericDomainValue(key: string, context: RollContext): number | undefined {
  const direct = context.values.get(key);
  if (typeof direct === "number") {
    return Number.isFinite(direct) ? direct : undefined;
  }
  if (typeof direct === "string" && NUMERIC_SUFFIX_RE.test(direct.trim())) {
    const parsed = Number(direct.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  // Fallback: check colon-delimited option tags of form `${key}:${number}`.
  const prefix = `${key}:`;
  for (const opt of context.options) {
    if (opt.startsWith(prefix)) {
      const tail = opt.slice(prefix.length);
      if (NUMERIC_SUFFIX_RE.test(tail)) {
        const parsed = Number(tail);
        if (Number.isFinite(parsed)) {
          return parsed;
        }
      }
    }
  }
  return undefined;
}

function resolveDomainValue(key: string, context: RollContext): number | string | undefined {
  return context.values.get(key);
}

/**
 * Validates that an unknown JSON value conforms strictly to `PredicateStatement`.
 */
export function isValidPredicateStatement(value: unknown, depth = 0): value is PredicateStatement {
  if (depth > MAX_PREDICATE_DEPTH) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 1) {
    return false;
  }
  const op = keys[0];
  if (!op) {
    return false;
  }
  const operand = record[op];

  switch (op) {
    case "and":
    case "or":
    case "nor":
      return (
        Array.isArray(operand) &&
        operand.every((item) => isValidPredicateStatement(item, depth + 1))
      );
    case "not":
      return isValidPredicateStatement(operand, depth + 1);
    case "eq":
      return (
        Array.isArray(operand) &&
        operand.length === 2 &&
        typeof operand[0] === "string" &&
        operand[0].trim().length > 0 &&
        (typeof operand[1] === "string" ||
          (typeof operand[1] === "number" && Number.isFinite(operand[1])))
      );
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return (
        Array.isArray(operand) &&
        operand.length === 2 &&
        typeof operand[0] === "string" &&
        operand[0].trim().length > 0 &&
        typeof operand[1] === "number" &&
        Number.isFinite(operand[1])
      );
    default:
      return false;
  }
}

/**
 * Evaluates a single PredicateStatement against an immutable RollContext.
 */
export function evaluatePredicateStatement(
  statement: PredicateStatement,
  context: RollContext,
  depth = 0,
): boolean {
  if (depth > MAX_PREDICATE_DEPTH) {
    throw new Error(`Predicate nesting depth exceeded limit (${MAX_PREDICATE_DEPTH}).`);
  }

  if (typeof statement === "string") {
    return context.options.has(statement);
  }

  if ("and" in statement) {
    return statement.and.every((sub) => evaluatePredicateStatement(sub, context, depth + 1));
  }
  if ("or" in statement) {
    return statement.or.some((sub) => evaluatePredicateStatement(sub, context, depth + 1));
  }
  if ("not" in statement) {
    return !evaluatePredicateStatement(statement.not, context, depth + 1);
  }
  if ("nor" in statement) {
    return !statement.nor.some((sub) => evaluatePredicateStatement(sub, context, depth + 1));
  }
  if ("eq" in statement) {
    const [key, expected] = statement.eq;
    const actual = resolveDomainValue(key, context);
    if (actual !== undefined) {
      return actual === expected;
    }
    return context.options.has(`${key}:${String(expected)}`);
  }
  if ("gt" in statement) {
    const [key, threshold] = statement.gt;
    const actual = resolveNumericDomainValue(key, context);
    return actual !== undefined && actual > threshold;
  }
  if ("gte" in statement) {
    const [key, threshold] = statement.gte;
    const actual = resolveNumericDomainValue(key, context);
    return actual !== undefined && actual >= threshold;
  }
  if ("lt" in statement) {
    const [key, threshold] = statement.lt;
    const actual = resolveNumericDomainValue(key, context);
    return actual !== undefined && actual < threshold;
  }
  if ("lte" in statement) {
    const [key, threshold] = statement.lte;
    const actual = resolveNumericDomainValue(key, context);
    return actual !== undefined && actual <= threshold;
  }

  return false;
}

/**
 * Evaluates a top-level PredicateStatement array (implicit logical AND; empty/undefined => true).
 */
export function evaluatePredicate(
  predicate: readonly PredicateStatement[] | undefined,
  context: RollContext,
): boolean {
  if (!predicate || predicate.length === 0) {
    return true;
  }
  return predicate.every((stmt) => evaluatePredicateStatement(stmt, context, 0));
}

function explainStatement(
  statement: PredicateStatement,
  context: RollContext,
  depth = 0,
): PredicateTraceNode {
  if (depth > MAX_PREDICATE_DEPTH) {
    throw new Error(`Predicate nesting depth exceeded limit (${MAX_PREDICATE_DEPTH}).`);
  }

  if (typeof statement === "string") {
    const matched = context.options.has(statement);
    return {
      statement,
      matched,
      detail: matched ? `option "${statement}" present` : `option "${statement}" missing`,
    };
  }

  if ("and" in statement) {
    const children = statement.and.map((sub) => explainStatement(sub, context, depth + 1));
    const matched = children.every((c) => c.matched);
    return {
      statement,
      matched,
      detail: `and(${children.filter((c) => c.matched).length}/${children.length})`,
      children,
    };
  }
  if ("or" in statement) {
    const children = statement.or.map((sub) => explainStatement(sub, context, depth + 1));
    const matched = children.some((c) => c.matched);
    return {
      statement,
      matched,
      detail: `or(${children.filter((c) => c.matched).length}/${children.length})`,
      children,
    };
  }
  if ("not" in statement) {
    const child = explainStatement(statement.not, context, depth + 1);
    const matched = !child.matched;
    return {
      statement,
      matched,
      detail: `not(${child.matched ? "true" : "false"}) => ${matched ? "true" : "false"}`,
      children: [child],
    };
  }
  if ("nor" in statement) {
    const children = statement.nor.map((sub) => explainStatement(sub, context, depth + 1));
    const matched = !children.some((c) => c.matched);
    return {
      statement,
      matched,
      detail: `nor(${children.filter((c) => c.matched).length}/${children.length} matched)`,
      children,
    };
  }
  if ("eq" in statement) {
    const [key, expected] = statement.eq;
    const actual = resolveDomainValue(key, context);
    const matched =
      actual !== undefined ? actual === expected : context.options.has(`${key}:${String(expected)}`);
    return {
      statement,
      matched,
      detail: `${key} (${actual ?? "unset"}) === ${String(expected)}`,
    };
  }
  if ("gt" in statement) {
    const [key, threshold] = statement.gt;
    const actual = resolveNumericDomainValue(key, context);
    const matched = actual !== undefined && actual > threshold;
    return { statement, matched, detail: `${key} (${actual ?? "unset"}) > ${threshold}` };
  }
  if ("gte" in statement) {
    const [key, threshold] = statement.gte;
    const actual = resolveNumericDomainValue(key, context);
    const matched = actual !== undefined && actual >= threshold;
    return { statement, matched, detail: `${key} (${actual ?? "unset"}) >= ${threshold}` };
  }
  if ("lt" in statement) {
    const [key, threshold] = statement.lt;
    const actual = resolveNumericDomainValue(key, context);
    const matched = actual !== undefined && actual < threshold;
    return { statement, matched, detail: `${key} (${actual ?? "unset"}) < ${threshold}` };
  }
  if ("lte" in statement) {
    const [key, threshold] = statement.lte;
    const actual = resolveNumericDomainValue(key, context);
    const matched = actual !== undefined && actual <= threshold;
    return { statement, matched, detail: `${key} (${actual ?? "unset"}) <= ${threshold}` };
  }

  return { statement, matched: false, detail: "unsupported predicate statement" };
}

/**
 * Evaluates a predicate array and returns a structured explanation tree for UI tooltips.
 */
export function explainPredicate(
  predicate: readonly PredicateStatement[] | undefined,
  context: RollContext,
): PredicateEvaluationTrace {
  if (!predicate || predicate.length === 0) {
    return { matched: true, nodes: [] };
  }
  const nodes = predicate.map((stmt) => explainStatement(stmt, context, 0));
  return {
    matched: nodes.every((n) => n.matched),
    nodes,
  };
}

/**
 * OO facade over the pure PredicateEvaluator helpers for pipeline consumers.
 */
export class PredicateEvaluator {
  static createContext = createRollContext;
  static mergeContexts = mergeRollContexts;
  static validateStatement = isValidPredicateStatement;
  static evaluateStatement = evaluatePredicateStatement;
  static evaluate = evaluatePredicate;
  static explain = explainPredicate;

  evaluate(
    predicate: readonly PredicateStatement[] | undefined,
    context: RollContext,
  ): boolean {
    return evaluatePredicate(predicate, context);
  }

  explain(
    predicate: readonly PredicateStatement[] | undefined,
    context: RollContext,
  ): PredicateEvaluationTrace {
    return explainPredicate(predicate, context);
  }
}
