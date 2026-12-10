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
  createEmbeddedDocuments?(type: string, data: Record<string, unknown>[]): Promise<readonly LiveActorItemLike[]>;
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
  readonly previousArchetypeIds: readonly string[];
  readonly appliedArchetypeIds: readonly string[];
  readonly priorItemStates: readonly {
    readonly id: string;
    readonly disabled: boolean;
    readonly replacedByArchetype: string | null;
    readonly alteredByArchetype: string | null;
    readonly delayedUntilLevel: number | null;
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

function getActorClassLevels(items: readonly LiveActorItemLike[]): Map<string, { item: LiveActorItemLike; level: number; tag: string }> {
  const map = new Map<string, { item: LiveActorItemLike; level: number; tag: string }>();
  for (const item of items) {
    if (item.type !== "class") continue;
    const rawTag = item.system?.tag || item.name;
    const normTag = normalizeClassTag(rawTag);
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

function itemBelongsToBaseClass(item: LiveActorItemLike, baseClassTag: string): boolean {
  const normBase = normalizeClassTag(baseClassTag);
  const assoc = item.system?.associations?.classes;
  if (!Array.isArray(assoc) || assoc.length === 0) return true;
  return assoc.some((c) => {
    const nc = normalizeClassTag(String(c));
    return nc === normBase || (normBase === "monk" && nc.includes("monk"));
  });
}

function getArchetypeMatchesForClass(
  arch: CompiledArchetypeEntry,
  classMap: Map<string, { item: LiveActorItemLike; level: number; tag: string }>,
): { matchedClassTag: string; level: number; classItem: LiveActorItemLike } | null {
  const baseTag = normalizeClassTag(arch.baseClassTag || arch.baseClass);
  const direct = classMap.get(baseTag);
  if (direct && direct.level > 0) {
    return { matchedClassTag: direct.tag, level: direct.level, classItem: direct.item };
  }
  // Handle Unchained Monk compatibility explicitly (A_ARCH_02)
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
    // Check Unchained Monk incompatibility (e.g. Zen Archer blocked on Unchained Monk; Scaled Fist allowed)
    const isUnchainedMonk = match.matchedClassTag.includes("unchained") && match.matchedClassTag.includes("monk");
    if (isUnchainedMonk && entry.unchainedMonkCompatible === false) {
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

  // Map replaced and altered feature tags across all validated archetypes (scoped by baseClassTag!)
  const replacedByTag = new Map<string, { archetypeId: string; baseClassTag: string }>();
  const alteredByTag = new Map<string, { archetypeId: string; baseClassTag: string; delayToLevel?: number; classLevel: number }>();
  const desiredAddedFeatures = new Map<
    string,
    { archetype: CompiledArchetypeEntry; featureTag: string; unlockLevel: number; uuid: string; className: string }
  >();
  const archetypesByClassItemId = new Map<string, string[]>();

  for (const arch of validation.resolvedArchetypes) {
    const match = getArchetypeMatchesForClass(arch, classMap);
    if (!match) continue;
    const baseClassTag = normalizeClassTag(arch.baseClassTag || arch.baseClass);
    const list = archetypesByClassItemId.get(match.classItem.id) ?? [];
    list.push(arch.archetypeId);
    archetypesByClassItemId.set(match.classItem.id, list);

    for (const rep of arch.rule.replaces) {
      for (const k of getFeatureLookupKeys(rep.featureTag, baseClassTag)) {
        replacedByTag.set(k, { archetypeId: arch.archetypeId, baseClassTag });
      }
    }
    for (const alt of arch.rule.alters) {
      for (const k of getFeatureLookupKeys(alt.featureTag, baseClassTag)) {
        alteredByTag.set(k, {
          archetypeId: arch.archetypeId,
          baseClassTag,
          delayToLevel: alt.delayToLevel,
          classLevel: match.level,
        });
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

    // 2b. Base class feature: apply replacement suppression, level delay, or restoration (class-scoped!)
    const assocClass = item.system?.associations?.classes?.[0];
    const candidateKeys = new Set<string>();
    for (const rawCandidate of [item.flags?.["pf1-next"]?.featureTag, item.system?.tag, item.name]) {
      if (typeof rawCandidate === "string" && rawCandidate.trim().length > 0) {
        for (const k of getFeatureLookupKeys(rawCandidate, assocClass)) candidateKeys.add(k);
      }
    }
    let replacer: string | null = null;
    for (const k of candidateKeys) {
      const hit = replacedByTag.get(k);
      if (hit && itemBelongsToBaseClass(item, hit.baseClassTag)) {
        replacer = hit.archetypeId;
        break;
      }
    }
    let alterInfo: { archetypeId: string; baseClassTag: string; delayToLevel?: number; classLevel: number } | null = null;
    for (const k of candidateKeys) {
      const hit = alteredByTag.get(k);
      if (hit && itemBelongsToBaseClass(item, hit.baseClassTag)) {
        alterInfo = hit;
        break;
      }
    }
    const wasReplaced = typeof pf1Flags.replacedByArchetype === "string" && pf1Flags.replacedByArchetype.length > 0;
    const wasDelayed = typeof pf1Flags.delayedUntilLevel === "number";
    const wasAltered = typeof pf1Flags.alteredByArchetype === "string" && pf1Flags.alteredByArchetype.length > 0;

    if (replacer) {
      if (!item.system?.disabled || pf1Flags.replacedByArchetype !== replacer) {
        itemUpdates.push({
          _id: item.id,
          "system.disabled": true,
          "flags.pf1-next.replacedByArchetype": replacer,
          "flags.pf1-next.-=delayedUntilLevel": null,
          "flags.pf1-next.-=alteredByArchetype": null,
        });
        suppressedCount += 1;
      }
    } else if (alterInfo) {
      const stillDelayed =
        alterInfo.delayToLevel !== undefined && alterInfo.classLevel < alterInfo.delayToLevel;
      const desiredDisabled = stillDelayed;
      if (
        Boolean(item.system?.disabled) !== desiredDisabled
        || pf1Flags.alteredByArchetype !== alterInfo.archetypeId
        || (stillDelayed ? pf1Flags.delayedUntilLevel !== alterInfo.delayToLevel : wasDelayed)
      ) {
        const patch: Record<string, unknown> = {
          _id: item.id,
          "system.disabled": desiredDisabled,
          "flags.pf1-next.alteredByArchetype": alterInfo.archetypeId,
          "flags.pf1-next.-=replacedByArchetype": null,
        };
        if (stillDelayed) {
          patch["flags.pf1-next.delayedUntilLevel"] = alterInfo.delayToLevel;
          delayedCount += 1;
        } else {
          patch["flags.pf1-next.-=delayedUntilLevel"] = null;
          if (wasDelayed) restoredCount += 1;
        }
        itemUpdates.push(patch);
      }
    } else if (wasReplaced || wasDelayed || wasAltered) {
      // Archetype removed -> restore original base class feature cleanly!
      itemUpdates.push({
        _id: item.id,
        "system.disabled": false,
        "flags.pf1-next.-=replacedByArchetype": null,
        "flags.pf1-next.-=alteredByArchetype": null,
        "flags.pf1-next.-=delayedUntilLevel": null,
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

export async function applyArchetypesToLiveActor(
  actor: LiveActorLike,
  archetypeIds: readonly string[],
  options: {
    readonly index?: CompiledRuleIndex;
    readonly rulesetVariant?: RulesetVariant;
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

    // Capture full pre-mutation state for atomic rollback on failure or user Undo
    const priorItemStates = plan.itemUpdates
      .map((u) => {
        const id = String(u._id ?? "");
        const orig = itemsById.get(id);
        if (!orig) return null;
        const pf1Flags = orig.flags?.["pf1-next"] ?? {};
        return {
          id,
          disabled: Boolean(orig.system?.disabled),
          replacedByArchetype: typeof pf1Flags.replacedByArchetype === "string" ? pf1Flags.replacedByArchetype : null,
          alteredByArchetype: typeof pf1Flags.alteredByArchetype === "string" ? pf1Flags.alteredByArchetype : null,
          delayedUntilLevel: typeof pf1Flags.delayedUntilLevel === "number" ? pf1Flags.delayedUntilLevel : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const deletedItemData: Record<string, unknown>[] = plan.itemIdsToDelete
      .map((id) => itemsById.get(id))
      .filter((i): i is LiveActorItemLike => Boolean(i))
      .map((i) => ({
        name: i.name,
        type: i.type,
        system: i.system ? { ...i.system } : {},
        flags: i.flags ? { ...i.flags } : {},
      }));

    const createdItemIds: string[] = [];
    let didUpdate = false;
    let didDelete = false;

    try {
      if (plan.itemUpdates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
        await actor.updateEmbeddedDocuments("Item", [...plan.itemUpdates]);
        didUpdate = true;
      }
      if (plan.itemsToCreate.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
        const created = await actor.createEmbeddedDocuments("Item", [...plan.itemsToCreate]);
        for (const c of created ?? []) {
          if (c?.id) createdItemIds.push(c.id);
        }
      }
      if (plan.itemIdsToDelete.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
        await actor.deleteEmbeddedDocuments("Item", [...plan.itemIdsToDelete]);
        didDelete = true;
      }

      const snapshotId = `arch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const snapshot: ArchetypeRollbackSnapshot = {
        snapshotId,
        timestamp: Date.now(),
        previousArchetypeIds,
        appliedArchetypeIds: [...plan.targetArchetypeIds],
        priorItemStates,
        createdItemIds,
        deletedItemData,
      };

      const rawHist = typeof actor.getFlag === "function"
        ? actor.getFlag("pf1-next", "archetypeHistory")
        : actor.flags?.["pf1-next"]?.archetypeHistory;
      const history = Array.isArray(rawHist) ? [...(rawHist as ArchetypeRollbackSnapshot[])] : [];
      history.push(snapshot);
      while (history.length > MAX_ARCHETYPE_HISTORY) history.shift();

      if (typeof actor.setFlag === "function") {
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
      // Atomic rollback on partial write failure!
      try {
        if (createdItemIds.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
          await actor.deleteEmbeddedDocuments("Item", createdItemIds);
        }
        if (didDelete && deletedItemData.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
          await actor.createEmbeddedDocuments("Item", deletedItemData);
        }
        if (didUpdate && priorItemStates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
          const revertUpdates = priorItemStates.map((st) => ({
            _id: st.id,
            "system.disabled": st.disabled,
            "flags.pf1-next.replacedByArchetype": st.replacedByArchetype,
            "flags.pf1-next.alteredByArchetype": st.alteredByArchetype,
            "flags.pf1-next.delayedUntilLevel": st.delayedUntilLevel,
          }));
          await actor.updateEmbeddedDocuments("Item", revertUpdates);
        }
        if (typeof actor.setFlag === "function") {
          await actor.setFlag("pf1-next", "activeArchetypeIds", previousArchetypeIds);
        }
      } catch {
        // Preserve original error
      }
      const msg = err instanceof Error ? err.message : String(err);
      return {
        applied: false,
        rolledBack: true,
        errors: [`Archetype application rolled back after DB error: ${msg}`],
        snapshotId: null,
        summary: plan.summary,
      };
    }
  });
}

/**
 * Roll back the most recent archetype application snapshot on a live actor.
 */
export async function rollbackLastArchetypeApplication(
  actor: LiveActorLike,
  snapshotId?: string,
): Promise<{ readonly restored: boolean; readonly error?: string }> {
  if (!actor || actor.isOwner === false) {
    return { restored: false, error: "Only the GM or actor owner can roll back archetypes." };
  }
  return withActorLock(getActorLockKey(actor), async () => {
    const rawHist = typeof actor.getFlag === "function"
      ? actor.getFlag("pf1-next", "archetypeHistory")
      : actor.flags?.["pf1-next"]?.archetypeHistory;
    const history = Array.isArray(rawHist) ? [...(rawHist as ArchetypeRollbackSnapshot[])] : [];
    if (history.length === 0) {
      return { restored: false, error: "No archetype rollback snapshot available." };
    }
    const idx = snapshotId ? history.findIndex((s) => s.snapshotId === snapshotId) : history.length - 1;
    if (idx === -1) {
      return { restored: false, error: `Snapshot '${snapshotId}' not found.` };
    }
    const snap = history[idx]!;

    if (snap.createdItemIds.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
      const existingIds = new Set(getActorItems(actor).map((i) => i.id));
      const toDelete = snap.createdItemIds.filter((id) => existingIds.has(id));
      if (toDelete.length > 0) {
        await actor.deleteEmbeddedDocuments("Item", toDelete);
      }
    }
    if (snap.deletedItemData.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
      await actor.createEmbeddedDocuments("Item", [...snap.deletedItemData]);
    }
    if (snap.priorItemStates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
      const revertUpdates = snap.priorItemStates.map((st) => ({
        _id: st.id,
        "system.disabled": st.disabled,
        "flags.pf1-next.replacedByArchetype": st.replacedByArchetype,
        "flags.pf1-next.alteredByArchetype": st.alteredByArchetype,
        "flags.pf1-next.delayedUntilLevel": st.delayedUntilLevel,
      }));
      await actor.updateEmbeddedDocuments("Item", revertUpdates);
    }

    history.splice(idx, 1);
    if (typeof actor.setFlag === "function") {
      await actor.setFlag("pf1-next", "activeArchetypeIds", [...snap.previousArchetypeIds]);
      await actor.setFlag("pf1-next", "archetypeHistory", history);
    }
    return { restored: true };
  });
}

/**
 * Automatically reconcile delayed/unlocked archetype features whenever a class item's level changes!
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
  return applyArchetypesToLiveActor(actor, activeIds, options);
}
