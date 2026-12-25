/**
 * PF1e-Next Foundry VTT v14 Live `autoApplyFastPlayMode` Runtime Bridge.
 *
 * Connects the pure-TS fail-closed policy engine (`auto-apply-policy.ts`) to live
 * Foundry `createChatMessage` events with strict security, privacy, idempotency,
 * locking, and audit-trail guarantees:
 * - Default mode is strictly `"off"`; missing, null, or unrecognized modes exit immediately
 *   with zero DB reads or writes.
 * - Executes strictly on the active primary GM (`game.users.activeGM.isSelf === true`, or
 *   single-GM fallback only when `activeGM` is `undefined` and `game.user.isGM === true`).
 *   Non-GM clients and secondary GMs are immediate no-ops.
 * - Uses strictly server-authenticated `message.author.id ?? message.user.id` (never
 *   client-supplied payload `userId` or `isGM` flags).
 * - Checks both an in-memory bounded `AutoApplyReceiptLedger` and persisted chat-card /
 *   GM-store / actor `appliedOps` receipts so duplicate deliveries and reloads never
 *   double-apply damage.
 * - Applies eligible hits through `withActorLock` + `handlePF1NextChatAction`, stamps
 *   1-click Undo receipts compatible with `apply-history.ts` (never leaking hidden/NPC/
 *   secret data into public chat flags), and calls `recordActorResourceChange` so PCs
 *   log to `actor.flags["pf1-next"].resourceHistory` and NPCs strictly to client-scoped
 *   GM `gmNpcResourceHistory` (zero NPC actor-flag writes).
 *
 * Provenance: original_book_verified: false.
 */

import { recordActorResourceChange } from "../../applications/ux-next/alt-resource-history-app.mjs";
import { extractActorDefenses } from "../../combat-next/target-defense-adapter.ts";
import { deferAfterLocks, getActorLockKey, isAnyLockHeld, withActorLock } from "../actor-lock.ts";
import { withExclusiveGmWriter } from "../gm-writer.ts";
import { isPcActorType } from "../history/resource-history-engine.ts";
import {
  buildCanonicalOpId,
  buildChatButtonKey,
  captureGmAttackSnapshotOnCreate,
  checkAppliedOpsEligibility,
  checkHiddenOpReceiptEligibility,
  encodeFoundryFlagKey,
  findPersistedGmSnapshot,
  findPersistedGmSpellSnapshot,
  handlePF1NextChatAction,
  isWorldGmPrivacyEnabled,
  readActorAppliedOps,
  readPrivateAppliedButtons,
  recordPrivateAppliedButtons,
  resolveTokenByRef,
} from "../public-privacy-serializer.ts";
import { captureGmSpellSnapshotOnCreate } from "../spell-card-controller.ts";
import {
  AUTO_APPLY_FAST_PLAY_SETTING,
  AutoApplyReceiptLedger,
  SECRET_VISIBILITY_LEVEL,
  buildAutoApplyAuditRecord,
  buildAutoApplyReceiptKey,
  evaluateAutoApplyEligibility,
  normalizeAutoApplyFastPlayMode,
} from "./auto-apply-policy.ts";

const SYSTEM_ID = "pf1-next";
const VALID_ACTIVE_MODES = new Set(["gm-only", "authenticated-owner"]);
const PRIVATE_ROLL_MODES = new Set(["gmroll", "blindroll", "selfroll", "secret"]);
// Canonical `DetailedHitStatus` sets from `action-resolver.ts` (plus legacy aliases)
const MISS_STATUSES = new Set([
  "miss",
  "fumble",
  "concealment-miss",
  "mirror-image-popped",
  "concealed-miss",
  "image-pop",
]);
const HIT_STATUSES = new Set([
  "hit",
  "critical-hit",
  "crit",
  "critical",
  "crit-confirm",
  "crit-threat",
]);
const DEFAULT_SNAPSHOT_SETTLE_SCHEDULE_MS = Object.freeze([0, 10, 20, 40, 80, 150]);
const SYNTHETIC_TOKEN_ACTOR_UUID_RE = /^Scene\.([^.]+)\.Token\.([^.]+)\.Actor\.([^.]+)$/;
const SCENE_TOKEN_UUID_RE = /^Scene\.([^.]+)\.Token\.([^.]+)(?:\.Actor\.([^.]+))?$/;
const BARE_ACTOR_UUID_RE = /^Actor\.([^.]+)$/;
// Matches true invisibility/vanish buffs while excluding counter/detection buffs (`See Invisibility`, `Invisibility Purge`, etc.)
const NON_INVISIBILITY_COUNTER_RE = /\b(?:see|purge|reveal|negate|counter|detect|locate|dispel|suppress)\s+invisibility\b|\binvisibility\s+(?:purge|alarm|ward|detector|bane|negation|suppression)\b/i;
const INVISIBLE_OR_VANISH_RE = /(?:^|\b)(?:(?:greater|mass|improved|swift)\s+)?invisib|\bvanish\b/i;

function isInvisibilityBuffName(rawName) {
  const name = String(rawName ?? "").trim();
  if (!name) return false;
  if (NON_INVISIBILITY_COUNTER_RE.test(name)) return false;
  return INVISIBLE_OR_VANISH_RE.test(name);
}

const gmUndoReceiptStores = new WeakMap();

/**
 * Returns the per-runtime GM-only in-memory undo receipt map (never replicated over the wire).
 *
 * @param {object} runtime
 * @returns {Map<string, object>}
 */
function getGmUndoReceiptMap(runtime) {
  const key = runtime && typeof runtime === "object" ? runtime : globalThis;
  let map = gmUndoReceiptStores.get(key);
  if (!map) {
    map = new Map();
    gmUndoReceiptStores.set(key, map);
  }
  return map;
}

/**
 * Strictly checks whether the current client is the active primary GM authorized to run
 * automatic damage application.
 *
 * - When `game.users.activeGM` is defined (including `null`), requires `activeGM.isSelf === true`.
 * - Single-GM fallback ONLY applies when `activeGM` is `undefined` and `game.user.isGM === true`
 *   (unless `runtime.requireExplicitActiveGM === true`).
 *
 * @param {any} runtime
 * @returns {boolean}
 */
export function isPrimaryActiveGm(runtime = globalThis) {
  const users = runtime?.game?.users;
  if (users && typeof users === "object" && "activeGM" in users && users.activeGM !== undefined) {
    return users.activeGM?.isSelf === true;
  }
  if (runtime?.requireExplicitActiveGM === true) {
    return false;
  }
  const user = runtime?.game?.user;
  if (!user) return false;
  if (typeof user.isActiveGM === "boolean") {
    return user.isActiveGM;
  }
  return user.isGM === true;
}

/**
 * Reads `pf1-next.autoApplyFastPlayMode` failing closed to `"off"` if missing, invalid, or throwing.
 *
 * @param {any} runtime
 * @returns {"off" | "gm-only" | "authenticated-owner"}
 */
function readConfiguredMode(runtime) {
  const getter = runtime?.game?.settings?.get;
  if (typeof getter !== "function") return "off";
  try {
    const raw = getter.call(runtime.game.settings, SYSTEM_ID, AUTO_APPLY_FAST_PLAY_SETTING);
    if (typeof raw !== "string" || !VALID_ACTIVE_MODES.has(raw)) {
      return "off";
    }
    return normalizeAutoApplyFastPlayMode(raw);
  }
  catch {
    return "off";
  }
}

/**
 * Reads `pf1-next.allowAutoHiddenTargetMutation` (defaults to `true` when unregistered,
 * matching `settings.mjs` initial value).
 *
 * @param {any} runtime
 * @returns {boolean}
 */
function readAllowHiddenTargetMutation(runtime) {
  const settings = runtime?.game?.settings;
  if (typeof settings?.get !== "function") return true;
  try {
    if (settings.settings && typeof settings.settings.has === "function") {
      if (!settings.settings.has(`${SYSTEM_ID}.allowAutoHiddenTargetMutation`)) {
        return true;
      }
    }
    const raw = settings.get(SYSTEM_ID, "allowAutoHiddenTargetMutation");
    if (typeof raw === "boolean") return raw;
    return true;
  }
  catch {
    return false;
  }
}

/**
 * Extracts strictly server-authenticated sender identity from a Foundry `ChatMessage`.
 * Never reads client-supplied payload flags (`userId`, `senderId`, `isGM`, etc.).
 *
 * @param {any} message
 * @param {any} runtime
 * @returns {{ senderId: string | null, senderUser: any, isGM: boolean, userName: string | null }}
 */
function resolveAuthenticatedSender(message, runtime) {
  let senderId = null;
  let senderUser = null;

  if (message?.author && typeof message.author === "object" && typeof message.author.id === "string" && message.author.id.trim().length > 0) {
    senderId = message.author.id.trim();
    senderUser = message.author;
  }
  else if (typeof message?.author === "string" && message.author.trim().length > 0) {
    senderId = message.author.trim();
  }
  else if (message?.user && typeof message.user === "object" && typeof message.user.id === "string" && message.user.id.trim().length > 0) {
    senderId = message.user.id.trim();
    senderUser = message.user;
  }
  else if (typeof message?.user === "string" && message.user.trim().length > 0) {
    senderId = message.user.trim();
  }

  if (!senderId) {
    return { senderId: null, senderUser: null, isGM: false, userName: null };
  }

  let isGM = false;
  const usersGet = runtime?.game?.users?.get;
  if (typeof usersGet === "function") {
    const lookedUp = usersGet.call(runtime.game.users, senderId);
    if (lookedUp && typeof lookedUp === "object") {
      senderUser = lookedUp;
      isGM = lookedUp.isGM === true;
    }
    else {
      // Fail closed when authoritative `game.users.get(senderId)` cannot resolve the user.
      // Never trust client-supplied `message.author.isGM` or fallback user objects.
      senderUser = null;
      isGM = false;
    }
  }
  else if (senderUser && typeof senderUser.isGM === "boolean") {
    isGM = senderUser.isGM === true;
  }
  else if (runtime?.game?.user?.id === senderId && typeof runtime.game.user.isGM === "boolean") {
    isGM = runtime.game.user.isGM === true;
  }

  const userName = typeof senderUser?.name === "string" && senderUser.name.trim().length > 0
    ? senderUser.name.trim()
    : null;

  return { senderId, senderUser, isGM, userName };
}

/**
 * Resolves a token `{ token, actor }` from off-canvas or active scene collections.
 *
 * @param {string | null | undefined} sceneId
 * @param {string | null | undefined} tokenId
 * @param {any} runtime
 * @returns {{ token: any, actor: any } | null}
 */
function resolveSceneTokenById(sceneId, tokenId, runtime) {
  if (!sceneId || !tokenId) return null;
  const sceneDoc = runtime?.game?.scenes?.get?.(sceneId)
    ?? (runtime?.canvas?.scenes?.get?.(sceneId) ?? null);
  const tokDoc = sceneDoc?.tokens?.get?.(tokenId)
    ?? (runtime?.canvas?.scene?.id === sceneId ? runtime?.canvas?.tokens?.get?.(tokenId) : null)
    ?? null;
  if (tokDoc && typeof tokDoc === "object") {
    const tokObj = tokDoc.object ?? tokDoc;
    const actor = tokObj.actor ?? tokDoc.actor ?? null;
    return { token: tokObj, actor };
  }
  return null;
}

/**
 * Resolves an Actor document by explicit UUID (or `Actor.<id>` / synthetic token actor UUID)
 * using `runtime.fromUuidSync`, `game.scenes`, `canvas.tokens`, or `game.actors.get`.
 * Returns `null` if unavailable.
 *
 * @param {string | null} actorUuid
 * @param {any} runtime
 * @returns {any}
 */
function resolveActorByUuid(actorUuid, runtime) {
  if (typeof actorUuid !== "string" || actorUuid.trim().length === 0) return null;
  const trimmed = actorUuid.trim();
  const lookupUuid = runtime?.fromUuidSync ?? globalThis.fromUuidSync;
  if (typeof lookupUuid === "function") {
    try {
      const doc = lookupUuid(trimmed);
      if (doc && typeof doc === "object") {
        if (doc.actor && typeof doc.actor === "object") return doc.actor;
        return doc;
      }
    }
    catch {
      // Fall through to scene/world actor lookup for explicit UUIDs
    }
  }
  const synthMatch = SYNTHETIC_TOKEN_ACTOR_UUID_RE.exec(trimmed);
  if (synthMatch) {
    const [, sceneId, tokenId, actorId] = synthMatch;
    if (typeof lookupUuid === "function") {
      try {
        const tokDoc = lookupUuid(`Scene.${sceneId}.Token.${tokenId}`);
        if (tokDoc?.actor && typeof tokDoc.actor === "object") return tokDoc.actor;
      }
      catch {
        // Fall through to scene lookup
      }
    }
    const fromScene = resolveSceneTokenById(sceneId, tokenId, runtime);
    if (fromScene?.actor && typeof fromScene.actor === "object") return fromScene.actor;
    if (actorId && typeof runtime?.game?.actors?.get === "function") {
      return runtime.game.actors.get(actorId) ?? null;
    }
  }
  const actorMatch = BARE_ACTOR_UUID_RE.exec(trimmed);
  if (actorMatch && typeof runtime?.game?.actors?.get === "function") {
    return runtime.game.actors.get(actorMatch[1]) ?? null;
  }
  return null;
}

/**
 * Resolves the source actor UUID from `message.speaker.{scene, token, actor}`, preserving
 * unlinked synthetic token actor UUIDs so self-damage guards cannot be bypassed.
 *
 * @param {any} message
 * @param {any} runtime
 * @returns {string | null}
 */
function resolveSpeakerSourceActorUuid(message, runtime) {
  const speaker = message?.speaker;
  if (!speaker || typeof speaker !== "object") return null;
  const sceneId = typeof speaker.scene === "string" && speaker.scene.trim() ? speaker.scene.trim() : null;
  const tokenId = typeof speaker.token === "string" && speaker.token.trim() ? speaker.token.trim() : null;
  const actorId = typeof speaker.actor === "string" && speaker.actor.trim() ? speaker.actor.trim() : null;

  if (sceneId && tokenId) {
    const fromScene = resolveSceneTokenById(sceneId, tokenId, runtime);
    if (fromScene?.actor) {
      if (typeof fromScene.actor.uuid === "string" && fromScene.actor.uuid.trim()) {
        return fromScene.actor.uuid.trim();
      }
      const resolvedActorId = typeof fromScene.actor.id === "string" && fromScene.actor.id.trim()
        ? fromScene.actor.id.trim()
        : actorId;
      if (resolvedActorId) {
        return `Scene.${sceneId}.Token.${tokenId}.Actor.${resolvedActorId}`;
      }
    }
    const lookupUuid = runtime?.fromUuidSync ?? globalThis.fromUuidSync;
    if (typeof lookupUuid === "function") {
      try {
        const tokDoc = lookupUuid(`Scene.${sceneId}.Token.${tokenId}`);
        const tokActor = tokDoc?.actor ?? null;
        if (tokActor && typeof tokActor.uuid === "string" && tokActor.uuid.trim()) {
          return tokActor.uuid.trim();
        }
        const resolvedActorId = typeof tokActor?.id === "string" && tokActor.id.trim()
          ? tokActor.id.trim()
          : actorId;
        if (resolvedActorId) {
          return `Scene.${sceneId}.Token.${tokenId}.Actor.${resolvedActorId}`;
        }
      }
      catch {
        // Fall through to deterministic synthetic UUID
      }
    }
    if (actorId) {
      return `Scene.${sceneId}.Token.${tokenId}.Actor.${actorId}`;
    }
  }
  else if (tokenId) {
    const tok = runtime?.canvas?.tokens?.get?.(tokenId)
      ?? (Array.isArray(runtime?.canvas?.tokens?.placeables)
        ? runtime.canvas.tokens.placeables.find((t) => t?.id === tokenId || t?.document?.id === tokenId)
        : null);
    if (tok?.actor) {
      if (typeof tok.actor.uuid === "string" && tok.actor.uuid.trim()) {
        return tok.actor.uuid.trim();
      }
      const resolvedSceneId = tok.document?.parent?.id ?? runtime?.canvas?.scene?.id ?? null;
      const resolvedActorId = typeof tok.actor.id === "string" && tok.actor.id.trim()
        ? tok.actor.id.trim()
        : actorId;
      if (resolvedSceneId && resolvedActorId) {
        return `Scene.${resolvedSceneId}.Token.${tokenId}.Actor.${resolvedActorId}`;
      }
    }
  }

  return actorId ? `Actor.${actorId}` : null;
}

/**
 * Resolves a target `{ token, actor }` from explicit target references (including off-canvas
 * `game.scenes` tokens) without ever falling back to ambient `game.user.targets` or
 * short-ID world actor collisions.
 *
 * @param {string | null} targetId
 * @param {string | null} targetUuid
 * @param {any} runtime
 * @returns {{ token: any, actor: any } | null}
 */
function resolveExplicitTarget(targetId, targetUuid, runtime) {
  const fromSerializer = resolveTokenByRef(targetId ?? null, targetUuid ?? null, runtime);
  if (fromSerializer?.actor) {
    // When `fromUuidSync` returns an Actor directly for a synthetic token actor UUID,
    // `resolveTokenByRef` yields `{ token: actor, actor }`; recover the real TokenDocument
    // from `game.scenes` so Zero-Wire flags (`hidden`, `disposition`, `isVisible`, `observed`) are not masked.
    if ((!fromSerializer.token || fromSerializer.token === fromSerializer.actor) && typeof targetUuid === "string" && targetUuid.trim().length > 0) {
      const sceneMatch = SCENE_TOKEN_UUID_RE.exec(targetUuid.trim());
      if (sceneMatch) {
        const fromScene = resolveSceneTokenById(sceneMatch[1], sceneMatch[2], runtime);
        if (fromScene?.token && fromScene.token !== fromSerializer.actor) {
          return { token: fromScene.token, actor: fromScene.actor ?? fromSerializer.actor };
        }
      }
    }
    return fromSerializer;
  }
  if (typeof targetUuid === "string" && targetUuid.trim().length > 0) {
    const trimmed = targetUuid.trim();
    const sceneMatch = SCENE_TOKEN_UUID_RE.exec(trimmed);
    if (sceneMatch) {
      const [, sceneId, tokenId, actorId] = sceneMatch;
      const fromScene = resolveSceneTokenById(sceneId, tokenId, runtime);
      if (fromScene?.actor) {
        return fromScene;
      }
      if (fromScene?.token) {
        const linkedActorId = fromScene.token.actorId ?? fromScene.token.document?.actorId ?? actorId ?? null;
        const linkedActor = linkedActorId && typeof runtime?.game?.actors?.get === "function"
          ? runtime.game.actors.get(linkedActorId) ?? null
          : null;
        if (linkedActor) {
          return { token: fromScene.token, actor: linkedActor };
        }
      }
    }
    const actor = resolveActorByUuid(trimmed, runtime);
    if (actor && (typeof actor.applyDamage === "function" || typeof actor.update === "function")) {
      return { token: null, actor };
    }
  }
  return null;
}

/**
 * Verifies ownership of `sourceActor` strictly against the server-authenticated `senderId`
 * (never checking `sourceActor.isOwner`, which is relative to the executing GM client).
 *
 * @param {any} sourceActor
 * @param {string | null} senderId
 * @param {any} senderUser
 * @param {any} runtime
 * @returns {boolean}
 */
function isSourceActorOwnedBySender(sourceActor, senderId, senderUser, runtime) {
  if (!sourceActor || !senderId) return false;
  if (senderUser && typeof sourceActor.testUserPermission === "function") {
    try {
      return sourceActor.testUserPermission(senderUser, "OWNER") === true;
    }
    catch {
      return false;
    }
  }
  const ownership = sourceActor.ownership;
  if (!ownership || typeof ownership !== "object") return false;
  const ownerLevel = runtime?.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  const level = Object.prototype.hasOwnProperty.call(ownership, senderId)
    ? Number(ownership[senderId])
    : 0;
  return Number.isFinite(level) && level >= ownerLevel;
}

/**
 * Normalizes `message.whisper` across arrays, `Set` instances, generic iterables, and non-empty strings.
 *
 * @param {unknown} rawWhisper
 * @returns {boolean}
 */
function hasWhisperRecipients(rawWhisper) {
  if (!rawWhisper) return false;
  if (typeof rawWhisper === "string") {
    return rawWhisper.trim().length > 0;
  }
  if (Array.isArray(rawWhisper)) {
    return rawWhisper.length > 0;
  }
  if (rawWhisper instanceof Set) {
    return rawWhisper.size > 0;
  }
  if (typeof rawWhisper === "object" && typeof rawWhisper[Symbol.iterator] === "function") {
    for (const entry of rawWhisper) {
      if (entry !== undefined && entry !== null && String(entry).trim().length > 0) {
        return true;
      }
    }
    return false;
  }
  return false;
}

/**
 * Resolves message-level roll privacy (`rollMode`, `isBlind`, `isSecret`).
 *
 * @param {any} message
 * @param {Record<string, any>} pf1Flags
 * @returns {{ rollMode: string | number | null, isBlind: boolean, isSecret: boolean }}
 */
function resolveMessageRollPrivacy(message, pf1Flags) {
  const isBlind = message?.blind === true || pf1Flags?.isBlind === true;
  const isWhispered = hasWhisperRecipients(message?.whisper);
  const rawRollMode = message?.flags?.core?.rollMode
    ?? message?.rollMode
    ?? pf1Flags?.rollMode
    ?? null;

  let declaredRollMode = null;
  if (rawRollMode === SECRET_VISIBILITY_LEVEL) {
    declaredRollMode = SECRET_VISIBILITY_LEVEL;
  }
  else if (typeof rawRollMode === "string" && rawRollMode.trim().length > 0) {
    declaredRollMode = rawRollMode.trim().toLowerCase();
  }

  // Authoritative Foundry message properties (`blind` and non-empty `whisper`) ALWAYS
  // take precedence over client-supplied `pf1Flags.rollMode` so a player cannot spoof `"publicroll"`.
  let rollMode = declaredRollMode;
  if (isBlind) {
    rollMode = (declaredRollMode === "secret" || declaredRollMode === SECRET_VISIBILITY_LEVEL)
      ? declaredRollMode
      : "blindroll";
  }
  else if (isWhispered) {
    const declaredIsPrivate = declaredRollMode === SECRET_VISIBILITY_LEVEL
      || (typeof declaredRollMode === "string" && PRIVATE_ROLL_MODES.has(declaredRollMode));
    rollMode = declaredIsPrivate ? declaredRollMode : "gmroll";
  }

  const isSecret
    = pf1Flags?.isSecret === true
      || message?.flags?.core?.rollMode === "secret"
      || message?.flags?.core?.rollMode === SECRET_VISIBILITY_LEVEL
      || rollMode === SECRET_VISIBILITY_LEVEL
      || rollMode === "secret";

  return {
    rollMode,
    isBlind,
    isSecret,
  };
}

/**
 * Builds an `ActorHealthSnapshot` matching `foundry-bindings.ts` and `apply-history.ts`.
 *
 * @param {any} actor
 * @returns {import("./apply-history").ActorHealthSnapshot}
 */
function readActorHealthSnapshot(actor) {
  const attrs = actor?.system?.attributes ?? {};
  const hp = attrs.hp ?? {};
  const defensePools = {};
  const erDefensePools = {};
  let hasStructuredDefenses = false;

  try {
    if (actor?.pf1eNext) hasStructuredDefenses = true;
    const defs = extractActorDefenses(actor);
    for (const d of defs.dr) {
      if (d.id && typeof d.poolRemaining === "number" && Number.isFinite(d.poolRemaining)) {
        defensePools[encodeFoundryFlagKey(d.id)] = d.poolRemaining;
      }
    }
    for (const e of defs.energyResistance) {
      if (e.id && typeof e.poolRemaining === "number" && Number.isFinite(e.poolRemaining)) {
        erDefensePools[encodeFoundryFlagKey(e.id)] = e.poolRemaining;
      }
    }
  }
  catch {
    // Minimal actor mock without full defense schema
  }

  if (!hasStructuredDefenses) {
    const rawDrPools = actor?.flags?.["pf1-next"]?.drPoolRemaining;
    if (rawDrPools && typeof rawDrPools === "object") {
      for (const [k, v] of Object.entries(rawDrPools)) {
        const n = Number(v);
        const key = k.includes(".") ? encodeFoundryFlagKey(k) : k;
        if (Number.isFinite(n) && !(key in defensePools)) defensePools[key] = n;
      }
    }
    const rawErPools = actor?.flags?.["pf1-next"]?.erPoolRemaining;
    if (rawErPools && typeof rawErPools === "object") {
      for (const [k, v] of Object.entries(rawErPools)) {
        const n = Number(v);
        const key = k.includes(".") ? encodeFoundryFlagKey(k) : k;
        if (Number.isFinite(n) && !(key in erDefensePools)) erDefensePools[key] = n;
      }
    }
  }

  return {
    actorUuid: String(actor?.uuid ?? actor?.id ?? "unknown"),
    hp: Number(hp.value ?? 0),
    temp: Number(hp.temp ?? 0),
    nonlethal: Number(hp.nonlethal ?? 0),
    ...(typeof attrs.vigor?.value === "number" ? { vigor: attrs.vigor.value } : {}),
    ...(typeof attrs.vigor?.temp === "number" ? { tempVigor: attrs.vigor.temp } : {}),
    ...(typeof attrs.wounds?.value === "number" ? { wounds: attrs.wounds.value } : {}),
    ...(Object.keys(defensePools).length > 0 ? { defensePools } : {}),
    ...(Object.keys(erDefensePools).length > 0 ? { erDefensePools } : {}),
  };
}

/**
 * Maps raw damage instances into typed parts compatible with live finite DR/ER pool math.
 *
 * @param {any} rawInstances
 * @returns {Array<Record<string, any>> | undefined}
 */
function mapRawHitParts(rawInstances) {
  if (!Array.isArray(rawInstances) || rawInstances.length === 0) return;
  const parts = rawInstances
    .map((inst) => ({
      ...inst,
      amount: Math.max(0, Math.floor(Number(inst?.amount ?? inst?.value ?? 0))),
      damageType: String(inst?.damageType ?? inst?.type ?? "untyped"),
      ...(Array.isArray(inst?.secondaryDamageTypes) && inst.secondaryDamageTypes.length > 0
        ? { secondaryDamageTypes: inst.secondaryDamageTypes }
        : {}),
      ...(typeof inst?.hitGroup === "number" && Number.isFinite(inst.hitGroup) ? { hitGroup: inst.hitGroup } : {}),
      ...(Array.isArray(inst?.traits) && inst.traits.length > 0 ? { traits: inst.traits } : {}),
      ...(Array.isArray(inst?.partTraits) && inst.partTraits.length > 0 ? { partTraits: inst.partTraits } : {}),
      ...(typeof inst?.enhancementBonus === "number" && Number.isFinite(inst.enhancementBonus)
        ? { enhancementBonus: inst.enhancementBonus }
        : {}),
      ...(typeof inst?.isActualAdamantine === "boolean" ? { isActualAdamantine: inst.isActualAdamantine } : {}),
      ...(typeof inst?.isMagical === "boolean" ? { isMagical: inst.isMagical } : {}),
      ...(typeof inst?.isRanged === "boolean" ? { isRanged: inst.isRanged } : {}),
      ...(typeof inst?.isAreaEffect === "boolean" ? { isAreaEffect: inst.isAreaEffect } : {}),
      ...(typeof inst?.isWeaponAttack === "boolean" ? { isWeaponAttack: inst.isWeaponAttack } : {}),
      ...(typeof inst?.ignoresDR === "boolean" ? { ignoresDR: inst.ignoresDR } : {}),
      ...(typeof inst?.ignoresHardness === "boolean" ? { ignoresHardness: inst.ignoresHardness } : {}),
      ...(typeof inst?.isNaturalAttack === "boolean" ? { isNaturalAttack: inst.isNaturalAttack } : {}),
      ...(typeof inst?.isChannelEnergy === "boolean" ? { isChannelEnergy: inst.isChannelEnergy } : {}),
      ...(Array.isArray(inst?.attackerDrTraits) && inst.attackerDrTraits.length > 0
        ? { attackerDrTraits: inst.attackerDrTraits }
        : {}),
      ...(Array.isArray(inst?.attackerAlignmentSubtypes) && inst.attackerAlignmentSubtypes.length > 0
        ? { attackerAlignmentSubtypes: inst.attackerAlignmentSubtypes }
        : {}),
      ...(inst?.nonlethal === true ? { nonlethal: true } : {}),
    }))
    .filter((p) => p.amount > 0);
  return parts.length > 0 ? parts : undefined;
}

/**
 * Resolves `hit` and `criticalStatus` for a single attack step from `FullAttackResolutionResult`.
 *
 * @param {any} atk
 * @returns {{ hit: boolean | null, criticalStatus: string }}
 */
function classifyAttackOutcome(atk) {
  let hit = null;
  const normStatus = typeof atk?.hitStatus === "string" ? atk.hitStatus.trim().toLowerCase() : "";
  if (normStatus) {
    if (MISS_STATUSES.has(normStatus)) hit = false;
    else if (HIT_STATUSES.has(normStatus)) hit = true;
  }
  else if (typeof atk?.hit === "boolean") {
    hit = atk.hit;
  }

  let criticalStatus = "none";
  if (typeof atk?.criticalStatus === "string" && atk.criticalStatus.trim().length > 0) {
    criticalStatus = atk.criticalStatus.trim().toLowerCase();
  }
  else if (normStatus === "critical-hit" || normStatus === "crit-confirm") {
    criticalStatus = "confirmed";
  }
  else if (normStatus === "crit-threat") {
    criticalStatus = "threat";
  }
  else if (atk?.critConfirm?.threatened === true) {
    if (atk.critConfirm.confirmed === true) {
      criticalStatus = "confirmed";
    }
    else if (
      atk.critConfirm.blockedReason === "failed-confirm"
      || atk.critConfirm.blockedReason === "immune-critical"
      || atk.critConfirm.blockedReason === "fortification"
    ) {
      criticalStatus = "failed";
    }
    else {
      criticalStatus = "threat";
    }
  }

  return { hit, criticalStatus };
}

/**
 * Resolves `saveForHalf`, `saveStatus`, and `hasUnresolvedSave` for a spell target outcome.
 *
 * @param {any} outcome
 * @param {any} saveSpec
 * @returns {{ saveForHalf: boolean, saveStatus: string, hasUnresolvedSave: boolean }}
 */
function classifySpellSaveOutcome(outcome, saveSpec) {
  const effect = typeof saveSpec?.effect === "string" ? saveSpec.effect.trim().toLowerCase() : "";
  const saveForHalf = effect === "half" || effect === "partial";
  const requiresSave = Boolean(saveSpec && typeof saveSpec === "object" && saveSpec.type);

  const save = outcome?.save;
  if (!save) {
    if (requiresSave) {
      return { saveForHalf, saveStatus: "pending", hasUnresolvedSave: true };
    }
    return { saveForHalf: false, saveStatus: "none", hasUnresolvedSave: false };
  }

  if (typeof save.status === "string" && save.status.trim().length > 0) {
    const rawStatus = save.status.trim().toLowerCase();
    if (rawStatus === "pending" || rawStatus === "unresolved") {
      return { saveForHalf, saveStatus: "pending", hasUnresolvedSave: true };
    }
    if (rawStatus === "saved" || rawStatus === "pass" || rawStatus === "success") {
      return {
        saveForHalf,
        saveStatus: effect === "negates" ? "negated" : "saved",
        hasUnresolvedSave: false,
      };
    }
    if (rawStatus === "fail" || rawStatus === "failed") {
      return { saveForHalf, saveStatus: "failed", hasUnresolvedSave: false };
    }
    if (rawStatus === "negated") {
      return { saveForHalf, saveStatus: "negated", hasUnresolvedSave: false };
    }
    if (rawStatus === "none") {
      return { saveForHalf: false, saveStatus: "none", hasUnresolvedSave: false };
    }
    return { saveForHalf, saveStatus: rawStatus, hasUnresolvedSave: false };
  }

  if (typeof save.result === "string" && save.result.trim().length > 0) {
    const rawResult = save.result.trim().toLowerCase();
    if (rawResult === "pending" || rawResult === "unresolved") {
      return { saveForHalf, saveStatus: "pending", hasUnresolvedSave: true };
    }
    if (rawResult === "pass" || rawResult === "saved" || rawResult === "success") {
      return {
        saveForHalf,
        saveStatus: effect === "negates" ? "negated" : "saved",
        hasUnresolvedSave: false,
      };
    }
    if (rawResult === "fail" || rawResult === "failed") {
      return { saveForHalf, saveStatus: "failed", hasUnresolvedSave: false };
    }
    if (rawResult === "negated") {
      return { saveForHalf, saveStatus: "negated", hasUnresolvedSave: false };
    }
    return { saveForHalf, saveStatus: rawResult, hasUnresolvedSave: false };
  }

  if (save.passed === true) {
    return {
      saveForHalf,
      saveStatus: effect === "negates" ? "negated" : "saved",
      hasUnresolvedSave: false,
    };
  }
  if (save.passed === false) {
    return { saveForHalf, saveStatus: "failed", hasUnresolvedSave: false };
  }

  return { saveForHalf, saveStatus: "pending", hasUnresolvedSave: true };
}

/**
 * Extracts normalized auto-apply candidate hits from a `pf1-next` `strike-attack` or `spell-cast` message.
 *
 * @param {any} message
 * @param {any} runtime
 * @returns {Array<Record<string, any>>}
 */
export function extractAutoApplyCandidates(message, runtime = globalThis) {
  const messageId = typeof message?.id === "string" && message.id.trim().length > 0
    ? message.id.trim()
    : null;
  const pf1Flags = message?.flags?.[SYSTEM_ID];
  if (!messageId || !pf1Flags || typeof pf1Flags !== "object") return [];

  const cardType = pf1Flags.type;
  if (cardType !== "strike-attack" && cardType !== "spell-cast") return [];

  // Respect ammunition commit and failed-capture safety gates
  if (pf1Flags.ammoCommitPending === true || pf1Flags.ammoCommitFailed === true) return [];
  if (pf1Flags.captureUnavailable === true) return [];

  const sender = resolveAuthenticatedSender(message, runtime);
  const refuseInlineResolution = pf1Flags.gmPrivacyMode === true
    || (!sender.isGM && isWorldGmPrivacyEnabled(runtime));
  const rollPrivacy = resolveMessageRollPrivacy(message, pf1Flags);
  const combat = runtime?.game?.combat;
  const round = typeof combat?.round === "number" && Number.isFinite(combat.round) ? Math.trunc(combat.round) : null;
  const turn = typeof combat?.turn === "number" && Number.isFinite(combat.turn) ? Math.trunc(combat.turn) : null;

  const speakerTokenId = typeof message?.speaker?.token === "string" && message.speaker.token.trim()
    ? message.speaker.token.trim()
    : null;
  const candidates = [];

  if (cardType === "strike-attack") {
    const persisted = findPersistedGmSnapshot(messageId, runtime);
    const resolution = (persisted?.resolution && typeof persisted.resolution === "object")
      ? persisted.resolution
      : (!refuseInlineResolution && pf1Flags.resolution && typeof pf1Flags.resolution === "object"
          ? pf1Flags.resolution
          : null);
    if (!resolution) return [];

    const targetTokenId = typeof pf1Flags.targetTokenId === "string" && pf1Flags.targetTokenId.trim()
      ? pf1Flags.targetTokenId.trim()
      : (typeof resolution.targetTokenId === "string" && resolution.targetTokenId.trim()
          ? resolution.targetTokenId.trim()
          : null);
    const targetTokenUuid = typeof pf1Flags.targetTokenUuid === "string" && pf1Flags.targetTokenUuid.trim()
      ? pf1Flags.targetTokenUuid.trim()
      : null;
    if (!targetTokenId && !targetTokenUuid) return [];

    const sourceActorUuid = typeof pf1Flags.attackerActorUuid === "string" && pf1Flags.attackerActorUuid.trim()
      ? pf1Flags.attackerActorUuid.trim()
      : resolveSpeakerSourceActorUuid(message, runtime);

    const resolvedTarget = resolveExplicitTarget(targetTokenId, targetTokenUuid, runtime);
    const targetActor = resolvedTarget?.actor ?? null;
    const targetToken = resolvedTarget?.token ?? null;
    const targetActorUuid = typeof targetActor?.uuid === "string" && targetActor.uuid.trim()
      ? targetActor.uuid.trim()
      : (typeof targetActor?.id === "string" && targetActor.id.trim()
          ? `Actor.${targetActor.id.trim()}`
          : targetTokenUuid);

    const actionName = typeof resolution.actionName === "string" && resolution.actionName.trim()
      ? resolution.actionName.trim()
      : "Attack";

    const rawByAttack = pf1Flags.rawDamageInstancesByAttack && typeof pf1Flags.rawDamageInstancesByAttack === "object"
      ? pf1Flags.rawDamageInstancesByAttack
      : null;

    if (resolution.clusteredShotsApplied === true && resolution.clusteredDamage) {
      const cd = resolution.clusteredDamage;
      const netDamage = typeof cd.finalHpDamage === "number"
        ? cd.finalHpDamage
        : (typeof cd.totalDamage === "number"
            ? cd.totalDamage
            : Number(resolution.totalFinalHpDamage ?? NaN));
      const clusteredAttacks = Array.isArray(resolution.attacks) ? resolution.attacks : [];
      let clusteredCritStatus = "none";
      for (const atk of clusteredAttacks) {
        if (!atk || typeof atk !== "object") continue;
        const { criticalStatus } = classifyAttackOutcome(atk);
        if (criticalStatus === "threat") {
          clusteredCritStatus = "threat";
          break;
        }
        if (criticalStatus === "confirmed") {
          clusteredCritStatus = "confirmed";
        }
      }
      let clusteredRawParts = rawByAttack ? mapRawHitParts(rawByAttack.clustered) : undefined;
      if (!clusteredRawParts && rawByAttack) {
        const aggregated = [];
        for (const list of Object.values(rawByAttack)) {
          if (Array.isArray(list)) aggregated.push(...list);
        }
        clusteredRawParts = mapRawHitParts(aggregated);
      }
      const clusteredPreMitigatedParts = Array.isArray(cd.auditLines)
        ? cd.auditLines
            .filter((l) => Number(l?.finalAmount ?? 0) > 0)
            .map((l) => ({
              damageType: String(l.damageType ?? "untyped"),
              finalAmount: Math.floor(Number(l.finalAmount)),
              ...(l.nonlethal ? { nonlethal: true } : {}),
            }))
        : undefined;
      const clusteredPoolUpdates = Array.isArray(cd.poolUpdates)
        ? cd.poolUpdates.filter((u) => (u?.kind === "dr" || u?.kind === "energy-resistance") && Number(u?.absorbed ?? 0) > 0)
        : undefined;
      const clusteredNonlethal = Math.max(0, Math.floor(Number(cd.nonlethalDamage ?? 0) || 0));
      candidates.push({
        cardType,
        isClustered: true,
        hitIndex: 0,
        sourceActorUuid,
        sourceSpeakerTokenId: speakerTokenId,
        targetActorUuid,
        targetActor,
        targetToken,
        targetTokenId,
        targetTokenUuid,
        targetMeta: {},
        hit: (resolution.hitCount ?? 0) > 0,
        isAutoHit: false,
        criticalStatus: clusteredCritStatus,
        saveForHalf: false,
        saveStatus: "none",
        hasUnresolvedSave: false,
        saveContext: null,
        netDamage,
        nonlethalDamage: clusteredNonlethal,
        label: `${actionName} (Clustered Shots)`,
        round,
        turn,
        rollMode: rollPrivacy.rollMode,
        isBlind: rollPrivacy.isBlind,
        isSecret: rollPrivacy.isSecret,
        isSpellOrSupernatural: false,
        rawHitParts: clusteredRawParts,
        ...(clusteredPreMitigatedParts && clusteredPreMitigatedParts.length > 0
          ? { preMitigatedParts: clusteredPreMitigatedParts }
          : {}),
        ...(clusteredPoolUpdates && clusteredPoolUpdates.length > 0
          ? { drPoolUpdates: clusteredPoolUpdates }
          : {}),
        ...(typeof cd.defenseAudit?.regenerationSuppressed === "boolean"
          ? {
              regenerationSuppressed: cd.defenseAudit.regenerationSuppressed,
              regenerationSuppressedBy: cd.defenseAudit.regenerationSuppressedBy ?? [],
            }
          : {}),
      });
      return candidates;
    }

    const attacks = Array.isArray(resolution.attacks) ? resolution.attacks : [];
    for (let i = 0; i < attacks.length; i += 1) {
      const atk = attacks[i];
      if (!atk || typeof atk !== "object") continue;
      const hitIndex = typeof atk.index === "number" && Number.isSafeInteger(atk.index) && atk.index >= 0
        ? atk.index
        : i;
      const { hit, criticalStatus } = classifyAttackOutcome(atk);
      let netDamage = NaN;
      if (typeof atk.finalHpDamage === "number") netDamage = atk.finalHpDamage;
      else if (typeof atk.damage?.finalHpDamage === "number") netDamage = atk.damage.finalHpDamage;
      else if (typeof atk.damage?.totalDamage === "number") netDamage = atk.damage.totalDamage;
      const atkLabel = typeof atk.label === "string" && atk.label.trim()
        ? `${actionName} (${atk.label.trim()})`
        : actionName;
      const rawHitParts = rawByAttack ? mapRawHitParts(rawByAttack[String(hitIndex)]) : undefined;
      const atkAuditLines = [
        ...(Array.isArray(atk.damage?.auditLines) ? atk.damage.auditLines : []),
        ...(Array.isArray(atk.manyshotSecondaryDamage?.auditLines) ? atk.manyshotSecondaryDamage.auditLines : []),
      ];
      const atkPreMitigatedParts = atkAuditLines
        .filter((l) => Number(l?.finalAmount ?? 0) > 0)
        .map((l) => ({
          damageType: String(l.damageType ?? "untyped"),
          finalAmount: Math.floor(Number(l.finalAmount)),
          ...(l.nonlethal ? { nonlethal: true } : {}),
        }));
      const atkPoolUpdates = [
        ...(Array.isArray(atk.damage?.poolUpdates) ? atk.damage.poolUpdates : []),
        ...(Array.isArray(atk.manyshotSecondaryDamage?.poolUpdates) ? atk.manyshotSecondaryDamage.poolUpdates : []),
      ].filter((u) => (u?.kind === "dr" || u?.kind === "energy-resistance") && Number(u?.absorbed ?? 0) > 0);
      const atkNonlethal = Math.max(
        0,
        Math.floor(Number(atk.damage?.nonlethalDamage ?? 0) + Number(atk.manyshotSecondaryDamage?.nonlethalDamage ?? 0)),
      );
      const hasAtkRegenAudit = Boolean(atk.damage?.defenseAudit || atk.manyshotSecondaryDamage?.defenseAudit);
      const atkRegenSup = hasAtkRegenAudit
        ? Boolean(atk.damage?.defenseAudit?.regenerationSuppressed || atk.manyshotSecondaryDamage?.defenseAudit?.regenerationSuppressed)
        : undefined;
      const atkRegenBy = hasAtkRegenAudit
        ? [...new Set([
            ...(atk.damage?.defenseAudit?.regenerationSuppressedBy ?? []),
            ...(atk.manyshotSecondaryDamage?.defenseAudit?.regenerationSuppressedBy ?? []),
          ])]
        : [];

      candidates.push({
        cardType,
        isClustered: false,
        hitIndex,
        sourceActorUuid,
        sourceSpeakerTokenId: speakerTokenId,
        targetActorUuid,
        targetActor,
        targetToken,
        targetTokenId,
        targetTokenUuid,
        targetMeta: {},
        hit,
        isAutoHit: false,
        criticalStatus,
        saveForHalf: false,
        saveStatus: "none",
        hasUnresolvedSave: false,
        saveContext: null,
        netDamage,
        nonlethalDamage: atkNonlethal,
        label: atkLabel,
        round,
        turn,
        rollMode: rollPrivacy.rollMode,
        isBlind: rollPrivacy.isBlind,
        isSecret: rollPrivacy.isSecret,
        isSpellOrSupernatural: false,
        rawHitParts,
        ...(atkPreMitigatedParts.length > 0 ? { preMitigatedParts: atkPreMitigatedParts } : {}),
        ...(atkPoolUpdates.length > 0 ? { drPoolUpdates: atkPoolUpdates } : {}),
        ...(typeof atkRegenSup === "boolean"
          ? { regenerationSuppressed: atkRegenSup, regenerationSuppressedBy: atkRegenBy }
          : {}),
      });
    }
    return candidates;
  }

  // `spell-cast` card
  const persistedSpell = findPersistedGmSpellSnapshot(messageId, runtime);
  const spellResolution = (persistedSpell && typeof persistedSpell === "object")
    ? persistedSpell
    : (!refuseInlineResolution && pf1Flags.resolution && typeof pf1Flags.resolution === "object"
        ? pf1Flags.resolution
        : null);
  if (!spellResolution || spellResolution.blocked === true) return [];

  const outcomes = Array.isArray(spellResolution.outcomes) ? spellResolution.outcomes : [];
  if (outcomes.length === 0) return [];

  let sourceActorUuid = null;
  if (typeof pf1Flags.casterActorUuid === "string" && pf1Flags.casterActorUuid.trim()) {
    sourceActorUuid = pf1Flags.casterActorUuid.trim();
  }
  else if (typeof spellResolution.caster?.uuid === "string" && spellResolution.caster.uuid.trim()) {
    sourceActorUuid = spellResolution.caster.uuid.trim();
  }
  else {
    const fromSpeaker = resolveSpeakerSourceActorUuid(message, runtime);
    if (fromSpeaker) {
      sourceActorUuid = fromSpeaker;
    }
    else if (typeof spellResolution.caster?.id === "string" && spellResolution.caster.id.trim()) {
      sourceActorUuid = `Actor.${spellResolution.caster.id.trim()}`;
    }
  }
  const spellName = typeof spellResolution.spellName === "string" && spellResolution.spellName.trim()
    ? spellResolution.spellName.trim()
    : (typeof pf1Flags.spellName === "string" && pf1Flags.spellName.trim() ? pf1Flags.spellName.trim() : "Spell");
  const saveSpec = spellResolution.saveSpec ?? pf1Flags.saveSpec ?? null;

  for (let i = 0; i < outcomes.length; i += 1) {
    const outcome = outcomes[i];
    if (!outcome || typeof outcome !== "object") continue;

    const targetTokenId = typeof outcome.targetId === "string" && outcome.targetId.trim()
      ? outcome.targetId.trim()
      : null;
    const targetTokenUuid = typeof outcome.targetUuid === "string" && outcome.targetUuid.trim()
      ? outcome.targetUuid.trim()
      : null;
    const resolvedTarget = resolveExplicitTarget(targetTokenId, targetTokenUuid, runtime);
    const targetActor = resolvedTarget?.actor ?? null;
    const targetToken = resolvedTarget?.token ?? null;
    const targetActorUuid = typeof targetActor?.uuid === "string" && targetActor.uuid.trim()
      ? targetActor.uuid.trim()
      : (typeof targetActor?.id === "string" && targetActor.id.trim()
          ? `Actor.${targetActor.id.trim()}`
          : targetTokenUuid);

    const saveInfo = classifySpellSaveOutcome(outcome, saveSpec);
    const saveType = typeof saveSpec?.type === "string" ? saveSpec.type.trim().toLowerCase() : "";
    const saveEffect = typeof saveSpec?.effect === "string" ? saveSpec.effect.trim().toLowerCase() : "half";
    const validSaveType = saveType === "fort" || saveType === "ref" || saveType === "will";
    const saveContext = validSaveType && (saveInfo.saveStatus === "saved" || saveInfo.saveStatus === "failed")
      ? {
          saveType,
          saveEffect: saveEffect === "half" || saveEffect === "partial" || saveEffect === "negates" || saveEffect === "none"
            ? saveEffect
            : "half",
          result: saveInfo.saveStatus === "saved" ? "pass" : "fail",
        }
      : null;
    const netDamage = typeof outcome.finalHpDamage === "number"
      ? outcome.finalHpDamage
      : (typeof outcome.damage?.totalDamage === "number" ? outcome.damage.totalDamage : NaN);
    const spellDescriptors = Array.isArray(spellResolution.spellContext?.descriptors)
      ? spellResolution.spellContext.descriptors.filter((d) => typeof d === "string" && d.trim().length > 0)
      : [];
    const baseRawParts = mapRawHitParts(outcome.rawDamageParts);
    const rawHitParts = baseRawParts && spellDescriptors.length > 0
      ? baseRawParts.map((p) => ({
          ...p,
          traits: [...new Set([...(Array.isArray(p.traits) ? p.traits : []), ...spellDescriptors])],
        }))
      : baseRawParts;
    const spellPreMitigatedParts = Array.isArray(outcome.damage?.partBreakdowns)
      ? outcome.damage.partBreakdowns
          .filter((p) => Number(p?.finalDamage ?? 0) > 0)
          .map((p) => ({
            damageType: String(p.damageType ?? "untyped"),
            finalAmount: Math.floor(Number(p.finalDamage)),
            ...(spellDescriptors.length > 0 ? { traits: spellDescriptors } : {}),
          }))
      : undefined;
    const spellPoolUpdates = Array.isArray(outcome.damage?.poolUpdates)
      ? outcome.damage.poolUpdates.filter((u) => (u?.kind === "dr" || u?.kind === "energy-resistance") && Number(u?.absorbed ?? 0) > 0)
      : undefined;

    candidates.push({
      cardType,
      isClustered: false,
      hitIndex: i,
      sourceActorUuid,
      sourceSpeakerTokenId: speakerTokenId,
      targetActorUuid,
      targetActor,
      targetToken,
      targetTokenId,
      targetTokenUuid,
      targetMeta: {
        hidden: outcome.hidden === true,
        invisibleToAttacker: outcome.invisibleToAttacker === true,
        disposition: outcome.disposition ?? null,
        isNpc: typeof outcome.isNpc === "boolean" ? outcome.isNpc : undefined,
        isSecret: outcome.isSecret === true,
      },
      hit: outcome.affected === true,
      isAutoHit: outcome.affected === true && !saveInfo.hasUnresolvedSave,
      criticalStatus: "none",
      saveForHalf: saveInfo.saveForHalf,
      saveStatus: saveInfo.saveStatus,
      hasUnresolvedSave: saveInfo.hasUnresolvedSave,
      saveContext,
      netDamage,
      label: spellName,
      round,
      turn,
      rollMode: rollPrivacy.rollMode,
      isBlind: rollPrivacy.isBlind,
      isSecret: rollPrivacy.isSecret,
      isSpellOrSupernatural: true,
      rawHitParts,
      ...(spellPreMitigatedParts && spellPreMitigatedParts.length > 0 ? { preMitigatedParts: spellPreMitigatedParts } : {}),
      ...(spellPoolUpdates && spellPoolUpdates.length > 0 ? { drPoolUpdates: spellPoolUpdates } : {}),
      ...(typeof outcome.damage?.regenerationSuppressed === "boolean"
        ? {
            regenerationSuppressed: outcome.damage.regenerationSuppressed,
            regenerationSuppressedBy: outcome.damage.regenerationSuppressedBy ?? [],
          }
        : {}),
    });
  }

  return candidates;
}

/**
 * Returns `true` when a live token or actor carries an active invisibility state.
 *
 * @param {any} tok
 * @param {any} tokDoc
 * @param {any} actor
 * @returns {boolean}
 */
function isActorOrTokenInvisible(tok, tokDoc, actor) {
  if (
    tok?.invisible === true
    || tokDoc?.invisible === true
    || tok?.visible === false
    || tokDoc?.visible === false
    || tok?.isVisible === false
    || tokDoc?.isVisible === false
    || tok?.observed === false
    || tokDoc?.observed === false
    || tok?.isObserved === false
    || tokDoc?.isObserved === false
  ) {
    return true;
  }
  const statuses = actor?.statuses;
  if (statuses instanceof Set || (statuses && typeof statuses.has === "function")) {
    if (statuses.has("invisible") || statuses.has("invisibility") || statuses.has("vanish")) return true;
  }
  else if (Array.isArray(statuses)) {
    if (statuses.some((s) => {
      const n = String(s ?? "").trim().toLowerCase();
      return n === "invisible" || n === "invisibility" || n === "vanish";
    })) {
      return true;
    }
  }
  if (actor?.system?.traits?.conditions?.invisible === true) return true;
  if (actor?.system?.attributes?.conditions?.invisible === true) return true;
  if (actor?.effects) {
    for (const eff of actor.effects) {
      if (!eff || eff.disabled === true) continue;
      if (eff.statuses && typeof eff.statuses.has === "function" && (eff.statuses.has("invisible") || eff.statuses.has("invisibility") || eff.statuses.has("vanish"))) {
        return true;
      }
      if (isInvisibilityBuffName(eff.name ?? eff.label ?? "")) return true;
    }
  }
  if (actor?.items) {
    for (const item of actor.items) {
      const isBuffActive = item?.system?.active === true || item?.active === true;
      if (!item || item.type !== "buff" || !isBuffActive) continue;
      if (isInvisibilityBuffName(item.name ?? "")) return true;
    }
  }
  return false;
}

/**
 * Builds the `AutoApplyTargetContext` combining live token/actor state with serialized card metadata.
 *
 * @param {Record<string, any>} candidate
 * @param {{ senderId: string | null, senderUser: any, isGM: boolean }} sender
 * @param {any} runtime
 * @returns {Record<string, any>}
 */
function buildTargetContext(candidate, sender, runtime) {
  const senderId = sender?.senderId ?? null;
  const actor = candidate.targetActor;
  let tok = candidate.targetToken;
  if ((!tok || tok === actor) && typeof candidate.targetTokenUuid === "string") {
    const sceneMatch = SCENE_TOKEN_UUID_RE.exec(candidate.targetTokenUuid.trim());
    if (sceneMatch) {
      const sceneTok = resolveSceneTokenById(sceneMatch[1], sceneMatch[2], runtime)?.token ?? null;
      if (sceneTok) tok = sceneTok;
    }
  }
  const tokDoc = tok?.document ?? tok;
  const meta = candidate.targetMeta ?? {};

  const rawDisposition = tokDoc?.disposition
    ?? actor?.token?.disposition
    ?? meta.disposition
    ?? null;
  const isSecret = rawDisposition === SECRET_VISIBILITY_LEVEL
    || (typeof rawDisposition === "string" && rawDisposition.trim().toLowerCase() === "secret")
    || tokDoc?.flags?.[SYSTEM_ID]?.isSecret === true
    || meta.isSecret === true;
  const hidden
    = tokDoc?.hidden === true
      || actor?.token?.hidden === true
      || meta.hidden === true;
  const liveInvisible = isActorOrTokenInvisible(tok, tokDoc, actor);
  const ownedBySender = isSourceActorOwnedBySender(actor, senderId, sender?.senderUser ?? null, runtime);
  const invisibleToAttacker
    = meta.invisibleToAttacker === true
      || tokDoc?.flags?.[SYSTEM_ID]?.invisibleToAttacker === true
      || (liveInvisible && sender?.isGM !== true && !ownedBySender);

  let actorType = null;
  if (typeof actor?.type === "string" && actor.type.trim().length > 0) {
    actorType = actor.type.trim();
  }
  else if (meta.isNpc === true) {
    actorType = "npc";
  }
  else if (meta.isNpc === false) {
    actorType = "character";
  }

  const isNpc = actorType === null ? (meta.isNpc === true) : !isPcActorType(actorType);

  let ownershipLevel = null;
  if (senderId && actor?.ownership && typeof actor.ownership === "object") {
    if (Object.prototype.hasOwnProperty.call(actor.ownership, senderId)) {
      const n = Number(actor.ownership[senderId]);
      if (Number.isFinite(n)) ownershipLevel = n;
    }
  }

  return {
    actorUuid: candidate.targetActorUuid,
    actorType,
    hidden,
    invisibleToAttacker,
    disposition: rawDisposition,
    ownershipLevel,
    isSecret,
    isNpc,
  };
}

/**
 * Checks whether a hit has already been applied in persisted chat flags, GM private store,
 * or visible actor `appliedOps` so reloading Foundry never double-applies old cards.
 *
 * @param {object} params
 * @param {any} params.message
 * @param {string} params.messageId
 * @param {string} params.receiptKey
 * @param {string} params.buttonKey
 * @param {string} params.opId
 * @param {number} params.cardTimestamp
 * @param {any} params.targetActor
 * @param {boolean} params.isPrivateHistory
 * @param {any} params.runtime
 * @returns {boolean}
 */
function hasPersistedApplyReceipt({
  message,
  messageId,
  receiptKey,
  buttonKey,
  opId,
  cardTimestamp,
  targetActor,
  isPrivateHistory,
  runtime,
}) {
  const pf1Flags = message?.flags?.[SYSTEM_ID];
  const encodedReceiptKey = encodeFoundryFlagKey(receiptKey);
  const autoReceipts = pf1Flags?.autoApplyReceipts;
  if (autoReceipts && typeof autoReceipts === "object") {
    if (autoReceipts[encodedReceiptKey] || autoReceipts[receiptKey]) {
      return true;
    }
  }

  const appliedButtons = pf1Flags?.appliedButtons;
  if (appliedButtons && typeof appliedButtons === "object") {
    if (appliedButtons[buttonKey] === true || appliedButtons[encodeFoundryFlagKey(buttonKey)] === true) {
      return true;
    }
  }

  const privateButtons = readPrivateAppliedButtons(messageId, runtime);
  if (privateButtons && (privateButtons[buttonKey] === true || privateButtons[encodeFoundryFlagKey(buttonKey)] === true)) {
    return true;
  }

  const hiddenCheck = checkHiddenOpReceiptEligibility(messageId, opId, cardTimestamp, runtime);
  if (!hiddenCheck.allowed) {
    return true;
  }

  if (!isPrivateHistory && targetActor) {
    const visibleCheck = checkAppliedOpsEligibility(readActorAppliedOps(targetActor), opId, cardTimestamp);
    if (!visibleCheck.allowed) {
      return true;
    }
  }

  return false;
}

/**
 * Stamps non-leaking receipt metadata on a visible PC chat card.
 * Never invoked for NPC, hidden, secret, blind, or unknown-type targets.
 *
 * @param {any} message
 * @param {string} receiptKey
 * @param {string} buttonKey
 * @param {object | null} undoRecord
 * @returns {Promise<void>}
 */
async function persistPublicPcCardReceipt(message, receiptKey, buttonKey, undoRecord) {
  if (!message) return;
  const safeReceiptKey = encodeFoundryFlagKey(receiptKey);
  // `buildChatButtonKey` already encodes keys via `encodeFoundryFlagKey`; never double-encode!
  const safeButtonKey = buttonKey;
  const pf1Flags = message.flags?.[SYSTEM_ID];
  const patch = {
    [`flags.${SYSTEM_ID}.autoApplyReceipts.${safeReceiptKey}`]: true,
    [`flags.${SYSTEM_ID}.appliedButtons.${safeButtonKey}`]: true,
    ...(undoRecord ? { [`flags.${SYSTEM_ID}.autoApplyUndo.${safeReceiptKey}`]: undoRecord } : {}),
  };
  try {
    if (typeof message.update === "function") {
      await message.update(patch);
    }
    else if (typeof message.setFlag === "function") {
      const prevReceipts = (pf1Flags?.autoApplyReceipts && typeof pf1Flags.autoApplyReceipts === "object")
        ? { ...pf1Flags.autoApplyReceipts }
        : {};
      prevReceipts[safeReceiptKey] = true;
      await message.setFlag(SYSTEM_ID, "autoApplyReceipts", prevReceipts);
      const prevBtns = (pf1Flags?.appliedButtons && typeof pf1Flags.appliedButtons === "object")
        ? { ...pf1Flags.appliedButtons }
        : {};
      prevBtns[safeButtonKey] = true;
      await message.setFlag(SYSTEM_ID, "appliedButtons", prevBtns);
      if (undoRecord) {
        const prevUndo = (pf1Flags?.autoApplyUndo && typeof pf1Flags.autoApplyUndo === "object")
          ? { ...pf1Flags.autoApplyUndo }
          : {};
        prevUndo[safeReceiptKey] = undoRecord;
        await message.setFlag(SYSTEM_ID, "autoApplyUndo", prevUndo);
      }
    }
  }
  catch {
    // Non-fatal in restricted or mock message fixtures
  }

  // Keep in-memory flags synchronized if mock update() does not mutate message.flags
  if (pf1Flags && typeof pf1Flags === "object") {
    pf1Flags.autoApplyReceipts = {
      ...(pf1Flags.autoApplyReceipts && typeof pf1Flags.autoApplyReceipts === "object" ? pf1Flags.autoApplyReceipts : {}),
      [safeReceiptKey]: true,
    };
    pf1Flags.appliedButtons = {
      ...(pf1Flags.appliedButtons && typeof pf1Flags.appliedButtons === "object" ? pf1Flags.appliedButtons : {}),
      [safeButtonKey]: true,
    };
    if (undoRecord) {
      pf1Flags.autoApplyUndo = {
        ...(pf1Flags.autoApplyUndo && typeof pf1Flags.autoApplyUndo === "object" ? pf1Flags.autoApplyUndo : {}),
        [safeReceiptKey]: undoRecord,
      };
    }
  }
}

/**
 * Waits in bounded steps (sync -> microtask -> macrotask backoff schedule) until `check()`
 * returns truthy or the schedule expires.
 *
 * @param {() => boolean} check
 * @param {readonly number[] | undefined} scheduleOverride
 * @returns {Promise<boolean>}
 */
async function waitForGmSnapshot(check, scheduleOverride) {
  if (check()) return true;
  await Promise.resolve();
  if (check()) return true;

  const schedule = Array.isArray(scheduleOverride)
    ? scheduleOverride
    : DEFAULT_SNAPSHOT_SETTLE_SCHEDULE_MS;
  for (const rawDelay of schedule) {
    const delayMs = Number(rawDelay);
    const waitMs = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 0;
    await new Promise((resolve) => {
      setTimeout(resolve, waitMs);
    });
    if (check()) return true;
  }
  return check();
}

/**
 * Matches a bare `Actor.<id>` source UUID against a synthetic token target UUID/actor ID
 * when the card did not pin the caster to a different token.
 *
 * @param {Record<string, any>} candidate
 * @returns {string | null}
 */
function resolveEffectiveSourceActorUuidForSelfGuard(candidate) {
  const sourceUuid = candidate?.sourceActorUuid ?? null;
  const targetUuid = candidate?.targetActorUuid ?? null;
  if (!sourceUuid || !targetUuid || sourceUuid === targetUuid) return sourceUuid;

  const bareSourceMatch = BARE_ACTOR_UUID_RE.exec(sourceUuid);
  if (!bareSourceMatch) return sourceUuid;

  // If speaker explicitly named a different token, do not treat two distinct unlinked tokens as self-damage.
  if (candidate.sourceSpeakerTokenId && candidate.targetTokenId && candidate.sourceSpeakerTokenId !== candidate.targetTokenId) {
    return sourceUuid;
  }

  const sourceActorId = bareSourceMatch[1];

  const synthTargetMatch = SYNTHETIC_TOKEN_ACTOR_UUID_RE.exec(targetUuid);
  if (synthTargetMatch && synthTargetMatch[3] === sourceActorId) {
    return targetUuid;
  }
  const isUnpinnedOrSameToken = !candidate.sourceSpeakerTokenId
    || (candidate.targetTokenId && candidate.sourceSpeakerTokenId === candidate.targetTokenId);
  if (typeof candidate.targetActor?.id === "string" && candidate.targetActor.id.trim() === sourceActorId && isUnpinnedOrSameToken) {
    return targetUuid;
  }
  return sourceUuid;
}

/**
 * Evaluates and executes auto-apply for a single newly created Foundry `ChatMessage`.
 * Fail-closed across mode, primary GM authority, exclusive single-tab GM writer lock,
 * sender auth, Zero-Wire privacy, self-damage confirmation, and receipt idempotency.
 *
 * @param {any} message
 * @param {any} [runtime=globalThis]
 * @param {object} [options={}]
 * @returns {Promise<{ processed: boolean, skippedReason?: string, applied: number, skipped: number, decisions: Array<object>, audits: Array<object> }>}
 */
export async function processAutoApplyChatMessage(message, runtime = globalThis, options = {}) {
  const emptyResult = { processed: false, applied: 0, skipped: 0, decisions: [], audits: [] };

  // 1. Primary active GM gate (immediate no-op on players and secondary GMs)
  if (!isPrimaryActiveGm(runtime)) {
    return emptyResult;
  }

  // 2. Mode gate (immediate zero-DB-read no-op when "off" or unrecognized)
  const mode = readConfiguredMode(runtime);
  if (mode === "off") {
    return emptyResult;
  }

  const messageId = typeof message?.id === "string" && message.id.trim().length > 0
    ? message.id.trim()
    : null;
  const pf1Flags = message?.flags?.[SYSTEM_ID];
  if (!messageId || !pf1Flags || (pf1Flags.type !== "strike-attack" && pf1Flags.type !== "spell-cast")) {
    return emptyResult;
  }

  // 3. Single-tab exclusive GM writer lock (prevents two browser tabs on the same GM user from racing)
  const exec = await withExclusiveGmWriter(runtime, async () => {
    const sender = resolveAuthenticatedSender(message, runtime);
    const requireAuthoritativeSnapshot = pf1Flags.gmPrivacyMode === true
      || (!sender.isGM && isWorldGmPrivacyEnabled(runtime));

    // Live `gmPrivacyMode: true` cards (and ALL non-GM cards under active world GM privacy)
    // must use authoritative GM snapshot capture instead of untrusted inline `pf1Flags.resolution`.
    if (requireAuthoritativeSnapshot && (!pf1Flags.resolution || !sender.isGM)) {
      const isSelfAuthor = Boolean(
        sender.senderId && runtime?.game?.user?.id && sender.senderId === runtime.game.user.id,
      );
      if (pf1Flags.type === "strike-attack" && !findPersistedGmSnapshot(messageId, runtime)?.resolution) {
        if (isSelfAuthor) {
          await waitForGmSnapshot(
            () => Boolean(findPersistedGmSnapshot(messageId, runtime)?.resolution),
            options.snapshotSettleScheduleMs,
          );
        }
        else {
          try {
            await captureGmAttackSnapshotOnCreate(message, runtime);
          }
          catch {
            // Non-fatal; extractAutoApplyCandidates re-checks snapshot cache cleanly
          }
        }
      }
      else if (pf1Flags.type === "spell-cast" && !findPersistedGmSpellSnapshot(messageId, runtime)) {
        if (isSelfAuthor) {
          await waitForGmSnapshot(
            () => Boolean(findPersistedGmSpellSnapshot(messageId, runtime)),
            options.snapshotSettleScheduleMs,
          );
        }
        else {
          try {
            await captureGmSpellSnapshotOnCreate(message, runtime);
          }
          catch {
            // Non-fatal; extractAutoApplyCandidates re-checks snapshot cache cleanly
          }
        }
      }
    }

    const candidates = extractAutoApplyCandidates(message, runtime);
    if (candidates.length === 0) {
      return emptyResult;
    }

    const ledger = options.ledger instanceof AutoApplyReceiptLedger
      ? options.ledger
      : new AutoApplyReceiptLedger();
    const allowHiddenTargetMutation = readAllowHiddenTargetMutation(runtime);
    const cardTimestamp = typeof message.timestamp === "number" && Number.isFinite(message.timestamp) && message.timestamp > 0
      ? Math.trunc(message.timestamp)
      : Date.now();
    const undoStore = getGmUndoReceiptMap(runtime);

    let applied = 0;
    let skipped = 0;
    const decisions = [];
    const audits = [];

    for (const candidate of candidates) {
      const targetActor = candidate.targetActor;
      const targetStorageKey = String(targetActor?.uuid ?? targetActor?.id ?? candidate.targetActorUuid ?? "unknown");
      const targetContext = buildTargetContext(candidate, sender, runtime);
      const sourceActor = resolveActorByUuid(candidate.sourceActorUuid, runtime);
      const isOwnedBySender = isSourceActorOwnedBySender(sourceActor, sender.senderId, sender.senderUser, runtime);
      const effectiveSourceActorUuid = resolveEffectiveSourceActorUuidForSelfGuard(candidate);

      const isSpellCard = candidate.cardType === "spell-cast";
      const isClustered = candidate.isClustered === true;
      const actionName = isSpellCard ? "pf1-next-apply-target-damage" : "applyDamageNext";
      const opAttackIndex = (isSpellCard || isClustered) ? null : candidate.hitIndex;

      const receiptKey = buildAutoApplyReceiptKey({
        messageId,
        hitIndex: candidate.hitIndex,
        targetActorUuid: candidate.targetActorUuid,
      });
      const buttonKey = buildChatButtonKey({
        action: actionName,
        ...(isClustered ? { clustered: "true" } : {}),
        ...((!isSpellCard && !isClustered) ? { attackIndex: String(candidate.hitIndex) } : {}),
        targetId: candidate.targetTokenId ?? undefined,
        targetUuid: candidate.targetTokenUuid ?? candidate.targetActorUuid ?? undefined,
        ratio: "1",
      });
      const opId = buildCanonicalOpId({
        messageId,
        semanticAction: "apply-damage",
        attackIndex: opAttackIndex,
        targetStorageKey,
      });

      const targetIsPrivateRoll
        = candidate.isBlind === true
          || candidate.isSecret === true
          || candidate.rollMode === SECRET_VISIBILITY_LEVEL
          || (typeof candidate.rollMode === "string" && PRIVATE_ROLL_MODES.has(candidate.rollMode));
      const targetIsHiddenOrSecret
        = targetContext.hidden === true
          || targetContext.invisibleToAttacker === true
          || targetContext.isSecret === true
          || targetContext.disposition === SECRET_VISIBILITY_LEVEL
          || (typeof targetContext.disposition === "string" && targetContext.disposition.trim().toLowerCase() === "secret")
          || targetContext.ownershipLevel === SECRET_VISIBILITY_LEVEL
          || targetIsPrivateRoll;
      const isPrivateHistory = targetContext.isNpc === true || targetIsHiddenOrSecret || !isPcActorType(targetContext.actorType);

      const evalRequestBase = {
        mode,
        activeGmIsSelf: true,
        messageId,
        sender: {
          senderId: sender.senderId,
          isGM: sender.isGM,
        },
        sourceActor: {
          actorUuid: effectiveSourceActorUuid,
          isOwnedBySender,
        },
        target: targetContext,
        roll: {
          hit: candidate.hit,
          isAutoHit: candidate.isAutoHit,
          criticalStatus: candidate.criticalStatus,
          netDamage: candidate.netDamage,
          saveForHalf: candidate.saveForHalf,
          saveStatus: candidate.saveStatus,
          hasUnresolvedSave: candidate.hasUnresolvedSave,
          hitIndex: candidate.hitIndex,
          rollMode: candidate.rollMode,
          isBlind: candidate.isBlind,
          isSecret: candidate.isSecret,
          label: candidate.label,
          round: candidate.round,
          turn: candidate.turn,
        },
        selfDamageConfirmed: false,
        allowHiddenTargetMutation,
      };

      // SECURITY: Evaluate mode/auth/Zero-Wire/self-damage gates BEFORE probing any receipt store
      // so unauthorized or hidden-target probes can NEVER leak `duplicate-receipt`!
      const preDecision = evaluateAutoApplyEligibility({
        ...evalRequestBase,
        receiptLedger: null,
      });
      if (!preDecision.eligible || !targetActor) {
        decisions.push(preDecision);
        skipped += 1;
        continue;
      }

      // Now that auth + Zero-Wire + roll gates passed, check in-memory ledger and persisted receipts
      const alreadyPersisted = Boolean(
        receiptKey
        && (
          ledger.has(receiptKey)
          || hasPersistedApplyReceipt({
            message,
            messageId,
            receiptKey,
            buttonKey,
            opId,
            cardTimestamp,
            targetActor,
            isPrivateHistory,
            runtime,
          })
        ),
      );
      if (alreadyPersisted) {
        const dupDecision = evaluateAutoApplyEligibility({
          ...evalRequestBase,
          receiptLedger: { has: () => true },
        });
        decisions.push(dupDecision);
        skipped += 1;
        continue;
      }

      const decision = preDecision;
      decisions.push(decision);

      // Atomically claim receipt key BEFORE awaiting any mutation to prevent concurrent double-apply
      if (!ledger.tryClaim(decision.receiptKey, {
        messageId: decision.messageId,
        hitIndex: decision.hitIndex,
        targetActorUuid: decision.targetActorUuid,
      })) {
        skipped += 1;
        continue;
      }

      let keptClaim = false;
      try {
        const outcome = await withActorLock(getActorLockKey(targetActor), async () => {
          // Re-check persisted receipts inside the serialized per-actor lock
          if (hasPersistedApplyReceipt({
            message,
            messageId,
            receiptKey: decision.receiptKey,
            buttonKey,
            opId,
            cardTimestamp,
            targetActor,
            isPrivateHistory: decision.gmOnlyHistory,
            runtime,
          })) {
            return { duplicate: true, actionRes: null, beforeSnap: null, afterSnap: null };
          }

          const beforeSnap = readActorHealthSnapshot(targetActor);
          const hiddenActorUuids = decision.gmOnlyHistory ? new Set([targetStorageKey]) : new Set();

          const candidateNonlethal = Math.max(0, Math.floor(Number(candidate.nonlethalDamage ?? 0) || 0));
          const allNonlethalParts = Array.isArray(candidate.rawHitParts)
            && candidate.rawHitParts.length > 0
            && candidate.rawHitParts.every((p) => p?.nonlethal === true || String(p?.damageType ?? "").toLowerCase() === "nonlethal");
          const effectiveApplyMode = (candidateNonlethal > 0 && candidateNonlethal >= decision.netDamage) || allNonlethalParts
            ? "nonlethal"
            : "damage";

          const actionRes = await handlePF1NextChatAction(
            {
              action: actionName,
              targetId: candidate.targetTokenId,
              targetUuid: candidate.targetTokenUuid ?? candidate.targetActorUuid,
              attackIndex: opAttackIndex,
              value: decision.netDamage,
              ratio: 1,
              applyMode: effectiveApplyMode,
              ...(candidateNonlethal > 0 ? { nonlethalDamage: candidateNonlethal } : {}),
              conditionId: null,
              duration: null,
              isSpellOrSupernatural: candidate.isSpellOrSupernatural,
              ...(candidate.saveContext ? { saveContext: candidate.saveContext } : {}),
              opId,
              messageId,
              cardTimestamp,
              isHiddenOrSecret: decision.gmOnlyHistory,
              hiddenActorUuids,
              rawHitParts: candidate.rawHitParts,
              ...(Array.isArray(candidate.preMitigatedParts) && candidate.preMitigatedParts.length > 0
                ? { preMitigatedParts: candidate.preMitigatedParts }
                : {}),
              ...(Array.isArray(candidate.drPoolUpdates) && candidate.drPoolUpdates.length > 0
                ? { drPoolUpdates: candidate.drPoolUpdates }
                : {}),
              ...(typeof candidate.regenerationSuppressed === "boolean"
                ? {
                    regenerationSuppressed: candidate.regenerationSuppressed,
                    ...(Array.isArray(candidate.regenerationSuppressedBy) && candidate.regenerationSuppressedBy.length > 0
                      ? { regenerationSuppressedBy: candidate.regenerationSuppressedBy }
                      : {}),
                  }
                : {}),
              pinnedActors: [targetActor],
              _locksHeld: true,
            },
            runtime,
          );

          const afterSnap = readActorHealthSnapshot(targetActor);
          return { duplicate: false, actionRes, beforeSnap, afterSnap };
        });

        if (outcome.duplicate || (outcome.actionRes?.duplicateSkippedCount ?? 0) > 0) {
          keptClaim = true;
          skipped += 1;
          continue;
        }

        const actionRes = outcome.actionRes;
        const didMutate = Boolean(actionRes?.applied || (actionRes?.mitigatedZeroCount ?? 0) > 0);
        if (!didMutate) {
          skipped += 1;
          continue;
        }

        keptClaim = true;
        const appliedAt = Date.now();
        const undoReceipt = {
          buttonKey,
          appliedAt,
          messageId,
          appliedOpIds: actionRes?.appliedOpIds?.length ? [...actionRes.appliedOpIds] : [opId],
          entries: [{
            actorUuid: decision.targetActorUuid,
            before: outcome.beforeSnap,
            after: outcome.afterSnap,
          }],
        };

        const audit = buildAutoApplyAuditRecord(decision, undoReceipt, {
          userName: sender.userName,
          targetIsNpc: targetContext.isNpc,
          targetHidden: targetIsHiddenOrSecret,
        });

        if (decision.gmOnlyHistory) {
          // Keep ALL NPC, hidden, secret, and blind-roll receipts strictly in GM-local storage
          await recordPrivateAppliedButtons(messageId, { [buttonKey]: true }, runtime);
          undoStore.set(decision.receiptKey, audit?.applyHistoryRecord ?? undoReceipt);
        }
        else {
          await persistPublicPcCardReceipt(
            message,
            decision.receiptKey,
            buttonKey,
            audit?.applyHistoryRecord ?? undoReceipt,
          );
        }

        if (audit) {
          audits.push(audit);
          // Zero-Wire privacy: NEVER write a hidden/secret PC's auto-apply history into broadcast `pc.flags`!
          // NPCs always route inside `recordActorResourceChange` to client-scoped GM `gmNpcResourceHistory`.
          const targetIsPc = isPcActorType(targetActor.type);
          if (!audit.gmOnlyHistory || !targetIsPc) {
            await recordActorResourceChange(targetActor, audit.resourceHistoryEntry, {
              runtime,
              npcStore: options.npcStore,
            });
          }
          if (typeof options.onAuditRecord === "function") {
            await options.onAuditRecord(audit, targetActor);
          }
        }

        applied += 1;
      }
      finally {
        if (!keptClaim) {
          ledger.release(decision.receiptKey);
        }
      }
    }

    return {
      processed: true,
      applied,
      skipped,
      decisions,
      audits,
    };
  });

  if (!exec.executed) {
    return {
      processed: false,
      skippedReason: "gm-writer-lease-unavailable",
      applied: 0,
      skipped: 0,
      decisions: [],
      audits: [],
    };
  }
  return exec.result;
}

/**
 * Registers the `init`-safe deferred `createChatMessage` bridge for `pf1-next.autoApplyFastPlayMode`.
 *
 * @param {any} [runtime=globalThis]
 * @param {{ ledger?: AutoApplyReceiptLedger, initialLedgerSnapshot?: unknown, maxLedgerEntries?: number, npcStore?: any, onAuditRecord?: Function }} [options={}]
 * @returns {{ registered: boolean, ledger: AutoApplyReceiptLedger, processMessage: (msg: any) => Promise<any>, getUndoReceipt: (receiptKey: string) => object | null, dispose: () => void }}
 */
export function registerAutoApplyBridge(runtime = globalThis, options = {}) {
  const hooksRef = runtime?.Hooks ?? globalThis.Hooks;
  const ledger = options.ledger instanceof AutoApplyReceiptLedger
    ? options.ledger
    : AutoApplyReceiptLedger.fromSnapshot(options.initialLedgerSnapshot, options.maxLedgerEntries);

  const hookRecords = [];
  let disposed = false;

  const processMessage = (message) => {
    if (disposed) {
      return Promise.resolve({ processed: false, applied: 0, skipped: 0, decisions: [], audits: [] });
    }
    const run = () => processAutoApplyChatMessage(message, runtime, {
      ledger,
      npcStore: options.npcStore,
      onAuditRecord: options.onAuditRecord,
      snapshotSettleScheduleMs: options.snapshotSettleScheduleMs,
    });
    if (isAnyLockHeld()) {
      return new Promise((resolve) => {
        deferAfterLocks(() => {
          void run().then(resolve, () => {
            resolve({ processed: false, applied: 0, skipped: 0, decisions: [], audits: [] });
          });
        });
      });
    }
    return run();
  };

  if (typeof hooksRef?.on === "function") {
    const id = hooksRef.on("createChatMessage", processMessage);
    hookRecords.push(["createChatMessage", id ?? processMessage]);
  }

  const getUndoReceipt = (receiptKey) => {
    if (typeof receiptKey !== "string" || !receiptKey.trim()) return null;
    return getGmUndoReceiptMap(runtime).get(receiptKey.trim()) ?? null;
  };

  const dispose = () => {
    disposed = true;
    if (typeof hooksRef?.off === "function") {
      for (const [event, ref] of hookRecords) {
        try {
          hooksRef.off(event, ref);
        }
        catch {
          // Ignore teardown errors
        }
      }
    }
    hookRecords.length = 0;
  };

  return {
    registered: hookRecords.length > 0,
    ledger,
    processMessage,
    getUndoReceipt,
    dispose,
  };
}
