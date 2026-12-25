/**
 * Pure TypeScript formula evaluator, bracket resolver, and Predicate DSL engine
 * for PF1e-Next Rule Elements.
 *
 * Invariant: Zero Foundry VTT globals, zero eval/Function, deterministic O(N) parsing
 * with AST memoization for sub-millisecond actor preparation.
 */

import type {
  BracketedValue,
  FormulaString,
  PredicateStatement,
  RollContext,
  RulesetScope,
  RulesetVariant,
} from "../engine/types";

export type FormulaRollData = Readonly<Record<string, unknown>>;

const ROLL_TIME_PREFIXES = [
  "target:",
  "attack:",
  "action:",
  "item:",
  "source:",
  "spell:",
  "domain:",
  "save:",
] as const;

/**
 * Resolve a dot-delimited path (e.g. "abilities.cha.mod") from nested roll data.
 */
export function resolveRollDataPath(rollData: FormulaRollData, path: string): unknown {
  if (!path) return undefined;
  if (path in rollData) return rollData[path];

  const parts = path.split(".");
  let current: unknown = rollData;
  for (let i = 0; i < parts.length; i += 1) {
    if (current === null || current === undefined || typeof current !== "object") {
      return undefined;
    }
    const key = parts[i]!;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/**
 * Interpolate `{item|flags.pf1-next.choices.<flag>}` (or legacy `{item|flags.pf1.choices.<flag>}`) or `{choice:<flag>}` templates.
 */
export function interpolateChoiceTemplate(
  template: string,
  choices: Readonly<Record<string, string>>,
): string {
  if (!template.includes("{")) return template;

  return template.replace(
    /\{(?:item\|flags\.pf1(?:-next)?\.choices\.|choice:)([a-zA-Z0-9_.-]+)\}/g,
    (match, flagName: string) => {
      const value = choices[flagName];
      return value !== undefined ? value : match;
    },
  );
}

/* -------------------------------------------------------------------------- */
/*  Safe Recursive-Descent Formula Parser & Memoized Evaluator                */
/* -------------------------------------------------------------------------- */

type Token =
  | { kind: "number"; value: number }
  | { kind: "var"; path: string }
  | { kind: "ident"; name: string }
  | { kind: "op"; op: "+" | "-" | "*" | "/" | "%" }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" };

type ExprNode =
  | { kind: "literal"; value: number }
  | { kind: "var"; path: string }
  | { kind: "unary"; op: "+" | "-"; operand: ExprNode }
  | { kind: "binary"; op: "+" | "-" | "*" | "/" | "%"; left: ExprNode; right: ExprNode }
  | { kind: "call"; name: string; args: ExprNode[] };

const FORMULA_CACHE = new Map<string, ExprNode>();
const MAX_FORMULA_CACHE_SIZE = 1024;

function tokenizeFormula(formula: string): Token[] {
  const tokens: Token[] = [];
  const len = formula.length;
  let i = 0;

  while (i < len) {
    const ch = formula[i]!;

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }

    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma" });
      i += 1;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%") {
      tokens.push({ kind: "op", op: ch });
      i += 1;
      continue;
    }

    if (ch === "@") {
      const start = i + 1;
      i += 1;
      while (i < len && /[a-zA-Z0-9_.:-]/.test(formula[i]!)) {
        i += 1;
      }
      const path = formula.slice(start, i);
      if (!path) {
        throw new Error(`Empty variable reference in formula "${formula}"`);
      }
      tokens.push({ kind: "var", path });
      continue;
    }

    if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < len && formula[i + 1]! >= "0" && formula[i + 1]! <= "9")) {
      const start = i;
      let sawDot = false;
      while (i < len) {
        const c = formula[i]!;
        if (c >= "0" && c <= "9") {
          i += 1;
        } else if (c === "." && !sawDot) {
          sawDot = true;
          i += 1;
        } else {
          break;
        }
      }
      const value = Number(formula.slice(start, i));
      if (!Number.isFinite(value)) {
        throw new Error(`Invalid numeric literal in formula "${formula}"`);
      }
      tokens.push({ kind: "number", value });
      continue;
    }

    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_") {
      const start = i;
      while (i < len && /[a-zA-Z0-9_]/.test(formula[i]!)) {
        i += 1;
      }
      tokens.push({ kind: "ident", name: formula.slice(start, i) });
      continue;
    }

    throw new Error(`Unexpected character "${ch}" in formula "${formula}"`);
  }

  return tokens;
}

class FormulaParser {
  private readonly tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parse(): ExprNode {
    const expr = this.parseAddSub();
    if (this.pos < this.tokens.length) {
      throw new Error(`Unexpected trailing token at index ${this.pos}`);
    }
    return expr;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const tok = this.tokens[this.pos];
    if (!tok) throw new Error("Unexpected end of formula");
    this.pos += 1;
    return tok;
  }

  private parseAddSub(): ExprNode {
    let left = this.parseMulDiv();
    while (true) {
      const tok = this.peek();
      if (tok && tok.kind === "op" && (tok.op === "+" || tok.op === "-")) {
        this.consume();
        const right = this.parseMulDiv();
        left = { kind: "binary", op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseMulDiv(): ExprNode {
    let left = this.parseUnary();
    while (true) {
      const tok = this.peek();
      if (tok && tok.kind === "op" && (tok.op === "*" || tok.op === "/" || tok.op === "%")) {
        this.consume();
        const right = this.parseUnary();
        left = { kind: "binary", op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const tok = this.peek();
    if (tok && tok.kind === "op" && (tok.op === "+" || tok.op === "-")) {
      this.consume();
      const operand = this.parseUnary();
      return { kind: "unary", op: tok.op, operand };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprNode {
    const tok = this.consume();
    if (tok.kind === "number") {
      return { kind: "literal", value: tok.value };
    }
    if (tok.kind === "var") {
      return { kind: "var", path: tok.path };
    }
    if (tok.kind === "lparen") {
      const inner = this.parseAddSub();
      const closing = this.consume();
      if (closing.kind !== "rparen") {
        throw new Error("Expected closing parenthesis in formula");
      }
      return inner;
    }
    if (tok.kind === "ident") {
      const next = this.peek();
      if (next && next.kind === "lparen") {
        this.consume(); // "("
        const args: ExprNode[] = [];
        if (this.peek()?.kind !== "rparen") {
          while (true) {
            args.push(this.parseAddSub());
            if (this.peek()?.kind === "comma") {
              this.consume();
            } else {
              break;
            }
          }
        }
        const closing = this.consume();
        if (closing.kind !== "rparen") {
          throw new Error(`Expected closing parenthesis for function "${tok.name}"`);
        }
        return { kind: "call", name: tok.name.toLowerCase(), args };
      }
      // Bare identifier treated as variable lookup in rollData
      return { kind: "var", path: tok.name };
    }
    throw new Error(`Unexpected token "${tok.kind}" in formula`);
  }
}

function compileFormula(formula: string): ExprNode {
  const trimmed = formula.trim();
  const cached = FORMULA_CACHE.get(trimmed);
  if (cached) return cached;

  const tokens = tokenizeFormula(trimmed);
  if (tokens.length === 0) {
    throw new Error("Empty formula");
  }
  const ast = new FormulaParser(tokens).parse();

  if (FORMULA_CACHE.size >= MAX_FORMULA_CACHE_SIZE) {
    FORMULA_CACHE.clear();
  }
  FORMULA_CACHE.set(trimmed, ast);
  return ast;
}

function evalNode(node: ExprNode, rollData: FormulaRollData, contextValues?: ReadonlyMap<string, number | string>): number {
  switch (node.kind) {
    case "literal":
      return node.value;
    case "var": {
      const fromRollData = resolveRollDataPath(rollData, node.path);
      if (typeof fromRollData === "number" && Number.isFinite(fromRollData)) {
        return fromRollData;
      }
      if (contextValues) {
        const fromCtx = contextValues.get(node.path);
        if (typeof fromCtx === "number" && Number.isFinite(fromCtx)) {
          return fromCtx;
        }
      }
      return 0;
    }
    case "unary": {
      const v = evalNode(node.operand, rollData, contextValues);
      return node.op === "-" ? -v : v;
    }
    case "binary": {
      const l = evalNode(node.left, rollData, contextValues);
      const r = evalNode(node.right, rollData, contextValues);
      switch (node.op) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return r === 0 ? 0 : l / r;
        case "%":
          return r === 0 ? 0 : l % r;
      }
    }
    case "call": {
      const evaluatedArgs = node.args.map((arg) => evalNode(arg, rollData, contextValues));
      switch (node.name) {
        case "floor":
          return Math.floor(evaluatedArgs[0] ?? 0);
        case "ceil":
          return Math.ceil(evaluatedArgs[0] ?? 0);
        case "round":
          return Math.round(evaluatedArgs[0] ?? 0);
        case "abs":
          return Math.abs(evaluatedArgs[0] ?? 0);
        case "min":
          return evaluatedArgs.length > 0 ? Math.min(...evaluatedArgs) : 0;
        case "max":
          return evaluatedArgs.length > 0 ? Math.max(...evaluatedArgs) : 0;
        case "clamp": {
          const val = evaluatedArgs[0] ?? 0;
          const lo = evaluatedArgs[1] ?? -Infinity;
          const hi = evaluatedArgs[2] ?? Infinity;
          return Math.min(hi, Math.max(lo, val));
        }
        default:
          throw new Error(`Unsupported formula function "${node.name}"`);
      }
    }
  }
}

export type FormulaSyntaxValidationResult =
  | { readonly valid: true }
  | { readonly valid: false; readonly error: string };

const SUPPORTED_FORMULA_FUNCTIONS: Readonly<
  Record<string, { readonly minArgs: number; readonly maxArgs: number }>
> = Object.freeze({
  floor: { minArgs: 1, maxArgs: 1 },
  ceil: { minArgs: 1, maxArgs: 1 },
  round: { minArgs: 1, maxArgs: 1 },
  abs: { minArgs: 1, maxArgs: 1 },
  min: { minArgs: 1, maxArgs: Infinity },
  max: { minArgs: 1, maxArgs: Infinity },
  clamp: { minArgs: 3, maxArgs: 3 },
});

function validateFormulaAst(node: ExprNode): void {
  switch (node.kind) {
    case "literal":
      if (!Number.isFinite(node.value)) {
        throw new Error(`Invalid numeric literal "${String(node.value)}"`);
      }
      return;
    case "var":
      if (!node.path || node.path.trim().length === 0) {
        throw new Error("Empty variable reference in formula");
      }
      return;
    case "unary":
      validateFormulaAst(node.operand);
      return;
    case "binary":
      validateFormulaAst(node.left);
      validateFormulaAst(node.right);
      return;
    case "call": {
      const spec = SUPPORTED_FORMULA_FUNCTIONS[node.name];
      if (!spec) {
        throw new Error(`Unsupported formula function "${node.name}"`);
      }
      if (node.args.length < spec.minArgs || node.args.length > spec.maxArgs) {
        const expected =
          spec.minArgs === spec.maxArgs
            ? `${spec.minArgs}`
            : spec.maxArgs === Infinity
              ? `at least ${spec.minArgs}`
              : `${spec.minArgs} to ${spec.maxArgs}`;
        throw new Error(
          `Function "${node.name}" expects ${expected} argument(s), got ${node.args.length}`,
        );
      }
      for (let i = 0; i < node.args.length; i += 1) {
        validateFormulaAst(node.args[i]!);
      }
      return;
    }
  }
}

/**
 * Strictly parse and validate a formula string using the recursive-descent
 * tokenizer/parser, throwing an Error on syntax or unsupported-function errors.
 */
export function assertValidFormulaSyntax(formula: string): void {
  if (typeof formula !== "string") {
    throw new Error("Formula must be a string");
  }
  const trimmed = formula.trim();
  if (!trimmed) {
    throw new Error("Empty formula");
  }
  const tokens = tokenizeFormula(trimmed);
  if (tokens.length === 0) {
    throw new Error("Empty formula");
  }
  const ast = new FormulaParser(tokens).parse();
  validateFormulaAst(ast);
}

/**
 * Validate formula syntax using the real recursive-descent parser without
 * silently swallowing syntax errors as 0.
 */
export function validateFormulaSyntax(formula: string): FormulaSyntaxValidationResult {
  try {
    assertValidFormulaSyntax(formula);
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Evaluate a static number, arithmetic FormulaString, or BracketedValue deterministically.
 */
export function evaluateNumericValue(
  input: number | FormulaString | BracketedValue<number | FormulaString>,
  rollData: FormulaRollData,
  contextValues?: ReadonlyMap<string, number | string>,
): number {
  if (typeof input === "number") {
    return Number.isFinite(input) ? input : 0;
  }

  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return 0;
    // Fast path for plain numeric strings
    const direct = Number(trimmed);
    if (Number.isFinite(direct)) return direct;

    try {
      const ast = compileFormula(trimmed);
      const value = evalNode(ast, rollData, contextValues);
      return Number.isFinite(value) ? value : 0;
    } catch {
      return 0;
    }
  }

  // BracketedValue
  const fieldVal = resolveBracketField(input.field, rollData, contextValues);
  for (let i = 0; i < input.brackets.length; i += 1) {
    const bracket = input.brackets[i]!;
    const minOk = bracket.start === undefined || fieldVal >= bracket.start;
    const maxOk = bracket.end === undefined || fieldVal <= bracket.end;
    if (minOk && maxOk) {
      return evaluateNumericValue(bracket.value, rollData, contextValues);
    }
  }
  return 0;
}

function resolveBracketField(
  field: string,
  rollData: FormulaRollData,
  contextValues?: ReadonlyMap<string, number | string>,
): number {
  if (contextValues) {
    const ctxVal = contextValues.get(field);
    if (typeof ctxVal === "number" && Number.isFinite(ctxVal)) {
      return ctxVal;
    }
  }

  const normalized = field.startsWith("@") ? field.slice(1) : field;
  const fromPath = resolveRollDataPath(rollData, normalized);
  if (typeof fromPath === "number" && Number.isFinite(fromPath)) {
    return fromPath;
  }

  // Support colon-style aliases like "actor:level", "actor:bab", "class:fighter:level"
  if (field === "actor:level") {
    const lvl = resolveRollDataPath(rollData, "details.level.value");
    if (typeof lvl === "number") return lvl;
  } else if (field === "actor:bab") {
    const bab = resolveRollDataPath(rollData, "attributes.bab.total");
    if (typeof bab === "number") return bab;
  } else if (field.startsWith("class:") && field.endsWith(":level")) {
    const classTag = field.slice("class:".length, -":level".length);
    const clsLvl = resolveRollDataPath(rollData, `classes.${classTag}.level`);
    if (typeof clsLvl === "number") return clsLvl;
  }

  return 0;
}

/* -------------------------------------------------------------------------- */
/*  Predicate DSL Evaluator                                                   */
/* -------------------------------------------------------------------------- */

export function evaluatePredicateStatement(
  statement: PredicateStatement,
  context: RollContext,
): boolean {
  if (typeof statement === "string") {
    return context.options.has(statement);
  }

  if ("and" in statement) {
    for (let i = 0; i < statement.and.length; i += 1) {
      if (!evaluatePredicateStatement(statement.and[i]!, context)) return false;
    }
    return true;
  }

  if ("or" in statement) {
    for (let i = 0; i < statement.or.length; i += 1) {
      if (evaluatePredicateStatement(statement.or[i]!, context)) return true;
    }
    return false;
  }

  if ("not" in statement) {
    return !evaluatePredicateStatement(statement.not, context);
  }

  if ("nor" in statement) {
    for (let i = 0; i < statement.nor.length; i += 1) {
      if (evaluatePredicateStatement(statement.nor[i]!, context)) return false;
    }
    return true;
  }

  if ("eq" in statement) {
    const [key, expected] = statement.eq;
    return context.values.get(key) === expected;
  }

  if ("gt" in statement) {
    const [key, bound] = statement.gt;
    const actual = context.values.get(key);
    return typeof actual === "number" && actual > bound;
  }

  if ("gte" in statement) {
    const [key, bound] = statement.gte;
    const actual = context.values.get(key);
    return typeof actual === "number" && actual >= bound;
  }

  if ("lt" in statement) {
    const [key, bound] = statement.lt;
    const actual = context.values.get(key);
    return typeof actual === "number" && actual < bound;
  }

  if ("lte" in statement) {
    const [key, bound] = statement.lte;
    const actual = context.values.get(key);
    return typeof actual === "number" && actual <= bound;
  }

  return false;
}

/**
 * Evaluate an array of PredicateStatements (implicit logical AND; empty array => true).
 */
export function evaluatePredicates(
  predicates: readonly PredicateStatement[] | undefined,
  context: RollContext,
): boolean {
  if (!predicates || predicates.length === 0) return true;
  for (let i = 0; i < predicates.length; i += 1) {
    if (!evaluatePredicateStatement(predicates[i]!, context)) {
      return false;
    }
  }
  return true;
}

/**
 * Check whether a rulesetScope matches the active world rulesetVariant.
 */
export function matchesRulesetScope(
  scope: RulesetScope | undefined,
  activeVariant: RulesetVariant,
): boolean {
  if (!scope || scope === "always") return true;
  return scope === activeVariant;
}

function isRollTimeTag(tag: string): boolean {
  for (let i = 0; i < ROLL_TIME_PREFIXES.length; i += 1) {
    if (tag.startsWith(ROLL_TIME_PREFIXES[i]!)) return true;
  }
  return false;
}

/**
 * Returns true if any predicate statement inspects roll-time namespaces
 * (`target:*`, `attack:*`, `action:*`, `item:*`, `source:*`, `spell:*`, `domain:*`, `save:*`).
 */
export function predicateUsesRollTimeNamespace(
  predicates: readonly PredicateStatement[] | undefined,
): boolean {
  if (!predicates || predicates.length === 0) return false;

  for (let i = 0; i < predicates.length; i += 1) {
    const stmt = predicates[i]!;
    if (typeof stmt === "string") {
      if (isRollTimeTag(stmt)) return true;
    } else if ("and" in stmt) {
      if (predicateUsesRollTimeNamespace(stmt.and)) return true;
    } else if ("or" in stmt) {
      if (predicateUsesRollTimeNamespace(stmt.or)) return true;
    } else if ("not" in stmt) {
      if (predicateUsesRollTimeNamespace([stmt.not])) return true;
    } else if ("nor" in stmt) {
      if (predicateUsesRollTimeNamespace(stmt.nor)) return true;
    } else if ("eq" in stmt) {
      if (isRollTimeTag(stmt.eq[0])) return true;
    } else if ("gt" in stmt) {
      if (isRollTimeTag(stmt.gt[0])) return true;
    } else if ("gte" in stmt) {
      if (isRollTimeTag(stmt.gte[0])) return true;
    } else if ("lt" in stmt) {
      if (isRollTimeTag(stmt.lt[0])) return true;
    } else if ("lte" in stmt) {
      if (isRollTimeTag(stmt.lte[0])) return true;
    }
  }

  return false;
}

/**
 * Create an immutable cloned RollContext with extra option tags and/or numeric/string values.
 */
export function cloneRollContext(
  base: RollContext,
  extraOptions?: Iterable<string>,
  extraValues?: ReadonlyMap<string, number | string> | Readonly<Record<string, number | string>>,
): RollContext {
  const options = new Set<string>(base.options);
  if (extraOptions) {
    for (const opt of extraOptions) {
      options.add(opt);
    }
  }

  const values = new Map<string, number | string>(base.values);
  if (extraValues) {
    if (extraValues instanceof Map) {
      for (const [k, v] of extraValues) {
        values.set(k, v);
      }
    } else {
      for (const [k, v] of Object.entries(extraValues)) {
        if (v !== undefined) {
          values.set(k, v);
        }
      }
    }
  }

  return { options, values };
}
