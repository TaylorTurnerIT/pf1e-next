/**
 * End-to-End Live Foundry Actor Archetype Application Service (Phase 3 / Track A Step 7).
 *
 * Bridges PF1e-Next's 41 compiled archetypes (`CompiledRuleIndex` + `evaluateArchetypeReplacements`
 * mirroring Z3 axioms A_ARCH_01–A_ARCH_03) directly onto live Foundry VTT v14 `ActorPF` documents:
 * - Validates base class ownership, Unchained Monk compatibility, mutual-exclusion pairs,
 *   and feature-overlap conflicts BEFORE mutating any actor document.
 * - Non-destructively suppresses replaced base class features (`system.disabled = true` +
 *   `flags["pf1-next"].replacedByArchetype`) so user customizations are never lost on swap/rollback.
 * - Applies level-delay alterations (e.g. Cave Druid delaying Wild Shape L4 -> L6) and automatically
 *   unlocks delayed features + grants new archetype features on level-up (`syncActorArchetypesOnLevelChange`).
 * - Creates/removes `archetypeManaged` classFeat embedded items cleanly, persists a bounded rollback
 *   history (`max 5` snapshots), and auto-rolls back mid-transaction if any Foundry DB write fails!
 * - Zero hard Foundry globals so Vitest exercises the complete live-mutation & rollback lifecycle headlessly.
 */

import {
  normalizeClassTag,
  normalizeFeatureTag,
} from "../../engine/prerequisite-dag";
import {
  getDefaultCompiledRuleIndex,
  type CompiledArchetypeEntry,
  type CompiledRuleIndex,
} from "../../rules/compiled-index";
import {
  evaluateArchetypeReplacements,
  type ArchetypeConflict,
  type ClassFeatureDescriptor,
} from "../../rules/elements/archetype-replace";
import type { RulesetVariant } from "../../engine/types";
import { getActorLockKey, withActorLock } from "../actor-lock";

export interface LiveActorItemLike {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly system?: {
    readonly tag?: string;
    readonly subType?: string;
    readonly level?: number;
    readonly disabled?: boolean;
    readonly associations?: { readonly classes?: readonly string[] };
  };
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
  toObject?(): Record<string, unknown>;
}

export interface LiveActorLike {
  readonly id?: string;
  readonly uuid?: string;
  readonly name?: string;
  readonly isOwner?: boolean;
  readonly items?: Iterable<LiveActorItemLike> & { get?: (id: string) => LiveActorItemLike | undefined };
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
  getFlag?(scope: string, key: string): unknown;
  setFlag?(scope: string, key: string, value: unknown): Promise<unknown>;
  update?(data: Record<string, unknown>): Promise<unknown>;
  createEmbeddedDocuments?(
    type: string,
    data: Record<string, unknown>[],
    options?: Record<string, unknown>,
  ): Promise<readonly LiveActorItemLike[]>;
  updateEmbeddedDocuments?(type: string, data: Record<string, unknown>[]): Promise<unknown>;
  deleteEmbeddedDocuments?(type: string, ids: string[]): Promise<unknown>;
}

export interface ArchetypeValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly conflicts: readonly ArchetypeConflict[];
  readonly resolvedArchetypes: readonly CompiledArchetypeEntry[];
}

export interface ArchetypeApplyPlan {
  readonly validation: ArchetypeValidationResult;
  readonly targetArchetypeIds: readonly string[];
  readonly itemUpdates: readonly Record<string, unknown>[];
  readonly itemsToCreate: readonly Record<string, unknown>[];
  readonly itemIdsToDelete: readonly string[];
  readonly summary: {
    readonly suppressedCount: number;
    readonly restoredCount: number;
    readonly delayedCount: number;
    readonly createdCount: number;
    readonly deletedCount: number;
  };
}

export interface ArchetypeRollbackSnapshot {
  readonly snapshotId: string;
  readonly timestamp: number;
  readonly origin?: "user" | "level-sync";
  readonly previousArchetypeIds: readonly string[];
  readonly appliedArchetypeIds: readonly string[];
  readonly priorItemStates: readonly {
    readonly id: string;
    readonly itemType?: string;
    readonly disabled: boolean;
    readonly preArchetypeDisabled?: boolean | null;
    readonly replacedByArchetype: string | null;
    readonly replacedAtLevels?: readonly number[] | null;
    readonly alteredByArchetype: string | null;
    readonly delayedUntilLevel: number | null;
    readonly activeArchetypes?: readonly string[] | null;
  }[];
  readonly createdItemIds: readonly string[];
  readonly deletedItemData: readonly Record<string, unknown>[];
}

export interface ArchetypeApplyOutcome {
  readonly applied: boolean;
  readonly rolledBack: boolean;
  readonly errors: readonly string[];
  readonly snapshotId: string | null;
  readonly summary: ArchetypeApplyPlan["summary"];
}

const MAX_ARCHETYPE_HISTORY = 5;

function toTitleCaseFromTag(tag: string): string {
  const clean = tag.replace(/^class_feature:[^:]+:/i, "").replaceAll(/[_-]+/g, " ").trim();
  return clean
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function getActorItems(actor: LiveActorLike): LiveActorItemLike[] {
  return actor.items ? Array.from(actor.items) : [];
}

function canonicalClassTag(raw: string): string {
  const spaced = raw
    .replace(/^class:/i, "")
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
    .trim();
  const norm = normalizeClassTag(spaced);
  const compact = norm.replaceAll(/[-_\s]+/g, "_");
  if (compact === "monk_unchained" || compact === "unchained_monk") return "unchained-monk";
  if (compact === "barbarian_unchained" || compact === "unchained_barbarian") return "unchained-barbarian";
  if (compact === "rogue_unchained" || compact === "unchained_rogue") return "unchained-rogue";
  if (compact === "summoner_unchained" || compact === "unchained_summoner") return "unchained-summoner";
  return norm;
}

function getActorClassLevels(items: readonly LiveActorItemLike[]): Map<string, { item: LiveActorItemLike; level: number; tag: string }> {
  const map = new Map<string, { item: LiveActorItemLike; level: number; tag: string }>();
  for (const item of items) {
    if (item.type !== "class") continue;
    const rawTag = item.system?.tag || item.name;
    const normTag = canonicalClassTag(rawTag);
    const lvl = Math.max(0, Math.floor(Number(item.system?.level ?? 0)));
    map.set(normTag, { item, level: lvl, tag: normTag });
  }
  return map;
}

function toFeatureStem(raw: string): string {
  const afterColon = raw.includes(":") ? raw.slice(raw.lastIndexOf(":") + 1) : raw;
  return afterColon
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
}

function resolveItemFeatureTag(item: LiveActorItemLike): string {
  const flagTag = item.flags?.["pf1-next"]?.featureTag;
  if (typeof flagTag === "string" && flagTag.trim().length > 0) {
    return normalizeFeatureTag(flagTag);
  }
  const sysTag = item.system?.tag;
  if (typeof sysTag === "string" && sysTag.trim().length > 0) {
    return normalizeFeatureTag(toFeatureStem(sysTag));
  }
  return normalizeFeatureTag(toFeatureStem(item.name));
}

function getFeatureLookupKeys(rawTag: string, classTag?: string): string[] {
  const keys = new Set<string>();
  const norm = normalizeFeatureTag(rawTag);
  if (norm) keys.add(norm);
  const stem = toFeatureStem(rawTag);
  const normClass = classTag ? normalizeClassTag(classTag) : "";
  const stemVariants = [stem];
  if (stem.endsWith("s") && stem.length > 3) stemVariants.push(stem.slice(0, -1));
  else if (stem.length > 2) stemVariants.push(`${stem}s`);
  for (const sv of stemVariants) {
    if (!sv) continue;
    if (normClass) {
      keys.add(`class_feature:${normClass}:${sv}`);
      if (normClass === "unchained_monk" || normClass === "unchained-monk") {
        keys.add(`class_feature:monk:${sv}`);
      }
    }
    keys.add(sv);
  }
  return Array.from(keys);
}

function itemBelongsToBaseClass(
  item: LiveActorItemLike,
  baseClassTag: string,
  actorClassCount = 1,
): boolean {
  const normBase = canonicalClassTag(baseClassTag);
  const assoc = item.system?.associations?.classes;
  // Require class-feature provenance: ordinary feats (`subType === "feat"`) without class association
  // must NEVER be suppressed by archetype feature replacements!
  const subType = item.system?.subType;
  const rawFeatureFlag = typeof item.flags?.["pf1-next"]?.featureTag === "string"
    ? item.flags["pf1-next"].featureTag.trim()
    : "";
  const rawClassFlag = typeof item.flags?.["pf1-next"]?.classTag === "string"
    ? item.flags["pf1-next"].classTag.trim()
    : "";
  const hasFeatureFlag = rawFeatureFlag.length > 0;
  if (subType && subType !== "classFeat") return false;

  const matchesClass = (candidate: string): boolean => {
    const nc = canonicalClassTag(candidate);
    if (!nc) return false;
    return nc === normBase || (normBase === "monk" && nc.includes("monk"));
  };

  if (Array.isArray(assoc) && assoc.length > 0) {
    return assoc.some((c) => matchesClass(String(c)));
  }

  if (rawClassFlag) {
    return matchesClass(rawClassFlag);
  }
  const featurePrefixMatch = rawFeatureFlag.match(/^class_feature:([^:]+):/i);
  if (featurePrefixMatch?.[1]) {
    return matchesClass(featurePrefixMatch[1]);
  }
  // On multiclass actors, unassociated classFeat items lacking any class provenance must NOT
  // be suppressed by another class's archetype (prevents Rogue archetype suppressing Barbarian Trap Sense).
  if (actorClassCount > 1) {
    return false;
  }
  return subType === "classFeat" || hasFeatureFlag;
}

function getArchetypeMatchesForClass(
  arch: CompiledArchetypeEntry,
  classMap: Map<string, { item: LiveActorItemLike; level: number; tag: string }>,
): { matchedClassTag: string; level: number; classItem: LiveActorItemLike } | null {
  const baseTag = canonicalClassTag(arch.baseClassTag || arch.baseClass);
  const direct = classMap.get(baseTag);
  if (direct && direct.level > 0) {
    return { matchedClassTag: direct.tag, level: direct.level, classItem: direct.item };
  }
  // Handle Unchained Monk compatibility explicitly (A_ARCH_02), including shipped `monkUnchained` tag!
  if (baseTag === "monk") {
    const uMonk = classMap.get("unchained-monk") ?? classMap.get("unchained_monk") ?? classMap.get("monk-unchained");
    if (uMonk && uMonk.level > 0) {
      return { matchedClassTag: uMonk.tag, level: uMonk.level, classItem: uMonk.item };
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*  Validation & Pure Diff Planning                                           */
/* -------------------------------------------------------------------------- */

export function validateActorArchetypeSelection(
  actor: LiveActorLike,
  archetypeIds: readonly string[],
  options: {
    readonly index?: CompiledRuleIndex;
    readonly rulesetVariant?: RulesetVariant;
  } = {},
): ArchetypeValidationResult {
  const index = options.index ?? getDefaultCompiledRuleIndex();
  const rulesetVariant = options.rulesetVariant ?? "paizo_1pp";
  const items = getActorItems(actor);
  const classMap = getActorClassLevels(items);
  const uniqueIds = Array.from(new Set(archetypeIds.map((id) => id.trim()).filter(Boolean)));

  const errors: string[] = [];
  const resolvedArchetypes: CompiledArchetypeEntry[] = [];

  for (const id of uniqueIds) {
    const entry = index.getCompiledArchetype(id);
    if (!entry) {
      errors.push(`Unknown archetype '${id}' in compiled index.`);
      continue;
    }
    const match = getArchetypeMatchesForClass(entry, classMap);
    if (!match) {
      errors.push(`Archetype '${entry.name}' requires base class '${entry.baseClass}' on actor.`);
      continue;
    }
    // Check Unchained Monk compatibility (PU p. 14 fail-closed: requires explicit `unchainedMonkCompatible === true`)
    const isUnchainedMonk = match.matchedClassTag.includes("unchained") && match.matchedClassTag.includes("monk");
    if (isUnchainedMonk && entry.unchainedMonkCompatible !== true) {
      errors.push(`Archetype '${entry.name}' is not compatible with Unchained Monk.`);
      continue;
    }
    resolvedArchetypes.push(entry);
  }

  // Check explicit mutual exclusion pairs
  const resolvedIdSet = new Set(resolvedArchetypes.map((a) => a.archetypeId));
  for (const arch of resolvedArchetypes) {
    for (const excl of arch.mutuallyExclusiveWith ?? []) {
      if (resolvedIdSet.has(excl)) {
        const other = index.getCompiledArchetype(excl);
        errors.push(`Archetypes '${arch.name}' and '${other?.name ?? excl}' are mutually exclusive.`);
      }
    }
  }

  // Run evaluateArchetypeReplacements (A_ARCH_01-A_ARCH_03) for feature overlap detection
  const classLevelsRecord: Record<string, number> = {};
  for (const [k, v] of classMap.entries()) {
    classLevelsRecord[k] = v.level;
    if (k.includes("unchained") && k.includes("monk")) {
      classLevelsRecord.monk = Math.max(classLevelsRecord.monk ?? 0, v.level);
    }
  }
  const baseFeatures: ClassFeatureDescriptor[] = items
    .filter((i) => i.type === "feat" && i.flags?.["pf1-next"]?.archetypeManaged !== true)
    .map((i) => ({
      featureTag: resolveItemFeatureTag(i),
      classTag: normalizeClassTag(i.system?.associations?.classes?.[0] ?? ""),
      minLevel: 1,
    }));

  const evalRes = evaluateArchetypeReplacements(
    resolvedArchetypes.map((a) => a.rule),
    baseFeatures,
    classLevelsRecord,
    { options: new Set<string>(), values: new Map<string, number | string>() },
    rulesetVariant,
  );

  for (const c of evalRes.conflicts) {
    errors.push(
      `Archetype conflict on '${c.featureTag}': '${c.archetypeA}' and '${c.archetypeB}' both modify it (${c.reason}).`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    conflicts: evalRes.conflicts,
    resolvedArchetypes,
  };
}

export function computeActorArchetypePlan(
  actor: LiveActorLike,
  archetypeIds: readonly string[],
  options: {
    readonly index?: CompiledRuleIndex;
    readonly rulesetVariant?: RulesetVariant;
  } = {},
): ArchetypeApplyPlan {
  const validation = validateActorArchetypeSelection(actor, archetypeIds, options);
  const items = getActorItems(actor);
  const classMap = getActorClassLevels(items);
  const targetArchetypeIds = validation.resolvedArchetypes.map((a) => a.archetypeId);

  if (!validation.valid) {
    return {
      validation,
      targetArchetypeIds,
      itemUpdates: [],
      itemsToCreate: [],
      itemIdsToDelete: [],
      summary: { suppressedCount: 0, restoredCount: 0, delayedCount: 0, createdCount: 0, deletedCount: 0 },
    };
  }

  // Map replaced and altered feature tags across all validated archetypes (STRICTLY keyed by `baseClassTag::featureKey`!)
  interface ScopedReplacementInfo {
    readonly archetypeId: string;
    readonly baseClassTag: string;
    readonly atLevels?: readonly number[];
  }
  interface ScopedAlterationInfo {
    readonly archetypeId: string;
    readonly baseClassTag: string;
    readonly delayToLevel?: number;
    readonly classLevel: number;
    readonly replacedAtLevels?: readonly number[];
  }
  const replacedByScopedKey = new Map<string, ScopedReplacementInfo>();
  const alteredByScopedKey = new Map<string, ScopedAlterationInfo>();
  const desiredAddedFeatures = new Map<
    string,
    { archetype: CompiledArchetypeEntry; featureTag: string; unlockLevel: number; uuid: string; className: string }
  >();
  const archetypesByClassItemId = new Map<string, string[]>();
  const actorClassCount = classMap.size;

  const getScopedClassBuckets = (baseClassTag: string, matchedClassTag: string): string[] => {
    const buckets = new Set<string>([canonicalClassTag(baseClassTag), canonicalClassTag(matchedClassTag)]);
    if (buckets.has("unchained-monk")) buckets.add("monk");
    return Array.from(buckets).filter(Boolean);
  };

  for (const arch of validation.resolvedArchetypes) {
    const match = getArchetypeMatchesForClass(arch, classMap);
    if (!match) continue;
    const baseClassTag = normalizeClassTag(arch.baseClassTag || arch.baseClass);
    const scopedBuckets = getScopedClassBuckets(baseClassTag, match.matchedClassTag);
    const list = archetypesByClassItemId.get(match.classItem.id) ?? [];
    list.push(arch.archetypeId);
    archetypesByClassItemId.set(match.classItem.id, list);

    for (const rep of arch.rule.replaces) {
      const hasPartialLevels = Array.isArray(rep.atLevels) && rep.atLevels.length > 0;
      for (const k of getFeatureLookupKeys(rep.featureTag, baseClassTag)) {
        for (const clsBucket of scopedBuckets) {
          const scopedKey = `${clsBucket}::${k}`;
          if (hasPartialLevels) {
            // Partial replacement (e.g. Eldritch Guardian `bonus_feats` atLevels: [1, 2])
            // MUST NOT wipe the entire base feature item; record partial replaced levels!
            const existing = alteredByScopedKey.get(scopedKey);
            const mergedLevels = Array.from(
              new Set([...(existing?.replacedAtLevels ?? []), ...rep.atLevels!]),
            ).sort((a, b) => a - b);
            alteredByScopedKey.set(scopedKey, {
              archetypeId: arch.archetypeId,
              baseClassTag,
              classLevel: match.level,
              ...(existing?.delayToLevel !== undefined ? { delayToLevel: existing.delayToLevel } : {}),
              replacedAtLevels: mergedLevels,
            });
          } else {
            replacedByScopedKey.set(scopedKey, { archetypeId: arch.archetypeId, baseClassTag });
          }
        }
      }
    }
    for (const alt of arch.rule.alters) {
      for (const k of getFeatureLookupKeys(alt.featureTag, baseClassTag)) {
        for (const clsBucket of scopedBuckets) {
          const scopedKey = `${clsBucket}::${k}`;
          const existing = alteredByScopedKey.get(scopedKey);
          alteredByScopedKey.set(scopedKey, {
            archetypeId: arch.archetypeId,
            baseClassTag,
            ...(alt.delayToLevel !== undefined ? { delayToLevel: alt.delayToLevel } : {}),
            classLevel: match.level,
            ...(existing?.replacedAtLevels ? { replacedAtLevels: existing.replacedAtLevels } : {}),
          });
        }
      }
    }
    for (const add of arch.rule.adds) {
      if (add.level <= match.level) {
        const normF = normalizeFeatureTag(add.featureTag);
        const key = `${arch.archetypeId}::${normF}`;
        desiredAddedFeatures.set(key, {
          archetype: arch,
          featureTag: normF,
          unlockLevel: add.level,
          uuid: add.uuid,
          className: match.classItem.name,
        });
      }
    }
  }

  const itemUpdates: Record<string, unknown>[] = [];
  const itemIdsToDelete: string[] = [];
  const existingManagedKeys = new Set<string>();
  let suppressedCount = 0;
  let restoredCount = 0;
  let delayedCount = 0;

  // 1. Update class items with activeArchetypes metadata
  for (const { item: clsItem } of classMap.values()) {
    const nextArchIds = archetypesByClassItemId.get(clsItem.id) ?? [];
    const prevArchIds = Array.isArray(clsItem.flags?.["pf1-next"]?.activeArchetypes)
      ? (clsItem.flags!["pf1-next"]!.activeArchetypes as string[])
      : [];
    if (JSON.stringify(prevArchIds) !== JSON.stringify(nextArchIds)) {
      itemUpdates.push({
        _id: clsItem.id,
        "flags.pf1-next.activeArchetypes": nextArchIds,
      });
    }
  }

  // 2. Inspect existing feat / classFeat items
  for (const item of items) {
    if (item.type !== "feat") continue;
    const pf1Flags = item.flags?.["pf1-next"] ?? {};

    // 2a. Previously created archetypeManaged item: delete if archetype removed or level dropped below unlock
    if (pf1Flags.archetypeManaged === true) {
      const srcArch = String(pf1Flags.sourceArchetypeId ?? "");
      const normF = resolveItemFeatureTag(item);
      const key = `${srcArch}::${normF}`;
      if (desiredAddedFeatures.has(key)) {
        existingManagedKeys.add(key);
      } else {
        itemIdsToDelete.push(item.id);
      }
      continue;
    }

    // 2b. Base class feature: apply replacement suppression, partial atLevels alteration, level delay, or restoration (class-scoped!)
    const assocClasses = Array.isArray(item.system?.associations?.classes)
      ? item.system!.associations!.classes.map((c) => canonicalClassTag(String(c))).filter(Boolean)
      : [];
    const rawFlagClass = typeof pf1Flags.classTag === "string" ? canonicalClassTag(pf1Flags.classTag) : "";
    const rawFeatureFlag = typeof pf1Flags.featureTag === "string" ? pf1Flags.featureTag : "";
    const featureClassMatch = rawFeatureFlag.match(/^class_feature:([^:]+):/i);
    const inferredFeatureClass = featureClassMatch?.[1] ? canonicalClassTag(featureClassMatch[1]) : "";
    const candidateClasses = new Set<string>(assocClasses);
    if (rawFlagClass) candidateClasses.add(rawFlagClass);
    if (inferredFeatureClass) candidateClasses.add(inferredFeatureClass);
    if (candidateClasses.size === 0 && actorClassCount === 1) {
      for (const clsTag of classMap.keys()) candidateClasses.add(clsTag);
    }
    if (candidateClasses.has("unchained-monk")) candidateClasses.add("monk");

    const assocClass = assocClasses[0] ?? (inferredFeatureClass || rawFlagClass || undefined);
    const candidateKeys = new Set<string>();
    for (const rawCandidate of [item.flags?.["pf1-next"]?.featureTag, item.system?.tag, item.name]) {
      if (typeof rawCandidate === "string" && rawCandidate.trim().length > 0) {
        for (const k of getFeatureLookupKeys(rawCandidate, assocClass)) candidateKeys.add(k);
      }
    }
    let replacer: string | null = null;
    for (const clsBucket of candidateClasses) {
      for (const k of candidateKeys) {
        const hit = replacedByScopedKey.get(`${clsBucket}::${k}`);
        if (hit && itemBelongsToBaseClass(item, hit.baseClassTag, actorClassCount)) {
          replacer = hit.archetypeId;
          break;
        }
      }
      if (replacer) break;
    }
    let alterInfo: ScopedAlterationInfo | null = null;
    for (const clsBucket of candidateClasses) {
      for (const k of candidateKeys) {
        const hit = alteredByScopedKey.get(`${clsBucket}::${k}`);
        if (hit && itemBelongsToBaseClass(item, hit.baseClassTag, actorClassCount)) {
          alterInfo = hit;
          break;
        }
      }
      if (alterInfo) break;
    }
    // If a partial atLevels replacement targets a single level-specific item whose own unlockLevel/system.level
    // is explicitly in `replacedAtLevels`, suppress ONLY that level-specific item; never disable a multi-level
    // aggregate feature item (e.g. Fighter's single "Bonus Feats" item)!
    if (!replacer && alterInfo?.replacedAtLevels && alterInfo.replacedAtLevels.length > 0) {
      const itemSpecificLevel =
        typeof pf1Flags.unlockLevel === "number"
          ? pf1Flags.unlockLevel
          : (typeof item.system?.level === "number" && item.system.level > 0 ? item.system.level : null);
      if (itemSpecificLevel !== null && alterInfo.replacedAtLevels.includes(itemSpecificLevel)) {
        replacer = alterInfo.archetypeId;
      }
    }
    const wasReplaced = typeof pf1Flags.replacedByArchetype === "string" && pf1Flags.replacedByArchetype.length > 0;
    const wasDelayed = typeof pf1Flags.delayedUntilLevel === "number";
    const wasAltered = typeof pf1Flags.alteredByArchetype === "string" && pf1Flags.alteredByArchetype.length > 0;
    const hadReplacedAtLevels = Array.isArray(pf1Flags.replacedAtLevels) && pf1Flags.replacedAtLevels.length > 0;

    if (replacer) {
      if (!item.system?.disabled || pf1Flags.replacedByArchetype !== replacer) {
        const patch: Record<string, unknown> = {
          _id: item.id,
          "system.disabled": true,
          "flags.pf1-next.replacedByArchetype": replacer,
          "flags.pf1-next.-=delayedUntilLevel": null,
          "flags.pf1-next.-=alteredByArchetype": null,
          "flags.pf1-next.-=replacedAtLevels": null,
        };
        if (!wasReplaced && !wasDelayed && pf1Flags.preArchetypeDisabled === undefined) {
          patch["flags.pf1-next.preArchetypeDisabled"] = Boolean(item.system?.disabled);
        }
        itemUpdates.push(patch);
        suppressedCount += 1;
      }
    } else if (alterInfo) {
      const stillDelayed =
        alterInfo.delayToLevel !== undefined && alterInfo.classLevel < alterInfo.delayToLevel;
      const priorDisabled = typeof pf1Flags.preArchetypeDisabled === "boolean"
        ? pf1Flags.preArchetypeDisabled
        : Boolean(item.system?.disabled);
      const desiredDisabled = stillDelayed ? true : priorDisabled;
      const needsPreDisabledRecord = pf1Flags.preArchetypeDisabled === undefined;
      const nextPartialLevels = alterInfo.replacedAtLevels ? [...alterInfo.replacedAtLevels] : null;
      const prevPartialLevels = Array.isArray(pf1Flags.replacedAtLevels) ? pf1Flags.replacedAtLevels : null;
      const partialChanged = JSON.stringify(prevPartialLevels) !== JSON.stringify(nextPartialLevels);
      if (
        Boolean(item.system?.disabled) !== desiredDisabled
        || pf1Flags.alteredByArchetype !== alterInfo.archetypeId
        || needsPreDisabledRecord
        || partialChanged
        || (stillDelayed ? pf1Flags.delayedUntilLevel !== alterInfo.delayToLevel : wasDelayed)
      ) {
        const patch: Record<string, unknown> = {
          _id: item.id,
          "system.disabled": desiredDisabled,
          "flags.pf1-next.alteredByArchetype": alterInfo.archetypeId,
          "flags.pf1-next.-=replacedByArchetype": null,
        };
        if (needsPreDisabledRecord) {
          patch["flags.pf1-next.preArchetypeDisabled"] = Boolean(item.system?.disabled);
        }
        if (nextPartialLevels) {
          patch["flags.pf1-next.replacedAtLevels"] = nextPartialLevels;
        } else {
          patch["flags.pf1-next.-=replacedAtLevels"] = null;
        }
        if (stillDelayed) {
          patch["flags.pf1-next.delayedUntilLevel"] = alterInfo.delayToLevel;
          delayedCount += 1;
        } else {
          patch["flags.pf1-next.-=delayedUntilLevel"] = null;
          if (wasDelayed) restoredCount += 1;
        }
        itemUpdates.push(patch);
      }
    } else if (wasReplaced || wasDelayed || wasAltered || hadReplacedAtLevels) {
      // Archetype removed -> restore original base class feature AND its prior disabled state cleanly!
      const restoredDisabled = typeof pf1Flags.preArchetypeDisabled === "boolean"
        ? pf1Flags.preArchetypeDisabled
        : false;
      itemUpdates.push({
        _id: item.id,
        "system.disabled": restoredDisabled,
        "flags.pf1-next.-=replacedByArchetype": null,
        "flags.pf1-next.-=replacedAtLevels": null,
        "flags.pf1-next.-=alteredByArchetype": null,
        "flags.pf1-next.-=delayedUntilLevel": null,
        "flags.pf1-next.-=preArchetypeDisabled": null,
      });
      restoredCount += 1;
    }
  }

  // 3. Create missing unlocked archetype-added class features
  const itemsToCreate: Record<string, unknown>[] = [];
  for (const [key, spec] of desiredAddedFeatures.entries()) {
    if (existingManagedKeys.has(key)) continue;
    itemsToCreate.push({
      name: toTitleCaseFromTag(spec.featureTag),
      type: "feat",
      system: {
        subType: "classFeat",
        tag: spec.featureTag,
        associations: { classes: [spec.className] },
        description: {
          value: `<p>Granted by <strong>${spec.archetype.name}</strong> (${spec.archetype.baseClass}) at level ${spec.unlockLevel}.</p>`,
        },
      },
      flags: {
        "pf1-next": {
          archetypeManaged: true,
          sourceArchetypeId: spec.archetype.archetypeId,
          featureTag: spec.featureTag,
          unlockLevel: spec.unlockLevel,
          sourceUuid: spec.uuid,
          original_book_verified: false,
        },
      },
    });
  }

  return {
    validation,
    targetArchetypeIds,
    itemUpdates,
    itemsToCreate,
    itemIdsToDelete,
    summary: {
      suppressedCount,
      restoredCount,
      delayedCount,
      createdCount: itemsToCreate.length,
      deletedCount: itemIdsToDelete.length,
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Transactional Application, Level-Up Sync & Atomic Rollback                */
/* -------------------------------------------------------------------------- */

async function hydrateArchetypeItemsFromUuid(
  drafts: readonly Record<string, unknown>[],
  cloneRecord: (obj: unknown) => Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  const fromUuidFn = (globalThis as {
    fromUuid?: (uuid: string) => Promise<{ toObject?: () => Record<string, unknown> } | null>;
  }).fromUuid;
  const resolvedItemsToCreate: Record<string, unknown>[] = [];
  for (const draft of drafts) {
    const pf1DraftFlags = ((draft.flags as Record<string, Record<string, unknown>> | undefined)?.["pf1-next"] ?? {});
    const sourceUuid = typeof pf1DraftFlags.sourceUuid === "string" && pf1DraftFlags.sourceUuid.length > 0
      ? pf1DraftFlags.sourceUuid
      : null;
    let merged = draft;
    if (sourceUuid && typeof fromUuidFn === "function") {
      try {
        const srcDoc = await fromUuidFn(sourceUuid);
        if (srcDoc && typeof srcDoc.toObject === "function") {
          const srcObj = cloneRecord(srcDoc.toObject());
          delete srcObj._id;
          const srcFlags = (srcObj.flags && typeof srcObj.flags === "object" ? srcObj.flags : {}) as Record<string, unknown>;
          merged = {
            ...srcObj,
            flags: {
              ...srcFlags,
              "pf1-next": {
                ...(typeof srcFlags["pf1-next"] === "object" && srcFlags["pf1-next"] !== null
                  ? (srcFlags["pf1-next"] as Record<string, unknown>)
                  : {}),
                ...pf1DraftFlags,
              },
            },
          };
        }
      } catch {
        // Fall back cleanly to structured compiled-index feature record
      }
    }
    resolvedItemsToCreate.push(merged);
  }
  return resolvedItemsToCreate;
}

export async function applyArchetypesToLiveActor(
  actor: LiveActorLike,
  archetypeIds: readonly string[],
  options: {
    readonly index?: CompiledRuleIndex;
    readonly rulesetVariant?: RulesetVariant;
    readonly origin?: "user" | "level-sync";
  } = {},
): Promise<ArchetypeApplyOutcome> {
  if (!actor || actor.isOwner === false) {
    return {
      applied: false,
      rolledBack: false,
      errors: ["Only the GM or actor owner can apply archetypes."],
      snapshotId: null,
      summary: { suppressedCount: 0, restoredCount: 0, delayedCount: 0, createdCount: 0, deletedCount: 0 },
    };
  }

  return withActorLock(getActorLockKey(actor), async () => {
    const plan = computeActorArchetypePlan(actor, archetypeIds, options);
    if (!plan.validation.valid) {
      return {
        applied: false,
        rolledBack: false,
        errors: plan.validation.errors,
        snapshotId: null,
        summary: plan.summary,
      };
    }

    const items = getActorItems(actor);
    const itemsById = new Map(items.map((i) => [i.id, i]));
    const rawPrevIds = typeof actor.getFlag === "function"
      ? actor.getFlag("pf1-next", "activeArchetypeIds")
      : actor.flags?.["pf1-next"]?.activeArchetypeIds;
    const previousArchetypeIds = Array.isArray(rawPrevIds) ? (rawPrevIds as string[]) : [];

    // Short-circuit clean no-op reconciliations so level-ups with no archetype delta do not bloat rollback history
    if (
      plan.itemUpdates.length === 0
      && plan.itemsToCreate.length === 0
      && plan.itemIdsToDelete.length === 0
      && JSON.stringify(previousArchetypeIds) === JSON.stringify(plan.targetArchetypeIds)
    ) {
      return {
        applied: true,
        rolledBack: false,
        errors: [],
        snapshotId: null,
        summary: plan.summary,
      };
    }

    // Capture exact full pre-mutation state (including class `activeArchetypes` and full deleted document sources with `_id`)
    const priorItemStates = plan.itemUpdates
      .map((u) => {
        const id = String(u._id ?? "");
        const orig = itemsById.get(id);
        if (!orig) return null;
        const pf1Flags = orig.flags?.["pf1-next"] ?? {};
        return {
          id,
          itemType: orig.type,
          disabled: Boolean(orig.system?.disabled),
          preArchetypeDisabled: typeof pf1Flags.preArchetypeDisabled === "boolean" ? pf1Flags.preArchetypeDisabled : null,
          replacedByArchetype: typeof pf1Flags.replacedByArchetype === "string" ? pf1Flags.replacedByArchetype : null,
          replacedAtLevels: Array.isArray(pf1Flags.replacedAtLevels) ? [...(pf1Flags.replacedAtLevels as number[])] : null,
          alteredByArchetype: typeof pf1Flags.alteredByArchetype === "string" ? pf1Flags.alteredByArchetype : null,
          delayedUntilLevel: typeof pf1Flags.delayedUntilLevel === "number" ? pf1Flags.delayedUntilLevel : null,
          activeArchetypes: Array.isArray(pf1Flags.activeArchetypes)
            ? [...(pf1Flags.activeArchetypes as string[])]
            : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const cloneRecord = (obj: unknown): Record<string, unknown> => {
      try {
        return structuredClone(obj) as Record<string, unknown>;
      } catch {
        return JSON.parse(JSON.stringify(obj ?? {})) as Record<string, unknown>;
      }
    };

    const deletedItemData: Record<string, unknown>[] = plan.itemIdsToDelete
      .map((id) => itemsById.get(id))
      .filter((i): i is LiveActorItemLike => Boolean(i))
      .map((i) => {
        if (typeof i.toObject === "function") {
          const full = cloneRecord(i.toObject());
          full._id = i.id;
          return full;
        }
        return {
          _id: i.id,
          name: i.name,
          type: i.type,
          system: cloneRecord(i.system ?? {}),
          flags: cloneRecord(i.flags ?? {}),
        };
      });

    // Hydrate newly created archetype features from actual compendium document source when UUID resolves via Foundry `fromUuid`
    const resolvedItemsToCreate = await hydrateArchetypeItemsFromUuid(plan.itemsToCreate, cloneRecord);

    const buildRevertPatch = (st: ArchetypeRollbackSnapshot["priorItemStates"][number]): Record<string, unknown> => {
      if (st.itemType === "class") {
        return st.activeArchetypes === null || st.activeArchetypes === undefined
          ? { _id: st.id, "flags.pf1-next.-=activeArchetypes": null }
          : { _id: st.id, "flags.pf1-next.activeArchetypes": [...st.activeArchetypes] };
      }
      const patch: Record<string, unknown> = {
        _id: st.id,
        "system.disabled": st.disabled,
      };
      if (st.replacedByArchetype === null) patch["flags.pf1-next.-=replacedByArchetype"] = null;
      else patch["flags.pf1-next.replacedByArchetype"] = st.replacedByArchetype;
      if (!st.replacedAtLevels) patch["flags.pf1-next.-=replacedAtLevels"] = null;
      else patch["flags.pf1-next.replacedAtLevels"] = [...st.replacedAtLevels];
      if (st.alteredByArchetype === null) patch["flags.pf1-next.-=alteredByArchetype"] = null;
      else patch["flags.pf1-next.alteredByArchetype"] = st.alteredByArchetype;
      if (st.delayedUntilLevel === null) patch["flags.pf1-next.-=delayedUntilLevel"] = null;
      else patch["flags.pf1-next.delayedUntilLevel"] = st.delayedUntilLevel;
      if (st.preArchetypeDisabled === null || st.preArchetypeDisabled === undefined) {
        patch["flags.pf1-next.-=preArchetypeDisabled"] = null;
      } else {
        patch["flags.pf1-next.preArchetypeDisabled"] = st.preArchetypeDisabled;
      }
      return patch;
    };

    const createdItemIds: string[] = [];
    let didUpdate = false;
    let didDelete = false;

    try {
      if (plan.itemUpdates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
        await actor.updateEmbeddedDocuments("Item", [...plan.itemUpdates]);
        didUpdate = true;
      }
      if (resolvedItemsToCreate.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
        const created = await actor.createEmbeddedDocuments("Item", resolvedItemsToCreate);
        for (const c of created ?? []) {
          if (c?.id) createdItemIds.push(c.id);
        }
      }
      if (plan.itemIdsToDelete.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
        await actor.deleteEmbeddedDocuments("Item", [...plan.itemIdsToDelete]);
        didDelete = true;
      }

      const isLevelSync = options.origin === "level-sync";
      const snapshotId = isLevelSync ? null : `arch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const rawHist = typeof actor.getFlag === "function"
        ? actor.getFlag("pf1-next", "archetypeHistory")
        : actor.flags?.["pf1-next"]?.archetypeHistory;
      const history = Array.isArray(rawHist) ? [...(rawHist as ArchetypeRollbackSnapshot[])] : [];

      if (isLevelSync) {
        // Level-up sync must NOT mutate or hijack the user's "Undo Last Archetype" snapshots!
        // Archetype-managed items are tagged with `sourceArchetypeId` and reconciled by active archetype set on rollback.
      } else if (snapshotId) {
        const snapshot: ArchetypeRollbackSnapshot = {
          snapshotId,
          timestamp: Date.now(),
          origin: "user",
          previousArchetypeIds,
          appliedArchetypeIds: [...plan.targetArchetypeIds],
          priorItemStates,
          createdItemIds,
          deletedItemData,
        };
        history.push(snapshot);
        while (history.length > MAX_ARCHETYPE_HISTORY) history.shift();
      }

      if (typeof actor.update === "function") {
        await actor.update({
          "flags.pf1-next.activeArchetypeIds": [...plan.targetArchetypeIds],
          "flags.pf1-next.archetypeHistory": history,
        });
      } else if (typeof actor.setFlag === "function") {
        await actor.setFlag("pf1-next", "activeArchetypeIds", [...plan.targetArchetypeIds]);
        await actor.setFlag("pf1-next", "archetypeHistory", history);
      }

      return {
        applied: true,
        rolledBack: false,
        errors: [],
        snapshotId,
        summary: plan.summary,
      };
    } catch (err) {
      // Atomic rollback on partial write failure — track EVERY compensation step honestly!
      const rollbackErrors: string[] = [];
      if (createdItemIds.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
        try {
          const curIds = new Set(getActorItems(actor).map((i) => i.id));
          const toDel = createdItemIds.filter((id) => curIds.has(id));
          if (toDel.length > 0) {
            await actor.deleteEmbeddedDocuments("Item", toDel);
          }
        } catch (rbErr) {
          rollbackErrors.push(`delete created items failed: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
        }
      }
      if (didDelete && deletedItemData.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
        try {
          const curIds = new Set(getActorItems(actor).map((i) => i.id));
          const missingDeleted = deletedItemData.filter((d) => {
            const did = typeof d._id === "string" ? d._id : "";
            return !did || !curIds.has(did);
          });
          if (missingDeleted.length > 0) {
            await actor.createEmbeddedDocuments("Item", missingDeleted, { keepId: true });
          }
        } catch (rbErr) {
          rollbackErrors.push(`recreate deleted items failed: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
        }
      }
      if (didUpdate && priorItemStates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
        try {
          const curIds = new Set(getActorItems(actor).map((i) => i.id));
          const validReverts = priorItemStates.filter((st) => curIds.has(st.id)).map(buildRevertPatch);
          if (validReverts.length > 0) {
            await actor.updateEmbeddedDocuments("Item", validReverts);
          }
        } catch (rbErr) {
          rollbackErrors.push(`revert updated items failed: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
        }
      }
      if (typeof actor.setFlag === "function") {
        try {
          await actor.setFlag("pf1-next", "activeArchetypeIds", previousArchetypeIds);
        } catch (rbErr) {
          rollbackErrors.push(`restore activeArchetypeIds failed: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
        }
      }
      const msg = err instanceof Error ? err.message : String(err);
      const fullyRolledBack = rollbackErrors.length === 0;
      return {
        applied: false,
        rolledBack: fullyRolledBack,
        errors: fullyRolledBack
          ? [`Archetype application rolled back after DB error: ${msg}`]
          : [`Archetype application failed (${msg}) and rollback was incomplete: ${rollbackErrors.join("; ")}`],
        snapshotId: null,
        summary: plan.summary,
      };
    }
  });
}

/**
 * Roll back the most recent user archetype application snapshot on a live actor transactionally,
 * checking latest-state consistency, safely retrying after partial failures (idempotent `_id` restore),
 * and committing `activeArchetypeIds` + `archetypeHistory` together.
 */
export async function rollbackLastArchetypeApplication(
  actor: LiveActorLike,
  snapshotId?: string,
  options: { readonly index?: CompiledRuleIndex; readonly rulesetVariant?: RulesetVariant } = {},
): Promise<{ readonly restored: boolean; readonly error?: string }> {
  if (!actor || actor.isOwner === false) {
    return { restored: false, error: "Only the GM or actor owner can roll back archetypes." };
  }
  return withActorLock(getActorLockKey(actor), async () => {
    const rawHist = typeof actor.getFlag === "function"
      ? actor.getFlag("pf1-next", "archetypeHistory")
      : actor.flags?.["pf1-next"]?.archetypeHistory;
    const history = Array.isArray(rawHist) ? [...(rawHist as ArchetypeRollbackSnapshot[])] : [];
    const userIndices = history
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.origin !== "level-sync")
      .map(({ i }) => i);
    if (userIndices.length === 0) {
      return { restored: false, error: "No archetype rollback snapshot available." };
    }
    const latestUserIdx = userIndices[userIndices.length - 1]!;
    const idx = snapshotId ? history.findIndex((s) => s.snapshotId === snapshotId) : latestUserIdx;
    if (idx === -1) {
      return { restored: false, error: `Snapshot '${snapshotId}' not found.` };
    }
    if (idx !== latestUserIdx) {
      return { restored: false, error: "Only the latest archetype snapshot can be rolled back safely." };
    }
    const snap = history[idx]!;
    const rawCurIds = typeof actor.getFlag === "function"
      ? actor.getFlag("pf1-next", "activeArchetypeIds")
      : actor.flags?.["pf1-next"]?.activeArchetypeIds;
    const curIds = Array.isArray(rawCurIds) ? (rawCurIds as string[]) : [];
    const curItems = getActorItems(actor);
    const existingIds = new Set(curItems.map((i) => i.id));
    const matchesApplied = JSON.stringify(curIds) === JSON.stringify(snap.appliedArchetypeIds);
    // Allow idempotent retry if a previous rollback attempt already wrote `previousArchetypeIds` before failing on `archetypeHistory`
    const matchesRetryPartial = JSON.stringify(curIds) === JSON.stringify(snap.previousArchetypeIds);
    if (!matchesApplied && !matchesRetryPartial) {
      return { restored: false, error: "Archetype state changed after this snapshot; rollback aborted to prevent corruption." };
    }
    // Verify affected prior items still exist on the actor when starting from applied state
    if (matchesApplied) {
      const missingPrior = snap.priorItemStates.filter((st) => !existingIds.has(st.id));
      if (missingPrior.length > 0 && missingPrior.length === snap.priorItemStates.length && snap.createdItemIds.every((id) => !existingIds.has(id))) {
        return { restored: false, error: "Affected actor items were removed after this snapshot; rollback aborted." };
      }
    }

    const retainedArchSet = new Set(snap.previousArchetypeIds);
    const removedArchSet = new Set(snap.appliedArchetypeIds.filter((id) => !retainedArchSet.has(id)));
    const curItemsById = new Map(curItems.map((i) => [i.id, i]));

    const errors: string[] = [];
    if (typeof actor.deleteEmbeddedDocuments === "function") {
      // Delete items created by the rolled-back snapshot (never deleting items belonging to a retained archetype!)
      // PLUS any level-synced archetypeManaged items owned by removed archetypes.
      const deleteIdSet = new Set<string>();
      for (const id of snap.createdItemIds) {
        if (!existingIds.has(id)) continue;
        const item = curItemsById.get(id);
        const srcArch = typeof item?.flags?.["pf1-next"]?.sourceArchetypeId === "string"
          ? String(item.flags["pf1-next"].sourceArchetypeId)
          : null;
        if (srcArch && retainedArchSet.has(srcArch)) continue;
        deleteIdSet.add(id);
      }
      for (const item of curItems) {
        const pf1Flags = item.flags?.["pf1-next"];
        if (pf1Flags?.archetypeManaged === true && typeof pf1Flags.sourceArchetypeId === "string") {
          if (removedArchSet.has(pf1Flags.sourceArchetypeId) && existingIds.has(item.id)) {
            deleteIdSet.add(item.id);
          }
        }
      }
      const toDelete = Array.from(deleteIdSet);
      if (toDelete.length > 0) {
        try {
          await actor.deleteEmbeddedDocuments("Item", toDelete);
          for (const id of toDelete) existingIds.delete(id);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }
    if (errors.length === 0 && snap.deletedItemData.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
      // Idempotent retry: skip items whose original `_id` was already recreated on an earlier attempt!
      const missingDeleted = snap.deletedItemData.filter((d) => {
        const did = typeof d._id === "string" ? d._id : "";
        return !did || !existingIds.has(did);
      });
      if (missingDeleted.length > 0) {
        try {
          await actor.createEmbeddedDocuments("Item", [...missingDeleted], { keepId: true });
          for (const d of missingDeleted) {
            if (typeof d._id === "string") existingIds.add(d._id);
          }
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }
    if (errors.length === 0 && snap.priorItemStates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
      const revertUpdates = snap.priorItemStates
        .filter((st) => existingIds.has(st.id))
        .map((st) => {
          if (st.itemType === "class") {
            return st.activeArchetypes === null || st.activeArchetypes === undefined
              ? { _id: st.id, "flags.pf1-next.-=activeArchetypes": null }
              : { _id: st.id, "flags.pf1-next.activeArchetypes": [...st.activeArchetypes] };
          }
          const patch: Record<string, unknown> = {
            _id: st.id,
            "system.disabled": st.disabled,
          };
          if (st.replacedByArchetype === null) patch["flags.pf1-next.-=replacedByArchetype"] = null;
          else patch["flags.pf1-next.replacedByArchetype"] = st.replacedByArchetype;
          if (!st.replacedAtLevels) patch["flags.pf1-next.-=replacedAtLevels"] = null;
          else patch["flags.pf1-next.replacedAtLevels"] = [...st.replacedAtLevels];
          if (st.alteredByArchetype === null) patch["flags.pf1-next.-=alteredByArchetype"] = null;
          else patch["flags.pf1-next.alteredByArchetype"] = st.alteredByArchetype;
          if (st.delayedUntilLevel === null) patch["flags.pf1-next.-=delayedUntilLevel"] = null;
          else patch["flags.pf1-next.delayedUntilLevel"] = st.delayedUntilLevel;
          if (st.preArchetypeDisabled === null || st.preArchetypeDisabled === undefined) {
            patch["flags.pf1-next.-=preArchetypeDisabled"] = null;
          } else {
            patch["flags.pf1-next.preArchetypeDisabled"] = st.preArchetypeDisabled;
          }
          return patch;
        });
      if (revertUpdates.length > 0) {
        try {
          await actor.updateEmbeddedDocuments("Item", revertUpdates);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }

    if (errors.length > 0) {
      return { restored: false, error: `Archetype rollback encountered errors: ${errors.join("; ")}` };
    }

    // Reconcile the restored archetype set at the actor's CURRENT class level so retained archetypes
    // (e.g., Archetype A after rolling back B following a level-up) keep every level-unlocked feature!
    if (snap.previousArchetypeIds.length > 0) {
      const reconcilePlan = computeActorArchetypePlan(actor, snap.previousArchetypeIds, options);
      if (reconcilePlan.validation.valid) {
        try {
          if (reconcilePlan.itemUpdates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
            await actor.updateEmbeddedDocuments("Item", [...reconcilePlan.itemUpdates]);
          }
          if (reconcilePlan.itemsToCreate.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
            const cloneRec = (obj: unknown): Record<string, unknown> => {
              try {
                return structuredClone(obj) as Record<string, unknown>;
              } catch {
                return JSON.parse(JSON.stringify(obj ?? {})) as Record<string, unknown>;
              }
            };
            const hydratedReconcile = await hydrateArchetypeItemsFromUuid(reconcilePlan.itemsToCreate, cloneRec);
            await actor.createEmbeddedDocuments("Item", hydratedReconcile);
          }
          if (reconcilePlan.itemIdsToDelete.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
            await actor.deleteEmbeddedDocuments("Item", [...reconcilePlan.itemIdsToDelete]);
          }
        } catch (err) {
          return {
            restored: false,
            error: `Archetype rollback reconciliation failed: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      }
    }

    // Remove the rolled-back user snapshot AND any trailing legacy level-sync entries cleanly
    history.splice(idx);
    try {
      if (typeof actor.update === "function") {
        await actor.update({
          "flags.pf1-next.activeArchetypeIds": [...snap.previousArchetypeIds],
          "flags.pf1-next.archetypeHistory": history,
        });
      } else if (typeof actor.setFlag === "function") {
        await actor.setFlag("pf1-next", "activeArchetypeIds", [...snap.previousArchetypeIds]);
        await actor.setFlag("pf1-next", "archetypeHistory", history);
      }
    } catch (err) {
      return { restored: false, error: `Archetype rollback flag commit failed: ${err instanceof Error ? err.message : String(err)}` };
    }
    return { restored: true };
  });
}

/**
 * Automatically reconcile delayed/unlocked archetype features whenever a class item's level changes!
 * Tagged `origin: "level-sync"` so level-up unlocks never pollute or hijack user Undo history.
 */
export async function syncActorArchetypesOnLevelChange(
  actor: LiveActorLike,
  options: { readonly index?: CompiledRuleIndex; readonly rulesetVariant?: RulesetVariant } = {},
): Promise<ArchetypeApplyOutcome | null> {
  if (!actor || actor.isOwner === false) return null;
  const rawActive = typeof actor.getFlag === "function"
    ? actor.getFlag("pf1-next", "activeArchetypeIds")
    : actor.flags?.["pf1-next"]?.activeArchetypeIds;
  const activeIds = Array.isArray(rawActive) ? (rawActive as string[]).filter(Boolean) : [];
  if (activeIds.length === 0) return null;
  return applyArchetypesToLiveActor(actor, activeIds, { ...options, origin: "level-sync" });
}
