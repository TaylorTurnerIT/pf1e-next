/**
 * Rule Element 5: GrantItem
 *
 * Declarative feature, bonus feat, and ephemeral item granting during Stage 1.
 */

import {
  SpecificityTier,
  type GrantItemRule,
  type RollContext,
  type RulesetVariant,
} from "../../engine/types";
import {
  evaluatePredicates,
  interpolateChoiceTemplate,
  matchesRulesetScope,
} from "../formula";
import {
  isNonEmptyString,
  isPlainObject,
  isPositiveInteger,
  normalizeBaseFields,
  validateBaseRuleFields,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const GRANTEE_DELETE_ACTIONS = new Set<string>(["cascade", "detach", "restrict"]);
const GRANTER_DELETE_ACTIONS = new Set<string>(["cascade", "detach"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"GrantItem"> = Object.freeze({
  key: "GrantItem",
  stage: 1,
  specificityTier: SpecificityTier.CLASS_FEATURE,
  summary: "Declarative feature, bonus feat, and ephemeral item granting.",
});

export const GRANT_ITEM_SCHEMA = SCHEMA_METADATA;

export function validateRuleElement(source: unknown): RuleValidationResult<GrantItemRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "GrantItem", errors)) {
    return { valid: false, errors };
  }

  if (!isNonEmptyString(source.uuid)) {
    errors.push("uuid must be a non-empty string");
  }
  if (source.minLevel !== undefined && !isPositiveInteger(source.minLevel)) {
    errors.push("minLevel must be a positive integer");
  }
  if (source.maxLevel !== undefined && !isPositiveInteger(source.maxLevel)) {
    errors.push("maxLevel must be a positive integer");
  }
  if (
    isPositiveInteger(source.minLevel)
    && isPositiveInteger(source.maxLevel)
    && source.minLevel > source.maxLevel
  ) {
    errors.push("minLevel cannot exceed maxLevel");
  }
  if (source.inMemoryOnly !== undefined && typeof source.inMemoryOnly !== "boolean") {
    errors.push("inMemoryOnly must be a boolean");
  }
  if (source.allowDuplicate !== undefined && typeof source.allowDuplicate !== "boolean") {
    errors.push("allowDuplicate must be a boolean");
  }
  if (source.trackAsBonusFeat !== undefined && typeof source.trackAsBonusFeat !== "boolean") {
    errors.push("trackAsBonusFeat must be a boolean");
  }
  if (source.preselectChoices !== undefined) {
    if (!isPlainObject(source.preselectChoices)) {
      errors.push("preselectChoices must be a Record<string, string>");
    } else {
      for (const [k, v] of Object.entries(source.preselectChoices)) {
        if (!isNonEmptyString(k) || !isNonEmptyString(v)) {
          errors.push(`preselectChoices.${k} must map non-empty key to non-empty string`);
        }
      }
    }
  }
  if (source.onDeleteActions !== undefined) {
    if (!isPlainObject(source.onDeleteActions)) {
      errors.push("onDeleteActions must be an object");
    } else {
      if (
        typeof source.onDeleteActions.grantee !== "string"
        || !GRANTEE_DELETE_ACTIONS.has(source.onDeleteActions.grantee)
      ) {
        errors.push('onDeleteActions.grantee must be "cascade", "detach", or "restrict"');
      }
      if (
        typeof source.onDeleteActions.granter !== "string"
        || !GRANTER_DELETE_ACTIONS.has(source.onDeleteActions.granter)
      ) {
        errors.push('onDeleteActions.granter must be "cascade" or "detach"');
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as GrantItemRule;
  const normalized: GrantItemRule = normalizeBaseFields(
    {
      ...raw,
      uuid: raw.uuid.trim(),
      inMemoryOnly: raw.inMemoryOnly ?? false,
      allowDuplicate: raw.allowDuplicate ?? false,
      trackAsBonusFeat: raw.trackAsBonusFeat ?? false,
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateGrantItem = validateRuleElement;

export function isGrantItemRule(source: unknown): source is GrantItemRule {
  return validateRuleElement(source).valid;
}

export interface GrantOnDeleteActions {
  readonly grantee: "cascade" | "detach" | "restrict";
  readonly granter: "cascade" | "detach";
}

const DEFAULT_ON_DELETE_ACTIONS: GrantOnDeleteActions = Object.freeze({
  grantee: "detach",
  granter: "cascade",
});

const PACK_RENAME_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "pf1e-rules": "rules",
  commonbuffs: "buffs",
  racialhd: "racial-hd",
});

const FOUNDRY_DOC_TYPE_SEGMENTS = new Set<string>([
  "item",
  "actor",
  "journalentry",
  "rolltable",
  "macro",
  "scene",
  "cards",
]);

/**
 * Canonicalizes PF1e/Foundry v14 Compendium UUIDs across:
 * - `Compendium.pf1.*` <-> `Compendium.pf1-next.*`
 * - Legacy pack renames (`pf1e-rules` -> `rules`, `commonbuffs` -> `buffs`, `racialhd` -> `racial-hd`)
 * - 4-segment (`Compendium.pf1-next.class-abilities.<id>`) vs 5-segment (`Compendium.pf1-next.class-abilities.Item.<id>`)
 */
export function normalizeGrantUuid(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(".");
  if (parts.length >= 4 && parts[0]!.toLowerCase() === "compendium") {
    const scopeRaw = parts[1]!.toLowerCase();
    const scope = scopeRaw === "pf1" ? "pf1-next" : scopeRaw;
    const rawPack = parts[2]!.toLowerCase();
    const pack = PACK_RENAME_ALIASES[rawPack] ?? rawPack;
    if (parts.length >= 5 && FOUNDRY_DOC_TYPE_SEGMENTS.has(parts[3]!.toLowerCase())) {
      const docId = parts.slice(4).join(".");
      return `compendium.${scope}.${pack}.${docId}`;
    }
    const docId = parts.slice(3).join(".");
    return `compendium.${scope}.${pack}.${docId}`;
  }
  return trimmed;
}

export interface EvaluatedGrantedItem {
  readonly uuid: string;
  readonly canonicalUuid: string;
  readonly inMemoryOnly: boolean;
  readonly trackAsBonusFeat: boolean;
  readonly preselectChoices: Readonly<Record<string, string>>;
  readonly onDeleteActions: GrantOnDeleteActions;
  readonly granterItemId: string | null;
  readonly sourceTag: string;
  readonly skippedReason:
    | "level-below-min"
    | "level-above-max"
    | "invalid-level"
    | "duplicate"
    | "unresolved-template"
    | "cycle"
    | null;
}

function hasEmptyTemplateInterpolation(
  template: string,
  choices: Readonly<Record<string, string>>,
): boolean {
  const matches = template.matchAll(/\{([^}]+)\}/g);
  for (const m of matches) {
    const expr = (m[1] ?? "").trim();
    if (!expr) return true;
    // Support `{flag}`, `{choice:flag}`, `{choice.flag}`, and `{item|flags.pf1(-next)?.choices.flag}`
    let key = expr;
    if (key.startsWith("choice:")) {
      key = key.slice("choice:".length);
    } else if (key.startsWith("choice.")) {
      key = key.slice("choice.".length);
    } else if (key.includes(".choices.")) {
      key = key.slice(key.lastIndexOf(".choices.") + ".choices.".length);
    }
    const val = choices[key] ?? choices[expr];
    if (typeof val !== "string" || val.trim().length === 0) {
      return true;
    }
  }
  return false;
}

export function evaluateGrantItem(
  rule: GrantItemRule,
  actorOrClassLevel: number,
  choices: Readonly<Record<string, string>>,
  existingUuids: ReadonlySet<string>,
  context: RollContext,
  rulesetVariant: RulesetVariant = "paizo_1pp",
  options?: {
    readonly granterItemId?: string | null;
    readonly granterSourceUuid?: string | null;
    readonly normalizedExistingUuids?: ReadonlySet<string>;
  },
): EvaluatedGrantedItem | null {
  if (rule.ignored) return null;
  if (!matchesRulesetScope(rule.rulesetScope, rulesetVariant)) return null;
  if (!evaluatePredicates(rule.predicate, context)) return null;

  const sourceTag = rule.sourceTag ?? rule.id ?? rule.label ?? "grant-item";
  const preselectChoices = rule.preselectChoices ? { ...rule.preselectChoices } : {};
  const onDeleteActions: GrantOnDeleteActions = rule.onDeleteActions
    ? {
      grantee: rule.onDeleteActions.grantee,
      granter: rule.onDeleteActions.granter,
    }
    : DEFAULT_ON_DELETE_ACTIONS;
  const granterItemId = options?.granterItemId ?? null;

  const emptyPlaceholder = hasEmptyTemplateInterpolation(rule.uuid, choices);
  const resolvedUuid = interpolateChoiceTemplate(rule.uuid, choices).trim();
  const canonicalUuid = normalizeGrantUuid(resolvedUuid);

  const makeResult = (
    skippedReason: EvaluatedGrantedItem["skippedReason"],
  ): EvaluatedGrantedItem => ({
    uuid: resolvedUuid,
    canonicalUuid,
    inMemoryOnly: rule.inMemoryOnly ?? false,
    trackAsBonusFeat: rule.trackAsBonusFeat ?? false,
    preselectChoices,
    onDeleteActions,
    granterItemId,
    sourceTag,
    skippedReason,
  });

  if (
    emptyPlaceholder
    || !resolvedUuid
    || resolvedUuid.includes("{")
    || resolvedUuid.includes("}")
    || resolvedUuid.endsWith(".")
  ) {
    return makeResult("unresolved-template");
  }

  if (!Number.isFinite(actorOrClassLevel)) {
    return makeResult("invalid-level");
  }

  if (rule.minLevel !== undefined && actorOrClassLevel < rule.minLevel) {
    return makeResult("level-below-min");
  }

  if (rule.maxLevel !== undefined && actorOrClassLevel > rule.maxLevel) {
    return makeResult("level-above-max");
  }

  if (options?.granterSourceUuid) {
    const granterNorm = normalizeGrantUuid(options.granterSourceUuid);
    if (granterNorm && granterNorm === canonicalUuid) {
      return makeResult("cycle");
    }
  }

  if (!rule.allowDuplicate) {
    if (options?.normalizedExistingUuids) {
      if (options.normalizedExistingUuids.has(canonicalUuid)) {
        return makeResult("duplicate");
      }
    } else if (existingUuids.has(resolvedUuid) || existingUuids.has(canonicalUuid)) {
      return makeResult("duplicate");
    } else {
      for (const existing of existingUuids) {
        if (normalizeGrantUuid(existing) === canonicalUuid) {
          return makeResult("duplicate");
        }
      }
    }
  }

  return makeResult(null);
}

/* -------------------------------------------------------------------------- */
/*  Transactional GrantItem Lifecycle Helper / Service                        */
/* -------------------------------------------------------------------------- */

export interface GrantLifecycleItemLike {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly uuid?: string;
  readonly _stats?: { readonly compendiumSource?: string | null };
  readonly system?: Record<string, unknown>;
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
}

export interface GrantLifecycleActorLike {
  readonly id?: string;
  readonly items?: Iterable<GrantLifecycleItemLike>;
  createEmbeddedDocuments?(
    type: string,
    data: Record<string, unknown>[],
  ): Promise<readonly GrantLifecycleItemLike[]>;
  updateEmbeddedDocuments?(
    type: string,
    data: Record<string, unknown>[],
  ): Promise<unknown>;
  deleteEmbeddedDocuments?(type: string, ids: string[]): Promise<unknown>;
}

export interface GrantItemLifecyclePlan {
  readonly itemsToCreate: readonly Record<string, unknown>[];
  readonly itemUpdates: readonly Record<string, unknown>[];
  readonly itemIdsToDelete: readonly string[];
  readonly blockedCycles: readonly { readonly uuid: string; readonly granterItemId: string | null }[];
}

export interface GrantItemDeletionPlan {
  readonly allowed: boolean;
  readonly reason: string | null;
  readonly itemIdsToDelete: readonly string[];
  readonly itemUpdates: readonly Record<string, unknown>[];
}

function getGrantActorItems(actor: GrantLifecycleActorLike): GrantLifecycleItemLike[] {
  return actor.items ? Array.from(actor.items) : [];
}

function getItemCanonicalSourceUuid(item: GrantLifecycleItemLike): string {
  const pf1Next = item.flags?.["pf1-next"];
  const core = item.flags?.core;
  const raw =
    (typeof pf1Next?.grantSourceUuid === "string" && pf1Next.grantSourceUuid)
    || (typeof item._stats?.compendiumSource === "string" && item._stats.compendiumSource)
    || (typeof pf1Next?.sourceUuid === "string" && pf1Next.sourceUuid)
    || (typeof core?.sourceId === "string" && core.sourceId)
    || (typeof item.uuid === "string" && item.uuid)
    || "";
  return normalizeGrantUuid(raw);
}

function hasGrantAncestorCycle(
  granterItemId: string | null,
  targetCanonicalUuid: string,
  itemsById: ReadonlyMap<string, GrantLifecycleItemLike>,
): boolean {
  if (!granterItemId || !targetCanonicalUuid) return false;
  const visited = new Set<string>();
  let cursor: string | null = granterItemId;
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const item = itemsById.get(cursor);
    if (!item) break;
    if (getItemCanonicalSourceUuid(item) === targetCanonicalUuid) {
      return true;
    }
    const nextParent = item.flags?.["pf1-next"]?.grantedByItemId;
    cursor = typeof nextParent === "string" && nextParent.trim().length > 0 ? nextParent : null;
  }
  return false;
}

/**
 * Pure-TS planner that reconciles evaluated Stage-1 `GrantItem` entries against live actor items:
 * - Materializes active (`skippedReason === null && !inMemoryOnly`) grants with provenance flags
 * - Blocks grant cycles across ancestor chains and within the same batch
 * - Revokes previously granted items whose granter no longer grants them, honoring `onDeleteActions.granter`
 */
export function planGrantItemLifecycle(
  actor: GrantLifecycleActorLike,
  evaluatedGrants: readonly EvaluatedGrantedItem[],
): GrantItemLifecyclePlan {
  const items = getGrantActorItems(actor);
  const itemsById = new Map(items.map((i) => [i.id, i]));

  const existingCanonicalUuids = new Set<string>();
  for (const item of items) {
    const src = getItemCanonicalSourceUuid(item);
    if (src) existingCanonicalUuids.add(src);
  }

  // Track which (granterItemId, canonicalUuid) pairs are currently active (not skipped for level/predicate/cycle)
  // Note: "duplicate" means the item already exists on the actor and the grant rule IS active!
  const activeGrantPairs = new Set<string>();
  const activeGrantUuids = new Set<string>();
  for (const g of evaluatedGrants) {
    if (g.inMemoryOnly) continue;
    if (g.skippedReason === null || g.skippedReason === "duplicate") {
      activeGrantPairs.add(`${g.granterItemId ?? ""}::${g.canonicalUuid}`);
      activeGrantUuids.add(g.canonicalUuid);
    }
  }

  const itemsToCreate: Record<string, unknown>[] = [];
  const itemUpdates: Record<string, unknown>[] = [];
  const itemIdsToDelete: string[] = [];
  const blockedCycles: { readonly uuid: string; readonly granterItemId: string | null }[] = [];

  // Detect mutual batch cycles (A grants B and B grants A)
  const granterUuidByItemId = new Map<string, string>();
  for (const item of items) {
    const cUuid = getItemCanonicalSourceUuid(item);
    if (cUuid) granterUuidByItemId.set(item.id, cUuid);
  }
  const edges = new Map<string, Set<string>>();
  for (const g of evaluatedGrants) {
    if (g.inMemoryOnly || g.skippedReason !== null) continue;
    const fromUuid = g.granterItemId ? granterUuidByItemId.get(g.granterItemId) : null;
    if (fromUuid && g.canonicalUuid) {
      let dests = edges.get(fromUuid);
      if (!dests) {
        dests = new Set<string>();
        edges.set(fromUuid, dests);
      }
      dests.add(g.canonicalUuid);
    }
  }
  const reachesTarget = (start: string, target: string): boolean => {
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === target) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const nexts = edges.get(cur);
      if (nexts) {
        for (const n of nexts) stack.push(n);
      }
    }
    return false;
  };

  const plannedCreateUuids = new Set<string>();
  for (const g of evaluatedGrants) {
    if (g.inMemoryOnly) continue;
    if (g.skippedReason === "cycle") {
      blockedCycles.push({ uuid: g.uuid, granterItemId: g.granterItemId });
      continue;
    }
    if (g.skippedReason !== null) continue;

    // Ancestor cycle guard
    if (hasGrantAncestorCycle(g.granterItemId, g.canonicalUuid, itemsById)) {
      blockedCycles.push({ uuid: g.uuid, granterItemId: g.granterItemId });
      continue;
    }
    // Batch cycle guard
    const fromUuid = g.granterItemId ? granterUuidByItemId.get(g.granterItemId) : null;
    if (fromUuid && reachesTarget(g.canonicalUuid, fromUuid)) {
      blockedCycles.push({ uuid: g.uuid, granterItemId: g.granterItemId });
      continue;
    }

    if (existingCanonicalUuids.has(g.canonicalUuid) || plannedCreateUuids.has(g.canonicalUuid)) {
      continue;
    }
    plannedCreateUuids.add(g.canonicalUuid);

    const labelFromUuid = g.uuid.split(".").pop() ?? g.sourceTag;
    const fallbackName = labelFromUuid
      .replaceAll(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

    itemsToCreate.push({
      name: fallbackName,
      type: "feat",
      system: {
        subType: g.trackAsBonusFeat ? "feat" : "classFeat",
        tag: g.sourceTag,
      },
      flags: {
        "pf1-next": {
          grantManaged: true,
          grantedByItemId: g.granterItemId,
          grantSourceUuid: g.canonicalUuid,
          sourceUuid: g.uuid,
          grantOnDeleteActions: g.onDeleteActions,
          trackAsBonusFeat: g.trackAsBonusFeat,
          ...(Object.keys(g.preselectChoices).length > 0 ? { choices: { ...g.preselectChoices } } : {}),
          original_book_verified: false,
        },
      },
    });
  }

  // Revoke previously materialized grants that are no longer active
  for (const item of items) {
    const pf1Next = item.flags?.["pf1-next"];
    if (pf1Next?.grantManaged !== true) continue;
    const granterId = typeof pf1Next.grantedByItemId === "string" ? pf1Next.grantedByItemId : "";
    const grantUuid = getItemCanonicalSourceUuid(item);
    const granterStillExists = !granterId || itemsById.has(granterId);
    const stillActive =
      granterStillExists
      && (activeGrantPairs.has(`${granterId}::${grantUuid}`)
        || (!granterId && activeGrantUuids.has(grantUuid)));
    if (stillActive) continue;

    const rawActions = pf1Next.grantOnDeleteActions as Partial<GrantOnDeleteActions> | undefined;
    const granterAction = rawActions?.granter === "detach" ? "detach" : "cascade";
    if (granterAction === "detach") {
      itemUpdates.push({
        _id: item.id,
        "flags.pf1-next.grantManaged": false,
        "flags.pf1-next.-=grantedByItemId": null,
      });
    } else {
      itemIdsToDelete.push(item.id);
    }
  }

  return {
    itemsToCreate,
    itemUpdates,
    itemIdsToDelete,
    blockedCycles,
  };
}

/**
 * Plans deletion of an item that may be a granter or grantee under `GrantItem` `onDeleteActions`.
 * - If deleting a grantee with `onDeleteActions.grantee === "restrict"` while granter exists -> blocked (`allowed: false`).
 * - If deleting a grantee with `onDeleteActions.grantee === "cascade"` -> also deletes granter.
 * - If deleting a granter -> cascades or detaches every child grantee per `onDeleteActions.granter`.
 */
export function planGrantedItemDeletion(
  actor: GrantLifecycleActorLike,
  itemId: string,
): GrantItemDeletionPlan {
  const items = getGrantActorItems(actor);
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const target = itemsById.get(itemId);
  if (!target) {
    return { allowed: true, reason: null, itemIdsToDelete: [], itemUpdates: [] };
  }

  const pf1Next = target.flags?.["pf1-next"];
  const deleteSet = new Set<string>([itemId]);
  const itemUpdates: Record<string, unknown>[] = [];

  if (pf1Next?.grantManaged === true && typeof pf1Next.grantedByItemId === "string" && pf1Next.grantedByItemId) {
    const granter = itemsById.get(pf1Next.grantedByItemId);
    if (granter) {
      const actions = pf1Next.grantOnDeleteActions as Partial<GrantOnDeleteActions> | undefined;
      const granteeAction = actions?.grantee ?? "detach";
      if (granteeAction === "restrict") {
        return {
          allowed: false,
          reason: `Cannot delete '${target.name}' while its granting feature '${granter.name}' is active.`,
          itemIdsToDelete: [],
          itemUpdates: [],
        };
      }
      if (granteeAction === "cascade") {
        deleteSet.add(granter.id);
      }
    }
  }

  // Cascade or detach any grantees owned by any item being deleted (BFS to cover multi-level grants)
  const queue = Array.from(deleteSet);
  const processed = new Set<string>();
  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (processed.has(curId)) continue;
    processed.add(curId);
    for (const child of items) {
      if (deleteSet.has(child.id)) continue;
      const childFlags = child.flags?.["pf1-next"];
      if (childFlags?.grantManaged !== true || childFlags.grantedByItemId !== curId) continue;
      const childActions = childFlags.grantOnDeleteActions as Partial<GrantOnDeleteActions> | undefined;
      if (childActions?.granter === "detach") {
        itemUpdates.push({
          _id: child.id,
          "flags.pf1-next.grantManaged": false,
          "flags.pf1-next.-=grantedByItemId": null,
        });
      } else {
        deleteSet.add(child.id);
        queue.push(child.id);
      }
    }
  }

  return {
    allowed: true,
    reason: null,
    itemIdsToDelete: Array.from(deleteSet),
    itemUpdates,
  };
}

/**
 * Applies a `GrantItem` lifecycle reconciliation plan onto a live Foundry-like actor,
 * hydrating newly granted items via `fromUuid` when available.
 */
export async function reconcileGrantedItemsOnActor(
  actor: GrantLifecycleActorLike,
  evaluatedGrants: readonly EvaluatedGrantedItem[],
): Promise<{ readonly applied: boolean; readonly plan: GrantItemLifecyclePlan }> {
  const plan = planGrantItemLifecycle(actor, evaluatedGrants);
  const fromUuidFn = (globalThis as {
    fromUuid?: (uuid: string) => Promise<{ toObject?: () => Record<string, unknown> } | null>;
  }).fromUuid;

  const hydratedCreates: Record<string, unknown>[] = [];
  for (const draft of plan.itemsToCreate) {
    const pf1Flags = ((draft.flags as Record<string, Record<string, unknown>> | undefined)?.["pf1-next"] ?? {});
    const srcUuid = typeof pf1Flags.sourceUuid === "string" ? pf1Flags.sourceUuid : "";
    let payload = draft;
    if (srcUuid && typeof fromUuidFn === "function") {
      try {
        const doc = await fromUuidFn(srcUuid);
        if (doc && typeof doc.toObject === "function") {
          const obj = structuredClone(doc.toObject());
          delete obj._id;
          const existingFlags = (obj.flags && typeof obj.flags === "object" ? obj.flags : {}) as Record<string, unknown>;
          const existingNext =
            existingFlags["pf1-next"] && typeof existingFlags["pf1-next"] === "object"
              ? (existingFlags["pf1-next"] as Record<string, unknown>)
              : {};
          payload = {
            ...obj,
            flags: {
              ...existingFlags,
              "pf1-next": {
                ...existingNext,
                ...pf1Flags,
              },
            },
          };
        }
      } catch {
        // Keep structured fallback payload
      }
    }
    hydratedCreates.push(payload);
  }

  if (plan.itemUpdates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
    await actor.updateEmbeddedDocuments("Item", [...plan.itemUpdates]);
  }
  if (hydratedCreates.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
    await actor.createEmbeddedDocuments("Item", hydratedCreates);
  }
  if (plan.itemIdsToDelete.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
    await actor.deleteEmbeddedDocuments("Item", [...plan.itemIdsToDelete]);
  }

  return { applied: true, plan };
}

export async function handleGrantedItemDeletion(
  actor: GrantLifecycleActorLike,
  itemId: string,
): Promise<GrantItemDeletionPlan> {
  const plan = planGrantedItemDeletion(actor, itemId);
  if (!plan.allowed) return plan;
  if (plan.itemUpdates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
    await actor.updateEmbeddedDocuments("Item", [...plan.itemUpdates]);
  }
  if (plan.itemIdsToDelete.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
    await actor.deleteEmbeddedDocuments("Item", [...plan.itemIdsToDelete]);
  }
  return plan;
}

export const GrantItemProcessor: RuleElementProcessor<GrantItemRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isGrantItemRule,
  validateRuleElement,
});
