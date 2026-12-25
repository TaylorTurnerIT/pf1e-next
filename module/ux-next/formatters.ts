/**
 * PF1e-Next Shared Display Formatters & Unified Benchmark Role Registry.
 *
 * Pure TypeScript — zero Foundry VTT globals, zero DOM dependencies.
 * Provides consistent player-facing label formatting, Foundry document ID
 * scrubbing, local clock formatting, monogram fallback logic, canonical
 * role normalization uniting Character Builder (7 roles) and Build Inspector
 * (5 primary roles), and raw developer-leak detection for UI quality tests.
 */

import type { BenchpressingRole } from "../engine/benchpressing-advisor";
import type { InspectorRoleId } from "./apps/build-inspector";

/**
 * Shared Handlebars partial path for the semantic Bench-Pressing matrix table.
 * Preloaded in `module/utils/handlebars/templates.mjs`.
 */
export const BENCHPRESSING_MATRIX_TEMPLATE =
  "systems/pf1-next/templates/ux-next/parts/benchpressing-matrix.hbs" as const;

/* -------------------------------------------------------------------------- */
/*  Slug & Spell School Formatting                                            */
/* -------------------------------------------------------------------------- */

const LOWERCASE_TITLE_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "vs",
]);

const CANONICAL_ACRONYMS: Readonly<Record<string, string>> = Object.freeze({
  ac: "AC",
  aoo: "AoO",
  bab: "BAB",
  cha: "CHA",
  cl: "CL",
  cmb: "CMB",
  cmd: "CMD",
  con: "CON",
  cr: "CR",
  dc: "DC",
  dex: "DEX",
  dr: "DR",
  edv: "EDV",
  eitr: "EitR",
  faq: "FAQ",
  gm: "GM",
  hd: "HD",
  hp: "HP",
  int: "INT",
  npc: "NPC",
  pc: "PC",
  pf1e: "PF1e",
  raw: "RAW",
  sr: "SR",
  str: "STR",
  wbl: "WBL",
  wis: "WIS",
  xp: "XP",
  "1pp": "1PP",
});

const EXACT_SLUG_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "low-light-vision": "Low-Light Vision",
  "flat-footed": "Flat-Footed",
  "two-weapon-fighting": "Two-Weapon Fighting",
  "point-blank-shot": "Point-Blank Shot",
  "one-handed": "One-Handed",
  "two-handed": "Two-Handed",
  "off-hand": "Off-Hand",
  "half-elf": "Half-Elf",
  "half-orc": "Half-Orc",
  "anti-magic": "Anti-Magic",
  "non-lethal": "Non-Lethal",
  "multi-class": "Multi-Class",
});

const SPELL_SCHOOL_LABELS: Readonly<Record<string, string>> = Object.freeze({
  abj: "Abjuration",
  con: "Conjuration",
  div: "Divination",
  enc: "Enchantment",
  evo: "Evocation",
  ill: "Illusion",
  nec: "Necromancy",
  trs: "Transmutation",
  uni: "Universal",
});

function formatTitleWord(word: string, isFirst: boolean): string {
  const lower = word.toLowerCase();
  const acronym = CANONICAL_ACRONYMS[lower];
  if (acronym) return acronym;
  if (!isFirst && LOWERCASE_TITLE_WORDS.has(lower)) return lower;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Converts snake_case, kebab-case, camelCase, or colon-prefixed slugs into
 * clean English title case while preserving standard PF1e acronyms and
 * canonical hyphenated terms (e.g., `low-light-vision` -> `"Low-Light Vision"`).
 */
export function humanizeSlug(slug: string | null | undefined): string {
  if (typeof slug !== "string") return "";
  const trimmed = slug.trim();
  if (!trimmed) return "";

  const withoutPrefix = trimmed.includes(":")
    ? trimmed.slice(trimmed.lastIndexOf(":") + 1).trim()
    : trimmed;
  if (!withoutPrefix) return "";

  const expanded = withoutPrefix
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");

  const canonicalKebab = expanded
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");

  if (!canonicalKebab) return "";
  const exact = EXACT_SLUG_LABELS[canonicalKebab];
  if (exact) return exact;

  const words = canonicalKebab.split("-").filter((part) => part.length > 0);
  if (words.length === 0) return "";

  return words.map((word, idx) => formatTitleWord(word, idx === 0)).join(" ");
}

/**
 * Expands PF1e 3-letter spell school abbreviations (e.g., `"evo"` -> `"Evocation"`).
 * Falls back to `humanizeSlug` for full or custom school names.
 */
export function formatSchoolName(code: string | null | undefined): string {
  if (typeof code !== "string") return "";
  const trimmed = code.trim();
  if (!trimmed) return "";
  const mapped = SPELL_SCHOOL_LABELS[trimmed.toLowerCase()];
  if (mapped) return mapped;
  return humanizeSlug(trimmed);
}

/* -------------------------------------------------------------------------- */
/*  Foundry Document ID Stripping                                             */
/* -------------------------------------------------------------------------- */

const PAREN_ID_CANDIDATE_RE = /\s*(?:\(([A-Za-z0-9]{16})\)|\[([A-Za-z0-9]{16})\])/g;
const STANDALONE_ID_CANDIDATE_RE = /(?<![A-Za-z0-9])([A-Za-z0-9]{16})(?![A-Za-z0-9])/g;
const COMPOUND_WORD_RE = /^(?:[A-Z]?[a-z]{2,}){1,3}$/;

function hasDigitAndLetter(token: string): boolean {
  return /[0-9]/.test(token) && /[A-Za-z]/.test(token);
}

function isMixedCaseIdLike(token: string): boolean {
  if (COMPOUND_WORD_RE.test(token)) return false;

  let upperCount = 0;
  let lowerCount = 0;
  let transitions = 0;
  let prevIsUpper: boolean | null = null;

  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    const isUpper = code >= 65 && code <= 90;
    const isLower = code >= 97 && code <= 122;
    if (isUpper) upperCount += 1;
    else if (isLower) lowerCount += 1;
    else return false;

    if (prevIsUpper !== null && prevIsUpper !== isUpper) {
      transitions += 1;
    }
    prevIsUpper = isUpper;
  }

  return upperCount >= 3 && lowerCount >= 3 && transitions >= 4;
}

function isFoundryDocIdCandidate(token: string, insideDelimiters: boolean): boolean {
  if (token.length !== 16) return false;
  if (hasDigitAndLetter(token)) return true;
  // Inside explicit `(id)` or `[id]` delimiters, mixed-case 16-char base62 IDs
  // with internal capitals are Foundry IDs, while `(Characterization)` and
  // `(characterization)` remain untouched ordinary words.
  if (insideDelimiters && isMixedCaseIdLike(token)) return true;
  return false;
}

/**
 * Removes raw 16-character alphanumeric Foundry document IDs (parenthesized,
 * bracketed, or standalone mixed-case/digit tokens) without mangling ordinary
 * 16-letter English words such as `characterization` or `misunderstanding`.
 */
export function stripFoundryDocIds(text: string | null | undefined): string {
  if (typeof text !== "string") return "";
  if (!text.trim()) return "";

  let cleaned = text.replaceAll(
    PAREN_ID_CANDIDATE_RE,
    (full, parenId: string | undefined, bracketId: string | undefined) => {
      const candidate = parenId ?? bracketId ?? "";
      return isFoundryDocIdCandidate(candidate, true) ? "" : full;
    },
  );

  cleaned = cleaned.replaceAll(STANDALONE_ID_CANDIDATE_RE, (full, candidate: string) =>
    isFoundryDocIdCandidate(candidate, false) ? "" : full);

  return cleaned
    .replaceAll(/\s{2,}/g, " ")
    .replaceAll(/\s+([,.;:!?])/g, "$1")
    .trim();
}

/**
 * Formats roll-table or chain labels by stripping raw Foundry document IDs
 * and normalizing whitespace around chain separators (`->`, `→`, `|`, `,`).
 */
export function formatTableChainNames(raw: string | null | undefined): string {
  const stripped = stripFoundryDocIds(raw);
  if (!stripped) return "";

  return stripped
    .replaceAll(/\s*(→|->)\s*/g, " $1 ")
    .replaceAll(/\s*\|\s*/g, " | ")
    .replaceAll(/\s*,\s*(?:,\s*)+/g, ", ")
    .replaceAll(/^(?:\s*(?:->|→|\||,)\s*)+/g, "")
    .replaceAll(/(?:\s*(?:->|→|\||,)\s*)+$/g, "")
    .replaceAll(/\s{2,}/g, " ")
    .trim();
}

/* -------------------------------------------------------------------------- */
/*  Local Time Formatting                                                     */
/* -------------------------------------------------------------------------- */

export interface FormatLocalTimeOptions {
  readonly hour12?: boolean;
  readonly locale?: string;
  readonly timeZone?: string;
}

const BARE_TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z)?$/i;

/**
 * Formats timestamps (ISO strings, epoch ms, `Date`, or bare `HH:MM:SS` UTC
 * strings) into a clean local clock string without seconds via
 * `Intl.DateTimeFormat`. Returns `""` on invalid or empty input.
 */
export function formatLocalTime(
  input: string | number | Date | null | undefined,
  options?: FormatLocalTimeOptions,
): string {
  if (input === null || input === undefined) return "";

  let date: Date;
  if (input instanceof Date) {
    date = input;
  }
  else if (typeof input === "number") {
    if (!Number.isFinite(input)) return "";
    date = new Date(input);
  }
  else if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return "";

    const bareMatch = BARE_TIME_RE.exec(trimmed);
    if (bareMatch) {
      const hour = Number.parseInt(bareMatch[1] ?? "", 10);
      const minute = Number.parseInt(bareMatch[2] ?? "", 10);
      const second = bareMatch[3] ? Number.parseInt(bareMatch[3], 10) : 0;
      if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
        return "";
      }
      const now = new Date();
      if (bareMatch[4]) {
        date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute, second));
      }
      else {
        date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, second);
      }
    }
    else {
      date = new Date(trimmed);
    }
  }
  else {
    return "";
  }

  if (Number.isNaN(date.getTime())) return "";

  try {
    const fmtOptions: Intl.DateTimeFormatOptions = {
      hour: "numeric",
      minute: "2-digit",
    };
    if (options?.hour12 !== undefined) fmtOptions.hour12 = options.hour12;
    if (options?.timeZone !== undefined) fmtOptions.timeZone = options.timeZone;
    return new Intl.DateTimeFormat(options?.locale, fmtOptions).format(date);
  }
  catch {
    return "";
  }
}

/* -------------------------------------------------------------------------- */
/*  Actor Monogram & Placeholder Portrait Detection                           */
/* -------------------------------------------------------------------------- */

export interface ActorMonogramResult {
  readonly monogram: string;
  readonly isPlaceholderImg: boolean;
}

const PLACEHOLDER_IMG_RE =
  /(?:^|\/)(?:mystery-man(?:-[a-z0-9]+)?|item-bag|default-actor|placeholder)\.svg(?:[?#].*)?$/i;

/**
 * Flags blank or default Foundry placeholder SVG portraits (`mystery-man.svg`,
 * `item-bag.svg`, etc.) and computes a crisp 1–2 character monogram.
 */
export function formatActorMonogram(
  name: string | null | undefined,
  img?: string | null,
): ActorMonogramResult {
  const trimmedImg = typeof img === "string" ? img.trim() : "";
  const isPlaceholderImg = trimmedImg.length === 0 || PLACEHOLDER_IMG_RE.test(trimmedImg);

  const safeName = typeof name === "string" ? name.trim() : "";
  if (!safeName) {
    return { monogram: "?", isPlaceholderImg };
  }

  const tokens = safeName
    .split(/\s+/)
    .map((part) => part.replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((part) => part.length > 0);

  if (tokens.length === 0) {
    return { monogram: "?", isPlaceholderImg };
  }

  if (tokens.length >= 2) {
    const first = [...tokens[0]!][0] ?? "";
    const second = [...tokens[1]!][0] ?? "";
    return { monogram: `${first}${second}`.toUpperCase(), isPlaceholderImg };
  }

  const chars = [...tokens[0]!];
  const monogram = chars.slice(0, 2).join("").toUpperCase();
  return { monogram: monogram || "?", isPlaceholderImg };
}

/* -------------------------------------------------------------------------- */
/*  Unified Benchmark Role Registry                                           */
/* -------------------------------------------------------------------------- */

export interface UnifiedBenchmarkRoleDefinition {
  readonly id: BenchpressingRole;
  readonly builderRole: BenchpressingRole;
  readonly inspectorRole: InspectorRoleId;
  readonly label: string;
  readonly shortLabel: string;
  readonly inspectorLabel: string;
  readonly aliases: readonly string[];
  readonly isPrimaryInspectorRole: boolean;
}

/**
 * Canonical role registry uniting Character Builder's 7 roles and Build
 * Inspector's 5 primary roles into a single source of truth.
 */
export const UNIFIED_BENCHMARK_ROLES: readonly UnifiedBenchmarkRoleDefinition[] = Object.freeze([
  Object.freeze({
    id: "frontliner",
    builderRole: "frontliner",
    inspectorRole: "melee-martial",
    label: "Frontliner",
    shortLabel: "Frontliner",
    inspectorLabel: "Melee Martial",
    aliases: Object.freeze(["frontliner", "melee_martial", "melee-martial", "melee"]),
    isPrimaryInspectorRole: true,
  }),
  Object.freeze({
    id: "tank",
    builderRole: "tank",
    inspectorRole: "melee-martial",
    label: "Tank",
    shortLabel: "Tank",
    inspectorLabel: "Melee Martial",
    aliases: Object.freeze(["tank", "defender"]),
    isPrimaryInspectorRole: false,
  }),
  Object.freeze({
    id: "ranged",
    builderRole: "ranged",
    inspectorRole: "ranged-martial",
    label: "Ranged",
    shortLabel: "Ranged",
    inspectorLabel: "Ranged Martial",
    aliases: Object.freeze(["ranged", "ranged_martial", "ranged-martial"]),
    isPrimaryInspectorRole: true,
  }),
  Object.freeze({
    id: "flanker",
    builderRole: "flanker",
    inspectorRole: "melee-martial",
    label: "Flanker",
    shortLabel: "Flanker",
    inspectorLabel: "Melee Martial",
    aliases: Object.freeze(["flanker", "skirmisher"]),
    isPrimaryInspectorRole: false,
  }),
  Object.freeze({
    id: "gish",
    builderRole: "gish",
    inspectorRole: "gish",
    label: "Gish",
    shortLabel: "Gish",
    inspectorLabel: "Gish",
    aliases: Object.freeze(["gish", "hybrid"]),
    isPrimaryInspectorRole: true,
  }),
  Object.freeze({
    id: "controller",
    builderRole: "controller",
    inspectorRole: "primary-caster",
    label: "Controller",
    shortLabel: "Controller",
    inspectorLabel: "Primary Caster",
    aliases: Object.freeze(["controller", "primary_caster", "primary-caster", "caster"]),
    isPrimaryInspectorRole: true,
  }),
  Object.freeze({
    id: "support",
    builderRole: "support",
    inspectorRole: "skill-support",
    label: "Support",
    shortLabel: "Support",
    inspectorLabel: "Skill / Support",
    aliases: Object.freeze(["support", "skill_support", "skill-support", "skill / support", "skill/support"]),
    isPrimaryInspectorRole: true,
  }),
]);

function canonicalRoleLookupKey(raw: string): string {
  return raw
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
    .trim()
    .toLowerCase()
    .replaceAll(/[\s\-/]+/g, "_")
    .replaceAll(/_+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
}

const ROLE_BY_ALIAS: ReadonlyMap<string, UnifiedBenchmarkRoleDefinition> = (() => {
  const map = new Map<string, UnifiedBenchmarkRoleDefinition>();
  for (const def of UNIFIED_BENCHMARK_ROLES) {
    map.set(canonicalRoleLookupKey(def.id), def);
    if (def.isPrimaryInspectorRole) {
      map.set(canonicalRoleLookupKey(def.inspectorRole), def);
    }
    for (const alias of def.aliases) {
      const key = canonicalRoleLookupKey(alias);
      if (!map.has(key)) map.set(key, def);
    }
  }
  return map;
})();

const ROLE_BY_ID: ReadonlyMap<BenchpressingRole, UnifiedBenchmarkRoleDefinition> = new Map(
  UNIFIED_BENCHMARK_ROLES.map((def) => [def.id, def]),
);

/**
 * Normalizes any Builder role, Inspector role, or alias (accepting spaces,
 * hyphens, underscores, slashes, and camelCase) to the canonical
 * `BenchpressingRole`. Fails closed with `null` on unknown input.
 */
export function normalizeBenchmarkRole(role: string | null | undefined): BenchpressingRole | null {
  if (typeof role !== "string") return null;
  const key = canonicalRoleLookupKey(role);
  if (!key) return null;
  return ROLE_BY_ALIAS.get(key)?.id ?? null;
}

/**
 * Maps any benchmark role alias to its 5-role Build Inspector ID, or `null` if unknown.
 */
export function toInspectorRole(role: string | null | undefined): InspectorRoleId | null {
  const normalized = normalizeBenchmarkRole(role);
  if (!normalized) return null;
  return ROLE_BY_ID.get(normalized)?.inspectorRole ?? null;
}

/**
 * Maps any benchmark role alias to its 7-role Character Builder ID, or `null` if unknown.
 */
export function toBuilderRole(role: string | null | undefined): BenchpressingRole | null {
  return normalizeBenchmarkRole(role);
}

/**
 * Returns the clean display label for any benchmark role (Builder or Inspector variant).
 * Falls back to `humanizeSlug` for unknown strings.
 */
export function getRoleDisplayLabel(
  role: string | null | undefined,
  variant: "builder" | "inspector" = "builder",
): string {
  const normalized = normalizeBenchmarkRole(role);
  if (!normalized) return humanizeSlug(role);
  const def = ROLE_BY_ID.get(normalized);
  if (!def) return humanizeSlug(role);
  return variant === "inspector" ? def.inspectorLabel : def.label;
}

/* -------------------------------------------------------------------------- */
/*  Raw Developer Leak Detector                                               */
/* -------------------------------------------------------------------------- */

const DEVELOPER_LEAK_PATTERNS: readonly RegExp[] = Object.freeze([
  /\boriginal_book_verified\b/gi,
  /\blegacyBackup\b/g,
  /\bCHARACTER FLAG\b/gi,
  /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g,
  /(?<![A-Za-z0-9])(?=[A-Za-z0-9]*[0-9])(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{16}(?![A-Za-z0-9])/g,
]);

/**
 * Detects leaked developer-facing tokens in rendered player-visible text:
 * `original_book_verified`, `legacyBackup`, `CHARACTER FLAG`, snake_case
 * identifiers (e.g., `bonus_feat`), and 16-character alphanumeric Foundry
 * document IDs containing both letters and digits.
 */
export function containsRawDeveloperLeak(visibleText: string | null | undefined): string[] {
  if (typeof visibleText !== "string" || !visibleText.trim()) return [];

  const found = new Set<string>();
  for (const pattern of DEVELOPER_LEAK_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of visibleText.matchAll(pattern)) {
      const token = match[0];
      if (token) found.add(token);
    }
  }
  return [...found];
}

/* -------------------------------------------------------------------------- */
/*  Deterministic Zero-Scroll Modal Pagination Helper                         */
/* -------------------------------------------------------------------------- */

export interface PaginationSlice<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly totalPages: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly showPager: boolean;
  readonly rangeLabel: string;
}

/**
 * Slices an array into a clamped 1-indexed page with consistent range metadata
 * for zero-scroll modal catalogs.
 */
export function paginateItems<T>(
  allItems: readonly T[],
  requestedPage: number = 1,
  requestedPageSize: number = 10,
  unitLabel: string = "items",
): PaginationSlice<T> {
  const pageSize = Math.max(1, Math.trunc(Number.isFinite(requestedPageSize) ? requestedPageSize : 10));
  const totalItems = allItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const rawPage = Number.isFinite(requestedPage) ? Math.trunc(requestedPage) : 1;
  const page = Math.max(1, Math.min(totalPages, rawPage));
  const start = (page - 1) * pageSize;
  const items = allItems.slice(start, start + pageSize);
  const startIndex = totalItems === 0 ? 0 : start + 1;
  const endIndex = totalItems === 0 ? 0 : start + items.length;
  const rangeLabel = totalItems === 0
    ? `0 ${unitLabel}`
    : totalPages > 1
      ? `Page ${page} / ${totalPages} · ${startIndex}–${endIndex} of ${totalItems} ${unitLabel}`
      : `${totalItems} ${unitLabel}`;

  return {
    items,
    page,
    totalPages,
    pageSize,
    totalItems,
    startIndex,
    endIndex,
    hasPrev: page > 1,
    hasNext: page < totalPages,
    showPager: totalPages > 1,
    rangeLabel,
  };
}
