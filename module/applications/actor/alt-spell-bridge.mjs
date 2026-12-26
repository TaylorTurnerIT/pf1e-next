/**
 * Pure-Bridge PF1e-Next Spell Casting, Metamagic & AoE Template Engine
 * (`module/applications/actor/alt-spell-bridge.mjs`).
 *
 * Mirrors `alt-tactical-bridge.mjs`: zero hard top-level Foundry globals so Vitest can test
 * every spellcasting, metamagic, 3D/LoE Region capture, Selective Spell, GM Privacy, and
 * resource rollback branch deterministically while executing live in Foundry VTT v14.
 *
 * Enforced PF1e RAW & Security Invariants (original_book_verified: false):
 * - Metamagic overlays (`Empower` CRB p. 130-131 & Paizo FAQ 2013, `Maximize`, `Empower+Maximize`
 *   non-stacking CRB p. 131, `Heighten` DC level boost, `Persistent` double-save, `Selective`
 *   ally exclusion, `Extend` 2x duration, `Quicken`) alter real rolled damage, DCs, slots, and rod charges.
 * - Cancelling Region placement spends ZERO spell slots and ZERO rod charges and preserves targets.
 * - Instantaneous AoE Regions (e.g. Fireball) auto-clear after target capture while duration
 *   AoE Regions (e.g. Web, Stinking Cloud) persist with expiration flags.
 * - Public ChatMessage HTML and flags are ALWAYS strictly player-safe under `gmPrivacyMode`:
 *   zero NPC save bonuses, zero NPC SR/ER/Immunity/Evasion leaks, and zero hidden/SECRET tokens.
 *   Authoritative GM resolutions live strictly in GM's private `scope: "user"` store.
 */

import * as PF1CONST from "../../const.mjs";
import { normalizeClassTag } from "../../engine/class-tags.ts";
import {
  evaluateSpellWeaponDelivery,
  evaluateSpontaneousConversion,
  evaluateWarpriestFervor,
  evaluateWitchHex,
  evaluateWizardOppositionSlotCost,
} from "../../combat-next/class-actions-engine.ts";
import {
  encodeElevationBound,
  evaluateReplayGeometryContainsToken,
  evaluateTokensOnSceneForGeometry,
} from "../../combat-next/aoe-geometry.ts";
import { evaluateActionConditionRestrictions } from "../../combat-next/conditions-next.ts";
import { evaluateAbilityStateExclusivity } from "../../rules/ability-type-amf.ts";
import {
  buildSpellChatCardViewModel,
  evaluatePsychicEmotionRestriction,
  resolveSpellCast,
  sanitizePublicSpellResolution,
} from "../../combat-next/spell-resolver.ts";
import {
  buildSpellTargetInputFromToken,
  getPublicTokenNameForPlayers,
} from "../../combat-next/target-defense-adapter.ts";
import {
  METAMAGIC_ADJUSTMENTS,
  ROD_MAX_SPELL_LEVEL,
  checkSpellPerfectionPrerequisites,
  classifyMetamagicRodItem,
  matchesMetamagicRodName,
  normalizeMetamagicKey as canonicalMetamagicKey,
  resolveMetamagic,
} from "../../engine/metamagic-resolver.ts";
import { getActorLockKey, withActorLock } from "../../ux-next/actor-lock.ts";
import {
  SPELL_NEXT_CARD_TEMPLATE,
  cacheGmSpellSnapshot,
  getLocalGmSessionId,
  hasActiveGM,
  requestPrePublicationSpellCapture,
} from "../../ux-next/foundry-bindings.ts";

const CANONICAL_FEAR_SPELLS = new Set([
  "cause fear",
  "fear",
  "scare",
  "phantasmal killer",
  "weird",
  "eyebite",
  "doom",
]);

const CANONICAL_CHARM_SPELLS = new Set([
  "charm person",
  "charm monster",
  "dominate person",
  "dominate monster",
  "suggestion",
]);

const CANONICAL_SPELL_CONDITIONS = Object.freeze({
  glitterdust: Object.freeze([{ conditionId: "blinded", label: "Blinded", applyOn: "fail", duration: "1 round/level" }]),
  grease: Object.freeze([{ conditionId: "prone", label: "Prone", applyOn: "fail" }]),
  "hold person": Object.freeze([{ conditionId: "paralyzed", label: "Paralyzed", applyOn: "fail", duration: "1 round/level" }]),
  "hold monster": Object.freeze([{ conditionId: "paralyzed", label: "Paralyzed", applyOn: "fail", duration: "1 round/level" }]),
  "cause fear": Object.freeze([
    { conditionId: "frightened", label: "Frightened", applyOn: "fail", duration: "1d4 rounds" },
    { conditionId: "shaken", label: "Shaken", applyOn: "pass", duration: "1 round" },
  ]),
  fear: Object.freeze([
    { conditionId: "panicked", label: "Panicked", applyOn: "fail", duration: "1 round/level" },
    { conditionId: "shaken", label: "Shaken", applyOn: "pass", duration: "1 round" },
  ]),
  slow: Object.freeze([{ conditionId: "staggered", label: "Staggered", applyOn: "fail", duration: "1 round/level" }]),
  "stinking cloud": Object.freeze([{ conditionId: "nauseated", label: "Nauseated", applyOn: "fail", duration: "1 round/level" }]),
  web: Object.freeze([{ conditionId: "entangled", label: "Entangled", applyOn: "fail" }]),
  "ray of exhaustion": Object.freeze([
    { conditionId: "exhausted", label: "Exhausted", applyOn: "fail", duration: "1 min/level" },
    { conditionId: "fatigued", label: "Fatigued", applyOn: "pass", duration: "1 min/level" },
  ]),
  "blindness/deafness": Object.freeze([{ conditionId: "blinded", label: "Blinded", applyOn: "fail" }]),
  sleep: Object.freeze([{ conditionId: "unconscious", label: "Unconscious", applyOn: "fail", duration: "1 min/level" }]),
  "deep slumber": Object.freeze([{ conditionId: "unconscious", label: "Unconscious", applyOn: "fail", duration: "1 min/level" }]),
  "color spray": Object.freeze([
    { conditionId: "unconscious", label: "Unconscious", applyOn: "fail" },
    { conditionId: "blinded", label: "Blinded", applyOn: "fail" },
    { conditionId: "stunned", label: "Stunned", applyOn: "fail" },
  ]),
  daze: Object.freeze([{ conditionId: "dazed", label: "Dazed", applyOn: "fail", duration: "1 round" }]),
  "daze monster": Object.freeze([{ conditionId: "dazed", label: "Dazed", applyOn: "fail", duration: "1 round" }]),
  confusion: Object.freeze([{ conditionId: "confused", label: "Confused", applyOn: "fail", duration: "1 round/level" }]),
  entangle: Object.freeze([{ conditionId: "entangled", label: "Entangled", applyOn: "fail", duration: "1 min/level" }]),
});

const TEMPLATE_TYPE_MAP = Object.freeze({
  circle: "burst",
  burst: "burst",
  spread: "burst",
  emanation: "emanation",
  cone: "cone",
  ray: "line",
  line: "line",
  rect: "rect",
  rectangle: "rect",
});

function normalizeMetamagicKey(raw) {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+spell$/i, "")
    .replaceAll(/[^a-z0-9]+/g, "");
}

function getPrimarySpellAction(spell, actionId = null) {
  if (!spell) return null;
  const actions = spell.actions ?? spell.system?.actions;
  if (actionId && actions) {
    if (typeof actions.get === "function") {
      const matched = actions.get(actionId);
      if (matched && typeof matched === "object") return matched;
    }
    else if (Array.isArray(actions)) {
      const matched = actions.find((a) => a?.id === actionId || a?._id === actionId);
      if (matched && typeof matched === "object") return matched;
    }
    else if (typeof actions === "object" && actions[actionId] && typeof actions[actionId] === "object") {
      return actions[actionId];
    }
  }
  if (spell.defaultAction && typeof spell.defaultAction === "object") {
    return spell.defaultAction;
  }
  if (!actions) return null;
  if (typeof actions.values === "function") {
    for (const a of actions.values()) return a;
  }
  if (Array.isArray(actions)) return actions[0] ?? null;
  if (typeof actions === "object") {
    const first = Object.values(actions)[0];
    return first && typeof first === "object" ? first : null;
  }
  return null;
}

/**
 * Non-deprecated PF1 v12 provenance-first spellcasting profile classification (Master Spec v2.5 L4.1):
 * - Reads `spell.system.profile` and owned `spellcasting` Item via `spell.system.getProfile()`
 *   (NEVER deprecated `spell.system.spellbook`, NEVER `slots.auto`).
 * - Priority:
 *   1. Explicit boolean `flags["pf1-next"].isSpellLike` or `profile.isSpellLike`
 *   2. Verified owned-class provenance (`flags["pf1-next"].sourceClassId` or matching `cls.system.tag`)
 *   3. Ambiguous unmarked `_hd`/`sl` guard beside a matching untagged casting class
 *   4. Unambiguous legacy SLA ID (`sl`/`spelllike`/`_hd`) fallback
 * - Keeps `isStatExempt` and `isAlchemyExtract` completely independent of `isSpellLike`.
 *
 * @param spell
 * @param actor
 */
export function classifySpellProfile(spell, actor) {
  const rawProfileId = typeof spell?.system?.profile === "string"
    ? spell.system.profile.trim()
    : "";
  const allItems = Array.from(actor?.items ?? []);
  const spellcastingItems = allItems.filter((i) => i?.type === "spellcasting");

  let profileItem = null;
  if (typeof spell?.system?.getProfile === "function") {
    try {
      const resolved = spell.system.getProfile();
      if (resolved && typeof resolved === "object") {
        profileItem = resolved;
      }
    }
    catch {
      profileItem = null;
    }
  }
  if (!profileItem && rawProfileId) {
    profileItem = spellcastingItems.find(
      (i) => i.id === rawProfileId || i._id === rawProfileId || i.system?.identifier === rawProfileId || i.system?.tag === rawProfileId,
    ) ?? null;
  }
  if (!profileItem && !rawProfileId) {
    profileItem = spellcastingItems[0] ?? null;
  }

  const profileSys = profileItem?.system ?? null;
  const profileId = rawProfileId || String(profileSys?.identifier ?? "").trim();

  // 1. Explicit boolean SLA metadata wins first
  const spellExplicit = spell?.flags?.["pf1-next"]?.isSpellLike;
  const profileFlagExplicit = profileItem?.flags?.["pf1-next"]?.isSpellLike;
  const profileSysExplicit = profileSys?.isSpellLike;

  let isSpellLike = null;
  if (spellExplicit === true || profileFlagExplicit === true || profileSysExplicit === true) {
    isSpellLike = true;
  }
  else if (spellExplicit === false || profileFlagExplicit === false || profileSysExplicit === false) {
    isSpellLike = false;
  }

  const ownedClasses = allItems.filter((i) => i?.type === "class");

  // 2. Verified owned-class provenance wins next
  if (isSpellLike === null) {
    const sourceClassId = String(profileItem?.flags?.["pf1-next"]?.sourceClassId ?? "").trim();
    const hasSourceClass = Boolean(
      sourceClassId && ownedClasses.some((cls) => String(cls.id ?? cls._id ?? "") === sourceClassId),
    );
    const profileClassTag = String(profileSys?.class ?? "").trim();
    const hasTaggedCastingClass = Boolean(
      profileClassTag
      && profileClassTag !== "_hd"
      && ownedClasses.some((cls) => cls.system?.tag === profileClassTag && Boolean(cls.system?.casting?.type)),
    );
    if (hasSourceClass || hasTaggedCastingClass) {
      isSpellLike = false;
    }
  }

  // 3. Ambiguous unmarked `_hd`/`sl` guard beside a matching untagged casting class
  let requiresExplicitClassification = false;
  let ambiguityReason = null;
  const looksLikeLegacySla = profileId === "sl" || profileId === "spelllike" || profileSys?.class === "_hd";
  if (isSpellLike === null && looksLikeLegacySla) {
    const profileType = String(profileSys?.type ?? profileSys?.spellPreparationMode ?? "prepared").trim().toLowerCase();
    const profileKind = String(profileSys?.kind ?? "arcane").trim().toLowerCase();
    const matchingUntaggedClass = ownedClasses.find((cls) => {
      const clsTag = String(cls.system?.tag ?? "").trim();
      const clsCastType = String(cls.system?.casting?.type ?? "").trim().toLowerCase();
      const clsCastKind = String(cls.system?.casting?.spells ?? "arcane").trim().toLowerCase();
      return !clsTag && Boolean(clsCastType) && clsCastType === profileType && clsCastKind === profileKind;
    });
    if (matchingUntaggedClass) {
      requiresExplicitClassification = true;
      ambiguityReason = `Ambiguous unmarked _hd/sl spellcasting profile "${profileItem?.name ?? profileId}" beside untagged casting class "${matchingUntaggedClass.name}"; set flags.pf1-next.isSpellLike explicitly before casting.`;
    }
    else {
      // 4. Unambiguous legacy SLA ID / _hd fallback
      isSpellLike = true;
    }
  }
  else if (isSpellLike === null) {
    isSpellLike = false;
  }

  const kind = String(profileSys?.kind ?? "").trim().toLowerCase();
  const isAlchemyExtract = kind === "alchemy";
  const abilityKey = String(profileSys?.ability ?? "").trim().toLowerCase();
  const rawAbilityTotal = abilityKey ? actor?.system?.abilities?.[abilityKey]?.total : undefined;
  const abilityTotal = typeof rawAbilityTotal === "number" && Number.isFinite(rawAbilityTotal)
    ? rawAbilityTotal
    : null;
  const isStatExempt = isSpellLike === true
    || profileSys?.noAbilityLimit === true
    || !abilityKey
    || abilityTotal === null;

  return {
    profileId,
    profileItem,
    isSpellLike,
    requiresExplicitClassification,
    ambiguityReason,
    isAlchemyExtract,
    isStatExempt,
    kind,
    abilityKey,
    abilityTotal,
  };
}

/**
 * Canonical PF1e SLA frequency bucket classifier (CRB p. 221; `ability_types.py`).
 * Distinguishes `constant`, `at-will`, `per-day`, `per-week`, `per-month`, and `per-year`
 * SLAs so limited-use 0-level SLAs are NEVER treated as infinite At-Will and weekly/yearly
 * SLAs are never recharged on daily rest.
 *
 * @param spell
 * @param isSpellLike
 */
export function classifySlaFrequency(spell, isSpellLike = false) {
  const rawFlag = String(spell?.flags?.["pf1-next"]?.slaFrequency ?? "").trim().toLowerCase();
  const rawPer = String(spell?.system?.uses?.per ?? "").trim().toLowerCase();
  const rawVal = spell?.system?.uses?.value;
  const rawMax = spell?.system?.uses?.max;
  const usesValue = typeof rawVal === "number" && Number.isFinite(rawVal) ? Math.max(0, Math.floor(rawVal)) : null;
  const usesMax = typeof rawMax === "number" && Number.isFinite(rawMax) ? Math.max(0, Math.floor(rawMax)) : null;
  const atWillFlag = spell?.system?.atWill;

  const normalizeBucket = (token) => {
    const clean = String(token ?? "").trim().toLowerCase().replaceAll(/[\s_]+/g, "-");
    if (!clean) return null;
    if (clean === "constant" || clean === "const") return "constant";
    if (clean === "at-will" || clean === "atwill" || clean === "unlimited") return "at-will";
    if (clean === "day" || clean === "daily" || clean === "per-day" || clean === "charges") return "per-day";
    if (clean === "week" || clean === "weekly" || clean === "per-week") return "per-week";
    if (clean === "month" || clean === "monthly" || clean === "per-month") return "per-month";
    if (clean === "year" || clean === "yearly" || clean === "per-year") return "per-year";
    return null;
  };

  let bucket = normalizeBucket(rawFlag) ?? normalizeBucket(rawPer);
  if (!bucket && isSpellLike) {
    if (atWillFlag === true && !(usesMax !== null && usesMax > 0)) {
      bucket = "at-will";
    }
    else if (usesMax !== null && usesMax > 0) {
      bucket = "per-day";
    }
  }

  const unlimited = bucket === "constant" || bucket === "at-will";
  const resetsOnDailyRest = bucket === "per-day";
  return {
    bucket,
    unlimited,
    usesValue,
    usesMax,
    resetsOnDailyRest,
  };
}

function normalizeSpellNameExact(raw) {
  return String(raw ?? "").trim().toLowerCase().replaceAll(/\s+/g, " ");
}

function extractActorOwnedMetamagicFeats(actor) {
  const out = [];
  const seen = new Set();
  for (const item of Array.from(actor?.items ?? [])) {
    if (!item || typeof item !== "object") continue;
    if (String(item.type ?? "").toLowerCase() !== "feat") continue;
    if (item.system?.disabled === true || item.isActive === false) continue;
    const key = canonicalMetamagicKey(String(item.name ?? ""));
    if (key && key in METAMAGIC_ADJUSTMENTS && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

function extractActorOwnedRods(actor) {
  const out = [];
  for (const item of Array.from(actor?.items ?? [])) {
    if (!item || typeof item !== "object") continue;
    const itemType = String(item.type ?? "").toLowerCase();
    if (itemType && !["equipment", "loot", "consumable", "weapon"].includes(itemType)) continue;
    if (item.system?.disabled === true || item.isActive === false) continue;
    const classified = classifyMetamagicRodItem(String(item.name ?? ""));
    if (!classified.isRod || !classified.metamagicKey) continue;
    const rawUses = item.system?.uses?.value ?? item.system?.uses?.max;
    const chargesRemaining = typeof rawUses === "number" && Number.isFinite(rawUses)
      ? Math.max(0, Math.floor(rawUses))
      : 3;
    out.push({
      id: String(item.id ?? item._id ?? ""),
      name: String(item.name ?? ""),
      metamagic: classified.metamagicKey,
      tier: classified.tier,
      chargesRemaining,
    });
  }
  return out;
}

function actorHasExactSpellMetamagicTrait(actor, spellName, traitPattern) {
  const targetSpell = normalizeSpellNameExact(spellName);
  if (!targetSpell) return false;
  for (const item of Array.from(actor?.items ?? [])) {
    if (!item || typeof item !== "object") continue;
    const itemType = String(item.type ?? "").toLowerCase();
    if (itemType !== "feat" && itemType !== "trait") continue;
    if (item.system?.disabled === true || item.isActive === false) continue;
    const name = String(item.name ?? "").trim();
    if (!traitPattern.test(name)) continue;
    const flagSpell = item.flags?.["pf1-next"]?.choices?.spell ?? item.flags?.["pf1-next"]?.spellName;
    if (typeof flagSpell === "string" && normalizeSpellNameExact(flagSpell) === targetSpell) {
      return true;
    }
    const paren = /\(([^)]+)\)/.exec(name);
    if (paren && normalizeSpellNameExact(paren[1]) === targetSpell) {
      return true;
    }
  }
  return false;
}

function extractActorSpellPerfection(actor, spellName) {
  const targetSpell = normalizeSpellNameExact(spellName);
  if (!targetSpell) return null;
  const ownedMetamagicFeats = extractActorOwnedMetamagicFeats(actor);
  const rawSpellcraft = actor?.system?.skills?.spl?.rank
    ?? actor?.system?.skills?.spellcraft?.rank
    ?? 0;
  const spellcraftRanks = Number.isFinite(Number(rawSpellcraft)) ? Math.max(0, Math.floor(Number(rawSpellcraft))) : 0;

  for (const item of Array.from(actor?.items ?? [])) {
    if (!item || typeof item !== "object") continue;
    if (String(item.type ?? "").toLowerCase() !== "feat") continue;
    if (item.system?.disabled === true || item.isActive === false) continue;
    const name = String(item.name ?? "").trim();
    if (!/^spell\s+perfection\b/i.test(name)) continue;
    const flagSpell = item.flags?.["pf1-next"]?.spellPerfectionSpell
      ?? item.flags?.["pf1-next"]?.choices?.spell;
    const paren = /\(([^)]+)\)/.exec(name);
    const boundSpell = String(flagSpell ?? paren?.[1] ?? "").trim();
    if (!boundSpell) continue;
    if (normalizeSpellNameExact(boundSpell) !== targetSpell) continue;
    const prereq = checkSpellPerfectionPrerequisites({ spellcraftRanks, ownedMetamagicFeats });
    return {
      spellName: boundSpell,
      spellcraftRanks,
      ownedMetamagicFeats,
      eligible: prereq.eligible,
    };
  }
  return null;
}

function computeMaxCastableSpellLevel(spellbookInfo) {
  let maxLvl = -1;
  const profileLevels = spellbookInfo?.profileItem?.system?.levels;
  if (profileLevels && typeof profileLevels === "object") {
    for (const [k, v] of Object.entries(profileLevels)) {
      const lvl = Number.parseInt(k, 10);
      if (!Number.isInteger(lvl) || lvl < 0 || lvl > 9) continue;
      const cap = Number(v?.max ?? v?.base ?? v?.value ?? 0);
      if (Number.isFinite(cap) && cap > 0 && lvl > maxLvl) maxLvl = lvl;
    }
  }
  const legacySpells = spellbookInfo?.legacyBook?.spells;
  if (legacySpells && typeof legacySpells === "object") {
    for (const [k, v] of Object.entries(legacySpells)) {
      const m = /^(?:spell)?(\d)$/.exec(k);
      if (!m) continue;
      const lvl = Number.parseInt(m[1], 10);
      const cap = Number(v?.max ?? v?.base ?? v?.value ?? 0);
      if (Number.isFinite(cap) && cap > 0 && lvl > maxLvl) maxLvl = lvl;
    }
  }
  return maxLvl >= 0 ? maxLvl : null;
}

function hasConfiguredSpellSlotLevels(spellbookInfo) {
  const profileLevels = spellbookInfo?.profileItem?.system?.levels;
  if (profileLevels && typeof profileLevels === "object" && Object.keys(profileLevels).length > 0) {
    return true;
  }
  const legacySpells = spellbookInfo?.legacyBook?.spells;
  if (legacySpells && typeof legacySpells === "object" && Object.keys(legacySpells).length > 0) {
    return true;
  }
  return false;
}

function mapActionToBaseCastingTime(action, spell) {
  const rawType = String(
    action?.activation?.type
    ?? spell?.system?.activation?.type
    ?? "standard",
  ).trim().toLowerCase();
  if (rawType === "swift") return "swift";
  if (rawType === "immediate") return "immediate";
  if (rawType === "standard" || rawType === "") return "standard";
  const cost = Number(action?.activation?.cost ?? spell?.system?.activation?.cost ?? 1);
  if (rawType === "full" || rawType === "full-round" || rawType === "round") {
    return Number.isFinite(cost) && cost > 1 ? "longer" : "full-round";
  }
  if (rawType === "minute" || rawType === "hour" || rawType === "day" || rawType === "special" || rawType === "longer") {
    return "longer";
  }
  return "standard";
}

function resolveSpellbookInfo(actor, spell) {
  const classification = classifySpellProfile(spell, actor);
  const bookId = classification.profileId || String(spell?.system?.profile ?? "primary");
  const books = actor?.system?.attributes?.spells?.spellbooks ?? {};
  const legacyBook = books[bookId] ?? books.primary ?? Object.values(books)[0] ?? null;
  const matchingProfileItem = classification.profileItem;

  const isSpontaneous = Boolean(
    matchingProfileItem?.system?.spontaneous
    ?? legacyBook?.spontaneous
    ?? (String(matchingProfileItem?.system?.type ?? matchingProfileItem?.system?.spellPreparationMode ?? legacyBook?.spellPreparationMode ?? "").toLowerCase() === "spontaneous"),
  );
  const usesSpellPoints = Boolean(
    matchingProfileItem?.system?.spellPoints?.enabled
    ?? legacyBook?.spellPoints?.enabled,
  );
  // CRB p. 221: Unspecified SLA save DC ability defaults to Charisma (`"cha"`), not Intelligence.
  const defaultAbility = classification.isSpellLike ? "cha" : "int";
  const rawProfileAbility = String(matchingProfileItem?.system?.ability ?? "").trim();
  const rawLegacyAbility = String(legacyBook?.ability ?? "").trim();
  const abilityKey = (rawProfileAbility || rawLegacyAbility || defaultAbility).toLowerCase();
  const castingStatMod = Math.trunc(Number(actor?.system?.abilities?.[abilityKey]?.mod ?? 0) || 0);
  const rawAbilityTotal = actor?.system?.abilities?.[abilityKey]?.total;
  const castingAbilityTotal = typeof rawAbilityTotal === "number" && Number.isFinite(rawAbilityTotal)
    ? rawAbilityTotal
    : null;
  // CRB p. 221: Unspecified SLA caster level defaults to monster Hit Dice (`hd.total`), not `details.level.value`.
  const slaHdFallback = actor?.system?.attributes?.hd?.total
    ?? actor?.system?.details?.hd?.total
    ?? actor?.system?.details?.level?.value
    ?? 1;
  const casterLevel = Math.max(
    1,
    Math.floor(Number(
      spell?.casterLevel
      ?? matchingProfileItem?.system?.cl?.total
      ?? legacyBook?.cl?.total
      ?? (classification.isSpellLike ? slaHdFallback : actor?.system?.details?.level?.value)
      ?? 1,
    ) || 1),
  );

  const kind = classification.kind
    || String(legacyBook?.kind ?? legacyBook?.spellcastingType ?? "").trim().toLowerCase()
    || "arcane";
  const asfEnabled = !classification.isSpellLike
    && (matchingProfileItem?.system?.asf?.enabled ?? legacyBook?.arcaneSpellFailure ?? (kind === "arcane"));
  const rawAsfTotal = asfEnabled
    ? Number(matchingProfileItem?.system?.asf?.total ?? actor?.system?.asf?.total ?? actor?.system?.asf?.base ?? 0)
    : 0;
  const asfTotal = Number.isFinite(rawAsfTotal) && rawAsfTotal > 0 ? Math.min(100, Math.trunc(rawAsfTotal)) : 0;

  // Spell Penetration / Greater Spell Penetration / Elven Magic / Spell Perfection 2x (APG p. 170):
  // Read v12 profileItem FIRST, filter items strictly by item.type, sum distinct sources cleanly,
  // and double FEAT bonuses ONLY under Spell Perfection (NEVER racial Elven Magic!).
  const profileSpRaw = matchingProfileItem?.system?.cl?.spellPenetration
    ?? legacyBook?.cl?.spellPenetration
    ?? 0;
  const baseProfileSp = Math.trunc(Number(profileSpRaw) || 0);
  const spAlreadyFolded = matchingProfileItem?.flags?.["pf1-next"]?.spIncludesFeats === true;
  const spellPerfection = extractActorSpellPerfection(actor, spell?.name ?? "");
  const spellPerfectionActive = Boolean(spellPerfection?.eligible);

  let featSpBonus = 0;
  let racialSpBonus = 0;
  let itemSpBonus = 0;
  const items = Array.from(actor?.items ?? []);
  let hasSp = false;
  let hasGsp = false;
  let hasElvenMagic = false;
  let hasArchmagiRobe = false;

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (item.system?.disabled === true || item.isActive === false) continue;
    const itemType = String(item.type ?? "").toLowerCase();
    const subType = String(item.system?.subType ?? "").toLowerCase();
    const itemName = String(item.name ?? "").trim();

    if (itemType === "feat" && subType !== "racial" && subType !== "trait") {
      if (!hasSp && /^spell\s+penetration$/i.test(itemName)) {
        hasSp = true;
        featSpBonus += 2;
      }
      else if (!hasGsp && /^greater\s+spell\s+penetration$/i.test(itemName)) {
        hasGsp = true;
        featSpBonus += 2;
      }
    }
    if (
      !hasElvenMagic
      && (itemType === "race" || itemType === "trait" || (itemType === "feat" && (subType === "racial" || subType === "trait" || subType === "")))
      && /\belven\s+magic\b/i.test(itemName)
    ) {
      hasElvenMagic = true;
      racialSpBonus += 2;
    }
    if (
      !hasArchmagiRobe
      && itemType === "equipment"
      && item.system?.equipped !== false
      && /\brobe\s+of\s+the\s+archmagi\b/i.test(itemName)
    ) {
      hasArchmagiRobe = true;
      itemSpBonus += 2;
    }
  }

  const effectiveFeatSp = spellPerfectionActive ? featSpBonus * 2 : featSpBonus;
  const spellPenetrationBonus = spAlreadyFolded
    ? baseProfileSp + (spellPerfectionActive ? featSpBonus : 0)
    : baseProfileSp + effectiveFeatSp + racialSpBonus + itemSpBonus;

  return {
    bookId,
    legacyBook,
    profileItem: matchingProfileItem,
    classification,
    isSpellLike: classification.isSpellLike,
    isAlchemyExtract: classification.isAlchemyExtract,
    isStatExempt: classification.isStatExempt,
    kind,
    asfTotal,
    isSpontaneous,
    usesSpellPoints,
    abilityKey,
    castingStatMod,
    castingAbilityTotal,
    casterLevel,
    spellPenetrationBonus,
    spellPerfection,
    spellPerfectionActive,
  };
}

function getSlotEntryForLevel(spellbookInfo, level) {
  const lvl = Math.max(0, Math.min(9, Math.floor(Number(level) || 0)));
  if (spellbookInfo.profileItem?.system?.levels?.[String(lvl)]) {
    return {
      sourceType: "item",
      doc: spellbookInfo.profileItem,
      path: `system.levels.${lvl}.value`,
      entry: spellbookInfo.profileItem.system.levels[String(lvl)],
    };
  }
  const spellsObj = spellbookInfo.legacyBook?.spells;
  if (spellsObj?.[`spell${lvl}`]) {
    return {
      sourceType: "actor",
      doc: null,
      path: `system.attributes.spells.spellbooks.${spellbookInfo.bookId}.spells.spell${lvl}.value`,
      entry: spellsObj[`spell${lvl}`],
    };
  }
  if (spellsObj?.[String(lvl)]) {
    return {
      sourceType: "actor",
      doc: null,
      path: `system.attributes.spells.spellbooks.${spellbookInfo.bookId}.spells.${lvl}.value`,
      entry: spellsObj[String(lvl)],
    };
  }
  return null;
}

function normalizeSaveType(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "fort" || s === "fortitude") return "fort";
  if (s === "ref" || s === "reflex") return "ref";
  if (s === "will" || s === "willpower") return "will";
  return null;
}

function inferSaveEffect(saveDesc, hasDamage) {
  const s = String(saveDesc ?? "").trim().toLowerCase();
  if (!s) return hasDamage ? "half" : "negates";
  if (s.includes("half")) return "half";
  if (s.includes("partial")) return "partial";
  if (s.includes("negate") || s.includes("disbelief")) return "negates";
  if (s.includes("none")) return "none";
  return hasDamage ? "half" : "negates";
}

function reduceNestedMathCalls(input) {
  let out = String(input ?? "");
  const evalSimpleExpr = (expr) => {
    const trimmed = String(expr ?? "").trim();
    if (!/^[0-9+\-*/().\s]+$/.test(trimmed)) return null;
    try {
      const v = new Function(`"use strict"; return (${trimmed});`)();
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    }
    catch {
      return null;
    }
  };
  for (let pass = 0; pass < 6; pass += 1) {
    const before = out;
    // Reduce inner plain arithmetic parenthesized groups like `(11 - 3)` -> `8` (skipping function calls)
    out = out.replaceAll(/(?<![a-zA-Z0-9_])\(\s*([0-9+\-*/.\s]+)\s*\)/g, (m, inner) => {
      const v = evalSimpleExpr(inner);
      return v === null ? m : String(v);
    });
    out = out.replaceAll(/\bfloor\s*\(\s*([^()]+)\s*\)/gi, (m, inner) => {
      const v = evalSimpleExpr(inner);
      return v === null ? m : String(Math.floor(v));
    });
    out = out.replaceAll(/\bceil\s*\(\s*([^()]+)\s*\)/gi, (m, inner) => {
      const v = evalSimpleExpr(inner);
      return v === null ? m : String(Math.ceil(v));
    });
    out = out.replaceAll(/\bmin\s*\(\s*([^(),]+)\s*,\s*([^(),]+)\s*\)/gi, (m, a, b) => {
      const av = evalSimpleExpr(a);
      const bv = evalSimpleExpr(b);
      return av !== null && bv !== null ? String(Math.min(av, bv)) : m;
    });
    out = out.replaceAll(/\bmax\s*\(\s*([^(),]+)\s*,\s*([^(),]+)\s*\)/gi, (m, a, b) => {
      const av = evalSimpleExpr(a);
      const bv = evalSimpleExpr(b);
      return av !== null && bv !== null ? String(Math.max(av, bv)) : m;
    });
    out = out.replaceAll(/\bclamp\s*\(\s*([^(),]+)\s*,\s*([^(),]+)\s*,\s*([^(),]+)\s*\)/gi, (m, vRaw, loRaw, hiRaw) => {
      const v = evalSimpleExpr(vRaw);
      const lo = evalSimpleExpr(loRaw);
      const hi = evalSimpleExpr(hiRaw);
      return v !== null && lo !== null && hi !== null ? String(Math.max(lo, Math.min(hi, v))) : m;
    });
    if (out === before) break;
  }
  return out;
}

function resolveSimpleFormulaValue(formula, rollData) {
  if (typeof formula === "number" && Number.isFinite(formula)) return formula;
  const raw = String(formula ?? "").trim();
  if (!raw) return 0;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const cl = Number(rollData?.cl ?? rollData?.item?.cl ?? 1) || 1;
  const sl = Number(rollData?.sl ?? rollData?.item?.level ?? 0) || 0;
  const replaced = reduceNestedMathCalls(
    raw
      .replaceAll(/@cl\b/gi, String(cl))
      .replaceAll(/@sl\b/gi, String(sl))
      .replaceAll(/@item\.level\b/gi, String(sl)),
  );
  if (/^[0-9+\-*/().\s]+$/.test(replaced)) {
    try {
      const val = new Function(`"use strict"; return (${replaced});`)();
      if (typeof val === "number" && Number.isFinite(val)) return val;
    }
    catch {
      return 0;
    }
  }
  return 0;
}

function substituteFormulaVars(formula, casterLevel, spellLevel, castingStatMod) {
  let out = String(formula ?? "").trim();
  if (!out) return "";
  out = out
    .replaceAll(/@cl\b/gi, String(casterLevel))
    .replaceAll(/@item\.cl\b/gi, String(casterLevel))
    .replaceAll(/@sl\b/gi, String(spellLevel))
    .replaceAll(/@item\.level\b/gi, String(spellLevel))
    .replaceAll(/@ablMod\b/gi, String(castingStatMod));

  // Iteratively evaluate nested `floor()`, `ceil()`, `min()`, `max()`, and `clamp()` wrappers
  // so real compendium expressions like `(min(5, floor(@cl / 2)))d6` reduce cleanly to `5d6`!
  out = reduceNestedMathCalls(out);
  out = out.replaceAll(/\((\d+)\)(?=d\d+)/gi, "$1");
  // Evaluate pure numeric expressions (e.g. Heal's `min(150, @cl * 10)` -> `120`) without dice terms.
  if (!/d\d+/i.test(out) && /^[0-9+\-*/().\s]+$/.test(out)) {
    try {
      const val = new Function(`"use strict"; return (${out});`)();
      if (typeof val === "number" && Number.isFinite(val)) {
        out = String(Math.floor(val));
      }
    }
    catch {
      // Keep reduced formula as-is
    }
  }
  return out;
}

/**
 * Balanced-parenthesis Intensified Spell AST scaler (APG p. 163):
 * Increases the maximum number of damage dice by +5 ONLY inside dice-count
 * expressions directly preceding `d<sides>` (e.g. `(min(5, floor(@cl / 2)))d6`,
 * `min(10, @cl)d6`), NEVER bumping flat non-dice bonus caps like
 * *Cure Light Wounds* `1d8 + min(5, @cl)`.
 *
 * @param rawFormula
 */
export function applyIntensifiedCapIncrease(rawFormula) {
  const src = String(rawFormula ?? "");
  if (!src) return src;

  const bumpMinCall = (expr) => {
    // Parse top-level `min(argA, argB)` using balanced parentheses
    const m = /^(\s*)min\s*\(([\s\S]*)\)(\s*)$/i.exec(expr);
    if (!m) {
      // Unwrap outer parentheses around `min(...)`
      const inner = /^(\s*)\(([\s\S]*)\)(\s*)$/.exec(expr);
      if (inner) {
        return `${inner[1]}(${bumpMinCall(inner[2])})${inner[3]}`;
      }
      return expr;
    }
    const body = m[2];
    let depth = 0;
    let commaIdx = -1;
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      else if (ch === "," && depth === 0) {
        commaIdx = i;
        break;
      }
    }
    if (commaIdx === -1) return expr;
    const lhs = body.slice(0, commaIdx).trim();
    const rhs = body.slice(commaIdx + 1).trim();
    if (/^\d+$/.test(lhs)) {
      const cap = Number.parseInt(lhs, 10);
      return `${m[1]}min(${cap + 5}, ${rhs})${m[3]}`;
    }
    if (/^\d+$/.test(rhs)) {
      const cap = Number.parseInt(rhs, 10);
      return `${m[1]}min(${lhs}, ${cap + 5})${m[3]}`;
    }
    return expr;
  };

  // Scan every `d<sides>` token and locate its immediately preceding dice-count coefficient.
  const diceRe = /d\d+/gi;
  let result = "";
  let cursor = 0;
  let match;
  while ((match = diceRe.exec(src)) !== null) {
    const diceStart = match.index;
    let coeffEnd = diceStart;
    while (coeffEnd > cursor && /\s/.test(src[coeffEnd - 1])) coeffEnd -= 1;
    if (coeffEnd <= cursor || src[coeffEnd - 1] !== ")") {
      continue;
    }
    // Walk backward across balanced parentheses to find the start of the dice-count expression
    let depth = 0;
    let coeffStart = coeffEnd - 1;
    while (coeffStart >= cursor) {
      const ch = src[coeffStart];
      if (ch === ")") depth += 1;
      else if (ch === "(") {
        depth -= 1;
        if (depth === 0) break;
      }
      coeffStart -= 1;
    }
    if (depth !== 0) continue;
    // Include leading `min` identifier if this was `min(...)d6` without outer parens
    let identStart = coeffStart;
    while (identStart > cursor && /[a-zA-Z_]/.test(src[identStart - 1])) {
      identStart -= 1;
    }
    const prefixIdent = src.slice(identStart, coeffStart).toLowerCase();
    const exprStart = prefixIdent === "min" ? identStart : coeffStart;
    const coeffExpr = src.slice(exprStart, coeffEnd);
    const bumped = bumpMinCall(coeffExpr);
    result += src.slice(cursor, exprStart) + bumped;
    cursor = coeffEnd;
  }
  result += src.slice(cursor);
  return result;
}

function parseDamagePartsFromAction(action, casterLevel, spellLevel, castingStatMod, { isIntensified = false } = {}) {
  const rawParts = action?.damage?.parts;
  if (!Array.isArray(rawParts) || rawParts.length === 0) return [];
  const specs = [];
  for (const part of rawParts) {
    if (!part) continue;
    const rawFormulaBase = Array.isArray(part) ? part[0] : (part.formula ?? "");
    const rawFormula = isIntensified ? applyIntensifiedCapIncrease(rawFormulaBase) : rawFormulaBase;
    const formula = substituteFormulaVars(rawFormula, casterLevel, spellLevel, castingStatMod);
    if (!formula) continue;
    let damageType = "untyped";
    if (Array.isArray(part)) {
      const rawType = part[1];
      if (typeof rawType === "string" && rawType.trim()) damageType = rawType.trim().toLowerCase();
      else if (rawType && typeof rawType === "object" && Array.isArray(rawType.values) && rawType.values[0]) {
        damageType = String(rawType.values[0]).trim().toLowerCase();
      }
    }
    else if (part.types instanceof Set) {
      const first = Array.from(part.types)[0];
      if (first) damageType = String(first).trim().toLowerCase();
    }
    else if (Array.isArray(part.types) && part.types[0]) {
      damageType = String(part.types[0]).trim().toLowerCase();
    }
    else if (typeof part.damageType === "string" && part.damageType.trim()) {
      damageType = part.damageType.trim().toLowerCase();
    }
    else if (part.type && typeof part.type === "object" && Array.isArray(part.type.values) && part.type.values[0]) {
      damageType = String(part.type.values[0]).trim().toLowerCase();
    }
    specs.push({ formula, damageType });
  }
  return specs;
}

/**
 * Pure deterministic extractor that builds a complete PF1e spell casting profile from a live
 * Foundry Spell item, Actor, and any active PF1e-Next metamagic overlay.
 *
 * @param spell
 * @param actor
 * @param options
 */
export function extractSpellActionProfile(spell, actor, options = {}) {
  const spellbook = resolveSpellbookInfo(actor, spell);
  const action = getPrimarySpellAction(spell, options.actionId ?? null);
  const storedOverlay = options.useStoredOverlay === true
    ? (spell?.getFlag?.("pf1-next", "metamagicOverlay")
      ?? spell?.flags?.["pf1-next"]?.metamagicOverlay
      ?? null)
    : null;
  let overlay = options.pf1NextMetamagic ?? null;
  let strippedStoredRod = false;
  if (!overlay && storedOverlay) {
    strippedStoredRod = Boolean(storedOverlay.activeRodId || storedOverlay.activeRodName);
    overlay = {
      ...storedOverlay,
      activeRodId: null,
      activeRodName: null,
      activeRodMetamagicKey: null,
    };
  }

  const baseSpellLevel = Math.max(0, Math.min(9, Math.floor(Number(spell?.system?.level ?? 0) || 0)));
  // Prefer `appliedMetamagicKeys` when present (otherwise `appliedMetamagic`) so paired
  // `{ appliedMetamagic: ["Empower Spell"], appliedMetamagicKeys: ["empower spell"] }`
  // are never concatenated into false duplicates while true duplicates inside one array ARE preserved!
  const rawMetaKeys = Array.isArray(overlay?.appliedMetamagicKeys) && overlay.appliedMetamagicKeys.length > 0
    ? [...overlay.appliedMetamagicKeys]
    : (Array.isArray(overlay?.appliedMetamagic) ? [...overlay.appliedMetamagic] : []);
  const metamagicKeys = new Set(rawMetaKeys.map(normalizeMetamagicKey).filter(Boolean));
  const canonicalAppliedList = Array.from(
    new Set(rawMetaKeys.map((k) => canonicalMetamagicKey(String(k ?? ""))).filter(Boolean)),
  );
  if (overlay?.activeRodMetamagicKey) {
    const explicitKey = normalizeMetamagicKey(overlay.activeRodMetamagicKey);
    if (explicitKey) metamagicKeys.add(explicitKey);
    const canonRodKey = canonicalMetamagicKey(String(overlay.activeRodMetamagicKey));
    if (canonRodKey && !canonicalAppliedList.includes(canonRodKey)) canonicalAppliedList.push(canonRodKey);
  }
  else if (overlay?.activeRodName) {
    const classifiedRod = classifyMetamagicRodItem(String(overlay.activeRodName));
    if (classifiedRod.isRod && classifiedRod.metamagicKey) {
      metamagicKeys.add(normalizeMetamagicKey(classifiedRod.metamagicKey));
      if (!canonicalAppliedList.includes(classifiedRod.metamagicKey)) {
        canonicalAppliedList.push(classifiedRod.metamagicKey);
      }
    }
    else {
      for (const candidate of ["empower", "maximize", "persistent", "selective", "quicken", "extend", "reach", "piercing", "dazing", "rime", "intensified", "heighten", "still", "silent"]) {
        if (matchesMetamagicRodName(String(overlay.activeRodName), candidate)) {
          metamagicKeys.add(candidate);
          const canon = canonicalMetamagicKey(candidate);
          if (canon && !canonicalAppliedList.includes(canon)) canonicalAppliedList.push(canon);
        }
      }
    }
  }

  // Recompute effectiveSlotLevel whenever a stored overlay stripped its Metamagic Rod
  // so subsequent casts NEVER inherit infinite free rod slot reductions!
  const baseCastingTime = mapActionToBaseCastingTime(action, spell);
  let recomputedStoredSlot = null;
  if (strippedStoredRod && canonicalAppliedList.length > 0) {
    const ownedFeats = extractActorOwnedMetamagicFeats(actor);
    const hasLineage = actorHasExactSpellMetamagicTrait(actor, spell?.name ?? "", /\bmagical\s+lineage\b/i);
    const hasWayang = actorHasExactSpellMetamagicTrait(actor, spell?.name ?? "", /\bwayang\s+spellhunter\b/i);
    const recomputed = resolveMetamagic({
      spellName: String(spell?.name ?? "Spell"),
      baseSpellLevel,
      appliedMetamagic: canonicalAppliedList,
      ...(Number.isInteger(overlay?.effectiveDcSpellLevel) && overlay.effectiveDcSpellLevel > baseSpellLevel
        ? { heightenTargetLevel: overlay.effectiveDcSpellLevel }
        : {}),
      ownedMetamagicFeats: ownedFeats,
      ownedRods: [],
      hasMagicalLineage: hasLineage,
      hasWayangSpellhunter: hasWayang,
      ...(spellbook.spellPerfectionActive && spellbook.spellPerfection
        ? { spellPerfection: spellbook.spellPerfection }
        : {}),
      maxCastableSpellLevel: computeMaxCastableSpellLevel(spellbook) ?? 9,
      ...(spellbook.castingAbilityTotal !== null && !spellbook.isStatExempt
        ? { castingAbilityScore: spellbook.castingAbilityTotal }
        : {}),
      isSpontaneousCaster: spellbook.isSpontaneous,
      baseCastingTime,
      isSpellLike: spellbook.isSpellLike,
      isAlchemyExtract: spellbook.isAlchemyExtract,
    });
    recomputedStoredSlot = recomputed.effectiveSlotLevel;
  }

  const rawEffectiveSlot = recomputedStoredSlot ?? overlay?.effectiveSlotLevel;
  const rawEffectiveSlotInvalid = rawEffectiveSlot !== undefined
    && (!Number.isInteger(rawEffectiveSlot) || rawEffectiveSlot < baseSpellLevel || rawEffectiveSlot > 9);
  const effectiveSlotLevel = Number.isInteger(rawEffectiveSlot)
    ? Math.max(0, Math.min(9, rawEffectiveSlot))
    : baseSpellLevel;
  const effectiveDcSpellLevel = Number.isInteger(overlay?.effectiveDcSpellLevel)
    ? Math.max(0, Math.min(9, overlay.effectiveDcSpellLevel))
    : baseSpellLevel;
  const slOffset = effectiveDcSpellLevel - baseSpellLevel;

  const isEmpowered = metamagicKeys.has("empower");
  const isMaximized = metamagicKeys.has("maximize");
  const isPersistent = metamagicKeys.has("persistent");
  const isSelective = metamagicKeys.has("selective");
  const isQuickened = metamagicKeys.has("quicken");
  const isExtended = metamagicKeys.has("extend");
  const isPiercing = metamagicKeys.has("piercing");
  const isIntensified = metamagicKeys.has("intensified");
  const isSilent = metamagicKeys.has("silent");

  const activeMetaLabels = [
    ...(Array.isArray(overlay?.appliedMetamagic) ? overlay.appliedMetamagic : []),
    ...(overlay?.activeRodName ? [String(overlay.activeRodName)] : []),
  ];
  const metamagicSummary = activeMetaLabels.length > 0 ? activeMetaLabels.join(", ") : null;

  const damageSpecs = parseDamagePartsFromAction(
    action,
    spellbook.casterLevel,
    effectiveDcSpellLevel,
    spellbook.castingStatMod,
    { isIntensified },
  );

  // Extract Save specification
  const rawSaveType = normalizeSaveType(action?.save?.type);
  let saveSpec = null;
  if (rawSaveType) {
    const saveDesc = String(action?.save?.description ?? "");
    const effect = inferSaveEffect(saveDesc, damageSpecs.length > 0);
    const harmless = Boolean(action?.save?.harmless || /\bharmless\b/i.test(saveDesc));
    let dc = 10 + effectiveDcSpellLevel + spellbook.castingStatMod;
    if (typeof action?.getDC === "function") {
      try {
        const baseActionRollData = typeof action.getRollData === "function"
          ? (action.getRollData() ?? {})
          : (typeof spell?.getRollData === "function" ? (spell.getRollData() ?? {}) : {});
        const nativeDc = Number(action.getDC({
          ...baseActionRollData,
          sl: effectiveDcSpellLevel,
          cl: spellbook.casterLevel,
          slOffset,
        }));
        if (Number.isFinite(nativeDc) && nativeDc > 0) {
          dc = nativeDc;
        }
      }
      catch {
        // Fallback to algebraic formula below
      }
    }
    else if (action?.save?.dc !== undefined && action?.save?.dc !== "") {
      const explicitOffset = resolveSimpleFormulaValue(action.save.dc, {
        cl: spellbook.casterLevel,
        sl: effectiveDcSpellLevel,
      });
      if (explicitOffset > 0 && explicitOffset < 10) {
        dc += Math.trunc(explicitOffset);
      }
      else if (explicitOffset >= 10) {
        dc = Math.trunc(explicitOffset) + slOffset;
      }
    }
    // Spell Perfection doubles Spell Focus / Greater Spell Focus DC bonuses for the perfected spell (APG p. 170)
    if (spellbook.spellPerfectionActive && spell?.system?.school) {
      const spellSchoolLower = String(spell.system.school).trim().toLowerCase();
      const schoolNames = {
        abj: "abjuration",
        con: "conjuration",
        div: "divination",
        enc: "enchantment",
        evo: "evocation",
        ill: "illusion",
        nec: "necromancy",
        trs: "transmutation",
      };
      const fullSchool = schoolNames[spellSchoolLower] ?? spellSchoolLower;
      let sfBonus = 0;
      for (const item of Array.from(actor?.items ?? [])) {
        if (!item || String(item.type ?? "").toLowerCase() !== "feat") continue;
        if (item.system?.disabled === true || item.isActive === false) continue;
        const n = String(item.name ?? "").trim().toLowerCase();
        if (
          (/^(?:greater\s+)?spell\s+focus\b/.test(n))
          && (n.includes(fullSchool) || n.includes(spellSchoolLower))
        ) {
          sfBonus += 1;
        }
      }
      if (sfBonus > 0) dc += sfBonus;
    }
    saveSpec = {
      type: rawSaveType,
      dc,
      effect,
      ...(harmless ? { harmless: true } : {}),
      ...(isPersistent ? { persistent: true } : {}),
    };
  }

  // Spell Resistance (Piercing Spell reduces effective target SR by 5 -> modeled as +5 SP check!)
  const sr = spell?.system?.sr !== false;
  const spellPenetrationBonus = spellbook.spellPenetrationBonus + (isPiercing ? 5 : 0);

  // Duration & instantaneous detection
  const durationUnits = String(action?.duration?.units ?? spell?.system?.duration?.units ?? "").trim().toLowerCase();
  const isInstantaneous = durationUnits === "" || durationUnits === "inst" || durationUnits === "instantaneous";
  const rawDurVal = resolveSimpleFormulaValue(
    action?.duration?.value ?? spell?.system?.duration?.value ?? 0,
    { cl: spellbook.casterLevel, sl: effectiveDcSpellLevel },
  );
  const mult = isExtended ? 2 : 1;
  let durationSeconds = null;
  if (!isInstantaneous && rawDurVal > 0) {
    if (durationUnits.startsWith("round") || durationUnits === "turn") durationSeconds = rawDurVal * 6 * mult;
    else if (durationUnits === "tenmin" || durationUnits === "10min") durationSeconds = rawDurVal * 600 * mult;
    else if (durationUnits.startsWith("min")) durationSeconds = rawDurVal * 60 * mult;
    else if (durationUnits.startsWith("hour")) durationSeconds = rawDurVal * 3_600 * mult;
    else if (durationUnits.startsWith("day")) durationSeconds = rawDurVal * 86_400 * mult;
  }

  // Area Template specification (v14 areaTemplate or legacy measureTemplate)
  const rawTemplate = action?.areaTemplate?.type
    ? action.areaTemplate
    : (action?.measureTemplate?.type ? action.measureTemplate : null);
  let templateSpec = null;
  if (rawTemplate?.type) {
    const distanceFt = Math.max(
      5,
      Math.floor(resolveSimpleFormulaValue(rawTemplate.size ?? 20, {
        cl: spellbook.casterLevel,
        sl: effectiveDcSpellLevel,
      }) || 20),
    );
    const normalizedType = TEMPLATE_TYPE_MAP[String(rawTemplate.type).toLowerCase()] ?? "burst";
    const rawTypeLower = String(rawTemplate.type).toLowerCase();
    const expansionLower = String(rawTemplate.expansion ?? "").toLowerCase()
      || (rawTypeLower === "spread" ? "spread" : (normalizedType === "emanation" ? "emanation" : "burst"));
    const rangeUnits = String(action?.range?.units ?? spell?.system?.range?.units ?? "").trim().toLowerCase();
    const selfOrigin = rawTemplate.selfOrigin === true
      || (
        rawTemplate.selfOrigin !== false
        && (
          normalizedType === "cone"
          || normalizedType === "line"
          || (normalizedType === "emanation" && (rangeUnits === "personal" || rangeUnits === "self"))
        )
      );
    templateSpec = {
      rawType: rawTypeLower,
      type: normalizedType,
      distanceFt,
      expansion: expansionLower,
      isSpread: rawTypeLower === "spread" || expansionLower === "spread",
      selfOrigin,
      color: rawTemplate.color ?? null,
      isInstantaneous,
    };
  }

  // Spell conditions (explicit PF1e-Next flag first, then canonical PF1e spell table)
  const explicitConditions = spell?.flags?.["pf1-next"]?.conditions;
  const canonicalKey = String(spell?.name ?? "").trim().toLowerCase();
  const conditions = Array.isArray(explicitConditions) && explicitConditions.length > 0
    ? explicitConditions
    : (CANONICAL_SPELL_CONDITIONS[canonicalKey] ?? []);

  const schoolRaw = String(spell?.system?.school ?? "").trim();
  const school = schoolRaw
    ? schoolRaw.charAt(0).toUpperCase() + schoolRaw.slice(1)
    : null;

  const casterIsNpc = String(actor?.type ?? "").toLowerCase() === "npc";
  const slaFrequency = classifySlaFrequency(spell, spellbook.isSpellLike);
  const isAtWill = spellbook.isSpellLike
    ? (slaFrequency.bucket ? slaFrequency.unlimited : (spell?.system?.atWill === true || (baseSpellLevel === 0 && spell?.system?.atWill !== false && !(slaFrequency.usesMax > 0))))
    : (spell?.system?.atWill === true || (baseSpellLevel === 0 && spell?.system?.atWill !== false));

  const descriptorSet = new Set();
  const rawDesc = spell?.system?.descriptors;
  if (rawDesc) {
    let entries = [];
    if (rawDesc instanceof Set) entries = Array.from(rawDesc);
    else if (Array.isArray(rawDesc)) entries = rawDesc;
    else if (rawDesc.total instanceof Set) entries = Array.from(rawDesc.total);
    else if (Array.isArray(rawDesc.value)) entries = rawDesc.value;
    for (const d of entries) {
      const clean = String(d ?? "").trim().toLowerCase();
      if (clean) descriptorSet.add(clean);
    }
  }
  if (CANONICAL_FEAR_SPELLS.has(canonicalKey)) {
    descriptorSet.add("fear");
    descriptorSet.add("mind-affecting");
  }
  if (CANONICAL_CHARM_SPELLS.has(canonicalKey)) {
    descriptorSet.add("charm");
    descriptorSet.add("mind-affecting");
  }
  if (canonicalKey === "sleep" || canonicalKey === "deep slumber") {
    descriptorSet.add("sleep");
    descriptorSet.add("mind-affecting");
  }
  if (canonicalKey === "daze" || canonicalKey === "daze monster" || canonicalKey === "confusion" || canonicalKey === "color spray") {
    descriptorSet.add("mind-affecting");
  }
  const casterAlignment = String(actor?.system?.details?.alignment ?? "").trim().toLowerCase();
  const casterIsEvil = /\bevil\b|^[lnc]e$/i.test(casterAlignment);
  const spellContext = {
    descriptors: Array.from(descriptorSet),
    casterIsEvil,
  };

  // Detect positive/negative energy polarity spells across ALL actionTypes (`heal`, `msak`, `rsak`, `spellsave`)
  // so Cure, Heal, Inflict, Harm (minHpFloor: 1), and Disrupt Undead (damage-undead-only) resolve RAW!
  const actionType = String(action?.actionType ?? "").trim().toLowerCase();
  let energyPolarity = "none";
  let minHpFloor;
  if (/\bdisrupt\s+undead\b/i.test(canonicalKey)) {
    energyPolarity = "damage-undead-only";
  }
  else if (
    /\b(?:inflict\s+(?:light|moderate|serious|critical)\s+wounds|mass\s+inflict|^harm$|^mass\s+harm$)\b/i.test(canonicalKey)
    || (actionType === "heal" && /\b(inflict|harm|negative)\b/i.test(canonicalKey))
  ) {
    energyPolarity = "harm-living-heal-undead";
    if (/^(?:mass\s+)?harm$/i.test(canonicalKey)) {
      minHpFloor = 1;
    }
  }
  else if (
    actionType === "heal"
    || /\b(?:cure\s+(?:light|moderate|serious|critical)\s+wounds|mass\s+cure|^heal$|^mass\s+heal$)\b/i.test(canonicalKey)
  ) {
    energyPolarity = "heal-living-harm-undead";
  }

  // Detect Area-of-Effect spells (for Swarm +50% AoE vulnerability & single-target immunity bypass)
  const rawAreaText = String(action?.area ?? spell?.system?.area ?? "").trim();
  const isAreaEffect = Boolean(templateSpec)
    || /\b(burst|spread|cone|line|emanation|cube|cylinder|radius|area|sphere|cloud)\b/i.test(rawAreaText);

  // Parse multi-ray / multi-missile `action.extraAttacks` (e.g. Scorching Ray, Magic Missile)
  const isMagicMissile = /^magic\s+missile$/i.test(canonicalKey);
  let extraProjectileCount = 0;
  const extraAttacks = action?.extraAttacks;
  if (extraAttacks && typeof extraAttacks === "object") {
    const formulaCountRaw = extraAttacks.formula?.count;
    if (formulaCountRaw !== undefined && formulaCountRaw !== null && String(formulaCountRaw).trim() !== "") {
      const evaluatedCount = resolveSimpleFormulaValue(formulaCountRaw, {
        cl: spellbook.casterLevel,
        sl: effectiveDcSpellLevel,
      });
      if (Number.isFinite(evaluatedCount) && evaluatedCount > 0) {
        extraProjectileCount += Math.floor(evaluatedCount);
      }
    }
    if (Array.isArray(extraAttacks.manual)) {
      extraProjectileCount += extraAttacks.manual.length;
    }
  }
  else if (isMagicMissile) {
    extraProjectileCount = Math.min(4, Math.max(0, Math.ceil(spellbook.casterLevel / 2) - 1));
  }
  const projectileCount = Math.max(1, 1 + extraProjectileCount);
  const critThreatMin = Math.max(2, Math.min(20, Math.trunc(Number(action?.ability?.critRange ?? 20) || 20)));
  const critMultiplier = Math.max(2, Math.trunc(Number(action?.ability?.critMult ?? 2) || 2));

  // Detect Spell Touch Attacks (`rsak` / `msak`, excluding auto-hit Magic Missile)
  const requiresTouchAttack = (actionType === "rsak" || actionType === "msak")
    && !isMagicMissile;
  const touchAttackKind = actionType === "msak" ? "melee-touch" : "ranged-touch";
  let touchAttackBonus = 0;
  if (requiresTouchAttack) {
    const bab = Math.trunc(Number(actor?.system?.attributes?.bab?.total ?? 0) || 0);
    const sizeMod = Math.trunc(Number(actor?.system?.attributes?.attack?.size ?? 0) || 0);
    const strMod = Math.trunc(Number(actor?.system?.abilities?.str?.mod ?? 0) || 0);
    const dexMod = Math.trunc(Number(actor?.system?.abilities?.dex?.mod ?? 0) || 0);
    const hasFinesse = Array.from(actor?.items ?? []).some(
      (i) => i?.system?.disabled !== true && /^weapon\s+finesse$/i.test(String(i?.name ?? "").trim()),
    );
    const ablMod = actionType === "msak" ? (hasFinesse ? Math.max(strMod, dexMod) : strMod) : dexMod;
    const extraBonus = Math.trunc(resolveSimpleFormulaValue(action?.attackBonus ?? 0, {
      cl: spellbook.casterLevel,
      sl: effectiveDcSpellLevel,
    }) || 0);
    touchAttackBonus = bab + ablMod + sizeMod + extraBonus;
  }

  let spellPointCost = 0;
  if (spellbook.usesSpellPoints && !isAtWill) {
    let resolvedCost = null;
    if (typeof spell?.getDefaultChargeCost === "function") {
      try {
        const baseRollData = typeof spell.getRollData === "function" ? (spell.getRollData() ?? {}) : {};
        const rollData = effectiveSlotLevel === baseSpellLevel
          ? baseRollData
          : {
              ...baseRollData,
              sl: effectiveSlotLevel,
              item: { ...baseRollData.item, level: effectiveSlotLevel },
            };
        const c = Number(spell.getDefaultChargeCost({ rollData }));
        if (Number.isFinite(c) && c >= 0) resolvedCost = Math.floor(c);
      }
      catch {
        // Fall through to explicit formula evaluation below
      }
    }
    if (resolvedCost === null) {
      const explicitSpFormula = String(spell?.system?.spellPoints?.cost ?? "").trim();
      if (explicitSpFormula === "") {
        resolvedCost = 1 + effectiveSlotLevel;
      }
      else {
        resolvedCost = Math.max(0, Math.floor(resolveSimpleFormulaValue(explicitSpFormula, {
          cl: spellbook.casterLevel,
          sl: effectiveSlotLevel,
        })));
      }
    }
    spellPointCost = resolvedCost;
  }

  // CRB p. 221: Spell-like abilities have ZERO verbal, somatic, material, emotion, or thought components!
  const comp = spellbook.isSpellLike ? {} : (spell?.system?.components ?? {});
  const components = {
    verbal: Boolean(comp.verbal),
    somatic: Boolean(comp.somatic),
    material: Boolean(comp.material),
    emotion: Boolean(comp.emotion),
    thought: Boolean(comp.thought),
  };

  const rawActivationType = String(
    action?.activation?.type ?? spell?.system?.activation?.type ?? "standard",
  ).trim().toLowerCase();

  // Compute extra metamagic adjustment (excluding Solid Shadows which evaluateShadowCast accounts for)
  const extraMetamagicAdjustment = canonicalAppliedList
    .filter((k) => k !== "solid shadows")
    .reduce((sum, k) => sum + (METAMAGIC_ADJUSTMENTS[k] ?? 0), 0);
  const rawOverlayShadowReducer = Number(overlay?.metamagicReducer ?? 0);
  const shadowMetamagicReducer = Number.isFinite(rawOverlayShadowReducer) && rawOverlayShadowReducer > 0
    ? Math.floor(rawOverlayShadowReducer)
    : (
        (actorHasExactSpellMetamagicTrait(actor, spell?.name ?? "", /\bmagical\s+lineage\b/i) ? 1 : 0)
        + (baseSpellLevel <= 3 && actorHasExactSpellMetamagicTrait(actor, spell?.name ?? "", /\bwayang\s+spellhunter\b/i) ? 1 : 0)
      );
  const shadowMetamagicRod = Boolean(overlay?.activeRodId || overlay?.activeRodName || overlay?.metamagicRod);

  return {
    spellId: String(spell?.id ?? spell?.name ?? "spell"),
    spellName: String(spell?.name ?? "Spell"),
    img: typeof spell?.img === "string" ? spell.img : null,
    school,
    baseSpellLevel,
    effectiveSlotLevel,
    rawEffectiveSlotLevel: rawEffectiveSlot ?? baseSpellLevel,
    rawEffectiveSlotInvalid,
    effectiveDcSpellLevel,
    slOffset,
    activationType: rawActivationType,
    baseCastingTime,
    casterLevel: spellbook.casterLevel,
    castingStatMod: spellbook.castingStatMod,
    castingAbilityTotal: spellbook.castingAbilityTotal,
    abilityKey: spellbook.abilityKey,
    spellPenetrationBonus,
    casterIsNpc,
    classification: spellbook.classification,
    isSpellLike: spellbook.isSpellLike,
    slaFrequency,
    isAlchemyExtract: spellbook.isAlchemyExtract,
    isStatExempt: spellbook.isStatExempt,
    kind: spellbook.kind,
    asfTotal: spellbook.asfTotal,
    components,
    isSpontaneous: spellbook.isSpontaneous,
    usesSpellPoints: spellbook.usesSpellPoints,
    spellPointCost,
    isAtWill,
    spellbook,
    activeRodId: overlay?.activeRodId ?? null,
    activeRodName: overlay?.activeRodName ?? null,
    activeRodMetamagicKey: overlay?.activeRodMetamagicKey ?? null,
    appliedMetamagicCanonical: canonicalAppliedList,
    rawAppliedMetamagic: rawMetaKeys,
    hasMetamagicOverlay: Boolean(overlay),
    claimedMetamagicReducer: overlay?.claimedReducer,
    metamagicKeys,
    metamagicSummary,
    isEmpowered,
    isMaximized,
    isPersistent,
    isSelective,
    isQuickened,
    isExtended,
    isIntensified,
    isStill: metamagicKeys.has("still"),
    isSilent,
    actionType,
    energyPolarity,
    ...(minHpFloor === undefined ? {} : { minHpFloor }),
    isAreaEffect,
    isMagicMissile,
    projectileCount,
    critThreatMin,
    critMultiplier,
    requiresTouchAttack,
    touchAttackKind,
    touchAttackBonus,
    selectiveMaxExclusions: isSelective && isInstantaneous && Boolean(templateSpec)
      ? Math.max(0, spellbook.castingStatMod)
      : 0,
    sr,
    saveSpec,
    spellContext,
    damageSpecs,
    templateSpec,
    conditions,
    isInstantaneous,
    durationSeconds,
    effectUuid: typeof spell?.flags?.["pf1-next"]?.effectUuid === "string" ? spell.flags["pf1-next"].effectUuid : null,
    effectLabel: typeof spell?.flags?.["pf1-next"]?.effectLabel === "string" ? spell.flags["pf1-next"].effectLabel : null,
    shadowMagic: spell?.flags?.["pf1-next"]?.shadowMagic && typeof spell.flags["pf1-next"].shadowMagic === "object"
      ? {
          ...spell.flags["pf1-next"].shadowMagic,
          ...(metamagicKeys.has("solidshadows") || metamagicKeys.has("solid shadows") || metamagicKeys.has("solid-shadows")
            ? { solidShadows: true }
            : {}),
          ...(extraMetamagicAdjustment > 0 ? { extraMetamagicAdjustment } : {}),
          ...(shadowMetamagicReducer > 0 ? { metamagicReducer: shadowMetamagicReducer } : {}),
          ...(shadowMetamagicRod ? { metamagicRod: true } : {}),
        }
      : null,
  };
}

/**
 * Evaluate a single dice expression (`10d6`, `5d4+5`, `3d8 + 10`) using either deterministic
 * injectable RNG or Foundry `Roll`, supporting PF1e RAW Empower, Maximize, and non-stacking
 * Empower + Maximize (CRB p. 131: `max + floor(0.5 * separateNormalRoll)`).
 *
 * @param formula
 * @param root0
 * @param root0.rng
 * @param root0.maximize
 */
export function rollDeterministicFormula(formula, { rng = null, maximize = false } = {}) {
  const clean = String(formula ?? "").replaceAll(/\s+/g, "");
  if (!clean) return 0;
  if (!/^[+-]?(?:\d*d\d+|\d+)(?:[+-](?:\d*d\d+|\d+))*$/i.test(clean)) return 0;

  // Split signed terms: e.g. `10d6+5-2` -> `+10d6`, `+5`, `-2`
  const termPattern = /([+-]?)(\d*d\d+|\d+)/gi;
  let total = 0;
  let matchedAny = false;
  let match;
  while ((match = termPattern.exec(clean)) !== null) {
    matchedAny = true;
    const sign = match[1] === "-" ? -1 : 1;
    const body = match[2].toLowerCase();
    const diceIdx = body.indexOf("d");
    if (diceIdx === -1) {
      total += sign * Number(body);
    }
    else {
      const count = Math.max(1, Number(body.slice(0, diceIdx) || "1"));
      const sides = Math.max(1, Number(body.slice(diceIdx + 1) || "1"));
      let subtotal = 0;
      for (let i = 0; i < count; i += 1) {
        if (maximize) {
          subtotal += sides;
        }
        else if (rng && typeof rng.rollDie === "function") {
          subtotal += rng.rollDie(sides);
        }
        else if (typeof rng === "function") {
          subtotal += Math.floor(Math.max(0, Math.min(0.99999_99999, rng())) * sides) + 1;
        }
        else {
          subtotal += Math.floor(Math.random() * sides) + 1;
        }
      }
      total += sign * subtotal;
    }
  }
  return matchedAny ? Math.max(0, Math.floor(total)) : 0;
}

/**
 * Split a simple dice-plus-constants formula (`1d8+5`, `4d6+2d4+8`, `120`) into
 * its variable dice formula (`1d8`, `4d6+2d4`) and flat static constant (`5`, `8`, `120`)
 * so Empower & Maximize affect variable dice ONLY (CRB pp. 122, 130: never multiply
 * constant-only spells like Heal or Harm, never multiply static bonuses or Maximize bonus).
 *
 * @param formula
 */
function splitDiceAndStaticTerms(formula) {
  const clean = String(formula ?? "").replaceAll(/\s+/g, "");
  if (!clean) return { hasDice: false, diceFormula: "", staticTotal: 0, parseable: false };
  if (!/^[+-]?(?:\d*d\d+|\d+)(?:[+-](?:\d*d\d+|\d+))*$/i.test(clean)) {
    return { hasDice: /\d*d\d+/i.test(clean), diceFormula: clean, staticTotal: 0, parseable: false };
  }
  const termPattern = /([+-]?)(\d*d\d+|\d+)/gi;
  const diceTokens = [];
  let staticTotal = 0;
  let match;
  while ((match = termPattern.exec(clean)) !== null) {
    const sign = match[1] === "-" ? "-" : "+";
    const body = match[2];
    if (/d/i.test(body)) {
      diceTokens.push(diceTokens.length === 0 && sign === "+" ? body : `${sign}${body}`);
    }
    else {
      staticTotal += (sign === "-" ? -1 : 1) * Number(body);
    }
  }
  return {
    hasDice: diceTokens.length > 0,
    diceFormula: diceTokens.join(""),
    staticTotal,
    parseable: true,
  };
}

/**
 * Roll typed spell damage parts with exact PF1e Empower, Maximize, and Empower+Maximize math
 * (using live Foundry `Roll` when available and no deterministic RNG override is supplied).
 * Enforces CRB pp. 122, 130: Empower & Maximize affect variable dice ONLY — pure constant
 * formulas (Heal or Harm `120`) and static flat bonuses are never multiplied!
 *
 * @param damageSpecs
 * @param options
 */
export async function rollSpellDamageParts(damageSpecs, options = {}) {
  const isEmpowered = Boolean(options.isEmpowered);
  const isMaximized = Boolean(options.isMaximized);
  const rng = options.rng ?? null;
  const RollClass = options.RollClass
    ?? (rng ? null : (globalThis.pf1?.dice?.DamageRoll ?? globalThis.Roll ?? null));

  const parts = [];
  const rolls = [];
  const labelSegments = [];
  let anyDiceAffected = false;

  const evalRoll = async (formula, { maximize = false } = {}) => {
    if (!formula) return { total: 0, roll: null };
    if (rng || !RollClass) {
      return { total: rollDeterministicFormula(formula, { rng, maximize }), roll: null };
    }
    try {
      const r = new RollClass(formula);
      await r.evaluate({ maximize });
      return { total: Math.max(0, Math.floor(Number(r.total) || 0)), roll: r };
    }
    catch {
      return { total: rollDeterministicFormula(formula, { rng, maximize }), roll: null };
    }
  };

  for (const spec of damageSpecs ?? []) {
    const split = splitDiceAndStaticTerms(spec.formula);
    let amount;
    if (split.hasDice) {
      anyDiceAffected = true;
      const diceExpr = split.parseable ? split.diceFormula : spec.formula;
      const staticBonus = split.parseable ? split.staticTotal : 0;
      if (isMaximized && isEmpowered) {
        // PF1e CRB p. 130-131: Maximized dice + static bonus + half of a SEPARATELY rolled normal dice total (never 1.5x max, never empower static!)
        const maxRes = await evalRoll(diceExpr, { maximize: true });
        const extraRes = await evalRoll(diceExpr, { maximize: false });
        amount = Math.max(0, maxRes.total + staticBonus + Math.floor(extraRes.total * 0.5));
        if (maxRes.roll) rolls.push(maxRes.roll);
        if (extraRes.roll) rolls.push(extraRes.roll);
      }
      else if (isMaximized) {
        const maxRes = await evalRoll(diceExpr, { maximize: true });
        amount = Math.max(0, maxRes.total + staticBonus);
        if (maxRes.roll) rolls.push(maxRes.roll);
      }
      else if (isEmpowered) {
        const normRes = await evalRoll(diceExpr, { maximize: false });
        amount = Math.max(0, normRes.total + Math.floor(normRes.total * 0.5) + staticBonus);
        if (normRes.roll) rolls.push(normRes.roll);
      }
      else {
        const normRes = await evalRoll(spec.formula, { maximize: false });
        amount = normRes.total;
        if (normRes.roll) rolls.push(normRes.roll);
      }
    }
    else {
      // CRB pp. 122, 130: Spells without random variables (e.g. Heal/Harm `120`) are NOT affected by Empower/Maximize!
      const constRes = await evalRoll(spec.formula, { maximize: false });
      amount = constRes.total;
      if (constRes.roll) rolls.push(constRes.roll);
    }

    parts.push({
      amount,
      damageType: spec.damageType || "untyped",
      label: `${spec.formula} ${spec.damageType || "untyped"}`,
    });
    labelSegments.push(`${spec.formula} ${spec.damageType || "untyped"}`);
  }

  const totalRaw = parts.reduce((sum, p) => sum + Math.max(0, Math.floor(p.amount)), 0);
  let metaSuffix = "";
  if (anyDiceAffected) {
    if (isMaximized && isEmpowered) metaSuffix = " (Max + Emp)";
    else if (isMaximized) metaSuffix = " (Max)";
    else if (isEmpowered) metaSuffix = " (Emp)";
  }
  const formulaLabel = parts.length > 0
    ? `${labelSegments.join(" + ")} (${totalRaw})${metaSuffix}`
    : null;

  return { parts, totalRaw, formulaLabel, rolls };
}

const SELECTIVE_INVISIBILITY_NAME_RE = /\b(invisib(?:le|ility)|vanish)\b/i;

function isTokenInvisibleForSelective(token) {
  const doc = token?.document ?? token;
  if (token?.invisible === true || doc?.invisible === true) return true;
  const hasInvis = (statuses) => Boolean(statuses?.has?.("invisible") || statuses?.has?.("invisibility"));
  if (hasInvis(token?.actor?.statuses) || hasInvis(doc?.actor?.statuses) || hasInvis(token?.statuses)) {
    return true;
  }
  if (
    token?.actor?.system?.traits?.conditions?.invisible === true
    || doc?.actor?.system?.traits?.conditions?.invisible === true
  ) {
    return true;
  }
  const effects = token?.actor?.effects ?? doc?.actor?.effects;
  if (effects && typeof effects[Symbol.iterator] === "function") {
    for (const eff of effects) {
      if (!eff || eff.disabled === true) continue;
      if (hasInvis(eff.statuses)) return true;
      if (typeof eff.name === "string" && SELECTIVE_INVISIBILITY_NAME_RE.test(eff.name.trim())) return true;
    }
  }
  const items = token?.actor?.items ?? doc?.actor?.items;
  if (items && typeof items[Symbol.iterator] === "function") {
    for (const item of items) {
      if (!item || item.type !== "buff") continue;
      const active = item.active === true || item.system?.active === true;
      if (!active) continue;
      if (typeof item.name === "string" && SELECTIVE_INVISIBILITY_NAME_RE.test(item.name.trim())) return true;
    }
  }
  return false;
}

function isTokenHiddenOrSecretForPlayer(token) {
  if (!token) return false;
  const doc = token?.document ?? token;
  if (doc?.hidden === true || token?.hidden === true) return true;
  if (doc?.disposition === "secret" || token?.disposition === "secret") return true;
  if (token?.visible === false || token?.isVisible === false) return true;
  if (token?.isObserved === false || doc?.observed === false) return true;
  const secretDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;
  if (doc?.disposition === secretDisp || token?.disposition === secretDisp) return true;
  const isOwnedByViewer = token?.isOwner === true || token?.actor?.isOwner === true || doc?.actor?.isOwner === true;
  if (!isOwnedByViewer && isTokenInvisibleForSelective(token)) return true;
  return false;
}

/**
 * Determine Selective Spell excluded target IDs (up to casting stat modifier allies).
 * When `options.isGM === false`, strictly rejects hidden, invisible, unobserved, and SECRET tokens.
 *
 * @param targetInputs
 * @param casterIsNpc
 * @param maxExclusions
 * @param explicitExcludedIds
 * @param options
 */
export function selectSelectiveExcludedIds(
  targetInputs,
  casterIsNpc,
  maxExclusions,
  explicitExcludedIds = [],
  options = {},
) {
  const cap = Math.max(0, Math.floor(Number(maxExclusions) || 0));
  if (cap <= 0) return [];

  const isGM = options?.isGM === undefined ? true : Boolean(options.isGM);
  const allowAutoFallback = options?.allowAutoFallback === undefined ? true : Boolean(options.allowAutoFallback);
  const secretDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;
  const eligibleIds = new Set(
    (targetInputs ?? [])
      .filter((t) => {
        const id = String(t?.id ?? "");
        if (!id) return false;
        if (!isGM && (
          t?.hidden === true
          || t?.disposition === "secret"
          || t?.disposition === secretDisp
          || t?.invisible === true
          || t?.visible === false
          || t?.isVisible === false
          || t?.isObserved === false
          || t?.observed === false
        )) {
          return false;
        }
        return true;
      })
      .map((t) => String(t.id)),
  );
  const explicitList = Array.isArray(explicitExcludedIds) ? explicitExcludedIds : [];
  if (explicitList.length > 0) {
    const excluded = new Set();
    for (const rawId of explicitList) {
      if (excluded.size >= cap) break;
      const id = String(rawId ?? "");
      if (id && eligibleIds.has(id)) {
        excluded.add(id);
      }
    }
    return Array.from(excluded);
  }
  if (!allowAutoFallback) {
    return [];
  }

  const excluded = new Set();
  let allyDisposition = casterIsNpc ? "hostile" : "friendly";
  if (options?.casterDisposition !== undefined && options?.casterDisposition !== null) {
    const rawDisp = options.casterDisposition;
    if (typeof rawDisp === "string") {
      switch (rawDisp.trim().toLowerCase()) {
        case "friendly":
          allyDisposition = "friendly";
          break;
        case "hostile":
        case "secret":
          allyDisposition = "hostile";
          break;
        case "neutral":
          return [];
      }
    }
    else if (typeof rawDisp === "number" && Number.isFinite(rawDisp)) {
      if (rawDisp >= 1) allyDisposition = "friendly";
      else if (rawDisp <= -1) allyDisposition = "hostile";
      else return [];
    }
  }
  for (const t of targetInputs ?? []) {
    if (excluded.size >= cap) break;
    const id = String(t?.id ?? "");
    if (t.disposition === allyDisposition && id && eligibleIds.has(id) && !excluded.has(id)) {
      excluded.add(id);
    }
  }
  return Array.from(excluded);
}

function actorHasStatusOrBuff(actor, statusNames, buffRe) {
  const statuses = actor?.statuses;
  if (statuses) {
    for (const s of statusNames) {
      if (typeof statuses.has === "function" && statuses.has(s)) return true;
      if (Array.isArray(statuses) && statuses.includes(s)) return true;
    }
  }
  const conds = actor?.system?.attributes?.conditions ?? actor?.system?.traits?.conditions;
  if (conds && typeof conds === "object") {
    for (const s of statusNames) {
      if (conds[s] === true) return true;
    }
  }
  if (buffRe) {
    for (const item of Array.from(actor?.items ?? [])) {
      if (!item || item.type !== "buff") continue;
      const active = item.active === true || item.system?.active === true;
      if (active && buffRe.test(String(item.name ?? ""))) return true;
    }
  }
  return false;
}

/**
 * Check whether the actor has sufficient spell slots / preparations / spell points / rod charges
 * and passes live `resolveMetamagic()`, Silence, Emotion, and Staggered/Nauseated checks BEFORE
 * launching template placement so users get immediate feedback.
 *
 * @param actor
 * @param spell
 * @param profile
 */
export function validateSpellCastResources(actor, spell, profile) {
  // 0. Rage / Bloodrage Spellcasting Lockout (CRB p. 32; ACG p. 17 Bloodrager L4+ bloodrager-spell carve-out; Moment of Clarity carve-out)
  const activeStancesRaw = actor?.getFlag?.("pf1-next", "activeStances")
    ?? actor?.flags?.["pf1-next"]?.activeStances
    ?? [];
  const activeStanceSet = new Set(Array.isArray(activeStancesRaw) ? activeStancesRaw : []);
  const rageActive = activeStanceSet.has("self:mode:rage") || activeStanceSet.has("self:mode:bloodrage");
  if (rageActive) {
    const itemsArr = Array.from(actor?.items ?? []);
    const hasMomentOfClarity = activeStanceSet.has("self:mode:moment-of-clarity")
      || itemsArr.some((i) => !i?.system?.disabled && /\bmoment\s+of\s+clarity\b/i.test(String(i?.name ?? "")) && Boolean(i?.system?.active));
    const isBloodraging = activeStanceSet.has("self:mode:bloodrage");
    const bloodragerClass = itemsArr.find(
      (i) => i?.type === "class" && (/bloodrager/i.test(String(i?.name ?? "")) || String(i?.system?.tag ?? "").toLowerCase() === "bloodrager"),
    );
    const bloodragerLvl = Number(bloodragerClass?.system?.level ?? 0) || 0;
    const spellBookName = String(profile?.spellbook?.name ?? profile?.spellbook?.class ?? spell?.system?.spellbook ?? "").toLowerCase();
    const isBloodragerSpell = isBloodraging && bloodragerLvl >= 4 && (
      spellBookName.includes("bloodrager")
      || Boolean(spell?.system?.learnedAt?.class?.bloodrager)
      || (Array.isArray(spell?.system?.learnedAt?.class) && spell.system.learnedAt.class.some((e) => Array.isArray(e) && /bloodrager/i.test(String(e[0] ?? ""))))
    );
    const stateCheck = evaluateAbilityStateExclusivity({
      rage: true,
      rageAllowsSpellcastingAndSkills: hasMomentOfClarity || isBloodragerSpell,
    });
    if (!stateCheck.canCastSpells) {
      return {
        ok: false,
        reason: `Cannot cast "${profile?.spellName ?? spell?.name ?? "spell"}" while in ${isBloodraging ? "Bloodrage" : "Rage"} (CRB p. 32).`,
      };
    }
  }

  // 0a. L4.1 Ambiguous unmarked `_hd`/`sl` profile guard (must classify explicitly)
  if (profile?.classification?.requiresExplicitClassification) {
    return {
      ok: false,
      reason: profile.classification.ambiguityReason
        ?? "Spellcasting profile requires explicit SLA vs class-book classification before casting.",
    };
  }

  // 0b. L4.2 SLAs and Alchemist Extracts are barred from standard metamagic feats and rods
  const hasAnyMetamagic = (profile?.metamagicKeys?.size ?? 0) > 0 || Boolean(profile?.activeRodId);
  if (hasAnyMetamagic && profile?.isSpellLike === true) {
    return {
      ok: false,
      reason: `Spell-like ability "${profile.spellName}" cannot use standard metamagic feats or metamagic rods.`,
    };
  }
  if (hasAnyMetamagic && profile?.isAlchemyExtract === true) {
    return {
      ok: false,
      reason: `Alchemist extract "${profile.spellName}" cannot use standard metamagic feats or metamagic rods.`,
    };
  }

  // 0c. L4.3 Validate baseSpellLevel <= effectiveSlotLevel <= 9 on live profile
  if (profile?.rawEffectiveSlotInvalid) {
    return {
      ok: false,
      reason: `Effective spell slot level (${profile.rawEffectiveSlotLevel}) for "${profile.spellName}" must be between ${profile.baseSpellLevel} and 9.`,
    };
  }

  // 0d. L4.1 Live casting ability total >= 10 + base/effectiveLevel (checked before metamagic details!)
  const liveClass = classifySpellProfile(spell, actor);
  if (!liveClass.isStatExempt && liveClass.abilityTotal !== null) {
    const reqLevel = hasAnyMetamagic ? profile.effectiveSlotLevel : profile.baseSpellLevel;
    const requiredScore = 10 + reqLevel;
    if (liveClass.abilityTotal < requiredScore) {
      return {
        ok: false,
        reason: `${liveClass.abilityKey.toUpperCase()} ${liveClass.abilityTotal} is too low to cast level-${reqLevel} ${profile.spellName} (requires ${requiredScore}).`,
      };
    }
  }

  // 0e. Route live metamagic validation through canonical `resolveMetamagic()` (CRB pp. 113, 128, 536; APG pp. 169-170)
  const primaryAction = getPrimarySpellAction(spell);
  const baseCastingTime = profile?.baseCastingTime ?? mapActionToBaseCastingTime(primaryAction, spell);
  let effectiveCastingTime = baseCastingTime;
  let effectiveSlotForCheck = profile.effectiveSlotLevel;

  if (hasAnyMetamagic) {
    const ownedFeats = extractActorOwnedMetamagicFeats(actor);
    const ownedRods = extractActorOwnedRods(actor);
    const hasLineage = actorHasExactSpellMetamagicTrait(actor, profile.spellName, /\bmagical\s+lineage\b/i);
    const hasWayang = actorHasExactSpellMetamagicTrait(actor, profile.spellName, /\bwayang\s+spellhunter\b/i);
    const maxCastable = computeMaxCastableSpellLevel(profile.spellbook) ?? 9;
    const rawApplied = Array.isArray(profile.rawAppliedMetamagic) && profile.rawAppliedMetamagic.length > 0
      ? profile.rawAppliedMetamagic
      : (Array.isArray(profile.appliedMetamagicCanonical) ? profile.appliedMetamagicCanonical : Array.from(profile.metamagicKeys ?? []));
    const appliedForResolver = [...rawApplied];
    let requestedRodName;
    if (profile.activeRodId) {
      const rodDoc = actor?.items?.get?.(profile.activeRodId)
        ?? Array.from(actor?.items ?? []).find((i) => String(i?.id) === String(profile.activeRodId));
      if (!rodDoc) {
        return { ok: false, reason: "Selected metamagic rod is no longer in inventory." };
      }
      const rodUses = Number(rodDoc.system?.uses?.value ?? rodDoc.system?.uses?.max ?? 0);
      if (rodUses <= 0) {
        return { ok: false, reason: `${rodDoc.name} has 0 charges remaining.` };
      }
      const classifiedRod = classifyMetamagicRodItem(String(rodDoc.name ?? ""));
      if (classifiedRod.isRod) {
        const maxLvl = ROD_MAX_SPELL_LEVEL[classifiedRod.tier] ?? 9;
        if (profile.baseSpellLevel > maxLvl) {
          return {
            ok: false,
            reason: `${rodDoc.name} (${classifiedRod.tier}, max level ${maxLvl}) cannot modify level-${profile.baseSpellLevel} ${profile.spellName}.`,
          };
        }
        if (
          profile.activeRodMetamagicKey
          && !matchesMetamagicRodName(String(rodDoc.name ?? ""), String(profile.activeRodMetamagicKey))
        ) {
          return {
            ok: false,
            reason: `${rodDoc.name} does not match requested metamagic "${profile.activeRodMetamagicKey}".`,
          };
        }
        if (classifiedRod.metamagicKey && !appliedForResolver.some((k) => canonicalMetamagicKey(String(k)) === classifiedRod.metamagicKey)) {
          appliedForResolver.push(classifiedRod.metamagicKey);
        }
      }
      requestedRodName = String(rodDoc.name ?? profile.activeRodName ?? "");
    }

    const mmRes = resolveMetamagic({
      spellName: profile.spellName,
      baseSpellLevel: profile.baseSpellLevel,
      appliedMetamagic: appliedForResolver,
      ...(profile.effectiveDcSpellLevel > profile.baseSpellLevel
        ? { heightenTargetLevel: profile.effectiveDcSpellLevel }
        : {}),
      ownedMetamagicFeats: ownedFeats,
      ownedRods,
      ...(requestedRodName ? { requestedRod: requestedRodName } : {}),
      hasMagicalLineage: hasLineage,
      hasWayangSpellhunter: hasWayang,
      ...(profile.claimedMetamagicReducer === undefined ? {} : { claimedReducer: profile.claimedMetamagicReducer }),
      ...(profile.spellbook?.spellPerfectionActive && profile.spellbook.spellPerfection
        ? { spellPerfection: profile.spellbook.spellPerfection }
        : {}),
      maxCastableSpellLevel: maxCastable,
      ...(!liveClass.isStatExempt && liveClass.abilityTotal !== null
        ? { castingAbilityScore: liveClass.abilityTotal }
        : {}),
      isSpontaneousCaster: Boolean(profile.isSpontaneous),
      baseCastingTime,
      isSpellLike: Boolean(profile.isSpellLike),
      isAlchemyExtract: Boolean(profile.isAlchemyExtract),
    });

    if (!mmRes.legal) {
      return {
        ok: false,
        reason: mmRes.violations[0]?.message ?? `Illegal metamagic combination on ${profile.spellName}.`,
      };
    }

    // Reject forged under-priced `effectiveSlotLevel` below resolved legal slot cost!
    if (profile.effectiveSlotLevel < mmRes.effectiveSlotLevel) {
      return {
        ok: false,
        reason: `Effective slot level (${profile.effectiveSlotLevel}) for ${profile.spellName} is below required metamagic slot level (${mmRes.effectiveSlotLevel}).`,
      };
    }

    effectiveCastingTime = mmRes.effectiveCastingTime;
    effectiveSlotForCheck = Math.max(profile.effectiveSlotLevel, mmRes.effectiveSlotLevel);
  }

  // 0f. Master Spec v2.5 L2.5: Nauseated blocks ALL spells; Staggered blocks full-round/longer casting times
  //     (including spontaneous non-Quicken metamagic upgraded from standard -> full-round, CRB p. 113!),
  //     while Quicken converts <= 1 full-round to swift (CRB p. 128) and is allowed while Staggered!
  const spellActionCategory = (effectiveCastingTime === "full-round" || effectiveCastingTime === "longer")
    ? "spell-full"
    : (effectiveCastingTime === "swift" || effectiveCastingTime === "immediate" ? "spell-swift" : "spell-standard");
  const condCheck = evaluateActionConditionRestrictions(actor?.statuses ?? [], spellActionCategory);
  if (!condCheck.allowed) {
    return { ok: false, reason: condCheck.message ?? "Action blocked by active condition." };
  }

  // 0g. L4.5 Psychic Emotion Component fear-block (OA p. 144; NEVER applies to SLAs, CRB p. 221!)
  if (!profile?.isSpellLike) {
    const emotionCheck = evaluatePsychicEmotionRestriction(
      actor?.statuses ?? [],
      Boolean(profile?.components?.emotion || spell?.system?.components?.emotion),
    );
    if (!emotionCheck.allowed) {
      return { ok: false, reason: emotionCheck.reason ?? "Emotion component spell blocked by fear condition." };
    }
  }

  // 0h. CRB p. 343 (`ability_types.py:123,145`): Silence blocks arcane/divine verbal spells
  //     (waived by Silent Spell, Psychic casting, and SLAs!).
  const requiresVerbal = !profile?.isSpellLike
    && profile?.kind !== "psychic"
    && Boolean(profile?.components?.verbal)
    && !profile?.isSilent;
  if (requiresVerbal && actorHasStatusOrBuff(actor, ["silenced", "silence"], /\bsilence\b/i)) {
    return {
      ok: false,
      reason: `Cannot cast ${profile.spellName} (verbal component) while silenced (CRB p. 343).`,
    };
  }

  // 0i. SLA limited-use frequency bucket validation (`per-day` / `per-week` / `per-month` / `per-year`)
  if (profile.isSpellLike) {
    if (profile.isAtWill || profile.slaFrequency?.unlimited) {
      return { ok: true };
    }
    if (profile.slaFrequency?.usesValue !== null && profile.slaFrequency?.usesValue !== undefined) {
      if (profile.slaFrequency.usesValue <= 0) {
        return {
          ok: false,
          reason: `No remaining uses of spell-like ability ${profile.spellName} (${profile.slaFrequency.bucket ?? "limited"}).`,
        };
      }
      return { ok: true };
    }
  }

  if (profile.isAtWill) {
    return { ok: true };
  }

  if (profile.usesSpellPoints) {
    const cost = Math.max(0, Math.floor(Number(profile.spellPointCost ?? 1)));
    if (cost <= 0) return { ok: true };
    const rawAvailable = profile.spellbook?.profileItem?.system?.spellPoints?.value
      ?? profile.spellbook?.legacyBook?.spellPoints?.value
      ?? (typeof spell?.getUses === "function" ? spell.getUses() : undefined);
    const available = typeof rawAvailable === "number" && Number.isFinite(rawAvailable) ? rawAvailable : null;
    if (available !== null && available < cost) {
      return {
        ok: false,
        reason: `Not enough spell points to cast ${profile.spellName} (requires ${cost}, ${available} remaining).`,
      };
    }
    return { ok: true };
  }

  if (profile.isSpontaneous) {
    const slotInfo = getSlotEntryForLevel(profile.spellbook, effectiveSlotForCheck);
    if (!slotInfo) {
      // Fail closed whenever the spellbook defines configured levels and the required level is absent!
      if (hasConfiguredSpellSlotLevels(profile.spellbook)) {
        return {
          ok: false,
          reason: `No level ${effectiveSlotForCheck} spell slots available to cast ${profile.spellName}.`,
        };
      }
    }
    else if (typeof slotInfo.entry?.value === "number" && slotInfo.entry.value <= 0) {
      return {
        ok: false,
        reason: `No level ${effectiveSlotForCheck} spell slots remaining to cast ${profile.spellName}.`,
      };
    }
  }
  else {
    const prepVal = spell?.system?.preparation?.value;
    if (typeof prepVal === "number" && prepVal <= 0) {
      return {
        ok: false,
        reason: `No prepared casts of ${profile.spellName} remaining.`,
      };
    }
  }

  return { ok: true };
}

/**
 * Commit spell slot/preparation and metamagic rod charge atomically, returning a one-shot
 * relative-delta `rollback()` callback (Master Spec v2.5 L8: re-acquires `withActorLock`,
 * re-reads live balance, and refunds exact `+delta` clamped to `max` — NEVER writes stale `prevVal`).
 *
 * @param actor
 * @param spell
 * @param profile
 * @param root0
 * @param root0.skipRodDebit
 */
export async function commitSpellResources(actor, spell, profile, { skipRodDebit = false } = {}) {
  const undoOps = [];
  let rodDebited = false;
  let rodRemainingUses = null;
  let rolledBack = false;
  const actorLockKey = actor ? getActorLockKey(actor) : null;

  const clampRefund = (liveVal, delta, maxVal) => {
    const next = liveVal + delta;
    return typeof maxVal === "number" && Number.isFinite(maxVal) && maxVal > 0
      ? Math.min(maxVal, next)
      : next;
  };

  const runUndoUnlocked = async () => {
    if (rolledBack) return;
    rolledBack = true;
    for (let i = undoOps.length - 1; i >= 0; i -= 1) {
      try {
        await undoOps[i]();
      }
      catch {
        // Best-effort rollback
      }
    }
  };

  try {
    if (!profile.isAtWill) {
      if (
        profile.isSpellLike
        && !profile.slaFrequency?.unlimited
        && typeof spell?.system?.uses?.value === "number"
      ) {
        const prevUses = spell.system.uses.value;
        const nextUses = Math.max(0, prevUses - 1);
        const delta = prevUses - nextUses;
        if (typeof spell.update === "function") {
          await spell.update({ "system.uses.value": nextUses });
          if (delta > 0) {
            undoOps.push(async () => {
              const live = Number(spell.system?.uses?.value ?? nextUses);
              const maxUses = Number(spell.system?.uses?.max);
              await spell.update({ "system.uses.value": clampRefund(live, delta, maxUses) });
            });
          }
        }
        else if (typeof actor?.updateEmbeddedDocuments === "function" && spell.id) {
          await actor.updateEmbeddedDocuments("Item", [{ _id: spell.id, "system.uses.value": nextUses }]);
          if (delta > 0) {
            undoOps.push(async () => {
              const live = Number(spell.system?.uses?.value ?? nextUses);
              const maxUses = Number(spell.system?.uses?.max);
              await actor.updateEmbeddedDocuments("Item", [{ _id: spell.id, "system.uses.value": clampRefund(live, delta, maxUses) }]);
            });
          }
        }
      }
      else if (profile.usesSpellPoints) {
        const spCost = Math.max(0, Math.floor(Number(profile.spellPointCost ?? 1)));
        if (spCost > 0) {
          const readSpBalance = () => {
            const raw = profile.spellbook?.profileItem?.system?.spellPoints?.value
              ?? profile.spellbook?.legacyBook?.spellPoints?.value
              ?? (typeof spell?.getUses === "function" ? spell.getUses() : undefined);
            return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
          };
          const prevSpBalance = readSpBalance();
          if (typeof spell?.addCharges === "function") {
            await spell.addCharges(-spCost, { slotLevel: profile.effectiveSlotLevel });
            const afterSpBalance = readSpBalance();
            const actualRefund = prevSpBalance !== null && afterSpBalance !== null
              ? Math.max(0, prevSpBalance - afterSpBalance)
              : spCost;
            if (actualRefund > 0) {
              undoOps.push(async () => {
                await spell.addCharges(actualRefund, { slotLevel: profile.effectiveSlotLevel });
              });
            }
          }
          else if (
            profile.spellbook?.profileItem
            && typeof profile.spellbook.profileItem.system?.spellPoints?.value === "number"
            && typeof profile.spellbook.profileItem.update === "function"
          ) {
            const spDoc = profile.spellbook.profileItem;
            const prevSp = spDoc.system.spellPoints.value;
            const nextSp = Math.max(0, prevSp - spCost);
            const delta = prevSp - nextSp;
            await spDoc.update({ "system.spellPoints.value": nextSp });
            if (delta > 0) {
              undoOps.push(async () => {
                const live = Number(spDoc.system?.spellPoints?.value ?? nextSp);
                const maxSp = Number(spDoc.system?.spellPoints?.max);
                await spDoc.update({ "system.spellPoints.value": clampRefund(live, delta, maxSp) });
              });
            }
          }
          else if (
            profile.spellbook?.legacyBook?.spellPoints
            && typeof profile.spellbook.legacyBook.spellPoints.value === "number"
            && typeof actor?.update === "function"
          ) {
            const path = `system.attributes.spells.spellbooks.${profile.spellbook.bookId}.spellPoints.value`;
            const prevSp = profile.spellbook.legacyBook.spellPoints.value;
            const nextSp = Math.max(0, prevSp - spCost);
            const delta = prevSp - nextSp;
            await actor.update({ [path]: nextSp });
            if (delta > 0) {
              undoOps.push(async () => {
                const liveBook = actor?.system?.attributes?.spells?.spellbooks?.[profile.spellbook.bookId];
                const live = Number(liveBook?.spellPoints?.value ?? nextSp);
                const maxSp = Number(liveBook?.spellPoints?.max);
                await actor.update({ [path]: clampRefund(live, delta, maxSp) });
              });
            }
          }
        }
      }
      else if (profile.isSpontaneous) {
        const slotInfo = getSlotEntryForLevel(profile.spellbook, profile.effectiveSlotLevel);
        if (slotInfo && typeof slotInfo.entry?.value === "number") {
          const prevVal = slotInfo.entry.value;
          const nextVal = Math.max(0, prevVal - 1);
          const delta = prevVal - nextVal;
          if (slotInfo.sourceType === "item" && typeof slotInfo.doc?.update === "function") {
            await slotInfo.doc.update({ [slotInfo.path]: nextVal });
            if (delta > 0) {
              undoOps.push(async () => {
                const liveEntry = getSlotEntryForLevel(profile.spellbook, profile.effectiveSlotLevel)?.entry;
                const live = Number(liveEntry?.value ?? nextVal);
                const maxSlots = Number(liveEntry?.max);
                await slotInfo.doc.update({ [slotInfo.path]: clampRefund(live, delta, maxSlots) });
              });
            }
          }
          else if (typeof actor?.update === "function") {
            await actor.update({ [slotInfo.path]: nextVal });
            if (delta > 0) {
              undoOps.push(async () => {
                const liveEntry = getSlotEntryForLevel(profile.spellbook, profile.effectiveSlotLevel)?.entry;
                const live = Number(liveEntry?.value ?? nextVal);
                const maxSlots = Number(liveEntry?.max);
                await actor.update({ [slotInfo.path]: clampRefund(live, delta, maxSlots) });
              });
            }
          }
        }
        else if (typeof spell?.addCharges === "function") {
          await spell.addCharges(-1, { slotLevel: profile.effectiveSlotLevel });
          undoOps.push(async () => spell.addCharges(1, { slotLevel: profile.effectiveSlotLevel }));
        }
      }
      else if (typeof spell?.system?.preparation?.value === "number") {
        const prevPrep = spell.system.preparation.value;
        const nextPrep = Math.max(0, prevPrep - 1);
        const delta = prevPrep - nextPrep;
        if (typeof spell.update === "function") {
          await spell.update({ "system.preparation.value": nextPrep });
          if (delta > 0) {
            undoOps.push(async () => {
              const live = Number(spell.system?.preparation?.value ?? nextPrep);
              const maxPrep = Number(spell.system?.preparation?.max);
              await spell.update({ "system.preparation.value": clampRefund(live, delta, maxPrep) });
            });
          }
        }
        else if (typeof actor?.updateEmbeddedDocuments === "function" && spell.id) {
          await actor.updateEmbeddedDocuments("Item", [{ _id: spell.id, "system.preparation.value": nextPrep }]);
          if (delta > 0) {
            undoOps.push(async () => {
              const live = Number(spell.system?.preparation?.value ?? nextPrep);
              const maxPrep = Number(spell.system?.preparation?.max);
              await actor.updateEmbeddedDocuments("Item", [{ _id: spell.id, "system.preparation.value": clampRefund(live, delta, maxPrep) }]);
            });
          }
        }
      }
    }

    if (!skipRodDebit && profile.activeRodId) {
      const rodDoc = actor?.items?.get?.(profile.activeRodId)
        ?? Array.from(actor?.items ?? []).find((i) => String(i?.id) === String(profile.activeRodId));
      if (rodDoc) {
        const prevUses = Number(rodDoc.system?.uses?.value ?? rodDoc.system?.uses?.max ?? 1);
        const nextUses = Math.max(0, prevUses - 1);
        const delta = prevUses - nextUses;
        if (typeof rodDoc.update === "function") {
          await rodDoc.update({ "system.uses.value": nextUses });
          if (delta > 0) {
            undoOps.push(async () => {
              const live = Number(rodDoc.system?.uses?.value ?? nextUses);
              const maxUses = Number(rodDoc.system?.uses?.max);
              await rodDoc.update({ "system.uses.value": clampRefund(live, delta, maxUses) });
            });
          }
          rodDebited = true;
          rodRemainingUses = nextUses;
        }
        else if (typeof actor?.updateEmbeddedDocuments === "function" && rodDoc.id) {
          await actor.updateEmbeddedDocuments("Item", [{ _id: rodDoc.id, "system.uses.value": nextUses }]);
          if (delta > 0) {
            undoOps.push(async () => {
              const live = Number(rodDoc.system?.uses?.value ?? nextUses);
              const maxUses = Number(rodDoc.system?.uses?.max);
              await actor.updateEmbeddedDocuments("Item", [{ _id: rodDoc.id, "system.uses.value": clampRefund(live, delta, maxUses) }]);
            });
          }
          rodDebited = true;
          rodRemainingUses = nextUses;
        }
      }
    }
  }
  catch (err) {
    // Partial debit failure happens while the caller already holds the actor lock -> run unlocked immediately
    await runUndoUnlocked();
    throw err;
  }

  return {
    rodDebited,
    rodRemainingUses,
    rollback: async () => {
      if (rolledBack) return;
      if (actorLockKey) {
        await withActorLock(actorLockKey, runUndoUnlocked);
      }
      else {
        await runUndoUnlocked();
      }
    },
  };
}

/**
 * Build a Foundry v14 `RegionDocument` shape payload for any PF1e AoE template type.
 * PF1e lines are 1 grid square (5 ft) wide (`gridWidthPx = grid.distance * distancePixels`).
 *
 * @param templateType
 * @param radiusPx
 * @param originParam
 * @param angleDeg
 * @param gridWidthPx
 */
export function buildRegionShapeForTemplate(
  templateType,
  radiusPx,
  originParam,
  angleDeg = 90,
  gridWidthPx = 100,
) {
  const origin = originParam ?? { x: 0, y: 0 };
  const norm = String(templateType ?? "burst").toLowerCase();
  const safeLineWidth = Math.max(1, Math.round(Number(gridWidthPx) > 0 ? Number(gridWidthPx) : 100));
  switch (norm) {
    case "cone":
      return {
        type: "cone",
        x: origin.x,
        y: origin.y,
        radius: radiusPx,
        angle: angleDeg,
        rotation: 0,
      };
    case "line":
    case "ray":
      return {
        type: "line",
        x: origin.x,
        y: origin.y,
        length: radiusPx,
        width: safeLineWidth,
        rotation: 0,
      };
    case "rect":
    case "rectangle":
      return {
        type: "rectangle",
        x: origin.x,
        y: origin.y,
        width: radiusPx,
        height: radiusPx,
      };
    case "emanation":
    case "burst":
    case "circle":
    default:
      return {
        type: "circle",
        x: origin.x,
        y: origin.y,
        radius: radiusPx,
      };
  }
}

function buildFullRegionGeometry(shape, {
  fallbackType = "circle",
  distanceFt = 20,
  pxPerFt = 20,
  gridSizePx = null,
  gridDistanceFt = 5,
  isSpread = false,
  originPx = null,
  originElevationFt = 0,
  elevation = null,
  levels = null,
  restriction = null,
  shapes = null,
  levelId = null,
  sceneId = null,
} = {}) {
  if (!shape) return null;
  const levelsArray = levels
    ? Array.from(levels).filter((l) => typeof l === "string" && l.length > 0)
    : (levelId ? [levelId] : null);
  const encodedElevation = elevation
    ? {
        bottom: encodeElevationBound(elevation.bottom),
        top: encodeElevationBound(elevation.top),
        ...(typeof elevation.topInclusive === "boolean" ? { topInclusive: elevation.topInclusive } : {}),
      }
    : null;
  const serializedShapes = Array.isArray(shapes) && shapes.length > 0
    ? shapes.map((s) => {
        const out = { type: String(s?.type ?? fallbackType) };
        if (typeof s?.x === "number") out.x = s.x;
        if (typeof s?.y === "number") out.y = s.y;
        if (typeof s?.radius === "number") out.radius = s.radius;
        if (typeof s?.radiusX === "number") out.radiusX = s.radiusX;
        if (typeof s?.radiusY === "number") out.radiusY = s.radiusY;
        if (typeof s?.innerRadius === "number") out.innerRadius = s.innerRadius;
        if (typeof s?.holeRadius === "number") out.holeRadius = s.holeRadius;
        if (typeof s?.length === "number") out.length = s.length;
        if (typeof s?.width === "number") out.width = s.width;
        if (typeof s?.height === "number") out.height = s.height;
        if (typeof s?.anchorX === "number") out.anchorX = s.anchorX;
        if (typeof s?.anchorY === "number") out.anchorY = s.anchorY;
        if (typeof s?.angle === "number") out.angle = s.angle;
        if (typeof s?.rotation === "number") out.rotation = s.rotation;
        if (typeof s?.curvature === "number") out.curvature = s.curvature;
        if (typeof s?.gridBased === "boolean") out.gridBased = s.gridBased;
        if (s?.hole === true) out.hole = true;
        if (Array.isArray(s?.points)) out.points = s.points;
        if (s?.base && typeof s.base === "object") out.base = s.base;
        return out;
      })
    : null;
  return {
    type: String(shape.type ?? fallbackType),
    x: Number(shape.x ?? 0),
    y: Number(shape.y ?? 0),
    ...(typeof shape.radius === "number" ? { radius: shape.radius } : {}),
    ...(typeof shape.radiusX === "number" ? { radiusX: shape.radiusX } : {}),
    ...(typeof shape.radiusY === "number" ? { radiusY: shape.radiusY } : {}),
    ...(typeof shape.innerRadius === "number" ? { innerRadius: shape.innerRadius } : {}),
    ...(typeof shape.holeRadius === "number" ? { holeRadius: shape.holeRadius } : {}),
    ...(typeof shape.length === "number" ? { length: shape.length } : {}),
    ...(typeof shape.width === "number" ? { width: shape.width } : {}),
    ...(typeof shape.height === "number" ? { height: shape.height } : {}),
    ...(typeof shape.anchorX === "number" ? { anchorX: shape.anchorX } : {}),
    ...(typeof shape.anchorY === "number" ? { anchorY: shape.anchorY } : {}),
    ...(typeof shape.angle === "number" ? { angle: shape.angle } : {}),
    ...(typeof shape.rotation === "number" ? { rotation: shape.rotation } : {}),
    ...(typeof shape.curvature === "number" ? { curvature: shape.curvature } : {}),
    ...(typeof shape.gridBased === "boolean" ? { gridBased: shape.gridBased } : {}),
    ...(Array.isArray(shape.points) ? { points: shape.points } : {}),
    ...(shape.base && typeof shape.base === "object" ? { base: shape.base } : {}),
    ...(serializedShapes ? { shapes: serializedShapes } : {}),
    ...(isSpread ? { isSpread: true } : {}),
    distanceFt,
    pxPerFt,
    ...(typeof gridSizePx === "number" && gridSizePx > 0 ? { gridSizePx } : {}),
    gridDistanceFt,
    ...(originPx ? { originPx: { x: Number(originPx.x), y: Number(originPx.y) } } : {}),
    originElevationFt,
    ...(encodedElevation ? { elevation: encodedElevation } : {}),
    ...(levelsArray ? { levels: levelsArray } : {}),
    ...(restriction ? { restriction: { enabled: Boolean(restriction.enabled), type: restriction.type, priority: restriction.priority } } : {}),
    levelId,
    sceneId,
  };
}

function hasFiniteNumericValue(value) {
  return (
    (typeof value === "number" || (typeof value === "string" && value.trim() !== ""))
    && Number.isFinite(Number(value))
  );
}

function buildRegionGeometryFromAbilityTemplate(doc, template, profile, {
  canvasObj = null,
  casterToken = null,
  casterElevationFt = 0,
  isSelfOriginTemplate = false,
  distancePixels = 20,
  gridWidthPx = 100,
  gridDistance = 5,
} = {}) {
  if (!doc || !hasFiniteNumericValue(doc.x) || !hasFiniteNumericValue(doc.y)) {
    return null;
  }
  const x = Number(doc.x);
  const y = Number(doc.y);
  const rawType = String(doc.t ?? doc.type ?? profile?.templateSpec?.type ?? "circle").toLowerCase();
  let shapeType;
  switch (rawType) {
    case "ray":
    case "line":
      shapeType = "line";
      break;
    case "cone":
      shapeType = "cone";
      break;
    case "rect":
    case "rectangle":
      shapeType = "rectangle";
      break;
    default:
      shapeType = "circle";
      break;
  }

  const docDist = hasFiniteNumericValue(doc.distance) && Number(doc.distance) > 0 ? Number(doc.distance) : null;
  const specDist = hasFiniteNumericValue(profile?.templateSpec?.distanceFt) && Number(profile.templateSpec.distanceFt) > 0
    ? Number(profile.templateSpec.distanceFt)
    : null;
  const directionDeg = hasFiniteNumericValue(doc.direction) ? Number(doc.direction) : 0;
  const isHex = Boolean(canvasObj?.grid?.isHexagonal);
  const angleDeg = hasFiniteNumericValue(doc.angle) && Number(doc.angle) > 0
    ? Number(doc.angle)
    : (isHex ? 60 : 90);
  const docWidthFt = hasFiniteNumericValue(doc.width) && Number(doc.width) > 0 ? Number(doc.width) : null;
  const lineWidthPx = Math.max(1, Math.round(docWidthFt === null ? gridWidthPx : docWidthFt * distancePixels));

  let shape;
  let effectiveDistanceFt;
  switch (shapeType) {
    case "line":
      effectiveDistanceFt = docDist ?? specDist ?? 20;
      shape = {
        type: "line",
        x,
        y,
        length: effectiveDistanceFt * distancePixels,
        width: lineWidthPx,
        rotation: directionDeg,
      };
      break;
    case "cone":
      effectiveDistanceFt = docDist ?? specDist ?? 20;
      shape = {
        type: "cone",
        x,
        y,
        radius: effectiveDistanceFt * distancePixels,
        angle: angleDeg,
        rotation: directionDeg,
      };
      break;
    case "rectangle":
      if (docDist === null) {
        effectiveDistanceFt = specDist ?? 20;
        const sidePx = effectiveDistanceFt * distancePixels;
        shape = {
          type: "rectangle",
          x,
          y,
          width: sidePx,
          height: sidePx,
        };
      }
      else {
        const dirRad = (directionDeg * Math.PI) / 180;
        const distPx = docDist * distancePixels;
        const dx = distPx * Math.cos(dirRad);
        const dy = distPx * Math.sin(dirRad);
        const widthPx = Math.abs(dx);
        const heightPx = Math.abs(dy);
        effectiveDistanceFt = specDist ?? Math.max(widthPx, heightPx) / distancePixels;
        shape = {
          type: "rectangle",
          x: dx >= 0 ? x : x + dx,
          y: dy >= 0 ? y : y + dy,
          width: widthPx,
          height: heightPx,
        };
      }
      break;
    default:
      effectiveDistanceFt = docDist ?? specDist ?? 20;
      shape = {
        type: "circle",
        x,
        y,
        radius: effectiveDistanceFt * distancePixels,
      };
      break;
  }

  const docElev = hasFiniteNumericValue(doc.elevation) ? Number(doc.elevation) : 0;
  const originElevationFt = isSelfOriginTemplate ? casterElevationFt : docElev;
  const docLevel = typeof doc.level === "string"
    ? doc.level
    : (doc.level?.id ?? doc.levelId ?? null);
  const resolvedLevelId = docLevel ?? casterToken?.document?.level ?? canvasObj?.level?.id ?? null;
  const sceneId = doc.parent?.id ?? template?.document?.parent?.id ?? canvasObj?.scene?.id ?? null;

  return buildFullRegionGeometry(shape, {
    fallbackType: shapeType,
    distanceFt: effectiveDistanceFt,
    pxPerFt: distancePixels,
    gridSizePx: gridWidthPx,
    gridDistanceFt: gridDistance,
    isSpread: Boolean(profile?.templateSpec?.isSpread),
    originPx: isSelfOriginTemplate ? { x, y } : null,
    originElevationFt,
    elevation: null,
    levels: resolvedLevelId ? [resolvedLevelId] : null,
    restriction: null,
    shapes: [shape],
    levelId: resolvedLevelId,
    sceneId,
  });
}

/**
 * Place a Foundry v14 AoE Region template (or use a provided region), capture tokens inside its
 * 3D elevation + Line-of-Effect volume, and defer instantaneous deletion / duration flag stamping
 * until post-commit confirmation so failed casts leave existing Regions untouched.
 *
 * @param actor
 * @param profile
 * @param options
 */
export async function placeAndCaptureSpellTemplate(actor, profile, options = {}) {
  const canvasObj = options.canvas ?? globalThis.canvas;
  const gameObj = options.game ?? globalThis.game;
  const isGM = Boolean(options.isGM ?? gameObj?.user?.isGM);

  const casterTokens = typeof actor?.getActiveTokens === "function" ? actor.getActiveTokens() : [];
  const casterToken = options.casterToken ?? casterTokens[0] ?? null;
  const casterElevationFt = Number(casterToken?.document?.elevation ?? 0);
  const casterOriginPx = casterToken?.center
    && typeof casterToken.center.x === "number" && typeof casterToken.center.y === "number"
    ? { x: casterToken.center.x, y: casterToken.center.y }
    : (typeof casterToken?.x === "number" && typeof casterToken?.y === "number"
        ? { x: casterToken.x, y: casterToken.y }
        : null);

  const tplType = String(profile.templateSpec?.type ?? "burst").toLowerCase();
  const isSelfOriginTemplate = profile.templateSpec?.selfOrigin === true
    || (profile.templateSpec?.selfOrigin !== false && (tplType === "cone" || tplType === "line" || tplType === "ray"));
  const distancePixels = Number(canvasObj?.dimensions?.distancePixels ?? 20) || 20;
  const gridDistance = Number(canvasObj?.grid?.distance ?? canvasObj?.dimensions?.distance ?? 5) || 5;
  const gridWidthPx = Math.max(1, Math.round(gridDistance * distancePixels));

  const buildCasterRegionAnchor = (activeCombat) => {
    const casterTokenId = casterToken?.document?.id ?? casterToken?.id ?? null;
    const combatantList = activeCombat
      ? (Array.isArray(activeCombat.combatants?.contents) ? activeCombat.combatants.contents : Array.from(activeCombat.combatants ?? []))
      : [];
    const casterCombatant = combatantList.find(
      (c) => (casterTokenId && (c?.tokenId === casterTokenId || c?.token?.id === casterTokenId))
        || (actor?.uuid && c?.actor?.uuid === actor.uuid),
    ) ?? null;
    return {
      originCombatId: activeCombat?.id ?? null,
      casterAnchor: {
        combatantId: casterCombatant?.id ?? null,
        tokenId: casterTokenId,
        actorUuid: actor?.uuid ?? null,
      },
      targetAnchor: null,
    };
  };

  if (options.placedRegion) {
    const region = options.placedRegion;
    const regionElev = typeof region.elevation?.bottom === "number" && Number.isFinite(region.elevation.bottom)
      ? region.elevation.bottom
      : 0;
    const originElevationFt = isSelfOriginTemplate ? casterElevationFt : regionElev;
    const rawTokens = typeof region.getTokensWithin === "function"
      ? Array.from(region.getTokensWithin({
          checkElevation: true,
          checkLoE: true,
          isSpread: Boolean(profile.templateSpec?.isSpread),
          originPx: isSelfOriginTemplate ? casterOriginPx : null,
          originElevationFt,
          radiusFt: profile.templateSpec?.distanceFt,
          excludeHiddenForPlayers: !isGM,
        }))
      : [];
    const shape0 = region.shapes?.[0] ?? null;
    const regionGeometry = buildFullRegionGeometry(shape0, {
      fallbackType: profile.templateSpec?.type ?? "circle",
      distanceFt: profile.templateSpec?.distanceFt ?? 20,
      pxPerFt: distancePixels,
      gridSizePx: gridWidthPx,
      gridDistanceFt: gridDistance,
      isSpread: Boolean(profile.templateSpec?.isSpread),
      originPx: isSelfOriginTemplate ? casterOriginPx : null,
      originElevationFt,
      elevation: region.elevation ?? null,
      levels: region.levels ?? null,
      restriction: region.restriction ?? null,
      shapes: region.shapes ?? null,
      levelId: casterToken?.document?.level ?? canvasObj?.level?.id ?? null,
      sceneId: region.parent?.id ?? canvasObj?.scene?.id ?? null,
    });
    const finalizePlacedRegion = async () => {
      if (profile.isInstantaneous && region.id && typeof region.delete === "function") {
        try {
          await region.delete();
        }
        catch {
          // Non-fatal cleanup
        }
      }
      else if (!profile.isInstantaneous && typeof region.update === "function") {
        const currentWorldTime = Number(gameObj?.time?.worldTime ?? 0);
        const activeCombat = gameObj?.combat?.started ? gameObj.combat : null;
        const anchorMeta = buildCasterRegionAnchor(activeCombat);
        const expiresAtWorldTime = profile.durationSeconds === null
          ? null
          : currentWorldTime + profile.durationSeconds;
        const expiresOnRound = activeCombat && profile.durationSeconds !== null
          ? activeCombat.round + Math.max(1, Math.ceil(profile.durationSeconds / 6))
          : null;
        try {
          await region.update({
            "flags.pf1-next": {
              spellRegion: true,
              spellId: profile.spellId,
              spellName: profile.spellName,
              casterActorUuid: actor?.uuid ?? null,
              ...anchorMeta,
              isInstantaneous: false,
              created: currentWorldTime,
              duration: profile.durationSeconds,
              expiresAtWorldTime,
              combat: activeCombat?.id ?? null,
              round: activeCombat?.round ?? null,
              expiresOnRound,
              expiryTiming: "caster-turn-start",
            },
          });
        }
        catch {
          // Non-fatal
        }
      }
    };
    return {
      cancelled: false,
      tokens: rawTokens,
      regionGeometry,
      regionId: profile.isInstantaneous ? null : (region.id ?? null),
      finalizePlacedRegion,
    };
  }

  const selectiveMaxExclusions = Math.max(0, Math.floor(Number(profile.selectiveMaxExclusions ?? 0) || 0));
  const abilityTemplateCls = options.abilityTemplateClass ?? globalThis.pf1?.canvas?.AbilityTemplate;
  const hasAbilityTemplate = typeof abilityTemplateCls?.fromData === "function";
  const hasExplicitTargets = Array.isArray(options.targets);
  const shouldUseAbilityTemplate = Boolean(
    profile.templateSpec
    && !options.skipTemplate
    && hasAbilityTemplate
    && (
      options.useAbilityTemplate === true
      || (selectiveMaxExclusions > 0 && options.useAbilityTemplate !== false && !hasExplicitTargets)
    ),
  );

  // Interactive AbilityTemplate placement path: used when explicitly requested
  // OR automatically for live Selective Spell casts when no targets are pre-supplied.
  if (shouldUseAbilityTemplate) {
    const rawTplType = String(profile.templateSpec.type ?? "circle").toLowerCase();
    let mappedTemplateType;
    switch (rawTplType) {
      case "cone":
        mappedTemplateType = "cone";
        break;
      case "line":
      case "ray":
        mappedTemplateType = "ray";
        break;
      case "rect":
      case "rectangle":
        mappedTemplateType = "rect";
        break;
      default:
        mappedTemplateType = "circle";
        break;
    }
    const templateColor = profile.templateSpec.color ?? gameObj?.user?.color ?? "#3a7ca5";
    const templateData = {
      type: mappedTemplateType,
      t: mappedTemplateType,
      distance: profile.templateSpec.distanceFt,
      x: casterOriginPx?.x ?? 0,
      y: casterOriginPx?.y ?? 0,
      color: templateColor,
      fillColor: templateColor,
      flags: {
        "pf1-next": {
          spellId: profile.spellId,
          spellName: profile.spellName,
          casterActorUuid: actor?.uuid ?? null,
          selectiveMaxExclusions,
        },
      },
    };
    let template;
    try {
      template = abilityTemplateCls.fromData(templateData, {
        action: options.action,
        casterToken,
        selectiveMaxExclusions,
      });
    }
    catch {
      template = null;
    }
    if (template && typeof template.drawPreview === "function") {
      let placed;
      try {
        placed = await template.drawPreview(options.event ?? null);
      }
      catch {
        return {
          cancelled: true,
          tokens: [],
          regionGeometry: null,
          regionId: null,
          selectiveExcludedIds: [],
        };
      }
      if (placed === false || placed === null || placed === undefined || placed?.result === false) {
        return {
          cancelled: true,
          tokens: [],
          regionGeometry: null,
          regionId: null,
          selectiveExcludedIds: [],
        };
      }
      const doc = placed?.document ?? template?.document ?? placed;
      const regionGeometry = buildRegionGeometryFromAbilityTemplate(doc, template, profile, {
        canvasObj,
        casterToken,
        casterElevationFt,
        isSelfOriginTemplate,
        distancePixels,
        gridWidthPx,
        gridDistance,
      });
      const flagExcludedIds = doc?.flags?.["pf1-next"]?.selectiveExcludedIds
        ?? (typeof doc?.getFlag === "function" ? doc.getFlag("pf1-next", "selectiveExcludedIds") : null);
      const rawExcludedIds = Array.isArray(placed?.selectiveExcludedIds)
        ? placed.selectiveExcludedIds
        : (Array.isArray(flagExcludedIds) ? flagExcludedIds : []);

      // Recover all visible tokens captured by the template (including Shift+Click excluded allies
      // that AbilityTemplate._previewTargets removes from game.user.targets during aiming).
      const placeables = Array.isArray(canvasObj?.tokens?.placeables) ? canvasObj.tokens.placeables : [];
      const rawSceneTokens = canvasObj?.scene?.tokens;
      let sceneTokens = [];
      if (Array.isArray(rawSceneTokens)) {
        sceneTokens = rawSceneTokens;
      }
      else if (Array.isArray(rawSceneTokens?.contents)) {
        sceneTokens = rawSceneTokens.contents;
      }
      else if (rawSceneTokens && typeof rawSceneTokens[Symbol.iterator] === "function") {
        sceneTokens = Array.from(rawSceneTokens);
      }
      const userTargets = Array.from(gameObj?.user?.targets ?? []);
      const tokenById = new Map();
      for (const tok of [...placeables, ...sceneTokens, ...userTargets]) {
        const tid = String(tok?.document?.id ?? tok?.id ?? "");
        if (tid && !tokenById.has(tid)) tokenById.set(tid, tok);
      }

      const captureViaGeometry = () => {
        if (!regionGeometry) return [];
        const runtimeForGeom = { game: gameObj, canvas: canvasObj };
        if (placeables.length > 0) {
          const candidates = [...placeables];
          const seenIds = new Set(candidates.map((t) => String(t?.document?.id ?? t?.id ?? "")).filter(Boolean));
          for (const tok of sceneTokens) {
            const tid = String(tok?.document?.id ?? tok?.id ?? "");
            if (!tid || seenIds.has(tid)) continue;
            seenIds.add(tid);
            candidates.push(tok);
          }
          return candidates.filter((tok) => {
            if (!tok) return false;
            if (!isGM && isTokenHiddenOrSecretForPlayer(tok)) return false;
            return evaluateReplayGeometryContainsToken(regionGeometry, tok, runtimeForGeom, {
              originScene: canvasObj?.scene,
            });
          });
        }
        if (canvasObj?.scene && sceneTokens.length > 0) {
          return evaluateTokensOnSceneForGeometry(canvasObj.scene, regionGeometry, runtimeForGeom, {
            excludeHiddenForPlayers: !isGM,
            isGM,
          });
        }
        return [];
      };

      let rawCap;
      if (hasExplicitTargets) {
        rawCap = options.targets;
      }
      else {
        let fromTemplate = [];
        const templateDestroyed = template.destroyed === true || template.template?.destroyed === true;
        if (!templateDestroyed && typeof template.getTokensWithin === "function") {
          try {
            fromTemplate = Array.from(template.getTokensWithin() ?? []);
          }
          catch {
            fromTemplate = [];
          }
        }
        if (fromTemplate.length > 0) {
          rawCap = fromTemplate;
        }
        else if (regionGeometry) {
          const fromGeometry = captureViaGeometry();
          if (fromGeometry.length > 0) {
            rawCap = fromGeometry;
          }
          else if (Array.isArray(placed?.targetSummary?.visibleTokenIds) && placed.targetSummary.visibleTokenIds.length > 0) {
            rawCap = placed.targetSummary.visibleTokenIds
              .map((id) => tokenById.get(String(id)))
              .filter(Boolean);
          }
          else {
            rawCap = userTargets;
          }
        }
        else if (Array.isArray(placed?.targetSummary?.visibleTokenIds)) {
          const fromSummary = placed.targetSummary.visibleTokenIds
            .map((id) => tokenById.get(String(id)))
            .filter(Boolean);
          rawCap = fromSummary.length > 0 ? fromSummary : userTargets;
        }
        else {
          rawCap = userTargets;
        }
      }

      const visibleTokens = rawCap.filter((t) => {
        if (!t) return false;
        if (!hasExplicitTargets && !isGM && isTokenHiddenOrSecretForPlayer(t)) {
          return false;
        }
        return true;
      });
      const visibleIds = new Set(
        visibleTokens.map((t) => String(t?.document?.id ?? t?.id ?? "")).filter(Boolean),
      );
      const sanitizedExcludedIds = [];
      if (selectiveMaxExclusions > 0) {
        const seen = new Set();
        for (const rawId of rawExcludedIds) {
          if (sanitizedExcludedIds.length >= selectiveMaxExclusions) break;
          const id = String(rawId ?? "");
          if (!id || seen.has(id)) continue;
          if (!visibleIds.has(id)) continue;
          if (!isGM) {
            const candidateTok = tokenById.get(id)
              ?? rawCap.find((t) => String(t?.document?.id ?? t?.id ?? "") === id)
              ?? null;
            if (candidateTok && isTokenHiddenOrSecretForPlayer(candidateTok)) continue;
          }
          seen.add(id);
          sanitizedExcludedIds.push(id);
        }
      }

      return {
        cancelled: false,
        tokens: visibleTokens,
        regionGeometry,
        regionId: null,
        template: placed,
        selectiveExcludedIds: sanitizedExcludedIds,
        hadExplicitSelectiveExclusions: rawExcludedIds.length > 0,
        usedAbilityTemplate: true,
      };
    }
  }

  if (
    profile.templateSpec
    && !options.skipTemplate
    && options.useAbilityTemplate !== true
    && canvasObj?.scene
    && canvasObj?.regions
    && typeof canvasObj.regions.placeRegion === "function"
  ) {
    const radiusPx = profile.templateSpec.distanceFt * distancePixels;
    const shapeData = buildRegionShapeForTemplate(
      profile.templateSpec.type,
      radiusPx,
      { x: 0, y: 0 },
      canvasObj.grid?.isHexagonal ? 60 : 90,
      gridWidthPx,
    );
    const currentWorldTime = Number(gameObj?.time?.worldTime ?? 0);
    const activeCombat = gameObj?.combat?.started ? gameObj.combat : null;
    const anchorMeta = buildCasterRegionAnchor(activeCombat);
    // Master Spec v2.5 L6: attach to caster token + caster level ONLY when `templateSpec.selfOrigin === true`!
    const attachToCasterToken = profile.templateSpec.type === "emanation"
      && profile.templateSpec.selfOrigin === true
      && !profile.isInstantaneous
      && Boolean(casterToken?.document?.id);
    const resolvedLevelId = attachToCasterToken && casterToken?.document?.level
      ? casterToken.document.level
      : (canvasObj.level?.id ?? null);
    const regionData = {
      name: `${profile.spellName} (${actor?.name ?? "Caster"})`,
      color: profile.templateSpec.color ?? gameObj?.user?.color ?? "#3a7ca5",
      shapes: [shapeData],
      highlightMode: "coverage",
      displayMeasurements: false,
      visibility: globalThis.CONST?.REGION_VISIBILITY?.ALWAYS ?? 2,
      restriction: { enabled: true, type: "move", priority: 0 },
      ...(resolvedLevelId ? { levels: [resolvedLevelId] } : {}),
      ...(attachToCasterToken ? { attachment: { token: casterToken.document.id } } : {}),
      flags: {
        "pf1-next": {
          spellRegion: true,
          spellId: profile.spellId,
          spellName: profile.spellName,
          casterActorUuid: actor?.uuid ?? null,
          ...anchorMeta,
          isInstantaneous: profile.isInstantaneous,
          selectiveMaxExclusions,
          created: currentWorldTime,
          duration: profile.durationSeconds,
          expiresAtWorldTime: profile.durationSeconds === null ? null : currentWorldTime + profile.durationSeconds,
          combat: activeCombat?.id ?? null,
          round: activeCombat?.round ?? null,
          expiresOnRound: activeCombat && profile.durationSeconds !== null
            ? activeCombat.round + Math.max(1, Math.ceil(profile.durationSeconds / 6))
            : null,
          expiryTiming: "caster-turn-start",
        },
      },
    };

    const placed = await canvasObj.regions.placeRegion(regionData, {
      create: false,
      allowEmpty: true,
    });
    if (!placed || !Array.isArray(placed.shapes) || placed.shapes.length === 0) {
      return { cancelled: true, tokens: [], regionGeometry: null, regionId: null };
    }

    const placedElev = typeof placed.elevation?.bottom === "number" && Number.isFinite(placed.elevation.bottom)
      ? placed.elevation.bottom
      : 0;
    const originElevationFt = isSelfOriginTemplate ? casterElevationFt : placedElev;
    const captured = typeof placed.getTokensWithin === "function"
      ? Array.from(placed.getTokensWithin({
          checkElevation: true,
          checkLoE: true,
          isSpread: Boolean(profile.templateSpec?.isSpread),
          originPx: isSelfOriginTemplate ? casterOriginPx : null,
          originElevationFt,
          radiusFt: profile.templateSpec.distanceFt,
          excludeHiddenForPlayers: !isGM,
        }))
      : [];

    const s0 = placed.shapes[0];
    const regionGeometry = buildFullRegionGeometry(s0, {
      fallbackType: profile.templateSpec.type,
      distanceFt: profile.templateSpec.distanceFt,
      pxPerFt: distancePixels,
      gridSizePx: gridWidthPx,
      gridDistanceFt: gridDistance,
      isSpread: Boolean(profile.templateSpec?.isSpread),
      originPx: isSelfOriginTemplate ? casterOriginPx : null,
      originElevationFt,
      elevation: placed.elevation ?? null,
      levels: placed.levels ?? regionData.levels ?? null,
      restriction: placed.restriction ?? regionData.restriction ?? null,
      shapes: placed.shapes ?? null,
      levelId: resolvedLevelId,
      sceneId: placed.parent?.id ?? canvasObj.scene?.id ?? null,
    });

    let regionId = null;
    let createdRegionDoc = null;
    const createDurationRegion = async () => {
      if (profile.isInstantaneous || typeof canvasObj.scene.createEmbeddedDocuments !== "function") {
        return null;
      }
      try {
        const created = await canvasObj.scene.createEmbeddedDocuments("Region", [
          typeof placed.toObject === "function" ? placed.toObject() : regionData,
        ]);
        createdRegionDoc = created?.[0] ?? null;
        regionId = createdRegionDoc?.id ?? null;
        return createdRegionDoc;
      }
      catch {
        // Non-fatal: continue posting spell card even if duration region creation fails
        return null;
      }
    };
    if (!options.deferDurationRegionCreate) {
      await createDurationRegion();
    }

    return {
      cancelled: false,
      tokens: captured,
      regionGeometry,
      regionId,
      createdRegionDoc,
      ...(options.deferDurationRegionCreate ? { commitDurationRegion: createDurationRegion } : {}),
    };
  }

  // Fallback: explicit `options.targets` or current `game.user.targets`
  const rawTargets = hasExplicitTargets
    ? options.targets
    : Array.from(gameObj?.user?.targets ?? []);
  const secretDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;
  const visibleTokens = rawTargets.filter((t) => {
    if (!t) return false;
    // Keep explicitly supplied targets intact for GM private snapshot resolution;
    // `buildSpellChatCardViewModel({ viewer: "player" })` & `visibleTargetRefs` strictly redact hidden/SECRET tokens!
    if (!hasExplicitTargets && !isGM && (t.document?.hidden === true || t.document?.disposition === secretDisp)) {
      return false;
    }
    return true;
  });

  return { cancelled: false, tokens: visibleTokens, regionGeometry: null, regionId: null };
}

/**
 * Execute a complete PF1e-Next spell cast from the Alt Sheet or Metamagic Drawer:
 * - Validates ownership & live spell slots/rod charges before template placement.
 * - Captures 3D LoE Region targets (auto-clearing instantaneous Regions).
 * - Resolves Empower/Maximize/Heighten/Persistent/Selective, SR, Saves, Evasion/Mettle/ER.
 * - Posts a strictly player-safe redacted `spell-next-card.hbs` ChatMessage and freezes the
 *   authoritative GM snapshot in GM's private `scope: "user"` store (`pf1.gmAttackSnapshots`).
 *
 * @param root0
 * @param root0.actor
 * @param root0.spell
 * @param root0.actionId
 * @param root0.pf1NextMetamagic
 * @param root0.useStoredOverlay
 * @param root0.isGM
 * @param root0.gmPrivacyMode
 * @param root0.saveResolutionMode
 * @param root0.targets
 * @param root0.placedRegion
 * @param root0.skipTemplate
 * @param root0.skipRodDebit
 * @param root0.useAbilityTemplate
 * @param root0.abilityTemplateClass
 * @param root0.action
 * @param root0.event
 * @param root0.excludedTargetIds
 * @param root0.rng
 * @param root0.runtime
 */
export async function executeSpellCast({
  actor,
  spell,
  actionId = null,
  pf1NextMetamagic = null,
  useStoredOverlay = false,
  isGM,
  gmPrivacyMode,
  saveResolutionMode = "auto-npc-prompt-pc",
  targets,
  placedRegion = null,
  skipTemplate = false,
  skipRodDebit = false,
  useAbilityTemplate,
  abilityTemplateClass = null,
  action = null,
  event = null,
  excludedTargetIds = [],
  rng = null,
  runtime = null,
} = {}) {
  const uiObj = runtime?.ui ?? globalThis.ui;
  const gameObj = runtime?.game ?? globalThis.game;
  const resolvedIsGM = isGM === undefined ? Boolean(gameObj?.user?.isGM) : Boolean(isGM);

  if (!resolvedIsGM && actor?.isOwner !== true) {
    uiObj?.notifications?.warn?.("Only the GM or owner can cast spells for this actor.");
    return { blocked: true, reason: "not-owner" };
  }
  if (!spell) {
    uiObj?.notifications?.warn?.("Spell item could not be found.");
    return { blocked: true, reason: "missing-spell" };
  }

  const ChatMsg = runtime?.ChatMessage ?? globalThis.ChatMessage;
  const renderTpl = runtime?.foundry?.applications?.handlebars?.renderTemplate
    ?? globalThis.foundry?.applications?.handlebars?.renderTemplate
    ?? globalThis.renderTemplate;
  const resolvedPrivacy = gmPrivacyMode === undefined
    ? (gameObj?.settings?.get?.(PF1CONST.SYSTEM_ID, "showNpcDcAndAc") !== "always")
    : Boolean(gmPrivacyMode);

  const profile = extractSpellActionProfile(spell, actor, { pf1NextMetamagic, actionId, useStoredOverlay });

  // 1. Validate resources upfront BEFORE opening template placement
  const validation = validateSpellCastResources(actor, spell, profile);
  if (!validation.ok) {
    uiObj?.notifications?.warn?.(validation.reason);
    return { blocked: true, reason: validation.reason };
  }

  // 2. Capture targets via v14 Region placement or explicit user targets
  const canvasObj = runtime?.canvas ?? globalThis.canvas;
  const casterTokens = typeof actor?.getActiveTokens === "function" ? actor.getActiveTokens() : [];
  const casterToken = casterTokens[0]
    ?? actor?.token?.object
    ?? (Array.isArray(canvasObj?.tokens?.placeables)
      ? canvasObj.tokens.placeables.find((t) => t?.actor === actor || (actor?.id && t?.actor?.id === actor.id))
      : null)
    ?? null;
  const capture = await placeAndCaptureSpellTemplate(actor, profile, {
    canvas: canvasObj,
    game: gameObj,
    isGM: resolvedIsGM,
    casterToken,
    targets,
    placedRegion,
    skipTemplate,
    deferDurationRegionCreate: true,
    ...(useAbilityTemplate === undefined ? {} : { useAbilityTemplate }),
    ...(abilityTemplateClass ? { abilityTemplateClass } : {}),
    ...(action === null ? {} : { action }),
    ...(event === null ? {} : { event }),
  });
  if (capture.cancelled) {
    uiObj?.notifications?.info?.(`Cancelled casting ${profile.spellName}.`);
    return { cancelled: true };
  }

  const secretDisp = globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;
  const casterTokenHidden = Boolean(
    profile.casterIsNpc
    && (casterToken?.document?.hidden === true || casterToken?.document?.disposition === secretDisp),
  );
  let rawPublicCaster = String(actor?.name ?? "Caster");
  if (casterTokenHidden) {
    rawPublicCaster = "Caster";
  }
  else if (casterToken) {
    rawPublicCaster = getPublicTokenNameForPlayers(casterToken, profile.casterIsNpc);
  }
  else if (
    profile.casterIsNpc
    && [0, 10, 20, 40].includes(actor?.prototypeToken?.displayName)
  ) {
    rawPublicCaster = "Caster";
  }
  const casterPublicName = rawPublicCaster === "Target" ? "Caster" : rawPublicCaster;

  // Helper to roll 1d100 deterministically or via Foundry Roll
  const rollPercentDie = async () => {
    if (typeof rng === "function") {
      return Math.max(1, Math.min(100, Math.floor(rng() * 100) + 1));
    }
    if (rng && typeof rng.rollDie === "function") {
      return Math.max(1, Math.min(100, Math.trunc(rng.rollDie(100))));
    }
    const RollCtor = runtime?.Roll ?? globalThis.Roll;
    if (typeof RollCtor === "function") {
      try {
        const r = new RollCtor("1d100");
        await r.evaluate();
        if (Number.isFinite(Number(r.total))) {
          return Math.max(1, Math.min(100, Math.trunc(Number(r.total))));
        }
      }
      catch {
        // Fallback below
      }
    }
    return Math.floor(Math.random() * 100) + 1;
  };

  // Wave 16B #9: Whisper NPC / non-player-owned / hidden-caster spell failure cards strictly to GM
  // (failing closed if GM recipients are empty so NPC names/spells/ASF NEVER leak publicly!).
  const postSpellFailureChat = async ({ title, failureMsg, extraFlags }) => {
    const casterIsPrivate = Boolean(
      profile.casterIsNpc
      || actor?.hasPlayerOwner === false
      || casterTokenHidden,
    );
    let whisperIds;
    if (casterIsPrivate) {
      const fromHelper = typeof ChatMsg?.getWhisperRecipients === "function"
        ? ChatMsg.getWhisperRecipients("GM")
        : null;
      const resolvedGmIds = Array.isArray(fromHelper) && fromHelper.length > 0
        ? fromHelper.map((u) => (typeof u === "string" ? u : u?.id)).filter(Boolean)
        : Array.from(gameObj?.users ?? [])
            .filter((u) => u?.isGM === true && u?.id)
            .map((u) => u.id);
      if (resolvedGmIds.length === 0) {
        // Fail closed: never leak private NPC spell failure to public chat!
        return null;
      }
      whisperIds = resolvedGmIds;
    }
    if (ChatMsg && typeof ChatMsg.create === "function") {
      try {
        const speaker = typeof ChatMsg.getSpeaker === "function"
          ? ChatMsg.getSpeaker({ actor })
          : { alias: actor?.name ?? "Caster" };
        return await ChatMsg.create({
          speaker,
          ...(whisperIds ? { whisper: whisperIds } : {}),
          content: `<div class="pf1-next-card pf1-next-asf-failure"><strong>${profile.spellName} — ${title}</strong><p>${failureMsg}</p></div>`,
          flags: {
            "pf1-next": {
              type: "spell-failure",
              spellId: profile.spellId,
              spellName: profile.spellName,
              ...extraFlags,
            },
          },
        });
      }
      catch {
        return null;
      }
    }
    return null;
  };

  // 3. Roll Arcane Spell Failure / Deafened verbal failure BEFORE creating duration regions or rolling damage/saves
  //    (Wave 9 #15: preserves RNG order and prevents wasted canvas region churn; slot is spent on failure per CRB pp. 83, 566!).
  const shouldRollAsf = profile.kind === "arcane"
    && !profile.isSpellLike
    && profile.components?.somatic === true
    && !profile.isStill
    && profile.asfTotal > 0;
  const shouldRollDeafened = !profile.isSpellLike
    && profile.kind !== "psychic"
    && profile.components?.verbal === true
    && !profile.isSilent
    && actorHasStatusOrBuff(actor, ["deafened"], /\bdeafened\b/i);

  let preCommittedTx = null;
  const ensureCommitted = async () => {
    if (preCommittedTx) return { blocked: false, tx: preCommittedTx };
    const actorCommitKey = actor ? getActorLockKey(actor) : null;
    const commitOutcome = await withActorLock(actorCommitKey, async () => {
      const recheck = validateSpellCastResources(actor, spell, profile);
      if (!recheck.ok) {
        return { blocked: true, reason: recheck.reason };
      }
      const tx = await commitSpellResources(actor, spell, profile, { skipRodDebit });
      return { blocked: false, tx };
    });
    if (!commitOutcome.blocked) {
      preCommittedTx = commitOutcome.tx;
    }
    return commitOutcome;
  };

  if (shouldRollAsf || shouldRollDeafened) {
    // Check Shadow Magic legality BEFORE spending a slot on an illegal shadow cast!
    if (profile.shadowMagic) {
      const shadowProbe = resolveSpellCast({
        id: profile.spellId,
        spellName: profile.spellName,
        spellLevel: profile.effectiveDcSpellLevel,
        caster: { id: String(actor?.id ?? "caster"), name: String(actor?.name ?? "Caster"), casterLevel: profile.casterLevel },
        sr: profile.sr,
        shadowMagic: profile.shadowMagic,
        targets: [],
      });
      if (shadowProbe.blocked) {
        const blockMsg = shadowProbe.blockedReason ?? `Casting ${profile.spellName} is blocked by spell legality rules.`;
        uiObj?.notifications?.warn?.(blockMsg);
        return { blocked: true, reason: blockMsg, profile, resolution: shadowProbe };
      }
    }

    let commitOutcome;
    try {
      commitOutcome = await ensureCommitted();
    }
    catch (err) {
      uiObj?.notifications?.warn?.(`Could not spend spell slot for ${profile.spellName}: ${err?.message ?? "write error"}`);
      return { blocked: true, reason: "resource-commit-failed", error: err };
    }
    if (commitOutcome.blocked) {
      uiObj?.notifications?.warn?.(commitOutcome.reason);
      return { blocked: true, reason: commitOutcome.reason };
    }

    if (shouldRollAsf) {
      const asfRoll = await rollPercentDie();
      if (asfRoll <= profile.asfTotal) {
        const failureMsg = `Arcane Spell Failure! Rolled ${asfRoll}% vs ${profile.asfTotal}% ASF — ${profile.spellName} fails and its slot is expended.`;
        uiObj?.notifications?.warn?.(failureMsg);
        const failureChat = await postSpellFailureChat({
          title: "Arcane Spell Failure",
          failureMsg,
          extraFlags: { asfRoll, asfTotal: profile.asfTotal },
        });
        return {
          cast: false,
          spellFailure: true,
          asfRoll,
          asfTotal: profile.asfTotal,
          profile,
          chatMessage: failureChat,
          rodDebited: preCommittedTx.rodDebited,
          rodRemainingUses: preCommittedTx.rodRemainingUses,
        };
      }
    }

    if (shouldRollDeafened) {
      const deafRoll = await rollPercentDie();
      if (deafRoll <= 20) {
        const failureMsg = `Deafened Spell Failure! Rolled ${deafRoll}% vs 20% verbal failure — ${profile.spellName} fails and its slot is expended (CRB p. 566).`;
        uiObj?.notifications?.warn?.(failureMsg);
        const failureChat = await postSpellFailureChat({
          title: "Deafened Verbal Failure",
          failureMsg,
          extraFlags: { deafenedFailureRoll: deafRoll, deafenedFailureChance: 20 },
        });
        return {
          cast: false,
          spellFailure: true,
          deafenedFailure: true,
          deafenedFailureRoll: deafRoll,
          profile,
          chatMessage: failureChat,
          rodDebited: preCommittedTx.rodDebited,
          rodRemainingUses: preCommittedTx.rodRemainingUses,
        };
      }
    }
  }

  // 4. Build normalized target inputs (honoring hidden/SECRET, displayName privacy, protective buffs & contextual aura save modifiers)
  const targetInputs = capture.tokens
    .map((tok) => buildSpellTargetInputFromToken(tok, {
      isGM: resolvedIsGM,
      spellContext: profile.spellContext,
    }))
    .filter(Boolean);

  const hiddenIdsForPlayer = resolvedIsGM
    ? null
    : new Set(
        capture.tokens
          .filter((tok) => isTokenHiddenOrSecretForPlayer(tok))
          .map((tok) => String(tok?.document?.id ?? tok?.id ?? ""))
          .filter(Boolean),
      );
  const selectiveTargetInputs = hiddenIdsForPlayer
    ? targetInputs.filter((ti) => !hiddenIdsForPlayer.has(String(ti?.id ?? "")))
    : targetInputs;
  const callerHasExplicit = Array.isArray(excludedTargetIds) && excludedTargetIds.length > 0;
  const rawExplicitExcluded = callerHasExplicit
    ? excludedTargetIds
    : (Array.isArray(capture.selectiveExcludedIds) ? capture.selectiveExcludedIds : []);
  const explicitExcludedForSelection = hiddenIdsForPlayer
    ? rawExplicitExcluded.filter((rawId) => !hiddenIdsForPlayer.has(String(rawId ?? "")))
    : rawExplicitExcluded;
  const selectiveExcluded = selectSelectiveExcludedIds(
    selectiveTargetInputs,
    profile.casterIsNpc,
    profile.selectiveMaxExclusions,
    explicitExcludedForSelection,
    {
      isGM: resolvedIsGM,
      allowAutoFallback: !(callerHasExplicit || capture.hadExplicitSelectiveExclusions === true),
      casterDisposition: casterToken?.document?.disposition ?? actor?.prototypeToken?.disposition,
    },
  );

  // 5. Roll typed spell damage (per projectile for multi-ray / multi-missile spells!) with PF1e Empower / Maximize rules
  const projectileDamageParts = [];
  let rolledDamage;
  if (profile.projectileCount > 1 && profile.damageSpecs.length > 0) {
    const allRolls = [];
    let grandTotal = 0;
    const perRayTotals = [];
    for (let i = 0; i < profile.projectileCount; i += 1) {
      const r = await rollSpellDamageParts(profile.damageSpecs, {
        isEmpowered: profile.isEmpowered,
        isMaximized: profile.isMaximized,
        rng,
      });
      projectileDamageParts.push(r.parts);
      allRolls.push(...r.rolls);
      grandTotal += r.totalRaw;
      perRayTotals.push(r.totalRaw);
    }
    const baseSpecLabel = profile.damageSpecs.map((s) => `${s.formula} ${s.damageType || "untyped"}`).join(" + ");
    rolledDamage = {
      parts: projectileDamageParts[0] ?? [],
      totalRaw: grandTotal,
      formulaLabel: `${profile.projectileCount}× (${baseSpecLabel}) [${perRayTotals.join(", ")}] (${grandTotal})`,
      rolls: allRolls,
    };
  }
  else {
    rolledDamage = await rollSpellDamageParts(profile.damageSpecs, {
      isEmpowered: profile.isEmpowered,
      isMaximized: profile.isMaximized,
      rng,
    });
    if (rolledDamage.parts.length > 0) {
      projectileDamageParts.push(rolledDamage.parts);
    }
  }

  const touchLabel = profile.touchAttackKind === "melee-touch" ? "Melee Touch" : "Ranged Touch";
  const signBonus = `${profile.touchAttackBonus >= 0 ? "+" : ""}${profile.touchAttackBonus}`;
  const touchAttackBanner = profile.requiresTouchAttack
    ? `${touchLabel} ${signBonus}${profile.projectileCount > 1 ? ` (${profile.projectileCount} rays)` : ""}`
    : null;
  const effectiveFormulaLabel = [touchAttackBanner, rolledDamage.formulaLabel].filter(Boolean).join(" · ") || null;

  const isForceAttack = profile.spellContext.descriptors.includes("force")
    || profile.damageSpecs.some((s) => String(s.damageType ?? "").toLowerCase() === "force");
  const touchAttackSpec = profile.requiresTouchAttack
    ? {
        kind: profile.touchAttackKind,
        bonus: profile.touchAttackBonus,
        attackMode: isForceAttack ? "force" : (profile.touchAttackKind === "melee-touch" ? "melee" : "ranged"),
        critThreatMin: profile.critThreatMin,
        critMultiplier: profile.critMultiplier,
        projectileCount: profile.projectileCount,
        ...(projectileDamageParts.length > 0 ? { projectileDamageParts } : {}),
      }
    : undefined;

  // 6. Resolve spell cast via pure TS engine
  const resolution = resolveSpellCast({
    id: profile.spellId,
    spellName: profile.spellName,
    spellLevel: profile.effectiveDcSpellLevel,
    school: profile.school ?? undefined,
    img: profile.img ?? undefined,
    caster: {
      id: String(actor?.id ?? "caster"),
      name: String(actor?.name ?? "Caster"),
      publicName: casterPublicName,
      casterLevel: profile.casterLevel,
      spellPenetrationBonus: profile.spellPenetrationBonus,
      isNpc: profile.casterIsNpc,
    },
    spellContext: profile.spellContext,
    sr: profile.sr,
    ...(profile.saveSpec ? { save: profile.saveSpec } : {}),
    ...(rolledDamage.parts.length > 0 ? { damageParts: rolledDamage.parts } : {}),
    ...(profile.conditions.length > 0 ? { conditions: profile.conditions } : {}),
    ...(profile.effectUuid ? { effectUuid: profile.effectUuid, effectLabel: profile.effectLabel ?? undefined } : {}),
    ...(profile.shadowMagic ? { shadowMagic: profile.shadowMagic } : {}),
    ...(profile.templateSpec ? { template: { type: profile.templateSpec.type, distance: profile.templateSpec.distanceFt } } : {}),
    ...(selectiveExcluded.length > 0 ? { excludedTargetIds: selectiveExcluded } : {}),
    saveResolutionMode,
    metamagicSummary: profile.metamagicSummary,
    damageFormulaLabel: effectiveFormulaLabel,
    ...(profile.energyPolarity && profile.energyPolarity !== "none" ? { energyPolarity: profile.energyPolarity } : {}),
    ...(profile.minHpFloor === undefined ? {} : { minHpFloor: profile.minHpFloor }),
    ...(profile.isAreaEffect ? { isAreaEffect: true } : {}),
    ...(profile.isMagicMissile ? { isMagicMissile: true } : {}),
    ...(profile.projectileCount > 1 ? { projectileCount: profile.projectileCount } : {}),
    ...(profile.isMagicMissile && projectileDamageParts.length > 1 ? { projectileDamageParts } : {}),
    ...(touchAttackSpec ? { touchAttack: touchAttackSpec } : {}),
    targets: targetInputs,
    ...(rng ? { rng } : {}),
  });

  let createdDurationRegionDoc = capture.createdRegionDoc ?? null;
  let finalRegionId = capture.regionId ?? null;
  const cleanupCreatedRegion = async () => {
    if (createdDurationRegionDoc && typeof createdDurationRegionDoc.delete === "function") {
      try {
        await createdDurationRegionDoc.delete();
        return;
      }
      catch {
        // Fall through to scene deleteEmbeddedDocuments
      }
    }
    const cObj = runtime?.canvas ?? globalThis.canvas;
    if (createdDurationRegionDoc?.id && typeof cObj?.scene?.deleteEmbeddedDocuments === "function") {
      try {
        await cObj.scene.deleteEmbeddedDocuments("Region", [createdDurationRegionDoc.id]);
      }
      catch {
        // Best-effort cleanup
      }
    }
  };

  // 6b. Master Spec v2.5 L4.4 Shadow Magic cast-time legality gate (block BEFORE rendering or spending slots!)
  if (resolution.blocked) {
    if (preCommittedTx) await preCommittedTx.rollback();
    await cleanupCreatedRegion();
    const blockMsg = resolution.blockedReason ?? `Casting ${profile.spellName} is blocked by spell legality rules.`;
    uiObj?.notifications?.warn?.(blockMsg);
    return { blocked: true, reason: blockMsg, profile, resolution };
  }

  // 7. Render strictly player-safe redacted HTML unconditionally (GM hydrates privately via client store!)
  const persistedViewer = "player";
  const persistedViewModel = buildSpellChatCardViewModel(resolution, {
    viewer: persistedViewer,
    gmPrivacyMode: resolvedPrivacy,
  });

  let htmlContent;
  try {
    htmlContent = typeof renderTpl === "function"
      ? await renderTpl(SPELL_NEXT_CARD_TEMPLATE, persistedViewModel)
      : `<div class="pf1-next-card pf1-next-spell-card" data-spell-id="${profile.spellId}">${profile.spellName}</div>`;
  }
  catch (err) {
    if (preCommittedTx) await preCommittedTx.rollback();
    await cleanupCreatedRegion();
    uiObj?.notifications?.warn?.(`Could not render ${profile.spellName} chat card: ${err?.message ?? "render error"}`);
    return { blocked: true, reason: "render-failed", error: err };
  }

  // 7b. Commit slot/rod atomically via `withActorLock` (if not already committed for ASF/Deafened roll)
  let resourceTx;
  try {
    const commitOutcome = await ensureCommitted();
    if (commitOutcome.blocked) {
      await cleanupCreatedRegion();
      uiObj?.notifications?.warn?.(commitOutcome.reason);
      return { blocked: true, reason: commitOutcome.reason };
    }
    resourceTx = commitOutcome.tx;
  }
  catch (err) {
    await cleanupCreatedRegion();
    uiObj?.notifications?.warn?.(`Could not spend spell slot for ${profile.spellName}: ${err?.message ?? "write error"}`);
    return { blocked: true, reason: "resource-commit-failed", error: err };
  }

  // 7c. Create duration region ONLY after ASF/Deafened & slot commit have succeeded!
  if (typeof capture.commitDurationRegion === "function") {
    createdDurationRegionDoc = await capture.commitDurationRegion();
    finalRegionId = createdDurationRegionDoc?.id ?? finalRegionId;
  }

  // Build strictly player-safe public replay metadata (ZERO NPC defenses, ZERO NPC CL/SP/formula/identity, ZERO hidden/SECRET targets!)
  const visibleTargetRefs = targetInputs
    .filter((t) => !t.hidden && t.disposition !== "secret")
    .map((t) => ({ id: t.id, uuid: t.targetUuid ?? null }));
  const visibleTargetIdSet = new Set(visibleTargetRefs.map((ref) => ref.id));
  const publicExcludedTargetIds = selectiveExcluded.filter((id) => visibleTargetIdSet.has(String(id)));
  const omitNpcCasterStats = resolvedPrivacy && profile.casterIsNpc;
  // Strict allowlist public serializer (Master Spec v2.5 L7.1): under omitNpcCasterStats,
  // copy ONLY `{ amount, damageType }` with ZERO formula `label`, omit `ChatMessage.rolls`,
  // and strip `speaker.actor` / `speaker.token`!
  const publicRawDamageParts = omitNpcCasterStats
    ? rolledDamage.parts.map((p) => ({
        amount: Math.max(0, Math.floor(p.amount)),
        damageType: p.damageType,
      }))
    : rolledDamage.parts;
  const publicDamageFormulaLabel = omitNpcCasterStats && rolledDamage.parts.length > 0
    ? rolledDamage.parts.map((p) => `${Math.max(0, Math.floor(p.amount))} ${p.damageType}`).join(" + ")
    : effectiveFormulaLabel;

  const publicFlags = {
    type: "spell-cast",
    gmPrivacyMode: resolvedPrivacy,
    ...(resolvedIsGM ? { authoringGmSessionId: getLocalGmSessionId({ game: gameObj }) } : {}),
    spellId: profile.spellId,
    spellName: profile.spellName,
    ...(omitNpcCasterStats ? {} : { casterActorUuid: actor?.uuid ?? null }),
    rawDamageParts: publicRawDamageParts,
    saveSpec: profile.saveSpec && !omitNpcCasterStats
      ? profile.saveSpec
      : (profile.saveSpec ? { type: profile.saveSpec.type, effect: profile.saveSpec.effect, persistent: Boolean(profile.saveSpec.persistent) } : null),
    template: profile.templateSpec ? { type: profile.templateSpec.type, distance: profile.templateSpec.distanceFt } : null,
    regionId: finalRegionId,
    spellReplay: {
      spellId: profile.spellId,
      spellName: profile.spellName,
      spellLevel: profile.effectiveDcSpellLevel,
      profileId: profile.spellbook?.bookId ?? null,
      isSpellLike: profile.isSpellLike,
      hasThoughtComponent: Boolean(!profile.isSpellLike && profile.components?.thought),
      school: profile.school,
      img: profile.img,
      caster: omitNpcCasterStats
        ? {
            id: "npc-caster",
            name: casterPublicName,
          }
        : {
            id: String(actor?.id ?? "caster"),
            name: String(actor?.name ?? "Caster"),
            casterLevel: profile.casterLevel,
            spellPenetrationBonus: profile.spellPenetrationBonus,
            isNpc: profile.casterIsNpc,
          },
      spellContext: omitNpcCasterStats
        ? { descriptors: profile.spellContext.descriptors }
        : profile.spellContext,
      sr: profile.sr,
      ...(profile.saveSpec && !omitNpcCasterStats ? { save: profile.saveSpec } : {}),
      rawDamageParts: publicRawDamageParts,
      conditions: profile.conditions,
      effectUuid: profile.effectUuid,
      effectLabel: profile.effectLabel,
      ...(profile.shadowMagic && !omitNpcCasterStats ? { shadowMagic: profile.shadowMagic } : {}),
      template: profile.templateSpec ? { type: profile.templateSpec.type, distance: profile.templateSpec.distanceFt } : null,
      excludedTargetIds: publicExcludedTargetIds,
      saveResolutionMode,
      metamagicSummary: profile.metamagicSummary,
      damageFormulaLabel: publicDamageFormulaLabel,
      ...(profile.energyPolarity && profile.energyPolarity !== "none" ? { energyPolarity: profile.energyPolarity } : {}),
      ...(profile.isAreaEffect ? { isAreaEffect: true } : {}),
      visibleTargetRefs,
      regionGeometry: capture.regionGeometry,
    },
    ...(resolvedPrivacy ? {} : { resolution: sanitizePublicSpellResolution(resolution) }),
  };

  // 7c. Master Spec v2.5 L6: Reserve ChatMessage `_id` before publication and request authoritative
  // originating-scene capture from the active GM on player AoE casts (using `{ keepId: true }`).
  const randomIdFn = runtime?.foundry?.utils?.randomID ?? globalThis.foundry?.utils?.randomID;
  const originSceneId = capture.regionGeometry?.sceneId
    ?? casterToken?.document?.parent?.id
    ?? canvasObj?.scene?.id
    ?? null;
  const shouldPrePubCapturePlayer = Boolean(
    !resolvedIsGM
    && capture.regionGeometry
    && originSceneId
    && gameObj?.socket?.emit,
  );
  const reservedMessageId = shouldPrePubCapturePlayer || typeof randomIdFn === "function"
    ? (typeof randomIdFn === "function"
        ? randomIdFn(16)
        : `pf1msg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`)
    : null;

  const adapterForCapture = runtime ?? {
    systemId: gameObj?.system?.id ?? "pf1-next",
    game: gameObj,
    canvas: canvasObj,
    ChatMessage: ChatMsg,
  };

  let prePubCaptureToken = null;
  let prePubAuthoringGmSessionId = null;
  let captureUnavailable = false;
  if (shouldPrePubCapturePlayer && reservedMessageId) {
    if (hasActiveGM({ game: gameObj })) {
      const capRes = await requestPrePublicationSpellCapture({
        reservedMessageId,
        originSceneId,
        casterTokenId: casterToken?.document?.id ?? casterToken?.id ?? null,
        casterActorId: actor?.id ?? null,
        casterActorUuid: actor?.uuid ?? null,
        gmPrivacyMode: resolvedPrivacy,
        spellReplay: publicFlags.spellReplay,
        regionGeometry: capture.regionGeometry,
        runtime: adapterForCapture,
      });
      if (capRes.ok && capRes.captureToken && capRes.authoringGmSessionId) {
        prePubCaptureToken = capRes.captureToken;
        prePubAuthoringGmSessionId = capRes.authoringGmSessionId;
      }
      else {
        captureUnavailable = true;
      }
    }
    else {
      captureUnavailable = true;
    }
  }
  if (prePubCaptureToken) publicFlags.captureToken = prePubCaptureToken;
  if (prePubAuthoringGmSessionId && !publicFlags.authoringGmSessionId) {
    publicFlags.authoringGmSessionId = prePubAuthoringGmSessionId;
  }
  if (reservedMessageId) publicFlags.reservedMessageId = reservedMessageId;
  if (captureUnavailable) publicFlags.captureUnavailable = true;

  // 8. Post ChatMessage; roll back slot, rod, and newly created duration region atomically if ChatMessage.create fails
  let chatMessage = null;
  if (ChatMsg && typeof ChatMsg.create === "function") {
    try {
      const baseSpeaker = typeof ChatMsg.getSpeaker === "function"
        ? ChatMsg.getSpeaker({ actor })
        : { alias: actor?.name ?? "Caster" };
      const speaker = omitNpcCasterStats
        ? { alias: casterPublicName }
        : baseSpeaker;
      const messageData = {
        ...(reservedMessageId ? { _id: reservedMessageId } : {}),
        speaker,
        content: htmlContent,
        ...(!omitNpcCasterStats && rolledDamage.rolls.length > 0 ? { rolls: rolledDamage.rolls } : {}),
        flags: { "pf1-next": publicFlags },
      };
      if (typeof ChatMsg.applyMode === "function") {
        const mode = gameObj?.settings?.get?.("core", "messageMode") ?? "public";
        ChatMsg.applyMode(messageData, mode);
      }
      chatMessage = reservedMessageId
        ? await ChatMsg.create(messageData, { keepId: true })
        : await ChatMsg.create(messageData);
    }
    catch (err) {
      await resourceTx.rollback();
      await cleanupCreatedRegion();
      uiObj?.notifications?.warn?.(`Could not post ${profile.spellName} chat card: ${err?.message ?? "write error"}`);
      return { blocked: true, reason: "chat-create-failed", error: err };
    }
  }

  // Verify returned document ID matches reserved ID when `{ keepId: true }` was requested;
  // treat any mismatch as unavailable capture and block automatic apply!
  let reservedIdMismatch = false;
  if (reservedMessageId && chatMessage && chatMessage.id !== reservedMessageId) {
    reservedIdMismatch = true;
    captureUnavailable = true;
    publicFlags.captureUnavailable = true;
    if (typeof chatMessage.setFlag === "function") {
      try {
        await chatMessage.setFlag("pf1-next", "captureUnavailable", true);
      }
      catch {
        // Non-fatal
      }
    }
  }

  // Finalize caller-provided placedRegion ONLY after commit + chat succeeded
  if (typeof capture.finalizePlacedRegion === "function") {
    await capture.finalizePlacedRegion();
  }

  // 9. Freeze authoritative GM resolution in private client-scoped storage immediately on GM casts
  if (resolvedIsGM && chatMessage?.id && !reservedIdMismatch) {
    await cacheGmSpellSnapshot(chatMessage.id, resolution, adapterForCapture);
  }

  return {
    cast: true,
    profile,
    resolution,
    persistedViewModel,
    chatMessage,
    captureUnavailable,
    regionId: finalRegionId,
    rodDebited: resourceTx.rodDebited,
    rodRemainingUses: resourceTx.rodRemainingUses,
  };
}

function getSpellActorClassLevels(actor) {
  const map = {};
  for (const item of Array.from(actor?.items ?? [])) {
    if (item?.type !== "class") continue;
    const tag = normalizeClassTag(String(item.system?.tag || item.name || item.id));
    if (!tag) continue;
    map[tag] = (map[tag] ?? 0) + Math.max(0, Math.floor(Number(item.system?.level ?? 1) || 0));
  }
  return map;
}

/**
 * Evaluate Wizard Opposition School preparation slot cost (CRB p. 79) for an actor & spell.
 * Returns `{ isOppositionSchool, slotCost: 1 | 2, allowed, remainingSlotsAfter, reason }`.
 *
 * @param actor
 * @param spell
 * @param availableSlotsAtLevel
 */
export function checkWizardOppositionPreparationCost(actor, spell, availableSlotsAtLevel = 1) {
  const classes = getSpellActorClassLevels(actor);
  const wizardLvl = classes.wizard ?? 0;
  const spellSchool = String(spell?.system?.school ?? "").trim().toLowerCase();
  const rawOpp = actor?.flags?.["pf1-next"]?.oppositionSchools
    ?? actor?.system?.attributes?.spells?.spellbooks?.primary?.oppositionSchools
    ?? [];
  const oppList = Array.isArray(rawOpp)
    ? rawOpp.map(String)
    : (rawOpp instanceof Set ? Array.from(rawOpp, String) : []);
  if (oppList.length === 0) {
    for (const item of Array.from(actor?.items ?? [])) {
      if (item?.system?.disabled) continue;
      const m = /opposition\s+school\s*\(([^)]+)\)/i.exec(String(item?.name ?? ""));
      if (m?.[1]) {
        for (const s of m[1].split(/[,/]/)) {
          const clean = s.trim().toLowerCase();
          if (clean) oppList.push(clean);
        }
      }
    }
  }
  const isUniversalist = wizardLvl <= 0
    || oppList.length === 0
    || Array.from(actor?.items ?? []).some((i) => !i?.system?.disabled && /\buniversalist\b/i.test(String(i?.name ?? "")));
  return evaluateWizardOppositionSlotCost({
    spellSchool,
    oppositionSchools: oppList,
    isUniversalist,
    availableSlotsAtLevel,
  });
}

/**
 * Generalized spellcasting class-action evaluator dispatcher (Wave B):
 * Supports `spontaneous-conversion` (Cleric/Druid), `wizard-opposition`, `fervor-swift-spell`
 * (Warpriest), `spellstrike` (Magus), and `witch-hex` (Witch DC + 24h lockout + Cackle).
 *
 * @param actor
 * @param actionKind
 * @param params
 */
export function evaluateActorSpellClassAction(actor, actionKind, params = {}) {
  const classes = getSpellActorClassLevels(actor);
  const sys = actor?.system ?? {};
  const kind = String(actionKind ?? "").trim().toLowerCase();

  if (kind === "spontaneous-conversion") {
    let classTag;
    if (params.classTag) {
      classTag = normalizeClassTag(String(params.classTag));
    }
    else if (classes.cleric > 0) {
      classTag = "cleric";
    }
    else if (classes.druid > 0) {
      classTag = "druid";
    }
    else {
      classTag = Object.keys(classes)[0] ?? "";
    }
    return evaluateSpontaneousConversion({
      classTag,
      preparedSlotLevel: Number(params.preparedSlotLevel ?? params.spellLevel ?? 1),
      ...(params.targetSpellLevel === undefined ? {} : { targetSpellLevel: Number(params.targetSpellLevel) }),
      isDomainSlot: Boolean(params.isDomainSlot),
      clericPolarity: params.clericPolarity ?? "positive",
      ...(params.requestedFamily ? { requestedFamily: params.requestedFamily } : {}),
    });
  }

  if (kind === "wizard-opposition") {
    return checkWizardOppositionPreparationCost(
      actor,
      params.spell ?? { system: { school: params.spellSchool ?? "" } },
      Number(params.availableSlotsAtLevel ?? 1),
    );
  }

  if (kind === "fervor-swift-spell" || kind === "fervor") {
    return evaluateWarpriestFervor({
      warpriestLevel: Number(params.warpriestLevel ?? classes.warpriest ?? 0),
      wisMod: Number(params.wisMod ?? sys.abilities?.wis?.mod ?? 0),
      mode: params.mode ?? "swift-self-spell",
      targetIsSelf: params.targetIsSelf !== false,
      spellTargetsSelfOnly: params.spellTargetsSelfOnly !== false,
      spellCastingTimeExceedsOneRound: Boolean(params.spellCastingTimeExceedsOneRound),
    });
  }

  if (kind === "spellstrike") {
    return evaluateSpellWeaponDelivery({
      spellName: String(params.spellName ?? "Shocking Grasp"),
      isMeleeTouchSpell: params.isMeleeTouchSpell !== false,
      isRangedTouchSpell: Boolean(params.isRangedTouchSpell),
      allowRangedSpellstrike: Boolean(params.allowRangedSpellstrike),
      weaponCritThreatMin: Number(params.weaponCritThreatMin ?? 20),
      weaponCritMultiplier: Number(params.weaponCritMultiplier ?? 2),
      spellCombatActive: Boolean(params.spellCombatActive),
      spellDamageFormula: String(params.spellDamageFormula ?? "1d6"),
      spellDamageType: String(params.spellDamageType ?? "electricity"),
      weaponDamageFormula: String(params.weaponDamageFormula ?? "1d8"),
      weaponDamageType: String(params.weaponDamageType ?? "slashing"),
    });
  }

  if (kind === "witch-hex") {
    const witchLvl = Number(params.witchLevel ?? classes.witch ?? 1);
    const hexId = String(params.hexId ?? "slumber").trim().toLowerCase();
    const lockouts = actor?.flags?.["pf1-next"]?.witchHexLockouts ?? {};
    const targetKey = params.targetId ? `${hexId}:${params.targetId}` : null;
    const nowSec = Number(params.worldTimeSeconds ?? Date.now() / 1_000);
    const lockedUntil = targetKey ? Number(lockouts[targetKey] ?? 0) : 0;
    const lockedOut24h = Boolean(
      params.targetAlreadyTargetedWithin24h
      || (Number.isFinite(lockedUntil) && lockedUntil > nowSec),
    );
    return evaluateWitchHex({
      witchLevel: witchLvl,
      intMod: Number(params.intMod ?? sys.abilities?.int?.mod ?? 0),
      hexId,
      tier: params.tier ?? "base",
      bonusDc: Number(params.bonusDc ?? 0),
      targetAlreadyTargetedWithin24h: lockedOut24h,
      exemptFrom24hLockout: Boolean(params.exemptFrom24hLockout),
      ...(params.currentDurationRounds === undefined ? {} : { currentDurationRounds: Number(params.currentDurationRounds) }),
      cackleUsedThisRound: Boolean(params.cackleUsedThisRound),
    });
  }

  return null;
}
