/**
 * Reversible One-Click `pf1` -> `pf1-next` Migration & Import Workbench Core.
 *
 * Imports official `pf1` Actors, Items, World JSON bundles, `pf1-content`
 * YAML/JSON items, and `pf1-statblock-library` entries into `pf1-next` format:
 *   - Rewrites `Compendium.pf1.*`, `systems/pf1/`, and `@Compendium[pf1.*]` refs
 *     via `UuidRewriter` while flagging broken legacy links (e.g. `commonbuffs`).
 *   - Lifts legacy `changes`, `changeFlags`, `contextNotes`, and `dr`/`eres`/`dv`/`di`/`ci`
 *     into canonical `system.rules` via `LegacyChangeAdapter` without mutating legacy fields.
 *   - Stores a full bit-for-bit rollback snapshot under `flags["pf1-next"].legacyBackup`
 *     and implements `rollbackImportedDocument(doc)` / `rollbackImportedWorld(world)`.
 *   - Computes a Dry-Run Stat-Delta & Overlap Report (`previewImportMigration`)
 *     surfacing shadowed bonuses (`Barkskin` vs `Amulet of Natural Armor`, duplicate
 *     `Ring of Protection`), non-RAW fixes (`Haste`), post-2016 errata (`Jingasa`),
 *     unmapped `scriptCalls`/`contextNotes`, and before-vs-after stat summaries.
 *
 * Pure TypeScript only — imports shared types from `../engine/types` ONLY.
 * Zero Foundry VTT globals, zero DOM/Node dependencies.
 * Provenance: `original_book_verified: false`.
 */

import {
  isAbilityTarget,
  resolveBonusLedger,
  type BonusLedgerEntry,
} from "../engine/bonus-ledger";
import { PF1E_NEXT_MIGRATION_SCHEMA_VERSION } from "../engine/index";
import {
  ABILITY_KEYS,
  createRuleCitation,
  type AbilityDerivation,
  type AbilityKey,
  type FlatModifierRule,
  type PF1BonusType,
  type PF1RuleElementSource,
  type RuleCitation,
  type ShadowedModifierDiagnostic,
} from "../engine/types";
import {
  LegacyChangeAdapter,
  defaultLegacyChangeAdapter,
  slugifyItemTag,
  type LegacyAdapterDiagnostic,
  type LegacyActorTraitsInput,
  type LegacyChangeInput,
  type LegacyItemDocumentInput,
} from "./legacy-change-adapter";
import {
  UuidRewriter,
  defaultUuidRewriter,
  type BrokenLegacyLink,
  type PreservedExternalRef,
  type UuidRewriteRecord,
  type UuidRewriterOptions,
} from "./uuid-rewriter";
import {
  isBigSixBonusItem,
  normalizeAbpConfig,
  shouldApplyAbpToActor,
  type AbpActorKind,
  type AbpRulesConfig,
} from "../rules/abp-engine";

export const LEGACY_BACKUP_NAMESPACE = "pf1-next" as const;
export const LEGACY_SYSTEM_ID_VALUE = "pf1" as const;
export const NEXT_SYSTEM_ID_VALUE = "pf1-next" as const;
export const IMPORTER_SCHEMA_VERSION = PF1E_NEXT_MIGRATION_SCHEMA_VERSION;

const SKIP_LEGACY_COPY_FLAG_KEYS: ReadonlySet<string> = new Set([
  "migration",
  "legacyBackup",
  "migrationMeta",
  "visionPermission",
  "visionSharing",
  "lowLightVision",
  "lowLightVisionMultiplier",
  "lowLightVisionMultiplierBright",
  "defaultAmmo",
  "duration",
  "abundant",
  "show",
  "metadata",
  "identifiedInfo",
  "subject",
]);

/**
 * Copies legacy `flags.pf1.*` keys into `flags["pf1-next"].*` on a cloned document
 * without overwriting any key already set on `flags["pf1-next"]` (even if `false`,
 * `0`, `""`, or `null`). Leaves `flags.pf1` intact for lossless rollback.
 */
export function copyLegacyPf1FlagsToNext<T extends Record<string, unknown>>(
  doc: T,
): { readonly document: T; readonly copiedKeys: readonly string[] } {
  const cloned = deepClone(doc) as Record<string, unknown>;
  const flags = isPlainRecord(cloned.flags) ? { ...cloned.flags } : undefined;
  if (!flags) {
    return { document: cloned as T, copiedKeys: [] };
  }

  const legacyFlags = isPlainRecord(flags[LEGACY_SYSTEM_ID_VALUE])
    ? (flags[LEGACY_SYSTEM_ID_VALUE] as Record<string, unknown>)
    : undefined;
  if (!legacyFlags) {
    return { document: cloned as T, copiedKeys: [] };
  }

  const nextFlags = isPlainRecord(flags[NEXT_SYSTEM_ID_VALUE])
    ? { ...(flags[NEXT_SYSTEM_ID_VALUE] as Record<string, unknown>) }
    : {};
  const copiedKeys: string[] = [];

  for (const [key, value] of Object.entries(legacyFlags)) {
    if (value === undefined) continue;
    if (SKIP_LEGACY_COPY_FLAG_KEYS.has(key)) continue;
    if (Object.hasOwn(nextFlags, key) && nextFlags[key] !== undefined) continue;
    nextFlags[key] = deepClone(value);
    copiedKeys.push(key);
  }

  if (copiedKeys.length > 0) {
    flags[NEXT_SYSTEM_ID_VALUE] = nextFlags;
    cloned.flags = flags;
  }

  return { document: cloned as T, copiedKeys };
}

export type Pf1ImportKind = "world" | "actor" | "item" | "pack";

export type ImportSourceFormat =
  | "pf1-actor"
  | "pf1-item"
  | "pf1-world"
  | "pf1-content"
  | "pf1-statblock-library";

export interface Pf1ImportPlan {
  readonly kind: Pf1ImportKind;
  readonly sourceSystemId: typeof LEGACY_SYSTEM_ID_VALUE;
  readonly targetSystemId: typeof NEXT_SYSTEM_ID_VALUE;
  readonly preserveLegacyBackupFlag: true;
  readonly dryRun: boolean;
}

export interface Pf1ImportResult {
  readonly importedCount: number;
  readonly rewrittenUuidCount: number;
  readonly warnings: readonly string[];
  readonly original_book_verified: false;
}

export interface Pf1WorldImporter {
  planImport(kind: Pf1ImportKind, dryRun?: boolean): Pf1ImportPlan;
  executeImport(
    plan: Pf1ImportPlan,
    documents: readonly Record<string, unknown>[],
  ): Pf1ImportResult;
}

export interface LegacyBackupMetadata {
  readonly sourceSystemId: typeof LEGACY_SYSTEM_ID_VALUE;
  readonly targetSystemId: typeof NEXT_SYSTEM_ID_VALUE;
  readonly sourceFormat: ImportSourceFormat;
  readonly schemaVersion: typeof IMPORTER_SCHEMA_VERSION;
  readonly liftedRulesCount: number;
  readonly rewrittenUuidCount: number;
  readonly brokenLinkCount: number;
  readonly originalBookVerified: false;
  readonly original_book_verified: false;
}

export interface Pf1NextBackupFlagEnvelope<T = Record<string, unknown>> {
  readonly legacyBackup: T;
  readonly migrationMeta: LegacyBackupMetadata;
}

export interface Pf1ImportOptions {
  /** Override UUID rewriter behavior (e.g. `pfContentMode: "remap"`). */
  readonly uuidOptions?: UuidRewriterOptions;
  /** Source format hint for metadata tagging. */
  readonly sourceFormat?: ImportSourceFormat;
  /** Whether to lift legacy rules into `system.rules` on imported documents. Defaults to `true`. */
  readonly liftLegacyRules?: boolean;
  /**
   * When `true` (default), keeps original `changes`, `changeFlags`, `contextNotes`,
   * `dr`, `eres`, `dv`, `di`, `ci` fields intact alongside lifted `system.rules`.
   */
  readonly preserveLegacyFields?: boolean;
  /**
   * Optional target world ABP configuration. When enabled for the imported actor's
   * kind, `previewImportMigration()` emits concise `"info"` alerts (`ABP_REDUNDANT_BIG_SIX`)
   * for equipped or owned Big Six items without mutating `legacyBackup`.
   */
  readonly targetAbpConfig?: AbpRulesConfig | null;
}

export type MigrationAlertSeverity = "info" | "warning" | "error";

export type MigrationAlertCategory =
  | "shadowed-bonus"
  | "illegal-stacking"
  | "non-raw-fix"
  | "errata"
  | "slot-conflict"
  | "broken-link"
  | "unmapped-legacy";

export interface MigrationAlert {
  readonly code: string;
  readonly severity: MigrationAlertSeverity;
  readonly category: MigrationAlertCategory;
  readonly title: string;
  readonly message: string;
  readonly itemNames: readonly string[];
  readonly target?: string;
  readonly bonusType?: PF1BonusType;
  readonly lostValue?: number;
  readonly citation?: RuleCitation;
}

export interface ImportStatSnapshot {
  readonly ac: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly bab: number;
}

export interface ImportStatSummary {
  readonly before: ImportStatSnapshot;
  readonly after: ImportStatSnapshot;
  readonly delta: ImportStatSnapshot;
  readonly itemCount: number;
  readonly liftedRulesCount: number;
  readonly originalBookVerified: false;
  readonly original_book_verified: false;
}

export interface ActorMigrationPreview {
  readonly actorId: string;
  readonly actorName: string;
  readonly statSummary: ImportStatSummary;
  readonly shadowedModifiers: readonly ShadowedModifierDiagnostic[];
  readonly alerts: readonly MigrationAlert[];
  readonly diagnostics: readonly LegacyAdapterDiagnostic[];
  readonly brokenLinks: readonly BrokenLegacyLink[];
  readonly rewrites: readonly UuidRewriteRecord[];
  readonly preservedExternalRefs: readonly PreservedExternalRef[];
  readonly liftedRulesCount: number;
  readonly liftedRulesByKey: Readonly<Record<string, number>>;
}

export interface ImportMigrationPreview {
  readonly kind: Pf1ImportKind;
  readonly dryRun: true;
  readonly documentCount: number;
  readonly itemCount: number;
  readonly liftedRulesCount: number;
  readonly liftedRulesByKey: Readonly<Record<string, number>>;
  readonly rewrittenUuidCount: number;
  readonly brokenLinkCount: number;
  readonly unmappedScriptCallCount: number;
  readonly unmappedContextNoteCount: number;
  readonly statSummary: ImportStatSummary;
  readonly actorPreviews: readonly ActorMigrationPreview[];
  readonly shadowedModifiers: readonly ShadowedModifierDiagnostic[];
  readonly alerts: readonly MigrationAlert[];
  readonly diagnostics: readonly LegacyAdapterDiagnostic[];
  readonly brokenLinks: readonly BrokenLegacyLink[];
  readonly rewrites: readonly UuidRewriteRecord[];
  readonly preservedExternalRefs: readonly PreservedExternalRef[];
  readonly originalBookVerified: false;
  readonly original_book_verified: false;
}

export interface ImportedDocumentResult<T extends Record<string, unknown> = Record<string, unknown>> {
  readonly document: T;
  readonly liftedRulesCount: number;
  readonly rewrittenUuidCount: number;
  readonly brokenLinks: readonly BrokenLegacyLink[];
  readonly rewrites: readonly UuidRewriteRecord[];
  readonly preservedExternalRefs: readonly PreservedExternalRef[];
  readonly diagnostics: readonly LegacyAdapterDiagnostic[];
  readonly preview: ImportMigrationPreview;
  readonly originalBookVerified: false;
  readonly original_book_verified: false;
}

export interface Pf1WorldBundleInput {
  readonly id?: string;
  readonly title?: string;
  readonly system?: string;
  readonly systemVersion?: string;
  readonly actors?: readonly Record<string, unknown>[];
  readonly items?: readonly Record<string, unknown>[];
  readonly packs?: readonly Record<string, unknown>[];
  readonly flags?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export interface ImportedWorldResult {
  readonly world: Pf1WorldBundleInput;
  readonly actorCount: number;
  readonly itemCount: number;
  readonly packCount: number;
  readonly liftedRulesCount: number;
  readonly rewrittenUuidCount: number;
  readonly brokenLinks: readonly BrokenLegacyLink[];
  readonly diagnostics: readonly LegacyAdapterDiagnostic[];
  readonly preview: ImportMigrationPreview;
  readonly originalBookVerified: false;
  readonly original_book_verified: false;
}

export interface Pf1ImportExecutionResult extends Pf1ImportResult {
  readonly documents: readonly Record<string, unknown>[];
  readonly preview: ImportMigrationPreview;
  readonly brokenLinks: readonly BrokenLegacyLink[];
  readonly diagnostics: readonly LegacyAdapterDiagnostic[];
  readonly alerts: readonly MigrationAlert[];
  readonly originalBookVerified: false;
}

export interface StatblockLibraryEntryInput {
  readonly _id?: string;
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly img?: string;
  readonly items?: readonly Record<string, unknown>[];
  readonly system?: Record<string, unknown>;
  readonly flags?: Record<string, unknown>;
  readonly cr?: number | string;
  readonly alignment?: string;
  readonly size?: string;
  readonly abilities?: Partial<Record<AbilityKey, number | null>>;
  readonly ac?: number;
  readonly bab?: number;
  readonly saves?: Partial<Record<"fort" | "ref" | "will", number>>;
  readonly dr?: LegacyActorTraitsInput["dr"];
  readonly eres?: LegacyActorTraitsInput["eres"];
  readonly dv?: LegacyActorTraitsInput["dv"];
  readonly di?: LegacyActorTraitsInput["di"];
  readonly ci?: LegacyActorTraitsInput["ci"];
  readonly statblock?: string;
  readonly [key: string]: unknown;
}


const SIZE_AC_MODIFIER: Readonly<Record<string, number>> = Object.freeze({
  fine: 8,
  dim: 4,
  tiny: 2,
  sm: 1,
  med: 0,
  lg: -1,
  huge: -2,
  grg: -4,
  col: -8,
});

const SIZE_NUMERIC_INDEX: Readonly<Record<string, number>> = Object.freeze({
  fine: 0,
  dim: 1,
  tiny: 2,
  sm: 3,
  med: 4,
  lg: 5,
  huge: 6,
  grg: 7,
  col: 8,
});

const SINGLE_OCCUPANCY_SLOTS: ReadonlySet<string> = new Set([
  "head",
  "headband",
  "eyes",
  "shoulders",
  "neck",
  "chest",
  "body",
  "armor",
  "belt",
  "wrists",
  "hands",
  "feet",
  "shield",
]);

function deepClone<T>(value: T): T {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toRecordOrArrayValues<T>(input: unknown): T[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input.filter((entry): entry is T => entry !== null && entry !== undefined);
  }
  if (isPlainRecord(input)) {
    return Object.values(input).filter(
      (entry): entry is T => entry !== null && entry !== undefined,
    ) as T[];
  }
  return [];
}

function isWorldBundle(doc: unknown): doc is Pf1WorldBundleInput {
  if (!isPlainRecord(doc)) return false;
  return (
    Array.isArray(doc.actors) ||
    (typeof doc.system === "string" &&
      (Array.isArray(doc.items) || Array.isArray(doc.packs)))
  );
}

function isReadonlyArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isActorDocument(doc: unknown): boolean {
  if (!isPlainRecord(doc)) return false;
  const docType = typeof doc.type === "string" ? doc.type : "";
  if (["character", "npc", "vehicle", "haunt", "trap", "party"].includes(docType)) {
    return true;
  }
  const sys = isPlainRecord(doc.system) ? doc.system : undefined;
  return Boolean(sys && (isPlainRecord(sys.abilities) || Array.isArray(doc.items)));
}

function isActiveActorItem(item: Record<string, unknown>): boolean {
  const type = typeof item.type === "string" ? item.type : "";
  const sys = isPlainRecord(item.system) ? item.system : {};
  if (sys.disabled === true) return false;

  if (type === "buff") {
    return sys.active !== false;
  }
  if (type === "equipment" || type === "weapon") {
    if (sys.carried === false) return false;
    return sys.equipped !== false;
  }
  if (type === "consumable" || type === "loot" || type === "container" || type === "spell") {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Safe pure-TS arithmetic formula evaluator (NO eval / NO Function)
// Supports +, -, *, /, unary -, parentheses, @var.paths, and floor/ceil/min/max/clamp/abs/round
// ---------------------------------------------------------------------------

type FormulaToken =
  | { kind: "number"; value: number }
  | { kind: "ident"; value: string }
  | { kind: "op"; value: "+" | "-" | "*" | "/" }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" };

function tokenizeFormula(expr: string): FormulaToken[] | null {
  const tokens: FormulaToken[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "+" || ch === "-" || ch === "*" || ch === "/") {
      tokens.push({ kind: "op", value: ch });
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

    if (/[0-9.]/.test(ch)) {
      const start = i;
      while (i < expr.length && /[0-9.]/.test(expr[i]!)) {
        i += 1;
      }
      // Reject dice expressions like 1d6
      if (i < expr.length && /[dD]/.test(expr[i]!)) {
        return null;
      }
      const num = Number(expr.slice(start, i));
      if (!Number.isFinite(num)) return null;
      tokens.push({ kind: "number", value: num });
      continue;
    }

    if (ch === "@" || /[a-zA-Z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < expr.length && /[a-zA-Z0-9_.]/.test(expr[i]!)) {
        i += 1;
      }
      tokens.push({ kind: "ident", value: expr.slice(start, i) });
      continue;
    }

    // Unsupported character (e.g. brackets, quotes)
    return null;
  }

  return tokens;
}

function evaluatePreviewFormula(
  formula: number | string,
  variables: Readonly<Record<string, number>>,
): number | null {
  if (typeof formula === "number") {
    return Number.isFinite(formula) ? formula : null;
  }
  const trimmed = formula.trim();
  if (trimmed.length === 0) return null;

  const tokens = tokenizeFormula(trimmed);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  let depth = 0;

  const peek = (): FormulaToken | undefined => tokens[pos];
  const consume = (): FormulaToken | undefined => {
    const tok = tokens[pos];
    pos += 1;
    return tok;
  };

  const parseExpression = (): number | null => {
    depth += 1;
    if (depth > 64) return null;
    try {
      let left = parseTerm();
      if (left === null) return null;
      while (true) {
        const tok = peek();
        if (tok?.kind === "op" && (tok.value === "+" || tok.value === "-")) {
          consume();
          const right = parseTerm();
          if (right === null) return null;
          left = tok.value === "+" ? left + right : left - right;
        } else {
          break;
        }
      }
      return Number.isFinite(left) ? left : null;
    } finally {
      depth -= 1;
    }
  };

  const parseTerm = (): number | null => {
    let left = parseUnary();
    if (left === null) return null;
    while (true) {
      const tok = peek();
      if (tok?.kind === "op" && (tok.value === "*" || tok.value === "/")) {
        consume();
        const right = parseUnary();
        if (right === null) return null;
        if (tok.value === "/") {
          if (right === 0) return null;
          left /= right;
        } else {
          left *= right;
        }
      } else {
        break;
      }
    }
    return Number.isFinite(left) ? left : null;
  };

  const parseUnary = (): number | null => {
    const tok = peek();
    if (tok?.kind === "op" && (tok.value === "+" || tok.value === "-")) {
      consume();
      const operand = parseUnary();
      if (operand === null) return null;
      return tok.value === "-" ? -operand : operand;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const tok = consume();
    if (!tok) return null;

    if (tok.kind === "number") {
      return tok.value;
    }

    if (tok.kind === "lparen") {
      const inner = parseExpression();
      const close = consume();
      if (inner === null || close?.kind !== "rparen") return null;
      return inner;
    }

    if (tok.kind === "ident") {
      const next = peek();
      if (next?.kind === "lparen") {
        consume(); // '('
        const args: number[] = [];
        if (peek()?.kind !== "rparen") {
          while (true) {
            const arg = parseExpression();
            if (arg === null) return null;
            args.push(arg);
            if (peek()?.kind === "comma") {
              consume();
            } else {
              break;
            }
          }
        }
        const close = consume();
        if (close?.kind !== "rparen") return null;

        const fnName = tok.value.toLowerCase();
        if (fnName === "floor" && args.length === 1) return Math.floor(args[0]!);
        if (fnName === "ceil" && args.length === 1) return Math.ceil(args[0]!);
        if (fnName === "round" && args.length === 1) return Math.round(args[0]!);
        if (fnName === "abs" && args.length === 1) return Math.abs(args[0]!);
        if (fnName === "min" && args.length >= 1) return Math.min(...args);
        if (fnName === "max" && args.length >= 1) return Math.max(...args);
        if (fnName === "clamp" && args.length === 3) {
          return Math.min(Math.max(args[0]!, args[1]!), args[2]!);
        }
        return null;
      }

      if (tok.value.startsWith("@")) {
        const key = tok.value.slice(1);
        const resolved = variables[key];
        return resolved !== undefined ? resolved : null;
      }

      return null;
    }

    return null;
  };

  const result = parseExpression();
  if (result === null || pos !== tokens.length) return null;
  return result;
}

// ---------------------------------------------------------------------------
// Algebraic Preview Ledger & Legacy Simulator for Dry-Run Stat Deltas
// ---------------------------------------------------------------------------

interface PreviewModifierEntry {
  readonly target: string;
  readonly value: number;
  readonly bonusType: PF1BonusType;
  readonly legacyType: string;
  readonly sourceTag: string;
  readonly sourceLabel: string;
  readonly abilitySource?: AbilityKey | null;
  readonly abilityDerivation?: AbilityDerivation;
}

interface PreviewTargetResolution {
  readonly total: number;
  readonly shadowed: ShadowedModifierDiagnostic[];
}

function resolveRawTarget(
  target: string,
  entries: readonly PreviewModifierEntry[],
): PreviewTargetResolution {
  const canonicalTarget = isAbilityTarget(target) ? target : `__leaf__:${target}`;
  const ledgerEntries: BonusLedgerEntry[] = [];
  for (const entry of entries) {
    if (entry.value === 0) continue;
    ledgerEntries.push({
      target: canonicalTarget,
      value: entry.value,
      bonusType: entry.bonusType,
      sourceTag: entry.sourceTag,
      sourceLabel: entry.sourceLabel,
      ...(entry.abilitySource !== undefined ? { abilitySource: entry.abilitySource } : {}),
      ...(entry.abilityDerivation !== undefined ? { abilityDerivation: entry.abilityDerivation } : {}),
    });
  }
  const res = resolveBonusLedger(canonicalTarget, ledgerEntries);
  return {
    total: res.total,
    shadowed: res.shadowedModifiers.map((diag) => ({ ...diag, target })),
  };
}

/**
 * Simulates legacy `pf1-core` `Change#applyChange` sequential stacking quirks
 * (`RE-003` order-dependent typed penalties, `RE-004` zero same-source/double-ability
 * dedup on stacking types) so `before` vs `after` shows authentic RAW deltas.
 */
function resolveLegacyTarget(entries: readonly PreviewModifierEntry[]): number {
  const legacyStacking = new Set(["untyped", "untypedperm", "dodge", "racial", "circumstance"]);
  let total = 0;
  const typedCurrent = new Map<string, number>();

  for (const entry of entries) {
    if (entry.value === 0) continue;
    const rawType = entry.legacyType.toLowerCase();
    if (legacyStacking.has(rawType)) {
      total += entry.value;
      continue;
    }
    const prev = typedCurrent.get(rawType);
    if (prev === undefined) {
      total += entry.value;
      // Legacy pf1-core clamps current bucket to >= 0 after applying a negative typed penalty (RE-003)
      typedCurrent.set(rawType, Math.max(0, entry.value));
    } else {
      const diff = Math.max(0, entry.value - prev);
      total += diff;
      typedCurrent.set(rawType, Math.max(prev, entry.value));
    }
  }

  return total;
}

function projectRuleTargets(selector: string): string[] {
  if (selector === "all-saves") return ["fort", "ref", "will"];
  return [selector];
}

function computeBaseClassProgression(
  actor: Record<string, unknown>,
  items: readonly Record<string, unknown>[],
): {
  bab: number;
  fortBase: number;
  refBase: number;
  willBase: number;
  totalHd: number;
  classLevels: Record<string, number>;
  isUndead: boolean;
} {
  let bab = 0;
  let fortBase = 0;
  let refBase = 0;
  let willBase = 0;
  let totalHd = 0;
  const classLevels: Record<string, number> = {};
  let isUndead = false;

  for (const item of items) {
    if (item.type !== "class") continue;
    const sys = isPlainRecord(item.system) ? item.system : {};
    const level = typeof sys.level === "number" && Number.isFinite(sys.level) ? sys.level : 0;
    if (level <= 0) continue;

    totalHd += level;
    const tag =
      typeof sys.tag === "string" && sys.tag.trim().length > 0
        ? sys.tag.trim().toLowerCase()
        : slugifyItemTag(typeof item.name === "string" ? item.name : "class");
    classLevels[tag] = (classLevels[tag] ?? 0) + level;
    if (tag === "undead") isUndead = true;

    const babRate = typeof sys.bab === "string" ? sys.bab : "low";
    if (babRate === "high") bab += level;
    else if (babRate === "med") bab += Math.floor(level * 0.75);
    else bab += Math.floor(level * 0.5);

    const saves = isPlainRecord(sys.savingThrows) ? sys.savingThrows : {};
    const calcSave = (saveKey: "fort" | "ref" | "will"): number => {
      const saveObj = isPlainRecord(saves[saveKey]) ? saves[saveKey] : {};
      const rate = typeof saveObj.value === "string" ? saveObj.value : "low";
      return rate === "high" ? 2 + Math.floor(level / 2) : Math.floor(level / 3);
    };
    fortBase += calcSave("fort");
    refBase += calcSave("ref");
    willBase += calcSave("will");
  }

  // Fallback to explicit actor.system.attributes if no class items were embedded
  const sys = isPlainRecord(actor.system) ? actor.system : {};
  const attrs = isPlainRecord(sys.attributes) ? sys.attributes : {};
  if (totalHd === 0) {
    const babObj = isPlainRecord(attrs.bab) ? attrs.bab : {};
    if (typeof babObj.total === "number") bab = babObj.total;
    else if (typeof babObj.value === "number") bab = babObj.value;

    const hdObj = isPlainRecord(attrs.hd) ? attrs.hd : {};
    if (typeof hdObj.total === "number") totalHd = hdObj.total;

    const savingThrows = isPlainRecord(attrs.savingThrows) ? attrs.savingThrows : {};
    const readSaveBase = (k: "fort" | "ref" | "will"): number => {
      const obj = isPlainRecord(savingThrows[k]) ? savingThrows[k] : {};
      if (typeof obj.base === "number") return obj.base;
      if (typeof obj.total === "number") return obj.total;
      return 0;
    };
    fortBase = readSaveBase("fort");
    refBase = readSaveBase("ref");
    willBase = readSaveBase("will");
  }

  return { bab, fortBase, refBase, willBase, totalHd, classLevels, isUndead };
}

function getActorSizeKey(
  actor: Record<string, unknown>,
  items: readonly Record<string, unknown>[],
): string {
  const sys = isPlainRecord(actor.system) ? actor.system : {};
  const traits = isPlainRecord(sys.traits) ? sys.traits : {};
  if (typeof traits.size === "string" && traits.size in SIZE_AC_MODIFIER) {
    return traits.size;
  }
  for (const item of items) {
    if (item.type === "race" && isPlainRecord(item.system)) {
      const raceSize = item.system.size;
      if (typeof raceSize === "string" && raceSize in SIZE_AC_MODIFIER) {
        return raceSize;
      }
    }
  }
  return "med";
}

function isJingasaItem(item: Record<string, unknown>): boolean {
  const name = typeof item.name === "string" ? item.name.toLowerCase() : "";
  const sys = isPlainRecord(item.system) ? item.system : {};
  const tag = typeof sys.tag === "string" ? sys.tag.toLowerCase() : "";
  return name.includes("jingasa") || tag.includes("jingasa");
}

function evaluateActorMigrationPreview(
  actor: Record<string, unknown>,
  adapter: LegacyChangeAdapter,
  rewriter: UuidRewriter,
  options?: Pf1ImportOptions,
): ActorMigrationPreview {
  const actorId =
    typeof actor._id === "string"
      ? actor._id
      : typeof actor.id === "string"
        ? actor.id
        : "unknown-actor";
  const actorName =
    typeof actor.name === "string" && actor.name.trim().length > 0
      ? actor.name.trim()
      : "Unnamed Actor";

  const items = toRecordOrArrayValues<Record<string, unknown>>(actor.items);
  const diagnostics: LegacyAdapterDiagnostic[] = [];
  const alerts: MigrationAlert[] = [];
  const liftedRulesByKey: Record<string, number> = {};
  let liftedRulesCount = 0;

  // UUID rewrite dry-run on the full actor
  const uuidResult = rewriter.rewriteDocument(actor, options?.uuidOptions);
  for (const broken of uuidResult.brokenLinks) {
    alerts.push({
      code: "broken-legacy-link",
      severity: broken.repaired ? "warning" : "error",
      category: "broken-link",
      title: `Broken legacy compendium link (${broken.pack})`,
      message: broken.message,
      itemNames: [actorName],
    });
  }

  // Lift actor-level traits (DR/ER/DV/DI/CI)
  const actorSys = isPlainRecord(actor.system) ? actor.system : {};
  if (isPlainRecord(actorSys.traits)) {
    const traitsRes = adapter.adaptActorTraits(
      slugifyItemTag(actorName, actorId),
      actorName,
      actorSys.traits as LegacyActorTraitsInput,
    );
    liftedRulesCount += traitsRes.rules.length;
    for (const rule of traitsRes.rules) {
      liftedRulesByKey[rule.key] = (liftedRulesByKey[rule.key] ?? 0) + 1;
    }
    diagnostics.push(...traitsRes.diagnostics);
  }

  // Base class progression & base ability scores
  const prog = computeBaseClassProgression(actor, items);
  const sizeKey = getActorSizeKey(actor, items);
  const sizeAcMod = SIZE_AC_MODIFIER[sizeKey] ?? 0;
  const sizeIndex = SIZE_NUMERIC_INDEX[sizeKey] ?? 4;

  const baseAbilities: Record<AbilityKey, number | null> = {
    str: 10,
    dex: 10,
    con: 10,
    int: 10,
    wis: 10,
    cha: 10,
  };
  const abilitiesRaw = isPlainRecord(actorSys.abilities) ? actorSys.abilities : {};
  for (const ab of ABILITY_KEYS) {
    const abObj = abilitiesRaw[ab];
    if (isPlainRecord(abObj)) {
      if (abObj.value === null) {
        baseAbilities[ab] = null;
      } else if (typeof abObj.value === "number" && Number.isFinite(abObj.value)) {
        baseAbilities[ab] = abObj.value;
      }
    } else if (typeof abObj === "number" && Number.isFinite(abObj)) {
      baseAbilities[ab] = abObj;
    }
  }

  const baseFormulaVars: Record<string, number> = {
    "attributes.hd.total": Math.max(1, prog.totalHd),
    "attributes.bab.total": prog.bab,
    size: sizeIndex,
  };
  for (const [clsTag, clsLvl] of Object.entries(prog.classLevels)) {
    baseFormulaVars[`classes.${clsTag}.level`] = clsLvl;
  }
  for (const ab of ABILITY_KEYS) {
    const score = baseAbilities[ab];
    const mod = score === null ? 0 : Math.floor((score - 10) / 2);
    baseFormulaVars[`abilities.${ab}.value`] = score ?? 0;
    baseFormulaVars[`abilities.${ab}.mod`] = mod;
  }

  // Collect lifted rules, diagnostics, equipped slots, armor/shield equipment, and modifier entries
  const activeEntriesByTarget = new Map<string, PreviewModifierEntry[]>();
  const legacyEntriesByTarget = new Map<string, PreviewModifierEntry[]>();
  const pushEntry = (
    map: Map<string, PreviewModifierEntry[]>,
    target: string,
    entry: PreviewModifierEntry,
  ): void => {
    const list = map.get(target);
    if (list) list.push(entry);
    else map.set(target, [entry]);
  };

  let loseDexToAC = false;
  let maxDexLimit: number | null = null;
  const equippedBySlot = new Map<string, string[]>();
  const equippedArmors: Array<{ name: string; tag: string; base: number; enh: number }> = [];
  const equippedShields: Array<{ name: string; tag: string; base: number; enh: number }> = [];
  const hasteItems = new Set<string>();

  const normTargetAbp = options?.targetAbpConfig
    ? normalizeAbpConfig(options.targetAbpConfig)
    : null;
  const rawActorType = typeof actor.type === "string" ? actor.type.toLowerCase() : "character";
  const targetAbpActorKind: AbpActorKind = rawActorType === "npc" ? "npc" : "pc";
  const abpTargetApplies =
    normTargetAbp !== null && shouldApplyAbpToActor(normTargetAbp, targetAbpActorKind);
  const abpIncludeWeaponArmor =
    abpTargetApplies && normTargetAbp.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp";

  const pendingStage3Rules: Array<{
    readonly rule: FlatModifierRule;
    readonly legacyType: string;
    readonly rawTarget: string;
    readonly itemTag: string;
    readonly itemName: string;
    readonly itemLevel: number;
  }> = [];

  for (const item of items) {
    const itemName =
      typeof item.name === "string" && item.name.trim().length > 0
        ? item.name.trim()
        : "Unnamed Item";
    const itemSys = isPlainRecord(item.system) ? item.system : {};
    const itemTag =
      typeof itemSys.tag === "string" && itemSys.tag.trim().length > 0
        ? itemSys.tag.trim()
        : slugifyItemTag(itemName);

    const adapted = adapter.adaptItem(item as LegacyItemDocumentInput);
    liftedRulesCount += adapted.rules.length;
    for (const rule of adapted.rules) {
      liftedRulesByKey[rule.key] = (liftedRulesByKey[rule.key] ?? 0) + 1;
    }
    diagnostics.push(...adapted.diagnostics);

    // Track non-RAW Haste bonus types for dedicated migration alert
    if (adapted.diagnostics.some((d) => d.code === "non-raw-haste-bonus-type")) {
      hasteItems.add(itemName);
    }

    // Track Jingasa of the Fortunate Soldier post-2016 Paizo errata warning
    if (isJingasaItem(item)) {
      const rawChanges = toRecordOrArrayValues<LegacyChangeInput>(itemSys.changes);
      const hasPreErrataLuck = rawChanges.some(
        (chg) => typeof chg.type === "string" && chg.type.toLowerCase() === "luck",
      );
      alerts.push({
        code: "jingasa-post-2016-errata",
        severity: "warning",
        category: "errata",
        title: "Jingasa of the Fortunate Soldier (Post-2016 Paizo Errata)",
        message: hasPreErrataLuck
          ? `"${itemName}" uses pre-2016 "+1 luck" AC bonus; 2016 Paizo Ultimate Equipment errata changed it to "+1 deflection" (does not stack with Ring of Protection) and 1-time-only critical/sneak negation.`
          : `"${itemName}" reflects post-2016 Paizo Ultimate Equipment errata ("+1 deflection" AC, 1-time-only critical/sneak negation); its deflection bonus does not stack with Ring of Protection.`,
        itemNames: [itemName],
        target: "ac",
        bonusType: hasPreErrataLuck ? "luck" : "deflection",
        citation: createRuleCitation("Ultimate Equipment (2016 Errata)", { page: 245 }),
      });
    }

    const active = isActiveActorItem(item);

    // Emit concise informational alerts for Big Six items when importing into an ABP-enabled world.
    if (abpTargetApplies) {
      const itemTypeStr = typeof item.type === "string" ? item.type.toLowerCase() : "";
      const subTypeStr = typeof itemSys.subType === "string" ? itemSys.subType.toLowerCase() : "";
      const armorRec = isPlainRecord(itemSys.armor) ? itemSys.armor : null;
      const itemKind: "weapon" | "armor" | "shield" | "equipment" | "loot" | "other" =
        itemTypeStr === "weapon"
          ? "weapon"
          : itemTypeStr === "equipment" && subTypeStr === "armor"
            ? "armor"
            : itemTypeStr === "equipment" && subTypeStr === "shield"
              ? "shield"
              : itemTypeStr === "equipment"
                ? "equipment"
                : itemTypeStr === "loot"
                  ? "loot"
                  : "other";
      const weaponEnh = typeof itemSys.enh === "number" && Number.isFinite(itemSys.enh)
        ? itemSys.enh
        : undefined;
      const armorEnh = armorRec && typeof armorRec.enh === "number" && Number.isFinite(armorRec.enh)
        ? armorRec.enh
        : undefined;
      const bigSixRes = isBigSixBonusItem({
        ...(typeof item._id === "string" ? { id: item._id } : {}),
        name: itemName,
        tag: itemTag,
        ...(typeof item.type === "string" ? { type: item.type } : {}),
        kind: itemKind,
        ...(weaponEnh !== undefined ? { enh: weaponEnh } : {}),
        ...(armorEnh !== undefined ? { enhAC: armorEnh } : {}),
        rules: adapted.rules,
        includeWeaponArmorEnhancements: abpIncludeWeaponArmor,
      });
      if (bigSixRes.isBigSix) {
        const ownershipLabel = active ? "equipped" : "owned";
        alerts.push({
          code: "ABP_REDUNDANT_BIG_SIX",
          severity: "info",
          category: "shadowed-bonus",
          title: `ABP redundant Big Six item: ${itemName}`,
          message: bigSixRes.isPureBigSix
            ? `"${itemName}" (${ownershipLabel}) grants flat bonuses already provided by Automatic Bonus Progression and will be shadowed or suppressed.`
            : `"${itemName}" (${ownershipLabel}) includes flat bonuses shadowed by Automatic Bonus Progression; its non-Big-Six properties remain active.`,
          itemNames: [itemName],
          citation: createRuleCitation("Pathfinder Unchained", { page: 156 }),
        });
      }
    }

    if (!active) continue;

    // Track equipped body slots for slot-conflict detection
    if (item.type === "equipment" && typeof itemSys.slot === "string" && itemSys.slot.trim()) {
      const slot = itemSys.slot.trim().toLowerCase();
      const occupants = equippedBySlot.get(slot);
      if (occupants) occupants.push(itemName);
      else equippedBySlot.set(slot, [itemName]);
    }

    // Track equipped armor and shield base values + max Dex
    if (item.type === "equipment" && isPlainRecord(itemSys.armor)) {
      const armor = itemSys.armor;
      const subType = typeof itemSys.subType === "string" ? itemSys.subType : "";
      const broken = itemSys.broken === true;
      const baseVal = typeof armor.value === "number" ? armor.value : 0;
      const enhVal = typeof armor.enh === "number" ? armor.enh : 0;
      const effectiveBase = broken ? Math.floor(baseVal / 2) : baseVal;
      const effectiveEnh = broken ? Math.floor(enhVal / 2) : enhVal;

      if (typeof armor.dex === "number" && Number.isFinite(armor.dex)) {
        maxDexLimit = maxDexLimit === null ? armor.dex : Math.min(maxDexLimit, armor.dex);
      }

      if (subType === "armor" && (baseVal > 0 || enhVal > 0)) {
        equippedArmors.push({
          name: itemName,
          tag: itemTag,
          base: effectiveBase,
          enh: effectiveEnh,
        });
      } else if (subType === "shield" && (baseVal > 0 || enhVal > 0)) {
        equippedShields.push({
          name: itemName,
          tag: itemTag,
          base: effectiveBase,
          enh: effectiveEnh,
        });
      }
    }

    // Track loseDexToAC RollOption
    for (const rule of adapted.rules) {
      if (rule.key === "RollOption" && rule.option === "self:condition:denied-dex") {
        loseDexToAC = true;
      }
    }

    // Separate Stage 2 (ability score) vs Stage 3 (combat/save) FlatModifiers
    const itemLevel =
      typeof itemSys.level === "number" && Number.isFinite(itemSys.level)
        ? itemSys.level
        : typeof itemSys.cl === "number" && Number.isFinite(itemSys.cl)
          ? itemSys.cl
          : Math.max(1, prog.totalHd);

    const itemVars: Record<string, number> = {
      ...baseFormulaVars,
      "item.level": itemLevel,
      "item.cl": itemLevel,
    };

    const rawChanges = toRecordOrArrayValues<LegacyChangeInput>(itemSys.changes);
    const rawChangeByRuleId = new Map<string, LegacyChangeInput>();
    for (let idx = 0; idx < rawChanges.length; idx += 1) {
      const chg = rawChanges[idx];
      if (!chg) continue;
      const key = chg.id ?? chg._id ?? `${itemTag}-chg-${idx + 1}`;
      rawChangeByRuleId.set(key, chg);
    }

    const flatRules = adapted.rules.filter(
      (rule): rule is FlatModifierRule => rule.key === "FlatModifier" && !rule.deferred,
    );

    for (const rule of flatRules) {
      if (typeof rule.value !== "number" && typeof rule.value !== "string") continue;

      const rawChg = rule.id ? rawChangeByRuleId.get(rule.id) : undefined;
      const legacyType =
        rawChg && typeof rawChg.type === "string" && rawChg.type.trim().length > 0
          ? rawChg.type.trim()
          : rule.bonusType;
      const rawTarget = rawChg?.target ?? "";

      const selectors = Array.isArray(rule.selector) ? rule.selector : [rule.selector];
      const targetsAbility = selectors.some((sel) =>
        (ABILITY_KEYS as readonly string[]).includes(sel),
      );

      if (targetsAbility) {
        const evaluated = evaluatePreviewFormula(rule.value, itemVars);
        if (evaluated === null) continue;
        for (const sel of selectors) {
          for (const leafTarget of projectRuleTargets(sel)) {
            const previewEntry: PreviewModifierEntry = {
              target: leafTarget,
              value: evaluated,
              bonusType: rule.bonusType,
              legacyType,
              sourceTag: rule.sourceTag ?? itemTag,
              sourceLabel: rule.label ?? itemName,
              ...(rule.abilitySource !== undefined ? { abilitySource: rule.abilitySource } : {}),
              ...(rule.abilityDerivation !== undefined
                ? { abilityDerivation: rule.abilityDerivation }
                : {}),
            };
            pushEntry(activeEntriesByTarget, leafTarget, previewEntry);
            pushEntry(legacyEntriesByTarget, leafTarget, previewEntry);
          }
        }
      } else {
        pendingStage3Rules.push({
          rule,
          legacyType,
          rawTarget,
          itemTag,
          itemName,
          itemLevel,
        });
      }
    }
  }

  // Add equipped armor & shield contributions
  // Legacy pf1-core bug RE-025: emits separate base and enh across multiple armors!
  for (const armor of equippedArmors) {
    if (armor.base > 0) {
      pushEntry(legacyEntriesByTarget, "ac", {
        target: "ac",
        value: armor.base,
        bonusType: "armor",
        legacyType: "armor-base",
        sourceTag: armor.tag,
        sourceLabel: armor.name,
      });
    }
    if (armor.enh > 0) {
      pushEntry(legacyEntriesByTarget, "ac", {
        target: "ac",
        value: armor.enh,
        bonusType: "armorEnhancement",
        legacyType: "armor-enh",
        sourceTag: armor.tag,
        sourceLabel: armor.name,
      });
    }
  }

  // PF1e-Next RAW: only one worn suit of armor applies (combined base+enh wins);
  // external armorEnhancement (like Magic Vestment) stacks with base armor only when <=1 armor.
  if (equippedArmors.length === 1) {
    const armor = equippedArmors[0]!;
    if (armor.base > 0) {
      pushEntry(activeEntriesByTarget, "ac", {
        target: "ac",
        value: armor.base,
        bonusType: "armor",
        legacyType: "armor",
        sourceTag: `${armor.tag}:base`,
        sourceLabel: armor.name,
      });
    }
    if (armor.enh > 0) {
      pushEntry(activeEntriesByTarget, "ac", {
        target: "ac",
        value: armor.enh,
        bonusType: "armorEnhancement",
        legacyType: "armorEnhancement",
        sourceTag: `${armor.tag}:enh`,
        sourceLabel: `${armor.name} (+${armor.enh} Enhancement)`,
      });
    }
  } else if (equippedArmors.length > 1) {
    for (const armor of equippedArmors) {
      pushEntry(activeEntriesByTarget, "ac", {
        target: "ac",
        value: armor.base + armor.enh,
        bonusType: "armor",
        legacyType: "armor",
        sourceTag: armor.tag,
        sourceLabel: armor.name,
      });
    }
  }

  for (const shield of equippedShields) {
    if (shield.base > 0) {
      pushEntry(legacyEntriesByTarget, "ac", {
        target: "ac",
        value: shield.base,
        bonusType: "shield",
        legacyType: "shield-base",
        sourceTag: `${shield.tag}:base`,
        sourceLabel: shield.name,
      });
    }
    if (shield.enh > 0) {
      pushEntry(legacyEntriesByTarget, "ac", {
        target: "ac",
        value: shield.enh,
        bonusType: "shieldEnhancement",
        legacyType: "shield-enh",
        sourceTag: `${shield.tag}:enh`,
        sourceLabel: `${shield.name} (+${shield.enh} Enhancement)`,
      });
    }
  }

  if (equippedShields.length === 1) {
    const shield = equippedShields[0]!;
    if (shield.base > 0) {
      pushEntry(activeEntriesByTarget, "ac", {
        target: "ac",
        value: shield.base,
        bonusType: "shield",
        legacyType: "shield",
        sourceTag: `${shield.tag}:base`,
        sourceLabel: shield.name,
      });
    }
    if (shield.enh > 0) {
      pushEntry(activeEntriesByTarget, "ac", {
        target: "ac",
        value: shield.enh,
        bonusType: "shieldEnhancement",
        legacyType: "shieldEnhancement",
        sourceTag: `${shield.tag}:enh`,
        sourceLabel: `${shield.name} (+${shield.enh} Enhancement)`,
      });
    }
  } else if (equippedShields.length > 1) {
    for (const shield of equippedShields) {
      pushEntry(activeEntriesByTarget, "ac", {
        target: "ac",
        value: shield.base + shield.enh,
        bonusType: "shield",
        legacyType: "shield",
        sourceTag: shield.tag,
        sourceLabel: shield.name,
      });
    }
  }

  // Body-slot conflict alerts (RE-011 / RE-025)
  for (const [slot, occupants] of equippedBySlot.entries()) {
    if (SINGLE_OCCUPANCY_SLOTS.has(slot) && occupants.length > 1) {
      alerts.push({
        code: "body-slot-conflict",
        severity: "warning",
        category: "slot-conflict",
        title: `Multiple equipped items in "${slot}" slot`,
        message: `Equipped items [${occupants.join(", ")}] compete for single-occupancy "${slot}" slot (PF1e CRB p. 459; fixes pf1-core defect RE-011/RE-025).`,
        itemNames: occupants,
      });
    } else if (slot === "ring" && occupants.length > 2) {
      alerts.push({
        code: "body-slot-conflict",
        severity: "warning",
        category: "slot-conflict",
        title: `More than 2 rings equipped`,
        message: `${occupants.length} rings equipped (${occupants.join(", ")}); PF1e RAW allows at most 2 magic rings.`,
        itemNames: occupants,
      });
    }
  }

  if (hasteItems.size > 0) {
    const names = Array.from(hasteItems);
    alerts.push({
      code: "haste-non-raw-type-fix",
      severity: "warning",
      category: "non-raw-fix",
      title: "Haste non-RAW bonus type normalized to dodge",
      message: `Normalized legacy non-RAW "haste" bonus type on [${names.join(", ")}] to canonical "dodge" (PF1e CRB p. 293).`,
      itemNames: names,
      bonusType: "dodge",
      citation: createRuleCitation("Core Rulebook", { page: 293 }),
    });
  }

  // Stage 2: Resolve ability scores for both before (legacy) and after (RAW)
  const shadowedModifiers: ShadowedModifierDiagnostic[] = [];

  const beforeMods: Record<AbilityKey, number> = {
    str: 0,
    dex: 0,
    con: 0,
    int: 0,
    wis: 0,
    cha: 0,
  };
  const afterMods: Record<AbilityKey, number> = {
    str: 0,
    dex: 0,
    con: 0,
    int: 0,
    wis: 0,
    cha: 0,
  };

  for (const ab of ABILITY_KEYS) {
    const baseScore = baseAbilities[ab];
    if (baseScore === null) {
      beforeMods[ab] = 0;
      afterMods[ab] = 0;
      continue;
    }
    const legacyDelta = resolveLegacyTarget(legacyEntriesByTarget.get(ab) ?? []);
    const rawRes = resolveRawTarget(ab, activeEntriesByTarget.get(ab) ?? []);
    shadowedModifiers.push(...rawRes.shadowed);

    beforeMods[ab] = Math.floor((baseScore + legacyDelta - 10) / 2);
    afterMods[ab] = Math.floor((baseScore + rawRes.total - 10) / 2);
  }

  // Stage 3: Evaluate combat/save FlatModifier rules against frozen Stage 2 ability modifiers
  const stage3LegacyVars: Record<string, number> = { ...baseFormulaVars };
  const stage3RawVars: Record<string, number> = { ...baseFormulaVars };
  for (const ab of ABILITY_KEYS) {
    const baseScore = baseAbilities[ab];
    if (baseScore !== null) {
      stage3LegacyVars[`abilities.${ab}.mod`] = beforeMods[ab];
      stage3RawVars[`abilities.${ab}.mod`] = afterMods[ab];
    }
  }

  for (const pending of pendingStage3Rules) {
    const { rule, legacyType, rawTarget, itemTag, itemName, itemLevel } = pending;
    if (typeof rule.value !== "number" && typeof rule.value !== "string") continue;

    const legacyEval = evaluatePreviewFormula(rule.value, {
      ...stage3LegacyVars,
      "item.level": itemLevel,
      "item.cl": itemLevel,
    });
    const rawEval = evaluatePreviewFormula(rule.value, {
      ...stage3RawVars,
      "item.level": itemLevel,
      "item.cl": itemLevel,
    });

    const mappedLegacyType =
      rawTarget === "nac" && legacyType.toLowerCase() === "enh"
        ? "naturalArmorEnhancement"
        : rawTarget === "aac" && legacyType.toLowerCase() === "enh"
          ? "armorEnhancement"
          : rawTarget === "sac" && legacyType.toLowerCase() === "enh"
            ? "shieldEnhancement"
            : legacyType;

    const selectors = Array.isArray(rule.selector) ? rule.selector : [rule.selector];
    for (const sel of selectors) {
      for (const leafTarget of projectRuleTargets(sel)) {
        if (rawEval !== null) {
          pushEntry(activeEntriesByTarget, leafTarget, {
            target: leafTarget,
            value: rawEval,
            bonusType: rule.bonusType,
            legacyType: mappedLegacyType,
            sourceTag: rule.sourceTag ?? itemTag,
            sourceLabel: rule.label ?? itemName,
            ...(rule.abilitySource !== undefined ? { abilitySource: rule.abilitySource } : {}),
            ...(rule.abilityDerivation !== undefined
              ? { abilityDerivation: rule.abilityDerivation }
              : {}),
          });
        }
        if (legacyEval !== null) {
          pushEntry(legacyEntriesByTarget, leafTarget, {
            target: leafTarget,
            value: legacyEval,
            bonusType: rule.bonusType,
            legacyType: mappedLegacyType,
            sourceTag: rule.sourceTag ?? itemTag,
            sourceLabel: rule.label ?? itemName,
            ...(rule.abilitySource !== undefined ? { abilitySource: rule.abilitySource } : {}),
            ...(rule.abilityDerivation !== undefined
              ? { abilityDerivation: rule.abilityDerivation }
              : {}),
          });
        }
      }
    }
  }

  // Stage 3/4: Resolve core stats (ac, fort, ref, will, bab)
  const resolveStat = (target: string): { before: number; after: number } => {
    const legacyVal = resolveLegacyTarget(legacyEntriesByTarget.get(target) ?? []);
    const rawRes = resolveRawTarget(target, activeEntriesByTarget.get(target) ?? []);
    shadowedModifiers.push(...rawRes.shadowed);
    return { before: legacyVal, after: rawRes.total };
  };

  const acRes = resolveStat("ac");
  const fortRes = resolveStat("fort");
  const refRes = resolveStat("ref");
  const willRes = resolveStat("will");
  const babRes = resolveStat("bab");

  const clampDex = (dexMod: number): number => {
    let effective = maxDexLimit !== null ? Math.min(dexMod, maxDexLimit) : dexMod;
    if (loseDexToAC) {
      effective = Math.min(0, effective);
    }
    return effective;
  };

  const fortAbility: AbilityKey = prog.isUndead || baseAbilities.con === null ? "cha" : "con";

  const beforeSnapshot: ImportStatSnapshot = {
    ac: 10 + sizeAcMod + clampDex(beforeMods.dex) + acRes.before,
    fort: prog.fortBase + beforeMods[fortAbility] + fortRes.before,
    ref: prog.refBase + beforeMods.dex + refRes.before,
    will: prog.willBase + beforeMods.wis + willRes.before,
    bab: prog.bab + babRes.before,
  };

  const afterSnapshot: ImportStatSnapshot = {
    ac: 10 + sizeAcMod + clampDex(afterMods.dex) + acRes.after,
    fort: prog.fortBase + afterMods[fortAbility] + fortRes.after,
    ref: prog.refBase + afterMods.dex + refRes.after,
    will: prog.willBase + afterMods.wis + willRes.after,
    bab: prog.bab + babRes.after,
  };

  const deltaSnapshot: ImportStatSnapshot = {
    ac: afterSnapshot.ac - beforeSnapshot.ac,
    fort: afterSnapshot.fort - beforeSnapshot.fort,
    ref: afterSnapshot.ref - beforeSnapshot.ref,
    will: afterSnapshot.will - beforeSnapshot.will,
    bab: afterSnapshot.bab - beforeSnapshot.bab,
  };

  // Emit structured alerts for every shadowed bonus or illegal stacking violation
  for (const diag of shadowedModifiers) {
    const isIllegalStack =
      diag.reason === "same-source" || diag.reason === "same-ability-untyped";
    alerts.push({
      code: isIllegalStack ? `illegal-stacking:${diag.reason}` : `shadowed-bonus:${diag.bonusType}`,
      severity: "warning",
      category: isIllegalStack ? "illegal-stacking" : "shadowed-bonus",
      title: isIllegalStack
        ? `Illegal ${diag.reason} stacking blocked on ${diag.target}`
        : `${diag.shadowedByLabel} shadows ${diag.sourceLabel} (${diag.bonusType})`,
      message:
        `"${diag.shadowedByLabel}" (+${diag.winningValue} ${diag.bonusType} on ${diag.target}) shadows ` +
        `"${diag.sourceLabel}" (+${diag.lostValue}, lost ${diag.lostValue}; reason: ${diag.reason}).`,
      itemNames: [diag.shadowedByLabel, diag.sourceLabel],
      target: diag.target,
      bonusType: diag.bonusType,
      lostValue: diag.lostValue,
    });
  }

  // Surface unmapped scriptCalls / contextNotes in alerts summary
  for (const diag of diagnostics) {
    if (diag.code === "unmapped-script-call" || diag.code === "unmapped-context-note") {
      alerts.push({
        code: diag.code,
        severity: diag.severity,
        category: "unmapped-legacy",
        title:
          diag.code === "unmapped-script-call"
            ? `Unmapped scriptCall on ${diag.itemName}`
            : `Freeform contextNote on ${diag.itemName}`,
        message: diag.message,
        itemNames: [diag.itemName],
      });
    }
  }

  return {
    actorId,
    actorName,
    statSummary: {
      before: beforeSnapshot,
      after: afterSnapshot,
      delta: deltaSnapshot,
      itemCount: items.length,
      liftedRulesCount,
      originalBookVerified: false,
      original_book_verified: false,
    },
    shadowedModifiers,
    alerts,
    diagnostics,
    brokenLinks: uuidResult.brokenLinks,
    rewrites: uuidResult.rewrites,
    preservedExternalRefs: uuidResult.preservedExternalRefs,
    liftedRulesCount,
    liftedRulesByKey,
  };
}

function emptyStatSnapshot(): ImportStatSnapshot {
  return { ac: 0, fort: 0, ref: 0, will: 0, bab: 0 };
}

function sumSnapshots(a: ImportStatSnapshot, b: ImportStatSnapshot): ImportStatSnapshot {
  return {
    ac: a.ac + b.ac,
    fort: a.fort + b.fort,
    ref: a.ref + b.ref,
    will: a.will + b.will,
    bab: a.bab + b.bab,
  };
}

function attachRulesToSystem(
  systemObj: Record<string, unknown>,
  liftedRules: readonly PF1RuleElementSource[],
): void {
  if (liftedRules.length === 0) return;
  const existing = Array.isArray(systemObj.rules)
    ? (systemObj.rules as PF1RuleElementSource[])
    : [];
  const existingIds = new Set(
    existing
      .map((rule) => rule.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );
  const merged: PF1RuleElementSource[] = [...existing];
  for (const rule of liftedRules) {
    if (rule.id && existingIds.has(rule.id)) continue;
    merged.push(rule);
    if (rule.id) existingIds.add(rule.id);
  }
  systemObj.rules = merged;
}

function extractExistingLegacyBackup<T extends Record<string, unknown>>(
  doc: T,
): T | null {
  if (!canRollbackDocument(doc)) return null;
  const flags = doc.flags as Record<string, unknown>;
  const nextFlags = flags[LEGACY_BACKUP_NAMESPACE] as Record<string, unknown>;
  return deepClone(nextFlags.legacyBackup as T);
}

/**
 * Returns a clone with `flags["pf1-next"].legacyBackup` and `migrationMeta` stripped
 * so re-importing an already-migrated document never traverses or mutates the preserved
 * original backup snapshot.
 */
function stripBackupEnvelopeForMigration<T extends Record<string, unknown>>(doc: T): T {
  const cloned = deepClone(doc) as Record<string, unknown>;
  if (!isPlainRecord(cloned.flags)) return cloned as T;
  const nextFlags = cloned.flags[LEGACY_BACKUP_NAMESPACE];
  if (!isPlainRecord(nextFlags)) return cloned as T;
  const cleanedNext = { ...nextFlags };
  delete cleanedNext.legacyBackup;
  delete cleanedNext.migrationMeta;
  const cleanedFlags = { ...cloned.flags };
  if (Object.keys(cleanedNext).length > 0) {
    cleanedFlags[LEGACY_BACKUP_NAMESPACE] = cleanedNext;
  } else {
    delete cleanedFlags[LEGACY_BACKUP_NAMESPACE];
  }
  cloned.flags = cleanedFlags;
  return cloned as T;
}

function stripLiftedItemLegacyFields(systemObj: Record<string, unknown>): void {
  delete systemObj.changes;
  delete systemObj.changeFlags;
  delete systemObj.contextNotes;
}

function stripLiftedActorTraitLegacyFields(traitsObj: Record<string, unknown>): void {
  delete traitsObj.dr;
  delete traitsObj.eres;
  delete traitsObj.dv;
  delete traitsObj.di;
  delete traitsObj.ci;
}

function attachBackupFlag<T extends Record<string, unknown>>(
  migrated: T,
  originalSnapshot: T,
  meta: LegacyBackupMetadata,
): T {
  const existingFlags = isPlainRecord(migrated.flags) ? { ...migrated.flags } : {};
  const existingNextFlags = isPlainRecord(existingFlags[LEGACY_BACKUP_NAMESPACE])
    ? { ...(existingFlags[LEGACY_BACKUP_NAMESPACE] as Record<string, unknown>) }
    : {};

  // Never overwrite an already-present original pf1 legacyBackup on re-import
  if (!isPlainRecord(existingNextFlags.legacyBackup)) {
    existingNextFlags.legacyBackup = originalSnapshot;
  }
  existingNextFlags.migrationMeta = meta;
  existingFlags[LEGACY_BACKUP_NAMESPACE] = existingNextFlags;

  return {
    ...migrated,
    flags: existingFlags,
  };
}

function updateStatsSystemId(doc: Record<string, unknown>): void {
  if (isPlainRecord(doc._stats)) {
    doc._stats = {
      ...doc._stats,
      systemId: NEXT_SYSTEM_ID_VALUE,
    };
  }
}

/**
 * Normalizes a `pf1-statblock-library` entry (either a Foundry Actor export or
 * a lightweight statblock record) into a `pf1` Actor document shape ready for
 * reversible `pf1-next` import.
 */
function normalizeStatblockEntryToActor(
  entry: StatblockLibraryEntryInput,
): Record<string, unknown> {
  if (isActorDocument(entry)) {
    return deepClone(entry);
  }

  const name =
    typeof entry.name === "string" && entry.name.trim().length > 0
      ? entry.name.trim()
      : "Imported Statblock";

  const abilities: Record<AbilityKey, { value: number | null }> = {
    str: { value: entry.abilities?.str === undefined ? 10 : entry.abilities.str },
    dex: { value: entry.abilities?.dex === undefined ? 10 : entry.abilities.dex },
    con: { value: entry.abilities?.con === undefined ? 10 : entry.abilities.con },
    int: { value: entry.abilities?.int === undefined ? 10 : entry.abilities.int },
    wis: { value: entry.abilities?.wis === undefined ? 10 : entry.abilities.wis },
    cha: { value: entry.abilities?.cha === undefined ? 10 : entry.abilities.cha },
  };

  const traits: Record<string, unknown> = {
    size: typeof entry.size === "string" ? entry.size : "med",
    ...(entry.dr !== undefined ? { dr: deepClone(entry.dr) } : {}),
    ...(entry.eres !== undefined ? { eres: deepClone(entry.eres) } : {}),
    ...(entry.dv !== undefined ? { dv: deepClone(entry.dv) } : {}),
    ...(entry.di !== undefined ? { di: deepClone(entry.di) } : {}),
    ...(entry.ci !== undefined ? { ci: deepClone(entry.ci) } : {}),
  };

  const actor: Record<string, unknown> = {
    ...(entry._id ? { _id: entry._id } : {}),
    name,
    type: "npc",
    ...(entry.img ? { img: entry.img } : {}),
    items: Array.isArray(entry.items) ? deepClone(entry.items) : [],
    system: {
      abilities,
      attributes: {
        bab: { total: typeof entry.bab === "number" ? entry.bab : 0 },
        savingThrows: {
          fort: { base: entry.saves?.fort ?? 0 },
          ref: { base: entry.saves?.ref ?? 0 },
          will: { base: entry.saves?.will ?? 0 },
        },
      },
      details: {
        ...(entry.alignment ? { alignment: entry.alignment } : {}),
        ...(entry.cr !== undefined ? { cr: { base: Number(entry.cr) || 0 } } : {}),
        ...(entry.statblock ? { notes: { value: entry.statblock } } : {}),
      },
      traits,
    },
    ...(entry.flags ? { flags: deepClone(entry.flags) } : {}),
  };

  return actor;
}

/**
 * Checks whether a migrated document carries a valid `flags["pf1-next"].legacyBackup`.
 */
export function canRollbackDocument(doc: unknown): boolean {
  if (!isPlainRecord(doc)) return false;
  if (!isPlainRecord(doc.flags)) return false;
  const nextFlags = doc.flags[LEGACY_BACKUP_NAMESPACE];
  if (!isPlainRecord(nextFlags)) return false;
  return isPlainRecord(nextFlags.legacyBackup);
}

/**
 * Restores a migrated `pf1-next` Actor, Item, or World document bit-for-bit
 * from `flags["pf1-next"].legacyBackup`. Does not mutate the input document.
 */
export function rollbackImportedDocument<T extends Record<string, unknown> = Record<string, unknown>>(
  doc: Record<string, unknown>,
): T {
  if (!canRollbackDocument(doc)) {
    throw new Error(
      `Cannot rollback document "${typeof doc.name === "string" ? doc.name : "unknown"}": missing flags["${LEGACY_BACKUP_NAMESPACE}"].legacyBackup snapshot.`,
    );
  }
  const flags = doc.flags as Record<string, unknown>;
  const nextFlags = flags[LEGACY_BACKUP_NAMESPACE] as Record<string, unknown>;
  return deepClone(nextFlags.legacyBackup as T);
}

/**
 * Restores a migrated `pf1-next` World JSON bundle bit-for-bit from its
 * `flags["pf1-next"].legacyBackup` snapshot.
 */
export function rollbackImportedWorld(
  world: Pf1WorldBundleInput,
): Pf1WorldBundleInput {
  return rollbackImportedDocument<Pf1WorldBundleInput>(world);
}

/**
 * Reversible `pf1` -> `pf1-next` Migration & Import Workbench engine.
 */
export class Pf1Importer implements Pf1WorldImporter {
  private readonly adapter: LegacyChangeAdapter;
  private readonly rewriter: UuidRewriter;

  public constructor(options?: {
    readonly adapter?: LegacyChangeAdapter;
    readonly rewriter?: UuidRewriter;
  }) {
    this.adapter = options?.adapter ?? defaultLegacyChangeAdapter;
    this.rewriter = options?.rewriter ?? defaultUuidRewriter;
  }

  public planImport(kind: Pf1ImportKind, dryRun = false): Pf1ImportPlan {
    return {
      kind,
      sourceSystemId: LEGACY_SYSTEM_ID_VALUE,
      targetSystemId: NEXT_SYSTEM_ID_VALUE,
      preserveLegacyBackupFlag: true,
      dryRun,
    };
  }

  /**
   * Generates a complete Dry-Run Stat-Delta & Overlap Report without mutating
   * any input documents.
   */
  public previewImportMigration(
    input:
      | Record<string, unknown>
      | Pf1WorldBundleInput
      | readonly Record<string, unknown>[],
    options?: Pf1ImportOptions,
  ): ImportMigrationPreview {
    const actorPreviews: ActorMigrationPreview[] = [];
    const allDiagnostics: LegacyAdapterDiagnostic[] = [];
    const allBrokenLinks: BrokenLegacyLink[] = [];
    const allRewrites: UuidRewriteRecord[] = [];
    const allPreservedRefs: PreservedExternalRef[] = [];
    const allShadowed: ShadowedModifierDiagnostic[] = [];
    const allAlerts: MigrationAlert[] = [];
    const liftedRulesByKey: Record<string, number> = {};

    let kind: Pf1ImportKind = "item";
    let documentCount = 0;
    let totalItemCount = 0;
    let totalLiftedRules = 0;

    const processStandaloneItem = (item: Record<string, unknown>): void => {
      documentCount += 1;
      totalItemCount += 1;
      const itemName =
        typeof item.name === "string" && item.name.trim().length > 0
          ? item.name.trim()
          : "Unnamed Item";

      const uuidRes = this.rewriter.rewriteDocument(item, options?.uuidOptions);
      allRewrites.push(...uuidRes.rewrites);
      allBrokenLinks.push(...uuidRes.brokenLinks);
      allPreservedRefs.push(...uuidRes.preservedExternalRefs);

      for (const broken of uuidRes.brokenLinks) {
        allAlerts.push({
          code: "broken-legacy-link",
          severity: broken.repaired ? "warning" : "error",
          category: "broken-link",
          title: `Broken legacy compendium link (${broken.pack})`,
          message: broken.message,
          itemNames: [itemName],
        });
      }

      const adapted = this.adapter.adaptItem(item as LegacyItemDocumentInput);
      totalLiftedRules += adapted.rules.length;
      for (const rule of adapted.rules) {
        liftedRulesByKey[rule.key] = (liftedRulesByKey[rule.key] ?? 0) + 1;
      }
      allDiagnostics.push(...adapted.diagnostics);

      if (adapted.diagnostics.some((d) => d.code === "non-raw-haste-bonus-type")) {
        allAlerts.push({
          code: "haste-non-raw-type-fix",
          severity: "warning",
          category: "non-raw-fix",
          title: "Haste non-RAW bonus type normalized to dodge",
          message: `Normalized legacy non-RAW "haste" bonus type on "${itemName}" to canonical "dodge" (PF1e CRB p. 293).`,
          itemNames: [itemName],
          bonusType: "dodge",
          citation: createRuleCitation("Core Rulebook", { page: 293 }),
        });
      }

      if (isJingasaItem(item)) {
        const itemSys = isPlainRecord(item.system) ? item.system : {};
        const rawChanges = toRecordOrArrayValues<LegacyChangeInput>(itemSys.changes);
        const hasPreErrataLuck = rawChanges.some(
          (chg) => typeof chg.type === "string" && chg.type.toLowerCase() === "luck",
        );
        allAlerts.push({
          code: "jingasa-post-2016-errata",
          severity: "warning",
          category: "errata",
          title: "Jingasa of the Fortunate Soldier (Post-2016 Paizo Errata)",
          message: hasPreErrataLuck
            ? `"${itemName}" uses pre-2016 "+1 luck" AC bonus; 2016 Paizo Ultimate Equipment errata changed it to "+1 deflection" and 1-time-only critical/sneak negation.`
            : `"${itemName}" reflects post-2016 Paizo Ultimate Equipment errata ("+1 deflection" AC, 1-time-only critical/sneak negation).`,
          itemNames: [itemName],
          target: "ac",
          bonusType: hasPreErrataLuck ? "luck" : "deflection",
          citation: createRuleCitation("Ultimate Equipment (2016 Errata)", { page: 245 }),
        });
      }

      for (const diag of adapted.diagnostics) {
        if (diag.code === "unmapped-script-call" || diag.code === "unmapped-context-note") {
          allAlerts.push({
            code: diag.code,
            severity: diag.severity,
            category: "unmapped-legacy",
            title:
              diag.code === "unmapped-script-call"
                ? `Unmapped scriptCall on ${diag.itemName}`
                : `Freeform contextNote on ${diag.itemName}`,
            message: diag.message,
            itemNames: [diag.itemName],
          });
        }
      }
    };

    const processActor = (actor: Record<string, unknown>): void => {
      documentCount += 1;
      const preview = evaluateActorMigrationPreview(actor, this.adapter, this.rewriter, options);
      actorPreviews.push(preview);
      totalItemCount += preview.statSummary.itemCount;
      totalLiftedRules += preview.liftedRulesCount;
      for (const [key, count] of Object.entries(preview.liftedRulesByKey)) {
        liftedRulesByKey[key] = (liftedRulesByKey[key] ?? 0) + count;
      }
      allDiagnostics.push(...preview.diagnostics);
      allBrokenLinks.push(...preview.brokenLinks);
      allRewrites.push(...preview.rewrites);
      allPreservedRefs.push(...preview.preservedExternalRefs);
      allShadowed.push(...preview.shadowedModifiers);
      allAlerts.push(...preview.alerts);
    };

    if (isReadonlyArray(input)) {
      kind = "pack";
      for (const doc of input) {
        if (isPlainRecord(doc) && isActorDocument(doc)) {
          processActor(doc);
        } else if (isPlainRecord(doc)) {
          processStandaloneItem(doc);
        }
      }
    } else if (isWorldBundle(input)) {
      kind = "world";
      for (const actor of input.actors ?? []) {
        if (isPlainRecord(actor)) processActor(actor);
      }
      for (const item of input.items ?? []) {
        if (isPlainRecord(item)) processStandaloneItem(item);
      }
      for (const packDoc of input.packs ?? []) {
        if (isPlainRecord(packDoc) && isActorDocument(packDoc)) processActor(packDoc);
        else if (isPlainRecord(packDoc)) processStandaloneItem(packDoc);
      }
    } else if (isPlainRecord(input) && isActorDocument(input)) {
      kind = "actor";
      processActor(input);
    } else if (isPlainRecord(input)) {
      kind = "item";
      processStandaloneItem(input);
    }

    // Aggregate top-level statSummary
    let beforeSum = emptyStatSnapshot();
    let afterSum = emptyStatSnapshot();
    if (actorPreviews.length === 1) {
      beforeSum = actorPreviews[0]!.statSummary.before;
      afterSum = actorPreviews[0]!.statSummary.after;
    } else {
      for (const ap of actorPreviews) {
        beforeSum = sumSnapshots(beforeSum, ap.statSummary.before);
        afterSum = sumSnapshots(afterSum, ap.statSummary.after);
      }
    }

    const deltaSum: ImportStatSnapshot = {
      ac: afterSum.ac - beforeSum.ac,
      fort: afterSum.fort - beforeSum.fort,
      ref: afterSum.ref - beforeSum.ref,
      will: afterSum.will - beforeSum.will,
      bab: afterSum.bab - beforeSum.bab,
    };

    const unmappedScriptCallCount = allDiagnostics.filter(
      (diag) => diag.code === "unmapped-script-call",
    ).length;
    const unmappedContextNoteCount = allDiagnostics.filter(
      (diag) => diag.code === "unmapped-context-note",
    ).length;

    return {
      kind,
      dryRun: true,
      documentCount,
      itemCount: totalItemCount,
      liftedRulesCount: totalLiftedRules,
      liftedRulesByKey,
      rewrittenUuidCount: allRewrites.length,
      brokenLinkCount: allBrokenLinks.length,
      unmappedScriptCallCount,
      unmappedContextNoteCount,
      statSummary: {
        before: beforeSum,
        after: afterSum,
        delta: deltaSum,
        itemCount: totalItemCount,
        liftedRulesCount: totalLiftedRules,
        originalBookVerified: false,
        original_book_verified: false,
      },
      actorPreviews,
      shadowedModifiers: allShadowed,
      alerts: allAlerts,
      diagnostics: allDiagnostics,
      brokenLinks: allBrokenLinks,
      rewrites: allRewrites,
      preservedExternalRefs: allPreservedRefs,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Imports a single `pf1` Item (or `pf1-content` item) into `pf1-next` format
   * with full `flags["pf1-next"].legacyBackup` rollback snapshot.
   */
  public importItem<T extends Record<string, unknown>>(
    item: T,
    options?: Pf1ImportOptions,
  ): ImportedDocumentResult<T> {
    const existingBackup = extractExistingLegacyBackup(item);
    const originalSnapshot = existingBackup ?? deepClone(item);
    const workingInput = existingBackup ? stripBackupEnvelopeForMigration(item) : deepClone(item);
    const preview = this.previewImportMigration(workingInput, options);
    const liftLegacyRules = options?.liftLegacyRules ?? true;
    const preserveLegacyFields = options?.preserveLegacyFields ?? true;

    const rewriteRes = this.rewriter.rewriteDocument(workingInput, options?.uuidOptions);
    const migrated = copyLegacyPf1FlagsToNext(deepClone(rewriteRes.value) as Record<string, unknown>).document;
    updateStatsSystemId(migrated);

    const adapted = this.adapter.adaptItem(migrated as LegacyItemDocumentInput);
    if (liftLegacyRules && adapted.rules.length > 0) {
      if (!isPlainRecord(migrated.system)) {
        migrated.system = {};
      }
      attachRulesToSystem(migrated.system as Record<string, unknown>, adapted.rules);
    }
    if (!preserveLegacyFields && liftLegacyRules && isPlainRecord(migrated.system)) {
      stripLiftedItemLegacyFields(migrated.system as Record<string, unknown>);
    }

    const withBackup = attachBackupFlag(migrated as T, originalSnapshot, {
      sourceSystemId: LEGACY_SYSTEM_ID_VALUE,
      targetSystemId: NEXT_SYSTEM_ID_VALUE,
      sourceFormat: options?.sourceFormat ?? "pf1-item",
      schemaVersion: IMPORTER_SCHEMA_VERSION,
      liftedRulesCount: adapted.rules.length,
      rewrittenUuidCount: rewriteRes.rewrittenCount,
      brokenLinkCount: rewriteRes.brokenCount,
      originalBookVerified: false,
      original_book_verified: false,
    });

    return {
      document: withBackup,
      liftedRulesCount: adapted.rules.length,
      rewrittenUuidCount: rewriteRes.rewrittenCount,
      brokenLinks: rewriteRes.brokenLinks,
      rewrites: rewriteRes.rewrites,
      preservedExternalRefs: rewriteRes.preservedExternalRefs,
      diagnostics: adapted.diagnostics,
      preview,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Imports a single `pf1` Actor (including all embedded items and actor-level
   * DR/ER/DV/DI/CI traits) into `pf1-next` format with a bit-for-bit rollback
   * snapshot under `flags["pf1-next"].legacyBackup`.
   */
  public importActor<T extends Record<string, unknown>>(
    actor: T,
    options?: Pf1ImportOptions,
  ): ImportedDocumentResult<T> {
    const existingBackup = extractExistingLegacyBackup(actor);
    const originalSnapshot = existingBackup ?? deepClone(actor);
    const workingInput = existingBackup ? stripBackupEnvelopeForMigration(actor) : deepClone(actor);
    const preview = this.previewImportMigration(workingInput, options);
    const liftLegacyRules = options?.liftLegacyRules ?? true;
    const preserveLegacyFields = options?.preserveLegacyFields ?? true;

    const rewriteRes = this.rewriter.rewriteDocument(workingInput, options?.uuidOptions);
    const migrated = copyLegacyPf1FlagsToNext(deepClone(rewriteRes.value) as Record<string, unknown>).document;
    updateStatsSystemId(migrated);

    const diagnostics: LegacyAdapterDiagnostic[] = [];
    let liftedRulesCount = 0;

    // Lift actor-level traits (DR, ER, DV, DI, CI)
    if (isPlainRecord(migrated.system) && isPlainRecord(migrated.system.traits)) {
      const actorName = typeof migrated.name === "string" ? migrated.name : "Unnamed Actor";
      const actorTag = slugifyItemTag(actorName);
      const traitsRes = this.adapter.adaptActorTraits(
        actorTag,
        actorName,
        migrated.system.traits as LegacyActorTraitsInput,
      );
      diagnostics.push(...traitsRes.diagnostics);
      liftedRulesCount += traitsRes.rules.length;
      if (liftLegacyRules && traitsRes.rules.length > 0) {
        attachRulesToSystem(migrated.system as Record<string, unknown>, traitsRes.rules);
      }
      if (!preserveLegacyFields && liftLegacyRules) {
        stripLiftedActorTraitLegacyFields(migrated.system.traits as Record<string, unknown>);
      }
    }

    // Lift embedded items
    if (Array.isArray(migrated.items)) {
      migrated.items = migrated.items.map((rawItem) => {
        if (!isPlainRecord(rawItem)) return rawItem;
        const clonedItem = copyLegacyPf1FlagsToNext({ ...rawItem }).document;
        updateStatsSystemId(clonedItem);
        const adapted = this.adapter.adaptItem(clonedItem as LegacyItemDocumentInput);
        diagnostics.push(...adapted.diagnostics);
        liftedRulesCount += adapted.rules.length;
        if (liftLegacyRules && (adapted.rules.length > 0 || !preserveLegacyFields)) {
          const nextSys = isPlainRecord(clonedItem.system) ? { ...clonedItem.system } : {};
          if (adapted.rules.length > 0) {
            attachRulesToSystem(nextSys, adapted.rules);
          }
          if (!preserveLegacyFields) {
            stripLiftedItemLegacyFields(nextSys);
          }
          clonedItem.system = nextSys;
        }
        return clonedItem;
      });
    }

    const withBackup = attachBackupFlag(migrated as T, originalSnapshot, {
      sourceSystemId: LEGACY_SYSTEM_ID_VALUE,
      targetSystemId: NEXT_SYSTEM_ID_VALUE,
      sourceFormat: options?.sourceFormat ?? "pf1-actor",
      schemaVersion: IMPORTER_SCHEMA_VERSION,
      liftedRulesCount,
      rewrittenUuidCount: rewriteRes.rewrittenCount,
      brokenLinkCount: rewriteRes.brokenCount,
      originalBookVerified: false,
      original_book_verified: false,
    });

    return {
      document: withBackup,
      liftedRulesCount,
      rewrittenUuidCount: rewriteRes.rewrittenCount,
      brokenLinks: rewriteRes.brokenLinks,
      rewrites: rewriteRes.rewrites,
      preservedExternalRefs: rewriteRes.preservedExternalRefs,
      diagnostics,
      preview,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Dispatches a single `pf1` Actor or Item document to the appropriate importer.
   */
  public importDocument<T extends Record<string, unknown>>(
    doc: T,
    options?: Pf1ImportOptions,
  ): ImportedDocumentResult<T> {
    if (isActorDocument(doc)) {
      return this.importActor(doc, options);
    }
    return this.importItem(doc, options);
  }

  /**
   * Imports a full exported `pf1` World JSON bundle (`actors`, `items`, `packs`),
   * switching `world.system` to `"pf1-next"` and preserving full rollback backups
   * at both world and document level.
   */
  public importWorld(
    world: Pf1WorldBundleInput,
    options?: Pf1ImportOptions,
  ): ImportedWorldResult {
    const existingWorldBackup = extractExistingLegacyBackup(world);
    const originalWorld = existingWorldBackup ?? deepClone(world);
    const workingWorld = existingWorldBackup ? stripBackupEnvelopeForMigration(world) : deepClone(world);
    const preview = this.previewImportMigration(workingWorld, options);

    const migratedWorld = copyLegacyPf1FlagsToNext(deepClone(workingWorld) as Record<string, unknown>).document;
    migratedWorld.system = NEXT_SYSTEM_ID_VALUE;

    let liftedRulesCount = 0;
    let rewrittenUuidCount = 0;
    const brokenLinks: BrokenLegacyLink[] = [];
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    const importedActors: Record<string, unknown>[] = [];
    for (const actor of workingWorld.actors ?? []) {
      const res = this.importActor(actor, {
        ...options,
        sourceFormat: "pf1-actor",
      });
      importedActors.push(res.document);
      liftedRulesCount += res.liftedRulesCount;
      rewrittenUuidCount += res.rewrittenUuidCount;
      brokenLinks.push(...res.brokenLinks);
      diagnostics.push(...res.diagnostics);
    }
    if (workingWorld.actors !== undefined) {
      migratedWorld.actors = importedActors;
    }

    const importedItems: Record<string, unknown>[] = [];
    for (const item of workingWorld.items ?? []) {
      const res = this.importItem(item, {
        ...options,
        sourceFormat: "pf1-item",
      });
      importedItems.push(res.document);
      liftedRulesCount += res.liftedRulesCount;
      rewrittenUuidCount += res.rewrittenUuidCount;
      brokenLinks.push(...res.brokenLinks);
      diagnostics.push(...res.diagnostics);
    }
    if (workingWorld.items !== undefined) {
      migratedWorld.items = importedItems;
    }

    const importedPacks: Record<string, unknown>[] = [];
    for (const packDoc of workingWorld.packs ?? []) {
      const res = this.importDocument(packDoc, options);
      importedPacks.push(res.document);
      liftedRulesCount += res.liftedRulesCount;
      rewrittenUuidCount += res.rewrittenUuidCount;
      brokenLinks.push(...res.brokenLinks);
      diagnostics.push(...res.diagnostics);
    }
    if (workingWorld.packs !== undefined) {
      migratedWorld.packs = importedPacks;
    }

    const withBackup = attachBackupFlag(
      migratedWorld as Pf1WorldBundleInput,
      originalWorld,
      {
        sourceSystemId: LEGACY_SYSTEM_ID_VALUE,
        targetSystemId: NEXT_SYSTEM_ID_VALUE,
        sourceFormat: "pf1-world",
        schemaVersion: IMPORTER_SCHEMA_VERSION,
        liftedRulesCount,
        rewrittenUuidCount,
        brokenLinkCount: brokenLinks.length,
        originalBookVerified: false,
        original_book_verified: false,
      },
    );

    return {
      world: withBackup,
      actorCount: importedActors.length,
      itemCount: importedItems.length,
      packCount: importedPacks.length,
      liftedRulesCount,
      rewrittenUuidCount,
      brokenLinks,
      diagnostics,
      preview,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Imports parsed `pf1-content` YAML/JSON items cleanly into `pf1-next` format,
   * optionally remapping `pf-content` / `pf1-content` compendium UUIDs.
   */
  public importPf1ContentItems(
    items: readonly Record<string, unknown>[],
    options?: Pf1ImportOptions,
  ): {
    readonly items: readonly Record<string, unknown>[];
    readonly liftedRulesCount: number;
    readonly rewrittenUuidCount: number;
    readonly brokenLinks: readonly BrokenLegacyLink[];
    readonly diagnostics: readonly LegacyAdapterDiagnostic[];
    readonly preview: ImportMigrationPreview;
    readonly originalBookVerified: false;
    readonly original_book_verified: false;
  } {
    const contentOptions: Pf1ImportOptions = {
      ...options,
      sourceFormat: "pf1-content",
    };
    const preview = this.previewImportMigration(items, contentOptions);
    const imported: Record<string, unknown>[] = [];
    let liftedRulesCount = 0;
    let rewrittenUuidCount = 0;
    const brokenLinks: BrokenLegacyLink[] = [];
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    for (const item of items) {
      const res = this.importDocument(item, contentOptions);
      imported.push(res.document);
      liftedRulesCount += res.liftedRulesCount;
      rewrittenUuidCount += res.rewrittenUuidCount;
      brokenLinks.push(...res.brokenLinks);
      diagnostics.push(...res.diagnostics);
    }

    return {
      items: imported,
      liftedRulesCount,
      rewrittenUuidCount,
      brokenLinks,
      diagnostics,
      preview,
      originalBookVerified: false,
      original_book_verified: false,
    };
  }

  /**
   * Imports a `pf1-statblock-library` entry (either full Foundry Actor JSON or
   * lightweight statblock record) into a reversible `pf1-next` Actor document.
   * Preserves the exact original input inside `flags["pf1-next"].legacyBackup`.
   */
  public importStatblockLibraryEntry(
    entry: StatblockLibraryEntryInput,
    options?: Pf1ImportOptions,
  ): ImportedDocumentResult<Record<string, unknown>> {
    const existingBackup = extractExistingLegacyBackup(entry);
    const originalEntry = existingBackup ?? deepClone(entry);
    const workingEntry = existingBackup ? stripBackupEnvelopeForMigration(entry) : deepClone(entry);
    const normalizedActor = normalizeStatblockEntryToActor(workingEntry);
    const imported = this.importActor(normalizedActor, {
      ...options,
      sourceFormat: "pf1-statblock-library",
    });

    // Ensure legacyBackup holds the exact original statblock entry for bit-for-bit rollback
    const flags = isPlainRecord(imported.document.flags)
      ? { ...imported.document.flags }
      : {};
    const nextFlags = isPlainRecord(flags[LEGACY_BACKUP_NAMESPACE])
      ? { ...(flags[LEGACY_BACKUP_NAMESPACE] as Record<string, unknown>) }
      : {};
    nextFlags.legacyBackup = originalEntry;
    flags[LEGACY_BACKUP_NAMESPACE] = nextFlags;

    return {
      ...imported,
      document: {
        ...imported.document,
        flags,
      },
    };
  }

  /**
   * Implements the Wave 0A `Pf1WorldImporter.executeImport` contract.
   */
  public executeImport(
    plan: Pf1ImportPlan,
    documents: readonly Record<string, unknown>[],
  ): Pf1ImportExecutionResult {
    const preview = this.previewImportMigration(documents);
    if (plan.dryRun) {
      return {
        importedCount: 0,
        rewrittenUuidCount: preview.rewrittenUuidCount,
        warnings: preview.alerts.map((alert) => alert.message),
        original_book_verified: false,
        originalBookVerified: false,
        documents: [],
        preview,
        brokenLinks: preview.brokenLinks,
        diagnostics: preview.diagnostics,
        alerts: preview.alerts,
      };
    }

    const migratedDocs: Record<string, unknown>[] = [];
    let rewrittenUuidCount = 0;
    const brokenLinks: BrokenLegacyLink[] = [];
    const diagnostics: LegacyAdapterDiagnostic[] = [];

    for (const doc of documents) {
      if (isWorldBundle(doc)) {
        const worldRes = this.importWorld(doc);
        migratedDocs.push(worldRes.world);
        rewrittenUuidCount += worldRes.rewrittenUuidCount;
        brokenLinks.push(...worldRes.brokenLinks);
        diagnostics.push(...worldRes.diagnostics);
      } else {
        const docRes = this.importDocument(doc);
        migratedDocs.push(docRes.document);
        rewrittenUuidCount += docRes.rewrittenUuidCount;
        brokenLinks.push(...docRes.brokenLinks);
        diagnostics.push(...docRes.diagnostics);
      }
    }

    return {
      importedCount: migratedDocs.length,
      rewrittenUuidCount,
      warnings: preview.alerts.map((alert) => alert.message),
      original_book_verified: false,
      originalBookVerified: false,
      documents: migratedDocs,
      preview,
      brokenLinks,
      diagnostics,
      alerts: preview.alerts,
    };
  }
}

export const defaultPf1Importer = new Pf1Importer();

export function previewImportMigration(
  input:
    | Record<string, unknown>
    | Pf1WorldBundleInput
    | readonly Record<string, unknown>[],
  options?: Pf1ImportOptions,
): ImportMigrationPreview {
  return defaultPf1Importer.previewImportMigration(input, options);
}

export function importPf1Document<T extends Record<string, unknown>>(
  doc: T,
  options?: Pf1ImportOptions,
): ImportedDocumentResult<T> {
  return defaultPf1Importer.importDocument(doc, options);
}

export function importPf1Actor<T extends Record<string, unknown>>(
  actor: T,
  options?: Pf1ImportOptions,
): ImportedDocumentResult<T> {
  return defaultPf1Importer.importActor(actor, options);
}

export function importPf1Item<T extends Record<string, unknown>>(
  item: T,
  options?: Pf1ImportOptions,
): ImportedDocumentResult<T> {
  return defaultPf1Importer.importItem(item, options);
}

export function importPf1World(
  world: Pf1WorldBundleInput,
  options?: Pf1ImportOptions,
): ImportedWorldResult {
  return defaultPf1Importer.importWorld(world, options);
}

export function importPf1ContentItems(
  items: readonly Record<string, unknown>[],
  options?: Pf1ImportOptions,
) {
  return defaultPf1Importer.importPf1ContentItems(items, options);
}

export function importStatblockLibraryEntry(
  entry: StatblockLibraryEntryInput,
  options?: Pf1ImportOptions,
): ImportedDocumentResult<Record<string, unknown>> {
  return defaultPf1Importer.importStatblockLibraryEntry(entry, options);
}
