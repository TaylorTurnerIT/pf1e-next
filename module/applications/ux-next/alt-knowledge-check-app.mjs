/**
 * PF1e-Next Live Knowledge Check, Creature Identification & Known Lore Drawer (`ApplicationV2`).
 *
 * Bridges live Foundry VTT v14 actors, tokens, sockets, and blind GM chat messages to:
 * - Pure-TS RAW Knowledge Engine (`module/engine/knowledge-engine.ts`)
 * - Pure-TS UX View Models & Sanitized Known Lore Store (`module/ux-next/apps/knowledge-check.ts`)
 * - Canonical Target Defense Adapter (`module/combat-next/target-defense-adapter.ts`)
 *
 * Zero-Wire GM Privacy invariants:
 * - Player mode NEVER reads target CR, creatureTypes, defenses, or retry records.
 * - Players can pick Auto (RAW creature skill resolved privately by GM) OR any arbitrary
 *   skill/sub-skill on their actor (e.g., `Profession (sailor)`, Unchained `Lore`, `Craft`).
 * - Blind GM rolls enforce `CONST.DICE_ROLL_MODES.BLIND`, `blind: true`, and GM-only `whisper`.
 * - Attempt/retry ledgers stay in GM-only `scope: "client"` `localStorage` (zero WebSocket wire).
 * - Revealed lore saved to the world `knownLore` setting contains ONLY GM-approved facts.
 */

import * as PF1CONST from "../../const.mjs";
import { extractActorDefenses } from "../../combat-next/target-defense-adapter.ts";
import {
  buildMonsterFactCatalog,
  parseKnowledgeSubSkillKey,
  resolveCanonicalCreatureKnowledgeSkill,
  resolveKnowledgeCheck,
  resolvePlayerRequestedFacts,
  sanitizeRevealedFactsForPlayers,
} from "../../engine/knowledge-engine.ts";
import { getActorLockKey, withOrderedLocks } from "../../ux-next/actor-lock.ts";
import {
  KNOWLEDGE_CHECK_APP_CONFIG,
  KNOWLEDGE_CHECK_TEMPLATE,
  KNOWN_LORE_APP_CONFIG,
  KNOWN_LORE_TEMPLATE,
  SKILL_SELECTION_RAW_AUTO,
  buildSanitizedPlayerLoreCard,
  buildTurnStartKnowledgePrompt,
  clearRevealedLoreSpecies,
  createEmptyKnownLoreStore,
  createKnowledgeCheckActionHandlers,
  mergeRevealedLoreEntry,
  normalizeKnownLoreStore,
  prepareGmKnowledgeResultView,
  prepareKnowledgeCheckDialogContext,
  prepareKnownLoreDrawerContext,
  removeRevealedLoreFact,
} from "../../ux-next/apps/knowledge-check.ts";
import { ALT_SHEET_DEFAULT_THEME } from "../actor/alt-helpers.mjs";

const GM_LEDGER_STORAGE_PREFIX = "pf1-next.gmKnowledgeLedger:";
const GM_LEDGER_MAX_ENTRIES = 500;
const KNOWN_LORE_SETTING_KEY = "knownLore";
const KNOWLEDGE_RULES_MODE_SETTING_KEY = "knowledgeRulesMode";

function getKnowledgeRulesMode(runtime = globalThis) {
  try {
    const val = runtime?.game?.settings?.get?.(PF1CONST.SYSTEM_ID, KNOWLEDGE_RULES_MODE_SETTING_KEY);
    return val === "pf2e_progressive" ? "pf2e_progressive" : "paizo_1pp";
  }
  catch {
    return "paizo_1pp";
  }
}

/* -------------------------------------------------------------------------- */
/*  Safe Base Class & Runtime Helpers                                         */
/* -------------------------------------------------------------------------- */

function resolveApplicationBase() {
  const api = globalThis.foundry?.applications?.api;
  if (typeof api?.HandlebarsApplicationMixin === "function" && typeof api?.ApplicationV2 === "function") {
    return api.HandlebarsApplicationMixin(api.ApplicationV2);
  }
  return class FallbackKnowledgeBase {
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

function toFiniteNumber(raw, fallback = 0) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function iterateCollection(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection.values === "function") return Array.from(collection.values());
  if (typeof collection[Symbol.iterator] === "function") return Array.from(collection);
  if (typeof collection === "object") return Object.values(collection);
  return [];
}

function isCurrentUserGm(runtime = globalThis) {
  return runtime?.game?.user?.isGM === true;
}

function getGmWhisperRecipients(runtime = globalThis) {
  const ids = [];
  for (const user of iterateCollection(runtime?.game?.users)) {
    if (user?.isGM === true && user.id) ids.push(String(user.id));
  }
  if (ids.length === 0 && runtime?.game?.user?.isGM === true && runtime.game.user.id) {
    ids.push(String(runtime.game.user.id));
  }
  return ids;
}

function getWorldId(runtime = globalThis) {
  return String(runtime?.game?.world?.id ?? "default-world");
}

function getSocketChannelName(runtime = globalThis) {
  return `system.${runtime?.game?.system?.id ?? PF1CONST.SYSTEM_ID}`;
}

function resolveSpeciesKey(actor) {
  const baseName = String(actor?.prototypeToken?.name ?? actor?.name ?? actor?.id ?? "unknown")
    .trim()
    .toLowerCase()
    .replace(/\s+#?\d+$/, "")
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
  return baseName || String(actor?.id ?? "unknown");
}

/* -------------------------------------------------------------------------- */
/*  GM-Only Client-Scoped Retry Ledger (`window.localStorage`)                */
/* -------------------------------------------------------------------------- */

function readGmAttemptLedger(runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return {};
  const storage = runtime?.window?.localStorage ?? runtime?.localStorage;
  if (!storage || typeof storage.getItem !== "function") return {};
  try {
    const raw = storage.getItem(`${GM_LEDGER_STORAGE_PREFIX}${getWorldId(runtime)}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  }
  catch {
    return {};
  }
}

function writeGmAttemptLedger(ledger, runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return;
  const storage = runtime?.window?.localStorage ?? runtime?.localStorage;
  if (!storage || typeof storage.setItem !== "function") return;
  const entries = Object.entries(ledger);
  const trimmed = entries.length > GM_LEDGER_MAX_ENTRIES
    ? Object.fromEntries(entries.slice(entries.length - GM_LEDGER_MAX_ENTRIES))
    : ledger;
  try {
    storage.setItem(`${GM_LEDGER_STORAGE_PREFIX}${getWorldId(runtime)}`, JSON.stringify(trimmed));
  }
  catch {
    // Ignore quota errors cleanly
  }
}

export function getGmPriorKnowledgeAttempt(actorId, targetKey, runtime = globalThis) {
  if (!isCurrentUserGm(runtime) || !actorId || !targetKey) return null;
  const ledger = readGmAttemptLedger(runtime);
  const entry = ledger[`${actorId}::${targetKey}`];
  if (!entry || typeof entry !== "object") return null;
  return {
    actorId: String(entry.actorId ?? actorId),
    targetKey: String(entry.targetKey ?? targetKey),
    lastModifier: toFiniteNumber(entry.lastModifier, 0),
    passed: Boolean(entry.passed),
    factsUnlocked: Math.max(0, Math.trunc(toFiniteNumber(entry.factsUnlocked, 0))),
    successCount: Math.max(0, Math.trunc(toFiniteNumber(entry.successCount, entry.passed ? 1 : 0))),
    failed: Boolean(entry.failed ?? !entry.passed),
    timestamp: toFiniteNumber(entry.timestamp, 0),
  };
}

export function recordGmKnowledgeAttempt(record, runtime = globalThis) {
  if (!isCurrentUserGm(runtime) || !record?.actorId || !record?.targetKey) return;
  const ledger = readGmAttemptLedger(runtime);
  const key = `${record.actorId}::${record.targetKey}`;
  const prev = ledger[key];
  const nextMod = Math.max(
    toFiniteNumber(prev?.lastModifier, -Infinity),
    toFiniteNumber(record.lastModifier, 0),
  );
  const prevSuccesses = Math.max(0, Math.trunc(toFiniteNumber(prev?.successCount, prev?.passed ? 1 : 0)));
  const didPass = Boolean(record.passed);
  ledger[key] = {
    actorId: String(record.actorId),
    targetKey: String(record.targetKey),
    lastModifier: nextMod,
    passed: didPass || Boolean(prev?.passed),
    factsUnlocked: Math.max(
      Math.trunc(toFiniteNumber(prev?.factsUnlocked, 0)),
      Math.trunc(toFiniteNumber(record.factsUnlocked, 0)),
    ),
    successCount: didPass ? prevSuccesses + 1 : prevSuccesses,
    failed: !didPass,
    timestamp: Date.now(),
  };
  writeGmAttemptLedger(ledger, runtime);
}

/* -------------------------------------------------------------------------- */
/*  Sanitized World Known Lore Store (GM-Write, World-Read)                   */
/* -------------------------------------------------------------------------- */

export function readKnownLoreStore(runtime = globalThis) {
  try {
    const raw = runtime?.game?.settings?.get?.(PF1CONST.SYSTEM_ID, KNOWN_LORE_SETTING_KEY);
    return normalizeKnownLoreStore(raw);
  }
  catch {
    return createEmptyKnownLoreStore();
  }
}

export async function writeKnownLoreStore(nextStore, runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return null;
  const clean = normalizeKnownLoreStore(nextStore);
  if (typeof runtime?.game?.settings?.set === "function") {
    await runtime.game.settings.set(PF1CONST.SYSTEM_ID, KNOWN_LORE_SETTING_KEY, clean);
  }
  return clean;
}

/* -------------------------------------------------------------------------- */
/*  Live Actor Skill, Capability & Target Adapters                            */
/* -------------------------------------------------------------------------- */

function normalizeSkillId(item) {
  const sys = item?.system ?? {};
  if (typeof sys.fullIdentifier === "string" && sys.fullIdentifier.trim()) {
    return sys.fullIdentifier.trim();
  }
  const ident = String(sys.identifier ?? item?.id ?? "").trim();
  const grouping = String(sys.grouping ?? "").trim();
  return grouping ? `${grouping}.${ident}` : ident;
}

/**
 * Extracts EVERY skill and custom sub-skill (Knowledge, Lore, Profession, Craft, etc.)
 * from a live PF1e Foundry Actor so both RAW and arbitrary alternate skills work.
 */
export function extractActorSkillOptions(actor) {
  const out = [];
  const seen = new Set();

  const skillItems = iterateCollection(actor?.itemTypes?.skill);
  for (const item of skillItems) {
    const sys = item?.system ?? {};
    // Skip container parent skills (e.g., bare "knowledge" / "profession" with subskills: true)
    if (sys.subskills === true && !sys.grouping) continue;
    const id = normalizeSkillId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const grouping = sys.grouping ? String(sys.grouping).trim() : null;
    const rawFullName = String(sys.fullName ?? item?.name ?? id).trim();
    const fullName = rawFullName ? `${rawFullName[0].toUpperCase()}${rawFullName.slice(1)}` : id;
    const isKnowledge = grouping === "knowledge" || parseKnowledgeSubSkillKey(id) !== null;
    const isProfession = grouping === "profession" || id.toLowerCase().startsWith("profession.") || id.toLowerCase() === "pro";
    const isLore = grouping === "lore" || id.toLowerCase().startsWith("lore.");
    const rank = Math.max(0, Math.trunc(toFiniteNumber(sys.rank, 0)));
    const ident = String(sys.identifier ?? "").trim();
    const derivedSubMod = grouping && ident
      ? actor?.system?.skills?.[grouping]?.subSkills?.[ident]?.mod
      : actor?.system?.skills?.[ident]?.mod;
    const rawMod = derivedSubMod ?? sys.mod ?? sys.total;
    const abilityKey = sys.ability ? String(sys.ability).toLowerCase() : null;
    let mod = Math.trunc(toFiniteNumber(rawMod, 0));
    if (mod === 0 && (rank > 0 || abilityKey) && derivedSubMod === undefined) {
      const abilMod = abilityKey ? Math.trunc(toFiniteNumber(actor?.system?.abilities?.[abilityKey]?.mod, 0)) : 0;
      const csBonus = sys.cs && rank > 0 ? 3 : 0;
      mod = rank + abilMod + csBonus;
    }
    const requiresTraining = Boolean(sys.rt ?? (isKnowledge || isProfession || isLore));

    const appliedSourceTags = [];
    if (typeof actor?.getSourceDetails === "function" && sys.path) {
      const details = actor.getSourceDetails(`system.skills.${sys.path}.mod`) ?? [];
      for (const d of details) {
        if (d?.name) appliedSourceTags.push(String(d.name));
      }
    }

    out.push({
      id,
      label: fullName,
      fullName,
      grouping,
      rank,
      mod,
      ability: sys.ability ? String(sys.ability).toLowerCase() : null,
      requiresTraining,
      isKnowledge,
      isProfession,
      isLore,
      appliedSourceTags,
    });
  }

  // Fallback for actors exposing legacy `system.skills` map without Skill items (e.g., synthetic tests)
  const legacySkills = actor?.system?.skills;
  if (out.length === 0 && legacySkills && typeof legacySkills === "object") {
    const pushLegacy = (id, obj, grouping = null) => {
      if (!id || seen.has(id) || !obj || typeof obj !== "object") return;
      if (obj.subSkills && typeof obj.subSkills === "object") {
        for (const [subKey, subObj] of Object.entries(obj.subSkills)) {
          pushLegacy(`${id}.${subKey}`, subObj, id);
        }
        return;
      }
      seen.add(id);
      const parsedKnowledge = parseKnowledgeSubSkillKey(id);
      const canonId = parsedKnowledge ? `knowledge.${parsedKnowledge}` : id;
      if (canonId !== id && seen.has(canonId)) return;
      seen.add(canonId);
      const isKnowledge = grouping === "knowledge" || parsedKnowledge !== null;
      const isProfession = grouping === "profession" || canonId.startsWith("profession.") || canonId === "pro";
      const isLore = grouping === "lore" || canonId.startsWith("lore.");
      const label = String(obj.name ?? obj.fullName ?? canonId);
      out.push({
        id: canonId,
        label,
        fullName: label,
        grouping,
        rank: Math.max(0, Math.trunc(toFiniteNumber(obj.rank, 0))),
        mod: Math.trunc(toFiniteNumber(obj.mod ?? obj.total, 0)),
        ability: obj.ability ? String(obj.ability).toLowerCase() : null,
        requiresTraining: Boolean(obj.rt ?? (isKnowledge || isProfession || isLore)),
        isKnowledge,
        isProfession,
        isLore,
        appliedSourceTags: [],
      });
    };
    for (const [k, v] of Object.entries(legacySkills)) {
      pushLegacy(k, v, null);
    }
  }

  return out;
}

/**
 * Extracts RAW Knowledge capabilities (Bardic Knowledge, Lore Master, Monster Lore,
 * Breadth of Experience, Dilettante, Inspiration, Eidetic Recollection, Kirin Style,
 * Favored Enemy, Studied Target) from a live PF1e Actor.
 */
export function extractActorKnowledgeCapabilities(actor) {
  const sys = actor?.system ?? {};
  const items = iterateCollection(actor?.items);

  const findItem = (pattern) => items.find((i) => pattern.test(String(i?.name ?? "")));
  const hasItem = (pattern) => Boolean(findItem(pattern));

  const classes = iterateCollection(actor?.itemTypes?.class);
  const classLevel = (pattern) => {
    let total = 0;
    for (const cls of classes) {
      if (pattern.test(String(cls?.name ?? "")) || pattern.test(String(cls?.system?.tag ?? ""))) {
        total += Math.max(0, Math.trunc(toFiniteNumber(cls?.system?.level, 0)));
      }
    }
    return total;
  };

  const bardLvl = classLevel(/\b(bard|skald)\b/i);
  const inqLvl = classLevel(/\binquisitor\b/i);
  const invLvl = classLevel(/\binvestigator\b/i);

  const loreMasterItem = findItem(/\blore\s*master\b/i);
  const inspirationItem = findItem(/\binspiration\b/i);
  const studiedTargetItem = findItem(/\bstudied\s*target\b/i);

  const favoredEnemies = [];
  for (const item of items) {
    const name = String(item?.name ?? "");
    const feMatch = name.match(/favored\s+enemy\s*\(([^)]+)\)/i);
    if (feMatch) {
      const bonus = Math.max(2, Math.trunc(toFiniteNumber(item?.system?.uses?.value ?? item?.system?.level, 2)));
      const parts = feMatch[1].split(/[:,-]/).map((s) => s.trim()).filter(Boolean);
      if (parts[0]) {
        favoredEnemies.push({
          creatureType: parts[0],
          subtype: parts[1] ?? null,
          bonus,
        });
      }
    }
  }

  const hasBardicKnowledge = hasItem(/\bbardic\s*knowledge\b/i) || bardLvl >= 1;
  const hasLoreMaster = Boolean(loreMasterItem) || bardLvl >= 5;
  let fallbackLoreMasterUses = 0;
  if (bardLvl >= 17) fallbackLoreMasterUses = 3;
  else if (bardLvl >= 11) fallbackLoreMasterUses = 2;
  else if (bardLvl >= 5) fallbackLoreMasterUses = 1;
  const loreMasterUsesRemaining = loreMasterItem
    ? Math.max(0, Math.trunc(toFiniteNumber(loreMasterItem.system?.uses?.value, 1)))
    : fallbackLoreMasterUses;

  const hasInspiration = Boolean(inspirationItem) || invLvl >= 1 || hasItem(/\bamateur\s*investigator\b/i);
  const inspirationUsesRemaining = inspirationItem
    ? Math.max(0, Math.trunc(toFiniteNumber(inspirationItem.system?.uses?.value, 1)))
    : (invLvl >= 1 ? Math.max(1, Math.floor(invLvl / 2) + Math.trunc(toFiniteNumber(sys.abilities?.int?.mod, 0))) : 0);

  const intRaw = sys.abilities?.int?.total ?? sys.abilities?.int?.value;
  const isMindless = intRaw === null || hasItem(/\bmindless\b/i);

  return {
    intMod: Math.trunc(toFiniteNumber(sys.abilities?.int?.mod, 0)),
    wisMod: Math.trunc(toFiniteNumber(sys.abilities?.wis?.mod, 0)),
    chaMod: Math.trunc(toFiniteNumber(sys.abilities?.cha?.mod, 0)),
    isMindless,
    hasBardicKnowledge,
    bardicKnowledgeLevel: Math.max(1, bardLvl || Math.trunc(toFiniteNumber(sys.details?.level?.value, 1))),
    hasLoreMaster,
    loreMasterUsesRemaining,
    hasMonsterLore: hasItem(/\bmonster\s*lore\b/i) || inqLvl >= 1,
    hasImprovedMonsterLore: hasItem(/\bimproved\s*monster\s*lore\b/i),
    inquisitorLevel: inqLvl,
    hasBreadthOfExperience: hasItem(/\bbreadth\s*of\s*experience\b/i),
    hasDilettante: hasItem(/\bdilettante\b/i),
    hasInspiration,
    inspirationDieSides: hasItem(/\bamazing\s*inspiration\b/i) ? 8 : 6,
    inspirationUsesRemaining,
    inspirationFreeOnKnowledge: invLvl >= 1 || hasItem(/\binspiration\b/i),
    hasEideticRecollection: hasItem(/\beidetic\s*recollection\b/i),
    hasKirinStyle: hasItem(/\bkirin\s*style\b/i),
    hasKnowWeakness: hasItem(/\bknow\s*weakness\b/i),
    favoredEnemies,
    studiedTargetBonus: studiedTargetItem
      ? Math.max(1, Math.trunc(toFiniteNumber(studiedTargetItem.system?.level ?? 1, 1)))
      : 0,
  };
}

/**
 * Extracts GM-only target profile & fact snapshot from a Foundry Actor or Token.
 * Strictly returns `null` when caller is not a GM.
 */
export function extractGmTargetSnapshot(actorOrToken, runtime = globalThis) {
  if (!isCurrentUserGm(runtime) || !actorOrToken) return null;
  const actor = actorOrToken.actor ?? actorOrToken;
  if (!actor) return null;

  const sys = actor.system ?? {};
  const defenses = extractActorDefenses(actor);
  const isCharacter = actor.type === "character";
  let cr;
  if (isCharacter) {
    let classLvlSum = 0;
    for (const cls of iterateCollection(actor.itemTypes?.class)) {
      classLvlSum += Math.max(0, Math.trunc(toFiniteNumber(cls?.system?.level, 0)));
    }
    cr = Math.max(1, classLvlSum || Math.trunc(toFiniteNumber(sys.details?.level?.value, 1)));
  }
  else {
    cr = toFiniteNumber(sys.details?.cr?.total ?? sys.details?.cr?.base, 1);
  }
  const creatureTypes = defenses.creatureTypes.length > 0
    ? defenses.creatureTypes
    : (isCharacter ? ["humanoid"] : []);
  const speciesKey = resolveSpeciesKey(actor);
  const name = String(actorOrToken?.name ?? actor.name ?? "Unknown Creature");

  const speeds = {
    land: toFiniteNumber(sys.attributes?.speed?.land?.total, 0) || undefined,
    fly: toFiniteNumber(sys.attributes?.speed?.fly?.total, 0) || undefined,
    swim: toFiniteNumber(sys.attributes?.speed?.swim?.total, 0) || undefined,
    climb: toFiniteNumber(sys.attributes?.speed?.climb?.total, 0) || undefined,
    burrow: toFiniteNumber(sys.attributes?.speed?.burrow?.total, 0) || undefined,
  };

  const specialAbilities = [];
  for (const item of iterateCollection(actor.items)) {
    const subType = String(item?.system?.subType ?? "").toLowerCase();
    const isSpecial
      = item?.type === "feat"
        && (subType === "misc" || subType === "racial" || subType === "classFeat")
        && String(item?.system?.abilityType ?? "").toLowerCase() !== "na";
    if (!isSpecial) continue;
    specialAbilities.push({
      name: String(item.name ?? ""),
      summary: String(item.system?.abilityType ?? "").toUpperCase() || undefined,
    });
    if (specialAbilities.length >= 8) break;
  }

  const profile = {
    targetId: String(actor.id ?? actor.uuid ?? speciesKey),
    speciesKey,
    name,
    cr,
    creatureTypes,
    creatureSubtypes: defenses.creatureSubtypes,
    rarity: "standard",
  };

  const factSnapshot = {
    speciesKey,
    name,
    creatureTypes,
    creatureSubtypes: defenses.creatureSubtypes,
    ac: toFiniteNumber(sys.attributes?.ac?.normal?.total, null),
    touchAc: toFiniteNumber(sys.attributes?.ac?.touch?.total, null),
    flatFootedAc: toFiniteNumber(sys.attributes?.ac?.flatFooted?.total, null),
    saves: {
      fort: Math.trunc(toFiniteNumber(sys.attributes?.savingThrows?.fort?.total, defenses.saves.fort)),
      ref: Math.trunc(toFiniteNumber(sys.attributes?.savingThrows?.ref?.total, defenses.saves.ref)),
      will: Math.trunc(toFiniteNumber(sys.attributes?.savingThrows?.will?.total, defenses.saves.will)),
    },
    sr: defenses.sr,
    dr: defenses.dr.map((d) => ({
      amount: d.amount,
      bypassTypes: d.bypassTypes,
      bypassLogic: d.bypassLogic,
    })),
    energyResistance: defenses.energyResistance.map((r) => ({
      energyType: r.energyType,
      amount: r.amount,
    })),
    energyImmunity: defenses.energyImmunity,
    energyVulnerability: defenses.energyVulnerability,
    conditionImmunity: defenses.conditionImmunity,
    regeneration: defenses.regeneration
      ? { amount: defenses.regeneration.amount, suppressedBy: defenses.regeneration.suppressedBy }
      : null,
    fastHealing: toFiniteNumber(sys.traits?.fastHealing, 0),
    incorporeal: defenses.incorporeal,
    swarmSize: defenses.swarmSize ?? null,
    fortificationPercent: defenses.fortificationPercent,
    hardness: defenses.hardness,
    reachFt: toFiniteNumber(sys.traits?.reach?.total, 5),
    speeds,
    specialAbilities,
  };

  return {
    actor,
    profile,
    factCatalog: buildMonsterFactCatalog(factSnapshot),
  };
}

/* -------------------------------------------------------------------------- */
/*  Blind GM Chat & Sanitized Player Disclosure Payloads                      */
/* -------------------------------------------------------------------------- */

function formatBlindGmKnowledgeHtml(resultView) {
  const title = resultView.targetName
    ? `Identify ${escapeHtml(resultView.targetName)}`
    : "Knowledge Check";
  const rowsHtml = resultView.rollers
    .map((r) => {
      const altBadge = r.isAlternateSkill
        ? ' <span class="pf1-kc-badge pf1-kc-badge--alt">Alternate Skill</span>'
        : "";
      const detail = r.eligible
        ? `<strong>${escapeHtml(r.total)}</strong> (d20 ${escapeHtml(r.d20)} ${escapeHtml(r.modifierFormatted)}${r.inspirationText ? ` ${escapeHtml(r.inspirationText)}` : ""}) — ${escapeHtml(r.outcomeLabel)}`
        : `<span class="pf1-kc-blocked">${escapeHtml(r.blockSummary ?? "Ineligible")}</span>`;
      return `<li><strong>${escapeHtml(r.actorName)}</strong> [${escapeHtml(r.selectedSkillLabel)}]${altBadge}: ${detail}</li>`;
    })
    .join("");

  const reqHtml = resultView.hasRequestedTopics || resultView.hasCustomQuestion
    ? `<p class="pf1-kc-chat-requested"><strong>Requested:</strong> ${escapeHtml([
      ...resultView.requestedTopicLabels,
      ...(resultView.customQuestion ? [`"${resultView.customQuestion}"`] : []),
    ].join(", "))}</p>`
    : "";

  return [
    `<section class="pf1-kc-chat-gm" data-gm-only="true" data-blind="true">`,
    `<header><strong>${title}</strong> &middot; ${escapeHtml(resultView.dcFormulaLabel)} <span class="pf1-kc-badge">GM Blind</span></header>`,
    reqHtml,
    `<ul>${rowsHtml}</ul>`,
    "</section>",
  ].join("");
}

/**
 * Builds the strict blind GM-only `ChatMessage.create` payload for a Knowledge check.
 * Returns `null` if no GM recipient ID exists so a public chat message is never leaked.
 */
export function buildBlindKnowledgeGmChatPayload(resultView, runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return null;
  const whisper = getGmWhisperRecipients(runtime);
  if (whisper.length === 0) return null;
  const blindMode = runtime?.CONST?.DICE_ROLL_MODES?.BLIND ?? "blindroll";
  return {
    content: formatBlindGmKnowledgeHtml(resultView),
    blind: true,
    rollMode: blindMode,
    whisper,
    flags: {
      "pf1-next": {
        isKnowledgeCheckGm: true,
        gmOnly: true,
        blind: true,
        visibleToPlayers: false,
        targetSpeciesKey: resultView.targetSpeciesKey,
        maxFactsUnlocked: resultView.maxFactsUnlocked,
      },
    },
  };
}

function formatPlayerRevealHtml(cardView) {
  const byText = cardView.rollerName
    ? `<span class="pf1-kc-reveal-roller">Recalled by ${escapeHtml(cardView.rollerName)}</span>`
    : "";
  const items = cardView.facts
    .map((f) => `<li><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.text)}</li>`)
    .join("");
  return [
    `<section class="pf1-kc-chat-reveal" data-species-key="${escapeHtml(cardView.speciesKey)}">`,
    `<header><strong>Known Lore: ${escapeHtml(cardView.creatureLabel)}</strong> ${byText}</header>`,
    `<ul>${items}</ul>`,
    "</section>",
  ].join("");
}

/**
 * Builds a strictly sanitized player-facing reveal chat payload containing ONLY
 * GM-approved facts (zero CR, zero DC, zero unapproved stats).
 */
export function buildSanitizedPlayerRevealChatPayload(cardView, options = {}) {
  const whisper = Array.isArray(options.whisperUserIds) && options.whisperUserIds.length > 0
    ? options.whisperUserIds
    : undefined;
  return {
    content: formatPlayerRevealHtml(cardView),
    ...(whisper ? { whisper } : {}),
    flags: {
      "pf1-next": {
        isKnowledgeLoreReveal: true,
        visibleToPlayers: true,
        speciesKey: cardView.speciesKey,
        revealedFactIds: cardView.facts.map((f) => f.id),
      },
    },
  };
}

/**
 * Builds a compact whispered start-of-turn chat card offering 1-click Knowledge
 * identification for unattempted visible hostile creatures (strict PF1e RAW:
 * no action, once per species, no retries, Zero-Wire private).
 */
export function buildTurnStartKnowledgeChatPayload(promptView, recipientUserIds, runtime = globalThis) {
  if (!promptView?.shouldPost || !Array.isArray(recipientUserIds) || recipientUserIds.length === 0) {
    return null;
  }
  const targetButtons = promptView.targets
    .map(
      (t) =>
        `<button type="button" class="pf1-kc-chat-btn" data-pf1-kc-action="open-turn-identify" data-actor-id="${escapeHtml(promptView.activeActorId)}" data-token-id="${escapeHtml(t.tokenId)}">${escapeHtml(t.buttonLabel || `Identify ${t.displayName}`)}</button>`,
    )
    .join("");
  const loreBtn = !promptView.gmOnlyPrompt && promptView.hasKnownLore
    ? `<button type="button" class="pf1-kc-chat-btn pf1-kc-chat-btn--ghost" data-pf1-kc-action="open-known-lore">Known Lore</button>`
    : "";
  const titleSuffix = promptView.gmOnlyPrompt
    ? "Monster Recall Knowledge (GM Only)"
    : "Recall Knowledge";

  const content = [
    `<section class="pf1-kc-chat-turn-prompt" data-knowledge-turn-prompt="true" data-actor-id="${escapeHtml(promptView.activeActorId)}"${promptView.gmOnlyPrompt ? ' data-gm-only="true"' : ""}>`,
    `<header class="pf1-kc-chat-turn-head"><strong>${escapeHtml(promptView.activeActorName)} &middot; ${titleSuffix}</strong><span class="pf1-kc-chat-turn-rule">${escapeHtml(promptView.rawRuleNote)}</span></header>`,
    `<div class="pf1-kc-chat-turn-actions">${targetButtons}${loreBtn}</div>`,
    "</section>",
  ].join("");

  const blindMode = runtime?.CONST?.DICE_ROLL_MODES?.BLIND ?? "blindroll";
  return {
    content,
    whisper: recipientUserIds,
    ...(promptView.gmOnlyPrompt ? { blind: true, rollMode: blindMode } : {}),
    flags: {
      "pf1-next": {
        isKnowledgeTurnPrompt: true,
        gmOnly: Boolean(promptView.gmOnlyPrompt),
        actorId: promptView.activeActorId,
        targetTokenIds: promptView.targets.map((t) => t.tokenId),
      },
    },
  };
}

function isPrimaryActiveGm(runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return false;
  const activeGm = runtime?.game?.users?.activeGM;
  if (activeGm) return activeGm.id === runtime?.game?.user?.id;
  return true;
}

function getTurnPromptRecipients(actor, runtime = globalThis) {
  const ids = new Set(getGmWhisperRecipients(runtime));
  const ownerLevel = runtime?.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  for (const user of iterateCollection(runtime?.game?.users)) {
    if (!user?.id) continue;
    if (user.isGM || actor?.testUserPermission?.(user, ownerLevel)) {
      ids.add(String(user.id));
    }
  }
  return Array.from(ids);
}

const promptedTurnsByRuntime = new WeakMap();

/**
 * Evaluates and posts a whispered start-of-turn Knowledge check prompt when a
 * conscious PC's combat turn begins and unattempted visible hostile creatures exist.
 */
export async function handleCombatTurnKnowledgePrompt(combat, changed = {}, runtime = globalThis) {
  if (!isPrimaryActiveGm(runtime)) return null;
  if (!combat?.started) return null;
  if (!("turn" in changed) && !("round" in changed)) return null;

  const combatant = combat.combatant;
  const activeActor = combatant?.actor;
  if (!activeActor || (activeActor.type !== "character" && activeActor.type !== "npc")) return null;
  const isPcTurn = activeActor.type === "character";
  const isNpcTurn = activeActor.type === "npc";

  const turnKey = `${combat.id ?? "c"}:${combat.round ?? 0}:${combat.turn ?? 0}:${activeActor.id ?? ""}`;
  let prompted = promptedTurnsByRuntime.get(runtime);
  if (!prompted) {
    prompted = new Set();
    promptedTurnsByRuntime.set(runtime, prompted);
  }
  if (prompted.has(turnKey)) return null;

  const hpVal = toFiniteNumber(activeActor.system?.attributes?.hp?.value, 1);
  const statuses = activeActor.statuses;
  const hasStatus = (s) => Boolean(statuses && (typeof statuses.has === "function" ? statuses.has(s) : Array.from(statuses).includes(s)));
  const isConscious = hpVal >= 0 && !hasStatus("dead") && !hasStatus("unconscious") && !hasStatus("dying");

  const actorSkills = extractActorSkillOptions(activeActor);
  const actorCaps = extractActorKnowledgeCapabilities(activeActor);
  // Keep NPC turn prompts zero-spam: only prompt GM for intelligent NPCs with trained Knowledge/Lore skills
  if (isNpcTurn) {
    const hasTrainedKnowledge = actorSkills.some((s) => (s.isKnowledge || s.isLore) && s.rank >= 1);
    if (actorCaps.isMindless || (!hasTrainedKnowledge && !actorCaps.hasBardicKnowledge)) {
      return null;
    }
  }

  const actorMaxSkillMod = actorSkills.reduce((m, sk) => Math.max(m, sk.mod), -Infinity);
  const consolidated = Boolean(runtime?.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "skills")?.consolidated);
  const rulesMode = getKnowledgeRulesMode(runtime);

  const secretDisposition = runtime?.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;
  const hostileDisposition = runtime?.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;
  const friendlyDisposition = runtime?.CONST?.TOKEN_DISPOSITIONS?.FRIENDLY ?? 1;

  const candidates = [];
  for (const other of iterateCollection(combat.combatants)) {
    if (!other || other.id === combatant.id) continue;
    const otherActor = other.actor;
    if (!otherActor) continue;
    const tokenDoc = other.token;
    const disp = toFiniteNumber(tokenDoc?.disposition, 0);
    const isSecret = disp === secretDisposition;
    const isOpposing = isPcTurn
      ? disp === hostileDisposition
      : (disp === friendlyDisposition || otherActor.type === "character");
    const isHidden = Boolean(other.hidden || tokenDoc?.hidden);
    const isDefeated = Boolean(other.isDefeated || other.defeated);
    const speciesKey = resolveSpeciesKey(otherActor);

    // Check attempt ledger:
    // - Paizo 1PP RAW: locked after any attempt unless modifier increased.
    // - PF2e Progressive (Homebrew): keep offering while previous attempt succeeded; lock on failure.
    let alreadyAttempted = false;
    let attemptNumber = 1;
    const prior = getGmPriorKnowledgeAttempt(String(activeActor.id), speciesKey, runtime);
    if (prior) {
      const targetDef = extractActorDefenses(otherActor);
      const targetTypes = targetDef.creatureTypes.length > 0
        ? targetDef.creatureTypes
        : (otherActor.type === "character" ? ["humanoid"] : []);
      const routing = resolveCanonicalCreatureKnowledgeSkill(targetTypes, { consolidated });
      const matchingSkill = actorSkills.find(
        (s) => s.id === routing.effectiveSkillId || parseKnowledgeSubSkillKey(s.id) === routing.subSkillKey,
      );
      const currentMod = matchingSkill ? matchingSkill.mod : actorMaxSkillMod;
      if (rulesMode === "pf2e_progressive" && !prior.failed && prior.passed) {
        alreadyAttempted = false;
        attemptNumber = Math.max(1, prior.successCount ?? 1) + 1;
      }
      else {
        alreadyAttempted = currentMod <= prior.lastModifier;
      }
    }

    candidates.push({
      tokenId: String(tokenDoc?.id ?? other.tokenId ?? ""),
      speciesKey,
      displayName: String(tokenDoc?.name ?? other.name ?? otherActor.name ?? "Unknown Creature"),
      isHostile: isOpposing,
      isHidden,
      isSecret,
      isDefeated,
      alreadyAttempted,
      attemptNumber,
    });
  }

  const loreStore = readKnownLoreStore(runtime);
  const promptView = buildTurnStartKnowledgePrompt({
    rulesMode,
    activeActorId: String(activeActor.id),
    activeActorName: String(activeActor.name ?? "Character"),
    isPc: isPcTurn,
    isNpcRoller: isNpcTurn,
    isConscious,
    candidates,
    hasKnownLore: isPcTurn && Object.keys(loreStore.entries).length > 0,
  });

  if (!promptView.shouldPost) return promptView;
  prompted.add(turnKey);

  const recipients = isNpcTurn
    ? getGmWhisperRecipients(runtime)
    : getTurnPromptRecipients(activeActor, runtime);
  const payload = buildTurnStartKnowledgeChatPayload(promptView, recipients, runtime);
  if (payload && typeof runtime?.ChatMessage?.create === "function") {
    await runtime.ChatMessage.create(payload);
  }
  return promptView;
}

/* -------------------------------------------------------------------------- */
/*  Resource Debit & Execution Engine                                         */
/* -------------------------------------------------------------------------- */

async function applyResourceDebitIfNeeded(actor, debit) {
  if (!actor || !debit || debit.amount <= 0) return true;
  const items = iterateCollection(actor.items);
  const pattern = debit.resource === "lore_master" ? /\blore\s*master\b/i : /\binspiration\b/i;
  const poolItem = items.find((i) => pattern.test(String(i?.name ?? "")));
  if (!poolItem || typeof poolItem.update !== "function") return true;

  return await withOrderedLocks({ actorKeys: [getActorLockKey(actor)] }, async () => {
    const liveItem = actor.items?.get?.(poolItem.id) ?? poolItem;
    const current = Math.trunc(toFiniteNumber(liveItem?.system?.uses?.value, 0));
    if (current < debit.amount) return false;
    await liveItem.update({ "system.uses.value": current - debit.amount });
    return true;
  });
}

function resolveSelectedSkillForActor(actorSkills, selectedSkillId, targetProfile, consolidated) {
  if (selectedSkillId && selectedSkillId !== SKILL_SELECTION_RAW_AUTO) {
    const exact = actorSkills.find((s) => s.id === selectedSkillId);
    if (exact) return exact;
    const subKey = parseKnowledgeSubSkillKey(selectedSkillId);
    if (subKey) {
      const bySub = actorSkills.find((s) => parseKnowledgeSubSkillKey(s.id) === subKey);
      if (bySub) return bySub;
    }
  }
  if (targetProfile) {
    const routing = resolveCanonicalCreatureKnowledgeSkill(targetProfile.creatureTypes, { consolidated });
    const canon = actorSkills.find(
      (s) => s.id === routing.effectiveSkillId || parseKnowledgeSubSkillKey(s.id) === routing.subSkillKey,
    );
    if (canon) return canon;
    return {
      id: routing.effectiveSkillId,
      label: routing.label,
      fullName: routing.label,
      grouping: consolidated ? null : "knowledge",
      rank: 0,
      mod: 0,
      ability: "int",
      requiresTraining: true,
      isKnowledge: !consolidated,
      isProfession: false,
      isLore: false,
      appliedSourceTags: [],
    };
  }
  return actorSkills[0] ?? {
    id: "knowledge.arcana",
    label: "Knowledge (arcana)",
    fullName: "Knowledge (arcana)",
    grouping: "knowledge",
    rank: 0,
    mod: 0,
    ability: "int",
    requiresTraining: true,
    isKnowledge: true,
    isProfession: false,
    isLore: false,
    appliedSourceTags: [],
  };
}

/**
 * Executes a GM-authoritative blind Knowledge check for one or more actors,
 * debits Lore Master / Inspiration uses if required, records retry state in
 * GM-only storage, and posts the blind GM chat card.
 */
export async function executeGmKnowledgeCheck(params, runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return null;

  const actors = iterateCollection(params.actors).filter(Boolean);
  if (actors.length === 0) return null;

  const consolidated = Boolean(runtime?.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "skills")?.consolidated);
  const rulesMode = params.rulesMode ?? getKnowledgeRulesMode(runtime);
  const requestedTopicIds = Array.isArray(params.requestedTopicIds) ? params.requestedTopicIds : [];
  const customQuestion = typeof params.customQuestion === "string" ? params.customQuestion.trim() : "";
  const targetBundle = params.target ? extractGmTargetSnapshot(params.target, runtime) : null;
  const mode = params.mode ?? (targetBundle ? "identify-creature" : "general-question");
  const targetProfile = targetBundle?.profile ?? null;
  const speciesKey = targetProfile?.speciesKey ?? null;

  const results = [];
  for (const actor of actors) {
    const skills = extractActorSkillOptions(actor);
    const caps = extractActorKnowledgeCapabilities(actor);
    const selectedSkill = resolveSelectedSkillForActor(
      skills,
      params.selectedSkillId ?? SKILL_SELECTION_RAW_AUTO,
      targetProfile,
      consolidated,
    );
    const priorAttempt = speciesKey
      ? getGmPriorKnowledgeAttempt(String(actor.id ?? actor.uuid), speciesKey, runtime)
      : null;

    const result = resolveKnowledgeCheck({
      mode,
      rulesMode,
      actorId: String(actor.id ?? actor.uuid ?? actor.name),
      actorName: String(actor.name ?? "Unnamed"),
      selectedSkill,
      capabilities: caps,
      target: targetProfile,
      manualDc: params.manualDc ?? null,
      rarity: params.rarity ?? "standard",
      gmDcModifier: params.gmDcModifier ?? 0,
      consolidatedSkills: consolidated,
      takeMode: params.takeMode ?? "roll",
      inCombat: params.inCombat ?? Boolean(runtime?.game?.combat?.started),
      useLibrary: Boolean(params.useLibrary),
      libraryBonus: params.libraryBonus ?? 0,
      useInspiration: Boolean(params.useInspiration),
      useKirinStyle: Boolean(params.useKirinStyle),
      applyPartialRelatednessPenalty: Boolean(params.applyPartialRelatednessPenalty),
      situationalModifier: params.situationalModifier ?? 0,
      priorAttempt,
      gmOverrides: {
        allowUntrained: Boolean(params.gmAllowUntrained),
        allowRetry: Boolean(params.gmAllowRetry),
        allowTake10: Boolean(params.gmAllowTake10),
        allowTake20: Boolean(params.gmAllowTake20),
      },
      rng: params.rng,
    });

    if (result.eligibility.eligible && result.resourceDebit) {
      await applyResourceDebitIfNeeded(actor, result.resourceDebit);
    }
    if (result.eligibility.eligible && speciesKey) {
      recordGmKnowledgeAttempt(
        {
          actorId: result.actorId,
          targetKey: speciesKey,
          lastModifier: result.effectiveModifier,
          passed: result.passed,
          factsUnlocked: result.factsUnlocked,
        },
        runtime,
      );
    }
    results.push(result);
  }

  const loreStore = readKnownLoreStore(runtime);
  const alreadyRevealedIds = speciesKey
    ? (loreStore.entries[speciesKey]?.revealedFacts ?? []).map((f) => f.id)
    : [];

  const { augmentedCatalog } = resolvePlayerRequestedFacts({
    catalog: targetBundle?.factCatalog ?? [],
    requestedTopicIds,
  });

  const isNpcRoller = actors.every((a) => a?.type === "npc");
  const resultView = prepareGmKnowledgeResultView({
    results,
    factCatalog: targetBundle?.factCatalog ?? [],
    alreadyRevealedIds,
    requestedTopicIds,
    customQuestion,
    isNpcRoller,
  });

  if (params.postToChat !== false && typeof runtime?.ChatMessage?.create === "function") {
    const payload = buildBlindKnowledgeGmChatPayload(resultView, runtime);
    if (payload) {
      await runtime.ChatMessage.create(payload);
    }
  }

  return {
    results,
    resultView,
    factCatalog: augmentedCatalog,
    requestedTopicIds,
    customQuestion,
    targetProfile,
  };
}

/**
 * Handles an authenticated player socket request (`knowledgeIdentifyRequest`) on the
 * active primary GM client. Executes the check blindly using RAW routing OR the player's
 * arbitrarily chosen skill (assuming GM approval per table contract) and opens/updates
 * the GM Knowledge Check workbench for one-click fact disclosure.
 */
export async function handlePlayerKnowledgeSocketRequest(msg, sender, runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return false;
  if (!msg || typeof msg !== "object") return false;

  const sourceActor = typeof runtime?.fromUuid === "function" && typeof msg.actorUuid === "string"
    ? await runtime.fromUuid(msg.actorUuid)
    : runtime?.game?.actors?.get?.(msg.actorId);
  if (!sourceActor) return false;

  // Verify sender owns the rolling actor (defense-in-depth alongside socket.mjs check)
  if (sender && !sender.isGM && typeof sourceActor.testUserPermission === "function") {
    const ownerLevel = runtime?.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
    if (!sourceActor.testUserPermission(sender, ownerLevel)) return false;
  }

  let targetActorOrToken = null;
  if (typeof msg.targetTokenId === "string" && msg.targetTokenId) {
    targetActorOrToken = runtime?.canvas?.tokens?.get?.(msg.targetTokenId) ?? null;
  }
  if (!targetActorOrToken && typeof msg.targetActorUuid === "string" && typeof runtime?.fromUuid === "function") {
    targetActorOrToken = await runtime.fromUuid(msg.targetActorUuid);
  }

  const exec = await executeGmKnowledgeCheck(
    {
      actors: [sourceActor],
      target: targetActorOrToken,
      mode: msg.mode === "general-question" ? "general-question" : (targetActorOrToken ? "identify-creature" : "general-question"),
      selectedSkillId: typeof msg.selectedSkillId === "string" ? msg.selectedSkillId : SKILL_SELECTION_RAW_AUTO,
      takeMode: msg.takeMode === "take10" || msg.takeMode === "take20" ? msg.takeMode : "roll",
      useLibrary: Boolean(msg.useLibrary),
      useInspiration: Boolean(msg.useInspiration),
      useKirinStyle: Boolean(msg.useKirinStyle),
      applyPartialRelatednessPenalty: Boolean(msg.applyPartialRelatednessPenalty),
      requestedTopicIds: Array.isArray(msg.requestedTopicIds) ? msg.requestedTopicIds.map(String) : [],
      customQuestion: typeof msg.customQuestion === "string" ? msg.customQuestion.slice(0, 300) : "",
      postToChat: true,
    },
    runtime,
  );

  if (exec && runtime?.pf1?.applications?.knowledgeCheckUI?.showGmResult) {
    await runtime.pf1.applications.knowledgeCheckUI.showGmResult(exec, targetActorOrToken);
  }
  return Boolean(exec);
}

/* -------------------------------------------------------------------------- */
/*  Live ApplicationV2: Knowledge Check & GM Fact Disclosure Workbench        */
/* -------------------------------------------------------------------------- */

const BaseApplication = resolveApplicationBase();

export class AltKnowledgeCheckAppPF extends BaseApplication {
  #runtime;
  #mode;
  #target;
  #selectedActorIds;
  #rollAllParty;
  #rollAllNpcs;
  #selectedSkillId;
  #requestedTopicIds;
  #customQuestion;
  #rarity;
  #manualDc;
  #gmDcModifier;
  #takeMode;
  #useLibrary;
  #libraryBonus;
  #useInspiration;
  #useKirinStyle;
  #applyPartialRelatednessPenalty;
  #situationalModifier;
  #gmAllowUntrained;
  #gmAllowRetry;
  #gmAllowTake10;
  #gmAllowTake20;
  #lastExec = null;
  #actionHandlers;

  constructor(options = {}) {
    super({
      id: options.id ?? KNOWLEDGE_CHECK_APP_CONFIG.id,
      ...options,
    });
    this.#runtime = options.runtime ?? globalThis;
    this.#target = options.target ?? null;
    this.#mode = options.mode ?? (this.#target ? "identify-creature" : "general-question");
    this.#selectedActorIds = Array.isArray(options.selectedActorIds) ? [...options.selectedActorIds] : [];
    this.#rollAllParty = Boolean(options.rollAllParty);
    this.#rollAllNpcs = Boolean(options.rollAllNpcs);
    this.#selectedSkillId = options.selectedSkillId ?? SKILL_SELECTION_RAW_AUTO;
    this.#requestedTopicIds = Array.isArray(options.requestedTopicIds) ? [...options.requestedTopicIds] : [];
    this.#customQuestion = String(options.customQuestion ?? "");
    this.#rarity = options.rarity ?? "standard";
    this.#manualDc = options.manualDc ?? null;
    this.#gmDcModifier = toFiniteNumber(options.gmDcModifier, 0);
    this.#takeMode = options.takeMode ?? "roll";
    this.#useLibrary = Boolean(options.useLibrary);
    this.#libraryBonus = toFiniteNumber(options.libraryBonus, 0);
    this.#useInspiration = Boolean(options.useInspiration);
    this.#useKirinStyle = Boolean(options.useKirinStyle);
    this.#applyPartialRelatednessPenalty = Boolean(options.applyPartialRelatednessPenalty);
    this.#situationalModifier = toFiniteNumber(options.situationalModifier, 0);
    this.#gmAllowUntrained = Boolean(options.gmAllowUntrained);
    this.#gmAllowRetry = Boolean(options.gmAllowRetry);
    this.#gmAllowTake10 = Boolean(options.gmAllowTake10);
    this.#gmAllowTake20 = Boolean(options.gmAllowTake20);

    this.#actionHandlers = createKnowledgeCheckActionHandlers({
      onSwitchMode: async (mode) => {
        this.#mode = mode;
        await this.render({ force: true });
      },
      onApplyDcPreset: async (dc) => {
        this.#manualDc = dc;
        await this.render({ force: true });
      },
      onSelectQuickSkill: async (skillId) => {
        this.#selectedSkillId = skillId;
        await this.render({ force: true });
      },
      onRunKnowledgeCheck: () => this.submitCheck(),
      onRevealToParty: () => this.revealSelectedFacts({ whisperToRollerOnly: false }),
      onWhisperToRoller: () => this.revealSelectedFacts({ whisperToRollerOnly: true }),
      onOpenKnownLore: () => openKnownLoreDrawer({ runtime: this.#runtime }),
      onClearResult: async () => {
        this.#lastExec = null;
        await this.render({ force: true });
      },
    });
  }

  static DEFAULT_OPTIONS = {
    id: KNOWLEDGE_CHECK_APP_CONFIG.id,
    classes: [
      "pf1n-app",
      "is-shell-managed",
      "pf1-next-knowledge-check-window",
      ALT_SHEET_DEFAULT_THEME,
    ],
    window: {
      title: "Knowledge Check",
      resizable: true,
    },
    position: {
      width: 660,
      height: "auto",
    },
    actions: {
      "switch-knowledge-mode": AltKnowledgeCheckAppPF.#onAction,
      "apply-dc-preset": AltKnowledgeCheckAppPF.#onAction,
      "select-quick-skill": AltKnowledgeCheckAppPF.#onAction,
      "run-knowledge-check": AltKnowledgeCheckAppPF.#onAction,
      "reveal-to-party": AltKnowledgeCheckAppPF.#onAction,
      "whisper-to-roller": AltKnowledgeCheckAppPF.#onAction,
      "open-known-lore": AltKnowledgeCheckAppPF.#onAction,
      "clear-knowledge-result": AltKnowledgeCheckAppPF.#onAction,
    },
  };

  static PARTS = {
    body: {
      template: KNOWLEDGE_CHECK_TEMPLATE,
    },
  };

  _onRender(context, options) {
    super._onRender?.(context, options);
    const details = this.element?.querySelector?.("details.pf1-kc-options-drawer");
    if (details && !details.dataset.pf1KcToggleBound) {
      details.dataset.pf1KcToggleBound = "true";
      details.addEventListener("toggle", () => {
        this.setPosition?.({ height: "auto" });
      });
    }
    const actorSelect = this.element?.querySelector?.("select[name='actorId']");
    if (actorSelect && !actorSelect.dataset.pf1KcChangeBound) {
      actorSelect.dataset.pf1KcChangeBound = "true";
      actorSelect.addEventListener("change", () => {
        this.#syncFormStateFromDom();
        void this.render({ force: true });
      });
    }
    const targetSelect = this.element?.querySelector?.("select[name='targetActorId']");
    if (targetSelect && !targetSelect.dataset.pf1KcChangeBound) {
      targetSelect.dataset.pf1KcChangeBound = "true";
      targetSelect.addEventListener("change", () => {
        this.#syncFormStateFromDom();
        void this.render({ force: true });
      });
    }
  }

  static async #onAction(event, target) {
    this.#syncFormStateFromDom();
    const actionName = target?.dataset?.action;
    const handler = this.#actionHandlers[actionName];
    if (typeof handler === "function") {
      await handler(event, target);
    }
  }

  #getAvailableActors() {
    const isGm = isCurrentUserGm(this.#runtime);
    const allActors = iterateCollection(this.#runtime?.game?.actors);
    if (isGm) {
      const seen = new Set();
      const out = [];
      const pushActor = (a) => {
        if (!a || (a.type !== "character" && a.type !== "npc")) return;
        const id = String(a.id ?? "");
        if (!id || seen.has(id)) return;
        seen.add(id);
        out.push(a);
      };
      for (const a of allActors) {
        if (a?.type === "character") pushActor(a);
      }
      for (const c of iterateCollection(this.#runtime?.game?.combat?.combatants)) {
        if (c?.actor?.type === "npc") pushActor(c.actor);
      }
      for (const tok of iterateCollection(this.#runtime?.canvas?.tokens?.placeables)) {
        if (tok?.actor?.type === "npc") pushActor(tok.actor);
      }
      for (const a of allActors) {
        if (a?.type === "npc") pushActor(a);
      }
      return out;
    }
    const user = this.#runtime?.game?.user;
    const owned = allActors.filter((a) => a?.type === "character" && (a.isOwner || a === user?.character));
    return owned.length > 0 ? owned : (user?.character ? [user.character] : []);
  }

  #getAvailableTargets() {
    if (!isCurrentUserGm(this.#runtime)) return [];
    const seen = new Set();
    const out = [];
    const pushTarget = (actorOrToken) => {
      const actor = actorOrToken?.actor ?? actorOrToken;
      if (!actor || (actor.type !== "character" && actor.type !== "npc")) return;
      const id = String(actor.id ?? "");
      if (!id || seen.has(id)) return;
      seen.add(id);
      out.push({
        id,
        name: String(actorOrToken?.name ?? actor.name ?? "Unknown"),
        actorType: actor.type,
        ref: actorOrToken,
      });
    };
    if (this.#target) pushTarget(this.#target);
    for (const c of iterateCollection(this.#runtime?.game?.combat?.combatants)) {
      if (c?.actor) pushTarget(c.token ?? c.actor);
    }
    for (const tok of iterateCollection(this.#runtime?.canvas?.tokens?.placeables)) {
      if (tok?.actor) pushTarget(tok);
    }
    for (const a of iterateCollection(this.#runtime?.game?.actors)) {
      pushTarget(a);
    }
    return out;
  }

  #syncFormStateFromDom() {
    const root = this.element;
    if (!root || typeof root.querySelector !== "function") return;

    const actorSelect = root.querySelector("[name='actorId']");
    if (actorSelect?.value) {
      if (actorSelect.value === "__all_party__") {
        this.#rollAllParty = true;
        this.#rollAllNpcs = false;
      }
      else if (actorSelect.value === "__all_npcs__") {
        this.#rollAllParty = false;
        this.#rollAllNpcs = true;
      }
      else {
        this.#rollAllParty = false;
        this.#rollAllNpcs = false;
        this.#selectedActorIds = [actorSelect.value];
      }
    }
    const targetSelect = root.querySelector("[name='targetActorId']");
    if (targetSelect?.value && isCurrentUserGm(this.#runtime)) {
      const match = this.#getAvailableTargets().find((t) => t.id === targetSelect.value);
      if (match) this.#target = match.ref;
    }
    const skillSelect = root.querySelector("[name='selectedSkillId']");
    if (skillSelect?.value) this.#selectedSkillId = skillSelect.value;

    const topicBoxes = root.querySelectorAll?.("input[name='requestedTopicId']");
    if (topicBoxes && topicBoxes.length > 0) {
      this.#requestedTopicIds = Array.from(topicBoxes)
        .filter((el) => el.checked)
        .map((el) => el.value);
    }
    const customQuestionEl = root.querySelector("[name='customQuestion']");
    if (customQuestionEl) {
      this.#customQuestion = String(customQuestionEl.value ?? "");
    }

    const raritySelect = root.querySelector("[name='rarity']");
    if (raritySelect?.value) this.#rarity = raritySelect.value;

    const manualDcEl = root.querySelector("[name='manualDc']");
    if (manualDcEl) {
      const raw = String(manualDcEl.value ?? "").trim();
      this.#manualDc = raw === "" ? null : toFiniteNumber(raw, null);
    }
    const gmModEl = root.querySelector("[name='gmDcModifier']");
    if (gmModEl) this.#gmDcModifier = toFiniteNumber(gmModEl.value, 0);

    const takeChecked = root.querySelector("[name='takeMode']:checked");
    if (takeChecked?.value) this.#takeMode = takeChecked.value;

    const readCheck = (name, fallback) => {
      const el = root.querySelector(`[name='${name}']`);
      return el ? Boolean(el.checked) : fallback;
    };
    this.#useLibrary = readCheck("useLibrary", this.#useLibrary);
    this.#useInspiration = readCheck("useInspiration", this.#useInspiration);
    this.#useKirinStyle = readCheck("useKirinStyle", this.#useKirinStyle);
    this.#applyPartialRelatednessPenalty = readCheck(
      "applyPartialRelatednessPenalty",
      this.#applyPartialRelatednessPenalty,
    );
    this.#gmAllowUntrained = readCheck("gmAllowUntrained", this.#gmAllowUntrained);
    this.#gmAllowRetry = readCheck("gmAllowRetry", this.#gmAllowRetry);
    this.#gmAllowTake10 = readCheck("gmAllowTake10", this.#gmAllowTake10);
    this.#gmAllowTake20 = readCheck("gmAllowTake20", this.#gmAllowTake20);

    const libBonusEl = root.querySelector("[name='libraryBonus']");
    if (libBonusEl) this.#libraryBonus = toFiniteNumber(libBonusEl.value, 0);
    const sitModEl = root.querySelector("[name='situationalModifier']");
    if (sitModEl) this.#situationalModifier = toFiniteNumber(sitModEl.value, 0);
  }

  async setGmResult(exec, target = null) {
    if (!isCurrentUserGm(this.#runtime)) return;
    if (target) this.#target = target;
    this.#lastExec = exec;
    await this.render({ force: true });
  }

  async _prepareContext() {
    const isGm = isCurrentUserGm(this.#runtime);
    const actors = this.#getAvailableActors();
    if (this.#selectedActorIds.length === 0 && actors.length > 0) {
      this.#selectedActorIds = [String(actors[0].id)];
    }

    const pickerEntries = actors.map((a) => ({
      id: String(a.id),
      name: String(a.name ?? "Unnamed"),
      actorType: a.type === "npc" ? "npc" : "character",
      skills: extractActorSkillOptions(a),
      capabilities: extractActorKnowledgeCapabilities(a),
    }));

    const availableTargets = isGm ? this.#getAvailableTargets() : [];
    const targetActorRef = this.#target?.actor ?? this.#target;
    const selectedTargetId = targetActorRef?.id ? String(targetActorRef.id) : null;
    const targetBundle = isGm && this.#target ? extractGmTargetSnapshot(this.#target, this.#runtime) : null;
    const safeDisplayName = this.#target
      ? String(this.#target?.name ?? this.#target?.actor?.name ?? "Unknown Creature")
      : null;

    const loreStore = readKnownLoreStore(this.#runtime);
    const consolidated = Boolean(this.#runtime?.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "skills")?.consolidated);
    const rulesMode = getKnowledgeRulesMode(this.#runtime);

    return prepareKnowledgeCheckDialogContext({
      viewerIsGm: isGm,
      mode: this.#mode,
      rulesMode,
      actors: pickerEntries,
      selectedActorIds: this.#selectedActorIds,
      rollAllParty: this.#rollAllParty,
      rollAllNpcs: this.#rollAllNpcs,
      availableTargets: availableTargets.map((t) => ({ id: t.id, name: t.name, actorType: t.actorType })),
      selectedTargetId,
      target: targetBundle?.profile ?? null,
      targetDisplayName: safeDisplayName,
      selectedSkillId: this.#selectedSkillId,
      requestedTopicIds: this.#requestedTopicIds,
      customQuestion: this.#customQuestion,
      rarity: this.#rarity,
      manualDc: this.#manualDc,
      gmDcModifier: this.#gmDcModifier,
      consolidatedSkills: consolidated,
      takeMode: this.#takeMode,
      inCombat: Boolean(this.#runtime?.game?.combat?.started),
      useLibrary: this.#useLibrary,
      libraryBonus: this.#libraryBonus,
      useInspiration: this.#useInspiration,
      useKirinStyle: this.#useKirinStyle,
      applyPartialRelatednessPenalty: this.#applyPartialRelatednessPenalty,
      situationalModifier: this.#situationalModifier,
      gmAllowUntrained: this.#gmAllowUntrained,
      gmAllowRetry: this.#gmAllowRetry,
      gmAllowTake10: this.#gmAllowTake10,
      gmAllowTake20: this.#gmAllowTake20,
      lastResultView: this.#lastExec?.resultView ?? null,
      knownLoreCount: Object.keys(loreStore.entries).length,
    });
  }

  async submitCheck() {
    this.#syncFormStateFromDom();
    const isGm = isCurrentUserGm(this.#runtime);
    const available = this.#getAvailableActors();
    let selectedActors;
    if (this.#rollAllParty && isGm) {
      selectedActors = available.filter((a) => a?.type === "character");
    }
    else if (this.#rollAllNpcs && isGm) {
      selectedActors = available.filter((a) => a?.type === "npc");
    }
    else {
      selectedActors = available.filter((a) => this.#selectedActorIds.includes(String(a.id)));
    }
    if (selectedActors.length === 0) return null;

    if (!isGm) {
      // Zero-Wire Player path: send authenticated blind request to primary GM via socket
      const actor = selectedActors[0];
      const payload = {
        action: "knowledgeIdentifyRequest",
        actorId: String(actor.id),
        actorUuid: actor.uuid ?? null,
        targetTokenId: this.#target?.id ?? null,
        targetActorUuid: this.#target?.actor?.uuid ?? this.#target?.uuid ?? null,
        mode: this.#mode,
        selectedSkillId: this.#selectedSkillId,
        takeMode: this.#takeMode,
        useLibrary: this.#useLibrary,
        useInspiration: this.#useInspiration,
        useKirinStyle: this.#useKirinStyle,
        applyPartialRelatednessPenalty: this.#applyPartialRelatednessPenalty,
        requestedTopicIds: this.#requestedTopicIds,
        customQuestion: this.#customQuestion,
      };
      this.#runtime?.game?.socket?.emit?.(getSocketChannelName(this.#runtime), payload);
      this.#runtime?.ui?.notifications?.info?.("Blind Knowledge check sent to the GM.");
      await this.close();
      return payload;
    }

    const exec = await executeGmKnowledgeCheck(
      {
        actors: selectedActors,
        target: this.#target,
        mode: this.#mode,
        selectedSkillId: this.#selectedSkillId,
        rarity: this.#rarity,
        manualDc: this.#manualDc,
        gmDcModifier: this.#gmDcModifier,
        takeMode: this.#takeMode,
        useLibrary: this.#useLibrary,
        libraryBonus: this.#libraryBonus,
        useInspiration: this.#useInspiration,
        useKirinStyle: this.#useKirinStyle,
        applyPartialRelatednessPenalty: this.#applyPartialRelatednessPenalty,
        situationalModifier: this.#situationalModifier,
        requestedTopicIds: this.#requestedTopicIds,
        customQuestion: this.#customQuestion,
        gmAllowUntrained: this.#gmAllowUntrained,
        gmAllowRetry: this.#gmAllowRetry,
        gmAllowTake10: this.#gmAllowTake10,
        gmAllowTake20: this.#gmAllowTake20,
      },
      this.#runtime,
    );
    this.#lastExec = exec;
    await this.render({ force: true });
    return exec;
  }

  async revealSelectedFacts(options = {}) {
    if (!isCurrentUserGm(this.#runtime) || !this.#lastExec) return null;
    const root = this.element;
    const selectedIds = options.factIds
      ?? (root && typeof root.querySelectorAll === "function"
        ? Array.from(root.querySelectorAll("input[name='revealFactId']:checked"), (el) => el.value)
        : []);
    const customNote = options.customNote
      ?? (root && typeof root.querySelector === "function"
        ? String(root.querySelector("[name='customRevealNote']")?.value ?? "")
        : "");

    const facts = sanitizeRevealedFactsForPlayers({
      catalog: this.#lastExec.factCatalog ?? [],
      selectedFactIds: selectedIds,
      customNote,
    });
    if (facts.length === 0) return null;

    const speciesKey = this.#lastExec.resultView.targetSpeciesKey ?? "custom_lore";
    const creatureLabel = this.#lastExec.resultView.targetName ?? "Lore";
    const rollerName = this.#lastExec.resultView.primaryRollerName;

    const cardView = buildSanitizedPlayerLoreCard({
      speciesKey,
      creatureLabel,
      rollerName,
      facts,
    });

    // Persist sanitized facts into world Known Lore store (when not whisper-only)
    if (!options.whisperToRollerOnly) {
      const currentStore = readKnownLoreStore(this.#runtime);
      const nextStore = mergeRevealedLoreEntry(currentStore, {
        speciesKey,
        displayName: creatureLabel,
        newFacts: facts,
      });
      await writeKnownLoreStore(nextStore, this.#runtime);
    }

    let whisperUserIds;
    if (options.whisperToRollerOnly) {
      const rollerId = this.#lastExec.results.find((r) => r.passed)?.actorId;
      const rollerActor = rollerId ? this.#runtime?.game?.actors?.get?.(rollerId) : null;
      const owners = iterateCollection(this.#runtime?.game?.users)
        .filter((u) => u?.isGM || (rollerActor && rollerActor.testUserPermission?.(u, 3)))
        .map((u) => String(u.id));
      whisperUserIds = owners.length > 0 ? owners : undefined;
    }

    if (typeof this.#runtime?.ChatMessage?.create === "function") {
      const payload = buildSanitizedPlayerRevealChatPayload(cardView, { whisperUserIds });
      await this.#runtime.ChatMessage.create(payload);
    }

    // Refresh workbench so alreadyRevealed pills update cleanly
    const updatedStore = readKnownLoreStore(this.#runtime);
    const alreadyRevealedIds = (updatedStore.entries[speciesKey]?.revealedFacts ?? []).map((f) => f.id);
    this.#lastExec = {
      ...this.#lastExec,
      resultView: prepareGmKnowledgeResultView({
        results: this.#lastExec.results,
        factCatalog: this.#lastExec.factCatalog,
        alreadyRevealedIds,
        requestedTopicIds: this.#lastExec.requestedTopicIds ?? [],
        customQuestion: this.#lastExec.customQuestion ?? "",
      }),
    };
    await this.render({ force: true });
    return cardView;
  }
}

/* -------------------------------------------------------------------------- */
/*  Live ApplicationV2: Shared Player & GM Known Lore Drawer                  */
/* -------------------------------------------------------------------------- */

export class AltKnownLoreAppPF extends BaseApplication {
  #runtime;
  #searchQuery = "";

  constructor(options = {}) {
    super({
      id: options.id ?? KNOWN_LORE_APP_CONFIG.id,
      ...options,
    });
    this.#runtime = options.runtime ?? globalThis;
  }

  static DEFAULT_OPTIONS = {
    id: KNOWN_LORE_APP_CONFIG.id,
    classes: [
      "pf1n-app",
      "is-shell-managed",
      "pf1-next-known-lore-window",
      ALT_SHEET_DEFAULT_THEME,
    ],
    window: {
      title: "Known Lore",
      resizable: true,
    },
    position: {
      width: 520,
      height: "auto",
    },
    actions: {
      "filter-known-lore": AltKnownLoreAppPF.#onAction,
      "remove-lore-fact": AltKnownLoreAppPF.#onAction,
      "clear-lore-species": AltKnownLoreAppPF.#onAction,
    },
  };

  static PARTS = {
    body: {
      template: KNOWN_LORE_TEMPLATE,
    },
  };

  static async #onAction(_event, target) {
    const action = target?.dataset?.action;
    if (action === "filter-known-lore") {
      const input = this.element?.querySelector?.("[name='loreSearch']");
      this.#searchQuery = String(input?.value ?? "");
      await this.render({ force: true });
      return;
    }
    if (!isCurrentUserGm(this.#runtime)) return;
    if (action === "remove-lore-fact") {
      const speciesKey = target?.dataset?.speciesKey;
      const factId = target?.dataset?.factId;
      if (!speciesKey || !factId) return;
      const next = removeRevealedLoreFact(readKnownLoreStore(this.#runtime), speciesKey, factId);
      await writeKnownLoreStore(next, this.#runtime);
      await this.render({ force: true });
    }
    else if (action === "clear-lore-species") {
      const speciesKey = target?.dataset?.speciesKey;
      if (!speciesKey) return;
      const next = clearRevealedLoreSpecies(readKnownLoreStore(this.#runtime), speciesKey);
      await writeKnownLoreStore(next, this.#runtime);
      await this.render({ force: true });
    }
  }

  async _prepareContext() {
    return prepareKnownLoreDrawerContext({
      store: readKnownLoreStore(this.#runtime),
      viewerIsGm: isCurrentUserGm(this.#runtime),
      searchQuery: this.#searchQuery,
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  Singleton Helpers & Registration                                          */
/* -------------------------------------------------------------------------- */

const checkApps = new WeakMap();
const loreApps = new WeakMap();

export async function openKnowledgeCheck(options = {}) {
  const runtime = options.runtime ?? globalThis;
  const app = new AltKnowledgeCheckAppPF({ ...options, runtime });
  checkApps.set(runtime, app);
  await app.render({ force: true });
  return app;
}

export async function openKnownLoreDrawer(options = {}) {
  const runtime = options.runtime ?? globalThis;
  let app = loreApps.get(runtime);
  if (!app) {
    app = new AltKnownLoreAppPF({ ...options, runtime });
    loreApps.set(runtime, app);
  }
  await app.render({ force: true });
  return app;
}

export function registerKnowledgeCheckUI(runtime = globalThis) {
  const onUpdateCombat = (combat, changed) => {
    void handleCombatTurnKnowledgePrompt(combat, changed, runtime);
  };
  const onChatClick = (event) => {
    const btn = event?.target?.closest?.("[data-pf1-kc-action]");
    if (!btn) return;
    const action = btn.dataset?.pf1KcAction;
    if (action === "open-known-lore") {
      event.preventDefault?.();
      void openKnownLoreDrawer({ runtime });
      return;
    }
    if (action === "open-turn-identify") {
      event.preventDefault?.();
      const actorId = btn.dataset?.actorId;
      const tokenId = btn.dataset?.tokenId;
      const token = tokenId ? runtime?.canvas?.tokens?.get?.(tokenId) ?? null : null;
      const fallbackActor = !token && tokenId
        ? iterateCollection(runtime?.game?.combat?.combatants).find((c) => String(c?.tokenId ?? c?.token?.id ?? "") === tokenId)?.actor ?? null
        : null;
      void openKnowledgeCheck({
        runtime,
        target: token ?? fallbackActor,
        mode: "identify-creature",
        selectedActorIds: actorId ? [actorId] : [],
      });
    }
  };

  let hookId = null;
  if (typeof runtime?.Hooks?.on === "function") {
    hookId = runtime.Hooks.on("updateCombat", onUpdateCombat);
  }
  const doc = runtime?.document;
  if (typeof doc?.addEventListener === "function") {
    doc.addEventListener("click", onChatClick);
  }

  return Object.freeze({
    open: (options = {}) => openKnowledgeCheck({ ...options, runtime }),
    openKnownLore: (options = {}) => openKnownLoreDrawer({ ...options, runtime }),
    handleSocketRequest: (msg, sender) => handlePlayerKnowledgeSocketRequest(msg, sender, runtime),
    handleCombatTurnPrompt: (combat, changed) => handleCombatTurnKnowledgePrompt(combat, changed, runtime),
    showGmResult: async (exec, target = null) => {
      if (!isCurrentUserGm(runtime)) return null;
      let app = checkApps.get(runtime);
      if (!app) {
        app = new AltKnowledgeCheckAppPF({ target, runtime });
        checkApps.set(runtime, app);
      }
      await app.setGmResult(exec, target);
      return app;
    },
    teardown: () => {
      if (hookId !== null && typeof runtime?.Hooks?.off === "function") {
        runtime.Hooks.off("updateCombat", hookId);
      }
      if (typeof doc?.removeEventListener === "function") {
        doc.removeEventListener("click", onChatClick);
      }
      checkApps.delete(runtime);
      loreApps.delete(runtime);
    },
  });
}
