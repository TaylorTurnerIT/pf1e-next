/**
 * PF1e-Next Live Subsystems Hub (`ApplicationV2`).
 *
 * Wraps the pure TypeScript `module/ux-next/apps/subsystems-hub.ts` controller
 * with safe, owner/GM-gated Foundry v14 persistence, progressive disclosure,
 * Mythic Surge chat helper, and strictly GM-only blind-whispered Ultimate
 * Equipment Loot Table rolling.
 *
 * Security & Privacy Contracts (Zero-Wire):
 * - Owner/GM guard (`game.user?.isGM === true || actor?.isOwner === true`) is
 *   enforced on `openSubsystemsHub`, `render`, `_prepareContext`, `dispatchAction`,
 *   and `#onAction`.
 * - GM-only Ultimate Equipment Loot Roller (`loot` tab, `lootSetFilter`,
 *   `rollUeLootTable`, `buildUeLootWhisperPayload`) strictly requires
 *   `game.user?.isGM === true`.
 * - Persisted `flags["pf1-next"].subsystemsHub` ALWAYS strips GM-only `loot`
 *   state before writing so GM rolls never replicate to players over WebSocket.
 * - All per-actor flag writes serialize via `withActorLock(getActorLockKey(actor))`.
 * - Provenance: `original_book_verified: false`.
 */

import {
  ensureDefaultCompiledRuleIndex,
  getDefaultCompiledRuleIndex,
  hasDefaultCompiledRuleIndex,
} from "../../rules/compiled-index.ts";
import { getActorLockKey, withActorLock } from "../../ux-next/actor-lock.ts";
import {
  SUBSYSTEMS_HUB_APP_CONFIG,
  SUBSYSTEMS_HUB_FLAG_KEY,
  SUBSYSTEMS_HUB_FLAG_SCOPE,
  SUBSYSTEMS_HUB_TEMPLATE,
  buildSubsystemsHubFlagPayload,
  computeKineticistNonlethalFloorUpdate,
  createSubsystemsHubState,
  dispatchSubsystemsHubAction,
  prepareSubsystemsHubContext,
  sanitizeSubsystemsHubStateForFlag,
} from "../../ux-next/apps/subsystems-hub.ts";
import {
  formatTableChainNames,
  stripFoundryDocIds,
} from "../../ux-next/formatters.ts";
import { ALT_SHEET_DEFAULT_THEME } from "../actor/alt-helpers.mjs";

export {
  SUBSYSTEMS_HUB_APP_CONFIG,
  SUBSYSTEMS_HUB_FLAG_KEY,
  SUBSYSTEMS_HUB_FLAG_SCOPE,
  SUBSYSTEMS_HUB_TEMPLATE,
};

const singletonAppsByActor = new WeakMap();
const singletonAppsByKey = new Map();
const activeMutationActors = new WeakSet();

/* -------------------------------------------------------------------------- */
/*  Safe Base Class & Runtime Helpers                                         */
/* -------------------------------------------------------------------------- */

function resolveApplicationBase() {
  const api = globalThis.foundry?.applications?.api;
  if (
    typeof api?.HandlebarsApplicationMixin === "function"
    && typeof api?.ApplicationV2 === "function"
  ) {
    return api.HandlebarsApplicationMixin(api.ApplicationV2);
  }
  return class FallbackSubsystemsHubBase {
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

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function iterateCollection(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection.values === "function") return Array.from(collection.values());
  if (typeof collection[Symbol.iterator] === "function") return Array.from(collection);
  if (typeof collection === "object") return Object.values(collection);
  return [];
}

function toFiniteNumber(raw, fallback = 0) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseOptionalInt(raw) {
  if (raw === undefined || raw === null || raw === "") return;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

function parseOptionalBool(raw) {
  if (raw === undefined || raw === null || raw === "") return;
  if (raw === true || raw === "true" || raw === "1") return true;
  if (raw === false || raw === "false" || raw === "0") return false;
  return;
}

function readFlag(doc, scope, key) {
  if (!doc) return;
  if (typeof doc.getFlag === "function") {
    return doc.getFlag(scope, key);
  }
  return doc.flags?.[scope]?.[key];
}

async function writeFlag(doc, scope, key, value) {
  if (!doc) return;
  if (typeof doc.setFlag === "function") {
    await doc.setFlag(scope, key, value);
    return;
  }
  if (typeof doc.update === "function") {
    await doc.update({ [`flags.${scope}.${key}`]: value });
    return;
  }
  doc.flags ??= {};
  doc.flags[scope] ??= {};
  doc.flags[scope][key] = value;
}

function getActorSingletonKey(actor) {
  if (typeof actor?.uuid === "string" && actor.uuid.length > 0) return `uuid:${actor.uuid}`;
  if (typeof actor?.id === "string" && actor.id.length > 0) return `id:${actor.id}`;
  return null;
}

function getExistingApp(actor) {
  if (!actor || typeof actor !== "object") return null;
  const key = getActorSingletonKey(actor);
  return singletonAppsByActor.get(actor) ?? (key ? singletonAppsByKey.get(key) : null) ?? null;
}

function storeApp(actor, app) {
  if (!actor || typeof actor !== "object") return;
  const key = getActorSingletonKey(actor);
  if (app) {
    singletonAppsByActor.set(actor, app);
    if (key) singletonAppsByKey.set(key, app);
  }
  else {
    singletonAppsByActor.delete(actor);
    if (key) singletonAppsByKey.delete(key);
  }
}

/* -------------------------------------------------------------------------- */
/*  Strict Authorization & GM Privacy Guards                                  */
/* -------------------------------------------------------------------------- */

/**
 * Checks strictly whether the active user is a GM (`game.user?.isGM === true`).
 *
 * @param {object} [runtime] - Runtime container (defaults to `globalThis`).
 * @returns {boolean} True strictly when the current user is a GM.
 */
export function isCurrentUserGm(runtime = globalThis) {
  return runtime?.game?.user?.isGM === true;
}

/**
 * Checks strictly whether the current user owns the actor or is a GM.
 *
 * @param {object | null} actor - Target actor document.
 * @param {object} [runtime] - Runtime container (defaults to `globalThis`).
 * @returns {boolean} True strictly for actor owners or GMs.
 */
export function isActorOwnerOrGm(actor, runtime = globalThis) {
  if (!actor) return false;
  if (isCurrentUserGm(runtime)) return true;
  return actor.isOwner === true;
}

function notifyUnauthorized(runtime, actionLabel = "access the Subsystems Hub") {
  runtime?.ui?.notifications?.warn?.(
    `Permission denied: only the actor owner or GM can ${actionLabel}.`,
  );
}

function getGmWhisperRecipients(runtime = globalThis) {
  const users = iterateCollection(runtime?.game?.users);
  const gmIds = users
    .filter((u) => u?.isGM === true && typeof u?.id === "string" && u.id.length > 0)
    .map((u) => u.id);
  if (gmIds.length > 0) return gmIds;
  const current = runtime?.game?.user;
  if (current?.isGM === true && typeof current?.id === "string" && current.id.length > 0) {
    return [current.id];
  }
  return [];
}

/**
 * Strips GM-only `loot` state before persisting into `actor.flags` so GM loot
 * rolls never replicate to player clients over WebSocket.
 *
 * @param {object} state - Full in-memory `SubsystemsHubState`.
 * @returns {object} Sanitized state safe for `actor.setFlag`.
 */
export function sanitizeStateForActorFlag(state) {
  return sanitizeSubsystemsHubStateForFlag(state);
}

/* -------------------------------------------------------------------------- */
/*  Actor Snapshot Adapter                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Extracts a pure-TS `SubsystemsHubActorSnapshot` from a live Foundry actor.
 *
 * @param {object} actor - Live Foundry actor document.
 * @param {object} [runtime] - Runtime container for linked companion actor list.
 * @returns {object} Pure snapshot object accepted by `subsystems-hub.ts`.
 */
export function extractSubsystemsHubActorSnapshot(actor, runtime = globalThis) {
  const sys = actor?.system ?? {};
  const items = iterateCollection(actor?.items);
  const classes = [];
  const feats = [];
  const itemEntries = [];
  let classLevelSum = 0;
  let wearsPhysicalArmor = false;
  let armorAcBonus = 0;

  for (const item of items) {
    if (!item) continue;
    const type = String(item.type ?? "");
    const name = String(item.name ?? "");
    if (type === "class") {
      const level = Math.max(0, Math.trunc(toFiniteNumber(item.system?.level, 0)));
      const tag = String(item.system?.tag ?? "").trim() || name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "_");
      classes.push({ slug: tag, name, level });
      classLevelSum += level;
    }
    else if (type === "feat" || type === "classFeature" || type === "archetype") {
      if (name && item.system?.disabled !== true) feats.push(name);
    }
    else {
      const subType = String(item.system?.subType ?? "").toLowerCase();
      const equipped = item.system?.equipped !== false;
      if (type === "equipment" && subType === "armor" && equipped) {
        wearsPhysicalArmor = true;
        armorAcBonus += Math.max(0, toFiniteNumber(item.system?.armor?.value, 0));
      }
      const pf1NextFlags = readFlag(item, SUBSYSTEMS_HUB_FLAG_SCOPE, "tech") ?? null;
      itemEntries.push({
        id: String(item.id ?? item._id ?? name),
        name,
        type,
        subType,
        equipped,
        isTech: Boolean(pf1NextFlags?.isTech || item.system?.isTech),
        isTimeworn: Boolean(pf1NextFlags?.isTimeworn || item.system?.isTimeworn || /\btimeworn\b/i.test(name)),
        jammed: Boolean(pf1NextFlags?.jammed || item.system?.jammed),
        destroyed: Boolean(pf1NextFlags?.destroyed || item.system?.destroyed),
        ...(typeof (pf1NextFlags?.implantPoints ?? item.system?.implantPoints) === "number"
          ? { implantPoints: Number(pf1NextFlags?.implantPoints ?? item.system?.implantPoints) }
          : {}),
        ...(typeof (pf1NextFlags?.capacity ?? item.system?.uses?.max) === "number"
          ? { capacity: Number(pf1NextFlags?.capacity ?? item.system?.uses?.max) }
          : {}),
        ...(typeof (pf1NextFlags?.chargesRemaining ?? item.system?.uses?.value) === "number"
          ? { chargesRemaining: Number(pf1NextFlags?.chargesRemaining ?? item.system?.uses?.value) }
          : {}),
        slot: item.system?.slot ?? null,
      });
    }
  }

  const activeConditions = [];
  const rawConditions = sys.attributes?.conditions;
  if (rawConditions && typeof rawConditions === "object") {
    for (const [key, val] of Object.entries(rawConditions)) {
      if (val === true) activeConditions.push(key);
    }
  }
  for (const eff of iterateCollection(actor?.effects)) {
    if (!eff || eff.disabled === true) continue;
    const effFlags = readFlag(eff, SUBSYSTEMS_HUB_FLAG_SCOPE, "emotion")
      ?? eff.flags?.[SUBSYSTEMS_HUB_FLAG_SCOPE]
      ?? null;
    const rawName = String(eff.name ?? "").trim();
    const isHarmless = effFlags?.harmless === true || eff.system?.harmless === true || /\bharmless\b/i.test(rawName);
    if (isHarmless) continue;
    const rawDescriptors = effFlags?.descriptors ?? eff.system?.descriptors ?? [];
    const descriptors = Array.isArray(rawDescriptors)
      ? rawDescriptors.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
      : [];
    const statuses = iterateCollection(eff.statuses).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
    for (const st of statuses) {
      if (!activeConditions.includes(st)) activeConditions.push(st);
    }
    if (descriptors.length > 0 && rawName) {
      activeConditions.push({ name: rawName, descriptors, harmless: false });
    }
    else if (rawName && /\b(shaken|frightened|panicked|cowering|fear|crushing\s+despair)\b/i.test(rawName)) {
      activeConditions.push(rawName);
    }
  }

  const ciRaw = iterateCollection(sys.traits?.ci?.total ?? sys.traits?.ci?.value ?? []);
  const immuneNonlethal = Boolean(
    readFlag(actor, SUBSYSTEMS_HUB_FLAG_SCOPE, "immuneNonlethal")
    || ciRaw.some((v) => /nonlethal/i.test(String(v))),
  );

  const linkedActors = [];
  const viewerIsGm = isCurrentUserGm(runtime);
  for (const candidate of iterateCollection(runtime?.game?.actors)) {
    if (!candidate || candidate === actor || candidate.id === actor?.id) continue;
    if (!viewerIsGm && candidate.isOwner !== true) continue;
    const uuid = typeof candidate.uuid === "string" && candidate.uuid.length > 0
      ? candidate.uuid
      : (candidate.id ? `Actor.${candidate.id}` : "");
    if (!uuid) continue;
    linkedActors.push({ uuid, name: String(candidate.name ?? uuid) });
  }

  const totalCharacterLevel = Math.max(
    classLevelSum,
    Math.trunc(toFiniteNumber(sys.details?.level?.value, classLevelSum)),
  );
  const mythicData = readFlag(actor, SUBSYSTEMS_HUB_FLAG_SCOPE, "mythic") ?? null;

  const conScore = toFiniteNumber(sys.abilities?.con?.total ?? sys.abilities?.con?.value, 10);
  const dexScore = toFiniteNumber(sys.abilities?.dex?.total ?? sys.abilities?.dex?.value, 10);
  const wisScore = toFiniteNumber(sys.abilities?.wis?.total ?? sys.abilities?.wis?.value, 10);
  const conMod = Math.floor((conScore - 10) / 2);
  const dexMod = Math.floor((dexScore - 10) / 2);
  const wisMod = Math.floor((wisScore - 10) / 2);

  const fortTotal = Math.trunc(toFiniteNumber(sys.attributes?.savingThrows?.fort?.total, 0));
  const refTotal = Math.trunc(toFiniteNumber(sys.attributes?.savingThrows?.ref?.total, 0));
  const willTotal = Math.trunc(toFiniteNumber(sys.attributes?.savingThrows?.will?.total, 0));

  const fortBaseRaw = sys.attributes?.savingThrows?.fort?.base;
  const refBaseRaw = sys.attributes?.savingThrows?.ref?.base;
  const willBaseRaw = sys.attributes?.savingThrows?.will?.base;
  const baseSaves = {
    fort: fortBaseRaw !== undefined && fortBaseRaw !== null
      ? Math.trunc(toFiniteNumber(fortBaseRaw, 0))
      : Math.max(0, fortTotal - conMod),
    ref: refBaseRaw !== undefined && refBaseRaw !== null
      ? Math.trunc(toFiniteNumber(refBaseRaw, 0))
      : Math.max(0, refTotal - dexMod),
    will: willBaseRaw !== undefined && willBaseRaw !== null
      ? Math.trunc(toFiniteNumber(willBaseRaw, 0))
      : Math.max(0, willTotal - wisMod),
  };

  let skillRanksBySkill;
  if (sys.skills && typeof sys.skills === "object") {
    const map = {};
    let hasAnySkill = false;
    for (const [skillKey, sk] of Object.entries(sys.skills)) {
      if (!sk || typeof sk !== "object") continue;
      if (sk.rank !== undefined && sk.rank !== null) {
        map[skillKey] = Math.max(0, Math.trunc(toFiniteNumber(sk.rank, 0)));
        hasAnySkill = true;
      }
    }
    if (hasAnySkill) skillRanksBySkill = map;
  }

  return {
    actorId: String(actor?.id ?? actor?._id ?? actor?.uuid ?? "actor"),
    actorName: String(actor?.name ?? "Character"),
    actorType: String(actor?.type ?? "character"),
    totalCharacterLevel,
    currentHp: Math.max(0, Math.trunc(toFiniteNumber(sys.attributes?.hp?.value, 0))),
    maxHp: Math.max(0, Math.trunc(toFiniteNumber(sys.attributes?.hp?.max, 0))),
    bab: Math.trunc(toFiniteNumber(sys.attributes?.bab?.total, 0)),
    abilities: {
      str: toFiniteNumber(sys.abilities?.str?.total ?? sys.abilities?.str?.value, 10),
      dex: dexScore,
      con: conScore,
      int: toFiniteNumber(sys.abilities?.int?.total ?? sys.abilities?.int?.value, 10),
      wis: wisScore,
      cha: toFiniteNumber(sys.abilities?.cha?.total ?? sys.abilities?.cha?.value, 10),
    },
    saves: {
      fort: fortTotal,
      ref: refTotal,
      will: willTotal,
    },
    baseSaves,
    skillRanks: Math.max(0, Math.trunc(toFiniteNumber(sys.details?.skillRanks?.value, 0))),
    ...(skillRanksBySkill ? { skillRanksBySkill } : {}),
    classes,
    feats,
    items: itemEntries,
    activeConditions,
    immuneNonlethal,
    wearsPhysicalArmor,
    armorAcBonus,
    mythicPath: mythicData?.path ?? null,
    mythicTier: typeof mythicData?.tier === "number" ? mythicData.tier : 0,
    linkedActors,
  };
}

/* -------------------------------------------------------------------------- */
/*  Roll-to-Chat Helpers (Mythic Surge & GM-Whispered UE Loot)                */
/* -------------------------------------------------------------------------- */

/**
 * Formats an HTML chat card for a Mythic Surge roll.
 *
 * @param {string} actorName - Display name of the mythic actor.
 * @param {object} surgeResult - Result from `evaluateMythicSurge`.
 * @returns {string} Escaped HTML markup for chat output.
 */
export function formatMythicSurgeChatHtml(actorName, surgeResult) {
  return [
    `<section class="pf1-subsystems-chat-surge" data-subsystem="mythic-surge">`,
    `<header><strong>${escapeHtml(actorName)}</strong> &mdash; Mythic Surge (Tier ${escapeHtml(surgeResult?.tier)})</header>`,
    `<p>Rolled <strong>${escapeHtml(surgeResult?.surgeDie)}</strong>: <strong>+${escapeHtml(surgeResult?.bonus)}</strong> to d20 roll.</p>`,
    "</section>",
  ].join("");
}

/**
 * Builds the `ChatMessage.create` payload for a Mythic Surge roll.
 * Returns `null` if the caller does not own the actor and is not a GM.
 *
 * @param {object} actor - Target actor document.
 * @param {object} surgeResult - Evaluation result from `evaluateMythicSurge`.
 * @param {object} [runtime] - Runtime container (defaults to `globalThis`).
 * @returns {object | null} Payload for `ChatMessage.create`, or `null` if unauthorized.
 */
export function buildMythicSurgeChatPayload(actor, surgeResult, runtime = globalThis) {
  if (!isActorOwnerOrGm(actor, runtime) || !surgeResult?.ok) return null;
  return {
    content: formatMythicSurgeChatHtml(actor?.name ?? "Character", surgeResult),
    flags: {
      [SUBSYSTEMS_HUB_FLAG_SCOPE]: {
        subsystem: "mythic-surge",
        actorId: String(actor?.id ?? ""),
        tier: surgeResult.tier,
        surgeDie: surgeResult.surgeDie,
        bonus: surgeResult.bonus,
        original_book_verified: false,
      },
    },
  };
}

/**
 * Posts a Mythic Surge chat card when authorized. Returns `null` if blocked.
 *
 * @param {object} actor - Target actor document.
 * @param {object} surgeResult - Evaluation result from `evaluateMythicSurge`.
 * @param {object} [options] - Optional runtime override.
 * @returns {Promise<object | null>} Created message or `null`.
 */
export async function postMythicSurgeToChat(actor, surgeResult, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const payload = buildMythicSurgeChatPayload(actor, surgeResult, runtime);
  if (!payload || typeof runtime?.ChatMessage?.create !== "function") return null;
  return runtime.ChatMessage.create(payload);
}

function getLeafLootOutcome(outcome) {
  let cursor = outcome;
  while (cursor?.subTableOutcome) {
    cursor = cursor.subTableOutcome;
  }
  return cursor;
}

/**
 * Formats an escaped HTML chat card for a GM-whispered Ultimate Equipment roll.
 *
 * @param {object} outcome - Result from `rollUltimateEquipmentTable`.
 * @returns {string} Escaped HTML markup for blind GM whisper.
 */
export function formatUeLootRollChatHtml(outcome) {
  const leaf = getLeafLootOutcome(outcome);
  const rawLabel = leaf?.result?.name || leaf?.result?.text || `Roll ${leaf?.rolledValue ?? ""}`;
  const mainLabel = stripFoundryDocIds(rawLabel) || rawLabel;
  const companionNotes = [];
  for (const comp of outcome?.companionOutcomes ?? []) {
    const compLeaf = getLeafLootOutcome(comp);
    const rawComp = compLeaf?.result?.name || compLeaf?.result?.text || "";
    const cleanComp = stripFoundryDocIds(rawComp) || rawComp;
    if (cleanComp && !/^no\s+indication\s+of\s+special\s+quality$/i.test(cleanComp.trim())) {
      companionNotes.push(cleanComp);
    }
  }
  const label = companionNotes.length > 0 ? `${mainLabel} [${companionNotes.join("; ")}]` : mainLabel;
  const tableName = stripFoundryDocIds(outcome?.tableName ?? "Ultimate Equipment") || "Ultimate Equipment";

  const chainNames = [];
  let cursor = outcome;
  while (cursor) {
    if (cursor.tableName) chainNames.push(cursor.tableName);
    cursor = cursor.subTableOutcome ?? null;
  }
  const chainSource = chainNames.length > 0
    ? chainNames.join(" -> ")
    : (Array.isArray(outcome?.chain) ? outcome.chain.join(" -> ") : "");
  const chainText = formatTableChainNames(chainSource);

  return [
    `<section class="pf1n-next-card pf1-subsystems-chat-loot" data-gm-only="true" data-blind="true" data-subsystem="ue-loot">`,
    `<header class="pf1n-next-card-header"><strong class="pf1n-next-card-title">${escapeHtml(tableName)}</strong> <span class="pf1n-tag pf1n-tag--neutral">GM Blind</span></header>`,
    "<div class=\"pf1n-next-card-body\">",
    `<p>Result (roll ${escapeHtml(outcome?.rolledValue)}): <strong>${escapeHtml(label)}</strong></p>`,
    chainText ? `<p class="pf1n-next-card-meta">Chain: ${escapeHtml(chainText)}</p>` : "",
    "</div>",
    "</section>",
  ].join("");
}

/**
 * Builds a strict blind GM-whisper `ChatMessage.create` payload for UE Loot rolls.
 * Returns `null` for non-GM callers or when no GM recipient ID exists so a public
 * message is never emitted.
 *
 * @param {object} outcome - Result from `rollUltimateEquipmentTable`.
 * @param {object} [runtime] - Runtime container (defaults to `globalThis`).
 * @returns {object | null} Blind GM whisper payload, or `null` if denied/unavailable.
 */
export function buildUeLootWhisperPayload(outcome, runtime = globalThis) {
  if (!isCurrentUserGm(runtime) || !outcome?.ok) return null;
  const whisper = getGmWhisperRecipients(runtime);
  if (whisper.length === 0) return null;
  const blindMode = runtime?.CONST?.DICE_ROLL_MODES?.BLIND ?? "blindroll";
  return {
    content: formatUeLootRollChatHtml(outcome),
    blind: true,
    rollMode: blindMode,
    whisper,
    flags: {
      [SUBSYSTEMS_HUB_FLAG_SCOPE]: {
        subsystem: "ue-loot",
        gmOnly: true,
        blind: true,
        visibleToPlayers: false,
        tableId: outcome.tableId,
        original_book_verified: false,
      },
    },
  };
}

/**
 * Posts a blind GM-only whisper card for an Ultimate Equipment loot roll.
 *
 * @param {object} outcome - Result from `rollUltimateEquipmentTable`.
 * @param {object} [options] - Optional runtime override.
 * @returns {Promise<object | null>} Created message or `null`.
 */
export async function postUeLootRollWhisper(outcome, options = {}) {
  const runtime = options.runtime ?? globalThis;
  const payload = buildUeLootWhisperPayload(outcome, runtime);
  if (!payload || typeof runtime?.ChatMessage?.create !== "function") return null;
  return runtime.ChatMessage.create(payload);
}

/* -------------------------------------------------------------------------- */
/*  Live Foundry v14 ApplicationV2 Window                                     */
/* -------------------------------------------------------------------------- */

const BaseApplication = resolveApplicationBase();

/**
 * Unified progressive-disclosure Foundry v14 `ApplicationV2` Subsystems Hub.
 */
export class AltSubsystemsHubAppPF extends BaseApplication {
  #actor;
  #runtime;
  #ruleIndex;
  #ueTables;
  #state;
  #onCloseCallback = null;
  #renderAbortController = null;
  #restoreLootSearchSelection = null;
  #previouslyFocusedElement = null;
  #capturedInitialFocus = false;

  constructor(options = {}) {
    super({
      ...options,
      id:
        options.id
        ?? (options.actor?.id
          ? `${SUBSYSTEMS_HUB_APP_CONFIG.id}-${options.actor.id}`
          : SUBSYSTEMS_HUB_APP_CONFIG.id),
    });
    this.#actor = options.actor ?? null;
    this.#runtime = options.runtime ?? globalThis;
    this.#ruleIndex = options.ruleIndex ?? null;
    this.#ueTables = Array.isArray(options.ueTables) ? options.ueTables : null;
    this.#onCloseCallback = typeof options.onClose === "function" ? options.onClose : null;
    this.#state = this.#loadInitialState();
  }

  static DEFAULT_OPTIONS = {
    id: SUBSYSTEMS_HUB_APP_CONFIG.id,
    classes: [
      ...SUBSYSTEMS_HUB_APP_CONFIG.classes,
      ALT_SHEET_DEFAULT_THEME,
    ],
    window: {
      title: "Subsystems Hub",
      resizable: true,
    },
    position: {
      width: 960,
      height: "auto",
    },
    actions: {
      switchSubsystemTab: AltSubsystemsHubAppPF.#onAction,
      toggleShowAllTabs: AltSubsystemsHubAppPF.#onAction,
      updateCompanionConfig: AltSubsystemsHubAppPF.#onAction,
      toggleSynthesistFused: AltSubsystemsHubAppPF.#onAction,
      kineticistAcceptBurn: AltSubsystemsHubAppPF.#onAction,
      kineticistResetBurn: AltSubsystemsHubAppPF.#onAction,
      psychicSpendPhrenic: AltSubsystemsHubAppPF.#onAction,
      psychicRestPhrenic: AltSubsystemsHubAppPF.#onAction,
      occultistAdjustFocus: AltSubsystemsHubAppPF.#onAction,
      mesmeristTriggerStare: AltSubsystemsHubAppPF.#onAction,
      mediumAdjustInfluence: AltSubsystemsHubAppPF.#onAction,
      mediumSpiritSurge: AltSubsystemsHubAppPF.#onAction,
      mythicConfigure: AltSubsystemsHubAppPF.#onAction,
      mythicSpendPower: AltSubsystemsHubAppPF.#onAction,
      mythicRollSurge: AltSubsystemsHubAppPF.#onAction,
      mythicAmazingInitiative: AltSubsystemsHubAppPF.#onAction,
      mythicRestPool: AltSubsystemsHubAppPF.#onAction,
      techUseCharge: AltSubsystemsHubAppPF.#onAction,
      rollUeLootTable: AltSubsystemsHubAppPF.#onAction,
      lootSetPage: AltSubsystemsHubAppPF.#onAction,
    },
  };

  static PARTS = {
    body: {
      template: SUBSYSTEMS_HUB_TEMPLATE,
    },
  };

  static async #onAction(event, target) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      notifyUnauthorized(this.#runtime);
      return;
    }
    const actionName = target?.dataset?.action;
    if (!actionName) return;
    await this.dispatchAction(actionName, event, target);
  }

  get actor() {
    return this.#actor;
  }

  get state() {
    return this.#state;
  }

  #capturePreviouslyFocusedElement() {
    if (this.#capturedInitialFocus) return;
    this.#capturedInitialFocus = true;
    const active = this.#runtime?.document?.activeElement ?? null;
    if (active && typeof active.focus === "function") {
      this.#previouslyFocusedElement = active;
    }
  }

  async #ensureRuleIndexForGm() {
    if (!isCurrentUserGm(this.#runtime)) return;
    if (this.#ruleIndex || this.#ueTables || hasDefaultCompiledRuleIndex()) return;
    const fetchImpl = typeof this.#runtime?.fetch === "function"
      ? this.#runtime.fetch.bind(this.#runtime)
      : (typeof fetch === "function" ? fetch : undefined);
    const systemId = this.#runtime?.game?.system?.id;
    if (!fetchImpl || !systemId) return;
    try {
      await ensureDefaultCompiledRuleIndex(`systems/${systemId}/next-overrides`, fetchImpl);
    }
    catch (err) {
      console.warn("PF1 | Subsystems Hub could not load compiled rule overlays:", err);
    }
  }

  #resolveRuleIndex() {
    return this.#ruleIndex ?? getDefaultCompiledRuleIndex();
  }

  #resolveUeTables() {
    if (!isCurrentUserGm(this.#runtime)) return [];
    if (this.#ueTables) return this.#ueTables;
    const idx = this.#resolveRuleIndex();
    return typeof idx?.getAllCompiledUltimateEquipmentTables === "function"
      ? idx.getAllCompiledUltimateEquipmentTables()
      : [];
  }

  #resolveTableLookup() {
    if (!isCurrentUserGm(this.#runtime)) return () => null;
    const tables = this.#resolveUeTables();
    const idx = this.#resolveRuleIndex();
    return (idOrUuid) => {
      if (typeof idx?.getCompiledUltimateEquipmentTable === "function") {
        const hit = idx.getCompiledUltimateEquipmentTable(idOrUuid);
        if (hit) return hit;
      }
      return tables.find((t) => t.id === idOrUuid || t.uuid === idOrUuid || t.name === idOrUuid) ?? null;
    };
  }

  #loadInitialState() {
    if (!this.#actor || !isActorOwnerOrGm(this.#actor, this.#runtime)) {
      return null;
    }
    const snapshot = extractSubsystemsHubActorSnapshot(this.#actor, this.#runtime);
    const saved = readFlag(this.#actor, SUBSYSTEMS_HUB_FLAG_SCOPE, SUBSYSTEMS_HUB_FLAG_KEY) ?? null;
    return createSubsystemsHubState(snapshot, {
      viewerIsGm: isCurrentUserGm(this.#runtime),
      saved,
    });
  }

  async #persistFlagState(nextState, snapshot = null) {
    if (!this.#actor || !isActorOwnerOrGm(this.#actor, this.#runtime)) return;
    const snap = snapshot ?? extractSubsystemsHubActorSnapshot(this.#actor, this.#runtime);
    const sanitized = buildSubsystemsHubFlagPayload(nextState, snap);
    const lockKey = getActorLockKey(this.#actor);
    const run = async () => {
      activeMutationActors.add(this.#actor);
      try {
        await writeFlag(this.#actor, SUBSYSTEMS_HUB_FLAG_SCOPE, SUBSYSTEMS_HUB_FLAG_KEY, sanitized);
      }
      finally {
        activeMutationActors.delete(this.#actor);
      }
    };
    if (lockKey) {
      await withActorLock(lockKey, run);
    }
    else {
      await run();
    }
  }

  async #syncKineticistNonlethalFloor(prevBurn, nextBurn, snapshot) {
    if (!this.#actor || !isActorOwnerOrGm(this.#actor, this.#runtime)) return;
    const curNonlethal = Math.max(
      0,
      Math.trunc(toFiniteNumber(this.#actor.system?.attributes?.hp?.nonlethal, 0)),
    );
    const nextNonlethal = computeKineticistNonlethalFloorUpdate(
      curNonlethal,
      nextBurn,
      snapshot?.totalCharacterLevel ?? 1,
      prevBurn,
    );
    if (nextNonlethal === curNonlethal) return;

    const lockKey = getActorLockKey(this.#actor);
    const run = async () => {
      activeMutationActors.add(this.#actor);
      try {
        if (typeof this.#actor.update === "function") {
          await this.#actor.update({ "system.attributes.hp.nonlethal": nextNonlethal });
        }
        else if (this.#actor.system?.attributes?.hp && typeof this.#actor.system.attributes.hp === "object") {
          this.#actor.system.attributes.hp.nonlethal = nextNonlethal;
        }
      }
      finally {
        activeMutationActors.delete(this.#actor);
      }
    };
    if (lockKey) {
      await withActorLock(lockKey, run);
    }
    else {
      await run();
    }
  }

  #datasetToAction(actionName, target) {
    const ds = target?.dataset ?? {};
    switch (actionName) {
      case "switchSubsystemTab":
        return { type: "switchSubsystemTab", tab: String(ds.tab ?? "") };
      case "toggleShowAllTabs": {
        const explicit = parseOptionalBool(ds.showAllTabs);
        return explicit === undefined
          ? { type: "toggleShowAllTabs" }
          : { type: "toggleShowAllTabs", showAllTabs: explicit };
      }
      case "updateCompanionConfig": {
        const patch = {};
        if (ds.boonCompanion !== undefined) {
          patch.hasBoonCompanionOverride = parseOptionalBool(ds.boonCompanion) ?? null;
        }
        const companionInt = parseOptionalInt(ds.companionInt);
        if (companionInt !== undefined) patch.companionInt = companionInt;
        if (ds.linkedCompanionUuid !== undefined) {
          patch.linkedCompanionUuid = ds.linkedCompanionUuid || null;
        }
        if (ds.familiarSpecies !== undefined) {
          patch.familiarSpecies = String(ds.familiarSpecies);
        }
        const withinReach = parseOptionalBool(ds.withinArmsReach);
        if (withinReach !== undefined) patch.familiarWithinArmsReach = withinReach;
        if (ds.eidolonBaseForm !== undefined) {
          patch.eidolonBaseForm = String(ds.eidolonBaseForm);
        }
        const eidolonActive = parseOptionalBool(ds.eidolonActive);
        if (eidolonActive !== undefined) patch.eidolonActive = eidolonActive;
        const leadershipMods = parseOptionalInt(ds.leadershipModifiers);
        if (leadershipMods !== undefined) patch.leadershipModifiers = leadershipMods;
        const claimedCohort = parseOptionalInt(ds.claimedCohortLevel);
        if (claimedCohort !== undefined) patch.claimedCohortLevel = claimedCohort;
        if (ds.phantomEmotionalFocus !== undefined) {
          patch.phantomEmotionalFocus = String(ds.phantomEmotionalFocus);
        }
        if (ds.phantomManifestation !== undefined) {
          patch.phantomManifestation = String(ds.phantomManifestation);
        }
        return { type: "updateCompanionConfig", ...patch };
      }
      case "toggleSynthesistFused": {
        const patch = {};
        const fused = parseOptionalBool(ds.fused);
        if (fused !== undefined) patch.fused = fused;
        const armorAttempt = parseOptionalBool(ds.armorAttempt);
        if (armorAttempt !== undefined) patch.wearsPhysicalArmorAttempt = armorAttempt;
        if (ds.healAttempt) patch.healAttempt = ds.healAttempt;
        return { type: "toggleSynthesistFused", ...patch };
      }
      case "kineticistAcceptBurn": {
        const patch = {};
        if (ds.gatherMode) patch.gatherMode = ds.gatherMode;
        const rawInfusion = parseOptionalInt(ds.rawInfusionBurn);
        if (rawInfusion !== undefined) patch.rawInfusionBurn = rawInfusion;
        const rawMeta = parseOptionalInt(ds.rawMetakinesisBurn);
        if (rawMeta !== undefined) patch.rawMetakinesisBurn = rawMeta;
        const isComp = parseOptionalBool(ds.isComposite);
        if (isComp !== undefined) patch.isComposite = isComp;
        const bothHandsFree = parseOptionalBool(ds.bothHandsFree);
        if (bothHandsFree !== undefined) patch.bothHandsFree = bothHandsFree;
        const usedMoveAction = parseOptionalBool(ds.usedMoveAction);
        if (usedMoveAction !== undefined) patch.usedMoveAction = usedMoveAction;
        const internalBufferSpent = parseOptionalInt(ds.internalBufferSpent);
        if (internalBufferSpent !== undefined) patch.internalBufferSpent = internalBufferSpent;
        const apply = parseOptionalBool(ds.apply);
        if (apply !== undefined) patch.apply = apply;
        return { type: "kineticistAcceptBurn", ...patch };
      }
      case "kineticistResetBurn":
        return { type: "kineticistResetBurn" };
      case "psychicSpendPhrenic": {
        const patch = {};
        const pts = parseOptionalInt(ds.points);
        if (pts !== undefined) patch.points = pts;
        const centered = parseOptionalBool(ds.centered);
        if (centered !== undefined) patch.centered = centered;
        const logical = parseOptionalBool(ds.hasLogicalSpell);
        if (logical !== undefined) patch.hasLogicalSpell = logical;
        const intuitive = parseOptionalBool(ds.hasIntuitiveSpell);
        if (intuitive !== undefined) patch.hasIntuitiveSpell = intuitive;
        if (ds.amplification) patch.amplification = ds.amplification;
        const apply = parseOptionalBool(ds.apply);
        if (apply !== undefined) patch.apply = apply;
        return { type: "psychicSpendPhrenic", ...patch };
      }
      case "psychicRestPhrenic":
        return { type: "psychicRestPhrenic" };
      case "occultistAdjustFocus": {
        const patch = { school: String(ds.school ?? "") };
        const delta = parseOptionalInt(ds.delta);
        if (delta !== undefined) patch.delta = delta;
        const points = parseOptionalInt(ds.points);
        if (points !== undefined) patch.points = points;
        return { type: "occultistAdjustFocus", ...patch };
      }
      case "mesmeristTriggerStare": {
        const patch = {};
        if (ds.triggerSource === "ally" || ds.triggerSource === "mesmerist") {
          patch.triggerSource = ds.triggerSource;
        }
        const resetRound = parseOptionalBool(ds.resetRound);
        if (resetRound !== undefined) patch.resetRound = resetRound;
        const apply = parseOptionalBool(ds.apply);
        if (apply !== undefined) patch.apply = apply;
        return { type: "mesmeristTriggerStare", ...patch };
      }
      case "mediumAdjustInfluence": {
        const patch = {};
        if (ds.spirit) patch.spirit = ds.spirit;
        const delta = parseOptionalInt(ds.delta);
        if (delta !== undefined) patch.delta = delta;
        const influence = parseOptionalInt(ds.influence);
        if (influence !== undefined) patch.influence = influence;
        const reset = parseOptionalBool(ds.reset);
        if (reset !== undefined) patch.reset = reset;
        const spiritSurge = parseOptionalBool(ds.spiritSurge);
        if (spiritSurge !== undefined) patch.spiritSurge = spiritSurge;
        const apply = parseOptionalBool(ds.apply);
        if (apply !== undefined) patch.apply = apply;
        const afterTabooBanishment = parseOptionalBool(ds.afterTabooBanishment);
        if (afterTabooBanishment !== undefined) patch.afterTabooBanishment = afterTabooBanishment;
        return { type: "mediumAdjustInfluence", ...patch };
      }
      case "mediumSpiritSurge": {
        const patch = {};
        if (ds.spirit) patch.spirit = ds.spirit;
        return { type: "mediumSpiritSurge", ...patch };
      }
      case "mythicConfigure": {
        const patch = {};
        if (ds.path !== undefined) patch.path = ds.path || null;
        const tier = parseOptionalInt(ds.tier);
        if (tier !== undefined) patch.tier = tier;
        return { type: "mythicConfigure", ...patch };
      }
      case "mythicSpendPower": {
        const cost = parseOptionalInt(ds.cost);
        return cost === undefined
          ? { type: "mythicSpendPower" }
          : { type: "mythicSpendPower", cost };
      }
      case "mythicRollSurge": {
        const rolledValue = parseOptionalInt(ds.rolledValue);
        return rolledValue === undefined
          ? { type: "mythicRollSurge" }
          : { type: "mythicRollSurge", rolledValue };
      }
      case "mythicAmazingInitiative": {
        const isSpell = parseOptionalBool(ds.intendedActionIsSpell);
        return isSpell === undefined
          ? { type: "mythicAmazingInitiative" }
          : { type: "mythicAmazingInitiative", intendedActionIsSpell: isSpell };
      }
      case "mythicRestPool":
        return { type: "mythicRestPool" };
      case "techUseCharge": {
        const patch = {};
        if (ds.deviceId) patch.deviceId = ds.deviceId;
        const selectOnly = parseOptionalBool(ds.selectOnly);
        if (selectOnly !== undefined) patch.selectOnly = selectOnly;
        const clearJam = parseOptionalBool(ds.clearJam);
        if (clearJam !== undefined) patch.clearJam = clearJam;
        const cost = parseOptionalInt(ds.cost);
        if (cost !== undefined) patch.cost = cost;
        const isTimeworn = parseOptionalBool(ds.isTimeworn);
        if (isTimeworn !== undefined) patch.isTimeworn = isTimeworn;
        const glitchRoll = parseOptionalInt(ds.glitchRoll);
        if (glitchRoll !== undefined) patch.glitchRoll = glitchRoll;
        const glitchOutcomeRoll = parseOptionalInt(ds.glitchOutcomeRoll);
        if (glitchOutcomeRoll !== undefined) patch.glitchOutcomeRoll = glitchOutcomeRoll;
        const resetCharges = parseOptionalBool(ds.resetCharges);
        if (resetCharges !== undefined) patch.resetCharges = resetCharges;
        return { type: "techUseCharge", ...patch };
      }
      case "rollUeLootTable": {
        const patch = {};
        if (ds.tableId) patch.tableId = ds.tableId;
        const seed = parseOptionalInt(ds.seed);
        if (seed !== undefined) patch.seed = seed;
        const rolledValue = parseOptionalInt(ds.rolledValue);
        if (rolledValue !== undefined) patch.rolledValue = rolledValue;
        return { type: "rollUeLootTable", ...patch };
      }
      case "lootSetFilter":
        return {
          type: "lootSetFilter",
          ...(ds.query === undefined ? {} : { query: String(ds.query) }),
          ...(ds.tableId === undefined ? {} : { tableId: ds.tableId || null }),
        };
      case "lootSetPage": {
        const patch = {};
        const page = parseOptionalInt(ds.page);
        if (page !== undefined) patch.page = page;
        const delta = parseOptionalInt(ds.delta);
        if (delta !== undefined) patch.delta = delta;
        return { type: "lootSetPage", ...patch };
      }
      default:
        return null;
    }
  }

  /**
   * Executes a Subsystems Hub action with strict owner/GM and GM-only Loot gating.
   *
   * @param {string | object} actionOrName - Action name from `data-action` or structured action object.
   * @param {Event} [_event] - Triggering DOM event.
   * @param {object} [target] - Triggering element with `dataset`.
   * @returns {Promise<object | null>} Dispatch result or `null` if unauthorized.
   */
  async dispatchAction(actionOrName, _event = {}, target = {}) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      notifyUnauthorized(this.#runtime, "modify subsystem state");
      return null;
    }

    const action = typeof actionOrName === "string"
      ? this.#datasetToAction(actionOrName, target)
      : actionOrName;
    if (!action) return null;

    const viewerIsGm = isCurrentUserGm(this.#runtime);
    if ((action.type === "rollUeLootTable" || action.type === "lootSetFilter" || action.type === "lootSetPage") && !viewerIsGm) {
      notifyUnauthorized(this.#runtime, "use the GM Ultimate Equipment Loot Roller");
      return {
        ok: false,
        state: this.#state,
        error: "gm_only_loot_roller_denied",
        original_book_verified: false,
      };
    }

    if (viewerIsGm && (action.type === "rollUeLootTable" || action.type === "lootSetFilter" || action.type === "lootSetPage" || (action.type === "switchSubsystemTab" && action.tab === "loot"))) {
      await this.#ensureRuleIndexForGm();
    }

    if (!this.#state) {
      this.#state = this.#loadInitialState();
    }
    const prevBurn = this.#state?.occult?.kineticistCurrentBurn ?? 0;
    const snapshot = extractSubsystemsHubActorSnapshot(this.#actor, this.#runtime);
    const result = dispatchSubsystemsHubAction(this.#state, action, snapshot, {
      viewerIsGm,
      ueTables: this.#resolveUeTables(),
      tableLookup: this.#resolveTableLookup(),
    });
    this.#state = result.state;

    // Only persist non-loot actor state changes to actor flags (Zero-Wire privacy).
    // Switching to the GM-only "loot" tab also skips flag persistence so player clients
    // never receive a redundant broadcast or lose their saved activeTab.
    const isGmLootOnlyAction = action.type === "rollUeLootTable"
      || action.type === "lootSetFilter"
      || action.type === "lootSetPage"
      || (action.type === "switchSubsystemTab" && action.tab === "loot");
    if (result.ok && !isGmLootOnlyAction) {
      await this.#persistFlagState(this.#state, snapshot);
    }

    // Live Kineticist Burn -> nonlethal damage floor writeback (`burn * characterLevel`, never lowers higher NL)
    if (
      result.ok
      && ((action.type === "kineticistAcceptBurn" && action.apply !== false) || action.type === "kineticistResetBurn")
    ) {
      const nextBurn = this.#state?.occult?.kineticistCurrentBurn ?? 0;
      await this.#syncKineticistNonlethalFloor(prevBurn, nextBurn, snapshot);
    }

    // Write back spent tech charges and jammed/destroyed state to the Foundry item's `system.uses.value`
    if (result.ok && action.type === "techUseCharge" && !action.selectOnly) {
      await this.#persistTechItemChargeWriteback(action, result);
    }

    if (result.ok && action.type === "rollUeLootTable" && result.result?.ok) {
      await postUeLootRollWhisper(result.result, { runtime: this.#runtime });
    }
    if (result.ok && action.type === "mythicRollSurge" && result.result?.ok) {
      await postMythicSurgeToChat(this.#actor, result.result, { runtime: this.#runtime });
    }

    await this.render({ force: true });
    return result;
  }

  async #persistTechItemChargeWriteback(action, dispatchResult) {
    if (!this.#actor || !isActorOwnerOrGm(this.#actor, this.#runtime)) return;
    const targetId = dispatchResult?.result?.deviceId
      ?? action.deviceId
      ?? this.#state?.mythicTech?.selectedTechDeviceId
      ?? null;
    const targetName = this.#state?.mythicTech?.techItemName ?? "";
    const items = iterateCollection(this.#actor.items);
    const matchedItem = items.find(
      (item) => (targetId && String(item?.id ?? item?._id ?? "") === String(targetId))
        || (!targetId && targetName && String(item?.name ?? "") === targetName),
    );
    if (!matchedItem) return;

    const nextCharges = this.#state?.mythicTech?.techChargesRemaining;
    if (typeof nextCharges !== "number" || !Number.isFinite(nextCharges)) return;
    const nextJammed = Boolean(this.#state?.mythicTech?.techJammed);
    const nextDestroyed = Boolean(this.#state?.mythicTech?.techDestroyed);

    const existingTechFlags = readFlag(matchedItem, SUBSYSTEMS_HUB_FLAG_SCOPE, "tech") ?? {};
    const updatePayload = {
      "system.uses.value": nextCharges,
      [`flags.${SUBSYSTEMS_HUB_FLAG_SCOPE}.tech`]: {
        ...existingTechFlags,
        chargesRemaining: nextCharges,
        jammed: nextJammed,
        destroyed: nextDestroyed,
      },
    };
    const lockKey = getActorLockKey(this.#actor);
    const run = async () => {
      activeMutationActors.add(this.#actor);
      try {
        if (typeof matchedItem.update === "function") {
          await matchedItem.update(updatePayload);
        }
        else if (matchedItem.id && typeof this.#actor.updateEmbeddedDocuments === "function") {
          await this.#actor.updateEmbeddedDocuments("Item", [{ _id: matchedItem.id, ...updatePayload }]);
        }
        else if (matchedItem.system?.uses && typeof matchedItem.system.uses === "object") {
          matchedItem.system.uses.value = nextCharges;
        }
      }
      finally {
        activeMutationActors.delete(this.#actor);
      }
    };
    if (lockKey) {
      await withActorLock(lockKey, run);
    }
    else {
      await run();
    }
  }

  async render(options = {}, _options = {}) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      notifyUnauthorized(this.#runtime, "open the Subsystems Hub");
      return this;
    }
    this.#capturePreviouslyFocusedElement();
    return super.render(options, _options);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#renderAbortController?.abort();
    this.#renderAbortController = new AbortController();
    const { signal } = this.#renderAbortController;

    const lootSearch = this.element?.querySelector?.('[data-role="ue-loot-search"]');
    if (lootSearch && isCurrentUserGm(this.#runtime)) {
      if (this.#restoreLootSearchSelection) {
        const { start, end } = this.#restoreLootSearchSelection;
        this.#restoreLootSearchSelection = null;
        lootSearch.focus?.();
        if (
          typeof lootSearch.setSelectionRange === "function"
          && typeof start === "number"
          && typeof end === "number"
        ) {
          try {
            lootSearch.setSelectionRange(start, end);
          }
          catch { /* input type may not support selection range */ }
        }
      }
      if (typeof lootSearch.addEventListener === "function") {
        lootSearch.addEventListener("input", (ev) => {
          const inputEl = ev?.target;
          const query = String(inputEl?.value ?? "");
          this.#restoreLootSearchSelection = {
            start: inputEl?.selectionStart ?? query.length,
            end: inputEl?.selectionEnd ?? query.length,
          };
          this.dispatchAction({ type: "lootSetFilter", query });
        }, { signal });
      }
    }

    const companionSelect = this.element?.querySelector?.('[data-role="linked-companion-select"]');
    if (companionSelect && typeof companionSelect.addEventListener === "function") {
      companionSelect.addEventListener("change", (ev) => {
        const uuid = String(ev?.target?.value ?? "") || null;
        this.dispatchAction({ type: "updateCompanionConfig", linkedCompanionUuid: uuid });
      }, { signal });
    }

    const familiarSpeciesSelect = this.element?.querySelector?.('[data-role="familiar-species-select"]');
    if (familiarSpeciesSelect && typeof familiarSpeciesSelect.addEventListener === "function") {
      familiarSpeciesSelect.addEventListener("change", (ev) => {
        const familiarSpecies = String(ev?.target?.value ?? "raven");
        this.dispatchAction({ type: "updateCompanionConfig", familiarSpecies });
      }, { signal });
    }

    const eidolonFormSelect = this.element?.querySelector?.('[data-role="eidolon-base-form-select"]');
    if (eidolonFormSelect && typeof eidolonFormSelect.addEventListener === "function") {
      eidolonFormSelect.addEventListener("change", (ev) => {
        const eidolonBaseForm = String(ev?.target?.value ?? "biped");
        this.dispatchAction({ type: "updateCompanionConfig", eidolonBaseForm });
      }, { signal });
    }

    const mythicPathSelect = this.element?.querySelector?.('[data-role="mythic-path-select"]');
    if (mythicPathSelect && typeof mythicPathSelect.addEventListener === "function") {
      mythicPathSelect.addEventListener("change", (ev) => {
        const path = String(ev?.target?.value ?? "") || null;
        const tier = path && (this.#state?.mythicTech?.mythicTier ?? 0) < 1 ? 1 : undefined;
        this.dispatchAction({
          type: "mythicConfigure",
          path,
          ...(tier === undefined ? {} : { tier }),
        });
      }, { signal });
    }

    const techDeviceSelect = this.element?.querySelector?.('[data-role="tech-device-select"]');
    if (techDeviceSelect && typeof techDeviceSelect.addEventListener === "function") {
      techDeviceSelect.addEventListener("change", (ev) => {
        const deviceId = String(ev?.target?.value ?? "");
        if (deviceId) {
          this.dispatchAction({ type: "techUseCharge", deviceId, selectOnly: true });
        }
      }, { signal });
    }

    const gatherSelect = this.element?.querySelector?.('[data-role="kineticist-gather-mode"]');
    if (gatherSelect && typeof gatherSelect.addEventListener === "function") {
      gatherSelect.addEventListener("change", (ev) => {
        const gatherMode = String(ev?.target?.value ?? "none");
        this.dispatchAction({ type: "kineticistAcceptBurn", gatherMode, apply: false });
      }, { signal });
    }

    const stareSourceSelect = this.element?.querySelector?.('[data-role="mesmerist-trigger-source"]');
    if (stareSourceSelect && typeof stareSourceSelect.addEventListener === "function") {
      stareSourceSelect.addEventListener("change", (ev) => {
        const val = String(ev?.target?.value ?? "mesmerist");
        const triggerSource = val === "ally" ? "ally" : "mesmerist";
        this.dispatchAction({ type: "mesmeristTriggerStare", triggerSource, apply: false });
      }, { signal });
    }

    const mediumSpiritSelect = this.element?.querySelector?.('[data-role="medium-spirit-select"]');
    if (mediumSpiritSelect && typeof mediumSpiritSelect.addEventListener === "function") {
      mediumSpiritSelect.addEventListener("change", (ev) => {
        const spirit = String(ev?.target?.value ?? "champion");
        this.dispatchAction({ type: "mediumAdjustInfluence", spirit, apply: false });
      }, { signal });
    }

    const psychicAmpSelect = this.element?.querySelector?.('[data-role="psychic-amplification-select"]');
    if (psychicAmpSelect && typeof psychicAmpSelect.addEventListener === "function") {
      psychicAmpSelect.addEventListener("change", (ev) => {
        const amplification = String(ev?.target?.value ?? "focused_force");
        this.dispatchAction({ type: "psychicSpendPhrenic", amplification, points: 0, apply: false });
      }, { signal });
    }

    const phantomFocusSelect = this.element?.querySelector?.('[data-role="phantom-focus-select"]');
    if (phantomFocusSelect && typeof phantomFocusSelect.addEventListener === "function") {
      phantomFocusSelect.addEventListener("change", (ev) => {
        const phantomEmotionalFocus = String(ev?.target?.value ?? "anger");
        this.dispatchAction({ type: "updateCompanionConfig", phantomEmotionalFocus });
      }, { signal });
    }

    const phantomManifestSelect = this.element?.querySelector?.('[data-role="phantom-manifestation-select"]');
    if (phantomManifestSelect && typeof phantomManifestSelect.addEventListener === "function") {
      phantomManifestSelect.addEventListener("change", (ev) => {
        const phantomManifestation = String(ev?.target?.value ?? "ectoplasmic");
        this.dispatchAction({ type: "updateCompanionConfig", phantomManifestation });
      }, { signal });
    }

    if (typeof this.element?.addEventListener === "function") {
      this.element.addEventListener("keydown", (ev) => {
        if (!(ev?.key === "Escape")) {
          return;
        }

        ev.stopPropagation?.();
        this.close?.();
      }, { signal });
    }
  }

  _onClose(options) {
    this.#renderAbortController?.abort();
    this.#renderAbortController = null;
    this.#restoreLootSearchSelection = null;
    const toRestore = this.#previouslyFocusedElement;
    this.#previouslyFocusedElement = null;
    this.#capturedInitialFocus = false;
    if (toRestore && toRestore.isConnected !== false && typeof toRestore.focus === "function") {
      try {
        toRestore.focus();
      }
      catch { /* element may no longer be focusable */ }
    }
    if (this.#actor) storeApp(this.#actor, null);
    this.#onCloseCallback?.(this);
    super._onClose?.(options);
  }

  async _prepareContext() {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      return prepareSubsystemsHubContext(null, this.#state ?? {}, {
        authorized: false,
        viewerIsGm: false,
      });
    }
    if (!this.#state) {
      this.#state = this.#loadInitialState();
    }
    const viewerIsGm = isCurrentUserGm(this.#runtime);
    if (viewerIsGm) {
      await this.#ensureRuleIndexForGm();
    }
    const snapshot = extractSubsystemsHubActorSnapshot(this.#actor, this.#runtime);
    return prepareSubsystemsHubContext(snapshot, this.#state, {
      authorized: true,
      viewerIsGm,
      ueTables: viewerIsGm ? this.#resolveUeTables() : [],
      tableLookup: viewerIsGm ? this.#resolveTableLookup() : undefined,
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  Launcher & Registration                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Opens or focuses the Subsystems Hub window for `actor`.
 * Strictly returns `null` when invoked by a non-owner, non-GM user.
 *
 * @param {object} actor - Target actor document.
 * @param {object} [options] - Window and runtime options.
 * @returns {AltSubsystemsHubAppPF | null} App instance, or `null` if unauthorized.
 */
export function openSubsystemsHub(actor, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isActorOwnerOrGm(actor, runtime)) {
    notifyUnauthorized(runtime, "open the Subsystems Hub");
    return null;
  }

  let app = getExistingApp(actor);
  if (!app || options.freshInstance) {
    app = new AltSubsystemsHubAppPF({
      ...options,
      actor,
      runtime,
    });
    storeApp(actor, app);
  }
  app.render({ force: true });
  return app;
}

/**
 * Attaches a Subsystems Hub header control to Foundry v14 `ApplicationV2` actor sheets.
 *
 * @param {object} sheet - Actor sheet instance.
 * @param {Array<object>} controls - Mutable header controls array.
 * @param {object} [options] - Optional runtime and click handler overrides.
 * @returns {boolean} True if attached or already present.
 */
export function attachSubsystemsHubHeaderControl(sheet, controls, options = {}) {
  if (!sheet || !Array.isArray(controls)) return false;
  if (sheet instanceof AltSubsystemsHubAppPF) return false;
  const doc = sheet.document ?? null;
  if (!doc || doc.documentName !== "Actor") return false;
  const runtime = options.runtime ?? globalThis;
  if (!isActorOwnerOrGm(doc, runtime)) return false;

  const alreadyPresent = controls.some(
    (c) => c?.action === SUBSYSTEMS_HUB_APP_CONFIG.headerControlAction,
  );
  if (alreadyPresent) return true;

  const openFn = options.onOpen ?? (() => openSubsystemsHub(doc, { runtime }));
  controls.push({
    action: SUBSYSTEMS_HUB_APP_CONFIG.headerControlAction,
    icon: SUBSYSTEMS_HUB_APP_CONFIG.headerControlIcon,
    label: SUBSYSTEMS_HUB_APP_CONFIG.headerControlLabel,
    onClick: () => openFn(),
  });
  return true;
}

/**
 * Registers `AltSubsystemsHubAppPF` and `openSubsystemsHub` under
 * `pf1.applications`, attaches header controls and `updateActor` refresh hooks,
 * and returns a clean controller with `teardown()`.
 *
 * @param {object} [runtime] - Runtime container (defaults to `globalThis`).
 * @returns {object} Registration controller with `open`, `close`, `getApp`, and `teardown`.
 */
export function registerSubsystemsHubUI(runtime = globalThis) {
  let tornDown = false;
  const registeredHooks = [];
  const openApps = new Set();

  runtime.pf1 ??= {};
  runtime.pf1.applications ??= {};
  runtime.pf1.applications.actor ??= {};
  runtime.pf1.applications.actor.AltSubsystemsHubAppPF = AltSubsystemsHubAppPF;
  runtime.pf1.applications.openSubsystemsHub = (actor, opts = {}) =>
    openSubsystemsHub(actor, { ...opts, runtime });

  const registerHook = (name, fn) => {
    const hooks = runtime?.Hooks;
    if (typeof hooks?.on !== "function") return;
    const id = hooks.on(name, fn);
    registeredHooks.push({ name, fn, id });
  };

  const detachAllHooks = () => {
    const hooks = runtime?.Hooks;
    if (typeof hooks?.off === "function") {
      for (const entry of registeredHooks) {
        hooks.off(entry.name, entry.id ?? entry.fn);
      }
    }
    registeredHooks.length = 0;
  };

  const open = (actor, options = {}) => {
    if (tornDown) return null;
    const prevOnClose = options.onClose;
    const app = openSubsystemsHub(actor, {
      ...options,
      runtime,
      onClose: (closedApp) => {
        openApps.delete(closedApp);
        prevOnClose?.(closedApp);
      },
    });
    if (app) openApps.add(app);
    return app;
  };

  const close = (actor) => {
    const app = getExistingApp(actor);
    if (!app) return;
    app.close();
    openApps.delete(app);
    storeApp(actor, null);
  };

  const handleHeaderControls = (sheet, controls) => {
    if (tornDown) return false;
    return attachSubsystemsHubHeaderControl(sheet, controls, {
      runtime,
      onOpen: () => open(sheet?.document),
    });
  };

  const onActorChange = (actor) => {
    if (tornDown || !actor || activeMutationActors.has(actor)) return;
    const app = getExistingApp(actor);
    if (app && app.rendered && isActorOwnerOrGm(actor, runtime)) {
      app.render({ force: true });
    }
  };

  const teardown = () => {
    if (tornDown) return;
    tornDown = true;
    detachAllHooks();
    for (const app of Array.from(openApps)) {
      app.close();
      if (app.actor) storeApp(app.actor, null);
    }
    openApps.clear();
  };

  registerHook("getHeaderControlsApplicationV2", handleHeaderControls);
  registerHook("updateActor", onActorChange);

  return {
    get isRegistered() {
      return !tornDown;
    },
    open,
    close,
    getApp: (actor) => getExistingApp(actor),
    handleHeaderControls,
    teardown,
  };
}
