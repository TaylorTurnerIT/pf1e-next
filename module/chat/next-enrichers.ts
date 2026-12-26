/**
 * Pure-TypeScript PF2e-grade inline text enrichers and multi-token effect applicator
 * for PF1e-Next.
 *
 * Zero Foundry VTT or DOM globals — compiles cleanly under strict `tsconfig.next.json`
 * and executes headlessly in Vitest while emitting clean HTML for Foundry chat cards
 * and item descriptions.
 *
 * Supported enricher syntax (PF2e pipe style + PF1e semicolon compatibility):
 * - `@Check[type:will|dc:23]` / `@Check[will;dc=23;traits=mind-affecting]{Will Save}`
 * - `@Damage[10d6[fire]]` / `@Damage[(10d6[fire],2d6[acid])|traits:magic]{Fireball}`
 * - `@Effect[Compendium.pf1-next.buffs.Item.haste]` / `@Effect[uuid|level:10|duration:10r]{Haste}`
 * - `@Template[type:burst|distance:20]` / `@Template[cone;distance=30]`
 *
 * Fixes upstream multi-token `@Apply` bug (`module/chat/text-enrichers.mjs:1037`) via
 * `applyToAllTargets(actors, effectPayload)`, applying cloned effect payloads to every
 * selected/targeted actor without early loop exit.
 */

// ============================================================================
// Parsed Enricher AST Types
// ============================================================================

export type EnricherKind = "check" | "damage" | "effect" | "template";

export interface CheckEnricherData {
  readonly kind: "check";
  readonly raw: string;
  /** Canonical check type: "fort" | "ref" | "will" | "concentration" | "cl" | ability | skill. */
  readonly checkType: string;
  readonly dc: number | null;
  readonly dcFormula: string | null;
  readonly basic: boolean;
  readonly secret: boolean;
  readonly traits: readonly string[];
  readonly roller: string | null;
  readonly label: string;
  readonly customLabel: string | null;
  readonly options: Readonly<Record<string, string>>;
}

export interface DamageEnricherPart {
  readonly formula: string;
  readonly damageType: string;
  readonly tags: readonly string[];
}

export interface DamageEnricherData {
  readonly kind: "damage";
  readonly raw: string;
  readonly formula: string;
  readonly parts: readonly DamageEnricherPart[];
  readonly damageTypes: readonly string[];
  readonly traits: readonly string[];
  readonly nonlethal: boolean;
  readonly label: string;
  readonly customLabel: string | null;
  readonly options: Readonly<Record<string, string>>;
}

export interface EffectEnricherData {
  readonly kind: "effect";
  readonly raw: string;
  readonly uuid: string;
  readonly level: string | null;
  readonly duration: string | null;
  readonly vars: string | null;
  readonly targetScope: string | null;
  readonly label: string;
  readonly customLabel: string | null;
  readonly options: Readonly<Record<string, string>>;
}

export type TemplateShape =
  | "burst"
  | "cone"
  | "line"
  | "emanation"
  | "ray"
  | "circle"
  | "rect";

export interface TemplateEnricherData {
  readonly kind: "template";
  readonly raw: string;
  readonly templateType: TemplateShape;
  readonly distance: number;
  readonly width: number | null;
  readonly units: string;
  readonly traits: readonly string[];
  readonly label: string;
  readonly customLabel: string | null;
  readonly options: Readonly<Record<string, string>>;
}

export type ParsedEnricher =
  | CheckEnricherData
  | DamageEnricherData
  | EffectEnricherData
  | TemplateEnricherData;

export interface ParsedEnricherMatch {
  readonly index: number;
  readonly length: number;
  readonly enricher: ParsedEnricher;
}

export interface EnricherRenderOptions {
  /** When true, hides numeric DCs on `@Check` buttons (GM Privacy Mode for NPC cards). */
  readonly hideDc?: boolean;
}

// ============================================================================
// Normalization & Escaping Helpers
// ============================================================================

const CHECK_TYPE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  fort: "fort",
  fortitude: "fort",
  ref: "ref",
  reflex: "ref",
  will: "will",
  willpower: "will",
  conc: "concentration",
  concentration: "concentration",
  cl: "cl",
  "caster-level": "cl",
  casterlevel: "cl",
  sr: "cl",
  knowledge: "knowledge",
  kar: "knowledge.arcana",
  "knowledge.arcana": "knowledge.arcana",
  "knowledge-arcana": "knowledge.arcana",
  knowledge_arcana: "knowledge.arcana",
  kdu: "knowledge.dungeoneering",
  "knowledge.dungeoneering": "knowledge.dungeoneering",
  "knowledge-dungeoneering": "knowledge.dungeoneering",
  knowledge_dungeoneering: "knowledge.dungeoneering",
  ken: "knowledge.engineering",
  "knowledge.engineering": "knowledge.engineering",
  "knowledge-engineering": "knowledge.engineering",
  knowledge_engineering: "knowledge.engineering",
  kge: "knowledge.geography",
  "knowledge.geography": "knowledge.geography",
  "knowledge-geography": "knowledge.geography",
  knowledge_geography: "knowledge.geography",
  khi: "knowledge.history",
  "knowledge.history": "knowledge.history",
  "knowledge-history": "knowledge.history",
  knowledge_history: "knowledge.history",
  klo: "knowledge.local",
  "knowledge.local": "knowledge.local",
  "knowledge-local": "knowledge.local",
  knowledge_local: "knowledge.local",
  kna: "knowledge.nature",
  "knowledge.nature": "knowledge.nature",
  "knowledge-nature": "knowledge.nature",
  knowledge_nature: "knowledge.nature",
  kno: "knowledge.nobility",
  "knowledge.nobility": "knowledge.nobility",
  "knowledge-nobility": "knowledge.nobility",
  knowledge_nobility: "knowledge.nobility",
  kpl: "knowledge.planes",
  "knowledge.planes": "knowledge.planes",
  "knowledge-planes": "knowledge.planes",
  knowledge_planes: "knowledge.planes",
  kre: "knowledge.religion",
  "knowledge.religion": "knowledge.religion",
  "knowledge-religion": "knowledge.religion",
  knowledge_religion: "knowledge.religion",
  identify: "identify-creature",
  "identify-creature": "identify-creature",
  "identify-monster": "identify-creature",
});

const CHECK_DISPLAY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  fort: "Fortitude",
  ref: "Reflex",
  will: "Will",
  concentration: "Concentration",
  cl: "Caster Level",
  knowledge: "Knowledge",
  "knowledge.arcana": "Knowledge (Arcana)",
  "knowledge.dungeoneering": "Knowledge (Dungeoneering)",
  "knowledge.engineering": "Knowledge (Engineering)",
  "knowledge.geography": "Knowledge (Geography)",
  "knowledge.history": "Knowledge (History)",
  "knowledge.local": "Knowledge (Local)",
  "knowledge.nature": "Knowledge (Nature)",
  "knowledge.nobility": "Knowledge (Nobility)",
  "knowledge.planes": "Knowledge (Planes)",
  "knowledge.religion": "Knowledge (Religion)",
  "identify-creature": "Identify Creature",
});

const TEMPLATE_SHAPES = new Set<TemplateShape>([
  "burst",
  "cone",
  "line",
  "emanation",
  "ray",
  "circle",
  "rect",
]);

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function titleCase(raw: string): string {
  return raw
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase())
    .join(" ");
}

function parseBoolOption(val: string | undefined): boolean {
  if (!val) return false;
  const norm = val.trim().toLowerCase();
  return norm === "true" || norm === "1" || norm === "yes";
}

function parseCsvList(val: string | undefined): string[] {
  if (!val) return [];
  return val
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Splits a token body by top-level `|` or `;` while respecting nested `[...]` and `(...)`.
 */
function splitTopLevelOptions(body: string): string[] {
  const segments: string[] = [];
  let current = "";
  let bracketDepth = 0;
  let parenDepth = 0;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch === "[") {
      bracketDepth += 1;
      current += ch;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (ch === "(") {
      parenDepth += 1;
      current += ch;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if ((ch === "|" || ch === ";") && bracketDepth === 0 && parenDepth === 0) {
      segments.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }

  if (current.trim().length > 0) {
    segments.push(current.trim());
  }

  return segments;
}

/**
 * Parses `key:value` or `key=value` option segments alongside positional tokens.
 */
function parseOptionPairs(segments: readonly string[]): {
  readonly positional: string[];
  readonly options: Record<string, string>;
} {
  const positional: string[] = [];
  const options: Record<string, string> = {};

  for (const seg of segments) {
    if (!seg) continue;
    const match = /^([a-zA-Z][\w-]*)[:=](.+)$/.exec(seg);
    if (match) {
      const key = match[1]!.toLowerCase();
      const val = match[2]!.trim();
      options[key] = val;
    } else {
      positional.push(seg);
    }
  }

  return { positional, options };
}

function parseEnvelope(
  token: string,
  expectedTag: "Check" | "Damage" | "Effect" | "Template",
): { readonly body: string; readonly customLabel: string | null } | null {
  const re = new RegExp(
    `^@${expectedTag}\\[(?<body>(?:[^[\\]]|\\[[^[\\]]*\\])*)\\](?:\\{(?<label>[^}]*)\\})?$`,
  );
  const match = re.exec(token.trim());
  if (!match?.groups) return null;
  const body = match.groups.body?.trim() ?? "";
  if (!body) return null;
  const rawLabel = match.groups.label?.trim();
  return {
    body,
    customLabel: rawLabel && rawLabel.length > 0 ? rawLabel : null,
  };
}

// ============================================================================
// Enricher Parsers
// ============================================================================

/**
 * Parses `@Check[type:will|dc:23]` (and semicolon form `@Check[will;dc=23]`).
 */
export function parseCheckEnricher(token: string): CheckEnricherData | null {
  const env = parseEnvelope(token, "Check");
  if (!env) return null;

  const segments = splitTopLevelOptions(env.body);
  const { positional, options } = parseOptionPairs(segments);
  const rawType = (options.type ?? positional[0] ?? "").trim().toLowerCase();
  if (!rawType) return null;

  const checkType = CHECK_TYPE_ALIASES[rawType] ?? rawType;
  const rawDc = options.dc?.trim() ?? null;
  let dc: number | null = null;
  let dcFormula: string | null = null;

  if (rawDc !== null && rawDc.length > 0) {
    if (/^-?\d+$/.test(rawDc)) {
      dc = Number.parseInt(rawDc, 10);
    } else {
      dcFormula = rawDc;
    }
  }

  const basic = parseBoolOption(options.basic) || positional.some((p) => p.toLowerCase() === "basic");
  const secret =
    parseBoolOption(options.secret)
    || parseBoolOption(options.blind)
    || positional.some((p) => p.toLowerCase() === "secret" || p.toLowerCase() === "blind");
  const traits = parseCsvList(options.traits);
  const roller = options.roller ?? null;

  const typeLabel = CHECK_DISPLAY_LABELS[checkType] ?? titleCase(checkType);
  const defaultLabel =
    dc !== null
      ? `${basic ? "Basic " : ""}${typeLabel} DC ${dc}`
      : dcFormula !== null
        ? `${basic ? "Basic " : ""}${typeLabel} DC ${dcFormula}`
        : `${basic ? "Basic " : ""}${typeLabel}`;

  return {
    kind: "check",
    raw: token.trim(),
    checkType,
    dc,
    dcFormula,
    basic,
    secret,
    traits,
    roller,
    label: env.customLabel ?? defaultLabel,
    customLabel: env.customLabel,
    options,
  };
}

function splitDamageExpressions(expr: string): string[] {
  let clean = expr.trim();
  if (clean.startsWith("(") && clean.endsWith(")")) {
    clean = clean.slice(1, -1).trim();
  }

  const parts: string[] = [];
  let current = "";
  let bracketDepth = 0;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (ch === "[") {
      bracketDepth += 1;
      current += ch;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (
      bracketDepth === 0 &&
      (ch === "," || (ch === "+" && current.trim().endsWith("]")))
    ) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }

  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseSingleDamagePart(chunk: string): DamageEnricherPart | null {
  const trimmed = chunk.trim();
  if (!trimmed) return null;

  // Match formula followed by optional `[fire]` or `[slashing,magic]` tag block
  const typedMatch = /^(?<formula>.+?)\[(?<tags>[^[\]]+)\]$/.exec(trimmed);
  if (typedMatch?.groups) {
    const formula = typedMatch.groups.formula!.trim();
    const tags = parseCsvList(typedMatch.groups.tags).map((t) => t.toLowerCase());
    if (!formula) return null;
    return {
      formula,
      damageType: tags[0] ?? "untyped",
      tags: tags.length > 0 ? tags : ["untyped"],
    };
  }

  return {
    formula: trimmed,
    damageType: "untyped",
    tags: ["untyped"],
  };
}

/**
 * Parses `@Damage[10d6[fire]]` (including multi-part formulas and options).
 */
export function parseDamageEnricher(token: string): DamageEnricherData | null {
  const env = parseEnvelope(token, "Damage");
  if (!env) return null;

  const segments = splitTopLevelOptions(env.body);
  if (segments.length === 0) return null;

  const formulaSegment = segments[0]!;
  const { options } = parseOptionPairs(segments.slice(1));
  const rawChunks = splitDamageExpressions(formulaSegment);
  const parts: DamageEnricherPart[] = [];

  for (const chunk of rawChunks) {
    const parsed = parseSingleDamagePart(chunk);
    if (parsed) parts.push(parsed);
  }
  if (parts.length === 0) return null;

  const damageTypes = [...new Set(parts.map((p) => p.damageType))];
  const traits = parseCsvList(options.traits);
  const nonlethal = parseBoolOption(options.nonlethal) || parseBoolOption(options.nl);

  const defaultLabel = parts
    .map((p) => (p.damageType === "untyped" ? p.formula : `${p.formula} ${p.damageType}`))
    .join(" + ");

  return {
    kind: "damage",
    raw: token.trim(),
    formula: formulaSegment,
    parts,
    damageTypes,
    traits,
    nonlethal,
    label: env.customLabel ?? defaultLabel,
    customLabel: env.customLabel,
    options,
  };
}

function humanizeEffectUuid(uuid: string): string {
  const tail = uuid.split(".").pop() ?? uuid;
  return titleCase(tail);
}

/**
 * Parses `@Effect[Compendium.pf1-next.buffs.Item.haste]` (and optional `level`/`duration`).
 */
export function parseEffectEnricher(token: string): EffectEnricherData | null {
  const env = parseEnvelope(token, "Effect");
  if (!env) return null;

  const segments = splitTopLevelOptions(env.body);
  if (segments.length === 0) return null;

  const first = segments[0]!;
  const rest = segments.slice(1);
  const { options } = parseOptionPairs(rest);

  // Allow either positional UUID (`@Effect[Compendium.pf1-next.buffs.Item.haste]`)
  // or keyed `uuid:...`.
  let uuid = first;
  if (/^uuid[:=]/i.test(first)) {
    uuid = first.replace(/^uuid[:=]/i, "").trim();
  }
  if (!uuid) return null;

  const level = options.level ?? null;
  const duration = options.duration ?? null;
  const vars = options.vars ?? null;
  const targetScope = options.target ?? options.scope ?? null;

  return {
    kind: "effect",
    raw: token.trim(),
    uuid,
    level,
    duration,
    vars,
    targetScope,
    label: env.customLabel ?? humanizeEffectUuid(uuid),
    customLabel: env.customLabel,
    options,
  };
}

/**
 * Parses `@Template[type:burst|distance:20]` (and semicolon form `@Template[cone;distance=30]`).
 */
export function parseTemplateEnricher(token: string): TemplateEnricherData | null {
  const env = parseEnvelope(token, "Template");
  if (!env) return null;

  const segments = splitTopLevelOptions(env.body);
  const { positional, options } = parseOptionPairs(segments);

  const rawShape = (options.type ?? positional[0] ?? "").trim().toLowerCase() as TemplateShape;
  if (!TEMPLATE_SHAPES.has(rawShape)) return null;

  const rawDist = options.distance ?? options.radius ?? options.size ?? positional[1];
  if (!rawDist) return null;
  const distNum = Number.parseFloat(rawDist);
  if (!Number.isFinite(distNum) || distNum <= 0) return null;

  const rawWidth = options.width;
  const widthNum = rawWidth ? Number.parseFloat(rawWidth) : null;
  const width = widthNum !== null && Number.isFinite(widthNum) && widthNum > 0 ? widthNum : null;

  const units = options.units?.trim() || "ft";
  const traits = parseCsvList(options.traits);
  const defaultLabel = `${distNum}-${units} ${rawShape}`;

  return {
    kind: "template",
    raw: token.trim(),
    templateType: rawShape,
    distance: distNum,
    width,
    units,
    traits,
    label: env.customLabel ?? defaultLabel,
    customLabel: env.customLabel,
    options,
  };
}

/**
 * Parses any supported PF1e-Next inline enricher (`@Check`, `@Damage`, `@Effect`, `@Template`).
 */
export function parseEnricher(token: string): ParsedEnricher | null {
  const trimmed = token.trim();
  if (trimmed.startsWith("@Check[")) return parseCheckEnricher(trimmed);
  if (trimmed.startsWith("@Damage[")) return parseDamageEnricher(trimmed);
  if (trimmed.startsWith("@Effect[")) return parseEffectEnricher(trimmed);
  if (trimmed.startsWith("@Template[")) return parseTemplateEnricher(trimmed);
  return null;
}

const ENRICHER_GLOBAL_PATTERN =
  /@(?:Check|Damage|Effect|Template)\[(?:[^[\]]|\[[^[\]]*\])*\](?:\{[^}]*\})?/g;

/**
 * Extracts every valid `@Check`, `@Damage`, `@Effect`, and `@Template` enricher from prose.
 */
export function extractEnrichers(text: string): ParsedEnricherMatch[] {
  const matches: ParsedEnricherMatch[] = [];
  const regex = new RegExp(ENRICHER_GLOBAL_PATTERN.source, "g");
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const parsed = parseEnricher(match[0]);
    if (parsed) {
      matches.push({
        index: match.index,
        length: match[0].length,
        enricher: parsed,
      });
    }
  }

  return matches;
}

// ============================================================================
// Inline HTML Renderer
// ============================================================================

/**
 * Renders a parsed enricher as a clean, compact PF2e-style interactive HTML element.
 */
export function renderEnricherHtml(
  parsed: ParsedEnricher,
  options: EnricherRenderOptions = {},
): string {
  switch (parsed.kind) {
    case "check": {
      const attrs: string[] = [
        'class="pf1-next-enricher pf1-next-check"',
        'data-action="pf1-next-check"',
        `data-check-type="${escapeHtml(parsed.checkType)}"`,
      ];
      if (parsed.dc !== null && !options.hideDc) {
        attrs.push(`data-dc="${parsed.dc}"`);
      } else if (parsed.dcFormula !== null && !options.hideDc) {
        attrs.push(`data-dc-formula="${escapeHtml(parsed.dcFormula)}"`);
      }
      if (parsed.basic) {
        attrs.push('data-basic="true"');
      }
      if (parsed.secret) {
        attrs.push('data-secret="true"');
      }
      if (parsed.traits.length > 0) {
        attrs.push(`data-traits="${escapeHtml(parsed.traits.join(","))}"`);
      }

      const displayLabel =
        options.hideDc && !parsed.customLabel
          ? `${parsed.basic ? "Basic " : ""}${CHECK_DISPLAY_LABELS[parsed.checkType] ?? titleCase(parsed.checkType)}`
          : parsed.label;

      return `<a ${attrs.join(" ")}><i class="fa-solid fa-dice-d20" aria-hidden="true"></i>${escapeHtml(displayLabel)}</a>`;
    }

    case "damage": {
      const attrs: string[] = [
        'class="pf1-next-enricher pf1-next-damage"',
        'data-action="pf1-next-damage"',
        `data-formula="${escapeHtml(parsed.formula)}"`,
        `data-damage-types="${escapeHtml(parsed.damageTypes.join(","))}"`,
      ];
      if (parsed.traits.length > 0) {
        attrs.push(`data-traits="${escapeHtml(parsed.traits.join(","))}"`);
      }
      if (parsed.nonlethal) {
        attrs.push('data-nonlethal="true"');
      }

      return `<a ${attrs.join(" ")}><i class="fa-solid fa-burst" aria-hidden="true"></i>${escapeHtml(parsed.label)}</a>`;
    }

    case "effect": {
      const attrs: string[] = [
        'class="pf1-next-enricher pf1-next-effect"',
        'data-action="pf1-next-effect"',
        `data-uuid="${escapeHtml(parsed.uuid)}"`,
      ];
      if (parsed.level !== null) {
        attrs.push(`data-level="${escapeHtml(parsed.level)}"`);
      }
      if (parsed.duration !== null) {
        attrs.push(`data-duration="${escapeHtml(parsed.duration)}"`);
      }

      return `<a ${attrs.join(" ")}><i class="fa-solid fa-sparkles" aria-hidden="true"></i>${escapeHtml(parsed.label)}</a>`;
    }

    case "template": {
      const attrs: string[] = [
        'class="pf1-next-enricher pf1-next-template"',
        'data-action="pf1-next-template"',
        `data-template-type="${escapeHtml(parsed.templateType)}"`,
        `data-distance="${parsed.distance}"`,
        `data-units="${escapeHtml(parsed.units)}"`,
      ];
      if (parsed.width !== null) {
        attrs.push(`data-width="${parsed.width}"`);
      }
      if (parsed.traits.length > 0) {
        attrs.push(`data-traits="${escapeHtml(parsed.traits.join(","))}"`);
      }

      return `<a ${attrs.join(" ")}><i class="fa-solid fa-ruler-combined" aria-hidden="true"></i>${escapeHtml(parsed.label)}</a>`;
    }
  }
}

/**
 * Replaces all valid `@Check`, `@Damage`, `@Effect`, and `@Template` tokens in text
 * with rendered inline enricher HTML while preserving surrounding text.
 */
export function enrichText(text: string, options: EnricherRenderOptions = {}): string {
  const regex = new RegExp(ENRICHER_GLOBAL_PATTERN.source, "g");
  return text.replace(regex, (rawToken) => {
    const parsed = parseEnricher(rawToken);
    if (!parsed) return rawToken;
    return renderEnricherHtml(parsed, options);
  });
}

// ============================================================================
// Multi-Token Effect Application (Fixes Upstream Single-Actor Loop Bug)
// ============================================================================

export interface EnricherActorItem {
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly _stats?: {
    readonly compendiumSource?: string;
    readonly duplicateSource?: string;
  };
  update?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown> | unknown;
}

export interface EnricherTargetActor {
  readonly id: string;
  readonly name: string;
  readonly uuid?: string;
  readonly items?: readonly EnricherActorItem[];
  readonly itemTypes?: Readonly<Record<string, readonly EnricherActorItem[]>>;
  createEmbeddedDocuments?: (
    embeddedName: string,
    data: Record<string, unknown>[],
  ) => Promise<unknown> | unknown;
  applyEffect?: (payload: Record<string, unknown>) => Promise<unknown> | unknown;
  setCondition?: (
    conditionId: string,
    enabled: boolean | Record<string, unknown>,
    context?: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
}

export interface EnricherEffectPayload {
  readonly uuid: string;
  readonly name?: string;
  readonly type?: string;
  readonly active?: boolean;
  readonly level?: number | ((actor: EnricherTargetActor) => number | Promise<number>);
  readonly durationSeconds?: number;
  readonly refreshDuration?: boolean;
  readonly system?: Readonly<Record<string, unknown>>;
  readonly flags?: Readonly<Record<string, unknown>>;
  readonly conditions?: readonly string[];
}

export interface TargetApplyOutcome {
  readonly actorId: string;
  readonly actorName: string;
  readonly status: "created" | "updated" | "failed";
  readonly appliedLevel?: number;
  readonly appliedConditions: readonly string[];
  readonly error?: string;
}

export interface MultiTargetApplyResult {
  readonly uuid: string;
  readonly totalTargets: number;
  readonly appliedCount: number;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly failedCount: number;
  readonly results: readonly TargetApplyOutcome[];
}

export interface ApplyToAllTargetsOptions {
  /** Optional custom creator callback (useful for integrating with Foundry `Item.implementation.create`). */
  readonly createItem?: (
    actor: EnricherTargetActor,
    itemData: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
}

function cloneRecord(obj: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return structuredClone(obj) as Record<string, unknown>;
}

function findExistingEffectItem(
  actor: EnricherTargetActor,
  uuid: string,
  itemType: string,
): EnricherActorItem | undefined {
  const typedList = actor.itemTypes?.[itemType];
  const pool = typedList ?? actor.items ?? [];
  return pool.find(
    (item) => item._stats?.compendiumSource === uuid || item._stats?.duplicateSource === uuid,
  );
}

/**
 * Applies an effect payload to EVERY actor in `actors` (fixing the upstream
 * `module/chat/text-enrichers.mjs:1037` bug where `return Promise.all(promises)`
 * ran inside the loop and aborted after the first token).
 *
 * Each actor receives an isolated cloned payload so per-actor level rolls or
 * hook mutations never leak across targets.
 */
export async function applyToAllTargets(
  actors: readonly EnricherTargetActor[],
  effectPayload: EnricherEffectPayload,
  options: ApplyToAllTargetsOptions = {},
): Promise<MultiTargetApplyResult> {
  const itemType = effectPayload.type ?? "buff";
  const active = effectPayload.active ?? true;
  const baseName = effectPayload.name ?? humanizeEffectUuid(effectPayload.uuid);
  const baseSystem = effectPayload.system ? cloneRecord(effectPayload.system) : {};

  const settled = await Promise.allSettled(
    actors.map(async (actor): Promise<TargetApplyOutcome> => {
      const resolvedLevel =
        typeof effectPayload.level === "function"
          ? await effectPayload.level(actor)
          : effectPayload.level;

      const existing = findExistingEffectItem(actor, effectPayload.uuid, itemType);
      let status: "created" | "updated";

      const mergedDuration: Record<string, unknown> | undefined =
        baseSystem.duration && typeof baseSystem.duration === "object"
          ? {
              ...cloneRecord(baseSystem.duration as Record<string, unknown>),
              ...(effectPayload.durationSeconds !== undefined ? { seconds: effectPayload.durationSeconds } : {}),
            }
          : (effectPayload.durationSeconds !== undefined ? { seconds: effectPayload.durationSeconds } : undefined);

      if (existing && typeof existing.update === "function") {
        const updateSystem: Record<string, unknown> = {
          active,
          ...(resolvedLevel !== undefined ? { level: resolvedLevel } : {}),
          ...(Array.isArray(baseSystem.conditions) ? { conditions: [...(baseSystem.conditions as unknown[])] } : {}),
          ...(mergedDuration ? { duration: mergedDuration } : {}),
        };
        const updateData: Record<string, unknown> = {
          system: updateSystem,
          ...(effectPayload.flags ? { flags: cloneRecord(effectPayload.flags) } : {}),
        };
        if (effectPayload.refreshDuration) {
          await existing.update(updateData, { pf1NextRefreshDuration: true });
        } else {
          await existing.update(updateData);
        }
        status = "updated";
      } else {
        const itemData: Record<string, unknown> = {
          name: baseName,
          type: itemType,
          system: {
            ...cloneRecord(baseSystem),
            active,
            ...(resolvedLevel !== undefined ? { level: resolvedLevel } : {}),
            ...(mergedDuration ? { duration: mergedDuration } : {}),
          },
          ...(effectPayload.flags ? { flags: cloneRecord(effectPayload.flags) } : {}),
          _stats: {
            compendiumSource: effectPayload.uuid,
            duplicateSource: effectPayload.uuid,
          },
        };

        if (options.createItem) {
          await options.createItem(actor, itemData);
        } else if (typeof actor.applyEffect === "function") {
          await actor.applyEffect(itemData);
        } else if (typeof actor.createEmbeddedDocuments === "function") {
          await actor.createEmbeddedDocuments("Item", [itemData]);
        } else {
          throw new Error(
            `Target actor "${actor.name}" (${actor.id}) has no effect creation handler.`,
          );
        }
        status = "created";
      }

      const appliedConditions: string[] = [];
      if (effectPayload.conditions && effectPayload.conditions.length > 0 && actor.setCondition) {
        const condConfig =
          effectPayload.durationSeconds !== undefined
            ? {
                duration: {
                  value: effectPayload.durationSeconds,
                  units: "seconds",
                  seconds: effectPayload.durationSeconds,
                  expiry: null,
                },
              }
            : true;
        for (const conditionId of effectPayload.conditions) {
          await actor.setCondition(conditionId, condConfig, { pf1: { escalate: true } });
          appliedConditions.push(conditionId);
        }
      }

      return {
        actorId: actor.id,
        actorName: actor.name,
        status,
        ...(resolvedLevel !== undefined ? { appliedLevel: resolvedLevel } : {}),
        appliedConditions,
      };
    }),
  );

  const results: TargetApplyOutcome[] = settled.map((entry, idx) => {
    if (entry.status === "fulfilled") {
      return entry.value;
    }
    const actor = actors[idx]!;
    return {
      actorId: actor.id,
      actorName: actor.name,
      status: "failed",
      appliedConditions: [],
      error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason),
    };
  });

  const createdCount = results.filter((r) => r.status === "created").length;
  const updatedCount = results.filter((r) => r.status === "updated").length;
  const failedCount = results.filter((r) => r.status === "failed").length;

  return {
    uuid: effectPayload.uuid,
    totalTargets: actors.length,
    appliedCount: createdCount + updatedCount,
    createdCount,
    updatedCount,
    failedCount,
    results,
  };
}
