/**
 * Deterministic `pf1` -> `pf1-next` Compendium UUID, enricher, and asset path rewriter.
 *
 * Rewrites `Compendium.pf1.<pack>.<doc>` -> `Compendium.pf1-next.<pack>.<doc>`,
 * `systems/pf1/` -> `systems/pf1-next/`, and legacy `@Compendium[pf1.*]` syntax
 * across nested Actor/Item/World JSON objects and HTML descriptions WITHOUT
 * mutating input data.
 *
 * Supports preserving or remapping `pf-content` / `pf1-content` references,
 * records every rewrite with exact JSON path, and flags broken or deprecated
 * legacy pack references (such as `Compendium.pf1.commonbuffs.*`).
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM/Node dependencies.
 */

export const KNOWN_PF1_NEXT_PACKS: ReadonlySet<string> = new Set([
  "basic-monsters",
  "classes",
  "companion-features",
  "mythic-paths",
  "buffs",
  "effects",
  "spells",
  "feats",
  "items",
  "armors-and-shields",
  "weapons-and-ammo",
  "technology",
  "monster-abilities",
  "racial-hd",
  "races",
  "class-abilities",
  "monster-templates",
  "template-abilities",
  "macros",
  "roll-tables",
  "ultimate-equipment",
  "rules",
  "skills-core",
  "skills-background",
  "skills-consolidated",
]);

/**
 * Known upstream `pf1` pack renames from `module/migration/migration-data.mjs`.
 */
export const LEGACY_PF1_PACK_RENAMES: Readonly<Record<string, string>> = Object.freeze({
  commonbuffs: "buffs",
  "pf1e-rules": "rules",
  racialhd: "racial-hd",
  mythicpaths: "mythic-paths",
  "sample-macros": "macros",
});

export const PF1_PACK_DOCUMENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  "basic-monsters": "Actor",
  classes: "Item",
  "companion-features": "Item",
  "mythic-paths": "Item",
  buffs: "Item",
  effects: "ActiveEffect",
  spells: "Item",
  feats: "Item",
  items: "Item",
  "armors-and-shields": "Item",
  "weapons-and-ammo": "Item",
  technology: "Item",
  "monster-abilities": "Item",
  "racial-hd": "Item",
  races: "Item",
  "class-abilities": "Item",
  "monster-templates": "Item",
  "template-abilities": "Item",
  macros: "Macro",
  "roll-tables": "RollTable",
  "ultimate-equipment": "RollTable",
  rules: "JournalEntry",
  "skills-core": "Item",
  "skills-background": "Item",
  "skills-consolidated": "Item",
});

const FOUNDRY_DOC_TYPES: ReadonlySet<string> = new Set([
  "Actor",
  "Item",
  "ActiveEffect",
  "JournalEntry",
  "JournalEntryPage",
  "Macro",
  "RollTable",
  "Scene",
  "Cards",
  "Playlist",
]);

export type RewriteKind =
  | "compendium-uuid"
  | "legacy-compendium-enricher"
  | "asset-path"
  | "pf-content-uuid"
  | "pf-content-enricher";

export interface UuidRewriteRecord {
  readonly path: string;
  readonly kind: RewriteKind;
  readonly original: string;
  readonly rewritten: string;
}

export type BrokenLegacyLinkReason =
  | "legacy-renamed-pack"
  | "unknown-pf1-pack"
  | "malformed-uuid";

export interface BrokenLegacyLink {
  readonly path: string;
  readonly original: string;
  readonly pack: string;
  readonly reason: BrokenLegacyLinkReason;
  readonly repaired: boolean;
  readonly suggestedPack?: string;
  readonly suggestedReplacement?: string;
  readonly message: string;
}

export interface PreservedExternalRef {
  readonly path: string;
  readonly namespace: string;
  readonly pack: string;
  readonly original: string;
}

export interface UuidRewriterOptions {
  /** Target Foundry system ID. Defaults to `"pf1-next"`. */
  readonly targetSystemId?: string;
  /**
   * When `true` (default), legacy renamed pack IDs (e.g. `commonbuffs` -> `buffs`,
   * `pf1e-rules` -> `rules`) are automatically repaired while still being
   * recorded in `brokenLinks` with `repaired: true`.
   */
  readonly remapLegacyPackNames?: boolean;
  /**
   * When `true` (default), legacy `@Compendium[pf1.<pack>.<id>]` enrichers are
   * upgraded to `@UUID[Compendium.pf1-next.<pack>.<DocType>.<id>]`.
   * When `false`, they stay `@Compendium[pf1-next.<pack>.<id>]`.
   */
  readonly upgradeLegacyCompendiumSyntax?: boolean;
  /**
   * How to handle `pf-content.*` and `pf1-content.*` compendium links:
   * - `"preserve"` (default): leave external `pf-content` / `pf1-content` links intact.
   * - `"remap"`: remap them into `pfContentTargetNamespace` using `pfContentPackMap`.
   */
  readonly pfContentMode?: "preserve" | "remap";
  /** Target namespace when `pfContentMode === "remap"`. Defaults to `targetSystemId` (`"pf1-next"`). */
  readonly pfContentTargetNamespace?: string;
  /** Optional mapping of `pf-content` / `pf1-content` pack IDs when `pfContentMode === "remap"`. */
  readonly pfContentPackMap?: Readonly<Record<string, string>>;
}

export interface UuidRewriteResult<T> {
  readonly value: T;
  readonly rewrites: UuidRewriteRecord[];
  readonly brokenLinks: BrokenLegacyLink[];
  readonly preservedExternalRefs: PreservedExternalRef[];
  readonly rewrittenCount: number;
  readonly brokenCount: number;
}

interface ResolvedOptions {
  readonly targetSystemId: string;
  readonly remapLegacyPackNames: boolean;
  readonly upgradeLegacyCompendiumSyntax: boolean;
  readonly pfContentMode: "preserve" | "remap";
  readonly pfContentTargetNamespace: string;
  readonly pfContentPackMap: Readonly<Record<string, string>>;
}

function resolveOptions(options?: UuidRewriterOptions): ResolvedOptions {
  const targetSystemId = options?.targetSystemId ?? "pf1-next";
  return {
    targetSystemId,
    remapLegacyPackNames: options?.remapLegacyPackNames ?? true,
    upgradeLegacyCompendiumSyntax: options?.upgradeLegacyCompendiumSyntax ?? true,
    pfContentMode: options?.pfContentMode ?? "preserve",
    pfContentTargetNamespace: options?.pfContentTargetNamespace ?? targetSystemId,
    pfContentPackMap: options?.pfContentPackMap ?? {},
  };
}

function ensureDocTypeSegment(packName: string, rest: string): string {
  const firstSegment = rest.split(".")[0] ?? "";
  if (FOUNDRY_DOC_TYPES.has(firstSegment)) {
    return rest;
  }
  const docType = PF1_PACK_DOCUMENT_TYPES[packName];
  if (docType) {
    return `${docType}.${rest}`;
  }
  return rest;
}

// Matches `@Compendium[pf1.<pack>(.<rest>)?]` or `@Compendium[pf-content.<pack>...]` / `@Compendium[pf1-content.<pack>...]`
const LEGACY_AT_COMPENDIUM_RE =
  /@Compendium\[(pf1|pf-content|pf1-content)\.([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_.-]+))?\]/g;

// Matches `Compendium.pf1.<pack>(.<rest>)?` (excluding `pf1-next` via strict dot after `pf1`)
const PF1_COMPENDIUM_UUID_RE =
  /\bCompendium\.pf1\.([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*))?/g;

// Matches `Compendium.pf-content.<pack>.<rest>` and `Compendium.pf1-content.<pack>.<rest>`
const PF_CONTENT_COMPENDIUM_UUID_RE =
  /\bCompendium\.(pf-content|pf1-content)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)/g;

// Matches `systems/pf1/` (never `systems/pf1-next/`)
const PF1_ASSET_PATH_RE = /systems\/pf1\//g;

/**
 * Rewrites all legacy `pf1` references inside a single string, recording every
 * rewrite, broken link, and preserved external ref against the given JSON `path`.
 */
export function rewriteStringReferences(
  input: string,
  jsonPath = "$",
  options?: UuidRewriterOptions,
): UuidRewriteResult<string> {
  const opts = resolveOptions(options);
  const rewrites: UuidRewriteRecord[] = [];
  const brokenLinks: BrokenLegacyLink[] = [];
  const preservedExternalRefs: PreservedExternalRef[] = [];

  if (input.length === 0) {
    return {
      value: input,
      rewrites,
      brokenLinks,
      preservedExternalRefs,
      rewrittenCount: 0,
      brokenCount: 0,
    };
  }

  let output = input;

  // Step 1: Legacy `@Compendium[...]` enrichers (must run before bare `Compendium.` pass)
  output = output.replace(
    LEGACY_AT_COMPENDIUM_RE,
    (fullMatch: string, namespace: string, rawPack: string, rawRest?: string): string => {
      const rest = (rawRest ?? "").replace(/\.+$/, "");

      if (namespace === "pf-content" || namespace === "pf1-content") {
        if (opts.pfContentMode === "preserve") {
          preservedExternalRefs.push({
            path: jsonPath,
            namespace,
            pack: rawPack,
            original: fullMatch,
          });
          return fullMatch;
        }

        if (!rest) {
          brokenLinks.push({
            path: jsonPath,
            original: fullMatch,
            pack: rawPack,
            reason: "malformed-uuid",
            repaired: false,
            message: `Malformed @Compendium reference "${fullMatch}" is missing a document ID.`,
          });
          return fullMatch;
        }

        const mappedPack = opts.pfContentPackMap[rawPack] ?? rawPack;
        const normalizedRest = opts.upgradeLegacyCompendiumSyntax
          ? ensureDocTypeSegment(mappedPack, rest)
          : rest;
        const rewritten = opts.upgradeLegacyCompendiumSyntax
          ? `@UUID[Compendium.${opts.pfContentTargetNamespace}.${mappedPack}.${normalizedRest}]`
          : `@Compendium[${opts.pfContentTargetNamespace}.${mappedPack}.${rest}]`;

        rewrites.push({
          path: jsonPath,
          kind: "pf-content-enricher",
          original: fullMatch,
          rewritten,
        });
        return rewritten;
      }

      // Namespace === "pf1"
      if (!rest) {
        brokenLinks.push({
          path: jsonPath,
          original: fullMatch,
          pack: rawPack,
          reason: "malformed-uuid",
          repaired: false,
          message: `Malformed @Compendium reference "${fullMatch}" is missing a document ID.`,
        });
        return fullMatch;
      }

      const renamedPack = LEGACY_PF1_PACK_RENAMES[rawPack];
      let targetPack = rawPack;

      if (renamedPack !== undefined) {
        const repairedPack = opts.remapLegacyPackNames ? renamedPack : rawPack;
        targetPack = repairedPack;
        const suggestedRest = opts.upgradeLegacyCompendiumSyntax
          ? ensureDocTypeSegment(renamedPack, rest)
          : rest;
        const suggestedReplacement = opts.upgradeLegacyCompendiumSyntax
          ? `@UUID[Compendium.${opts.targetSystemId}.${renamedPack}.${suggestedRest}]`
          : `@Compendium[${opts.targetSystemId}.${renamedPack}.${rest}]`;

        brokenLinks.push({
          path: jsonPath,
          original: fullMatch,
          pack: rawPack,
          reason: "legacy-renamed-pack",
          repaired: opts.remapLegacyPackNames,
          suggestedPack: renamedPack,
          suggestedReplacement,
          message:
            `Legacy pack "pf1.${rawPack}" was renamed to "${opts.targetSystemId}.${renamedPack}"` +
            (opts.remapLegacyPackNames ? " (repaired automatically)." : " (manual remap required)."),
        });
      } else if (!KNOWN_PF1_NEXT_PACKS.has(rawPack)) {
        brokenLinks.push({
          path: jsonPath,
          original: fullMatch,
          pack: rawPack,
          reason: "unknown-pf1-pack",
          repaired: false,
          message: `Unknown legacy pack "pf1.${rawPack}" in "${fullMatch}" has no matching pack in "${opts.targetSystemId}".`,
        });
      }

      const finalRest = opts.upgradeLegacyCompendiumSyntax
        ? ensureDocTypeSegment(targetPack, rest)
        : rest;
      const rewritten = opts.upgradeLegacyCompendiumSyntax
        ? `@UUID[Compendium.${opts.targetSystemId}.${targetPack}.${finalRest}]`
        : `@Compendium[${opts.targetSystemId}.${targetPack}.${rest}]`;

      rewrites.push({
        path: jsonPath,
        kind: "legacy-compendium-enricher",
        original: fullMatch,
        rewritten,
      });
      return rewritten;
    },
  );

  // Step 2: `Compendium.pf1.<pack>.<doc>` references (both bare strings and inside `@UUID[...]` / `@Apply[...]`)
  output = output.replace(
    PF1_COMPENDIUM_UUID_RE,
    (fullMatch: string, rawPack: string, rawRest?: string): string => {
      if (!rawRest) {
        brokenLinks.push({
          path: jsonPath,
          original: fullMatch,
          pack: rawPack,
          reason: "malformed-uuid",
          repaired: false,
          message: `Malformed Compendium UUID "${fullMatch}" is missing a document ID.`,
        });
        return fullMatch;
      }

      const renamedPack = LEGACY_PF1_PACK_RENAMES[rawPack];
      let targetPack = rawPack;

      if (renamedPack !== undefined) {
        const suggestedReplacement = `Compendium.${opts.targetSystemId}.${renamedPack}.${rawRest}`;
        targetPack = opts.remapLegacyPackNames ? renamedPack : rawPack;

        brokenLinks.push({
          path: jsonPath,
          original: fullMatch,
          pack: rawPack,
          reason: "legacy-renamed-pack",
          repaired: opts.remapLegacyPackNames,
          suggestedPack: renamedPack,
          suggestedReplacement,
          message:
            `Broken/deprecated legacy pack "Compendium.pf1.${rawPack}.*" was superseded by "${opts.targetSystemId}.${renamedPack}"` +
            (opts.remapLegacyPackNames ? " (repaired automatically)." : " (manual remap required)."),
        });
      } else if (!KNOWN_PF1_NEXT_PACKS.has(rawPack)) {
        brokenLinks.push({
          path: jsonPath,
          original: fullMatch,
          pack: rawPack,
          reason: "unknown-pf1-pack",
          repaired: false,
          message: `Unknown legacy pack "Compendium.pf1.${rawPack}" in "${fullMatch}" has no matching pack in "${opts.targetSystemId}".`,
        });
      }

      const rewritten = `Compendium.${opts.targetSystemId}.${targetPack}.${rawRest}`;
      rewrites.push({
        path: jsonPath,
        kind: "compendium-uuid",
        original: fullMatch,
        rewritten,
      });
      return rewritten;
    },
  );

  // Step 3: `Compendium.(pf-content|pf1-content).<pack>.<doc>` references
  output = output.replace(
    PF_CONTENT_COMPENDIUM_UUID_RE,
    (fullMatch: string, namespace: string, rawPack: string, rawRest: string): string => {
      if (opts.pfContentMode === "preserve") {
        preservedExternalRefs.push({
          path: jsonPath,
          namespace,
          pack: rawPack,
          original: fullMatch,
        });
        return fullMatch;
      }

      const mappedPack = opts.pfContentPackMap[rawPack] ?? rawPack;
      const rewritten = `Compendium.${opts.pfContentTargetNamespace}.${mappedPack}.${rawRest}`;
      rewrites.push({
        path: jsonPath,
        kind: "pf-content-uuid",
        original: fullMatch,
        rewritten,
      });
      return rewritten;
    },
  );

  // Step 4: `systems/pf1/` asset paths -> `systems/pf1-next/`
  output = output.replace(PF1_ASSET_PATH_RE, (fullMatch: string): string => {
    const rewritten = `systems/${opts.targetSystemId}/`;
    rewrites.push({
      path: jsonPath,
      kind: "asset-path",
      original: fullMatch,
      rewritten,
    });
    return rewritten;
  });

  return {
    value: output,
    rewrites,
    brokenLinks,
    preservedExternalRefs,
    rewrittenCount: rewrites.length,
    brokenCount: brokenLinks.length,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * Deterministic `pf1` -> `pf1-next` UUID and asset rewriter that recursively
 * traverses nested Actor, Item, Pack, and World JSON objects without mutating
 * the source structure.
 */
export class UuidRewriter {
  private readonly defaultOptions: ResolvedOptions;

  public constructor(options?: UuidRewriterOptions) {
    this.defaultOptions = resolveOptions(options);
  }

  public rewriteString(
    input: string,
    jsonPath = "$",
    overrideOptions?: UuidRewriterOptions,
  ): UuidRewriteResult<string> {
    const merged: UuidRewriterOptions = {
      ...this.defaultOptions,
      ...overrideOptions,
    };
    return rewriteStringReferences(input, jsonPath, merged);
  }

  public rewriteDocument<T>(
    input: T,
    overrideOptions?: UuidRewriterOptions,
  ): UuidRewriteResult<T> {
    const merged: UuidRewriterOptions = {
      ...this.defaultOptions,
      ...overrideOptions,
    };
    const rewrites: UuidRewriteRecord[] = [];
    const brokenLinks: BrokenLegacyLink[] = [];
    const preservedExternalRefs: PreservedExternalRef[] = [];

    const walk = (node: unknown, currentPath: string): unknown => {
      if (typeof node === "string") {
        const res = rewriteStringReferences(node, currentPath, merged);
        rewrites.push(...res.rewrites);
        brokenLinks.push(...res.brokenLinks);
        preservedExternalRefs.push(...res.preservedExternalRefs);
        return res.value;
      }

      if (Array.isArray(node)) {
        return node.map((item, idx) => walk(item, `${currentPath}[${idx}]`));
      }

      if (isPlainRecord(node)) {
        const cloned: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(node)) {
          const nextPath = currentPath === "$" ? key : `${currentPath}.${key}`;
          cloned[key] = walk(val, nextPath);
        }
        return cloned;
      }

      return node;
    };

    const value = walk(input, "$") as T;
    return {
      value,
      rewrites,
      brokenLinks,
      preservedExternalRefs,
      rewrittenCount: rewrites.length,
      brokenCount: brokenLinks.length,
    };
  }
}

export const defaultUuidRewriter = new UuidRewriter();

export function rewriteDocumentUuids<T>(
  input: T,
  options?: UuidRewriterOptions,
): UuidRewriteResult<T> {
  return defaultUuidRewriter.rewriteDocument(input, options);
}
