/**
 * PF1e-Next Live GM-Only Party Monitor & Encounter Balance Tuner (`ApplicationV2`).
 *
 * Bridges real Foundry VTT v14 `game.actors` and `canvas.scene.tokens` to the pure
 * TypeScript Party Monitor view model (`module/ux-next/apps/party-monitor.ts`) and
 * Encounter Balance Tuner (`module/combat-next/encounter-tuner.ts`).
 *
 * Security & Anti-Clutter Contracts:
 * - Strictly GM-only (`game.user?.isGM === true`) across `render()`, `_prepareContext()`,
 *   every action handler, snapshot adapter, secret roll, scene control button, and edge tab.
 * - Secret/blind group rolls enforce `CONST.DICE_ROLL_MODES.BLIND`, `blind: true`, and a
 *   non-empty GM-only `whisper` array — never leaking totals to player clients.
 * - Collapsed bottom-left launcher button next to `#players` / FPS counter by default for GM;
 *   completely absent for players. Click expands, `Esc` collapses, and `teardown()` cleans up
 *   all hooks and DOM nodes.
 */

import {
  applyEncounterTweak,
  evaluateEncounterBalance,
} from "../../combat-next/encounter-tuner.ts";
import { extractActorDefenses } from "../../combat-next/target-defense-adapter.ts";
import {
  d20HitProbEnemy,
  getEmpiricalCRBenchmark,
} from "../../engine/benchpressing-advisor.ts";
import {
  PARTY_MONITOR_APP_CONFIG,
  PARTY_MONITOR_TEMPLATE,
  createPartyMonitorActionHandlers,
  preparePartyMonitorContext,
  runSecretGroupRoll,
  toEncounterPartyProfiles,
} from "../../ux-next/apps/party-monitor.ts";
import { adviseLiveEncounterStrategy } from "../../ux-next/apps/gm-tactical-advisor.ts";
import { ALT_SHEET_DEFAULT_THEME } from "../actor/alt-helpers.mjs";
import { openKnowledgeCheck } from "./alt-knowledge-check-app.mjs";

const EDGE_TAB_ID = "pf1-pm-edge-tab";
const ANCHOR_GAP_PX = 8;
const FALLBACK_ANCHOR_OFFSET_PX = 16;
const FALLBACK_TAB_WIDTH_PX = 80;
const FALLBACK_TAB_HEIGHT_PX = 32;
const SCENE_TOOL_NAME = "partyMonitor";
const REFRESH_HOOKS = Object.freeze([
  "updateActor",
  "createToken",
  "deleteToken",
  "updateToken",
  "canvasReady",
  "updateCombat",
  "deleteCombat",
]);

const singletonApps = new WeakMap();
const appVisibilityListeners = new WeakMap();

function getSingletonApp(runtime) {
  return runtime && typeof runtime === "object" ? (singletonApps.get(runtime) ?? null) : null;
}

function setSingletonApp(runtime, app) {
  if (!runtime || typeof runtime !== "object") return;
  if (app) singletonApps.set(runtime, app);
  else singletonApps.delete(runtime);
}

/* -------------------------------------------------------------------------- */
/*  Safe Base Class & Runtime Helpers                                         */
/* -------------------------------------------------------------------------- */

function resolveApplicationBase() {
  const api = globalThis.foundry?.applications?.api;
  if (typeof api?.HandlebarsApplicationMixin === "function" && typeof api?.ApplicationV2 === "function") {
    return api.HandlebarsApplicationMixin(api.ApplicationV2);
  }
  return class FallbackPartyMonitorBase {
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

function parseOptionalFiniteNumber(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function iterateCollection(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection.values === "function") return Array.from(collection.values());
  if (typeof collection[Symbol.iterator] === "function") return Array.from(collection);
  if (typeof collection === "object") return Object.values(collection);
  return [];
}

function getActorItemsByType(actor, type) {
  const typed = actor?.itemTypes?.[type];
  if (typed) return iterateCollection(typed);
  return iterateCollection(actor?.items).filter((item) => item?.type === type);
}

/**
 * Strictly checks whether the active user in `runtime` is a GM.
 */
export function isCurrentUserGm(runtime = globalThis) {
  return runtime?.game?.user?.isGM === true;
}

function getGmWhisperRecipients(runtime = globalThis) {
  const chatMessageClass = runtime?.ChatMessage;
  let recipients = [];
  if (typeof chatMessageClass?.getWhisperRecipients === "function") {
    recipients = chatMessageClass
      .getWhisperRecipients("GM")
      .map((u) => (typeof u === "string" ? u : u?.id))
      .filter((id) => typeof id === "string" && id.length > 0);
  }
  if (recipients.length === 0) {
    const users = iterateCollection(runtime?.game?.users);
    recipients = users
      .filter((u) => u?.isGM === true && typeof u?.id === "string" && u.id.length > 0)
      .map((u) => u.id);
  }
  if (recipients.length === 0) {
    const currentId = runtime?.game?.user?.id;
    if (isCurrentUserGm(runtime) && typeof currentId === "string" && currentId.length > 0) {
      recipients = [currentId];
    }
  }
  return Array.from(new Set(recipients));
}

function getActorLevel(actor) {
  const direct = Number(actor?.system?.details?.level?.value);
  if (Number.isFinite(direct) && direct >= 1) return Math.trunc(direct);
  const classItems = getActorItemsByType(actor, "class");
  const summed = classItems.reduce((sum, item) => sum + Math.max(0, toFiniteNumber(item?.system?.level, 0)), 0);
  return Math.max(1, Math.trunc(summed || 1));
}

function getActorConditions(actor) {
  const seen = new Set();
  const out = [];
  const pushCondition = (id, label) => {
    const cleanId = String(id ?? "").trim().toLowerCase();
    if (!cleanId || seen.has(cleanId)) return;
    seen.add(cleanId);
    out.push(label ? { id: cleanId, label: String(label).trim() } : cleanId);
  };

  const statuses = actor?.statuses;
  if (statuses && typeof statuses[Symbol.iterator] === "function") {
    for (const statusId of statuses) pushCondition(statusId);
  }

  const condFlags = actor?.system?.attributes?.conditions;
  if (condFlags && typeof condFlags === "object") {
    for (const [key, active] of Object.entries(condFlags)) {
      if (active === true) pushCondition(key);
    }
  }

  for (const effect of iterateCollection(actor?.effects)) {
    if (effect?.disabled) continue;
    const statusIds = effect?.statuses;
    if (statusIds && typeof statusIds[Symbol.iterator] === "function") {
      for (const s of statusIds) pushCondition(s, effect?.name ?? effect?.label);
    }
    else if (effect?.name || effect?.label) {
      pushCondition(effect.name ?? effect.label, effect.name ?? effect.label);
    }
  }

  return out;
}

function hasNamedFeature(actor, pattern) {
  return iterateCollection(actor?.items).some((item) => pattern.test(String(item?.name ?? "")));
}

function estimateFormulaAverage(rawFormula, actor) {
  if (typeof rawFormula === "number" && Number.isFinite(rawFormula)) return rawFormula;
  const text = String(rawFormula ?? "").trim();
  if (!text) return null;

  const sys = actor?.system ?? {};
  const resolved = text
    .replaceAll(/@abilities\.([a-z]{3})\.mod/gi, (_m, k) => String(toFiniteNumber(sys.abilities?.[k.toLowerCase()]?.mod, 0)))
    .replaceAll(/@attributes\.bab\.total/gi, String(toFiniteNumber(sys.attributes?.bab?.total, 0)))
    .replaceAll(/@details\.level\.value/gi, String(getActorLevel(actor)))
    .replaceAll(/\s+/g, "");

  let total = 0;
  let matchedAny = false;
  const termRegex = /([+-]?)(?:(\d*)d(\d+)|(\d+(?:\.\d+)?))/gi;
  let match;
  while ((match = termRegex.exec(resolved)) !== null) {
    if (!match[0]) break;
    matchedAny = true;
    const sign = match[1] === "-" ? -1 : 1;
    if (match[3]) {
      const count = match[2] ? Number(match[2]) : 1;
      const sides = Number(match[3]);
      if (Number.isFinite(count) && Number.isFinite(sides) && sides > 0) {
        total += sign * count * ((sides + 1) / 2);
      }
    }
    else if (match[4]) {
      const flat = Number(match[4]);
      if (Number.isFinite(flat)) total += sign * flat;
    }
  }
  return matchedAny ? total : null;
}

function estimateItemAverageDamage(item, actor) {
  const explicitAvg = parseOptionalFiniteNumber(item?.system?.avgDamage)
    ?? parseOptionalFiniteNumber(item?.system?.damage?.avg);
  if (explicitAvg !== null && explicitAvg > 0) return explicitAvg;

  const sys = actor?.system ?? {};
  const strMod = toFiniteNumber(sys.abilities?.str?.mod, 0);
  const parts = item?.system?.actions?.[0]?.damage?.parts
    ?? item?.system?.damage?.parts
    ?? [];

  let sum = 0;
  let hasParts = false;
  for (const part of iterateCollection(parts)) {
    const formula = Array.isArray(part) ? part[0] : (part?.formula ?? part);
    const avg = estimateFormulaAverage(formula, actor);
    if (avg !== null) {
      sum += avg;
      hasParts = true;
    }
  }

  const enh = toFiniteNumber(item?.system?.enh ?? item?.system?.actions?.[0]?.enh?.value, 0);
  const actionAbility = item?.system?.actions?.[0]?.ability?.damage;
  const abilityMult = toFiniteNumber(item?.system?.actions?.[0]?.ability?.damageMult, 1);
  if (hasParts) {
    const hasStrRef = iterateCollection(parts).some((p) => {
      const f = Array.isArray(p) ? String(p[0] ?? "") : String(p?.formula ?? p ?? "");
      return /@abilities\./i.test(f);
    });
    const abilityMod = actionAbility
      ? toFiniteNumber(sys.abilities?.[String(actionAbility).toLowerCase()]?.mod, 0)
      : (item?.system?.weaponSubtype === "ranged" ? 0 : strMod);
    const addMod = hasStrRef ? 0 : Math.floor(abilityMod * abilityMult);
    return Math.max(1, sum + addMod + enh);
  }

  // Fallback for minimalist weapon mocks lacking `damage.parts`
  const nameLower = String(item?.name ?? "").toLowerCase();
  let baseDieAvg = 4.5;
  if (/\b(?:greatsword|greataxe|falchion|earth\s*breaker|scythe)\b/.test(nameLower)) {
    baseDieAvg = 7;
  }
  else if (/\b(?:longsword|battleaxe|warhammer|rapier|scimitar|longbow|heavy\s*crossbow|flail)\b/.test(nameLower)) {
    baseDieAvg = 4.5;
  }
  else if (/\b(?:shortsword|shortbow|mace|spear|handaxe|kukri)\b/.test(nameLower)) {
    baseDieAvg = 3.5;
  }
  else if (/\b(?:dagger|sling|dart|club|quarterstaff)\b/.test(nameLower)) {
    baseDieAvg = 2.5;
  }
  const isTwoHanded = item?.system?.held === "2h" || /\b(?:greatsword|greataxe|falchion|glaive|halberd|bardiche|earth\s*breaker|scythe)\b/.test(nameLower);
  const isRanged = item?.system?.weaponSubtype === "ranged" || /\b(?:bow|crossbow|sling|pistol|musket|rifle)\b/.test(nameLower);
  const dmgStat = isRanged ? 0 : (isTwoHanded ? Math.floor(strMod * 1.5) : strMod);
  return Math.max(1, baseDieAvg + dmgStat + enh);
}

function getBestActorAttackStats(actor, fallbackLevel) {
  const sys = actor?.system ?? {};
  const bab = toFiniteNumber(sys.attributes?.bab?.total, Math.floor(fallbackLevel * 0.75));
  const strMod = toFiniteNumber(sys.abilities?.str?.mod, 0);
  const dexMod = toFiniteNumber(sys.abilities?.dex?.mod, 0);
  const fallbackBonus = Math.trunc(bab + Math.max(strMod, dexMod));
  const targetBench = getEmpiricalCRBenchmark(Math.max(1, fallbackLevel)).bestiaryMedians;

  const attackItems = [
    ...getActorItemsByType(actor, "attack"),
    ...getActorItemsByType(actor, "weapon"),
  ];

  let bestBonus = null;
  let bestIteratives = null;
  let bestDamage = null;
  let bestDpr = null;
  let bestIsTouch = false;

  for (const item of attackItems) {
    if (item?.system?.equipped === false && item?.type === "weapon") continue;
    const explicitTotal = parseOptionalFiniteNumber(item?.system?.attack?.total)
      ?? parseOptionalFiniteNumber(item?.system?.attackBonus);
    const actionDelta = parseOptionalFiniteNumber(item?.system?.actions?.[0]?.attackBonus);
    const enh = toFiniteNumber(item?.system?.enh, 0);
    const isRanged = item?.system?.weaponSubtype === "ranged"
      || /\b(?:bow|crossbow|pistol|musket|rifle|ray|bomb)\b/i.test(String(item?.name ?? ""));
    const isTouch = Boolean(
      item?.system?.actions?.[0]?.touch
      || item?.system?.touch
      || /\b(?:touch|firearm|pistol|musket|rifle|bomb|ray)\b/i.test(String(item?.name ?? "")),
    );
    const actionAtkAbl = item?.system?.actions?.[0]?.ability?.attack;
    const statBonus = actionAtkAbl
      ? toFiniteNumber(sys.abilities?.[String(actionAtkAbl).toLowerCase()]?.mod, 0)
      : (isRanged ? dexMod : Math.max(strMod, dexMod));
    const bonusNum = explicitTotal
      ?? (actionDelta === null ? Math.trunc(bab + statBonus + enh) : fallbackBonus + actionDelta);

    const rawIter = item?.system?.iteratives;
    const iteratives = Array.isArray(rawIter) && rawIter.length > 0
      ? rawIter.map((v) => Math.trunc(toFiniteNumber(v, bonusNum)))
      : Array.from(
          { length: Math.max(1, 1 + Math.floor(Math.max(0, bab - 1) / 5)) },
          (_v, idx) => Math.trunc(bonusNum - idx * 5),
        );

    const avgDmg = estimateItemAverageDamage(item, actor);
    const critMult = Math.max(2, toFiniteNumber(item?.system?.actions?.[0]?.ability?.critMult, 2));
    const critRange = Math.max(1, Math.min(6, 21 - toFiniteNumber(item?.system?.actions?.[0]?.ability?.critRange, 20)));
    const targetAc = isTouch ? targetBench.touchAc : targetBench.ac;

    let itemDpr = 0;
    for (const atk of iteratives) {
      const hitP = d20HitProbEnemy(atk, targetAc);
      const critP = Math.min(hitP, critRange / 20) * hitP;
      itemDpr += (hitP + critP * (critMult - 1)) * avgDmg;
    }

    if (bestDpr === null || itemDpr > bestDpr || (itemDpr === bestDpr && (bestBonus === null || bonusNum > bestBonus))) {
      bestDpr = itemDpr;
      bestBonus = Math.trunc(bonusNum);
      bestIteratives = Array.isArray(rawIter) && rawIter.length > 0 ? iteratives : null;
      bestDamage = Math.round(avgDmg * 10) / 10;
      bestIsTouch = isTouch;
    }
  }

  const attackBonus = bestBonus ?? fallbackBonus;
  const attacksPerRound = bestIteratives?.length
    ?? Math.max(1, 1 + Math.floor(Math.max(0, bab - 1) / 5));

  // If the actor has no weapons/attacks (e.g., pure Wizard), compute real unarmed/cantrip baseline instead of level*4.
  let computedDpr = bestDpr;
  if (computedDpr === null) {
    const unarmedAvg = Math.max(1, 2 + strMod);
    const hitP = d20HitProbEnemy(Math.trunc(bab + strMod), targetBench.ac);
    computedDpr = hitP * unarmedAvg;
  }

  return {
    attackBonus,
    attacksPerRound,
    iteratives: bestIteratives,
    damagePerHit: bestDamage,
    expectedDpr: Math.max(1, Math.round(computedDpr * 10) / 10),
    isTouch: bestIsTouch,
  };
}

function getBestActorSpellcasting(actor, level) {
  const sys = actor?.system ?? {};
  let primarySpellDc = null;
  let casterLevel = 0;

  const allSpells = getActorItemsByType(actor, "spell");
  const evaluateBook = (abilityKey, clVal, spellsTable, profileIds = []) => {
    const abilityMod = toFiniteNumber(sys.abilities?.[String(abilityKey ?? "int").toLowerCase()]?.mod, 0);
    let maxSpellLvl = 0;
    if (spellsTable && typeof spellsTable === "object") {
      for (let lvl = 1; lvl <= 9; lvl += 1) {
        const entry = spellsTable[`spell${lvl}`] ?? spellsTable[String(lvl)];
        const slotMax = toFiniteNumber(
          entry?.max ?? entry?.slots?.max ?? entry?.casts?.max ?? entry?.base,
          0,
        );
        if (slotMax > 0) maxSpellLvl = lvl;
      }
    }
    if (profileIds.length > 0) {
      for (const sp of allSpells) {
        const sb = String(sp?.system?.profile ?? sp?.system?.spellbook ?? "");
        if (!sb || profileIds.includes(sb)) {
          const spLvl = toFiniteNumber(sp?.system?.level, 0);
          if (spLvl > maxSpellLvl) maxSpellLvl = spLvl;
        }
      }
    }
    if (maxSpellLvl > 0) {
      const dc = 10 + Math.trunc(maxSpellLvl) + Math.trunc(abilityMod);
      if (primarySpellDc === null || dc > primarySpellDc) {
        primarySpellDc = dc;
        casterLevel = Math.max(1, Math.trunc(clVal));
      }
    }
  };

  // Foundry v14 / PF1 v12+ itemTypes.spellcasting profiles
  const spellcastingItems = getActorItemsByType(actor, "spellcasting");
  const seenProfileKeys = new Set();
  for (const prof of spellcastingItems) {
    if (!prof || prof.system?.disabled === true) continue;
    const identifier = String(prof.system?.identifier ?? prof.system?.tag ?? prof.id ?? "");
    if (identifier) seenProfileKeys.add(identifier);
    if (prof.id) seenProfileKeys.add(String(prof.id));
    const cl = toFiniteNumber(prof.system?.cl?.total ?? prof.system?.cl?.base ?? prof.system?.level, level);
    const table = (prof.system?.levels && typeof prof.system.levels === "object")
      ? prof.system.levels
      : (prof.system?.spells ?? {});
    evaluateBook(prof.system?.ability ?? "int", cl, table, [identifier, String(prof.id ?? "")].filter(Boolean));
  }

  // Legacy PF1 actor.system.attributes.spells.spellbooks fallback
  const spellbooks = sys.attributes?.spells?.spellbooks;
  if (spellbooks && typeof spellbooks === "object") {
    for (const [key, book] of Object.entries(spellbooks)) {
      if (!book || typeof book !== "object" || book.inUse === false) continue;
      if (seenProfileKeys.has(key)) continue;
      const cl = toFiniteNumber(book.cl?.total ?? book.cl?.base, level);
      evaluateBook(book.ability ?? "int", cl, book.spells ?? {}, [key]);
    }
  }

  return { primarySpellDc, casterLevel };
}

function normalizeDrBypassForTuner(spec) {
  const types = Array.isArray(spec?.types) ? spec.types.filter(Boolean) : [];
  if (types.length === 0) {
    return { value: spec.amount, bypassLogic: "none", bypassTraits: [] };
  }
  const bypassLogic = spec.operator === "and" ? "and" : "or";
  return {
    value: spec.amount,
    bypassLogic,
    bypassTraits: types,
  };
}

/* -------------------------------------------------------------------------- */
/*  Live Foundry Snapshot Adapters                                            */
/* -------------------------------------------------------------------------- */

/**
 * Converts a live PF1e PC Foundry Actor into `PartyMonitorMemberInput`.
 */
export function actorToPartyMemberInput(actor) {
  const sys = actor?.system ?? {};
  const level = getActorLevel(actor);
  const hpCurrent = Math.round(toFiniteNumber(sys.attributes?.hp?.value, 1));
  const hpMax = Math.max(1, Math.round(toFiniteNumber(sys.attributes?.hp?.max, Math.max(1, hpCurrent))));
  const hpTemp = Math.max(0, Math.round(toFiniteNumber(sys.attributes?.hp?.temp, 0)));

  const ac = Math.round(toFiniteNumber(sys.attributes?.ac?.normal?.total, 10));
  const touchAc = Math.round(toFiniteNumber(sys.attributes?.ac?.touch?.total, 10));
  const flatFootedAc = Math.round(toFiniteNumber(sys.attributes?.ac?.flatFooted?.total, ac));

  const fort = Math.round(toFiniteNumber(sys.attributes?.savingThrows?.fort?.total, 0));
  const ref = Math.round(toFiniteNumber(sys.attributes?.savingThrows?.ref?.total, 0));
  const will = Math.round(toFiniteNumber(sys.attributes?.savingThrows?.will?.total, 0));

  const perception = Math.round(toFiniteNumber(sys.skills?.per?.mod ?? sys.skills?.per?.total, 0));
  const senseMotive = Math.round(toFiniteNumber(sys.skills?.sen?.mod ?? sys.skills?.sen?.total, 0));
  const stealth = Math.round(toFiniteNumber(sys.skills?.ste?.mod ?? sys.skills?.ste?.total, 0));
  const initiative = Math.round(toFiniteNumber(sys.attributes?.init?.total, 0));

  const attackStats = getBestActorAttackStats(actor, level);
  const casting = getBestActorSpellcasting(actor, level);
  const defenses = extractActorDefenses(actor);
  const immunities = [...defenses.energyImmunity, ...defenses.conditionImmunity];

  return {
    id: String(actor?.id ?? actor?.uuid ?? actor?.name ?? "pc"),
    name: String(actor?.name ?? "Unnamed PC"),
    img: actor?.img ?? null,
    level,
    hp: { current: hpCurrent, max: hpMax, temp: hpTemp },
    ac,
    touchAc,
    flatFootedAc,
    saves: { fort, ref, will },
    skills: { perception, senseMotive, stealth },
    conditions: getActorConditions(actor),
    initiative,
    attackBonus: attackStats.attackBonus,
    attacksPerRound: attackStats.attacksPerRound,
    dpr: attackStats.expectedDpr,
    ...(casting.primarySpellDc === null ? {} : { primarySpellDc: casting.primarySpellDc, casterLevel: casting.casterLevel }),
    ...(immunities.length > 0 ? { immunities } : {}),
    evasion: hasNamedFeature(actor, /\bevasion\b/i),
  };
}

function actorHasNonGmOwner(actor, runtime) {
  if (actor?.hasPlayerOwner === true) return true;
  const ownership = actor?.ownership;
  if (!ownership || typeof ownership !== "object") return false;
  const gmIds = new Set(
    iterateCollection(runtime?.game?.users)
      .filter((u) => u?.isGM === true)
      .map((u) => u.id),
  );
  const ownerLevel = runtime?.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  for (const [userId, level] of Object.entries(ownership)) {
    if (userId === "default") continue;
    if (gmIds.has(userId)) continue;
    if (Number(level) >= ownerLevel) return true;
  }
  return false;
}

/**
 * Collects live party PCs from `game.actors` (strictly GM-only; returns `[]` for players).
 * Prefers the active `party` actor's members when populated, falling back to player-owned PCs.
 */
export function collectPartyMembers(runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return [];
  const seen = new Set();
  const members = [];

  const activeParty = runtime?.game?.actors?.party ?? null;
  if (activeParty?.type === "party") {
    const partyMembers = activeParty.system?.resolvedMembers ?? [];
    for (const actor of iterateCollection(partyMembers)) {
      if (!actor || actor.type === "party") continue;
      const id = String(actor.id ?? actor.uuid ?? actor.name ?? "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      members.push(actorToPartyMemberInput(actor));
    }
    if (members.length > 0) return members;
  }

  for (const actor of iterateCollection(runtime?.game?.actors)) {
    if (!actor || actor.type !== "character") continue;
    if (!actorHasNonGmOwner(actor, runtime)) continue;
    const id = String(actor.id ?? actor.uuid ?? actor.name ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    members.push(actorToPartyMemberInput(actor));
  }

  members.sort((a, b) => a.name.localeCompare(b.name));
  return members;
}

function resolveTokenActor(tokenOrDoc, runtime) {
  if (tokenOrDoc?.actor) return tokenOrDoc.actor;
  const actorId = tokenOrDoc?.actorId ?? tokenOrDoc?.document?.actorId;
  if (!actorId) return null;
  const actors = runtime?.game?.actors;
  if (typeof actors?.get === "function") return actors.get(actorId) ?? null;
  return iterateCollection(actors).find((a) => a?.id === actorId) ?? null;
}

function normalizeSaveKey(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "fort" || s === "fortitude") return "fort";
  if (s === "ref" || s === "reflex") return "ref";
  if (s === "will" || s === "willpower") return "will";
  return null;
}

function extractMonsterSpecialAbilities(actor, cr, hd) {
  const sys = actor?.system ?? {};
  const out = [];
  const seenNames = new Set();

  const items = [
    ...getActorItemsByType(actor, "feat"),
    ...getActorItemsByType(actor, "attack"),
    ...getActorItemsByType(actor, "spell"),
  ];
  for (const item of items) {
    if (!item || item.system?.disabled === true) continue;
    const name = String(item.name ?? "").trim();
    if (!name) continue;
    const actions = iterateCollection(item.system?.actions);
    const primaryAction = actions[0] ?? null;

    let saveKey = normalizeSaveKey(primaryAction?.save?.type ?? item.system?.save?.type);
    let dc = parseOptionalFiniteNumber(primaryAction?.save?.dc ?? item.system?.save?.dc);
    const saveDesc = String(primaryAction?.save?.description ?? item.system?.save?.description ?? "");
    const rawDesc = String(item.system?.description?.value ?? "");

    if (dc === null && primaryAction?.save?.dc !== undefined && typeof primaryAction.save.dc === "string") {
      const evaluated = estimateFormulaAverage(primaryAction.save.dc, actor);
      if (evaluated !== null && evaluated >= 10) dc = Math.round(evaluated);
    }
    if ((!saveKey || dc === null) && (saveDesc || rawDesc)) {
      const combined = `${saveDesc} ${rawDesc}`;
      const m1 = /\bDC\s*(\d+)\s+(Fort(?:itude)?|Ref(?:lex)?|Will)\b/i.exec(combined);
      const m2 = /\b(Fort(?:itude)?|Ref(?:lex)?|Will)\s+DC\s*(\d+)\b/i.exec(combined);
      if (m1) {
        saveKey ??= normalizeSaveKey(m1[2]);
        dc ??= Number(m1[1]);
      }
      else if (m2) {
        saveKey ??= normalizeSaveKey(m2[1]);
        dc ??= Number(m2[2]);
      }
    }

    // Standard PF1e racial/monster DC fallback for explicit Frightful Presence / Breath Weapon without numeric DC
    if (!saveKey && /\bfrightful\s+presence\b/i.test(name)) {
      saveKey = "will";
      dc ??= 10 + Math.floor(Math.max(1, hd) / 2) + toFiniteNumber(sys.abilities?.cha?.mod, 0);
    }
    else if (!saveKey && /\bbreath\s+weapon\b/i.test(name)) {
      saveKey = "ref";
      dc ??= 10 + Math.floor(Math.max(1, hd) / 2) + toFiniteNumber(sys.abilities?.con?.mod, 0);
    }

    if (!saveKey || dc === null || dc < 10) continue;
    const dedupeKey = `${name.toLowerCase()}|${saveKey}`;
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);

    let avgDamage;
    const dmgParts = primaryAction?.damage?.parts ?? item.system?.damage?.parts ?? [];
    let dmgSum = 0;
    let hasDmg = false;
    for (const part of iterateCollection(dmgParts)) {
      const f = Array.isArray(part) ? part[0] : (part?.formula ?? part);
      const val = estimateFormulaAverage(f, actor);
      if (val !== null && val > 0) {
        dmgSum += val;
        hasDmg = true;
      }
    }
    if (hasDmg) avgDamage = Math.round(dmgSum);

    const isAoe = Boolean(
      primaryAction?.measureTemplate?.type
      || /\b(?:aura|cone|line|burst|spread|emanation|radius|frightful\s+presence|breath\s+weapon)\b/i.test(`${name} ${saveDesc}`),
    );
    const entry = {
      name,
      save: saveKey,
      dc: Math.round(dc),
      ...(avgDamage === undefined ? {} : { avgDamage }),
      ...(isAoe ? { targetsCount: "all" } : {}),
      ...(cr >= 1 && item.type === "spell" ? { usesPerEncounter: 1 } : {}),
    };
    out.push(entry);
  }
  return out;
}

/**
 * Converts a live hostile Foundry token + actor into an `EncounterMonsterProfile`.
 */
export function tokenToEncounterMonsterProfile(tokenOrDoc, actor) {
  const sys = actor?.system ?? {};
  const level = getActorLevel(actor);
  const rawCr = Number(sys.details?.cr?.total ?? sys.details?.cr?.base ?? sys.details?.cr);
  const cr = Number.isFinite(rawCr) && rawCr > 0 ? rawCr : Math.max(0.25, level - 1);
  const rawHd = parseOptionalFiniteNumber(sys.attributes?.hd?.total)
    ?? parseOptionalFiniteNumber(sys.details?.hd?.total);
  const hd = rawHd !== null && rawHd > 0 ? Math.trunc(rawHd) : Math.max(1, level);

  const hpVal = toFiniteNumber(sys.attributes?.hp?.value, 0);
  const hpMax = toFiniteNumber(sys.attributes?.hp?.max, 0);
  const hp = Math.max(1, Math.round(hpVal > 0 ? hpVal : (hpMax > 0 ? hpMax : cr * 12)));

  const ac = Math.max(5, Math.round(toFiniteNumber(sys.attributes?.ac?.normal?.total, 10 + Math.round(cr))));
  const touchAc = Math.max(5, Math.round(toFiniteNumber(sys.attributes?.ac?.touch?.total, Math.min(ac, 10 + Math.floor(cr / 4)))));
  const flatFootedAc = Math.max(5, Math.round(toFiniteNumber(sys.attributes?.ac?.flatFooted?.total, Math.max(8, ac - 2))));

  const attackStats = getBestActorAttackStats(actor, Math.max(1, Math.round(cr)));
  const defenses = extractActorDefenses(actor);
  const dr = defenses.dr
    .filter((entry) => entry.amount > 0)
    .map(normalizeDrBypassForTuner);
  const energyResistances = {};
  for (const er of defenses.energyResistance) {
    if (er.amount > 0 && er.type) energyResistances[er.type] = er.amount;
  }
  const immunities = [...defenses.energyImmunity, ...defenses.conditionImmunity];
  const specialAbilities = extractMonsterSpecialAbilities(actor, cr, hd);
  const activeItems = iterateCollection(actor?.items).filter((i) => i && i.system?.disabled !== true);
  const hasEnergyDrain = activeItems.some((i) => /\benergy\s+drain\b/i.test(String(i.name ?? "")));
  const hasFrightfulPresence = activeItems.some((i) => /\bfrightful\s+presence\b/i.test(String(i.name ?? "")));
  const rawSize = typeof sys.traits?.size === "object" ? sys.traits?.size?.base : sys.traits?.size;

  return {
    id: String(tokenOrDoc?.id ?? actor?.id ?? actor?.name ?? "foe"),
    name: String(actor?.name ?? tokenOrDoc?.name ?? "Unknown Foe"),
    cr,
    hd,
    ...(rawSize && typeof rawSize === "string" ? { size: rawSize } : {}),
    ...(defenses.creatureTypes.length > 0 ? { creatureType: defenses.creatureTypes[0] } : {}),
    count: 1,
    hp,
    ac,
    touchAc,
    flatFootedAc,
    saves: {
      fort: defenses.saves.fort,
      ref: defenses.saves.ref,
      will: defenses.saves.will,
    },
    attackBonus: attackStats.attackBonus,
    ...(attackStats.iteratives ? { iteratives: attackStats.iteratives } : { attacksPerRound: attackStats.attacksPerRound }),
    ...(attackStats.damagePerHit === null ? {} : { damagePerHit: attackStats.damagePerHit }),
    initiative: Math.round(toFiniteNumber(sys.attributes?.init?.total, Math.floor(cr / 2))),
    ...(specialAbilities.length > 0 ? { specialAbilities } : {}),
    ...(dr.length > 0 ? { dr } : {}),
    ...(defenses.sr > 0 ? { sr: defenses.sr } : {}),
    ...(Object.keys(energyResistances).length > 0 ? { energyResistances } : {}),
    ...(immunities.length > 0 ? { immunities } : {}),
    ...(defenses.energyVulnerability.length > 0 ? { vulnerabilities: defenses.energyVulnerability } : {}),
    ...(defenses.regeneration ? { hasRegeneration: defenses.regeneration } : {}),
    ...(defenses.swarmSize ? { swarmSize: defenses.swarmSize } : {}),
    ...(defenses.incorporeal ? { isIncorporeal: true } : {}),
    ...(hasEnergyDrain ? { hasEnergyDrain: true } : {}),
    ...(hasFrightfulPresence ? { hasFrightfulPresence: true } : {}),
    isBoss: Boolean(tokenOrDoc?.isBoss || actor?.getFlag?.("pf1-next", "isBoss")),
  };
}

/**
 * Collects active hostile NPC tokens from `canvas.scene.tokens` and groups identical foes.
 * Strictly GM-only; returns `{ encounterName: null, monsters: [] }` for players.
 */
export function collectSceneEncounter(runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) {
    return { encounterName: null, monsters: [] };
  }
  const scene = runtime?.canvas?.scene;
  const hostileDisposition = runtime?.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;
  const grouped = new Map();

  for (const tokenOrDoc of iterateCollection(scene?.tokens)) {
    if (!tokenOrDoc) continue;
    const disposition = tokenOrDoc.disposition ?? tokenOrDoc.document?.disposition;
    if (disposition !== hostileDisposition) continue;

    const actor = resolveTokenActor(tokenOrDoc, runtime);
    if (!actor || actor.hasPlayerOwner === true) continue;

    const combatant = tokenOrDoc.combatant ?? tokenOrDoc.object?.combatant;
    if (combatant?.defeated === true) continue;

    const hpRaw = actor.system?.attributes?.hp?.value;
    if (hpRaw !== undefined && hpRaw !== null && Number.isFinite(Number(hpRaw)) && Number(hpRaw) <= 0) {
      continue;
    }

    const profile = tokenToEncounterMonsterProfile(tokenOrDoc, actor);
    const groupKey = [
      String(actor.id ?? profile.name),
      profile.cr,
      profile.ac,
      profile.hp,
      profile.isBoss ? "boss" : "std",
    ].join("|");

    const existing = grouped.get(groupKey);
    if (existing) {
      grouped.set(groupKey, { ...existing, count: (existing.count ?? 1) + 1 });
    }
    else {
      grouped.set(groupKey, profile);
    }
  }

  return {
    encounterName: scene?.name ? String(scene.name) : null,
    monsters: Array.from(grouped.values()),
  };
}

/**
 * Convenience accessor returning the grouped hostile `EncounterMonsterProfile[]` array.
 */
export function collectSceneEncounterMonsters(runtime = globalThis) {
  return collectSceneEncounter(runtime).monsters;
}

/* -------------------------------------------------------------------------- */
/*  Blind GM-Only Secret Group Rolls                                          */
/* -------------------------------------------------------------------------- */

function formatSecretGroupRollCardHtml(result) {
  const dcText = result.hasDc ? ` &middot; DC ${escapeHtml(result.dc)}` : "";
  const items = result.entries
    .map((entry) => {
      const outcome = entry.outcomeLabel
        ? ` <span class="pf1-pm-roll-outcome">${escapeHtml(entry.outcomeLabel)}</span>`
        : "";
      return `<li><strong>${escapeHtml(entry.pcName)}</strong>: ${escapeHtml(entry.total)} (d20 ${escapeHtml(entry.natural)} ${escapeHtml(entry.modifierFormatted)})${outcome}</li>`;
    })
    .join("");
  return [
    `<section class="pf1-pm-chat-secret-roll" data-gm-only="true" data-blind="true" data-roll-key="${escapeHtml(result.rollKey)}">`,
    `<header><strong>${escapeHtml(result.label)}${dcText}</strong> <span class="pf1-pm-gm-badge">GM Blind</span></header>`,
    `<ul>${items}</ul>`,
    "</section>",
  ].join("");
}

/**
 * Builds the strict blind GM-only `ChatMessage.create` payload for a secret group roll.
 * Returns `null` if no GM recipient ID exists so a public chat message is never emitted.
 */
export function buildBlindGroupRollChatPayload(result, runtime = globalThis) {
  if (!isCurrentUserGm(runtime)) return null;
  const whisper = getGmWhisperRecipients(runtime);
  if (whisper.length === 0) return null;
  const blindMode = runtime?.CONST?.DICE_ROLL_MODES?.BLIND ?? "blindroll";
  return {
    content: formatSecretGroupRollCardHtml(result),
    blind: true,
    rollMode: blindMode,
    whisper,
    flags: {
      "pf1-next": {
        isSecretGroupRoll: true,
        gmOnly: true,
        blind: true,
        visibleToPlayers: false,
        rollKey: result.rollKey,
      },
    },
  };
}

/**
 * Executes a blind GM-only group roll across current party members and posts a blind
 * whispered GM chat card. Strictly returns `null` for non-GM callers.
 */
export async function executeSecretGroupRoll(rollKey, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isCurrentUserGm(runtime)) return null;

  const members = options.members ?? collectPartyMembers(runtime);
  const result = runSecretGroupRoll(members, rollKey, {
    dc: options.dc ?? null,
    rng: options.rng,
  });

  if (options.postToChat !== false && typeof runtime?.ChatMessage?.create === "function") {
    const payload = buildBlindGroupRollChatPayload(result, runtime);
    if (payload) {
      await runtime.ChatMessage.create(payload);
    }
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/*  Live ApplicationV2 Window                                                 */
/* -------------------------------------------------------------------------- */

const BaseApplication = resolveApplicationBase();

export class AltPartyMonitorAppPF extends BaseApplication {
  #runtime;
  #activeTab = "party";
  #tunerSubTab = "overview";
  #lastGroupRoll = null;
  #stagedMonsters = null;
  #encounterReport = null;
  #encounterName = null;
  #onVisibilityChange = null;
  #actionHandlers;

  constructor(options = {}) {
    super({
      ...options,
      id: options.id ?? PARTY_MONITOR_APP_CONFIG.id,
    });
    this.#runtime = options.runtime ?? globalThis;
    if (typeof options.onVisibilityChange === "function") {
      this.#onVisibilityChange = options.onVisibilityChange;
      appVisibilityListeners.set(this, options.onVisibilityChange);
    }

    this.#actionHandlers = createPartyMonitorActionHandlers({
      onSwitchTab: ({ tab }) => this.switchTab(tab),
      onSecretGroupRoll: ({ rollKey }) => this.triggerSecretGroupRoll(rollKey),
      onClearGroupRoll: () => this.clearGroupRoll(),
      onOpenKnowledgeCheck: () => this.openKnowledgeCheckDialog(),
      onRunEncounterCheck: () => this.refreshEncounterCheck(),
      onApplyEncounterTweak: ({ tweakId }) => this.applyTweakById(tweakId),
      onOpenActor: ({ actorId }) => this.openActorSheet(actorId),
    });
  }

  static DEFAULT_OPTIONS = {
    id: PARTY_MONITOR_APP_CONFIG.id,
    classes: [
      "pf1n-app",
      "is-shell-managed",
      "pf1-next-party-monitor-window",
      ALT_SHEET_DEFAULT_THEME,
    ],
    window: {
      title: "GM Party Monitor",
      resizable: true,
    },
    position: {
      width: 820,
      height: "auto",
    },
    actions: {
      "switch-party-tab": AltPartyMonitorAppPF.#onAction,
      "switch-tuner-subtab": AltPartyMonitorAppPF.#onAction,
      "secret-group-roll": AltPartyMonitorAppPF.#onAction,
      "clear-group-roll": AltPartyMonitorAppPF.#onAction,
      "open-knowledge-check": AltPartyMonitorAppPF.#onAction,
      "run-encounter-check": AltPartyMonitorAppPF.#onAction,
      "apply-encounter-tweak": AltPartyMonitorAppPF.#onAction,
      "open-party-actor": AltPartyMonitorAppPF.#onAction,
    },
  };

  static PARTS = {
    body: {
      template: PARTY_MONITOR_TEMPLATE,
    },
  };

  static async #onAction(event, target) {
    if (!isCurrentUserGm(this.#runtime)) return;
    const actionName = target?.dataset?.action;
    if (!actionName) return;
    if (actionName === "switch-tuner-subtab") {
      const subtab = target?.dataset?.subtab;
      if (subtab === "overview" || subtab === "tweaks" || subtab === "strategy") {
        this.#tunerSubTab = subtab;
        await this.render({ force: true });
      }
      return;
    }
    const handler = this.#actionHandlers[actionName];
    if (typeof handler === "function") {
      await handler(event, target);
    }
  }

  /**
   * Direct action dispatcher for tests and programmatic callers (strictly GM-guarded).
   */
  async dispatchAction(actionName, event = {}, target = {}) {
    if (!isCurrentUserGm(this.#runtime)) return;
    if (actionName === "switch-tuner-subtab") {
      const subtab = target?.dataset?.subtab;
      if (subtab === "overview" || subtab === "tweaks" || subtab === "strategy") {
        this.#tunerSubTab = subtab;
        await this.render({ force: true });
      }
      return;
    }
    const handler = this.#actionHandlers[actionName];
    if (typeof handler === "function") {
      await handler(event, target);
    }
  }

  get activeTab() {
    return this.#activeTab;
  }

  get lastGroupRoll() {
    return isCurrentUserGm(this.#runtime) ? this.#lastGroupRoll : null;
  }

  async render(options = {}, _options = {}) {
    if (!isCurrentUserGm(this.#runtime)) {
      return this;
    }
    const result = await super.render(options, _options);
    const cb = appVisibilityListeners.get(this) ?? this.#onVisibilityChange;
    cb?.(true);
    return result;
  }

  async close(options = {}) {
    const result = await super.close(options);
    const cb = appVisibilityListeners.get(this) ?? this.#onVisibilityChange;
    cb?.(false);
    return result;
  }

  /**
   * Clears the cached encounter report so the next render re-evaluates live scene state.
   * Preserves any preview tweak currently staged by the GM.
   */
  invalidateEncounterCache() {
    if (this.#stagedMonsters === null) {
      this.#encounterReport = null;
    }
  }

  #getActiveMonsters() {
    if (this.#stagedMonsters && this.#stagedMonsters.length > 0) {
      return { encounterName: this.#encounterName, monsters: this.#stagedMonsters };
    }
    const live = collectSceneEncounter(this.#runtime);
    this.#encounterName = live.encounterName;
    return live;
  }

  async _prepareContext() {
    if (!isCurrentUserGm(this.#runtime)) {
      return preparePartyMonitorContext({
        members: [],
        viewerIsGm: false,
      });
    }

    const members = collectPartyMembers(this.#runtime);
    const { encounterName, monsters } = this.#getActiveMonsters();
    const report = this.#activeTab === "tuner" && monsters.length > 0
      ? (this.#encounterReport ?? evaluateEncounterBalance(toEncounterPartyProfiles(members), monsters))
      : null;
    if (report) {
      this.#encounterReport = report;
    }

    const strategyBrief = this.#activeTab === "tuner" && monsters.length > 0
      ? adviseLiveEncounterStrategy(this.#runtime, { beliefMode: "blind" })
      : null;

    const ctx = preparePartyMonitorContext({
      members,
      viewerIsGm: true,
      activeTab: this.#activeTab,
      lastGroupRoll: this.#lastGroupRoll,
      encounterName,
      encounterMonsters: monsters,
      encounterReport: report,
      encounterStrategyBrief: strategyBrief,
    });
    const hasTweaks = Boolean(ctx.encounterTuner?.hasTweakSuggestions);
    const hasStrategy = Boolean(ctx.encounterTuner?.hasStrategyBrief);
    let activeTunerSubTab = "overview";
    if (this.#tunerSubTab === "tweaks" && hasTweaks) {
      activeTunerSubTab = "tweaks";
    }
    else if (this.#tunerSubTab === "strategy" && hasStrategy) {
      activeTunerSubTab = "strategy";
    }
    return {
      ...ctx,
      tunerSubTab: activeTunerSubTab,
      isTunerOverviewSubTab: activeTunerSubTab === "overview",
      isTunerTweaksSubTab: activeTunerSubTab === "tweaks",
      isTunerStrategySubTab: activeTunerSubTab === "strategy",
      hasTunerSubTabs: hasTweaks || hasStrategy,
    };
  }

  async switchTab(tab) {
    if (!isCurrentUserGm(this.#runtime)) return;
    if (tab !== "party" && tab !== "tuner") return;
    this.#activeTab = tab;
    if (tab === "tuner") {
      this.#encounterReport = null;
    }
    await this.render({ force: true });
  }

  async triggerSecretGroupRoll(rollKey, options = {}) {
    if (!isCurrentUserGm(this.#runtime)) return null;
    const result = await executeSecretGroupRoll(rollKey, {
      ...options,
      runtime: this.#runtime,
    });
    this.#lastGroupRoll = result;
    await this.render({ force: true });
    return result;
  }

  async clearGroupRoll() {
    if (!isCurrentUserGm(this.#runtime)) return;
    this.#lastGroupRoll = null;
    await this.render({ force: true });
  }

  async openKnowledgeCheckDialog() {
    if (!isCurrentUserGm(this.#runtime)) return null;
    const targets = Array.from(this.#runtime?.game?.user?.targets ?? []);
    const target = targets[0] ?? null;
    return openKnowledgeCheck({
      runtime: this.#runtime,
      target,
      rollAllParty: true,
    });
  }

  async refreshEncounterCheck() {
    if (!isCurrentUserGm(this.#runtime)) return null;
    this.#stagedMonsters = null;
    this.#encounterReport = null;
    this.#activeTab = "tuner";
    const members = collectPartyMembers(this.#runtime);
    const live = collectSceneEncounter(this.#runtime);
    this.#encounterName = live.encounterName;
    if (live.monsters.length > 0) {
      this.#encounterReport = evaluateEncounterBalance(
        toEncounterPartyProfiles(members),
        live.monsters,
      );
    }
    await this.render({ force: true });
    return this.#encounterReport;
  }

  async applyTweakById(tweakId) {
    if (!isCurrentUserGm(this.#runtime)) return null;
    const members = collectPartyMembers(this.#runtime);
    const { monsters } = this.#getActiveMonsters();
    if (monsters.length === 0) return null;

    const currentReport = this.#encounterReport
      ?? evaluateEncounterBalance(toEncounterPartyProfiles(members), monsters);
    const tweak = currentReport.tweakSuggestions.find((t) => t.id === tweakId);
    if (!tweak) return null;

    const tweakedMonsters = applyEncounterTweak(monsters, tweak, currentReport.effectiveApl);
    this.#stagedMonsters = tweakedMonsters;
    this.#encounterReport = evaluateEncounterBalance(
      toEncounterPartyProfiles(members),
      tweakedMonsters,
    );
    this.#runtime?.ui?.notifications?.info?.(
      `Previewed encounter tweak: ${tweak.label} (scene actors unchanged).`,
    );
    await this.render({ force: true });
    return this.#encounterReport;
  }

  openActorSheet(actorId) {
    if (!isCurrentUserGm(this.#runtime)) return;
    if (!actorId) return;
    const actors = this.#runtime?.game?.actors;
    const actor = typeof actors?.get === "function"
      ? actors.get(actorId)
      : iterateCollection(actors).find((a) => a?.id === actorId);
    actor?.sheet?.render?.(true);
  }
}

/* -------------------------------------------------------------------------- */
/*  Singleton Launcher & GM-Only Edge Tab Registration                        */
/* -------------------------------------------------------------------------- */

/**
 * Opens or focuses the GM-only Party Monitor window.
 * Strictly returns `null` when invoked by a non-GM player.
 */
export function openPartyMonitor(options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isCurrentUserGm(runtime)) return null;

  let app = getSingletonApp(runtime);
  if (!app || options.freshInstance) {
    app = new AltPartyMonitorAppPF(options);
    setSingletonApp(runtime, app);
  }
  app.render({ force: true });
  return app;
}

/**
 * Adds a GM-only Party Monitor launcher button to Foundry scene controls.
 * Supports both Foundry v13/v14 object-map `buttons.tokens.tools` (uses `onChange` only)
 * and legacy array shapes (uses `onClick` only) to avoid double-toggle.
 */
export function attachPartyMonitorSceneControl(buttons, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isCurrentUserGm(runtime) || !buttons) return false;
  const onClick = options.onClick ?? (() => openPartyMonitor({ runtime }));

  const tokenControl = Array.isArray(buttons)
    ? buttons.find((b) => b?.name === "token" || b?.name === "tokens")
    : (buttons.tokens ?? buttons.token);
  if (!tokenControl) return false;

  const baseTool = {
    name: SCENE_TOOL_NAME,
    title: "GM Party Monitor",
    icon: "fa-solid fa-users-viewfinder",
    button: true,
    visible: true,
  };

  if (Array.isArray(tokenControl.tools)) {
    if (tokenControl.tools.some((t) => t?.name === SCENE_TOOL_NAME)) return true;
    tokenControl.tools.push({
      ...baseTool,
      onClick: () => onClick(),
    });
    return true;
  }
  if (tokenControl.tools && typeof tokenControl.tools === "object") {
    tokenControl.tools[SCENE_TOOL_NAME] = {
      ...baseTool,
      onChange: () => onClick(),
    };
    return true;
  }
  return false;
}

function getPlayersAnchorElement(doc) {
  if (typeof doc?.getElementById !== "function") return null;
  return doc.getElementById("players-active") ?? doc.getElementById("players");
}

function syncEdgeTabAnchorPosition(edgeTab, runtime) {
  if (!edgeTab) return;
  const doc = runtime?.document;
  const anchor = getPlayersAnchorElement(doc);
  const playersContainer = typeof doc?.getElementById === "function"
    ? (doc.getElementById("players") ?? anchor)
    : anchor;
  const hotbar = typeof doc?.getElementById === "function" ? doc.getElementById("hotbar") : null;
  const viewportHeight = Number(runtime?.innerHeight ?? doc?.documentElement?.clientHeight ?? 0);

  let leftPx = FALLBACK_ANCHOR_OFFSET_PX;
  let bottomPx = FALLBACK_ANCHOR_OFFSET_PX;

  if (anchor && typeof anchor.getBoundingClientRect === "function") {
    const rect = anchor.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      leftPx = Math.max(ANCHOR_GAP_PX, Math.round(rect.right + ANCHOR_GAP_PX));
      if (viewportHeight > 0) {
        bottomPx = Math.max(ANCHOR_GAP_PX, Math.round(viewportHeight - rect.bottom));
      }

      if (hotbar && typeof hotbar.getBoundingClientRect === "function") {
        const hotbarRect = hotbar.getBoundingClientRect();
        const tabRect = typeof edgeTab.getBoundingClientRect === "function"
          ? edgeTab.getBoundingClientRect()
          : null;
        const tabWidth = tabRect?.width > 0 ? tabRect.width : FALLBACK_TAB_WIDTH_PX;
        const tabHeight = tabRect?.height > 0 ? tabRect.height : FALLBACK_TAB_HEIGHT_PX;
        const overlapsHotbarX = hotbarRect.width > 0
          && (leftPx + tabWidth + ANCHOR_GAP_PX) > hotbarRect.left
          && leftPx < hotbarRect.right;
        const overlapsHotbarY = hotbarRect.height > 0
          && rect.bottom > hotbarRect.top
          && (rect.bottom - tabHeight) < hotbarRect.bottom;
        if (overlapsHotbarX && overlapsHotbarY && viewportHeight > 0) {
          const isExpanded = playersContainer?.classList?.contains?.("expanded") === true;
          const stackBase = isExpanded && typeof playersContainer?.getBoundingClientRect === "function"
            ? playersContainer.getBoundingClientRect()
            : rect;
          leftPx = Math.max(ANCHOR_GAP_PX, Math.round(rect.left));
          bottomPx = Math.max(ANCHOR_GAP_PX, Math.round(viewportHeight - stackBase.top + ANCHOR_GAP_PX));
        }
      }
    }
  }

  if (typeof edgeTab.style?.setProperty === "function") {
    edgeTab.style.setProperty("--pf1-pm-anchor-left", `${leftPx}px`);
    edgeTab.style.setProperty("--pf1-pm-anchor-bottom", `${bottomPx}px`);
  }
  edgeTab.setAttribute?.("data-anchor-left", String(leftPx));
  edgeTab.setAttribute?.("data-anchor-bottom", String(bottomPx));
}

function mountGmEdgeTab(runtime, { onToggle }) {
  if (!isCurrentUserGm(runtime)) return null;
  const doc = runtime?.document;
  if (!doc?.createElement || !doc?.body?.append) return null;

  const existing = typeof doc.getElementById === "function" ? doc.getElementById(EDGE_TAB_ID) : null;
  if (existing) {
    syncEdgeTabAnchorPosition(existing, runtime);
    return existing;
  }

  const btn = doc.createElement("button");
  btn.id = EDGE_TAB_ID;
  btn.type = "button";
  btn.className = "pf1-pm-edge-tab";
  btn.setAttribute?.("aria-label", "Toggle GM Party Monitor");
  btn.setAttribute?.("aria-expanded", "false");
  btn.setAttribute?.("aria-controls", PARTY_MONITOR_APP_CONFIG.id);
  btn.setAttribute?.("data-gm-only", "true");
  if (typeof btn.append === "function") {
    const icon = doc.createElement("i");
    icon.className = "fa-solid fa-users";
    icon.setAttribute?.("aria-hidden", "true");
    const label = doc.createElement("span");
    label.textContent = "Party";
    btn.append(icon, label);
  }
  else {
    btn.textContent = "Party";
  }
  btn.addEventListener?.("click", () => onToggle());
  doc.body.append(btn);
  syncEdgeTabAnchorPosition(btn, runtime);
  return btn;
}

function setEdgeTabExpanded(edgeTab, expanded) {
  if (!edgeTab) return;
  edgeTab.setAttribute?.("aria-expanded", expanded ? "true" : "false");
  if (edgeTab.classList?.toggle) {
    edgeTab.classList.toggle("is-expanded", Boolean(expanded));
  }
}

/**
 * Registers the GM-only Party Monitor bottom-left launcher button, scene-control tool
 * button, Escape key collapse handler, and live refresh hooks. Safe to call in `init` or
 * `ready`. Non-GM clients receive a clean no-op controller with zero DOM or hook footprint.
 */
export function registerPartyMonitorUI(runtime = globalThis) {
  const userAlreadyResolved = runtime?.game?.user != null;
  if (userAlreadyResolved && !isCurrentUserGm(runtime)) {
    return {
      isRegistered: false,
      open: () => null,
      close: () => {},
      toggle: () => null,
      refresh: () => {},
      getApp: () => null,
      getEdgeTab: () => null,
      handleSceneControlButtons: () => false,
      teardown: () => {},
    };
  }

  let edgeTab = null;
  let expanded = false;
  let tornDown = false;
  let gmActivated = false;
  let keydownAttached = false;
  let resizeAttached = false;
  let anchorObserver = null;
  let observedTargets = [];
  let pendingSyncFrame = null;
  const registeredHooks = [];

  const syncAnchorPosition = () => {
    syncEdgeTabAnchorPosition(edgeTab, runtime);
  };

  const syncExpandedState = (isOpen) => {
    expanded = Boolean(isOpen);
    setEdgeTabExpanded(edgeTab, expanded);
    syncAnchorPosition();
  };

  const getActiveApp = () => getSingletonApp(runtime);

  const ensureApp = () => {
    let app = getSingletonApp(runtime);
    if (app) {
      appVisibilityListeners.set(app, syncExpandedState);
    }
    else {
      app = new AltPartyMonitorAppPF({
        runtime,
        onVisibilityChange: syncExpandedState,
      });
      setSingletonApp(runtime, app);
    }
    return app;
  };

  const open = () => {
    if (tornDown || !isCurrentUserGm(runtime)) return null;
    const instance = ensureApp();
    instance.render({ force: true });
    syncExpandedState(true);
    return instance;
  };

  const close = () => {
    const app = getActiveApp();
    if (!app) {
      syncExpandedState(false);
      return;
    }
    app.close();
    syncExpandedState(false);
  };

  const toggle = () => (expanded ? (close(), null) : open());

  const refresh = () => {
    if (tornDown || !expanded || !isCurrentUserGm(runtime)) return;
    const app = getActiveApp();
    if (!app) return;
    app.invalidateEncounterCache();
    app.render({ force: true });
  };

  const handleSceneControlButtons = (buttons) => attachPartyMonitorSceneControl(buttons, {
    runtime,
    onClick: toggle,
  });

  const onKeyDown = (event) => {
    if (event?.key === "Escape" && expanded) {
      close();
    }
  };

  const hooks = runtime?.Hooks;
  const doc = runtime?.document;

  const registerHook = (name, fn) => {
    if (typeof hooks?.on !== "function") return;
    const id = hooks.on(name, fn);
    registeredHooks.push({ name, fn, id });
  };

  const detachAllHooks = () => {
    if (typeof hooks?.off === "function") {
      for (const entry of registeredHooks) {
        hooks.off(entry.name, entry.id ?? entry.fn);
      }
    }
    registeredHooks.length = 0;
  };

  const detachKeydown = () => {
    if (keydownAttached && typeof doc?.removeEventListener === "function") {
      doc.removeEventListener("keydown", onKeyDown);
    }
    keydownAttached = false;
  };

  const cancelPendingSyncFrame = () => {
    if (pendingSyncFrame !== null && typeof runtime?.cancelAnimationFrame === "function") {
      runtime.cancelAnimationFrame(pendingSyncFrame);
    }
    pendingSyncFrame = null;
  };

  const detachAnchorTracking = () => {
    cancelPendingSyncFrame();
    if (resizeAttached && typeof runtime?.removeEventListener === "function") {
      runtime.removeEventListener("resize", syncAnchorPosition);
    }
    resizeAttached = false;
    if (anchorObserver) {
      anchorObserver.disconnect?.();
      anchorObserver = null;
    }
    observedTargets = [];
  };

  const attachAnchorTracking = () => {
    if (!resizeAttached && typeof runtime?.addEventListener === "function") {
      runtime.addEventListener("resize", syncAnchorPosition);
      resizeAttached = true;
    }
    const ResizeObserverCtor = runtime?.ResizeObserver;
    if (typeof ResizeObserverCtor !== "function") return;
    const targets = [
      typeof doc?.getElementById === "function" ? doc.getElementById("players") : null,
      typeof doc?.getElementById === "function" ? doc.getElementById("players-active") : null,
      typeof doc?.getElementById === "function" ? doc.getElementById("hotbar") : null,
    ].filter((el, idx, arr) => Boolean(el) && arr.indexOf(el) === idx);
    const sameTargets = targets.length === observedTargets.length
      && targets.every((el, idx) => el === observedTargets[idx]);
    if (sameTargets && anchorObserver) return;
    if (anchorObserver) {
      anchorObserver.disconnect?.();
      anchorObserver = null;
    }
    observedTargets = targets;
    if (targets.length > 0) {
      anchorObserver = new ResizeObserverCtor(() => syncAnchorPosition());
      for (const target of targets) {
        anchorObserver.observe?.(target);
      }
    }
  };

  const onAnchorUiRender = () => {
    if (tornDown) return;
    attachAnchorTracking();
    syncAnchorPosition();
  };

  const activateForGm = () => {
    if (tornDown || gmActivated || !isCurrentUserGm(runtime)) return;
    gmActivated = true;
    if (!keydownAttached && typeof doc?.addEventListener === "function") {
      doc.addEventListener("keydown", onKeyDown);
      keydownAttached = true;
    }
    for (const hookName of REFRESH_HOOKS) {
      registerHook(hookName, refresh);
    }
    registerHook("renderPlayers", onAnchorUiRender);
    registerHook("renderHotbar", onAnchorUiRender);
    if (!edgeTab) {
      edgeTab = mountGmEdgeTab(runtime, { onToggle: toggle });
    }
    attachAnchorTracking();
    syncAnchorPosition();
    if (typeof runtime?.requestAnimationFrame === "function") {
      pendingSyncFrame = runtime.requestAnimationFrame(() => {
        pendingSyncFrame = null;
        if (!tornDown) {
          attachAnchorTracking();
          syncAnchorPosition();
        }
      });
    }
  };

  const teardown = () => {
    if (tornDown) return;
    tornDown = true;

    detachKeydown();
    detachAnchorTracking();
    detachAllHooks();

    if (edgeTab) {
      edgeTab.remove?.();
      edgeTab = null;
    }
    const app = getActiveApp();
    if (app) {
      app.close();
      appVisibilityListeners.delete(app);
      setSingletonApp(runtime, null);
    }
    expanded = false;
    gmActivated = false;
  };

  const onReady = () => {
    if (tornDown) return;
    if (!isCurrentUserGm(runtime)) {
      teardown();
      return;
    }
    activateForGm();
  };

  registerHook("getSceneControlButtons", handleSceneControlButtons);
  registerHook("ready", onReady);

  if (isCurrentUserGm(runtime)) {
    if (runtime?.game?.ready === false) {
      if (!keydownAttached && typeof doc?.addEventListener === "function") {
        doc.addEventListener("keydown", onKeyDown);
        keydownAttached = true;
      }
    }
    else {
      activateForGm();
    }
  }

  return {
    get isRegistered() {
      return !tornDown && (gmActivated || !userAlreadyResolved || isCurrentUserGm(runtime));
    },
    open,
    close,
    toggle,
    refresh,
    getApp: () => getActiveApp(),
    getEdgeTab: () => edgeTab,
    handleSceneControlButtons,
    teardown,
  };
}
