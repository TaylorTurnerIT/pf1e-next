/**
 * PF1e-Next Content Availability Strategy & Deterministic Item Resolver.
 *
 * Implements a 3-tier resolution pipeline so the Character Builder and actor
 * commit workflows operate cleanly with zero console spam or unhandled
 * rejections even when `pf-content` cannot activate under `pf1-next`:
 *
 * - Tier 1: Native `pf1-next` compendium packs (`game.packs` / injected packs)
 * - Tier 2: Optional compatible companion packs (e.g., `pf-content`, custom modules)
 * - Tier 3: Deterministic OGL-clean synthetic Foundry v14 PF1e `Item`
 *           materialization sourced from `CompiledRuleIndex` with validated
 *           `system.rules` Rule Elements and explicit provenance flags.
 *
 * Also provides:
 * - `planActorItemMaterialization`: deduplicating commit planner against
 *   existing actor items (by `flags["pf1-next"].compiledId`, `system.tag`, or
 *   normalized `name` + `type`).
 * - `auditCompendiumAvailability`: concise availability diagnostic over all
 *   compiled rule bindings vs loaded runtime packs.
 *
 * Pure TypeScript only — zero Foundry VTT globals required, zero DOM/Node
 * imports, zero `.mjs` runtime imports.
 * Provenance: `original_book_verified: false`.
 */

import {
  DEFAULT_PROVENANCE,
  type PF1RuleElementSource,
} from "../../engine/types";
import { normalizeFeatId } from "../../engine/prerequisite-dag";
import {
  getDefaultCompiledRuleIndex,
  type CompiledFeatPrereqNode,
  type CompiledItemRuleEntry,
  type CompiledRacialTraitRuleEntry,
  type CompiledRuleIndex,
  type CompiledSpellEffectLinkEntry,
  type CompiledTraitRuleEntry,
} from "../../rules/compiled-index";
import { validateRuleElement } from "../../rules/index";
import { LEGACY_PF1_PACK_RENAMES } from "../../compat/uuid-rewriter";

/* -------------------------------------------------------------------------- */
/*  Public Types & Contracts                                                  */
/* -------------------------------------------------------------------------- */

export type BuilderContentKind =
  | "feat"
  | "trait"
  | "racial-trait"
  | "class"
  | "race"
  | "spell"
  | "item";

export type ContentResolutionSource =
  | "pf1-next-pack"
  | "companion-pack"
  | "synthetic-compiled-index";

export type ContentResolutionTier = 1 | 2 | 3;

export interface BuilderContentRequest {
  readonly kind: BuilderContentKind;
  readonly id?: string;
  readonly slug?: string;
  readonly name?: string;
  readonly uuid?: string;
  readonly raceSlug?: string;
  readonly subType?: string;
  readonly level?: number;
  readonly school?: string;
  readonly description?: string;
  readonly sourceBook?: string;
  readonly choices?: Readonly<Record<string, string>>;
  readonly extraRules?: readonly PF1RuleElementSource[];
  readonly allowDuplicate?: boolean;
}

export interface CompendiumIndexEntryLike {
  readonly _id?: string;
  readonly id?: string;
  readonly uuid?: string;
  readonly name?: string;
  readonly type?: string;
  readonly system?: {
    readonly tag?: string;
    readonly subType?: string;
  };
}

export interface CompendiumDocumentLike {
  readonly _id?: string;
  readonly id?: string;
  readonly uuid?: string;
  readonly name?: string;
  readonly type?: string;
  readonly system?: Record<string, unknown>;
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
  toObject?(): Record<string, unknown>;
}

export interface CompendiumPackMetadataLike {
  readonly id?: string;
  readonly name?: string;
  readonly packageName?: string;
  readonly packageType?: string;
  readonly type?: string;
}

export interface CompendiumPackLike {
  readonly collection: string;
  readonly metadata?: CompendiumPackMetadataLike;
  readonly documentName?: string;
  readonly index?:
    | Iterable<CompendiumIndexEntryLike>
    | { readonly contents?: Iterable<CompendiumIndexEntryLike> };
  getIndex?(options?: { readonly fields?: readonly string[] }): Promise<Iterable<CompendiumIndexEntryLike>>;
  getDocument?(id: string): Promise<CompendiumDocumentLike | null>;
}

export type FromUuidLike = (uuid: string) => Promise<CompendiumDocumentLike | null>;

export interface ContentResolverOptions {
  readonly compiledIndex?: CompiledRuleIndex;
  readonly packs?: Iterable<CompendiumPackLike>;
  readonly fromUuid?: FromUuidLike;
  readonly nativePackageName?: string;
  readonly companionPackageNames?: readonly string[];
  readonly allowCompanionPacks?: boolean;
  readonly strictNativeOnly?: boolean;
  readonly preferCompiledRules?: boolean;
}

export interface PF1NextContentProvenanceFlags {
  readonly contentSource: ContentResolutionSource;
  readonly compiledId: string;
  readonly sourceUuid: string | null;
  readonly sourcePack: string | null;
  readonly syntheticFallback: boolean;
  readonly fallbackReason: string | null;
  readonly original_book_verified: false;
  readonly sourceBook?: string;
  readonly choices?: Readonly<Record<string, string>>;
}

export interface ResolvedFoundryItemPayload {
  readonly name: string;
  readonly type: string;
  readonly img?: string;
  readonly system: Record<string, unknown>;
  readonly flags: Record<string, unknown> & {
    readonly "pf1-next": PF1NextContentProvenanceFlags & Record<string, unknown>;
  };
  readonly [key: string]: unknown;
}

export interface ResolvedBuilderContentItem {
  readonly request: BuilderContentRequest;
  readonly tier: ContentResolutionTier;
  readonly contentSource: ContentResolutionSource;
  readonly compiledId: string;
  readonly sourceUuid: string | null;
  readonly sourcePack: string | null;
  readonly syntheticFallback: boolean;
  readonly fallbackReason: string | null;
  readonly attachedRulesCount: number;
  readonly invalidRulesDropped: number;
  readonly warnings: readonly string[];
  readonly itemData: ResolvedFoundryItemPayload;
  readonly original_book_verified: false;
}

export interface ResolvedBuilderContentBatch {
  readonly items: readonly ResolvedBuilderContentItem[];
  readonly summary: {
    readonly total: number;
    readonly nativeCount: number;
    readonly companionCount: number;
    readonly syntheticCount: number;
    readonly invalidRulesDropped: number;
    readonly original_book_verified: false;
  };
}

export interface ExistingActorItemLike {
  readonly id?: string;
  readonly _id?: string;
  readonly name: string;
  readonly type: string;
  readonly system?: {
    readonly tag?: string;
    readonly subType?: string;
  };
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
}

export type DuplicateMatchReason = "compiled-id" | "system-tag" | "name-and-type";

export interface SkippedDuplicateItem {
  readonly request: BuilderContentRequest;
  readonly compiledId: string;
  readonly matchedExistingItemId: string | null;
  readonly matchedExistingName: string;
  readonly reason: DuplicateMatchReason;
  readonly inBatchDuplicate: boolean;
}

export interface ActorItemMaterializationPlan {
  readonly resolved: readonly ResolvedBuilderContentItem[];
  readonly toCreate: readonly ResolvedBuilderContentItem[];
  readonly itemsDataToCreate: readonly ResolvedFoundryItemPayload[];
  readonly skippedDuplicates: readonly SkippedDuplicateItem[];
  readonly summary: {
    readonly requestedCount: number;
    readonly createCount: number;
    readonly skippedDuplicateCount: number;
    readonly nativeCount: number;
    readonly companionCount: number;
    readonly syntheticCount: number;
    readonly original_book_verified: false;
  };
}

export interface CompendiumCategoryAvailability {
  readonly total: number;
  readonly native: number;
  readonly companion: number;
  readonly synthetic: number;
}

export type CompendiumAvailabilityStatus =
  | "full-native"
  | "companion-assisted"
  | "synthetic-fallback-active";

export interface CompendiumAvailabilityAudit {
  readonly totalBindings: number;
  readonly nativeCount: number;
  readonly companionCount: number;
  readonly syntheticCount: number;
  readonly missingPfContentBindings: number;
  readonly loadedNativePacks: readonly string[];
  readonly loadedCompanionPacks: readonly string[];
  readonly pfContentActive: boolean;
  readonly status: CompendiumAvailabilityStatus;
  readonly byCategory: {
    readonly feats: CompendiumCategoryAvailability;
    readonly traits: CompendiumCategoryAvailability;
    readonly racialTraits: CompendiumCategoryAvailability;
    readonly items: CompendiumCategoryAvailability;
    readonly spells: CompendiumCategoryAvailability;
  };
  readonly summary: string;
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Constants & Pure Helpers                                                  */
/* -------------------------------------------------------------------------- */

const DEFAULT_NATIVE_PACKAGE = "pf1-next";
const PF_CONTENT_PACKAGES = new Set<string>(["pf-content", "pf1-content"]);

const KIND_PREFERRED_PACK_NAMES: Readonly<Record<BuilderContentKind, readonly string[]>> = Object.freeze({
  feat: Object.freeze(["feats", "pf-feats"]),
  trait: Object.freeze(["traits", "pf-traits", "feats"]),
  "racial-trait": Object.freeze(["racial-traits", "pf-racial-traits", "races", "feats"]),
  class: Object.freeze(["classes", "pf-classes"]),
  race: Object.freeze(["races", "pf-races"]),
  spell: Object.freeze(["spells", "pf-spells"]),
  item: Object.freeze([
    "items",
    "pf-items",
    "pf-magic-items",
    "weapons-and-ammo",
    "armors-and-shields",
    "technology",
    "buffs",
    "pf-buffs",
  ]),
});

const KIND_TO_ITEM_TYPE: Readonly<Record<BuilderContentKind, string>> = Object.freeze({
  feat: "feat",
  trait: "feat",
  "racial-trait": "feat",
  class: "class",
  race: "race",
  spell: "spell",
  item: "equipment",
});

const KIND_TO_DEFAULT_SUBTYPE: Readonly<Partial<Record<BuilderContentKind, string>>> = Object.freeze({
  feat: "feat",
  trait: "trait",
  "racial-trait": "racial",
  class: "base",
  item: "wondrous",
});

const PHYSICAL_ITEM_TYPES: ReadonlySet<string> = new Set([
  "weapon",
  "equipment",
  "consumable",
  "loot",
  "ammo",
  "container",
  "implant",
]);

const KIND_TO_ID_PREFIX: Readonly<Record<BuilderContentKind, string>> = Object.freeze({
  feat: "feat",
  trait: "trait",
  "racial-trait": "racial_trait",
  class: "class",
  race: "race",
  spell: "spell",
  item: "item",
});

interface ParsedCompendiumUuid {
  readonly raw: string;
  readonly normalizedUuid: string;
  readonly packageName: string;
  readonly packName: string;
  readonly collection: string;
  readonly documentType: string | null;
  readonly documentId: string;
  readonly isLegacyPf1: boolean;
  readonly isPfContent: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneRecord<T extends Record<string, unknown>>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

function normalizeLookupName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();
}

function toTagStem(raw: string): string {
  const afterColon = raw.includes(":") ? raw.slice(raw.lastIndexOf(":") + 1) : raw;
  return afterColon
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
}

function humanizeSlug(raw: string): string {
  const stem = toTagStem(raw);
  if (!stem) return raw.trim() || "Unnamed Item";
  return stem
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function canonicalCompiledId(request: BuilderContentRequest): string {
  const prefix = KIND_TO_ID_PREFIX[request.kind];
  const rawId = request.id?.trim();
  if (rawId) {
    if (request.kind === "feat") {
      return normalizeFeatId(rawId);
    }
    if (rawId.includes(":")) {
      return rawId.toLowerCase();
    }
    return `${prefix}:${toTagStem(rawId)}`;
  }
  const source = request.slug?.trim() || request.name?.trim() || request.uuid?.trim() || "unknown";
  const stem = toTagStem(source);
  return `${prefix}:${stem || "unknown"}`;
}

function parseCompendiumUuid(
  rawUuid: string | undefined,
  nativePackageName = DEFAULT_NATIVE_PACKAGE,
): ParsedCompendiumUuid | null {
  if (!rawUuid || !rawUuid.trim()) return null;
  const trimmed = rawUuid.trim();
  if (!trimmed.startsWith("Compendium.")) return null;

  const parts = trimmed.split(".");
  if (parts.length < 4) return null;

  const rawPkg = parts[1] ?? "";
  const rawPack = parts[2] ?? "";
  if (!rawPkg || !rawPack) return null;

  const isLegacyPf1 = rawPkg === "pf1";
  const packageName = isLegacyPf1 ? nativePackageName : rawPkg;
  const packName = isLegacyPf1 ? (LEGACY_PF1_PACK_RENAMES[rawPack] ?? rawPack) : rawPack;

  let documentType: string | null = null;
  let documentId = "";
  if (parts.length >= 5) {
    documentType = parts[3] ?? null;
    documentId = parts.slice(4).join(".");
  } else {
    documentId = parts[3] ?? "";
  }
  if (!documentId) return null;

  const collection = `${packageName}.${packName}`;
  const normalizedUuid = documentType
    ? `Compendium.${collection}.${documentType}.${documentId}`
    : `Compendium.${collection}.${documentId}`;

  return {
    raw: trimmed,
    normalizedUuid,
    packageName,
    packName,
    collection,
    documentType,
    documentId,
    isLegacyPf1,
    isPfContent: PF_CONTENT_PACKAGES.has(rawPkg.toLowerCase()),
  };
}

function getPackPackageName(pack: CompendiumPackLike): string {
  const fromMeta = pack.metadata?.packageName?.trim();
  if (fromMeta) return fromMeta;
  const dotIdx = pack.collection.indexOf(".");
  return dotIdx > 0 ? pack.collection.slice(0, dotIdx) : "";
}

function getPackShortName(pack: CompendiumPackLike): string {
  const fromMeta = pack.metadata?.name?.trim();
  if (fromMeta) return fromMeta;
  const dotIdx = pack.collection.indexOf(".");
  return dotIdx > 0 ? pack.collection.slice(dotIdx + 1) : pack.collection;
}

function isItemPack(pack: CompendiumPackLike): boolean {
  const docType = (pack.documentName ?? pack.metadata?.type ?? "").trim();
  if (!docType) return true;
  return docType === "Item";
}

function readRuntimePacks(options: ContentResolverOptions): CompendiumPackLike[] {
  if (options.packs !== undefined) {
    return Array.from(options.packs);
  }
  const maybeGame = (globalThis as { game?: { packs?: Iterable<CompendiumPackLike> } }).game;
  if (maybeGame?.packs) {
    try {
      return Array.from(maybeGame.packs);
    } catch {
      return [];
    }
  }
  return [];
}

function readRuntimeFromUuid(options: ContentResolverOptions): FromUuidLike | null {
  if (options.fromUuid) return options.fromUuid;
  const maybeFn = (globalThis as { fromUuid?: FromUuidLike }).fromUuid;
  return typeof maybeFn === "function" ? maybeFn : null;
}

function isCompatibleDocumentType(
  docType: string | undefined,
  docSubType: string | undefined,
  kind: BuilderContentKind,
  compiledItemKind?: CompiledItemRuleEntry["kind"],
): boolean {
  if (!docType) return true;
  const expectedType = KIND_TO_ITEM_TYPE[kind];
  if (kind === "item") {
    if (compiledItemKind === "buff") return docType === "buff";
    if (compiledItemKind === "feat") return docType === "feat";
    return PHYSICAL_ITEM_TYPES.has(docType);
  }
  if (docType !== expectedType) return false;
  if (!docSubType) return true;
  if (kind === "trait") return docSubType === "trait";
  if (kind === "racial-trait") return docSubType === "racial";
  if (kind === "feat") return docSubType === "feat" || docSubType === "classFeat";
  return true;
}

function getDocSubType(doc: CompendiumDocumentLike): string | undefined {
  const sys = isPlainObject(doc.system) ? doc.system : undefined;
  return typeof sys?.subType === "string" && sys.subType.trim() ? sys.subType.trim() : undefined;
}

function extractIndexIterable(pack: CompendiumPackLike): CompendiumIndexEntryLike[] {
  const raw = pack.index;
  if (!raw) return [];
  if (typeof (raw as Iterable<CompendiumIndexEntryLike>)[Symbol.iterator] === "function") {
    return Array.from(raw as Iterable<CompendiumIndexEntryLike>);
  }
  const contents = (raw as { readonly contents?: Iterable<CompendiumIndexEntryLike> }).contents;
  if (contents && typeof contents[Symbol.iterator] === "function") {
    return Array.from(contents);
  }
  return [];
}

function partitionPacks(
  allPacks: readonly CompendiumPackLike[],
  options: ContentResolverOptions,
): {
  nativePackageName: string;
  nativePacks: CompendiumPackLike[];
  companionPacks: CompendiumPackLike[];
} {
  const nativePackageName = options.nativePackageName?.trim() || DEFAULT_NATIVE_PACKAGE;
  const allowCompanion = options.allowCompanionPacks !== false && options.strictNativeOnly !== true;
  const companionAllowlist = options.companionPackageNames
    ? new Set(options.companionPackageNames.map((p) => p.trim().toLowerCase()).filter(Boolean))
    : null;

  const nativePacks: CompendiumPackLike[] = [];
  const companionPacks: CompendiumPackLike[] = [];

  for (const pack of allPacks) {
    if (!pack || !pack.collection || !isItemPack(pack)) continue;
    const pkg = getPackPackageName(pack);
    if (pkg === nativePackageName) {
      nativePacks.push(pack);
    } else if (allowCompanion) {
      if (!companionAllowlist || companionAllowlist.has(pkg.toLowerCase())) {
        companionPacks.push(pack);
      }
    }
  }

  return { nativePackageName, nativePacks, companionPacks };
}

function sortPacksByKindAffinity(
  packs: readonly CompendiumPackLike[],
  kind: BuilderContentKind,
): CompendiumPackLike[] {
  const preferred = KIND_PREFERRED_PACK_NAMES[kind];
  return [...packs].sort((a, b) => {
    const aName = getPackShortName(a).toLowerCase();
    const bName = getPackShortName(b).toLowerCase();
    const aIdx = preferred.indexOf(aName);
    const bIdx = preferred.indexOf(bName);
    const aRank = aIdx === -1 ? preferred.length + 1 : aIdx;
    const bRank = bIdx === -1 ? preferred.length + 1 : bIdx;
    if (aRank !== bRank) return aRank - bRank;
    return a.collection.localeCompare(b.collection);
  });
}

function validateAndFilterRules(
  rawRules: readonly PF1RuleElementSource[],
): { validRules: PF1RuleElementSource[]; droppedCount: number; warnings: string[] } {
  const validRules: PF1RuleElementSource[] = [];
  const warnings: string[] = [];
  let droppedCount = 0;

  for (const candidate of rawRules) {
    const check = validateRuleElement(candidate);
    if (check.valid && check.rule) {
      validRules.push(cloneRecord(check.rule as unknown as Record<string, unknown>) as unknown as PF1RuleElementSource);
    } else {
      droppedCount += 1;
      warnings.push(
        `Dropped invalid compiled rule element: ${check.errors.join("; ") || "unknown error"}`,
      );
    }
  }

  return { validRules, droppedCount, warnings };
}

function mergeRulesDeduplicated(
  baseRules: readonly PF1RuleElementSource[],
  extraRules: readonly PF1RuleElementSource[],
): PF1RuleElementSource[] {
  if (extraRules.length === 0) return [...baseRules];
  const merged = [...baseRules];
  const seen = new Set(baseRules.map((r) => JSON.stringify(r)));
  for (const rule of extraRules) {
    const key = JSON.stringify(rule);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(rule);
    }
  }
  return merged;
}

function isRacialTraitEntry(
  entry: CompiledTraitRuleEntry | CompiledRacialTraitRuleEntry,
): entry is CompiledRacialTraitRuleEntry {
  return "raceSlug" in entry;
}

/* -------------------------------------------------------------------------- */
/*  Compiled Rule Index Lookup Helper                                         */
/* -------------------------------------------------------------------------- */

interface CompiledLookupResult {
  readonly compiledId: string;
  readonly name: string;
  readonly uuid: string | null;
  readonly sourceBook?: string;
  readonly featNode?: CompiledFeatPrereqNode;
  readonly traitEntry?: CompiledTraitRuleEntry;
  readonly racialTraitEntry?: CompiledRacialTraitRuleEntry;
  readonly itemEntry?: CompiledItemRuleEntry;
  readonly spellEntry?: CompiledSpellEffectLinkEntry;
  readonly rules: readonly PF1RuleElementSource[];
}

function lookupCompiledMetadata(
  request: BuilderContentRequest,
  index: CompiledRuleIndex,
): CompiledLookupResult {
  const keys: string[] = [];
  if (request.uuid?.trim()) keys.push(request.uuid.trim());
  if (request.id?.trim()) keys.push(request.id.trim());
  if (request.slug?.trim()) keys.push(request.slug.trim());
  if (request.name?.trim()) keys.push(request.name.trim());

  const fallbackId = canonicalCompiledId(request);
  const fallbackName = request.name?.trim() || humanizeSlug(request.id || request.slug || fallbackId);

  if (request.kind === "feat") {
    let featNode: CompiledFeatPrereqNode | undefined;
    for (const k of keys) {
      featNode = index.getCompiledFeatPrereq(k);
      if (featNode) break;
    }

    let itemEntry: CompiledItemRuleEntry | undefined;
    const itemKeys = featNode
      ? [featNode.uuid ?? "", featNode.featId, featNode.name, ...keys]
      : keys;
    for (const k of itemKeys) {
      if (!k) continue;
      const hit = index.getCompiledItemEntry(k);
      if (hit && hit.kind === "feat") {
        itemEntry = hit;
        break;
      }
    }

    return {
      compiledId: featNode?.featId ?? itemEntry?.id ?? fallbackId,
      name: featNode?.name ?? itemEntry?.name ?? fallbackName,
      uuid: featNode?.uuid ?? itemEntry?.uuid ?? request.uuid?.trim() ?? null,
      sourceBook: request.sourceBook ?? featNode?.sourceBook,
      featNode,
      itemEntry,
      rules: itemEntry?.rules ?? [],
    };
  }

  if (request.kind === "trait") {
    let traitEntry: CompiledTraitRuleEntry | undefined;
    for (const k of keys) {
      const hit = index.getCompiledTraitEntry(k);
      if (hit && !isRacialTraitEntry(hit)) {
        traitEntry = hit;
        break;
      }
    }
    return {
      compiledId: traitEntry?.traitId ?? fallbackId,
      name: traitEntry?.name ?? fallbackName,
      uuid: traitEntry?.uuid ?? request.uuid?.trim() ?? null,
      sourceBook: request.sourceBook,
      traitEntry,
      rules: traitEntry?.rules ?? [],
    };
  }

  if (request.kind === "racial-trait") {
    let racialTraitEntry: CompiledRacialTraitRuleEntry | undefined;
    for (const k of keys) {
      const hit = index.getCompiledTraitEntry(k);
      if (hit && isRacialTraitEntry(hit)) {
        racialTraitEntry = hit;
        break;
      }
    }
    if (!racialTraitEntry && request.raceSlug?.trim()) {
      const list = index.getCompiledRacialTraitsForRace(request.raceSlug);
      const normName = request.name ? normalizeLookupName(request.name) : "";
      const normId = request.id ? request.id.trim().toLowerCase() : "";
      racialTraitEntry = list.find(
        (rt) =>
          (normId && rt.traitId.toLowerCase() === normId)
          || (normName && normalizeLookupName(rt.name) === normName),
      );
    }
    return {
      compiledId: racialTraitEntry?.traitId ?? fallbackId,
      name: racialTraitEntry?.name ?? fallbackName,
      uuid: racialTraitEntry?.uuid ?? request.uuid?.trim() ?? null,
      sourceBook: request.sourceBook,
      racialTraitEntry,
      rules: racialTraitEntry?.rules ?? [],
    };
  }

  if (request.kind === "spell") {
    let spellEntry: CompiledSpellEffectLinkEntry | undefined;
    for (const k of keys) {
      spellEntry = index.getCompiledSpellEffectLink(k);
      if (spellEntry) break;
    }
    return {
      compiledId: spellEntry?.spellId ?? fallbackId,
      name: spellEntry?.name ?? fallbackName,
      uuid: spellEntry?.uuid ?? request.uuid?.trim() ?? null,
      sourceBook: request.sourceBook,
      spellEntry,
      rules: spellEntry ? [spellEntry.effectLink] : [],
    };
  }

  if (request.kind === "item") {
    let itemEntry: CompiledItemRuleEntry | undefined;
    for (const k of keys) {
      itemEntry = index.getCompiledItemEntry(k);
      if (itemEntry) break;
    }
    return {
      compiledId: itemEntry?.id ?? fallbackId,
      name: itemEntry?.name ?? fallbackName,
      uuid: itemEntry?.uuid ?? request.uuid?.trim() ?? null,
      sourceBook: request.sourceBook,
      itemEntry,
      rules: itemEntry?.rules ?? [],
    };
  }

  // class & race
  return {
    compiledId: fallbackId,
    name: fallbackName,
    uuid: request.uuid?.trim() ?? null,
    sourceBook: request.sourceBook,
    rules: [],
  };
}

/* -------------------------------------------------------------------------- */
/*  Safe Tier 1 / Tier 2 Pack Lookup Helpers                                  */
/* -------------------------------------------------------------------------- */

interface PackLookupHit {
  readonly doc: CompendiumDocumentLike;
  readonly packCollection: string;
  readonly resolvedUuid: string | null;
}

async function safeGetIndex(pack: CompendiumPackLike): Promise<CompendiumIndexEntryLike[]> {
  const existing = extractIndexIterable(pack);
  if (typeof pack.getIndex === "function") {
    try {
      const loaded = await pack.getIndex({ fields: ["system.tag", "system.subType"] });
      const loadedEntries = loaded ? Array.from(loaded) : [];
      if (loadedEntries.length > 0) return loadedEntries;
    } catch {
      // Fall back to any pre-populated pack.index below
    }
  }
  return existing;
}

async function safeGetDocument(
  pack: CompendiumPackLike,
  id: string,
): Promise<CompendiumDocumentLike | null> {
  if (!id || typeof pack.getDocument !== "function") return null;
  try {
    const doc = await pack.getDocument(id);
    return doc && typeof doc === "object" ? doc : null;
  } catch {
    return null;
  }
}

async function safeFromUuid(
  fromUuid: FromUuidLike | null,
  uuid: string,
): Promise<CompendiumDocumentLike | null> {
  if (!fromUuid || !uuid) return null;
  try {
    const doc = await fromUuid(uuid);
    return doc && typeof doc === "object" ? doc : null;
  } catch {
    return null;
  }
}

async function findInPacksTier(
  request: BuilderContentRequest,
  compiled: CompiledLookupResult,
  packs: readonly CompendiumPackLike[],
  nativePackageName: string,
  fromUuid: FromUuidLike | null,
): Promise<PackLookupHit | null> {
  if (packs.length === 0) return null;

  const packByCollection = new Map<string, CompendiumPackLike>();
  for (const p of packs) {
    packByCollection.set(p.collection, p);
  }

  // 1. Direct UUID lookup — ONLY attempt when target pack collection is actually loaded in this tier!
  const candidateUuids = new Set<string>();
  if (request.uuid?.trim()) candidateUuids.add(request.uuid.trim());
  if (compiled.uuid?.trim()) candidateUuids.add(compiled.uuid.trim());

  const attemptedDocKeys = new Set<string>();
  const attemptedUuids = new Set<string>();

  for (const rawUuid of candidateUuids) {
    const parsed = parseCompendiumUuid(rawUuid, nativePackageName);
    if (!parsed) continue;
    const targetPack = packByCollection.get(parsed.collection);
    if (!targetPack) continue;

    const docKey = `${targetPack.collection}::${parsed.documentId}`;
    let doc: CompendiumDocumentLike | null = null;
    if (!attemptedDocKeys.has(docKey)) {
      attemptedDocKeys.add(docKey);
      doc = await safeGetDocument(targetPack, parsed.documentId);
    }
    if (!doc && fromUuid && !attemptedUuids.has(parsed.normalizedUuid)) {
      attemptedUuids.add(parsed.normalizedUuid);
      doc = await safeFromUuid(fromUuid, parsed.normalizedUuid);
    }
    if (doc && isCompatibleDocumentType(doc.type, getDocSubType(doc), request.kind, compiled.itemEntry?.kind)) {
      return {
        doc,
        packCollection: targetPack.collection,
        resolvedUuid: doc.uuid ?? parsed.normalizedUuid,
      };
    }
  }

  // 2. Fallback index match by canonical tag or normalized name (+ compatible type & doc re-validation)
  const orderedPacks = sortPacksByKindAffinity(packs, request.kind);
  const tagCandidates = new Set<string>();
  for (const rawTag of [request.slug, request.id, compiled.compiledId]) {
    if (rawTag && rawTag.trim()) {
      tagCandidates.add(toTagStem(rawTag));
      tagCandidates.add(rawTag.trim().toLowerCase());
    }
  }
  const nameCandidates = new Set<string>();
  for (const rawName of [request.name, compiled.name]) {
    if (rawName && rawName.trim()) {
      const nn = normalizeLookupName(rawName);
      if (nn) nameCandidates.add(nn);
    }
  }

  for (const pack of orderedPacks) {
    const indexEntries = await safeGetIndex(pack);
    if (indexEntries.length === 0) continue;

    const tagMatches: CompendiumIndexEntryLike[] = [];
    const nameMatches: CompendiumIndexEntryLike[] = [];
    for (const entry of indexEntries) {
      if (!entry) continue;
      if (!isCompatibleDocumentType(entry.type, entry.system?.subType, request.kind, compiled.itemEntry?.kind)) {
        continue;
      }

      const entryTag = entry.system?.tag;
      if (entryTag) {
        const lowerTag = entryTag.trim().toLowerCase();
        const stemTag = toTagStem(entryTag);
        if (tagCandidates.has(lowerTag) || (stemTag && tagCandidates.has(stemTag))) {
          tagMatches.push(entry);
          continue;
        }
      }

      if (entry.name) {
        const nn = normalizeLookupName(entry.name);
        if (nn && nameCandidates.has(nn)) {
          nameMatches.push(entry);
        }
      }
    }

    const candidates = [...tagMatches, ...nameMatches];
    for (const matchedEntry of candidates) {
      const docId = matchedEntry._id ?? matchedEntry.id ?? parseCompendiumUuid(matchedEntry.uuid, nativePackageName)?.documentId;
      let doc: CompendiumDocumentLike | null = null;
      if (docId) {
        const docKey = `${pack.collection}::${docId}`;
        if (!attemptedDocKeys.has(docKey)) {
          attemptedDocKeys.add(docKey);
          doc = await safeGetDocument(pack, docId);
        }
      }
      if (!doc && matchedEntry.uuid && fromUuid && !attemptedUuids.has(matchedEntry.uuid)) {
        attemptedUuids.add(matchedEntry.uuid);
        doc = await safeFromUuid(fromUuid, matchedEntry.uuid);
      }
      if (doc && isCompatibleDocumentType(doc.type, getDocSubType(doc), request.kind, compiled.itemEntry?.kind)) {
        return {
          doc,
          packCollection: pack.collection,
          resolvedUuid: doc.uuid ?? matchedEntry.uuid ?? (docId ? `Compendium.${pack.collection}.Item.${docId}` : null),
        };
      }
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Payload Builders (Pack Hydration & Tier 3 Synthetic Materialization)      */
/* -------------------------------------------------------------------------- */

function buildProvenanceFlags(params: {
  readonly contentSource: ContentResolutionSource;
  readonly compiledId: string;
  readonly sourceUuid: string | null;
  readonly sourcePack: string | null;
  readonly fallbackReason: string | null;
  readonly sourceBook?: string;
  readonly choices?: Readonly<Record<string, string>>;
}): PF1NextContentProvenanceFlags {
  return {
    contentSource: params.contentSource,
    compiledId: params.compiledId,
    sourceUuid: params.sourceUuid,
    sourcePack: params.sourcePack,
    syntheticFallback: params.contentSource === "synthetic-compiled-index",
    fallbackReason: params.fallbackReason,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    ...(params.sourceBook ? { sourceBook: params.sourceBook } : {}),
    ...(params.choices && Object.keys(params.choices).length > 0 ? { choices: { ...params.choices } } : {}),
  };
}

function hydratePackDocument(
  hit: PackLookupHit,
  tier: 1 | 2,
  request: BuilderContentRequest,
  compiled: CompiledLookupResult,
  preferCompiledRules: boolean,
): ResolvedBuilderContentItem {
  const rawObj = typeof hit.doc.toObject === "function"
    ? cloneRecord(hit.doc.toObject())
    : {
        name: hit.doc.name ?? compiled.name,
        type: hit.doc.type ?? KIND_TO_ITEM_TYPE[request.kind],
        system: isPlainObject(hit.doc.system) ? cloneRecord(hit.doc.system) : {},
        flags: isPlainObject(hit.doc.flags) ? cloneRecord(hit.doc.flags) : {},
      };

  delete rawObj._id;

  const existingSystem = isPlainObject(rawObj.system) ? cloneRecord(rawObj.system) : {};
  const hadExistingRules = Array.isArray(existingSystem.rules);
  const existingRulesRaw = hadExistingRules
    ? (existingSystem.rules as PF1RuleElementSource[])
    : [];

  const existingValidated = validateAndFilterRules(existingRulesRaw);
  const desiredExtraRules = [
    ...(preferCompiledRules ? compiled.rules : []),
    ...(request.extraRules ?? []),
  ];
  const extraValidated = validateAndFilterRules(desiredExtraRules);
  const mergedRules = mergeRulesDeduplicated(existingValidated.validRules, extraValidated.validRules);
  const droppedCount = existingValidated.droppedCount + extraValidated.droppedCount;
  const warnings = [...existingValidated.warnings, ...extraValidated.warnings];

  // Respect PF1e v14 schema deletions: RaceModel deletes subType; SpellModel deletes subType and tag
  if (request.kind === "spell") {
    delete existingSystem.subType;
    delete existingSystem.tag;
  } else {
    if (request.kind === "race") {
      delete existingSystem.subType;
    }
    if (typeof existingSystem.tag !== "string" || !existingSystem.tag.trim()) {
      existingSystem.tag = toTagStem(compiled.compiledId);
    }
  }
  if (mergedRules.length > 0 || hadExistingRules) {
    existingSystem.rules = mergedRules;
  }

  const existingFlags = isPlainObject(rawObj.flags) ? cloneRecord(rawObj.flags) : {};
  const priorPf1NextFlags = isPlainObject(existingFlags["pf1-next"])
    ? cloneRecord(existingFlags["pf1-next"])
    : {};

  const contentSource: ContentResolutionSource = tier === 1 ? "pf1-next-pack" : "companion-pack";
  const provenance = buildProvenanceFlags({
    contentSource,
    compiledId: compiled.compiledId,
    sourceUuid: hit.resolvedUuid,
    sourcePack: hit.packCollection,
    fallbackReason: null,
    sourceBook: compiled.sourceBook,
    choices: request.choices,
  });

  const itemData: ResolvedFoundryItemPayload = {
    ...rawObj,
    name: typeof rawObj.name === "string" && rawObj.name.trim() ? rawObj.name : compiled.name,
    type: typeof rawObj.type === "string" && rawObj.type.trim()
      ? rawObj.type
      : KIND_TO_ITEM_TYPE[request.kind],
    system: existingSystem,
    flags: {
      ...existingFlags,
      "pf1-next": {
        ...priorPf1NextFlags,
        ...provenance,
      },
    },
  };

  return {
    request,
    tier,
    contentSource,
    compiledId: compiled.compiledId,
    sourceUuid: hit.resolvedUuid,
    sourcePack: hit.packCollection,
    syntheticFallback: false,
    fallbackReason: null,
    attachedRulesCount: mergedRules.length,
    invalidRulesDropped: droppedCount,
    warnings,
    itemData,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

function resolveSyntheticTypeAndSubType(
  request: BuilderContentRequest,
  compiled: CompiledLookupResult,
): { type: string; subType?: string } {
  const requestedSubType = request.subType?.trim() || undefined;
  if (request.kind === "item" && compiled.itemEntry) {
    if (compiled.itemEntry.kind === "buff") {
      return { type: "buff", subType: requestedSubType ?? "temp" };
    }
    if (compiled.itemEntry.kind === "feat") {
      return { type: "feat", subType: requestedSubType ?? "feat" };
    }
  }
  const type = KIND_TO_ITEM_TYPE[request.kind];
  if (request.kind === "race" || request.kind === "spell") {
    return { type };
  }
  const subType = requestedSubType ?? KIND_TO_DEFAULT_SUBTYPE[request.kind];
  return subType ? { type, subType } : { type };
}

function buildSyntheticDescription(
  request: BuilderContentRequest,
  compiled: CompiledLookupResult,
): string {
  if (request.description?.trim()) return request.description.trim();
  const sourceNote = compiled.sourceBook ? ` Source: ${compiled.sourceBook}.` : "";
  return (
    `<p>Synthesized deterministically from PF1e-Next compiled rule index ` +
    `(<code>${compiled.compiledId}</code>).${sourceNote} ` +
    `<em>original_book_verified: false</em>.</p>`
  );
}

function synthesizeCompiledItem(
  request: BuilderContentRequest,
  compiled: CompiledLookupResult,
  fallbackReason: string,
): ResolvedBuilderContentItem {
  const { type, subType } = resolveSyntheticTypeAndSubType(request, compiled);
  const tag = toTagStem(request.slug || compiled.compiledId);

  const combinedRawRules: PF1RuleElementSource[] = [
    ...compiled.rules,
    ...(request.extraRules ?? []),
  ];
  const { validRules, droppedCount, warnings } = validateAndFilterRules(combinedRawRules);
  const dedupedRules = mergeRulesDeduplicated([], validRules);

  const system: Record<string, unknown> = {
    ...(request.kind !== "spell" ? { tag } : {}),
    ...(subType ? { subType } : {}),
    description: {
      value: buildSyntheticDescription(request, compiled),
    },
    rules: dedupedRules,
  };

  if (request.kind === "class") {
    const rawLevel = request.level;
    system.level = typeof rawLevel === "number" && Number.isFinite(rawLevel)
      ? Math.max(0, Math.floor(rawLevel))
      : 1;
  } else if (request.kind === "spell") {
    const rawLevel = compiled.spellEntry?.level ?? request.level;
    system.level = typeof rawLevel === "number" && Number.isFinite(rawLevel)
      ? Math.max(0, Math.floor(rawLevel))
      : 1;
    const rawSchool = (compiled.spellEntry?.school ?? request.school ?? "").trim();
    system.school = rawSchool || "uni";
  } else if (request.kind === "trait" && compiled.traitEntry?.category) {
    const category = compiled.traitEntry.category.trim();
    if (category) {
      system.tags = [category];
    }
  } else if (request.kind === "racial-trait" && compiled.racialTraitEntry) {
    const raceSlug = compiled.racialTraitEntry.raceSlug.trim();
    if (raceSlug) {
      system.tags = [raceSlug];
    }
  } else if (request.kind === "feat" && compiled.featNode?.types.length) {
    const nonBlankTypes = compiled.featNode.types
      .map((t) => (typeof t === "string" ? t.trim() : ""))
      .filter((t) => t.length > 0);
    if (nonBlankTypes.length > 0) {
      system.tags = nonBlankTypes;
    }
  }

  const provenance = buildProvenanceFlags({
    contentSource: "synthetic-compiled-index",
    compiledId: compiled.compiledId,
    sourceUuid: compiled.uuid,
    sourcePack: null,
    fallbackReason,
    sourceBook: compiled.sourceBook,
    choices: request.choices,
  });

  const extraPf1NextFlags: Record<string, unknown> = {};
  if (request.kind === "racial-trait" && compiled.racialTraitEntry) {
    extraPf1NextFlags.raceSlug = compiled.racialTraitEntry.raceSlug;
    extraPf1NextFlags.isAlternate = compiled.racialTraitEntry.isAlternate;
    extraPf1NextFlags.replacesTraits = [...compiled.racialTraitEntry.replacesTraits];
  }
  if (request.kind === "trait" && compiled.traitEntry) {
    extraPf1NextFlags.traitCategory = compiled.traitEntry.category;
  }

  const itemData: ResolvedFoundryItemPayload = {
    name: compiled.name,
    type,
    system,
    flags: {
      "pf1-next": {
        ...extraPf1NextFlags,
        ...provenance,
      },
    },
  };

  return {
    request,
    tier: 3,
    contentSource: "synthetic-compiled-index",
    compiledId: compiled.compiledId,
    sourceUuid: compiled.uuid,
    sourcePack: null,
    syntheticFallback: true,
    fallbackReason,
    attachedRulesCount: dedupedRules.length,
    invalidRulesDropped: droppedCount,
    warnings,
    itemData,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public 3-Tier Resolver APIs                                               */
/* -------------------------------------------------------------------------- */

export async function resolveBuilderContentItem(
  request: BuilderContentRequest,
  options: ContentResolverOptions = {},
): Promise<ResolvedBuilderContentItem> {
  const compiledIndex = options.compiledIndex ?? getDefaultCompiledRuleIndex();
  const compiled = lookupCompiledMetadata(request, compiledIndex);
  const allPacks = readRuntimePacks(options);
  const { nativePackageName, nativePacks, companionPacks } = partitionPacks(allPacks, options);
  const fromUuid = readRuntimeFromUuid(options);
  const preferCompiledRules = options.preferCompiledRules !== false;

  // Tier 1: Native `pf1-next` compendium packs
  const nativeHit = await findInPacksTier(
    request,
    compiled,
    nativePacks,
    nativePackageName,
    fromUuid,
  );
  if (nativeHit) {
    return hydratePackDocument(nativeHit, 1, request, compiled, preferCompiledRules);
  }

  // Tier 2: Optional compatible companion packs (e.g., `pf-content` if loaded & active)
  if (companionPacks.length > 0) {
    const companionHit = await findInPacksTier(
      request,
      compiled,
      companionPacks,
      nativePackageName,
      fromUuid,
    );
    if (companionHit) {
      return hydratePackDocument(companionHit, 2, request, compiled, preferCompiledRules);
    }
  }

  // Tier 3: Deterministic OGL-clean synthetic materialization from CompiledRuleIndex
  const parsedUuid = parseCompendiumUuid(request.uuid ?? compiled.uuid ?? undefined, nativePackageName);
  let fallbackReason: string;
  if (parsedUuid?.isPfContent && companionPacks.length === 0) {
    fallbackReason = `Companion pack '${parsedUuid.collection}' is not active; synthesized from CompiledRuleIndex.`;
  } else if (parsedUuid) {
    fallbackReason = `Compendium entry '${parsedUuid.normalizedUuid}' not found in active packs; synthesized from CompiledRuleIndex.`;
  } else if (nativePacks.length === 0 && companionPacks.length === 0) {
    fallbackReason = "No active compendium packs available; synthesized from CompiledRuleIndex.";
  } else {
    fallbackReason = `No matching compendium document found for '${compiled.compiledId}'; synthesized from CompiledRuleIndex.`;
  }

  return synthesizeCompiledItem(request, compiled, fallbackReason);
}

export async function resolveBuilderContentBatch(
  requests: readonly BuilderContentRequest[],
  options: ContentResolverOptions = {},
): Promise<ResolvedBuilderContentBatch> {
  const items = await Promise.all(requests.map((req) => resolveBuilderContentItem(req, options)));
  let nativeCount = 0;
  let companionCount = 0;
  let syntheticCount = 0;
  let invalidRulesDropped = 0;

  for (const item of items) {
    if (item.contentSource === "pf1-next-pack") nativeCount += 1;
    else if (item.contentSource === "companion-pack") companionCount += 1;
    else syntheticCount += 1;
    invalidRulesDropped += item.invalidRulesDropped;
  }

  return {
    items,
    summary: {
      total: items.length,
      nativeCount,
      companionCount,
      syntheticCount,
      invalidRulesDropped,
      original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Actor Deduplication Planner                                               */
/* -------------------------------------------------------------------------- */

interface DuplicateIndexEntry {
  readonly id: string | null;
  readonly name: string;
  readonly type: string;
  readonly subType: string | null;
}

function isDuplicateSubTypeCompatible(a: string | null, b: string | null): boolean {
  if (!a || !b) return true;
  return a === b;
}

function matchDuplicate(
  item: ResolvedBuilderContentItem,
  byCompiledId: ReadonlyMap<string, readonly DuplicateIndexEntry[]>,
  byTagAndType: ReadonlyMap<string, readonly DuplicateIndexEntry[]>,
  byNameAndType: ReadonlyMap<string, readonly DuplicateIndexEntry[]>,
): { entry: DuplicateIndexEntry; reason: DuplicateMatchReason } | null {
  const targetCompiledId = item.compiledId.trim().toLowerCase();
  const targetType = item.itemData.type.trim().toLowerCase();
  const targetSubType = typeof item.itemData.system.subType === "string"
    ? item.itemData.system.subType.trim().toLowerCase()
    : null;

  if (targetCompiledId) {
    const hits = byCompiledId.get(targetCompiledId);
    const hit = hits?.[0];
    if (hit) return { entry: hit, reason: "compiled-id" };
  }

  const rawTag = typeof item.itemData.system.tag === "string" ? item.itemData.system.tag : "";
  const tagStem = toTagStem(rawTag || targetCompiledId);
  if (tagStem) {
    const hits = byTagAndType.get(`${targetType}::${tagStem}`);
    const hit = hits?.find((candidate) => isDuplicateSubTypeCompatible(candidate.subType, targetSubType));
    if (hit) {
      return { entry: hit, reason: "system-tag" };
    }
  }

  const normName = normalizeLookupName(item.itemData.name);
  if (normName) {
    const hits = byNameAndType.get(`${targetType}::${normName}`);
    const hit = hits?.find((candidate) => isDuplicateSubTypeCompatible(candidate.subType, targetSubType));
    if (hit) {
      return { entry: hit, reason: "name-and-type" };
    }
  }

  return null;
}

function appendUniqueDuplicateEntry(
  map: Map<string, DuplicateIndexEntry[]>,
  key: string,
  entry: DuplicateIndexEntry,
): void {
  const list = map.get(key);
  if (!list) {
    map.set(key, [entry]);
    return;
  }
  const alreadyPresent = list.some(
    (e) =>
      e.id === entry.id
      && e.type === entry.type
      && e.subType === entry.subType
      && e.name === entry.name,
  );
  if (!alreadyPresent) {
    list.push(entry);
  }
}

function registerDuplicateEntry(
  entry: DuplicateIndexEntry,
  compiledId: string | null,
  tag: string | null,
  byCompiledId: Map<string, DuplicateIndexEntry[]>,
  byTagAndType: Map<string, DuplicateIndexEntry[]>,
  byNameAndType: Map<string, DuplicateIndexEntry[]>,
): void {
  if (compiledId) {
    const key = compiledId.trim().toLowerCase();
    if (key) appendUniqueDuplicateEntry(byCompiledId, key, entry);
  }
  const tagStem = tag ? toTagStem(tag) : "";
  if (tagStem) {
    appendUniqueDuplicateEntry(byTagAndType, `${entry.type}::${tagStem}`, entry);
  }
  const normName = normalizeLookupName(entry.name);
  if (normName) {
    appendUniqueDuplicateEntry(byNameAndType, `${entry.type}::${normName}`, entry);
  }
}

export async function planActorItemMaterialization(
  existingActorItems: readonly ExistingActorItemLike[],
  requestedEntries: readonly BuilderContentRequest[],
  options: ContentResolverOptions = {},
): Promise<ActorItemMaterializationPlan> {
  const batch = await resolveBuilderContentBatch(requestedEntries, options);

  const existingByCompiledId = new Map<string, DuplicateIndexEntry[]>();
  const existingByTagAndType = new Map<string, DuplicateIndexEntry[]>();
  const existingByNameAndType = new Map<string, DuplicateIndexEntry[]>();

  for (const existing of existingActorItems) {
    const entry: DuplicateIndexEntry = {
      id: existing.id ?? existing._id ?? null,
      name: existing.name,
      type: existing.type.trim().toLowerCase(),
      subType: typeof existing.system?.subType === "string"
        ? existing.system.subType.trim().toLowerCase()
        : null,
    };
    const flagCompiledId = existing.flags?.["pf1-next"]?.compiledId;
    registerDuplicateEntry(
      entry,
      typeof flagCompiledId === "string" ? flagCompiledId : null,
      typeof existing.system?.tag === "string" ? existing.system.tag : null,
      existingByCompiledId,
      existingByTagAndType,
      existingByNameAndType,
    );
  }

  const plannedByCompiledId = new Map<string, DuplicateIndexEntry[]>();
  const plannedByTagAndType = new Map<string, DuplicateIndexEntry[]>();
  const plannedByNameAndType = new Map<string, DuplicateIndexEntry[]>();

  const toCreate: ResolvedBuilderContentItem[] = [];
  const skippedDuplicates: SkippedDuplicateItem[] = [];

  for (const resolved of batch.items) {
    if (!resolved.request.allowDuplicate) {
      const existingMatch = matchDuplicate(
        resolved,
        existingByCompiledId,
        existingByTagAndType,
        existingByNameAndType,
      );
      if (existingMatch) {
        skippedDuplicates.push({
          request: resolved.request,
          compiledId: resolved.compiledId,
          matchedExistingItemId: existingMatch.entry.id,
          matchedExistingName: existingMatch.entry.name,
          reason: existingMatch.reason,
          inBatchDuplicate: false,
        });
        continue;
      }

      const batchMatch = matchDuplicate(
        resolved,
        plannedByCompiledId,
        plannedByTagAndType,
        plannedByNameAndType,
      );
      if (batchMatch) {
        skippedDuplicates.push({
          request: resolved.request,
          compiledId: resolved.compiledId,
          matchedExistingItemId: null,
          matchedExistingName: batchMatch.entry.name,
          reason: batchMatch.reason,
          inBatchDuplicate: true,
        });
        continue;
      }
    }

    toCreate.push(resolved);
    const createdEntry: DuplicateIndexEntry = {
      id: null,
      name: resolved.itemData.name,
      type: resolved.itemData.type.trim().toLowerCase(),
      subType: typeof resolved.itemData.system.subType === "string"
        ? resolved.itemData.system.subType.trim().toLowerCase()
        : null,
    };
    registerDuplicateEntry(
      createdEntry,
      resolved.compiledId,
      typeof resolved.itemData.system.tag === "string" ? resolved.itemData.system.tag : null,
      plannedByCompiledId,
      plannedByTagAndType,
      plannedByNameAndType,
    );
  }

  let nativeCount = 0;
  let companionCount = 0;
  let syntheticCount = 0;
  for (const item of toCreate) {
    if (item.contentSource === "pf1-next-pack") nativeCount += 1;
    else if (item.contentSource === "companion-pack") companionCount += 1;
    else syntheticCount += 1;
  }

  return {
    resolved: batch.items,
    toCreate,
    itemsDataToCreate: toCreate.map((item) => item.itemData),
    skippedDuplicates,
    summary: {
      requestedCount: requestedEntries.length,
      createCount: toCreate.length,
      skippedDuplicateCount: skippedDuplicates.length,
      nativeCount,
      companionCount,
      syntheticCount,
      original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Compendium Availability Audit Diagnostics                                 */
/* -------------------------------------------------------------------------- */

interface PackIndexSnapshot {
  readonly collection: string;
  readonly shortName: string;
  readonly hasIndex: boolean;
  readonly ids: Set<string>;
  readonly entries: readonly {
    readonly normName: string;
    readonly type?: string;
    readonly subType?: string;
  }[];
}

function buildPackSnapshot(pack: CompendiumPackLike): PackIndexSnapshot {
  const rawEntries = extractIndexIterable(pack);
  const ids = new Set<string>();
  const entries: { normName: string; type?: string; subType?: string }[] = [];
  for (const entry of rawEntries) {
    if (!entry) continue;
    const id = entry._id ?? entry.id;
    if (id) ids.add(id);
    if (entry.name) {
      const normName = normalizeLookupName(entry.name);
      if (normName) {
        entries.push({
          normName,
          type: entry.type,
          subType: entry.system?.subType,
        });
      }
    }
  }
  return {
    collection: pack.collection,
    shortName: getPackShortName(pack).toLowerCase(),
    hasIndex: rawEntries.length > 0,
    ids,
    entries,
  };
}

function buildCategoryNameSet(
  snapshots: Iterable<PackIndexSnapshot>,
  kind: BuilderContentKind,
  extraPackNames: readonly string[] = [],
  compiledItemKind?: CompiledItemRuleEntry["kind"],
): Set<string> {
  const preferred = new Set<string>([
    ...KIND_PREFERRED_PACK_NAMES[kind],
    ...extraPackNames,
  ]);
  const names = new Set<string>();
  for (const snap of snapshots) {
    const isAffinityPack = preferred.has(snap.shortName);
    for (const entry of snap.entries) {
      if (entry.type) {
        if (isCompatibleDocumentType(entry.type, entry.subType, kind, compiledItemKind)) {
          names.add(entry.normName);
        }
      } else if (isAffinityPack) {
        names.add(entry.normName);
      }
    }
  }
  return names;
}

function classifyCompiledBinding(
  uuid: string | undefined,
  name: string,
  nativePackageName: string,
  nativeSnapshots: ReadonlyMap<string, PackIndexSnapshot>,
  companionSnapshots: ReadonlyMap<string, PackIndexSnapshot>,
  nativeNames: ReadonlySet<string>,
  companionNames: ReadonlySet<string>,
): { tier: "native" | "companion" | "synthetic"; isMissingPfContent: boolean } {
  const parsed = parseCompendiumUuid(uuid, nativePackageName);

  if (parsed) {
    const nativeSnap = nativeSnapshots.get(parsed.collection);
    if (nativeSnap && (!nativeSnap.hasIndex || nativeSnap.ids.has(parsed.documentId))) {
      return { tier: "native", isMissingPfContent: false };
    }
    const companionSnap = companionSnapshots.get(parsed.collection);
    if (companionSnap && (!companionSnap.hasIndex || companionSnap.ids.has(parsed.documentId))) {
      return { tier: "companion", isMissingPfContent: false };
    }
  }

  const normName = normalizeLookupName(name);
  if (normName && nativeNames.has(normName)) {
    return { tier: "native", isMissingPfContent: false };
  }
  if (normName && companionNames.has(normName)) {
    return { tier: "companion", isMissingPfContent: false };
  }

  return {
    tier: "synthetic",
    isMissingPfContent: Boolean(parsed?.isPfContent),
  };
}

export function auditCompendiumAvailability(
  runtimePacks: Iterable<CompendiumPackLike> | null | undefined,
  compiledIndex: CompiledRuleIndex = getDefaultCompiledRuleIndex(),
  options: {
    readonly nativePackageName?: string;
    readonly allowCompanionPacks?: boolean;
  } = {},
): CompendiumAvailabilityAudit {
  const packList = runtimePacks ? Array.from(runtimePacks) : [];
  const { nativePackageName, nativePacks, companionPacks } = partitionPacks(packList, options);

  const nativeSnapshots = new Map<string, PackIndexSnapshot>();
  const companionSnapshots = new Map<string, PackIndexSnapshot>();

  for (const pack of nativePacks) {
    const snap = buildPackSnapshot(pack);
    nativeSnapshots.set(snap.collection, snap);
  }
  for (const pack of companionPacks) {
    const snap = buildPackSnapshot(pack);
    companionSnapshots.set(snap.collection, snap);
  }

  const pfContentActive = companionPacks.some((p) =>
    PF_CONTENT_PACKAGES.has(getPackPackageName(p).toLowerCase()),
  );

  let missingPfContentBindings = 0;

  const auditList = <T>(
    kind: BuilderContentKind,
    list: readonly T[],
    getUuid: (item: T) => string | undefined,
    getName: (item: T) => string,
    extraPackNames: readonly string[] = [],
  ): CompendiumCategoryAvailability => {
    const nativeNames = buildCategoryNameSet(nativeSnapshots.values(), kind, extraPackNames);
    const companionNames = buildCategoryNameSet(companionSnapshots.values(), kind, extraPackNames);
    let native = 0;
    let companion = 0;
    let synthetic = 0;
    for (const entry of list) {
      const result = classifyCompiledBinding(
        getUuid(entry),
        getName(entry),
        nativePackageName,
        nativeSnapshots,
        companionSnapshots,
        nativeNames,
        companionNames,
      );
      if (result.tier === "native") native += 1;
      else if (result.tier === "companion") companion += 1;
      else synthetic += 1;
      if (result.isMissingPfContent) missingPfContentBindings += 1;
    }
    return { total: list.length, native, companion, synthetic };
  };

  const feats = auditList(
    "feat",
    compiledIndex.getAllCompiledFeatPrereqs(),
    (f) => f.uuid,
    (f) => f.name,
  );
  const traits = auditList(
    "trait",
    compiledIndex.getAllCompiledTraits(),
    (t) => t.uuid,
    (t) => t.name,
  );
  const racialTraits = auditList(
    "racial-trait",
    compiledIndex.getAllCompiledRacialTraits(),
    (rt) => rt.uuid,
    (rt) => rt.name,
  );
  const itemList = compiledIndex.getAllCompiledItemEntries();
  const itemNativeNamesByKind: Record<CompiledItemRuleEntry["kind"], Set<string>> = {
    item: buildCategoryNameSet(nativeSnapshots.values(), "item", [], "item"),
    buff: buildCategoryNameSet(nativeSnapshots.values(), "item", ["buffs", "pf-buffs"], "buff"),
    feat: buildCategoryNameSet(nativeSnapshots.values(), "item", ["feats", "pf-feats"], "feat"),
  };
  const itemCompanionNamesByKind: Record<CompiledItemRuleEntry["kind"], Set<string>> = {
    item: buildCategoryNameSet(companionSnapshots.values(), "item", [], "item"),
    buff: buildCategoryNameSet(companionSnapshots.values(), "item", ["buffs", "pf-buffs"], "buff"),
    feat: buildCategoryNameSet(companionSnapshots.values(), "item", ["feats", "pf-feats"], "feat"),
  };
  let itemNative = 0;
  let itemCompanion = 0;
  let itemSynthetic = 0;
  for (const it of itemList) {
    const result = classifyCompiledBinding(
      it.uuid,
      it.name,
      nativePackageName,
      nativeSnapshots,
      companionSnapshots,
      itemNativeNamesByKind[it.kind],
      itemCompanionNamesByKind[it.kind],
    );
    if (result.tier === "native") itemNative += 1;
    else if (result.tier === "companion") itemCompanion += 1;
    else itemSynthetic += 1;
    if (result.isMissingPfContent) missingPfContentBindings += 1;
  }
  const items: CompendiumCategoryAvailability = {
    total: itemList.length,
    native: itemNative,
    companion: itemCompanion,
    synthetic: itemSynthetic,
  };
  const spells = auditList(
    "spell",
    compiledIndex.getAllCompiledSpellEffectLinks(),
    (sp) => sp.uuid,
    (sp) => sp.name,
  );

  const totalBindings = feats.total + traits.total + racialTraits.total + items.total + spells.total;
  const nativeCount = feats.native + traits.native + racialTraits.native + items.native + spells.native;
  const companionCount = feats.companion + traits.companion + racialTraits.companion + items.companion + spells.companion;
  const syntheticCount = feats.synthetic + traits.synthetic + racialTraits.synthetic + items.synthetic + spells.synthetic;

  let status: CompendiumAvailabilityStatus;
  if (syntheticCount === 0 && companionCount === 0 && totalBindings > 0) {
    status = "full-native";
  } else if (companionCount > 0 && syntheticCount === 0) {
    status = "companion-assisted";
  } else {
    status = "synthetic-fallback-active";
  }

  const summary =
    `${nativeCount}/${totalBindings} native (pf1-next), ` +
    `${companionCount} companion, ${syntheticCount} synthetic fallback` +
    (missingPfContentBindings > 0
      ? ` (${missingPfContentBindings} missing pf-content bindings handled cleanly)`
      : "");

  return {
    totalBindings,
    nativeCount,
    companionCount,
    syntheticCount,
    missingPfContentBindings,
    loadedNativePacks: nativePacks.map((p) => p.collection).sort(),
    loadedCompanionPacks: companionPacks.map((p) => p.collection).sort(),
    pfContentActive,
    status,
    byCategory: {
      feats,
      traits,
      racialTraits,
      items,
      spells,
    },
    summary,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}
