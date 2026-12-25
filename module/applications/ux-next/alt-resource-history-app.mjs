/**
 * PF1e-Next Per-Character Combat & Resource Undo/Redo History App & Privacy-Split Storage.
 *
 * Security & Privacy Contract (Review Addendum 2026-12-13 & Zero-Wire L7.1):
 * - PC actors (`actor.type === "character"`): minimized history stored under
 *   `flags["pf1-next"].resourceHistory`, accessible to the actor owner or a GM.
 * - NPC actors (`actor.type !== "character"`): NEVER written to `actor.flags` OR to any
 *   `"world"` / `"user"` DB-replicated setting! Stored exclusively in a `scope: "client"`
 *   GM-only store (`pf1-next.gmNpcResourceHistory`, `window.localStorage`, zero WebSocket
 *   replication) or per-runtime GM-only registry fallback. Non-GM clients calling read,
 *   record, undo, redo, jump, clear, or open on an NPC are cleanly denied with zero data returned.
 *
 * Concurrency & Foundry v14 Contract:
 * - Every mutating operation serializes per `actor.uuid` via `withActorLock(getActorLockKey(actor))`.
 * - Shared GM NPC store read-modify-write cycles serialize via a per-runtime FIFO queue so
 *   concurrent multi-NPC updates (e.g. AoE damage) never overwrite each other.
 * - PC flag writes use `foundry.data.operators.ForcedReplacement.create(...)` when available.
 * - Replay updates tag `{ pf1NextHistoryReplay: true }` so live capture hooks do not echo replays.
 * - Outer window classes omit `"themed"` so PF1e-Next light/dark tokens apply cleanly.
 */

import { encodeFoundryFlagKey } from "../../combat-next/target-defense-adapter.ts";
import { getActorLockKey, withActorLock } from "../../ux-next/actor-lock.ts";
import { paginateItems } from "../../ux-next/formatters.ts";
import {
  GM_NPC_RESOURCE_HISTORY_SETTING,
  HISTORY_REPLAY_UPDATE_OPTION,
  RESOURCE_HISTORY_APP_CONFIG,
  RESOURCE_HISTORY_FLAG_KEY,
  RESOURCE_HISTORY_FLAG_SCOPE,
  RESOURCE_HISTORY_LIMIT,
  RESOURCE_HISTORY_TEMPLATE,
  buildHistoryViewModel,
  buildPcHistoryFlagPatch,
  canAccessActorHistory,
  classifyHistoryKeyEvent,
  createEmptyHistoryState,
  encodeHistoryStorageKey,
  isGmUser,
  isPcActorType,
  isSafeHistoryPathSegment,
  isTrackedHpKey,
  minimizeHistoryEntry,
  normalizeHistoryState,
  planJumpToEntry,
  planRedoStep,
  planUndoHistoryEntry,
  planUndoStep,
  recordResourceChange,
  shouldIgnoreHistoryShortcutTarget,
} from "../../ux-next/history/resource-history-engine.ts";
import { ALT_SHEET_DEFAULT_THEME } from "../actor/alt-helpers.mjs";

const gmNpcFallbackStores = new WeakMap();
const gmNpcStoreQueues = new WeakMap();
const singletonApps = new WeakMap();
const headerBindingCleanups = new WeakMap();

/* -------------------------------------------------------------------------- */
/*  Safe Base Class & Runtime Helpers                                         */
/* -------------------------------------------------------------------------- */

function resolveApplicationBase() {
  const api = globalThis.foundry?.applications?.api;
  if (typeof api?.HandlebarsApplicationMixin === "function" && typeof api?.ApplicationV2 === "function") {
    return api.HandlebarsApplicationMixin(api.ApplicationV2);
  }
  return class FallbackResourceHistoryBase {
    constructor(options = {}) {
      this.options = options;
      this.rendered = false;
      this.element = null;
    }

    async render() {
      this.rendered = true;
      return this;
    }

    async close() {
      this.rendered = false;
      return this;
    }
  };
}

function getActorUuid(actor) {
  const uuid = actor?.uuid;
  if (typeof uuid === "string" && uuid.length > 0) return uuid;
  const id = actor?.id;
  if (typeof id === "string" && id.length > 0) return `Actor.${id}`;
  return "unknown";
}

function isActorOwner(actor, runtime) {
  if (actor?.isOwner === true) return true;
  if (actor?.isOwner === false) return false;
  const userId = runtime?.game?.user?.id;
  const ownerLevel = runtime?.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  if (typeof userId === "string" && actor?.ownership && typeof actor.ownership === "object") {
    return Number(actor.ownership[userId] ?? 0) >= ownerLevel;
  }
  return false;
}

function checkActorAccess(actor, runtime = globalThis) {
  const isGm = isGmUser(runtime?.game?.user);
  if (!actor) {
    return { allowed: false, isGm, isNpc: false, reason: "no-actor" };
  }
  const isNpc = !isPcActorType(actor.type);
  const owner = isActorOwner(actor, runtime);
  const allowed = canAccessActorHistory({
    actorType: actor.type,
    isOwner: owner,
    isGm,
  });
  if (!allowed) {
    return {
      allowed: false,
      isGm,
      isNpc,
      reason: isNpc ? "gm-only" : "not-owner",
    };
  }
  return { allowed: true, isGm, isNpc, reason: null };
}

function getGmNpcFallbackMap(runtime) {
  const key = runtime && typeof runtime === "object" ? runtime : globalThis;
  let map = gmNpcFallbackStores.get(key);
  if (!map) {
    map = new Map();
    gmNpcFallbackStores.set(key, map);
  }
  return map;
}

function getSingletonAppsByActor(runtime) {
  const key = runtime && typeof runtime === "object" ? runtime : globalThis;
  let map = singletonApps.get(key);
  if (!map) {
    map = new Map();
    singletonApps.set(key, map);
  }
  return map;
}

function getRuntimeWorldId(runtime) {
  const worldId = runtime?.game?.world?.id;
  return typeof worldId === "string" && worldId.trim().length > 0 ? worldId.trim() : null;
}

function getNpcStorageKey(runtime, actorUuid) {
  return encodeHistoryStorageKey(actorUuid, getRuntimeWorldId(runtime));
}

function withGmNpcStoreLock(runtime, task) {
  const key = runtime && typeof runtime === "object" ? runtime : globalThis;
  const prev = gmNpcStoreQueues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => task());
  const tail = next.then(() => {}, () => {});
  gmNpcStoreQueues.set(key, tail);
  return next.finally(() => {
    if (gmNpcStoreQueues.get(key) === tail) {
      gmNpcStoreQueues.delete(key);
    }
  });
}

function isClientScopedSettingSafe(runtime) {
  const settings = runtime?.game?.settings;
  if (typeof settings?.get !== "function" || typeof settings?.set !== "function") {
    return false;
  }
  const fullKey = `${RESOURCE_HISTORY_FLAG_SCOPE}.${GM_NPC_RESOURCE_HISTORY_SETTING}`;
  const registry = settings.settings;
  if (!registry || typeof registry.get !== "function") {
    // Fail closed when scope metadata cannot be verified (avoid writing to DB-replicated settings)
    return false;
  }
  const meta = registry.get(fullKey);
  if (!meta || typeof meta !== "object") {
    return false;
  }
  // Zero-Wire L7.1: actively refuse "world" or "user" scoped DB-replicated settings
  return meta.scope === "client";
}

function readGmNpcStoreMap(runtime, npcStore) {
  if (!isGmUser(runtime?.game?.user)) return null;
  if (npcStore && typeof npcStore.readAll === "function") {
    const data = npcStore.readAll();
    return data && typeof data === "object" ? { ...data } : {};
  }
  if (isClientScopedSettingSafe(runtime)) {
    try {
      const raw = runtime.game.settings.get(RESOURCE_HISTORY_FLAG_SCOPE, GM_NPC_RESOURCE_HISTORY_SETTING);
      if (raw && typeof raw === "object") return { ...raw };
      return {};
    }
    catch {
      // Fall through to per-runtime GM-only memory registry when setting read fails
    }
  }
  const fallback = getGmNpcFallbackMap(runtime);
  return Object.fromEntries(fallback.entries());
}

async function writeGmNpcStoreEntry(runtime, actorUuid, state, npcStore) {
  if (!isGmUser(runtime?.game?.user)) {
    throw new Error("GM privileges required to write NPC resource history.");
  }
  const encodedKey = getNpcStorageKey(runtime, actorUuid);
  return withGmNpcStoreLock(runtime, async () => {
    if (npcStore && typeof npcStore.write === "function") {
      await npcStore.write(encodedKey, state);
      return;
    }
    if (isClientScopedSettingSafe(runtime)) {
      try {
        const current = readGmNpcStoreMap(runtime, null) ?? {};
        const nextMap = { ...current, [encodedKey]: state };
        await runtime.game.settings.set(
          RESOURCE_HISTORY_FLAG_SCOPE,
          GM_NPC_RESOURCE_HISTORY_SETTING,
          nextMap,
        );
        return;
      }
      catch {
        // Fall through to per-runtime GM-only memory registry
      }
    }
    getGmNpcFallbackMap(runtime).set(encodedKey, state);
  });
}

function readPcHistoryRaw(actor) {
  if (typeof actor?.getFlag === "function") {
    return actor.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, RESOURCE_HISTORY_FLAG_KEY);
  }
  return actor?.flags?.[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY];
}

async function writePcHistoryState(actor, state) {
  if (!isPcActorType(actor?.type)) {
    throw new Error("Refusing to write NPC resource history to actor flags.");
  }
  if (typeof actor?.update === "function") {
    const patch = buildPcHistoryFlagPatch(state);
    await actor.update(patch, { [HISTORY_REPLAY_UPDATE_OPTION]: true });
    return;
  }
  if (typeof actor?.setFlag === "function") {
    await actor.setFlag(RESOURCE_HISTORY_FLAG_SCOPE, RESOURCE_HISTORY_FLAG_KEY, state);
    return;
  }
  throw new Error("PC actor cannot persist resource history (no update or setFlag method).");
}

function readStateUnlocked(actor, runtime, npcStore) {
  const actorUuid = getActorUuid(actor);
  if (isPcActorType(actor.type)) {
    return normalizeHistoryState(readPcHistoryRaw(actor), actorUuid, RESOURCE_HISTORY_LIMIT);
  }
  if (!isGmUser(runtime?.game?.user)) return null;
  const encodedKey = getNpcStorageKey(runtime, actorUuid);
  if (npcStore && typeof npcStore.read === "function") {
    return normalizeHistoryState(npcStore.read(encodedKey), actorUuid, RESOURCE_HISTORY_LIMIT);
  }
  const map = readGmNpcStoreMap(runtime, npcStore);
  return normalizeHistoryState(map?.[encodedKey], actorUuid, RESOURCE_HISTORY_LIMIT);
}

async function writeStateUnlocked(actor, state, runtime, npcStore) {
  const actorUuid = getActorUuid(actor);
  if (isPcActorType(actor.type)) {
    await writePcHistoryState(actor, state);
    return;
  }
  await writeGmNpcStoreEntry(runtime, actorUuid, state, npcStore);
}

/* -------------------------------------------------------------------------- */
/*  Live Actor Resource Snapshot & Patch Application                          */
/* -------------------------------------------------------------------------- */

function getNestedValue(obj, path) {
  const parts = path.split(".");
  let cur = obj;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return;
    cur = cur[part];
  }
  return cur;
}

function getActorItemById(actor, itemId) {
  if (!itemId || !actor?.items) return null;
  if (typeof actor.items.get === "function") {
    return actor.items.get(itemId) ?? null;
  }
  if (Array.isArray(actor.items)) {
    return actor.items.find((i) => i?.id === itemId) ?? null;
  }
  return null;
}

function getSpellSlotContainer(actor, spellbook, spellLevel) {
  if (!spellbook || spellLevel === undefined || spellLevel === null) return null;
  const spells = actor?.system?.attributes?.spells?.spellbooks?.[spellbook]?.spells;
  if (!spells || typeof spells !== "object") return null;
  return spells[`spell${spellLevel}`] ?? spells[String(spellLevel)] ?? null;
}

function getSpellSlotPath(spellbook, spellLevel, slotField = "value") {
  return `system.attributes.spells.spellbooks.${spellbook}.spells.spell${spellLevel}.${slotField}`;
}

function readActorStanceActive(actor, stanceId) {
  const raw = typeof actor?.getFlag === "function"
    ? actor.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, "activeStances")
    : actor?.flags?.[RESOURCE_HISTORY_FLAG_SCOPE]?.activeStances;
  if (Array.isArray(raw)) return raw.includes(stanceId);
  if (raw && typeof raw === "object") return Boolean(raw[stanceId]);
  return false;
}

function readActorConditionActive(actor, condId) {
  const direct = actor?.system?.attributes?.conditions?.[condId];
  if (typeof direct === "boolean") return direct;
  if (actor?.statuses && typeof actor.statuses.has === "function") {
    return actor.statuses.has(condId);
  }
  return false;
}

/**
 * Reads the current live primitive value on `actor` for a single `ResourceChangePatch`.
 */
export function readActorResourceValue(actor, change) {
  if (!actor || !change) return;
  switch (change.category) {
    case "hp": {
      const val = getNestedValue(actor.system, `attributes.${change.key}`);
      return typeof val === "number" && Number.isFinite(val) ? val : undefined;
    }
    case "spellSlot": {
      if (change.slotField === "prepared" && isSafeHistoryPathSegment(change.itemId)) {
        const item = getActorItemById(actor, change.itemId);
        const val = item?.system?.preparation?.value;
        return typeof val === "number" && Number.isFinite(val) ? val : undefined;
      }
      const container = getSpellSlotContainer(actor, change.spellbook, change.spellLevel);
      if (!container) return;
      const field = change.slotField ?? "value";
      const val = container[field];
      return typeof val === "number" && Number.isFinite(val) ? val : undefined;
    }
    case "itemUses": {
      const item = getActorItemById(actor, change.itemId);
      const val = item?.system?.uses?.value;
      return typeof val === "number" && Number.isFinite(val) ? val : undefined;
    }
    case "ammo": {
      const item = getActorItemById(actor, change.itemId);
      const val = item?.system?.quantity;
      return typeof val === "number" && Number.isFinite(val) ? val : undefined;
    }
    case "buff": {
      const item = getActorItemById(actor, change.itemId);
      if (!item) return;
      return Boolean(item.system?.active);
    }
    case "condition":
      return change.stateId ? readActorConditionActive(actor, change.stateId) : undefined;
    case "stance":
      return change.stateId ? readActorStanceActive(actor, change.stateId) : undefined;
    case "defensePool": {
      const flagKey = change.poolKind === "er" ? "erPoolRemaining" : "drPoolRemaining";
      const poolMap = typeof actor.getFlag === "function"
        ? actor.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, flagKey)
        : actor.flags?.[RESOURCE_HISTORY_FLAG_SCOPE]?.[flagKey];
      if (!poolMap || typeof poolMap !== "object") return;
      const rawId = change.poolId ?? change.key;
      const encodedId = encodeFoundryFlagKey(rawId);
      const rawVal = Object.prototype.hasOwnProperty.call(poolMap, encodedId)
        ? poolMap[encodedId]
        : poolMap[rawId];
      return typeof rawVal === "number" && Number.isFinite(rawVal) ? rawVal : undefined;
    }
    default:
      return;
  }
}

/**
 * Builds a snapshot map for all resource keys referenced by a history state or list of changes.
 */
export function buildCurrentSnapshotForState(actor, state) {
  const snapshot = {};
  const visit = (entries) => {
    for (const entry of entries) {
      for (const ch of entry.changes) {
        if (!Object.prototype.hasOwnProperty.call(snapshot, ch.key)) {
          snapshot[ch.key] = readActorResourceValue(actor, ch);
        }
      }
    }
  };
  visit(state?.undoStack ?? []);
  visit(state?.redoStack ?? []);
  return snapshot;
}

function buildNextStancesValue(actor, stanceUpdates) {
  const current = typeof actor?.getFlag === "function"
    ? actor.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, "activeStances")
    : actor?.flags?.[RESOURCE_HISTORY_FLAG_SCOPE]?.activeStances;

  if (current && typeof current === "object" && !Array.isArray(current)) {
    const nextMap = { ...current };
    for (const [id, active] of stanceUpdates.entries()) {
      nextMap[id] = Boolean(active);
    }
    return nextMap;
  }

  const nextSet = new Set(Array.isArray(current) ? current : []);
  for (const [id, active] of stanceUpdates.entries()) {
    if (active) nextSet.add(id);
    else nextSet.delete(id);
  }
  return Array.from(nextSet);
}

/**
 * Applies planned resource patches to an actor and its embedded items, tagging every document
 * update with `{ pf1NextHistoryReplay: true }` so live capture hooks do not record replays.
 */
export async function applyPlannedResourcePatches(actor, patches) {
  const actorUpdate = {};
  const itemUpdates = new Map();
  const stanceUpdates = new Map();
  const conditionToggles = new Map();

  for (const patch of patches) {
    if (patch.skippedVanishedPool) continue;
    const ch = patch.change;
    const value = patch.targetValue;

    switch (ch.category) {
      case "hp":
        if (isTrackedHpKey(ch.key)) {
          actorUpdate[`system.attributes.${ch.key}`] = value;
        }
        break;
      case "spellSlot":
        if (ch.slotField === "prepared" && isSafeHistoryPathSegment(ch.itemId)) {
          const prev = itemUpdates.get(ch.itemId) ?? {};
          prev["system.preparation.value"] = value;
          itemUpdates.set(ch.itemId, prev);
        }
        else if (isSafeHistoryPathSegment(ch.spellbook) && Number.isInteger(ch.spellLevel) && ch.spellLevel >= 0 && ch.spellLevel <= 9) {
          actorUpdate[getSpellSlotPath(ch.spellbook, ch.spellLevel, ch.slotField ?? "value")] = value;
        }
        break;
      case "itemUses":
        if (isSafeHistoryPathSegment(ch.itemId)) {
          const prev = itemUpdates.get(ch.itemId) ?? {};
          prev["system.uses.value"] = value;
          itemUpdates.set(ch.itemId, prev);
        }
        break;
      case "ammo":
        if (isSafeHistoryPathSegment(ch.itemId)) {
          const prev = itemUpdates.get(ch.itemId) ?? {};
          prev["system.quantity"] = value;
          itemUpdates.set(ch.itemId, prev);
        }
        break;
      case "buff":
        if (isSafeHistoryPathSegment(ch.itemId)) {
          const prev = itemUpdates.get(ch.itemId) ?? {};
          prev["system.active"] = Boolean(value);
          itemUpdates.set(ch.itemId, prev);
        }
        break;
      case "condition":
        if (isSafeHistoryPathSegment(ch.stateId)) {
          if (actor?.system?.attributes?.conditions && typeof actor.system.attributes.conditions === "object") {
            actorUpdate[`system.attributes.conditions.${ch.stateId}`] = Boolean(value);
          }
          else if (typeof actor?.toggleStatusEffect === "function") {
            conditionToggles.set(ch.stateId, Boolean(value));
          }
        }
        break;
      case "stance":
        if (isSafeHistoryPathSegment(ch.stateId)) {
          stanceUpdates.set(ch.stateId, Boolean(value));
        }
        break;
      case "defensePool": {
        const flagKey = ch.poolKind === "er" ? "erPoolRemaining" : "drPoolRemaining";
        const poolKey = encodeFoundryFlagKey(ch.poolId ?? ch.key);
        actorUpdate[`flags.${RESOURCE_HISTORY_FLAG_SCOPE}.${flagKey}.${poolKey}`] = value;
        break;
      }
      default:
        break;
    }
  }

  if (stanceUpdates.size > 0) {
    const nextStances = buildNextStancesValue(actor, stanceUpdates);
    const forcedReplacement = globalThis.foundry?.data?.operators?.ForcedReplacement;
    const path = `flags.${RESOURCE_HISTORY_FLAG_SCOPE}.activeStances`;
    actorUpdate[path] = typeof forcedReplacement?.create === "function"
      ? forcedReplacement.create(nextStances)
      : nextStances;
  }

  const updateOptions = { [HISTORY_REPLAY_UPDATE_OPTION]: true };

  if (Object.keys(actorUpdate).length > 0 && typeof actor?.update === "function") {
    await actor.update(actorUpdate, updateOptions);
  }

  for (const [itemId, data] of itemUpdates) {
    const item = getActorItemById(actor, itemId);
    if (item && typeof item.update === "function") {
      await item.update(data, updateOptions);
    }
  }

  for (const [stateId, active] of conditionToggles) {
    await actor.toggleStatusEffect(stateId, { active, [HISTORY_REPLAY_UPDATE_OPTION]: true });
  }
}

/* -------------------------------------------------------------------------- */
/*  Privacy-Split Public Read / Record / Undo / Redo / Jump API               */
/* -------------------------------------------------------------------------- */

function getCombatStamp(runtime) {
  const combat = runtime?.game?.combat;
  if (!combat || typeof combat !== "object") {
    return { round: null, turn: null };
  }
  const round = typeof combat.round === "number" && Number.isFinite(combat.round)
    ? Math.trunc(combat.round)
    : null;
  const turn = typeof combat.turn === "number" && Number.isFinite(combat.turn)
    ? Math.trunc(combat.turn)
    : null;
  return { round, turn };
}

/**
 * Reads the minimized history state for `actor`.
 * Returns `{ ok: false, denied: true, reason, state: null }` for unauthorized callers
 * (including any non-GM caller targeting an NPC actor).
 */
export function readActorResourceHistory(actor, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) {
    return {
      ok: false,
      denied: true,
      reason: access.reason,
      isNpc: access.isNpc,
      state: null,
    };
  }
  const state = readStateUnlocked(actor, runtime, options.npcStore) ?? createEmptyHistoryState(getActorUuid(actor));
  return {
    ok: true,
    denied: false,
    reason: null,
    isNpc: access.isNpc,
    state,
  };
}

/**
 * Records a forward combat/resource mutation into the actor's privacy-routed history buffer.
 * Serialized per `actor.uuid` via `withActorLock`. Never writes NPC history to `actor.flags`.
 */
export async function recordActorResourceChange(actor, entryInput, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) {
    return {
      ok: false,
      denied: true,
      reason: access.reason,
      isNpc: access.isNpc,
      state: null,
    };
  }

  return withActorLock(getActorLockKey(actor), async () => {
    const actorUuid = getActorUuid(actor);
    const currentState = readStateUnlocked(actor, runtime, options.npcStore) ?? createEmptyHistoryState(actorUuid);
    const combat = getCombatStamp(runtime);
    const user = runtime?.game?.user;

    const preparedEntry = minimizeHistoryEntry({
      ...entryInput,
      actorUuid,
      userId: entryInput.userId ?? (typeof user?.id === "string" ? user.id : null),
      userName: entryInput.userName ?? (typeof user?.name === "string" ? user.name : null),
      round: entryInput.round ?? combat.round,
      turn: entryInput.turn ?? combat.turn,
    });
    if (!preparedEntry) {
      return {
        ok: false,
        recorded: false,
        denied: false,
        reason: "empty-changes",
        isNpc: access.isNpc,
        state: currentState,
      };
    }

    const nextState = recordResourceChange(
      currentState,
      preparedEntry,
      { maxEntries: options.maxEntries ?? RESOURCE_HISTORY_LIMIT },
    );

    await writeStateUnlocked(actor, nextState, runtime, options.npcStore);
    return {
      ok: true,
      recorded: true,
      denied: false,
      reason: null,
      isNpc: access.isNpc,
      state: nextState,
    };
  });
}

/**
 * Executes one serialized Undo or Redo step for `actor` with drift detection.
 * Non-GM callers targeting NPC actors are strictly denied with zero data leaked.
 */
async function stepActorResourceHistory(actor, direction, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) {
    return {
      ok: false,
      denied: true,
      reason: access.reason,
      isNpc: access.isNpc,
      direction,
      plan: null,
      state: null,
      warningMessage: null,
    };
  }

  return withActorLock(getActorLockKey(actor), async () => {
    const actorUuid = getActorUuid(actor);
    const currentState = readStateUnlocked(actor, runtime, options.npcStore) ?? createEmptyHistoryState(actorUuid);
    const currentValues = options.currentValues ?? buildCurrentSnapshotForState(actor, currentState);

    const plan = direction === "undo"
      ? planUndoStep(currentState, currentValues, { strategy: options.strategy })
      : planRedoStep(currentState, currentValues, { strategy: options.strategy });

    if (!plan.ok) {
      return {
        ok: false,
        denied: false,
        reason: "empty",
        isNpc: access.isNpc,
        direction,
        plan,
        state: currentState,
        warningMessage: null,
      };
    }

    if (options.applyPatches !== false) {
      await applyPlannedResourcePatches(actor, plan.patches);
    }
    await writeStateUnlocked(actor, plan.nextState, runtime, options.npcStore);

    if (plan.warningMessage) {
      runtime?.ui?.notifications?.warn?.(plan.warningMessage);
    }

    return {
      ok: true,
      denied: false,
      reason: null,
      isNpc: access.isNpc,
      direction,
      plan,
      state: plan.nextState,
      warningMessage: plan.warningMessage,
    };
  });
}

/**
 * Reverts the most recent combat/resource step for `actor`.
 */
export function undoActorResource(actor, options = {}) {
  return stepActorResourceHistory(actor, "undo", options);
}

/**
 * Reapplies the most recently undone combat/resource step for `actor`.
 */
export function redoActorResource(actor, options = {}) {
  return stepActorResourceHistory(actor, "redo", options);
}

/**
 * Jumps directly to a target entry ID inside `actor`'s undo or redo stack.
 */
export async function jumpActorResourceHistory(actor, targetEntryId, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) {
    return {
      ok: false,
      denied: true,
      reason: access.reason,
      isNpc: access.isNpc,
      plan: null,
      state: null,
      warningMessage: null,
    };
  }

  return withActorLock(getActorLockKey(actor), async () => {
    const actorUuid = getActorUuid(actor);
    const currentState = readStateUnlocked(actor, runtime, options.npcStore) ?? createEmptyHistoryState(actorUuid);
    const currentValues = options.currentValues ?? buildCurrentSnapshotForState(actor, currentState);
    const plan = planJumpToEntry(currentState, targetEntryId, currentValues);

    if (!plan.ok) {
      return {
        ok: false,
        denied: false,
        reason: "not-found",
        isNpc: access.isNpc,
        plan,
        state: currentState,
        warningMessage: plan.warningMessage,
      };
    }

    if (options.applyPatches !== false) {
      await applyPlannedResourcePatches(actor, plan.patches);
    }
    await writeStateUnlocked(actor, plan.nextState, runtime, options.npcStore);

    if (plan.warningMessage) {
      runtime?.ui?.notifications?.warn?.(plan.warningMessage);
    }

    return {
      ok: true,
      denied: false,
      reason: null,
      isNpc: access.isNpc,
      plan,
      state: plan.nextState,
      warningMessage: plan.warningMessage,
    };
  });
}

/**
 * Undoes a specific resource history entry by ID (per-row icon-only Undo button):
 * refunds the accidental spell slot, Smite/Ki/Bomb/item use, or HP delta,
 * marks the entry `undone: true` (blocking double-undo), appends a refund audit entry,
 * and re-renders the open Resource History drawer cleanly.
 *
 * @param {object} actor
 * @param {string} entryId
 * @param {object} [options={}]
 * @returns {Promise<object>}
 */
export async function undoResourceHistoryEntry(actor, entryId, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) {
    return {
      ok: false,
      denied: true,
      reason: access.reason,
      isNpc: access.isNpc,
      plan: null,
      state: null,
      warningMessage: null,
    };
  }

  const result = await withActorLock(getActorLockKey(actor), async () => {
    const actorUuid = getActorUuid(actor);
    const currentState = readStateUnlocked(actor, runtime, options.npcStore) ?? createEmptyHistoryState(actorUuid);
    const currentValues = options.currentValues ?? buildCurrentSnapshotForState(actor, currentState);
    const user = runtime?.game?.user;

    const plan = planUndoHistoryEntry(currentState, entryId, currentValues, {
      strategy: options.strategy,
      maxEntries: options.maxEntries ?? RESOURCE_HISTORY_LIMIT,
      userId: typeof user?.id === "string" ? user.id : null,
      userName: typeof user?.name === "string" ? user.name : null,
    });

    if (!plan.ok) {
      return {
        ok: false,
        denied: false,
        reason: plan.reason,
        isNpc: access.isNpc,
        plan,
        state: currentState,
        warningMessage: plan.warningMessage,
      };
    }

    if (options.applyPatches !== false) {
      await applyPlannedResourcePatches(actor, plan.patches);
    }
    await writeStateUnlocked(actor, plan.nextState, runtime, options.npcStore);

    if (plan.warningMessage) {
      runtime?.ui?.notifications?.warn?.(plan.warningMessage);
    }

    return {
      ok: true,
      denied: false,
      reason: null,
      isNpc: access.isNpc,
      plan,
      state: plan.nextState,
      warningMessage: plan.warningMessage,
    };
  });

  if (result.ok) {
    const app = getSingletonAppsByActor(runtime).get(getActorUuid(actor));
    if (app?.rendered && typeof app.render === "function") {
      await app.render({ force: true });
    }
  }

  return result;
}

/**
 * Reverts the latest automatic turn-start tick snapshot on `actor`
 * (Bleed, Fast Healing, Regeneration, or per-round stance pool spend)
 * and marks the snapshot `undone: true` so it cannot double-undo.
 *
 * @param {object} actor
 * @param {object | null} [snapshot=null]
 * @param {object} [options={}]
 * @returns {Promise<object>}
 */
export async function undoTurnTick(actor, snapshot = null, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) {
    return { ok: false, denied: true, reason: access.reason };
  }

  return withActorLock(getActorLockKey(actor), async () => {
    const snap = snapshot
      ?? (typeof actor?.getFlag === "function"
        ? actor.getFlag(RESOURCE_HISTORY_FLAG_SCOPE, "lastTurnTickUndo")
        : actor?.flags?.[RESOURCE_HISTORY_FLAG_SCOPE]?.lastTurnTickUndo)
      ?? actor?._pf1NextLastTurnTickUndo
      ?? null;

    if (!snap || typeof snap !== "object") {
      return { ok: false, denied: false, reason: "missing-snapshot" };
    }
    if (snap.undone === true) {
      return { ok: false, denied: false, reason: "already-undone" };
    }

    const actorUpdate = {};
    if (snap.hpBefore && typeof snap.hpBefore === "object") {
      if (Number.isFinite(Number(snap.hpBefore.value))) {
        actorUpdate["system.attributes.hp.value"] = Number(snap.hpBefore.value);
      }
      if (Number.isFinite(Number(snap.hpBefore.temp))) {
        actorUpdate["system.attributes.hp.temp"] = Number(snap.hpBefore.temp);
      }
      if (Number.isFinite(Number(snap.hpBefore.nonlethal))) {
        actorUpdate["system.attributes.hp.nonlethal"] = Number(snap.hpBefore.nonlethal);
      }
    }

    const updateOptions = { [HISTORY_REPLAY_UPDATE_OPTION]: true };
    const markedSnap = { ...snap, undone: true };
    if (actor?.flags?.[RESOURCE_HISTORY_FLAG_SCOPE]?.lastTurnTickUndo) {
      actorUpdate[`flags.${RESOURCE_HISTORY_FLAG_SCOPE}.lastTurnTickUndo`] = markedSnap;
    }

    if (Object.keys(actorUpdate).length > 0 && typeof actor?.update === "function") {
      await actor.update(actorUpdate, updateOptions);
    }

    if (snap.itemUsesBefore && typeof snap.itemUsesBefore === "object") {
      for (const [itemId, val] of Object.entries(snap.itemUsesBefore)) {
        if (!isSafeHistoryPathSegment(itemId) || !Number.isFinite(Number(val))) continue;
        const item = getActorItemById(actor, itemId);
        if (item && typeof item.update === "function") {
          await item.update({ "system.uses.value": Number(val) }, updateOptions);
        }
      }
    }

    if (Array.isArray(snap.removedConditionIds)) {
      for (const condId of snap.removedConditionIds) {
        if (!isSafeHistoryPathSegment(condId)) continue;
        if (typeof actor?.toggleStatusEffect === "function") {
          await actor.toggleStatusEffect(condId, { active: true, [HISTORY_REPLAY_UPDATE_OPTION]: true });
        }
      }
    }
    if (Array.isArray(snap.addedConditionIds)) {
      for (const condId of snap.addedConditionIds) {
        if (!isSafeHistoryPathSegment(condId)) continue;
        if (typeof actor?.toggleStatusEffect === "function") {
          await actor.toggleStatusEffect(condId, { active: false, [HISTORY_REPLAY_UPDATE_OPTION]: true });
        }
      }
    }

    if (actor && typeof actor === "object" && "_pf1NextLastTurnTickUndo" in actor) {
      actor._pf1NextLastTurnTickUndo = markedSnap;
    }

    return { ok: true, denied: false, reason: null, snapshot: markedSnap };
  });
}

/**
 * Clears all stored undo/redo history entries for `actor`.
 */
export async function clearActorResourceHistory(actor, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) {
    return {
      ok: false,
      denied: true,
      reason: access.reason,
      isNpc: access.isNpc,
      state: null,
    };
  }

  return withActorLock(getActorLockKey(actor), async () => {
    const empty = createEmptyHistoryState(getActorUuid(actor));
    await writeStateUnlocked(actor, empty, runtime, options.npcStore);
    return {
      ok: true,
      denied: false,
      reason: null,
      isNpc: access.isNpc,
      state: empty,
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  Live ApplicationV2 Timeline Drawer                                        */
/* -------------------------------------------------------------------------- */

const BaseApplication = resolveApplicationBase();

/**
 * Lightweight per-character combat & resource Undo/Redo timeline drawer (`ApplicationV2`).
 */
export class AltResourceHistoryAppPF extends BaseApplication {
  #actor;
  #runtime;
  #npcStore;
  #lastWarning = null;
  #activeStack = "undo";
  #undoPage = 1;
  #redoPage = 1;

  constructor(actor, options = {}) {
    const actorKey = getActorUuid(actor).replaceAll(/[^a-zA-Z0-9_-]/g, "_");
    super({
      ...options,
      id: options.id ?? `${RESOURCE_HISTORY_APP_CONFIG.id}-${actorKey}`,
    });
    this.#actor = actor;
    this.#runtime = options.runtime ?? globalThis;
    this.#npcStore = options.npcStore ?? null;
  }

  static DEFAULT_OPTIONS = {
    id: RESOURCE_HISTORY_APP_CONFIG.id,
    classes: [
      ...RESOURCE_HISTORY_APP_CONFIG.classes,
      ALT_SHEET_DEFAULT_THEME,
    ],
    window: {
      title: "Resource History",
      resizable: true,
    },
    position: {
      width: 520,
      height: "auto",
    },
    actions: {
      "history-undo": AltResourceHistoryAppPF.#onAction,
      "history-redo": AltResourceHistoryAppPF.#onAction,
      "history-jump": AltResourceHistoryAppPF.#onAction,
      "undo-resource-entry": AltResourceHistoryAppPF.#onAction,
      "history-clear": AltResourceHistoryAppPF.#onAction,
      "history-dismiss-warning": AltResourceHistoryAppPF.#onAction,
      "history-switch-tab": AltResourceHistoryAppPF.#onAction,
      "history-set-page": AltResourceHistoryAppPF.#onAction,
    },
  };

  static PARTS = {
    body: {
      template: RESOURCE_HISTORY_TEMPLATE,
    },
  };

  static async #onAction(_event, target) {
    const action = target?.dataset?.action;
    if (!action) return;
    await this.dispatchAction(action, _event, target);
  }

  get actor() {
    return this.#actor;
  }

  get lastWarning() {
    return this.#lastWarning;
  }

  async render(options = {}, _options = {}) {
    const access = checkActorAccess(this.#actor, this.#runtime);
    if (!access.allowed) {
      return this;
    }
    return super.render(options, _options);
  }

  async _prepareContext() {
    const access = checkActorAccess(this.#actor, this.#runtime);
    if (!access.allowed) {
      return buildHistoryViewModel(null, {
        authorized: false,
        deniedReason: access.isNpc
          ? "NPC resource history is restricted to the GM."
          : "You do not have permission to view this actor's resource history.",
        isNpc: access.isNpc,
      });
    }

    const res = readActorResourceHistory(this.#actor, {
      runtime: this.#runtime,
      npcStore: this.#npcStore,
    });
    const vm = buildHistoryViewModel(res.state, {
      authorized: res.ok,
      deniedReason: res.reason,
      actorUuid: getActorUuid(this.#actor),
      actorName: this.#actor?.name ?? "Actor",
      isNpc: res.isNpc,
      lastWarning: this.#lastWarning,
      maxEntries: RESOURCE_HISTORY_LIMIT,
    });
    const pagedUndo = paginateItems(vm.undoEntries ?? [], this.#undoPage, 5, "steps");
    const pagedRedo = paginateItems(vm.redoEntries ?? [], this.#redoPage, 5, "steps");
    this.#undoPage = pagedUndo.page;
    this.#redoPage = pagedRedo.page;
    const hasBothStacks = Boolean(vm.hasUndoEntries && vm.hasRedoEntries);
    let activeStack = "undo";
    if (this.#activeStack === "redo" && vm.hasRedoEntries) {
      activeStack = "redo";
    }
    else if (!vm.hasUndoEntries && vm.hasRedoEntries) {
      activeStack = "redo";
    }
    return {
      ...vm,
      pagedUndo,
      pagedRedo,
      hasBothStacks,
      activeStack,
      isUndoTab: activeStack === "undo",
      isRedoTab: activeStack === "redo",
    };
  }

  async dispatchAction(actionName, _event = {}, target = {}) {
    const access = checkActorAccess(this.#actor, this.#runtime);
    if (!access.allowed) {
      return { ok: false, denied: true, reason: access.reason };
    }

    const sharedOpts = {
      runtime: this.#runtime,
      npcStore: this.#npcStore,
    };

    switch (actionName) {
      case "history-undo": {
        const res = await undoActorResource(this.#actor, sharedOpts);
        this.#lastWarning = res.warningMessage ?? null;
        await this.render({ force: true });
        return res;
      }
      case "history-redo": {
        const res = await redoActorResource(this.#actor, sharedOpts);
        this.#lastWarning = res.warningMessage ?? null;
        await this.render({ force: true });
        return res;
      }
      case "history-jump": {
        const entryId = target?.dataset?.entryId;
        if (!entryId) return { ok: false, reason: "missing-entry-id" };
        const res = await jumpActorResourceHistory(this.#actor, entryId, sharedOpts);
        this.#lastWarning = res.warningMessage ?? null;
        await this.render({ force: true });
        return res;
      }
      case "undo-resource-entry": {
        const entryId = target?.dataset?.entryId;
        if (!entryId) return { ok: false, reason: "missing-entry-id" };
        const res = await undoResourceHistoryEntry(this.#actor, entryId, sharedOpts);
        this.#lastWarning = res.warningMessage ?? null;
        await this.render({ force: true });
        return res;
      }
      case "undoTurnTick": {
        const res = await undoTurnTick(this.#actor, null, sharedOpts);
        await this.render({ force: true });
        return res;
      }
      case "history-clear": {
        const res = await clearActorResourceHistory(this.#actor, sharedOpts);
        this.#lastWarning = null;
        await this.render({ force: true });
        return res;
      }
      case "history-dismiss-warning":
        this.#lastWarning = null;
        await this.render({ force: true });
        return { ok: true };
      case "history-switch-tab": {
        const stack = target?.dataset?.stack;
        if (stack === "undo" || stack === "redo") {
          this.#activeStack = stack;
          await this.render({ force: true });
        }
        return { ok: true, activeStack: this.#activeStack };
      }
      case "history-set-page": {
        const stack = target?.dataset?.stack === "redo" ? "redo" : "undo";
        const delta = Number(target?.dataset?.delta ?? 0);
        if (Number.isFinite(delta) && delta !== 0) {
          if (stack === "redo") {
            this.#redoPage = Math.max(1, this.#redoPage + Math.trunc(delta));
          }
          else {
            this.#undoPage = Math.max(1, this.#undoPage + Math.trunc(delta));
          }
          await this.render({ force: true });
        }
        return { ok: true };
      }
      default:
        return { ok: false, reason: "unknown-action" };
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Launcher, Sheet Header Binder, Keyboard Shortcuts & `init`-Safe Bootstrap */
/* -------------------------------------------------------------------------- */

/**
 * Opens or focuses the Resource History drawer for `actor`.
 * Strictly returns `null` when invoked by an unauthorized user (including non-GM on an NPC).
 */
export function openResourceHistory(actor, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) return null;

  const actorUuid = getActorUuid(actor);
  const apps = getSingletonAppsByActor(runtime);
  let app = apps.get(actorUuid) ?? null;
  if (!app || options.freshInstance) {
    app = new AltResourceHistoryAppPF(actor, options);
    apps.set(actorUuid, app);
  }
  app.render({ force: true });
  return app;
}

/**
 * Binds Undo / Redo / History controls inside a sheet header container.
 * Updates button disabled states and tooltip labels without exposing NPC data to non-GMs.
 */
export function bindSheetResourceHistoryControls(container, actor, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (container && typeof container === "object") {
    const prevCleanup = headerBindingCleanups.get(container);
    if (typeof prevCleanup === "function") {
      prevCleanup();
      headerBindingCleanups.delete(container);
    }
  }

  const access = checkActorAccess(actor, runtime);
  const undoBtn = container?.querySelector?.("[data-action='resource-undo']") ?? null;
  const redoBtn = container?.querySelector?.("[data-action='resource-redo']") ?? null;
  const historyBtn = container?.querySelector?.("[data-action='open-resource-history']") ?? null;

  if (!access.allowed) {
    for (const btn of [undoBtn, redoBtn, historyBtn]) {
      if (!btn) continue;
      btn.disabled = true;
      btn.setAttribute?.("hidden", "");
      btn.setAttribute?.("aria-hidden", "true");
    }
    return { bound: false, denied: true, reason: access.reason, dispose: () => {} };
  }

  const syncButtons = () => {
    const res = readActorResourceHistory(actor, { runtime, npcStore: options.npcStore });
    const vm = buildHistoryViewModel(res.state, {
      authorized: res.ok,
      isNpc: res.isNpc,
      actorName: actor?.name ?? "Actor",
    });
    if (undoBtn) {
      undoBtn.disabled = !vm.canUndo;
      undoBtn.setAttribute?.("data-tooltip", vm.nextUndoLabel);
      undoBtn.setAttribute?.("aria-label", vm.nextUndoLabel);
    }
    if (redoBtn) {
      redoBtn.disabled = !vm.canRedo;
      redoBtn.setAttribute?.("data-tooltip", vm.nextRedoLabel);
      redoBtn.setAttribute?.("aria-label", vm.nextRedoLabel);
    }
    if (historyBtn) {
      historyBtn.disabled = false;
      historyBtn.setAttribute?.("data-tooltip", `Resource History (${vm.undoCount}/${vm.maxEntries})`);
    }
  };

  syncButtons();

  const abortController = typeof AbortController === "function" ? new AbortController() : null;
  const listenerOpts = abortController ? { signal: abortController.signal } : undefined;
  const cleanups = [];

  const attachClick = (btn, handler) => {
    if (!btn || typeof btn.addEventListener !== "function") return;
    if (listenerOpts) {
      btn.addEventListener("click", handler, listenerOpts);
    }
    else {
      btn.addEventListener("click", handler);
    }
    if (typeof btn.removeEventListener === "function") {
      cleanups.push(() => btn.removeEventListener("click", handler));
    }
  };

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    abortController?.abort?.();
    for (const fn of cleanups) fn();
    cleanups.length = 0;
    if (container && typeof container === "object" && headerBindingCleanups.get(container) === dispose) {
      headerBindingCleanups.delete(container);
    }
  };

  attachClick(undoBtn, async (ev) => {
    ev?.preventDefault?.();
    await undoActorResource(actor, { runtime, npcStore: options.npcStore });
    syncButtons();
  });
  attachClick(redoBtn, async (ev) => {
    ev?.preventDefault?.();
    await redoActorResource(actor, { runtime, npcStore: options.npcStore });
    syncButtons();
  });
  attachClick(historyBtn, (ev) => {
    ev?.preventDefault?.();
    openResourceHistory(actor, { runtime, npcStore: options.npcStore });
  });

  if (container && typeof container === "object") {
    headerBindingCleanups.set(container, dispose);
  }

  return { bound: true, denied: false, syncButtons, dispose };
}

/**
 * Handles `Ctrl/Cmd+Z` (Undo) and `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y` (Redo) keyboard shortcuts.
 * Strictly ignores focused `<input>`, `<textarea>`, `<select>`, and `contenteditable` targets
 * (including `document.activeElement`) so native text editing undo is never hijacked.
 */
export async function handleResourceHistoryKeydown(event, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (shouldIgnoreHistoryShortcutTarget(runtime?.document?.activeElement)) {
    return { handled: false, direction: null, result: null };
  }
  const direction = classifyHistoryKeyEvent(event);
  if (!direction) return { handled: false, direction: null, result: null };

  const actor = typeof options.resolveActor === "function"
    ? options.resolveActor(event)
    : (options.actor ?? null);
  if (!actor) return { handled: false, direction, result: null };

  const access = checkActorAccess(actor, runtime);
  if (!access.allowed) {
    return { handled: false, direction, result: { ok: false, denied: true, reason: access.reason } };
  }

  const current = readActorResourceHistory(actor, { runtime, npcStore: options.npcStore });
  const stackLen = direction === "undo"
    ? (current.state?.undoStack?.length ?? 0)
    : (current.state?.redoStack?.length ?? 0);
  if (stackLen === 0) {
    return { handled: false, direction, result: { ok: false, denied: false, reason: "empty" } };
  }

  event?.preventDefault?.();
  const result = direction === "undo"
    ? await undoActorResource(actor, { runtime, npcStore: options.npcStore })
    : await redoActorResource(actor, { runtime, npcStore: options.npcStore });
  return { handled: true, direction, result };
}

/**
 * Registers the Resource History keyboard listener and refresh hooks.
 * Safe to invoke during Foundry `init` or `ready`. Returns a clean `teardown()` controller.
 */
export function registerResourceHistoryUI(runtime = globalThis, options = {}) {
  let tornDown = false;
  let keydownAttached = false;
  const registeredHooks = [];

  const hooks = runtime?.Hooks;
  const doc = runtime?.document;

  const resolveActiveActor = (event) => {
    if (typeof options.resolveActor === "function") {
      return options.resolveActor(event);
    }
    const target = event?.target;
    const sheetEl = target?.closest?.("[data-actor-uuid]");
    const uuid = sheetEl?.getAttribute?.("data-actor-uuid");
    if (!uuid) return null;
    if (typeof runtime?.fromUuidSync === "function") {
      return runtime.fromUuidSync(uuid) ?? null;
    }
    const actors = runtime?.game?.actors;
    if (typeof actors?.get === "function") {
      return actors.get(uuid.replace(/^Actor\./, "")) ?? null;
    }
    return null;
  };

  const onKeyDown = (event) => {
    if (tornDown) return;
    void handleResourceHistoryKeydown(event, {
      runtime,
      npcStore: options.npcStore,
      resolveActor: resolveActiveActor,
    });
  };

  const refreshIfMatchingActor = (actor, hookOptions) => {
    if (tornDown) return;
    if (hookOptions?.[HISTORY_REPLAY_UPDATE_OPTION] === true) return;
    if (!actor) return;
    const uuid = getActorUuid(actor);
    const app = getSingletonAppsByActor(runtime).get(uuid);
    if (app?.rendered) {
      app.render({ force: true });
    }
  };

  // Foundry v14: updateActor / updateItem => (doc, changed, options, userId)
  const refreshOpenAppForDoc = (docOrActor, _diff, hookOptions) => {
    refreshIfMatchingActor(docOrActor?.actor ?? docOrActor, hookOptions);
  };

  // Foundry v14: createActiveEffect / deleteActiveEffect => (effect, options, userId)
  const refreshOpenAppForEffect = (effect, hookOptions, _userId) => {
    refreshIfMatchingActor(effect?.parent, hookOptions);
  };

  const registerHook = (name, fn) => {
    if (typeof hooks?.on !== "function") return;
    const id = hooks.on(name, fn);
    registeredHooks.push({ name, fn, id });
  };

  const attachKeydown = () => {
    if (keydownAttached || typeof doc?.addEventListener !== "function") return;
    doc.addEventListener("keydown", onKeyDown);
    keydownAttached = true;
  };

  const teardown = () => {
    if (tornDown) return;
    tornDown = true;
    if (keydownAttached && typeof doc?.removeEventListener === "function") {
      doc.removeEventListener("keydown", onKeyDown);
    }
    keydownAttached = false;
    if (typeof hooks?.off === "function") {
      for (const entry of registeredHooks) {
        hooks.off(entry.name, entry.id ?? entry.fn);
      }
    }
    registeredHooks.length = 0;
    const apps = getSingletonAppsByActor(runtime);
    for (const app of apps.values()) {
      app.close?.();
    }
    apps.clear();
  };

  attachKeydown();
  registerHook("updateActor", refreshOpenAppForDoc);
  registerHook("updateItem", refreshOpenAppForDoc);
  registerHook("createActiveEffect", refreshOpenAppForEffect);
  registerHook("deleteActiveEffect", refreshOpenAppForEffect);

  return {
    get isRegistered() {
      return !tornDown;
    },
    open: (actor, openOpts = {}) => openResourceHistory(actor, { ...openOpts, runtime, npcStore: options.npcStore }),
    undo: (actor, stepOpts = {}) => undoActorResource(actor, { ...stepOpts, runtime, npcStore: options.npcStore }),
    redo: (actor, stepOpts = {}) => redoActorResource(actor, { ...stepOpts, runtime, npcStore: options.npcStore }),
    record: (actor, entry, recOpts = {}) => recordActorResourceChange(actor, entry, { ...recOpts, runtime, npcStore: options.npcStore }),
    teardown,
  };
}
