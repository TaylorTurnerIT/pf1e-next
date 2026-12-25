import { RollPF } from "@dice/roll.mjs";
import { ActionUse } from "@components/action-use.mjs";
import {
  evaluateChoiceSet,
  evaluateGrantItem,
  evaluatePredicates,
  mergeDeduplicatedItemRules,
} from "@root/rules/index.ts";
import { CANONICAL_CREATURE_TYPE_OPTIONS } from "@root/rules/elements/choice-set.ts";
import { normalizeGrantUuid } from "@root/rules/elements/grant-item.ts";

/* Modified by PF1e-Next (2026-12-25): wired GrantItem and ChoiceSet CRUD lifecycle hooks
 * (`_onCreateOperation`, `_preDeleteOperation`, `_onDeleteOperation`) and exported pure testable helpers. */

const CHOICE_SET_QUERY_OPTION_MAP = Object.freeze({
  "energy-types": Object.freeze([
    { value: "acid", label: "Acid" },
    { value: "cold", label: "Cold" },
    { value: "electricity", label: "Electricity" },
    { value: "fire", label: "Fire" },
    { value: "sonic", label: "Sonic" },
  ]),
  "spell-schools": Object.freeze([
    { value: "abjuration", label: "Abjuration" },
    { value: "conjuration", label: "Conjuration" },
    { value: "divination", label: "Divination" },
    { value: "enchantment", label: "Enchantment" },
    { value: "evocation", label: "Evocation" },
    { value: "illusion", label: "Illusion" },
    { value: "necromancy", label: "Necromancy" },
    { value: "transmutation", label: "Transmutation" },
  ]),
  "weapon-groups": Object.freeze([
    { value: "axes", label: "Axes" },
    { value: "blades_heavy", label: "Blades, Heavy" },
    { value: "blades_light", label: "Blades, Light" },
    { value: "bows", label: "Bows" },
    { value: "close", label: "Close" },
    { value: "crossbows", label: "Crossbows" },
    { value: "double", label: "Double" },
    { value: "firearms", label: "Firearms" },
    { value: "flails", label: "Flails" },
    { value: "hammers", label: "Hammers" },
    { value: "monk", label: "Monk" },
    { value: "natural", label: "Natural" },
    { value: "polearms", label: "Polearms" },
    { value: "spears", label: "Spears" },
    { value: "thrown", label: "Thrown" },
  ]),
  "creature-types": CANONICAL_CREATURE_TYPE_OPTIONS,
  skills: Object.freeze([
    { value: "acrobatics", label: "Acrobatics" },
    { value: "appraise", label: "Appraise" },
    { value: "bluff", label: "Bluff" },
    { value: "climb", label: "Climb" },
    { value: "diplomacy", label: "Diplomacy" },
    { value: "disable_device", label: "Disable Device" },
    { value: "disguise", label: "Disguise" },
    { value: "escape_artist", label: "Escape Artist" },
    { value: "fly", label: "Fly" },
    { value: "handle_animal", label: "Handle Animal" },
    { value: "heal", label: "Heal" },
    { value: "intimidate", label: "Intimidate" },
    { value: "knowledge_arcana", label: "Knowledge (Arcana)" },
    { value: "knowledge_dungeoneering", label: "Knowledge (Dungeoneering)" },
    { value: "knowledge_local", label: "Knowledge (Local)" },
    { value: "knowledge_nature", label: "Knowledge (Nature)" },
    { value: "knowledge_planes", label: "Knowledge (Planes)" },
    { value: "knowledge_religion", label: "Knowledge (Religion)" },
    { value: "linguistics", label: "Linguistics" },
    { value: "perception", label: "Perception" },
    { value: "ride", label: "Ride" },
    { value: "sense_motive", label: "Sense Motive" },
    { value: "sleight_of_hand", label: "Sleight of Hand" },
    { value: "spellcraft", label: "Spellcraft" },
    { value: "stealth", label: "Stealth" },
    { value: "survival", label: "Survival" },
    { value: "swim", label: "Swim" },
    { value: "use_magic_device", label: "Use Magic Device" },
  ]),
  weapons: Object.freeze([
    { value: "dagger", label: "Dagger" },
    { value: "greatsword", label: "Greatsword" },
    { value: "longbow", label: "Longbow" },
    { value: "longsword", label: "Longsword" },
    { value: "rapier", label: "Rapier" },
    { value: "scimitar", label: "Scimitar" },
    { value: "shortbow", label: "Shortbow" },
    { value: "shortsword", label: "Shortsword" },
    { value: "spear", label: "Spear" },
    { value: "unarmed_strike", label: "Unarmed Strike" },
  ]),
});

function escapeChoiceHtml(raw) {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function resolveLifecycleRulesetVariant(explicitVariant) {
  if (explicitVariant === "eitr_2021" || explicitVariant === "paizo_1pp") return explicitVariant;
  try {
    const val = globalThis.game?.settings?.get?.("pf1-next", "rulesetVariant")
      ?? globalThis.game?.settings?.get?.("pf1", "rulesetVariant");
    if (val === "eitr_2021" || val === "paizo_1pp") return val;
  }
  catch {
    // Setting not registered in headless environment
  }
  return "paizo_1pp";
}

function getItemCanonicalSourceUuid(item) {
  const pf1Next = item?.flags?.["pf1-next"];
  const core = item?.flags?.core;
  const raw = (typeof pf1Next?.grantSourceUuid === "string" && pf1Next.grantSourceUuid)
    || (typeof item?._stats?.compendiumSource === "string" && item._stats.compendiumSource)
    || (typeof pf1Next?.sourceUuid === "string" && pf1Next.sourceUuid)
    || (typeof core?.sourceId === "string" && core.sourceId)
    || (typeof item?.uuid === "string" && item.uuid)
    || "";
  return normalizeGrantUuid(raw);
}

function getGrantParentId(item) {
  const pf1Next = item?.flags?.["pf1-next"];
  if (!pf1Next || typeof pf1Next !== "object") return null;
  if (typeof pf1Next.grantedBy === "string" && pf1Next.grantedBy.trim()) return pf1Next.grantedBy.trim();
  if (typeof pf1Next.grantedByItemId === "string" && pf1Next.grantedByItemId.trim()) return pf1Next.grantedByItemId.trim();
  return null;
}

/**
 * Returns true when Rule Element CRUD automation (`GrantItem` / `ChoiceSet`) should be skipped
 * (e.g., during character-builder batches, migrations, or `_pf1NoSupplements` operations).
 *
 * @param {object} [operation]
 * @param {object|null} [actor]
 * @returns {boolean}
 */
export function isRuleLifecycleSuppressed(operation = {}, actor = null) {
  return (
    operation?._pf1NoSupplements === true
    || operation?._pf1SkipRuleGrants === true
    || operation?.pf1NextSkipRuleLifecycle === true
    || operation?.pf1BuilderBatch === true
    || operation?._pf1BuilderBatch === true
    || operation?.pf1?.action === "migration"
    || operation?.pf1?.action === "builder-batch"
    || operation?.pf1?.builderBatch === true
    || actor?.flags?.["pf1-next"]?.builderBatchActive === true
  );
}

/**
 * Resolve selectable `{ value, label }` options for a `ChoiceSet` rule under the active ruleset variant.
 *
 * @param {object} rule
 * @param {"paizo_1pp"|"eitr_2021"} [rulesetVariant="paizo_1pp"]
 * @param {{ options: Set<string>, values: Map<string, number|string> }} [rollContext]
 * @returns {Array<{ value: string, label: string }>}
 */
export function resolveChoiceSetPromptOptions(
  rule,
  rulesetVariant = "paizo_1pp",
  rollContext = null,
) {
  if (!rule || rule.key !== "ChoiceSet") return [];
  const effectiveContext = rollContext ?? { options: new Set(), values: new Map() };
  if (Array.isArray(rule.choices)) {
    return rule.choices
      .filter((c) => c && typeof c.value === "string" && evaluatePredicates(c.predicate, effectiveContext))
      .map((c) => ({ value: c.value.trim(), label: String(c.label ?? c.value).trim() }));
  }
  if (rule.choices && typeof rule.choices === "object" && typeof rule.choices.query === "string") {
    let query = rule.choices.query;
    if (rulesetVariant === "eitr_2021" && rule.eitrGroupUpgrade && query === "weapons") {
      query = "weapon-groups";
    }
    const preset = CHOICE_SET_QUERY_OPTION_MAP[query];
    return preset ? preset.map((c) => ({ value: c.value, label: c.label })) : [];
  }
  return [];
}

async function promptChoiceWithDialogV2({ item, rule, choices }) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.prompt !== "function" || typeof document === "undefined") {
    return null;
  }
  const optionsHtml = choices
    .map((c) => `<option value="${escapeChoiceHtml(c.value)}">${escapeChoiceHtml(c.label)}</option>`)
    .join("");
  const content = `<div class="form-group"><label>${escapeChoiceHtml(rule.prompt ?? item?.name ?? "Choose an option")}</label><select name="choiceValue">${optionsHtml}</select></div>`;
  try {
    const selected = await DialogV2.prompt({
      window: { title: String(item?.name ?? "Select Option") },
      content,
      ok: {
        label: "Confirm",
        callback: (_event, button) => button?.form?.elements?.choiceValue?.value ?? null,
      },
      rejectClose: false,
    });
    return typeof selected === "string" && selected.trim() ? selected.trim() : null;
  }
  catch {
    return null;
  }
}

/**
 * Resolve unresolved `ChoiceSet` rules when embedded items are added to an actor.
 * Never prompts for world/compendium items, preselected choices, builder batches,
 * or non-interactive/headless environments without an explicit `promptChoice` callback.
 *
 * @param {Array<object>} documents
 * @param {object|null} actor
 * @param {object} [options]
 * @returns {Promise<{ resolved: Array<object>, skipped: Array<object>, choicesByItemId: Map<string, Record<string, string>> }>}
 */
export async function processChoiceSetRulesOnCreate(documents, actor, options = {}) {
  const resolved = [];
  const skipped = [];
  const choicesByItemId = new Map();

  if (!actor || typeof actor !== "object") {
    return { resolved, skipped, choicesByItemId };
  }
  if (isRuleLifecycleSuppressed(options.operation, actor)) {
    return { resolved, skipped, choicesByItemId };
  }

  const rulesetVariant = resolveLifecycleRulesetVariant(options.rulesetVariant);
  const rollContext = options.rollContext ?? { options: new Set(), values: new Map() };
  const promptChoiceFn = typeof options.promptChoice === "function"
    ? options.promptChoice
    : (typeof globalThis.foundry?.applications?.api?.DialogV2?.prompt === "function" && typeof document !== "undefined"
        ? promptChoiceWithDialogV2
        : null);

  for (const item of Array.from(documents ?? [])) {
    if (!item || item.pack) {
      skipped.push({ itemId: item?.id ?? null, reason: "not-embedded" });
      continue;
    }
    const itemRules = mergeDeduplicatedItemRules(item);
    const choiceRules = itemRules.filter((r) => r?.key === "ChoiceSet" && !r.ignored);
    if (choiceRules.length === 0) continue;

    const existingItemChoices = {
      ...item.flags?.pf1?.choices,
      ...item.flags?.["pf1-next"]?.choices,
    };
    const mergedChoices = {
      ...actor.flags?.pf1?.choices,
      ...actor.flags?.["pf1-next"]?.choices,
      ...existingItemChoices,
    };

    const newItemChoices = {};
    let nextAdjustedName = null;

    for (const rule of choiceRules) {
      const evaluated = evaluateChoiceSet(rule, mergedChoices, rulesetVariant, rollContext, item.name);
      if (!evaluated) continue;
      if (!evaluated.unresolved) {
        skipped.push({ itemId: item.id, flag: rule.flag, reason: "preselected", value: evaluated.selection });
        continue;
      }
      if (!promptChoiceFn) {
        skipped.push({ itemId: item.id, flag: rule.flag, reason: "non-interactive" });
        continue;
      }

      const choices = resolveChoiceSetPromptOptions(rule, rulesetVariant, rollContext);
      if (choices.length === 0) {
        skipped.push({ itemId: item.id, flag: rule.flag, reason: "no-options" });
        continue;
      }

      const picked = await promptChoiceFn({ item, actor, rule, choices });
      if (typeof picked !== "string" || !picked.trim()) {
        skipped.push({ itemId: item.id, flag: rule.flag, reason: "cancelled" });
        continue;
      }

      const trimmedPicked = picked.trim();
      const verified = evaluateChoiceSet(
        rule,
        { ...mergedChoices, [rule.flag]: trimmedPicked },
        rulesetVariant,
        rollContext,
        nextAdjustedName ?? item.name,
      );
      if (!verified || verified.unresolved) {
        skipped.push({ itemId: item.id, flag: rule.flag, reason: "invalid-selection" });
        continue;
      }

      mergedChoices[rule.flag] = verified.selection;
      newItemChoices[rule.flag] = verified.selection;
      if (verified.adjustedItemName) {
        nextAdjustedName = verified.adjustedItemName;
      }
      resolved.push({
        itemId: item.id,
        flag: rule.flag,
        value: verified.selection,
        adjustedItemName: verified.adjustedItemName,
      });
    }

    if (Object.keys(newItemChoices).length > 0) {
      const combinedItemChoices = { ...existingItemChoices, ...newItemChoices };
      choicesByItemId.set(String(item.id ?? ""), combinedItemChoices);
      const updatePatch = {
        "flags.pf1-next.choices": combinedItemChoices,
      };
      if (nextAdjustedName && nextAdjustedName !== item.name) {
        updatePatch.name = nextAdjustedName;
      }
      if (typeof item.update === "function") {
        await item.update(updatePatch);
      }
    }
  }

  return { resolved, skipped, choicesByItemId };
}

/**
 * Materialize embedded items granted by `GrantItem` rules when embedded items are created on an actor.
 * Enforces cycle guards (self, ancestor chain, and cross-create recursion stack), duplicate guards,
 * and builder-batch suppression, stamping `flags["pf1-next"].grantedBy = parent.id` (plus `grantedByItemId`).
 *
 * @param {Array<object>} documents
 * @param {object|null} actor
 * @param {object} [options]
 * @returns {Promise<{ created: Array<object>, payloads: Array<object>, skipped: Array<object>, blockedCycles: Array<object> }>}
 */
export async function processGrantItemRulesOnCreate(documents, actor, options = {}) {
  const payloads = [];
  const skipped = [];
  const blockedCycles = [];

  if (!actor || typeof actor !== "object") {
    return { created: [], payloads, skipped, blockedCycles };
  }
  if (isRuleLifecycleSuppressed(options.operation, actor)) {
    return { created: [], payloads, skipped, blockedCycles };
  }

  const actorItems = actor.items ? Array.from(actor.items) : [];
  const itemsById = new Map(actorItems.map((i) => [String(i?.id ?? ""), i]));
  const existingUuids = new Set();
  const normalizedExistingUuids = new Set();

  for (const existing of actorItems) {
    const cUuid = getItemCanonicalSourceUuid(existing);
    if (cUuid) {
      existingUuids.add(cUuid);
      normalizedExistingUuids.add(cUuid);
    }
  }

  const opAncestors = new Set();
  const rawAncestors = options.operation?._pf1GrantAncestors;
  if (rawAncestors && typeof rawAncestors[Symbol.iterator] === "function") {
    for (const entry of rawAncestors) {
      const norm = normalizeGrantUuid(String(entry ?? ""));
      if (norm) opAncestors.add(norm);
    }
  }

  const hasAncestorCycle = (granterItem, targetCanonicalUuid) => {
    if (!targetCanonicalUuid) return false;
    if (opAncestors.has(targetCanonicalUuid)) return true;
    const granterUuid = getItemCanonicalSourceUuid(granterItem);
    if (granterUuid && granterUuid === targetCanonicalUuid) return true;
    const visited = new Set();
    let cursorId = getGrantParentId(granterItem);
    while (cursorId && !visited.has(cursorId)) {
      visited.add(cursorId);
      const ancestor = itemsById.get(cursorId);
      if (!ancestor) break;
      if (getItemCanonicalSourceUuid(ancestor) === targetCanonicalUuid) return true;
      cursorId = getGrantParentId(ancestor);
    }
    return false;
  };

  const rulesetVariant = resolveLifecycleRulesetVariant(options.rulesetVariant);
  const rollContext = options.rollContext ?? { options: new Set(), values: new Map() };
  const actorLevel = Number(actor.system?.details?.level?.value ?? 1) || 1;
  const fromUuidFn = typeof options.fromUuid === "function"
    ? options.fromUuid
    : (typeof fromUuid === "function" ? fromUuid : null);
  const choicesByItemId = options.choicesByItemId instanceof Map ? options.choicesByItemId : new Map();

  const queuedCanonicalUuids = new Set();
  const nextAncestors = new Set(opAncestors);

  for (const parent of Array.from(documents ?? [])) {
    if (!parent || parent.pack) continue;
    const parentId = String(parent.id ?? "");
    const parentSourceUuid = getItemCanonicalSourceUuid(parent);
    if (parentSourceUuid) nextAncestors.add(parentSourceUuid);

    const rules = mergeDeduplicatedItemRules(parent);
    const grantRules = rules.filter((r) => r?.key === "GrantItem" && !r.ignored && !r.inMemoryOnly);
    if (grantRules.length === 0) continue;

    const mergedChoices = {
      ...actor.flags?.pf1?.choices,
      ...actor.flags?.["pf1-next"]?.choices,
      ...parent.flags?.pf1?.choices,
      ...parent.flags?.["pf1-next"]?.choices,
      ...choicesByItemId.get(parentId),
    };

    for (const rule of grantRules) {
      const evaluated = evaluateGrantItem(
        rule,
        actorLevel,
        mergedChoices,
        existingUuids,
        rollContext,
        rulesetVariant,
        {
          granterItemId: parentId || null,
          granterSourceUuid: parentSourceUuid || null,
          normalizedExistingUuids,
        },
      );
      if (!evaluated || evaluated.inMemoryOnly) continue;

      if (evaluated.skippedReason === "cycle" || hasAncestorCycle(parent, evaluated.canonicalUuid)) {
        blockedCycles.push({ uuid: evaluated.uuid, granterItemId: parentId || null });
        continue;
      }
      if (evaluated.skippedReason !== null) {
        skipped.push({ uuid: evaluated.uuid, granterItemId: parentId || null, reason: evaluated.skippedReason });
        continue;
      }
      if (!rule.allowDuplicate && queuedCanonicalUuids.has(evaluated.canonicalUuid)) {
        skipped.push({ uuid: evaluated.uuid, granterItemId: parentId || null, reason: "duplicate" });
        continue;
      }

      queuedCanonicalUuids.add(evaluated.canonicalUuid);
      if (!rule.allowDuplicate) {
        normalizedExistingUuids.add(evaluated.canonicalUuid);
      }

      const labelFromUuid = evaluated.uuid.split(".").pop() ?? evaluated.sourceTag;
      const fallbackName = labelFromUuid
        .replaceAll(/[_-]+/g, " ")
        .replaceAll(/\b\w/g, (c) => c.toUpperCase());

      const grantFlags = {
        grantManaged: true,
        grantedBy: parentId || null,
        grantedByItemId: parentId || null,
        grantSourceUuid: evaluated.canonicalUuid,
        sourceUuid: evaluated.uuid,
        grantOnDeleteActions: evaluated.onDeleteActions,
        trackAsBonusFeat: evaluated.trackAsBonusFeat,
        ...(Object.keys(evaluated.preselectChoices).length > 0 ? { choices: { ...evaluated.preselectChoices } } : {}),
        original_book_verified: false,
      };

      let itemData = {
        name: fallbackName,
        type: "feat",
        system: {
          subType: evaluated.trackAsBonusFeat ? "feat" : "classFeat",
          tag: evaluated.sourceTag,
        },
        flags: {
          "pf1-next": grantFlags,
        },
      };

      if (evaluated.uuid && typeof fromUuidFn === "function") {
        try {
          const doc = await fromUuidFn(evaluated.uuid);
          if (doc && typeof doc.toObject === "function") {
            const obj = structuredClone(doc.toObject());
            delete obj._id;
            const existingFlags = (obj.flags && typeof obj.flags === "object") ? obj.flags : {};
            const existingNext = (existingFlags["pf1-next"] && typeof existingFlags["pf1-next"] === "object")
              ? existingFlags["pf1-next"]
              : {};
            itemData = {
              ...obj,
              flags: {
                ...existingFlags,
                "pf1-next": {
                  ...existingNext,
                  ...grantFlags,
                },
              },
            };
          }
        }
        catch {
          // Keep structured fallback payload when compendium lookup fails
        }
      }

      payloads.push(itemData);
    }
  }

  let created = [];
  if (payloads.length > 0 && typeof actor.createEmbeddedDocuments === "function") {
    const result = await actor.createEmbeddedDocuments("Item", payloads, {
      _pf1GrantAncestors: Array.from(nextAncestors),
    });
    created = Array.isArray(result) ? result : [];
  }

  return { created, payloads, skipped, blockedCycles };
}

/**
 * Pure planner for `GrantItem` deletion semantics (`onDeleteActions.grantee`: `cascade` | `detach` | `restrict`,
 * and `onDeleteActions.granter`: `cascade` | `detach`) across a deletion batch.
 *
 * @param {Array<object>} documents
 * @param {object|null} actor
 * @param {object} [operation]
 * @returns {{ allowed: boolean, reason: string|null, blockedIds: string[], cascadeDeleteIds: string[], detachUpdates: Array<object> }}
 */
export function planItemGrantDeletionEffects(documents, actor, operation = {}) {
  if (!actor || typeof actor !== "object") {
    return { allowed: true, reason: null, blockedIds: [], cascadeDeleteIds: [], detachUpdates: [] };
  }

  const deletedList = Array.from(documents ?? []).filter(Boolean);
  const deletedIds = new Set(deletedList.map((d) => String(d.id ?? "")).filter(Boolean));
  const actorItems = actor.items ? Array.from(actor.items) : [];
  const itemsById = new Map(actorItems.map((i) => [String(i?.id ?? ""), i]));
  const forceDelete = operation?._pf1ForceGrantDelete === true;

  const blockedIds = [];
  let blockReason = null;
  const cascadeSet = new Set();
  const detachUpdates = [];

  // 1. Check grantee deletion rules (`onDeleteActions.grantee`) when a granted item is being deleted
  for (const doc of deletedList) {
    const parentId = getGrantParentId(doc);
    if (!parentId || deletedIds.has(parentId)) continue;
    const granter = itemsById.get(parentId);
    if (!granter) continue;

    const actions = doc.flags?.["pf1-next"]?.grantOnDeleteActions ?? {};
    const granteeAction = actions.grantee ?? "detach";
    if (granteeAction === "restrict" && !forceDelete) {
      blockedIds.push(String(doc.id));
      blockReason ??= `Cannot delete '${doc.name}' while its granting item '${granter.name}' is active.`;
    }
    else if (granteeAction === "cascade") {
      cascadeSet.add(parentId);
    }
    // "detach" allows deleting the grantee while leaving its granter intact.
  }

  if (blockedIds.length > 0) {
    return {
      allowed: false,
      reason: blockReason,
      blockedIds,
      cascadeDeleteIds: [],
      detachUpdates: [],
    };
  }

  // 2. BFS over all deleted & cascaded items to cascade or detach their child grantees
  const queue = [...deletedIds, ...cascadeSet];
  const visited = new Set();
  while (queue.length > 0) {
    const curId = queue.shift();
    if (!curId || visited.has(curId)) continue;
    visited.add(curId);

    for (const child of actorItems) {
      const childId = String(child?.id ?? "");
      if (!childId || deletedIds.has(childId) || cascadeSet.has(childId)) continue;
      if (getGrantParentId(child) !== curId) continue;

      const childActions = child.flags?.["pf1-next"]?.grantOnDeleteActions ?? {};
      const granterAction = childActions.granter ?? "cascade";
      if (granterAction === "detach") {
        detachUpdates.push({
          _id: childId,
          "flags.pf1-next.grantManaged": false,
          "flags.pf1-next.-=grantedBy": null,
          "flags.pf1-next.-=grantedByItemId": null,
        });
      }
      else {
        cascadeSet.add(childId);
        queue.push(childId);
      }
    }
  }

  // Only return IDs still present on actor.items and not already in the original deletion batch
  const cascadeDeleteIds = Array.from(cascadeSet).filter((id) => !deletedIds.has(id) && itemsById.has(id));
  return {
    allowed: true,
    reason: null,
    blockedIds: [],
    cascadeDeleteIds,
    detachUpdates,
  };
}

/**
 * Execute planned `GrantItem` cascade deletes and detach updates after item deletion.
 *
 * @param {Array<object>} documents
 * @param {object|null} actor
 * @param {object} [operation]
 * @returns {Promise<{ allowed: boolean, reason: string|null, blockedIds: string[], cascadeDeleteIds: string[], detachUpdates: Array<object> }>}
 */
export async function processGrantItemRulesOnDelete(documents, actor, operation = {}) {
  const plan = planItemGrantDeletionEffects(documents, actor, operation);
  if (!plan.allowed) return plan;

  if (plan.detachUpdates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
    await actor.updateEmbeddedDocuments("Item", plan.detachUpdates);
  }
  if (plan.cascadeDeleteIds.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
    await actor.deleteEmbeddedDocuments("Item", plan.cascadeDeleteIds, { _pf1ForceGrantDelete: true });
  }
  return plan;
}

/**
 * Item document extension
 *
 * Provides baseline support for system data models and module added subtypes.
 *
 * @hideconstructor
 */
export class ItemPF extends foundry.documents.Item {
  static get system() {
    throw new Error("ItemPF.system is no longer supported!");
  }

  /**
   * The item's subtype, or `null` if the item has no subtype
   *
   * @type {ItemSubtypes | null}
   */
  get subType() {
    return this.system.subType ?? null;
  }

  /**
   * Add default artwork.
   *
   * @see {@link pf1.config.defaultIcons.items}
   *
   * @override
   * @hidden
   * @param {object} [itemData] - Item data
   * @returns {{img:string}} - Default image
   */
  static getDefaultArtwork(itemData) {
    const result = super.getDefaultArtwork(itemData);
    const image = pf1.config.defaultIcons.items[itemData?.type];
    if (image) result.img = image;
    return result;
  }

  /**
   * Item create dialog.
   *
   * Synced with Foundry VTT v14.365
   *
   * @remarks
   * - `renderOptions` is removed as we use the normal render from creation
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} data - Initial item data
   * @param {object} createOptions - Initial item data
   * @param {object} [options] - Dialog options.
   * @param {pf1.documents.ActorPF | null} [options.parent=null] - Parent parameter passed to Item.create() options
   * @param {string | null} [options.pack=null] - Pack ID parameter passed to Item.create() options
   * @param {Array<string>} [options.types] - Item types to limit creation choices to.
   * @param {object} [options.context] - Dialog context options.
   * @param {object} [_renderOptions] - Unused. Only passed to core createDialog() when reverting to it
   * @returns {Promise<pf1.documents.ItemPF | null>}
   */
  static async createDialog(
    data = {},
    createOptions = {},
    { folders, types, template, context, ...dialogOptions } = {},
    _renderOptions,
  ) {
    // We don't support template nor renderOptions, so anyone using them will return to Foundry default handling
    if (template || _renderOptions) {
      return super.createDialog(data, createOptions, { folders, types, template, context, ...dialogOptions }, _renderOptions);
    }

    // Copy of Foundry's deprecation code
    const applicationOptions = {
      top: "position", left: "position", width: "position", height: "position", scale: "position", zIndex: "position",
      title: "window", id: "", classes: "", jQuery: "",
    };

    for (const [k, v] of Object.entries(createOptions)) {
      if (k in applicationOptions) {
        foundry.utils.logCompatibilityWarning("The ClientDocument.createDialog signature has changed. "
          + "It now accepts database operation options in its second parameter, "
          + "and options for DialogV2.prompt in its third parameter.", { since: 13, until: 15, once: true });
        const dialogOption = applicationOptions[k];
        if (dialogOption) foundry.utils.setProperty(dialogOptions, `${dialogOption}.${k}`, v);
        else dialogOptions[k] = v;
        delete createOptions[k];
      }
    }

    const options = {
      folders,
      types,
      context, // Not used yet
      creationData: data,
      createOptions,
    };

    return pf1.applications.item.CreateDialog.wait(options, dialogOptions);
  }

  /**
   * Override to provide naming by subType potential.
   *
   * Synced with Foundry v14.365
   *
   * @override
   * @hidden
   * @param {object} context - Context where the name would be used
   * @param {string} [context.type] - Type
   * @param {string} [context.subType] - Document subtype. Nonstandard option.
   * @param {foundry.abstract.Document | null} [context.parent] - Parent document
   * @param {string | null} [context.pack] - Pack this would be within
   * @returns {string}
   */
  static defaultName({ type, subType, parent, pack } = {}) {
    const documentName = this.metadata.name;
    let collection;
    if (parent) collection = parent.getEmbeddedCollection(documentName);
    else if (pack) collection = game.packs.get(pack).index;
    else collection = game.collections.get(documentName);
    const takenNames = new Set();
    for (const document of collection) takenNames.add(document.name);
    let baseNameKey = this.metadata.label;

    // Customized portion
    if (type && this.hasTypeData) {
      let typeNameKey;
      // Let datamodel determine default name for itself
      /** @type {pf1.models.item.abstract.BaseItemModel} */
      const model = CONFIG.Item.dataModels[type];
      const name = model.defaultName?.({ type, subType });
      if (name?.length && game.i18n.has(name)) typeNameKey = name;

      // Fall back to basic type names from core
      typeNameKey ||= CONFIG.Item.typeLabels?.[type];
      if (typeNameKey && game.i18n.has(typeNameKey)) baseNameKey = typeNameKey;
    }

    const baseName = _loc(baseNameKey);
    let name = baseName;
    let index = 1;
    while (takenNames.has(name)) name = `${baseName} (${++index})`;
    return name;
  }

  /* ----- CRUD ----- */

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _preCreate(data, options, user) {
    await super._preCreate(data, options, user);

    // Add cache
    if (this.pack) {
      const cache = this.system._getCompendiumCache?.();
      if (cache) {
        this.updateSource({ flags: { "pf1-next": { cache } } });
      }
    }
    // Remove compendium cache when not in compendium
    else if (this.flags?.["pf1-next"]?.cache || this.flags?.pf1?.cache) {
      const clearFlags = {};
      if (this.flags?.["pf1-next"]?.cache) clearFlags["pf1-next"] = { cache: _del };
      if (this.flags?.pf1?.cache) clearFlags.pf1 = { cache: _del };
      this.updateSource({ flags: clearFlags });
    }
  }

  /**
   * @override
   * @hidden
   * @category CRUD
   */
  _onCreate(data, options, userId) {
    super._onCreate(data, options, userId);

    this.container?._refresh?.();

    // Handle size change affecting actor
    // TODO: Move this to actor so it's done only once
    if (this.actor && this.adjustsSize) {
      this.actor._updateTokenSize();
    }
  }

  /**
   * @override
   * @hidden
   * @category CRUD
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    if (userId !== game.user.id) return;

    if (changed.folder && this.type === "container") {
      pf1.utils.container.syncFolder(this);
    }

    if (!foundry.utils.isEmpty(this.system._pending)) {
      // TODO: Finalize soft migration
      console.warn("PF1 | Pending migration for %s [%s]", this.name, this.uuid, this.system._pending);
      return;
    }

    const isMigration = context.pf1?.action === "migration";

    // Call 'toggle' script calls
    let state = null;
    if (this.type === "buff") state = changed.system?.active;
    else if (this.type === "feat" && changed.system?.disabled !== undefined) state = changed.system.disabled !== true;
    if (state != null && !isMigration) {
      const startTime = this.effect?.duration.startTime ?? game.time.worldTime;
      this._executeScriptCalls("toggle", { state, startTime });
    }

    if (this.actor) {
      // Handle Size Change
      // TODO: Move this to actor to handle it only once
      const activeChanged = this.system._activeStateChange?.(changed);
      const adjustsSize = this.adjustsSize;
      if (
        // Item contains a size change and active state was toggled
        (activeChanged !== undefined && adjustsSize)
        // Item contains a new or updated size change
        || this.constructor._hasSizeUpdate(changed)
        // Item contained a size change that was removed
        || (context.adjustedSize && !adjustsSize)
      ) {
        this.actor._updateTokenSize();
      }

      // Vision updates
      if (
        // Item contains a vision change and active state was toggled
        (changed?.system?.active !== undefined && this.adjustsVision)
        // Item contains a new or updated vision change
        || this.constructor._hasVisionUpdate(changed)
        // Item contained a vision change that was removed
        || (context.adjustedVision && !this.adjustsVision)
      ) {
        const initializeVision = true;
        const refreshLighting = this.system.changeFlags.has("lowLightVision");
        this.actor._updateVision(initializeVision, refreshLighting);
      }
    }

    pf1.utils.packs.regenerateCache(this);
  }

  /**
   * On-Create Operation
   *
   * Post-create processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @override
   * @hidden
   * @category CRUD
   * @param {pf1.documents.ItemPF[]} documents - Documents
   * @param {*} operation  - Operations and context data
   * @param {User} user - Triggering user
   */
  static async _onCreateOperation(documents, operation, user) {
    await super._onCreateOperation(documents, operation, user);

    if (!user.isSelf) return;

    // Operation parent can be ActorDelta, so we try to get the synthetic actor if it exists.
    /** @type {pf1.documents.ActorPF} */
    const actor = operation.parent?.syntheticActor ?? operation.parent;
    if (!(actor instanceof Actor)) return;

    const promises = [];

    for (const item of documents) {
      // Creation data
      const data = operation.data.find((i) => i._id === item.id);
      if (!data) continue; // Shouldn't happen

      // Class added
      switch (item.type) {
        case "class": {
          // Create spellcasting entry if the class has spellcasting defined
          if (item.system.casting?.type) {
            const existingIds = actor.itemTypes.spellcasting.map((sc) => sc.system.identifier);
            const itemData = pf1.models.item.SpellcastingModel.fromClassData(item, existingIds);
            const p = Item.create(itemData, { parent: actor, renderSheet: false });
            promises.push(p);
          }

          // Adjust associations if any exist
          const level = item.system.level ?? 0;
          if (level > 0) {
            const p = item.system._onLevelChange(0, level, { event: "create" });
            promises.push(p);
          }
          break;
        }
        case "buff":
          if (item.isActive) {
            const p = item.system._updateTrackingEffect(data);
            promises.push(p);
          }
          break;
        case "race":
          // Change actor size if the old size is same as old race size.
          if (operation._pf1SizeChanged) {
            const p = actor.update({ "system.traits.size": item.system.size });
            promises.push(p);
          }
          break;
        default: {
          if (!item.system.constructor.metadata?.supplementLevel) break;
          // We don't care about item without class associations
          if (!item.system.class) break;
          // We don't care about items without supplements with levels
          if (!item.system.links?.supplements?.some((s) => s.level)) break;
          /** @type {number} */
          const level = actor?.classes[item.system.class]?.unlevel ?? 0;

          if (level > 0) {
            const p = item.system._onLevelChange?.(0, level, { event: "create" });
            promises.push(p);
          }
          break;
        }
      }
    }

    // Supplements
    if (operation._pf1NoSupplements !== true) {
      const p = this._createSupplements(documents, actor);
      promises.push(p);
    }

    // PF1e-Next ChoiceSet acquisition prompts (before GrantItem so `{choice:...}` templates resolve)
    // followed by GrantItem materialization.
    if (!isRuleLifecycleSuppressed(operation, actor)) {
      const ruleLifecyclePromise = (async () => {
        const choiceRes = await processChoiceSetRulesOnCreate(documents, actor, { operation });
        await processGrantItemRulesOnCreate(documents, actor, {
          operation,
          choicesByItemId: choiceRes.choicesByItemId,
        });
      })();
      promises.push(ruleLifecyclePromise);
    }

    await Promise.all(promises);
  }

  /**
   * On-Update Operation
   *
   * Post-update processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @override
   * @hidden
   * @category CRUD
   * @param {pf1.documents.ItemPF[]} documents - Documents
   * @param {*} operation  - Operations and context data
   * @param {User} user - Triggering user
   */
  static async _onUpdateOperation(documents, operation, user) {
    await super._onUpdateOperation(documents, operation, user);

    if (!user.isSelf) return;
    if (operation.pf1?.action === "migration") return;

    // Operation parent can be ActorDelta, so we try to get the synthetic actor if it exists.
    /** @type {pf1.documents.ActorPF} */
    const actor = operation.parent?.syntheticActor ?? operation.parent;
    if (!(actor instanceof Actor)) return;

    const promises = [];

    for (const item of documents) {
      const changed = operation.updates.find((i) => i._id === item.id);
      if (!changed) continue; // Shouldn't happen

      switch (item.type) {
        case "class": {
          // Update class associations if level changed
          const oldLevel = operation.pf1?.item?.[item.id]?.level ?? 0;
          const newLevel = changed.system?.level ?? oldLevel;
          if (newLevel !== oldLevel) {
            const p = item.system._onLevelChange(oldLevel, newLevel, { event: "update" });
            promises.push(p);

            // We also update all the supplements with levels associated to the class
            const supplements = actor.items.filter((actorItem) => {
              if (!actorItem.system.constructor.metadata?.supplementLevel) return false;
              // class is already handled
              if (actorItem.type === "class") return false;
              if (actorItem.system.class !== item.system.tag) return false;
              return !!actorItem.system.links?.supplements?.some((s) => s.level);
            });

            for (const supplement of supplements) {
              const p = supplement.system._onLevelChange?.(oldLevel, newLevel, { event: "update" });
              promises.push(p);
            }
          }
          break;
        }
        case "buff": {
          const p = item.system._updateTrackingEffect(changed, operation);
          promises.push(p);
          break;
        }
        case "race":
          // Change actor size if the old size is same as old race size.
          if (operation._pf1SizeChanged) {
            const p = actor.update({ "system.traits.size": item.system.size });
            promises.push(p);
          }
          break;
        default:
          // TODO (#2875): handle a way for supplements to be added or removed if
          // the parent link changes the level at which they are granted
          break;
      }
    }

    await Promise.all(promises);
  }

  /**
   * @override
   * @hidden
   * @category CRUD
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    this.container?._refresh?.();

    for (const act of this.actions) {
      act._onDelete();
    }

    const actor = this.actor;
    if (!actor) return;

    // Remove special charge sharing links that don't clear on their own
    const links = this.getLinkedItemsSync("charges");
    if (links.length > 0) {
      for (const link of links) {
        if (link.links.charges) {
          delete link.links.charges;
          link.reset();
        }
      }
    }

    // Handle Size Change no longer affecting actor
    // TODO: Move this to actor so it's done only once
    if (this.adjustsSize) {
      this.actor?._updateTokenSize();
    }
  }

  /**
   * Pre-Delete Operation
   *
   * Blocks deletion of granted items whose `onDeleteActions.grantee === "restrict"` while their
   * granting parent item remains active on the actor.
   *
   * @override
   * @hidden
   * @category CRUD
   * @param {pf1.documents.ItemPF[]} documents - Documents
   * @param {*} operation - Operations and context data
   * @param {User} user - Triggering user
   */
  static async _preDeleteOperation(documents, operation, user) {
    const allowed = await super._preDeleteOperation?.(documents, operation, user);
    if (allowed === false) return false;

    const actor = operation.parent?.syntheticActor ?? operation.parent;
    if (!actor || (typeof Actor !== "undefined" && !(actor instanceof Actor))) return;

    const plan = planItemGrantDeletionEffects(documents, actor, operation);
    if (!plan.allowed) {
      globalThis.ui?.notifications?.warn?.(plan.reason);
      return false;
    }
  }

  /**
   * On-Delete Operation
   *
   * Post-delete processing so awaiting the original operation has all secondary updates completed when it returns.
   *
   * @override
   * @hidden
   * @category CRUD
   * @param {pf1.documents.ItemPF[]} documents - Documents
   * @param {*} operation  - Operations and context data
   * @param {User} user - Triggering user
   */
  static async _onDeleteOperation(documents, operation, user) {
    await super._onDeleteOperation(documents, operation, user);

    if (!user.isSelf) return;

    // Operation parent can be ActorDelta, so we try to get the synthetic actor if it exists.
    /** @type {pf1.documents.ActorPF} */
    const actor = operation.parent?.syntheticActor ?? operation.parent;
    if (!(actor instanceof Actor)) return;

    const promises = [];

    for (const item of documents) {
      switch (item.type) {
        case "class": {
          // Adjust associations if any exist
          const prevLevel = item.system.level ?? 0;
          if (prevLevel > 0) {
            const p = item.system._onLevelChange(prevLevel, 0, { event: "delete" });
            promises.push(p);
          }

          // Remove spellcasting entry associated with this class, if it has casting defined
          const tag = item.system.tag;
          if (!tag || !item.system.casting?.type) continue;

          const profiles = actor.itemTypes.spellcasting.filter((sb) => sb.system.class === tag);
          if (profiles.length) {
            const p = actor.deleteEmbeddedDocuments("Item", profiles.map((b) => b.id));
            promises.push(p);
          }
          break;
        }
        default: {
          if (!item.system.constructor.metadata?.supplementLevel) break;
          // We don't care about item without class associations
          if (!item.system.class) break;
          // We don't care about items without supplements with levels
          if (!item.system.links?.supplements?.some((s) => s.level)) break;
          /** @type {number} */
          const prevLevel = actor?.classes[item.system.class]?.unlevel ?? 0;

          if (prevLevel > 0) {
            const p = item.system._onLevelChange?.(prevLevel, 0, { event: "delete" });
            promises.push(p);
          }
          break;
        }
      }
    }

    // PF1e-Next GrantItem cascade / detach deletion handling
    promises.push(processGrantItemRulesOnDelete(documents, actor, operation));

    await Promise.all(promises);
  }

  /**
   * Collect information on supplemental items and create them
   *
   * @internal
   * @param {Array<pf1.documents.ItemPF>} items - Array of items to draw supplemental data from
   * @param {pf1.documents.ActorPF} actor - Owner
   */
  static async _createSupplements(items, actor) {
    const allSupplements = new foundry.utils.Collection();

    let t0 = performance.now();
    /**
     * @param {pf1.documents.ItemPF} item - The item from where to collect supplements.
     * @param {string} [classLink] - Class to link the supplements to.
     * @param {number} [_depth=0] - Recursion depth.
     * @returns {Promise<void>}
     */
    const collect = async (item, classLink, _depth = 0) => {
      classLink ??= item.system.class;
      const classLinkLevel = actor.itemTypes.class.find((c) => c.system.tag === classLink)?.system.level;
      const supplements = item.system.links?.supplements ?? [];

      // Log slow fetches occasionally
      const t1 = performance.now();
      if (t1 - t0 >= 2_000) {
        console.debug("PF1 | Fetching", supplements.length, "supplements for", item.name);
        t0 = t1;
      }

      // Collect supplements
      const newItemData = [];
      for (const supplement of supplements) {
        const { uuid, level } = supplement;
        if (!uuid) continue; // Erroneous supplement data
        if (level) continue; // This should be handled with `_onLevelChange`
        const extraItem = await fromUuid(uuid);
        if (!extraItem) {
          // TODO: Display notification instead when this is from UI interaction.
          console.warn("PF1 | Supplement", uuid, "not found for", item.name, item);
          continue;
        }

        const itemData = extraItem.inCompendium
          ? game.items.fromCompendium(extraItem, { clearFolder: true })
          : extraItem.clone({}, { addSource: true }).toObject();

        foundry.utils.setProperty(itemData, "flags.pf1-next.source", uuid);

        const old = allSupplements.get(uuid);
        if (old) old.count += 1;
        else {
          allSupplements.set(uuid, { parent: item, item: extraItem, data: itemData, count: 1, classLink, uuid });
          newItemData.push(itemData);
        }
      }

      if (newItemData.length === 0) return;

      // TODO: Make the limits here configurable?
      if (_depth > 3) {
        return void console.warn("Stopping collecting supplements deeper than 3 layers");
      }
      if (allSupplements.size > 100 && newItemData.length > 0) {
        return void console.warn(`Too many supplements (${allSupplements.size}), stopping collecting more`);
      }

      for (const newItem of newItemData) {
        // TODO: Somehow add child relation to the children
        await collect(newItem, classLink, _depth + 1);
      }
    };

    // Collect supplements for all items
    for (const item of items) {
      await collect(item);
    }

    // Do additional preparation on collected data
    const lastSortOrder = {};

    const createData = [];
    for (const supplement of allSupplements) {
      const { item, data: itemData, count } = supplement;

      // Adjust quantity of physical items if more than one was added of the same item
      if (item.isPhysical && itemData.system.quantity > 0) {
        itemData.system.quantity *= count;
      }
      // Inherit class link
      if (supplement.classLink && item.type === "feat" && item.system.subType === "classFeat") {
        itemData.system.class = supplement.classLink;
      }

      // Sort to end of the item list of their type
      const oldItemsOfSameType = actor.itemTypes[itemData.type] ?? [];
      lastSortOrder[itemData.type] ??= Math.max(0, ...oldItemsOfSameType.map((i) => i.sort || 0));
      itemData.sort = lastSortOrder[itemData.type];
      lastSortOrder[itemData.type] += CONST.SORT_INTEGER_DENSITY;

      // Create item
      createData.push(itemData);

      // Add non-physical items multiple times if so listed & requested
      // TODO: Somehow ensure this is intentional and not due to finding same item from multiple items
      if (!item.isPhysical && count > 1) {
        for (let i = 1; i < count; i++) {
          createData.push(itemData);
        }
      }
    }

    // Create supplements
    const newItems = await actor.createEmbeddedDocuments("Item", createData, {
      _pf1NoSupplements: true,
      render: false, // Following child link creation causes render again
    });

    // Add child links
    const updates = new foundry.utils.Collection();
    const allItems = [...items, ...newItems];

    /** @type {foundry.utils.Collection<string, pf1.documents.ItemPF>} */
    for (const item of newItems) {
      const source = pf1.utils.internal.uniformUuid(item.getFlag("pf1-next", "source"));
      const parent = allItems.find((i) =>
        i.system.links?.supplements?.some((si) => pf1.utils.internal.uniformUuid(si.uuid) === source),
      );
      if (!parent) {
        console.warn(item.name, "parent not found!", source, allItems);
        continue;
      }

      let update = updates.get(parent.id);
      if (!update) {
        update = { system: { links: { children: [] } } };
        update._id = parent.id;
        updates.set(parent.id, update);
      }
      update.system.links.children.push({
        uuid: foundry.utils.buildRelativeUuid(item, actor),
      });
    }

    await actor.updateEmbeddedDocuments("Item", [...updates]);
  }

  /* ----- General Functionality ----- */

  /**
   * Item name
   *
   * @category Advanced
   * @param {boolean} [asPlayer=false] - If true, return value players see.
   * @returns {string} - Item name
   */
  getName(asPlayer = false) {
    return this.system.getName?.(asPlayer) ?? this.name;
  }

  /**
   * Use
   *
   * Wrapper for {@link pf1.models.components.Action.use() Action.use()} with action selection.
   *
   * @see {@link pf1.components.ActionUseData}
   * @category User
   * @param {object} options - Options passed to {@link pf1.models.components.Action.use() Action#use()}
   * @param {string} [options.actionId]
   * @param useOptions
   * @throws {Error} - If attempted to be used with no actions or invalid action ID
   * @returns {Promise<ActionUse | pf1.components.ActionUseData | void>} - Action use, shared data, or nothing.
   */
  async use(useOptions = {}) {
    // Route PF1e-Next metamagic or spell-card casts cleanly through `alt-spell-bridge.mjs`
    if (
      this.type === "spell"
      && this.actor
      && useOptions?.legacy !== true
      && (useOptions?.pf1NextMetamagic || useOptions?.pf1NextSpellCard === true)
    ) {
      const { executeSpellCast } = await import("../applications/actor/alt-spell-bridge.mjs");
      const res = await executeSpellCast({
        actor: this.actor,
        spell: this,
        actionId: useOptions.actionId ?? null,
        pf1NextMetamagic: useOptions.pf1NextMetamagic ?? null,
        skipRodDebit: Boolean(useOptions.skipRodDebit),
        skipTemplate: Boolean(useOptions.skipTemplate),
        targets: useOptions.targets,
        placedRegion: useOptions.placedRegion,
      });
      if (res?.cancelled) return null;
      if (res?.blocked) return { err: res.reason ?? "blocked" };
      const totalChargeCost = res?.profile?.isAtWill
        ? 0
        : (res?.profile?.usesSpellPoints ? (res?.profile?.spellPointCost ?? 1) : 1);
      return {
        ...res,
        shared: { totalChargeCost },
      };
    }

    // If datamodel has use function, prefer it.
    if (typeof this.system.use === "function") {
      return this.system.use(useOptions);
    }

    let { actionId, ...options } = useOptions;

    if (this.actions.size === 0) {
      ui.notifications.error("PF1.Error.NoActionUse", { localize: true, console: false });
      throw new Error("Can not use items with no actions!");
    }

    /** @type {pf1.models.components.Action | undefined} */
    let action;
    if (actionId) {
      action = this.actions.get(actionId);
    }
    else if (this.actions.size > 1 && options.skipDialog !== true) {
      actionId = await pf1.applications.ActionSelector.open({ document: this });
      if (!actionId) {
        console.debug(`PF1 | User cancelled use of "${this.name}"`);
        return null; // No action chosen
      }
      action = this.actions.get(actionId);
    }
    else {
      action = this.defaultAction;
    }

    if (!action) {
      ui.notifications.error("PF1.Warning.NoActionInItem", {
        format: { item: this.name, action: actionId ?? _loc("PF1.NonApplicable") },
      });
      throw new Error(`Could not find action by ID of "${actionId}"`);
    }

    return action.use(options);
  }

  /**
   * Generic charge addition (or subtraction) function that either adds charges
   * or quantity, based on item data.
   *
   * @category User
   * @param {number} value - The amount of charges to add.
   * @param {object} [options] - Optional charge context (e.g. `{ slotLevel }` for spontaneous metamagic casts).
   * @returns {Promise<this | void>} - Updated document or undefined if no update is possible.
   */
  async addCharges(value = 0, options = {}) {
    if (value === 0) return;

    // Add link charges
    const link = this.links.charges;
    if (link) return link.addCharges(value, options);

    return this.system.addCharges(value, options);
  }

  /**
   * Is the item is fully functional.
   *
   * This returns composite result of if the item is equipped, has quantity, is not disabled, is not out of charges, etc.
   * and is not representative if the item can be set active or not via {@link setActive}.
   *
   * @see {@link activeState}
   * @see {@link pf1.models.item.abstract.BaseItemModel.isActive}
   * @remarks
   * - This queries `this.system.isActive` for the actual state.
   * @category User
   * @type {boolean}
   */
  get isActive() {
    return this.system.isActive ?? true;
  }

  /**
   * If the item can be activated via {@link setActive}.
   *
   * {@link isActive} can return variable state independent of the toggle that {@link setActive} controls, this returns .
   *
   * @see {@link pf1.models.item.abstract.BaseItemModel.activeState}
   * @remarks
   * - This queries `this.system.activeState` for the actual state.
   *
   * @category User
   * @type {boolean}
   */
  get activeState() {
    return this.system.activeState ?? this.system.isActive;
  }

  /**
   * Set item's active state.
   *
   * @see {@link pf1.models.item.abstract.BaseItemModel.setActive}
   *
   * @category User
   * @param {boolean} active - Active state
   * @param {object} [context] - Optional update context
   * @throws {Error} - If item does not support the operation.
   * @returns {Promise<this>} - Update promise if item type supports the operation.
   */

  async setActive(active, context) {
    if (typeof this.system.setActive === "function") return this.system.setActive(active, context);

    throw new Error(`Item type "${this.type}" does not support setActive()`);
  }

  /* ----- Container Helpers ----- */

  /**
   * Is this item inside a container?
   *
   * @remarks
   * - Does not distinguish from the container existing or not, only that the item claims to be so.
   * @category Containers
   * @type {boolean}
   */
  get inContainer() {
    return this.constructor.hasContainer(this);
  }

  /**
   * Container
   *
   * Parent item this is stored inside of.
   *
   * Returns index entry for items in compendiums if the actual item is not cached.
   *
   * @category Containers
   * @returns {pf1.documents.ItemPF<pf1.models.item.ContainerModel> | object | void}
   */
  get container() {
    const containerId = this.flags?.["pf1-next"]?.container ?? this.flags?.pf1?.container;
    let container = this.collection.get(containerId);
    // HACK: Get index entry instead if in compendium
    if (this.collection instanceof foundry.documents.collections.CompendiumCollection) {
      container ??= this.collection.index.get(containerId);
    }
    return container;
  }

  /**
   * Container
   *
   * Unlike {@link container} this ensures the returned value is a document or nothing.
   *
   * @category Containers
   * @returns {Promise<pf1.documents.ItemPF<pf1.models.item.ContainerModel> | void>}
   */
  async getContainer() {
    const container = this.container;
    if (!container) return;
    if (container instanceof Item) return container;
    return foundry.utils.fromUuid(container.uuid);
  }

  /**
   * Get Container for given Entry
   *
   * @example Item directory
   * ```js
   * const container = ItemPF.getContainer(itemlike, game.items);
   * ```
   * @example Actor items
   * ```js
   * const container = ItemPF.getContainer(itemlike, actor.items);
   * ```
   * @example Pack entry
   * ```js
   * const pack = game.packs.get("pf1-next.items");
   * const soap = pack.index.getName("Soap");
   * const container = ItemPF.getContainer(soap, pack);
   * ```
   * @experimental
   * @category Containers
   * @param {pf1.documents.ItemPF | object} entry
   * @param {foundry.utils.Collection<string, pf1.documents.ItemPF>} collection
   * @returns {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel> | object | void}
   */
  static getContainer(entry, collection) {
    const containerId = entry.flags?.["pf1-next"]?.container ?? entry.flags?.pf1?.container;
    if (!containerId) return;

    const isDocument = entry instanceof Item;
    if (isDocument && !entry.pack) return entry.container;

    let container = collection.get(containerId);
    if (collection instanceof foundry.documents.collections.CompendiumCollection) {
      /** @type {object} */
      container ??= collection.index.get(containerId);
    }

    return container;
  }

  /**
   * Is this item inside a container?
   *
   * @example
   * ```js
   * const inContainer = ItemPF.hasContainer(itemlike);
   * ```
   * @remarks
   * - Does not distinguish from the container existing or not, only that the item claims to be so.
   *
   * @category Containers
   * @param {ItemPF | object} - Item document or item data object
   * @type {boolean}
   */
  static hasContainer(entry) {
    return (entry.flags?.["pf1-next"]?.container ?? entry.flags?.pf1?.container)?.length > 0;
  }

  /**
   * Root item.
   *
   * Specifically the item at bottom of the container tree.
   *
   * @deprecated - May no longer be needed.
   * @internal
   * @category Deprecated
   * @type {pf1.documents.ItemPF}
   */
  get rootItem() {
    const container = this.container;
    return container?.container ?? container ?? this;
  }

  /* --- Data Preparation --- */

  /**
   * @override
   * @hidden
   */
  prepareData() {
    super.prepareData();

    // Prepare dependent data only if there's no actor or actor initialization has happened.
    // These are normally called by the actor data prep
    if (!this.actor || !this.id) {
      this._prepareDependentData();
      this._finalizeData();
    }
  }

  /**
   * Prepare temporary item
   *
   * Required to properly prepare an item that is attached to an actor but not part of the actual document.
   *
   * Needed only for temporary items that have a fake ID.
   *
   * @experimental
   */
  _prepareTemporary() {
    this._prepareDependentData();
    this._finalizeData();
  }

  /**
   * @override
   * @hidden
   */
  prepareBaseData() {
    super.prepareBaseData();

    if (this.inContainer) this.system.adjustContained?.();
  }

  /**
   * Prepare data dependent on other items
   *
   * This should be run in Item.prepareDerivedData() if no actor is present,
   * or in actor's prepareDerivedData after document preparation is done.
   *
   * @internal
   * @param {boolean} final
   */
  _prepareDependentData() {
    // Update changes
    if ("changes" in this.system.schema.fields) {
      this.changes = this._refreshCollection(this.changes, this.system.changes, pf1.models.components.Change);
    }

    if ("scriptCalls" in this.system.schema.fields) {
      this.scriptCalls = this._refreshCollection(
        this.scriptCalls,
        this.system.scriptCalls,
        pf1.models.components.ScriptCall,
      );
    }

    if ("uses" in this.system.schema.fields) {
      this.system._updateMaxUses?.();
      this.system._updateChargeLinking?.();
    }

    this.system._prepareDependentData?.();
  }

  /**
   * Finalize data after actor and items are guaranteed to be ready.
   *
   * Other items may not have yet run _finalizeData() however.
   *
   * @protected
   */
  _finalizeData() {
    this.system._finalizeData?.();

    if ("actions" in this.system.schema.fields) {
      /** @type {foundry.utils.Collection<string, pf1.models.components.Action>} */
      this.actions = this._refreshCollection(this.actions, this.system.actions, pf1.models.components.Action);
    }
  }

  /**
   * Refresh collection of stable references.
   * The collection itself is not guaranteed to be stable.
   *
   * @hidden
   * @internal
   * @template {foundry.abstract.DataModel} T
   * @param {foundry.utils.Collection<string, T>} prior - Old collection
   * @param {Record<any,object>} entries - Record of current entries
   * @param {new (...args:any[]) => T} cls - DataModel to initialize entries
   * @returns {foundry.utils.Collection<string, T>} - Collection to replace the old
   */
  _refreshCollection(prior, entries, cls) {
    const collection = new foundry.utils.Collection();

    for (const [id, entry] of Object.entries(entries ?? {})) {
      const old = prior.get(id);
      if (old) {
        old.replaceSource({ ...entry._source, _id: id });
        collection.set(id, old);
      }
      else {
        collection.set(id, new cls({ ...entry._source, _id: id }, { parent: this.system, strict: false }));
      }
    }

    for (const e of prior) {
      if (!collection.has(e.id)) {
        e._onDelete?.();
      }
    }

    return collection;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  getRollData(options = {}) {
    let result;
    if (typeof this.system.getRollData === "function") {
      result = this.system.getRollData(options);
    }
    else if (this.actor) {
      result = this.actor.getRollData(options);
    }
    else {
      // TODO: Error instead?
      // console.debug("PF1 | No item.system.getRollData() and no actor to retrieve roll data from");
      result = {
        item: pf1.utils.deepClone(this.system),
      };
    }

    const hookId = "pf1.rollData";
    pf1.utils.internal.callOldHook("pf1GetRollData", hookId, this, result);
    pf1.utils.internal.callHook(hookId, this, result);

    return result;
  }

  /**
   * Is this item usable at base level, disregarding per-action details.
   *
   * @type {boolean}
   */
  get canUse() {
    return this.system.canUse ?? this.system.isActive;
  }

  /**
   * Determines the starting data for an ActiveEffect based off this item.
   *
   * @param {object} options - Additional options
   * @param {object} options.rollData - Roll data
   * @returns {Promise<object>} - Active Effect creation data
   */
  async getEffectData(options = {}) {
    const result = {
      name: this.name,
      img: this.img,
      transfer: true,
      duration: {},
      start: {},
      disabled: this.system.isActive === false,
    };

    await this.system._augmentEffectData?.(result, options);

    return result;
  }

  /**
   * Aura strength as number from 0 to 4.
   *
   * @see {@link pf1.config.auraStrengths}
   *
   * @type {number}
   */
  get auraStrength() {
    return this.system.auraStrength ?? 0;
  }

  /**
   * Returns labels for this item
   *
   * @param {object} [options={}] - Additional options
   * @param {string} [options.actionId] - ID of one of this item's actions to get labels for; defaults to first action
   * @param {object} [options.rollData] - Roll data to use.
   * @param {boolean} [options.isolated] - Is this isolated use? If true, more data is included.
   * @returns {Record<string, string>} This item's labels
   */
  getLabels({ actionId, ...options } = {}) {
    const { rollData, isolated } = options;

    const action = actionId ? this.actions.get(actionId) : this.defaultAction;

    const labels = action?.getLabels(options) ?? {};

    labels.activation ||= pf1.config.abilityActivationTypes.passive; // Default passive if no action is present
    if (!action) labels.noAction = true;
    if (!action || action.activation.type === "passive") labels.isPassive = true;
    labels.hasEffect = Boolean(
      labels.range || labels.area || labels.target || labels.effect || labels.duration || labels.savingThrow,
    );

    const typeLabelId = `PF1.Subtypes.Item.${this.type}.${this.subType}.one`;
    labels.type = game.i18n.has(typeLabelId) ? _loc(typeLabelId) : undefined;

    // Get labels from model
    this.system.getLabels?.(labels, { actionId, rollData, isolated });

    return labels;
  }

  /**
   * Get full description.
   *
   * @category Advanced
   * @param options - @see {@link pf1.models.item.abstract.BaseItemModel.getDescription}
   * @returns {ReturnType<pf1.models.item.abstract.BaseItemModel["getDescription"]>}
   */
  async getDescription(options = {}) {
    return this.system.getDescription?.(options) ?? "";
  }

  /**
   * Display the chat card for an Item as a message in chat
   *
   * @deprecated - Use `system.displayCard()` or other function instead
   * @category User
   * @param {object} [messageData={}] - Optional data that will be merged into the message data.
   * @param {object} [options=[]] Additional options.
   * @param {pf1.documents.TokenDocumentPF} [options.token] Relevant token if any.
   * @returns {Promise<pf1.documents.ChatMessagePF | void>} Chat message instance if one was created.
   */
  async displayCard(messageData = {}, options) {
    foundry.utils.logCompatibilityWarning("ItemPF#displayCard() is deprecated in favor of item.system.displayCard()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.system.displayCard?.(messageData, options);
  }

  /* ----- GENERICS ----- */

  /**
   * Base material
   *
   * @type {string | null}
   */
  get baseMaterial() {
    return this.system.baseMaterial || null;
  }

  /**
   * The item's actual material.
   *
   * @type {string | null}
   */
  get normalMaterial() {
    return this.system.normalMaterial || null;
  }

  /**
   * The item's material addons.
   *
   * @type {Set<string>}
   */
  get addonMaterial() {
    return this.system.addonMaterial ?? new Set();
  }

  /**
   * The item's alignment attributes, or `null` if the item has no alignment attributes
   *
   * @type {string | null}
   */
  get alignments() {
    return this.system.alignments ?? null;
  }

  /** @type {pf1.models.components.Action | void} */
  get defaultAction() {
    const actions = [...this.actions].sort((a, b) => a.sort - b.sort);
    return actions[0];
  }

  /**
   * Returns `true` if any of this item's actions have an attack, see {@link pf1.models.components.Action#hasAttack}.
   *
   * @type {boolean}
   */
  get hasAttack() {
    return this.actions?.some((o) => o.hasAttack) ?? false;
  }

  /**
   * Returns `true` if any of this item's actions have a damage roll, see {@link pf1.models.components.Action#hasDamage}.
   *
   * @type {boolean}
   */
  get hasDamage() {
    return this.actions?.some((o) => o.hasDamage) ?? false;
  }

  /** @type {boolean} */
  get hasAction() {
    return this.actions?.size > 0;
  }

  /** @type {boolean} */
  get isSingleUse() {
    return this.system.isSingleUse;
  }

  /** @type {boolean} */
  get isCharged() {
    return this.system.isCharged;
  }

  /**
   * Finite charges
   *
   * @type {boolean}
   */
  get hasFiniteCharges() {
    return this.system.hasFiniteCharges;
  }

  /**
   * Remaining charges
   *
   * @type {number}
   */
  get charges() {
    return this.system.charges;
  }

  /**
   * Consumes or adds charges by default.
   *
   * @type {boolean}
   */
  get autoDeductCharges() {
    return this.getDefaultChargeCost() !== 0;
  }

  /**
   * Get default charge cost for all actions.
   *
   * @deprecated - Use `item.system.getDefaultChargeCost()` instead.
   * @category Deprecated
   * @param {object} [options] Additional options
   * @param {object} [options.rollData] Roll data instance
   * @returns {number} Number for default cost.
   */
  getDefaultChargeCost(options) {
    return this.system.getDefaultChargeCost?.(options) || 0;
  }

  /**
   * Default charge formula.
   *
   * @deprecated - Use `item.system.getDefaultChargeFormula()` instead.
   * @category Deprecated
   * @returns {string} Charge formula
   */
  getDefaultChargeFormula() {
    return this.system.getDefaultChargeFormula?.() || "0";
  }

  /**
   * Maximum possible charges this item can have.
   *
   * @remarks
   * - Can return zero. Usually signifying something has reduced the potential uses below usability.
   * - Can return infinity, signifying lack of limits.
   * @deprecated - Use `item.system.maxCharges` instead.
   * @category Deprecated
   * @type {number}
   */
  get maxCharges() {
    return this.system.maxCharges;
  }

  /**
   * Recharges item's uses, if any.
   *
   * @deprecated - Use `item.system.recharge()` instead.
   * @category Deprecated
   * @param {object} options - Options
   * @param {"round" | "minute" | "hour" | "day" | "week" | "combat" | "any"} [options.period="day"] Recharge period. Use "any" to ignore item's configuration.
   * @param {boolean} [options.exact=false] - Use exact time period. Otherwise "week" for example will also recharge items with "day" period.
   * @param {number} [options.value] - Recharge to specific value, respecting maximum and minimum bounds.
   * @param {boolean} [options.maximize=false] - Recharge to full regardless of recharge formula.
   * @param {boolean} [options.commit=true] - Commit update directly. If false, returns the update data instead.
   * @param {object} [options.rollData] - Roll data instance to use for formulas.
   * @param {object} [options.context] - Update context
   * @returns {Promise<pf1.documents.ItemPF | object | void>} - Promise for the update, update data object, or undefined (no update needed).
   */
  async recharge(options) {
    return this.system.recharge?.(options);
  }

  /**
   * @deprecated - Use `item.system.getProficiency()` instead. To be removed with PF1 v13.
   * @abstract
   * @category Deprecated
   * @param {boolean} [weapon=true] - Get proficiency as a weapon. Armor otherwise.
   * @throws {Error} - If item type does not support proficiency.
   * @returns {boolean} - Whether or not the owner of the item is proficient.
   * @since PF1 v10
   */
  getProficiency(weapon = true) {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#getProficiency() is deprecated in favor of ActionItemModel#getProficiency()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    if (typeof this.system.getProficiency === "function") {
      return this.system.getProficiency(weapon);
    }
    else {
      throw new TypeError(`Item type ${this.type} has no concept of proficiency`);
    }
  }

  /**
   * Is the owning actor proficiency at using this as weapon.
   *
   * @deprecated - Use `item.system.isProficient` instead. Will be removed with PF1 v13.
   * @abstract
   * @category Deprecated
   * @type {boolean}
   * @since PF1 v10
   */
  get isProficient() {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#isProficient is deprecated in favor of ActionItemModel#isProficient",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.isProficient ?? true;
  }

  /**
   * An active effect associated with this item.
   *
   * @remarks
   * - Most item types don't have associated effect.
   *
   * @abstract
   * @type {pf1.documents.ActiveEffectPF | null}
   */
  get effect() {
    return null;
  }

  /**
   * An array containing all action types from this item's actions.
   *
   * @see {@link pf1.config.itemActionTypes}
   * @type {string[]}
   */
  get actionTypes() {
    const actionTypes = this.actions?.map((action) => action.actionType).filter(Boolean) ?? [];
    return [...new Set(actionTypes)];
  }

  /**
   * Linked ammunition item if any.
   *
   * @type {pf1.documents.ItemPF | void}
   */
  get defaultAmmo() {
    return this.actor?.items.get(this.system.ammo?.default);
  }

  /* ----- FOUNDRY API EXTENSIONS ----- */

  /**
   * Configure item before data preparation.
   *
   * @override
   * @hidden
   * @param {object} options - Data model options
   */
  _configure(options = {}) {
    super._configure(options);

    /**
     * An object containing links to other items.
     *
     * @type {Record<string, pf1.documents.ItemPF>}
     */
    this.links = Object.create(null);
    // Add .links.charges getter
    Object.defineProperty(this.links, "charges", {
      get: () => {
        const sourceId = this.system.uses?.source;
        if (!sourceId?.length) return null;
        if (!this.actor) return null;

        return this.actor.system.resources?.[sourceId]?.item;
      },
    });

    /** @type {foundry.utils.Collection<string, pf1.models.components.Action>} */
    this.actions = new foundry.utils.Collection();

    /** @type {foundry.utils.Collection<string, pf1.models.components.ScriptCall>} */
    this.scriptCalls = new foundry.utils.Collection();

    /** @type {foundry.utils.Collection<string, pf1.models.components.Change>} */
    this.changes = new foundry.utils.Collection();
  }

  /**
   * For supporting actions and changes in fromUuid()
   *
   * Synced with Foundry v14.365
   *
   * @override
   * @hidden
   */
  getEmbeddedDocument(embeddedName, id, options) {
    switch (embeddedName) {
      case pf1.models.components.Action.metadata.name:
        return this.actions?.get(id);
      case pf1.models.components.Change.metadata.name:
        return this.changes?.get(id);
      case pf1.models.components.ScriptCall.metadata.name:
        return this.scriptCalls?.get(id);
    }

    return super.getEmbeddedDocument(embeddedName, id, options);
  }

  /**
   * @override
   * @hidden
   * @category Embeds
   */
  async _buildEmbedHTML(config, options = {}) {
    const embed = await super._buildEmbedHTML(config, options);
    if (!embed) {
      return this._embedDescription(config, options);
    }
    return embed;
  }

  /**
   * @override
   * @hidden
   * @category Embeds
   */
  async _createInlineEmbed(content, config, options) {
    const { cite, caption, inline, label } = config ?? {};

    // Turn into book-like reference representation
    // If caption is not disabled or this is not explicitly inline (figure embed uses inline embed internally)
    if (caption === false || inline !== true) {
      return super._createInlineEmbed(content, config, options);
    }

    // Use explicit label or item name with ability type if it has one
    const displayName
      = label
        ?? (this.system.abilityType
          ? `${this.getName()} (${pf1.config.abilityTypes[this.system.abilityType]?.short})`
          : this.getName());

    // Include content link to match `@Embed` behavior
    /**
     * @type {HTMLLinkElement}
     */
    const enrichedHeader = cite === false ? displayName : this.toAnchor({ name: displayName });

    /** @type {HTMLElement | undefined} */
    const firstElement = content.firstElementChild;

    if (firstElement instanceof HTMLParagraphElement) {
      // If the first child is a paragraph, we need to insert the header at start of it (so we don't break it)
      firstElement.prepend(enrichedHeader, ": ");
    }
    else if (firstElement) {
      // For any other HTML tag case we just create a paragraph and insert the header
      const paragraph = document.createElement("p");
      paragraph.append(enrichedHeader, ": ");
      content.prepend(paragraph);
    }
    else {
      // Abnormal content likely due to manual update, validity not important
      if (content.textContent) {
        content.prepend(enrichedHeader, ": ");
      }
      else {
        content.append(enrichedHeader);
      }
    }

    // See Document#_createInlineEmbed
    const embed = new foundry.applications.elements.HTMLDocumentEmbedElement();
    if (content instanceof HTMLCollection) embed.append(...content);
    else embed.append(content);
    return embed;
  }

  /**
   * Copy from {@link foundry.documents.JournalEntryPage#_embedTextPage}
   *
   * @see {@link foundry.documents.JournalEntryPage#_embedTextPage}
   * @override
   * @hidden
   * @category Embeds
   * @param config
   * @param options
   */
  async _embedDescription(config, options = {}) {
    options = { ...options, relativeTo: this };

    const {
      secrets = options.secrets ?? this.isOwner,
      documents = options.documents,
      links = options.links,
      rolls = options.rolls,
      embeds = options.embeds,
      header = false,
    } = config;

    // Ensure class cache is generated (needed by spells and consumables with embedded spell description)
    // Same for skill cache, needed by enrichers
    if (!pf1.utils.packs.classes) await pf1.utils.packs.generateClassCache();
    if (!pf1.utils.packs.skills) await pf1.utils.packs.generateSkillCache();

    const rollData = options.rollData;

    foundry.utils.mergeObject(options, { secrets, documents, links, rolls, embeds });

    const template = document.createElement("template");

    if (header) {
      const headerContent = await this.getDescription({
        header: true,
        body: false,
        identified: this.system.showIdentified,
        rollData,
      });
      if (headerContent?.length) {
        const tempHeader = document.createElement("div");
        tempHeader.innerHTML = headerContent;
        template.content.append(...tempHeader.childNodes);
      }
    }

    const enrichOptions = {
      ...options,
      custom: true,
      evaluate: false, // Embeds can not store roll resolution
      rolls: true, // Inline rolls
      links: true, // Hyperlinks
      documents: true, // @UUIDs
      secrets: false,
    };

    const content = await this.getDescription({
      header: false,
      identified: false,
      rollData,
      container: header !== false,
    });
    if (content) {
      const tempBody = document.createElement("div");
      tempBody.innerHTML = await foundry.applications.ux.TextEditor.implementation.enrichHTML(content, enrichOptions);
      template.content.append(...tempBody.childNodes);
    }

    // Append identified description if it can be shown
    if (this.system.isPhysical && this.system.showIdentified && this.system.description.value) {
      const blockQuote = document.createElement("blockquote");
      blockQuote.className = "identified-properties";
      const identifiedDescription = await this.getDescription({
        header: false,
        identified: true,
        placeholder: false,
        rollData,
      });

      // Do not append blockquote if there's nothing to show
      if (identifiedDescription.length) {
        blockQuote.innerHTML = await foundry.applications.ux.TextEditor.implementation.enrichHTML(
          identifiedDescription,
          enrichOptions,
        );

        // Add header
        const header = document.createElement("header");
        header.classList.add("description-header");
        const h3 = document.createElement("h3");
        h3.textContent = _loc("PF1.Identified.Description");
        header.prepend(h3);
        header.insertAdjacentHTML(
          "beforeend",
          `<div class="description-metadata"><i class="fa-solid fa-user-secret" inert></i></div>`,
        );
        blockQuote.prepend(header);

        template.content.lastElementChild
          .append(blockQuote);
      }
    }

    return template.content;
  }

  /* ----- Changes ----- */

  /**
   * Finds, filters and alters changes relevant to a context, and returns the result (as an array)
   *
   * @remarks - Always returns empty array if no actor is present.
   * @param {"mattack" | "rattack" | "nattack" | "tattack" | "wdamage" | "sdamage" | "rwdamage" | "twdamage" | "mwdamage" | "ndamage" | "rdamage" | "tdamage" | "mdamage"} context - The given context.
   * @returns {pf1.models.components.Change[]} - The matching changes.
   */
  getContextChanges(context = ["attack"]) {
    if (!this.actor) return [];
    const targets = this.getContextStack(context);
    return this.actor.changes.filter((c) => targets.has(c.target));
  }

  /**
   * Retrieve stack of contexts related to the one given.
   *
   * @private
   * @param {Array<string>} contexts Context subtarget ID array.
   * @returns {Set<string>} - Modified context array.
   */
  getContextStack(contexts) {
    const result = new Set(contexts);
    for (const context of contexts) {
      switch (context) {
        case "sattack":
        case "wattack":
        case "mattack":
        case "rattack":
        case "nattack":
        case "tattack":
          result.add("attack");
          break;
        case "wdamage":
        case "sdamage":
          result.add("damage");
          break;
        case "mwdamage":
        case "rwdamage":
        case "twdamage":
          result.add("damage");
          result.add("wdamage");
          break;
      }
    }

    // Add generic ranged damage for ranged weapon damage and thrown weapon damage
    if (result.has("rwdamage") || result.has("twdamage")) {
      result.add("rdamage");
    }

    return result;
  }

  /**
   * Generates lists of change targets this item can have.
   *
   * @param {string} target - The target key, as defined in PF1.buffTargets.
   * @returns {Record<string, string>} A list of changes
   */
  getChangeTargets(target) {
    const result = {};
    // Add specific skills
    if (target === "skill") {
      // Get actor skill tree
      if (this.actor) {
        const tree = this.actor.getSkillTree({ sort: true, sets: false });
        for (const skill of tree) {
          result[`skill.${skill.id}`] = skill.item.system.fullName;
          for (const subskill of skill.children) {
            result[`skill.${subskill.id}`] = subskill.item.system.fullName;
          }
        }
      }
      // Get skill cache
      else {
        for (const [sklId, skl] of Object.entries(pf1.utils.packs.skills)) {
          result[`skill.${sklId}`] = skl.label;
        }
      }
    }
    // Add static subtargets
    else if (foundry.utils.hasProperty(pf1.config.buffTargets, target)) {
      for (const [k, v] of Object.entries(pf1.config.buffTargets[target])) {
        if (!k.startsWith("_") && !k.startsWith("~")) result[k] = v;
      }
    }

    return result;
  }

  /* ----- CRUD Side Effects  ----- */

  /**
   * @override
   * @hidden
   */
  render(force, context) {
    super.render(force, context);

    // Render actions, but only if system data was changed
    if (context?.renderContext === "updateItem" && "system" in context.renderData) {
      for (const action of this.actions) {
        action.render(force, foundry.utils.deepClone(context));
      }
    }
  }

  /**
   * Determine whether this item adjusts actor size
   *
   * @private
   * @readonly
   * @type {boolean}
   */
  get adjustsSize() {
    return this.changes.some((change) => change.target === "size") ?? false;
  }

  /**
   * Determine whether a given change set affects size
   *
   * @internal
   * @param {object} data - Item data
   * @returns {boolean} - Contains size targeting change
   */
  static _hasSizeUpdate(data) {
    const changes = data.system?.changes;
    if (!changes) return false;
    return Object.values(changes).some((change) => change?.target === "size");
  }

  /**
   * Determine whether a given change set affect senses
   *
   * @internal
   * @param {object} updateData - An object containing changeFlags and changes to be inspected.
   * @returns {boolean} - Vision alteration detected
   */
  static _hasVisionUpdate(updateData) {
    if (
      updateData.system?.changeFlags?.includes("lowLightVision")
      || updateData.system?.changeFlags?.includes("seeInvisibility")
      || updateData.system?.changeFlags?.includes("seeInDarkness")
      || updateData.system?.creatureSubtypes !== undefined // Possible "Aquatic" subtype tremorsense update
    ) {
      return true;
    }

    const changes = updateData.system?.changes;
    if (!changes) return false;

    return Object.values(changes).some(
      (change) => change && pf1.config.buffTargets[change.target]?.category === "senses",
    );
  }

  /**
   * Determine whether this item adjusts senses
   *
   * @private
   * @readonly
   * @type {boolean}
   */
  get adjustsVision() {
    const flags = this.system.changeFlags;
    if (flags?.size && (flags.has("lowLightVision") || flags.has("seeInvisibility") || flags.has("seeInDarkness"))) {
      return true;
    }

    // Aquatic subtype grants tremorsense against swimming targets
    if (this.system.creatureSubtypes?.standard?.has("aquatic")) return true;

    return this.changes.some((change) => pf1.config.buffTargets[change.target]?.category === "senses") ?? false;
  }

  /* ----- Dictionary & Boolean Flags ----- */

  /**
   * Sets a boolean flag on this item.
   *
   * @category Flags
   * @param {string} flagName - The name/key of the flag to set.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async addItemBooleanFlag(flagName, context = {}) {
    flagName = String(flagName)
      .replaceAll(/[^\w-]/g, "-")
      .replace(/^-+/, "_");

    const flagData = this.system.toObject().flags?.boolean ?? [];
    const flags = new Set(flagData);

    if (!flags.has(flagName)) {
      flags.add(flagName);
      await this.update({ "system.flags.boolean": [...flags] }, context);
      return true;
    }

    return false;
  }

  /**
   * Removes a boolean flag from this item.
   *
   * @category Flags
   * @param {string} flagName - The name/key of the flag to remove.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async removeItemBooleanFlag(flagName, context = {}) {
    const flagData = this.system.toOBject().flags?.boolean ?? [];
    const flags = new Set(flagData);

    if (flags.has(flagName)) {
      flags.delete(flagName);
      await this.update({ "system.flags.boolean": [...flags] }, context);
      return true;
    }

    return false;
  }

  /**
   * @category Flags
   * @param {string} flagName - The name/key of the flag on this item.
   * @returns {boolean} Whether the flag was found on this item.
   */
  hasItemBooleanFlag(flagName) {
    const flags = this.system.flags?.boolean ?? new Set();
    return flags.has(flagName);
  }

  /**
   * Get all item boolean flags as array.
   *
   * @category Flags
   * @returns {string[]} - Flag keys
   */
  getItemBooleanFlags() {
    const flags = new Set(this.system.toObject().flags?.boolean);

    return [...flags];
  }

  /**
   * Sets a dictionary flag value on this item.
   *
   * @category Flags
   * @param {string} flagName - The name/key of the flag to set.
   * @param {number | string} value - The flag's new value.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async setItemDictionaryFlag(flagName, value, context = {}) {
    flagName = String(flagName)
      .replaceAll(/[^\w-]/g, "-")
      .replace(/^-+/, "_");
    const flags = this.system.flags?.dictionary ?? {};

    if (flags[flagName] !== value) {
      await this.update({ [`system.flags.dictionary.${flagName}`]: value }, context);
      return true;
    }

    return false;
  }

  /**
   * Removes a dictionary flag from this item.
   *
   * @category Flags
   * @param {string} flagName - The name/key of the flag to remove.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async removeItemDictionaryFlag(flagName, context = {}) {
    const flags = this.system.flags?.dictionary ?? {};

    if (flags[flagName] !== undefined) {
      await this.update({ [`system.flags.dictionary.${flagName}`]: _del }, context);
      return true;
    }

    return false;
  }

  /**
   * @category Flags
   * @param {string} flagName - The name/key of the flag to get.
   * @returns {string | number | void} The value stored in the flag.
   */
  getItemDictionaryFlag(flagName) {
    const flags = this.system.flags?.dictionary || {};
    return flags[flagName];
  }

  /**
   * Get all item dictionary flags as array of objects.
   *
   * @category Flags
   * @returns {Record<string, *>} - All dictionary flags
   */
  getItemDictionaryFlags() {
    const flags = this.system.flags?.dictionary || {};
    return flags;
  }

  /* ----- Script Calls ----- */

  /**
   * Executes all script calls on this item of a specified category.
   *
   * @internal
   * @category Internal
   * @param {string} category - The category of script calls to call.
   * @param {Record<string, *>} [extraParams={}] - A dictionary of extra parameters to pass as variables for use in the script.
   * @param {object | pf1.components.ActionUseData} [shared={}] - Shared data object
   * @returns {Promise<object | pf1.components.ActionUseData>} The shared object between calls which may have been given data.
   */
  async _executeScriptCalls(category, extraParams = {}, shared = {}) {
    const categoryInfo = pf1.registry.scriptCalls.get(category);
    if (!categoryInfo) throw new Error(`Invalid script call category attempted execution: "${category}"`);

    /** @type {pf1.models.components.ScriptCall[]} */
    const scripts = (this.scriptCalls?.filter((o) => o.category === category) ?? []).sort(
      (a, b) => b.priority - a.priority,
    );

    shared.item ??= this;
    shared.actor ??= this.actor;
    shared.category = category;

    for (const s of scripts) {
      try {
        await s.execute(shared, extraParams);
        if (categoryInfo.cancelable && shared.reject) {
          console.debug(
            `PF1 | Script call "${category}" execution for "${this.name} (${shared.action?.name})" canceled by script: "${s.name}"`,
          );
          break;
        }
      }
      catch (error) {
        console.error(`Script call execution failed for "${category}" in ${this.name} [${this.uuid}]\n`, error, s);
        // Rethrow to ensure everything cancels
        throw new Error("Error occurred while executing a script call", { cause: error });
      }
    }

    return shared;
  }

  /* ----- Link Data ----- */

  /**
   * Test if specified link can be created.
   *
   * @internal
   * @category Links
   * @param {string} type - The type of link.
   * @param {pf1.documents.ItemPF} item - The target item to link to.
   * @param {object} [options] - Additional options
   * @returns {Promise<boolean>} Whether a link to the item is possible here.
   */
  async _canCreateItemLink(type, item, options = {}) {
    if (!(item instanceof Item)) throw new Error("Item must be instance of Item document");

    if (!["children", "supplements", "classAssociations"].includes(type))
      throw new Error(`Invalid link type: "${type}"`);

    // Don't create link to self
    if (item === this) return false;

    const sameActor = this.actor && item.actor === this.actor;

    // Link happens between items on same actor?
    const linkOnActor = type === "children";
    if (linkOnActor && !sameActor) {
      ui.notifications.warn("PF1.Warning.LinkOwnerMismatch", { localize: true });
      return false;
    }

    // Don't re-create existing links
    const links = this.system.links?.[type] || [];
    for (const link of links) {
      // Use slow matching method to ensure old style links aren't ignored
      const ti = await fromUuid(link.uuid, { relative: this.actor });

      // Duplicate
      if (ti === item) {
        if (type === "supplements" && options.interactive) {
          const templateData = {
            entries: [
              {
                name: ti.name,
                uuid: ti.uuid,
                type: _loc(CONFIG.Item.typeLabels[ti.type]),
              },
            ],
            header: _loc("PF1.Dialog.DuplicateLink.Confirm"),
          };

          const msg = await foundry.applications.handlebars.renderTemplate(
            "systems/pf1-next/templates/internal/consequence-list.hbs",
            templateData,
          );

          const keep = await foundry.applications.api.DialogV2.confirm({
            id: "create-duplicated-link-{id}",
            classes: ["pf1", "duplicate-link"],
            window: {
              title: "PF1.Dialog.DuplicateLink.Title",
              icon: "fa-solid fa-clone",
            },
            content: msg,
            modal: true,
          });

          if (!keep) return false;
          break;
        }
        else {
          ui.notifications.warn("PF1.Warning.NoMultiLink", { localize: true });
          return false;
        }
      }
    }

    switch (type) {
      case "supplements":
        // Must NOT be on actor
        if (item.actor) {
          ui.notifications.error("PF1.Warning.LinkOnlyUnowned", { localize: true });
          return false;
        }
        return true;
      case "children":
        return true;
    }

    return false;
  }

  /**
   * @internal
   * @category Links
   * @param {string} type - The type of link.
   * @param {object} item - The target item to link to.
   * @param {string} uuid - The link identifier for the item.
   * @returns {Array} An array to insert into this item's link data.
   */
  _generateLinkData(type, item, uuid) {
    const result = {
      name: item.name,
      uuid,
    };

    // Remove name for various links
    switch (type) {
      case "supplements":
        // System packs are assumed static
        if (game.packs.get(item.pack)?.metadata.packageType === "system") {
          delete result.name;
        }
        break;
      case "children":
        // Actor local links
        delete result.name;
        break;
    }

    return result;
  }

  /**
   * Creates a link to another item.
   *
   * @category Links
   * @param {"children" | "charges" | "supplement" | "classAssociations"} type - The type of link.
   * @param {pf1.documents.ItemPF} item - The target item to link into this.
   * @param {object} [extraData] - Additional data to store int he link
   * @param {object} [options] - Additional options
   * @returns {Promise<boolean>} - Whether a link was created.
   */
  async createItemLink(type, item, extraData, options = {}) {
    if (!(await this._canCreateItemLink(type, item, options))) {
      console.warn(`Can not create "${type}" link for ${item.name} [${item.uuid}] in ${this.name}`);
      return false;
    }

    const links = this.toObject().system.links?.[type] ?? [];

    const uuid = this.actor ? foundry.utils.buildRelativeUuid(item, this.actor) : item.uuid;

    const linkData = this._generateLinkData(type, item, uuid);
    if (extraData) foundry.utils.mergeObject(linkData, extraData);
    links.push(linkData);

    const itemUpdate = { _id: this.id, [`system.links.${type}`]: links };

    if (this.actor) {
      await this.actor.updateEmbeddedDocuments("Item", [itemUpdate]);
    }
    else {
      await this.update(itemUpdate);
    }

    // Call link creation hook
    pf1.utils.internal.callOldHook("pf1CreateItemLink", "pf1.link.create", false, this, linkData, type);
    Hooks.callAll("pf1.link.create", this, linkData, { type });

    return true;
  }

  /**
   * Get item links of type
   *
   * @category Links
   * @param {string} type - Link type
   * @param {boolean} includeLinkData - Include link data, return value changes from item array to object array
   * @param {object} [options={}] - Additional options
   * @param {Set} [options._results] - Internal use only.
   * @param {boolean} [options.recursive=false] - Retrieved linked items recursively.
   * @returns {Promise<pf1.documents.ItemPF[] | object[]>} - Linked items, or objects with linked items and additional data
   */
  async getLinkedItems(type, includeLinkData = false, { recursive = false, _results } = {}) {
    const items = this.system.links?.[type];
    if (!items) return [];

    const results = _results ?? new Set();
    for (const l of items) {
      if (!l.uuid) continue;
      const item = await fromUuid(l.uuid, { relative: this.actor });
      if (item) {
        if (includeLinkData) {
          if (results.some((i) => i.item === item)) continue;
        }
        else if (results.has(item)) continue;

        if (includeLinkData) results.add({ item, linkData: l });
        else results.add(item);

        // Recursive
        if (type !== "charges" && recursive) {
          await item.getLinkedItems(type, { recursive, includeLinkData, _results: results });
        }
      }
    }

    return [...results];
  }

  /**
   * Retrieve list of linked items for a type, synchronously.
   * Intended mainly for fetching child or charge links quickly.
   *
   * @example
   * ```js
   * const childItems = item.getLinkedItemsSync("children");
   * ```
   *
   * @category Links
   * @param {string} type Link type, e.g. "children", "charges", or "classAssociations"
   * @param {object} [options={}] - Additional options
   * @param {boolean} [options.recursive=false] - Retrieve links recursively.
   * @param {Set<string>} [options._results] - Internal use only
   * @returns {pf1.documents.ItemPF[] | object[]} Linked items or their compendium index data
   */
  getLinkedItemsSync(type, { recursive = false, _results } = {}) {
    const links = this.system.links?.[type];
    if (!links) return [];

    const results = _results ?? new Set();
    for (const linkData of links) {
      if (!linkData.uuid) continue;

      const parsed = foundry.utils.parseUuid(linkData.uuid, { relative: this.actor });
      const item = this.actor?.items.get(parsed?.id);
      if (!item || results.has(item)) continue;
      results.add(item);

      // Recursive
      if (type !== "charges" && recursive) {
        item.getLinkedItemsSync(type, { recursive, _results: results });
      }
    }

    return [...results];
  }

  /**
   * Get all items linked by any means.
   *
   * @category Links
   * @returns {Promise<pf1.documents.ItemPF[]>} - Linked items
   */
  async getAllLinkedItems() {
    const result = [];

    for (const items of Object.values(this.system.links ?? {})) {
      for (const l of items) {
        if (!l.uuid) continue;
        const item = await fromUuid(l.uuid, { relative: this.actor });
        if (item) result.push(item);
      }
    }

    return result;
  }

  /**
   * Removes all link references to an item.
   *
   * @category Links
   * @param {string} uuid - The UUID of the item to remove links to.
   * @param {object} [options={}] - Additional options
   * @param {boolean} [options.commit=true] - Commit changes to database. If false, resulting update data is returned instead.
   * @returns {Promise<pf1.documents.ItemPF | object | void>} - Updated document, update data, or undefined
   */
  async removeItemLink(uuid, { commit = true } = {}) {
    const updateData = {};
    for (const [type, linkItems] of Object.entries(this.system.links ?? {})) {
      const items = foundry.utils.deepClone(linkItems);
      const idx = items.findIndex((item) => item.uuid === uuid);
      if (idx !== -1) {
        items.splice(idx, 1);
        updateData[`system.links.${type}`] = items;
      }
    }

    if (!foundry.utils.isEmpty(updateData)) {
      if (commit) return this.update(updateData);
      return updateData;
    }
  }

  /* ----- DEPRECATIONS ----- */

  /**
   * Determines the starting data for an ActiveEffect based off this item.
   *
   * @deprecated - Use {@link getEffectData()} instead. Will be removed with PF1 v13.
   * @category Deprecated
   * @param options
   * @returns {ReturnType<typeof this.getEffectData>}
   */
  async getRawEffectData(options) {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#getRawEffectData() is deprecated in favor of ItemPF#getEffectData()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.getEffectData(options);
  }

  /**
   * Duration of the buff in seconds.
   *
   * @deprecated - Use `item.system.getDuration()` instead. Will be removed with PF1 v13.
   * @internal
   * @category Deprecated
   * @param {object} [options] - Additional options
   * @param {boolean} [options.interactive=false] - Directly triggered from user interaction
   * @param {object} [options.rollData] - Roll data
   * @returns {Promise<number | null>} Duration in seconds or null if if it has no duration.
   */
  async getDuration(options) {
    foundry.utils.logCompatibilityWarning(
      "ItemBuffPF#getDuration() is deprecated in favor of BuffModel#getDuration()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    return this.system.getDuration(options);
  }

  /**
   * Whether the item is tangible physical object in reality.
   *
   * @deprecated - With no replacement. Nonfunctional. To be removed with PF1 v13.
   * @category Deprecated
   * @type {boolean}
   */
  static get isPhysical() {
    foundry.utils.logCompatibilityWarning("ItemPF.isPhysical is deprecated with no replacement", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    throw new Error("ItemPF.isPhysical document can not determine physicalness.");
  }

  /**
   * Whether or not this is a physical item.
   *
   * This queries `system.isPhysical` for actual truth.
   *
   * @deprecated - Query the system datamodel instead.
   * @returns {boolean}
   */
  get isPhysical() {
    return this.system.isPhysical === true;
  }

  /* ----- DEPRECATED ----- */

  /**
   * @deprecated - With no replacement. Nonfunctional. To be removed with PF1 v13.
   * @category Deprecated
   * @type {boolean}
   */
  static get hasChanges() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasChanges is deprecated with no replacement", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    throw new Error("ItemPF.hasChanges can not determine if model has changes.");
  }

  /**
   * @deprecated - With no replacement. To be removed with PF1 v13.
   * @category Deprecated
   * @type {boolean}
   */
  get hasChanges() {
    foundry.utils.logCompatibilityWarning("ItemPF#hasChanges is deprecated with no replacement", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return "changes" in this.system.schema.fields;
  }

  /**
   * @deprecated - With no replacement. Nonfunctional. To be removed with PF1 v13.
   * @category Deprecated
   * @returns
   */
  static get hasActions() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasActions is deprecated with no replacement", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    throw new Error("ItemPF.hasActions can not statically determine if this model has actions.");
  }

  /**
   * {@inheritDoc ItemPF.hasActions:getter}
   *
   * @deprecated - With no replacement. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {boolean}
   */
  get hasActions() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasActions is deprecated with no replacement", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.actions.size > 0;
  }

  /**
   * Should the item show unidentified data
   *
   * @deprecated - Use {@link pf1.models.item.abstract.PhysicalItemModel.showIdentified} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {boolean}
   */
  get showUnidentifiedData() {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#showUnidentifiedData is deprecated in favor of PhysicalItemModel#showIdentified",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.showIdentified !== true;
  }

  /**
   * @deprecated - Use {@link pf1.models.item.SpellModel#slotCost} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {number}
   */
  get slotCost() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#slotCost is deprecated in favor of SpellModel#slotCost", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.system.slotCost ?? NaN;
  }

  /**
   * Hit Dice
   *
   * @deprecated - Use `item.system.hitDice` instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {number}
   */
  get hitDice() {
    foundry.utils.logCompatibilityWarning("ItemClassPF#hitDice is deprecated in favor of ClassModel#hitDice", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.system.hitDice;
  }

  /**
   * Mythic Tier
   *
   * @deprecated - Use `item.system.mythicTier` instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {number}
   */
  get mythicTier() {
    foundry.utils.logCompatibilityWarning("ItemClassPF#mythicTier is deprecated in favor of ClassModel#mythicTier", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.system.mythicTier;
  }

  /**
   * Does the equipment subtype use slots.
   *
   * @deprecated - Use `item.system.hasSlots` instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {boolean}
   */
  get hasSlots() {
    foundry.utils.logCompatibilityWarning(
      "ItemEquipmentPF#hasSlots is deprecated in favor of EquipmentModel#hasSlots",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.hasSlots ?? false;
  }

  /**
   * Retrieve armor proficiency type required by this item.
   *
   * @remarks
   * - Null if no relevant proficiency found. Possibly an error.
   *
   * @deprecated - Use {@link pf1.models.item.EquipmentModel.baseArmorProficiency} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @throws {Error} - If used on item that is not an armor or a shield.
   * @type {keyof typeof pf1.config.armorProficiencies | null}
   * @since PF1 v10
   */
  get baseArmorProficiency() {
    foundry.utils.logCompatibilityWarning(
      "ItemEquipmentPF#baseArmorProficiency is deprecated in favor of EquipmentModel#baseArmorProficiency",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.baseArmorProficiency ?? true;
  }

  /**
   * Creates attack from provided item.
   *
   * @remarks - Only supports weapon item type.
   * @deprecated - Use {@link pf1.models.items.AttackModel.fromItem()} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {pf1.documents.ItemPF} item - Source item
   * @throws {Error} - On unsupported type
   * @returns {AttackData} - Attack item data
   */
  static fromItem(item) {
    foundry.utils.logCompatibilityWarning("ItemAttackPF.fromItem() is deprecated in favor of AttackModel#fromItem()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    // also pf1.models.item.AttackModel.fromItem(item)
    return CONFIG.Item.dataModels.attack.fromItem(item);
  }

  /**
   * @deprecated - With no replacement. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {string}
   */
  get fullDescription() {
    foundry.utils.logCompatibilityWarning("ItemPF#fullDescription is deprecated with no replacement", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.system.description.value;
  }

  /**
   * @deprecated - Use {@link pf1.models.item.SpellModel#effectiveLevel} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.item.SpellModel["effectiveLevel"]>}
   */
  get spellLevel() {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#spellLevel is deprecated in favor of SpellModel#effectiveLevel",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.effectiveLevel;
  }

  /**
   * @deprecated - Use {@link pf1.models.item.SpellModel#casterLevel} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.item.SpellModel["casterLevel"]>}
   */
  get casterLevel() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#casterLevel is deprecated in favor of SpellModel#casterLevel", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.system.casterLevel;
  }

  /**
   * Linked spellbook
   *
   * @deprecated - Use {@link pf1.models.item.SpellModel#getProfile()} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {object | void}
   */
  get spellbook() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#spellbook is deprecated in favor of SpellModel#getProfile()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.system.getProfile?.()?.system;
  }

  /**
   * @deprecated - Use {@link pf1.models.item.SpellModel#getUses} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {...any} args
   * @returns {ReturnType<pf1.models.item.SpellModel["getUses"]>}
   */
  getSpellUses(...args) {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#getSpellUses() is deprecated in favor of SpellModel#getUses()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.system.getUses(...args);
  }

  /**
   * @deprecated - Use {@link pf1.models.item.SpellModel#usesSpellPoints} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.item.SpellModel["usesSpellPoints"]>}
   */
  usesSpellPoints() {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#usesSpellPoints is deprecated in favor of SpellModel#usesSpellPoints",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.usesSpellPoints;
  }

  /**
   * Spell components
   *
   * @example
   * Example with Discern Lies on Cleric
   * ```js
   * spell.getSpellComponents(); // => ["V", "S", "M/DF"]
   * ```
   * Same with compacted components
   * ```js
   * spell.getSpellComponents({compact:true}); // => ["V","S", "DF"]
   * ```
   *
   * @deprecated - Use {@link pf1.models.item.SpellModel#getComponents()} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {object} options - Additional options
   * @param {boolean} [options.compact] - Remove redundant components (e.g. M/DF becomes DF for divine caster)
   * @returns {string[]} - Component keys
   */
  getSpellComponents(options) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#getSpellComponents() is deprecated in favor of SpellModel#getComponents()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    if (this.system instanceof pf1.models.item.SpellModel) {
      return this.system.getComponents(options);
    }

    throw new Error("Invalid item type");
  }

  /**
   * @deprecated - Use {@link pf1.models.item.SpellModel.getMinCLFromData()} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {object} itemData - A spell item's data.
   * @returns {[number,number]} - A tuple containing the spell level and caster level in order.
   */
  static getMinimumCasterLevelBySpellData(itemData) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.getMinimumCasterLevelBySpellData() is deprecated in favor of SpellModel.getMinCLFromData()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return pf1.models.item.SpellModel.getMinCLFromData(itemData);
  }

  /**
   * Get the price of a consumable given the spell level and caster level.
   *
   * @deprecated - Use {@link pf1.models.item.SpellModel.getConsumablePrice} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {...typeof pf1.models.item.SpellModel.getConsumablePrice} args
   * @returns {ReturnType<pf1.models.item.SpellModel.getConsumablePrice>}
   */
  static getConsumablePrice(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.getConsumablePrice() is deprecated in favor of SpellModel.getConsumablePrice()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return pf1.models.item.SpellModel.getConsumablePrice(...args);
  }

  /**
   * Convert spell into a consumable item.
   *
   * @deprecated - Use {@link pf1.models.item.SpellModel.toConsumable} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {...typeof pf1.models.item.SpellModel.toConsumable} args
   * @returns {ReturnType<pf1.models.item.SpellModel.toConsumable>}
   */
  static async toConsumable(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.toConsumable() is deprecated in favor of SpellModel.toConsumable()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return pf1.models.item.SpellModel.toConsumable(...args);
  }

  /**
   * Open Consumable conversion dialog.
   *
   * @deprecated - Use {@link pf1.models.item.SpellModel.toConsumablePrompt} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {...typeof pf1.models.item.SpellModel.toConsumablePrompt} args
   * @returns {ReturnType<pf1.models.item.SpellModel.toConsumablePrompt>}
   */
  static async toConsumablePrompt(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.toConsumablePrompt() is deprecated in favor of SpellModel.toConsumablePrompt()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return pf1.models.item.SpellModel.toConsumablePrompt(...args);
  }

  /**
   * Determine if this spell is domain/school spell.
   *
   * @deprecated - Use {@link pf1.models.item.SpellModel#domain} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {boolean}
   */
  get isDomain() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#isDomain is deprecated in favor of SpellModel#domain", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.system.domain === true;
  }

  /**
   * @deprecated - Use {@link pf1.models.item.SpellModel#getConcentrationDC} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {...any} args
   */
  getConcentrationDC(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#getConcentrationDC() is deprecated in favor of SpellModel#getConcentrationDC()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    this.system.getConcentrationDC(...args);
  }

  /**
   * Returns the displayed value of an item according to multiple options
   *
   * @deprecated - Use {@link pf1.models.item.abstract.PhysicalItemModel.getValue} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {object} [options] - Various optional parameters affecting value calculations
   * @param {boolean} [options.recursive=true] - Whether the value of contained items should be included
   * @param {number} [options.sellValue=0.5] - The sell value multiplier
   * @param {boolean} [options.inLowestDenomination=false] - Whether the value should be returned in the lowest denomination
   * @param {boolean} [options.forceUnidentified=false] - Override whether the value should use the unidentified price
   * @param {boolean} [options.single=false] - Return value of singular item instead of the actual stack. Disables recursive option.
   * @param {boolean} [options.identical=false] - Treat all items in stack as identical (same number of charges).
   * @param {boolean} [options.maximized=false] - Pretend as if the items were fresh  (full charges)
   * @returns {number} The item's value
   */
  getValue(options = {}) {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#getValue() is deprecated in favor of PhysicalItemModel#getValue()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    if (options.sellValue !== 1) {
      options.type = "resale"; // Assume default resale handling
      foundry.utils.logCompatibilityWarning("PhysicalItemModel#getValue() does not use sellValue option", {
        since: "PF1 v12",
        until: "PF1 v13",
      });
    }
    return this.system.getValue(options);
  }

  /**
   * Can equip currently?
   *
   * @deprecated - Use `item.system.canEquip` instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {boolean}
   */
  get canEquip() {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#canEquip is deprecated in favor of PhysicalItemModel#canEquip",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.canEquip;
  }

  /**
   * @deprecated - Use `item.system.isBroken` instead. To be removed with PF1 v13.
   * @category Deprecated
   * @type {boolean}
   */
  get isBroken() {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#isBroken is deprecated in favor of PhysicalItemModel#isBroken",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.isBroken;
  }

  /**
   * @deprecated - Use `item.system.getWeightMultiplier()` instead.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.item.abstract.PhysicalItemModel["getWeightMultiplier"]>}
   */
  getWeightMultiplier() {
    return this.system.getWeightMultiplier();
  }

  /**
   * @deprecated - Use `item.system.getSizeCostMultiplier()` instead.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.item.abstract.PhysicalItemModel["getSizeCostMultiplier"]>}
   */
  getCostMultiplier() {
    return this.system.getSizeCostMultiplier();
  }

  /**
   * @deprecated - Use {@link pf1.models.item.ContainerModel.getCurrency} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @param {object} [options] - Additional options affecting how the value is returned
   * @param {boolean} [options.inLowestDenomination=false] - Whether to return the value in copper, or in gold (default)
   * @returns {ReturnType<pf1.models.item.ContainerModel["getCurrency"]>} - The total amount of currency this item contains, in gold pieces
   */
  getTotalCurrency({ inLowestDenomination = false } = {}) {
    foundry.utils.logCompatibilityWarning(
      "ItemContainerPF#getTotalCurrency() is deprecated in favor of ContainerModel#getCurrency()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.getCurrency({ inLowestDenomination });
  }

  /**
   * Converts currencies to the given currency type
   *
   * @deprecated - With no replaceent. To be removed with PF1 v13.
   * @category Deprecated
   * @param {CoinType} type - Converts as much currency as possible to this type.
   * @returns {Promise<this>} The updated item
   */
  convertCurrency(type = "pp") {
    foundry.utils.logCompatibilityWarning("ItemContainerPF#convertCurrency() is deprecated with no replacement", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    const cp = this.system.getCurrency();
    const currency = pf1.utils.currency.convert(cp, type, { pad: true });

    return this.update({ system: { currency } });
  }

  /**
   * @deprecated - Use {@link pf1.models.item.ContainerModel.getCoinWeight()} instead. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.item.ContainerModel["getCoinWeight"]>}
   */
  _calculateCoinWeight() {
    foundry.utils.logCompatibilityWarning(
      "ItemContainerPF#_calculateCoinWeight() is deprecated in favor of ContainerModel#getCoinWeight()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    return this.system.getCoinWeight();
  }

  /**
   * Attack sources for a specific action.
   *
   * @todo - Move to pf1.models.item.abstract.ActionItemModel
   * @deprecated - Should be moved to {@link pf1.models.item.abstract.ActionItemModel}
   * @category Deprecated
   * @param {string} actionId Action ID
   * @param {object} [options={}] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @returns {object[]|undefined} Array of value and label pairs for attack bonus sources on the main attack, or undefined if the action is missing.
   */
  getAttackSources(actionId, { rollData } = {}) {
    actionId ??= this.defaultAction?.id;

    /** @type {pf1.models.components.Action} */
    const action = this.actions.get(actionId);
    if (!action) throw new Error(`Invalid action ID "${actionId}"`);

    const sources = [];

    const actorData = this.actor?.system;

    if (!actorData) return sources;
    rollData ??= action.getRollData();

    const describePart = (value, name, modifier, sort = 0, id, builtIn = false) => {
      if (value == 0) return;
      sources.push({ value, name, modifier, sort, id, builtIn });
    };

    const isManeuver = action.isCombatManeuver;

    // Unreliable melee/ranged identification
    const sizeBonus = Object.values(isManeuver ? pf1.config.sizeSpecialMods : pf1.config.sizeMods)[rollData.size] || 0;

    // Add size bonus
    if (sizeBonus !== 0) describePart(sizeBonus, _loc("PF1.Size"), "size", -20);

    const changeSources = action.attackSources;

    const effectiveChanges = pf1.utils.changes.getHighestChanges(changeSources, { includeZeroValues: true });
    for (const ic of effectiveChanges) {
      let value = ic.value;
      // BAB override
      if (action.bab && ic._id === "_bab") {
        value = RollPF.safeRollSync(ic.formula, rollData).total || 0;
      }
      describePart(value, ic.flavor, ic.type, -800);
    }

    if (action.ability.attack) {
      const ablMod = actorData.abilities?.[action.ability.attack]?.mod ?? 0;
      describePart(ablMod, pf1.config.abilities[action.ability.attack], "untyped", -50);
    }

    // Attack bonus formula
    // TODO: Don't pre-eval
    const bonusRoll = RollPF.safeRollSync(action.attackBonus || "0", rollData, undefined, undefined, {
      minimize: true,
    });
    if (bonusRoll.total !== 0)
      describePart(bonusRoll.total, bonusRoll.flavor ?? _loc("PF1.AttackRollBonus"), "untyped", -100);

    const system = this.system;

    // Masterwork or enhancement bonus
    // Only add them if there's no larger enhancement bonus from some other source
    const virtualEnh = action.enhancementBonus ?? (system.masterwork ? 1 : 0);
    if (effectiveChanges.every((i) => !(i.type === "enh" && i.value > virtualEnh))) {
      if (Number.isFinite(action.enhancementBonus) && action.enhancementBonus !== 0) {
        describePart(action.enhancementBonus, _loc("PF1.Enhancement.Bonus"), "enh", -300, "enhancement");
      }
      else if (system.masterwork) {
        describePart(1, _loc("PF1.Masterwork"), "enh", -300, "masterwork");
      }
    }

    // Add proficiency penalty
    try {
      if (!this.system.getProficiency(true)) {
        describePart(-4, _loc("PF1.Proficiency.Penalty"), "untyped", -500, undefined, true);
      }
    }
    catch {
      // Ignore proficiency incompatibility.
    }

    // Broken condition
    if (this.system.isBroken) {
      describePart(-2, _loc("PF1.Broken"), "untyped", -500, undefined, true);
    }

    // Add secondary natural attack penalty
    if (action.naturalAttack.primary !== true && system.subType === "natural") {
      const attackBonus = action.naturalAttack?.secondary?.attackBonus || pf1.config.naturalAttacks.secondary.penalty;
      const secondaryModifier = RollPF.safeRollSync(String(attackBonus), rollData).total ?? 0;
      describePart(secondaryModifier, _loc("PF1.NaturalAttack.Secondary"), "untyped", -400, undefined, true);
    }

    // Conditional modifiers
    const conditionals = action.conditionals.filter(
      (c) => c.default && c.modifiers.find((sc) => sc.target === "attack"),
    );
    for (const c of conditionals) {
      for (const cc of c.modifiers) {
        if (cc.subTarget === "allAttack") {
          const bonusRoll = RollPF.safeRollSync(cc.formula, rollData, undefined, undefined, { minimize: true });
          if (bonusRoll.err) {
            console.error("PF1 | Bad Conditional Formula:", cc.formula, "\n", cc, "\n", bonusRoll.err);
          }
          const isRng = !bonusRoll.isDeterministic;
          if (bonusRoll.total === 0 && !isRng) continue;
          const value = isRng ? bonusRoll.formula : bonusRoll.total;
          describePart(value, c.name, cc.type, -5_000, `conditional.${c.id}`, cc.builtIn);
        }
      }
    }

    return sources.sort((a, b) => b.sort - a.sort);
  }

  /**
   * Return attack sources for default action.
   *
   * @todo - Move to pf1.models.item.abstract.ActionItemModel
   * @deprecated - Should be moved to {@link pf1.models.item.abstract.ActionItemModel}
   * @category Deprecated
   * @returns {object[]|undefined} Array of value and label pairs for attack bonus sources on the main attack.
   */
  get attackSources() {
    return this.getAttackSources(this.defaultAction.id);
  }

  /**
   * @deprecated - In favor of {@link pf1.models.components.Action.allDamageSources}. To be removed with PF1 v13.
   * @category Deprecated
   * @param {string} actionId
   * @returns {ReturnType<pf1.models.components.Action["allDamageSources"]>}
   */
  getAllDamageSources(actionId) {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#getAllDamageSources() is deprecated in favor of Action#allDamageSources",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.actions.get(actionId)?.allDamageSources;
  }

  /**
   * Generic damage source retrieval for default action, includes default conditionals and other item specific modifiers.
   *
   * @deprecated - See {@link getAllDamageSources}. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {pf1.models.components.Change[] | undefined} All relevant changes, or undefined if action was not found.
   */
  get allDamageSources() {
    return this.getAllDamageSources(this.defaultAction.id);
  }
}
