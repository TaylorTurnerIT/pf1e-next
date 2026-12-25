/**
 * Bidirectional Lossless Rule Compiler, Plain-English Formatter, and Atomic Legacy
 * Change Converter for PF1e-Next Custom Item & Ability Authoring.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 * Every compiled rule is gated through canonical `validateRuleElement()`.
 * Provenance: `original_book_verified: false`.
 */

import {
  LegacyChangeAdapter,
  slugifyItemTag,
  type LegacyChangeInput,
  type LegacyItemDocumentInput,
} from "../../compat/legacy-change-adapter";
import {
  ABILITY_KEYS,
  type AbilityDerivation,
  type AbilityKey,
  type ActionTriggerRule,
  type AuraRule,
  type BracketEntry,
  type BracketedValue,
  type ChoiceSetRule,
  type CriticalSpecRule,
  type DamageDiceRule,
  type FlatModifierRule,
  type FormulaString,
  type GrantItemRule,
  type PF1BonusType,
  type PF1RuleElementSource,
  type PredicateStatement,
  type ResistanceDRRule,
  type RollOptionRule,
  type RuleCitation,
  type RulesetScope,
  type SaveKey,
  type SpellEffectLinkRule,
  type StatReplacementRule,
} from "../../engine/types";
import {
  evaluateNumericValue,
  type FormulaRollData,
} from "../../rules/formula";
import { validateRuleElement } from "../../rules/index";
import type {
  AbilityMultiplier,
  ActivatedPowerEffectDraft,
  ActionTriggerEffectDraft,
  ActionTriggerOutcomeDraft,
  AuraChildEffectDraft,
  AuraEffectDraft,
  BonusEffectDraft,
  ChoicePromptEffectDraft,
  ConditionClause,
  ConditionSpec,
  CriticalSpecEffectDraft,
  DamageDiceEffectDraft,
  EffectDraft,
  GrantItemEffectDraft,
  LevelBracketRow,
  LevelScalingSource,
  LevelValueSpec,
  OpaqueRuleMetadata,
  RawRuleEffectDraft,
  ResistanceDREffectDraft,
  SaveDCSpec,
  StatReplacementEffectDraft,
  ToggleModeEffectDraft,
  ValueSpec,
} from "./effect-model";
import {
  buildSaveAgainstPredicate,
  buildTargetChoicePredicate,
  buildTargetMarkedPredicate,
  buildTogglePredicate,
  findConditionPresetByPredicate,
  formatBonusTypeLabel,
  formatBypassTraitLabel,
  formatEnergyTypeLabel,
  formatStatReplacementTargetLabel,
  formatTargetLabel,
  getAbilityLabel,
  getBonusTypeEntry,
  getConditionPreset,
  isAbilitySelector,
  predicateRequiresDeferred,
} from "./target-catalog";

/* -------------------------------------------------------------------------- */
/*  Strict Formula Syntax Validator & Ability Reference Detector              */
/* -------------------------------------------------------------------------- */

const ALLOWED_FORMULA_FUNCTIONS = new Set<string>([
  "floor",
  "ceil",
  "round",
  "abs",
  "min",
  "max",
  "clamp",
]);

type FormulaToken =
  | { readonly kind: "number" }
  | { readonly kind: "var" }
  | { readonly kind: "ident"; readonly name: string }
  | { readonly kind: "op"; readonly op: "+" | "-" | "*" | "/" | "%" }
  | { readonly kind: "lparen" }
  | { readonly kind: "rparen" }
  | { readonly kind: "comma" };

function tokenizeForValidation(formula: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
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
      if (i === start) {
        throw new Error(`Empty variable reference in formula "${formula}"`);
      }
      tokens.push({ kind: "var" });
      continue;
    }
    if (
      (ch >= "0" && ch <= "9")
      || (ch === "." && i + 1 < len && formula[i + 1]! >= "0" && formula[i + 1]! <= "9")
    ) {
      let sawDot = false;
      const start = i;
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
      const parsed = Number(formula.slice(start, i));
      if (!Number.isFinite(parsed)) {
        throw new Error(`Invalid numeric literal in formula "${formula}"`);
      }
      tokens.push({ kind: "number" });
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
    throw new Error(`Unexpected character "${ch}" in formula`);
  }

  return tokens;
}

class StrictFormulaSyntaxParser {
  private readonly tokens: readonly FormulaToken[];
  private pos = 0;

  constructor(tokens: readonly FormulaToken[]) {
    this.tokens = tokens;
  }

  parse(): void {
    this.parseAddSub();
    if (this.pos < this.tokens.length) {
      throw new Error(`Unexpected trailing token at index ${this.pos}`);
    }
  }

  private peek(): FormulaToken | undefined {
    return this.tokens[this.pos];
  }

  private consume(): FormulaToken {
    const tok = this.tokens[this.pos];
    if (!tok) throw new Error("Unexpected end of formula");
    this.pos += 1;
    return tok;
  }

  private parseAddSub(): void {
    this.parseMulDiv();
    while (true) {
      const tok = this.peek();
      if (tok && tok.kind === "op" && (tok.op === "+" || tok.op === "-")) {
        this.consume();
        this.parseMulDiv();
      } else {
        break;
      }
    }
  }

  private parseMulDiv(): void {
    this.parseUnary();
    while (true) {
      const tok = this.peek();
      if (tok && tok.kind === "op" && (tok.op === "*" || tok.op === "/" || tok.op === "%")) {
        this.consume();
        this.parseUnary();
      } else {
        break;
      }
    }
  }

  private parseUnary(): void {
    const tok = this.peek();
    if (tok && tok.kind === "op" && (tok.op === "+" || tok.op === "-")) {
      this.consume();
      this.parseUnary();
      return;
    }
    this.parsePrimary();
  }

  private parsePrimary(): void {
    const tok = this.consume();
    if (tok.kind === "number" || tok.kind === "var") return;
    if (tok.kind === "lparen") {
      this.parseAddSub();
      const close = this.consume();
      if (close.kind !== "rparen") {
        throw new Error("Expected closing parenthesis");
      }
      return;
    }
    if (tok.kind === "ident") {
      if (this.peek()?.kind === "lparen") {
        const fnName = tok.name.toLowerCase();
        if (!ALLOWED_FORMULA_FUNCTIONS.has(fnName)) {
          throw new Error(`Unsupported function "${tok.name}"`);
        }
        this.consume(); // "("
        let argCount = 0;
        if (this.peek()?.kind !== "rparen") {
          while (true) {
            this.parseAddSub();
            argCount += 1;
            if (this.peek()?.kind === "comma") {
              this.consume();
            } else {
              break;
            }
          }
        }
        const close = this.consume();
        if (close.kind !== "rparen") {
          throw new Error(`Expected closing parenthesis for "${tok.name}"`);
        }
        if (fnName === "clamp" && argCount !== 3) {
          throw new Error(`Function "clamp" requires 3 arguments, received ${argCount}`);
        }
        if (argCount < 1) {
          throw new Error(`Function "${tok.name}" requires at least 1 argument`);
        }
        return;
      }
      return;
    }
    throw new Error(`Unexpected token "${tok.kind}"`);
  }
}

export interface FormulaSyntaxValidationResult {
  readonly valid: boolean;
  readonly error?: string;
}

/**
 * Strictly validates a PF1e-Next arithmetic formula string without swallowing syntax errors.
 */
export function validateFormulaSyntax(formula: string): FormulaSyntaxValidationResult {
  const trimmed = formula.trim();
  if (!trimmed) {
    return { valid: false, error: "Formula must not be empty" };
  }
  try {
    const tokens = tokenizeForValidation(trimmed);
    if (tokens.length === 0) {
      return { valid: false, error: "Formula must not be empty" };
    }
    new StrictFormulaSyntaxParser(tokens).parse();
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : "Invalid formula syntax",
    };
  }
}

const ABILITY_SET = new Set<string>(ABILITY_KEYS);

/**
 * Detects `@abilities.<key>.mod` references inside any formula string so the
 * Paizo June 2013 FAQ (`abilitySource` / `abilityDerivation`) guard applies
 * even in Custom Formula mode.
 */
export function detectAbilityReferenceInFormula(formula: string): AbilityKey | null {
  const match = /@abilities\.(str|dex|con|int|wis|cha)\.mod\b/i.exec(formula);
  if (!match || !match[1]) return null;
  const key = match[1].toLowerCase();
  return ABILITY_SET.has(key) ? (key as AbilityKey) : null;
}

/* -------------------------------------------------------------------------- */
/*  Level Source & Formula Helpers                                            */
/* -------------------------------------------------------------------------- */

function getLevelSourceFormulaPath(source: LevelScalingSource, classTag?: string): string {
  switch (source) {
    case "character":
      return "@attributes.hd.total";
    case "class": {
      const tag = slugifyClassTag(classTag ?? "");
      return `@classes.${tag || "class"}.level`;
    }
    case "item":
      return "@item.level";
    case "caster":
      return "@cl";
    case "bab":
      return "@attributes.bab.total";
  }
}

function getLevelSourceBracketField(source: LevelScalingSource, classTag?: string): string {
  switch (source) {
    case "character":
      return "details.level.value";
    case "class": {
      const tag = slugifyClassTag(classTag ?? "");
      return `classes.${tag || "class"}.level`;
    }
    case "item":
      return "item.level";
    case "caster":
      return "cl";
    case "bab":
      return "attributes.bab.total";
  }
}

function parseLevelSourceFromPath(
  rawPath: string,
): { readonly source: LevelScalingSource; readonly classTag?: string } | null {
  const path = rawPath.trim().replace(/^@/, "");
  if (path === "attributes.hd.total" || path === "details.level.value" || path === "actor:level") {
    return { source: "character" };
  }
  if (path === "item.level") {
    return { source: "item" };
  }
  if (path === "cl") {
    return { source: "caster" };
  }
  if (path === "attributes.bab.total" || path === "actor:bab") {
    return { source: "bab" };
  }
  const classDot = /^classes\.([a-zA-Z0-9_-]+)\.level$/.exec(path);
  if (classDot && classDot[1]) {
    return { source: "class", classTag: classDot[1] };
  }
  const classColon = /^class:([a-zA-Z0-9_-]+):level$/.exec(path);
  if (classColon && classColon[1]) {
    return { source: "class", classTag: classColon[1] };
  }
  return null;
}

function slugifyClassTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function slugifyIdentifier(raw: string, fallback: string): string {
  const slug = slugifyItemTag(raw, fallback);
  return slug.length > 0 ? slug : fallback;
}

/* -------------------------------------------------------------------------- */
/*  Save DC Compilation & Decompilation (always emits FormulaString)          */
/* -------------------------------------------------------------------------- */

export function compileSaveDCToFormula(spec: SaveDCSpec): FormulaString {
  if (spec.scaling === "custom" && spec.customFormula && spec.customFormula.trim().length > 0) {
    return spec.customFormula.trim();
  }

  const base = Number.isFinite(spec.base) ? Math.trunc(spec.base) : 10;
  const misc = Number.isFinite(spec.miscBonus ?? 0) ? Math.trunc(spec.miscBonus ?? 0) : 0;
  const fixedBonus = Number.isFinite(spec.fixedBonus ?? 0) ? Math.trunc(spec.fixedBonus ?? 0) : 0;

  if (spec.scaling === "fixed" && !spec.ability) {
    return String(base + fixedBonus + misc);
  }

  const parts: string[] = [];
  let constantPart = base + misc;

  switch (spec.scaling) {
    case "fixed":
      constantPart += fixedBonus;
      parts.push(String(constantPart));
      break;
    case "half-character-level":
      parts.push(String(constantPart));
      parts.push("floor(@attributes.hd.total / 2)");
      break;
    case "half-class-level": {
      const tag = slugifyClassTag(spec.classTag ?? "") || "class";
      parts.push(String(constantPart));
      parts.push(`floor(@classes.${tag}.level / 2)`);
      break;
    }
    case "item-level":
      parts.push(String(constantPart));
      parts.push("@item.level");
      break;
    case "spell-level":
      if (spec.fixedBonus !== undefined && Number.isFinite(spec.fixedBonus)) {
        parts.push(String(base));
        parts.push(String(Math.trunc(spec.fixedBonus)));
        if (misc !== 0) parts.push(String(misc));
      } else {
        parts.push(String(constantPart));
        parts.push("@item.level");
      }
      break;
    case "custom":
      parts.push(String(constantPart));
      break;
  }

  if (spec.ability) {
    parts.push(`@abilities.${spec.ability}.mod`);
  }

  // Combine with clean + / - formatting
  let result = parts[0] ?? "10";
  for (let i = 1; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (part.startsWith("-")) {
      result += ` - ${part.slice(1)}`;
    } else {
      result += ` + ${part}`;
    }
  }
  return result;
}

export function decompileFormulaToSaveDC(formula: FormulaString): SaveDCSpec {
  const trimmed = formula.trim();

  // Pure fixed numeric DC: e.g. "15"
  if (/^\d+$/.test(trimmed)) {
    const total = Number(trimmed);
    return {
      kind: "save-dc",
      base: 10,
      scaling: "fixed",
      fixedBonus: total - 10,
      ability: null,
      miscBonus: 0,
    };
  }

  // Fixed + ability: e.g. "15 + @abilities.cha.mod"
  const fixedWithAbility = /^(\d+)\s*\+\s*@abilities\.(str|dex|con|int|wis|cha)\.mod$/i.exec(trimmed);
  if (fixedWithAbility && fixedWithAbility[1] && fixedWithAbility[2]) {
    const total = Number(fixedWithAbility[1]);
    return {
      kind: "save-dc",
      base: 10,
      scaling: "fixed",
      fixedBonus: total - 10,
      ability: fixedWithAbility[2].toLowerCase() as AbilityKey,
      miscBonus: 0,
    };
  }

  // 10 (+ misc) + floor(@attributes.hd.total / 2) (+ @abilities.<k>.mod)
  const halfChar =
    /^(\d+)\s*\+\s*floor\(@attributes\.hd\.total\s*\/\s*2\)(?:\s*\+\s*@abilities\.(str|dex|con|int|wis|cha)\.mod)?$/i.exec(
      trimmed,
    );
  if (halfChar && halfChar[1]) {
    const constant = Number(halfChar[1]);
    return {
      kind: "save-dc",
      base: 10,
      scaling: "half-character-level",
      ability: halfChar[2] ? (halfChar[2].toLowerCase() as AbilityKey) : null,
      miscBonus: constant - 10,
    };
  }

  // 10 (+ misc) + floor(@classes.<tag>.level / 2) (+ @abilities.<k>.mod)
  const halfClass =
    /^(\d+)\s*\+\s*floor\(@classes\.([a-zA-Z0-9_-]+)\.level\s*\/\s*2\)(?:\s*\+\s*@abilities\.(str|dex|con|int|wis|cha)\.mod)?$/i.exec(
      trimmed,
    );
  if (halfClass && halfClass[1] && halfClass[2]) {
    const constant = Number(halfClass[1]);
    return {
      kind: "save-dc",
      base: 10,
      scaling: "half-class-level",
      classTag: halfClass[2],
      ability: halfClass[3] ? (halfClass[3].toLowerCase() as AbilityKey) : null,
      miscBonus: constant - 10,
    };
  }

  // 10 (+ misc) + @item.level (+ @abilities.<k>.mod)
  const itemLevel =
    /^(\d+)\s*\+\s*@item\.level(?:\s*\+\s*@abilities\.(str|dex|con|int|wis|cha)\.mod)?$/i.exec(
      trimmed,
    );
  if (itemLevel && itemLevel[1]) {
    const constant = Number(itemLevel[1]);
    return {
      kind: "save-dc",
      base: 10,
      scaling: "item-level",
      ability: itemLevel[2] ? (itemLevel[2].toLowerCase() as AbilityKey) : null,
      miscBonus: constant - 10,
    };
  }

  // 10 + <spellLevel> (+ <misc>) (+ @abilities.<k>.mod)
  const spellLevel =
    /^10\s*\+\s*(\d+)(?:\s*([+-])\s*(\d+))?(?:\s*\+\s*@abilities\.(str|dex|con|int|wis|cha)\.mod)?$/i.exec(
      trimmed,
    );
  if (spellLevel && spellLevel[1]) {
    const miscVal =
      spellLevel[2] && spellLevel[3]
        ? (spellLevel[2] === "-" ? -Number(spellLevel[3]) : Number(spellLevel[3]))
        : 0;
    return {
      kind: "save-dc",
      base: 10,
      scaling: "spell-level",
      fixedBonus: Number(spellLevel[1]),
      ability: spellLevel[4] ? (spellLevel[4].toLowerCase() as AbilityKey) : null,
      miscBonus: miscVal,
    };
  }

  return {
    kind: "save-dc",
    base: 10,
    scaling: "custom",
    ability: detectAbilityReferenceInFormula(trimmed),
    customFormula: trimmed,
  };
}

/* -------------------------------------------------------------------------- */
/*  ValueSpec Compilation & Decompilation (All 5 Modes)                       */
/* -------------------------------------------------------------------------- */

export interface CompiledValueResult {
  readonly value: number | FormulaString | BracketedValue<number>;
  readonly abilitySource: AbilityKey | null;
  readonly minFloor: number | null;
  readonly maxCap: number | null;
  readonly errors: readonly string[];
}

function validateBracketsNonOverlapping(
  brackets: readonly LevelBracketRow[],
  errors: string[],
): void {
  if (brackets.length === 0) {
    errors.push("Level table must contain at least one row");
    return;
  }
  const normalized: Array<{ start: number; end: number; idx: number }> = [];
  for (let i = 0; i < brackets.length; i += 1) {
    const row = brackets[i]!;
    if (!Number.isFinite(row.value)) {
      errors.push(`Level table row ${i + 1} value must be a finite number`);
    }
    if (row.start !== undefined && !Number.isFinite(row.start)) {
      errors.push(`Level table row ${i + 1} start must be a finite number`);
    }
    if (row.end !== undefined && !Number.isFinite(row.end)) {
      errors.push(`Level table row ${i + 1} end must be a finite number`);
    }
    if (row.start !== undefined && row.end !== undefined && row.start > row.end) {
      errors.push(`Level table row ${i + 1} start (${row.start}) cannot exceed end (${row.end})`);
    }
    normalized.push({
      start: row.start ?? -Infinity,
      end: row.end ?? Infinity,
      idx: i,
    });
  }

  for (let i = 0; i < normalized.length; i += 1) {
    for (let j = i + 1; j < normalized.length; j += 1) {
      const a = normalized[i]!;
      const b = normalized[j]!;
      if (Math.max(a.start, b.start) <= Math.min(a.end, b.end)) {
        errors.push(`Level table rows ${a.idx + 1} and ${b.idx + 1} have overlapping ranges`);
      }
    }
  }
}

function negateFormulaIfPenalty(formula: FormulaString, isPenalty: boolean): FormulaString {
  if (!isPenalty) return formula;
  const trimmed = formula.trim();
  if (/^-/.test(trimmed)) return trimmed;
  if (/^\+?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    return n > 0 ? String(-n) : trimmed;
  }
  if (/^@[a-zA-Z0-9_.:-]+$/.test(trimmed)) {
    return `-${trimmed}`;
  }
  return `-(${trimmed})`;
}

export function compileValueSpec(
  spec: ValueSpec,
  options: {
    readonly bonusType?: PF1BonusType;
    readonly forbidBrackets?: boolean;
  } = {},
): CompiledValueResult {
  const errors: string[] = [];
  const isPenalty = options.bonusType === "penalty";

  switch (spec.kind) {
    case "fixed": {
      if (!Number.isFinite(spec.value)) {
        errors.push("Fixed value must be a finite number");
        return { value: 0, abilitySource: null, minFloor: null, maxCap: null, errors };
      }
      const adjusted = isPenalty && spec.value > 0 ? -spec.value : spec.value;
      return {
        value: adjusted,
        abilitySource: null,
        minFloor: null,
        maxCap: null,
        errors,
      };
    }

    case "ability": {
      const baseRef = `@abilities.${spec.ability}.mod`;
      let expr: string;
      switch (spec.multiplier) {
        case 0.5:
          expr = `floor(${baseRef} / 2)`;
          break;
        case 1:
          expr = baseRef;
          break;
        case 1.5:
          expr = `floor(${baseRef} * 1.5)`;
          break;
        case 2:
          expr = `${baseRef} * 2`;
          break;
      }
      return {
        value: negateFormulaIfPenalty(expr, isPenalty),
        abilitySource: spec.ability,
        minFloor: spec.minFloor ?? null,
        maxCap: spec.maxCap ?? null,
        errors,
      };
    }

    case "level": {
      if (spec.source === "class" && (!spec.classTag || slugifyClassTag(spec.classTag).length === 0)) {
        errors.push("Named class scaling requires a class tag");
      }

      if (spec.subMode === "table") {
        if (options.forbidBrackets) {
          errors.push("Level breakpoint tables are not supported for this field");
        }
        validateBracketsNonOverlapping(spec.brackets, errors);
        const field = getLevelSourceBracketField(spec.source, spec.classTag);
        const brackets: BracketEntry<number>[] = spec.brackets.map((row) => ({
          ...(row.start !== undefined ? { start: row.start } : {}),
          ...(row.end !== undefined ? { end: row.end } : {}),
          value: isPenalty && row.value > 0 ? -row.value : row.value,
        }));
        return {
          value: { field, brackets },
          abilitySource: null,
          minFloor: spec.minFloor ?? null,
          maxCap: spec.maxCap ?? null,
          errors,
        };
      }

      const srcPath = getLevelSourceFormulaPath(spec.source, spec.classTag);

      if (spec.subMode === "linear") {
        let expr: string;
        switch (spec.multiplier) {
          case 0.5:
            expr = `floor(${srcPath} / 2)`;
            break;
          case 1:
            expr = srcPath;
            break;
          case 2:
            expr = `${srcPath} * 2`;
            break;
        }
        const offset = spec.offset ?? 0;
        if (offset > 0) {
          expr = `${expr} + ${offset}`;
        } else if (offset < 0) {
          expr = `${expr} - ${Math.abs(offset)}`;
        }
        return {
          value: negateFormulaIfPenalty(expr, isPenalty),
          abilitySource: null,
          minFloor: spec.minFloor ?? null,
          maxCap: spec.maxCap ?? null,
          errors,
        };
      }

      // subMode === "every-n"
      if (!Number.isInteger(spec.everyN) || spec.everyN < 1) {
        errors.push("Step interval (every N levels) must be a positive integer");
      }
      if (!Number.isFinite(spec.baseValue) || !Number.isFinite(spec.stepValue)) {
        errors.push("Level step values must be finite numbers");
      }
      const numerator = spec.indexing === "one-based" ? `(${srcPath} - 1)` : srcPath;
      const divExpr = `floor(${numerator} / ${Math.max(1, Math.trunc(spec.everyN))})`;
      const scaledExpr = spec.stepValue === 1 ? divExpr : `${divExpr} * ${spec.stepValue}`;
      const expr =
        spec.baseValue === 0
          ? scaledExpr
          : `${spec.baseValue} + ${scaledExpr}`;

      return {
        value: negateFormulaIfPenalty(expr, isPenalty),
        abilitySource: null,
        minFloor: spec.minFloor ?? null,
        maxCap: spec.maxCap ?? null,
        errors,
      };
    }

    case "save-dc": {
      const formula = compileSaveDCToFormula(spec);
      const syntax = validateFormulaSyntax(formula);
      if (!syntax.valid) {
        errors.push(`Invalid Save DC formula: ${syntax.error}`);
      }
      return {
        value: formula,
        abilitySource: spec.ability ?? detectAbilityReferenceInFormula(formula),
        minFloor: null,
        maxCap: null,
        errors,
      };
    }

    case "custom-formula": {
      const trimmed = spec.formula.trim();
      const syntax = validateFormulaSyntax(trimmed);
      if (!syntax.valid) {
        errors.push(syntax.error ?? "Invalid formula syntax");
      }
      const finalFormula = negateFormulaIfPenalty(trimmed, isPenalty);
      return {
        value: finalFormula,
        abilitySource: detectAbilityReferenceInFormula(finalFormula),
        minFloor: spec.minFloor ?? null,
        maxCap: spec.maxCap ?? null,
        errors,
      };
    }
  }
}

function unwrapPenaltyNegation(formula: string, bonusType?: PF1BonusType): string {
  const trimmed = formula.trim();
  if (bonusType !== "penalty") return trimmed;
  const wrapped = /^-\((.+)\)$/.exec(trimmed);
  if (wrapped && wrapped[1]) return wrapped[1].trim();
  if (trimmed.startsWith("-@")) return trimmed.slice(1);
  return trimmed;
}

export function decompileValueSpec(
  rawValue: number | FormulaString | BracketedValue<number | FormulaString>,
  options: {
    readonly minFloor?: number | null;
    readonly maxCap?: number | null;
    readonly bonusType?: PF1BonusType;
  } = {},
): ValueSpec | null {
  const minFloor = options.minFloor ?? null;
  const maxCap = options.maxCap ?? null;

  if (typeof rawValue === "number") {
    return { kind: "fixed", value: rawValue };
  }

  if (typeof rawValue === "object") {
    const parsedSource = parseLevelSourceFromPath(rawValue.field);
    if (!parsedSource) return null;
    const brackets: LevelBracketRow[] = [];
    for (let i = 0; i < rawValue.brackets.length; i += 1) {
      const entry = rawValue.brackets[i]!;
      if (typeof entry.value !== "number" || !Number.isFinite(entry.value)) {
        return null;
      }
      brackets.push({
        ...(entry.start !== undefined ? { start: entry.start } : {}),
        ...(entry.end !== undefined ? { end: entry.end } : {}),
        value: entry.value,
      });
    }
    return {
      kind: "level",
      source: parsedSource.source,
      ...(parsedSource.classTag !== undefined ? { classTag: parsedSource.classTag } : {}),
      subMode: "table",
      brackets,
      ...(minFloor !== null ? { minFloor } : {}),
      ...(maxCap !== null ? { maxCap } : {}),
    };
  }

  const trimmed = rawValue.trim();
  const body = unwrapPenaltyNegation(trimmed, options.bonusType);

  // Ability modifier patterns
  const abilityFull = /^@abilities\.(str|dex|con|int|wis|cha)\.mod$/i.exec(body);
  if (abilityFull && abilityFull[1]) {
    return {
      kind: "ability",
      ability: abilityFull[1].toLowerCase() as AbilityKey,
      multiplier: 1,
      ...(minFloor !== null ? { minFloor } : {}),
      ...(maxCap !== null ? { maxCap } : {}),
    };
  }

  const abilityHalf = /^floor\(@abilities\.(str|dex|con|int|wis|cha)\.mod\s*\/\s*2\)$/i.exec(body);
  if (abilityHalf && abilityHalf[1]) {
    return {
      kind: "ability",
      ability: abilityHalf[1].toLowerCase() as AbilityKey,
      multiplier: 0.5,
      ...(minFloor !== null ? { minFloor } : {}),
      ...(maxCap !== null ? { maxCap } : {}),
    };
  }

  const abilityOneHalf = /^floor\(@abilities\.(str|dex|con|int|wis|cha)\.mod\s*\*\s*1\.5\)$/i.exec(body);
  if (abilityOneHalf && abilityOneHalf[1]) {
    return {
      kind: "ability",
      ability: abilityOneHalf[1].toLowerCase() as AbilityKey,
      multiplier: 1.5,
      ...(minFloor !== null ? { minFloor } : {}),
      ...(maxCap !== null ? { maxCap } : {}),
    };
  }

  const abilityDouble = /^@abilities\.(str|dex|con|int|wis|cha)\.mod\s*\*\s*2$/i.exec(body);
  if (abilityDouble && abilityDouble[1]) {
    return {
      kind: "ability",
      ability: abilityDouble[1].toLowerCase() as AbilityKey,
      multiplier: 2,
      ...(minFloor !== null ? { minFloor } : {}),
      ...(maxCap !== null ? { maxCap } : {}),
    };
  }

  // Every-N level patterns (distinguishing 1-based vs 0-based)
  const everyOneBased =
    /^(?:(-?\d+)\s*\+\s*)?floor\(\(@([a-zA-Z0-9_.:-]+)\s*-\s*1\)\s*\/\s*(\d+)\)(?:\s*\*\s*(-?\d+))?$/.exec(body);
  if (everyOneBased && everyOneBased[2] && everyOneBased[3]) {
    const src = parseLevelSourceFromPath(everyOneBased[2]);
    if (src) {
      return {
        kind: "level",
        source: src.source,
        ...(src.classTag !== undefined ? { classTag: src.classTag } : {}),
        subMode: "every-n",
        baseValue: everyOneBased[1] !== undefined ? Number(everyOneBased[1]) : 0,
        stepValue: everyOneBased[4] !== undefined ? Number(everyOneBased[4]) : 1,
        everyN: Number(everyOneBased[3]),
        indexing: "one-based",
        ...(minFloor !== null ? { minFloor } : {}),
        ...(maxCap !== null ? { maxCap } : {}),
      };
    }
  }

  const everyZeroBased =
    /^(?:(-?\d+)\s*\+\s*)?floor\(@([a-zA-Z0-9_.:-]+)\s*\/\s*(\d+)\)(?:\s*\*\s*(-?\d+))?$/.exec(body);
  if (everyZeroBased && everyZeroBased[2] && everyZeroBased[3]) {
    const src = parseLevelSourceFromPath(everyZeroBased[2]);
    const everyN = Number(everyZeroBased[3]);
    const hasBase = everyZeroBased[1] !== undefined;
    const hasStep = everyZeroBased[4] !== undefined;
    // Recognize plain `floor(<src> / 2)` with no base/step as linear 0.5x
    if (src && everyN === 2 && !hasBase && !hasStep) {
      return {
        kind: "level",
        source: src.source,
        ...(src.classTag !== undefined ? { classTag: src.classTag } : {}),
        subMode: "linear",
        multiplier: 0.5,
        ...(minFloor !== null ? { minFloor } : {}),
        ...(maxCap !== null ? { maxCap } : {}),
      };
    }
    if (src) {
      return {
        kind: "level",
        source: src.source,
        ...(src.classTag !== undefined ? { classTag: src.classTag } : {}),
        subMode: "every-n",
        baseValue: hasBase ? Number(everyZeroBased[1]) : 0,
        stepValue: hasStep ? Number(everyZeroBased[4]) : 1,
        everyN,
        indexing: "zero-based",
        ...(minFloor !== null ? { minFloor } : {}),
        ...(maxCap !== null ? { maxCap } : {}),
      };
    }
  }

  // Linear level patterns
  const linearDirect = /^@([a-zA-Z0-9_.:-]+)(?:\s*([+-])\s*(\d+))?$/.exec(body);
  if (linearDirect && linearDirect[1]) {
    const src = parseLevelSourceFromPath(linearDirect[1]);
    if (src) {
      const offset =
        linearDirect[2] && linearDirect[3]
          ? (linearDirect[2] === "-" ? -Number(linearDirect[3]) : Number(linearDirect[3]))
          : 0;
      return {
        kind: "level",
        source: src.source,
        ...(src.classTag !== undefined ? { classTag: src.classTag } : {}),
        subMode: "linear",
        multiplier: 1,
        ...(offset !== 0 ? { offset } : {}),
        ...(minFloor !== null ? { minFloor } : {}),
        ...(maxCap !== null ? { maxCap } : {}),
      };
    }
  }

  const linearHalfWithOffset = /^floor\(@([a-zA-Z0-9_.:-]+)\s*\/\s*2\)\s*([+-])\s*(\d+)$/.exec(body);
  if (linearHalfWithOffset && linearHalfWithOffset[1] && linearHalfWithOffset[2] && linearHalfWithOffset[3]) {
    const src = parseLevelSourceFromPath(linearHalfWithOffset[1]);
    if (src) {
      const offset =
        linearHalfWithOffset[2] === "-"
          ? -Number(linearHalfWithOffset[3])
          : Number(linearHalfWithOffset[3]);
      return {
        kind: "level",
        source: src.source,
        ...(src.classTag !== undefined ? { classTag: src.classTag } : {}),
        subMode: "linear",
        multiplier: 0.5,
        offset,
        ...(minFloor !== null ? { minFloor } : {}),
        ...(maxCap !== null ? { maxCap } : {}),
      };
    }
  }

  const linearDouble = /^@([a-zA-Z0-9_.:-]+)\s*\*\s*2(?:\s*([+-])\s*(\d+))?$/.exec(body);
  if (linearDouble && linearDouble[1]) {
    const src = parseLevelSourceFromPath(linearDouble[1]);
    if (src) {
      const offset =
        linearDouble[2] && linearDouble[3]
          ? (linearDouble[2] === "-" ? -Number(linearDouble[3]) : Number(linearDouble[3]))
          : 0;
      return {
        kind: "level",
        source: src.source,
        ...(src.classTag !== undefined ? { classTag: src.classTag } : {}),
        subMode: "linear",
        multiplier: 2,
        ...(offset !== 0 ? { offset } : {}),
        ...(minFloor !== null ? { minFloor } : {}),
        ...(maxCap !== null ? { maxCap } : {}),
      };
    }
  }

  // Fallback to custom-formula (zero data loss)
  return {
    kind: "custom-formula",
    formula: trimmed,
    ...(minFloor !== null ? { minFloor } : {}),
    ...(maxCap !== null ? { maxCap } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/*  ConditionSpec Compilation & Decompilation                                 */
/* -------------------------------------------------------------------------- */

export interface CompiledConditionResult {
  readonly predicate: PredicateStatement[];
  readonly rulesetScope: RulesetScope;
  readonly requiresDeferred: boolean;
  readonly errors: readonly string[];
}

function compileSingleClause(
  clause: ConditionClause,
  errors: string[],
): { readonly statement: PredicateStatement; readonly requiresDeferred: boolean } | null {
  switch (clause.kind) {
    case "preset": {
      const preset = getConditionPreset(clause.presetId);
      if (!preset) {
        errors.push(`Unknown condition preset "${clause.presetId}"`);
        return null;
      }
      return { statement: preset.predicate, requiresDeferred: preset.requiresDeferred };
    }
    case "item-toggle": {
      const slug = clause.optionSlug.trim();
      if (!slug) {
        errors.push("Toggle condition requires an option slug");
        return null;
      }
      return {
        statement: buildTogglePredicate(slug, clause.state),
        requiresDeferred: false,
      };
    }
    case "target-marked": {
      const slug = clause.markSlug.trim();
      if (!slug) {
        errors.push("Target mark condition requires a mark slug");
        return null;
      }
      return {
        statement: buildTargetMarkedPredicate(slug),
        requiresDeferred: true,
      };
    }
    case "target-choice": {
      const flag = clause.choiceFlag.trim();
      if (!flag) {
        errors.push("Target choice condition requires a choice flag");
        return null;
      }
      return {
        statement: buildTargetChoicePredicate(flag),
        requiresDeferred: true,
      };
    }
    case "save-against": {
      const descriptor = clause.descriptor.trim();
      if (!descriptor) {
        errors.push("Save-against condition requires a descriptor");
        return null;
      }
      return {
        statement: buildSaveAgainstPredicate(descriptor),
        requiresDeferred: true,
      };
    }
    case "raw-predicate":
      return {
        statement: clause.statement,
        requiresDeferred: predicateRequiresDeferred([clause.statement]),
      };
  }
}

export function compileConditionSpec(conditions: ConditionSpec): CompiledConditionResult {
  const errors: string[] = [];
  const statements: PredicateStatement[] = [];
  let requiresDeferred = false;

  for (let i = 0; i < conditions.clauses.length; i += 1) {
    const compiled = compileSingleClause(conditions.clauses[i]!, errors);
    if (!compiled) continue;
    statements.push(compiled.statement);
    if (compiled.requiresDeferred) {
      requiresDeferred = true;
    }
  }

  let predicate: PredicateStatement[];
  if (statements.length === 0) {
    predicate = [];
  } else if (statements.length === 1) {
    predicate = [statements[0]!];
  } else if (conditions.combinator === "or") {
    predicate = [{ or: statements }];
  } else {
    predicate = statements;
  }

  if (predicateRequiresDeferred(predicate)) {
    requiresDeferred = true;
  }

  return {
    predicate,
    rulesetScope: conditions.rulesetScope,
    requiresDeferred,
    errors,
  };
}

function decompileSinglePredicate(stmt: PredicateStatement): ConditionClause {
  const preset = findConditionPresetByPredicate(stmt);
  if (preset) {
    return { kind: "preset", presetId: preset.id };
  }

  if (typeof stmt === "string") {
    if (stmt.startsWith("self:option:")) {
      return {
        kind: "item-toggle",
        optionSlug: stmt,
        state: "on",
      };
    }
    if (stmt.startsWith("target:marked:")) {
      return {
        kind: "target-marked",
        markSlug: stmt.slice("target:marked:".length),
      };
    }
    const choiceMatch = /^target:type:\{choice:([a-zA-Z0-9_.-]+)\}$/.exec(stmt);
    if (choiceMatch && choiceMatch[1]) {
      return {
        kind: "target-choice",
        choiceFlag: choiceMatch[1],
      };
    }
    if (stmt.startsWith("save:against:")) {
      return {
        kind: "save-against",
        descriptor: stmt.slice("save:against:".length),
      };
    }
    return { kind: "raw-predicate", statement: stmt };
  }

  if ("not" in stmt && typeof stmt.not === "string" && stmt.not.startsWith("self:option:")) {
    return {
      kind: "item-toggle",
      optionSlug: stmt.not,
      state: "off",
    };
  }

  return { kind: "raw-predicate", statement: stmt };
}

export function decompileConditionSpec(
  predicate: readonly PredicateStatement[] | undefined,
  rulesetScope: RulesetScope | undefined,
): ConditionSpec {
  const scope: RulesetScope = rulesetScope ?? "always";
  if (!predicate || predicate.length === 0) {
    return { combinator: "and", clauses: [], rulesetScope: scope };
  }

  // Single `{ or: [...] }` statement that is not itself a canonical preset (such as armor-light-or-none)
  if (
    predicate.length === 1
    && typeof predicate[0] === "object"
    && predicate[0] !== null
    && "or" in predicate[0]
    && !findConditionPresetByPredicate(predicate[0])
  ) {
    return {
      combinator: "or",
      clauses: predicate[0].or.map(decompileSinglePredicate),
      rulesetScope: scope,
    };
  }

  return {
    combinator: "and",
    clauses: predicate.map(decompileSinglePredicate),
    rulesetScope: scope,
  };
}

/* -------------------------------------------------------------------------- */
/*  Opaque Metadata Extraction & Injection                                    */
/* -------------------------------------------------------------------------- */

const BASE_RULE_KEYS = new Set<string>([
  "key",
  "id",
  "label",
  "sourceTag",
  "priority",
  "specificityTier",
  "predicate",
  "rulesetScope",
  "ignored",
  "citation",
]);

function extractOpaqueMetadata(
  rule: PF1RuleElementSource,
  knownKeys: ReadonlySet<string>,
): OpaqueRuleMetadata {
  const raw = rule as unknown as Record<string, unknown>;
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (BASE_RULE_KEYS.has(k) || knownKeys.has(k)) continue;
    if (v !== undefined) {
      extra[k] = v;
    }
  }
  const hasExtra = Object.keys(extra).length > 0;

  return {
    ...(rule.id !== undefined ? { id: rule.id } : {}),
    ...(rule.sourceTag !== undefined ? { sourceTag: rule.sourceTag } : {}),
    ...(rule.priority !== undefined ? { priority: rule.priority } : {}),
    ...(rule.specificityTier !== undefined ? { specificityTier: rule.specificityTier } : {}),
    ...(rule.citation !== undefined
      ? {
        citation: {
          ...rule.citation,
          originalBookVerified: false,
        },
      }
      : {}),
    ...(rule.key === "FlatModifier" && rule.deferred !== undefined ? { deferred: rule.deferred } : {}),
    ...(hasExtra ? { extraFields: extra } : {}),
  };
}

function sanitizeCitation(citation: RuleCitation | undefined): RuleCitation | undefined {
  if (!citation) return undefined;
  return {
    book: citation.book,
    ...(citation.page !== undefined ? { page: citation.page } : {}),
    ...(citation.faqId !== undefined ? { faqId: citation.faqId } : {}),
    originalBookVerified: false,
  };
}

function buildBaseRulePayload(
  draft: EffectDraft,
  cond: CompiledConditionResult,
): Record<string, unknown> {
  const meta = draft.metadata;
  const citation = sanitizeCitation(meta.citation);
  return {
    ...(meta.extraFields ? { ...meta.extraFields } : {}),
    ...(meta.id !== undefined && meta.id.trim().length > 0 ? { id: meta.id.trim() } : {}),
    ...(draft.label.length > 0 ? { label: draft.label } : {}),
    ...(meta.sourceTag !== undefined && meta.sourceTag.trim().length > 0
      ? { sourceTag: meta.sourceTag.trim() }
      : {}),
    ...(meta.priority !== undefined ? { priority: meta.priority } : {}),
    ...(meta.specificityTier !== undefined ? { specificityTier: meta.specificityTier } : {}),
    ...(citation !== undefined ? { citation } : {}),
    predicate: cond.predicate,
    rulesetScope: cond.rulesetScope,
    ignored: draft.ignored,
  };
}

/* -------------------------------------------------------------------------- */
/*  Compile EffectDraft -> Validated PF1RuleElementSource                     */
/* -------------------------------------------------------------------------- */

export type CompileEffectResult =
  | {
    readonly valid: true;
    readonly rule: PF1RuleElementSource;
    readonly errors: readonly string[];
    readonly warnings: readonly string[];
  }
  | {
    readonly valid: false;
    readonly rule?: undefined;
    readonly errors: readonly string[];
    readonly warnings: readonly string[];
  };

export interface CompiledActivatedPowerActionSpec {
  readonly actionCost: "standard" | "move" | "swift" | "free" | "immediate" | "full-round";
  readonly usesMode: "at-will" | "per-day" | "charges";
  readonly usesMax: number | null;
  readonly casterLevel: number | FormulaString | null;
  readonly save: { readonly type: SaveKey; readonly dc: FormulaString } | null;
  readonly errors: readonly string[];
}

/**
 * Compiles optional `system.actions` activation details for an Activated Power draft,
 * guaranteeing `save.dc` is always a validated non-empty `FormulaString`.
 */
export function compileActivatedPowerActionSpec(
  draft: ActivatedPowerEffectDraft,
): CompiledActivatedPowerActionSpec | null {
  if (!draft.activation) return null;
  const act = draft.activation;
  const errors: string[] = [];

  let casterLevel: number | FormulaString | null = null;
  if (typeof act.casterLevel === "number") {
    casterLevel = act.casterLevel;
  } else if (act.casterLevel) {
    const compiledCl = compileValueSpec(act.casterLevel, { forbidBrackets: true });
    errors.push(...compiledCl.errors);
    if (typeof compiledCl.value === "number" || typeof compiledCl.value === "string") {
      casterLevel = compiledCl.value;
    }
  }

  let save: { readonly type: SaveKey; readonly dc: FormulaString } | null = null;
  if (act.save) {
    const dcFormula = compileSaveDCToFormula(act.save.dc);
    const syntax = validateFormulaSyntax(dcFormula);
    if (!syntax.valid) {
      errors.push(`Invalid activation Save DC: ${syntax.error}`);
    }
    save = { type: act.save.type, dc: dcFormula };
  }

  return {
    actionCost: act.actionCost,
    usesMode: act.usesMode,
    usesMax: act.usesMode === "at-will" ? null : (act.usesMax ?? 1),
    casterLevel,
    save,
    errors,
  };
}

export function compileEffectDraftToRule(draft: EffectDraft): CompileEffectResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (draft.cardKind === "raw-rule") {
    const rawCandidate = {
      ...draft.rawRule,
      ...(draft.rawRule.citation
        ? { citation: sanitizeCitation(draft.rawRule.citation) }
        : {}),
      ...(draft.ignored !== undefined ? { ignored: draft.ignored } : {}),
    };
    const validated = validateRuleElement(rawCandidate);
    if (!validated.valid || !validated.rule) {
      return { valid: false, errors: validated.errors, warnings };
    }
    return { valid: true, rule: validated.rule, errors: [], warnings };
  }

  const cond = compileConditionSpec(draft.conditions);
  errors.push(...cond.errors);
  const base = buildBaseRulePayload(draft, cond);

  let candidate: Record<string, unknown>;

  switch (draft.cardKind) {
    case "bonus": {
      const cleanedSelectors = draft.selectors.map((s) => s.trim()).filter((s) => s.length > 0);
      if (cleanedSelectors.length === 0) {
        errors.push("Select at least one target for this modifier");
      }
      const compiledVal = compileValueSpec(draft.value, { bonusType: draft.bonusType });
      errors.push(...compiledVal.errors);

      // Paizo June 2013 FAQ: auto-detect abilitySource in BOTH guided Ability mode AND custom formula mode
      const abilitySource: AbilityKey | null =
        draft.abilitySourceOverride !== undefined && draft.abilitySourceOverride !== null
          ? draft.abilitySourceOverride
          : compiledVal.abilitySource;

      const abilityDerivation: AbilityDerivation =
        abilitySource !== null
          ? (draft.abilityDerivationOverride && draft.abilityDerivationOverride !== "none"
            ? draft.abilityDerivationOverride
            : (draft.bonusType === "untyped" ? "untypedAbilityMod" : "typedFromAbility"))
          : "none";

      if (draft.bonusType === "inherent") {
        if (cleanedSelectors.some((sel) => !isAbilitySelector(sel))) {
          warnings.push("Inherent bonuses only apply to ability scores under PF1e RAW");
        }
        if (typeof compiledVal.value === "number" && compiledVal.value > 5) {
          warnings.push("Inherent bonuses are capped at +5 under PF1e RAW");
        }
      }

      const deferred = Boolean(draft.metadata.deferred || cond.requiresDeferred);
      const selectorPayload =
        cleanedSelectors.length === 1 ? cleanedSelectors[0]! : cleanedSelectors;

      candidate = {
        ...base,
        key: "FlatModifier",
        selector: selectorPayload,
        value: compiledVal.value,
        bonusType: draft.bonusType,
        abilitySource,
        abilityDerivation,
        critical: draft.critical ?? null,
        damageType: draft.damageType ?? null,
        minFloor: compiledVal.minFloor,
        maxCap: compiledVal.maxCap,
        deferred,
      };
      break;
    }

    case "damage-dice": {
      const cleanedSelectors = draft.selectors.map((s) => s.trim()).filter((s) => s.length > 0);
      if (cleanedSelectors.length === 0) {
        errors.push("Select at least one attack scope for extra damage dice");
      }

      let diceNumber: number | FormulaString | BracketedValue<number> | undefined;
      if (draft.diceCount) {
        const compiledDice = compileValueSpec(draft.diceCount);
        errors.push(...compiledDice.errors);
        diceNumber = compiledDice.value;
      }

      const selectorPayload =
        cleanedSelectors.length === 1 ? cleanedSelectors[0]! : cleanedSelectors;

      candidate = {
        ...base,
        key: "DamageDice",
        selector: selectorPayload,
        ...(diceNumber !== undefined ? { diceNumber } : {}),
        dieSize: draft.dieSize ?? null,
        damageType: draft.damageType.trim(),
        category: draft.category,
        multiplyOnCrit: draft.multiplyOnCrit,
        sizeStepDelta: draft.sizeStepDelta ?? null,
        overrideBaseDie: draft.overrideBaseDie ?? null,
      };
      break;
    }

    case "resistance-dr": {
      const needsValue =
        draft.kind === "dr" || draft.kind === "energy-resistance" || draft.kind === "hardness";

      let compiledValue: number | FormulaString | BracketedValue<number> | undefined;
      if (needsValue) {
        if (!draft.value) {
          errors.push(`Amount is required for "${draft.kind}"`);
        } else {
          const valRes = compileValueSpec(draft.value);
          errors.push(...valRes.errors);
          compiledValue = valRes.value;
        }
      }

      let compiledPoolMax: number | FormulaString | null = null;
      if (draft.poolMax) {
        const poolRes = compileValueSpec(draft.poolMax, { forbidBrackets: true });
        errors.push(...poolRes.errors);
        if (typeof poolRes.value === "number" || typeof poolRes.value === "string") {
          compiledPoolMax = poolRes.value;
        }
      }

      const cleanedEnergy = draft.energyTypes.map((e) => e.trim()).filter(Boolean);
      const cleanedConds = draft.conditionOrTraitImmunities.map((c) => c.trim()).filter(Boolean);
      const cleanedBypassTraits = draft.bypassTraits.map((t) => t.trim()).filter(Boolean);

      const bypass =
        draft.kind === "dr"
          ? {
            logic: cleanedBypassTraits.length === 0 ? ("none" as const) : draft.bypassLogic,
            traits: draft.bypassLogic === "none" ? [] : cleanedBypassTraits,
          }
          : undefined;

      candidate = {
        ...base,
        key: "ResistanceDR",
        kind: draft.kind,
        ...(needsValue && compiledValue !== undefined ? { value: compiledValue } : {}),
        ...(cleanedEnergy.length > 0 ? { energyTypes: cleanedEnergy } : {}),
        ...(cleanedConds.length > 0 ? { conditionOrTraitImmunities: cleanedConds } : {}),
        ...(bypass !== undefined ? { bypass } : {}),
        poolMax: compiledPoolMax,
        stackingMode: draft.stackingMode,
      };
      break;
    }

    case "stat-replacement": {
      candidate = {
        ...base,
        key: "StatReplacement",
        target: draft.target,
        replacesAbility: draft.replacesAbility,
        withAbility: draft.withAbility,
        mode: draft.mode,
        respectsArmorMaxDex: draft.respectsArmorMaxDex,
        denyWhenFlatFooted: draft.denyWhenFlatFooted,
      };
      break;
    }

    case "toggle-mode": {
      const optionSlug =
        draft.option.trim().length > 0
          ? draft.option.trim()
          : `self:option:${slugifyIdentifier(draft.label, "custom-mode")}`;
      const domain = draft.domain.trim().length > 0 ? draft.domain.trim() : "all";
      const exclusives = draft.mutuallyExclusiveWith.map((e) => e.trim()).filter(Boolean);

      candidate = {
        ...base,
        key: "RollOption",
        domain,
        option: optionSlug,
        toggleable: draft.toggleable,
        defaultValue: draft.defaultValue,
        placement: draft.placement,
        actionCost: draft.actionCost,
        resourceCost: draft.resourceCost ?? null,
        ...(exclusives.length > 0 ? { mutuallyExclusiveWith: exclusives } : {}),
        ...(draft.suboptions.length > 0
          ? {
            suboptions: draft.suboptions.map((sub) => ({
              value: sub.value.trim(),
              label: sub.label.trim(),
              ...(sub.predicate && sub.predicate.length > 0 ? { predicate: [...sub.predicate] } : {}),
            })),
          }
          : {}),
      };
      break;
    }

    case "activated-power": {
      if (draft.activation) {
        const actSpec = compileActivatedPowerActionSpec(draft);
        if (actSpec) {
          errors.push(...actSpec.errors);
        }
      }

      let inlineEffectPayload: SpellEffectLinkRule["inlineEffect"] = null;
      if (draft.linkMode === "inline" && draft.inlineEffect) {
        const childRules: PF1RuleElementSource[] = [];
        for (let i = 0; i < draft.inlineEffect.childDrafts.length; i += 1) {
          const childRes = compileEffectDraftToRule(draft.inlineEffect.childDrafts[i]!);
          if (!childRes.valid) {
            for (const err of childRes.errors) {
              errors.push(`Inline effect #${i + 1}: ${err}`);
            }
          } else {
            childRules.push(childRes.rule);
          }
        }
        const cleanedConditions = draft.inlineEffect.conditions.map((c) => c.trim()).filter(Boolean);
        inlineEffectPayload = {
          name: draft.inlineEffect.name.trim() || draft.label.trim() || "Activated Effect",
          ...(draft.inlineEffect.img ? { img: draft.inlineEffect.img.trim() } : {}),
          subType: draft.inlineEffect.subType,
          ...(cleanedConditions.length > 0 ? { conditions: cleanedConditions } : {}),
          rules: childRules,
        };
      }

      const durationFormula =
        draft.duration.units === "concentration" || draft.duration.units === "permanent"
          ? draft.duration.formula.trim()
          : (draft.duration.formula.trim() || "1");

      candidate = {
        ...base,
        key: "SpellEffectLink",
        effectUuid: draft.linkMode === "compendium" ? (draft.effectUuid?.trim() ?? null) : null,
        inlineEffect: inlineEffectPayload,
        targetScope: draft.targetScope,
        applyOn: draft.applyOn,
        personalRangeGuard: draft.personalRangeGuard,
        duration: {
          formula: durationFormula,
          units: draft.duration.units,
          ...(draft.duration.concentrationPlusRounds !== undefined
            ? { concentrationPlusRounds: draft.duration.concentrationPlusRounds }
            : {}),
          ...(draft.duration.dismissible !== undefined
            ? { dismissible: draft.duration.dismissible }
            : {}),
        },
        shadowMagic: draft.shadowMagic ?? null,
      };
      break;
    }

    case "critical-spec": {
      const cleanedSelectors = draft.selectors.map((s) => s.trim()).filter((s) => s.length > 0);
      if (cleanedSelectors.length === 0) {
        errors.push("Select at least one weapon or attack scope for critical upgrade");
      }

      let confirmBonus: number | FormulaString | undefined;
      if (draft.confirmBonus) {
        const res = compileValueSpec(draft.confirmBonus, { forbidBrackets: true });
        errors.push(...res.errors);
        if (typeof res.value === "number" || typeof res.value === "string") {
          confirmBonus = res.value;
        }
      }

      let onCritPayload: CriticalSpecRule["onCritApplyCondition"] | undefined;
      if (draft.onCritApplyCondition) {
        const onCrit = draft.onCritApplyCondition;
        let savePayload: { type: SaveKey; dc: FormulaString } | undefined;
        if (onCrit.save) {
          const dcFormula = compileSaveDCToFormula(onCrit.save.dc);
          const syntax = validateFormulaSyntax(dcFormula);
          if (!syntax.valid) {
            errors.push(`Invalid on-crit Save DC: ${syntax.error}`);
          }
          savePayload = { type: onCrit.save.type, dc: dcFormula };
        }
        onCritPayload = {
          conditionId: onCrit.conditionId.trim(),
          duration: onCrit.duration.trim(),
          ...(savePayload ? { save: savePayload } : {}),
        };
      }

      const selectorPayload =
        cleanedSelectors.length === 1 ? cleanedSelectors[0]! : cleanedSelectors;

      candidate = {
        ...base,
        key: "CriticalSpec",
        selector: selectorPayload,
        ...(draft.threatExpansionMode === "double"
          ? {
            threatExpansionSource: draft.threatExpansionSource ?? "keen",
            threatRangeMultiplier: 2,
          }
          : draft.threatExpansionMode === "flat"
            ? {
              threatExpansionSource: "flat",
              flatThreatExpand: draft.flatThreatExpand ?? 1,
            }
            : {}),
        ...(draft.multiplierDelta !== undefined && draft.multiplierDelta !== 0
          ? { multiplierDelta: draft.multiplierDelta }
          : {}),
        ...(confirmBonus !== undefined ? { confirmBonus } : {}),
        ...(onCritPayload !== undefined ? { onCritApplyCondition: onCritPayload } : {}),
      };
      break;
    }

    case "aura": {
      const slug =
        draft.slug.trim().length > 0
          ? draft.slug.trim()
          : slugifyIdentifier(draft.label, "custom-aura");
      const radiusRes = compileValueSpec(draft.radiusFt, { forbidBrackets: true });
      errors.push(...radiusRes.errors);

      const compiledEffects: AuraRule["effects"] = [];
      for (let i = 0; i < draft.effects.length; i += 1) {
        const child = draft.effects[i]!;
        let inlineRules: PF1RuleElementSource[] | undefined;
        if (child.childDrafts && child.childDrafts.length > 0) {
          inlineRules = [];
          for (let j = 0; j < child.childDrafts.length; j += 1) {
            const subRes = compileEffectDraftToRule(child.childDrafts[j]!);
            if (!subRes.valid) {
              for (const err of subRes.errors) {
                errors.push(`Aura effect #${i + 1}, rule #${j + 1}: ${err}`);
              }
            } else {
              inlineRules.push(subRes.rule);
            }
          }
        }

        let savePayload:
          | { type: SaveKey; dc: FormulaString; immuneOnSuccessHours?: number }
          | undefined;
        if (child.save) {
          const dcFormula = compileSaveDCToFormula(child.save.dc);
          const syntax = validateFormulaSyntax(dcFormula);
          if (!syntax.valid) {
            errors.push(`Aura effect #${i + 1} invalid Save DC: ${syntax.error}`);
          }
          savePayload = {
            type: child.save.type,
            dc: dcFormula,
            ...(child.save.immuneOnSuccessHours !== undefined
              ? { immuneOnSuccessHours: child.save.immuneOnSuccessHours }
              : {}),
          };
        }

        compiledEffects.push({
          ...(child.uuid && child.uuid.trim().length > 0 ? { uuid: child.uuid.trim() } : {}),
          ...(inlineRules !== undefined ? { inlineRules } : {}),
          ...(savePayload !== undefined ? { save: savePayload } : {}),
          ...(child.predicate && child.predicate.length > 0
            ? { predicate: [...child.predicate] }
            : {}),
        });
      }

      candidate = {
        ...base,
        key: "Aura",
        slug,
        radiusFt: radiusRes.value,
        shape: draft.shape,
        affects: draft.affects,
        requiresLineOfEffect: draft.requiresLineOfEffect,
        suppressesMagic: draft.suppressesMagic,
        powerType: draft.powerType,
        effects: compiledEffects,
        ...(draft.visual !== undefined ? { visual: draft.visual } : {}),
      };
      break;
    }

    case "action-trigger": {
      let compiledOutcome: ActionTriggerRule["outcome"];
      switch (draft.outcome.kind) {
        case "apply-condition": {
          let savePayload: { type: SaveKey; dc: FormulaString } | undefined;
          if (draft.outcome.save) {
            const dcFormula = compileSaveDCToFormula(draft.outcome.save.dc);
            const syntax = validateFormulaSyntax(dcFormula);
            if (!syntax.valid) {
              errors.push(`Invalid trigger Save DC: ${syntax.error}`);
            }
            savePayload = { type: draft.outcome.save.type, dc: dcFormula };
          }
          compiledOutcome = {
            kind: "apply-condition",
            conditionId: draft.outcome.conditionId.trim(),
            duration: draft.outcome.duration.trim(),
            ...(savePayload ? { save: savePayload } : {}),
          };
          break;
        }
        case "free-maneuver":
          compiledOutcome = {
            kind: "free-maneuver",
            maneuver: draft.outcome.maneuver,
            ...(draft.outcome.bonus && draft.outcome.bonus.trim().length > 0
              ? { bonus: draft.outcome.bonus.trim() }
              : {}),
          };
          break;
        case "apply-damage":
          compiledOutcome = {
            kind: "apply-damage",
            formula: draft.outcome.formula.trim(),
            damageType: draft.outcome.damageType.trim(),
          };
          break;
        case "modify-save-damage":
          compiledOutcome = {
            kind: "modify-save-damage",
            onPassMultiplier: draft.outcome.onPassMultiplier,
            ...(draft.outcome.onFailMultiplier !== undefined
              ? { onFailMultiplier: draft.outcome.onFailMultiplier }
              : {}),
          };
          break;
        case "prompt-reaction":
          compiledOutcome = {
            kind: "prompt-reaction",
            promptLabel: draft.outcome.promptLabel.trim(),
            opposedRoll: draft.outcome.opposedRoll,
            onSuccess: draft.outcome.onSuccess.trim(),
          };
          break;
        case "maintain-concentration":
          compiledOutcome = {
            kind: "maintain-concentration",
            ...(draft.outcome.actionCostOverride !== undefined
              ? { actionCostOverride: draft.outcome.actionCostOverride }
              : {}),
          };
          break;
      }

      candidate = {
        ...base,
        key: "ActionTrigger",
        event: draft.event,
        actionCost: draft.actionCost,
        ...(draft.weaponPreconditions !== undefined
          ? { weaponPreconditions: draft.weaponPreconditions }
          : {}),
        resourceCost: draft.resourceCost ?? null,
        outcome: compiledOutcome,
      };
      break;
    }

    case "grant-item": {
      candidate = {
        ...base,
        key: "GrantItem",
        uuid: draft.uuid.trim(),
        ...(draft.minLevel !== undefined ? { minLevel: draft.minLevel } : {}),
        ...(draft.maxLevel !== undefined ? { maxLevel: draft.maxLevel } : {}),
        inMemoryOnly: draft.inMemoryOnly,
        allowDuplicate: draft.allowDuplicate,
        trackAsBonusFeat: draft.trackAsBonusFeat,
        ...(draft.preselectChoices && Object.keys(draft.preselectChoices).length > 0
          ? { preselectChoices: { ...draft.preselectChoices } }
          : {}),
        // Always emit complete onDeleteActions pair
        onDeleteActions: {
          grantee: draft.onDeleteActions?.grantee ?? "detach",
          granter: draft.onDeleteActions?.granter ?? "cascade",
        },
      };
      break;
    }

    case "choice-prompt": {
      const flag =
        draft.flag.trim().length > 0
          ? draft.flag.trim()
          : slugifyIdentifier(draft.label || draft.prompt, "choice");
      const choicesPayload =
        draft.choiceSource.kind === "query"
          ? {
            query: draft.choiceSource.query,
            ...(draft.choiceSource.pack && draft.choiceSource.pack.trim().length > 0
              ? { pack: draft.choiceSource.pack.trim() }
              : {}),
            ...(draft.choiceSource.filter ? { filter: { ...draft.choiceSource.filter } } : {}),
          }
          : draft.choiceSource.choices.map((c) => ({
            value: c.value.trim(),
            label: c.label.trim(),
            ...(c.predicate && c.predicate.length > 0 ? { predicate: [...c.predicate] } : {}),
          }));

      candidate = {
        ...base,
        key: "ChoiceSet",
        flag,
        prompt: draft.prompt.trim(),
        choices: choicesPayload,
        adjustName: draft.adjustName,
        ...(draft.rollOptionPrefix && draft.rollOptionPrefix.trim().length > 0
          ? { rollOptionPrefix: draft.rollOptionPrefix.trim() }
          : {}),
        eitrGroupUpgrade: draft.eitrGroupUpgrade,
      };
      break;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  const validated = validateRuleElement(candidate);
  if (!validated.valid || !validated.rule) {
    return { valid: false, errors: validated.errors, warnings };
  }

  return {
    valid: true,
    rule: validated.rule,
    errors: [],
    warnings,
  };
}

/* -------------------------------------------------------------------------- */
/*  Decompile PF1RuleElementSource -> Lossless EffectDraft                    */
/* -------------------------------------------------------------------------- */

const FLAT_MODIFIER_KNOWN_KEYS = new Set<string>([
  "selector",
  "value",
  "bonusType",
  "abilitySource",
  "abilityDerivation",
  "critical",
  "damageType",
  "maxCap",
  "minFloor",
  "deferred",
]);

const DAMAGE_DICE_KNOWN_KEYS = new Set<string>([
  "selector",
  "diceNumber",
  "dieSize",
  "damageType",
  "category",
  "multiplyOnCrit",
  "sizeStepDelta",
  "overrideBaseDie",
]);

const RESISTANCE_DR_KNOWN_KEYS = new Set<string>([
  "kind",
  "value",
  "energyTypes",
  "conditionOrTraitImmunities",
  "bypass",
  "poolMax",
  "stackingMode",
]);

const STAT_REPLACEMENT_KNOWN_KEYS = new Set<string>([
  "target",
  "replacesAbility",
  "withAbility",
  "mode",
  "respectsArmorMaxDex",
  "denyWhenFlatFooted",
]);

const ROLL_OPTION_KNOWN_KEYS = new Set<string>([
  "domain",
  "option",
  "toggleable",
  "defaultValue",
  "placement",
  "suboptions",
  "mutuallyExclusiveWith",
  "actionCost",
  "resourceCost",
]);

const SPELL_EFFECT_LINK_KNOWN_KEYS = new Set<string>([
  "effectUuid",
  "inlineEffect",
  "targetScope",
  "applyOn",
  "personalRangeGuard",
  "duration",
  "shadowMagic",
]);

const CRITICAL_SPEC_KNOWN_KEYS = new Set<string>([
  "selector",
  "threatExpansionSource",
  "threatRangeMultiplier",
  "flatThreatExpand",
  "multiplierDelta",
  "confirmBonus",
  "onCritApplyCondition",
]);

const AURA_KNOWN_KEYS = new Set<string>([
  "slug",
  "radiusFt",
  "shape",
  "affects",
  "requiresLineOfEffect",
  "suppressesMagic",
  "powerType",
  "effects",
  "visual",
]);

const ACTION_TRIGGER_KNOWN_KEYS = new Set<string>([
  "event",
  "actionCost",
  "weaponPreconditions",
  "resourceCost",
  "outcome",
]);

const GRANT_ITEM_KNOWN_KEYS = new Set<string>([
  "uuid",
  "minLevel",
  "maxLevel",
  "inMemoryOnly",
  "allowDuplicate",
  "trackAsBonusFeat",
  "preselectChoices",
  "onDeleteActions",
]);

const CHOICE_SET_KNOWN_KEYS = new Set<string>([
  "flag",
  "prompt",
  "choices",
  "adjustName",
  "rollOptionPrefix",
  "eitrGroupUpgrade",
]);

function makeRawRuleFallback(
  rule: PF1RuleElementSource,
  fallbackReason: string,
): RawRuleEffectDraft {
  return {
    cardKind: "raw-rule",
    label: rule.label ?? "",
    ignored: rule.ignored ?? false,
    conditions: decompileConditionSpec(rule.predicate, rule.rulesetScope),
    metadata: extractOpaqueMetadata(rule, new Set<string>()),
    rawRule: rule,
    fallbackReason,
  };
}

export function decompileRuleToEffectDraft(rule: PF1RuleElementSource): EffectDraft {
  const conditions = decompileConditionSpec(rule.predicate, rule.rulesetScope);
  const label = rule.label ?? "";
  const ignored = rule.ignored ?? false;

  switch (rule.key) {
    case "FlatModifier": {
      const valueSpec = decompileValueSpec(rule.value, {
        minFloor: rule.minFloor ?? null,
        maxCap: rule.maxCap ?? null,
        bonusType: rule.bonusType,
      });
      if (!valueSpec) {
        return makeRawRuleFallback(
          rule,
          "Complex bracketed value preserved in raw rule mode",
        );
      }
      const selectors = Array.isArray(rule.selector) ? [...rule.selector] : [rule.selector];
      const draft: BonusEffectDraft = {
        cardKind: "bonus",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, FLAT_MODIFIER_KNOWN_KEYS),
        selectors,
        bonusType: rule.bonusType,
        value: valueSpec,
        ...(rule.critical !== undefined ? { critical: rule.critical } : {}),
        ...(rule.damageType !== undefined ? { damageType: rule.damageType } : {}),
        ...(rule.abilitySource !== undefined && rule.abilitySource !== null
          ? { abilitySourceOverride: rule.abilitySource }
          : {}),
        ...(rule.abilityDerivation !== undefined && rule.abilityDerivation !== "none"
          ? { abilityDerivationOverride: rule.abilityDerivation }
          : {}),
      };
      return draft;
    }

    case "DamageDice": {
      let diceCount: ValueSpec | null = null;
      if (rule.diceNumber !== undefined) {
        const parsed = decompileValueSpec(rule.diceNumber);
        if (!parsed) {
          return makeRawRuleFallback(rule, "Complex damage dice bracket preserved in raw rule mode");
        }
        diceCount = parsed;
      }
      const selectors = Array.isArray(rule.selector) ? [...rule.selector] : [rule.selector];
      const draft: DamageDiceEffectDraft = {
        cardKind: "damage-dice",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, DAMAGE_DICE_KNOWN_KEYS),
        selectors,
        diceCount,
        dieSize: rule.dieSize ?? null,
        damageType: rule.damageType,
        category: rule.category,
        multiplyOnCrit: rule.multiplyOnCrit ?? (rule.category === "weapon-base"),
        sizeStepDelta: rule.sizeStepDelta ?? null,
        overrideBaseDie: rule.overrideBaseDie ?? null,
      };
      return draft;
    }

    case "ResistanceDR": {
      let valueSpec: ValueSpec | null = null;
      if (rule.value !== undefined) {
        const parsed = decompileValueSpec(rule.value);
        if (!parsed) {
          return makeRawRuleFallback(rule, "Complex resistance bracket preserved in raw rule mode");
        }
        valueSpec = parsed;
      }
      let poolMaxSpec: ValueSpec | null = null;
      if (rule.poolMax !== undefined && rule.poolMax !== null) {
        const parsed = decompileValueSpec(rule.poolMax);
        if (!parsed) {
          return makeRawRuleFallback(rule, "Complex poolMax preserved in raw rule mode");
        }
        poolMaxSpec = parsed;
      }
      const draft: ResistanceDREffectDraft = {
        cardKind: "resistance-dr",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, RESISTANCE_DR_KNOWN_KEYS),
        kind: rule.kind,
        value: valueSpec,
        energyTypes: rule.energyTypes ? [...rule.energyTypes] : [],
        conditionOrTraitImmunities: rule.conditionOrTraitImmunities
          ? [...rule.conditionOrTraitImmunities]
          : [],
        bypassLogic: rule.bypass?.logic ?? "none",
        bypassTraits: rule.bypass?.traits ? [...rule.bypass.traits] : [],
        poolMax: poolMaxSpec,
        stackingMode: rule.stackingMode ?? "highest-only",
      };
      return draft;
    }

    case "StatReplacement": {
      const draft: StatReplacementEffectDraft = {
        cardKind: "stat-replacement",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, STAT_REPLACEMENT_KNOWN_KEYS),
        target: rule.target,
        replacesAbility: rule.replacesAbility,
        withAbility: rule.withAbility,
        mode: rule.mode,
        respectsArmorMaxDex: rule.respectsArmorMaxDex ?? (rule.target === "ac:dex"),
        denyWhenFlatFooted:
          rule.denyWhenFlatFooted ?? (rule.target === "ac:dex" || rule.target === "cmd:dex"),
      };
      return draft;
    }

    case "RollOption": {
      const draft: ToggleModeEffectDraft = {
        cardKind: "toggle-mode",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, ROLL_OPTION_KNOWN_KEYS),
        domain: rule.domain,
        option: rule.option,
        toggleable: rule.toggleable ?? false,
        defaultValue: rule.defaultValue ?? (rule.toggleable ? false : true),
        placement: rule.placement ?? (rule.toggleable ? "combat-dock" : "hidden"),
        actionCost: rule.actionCost ?? "passive",
        resourceCost: rule.resourceCost ?? null,
        mutuallyExclusiveWith: rule.mutuallyExclusiveWith ? [...rule.mutuallyExclusiveWith] : [],
        suboptions: rule.suboptions
          ? rule.suboptions.map((sub) => ({
            value: sub.value,
            label: sub.label,
            ...(sub.predicate ? { predicate: [...sub.predicate] } : {}),
          }))
          : [],
      };
      return draft;
    }

    case "SpellEffectLink": {
      const linkMode: "compendium" | "inline" =
        rule.inlineEffect ? "inline" : "compendium";
      const draft: ActivatedPowerEffectDraft = {
        cardKind: "activated-power",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, SPELL_EFFECT_LINK_KNOWN_KEYS),
        linkMode,
        effectUuid: rule.effectUuid ?? null,
        inlineEffect: rule.inlineEffect
          ? {
            name: rule.inlineEffect.name,
            ...(rule.inlineEffect.img !== undefined ? { img: rule.inlineEffect.img } : {}),
            subType: rule.inlineEffect.subType,
            conditions: rule.inlineEffect.conditions ? [...rule.inlineEffect.conditions] : [],
            childDrafts: rule.inlineEffect.rules.map(decompileRuleToEffectDraft),
          }
          : null,
        targetScope: rule.targetScope,
        applyOn: rule.applyOn,
        personalRangeGuard: rule.personalRangeGuard ?? (rule.targetScope === "self"),
        duration: {
          formula: rule.duration.formula,
          units: rule.duration.units,
          ...(rule.duration.concentrationPlusRounds !== undefined
            ? { concentrationPlusRounds: rule.duration.concentrationPlusRounds }
            : {}),
          ...(rule.duration.dismissible !== undefined
            ? { dismissible: rule.duration.dismissible }
            : {}),
        },
        shadowMagic: rule.shadowMagic ?? null,
      };
      return draft;
    }

    case "CriticalSpec": {
      const selectors = Array.isArray(rule.selector) ? [...rule.selector] : [rule.selector];
      const threatExpansionMode: "none" | "double" | "flat" =
        rule.threatRangeMultiplier === 2
          ? "double"
          : rule.flatThreatExpand !== undefined && rule.flatThreatExpand > 0
            ? "flat"
            : "none";
      const confirmBonus =
        rule.confirmBonus !== undefined ? decompileValueSpec(rule.confirmBonus) : null;

      const draft: CriticalSpecEffectDraft = {
        cardKind: "critical-spec",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, CRITICAL_SPEC_KNOWN_KEYS),
        selectors,
        threatExpansionMode,
        ...(rule.threatExpansionSource !== undefined
          ? { threatExpansionSource: rule.threatExpansionSource }
          : {}),
        ...(rule.flatThreatExpand !== undefined ? { flatThreatExpand: rule.flatThreatExpand } : {}),
        ...(rule.multiplierDelta !== undefined ? { multiplierDelta: rule.multiplierDelta } : {}),
        confirmBonus,
        onCritApplyCondition: rule.onCritApplyCondition
          ? {
            conditionId: rule.onCritApplyCondition.conditionId,
            duration: rule.onCritApplyCondition.duration,
            save: rule.onCritApplyCondition.save
              ? {
                type: rule.onCritApplyCondition.save.type,
                dc: decompileFormulaToSaveDC(rule.onCritApplyCondition.save.dc),
              }
              : null,
          }
          : null,
      };
      return draft;
    }

    case "Aura": {
      const radiusSpec = decompileValueSpec(rule.radiusFt);
      if (!radiusSpec) {
        return makeRawRuleFallback(rule, "Complex aura radius preserved in raw rule mode");
      }
      const effects: AuraChildEffectDraft[] = rule.effects.map((eff) => ({
        ...(eff.uuid !== undefined ? { uuid: eff.uuid } : {}),
        ...(eff.inlineRules !== undefined
          ? { childDrafts: eff.inlineRules.map(decompileRuleToEffectDraft) }
          : {}),
        ...(eff.save !== undefined
          ? {
            save: {
              type: eff.save.type,
              dc: decompileFormulaToSaveDC(eff.save.dc),
              ...(eff.save.immuneOnSuccessHours !== undefined
                ? { immuneOnSuccessHours: eff.save.immuneOnSuccessHours }
                : {}),
            },
          }
          : {}),
        ...(eff.predicate !== undefined ? { predicate: [...eff.predicate] } : {}),
      }));

      const draft: AuraEffectDraft = {
        cardKind: "aura",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, AURA_KNOWN_KEYS),
        slug: rule.slug,
        radiusFt: radiusSpec,
        shape: rule.shape ?? "emanation",
        affects: rule.affects,
        requiresLineOfEffect: rule.requiresLineOfEffect ?? true,
        suppressesMagic: rule.suppressesMagic ?? false,
        powerType: rule.powerType ?? (rule.suppressesMagic ? "spell" : "Su"),
        effects,
        ...(rule.visual !== undefined ? { visual: rule.visual } : {}),
      };
      return draft;
    }

    case "ActionTrigger": {
      let outcome: ActionTriggerOutcomeDraft;
      switch (rule.outcome.kind) {
        case "apply-condition":
          outcome = {
            kind: "apply-condition",
            conditionId: rule.outcome.conditionId,
            duration: rule.outcome.duration,
            save: rule.outcome.save
              ? {
                type: rule.outcome.save.type,
                dc: decompileFormulaToSaveDC(rule.outcome.save.dc),
              }
              : null,
          };
          break;
        default:
          outcome = { ...rule.outcome };
          break;
      }

      const draft: ActionTriggerEffectDraft = {
        cardKind: "action-trigger",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, ACTION_TRIGGER_KNOWN_KEYS),
        event: rule.event,
        actionCost: rule.actionCost,
        ...(rule.weaponPreconditions !== undefined
          ? { weaponPreconditions: rule.weaponPreconditions }
          : {}),
        resourceCost: rule.resourceCost ?? null,
        outcome,
      };
      return draft;
    }

    case "GrantItem": {
      const draft: GrantItemEffectDraft = {
        cardKind: "grant-item",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, GRANT_ITEM_KNOWN_KEYS),
        uuid: rule.uuid,
        ...(rule.minLevel !== undefined ? { minLevel: rule.minLevel } : {}),
        ...(rule.maxLevel !== undefined ? { maxLevel: rule.maxLevel } : {}),
        inMemoryOnly: rule.inMemoryOnly ?? false,
        allowDuplicate: rule.allowDuplicate ?? false,
        trackAsBonusFeat: rule.trackAsBonusFeat ?? false,
        ...(rule.preselectChoices !== undefined
          ? { preselectChoices: { ...rule.preselectChoices } }
          : {}),
        onDeleteActions: {
          grantee: rule.onDeleteActions?.grantee ?? "detach",
          granter: rule.onDeleteActions?.granter ?? "cascade",
        },
      };
      return draft;
    }

    case "ChoiceSet": {
      const draft: ChoicePromptEffectDraft = {
        cardKind: "choice-prompt",
        label,
        ignored,
        conditions,
        metadata: extractOpaqueMetadata(rule, CHOICE_SET_KNOWN_KEYS),
        flag: rule.flag,
        prompt: rule.prompt,
        choiceSource: Array.isArray(rule.choices)
          ? {
            kind: "custom",
            choices: rule.choices.map((c) => ({
              value: c.value,
              label: c.label,
              ...(c.predicate ? { predicate: [...c.predicate] } : {}),
            })),
          }
          : {
            kind: "query",
            query: rule.choices.query,
            ...(rule.choices.pack !== undefined ? { pack: rule.choices.pack } : {}),
            ...(rule.choices.filter !== undefined ? { filter: { ...rule.choices.filter } } : {}),
          },
        adjustName: rule.adjustName ?? false,
        ...(rule.rollOptionPrefix !== undefined ? { rollOptionPrefix: rule.rollOptionPrefix } : {}),
        eitrGroupUpgrade: rule.eitrGroupUpgrade ?? false,
      };
      return draft;
    }

    case "PolymorphForm":
    case "ArchetypeReplace":
    case "MetamagicModifier":
      return makeRawRuleFallback(
        rule,
        `Specialized rule (${rule.key}) preserved in raw rule editor`,
      );
  }
}

/* -------------------------------------------------------------------------- */
/*  Plain-English Formatter (Owned Live Preview vs Unowned Symbolic)          */
/* -------------------------------------------------------------------------- */

export interface EffectPreviewContext {
  readonly rollData?: FormulaRollData;
  readonly abilityMods?: Partial<Record<AbilityKey, number>>;
  readonly level?: number;
  readonly classes?: Readonly<Record<string, number>>;
  readonly itemLevel?: number;
  readonly casterLevel?: number;
  readonly bab?: number;
  readonly choices?: Readonly<Record<string, string>>;
}

export interface PlainEnglishEffectSummary {
  readonly sentence: string;
  readonly badgeText: string;
  readonly isSymbolic: boolean;
  readonly warnings: readonly string[];
}

function buildPreviewRollData(ctx: EffectPreviewContext): FormulaRollData {
  if (ctx.rollData) return ctx.rollData;
  const abilities: Record<string, { mod: number }> = {};
  for (const key of ABILITY_KEYS) {
    abilities[key] = { mod: ctx.abilityMods?.[key] ?? 0 };
  }
  const classes: Record<string, { level: number }> = {};
  if (ctx.classes) {
    for (const [k, v] of Object.entries(ctx.classes)) {
      classes[k] = { level: v };
    }
  }
  const lvl = ctx.level ?? 1;
  return {
    abilities,
    classes,
    details: { level: { value: lvl } },
    attributes: {
      hd: { total: lvl },
      bab: { total: ctx.bab ?? lvl },
    },
    item: { level: ctx.itemLevel ?? lvl },
    cl: ctx.casterLevel ?? lvl,
  };
}

function formatSignedNumber(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function formatAbilityMultiplierPrefix(mult: AbilityMultiplier): string {
  switch (mult) {
    case 0.5:
      return "½ ";
    case 1:
      return "";
    case 1.5:
      return "1.5× ";
    case 2:
      return "2× ";
  }
}

function formatLevelSourceLabel(source: LevelScalingSource, classTag?: string, short = false): string {
  switch (source) {
    case "character":
      return short ? "Lvl" : "Level";
    case "class": {
      const name = classTag ? formatTargetLabel(classTag) : "Class";
      return short ? name : `${name} Level`;
    }
    case "item":
      return short ? "Item Lvl" : "Item Level";
    case "caster":
      return short ? "CL" : "Caster Level";
    case "bab":
      return "BAB";
  }
}

function formatSaveDCSymbolic(spec: SaveDCSpec): string {
  if (spec.scaling === "custom" && spec.customFormula) {
    return "DC Custom";
  }
  if (spec.scaling === "fixed" && !spec.ability) {
    const total = spec.base + (spec.fixedBonus ?? 0) + (spec.miscBonus ?? 0);
    return `DC ${total}`;
  }
  const parts: string[] = [String(spec.base + (spec.miscBonus ?? 0))];
  switch (spec.scaling) {
    case "half-character-level":
      parts.push("½ Lvl");
      break;
    case "half-class-level":
      parts.push(`½ ${spec.classTag ? formatTargetLabel(spec.classTag) : "Class"}`);
      break;
    case "item-level":
      parts.push("Item Lvl");
      break;
    case "spell-level":
      parts.push(spec.fixedBonus !== undefined ? String(spec.fixedBonus) : "Spell Lvl");
      break;
    case "fixed":
      if (spec.fixedBonus) parts[0] = String(spec.base + spec.fixedBonus + (spec.miscBonus ?? 0));
      break;
    case "custom":
      break;
  }
  if (spec.ability) {
    parts.push(getAbilityLabel(spec.ability, "abbr"));
  }
  return `DC ${parts.join(" + ")}`;
}

function formatSaveDC(spec: SaveDCSpec, previewContext?: EffectPreviewContext): {
  readonly text: string;
  readonly isSymbolic: boolean;
} {
  if (spec.scaling === "fixed" && !spec.ability) {
    const total = spec.base + (spec.fixedBonus ?? 0) + (spec.miscBonus ?? 0);
    return { text: `DC ${total}`, isSymbolic: false };
  }
  if (previewContext) {
    const formula = compileSaveDCToFormula(spec);
    const val = Math.floor(evaluateNumericValue(formula, buildPreviewRollData(previewContext)));
    return { text: `DC ${val}`, isSymbolic: false };
  }
  return { text: formatSaveDCSymbolic(spec), isSymbolic: true };
}

function formatValueForDisplay(
  spec: ValueSpec,
  options: {
    readonly bonusType?: PF1BonusType;
    readonly previewContext?: EffectPreviewContext;
    readonly unsigned?: boolean;
  } = {},
): {
  readonly phrase: string;
  readonly badge: string;
  readonly isSymbolic: boolean;
} {
  const isPenalty = options.bonusType === "penalty";
  const sign = isPenalty ? "-" : "+";
  const unsigned = options.unsigned === true;

  if (spec.kind === "fixed") {
    const effective = isPenalty && spec.value > 0 ? -spec.value : spec.value;
    const text = unsigned ? String(Math.abs(effective)) : formatSignedNumber(effective);
    return { phrase: text, badge: text, isSymbolic: false };
  }

  if (spec.kind === "save-dc") {
    const dc = formatSaveDC(spec, options.previewContext);
    return { phrase: dc.text, badge: dc.text, isSymbolic: dc.isSymbolic };
  }

  // Build symbolic display
  let symbolicPhrase: string;
  let symbolicBadge: string;

  switch (spec.kind) {
    case "ability": {
      const multPrefix = formatAbilityMultiplierPrefix(spec.multiplier);
      const fullName = getAbilityLabel(spec.ability, "full");
      const abbr = getAbilityLabel(spec.ability, "abbr");
      symbolicPhrase = `${unsigned ? "" : sign}${multPrefix}${fullName} mod`;
      symbolicBadge = `${unsigned ? "" : sign}${multPrefix}${abbr}`;
      break;
    }
    case "level": {
      if (spec.subMode === "table") {
        symbolicPhrase = "Level-scaled";
        symbolicBadge = "Level Table";
      } else if (spec.subMode === "every-n") {
        const srcShort = formatLevelSourceLabel(spec.source, spec.classTag, true);
        symbolicPhrase = `${unsigned ? "" : sign}${spec.baseValue} (+${spec.stepValue} every ${spec.everyN} ${srcShort})`;
        symbolicBadge = `${unsigned ? "" : sign}${spec.stepValue}/${spec.everyN} ${srcShort}`;
      } else {
        const mult = spec.multiplier === 0.5 ? "½ " : spec.multiplier === 2 ? "2× " : "";
        const srcLong = formatLevelSourceLabel(spec.source, spec.classTag, false);
        const srcShort = formatLevelSourceLabel(spec.source, spec.classTag, true);
        symbolicPhrase = `${unsigned ? "" : sign}${mult}${srcLong}`;
        symbolicBadge = `${unsigned ? "" : sign}${mult}${srcShort}`;
      }
      break;
    }
    case "custom-formula": {
      symbolicPhrase = "Custom amount";
      symbolicBadge = "Formula";
      break;
    }
  }

  if (!options.previewContext) {
    return { phrase: symbolicPhrase, badge: symbolicBadge, isSymbolic: true };
  }

  const compiled = compileValueSpec(spec, {
    ...(options.bonusType !== undefined ? { bonusType: options.bonusType } : {}),
  });
  if (compiled.errors.length > 0) {
    return { phrase: symbolicPhrase, badge: symbolicBadge, isSymbolic: true };
  }

  let numeric = evaluateNumericValue(compiled.value, buildPreviewRollData(options.previewContext));
  if (isPenalty && numeric > 0) numeric = -numeric;
  if (compiled.minFloor !== null && numeric < compiled.minFloor) numeric = compiled.minFloor;
  if (compiled.maxCap !== null && numeric > compiled.maxCap) numeric = compiled.maxCap;

  const formattedNum = unsigned ? String(Math.abs(numeric)) : formatSignedNumber(numeric);
  return {
    phrase:
      spec.kind === "custom-formula"
        ? formattedNum
        : `${symbolicPhrase} (${formattedNum})`,
    badge: formattedNum,
    isSymbolic: false,
  };
}

function formatConditionClausePhrase(
  clause: ConditionClause,
  choices?: Readonly<Record<string, string>>,
): string {
  switch (clause.kind) {
    case "preset": {
      const preset = getConditionPreset(clause.presetId);
      return preset ? preset.phrase : "when active";
    }
    case "item-toggle": {
      const displayName =
        clause.label?.trim()
        || formatTargetLabel(
          clause.optionSlug.replace(/^self:(?:option|mode):/, ""),
        );
      return clause.state === "on"
        ? `while ${displayName} is on`
        : `while ${displayName} is off`;
    }
    case "target-marked": {
      const displayName = clause.label?.trim() || formatTargetLabel(clause.markSlug);
      return `against ${displayName} target`;
    }
    case "target-choice": {
      const chosen = choices?.[clause.choiceFlag];
      const displayName = chosen
        ? formatTargetLabel(chosen)
        : (clause.label?.trim() || `chosen ${formatTargetLabel(clause.choiceFlag)}`);
      return `against ${displayName}`;
    }
    case "save-against": {
      const displayName = clause.label?.trim() || formatTargetLabel(clause.descriptor);
      return `against ${displayName}`;
    }
    case "raw-predicate":
      return "when condition is met";
  }
}

function formatConditionSuffix(
  conditions: ConditionSpec,
  choices?: Readonly<Record<string, string>>,
): string {
  const parts: string[] = [];
  if (conditions.clauses.length > 0) {
    const joiner = conditions.combinator === "or" ? " or " : " and ";
    const phrases = conditions.clauses.map((c) => formatConditionClausePhrase(c, choices));
    parts.push(phrases.join(joiner));
  }
  if (conditions.rulesetScope === "paizo_1pp") {
    parts.push("(Paizo 1PP only)");
  } else if (conditions.rulesetScope === "eitr_2021") {
    parts.push("(EitR 2021 only)");
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function formatSaveTypeLabel(save: SaveKey): string {
  switch (save) {
    case "fort":
      return "Fortitude";
    case "ref":
      return "Reflex";
    case "will":
      return "Will";
  }
}

function resolveChoiceLabelInText(
  raw: string,
  choices?: Readonly<Record<string, string>>,
): string {
  const match = /^\{choice:([a-zA-Z0-9_.-]+)\}$/.exec(raw.trim());
  if (match && match[1]) {
    const resolved = choices?.[match[1]];
    if (resolved) return formatEnergyTypeLabel(resolved);
    return `Chosen ${formatTargetLabel(match[1])}`;
  }
  return formatEnergyTypeLabel(raw);
}

/**
 * Formats any EffectDraft into plain English with zero developer jargon.
 * Silence means valid: `warnings` is empty for valid drafts.
 */
export function formatEffectPlainEnglish(
  draft: EffectDraft,
  previewContext?: EffectPreviewContext,
): PlainEnglishEffectSummary {
  const compiled = compileEffectDraftToRule(draft);
  const warnings: string[] = [
    ...compiled.warnings,
    ...(!compiled.valid ? compiled.errors : []),
  ];
  const condSuffix = formatConditionSuffix(draft.conditions, previewContext?.choices);

  switch (draft.cardKind) {
    case "bonus": {
      const val = formatValueForDisplay(draft.value, {
        bonusType: draft.bonusType,
        ...(previewContext ? { previewContext } : {}),
      });
      const typeLabel = formatBonusTypeLabel(draft.bonusType);
      const targets = draft.selectors.map(formatTargetLabel).join(", ") || "Target";
      const noun = draft.bonusType === "penalty" ? "penalty" : `${typeLabel} bonus`;
      return {
        sentence: `${val.phrase} ${noun} to ${targets}${condSuffix}`,
        badgeText: val.badge,
        isSymbolic: val.isSymbolic,
        warnings,
      };
    }

    case "damage-dice": {
      const dmgType = resolveChoiceLabelInText(draft.damageType, previewContext?.choices);
      const scope = draft.selectors.map(formatTargetLabel).join(", ");
      if (draft.sizeStepDelta && !draft.diceCount) {
        const steps = draft.sizeStepDelta.steps;
        const dir = steps >= 0 ? `+${steps}` : `${steps}`;
        return {
          sentence: `Adjust weapon damage size by ${dir} ${draft.sizeStepDelta.kind} step${Math.abs(steps) === 1 ? "" : "s"} on ${scope}${condSuffix}`,
          badgeText: `${dir} Size`,
          isSymbolic: false,
          warnings,
        };
      }
      if (draft.overrideBaseDie && !draft.diceCount) {
        return {
          sentence: `Set base damage die to ${draft.overrideBaseDie} on ${scope}${condSuffix}`,
          badgeText: draft.overrideBaseDie,
          isSymbolic: false,
          warnings,
        };
      }
      const dieSize = draft.dieSize ?? "d6";
      const countVal = draft.diceCount
        ? formatValueForDisplay(draft.diceCount, {
          ...(previewContext ? { previewContext } : {}),
          unsigned: true,
        })
        : { phrase: "1", badge: "1", isSymbolic: false };
      const diceExpr = countVal.isSymbolic
        ? `${countVal.badge}×${dieSize}`
        : `${countVal.badge}${dieSize}`;
      return {
        sentence: `+${diceExpr} ${dmgType} damage on ${scope}${condSuffix}`,
        badgeText: `+${diceExpr}`,
        isSymbolic: countVal.isSymbolic,
        warnings,
      };
    }

    case "resistance-dr": {
      switch (draft.kind) {
        case "dr": {
          const val = draft.value
            ? formatValueForDisplay(draft.value, {
              ...(previewContext ? { previewContext } : {}),
              unsigned: true,
            })
            : { phrase: "0", badge: "0", isSymbolic: false };
          const bypassText =
            draft.bypassLogic === "none" || draft.bypassTraits.length === 0
              ? "—"
              : draft.bypassTraits
                .map(formatBypassTraitLabel)
                .join(draft.bypassLogic === "and" ? " and " : " or ");
          return {
            sentence: `Damage Reduction ${val.phrase}/${bypassText}${condSuffix}`,
            badgeText: `DR ${val.badge}/${bypassText}`,
            isSymbolic: val.isSymbolic,
            warnings,
          };
        }
        case "energy-resistance": {
          const val = draft.value
            ? formatValueForDisplay(draft.value, {
              ...(previewContext ? { previewContext } : {}),
              unsigned: true,
            })
            : { phrase: "0", badge: "0", isSymbolic: false };
          const types = draft.energyTypes
            .map((e) => resolveChoiceLabelInText(e, previewContext?.choices))
            .join(", ");
          return {
            sentence: `Resistance ${val.phrase} to ${types || "Energy"}${condSuffix}`,
            badgeText: `Resist ${val.badge}`,
            isSymbolic: val.isSymbolic,
            warnings,
          };
        }
        case "hardness": {
          const val = draft.value
            ? formatValueForDisplay(draft.value, {
              ...(previewContext ? { previewContext } : {}),
              unsigned: true,
            })
            : { phrase: "0", badge: "0", isSymbolic: false };
          return {
            sentence: `Hardness ${val.phrase}${condSuffix}`,
            badgeText: `Hardness ${val.badge}`,
            isSymbolic: val.isSymbolic,
            warnings,
          };
        }
        case "immunity": {
          const list = [
            ...draft.energyTypes.map((e) => resolveChoiceLabelInText(e, previewContext?.choices)),
            ...draft.conditionOrTraitImmunities.map(formatTargetLabel),
          ].join(", ");
          return {
            sentence: `Immunity to ${list || "selected effects"}${condSuffix}`,
            badgeText: "Immune",
            isSymbolic: false,
            warnings,
          };
        }
        case "vulnerability": {
          const list = draft.energyTypes
            .map((e) => resolveChoiceLabelInText(e, previewContext?.choices))
            .join(", ");
          return {
            sentence: `Vulnerability to ${list || "selected energy"} (+50% damage)${condSuffix}`,
            badgeText: "Vuln +50%",
            isSymbolic: false,
            warnings,
          };
        }
      }
    }

    case "stat-replacement": {
      const withFull = getAbilityLabel(draft.withAbility, "full");
      const withAbbr = getAbilityLabel(draft.withAbility, "abbr");
      const repFull = getAbilityLabel(draft.replacesAbility, "full");
      const repAbbr = getAbilityLabel(draft.replacesAbility, "abbr");
      const targetLabel = formatStatReplacementTargetLabel(draft.target);
      const modeClause = draft.mode === "replace-if-higher" ? " if higher" : "";
      return {
        sentence: `Use ${withFull} instead of ${repFull} for ${targetLabel}${modeClause}${condSuffix}`,
        badgeText: `${withAbbr}→${repAbbr}`,
        isSymbolic: false,
        warnings,
      };
    }

    case "toggle-mode": {
      const name = draft.label.trim() || formatTargetLabel(draft.option.replace(/^self:(?:option|mode):/, ""));
      const costText =
        draft.actionCost === "passive" ? "Passive" : `${formatTargetLabel(draft.actionCost)} action`;
      const resText = draft.resourceCost
        ? `, ${draft.resourceCost.amount} ${formatTargetLabel(draft.resourceCost.poolTag)}/${draft.resourceCost.per}`
        : "";
      return {
        sentence: `Toggleable mode: ${name} (${costText}${resText})${condSuffix}`,
        badgeText: draft.toggleable ? "Toggle" : "Mode",
        isSymbolic: false,
        warnings,
      };
    }

    case "activated-power": {
      const name =
        draft.label.trim()
        || draft.inlineEffect?.name
        || "Activated Power";
      const durText =
        draft.duration.units === "permanent"
          ? "Permanent"
          : draft.duration.units === "concentration"
            ? "Concentration"
            : `${draft.duration.formula} ${draft.duration.units}(s)`;
      const usesText =
        draft.activation?.usesMode === "per-day"
          ? `${draft.activation.usesMax ?? 1}/day`
          : draft.activation?.usesMode === "charges"
            ? `${draft.activation.usesMax ?? 1} charges`
            : "Activate";
      let saveSuffix = "";
      let isSymbolic = false;
      if (draft.activation?.save) {
        const dc = formatSaveDC(draft.activation.save.dc, previewContext);
        saveSuffix = `, ${formatSaveTypeLabel(draft.activation.save.type)} ${dc.text}`;
        isSymbolic = dc.isSymbolic;
      }
      return {
        sentence: `${name} (${usesText}, ${durText}${saveSuffix})${condSuffix}`,
        badgeText: usesText,
        isSymbolic,
        warnings,
      };
    }

    case "critical-spec": {
      const scope = draft.selectors.map(formatTargetLabel).join(", ");
      const parts: string[] = [];
      let badge = "Crit";
      let isSymbolic = false;
      if (draft.threatExpansionMode === "double") {
        parts.push("Double critical threat range");
        badge = "2× Threat";
      } else if (draft.threatExpansionMode === "flat" && draft.flatThreatExpand) {
        parts.push(`Expand critical threat range by +${draft.flatThreatExpand}`);
        badge = `+${draft.flatThreatExpand} Threat`;
      }
      if (draft.multiplierDelta) {
        parts.push(`critical multiplier ${formatSignedNumber(draft.multiplierDelta)}×`);
        badge = `${formatSignedNumber(draft.multiplierDelta)}× Crit`;
      }
      if (draft.confirmBonus) {
        const conf = formatValueForDisplay(draft.confirmBonus, {
          ...(previewContext ? { previewContext } : {}),
        });
        parts.push(`${conf.phrase} to confirm criticals`);
        if (parts.length === 1) badge = conf.badge;
        isSymbolic = isSymbolic || conf.isSymbolic;
      }
      if (draft.onCritApplyCondition) {
        const onCrit = draft.onCritApplyCondition;
        let saveText = "";
        if (onCrit.save) {
          const dc = formatSaveDC(onCrit.save.dc, previewContext);
          saveText = ` (${formatSaveTypeLabel(onCrit.save.type)} ${dc.text})`;
          isSymbolic = isSymbolic || dc.isSymbolic;
        }
        parts.push(`apply ${formatTargetLabel(onCrit.conditionId)} for ${onCrit.duration}${saveText}`);
      }
      const desc = parts.length > 0 ? parts.join("; ") : "Critical hit modification";
      return {
        sentence: `${desc} on ${scope}${condSuffix}`,
        badgeText: badge,
        isSymbolic,
        warnings,
      };
    }

    case "aura": {
      const radiusVal = formatValueForDisplay(draft.radiusFt, {
        ...(previewContext ? { previewContext } : {}),
        unsigned: true,
      });
      const name = draft.label.trim() || formatTargetLabel(draft.slug);
      const affectsLabel =
        draft.affects === "self-and-allies"
          ? "self and allies"
          : draft.affects === "allies"
            ? "allies"
            : draft.affects === "enemies"
              ? "enemies"
              : "all creatures";
      return {
        sentence: `${name}: ${radiusVal.phrase}-ft ${draft.shape} affecting ${affectsLabel}${condSuffix}`,
        badgeText: `${radiusVal.badge} ft`,
        isSymbolic: radiusVal.isSymbolic,
        warnings,
      };
    }

    case "action-trigger": {
      const eventLabel = formatTargetLabel(draft.event);
      let outcomeText: string;
      let isSymbolic = false;
      switch (draft.outcome.kind) {
        case "apply-condition": {
          let saveText = "";
          if (draft.outcome.save) {
            const dc = formatSaveDC(draft.outcome.save.dc, previewContext);
            saveText = ` (${formatSaveTypeLabel(draft.outcome.save.type)} ${dc.text})`;
            isSymbolic = dc.isSymbolic;
          }
          outcomeText = `apply ${formatTargetLabel(draft.outcome.conditionId)} for ${draft.outcome.duration}${saveText}`;
          break;
        }
        case "free-maneuver":
          outcomeText = `attempt a free ${formatTargetLabel(draft.outcome.maneuver)} maneuver`;
          break;
        case "apply-damage":
          outcomeText = `deal ${draft.outcome.formula} ${formatEnergyTypeLabel(draft.outcome.damageType)} damage`;
          break;
        case "modify-save-damage":
          outcomeText = `take ${Math.round(draft.outcome.onPassMultiplier * 100)}% damage on a successful save`;
          break;
        case "prompt-reaction":
          outcomeText = draft.outcome.promptLabel;
          break;
        case "maintain-concentration":
          outcomeText = `maintain concentration as a ${draft.outcome.actionCostOverride ?? "standard"} action`;
          break;
      }
      const badge =
        draft.actionCost === "none" ? "Trigger" : formatTargetLabel(draft.actionCost);
      return {
        sentence: `${eventLabel}: ${outcomeText}${condSuffix}`,
        badgeText: badge,
        isSymbolic,
        warnings,
      };
    }

    case "grant-item": {
      const name = draft.label.trim() || "Granted feature";
      const levelNote =
        draft.minLevel !== undefined && draft.maxLevel !== undefined
          ? ` (levels ${draft.minLevel}–${draft.maxLevel})`
          : draft.minLevel !== undefined
            ? ` (at level ${draft.minLevel}+)`
            : "";
      const bonusFeatNote = draft.trackAsBonusFeat ? " as a bonus feat" : "";
      return {
        sentence: `Grants ${name}${bonusFeatNote}${levelNote}${condSuffix}`,
        badgeText: draft.trackAsBonusFeat ? "Bonus Feat" : "Grants",
        isSymbolic: false,
        warnings,
      };
    }

    case "choice-prompt": {
      const promptText = draft.prompt.trim() || "Choose an option";
      const chosen = previewContext?.choices?.[draft.flag];
      return {
        sentence: chosen
          ? `${promptText}: ${formatTargetLabel(chosen)}`
          : `Player Choice: ${promptText}`,
        badgeText: chosen ? formatTargetLabel(chosen) : "Choice",
        isSymbolic: !chosen,
        warnings,
      };
    }

    case "raw-rule": {
      const name = draft.label.trim() || "Custom Rule";
      return {
        sentence: `${name} (advanced custom rule)`,
        badgeText: "Custom",
        isSymbolic: true,
        warnings: draft.fallbackReason ? [...warnings, draft.fallbackReason] : warnings,
      };
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Atomic Legacy Change Conversion (Pure Helper via LegacyChangeAdapter)     */
/* -------------------------------------------------------------------------- */

export interface LegacyChangesBackupSnapshot {
  readonly capturedAt: string;
  readonly itemId: string | null;
  readonly itemName: string;
  readonly originalChanges: readonly LegacyChangeInput[];
  readonly originalRules: readonly PF1RuleElementSource[];
  readonly originalBookVerified: false;
}

export interface AtomicLegacyConversionResult {
  readonly nextRules: readonly PF1RuleElementSource[];
  readonly convertedRules: readonly PF1RuleElementSource[];
  readonly convertedChangeIds: readonly string[];
  readonly remainingLegacyChanges: readonly LegacyChangeInput[];
  readonly backupSnapshot: LegacyChangesBackupSnapshot;
  readonly warnings: readonly string[];
  readonly originalBookVerified: false;
}

function normalizeLegacyChangeList(
  raw:
    | readonly LegacyChangeInput[]
    | Readonly<Record<string, LegacyChangeInput>>
    | undefined,
): LegacyChangeInput[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.filter((c): c is LegacyChangeInput => c !== null && c !== undefined);
  }
  return Object.entries(raw)
    .filter(([, c]) => c !== null && c !== undefined)
    .map(([key, c]) => ({
      ...c,
      id: c.id ?? c._id ?? key,
    }));
}

/**
 * Atomically converts legacy `item.system.changes` into validated `PF1RuleElementSource`
 * rules using `LegacyChangeAdapter` without mutating the input item.
 *
 * Any change that cannot be converted cleanly (e.g., empty formula or failed rule
 * validation) stays intact in `remainingLegacyChanges` so zero data is ever lost.
 */
export function convertLegacyChangesAtomically(
  item: LegacyItemDocumentInput,
): AtomicLegacyConversionResult {
  const itemName = (item.name ?? "Unnamed Item").trim() || "Unnamed Item";
  const itemId = item.id ?? item._id ?? null;
  const itemTag =
    item.system?.tag && item.system.tag.trim().length > 0
      ? item.system.tag.trim()
      : slugifyItemTag(itemName);

  const originalChanges = normalizeLegacyChangeList(item.system?.changes).map((chg) => ({
    ...chg,
  }));
  const originalRules: PF1RuleElementSource[] = item.system?.rules
    ? item.system.rules.map((r) => ({ ...r }))
    : [];

  const adapter = new LegacyChangeAdapter();
  const existingRuleIds = new Set<string>(
    originalRules
      .map((r) => r.id)
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0),
  );

  const convertedRules: PF1RuleElementSource[] = [];
  const convertedChangeIds: string[] = [];
  const remainingLegacyChanges: LegacyChangeInput[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < originalChanges.length; i += 1) {
    const change = originalChanges[i]!;
    const changeId = change.id ?? change._id ?? `${itemTag}-chg-${i + 1}`;
    const res = adapter.adaptItemChanges(itemTag, itemName, [{ ...change, id: changeId }]);
    warnings.push(...res.warnings);

    if (res.rules.length !== 1) {
      remainingLegacyChanges.push({ ...change });
      continue;
    }

    const lifted = res.rules[0]!;
    const validated = validateRuleElement(lifted);
    if (!validated.valid || !validated.rule) {
      warnings.push(
        `Legacy change "${changeId}" failed validation: ${validated.errors.join("; ")}`,
      );
      remainingLegacyChanges.push({ ...change });
      continue;
    }

    convertedChangeIds.push(changeId);
    const ruleId = validated.rule.id ?? changeId;
    if (!existingRuleIds.has(ruleId)) {
      existingRuleIds.add(ruleId);
      convertedRules.push(validated.rule);
    }
  }

  return {
    nextRules: [...originalRules, ...convertedRules],
    convertedRules,
    convertedChangeIds,
    remainingLegacyChanges,
    backupSnapshot: {
      capturedAt: new Date().toISOString(),
      itemId,
      itemName,
      originalChanges,
      originalRules,
      originalBookVerified: false,
    },
    warnings,
    originalBookVerified: false,
  };
}
