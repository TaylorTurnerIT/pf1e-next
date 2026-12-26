/**
 * PF1e-Next Alt Sheet Tactical & Combat Execution Bridge
 *
 * Pure-JS/ESM bridge with zero top-level Foundry globals (fully testable in Vitest):
 * - Adapts Foundry `ActorPF` + `ItemPF` documents into PF1e-Next 5-stage pipeline,
 *   genuine `BonusLedger` entries, and Unified Strikes
 * - Adapts live canvas `Token` placeables + `game.user.targets` into `TacticalToken` inputs
 *   with hidden-token privacy, armed melee threat checks, active weapon reach/dead-zone,
 *   unlinked token identity, and scene grid distance
 * - Runs `evaluateFlanking(...)` and `measureTokenDistanceFt(...)` with tri-state manual override
 * - Executes single attacks, full attacks, damage-only rolls, and combat maneuvers using genuine
 *   Foundry `Roll` instances, v14 `ChatMessage.applyMode`, escaped Handlebars templates, and
 *   per-viewer GM privacy hydration flags.
 */

import { BonusLedger } from "../../engine/bonus-ledger.ts";
import { normalizeClassTag } from "../../engine/class-tags.ts";
import { DEFAULT_TOKEN_SPATIAL_REGISTRY } from "../../combat-next/aura-manager.ts";
import {
  detectActorDemoralizeModifiers,
  evaluateAreaDemoralize,
  evaluateDemoralizeTarget,
  getDemoralizeActionsForActorItems,
} from "../../combat-next/demoralize-and-area-effects.ts";
import {
  DEFAULT_ABP_RULES_CONFIG,
  DEFAULT_ACTOR_PREPARATION_PIPELINE,
  evaluateFlatModifier,
  extractPipelineItemMetadata,
  isDeferredFlatModifier,
  mergeDeduplicatedItemRules,
  normalizeAbpConfig,
  scaleDamageDieBySize,
  stepDamageDie,
} from "../../rules/index.ts";
import {
  buildCombinedFullAttackRoutine,
  buildUnifiedStrikes,
  collectDrBypassTraits,
  formatSignedBonus,
} from "../../combat-next/strike-factory.ts";
import {
  buildAttackChatCardContext,
  createSequenceRng,
  resolveAction,
  strikeDamagePartsToInstances,
} from "../../combat-next/action-resolver.ts";
import {
  escalateCondition,
  evaluateActionConditionRestrictions,
  resolveConditionId,
} from "../../combat-next/conditions-next.ts";
import {
  SIZE_RANK_ORDER,
  evaluateMonsterSpecialAttack,
  evaluateSpecialSensesDetection,
} from "../../combat-next/universal-monster-rules.ts";
import {
  detectActorRageImmunities,
  evaluateRageEntryLegality,
} from "../../ux-next/sheets/roll-options-dock.ts";
import {
  ALL_INQUISITOR_JUDGMENTS,
  ARCANE_POOL_WEAPON_PROPERTIES,
  evaluateAlchemistBomb,
  evaluateAlchemistMutagen,
  evaluateBardicPerformance,
  evaluateChallenge,
  evaluateChannelEnergy,
  evaluateDebilitatingInjury,
  evaluateFighterArmorTraining,
  evaluateFighterWeaponTraining,
  evaluateInquisitorBane,
  evaluateInquisitorJudgments,
  evaluateLayOnHands,
  evaluateMonkKiPool,
  evaluatePrecisionRiderDice,
  evaluateResourcePoolTransaction,
  evaluateSkaldInspiredRage,
  evaluateSmiteEvil,
  evaluateSmiteGood,
  evaluateSpellWeaponDelivery,
  evaluateStunningFist,
  evaluateTargetedScalingStance,
  evaluateVersatilePerformance,
  evaluateWarpriestFervor,
  evaluateWarpriestSacredWeapon,
  evaluateWeaponClassDamageStat,
  evaluateWeaponEnhancementBudget,
  evaluateWitchHex,
  getCanonicalStanceResourceTransaction,
  resolveRageProfile,
} from "../../combat-next/class-actions-engine.ts";
import {
  buildTargetCombatProfileFromToken,
  extractActorDefenses,
  hasWeaponProperty,
  unwrapTraitList,
} from "../../combat-next/target-defense-adapter.ts";
import {
  evaluateFlanking,
  getTokenFootprint,
  isSquareWithinReachFt,
  measureTokenDistanceFt,
} from "../../ux-next/canvas/tactical-overlays.ts";
import { cacheGmAttackSnapshot, discardGmAttackSnapshot, getLocalGmSessionId } from "../../ux-next/foundry-bindings.ts";

export const ATTACK_CARD_TEMPLATE = "systems/pf1-next/templates/chat/attack-next-card.hbs";
export const DAMAGE_CARD_TEMPLATE = "systems/pf1-next/templates/chat/damage-next-card.hbs";
export const ACTIVE_STANCES_FLAG_KEY = "activeStances";
export const STANCE_SUBOPTIONS_FLAG_KEY = "stanceSuboptions";
export const STRIKE_GRIP_FLAG_KEY = "strikeGripOverrides";
export const LOADED_AMMO_FLAG_KEY = "loadedAmmo";
export const LOADED_AMMO_META_FLAG_KEY = "loadedAmmoMeta";

const SIZE_ORDER = ["fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"];
const SIZE_INDEX_TO_KEY = Object.freeze({
  0: "fine",
  1: "dim",
  2: "tiny",
  3: "sm",
  4: "med",
  5: "lg",
  6: "huge",
  7: "grg",
  8: "col",
});

const COVER_AC_BONUSES = Object.freeze({
  none: 0,
  partial: 2,
  cover: 4,
  improved: 8,
});

const COVER_LABELS = Object.freeze({
  none: "None",
  partial: "Partial (+2 AC)",
  cover: "Cover (+4 AC)",
  improved: "Improved (+8 AC)",
});

const CONCEALMENT_LABELS = Object.freeze({
  0: "None",
  20: "20% (Dim / Blur)",
  50: "50% (Total / Invisible)",
});

const INCAPACITATING_STATUS_KEYS = new Set([
  "unconscious",
  "paralyzed",
  "stunned",
  "helpless",
  "dazed",
  "cowering",
  "dead",
  "petrified",
  "nauseated",
  "panicked",
]);

const MUTUALLY_EXCLUSIVE_STANCES = Object.freeze({
  "self:mode:rage": ["self:mode:combat-expertise", "self:mode:defensive-stance", "self:mode:bloodrage"],
  "self:mode:bloodrage": ["self:mode:combat-expertise", "self:mode:defensive-stance", "self:mode:rage"],
  "self:mode:combat-expertise": ["self:mode:rage", "self:mode:bloodrage"],
  "self:mode:defensive-stance": ["self:mode:rage", "self:mode:bloodrage"],
  "self:mode:fighting-defensively": ["self:mode:total-defense"],
  "self:mode:total-defense": ["self:mode:fighting-defensively"],
  "self:mode:twf": ["self:mode:flurry-of-blows", "self:mode:brawler-s-flurry"],
  "self:mode:two-weapon-fighting": ["self:mode:flurry-of-blows", "self:mode:brawler-s-flurry"],
  "self:mode:flurry-of-blows": ["self:mode:twf", "self:mode:two-weapon-fighting"],
  "self:mode:brawler-s-flurry": ["self:mode:twf", "self:mode:two-weapon-fighting"],
  "self:mode:inspire-courage": ["self:mode:inspire-competence", "self:mode:dirge-of-doom", "self:mode:inspired-rage"],
  "self:mode:inspire-competence": ["self:mode:inspire-courage", "self:mode:dirge-of-doom", "self:mode:inspired-rage"],
  "self:mode:dirge-of-doom": ["self:mode:inspire-courage", "self:mode:inspire-competence", "self:mode:inspired-rage"],
  "self:mode:inspired-rage": ["self:mode:inspire-courage", "self:mode:inspire-competence", "self:mode:dirge-of-doom"],
});

const POOL_TAG_ITEM_PATTERNS = Object.freeze({
  rage: /\brage\b/i,
  bloodrage: /\bbloodrage\b/i,
  "raging-song": /\braging\s+song\b|\binspired\s+rage\b/i,
  "smite-evil": /\bsmite\s+evil\b/i,
  "smite-good": /\bsmite\s+good\b/i,
  "bardic-performance": /\bbardic\s+performance\b|\binspire\s+courage\b/i,
  "inquisitor-bane": /\bbane\b/i,
  "inquisitor-judgment": /\bjudgment\b/i,
  "cavalier-challenge": /\bchallenge\b/i,
  "arcane-pool": /\barcane\s+pool\b/i,
  mutagen: /\bmutagen\b/i,
  "ki-pool": /\bki\s+pool\b/i,
});

function getNormalizedClassLevel(classes, canonicalTag) {
  if (!classes || typeof classes !== "object") return 0;
  const target = normalizeClassTag(canonicalTag);
  let total = 0;
  for (const [rawKey, rawLvl] of Object.entries(classes)) {
    if (normalizeClassTag(rawKey) === target) {
      total += Math.max(0, Math.floor(Number(rawLvl) || 0));
    }
  }
  return total;
}

function buildNormalizedClassesMapFromActor(actor) {
  const classes = {};
  for (const item of Array.from(actor?.items ?? [])) {
    if (item?.type !== "class") continue;
    const tag = normalizeClassTag(String(item.system?.tag || item.name || item.id));
    if (!tag) continue;
    classes[tag] = (classes[tag] ?? 0) + Math.max(0, Math.floor(Number(item.system?.level ?? 1) || 0));
  }
  return classes;
}

function readActorKiPoolRemaining(items, actor) {
  const explicitFlag = Number(actor?.flags?.["pf1-next"]?.kiPoolRemaining);
  if (Number.isFinite(explicitFlag) && explicitFlag >= 0) return Math.floor(explicitFlag);
  for (const item of items) {
    if (!item || item.type === "spell" || item.type === "weapon" || item.system?.disabled) continue;
    const name = String(item.name ?? "");
    const tag = String(item.system?.tag ?? "");
    if (!/\bki\s+pool\b/i.test(name) && normalizeClassTag(tag) !== "ki_pool") continue;
    const val = Number(item.system?.uses?.value);
    if (Number.isFinite(val) && val >= 0) return Math.floor(val);
    const max = Number(item.system?.uses?.max);
    if (Number.isFinite(max) && max >= 0) return Math.floor(max);
  }
  return;
}

/**
 * Locate the actor's tracked resource pool item (`system.uses.max > 0` or numeric `system.uses.value`)
 * backing a canonical `poolTag` (`rage`, `smite-evil`, `bardic-performance`, `inquisitor-bane`, etc.).
 *
 * @param actor
 * @param poolTag
 */
export function findActorStancePoolItem(actor, poolTag) {
  if (!actor || !poolTag) return null;
  const items = Array.from(actor.items ?? []);
  const normTag = String(poolTag).trim().toLowerCase().replaceAll("-", "_");
  const pattern = POOL_TAG_ITEM_PATTERNS[poolTag] ?? null;

  for (const item of items) {
    if (!item || item.type === "spell" || item.type === "weapon" || item.system?.disabled) continue;
    const uses = item.system?.uses;
    if (!uses || (typeof uses.value !== "number" && typeof uses.max !== "number")) continue;
    const maxVal = Number(uses.max ?? 0);
    if (!Number.isFinite(maxVal) || maxVal <= 0) continue;
    const itemTag = String(item.system?.tag ?? "").trim().toLowerCase();
    const itemName = String(item.name ?? "").trim();
    if (itemTag === normTag || itemTag === poolTag || (pattern && pattern.test(itemName))) {
      return item;
    }
  }
  return null;
}

/**
 * Single shared PF1e firearm range & Touch AC decision (Master Spec v2.5 L3.1; Tier4Systems.lean:221-225):
 * - Early firearm: Touch AC within <= 1 range increment; max range = 5 increments.
 * - Advanced firearm: Touch AC within <= 5 range increments; max range = 10 increments.
 *
 * @param root0
 * @param root0.isFirearm
 * @param root0.firearmEra
 * @param root0.distanceFt
 * @param root0.rangeIncrementFt
 */
export function resolveFirearmRangeDecision({ isFirearm, firearmEra, distanceFt, rangeIncrementFt }) {
  if (!isFirearm) {
    return { isFirearmTouch: false, maxIncrements: 10 };
  }
  const era = firearmEra === "advanced" ? "advanced" : "early";
  const touchMaxIncrements = era === "advanced" ? 5 : 1;
  const maxIncrements = era === "advanced" ? 10 : 5;
  if (!rangeIncrementFt || rangeIncrementFt <= 0 || distanceFt === null || distanceFt === undefined) {
    return { isFirearmTouch: true, maxIncrements };
  }
  return {
    isFirearmTouch: distanceFt <= rangeIncrementFt * touchMaxIncrements,
    maxIncrements,
  };
}

/**
 * Toggle a stance option while enforcing PF1e RAW mutual exclusivity (e.g., Rage vs Combat Expertise,
 * TWF vs Flurry of Blows) and Rage/Bloodrage condition-matched fatigue/exhaustion immunity (L3.4).
 *
 * @param activeStances
 * @param optionKey
 * @param actor
 */
export function toggleStanceWithExclusivity(activeStances, optionKey, actor = null) {
  const next = new Set(activeStances);
  const enabling = !next.has(optionKey);
  const disabledConflicts = [];

  if (enabling && (optionKey === "self:mode:rage" || optionKey === "self:mode:bloodrage") && actor) {
    const statuses = actor.statuses instanceof Set ? actor.statuses : new Set();
    const imm = detectActorRageImmunities(actor);
    const check = evaluateRageEntryLegality({
      targetActive: true,
      fatigued: statuses.has("fatigued"),
      exhausted: statuses.has("exhausted"),
      fatigueImmune: imm.fatigueImmune,
      exhaustionImmune: imm.exhaustionImmune,
    });
    if (!check.legal) {
      return {
        nextStances: next,
        enabling: false,
        disabledConflicts: [],
        blocked: true,
        reason: check.reason,
        message: check.message,
      };
    }
  }

  let resourceTransaction = null;
  let poolItem = null;
  if (enabling && actor) {
    const tx = getCanonicalStanceResourceTransaction(optionKey);
    if (tx) {
      poolItem = findActorStancePoolItem(actor, tx.poolTag);
      if (poolItem) {
        const available = Number(poolItem.system?.uses?.value ?? 0);
        const maxPool = Number(poolItem.system?.uses?.max ?? available);
        const txRes = evaluateResourcePoolTransaction({
          transaction: tx,
          phase: "activate",
          available,
          maxPool,
        });
        if (txRes.blocked) {
          return {
            nextStances: next,
            enabling: false,
            disabledConflicts: [],
            blocked: true,
            reason: txRes.reason,
            message: txRes.message,
            resourceTransaction: txRes,
            poolItem,
          };
        }
        resourceTransaction = txRes;
      }
    }
  }

  if (enabling) {
    next.add(optionKey);
    const conflicts = MUTUALLY_EXCLUSIVE_STANCES[optionKey] ?? [];
    for (const conflict of conflicts) {
      if (next.has(conflict)) {
        next.delete(conflict);
        disabledConflicts.push(conflict);
      }
    }
  }
  else {
    next.delete(optionKey);
  }

  return {
    nextStances: next,
    enabling,
    disabledConflicts,
    blocked: false,
    reason: "ok",
    message: null,
    ...(resourceTransaction ? { resourceTransaction, poolItem } : {}),
  };
}

/**
 * Normalize Foundry PF1 v12/v14 size representations (`"med"`, `4`, `{ base: "med", value: 4 }`) to `SizeKey`.
 *
 * @param rawSize
 */
export function normalizeSizeKey(rawSize) {
  if (typeof rawSize === "string") {
    const trimmed = rawSize.trim().toLowerCase();
    if (SIZE_ORDER.includes(trimmed)) return trimmed;
    const asNum = Number(trimmed);
    if (Number.isInteger(asNum) && asNum in SIZE_INDEX_TO_KEY) return SIZE_INDEX_TO_KEY[asNum];
  }
  if (typeof rawSize === "number" && Number.isInteger(rawSize) && rawSize in SIZE_INDEX_TO_KEY) {
    return SIZE_INDEX_TO_KEY[rawSize];
  }
  if (rawSize && typeof rawSize === "object") {
    return normalizeSizeKey(rawSize.base ?? rawSize.value ?? "med");
  }
  return "med";
}

function expandRollDataTokens(formula, rollData) {
  if (!formula.includes("@") || !rollData || typeof rollData !== "object") return formula;
  if (typeof Roll === "function" && typeof Roll.replaceFormulaData === "function") {
    try {
      return Roll.replaceFormulaData(formula, rollData, { missing: "0", warn: false });
    }
    catch {
      // Fall through to deterministic path lookup
    }
  }
  return formula.replaceAll(/@([a-z0-9_.]+)/gi, (_match, pathStr) => {
    const val = String(pathStr).split(".").reduce((acc, k) => (acc && typeof acc === "object" ? acc[k] : undefined), rollData);
    return Number.isFinite(Number(val)) ? String(Number(val)) : "0";
  });
}

/**
 * Resolve PF1 `sizeRoll(count, die, ...)` or raw weapon damage formulas into clean dice/flat expressions.
 * Expands `@...` rollData when supplied and preserves flat integer and multi-term dice expressions.
 *
 * @param rawFormula
 * @param actorSize
 * @param rollData
 */
export function resolveWeaponDamageFormula(rawFormula, actorSize = "med", rollData = null) {
  let formula = String(rawFormula ?? "").trim();
  if (!formula) return "1d6";

  const sizeRollMatch = /sizeRoll\(\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([^,)]+))?\s*\)/i.exec(formula);
  if (sizeRollMatch) {
    const count = Math.max(1, Number.parseInt(sizeRollMatch[1], 10) || 1);
    const die = Math.max(1, Number.parseInt(sizeRollMatch[2], 10) || 6);
    const baseDice = `${count}d${die}`;
    const sizeKey = normalizeSizeKey(actorSize);
    const sizeDelta = SIZE_ORDER.indexOf(sizeKey) - SIZE_ORDER.indexOf("med");
    let stepped = baseDice;
    if (sizeDelta !== 0 && typeof stepDamageDie === "function") {
      const dir = sizeDelta > 0 ? 1 : -1;
      for (let i = 0; i < Math.abs(sizeDelta); i += 1) {
        const smallUp = ["1", "1d2", "1d3", "1d4", "1d6"].includes(stepped);
        const smallDown = ["1", "1d2", "1d3", "1d4", "1d6", "1d8"].includes(stepped);
        const stepCount = dir > 0 ? (smallUp ? 1 : 2) : (smallDown ? 1 : 2);
        stepped = stepDamageDie(stepped, dir * stepCount);
      }
    }
    // Preserve trailing bonuses (e.g., `sizeRoll(1, 8, @size) + 2` or `+ @abilities.str.mod`)
    const replaced = formula.replace(sizeRollMatch[0], stepped).trim();
    formula = expandRollDataTokens(replaced, rollData).trim();
  }
  else if (formula.includes("@") && rollData) {
    formula = expandRollDataTokens(formula, rollData).trim();
  }

  const compact = formula.replaceAll(/\s+/g, "");
  // Pure flat number or simple arithmetic of dice/numbers (e.g. `10`, `1d8+2d6+4`, `1d8+2`)
  if (/^[+-]?(?:\d+d\d+|\d+)(?:[+-](?:\d+d\d+|\d+))*$/i.test(compact)) {
    return compact.replace(/^\+/, "");
  }

  const diceOnlyMatch = /(\d+d\d+)/i.exec(compact);
  if (diceOnlyMatch) {
    return diceOnlyMatch[1];
  }

  return "1d6";
}

function normalizeWeaponPropertiesMap(rawProps) {
  if (!rawProps) return {};
  if (rawProps instanceof Set) {
    const out = {};
    for (const key of rawProps) {
      if (typeof key === "string" && key.trim()) out[key.trim()] = true;
    }
    return out;
  }
  if (typeof rawProps === "object") {
    return rawProps;
  }
  return {};
}

const VALID_MESSAGE_MODES = new Set([
  "public",
  "gm",
  "blind",
  "self",
  "ic",
  "publicroll",
  "gmroll",
  "blindroll",
  "selfroll",
]);

/**
 * Resolve Foundry v14 `core.messageMode` safely (with legacy `core.rollMode` fallback for older stubs).
 * Maps `"ic"` -> `"public"` per PF1 `d20roll.mjs` and flags Blind GM Roll mode accurately.
 */
export function resolveFoundryMessageMode() {
  if (typeof game === "undefined" || typeof game.settings?.get !== "function") {
    return { mode: null, isBlind: false };
  }
  let rawMode = null;
  try {
    const v14Mode = game.settings.get("core", "messageMode");
    if (typeof v14Mode === "string" && VALID_MESSAGE_MODES.has(v14Mode.trim())) {
      rawMode = v14Mode.trim();
    }
  }
  catch {
    rawMode = null;
  }
  if (!rawMode) {
    try {
      const legacyMode = game.settings.get("core", "rollMode");
      if (typeof legacyMode === "string" && VALID_MESSAGE_MODES.has(legacyMode.trim())) {
        rawMode = legacyMode.trim();
      }
    }
    catch {
      rawMode = null;
    }
  }
  if (!rawMode) return { mode: null, isBlind: false };
  const mode = rawMode === "ic" ? "public" : rawMode;
  const isBlind = mode === "blind" || mode === "blindroll";
  return { mode, isBlind };
}

function applyFoundryMessageMode(msgData, mode) {
  if (!mode || typeof ChatMessage === "undefined") return;
  if (typeof ChatMessage.applyMode === "function") {
    ChatMessage.applyMode(msgData, mode);
  }
  else if (typeof ChatMessage.applyRollMode === "function") {
    ChatMessage.applyRollMode(msgData, mode);
  }
}

/**
 * Determine whether a weapon item tracks a loaded chamber/magazine explicitly
 * (`flags["pf1-next"].loadedAmmo` or legacy numeric `system.ammo.quantity`).
 * Live PF1 `WeaponModel` does NOT define `system.ammo.quantity` — untracked capacity weapons
 * consume directly from compatible inventory ammo stacks just like native PF1 `ActionUse`.
 *
 * @param weaponItem
 */
export function hasTrackedMagazine(weaponItem) {
  const cap = Number(weaponItem?.system?.ammo?.capacity ?? 0);
  if (!(cap > 0)) return false;
  const flagVal = weaponItem?.flags?.["pf1-next"]?.[LOADED_AMMO_FLAG_KEY]
    ?? weaponItem?.getFlag?.("pf1-next", LOADED_AMMO_FLAG_KEY);
  return typeof flagVal === "number" || typeof weaponItem?.system?.ammo?.quantity === "number";
}

export function getTrackedLoadedAmmo(weaponItem) {
  const flagVal = weaponItem?.flags?.["pf1-next"]?.[LOADED_AMMO_FLAG_KEY]
    ?? weaponItem?.getFlag?.("pf1-next", LOADED_AMMO_FLAG_KEY);
  if (typeof flagVal === "number" && Number.isFinite(flagVal)) return Math.max(0, Math.floor(flagVal));
  const legacyQty = weaponItem?.system?.ammo?.quantity;
  if (typeof legacyQty === "number" && Number.isFinite(legacyQty)) return Math.max(0, Math.floor(legacyQty));
  return 0;
}

export function getTrackedLoadedAmmoMeta(weaponItem) {
  const raw = weaponItem?.flags?.["pf1-next"]?.[LOADED_AMMO_META_FLAG_KEY]
    ?? weaponItem?.getFlag?.("pf1-next", LOADED_AMMO_META_FLAG_KEY);
  if (!raw || typeof raw !== "object") return null;
  const material = typeof raw.material === "string" && raw.material.trim().length > 0 ? raw.material.trim() : null;
  const traits = Array.isArray(raw.traits) ? raw.traits.map(String).filter(Boolean) : [];
  const enh = Number(raw.enh ?? 0);
  const safeEnh = Number.isFinite(enh) && enh > 0 ? enh : 0;
  const masterwork = Boolean(raw.masterwork || safeEnh > 0);
  const isActualAdamantine = Boolean(
    raw.isActualAdamantine === true
    || (raw.isActualAdamantine !== false && (
      (material && material.toLowerCase() === "adamantine")
      || traits.some((t) => t.toLowerCase() === "adamantine")
    )),
  );
  return {
    material,
    traits,
    enh: safeEnh,
    masterwork,
    isActualAdamantine,
  };
}

/**
 * Extract magic weapon/ammo special qualities from BOTH PF1e-Next `system.specialQualities`
 * AND live Foundry PF1 v12/v14 `AmmoModel`/`WeaponModel` `system.mods` (`MagicQuality` entries).
 *
 * @param itemSystem
 */
function extractMagicModQualities(itemSystem) {
  if (!itemSystem || typeof itemSystem !== "object") return [];
  const out = [];
  const rawQuals = itemSystem.specialQualities;
  const qualList = Array.isArray(rawQuals)
    ? rawQuals
    : (rawQuals instanceof Set ? Array.from(rawQuals) : []);
  for (const q of qualList) {
    if (q) out.push(String(q).trim());
  }
  const rawMods = itemSystem.mods;
  if (rawMods && typeof rawMods === "object") {
    const modEntries = Array.isArray(rawMods) ? rawMods : Object.values(rawMods);
    for (const mod of modEntries) {
      if (!mod || typeof mod !== "object") continue;
      if (mod.type === "magic" && mod.name) {
        out.push(String(mod.name).trim());
      }
    }
  }
  return out.filter(Boolean);
}

export function extractAmmoStackMeta(stackItem) {
  if (!stackItem?.system) {
    return { material: null, traits: [], enh: 0, masterwork: false, isActualAdamantine: false };
  }
  const matNormal = typeof stackItem.system.material?.normal === "object"
    ? stackItem.system.material.normal?.value
    : stackItem.system.material?.normal;
  const matAddonRaw = stackItem.system.material?.addon;
  let matAddons = [];
  if (Array.isArray(matAddonRaw)) matAddons = matAddonRaw;
  else if (matAddonRaw instanceof Set) matAddons = Array.from(matAddonRaw);
  const stackEnh = Number(stackItem.system.enh ?? 0);
  const safeEnh = Number.isFinite(stackEnh) && stackEnh > 0 ? stackEnh : 0;
  const masterwork = Boolean(stackItem.system.masterwork || safeEnh > 0);
  const material = matNormal ? String(matNormal).trim() : null;
  const traitSet = new Set(matAddons.map(String).filter(Boolean));

  // Read live PF1 AmmoModel alignments (e.g. good/evil/lawful/chaotic), `system.mods` magic qualities
  // (e.g. `{ type: "magic", name: "Ghost Touch" }`), and PF1e-Next `specialQualities`
  const rawAligns = stackItem.system.alignments;
  if (rawAligns && typeof rawAligns === "object") {
    for (const [k, enabled] of Object.entries(rawAligns)) {
      if (enabled && k) traitSet.add(String(k).trim());
    }
  }
  for (const q of extractMagicModQualities(stackItem.system)) {
    traitSet.add(q);
  }

  const traits = Array.from(traitSet);
  const isActualAdamantine = Boolean(
    (material && material.toLowerCase() === "adamantine")
    || traits.some((t) => t.toLowerCase() === "adamantine"),
  );
  return {
    material,
    traits,
    enh: safeEnh,
    masterwork,
    isActualAdamantine,
  };
}

/**
 * Find compatible ammunition stacks on an actor, supporting BOTH live PF1 v12/v14 `itemTypes.ammo`
 * and legacy `loot` items with `subType === "ammo"`, honoring `ammo.default` / `ammo.id`,
 * and flagging `abundant` stacks so they are never consumed.
 *
 * @param actor
 * @param weaponItem
 */
export function findActorCompatibleAmmo(actor, weaponItem) {
  const firstAction = getFirstItemAction(weaponItem);
  const rawAmmoType = String(firstAction?.ammo?.type ?? weaponItem?.system?.ammo?.type ?? "").trim().toLowerCase();
  const explicitAmmoId = firstAction?.ammo?.default
    ?? firstAction?.ammo?.id
    ?? weaponItem?.system?.ammo?.default
    ?? weaponItem?.system?.ammo?.id
    ?? null;
  const allItems = Array.from(actor?.items ?? []);
  const explicitStack = explicitAmmoId
    ? allItems.find((i) => i.id === explicitAmmoId && (Number(i.system?.quantity ?? 0) > 0 || Boolean(i.system?.abundant)))
    : null;

  const stacks = allItems.filter((i) => {
    const isAmmoItem = i.type === "ammo" || (i.type === "loot" && i.system?.subType === "ammo");
    const hasStock = Number(i.system?.quantity ?? 0) > 0 || Boolean(i.system?.abundant);
    if (!isAmmoItem || !hasStock) return false;
    if (explicitStack) return i.id === explicitStack.id;
    if (!rawAmmoType) return true;
    const extra = String(i.system?.extraType ?? i.system?.subType ?? "").toLowerCase();
    return extra === rawAmmoType || String(i.name ?? "").toLowerCase().includes(rawAmmoType);
  });

  // Honor explicit default stack abundance strictly; otherwise check whether any compatible stack is abundant
  const hasAbundant = explicitStack
    ? Boolean(explicitStack.system?.abundant)
    : stacks.some((s) => Boolean(s.system?.abundant));
  const totalStock = stacks.reduce((sum, s) => sum + Math.max(0, Math.floor(Number(s.system?.quantity ?? 0))), 0);
  return { ammoType: rawAmmoType, stacks, totalStock, hasAbundant };
}

function normalizeDamageTypeList(rawTypes) {
  if (!rawTypes) return ["untyped"];
  if (Array.isArray(rawTypes)) {
    const cleaned = rawTypes.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : ["untyped"];
  }
  if (rawTypes instanceof Set) {
    return normalizeDamageTypeList(Array.from(rawTypes));
  }
  if (typeof rawTypes === "object") {
    const values = Array.isArray(rawTypes.values)
      ? rawTypes.values
      : Object.entries(rawTypes)
          .filter(([, enabled]) => enabled)
          .map(([k]) => k);
    return normalizeDamageTypeList(values);
  }
  const str = String(rawTypes).trim().toLowerCase();
  return str ? [str] : ["untyped"];
}

function getAllItemActions(item) {
  const actions = item?.system?.actions;
  if (Array.isArray(actions)) return actions.filter((a) => a && typeof a === "object");
  if (item?.actions && typeof item.actions.values === "function") {
    return Array.from(item.actions.values()).filter((a) => a && typeof a === "object");
  }
  if (actions && typeof actions === "object") {
    return Object.values(actions).filter((a) => a && typeof a === "object");
  }
  return item?.defaultAction ? [item.defaultAction] : [];
}

function getFirstItemAction(item) {
  const actions = item?.system?.actions;
  if (Array.isArray(actions) && actions.length > 0) return actions[0];
  if (item?.defaultAction) return item.defaultAction;
  if (item?.actions && typeof item.actions.values === "function") {
    const first = item.actions.values().next().value;
    if (first) return first;
  }
  if (actions && typeof actions === "object" && !Array.isArray(actions)) {
    const vals = Object.values(actions);
    if (vals.length > 0) return vals[0];
  }
  return null;
}

/**
 * Check whether an actor owns a named feat or class feature (case-insensitive).
 *
 * @param actor
 * @param pattern
 */
export function actorHasFeatOrFeature(actor, pattern) {
  const items = Array.from(actor?.items ?? []);
  return items.some((item) => {
    if (item.system?.disabled) return false;
    const name = String(item.name ?? "");
    const tag = String(item.system?.tag ?? "");
    return pattern.test(name) || pattern.test(tag);
  });
}

/**
 * Extract a rich `StrikeItemInput` from a Foundry PF1 `weapon` or `attack` item.
 * Canonical held state: `item.system.held` (with optional test-only `gripOverrides`).
 *
 * @param item
 * @param actorSystem
 * @param gripOverrides
 * @param actor
 */
export function extractStrikeItemInput(item, actorSystem = {}, gripOverrides = {}, actor = null) {
  const sys = item?.system ?? {};
  const actorSize = normalizeSizeKey(actorSystem?.traits?.size);
  const rollData = typeof actor?.getRollData === "function" ? actor.getRollData() : null;
  const firstAction = getFirstItemAction(item);

  const actionParts = Array.isArray(firstAction?.damage?.parts) ? firstAction.damage.parts : [];
  const legacyParts = Array.isArray(sys?.damage?.parts) ? sys.damage.parts : [];

  let primaryFormulaRaw = null;
  let primaryTypesRaw = null;
  const extraDamageParts = [];

  if (actionParts.length > 0) {
    primaryFormulaRaw = actionParts[0]?.formula ?? null;
    primaryTypesRaw = actionParts[0]?.types ?? actionParts[0]?.type ?? null;
    for (let i = 1; i < actionParts.length; i += 1) {
      const part = actionParts[i];
      if (!part?.formula) continue;
      const types = normalizeDamageTypeList(part.types ?? part.type);
      let partCategory = "energy";
      if (types.includes("precision")) partCategory = "precision";
      else if (["fire", "cold", "electricity", "acid", "sonic"].includes(types[0])) partCategory = "elemental";
      else if (["bludgeoning", "piercing", "slashing", "physical"].includes(types[0])) partCategory = "weapon-bonus";
      extraDamageParts.push({
        formula: resolveWeaponDamageFormula(part.formula, actorSize, rollData),
        damageType: types[0] ?? "untyped",
        secondaryDamageTypes: types.slice(1),
        label: part.label ?? types[0] ?? "Bonus Damage",
        category: partCategory,
        multiplyOnCrit: false,
      });
    }
  }
  else if (legacyParts.length > 0) {
    const first = legacyParts[0];
    primaryFormulaRaw = Array.isArray(first) ? first[0] : first?.formula;
    primaryTypesRaw = Array.isArray(first) ? first[1] : first?.types;
  }

  const damageDice = resolveWeaponDamageFormula(primaryFormulaRaw ?? "1d8", actorSize, rollData);
  const damageTypes = normalizeDamageTypeList(primaryTypesRaw);

  const rawCritRange = Number(firstAction?.ability?.critRange ?? sys.critRange ?? 20);
  const critRange = Number.isFinite(rawCritRange) && rawCritRange >= 2 && rawCritRange <= 20 ? rawCritRange : 20;
  const rawCritMult = Number(firstAction?.ability?.critMult ?? sys.critMult ?? 2);
  const critMultiplier = Number.isFinite(rawCritMult) && rawCritMult >= 2 ? rawCritMult : 2;

  // Canonical weapon grip: explicit override (thrown / attack items) > system.held
  const held = gripOverrides?.[item.id] ?? sys.held ?? null;

  let rangeIncrementFt = null;
  const rawRangeVal = firstAction?.range?.value;
  if (rawRangeVal !== undefined && rawRangeVal !== null && rawRangeVal !== "") {
    const parsed = Number(rawRangeVal);
    if (Number.isFinite(parsed) && parsed > 0) {
      rangeIncrementFt = parsed;
    }
  }

  // Ammunition: supports tracked magazine (`flags["pf1-next"].loadedAmmo` / legacy `system.ammo.quantity`)
  // AND live PF1 quiver/inventory stacks without falsely blocking capacity weapons that lack `system.ammo.quantity`.
  const actionAmmoType = String(firstAction?.ammo?.type ?? sys.ammo?.type ?? "").trim();
  const rawAmmoCost = firstAction?.ammo?.cost;
  const hasExplicitCost = rawAmmoCost !== undefined && rawAmmoCost !== null && rawAmmoCost !== "";
  const parsedAmmoCost = hasExplicitCost ? Number(rawAmmoCost) : 1;
  const perShot = Number.isFinite(parsedAmmoCost) && parsedAmmoCost >= 0 ? Math.floor(parsedAmmoCost) : 1;
  let ammo = null;
  if (actionAmmoType && perShot > 0) {
    const toStrikeAmmoMeta = (meta) => {
      if (!meta) return {};
      return {
        ...(meta.material ? { material: meta.material } : {}),
        ...(meta.traits?.length > 0 ? { traits: [...meta.traits] } : {}),
        ...(meta.enh > 0 ? { enh: meta.enh } : {}),
        ...(meta.masterwork ? { masterwork: true } : {}),
      };
    };
    const foundAmmo = actor ? findActorCompatibleAmmo(actor, item) : null;
    if (hasTrackedMagazine(item)) {
      // Tracked magazines read loaded chamber metadata (never arbitrary inventory stacks[0]!)
      const loadedMeta = getTrackedLoadedAmmoMeta(item);
      ammo = {
        name: actionAmmoType,
        remaining: getTrackedLoadedAmmo(item),
        capacity: Number(sys.ammo.capacity),
        perShot,
        ...toStrikeAmmoMeta(loadedMeta),
      };
    }
    else if (foundAmmo) {
      const { totalStock, hasAbundant } = foundAmmo;
      const stackMeta = extractAmmoStackMeta(foundAmmo.stacks?.[0] ?? null);
      ammo = {
        name: actionAmmoType,
        remaining: hasAbundant ? Math.max(totalStock, 1) : totalStock,
        capacity: null,
        perShot,
        ...(hasAbundant ? { abundant: true } : {}),
        ...toStrikeAmmoMeta(stackMeta),
      };
    }
    else if (typeof sys.ammo?.quantity === "number") {
      ammo = {
        name: actionAmmoType,
        remaining: Math.max(0, Math.floor(sys.ammo.quantity)),
        capacity: typeof sys.ammo.capacity === "number" ? sys.ammo.capacity : null,
        perShot,
      };
    }
  }

  const enh = Number(sys.enh ?? 0);
  const actionType = String(firstAction?.actionType ?? "").toLowerCase();
  const rawWeaponSubtypeLower = String(sys.weaponSubtype ?? "").trim().toLowerCase();
  const isSplash = rawWeaponSubtypeLower === "splash";
  const isRangedAction = actionType === "rwak" || actionType === "rsak" || actionType === "twak";
  const isTouch = Boolean(firstAction?.touch || actionType === "msak" || actionType === "rsak" || isSplash);
  const normalizedProps = { ...normalizeWeaponPropertiesMap(sys.properties) };
  const allActions = getAllItemActions(item);
  if (allActions.some((a) => String(a?.actionType ?? "").toLowerCase() === "twak")) {
    normalizedProps.thr = true;
  }
  const isReachWeapon = Boolean(
    normalizedProps.rch
    || normalizedProps.reach
    || String(firstAction?.range?.units ?? "").trim().toLowerCase() === "reach",
  );
  if (isSplash && rangeIncrementFt === null) {
    rangeIncrementFt = 10;
  }

  let actionBonus = 0;
  if (firstAction?.attackBonus !== undefined && firstAction?.attackBonus !== null && firstAction?.attackBonus !== "") {
    const expandedAtk = expandRollDataTokens(String(firstAction.attackBonus), rollData).trim();
    const parsedAtk = Number(expandedAtk);
    if (Number.isFinite(parsedAtk)) actionBonus = Math.trunc(parsedAtk);
  }

  const VALID_ABLS = new Set(["str", "dex", "con", "int", "wis", "cha"]);
  let attackAbilityOverride;
  if (firstAction?.ability && Object.prototype.hasOwnProperty.call(firstAction.ability, "attack")) {
    const rawAtkAbl = String(firstAction.ability.attack ?? "").trim().toLowerCase();
    if (VALID_ABLS.has(rawAtkAbl)) {
      attackAbilityOverride = rawAtkAbl;
    }
    else if (rawAtkAbl === "") {
      attackAbilityOverride = null;
    }
  }
  let damageAbilityOverride;
  let damageAbilityMult;
  if (firstAction?.ability && Object.prototype.hasOwnProperty.call(firstAction.ability, "damage")) {
    const rawDmgAbl = String(firstAction.ability.damage ?? "").trim().toLowerCase();
    if (VALID_ABLS.has(rawDmgAbl)) {
      // Only override standard STR/DEX rules when action specifies a non-default ability (e.g., INT on Bomb / Hand of the Apprentice)
      // or explicit non-1 multiplier on a non-standard attack
      if (rawDmgAbl !== "str" || item.type === "feat") {
        damageAbilityOverride = rawDmgAbl;
      }
    }
    else if (rawDmgAbl === "") {
      damageAbilityOverride = null;
    }
  }
  if (firstAction?.ability?.damageMult !== undefined && firstAction?.ability?.damageMult !== null && firstAction?.ability?.damageMult !== "") {
    const parsedMult = Number(firstAction.ability.damageMult);
    if (Number.isFinite(parsedMult) && parsedMult >= 0) {
      damageAbilityMult = parsedMult;
    }
  }
  const formulaIncludesEnh = (typeof primaryFormulaRaw === "string" && /@(?:item\.)?enh\b/i.test(primaryFormulaRaw));

  // Extract on-hit rider saves (e.g., Poison, Grab, Burn, Bleed) from action save metadata
  const onHitConditions = [];
  const rawSaveType = String(firstAction?.save?.type ?? "").trim().toLowerCase();
  if (rawSaveType === "fort" || rawSaveType === "ref" || rawSaveType === "will") {
    const rawSaveDc = firstAction?.save?.dc;
    let parsedDc = 0;
    if (rawSaveDc !== undefined && rawSaveDc !== null && rawSaveDc !== "") {
      const expandedDc = expandRollDataTokens(String(rawSaveDc), rollData).trim();
      const numDc = Number(expandedDc);
      if (Number.isFinite(numDc)) parsedDc = Math.trunc(numDc);
    }
    const saveDesc = String(firstAction?.save?.description ?? "").trim();
    if (parsedDc > 0) {
      onHitConditions.push({
        conditionId: saveDesc ? saveDesc.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-") : `${String(item.name ?? "effect").toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}-save`,
        label: saveDesc || `${String(item.name ?? "On-Hit")} (${rawSaveType.toUpperCase()} DC ${parsedDc})`,
        save: { type: rawSaveType, dc: parsedDc },
      });
    }
  }

  const naturalPrimary = typeof firstAction?.naturalAttack?.primary === "boolean"
    ? firstAction.naturalAttack.primary
    : (typeof sys.primaryAttack === "boolean" ? sys.primaryAttack : undefined);
  // Extract limbId for mixed weapon+natural limb exclusivity (Bestiary 1 pp. 301-302)
  const limbId = firstAction?.naturalAttack?.limbId
    ?? sys.limbId
    ?? item?.flags?.["pf1-next"]?.limbId
    ?? null;
  // Extract firearm misfire, cartridge, scatter, and era metadata (UC pp. 136-139)
  const rawMisfire = firstAction?.misfire ?? sys.ammo?.misfire ?? sys.misfire;
  const misfireRange = (rawMisfire !== undefined && rawMisfire !== null && rawMisfire !== "" && Number.isFinite(Number(rawMisfire)))
    ? Math.max(0, Math.floor(Number(rawMisfire)))
    : undefined;
  const alchemicalCartridge = Boolean(
    firstAction?.ammo?.alchemicalCartridge
    || sys.ammo?.alchemicalCartridge
    || /alchemical\s+cartridge|paper\s+cartridge/i.test(String(ammo?.name ?? "")),
  );
  const isScatter = Boolean(
    normalizedProps.sct
    || normalizedProps.scatter
    || firstAction?.scatter
    || /\b(?:blunderbuss|dragon\s+pistol|shotgun|scatter)\b/i.test(String(item.name ?? "")),
  );
  const rawScatterCone = firstAction?.scatterConeFt ?? sys.scatterConeFt;
  const scatterConeFt = (rawScatterCone !== undefined && Number.isFinite(Number(rawScatterCone)) && Number(rawScatterCone) > 0)
    ? Math.floor(Number(rawScatterCone))
    : undefined;
  const firearmEra = sys.firearmEra === "early" || sys.firearmEra === "advanced" ? sys.firearmEra : undefined;
  const rawCapacity = sys.ammo?.capacity ?? firstAction?.ammo?.capacity;
  const capacity = (rawCapacity !== undefined && rawCapacity !== null && Number.isFinite(Number(rawCapacity)) && Number(rawCapacity) > 0)
    ? Math.floor(Number(rawCapacity))
    : undefined;
  const isBomb = (isSplash && /\bbomb\b/i.test(String(item.name ?? "")))
    || /\balchemist(?:'s)?\s+bomb\b/i.test(String(item.name ?? ""));
  // Master Spec v2.5 L3.2: extract `naturalCount` from leading/parenthetical counts (e.g. "2 Wings", "Claws (2)")
  let naturalCount;
  if (sys.subType === "natural") {
    const rawName = String(item.name ?? "").trim();
    const leadMatch = /^(\d+)\s+/.exec(rawName);
    const parenMatch = /\((?:×|x)?(\d+)\)\s*$/i.exec(rawName);
    const parsedCount = Number(leadMatch?.[1] ?? parenMatch?.[1] ?? 1);
    if (Number.isFinite(parsedCount) && parsedCount >= 1) {
      naturalCount = Math.floor(parsedCount);
    }
  }

  // Live PF1 `WeaponModel.proficient` defaults to `false` ("Force Proficient" override);
  // real proficiency lives on `sys.isProficient` / `item.isProficient` / `actor.hasWeaponProficiency(item)`!
  let proficient = true;
  if (typeof sys.isProficient === "boolean") {
    proficient = sys.isProficient;
  }
  else if (typeof item.isProficient === "boolean") {
    proficient = item.isProficient;
  }
  else if (typeof actor?.hasWeaponProficiency === "function") {
    proficient = Boolean(sys.proficient || actor.hasWeaponProficiency(item));
  }
  else if (typeof sys.proficient === "boolean") {
    proficient = sys.proficient;
  }

  const effectiveItemType = item.type === "feat" ? "attack" : String(item.type ?? "weapon");
  const effectiveSubType = item.type === "feat"
    ? "misc"
    : String(sys.subType ?? (item.type === "attack" ? "weapon" : "martial"));
  const effectiveWeaponSubtype = isSplash
    ? "splash"
    : String(sys.weaponSubtype ?? (isRangedAction || rangeIncrementFt ? "ranged" : "1h"));

  return {
    id: String(item.id),
    name: String(item.name ?? "Strike"),
    img: item.img,
    type: effectiveItemType,
    subType: effectiveSubType,
    weaponSubtype: effectiveWeaponSubtype,
    held,
    equipped: item.type === "weapon" ? Boolean(sys.equipped ?? false) : Boolean(sys.equipped ?? true),
    carried: Boolean(sys.carried ?? true),
    enh: Number.isFinite(enh) ? Math.max(0, Math.floor(enh)) : 0,
    masterwork: Boolean(sys.masterwork ?? enh > 0),
    proficient,
    broken: Boolean(sys.broken ?? sys.isBroken ?? false),
    damageDice,
    damageTypes,
    extraDamageParts,
    critRange,
    critMultiplier,
    properties: normalizedProps,
    baseTypes: sys.baseTypes ?? [],
    weaponGroups: sys.weaponGroups ?? [],
    material: sys.material,
    alignments: sys.alignments,
    specialQualities: extractMagicModQualities(sys),
    rangeIncrementFt,
    ammo,
    isTouch,
    ...(isSplash || isBomb ? { isSplash: true } : {}),
    ...(isBomb ? { isBomb: true } : {}),
    ...(firearmEra ? { firearmEra } : {}),
    ...(misfireRange === undefined ? {} : { misfireRange }),
    ...(alchemicalCartridge ? { alchemicalCartridge: true } : {}),
    ...(isScatter ? { isScatter: true } : {}),
    ...(scatterConeFt === undefined ? {} : { scatterConeFt }),
    ...(capacity === undefined ? {} : { capacity }),
    ...(limbId ? { limbId: String(limbId) } : {}),
    ...(isReachWeapon ? { isReachWeapon: true } : {}),
    ...(actionBonus === 0 ? {} : { actionBonus }),
    ...(attackAbilityOverride === undefined ? {} : { attackAbilityOverride }),
    ...(damageAbilityOverride === undefined ? {} : { damageAbilityOverride }),
    ...(damageAbilityMult === undefined ? {} : { damageAbilityMult }),
    ...(formulaIncludesEnh ? { formulaIncludesEnh: true } : {}),
    ...(onHitConditions.length > 0 ? { onHitConditions } : {}),
    ...(naturalPrimary === undefined ? {} : { naturalPrimary }),
    ...(naturalCount === undefined ? {} : { naturalCount }),
    actionId: firstAction?.id ?? null,
    system: sys,
  };
}

/**
 * Forward passive owned PF1 feats into Stage-1/Stage-5 roll options so Strike Factory
 * automatically applies Weapon Finesse, Fencing/Slashing Grace, TWF, Clustered Shots, etc.
 *
 * @param items
 */
function collectPassiveFeatOptions(items) {
  const opts = [];
  for (const item of items) {
    if (item.system?.disabled) continue;
    const n = String(item.name ?? "").toLowerCase();
    if (n.includes("weapon finesse")) opts.push("self:feat:weapon-finesse");
    if (n.includes("fencing grace")) opts.push("self:feat:fencing-grace");
    if (n.includes("slashing grace")) opts.push("self:feat:slashing-grace");
    if (n.includes("dervish dance")) opts.push("self:feat:dervish-dance");
    if (n.includes("furious focus")) opts.push("self:feat:furious-focus");
    if (n.includes("greater vital strike")) opts.push("self:feat:greater-vital-strike", "self:feat:improved-vital-strike", "self:feat:vital-strike");
    else if (n.includes("improved vital strike")) opts.push("self:feat:improved-vital-strike", "self:feat:vital-strike");
    else if (n.includes("vital strike")) opts.push("self:feat:vital-strike");
    if (n.includes("improved unarmed strike")) opts.push("self:feat:improved-unarmed-strike");
    if (n.includes("agile maneuvers")) opts.push("self:feat:agile-maneuvers");
    if (n.includes("clustered shots")) opts.push("self:feat:clustered-shots");
    if (n.includes("greater two-weapon fighting")) opts.push("self:feat:greater-two-weapon-fighting", "self:feat:improved-two-weapon-fighting", "self:feat:two-weapon-fighting");
    else if (n.includes("improved two-weapon fighting")) opts.push("self:feat:improved-two-weapon-fighting", "self:feat:two-weapon-fighting");
    else if (n.includes("two-weapon fighting")) opts.push("self:feat:two-weapon-fighting");
    if (n.includes("double slice")) opts.push("self:feat:double-slice");
    if (n.includes("multiattack")) opts.push("self:feat:multiattack");
    if (n.includes("blind-fight")) opts.push("self:feat:blind-fight");
    if (n.includes("critical focus")) opts.push("self:feat:critical-focus");
    if (n.includes("rapid reload")) opts.push("self:feat:rapid-reload");
    if (n.includes("musket master") || n.includes("fast musket")) opts.push("self:archetype:musket-master", "self:feature:fast-musket");
    if (n.includes("savage charge")) opts.push("self:feat:savage-charge");
    if (n.includes("pounce")) opts.push("self:feature:pounce");
    if (n.includes("great cleave")) opts.push("self:feat:great-cleave", "self:feat:cleave");
    else if (n.includes("cleave")) opts.push("self:feat:cleave");
  }
  return opts;
}

/**
 * Parse parenthetical weapon-choice feats from standard Foundry PF1 feat items
 * (`Improved Critical (Scimitar)`, `Weapon Focus (Longsword)`, `Weapon Specialization`, etc.),
 * skipping any feat that already carries explicit `flags["pf1-next"].rules`.
 *
 * @param items
 */
function extractFoundryWeaponChoiceFeats(items) {
  const choices = {
    weaponFocus: [],
    greaterWeaponFocus: [],
    weaponSpecialization: [],
    greaterWeaponSpecialization: [],
    improvedCritical: [],
  };
  const extractChoice = (item, prefixRe) => {
    const rawName = String(item.name ?? "").trim();
    const paren = /\(([^)]+)\)/.exec(rawName);
    if (paren?.[1]?.trim()) return paren[1].trim().toLowerCase();
    const explicit = item.system?.weaponChoice ?? item.flags?.["pf1-next"]?.weaponChoice;
    if (typeof explicit === "string" && explicit.trim()) return explicit.trim().toLowerCase();
    const tag = String(item.system?.tag ?? "").trim().toLowerCase();
    if (tag && prefixRe.test(tag)) {
      const stripped = tag.replace(prefixRe, "").replaceAll(/[_-]+/g, " ").trim();
      if (stripped) return stripped;
    }
    return null;
  };
  for (const item of items) {
    if (item.system?.disabled) continue;
    if (item.type !== "feat") continue;
    const itemRules = mergeDeduplicatedItemRules(item);
    if (itemRules.length > 0) continue;
    const name = String(item.name ?? "");
    const lower = name.toLowerCase();
    if (lower.includes("improved critical")) {
      const ch = extractChoice(item, /^improved[_-]?critical[_-]?/i);
      if (ch && !choices.improvedCritical.includes(ch)) choices.improvedCritical.push(ch);
    }
    else if (lower.includes("greater weapon focus")) {
      const ch = extractChoice(item, /^greater[_-]?weapon[_-]?focus[_-]?/i);
      if (ch && !choices.greaterWeaponFocus.includes(ch)) choices.greaterWeaponFocus.push(ch);
    }
    else if (lower.includes("weapon focus")) {
      const ch = extractChoice(item, /^weapon[_-]?focus[_-]?/i);
      if (ch && !choices.weaponFocus.includes(ch)) choices.weaponFocus.push(ch);
    }
    else if (lower.includes("greater weapon specialization")) {
      const ch = extractChoice(item, /^greater[_-]?weapon[_-]?specialization[_-]?/i);
      if (ch && !choices.greaterWeaponSpecialization.includes(ch)) choices.greaterWeaponSpecialization.push(ch);
    }
    else if (lower.includes("weapon specialization")) {
      const ch = extractChoice(item, /^weapon[_-]?specialization[_-]?/i);
      if (ch && !choices.weaponSpecialization.includes(ch)) choices.weaponSpecialization.push(ch);
    }
  }
  return choices;
}

/**
 * Extract canonical creature alignment subtypes (`good`, `evil`, `lawful`, `chaotic`) from
 * actor traits and embedded `race` items for Bestiary pp. 307-309 DR bypass on BOTH natural
 * and wielded weapon attacks.
 *
 * @param actor
 */
function extractActorAlignmentSubtypes(actor) {
  const ALIGN = new Set(["good", "evil", "lawful", "chaotic"]);
  const out = new Set();
  for (const sub of unwrapTraitList(actor?.system?.traits?.creatureSubtypes)) {
    if (ALIGN.has(sub)) out.add(sub);
  }
  for (const item of Array.from(actor?.items ?? [])) {
    if (String(item?.type ?? "").toLowerCase() !== "race") continue;
    const rawSub = item.system?.creatureSubtypes;
    const subs = typeof rawSub === "string"
      ? rawSub.split(/[,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
      : unwrapTraitList(rawSub);
    for (const sub of subs) {
      if (ALIGN.has(sub)) out.add(sub);
    }
  }
  return Array.from(out);
}

/**
 * Synthesize standard PF1e RAW rules for owned stance feats/features when standard PF1
 * compendium items lack custom `flags["pf1-next"].rules`.
 *
 * @param items
 * @param activeStances
 * @param classes
 * @param stanceSuboptions
 */
export function synthesizeActorStanceRules(items, activeStances, classes = {}, stanceSuboptions = {}, actor = null) {
  const rules = [];
  const hasOption = (opt) => activeStances.has(opt);

  const hasCustomRuleFor = (optionKey) =>
    items.some((item) => {
      const itemRules = mergeDeduplicatedItemRules(item);
      return itemRules.some((r) => r?.option === optionKey || (Array.isArray(r?.predicate) && r.predicate.includes(optionKey)));
    });

  // Critical Focus (+4 untyped bonus to critical confirmation rolls; CRB p. 120)
  const hasCriticalFocusFeat = items.some(
    (i) => !i.system?.disabled && i.type === "feat" && /\bcritical\s+focus\b/i.test(String(i.name ?? "")),
  );
  const hasCustomCriticalFocus = items.some((item) => {
    const itemRules = mergeDeduplicatedItemRules(item);
    return itemRules.some((r) => r?.key === "CriticalSpec" && (r?.confirmBonus !== undefined || /critical[- ]?focus/i.test(String(r?.sourceTag ?? r?.label ?? ""))));
  });
  if (hasCriticalFocusFeat && !hasCustomCriticalFocus) {
    rules.push({
      key: "CriticalSpec",
      selector: "attack",
      confirmBonus: 4,
      sourceTag: "feat:critical-focus",
      label: "Critical Focus",
    });
  }

  // Smite Evil (Paladin, CRB p. 60): max(0, Cha) atk, +PaladinLevel dmg (2x first hit vs evil outsider/dragon/undead),
  // target-scoped deflection AC, and full DR bypass (`attack-bypass-dr-all`).
  if (items.some((i) => /smite\s+evil/i.test(String(i.name ?? ""))) && hasOption("self:mode:smite-evil") && !hasCustomRuleFor("self:mode:smite-evil")) {
    const paladinLevel = Math.max(1, getNormalizedClassLevel(classes, "paladin") || 1);
    rules.push(
      { key: "FlatModifier", selector: "attack", value: "max(0, @abilities.cha.mod)", bonusType: "untyped", sourceTag: "class:paladin:smite-evil:atk", label: "Smite Evil", abilitySource: "cha", abilityDerivation: "untypedAbilityMod", predicate: ["self:mode:smite-evil"] },
      { key: "FlatModifier", selector: "damage", value: paladinLevel, bonusType: "untyped", sourceTag: "class:paladin:smite-evil:dmg", label: "Smite Evil", predicate: ["self:mode:smite-evil"] },
      {
        key: "FlatModifier",
        selector: "damage",
        value: paladinLevel * 2,
        bonusType: "untyped",
        sourceTag: "class:paladin:smite-evil:dmg",
        label: "Smite Evil (First Hit 2x vs Evil Outsider/Dragon/Undead)",
        predicate: [
          "self:mode:smite-evil",
          "attack:first-hit",
          { or: ["target:type:outsider", "target:type:dragon", "target:type:undead"] },
        ],
      },
      { key: "FlatModifier", selector: "ac", value: "max(0, @abilities.cha.mod)", bonusType: "deflection", sourceTag: "class:paladin:smite-evil:ac", label: "Smite Evil (vs Smited Target)", abilitySource: "cha", abilityDerivation: "typedFromAbility", predicate: ["self:mode:smite-evil", "target:smited-by-self", "target:alignment:evil"] },
      { key: "FlatModifier", selector: "attack-bypass-dr-all", value: 1, bonusType: "untyped", sourceTag: "class:paladin:smite-evil:dr-bypass", label: "Smite Evil (Bypass All DR)", predicate: ["self:mode:smite-evil"] },
    );
  }

  // Smite Good (Antipaladin, APG p. 119)
  if (items.some((i) => /smite\s+good/i.test(String(i.name ?? ""))) && hasOption("self:mode:smite-good") && !hasCustomRuleFor("self:mode:smite-good")) {
    const antiLvl = Math.max(1, getNormalizedClassLevel(classes, "antipaladin") || 1);
    const chaMod = Math.trunc(Number(actor?.system?.abilities?.cha?.mod ?? 0) || 0);
    const sg = evaluateSmiteGood({
      antipaladinLevel: antiLvl,
      chaMod,
      targetIsGood: true,
      isFirstHit: false,
    });
    rules.push(
      { key: "FlatModifier", selector: "attack", value: "max(0, @abilities.cha.mod)", bonusType: "untyped", sourceTag: "class:antipaladin:smite-good:atk", label: "Smite Good", abilitySource: "cha", abilityDerivation: "untypedAbilityMod", predicate: ["self:mode:smite-good"] },
      { key: "FlatModifier", selector: "damage", value: sg.damageBonus, bonusType: "untyped", sourceTag: "class:antipaladin:smite-good:dmg", label: "Smite Good", predicate: ["self:mode:smite-good"] },
      {
        key: "FlatModifier",
        selector: "damage",
        value: antiLvl * 2,
        bonusType: "untyped",
        sourceTag: "class:antipaladin:smite-good:dmg",
        label: "Smite Good (First Hit 2x vs Good Outsider/Dragon/Cleric/Paladin)",
        predicate: [
          "self:mode:smite-good",
          "attack:first-hit",
          { or: ["target:type:outsider", "target:type:dragon", "target:class:cleric", "target:class:paladin"] },
        ],
      },
      { key: "FlatModifier", selector: "ac", value: "max(0, @abilities.cha.mod)", bonusType: "deflection", sourceTag: "class:antipaladin:smite-good:ac", label: "Smite Good (vs Smited Target)", abilitySource: "cha", abilityDerivation: "typedFromAbility", predicate: ["self:mode:smite-good", "target:smited-by-self", "target:alignment:good"] },
      { key: "FlatModifier", selector: "attack-bypass-dr-all", value: 1, bonusType: "untyped", sourceTag: "class:antipaladin:smite-good:dr-bypass", label: "Smite Good (Bypass All DR)", predicate: ["self:mode:smite-good"] },
    );
  }

  // Rage / Bloodrage (CRB p. 32 vs Unchained p. 10 vs ACG p. 16)
  const hasRage = items.some((i) => /\brage\b/i.test(String(i.name ?? "")) && i.type !== "spell");
  const hasBloodrage = items.some((i) => /bloodrage/i.test(String(i.name ?? "")) && i.type !== "spell");
  if ((hasRage && hasOption("self:mode:rage") && !hasCustomRuleFor("self:mode:rage"))
    || (hasBloodrage && hasOption("self:mode:bloodrage") && !hasCustomRuleFor("self:mode:bloodrage"))) {
    const isBloodrage = hasOption("self:mode:bloodrage");
    const modeOpt = isBloodrage ? "self:mode:bloodrage" : "self:mode:rage";
    const label = isBloodrage ? "Bloodrage" : "Rage";
    const ucBarbLvl = getNormalizedClassLevel(classes, "unchained_barbarian");
    const coreBarbLvl = getNormalizedClassLevel(classes, "barbarian");
    const bloodragerLvl = getNormalizedClassLevel(classes, "bloodrager");
    const isUnchainedBarb = !isBloodrage && (
      ucBarbLvl > 0
      || items.some((i) => i.type === "class" && normalizeClassTag(String(i.system?.tag || i.name || "")) === "unchained_barbarian")
    );
    const rageClsLvl = isBloodrage
      ? Math.max(1, bloodragerLvl || 1)
      : Math.max(1, ucBarbLvl || coreBarbLvl || 1);
    const totalHd = Math.max(rageClsLvl, Number(actor?.system?.attributes?.hd?.total ?? rageClsLvl) || rageClsLvl);
    const rageProf = resolveRageProfile({
      isUnchainedBarbarian: isUnchainedBarb,
      isBloodrager: isBloodrage,
      classLevel: rageClsLvl,
      totalHitDice: totalHd,
    });
    if (rageProf.variant === "unchained-barbarian") {
      // Unchained Barbarian (Unchained p. 10): +2/+3/+4 UNTYPED (stacks with Heroism/Bless!) melee atk,
      // melee+thrown dmg, Will saves, -2 AC, and temporary HP.
      rules.push(
        { key: "FlatModifier", selector: "melee-attack", value: rageProf.meleeAttackBonus, bonusType: "untyped", sourceTag: "class:rage-unchained:atk", label: "Rage (Unchained)", predicate: [modeOpt] },
        { key: "FlatModifier", selector: ["melee-damage", "thrown-damage"], value: rageProf.meleeDamageBonus, bonusType: "untyped", sourceTag: "class:rage-unchained:dmg", label: "Rage (Unchained)", predicate: [modeOpt] },
        { key: "FlatModifier", selector: "will", value: rageProf.willSaveBonus, bonusType: "untyped", sourceTag: "class:rage-unchained:will", label: "Rage (Unchained)", predicate: [modeOpt] },
        { key: "FlatModifier", selector: "temp-hp", value: rageProf.tempHpGain, bonusType: "untyped", sourceTag: "class:rage-unchained:temp-hp", label: "Rage (Unchained Temp HP)", predicate: [modeOpt] },
        { key: "FlatModifier", selector: "ac", value: rageProf.acPenalty, bonusType: "penalty", sourceTag: "class:rage-unchained:ac", label: "Rage (Unchained)", predicate: [modeOpt] },
      );
    }
    else {
      // Chained Barbarian (CRB p. 32) & Bloodrager (ACG p. 16): +4/+6/+8 morale Str & Con, +2/+3/+4 morale Will, -2 AC.
      rules.push(
        { key: "FlatModifier", selector: "str", value: rageProf.strBonus, bonusType: "morale", sourceTag: `class:${label.toLowerCase()}:str`, label, predicate: [modeOpt] },
        { key: "FlatModifier", selector: "con", value: rageProf.conBonus, bonusType: "morale", sourceTag: `class:${label.toLowerCase()}:con`, label, predicate: [modeOpt] },
        { key: "FlatModifier", selector: "will", value: rageProf.willSaveBonus, bonusType: "morale", sourceTag: `class:${label.toLowerCase()}:will`, label, predicate: [modeOpt] },
        { key: "FlatModifier", selector: "ac", value: rageProf.acPenalty, bonusType: "penalty", sourceTag: `class:${label.toLowerCase()}:ac`, label, predicate: [modeOpt] },
      );
    }
  }

  // EitR Defensive Stance (BAB >= 1 universal combat option: -step melee atk/CMB, +step dodge AC; Master Spec v2.5 L3.3)
  // Uses canonical `stance:defensive-stance:*` sourceTags shared with `core-mechanics.ts` & `strike-factory.ts`.
  if (hasOption("self:mode:defensive-stance") && !hasCustomRuleFor("self:mode:defensive-stance")) {
    rules.push(
      { key: "FlatModifier", selector: ["melee-attack", "cmb"], value: "-(1 + floor(@attributes.bab.total / 4))", bonusType: "penalty", sourceTag: "stance:defensive-stance:atk", label: "Defensive Stance", predicate: ["self:mode:defensive-stance", { gte: ["actor:bab", 1] }] },
      { key: "FlatModifier", selector: "ac", value: "1 + floor(@attributes.bab.total / 4)", bonusType: "dodge", sourceTag: "stance:defensive-stance:ac", label: "Defensive Stance", predicate: ["self:mode:defensive-stance", { gte: ["actor:bab", 1] }] },
    );
  }

  // Studied Target (Slayer, ACG p. 53)
  if (items.some((i) => /studied\s+target/i.test(String(i.name ?? ""))) && hasOption("self:mode:studied-target") && !hasCustomRuleFor("self:mode:studied-target")) {
    const slayerLvl = Math.max(1, getNormalizedClassLevel(classes, "slayer") || 1);
    const st = evaluateTargetedScalingStance({ kind: "studied-target", classLevel: slayerLvl, targetIsDesignated: true });
    if (st.active) {
      rules.push(
        { key: "FlatModifier", selector: "attack", value: st.attackBonus, bonusType: st.bonusType, sourceTag: "class:slayer:studied-target:atk", label: "Studied Target", predicate: ["self:mode:studied-target"] },
        { key: "FlatModifier", selector: "damage", value: st.damageBonus, bonusType: st.bonusType, sourceTag: "class:slayer:studied-target:dmg", label: "Studied Target", predicate: ["self:mode:studied-target"] },
      );
    }
  }

  // Studied Combat (Investigator L4+, ACG p. 31: +floor(L/2) insight melee atk & dmg)
  if (items.some((i) => /studied\s+combat/i.test(String(i.name ?? ""))) && hasOption("self:mode:studied-combat") && !hasCustomRuleFor("self:mode:studied-combat")) {
    const invLvl = Math.max(1, getNormalizedClassLevel(classes, "investigator") || 4);
    const intMod = Math.trunc(Number(actor?.system?.abilities?.int?.mod ?? 1) || 1);
    const sc = evaluateTargetedScalingStance({ kind: "studied-combat", classLevel: invLvl, intMod, targetIsDesignated: true });
    if (sc.active && sc.attackBonus > 0) {
      rules.push(
        { key: "FlatModifier", selector: "melee-attack", value: sc.attackBonus, bonusType: sc.bonusType, sourceTag: "class:investigator:studied-combat:atk", label: "Studied Combat", predicate: ["self:mode:studied-combat"] },
        { key: "FlatModifier", selector: "melee-damage", value: sc.damageBonus, bonusType: sc.bonusType, sourceTag: "class:investigator:studied-combat:dmg", label: "Studied Combat", predicate: ["self:mode:studied-combat"] },
      );
    }
  }

  // Favored Enemy (Ranger, CRB p. 64)
  if (items.some((i) => /favored\s+enemy/i.test(String(i.name ?? ""))) && hasOption("self:mode:favored-enemy") && !hasCustomRuleFor("self:mode:favored-enemy")) {
    const rangerLvl = Math.max(1, getNormalizedClassLevel(classes, "ranger") || 1);
    const feItems = items.filter((i) => !i.system?.disabled && /favored\s+enemy/i.test(String(i.name ?? "")));
    const parsedFe = [];
    for (const feItem of feItems) {
      const m = /\(([^,)]+?)(?:,\s*\+?(\d+))?\)/.exec(String(feItem.name ?? ""));
      const feType = String(feItem.flags?.["pf1-next"]?.favoredEnemyType ?? m?.[1] ?? "humanoid").trim().toLowerCase();
      const feBonus = Number(feItem.flags?.["pf1-next"]?.favoredEnemyBonus ?? m?.[2] ?? (2 + 2 * Math.floor(rangerLvl / 5)));
      if (feType) parsedFe.push({ type: feType, bonus: Number.isFinite(feBonus) && feBonus > 0 ? feBonus : 2 });
    }
    const feRes = evaluateTargetedScalingStance({
      kind: "favored-enemy",
      classLevel: rangerLvl,
      favoredEnemies: parsedFe.length > 0 ? parsedFe : [{ type: "favored", bonus: 2 + 2 * Math.floor(rangerLvl / 5) }],
      targetIsDesignated: true,
    });
    if (feRes.active && feRes.attackBonus > 0) {
      rules.push(
        { key: "FlatModifier", selector: "attack", value: feRes.attackBonus, bonusType: feRes.bonusType, sourceTag: "class:ranger:favored-enemy:atk", label: "Favored Enemy", predicate: ["self:mode:favored-enemy"] },
        { key: "FlatModifier", selector: "damage", value: feRes.damageBonus, bonusType: feRes.bonusType, sourceTag: "class:ranger:favored-enemy:dmg", label: "Favored Enemy", predicate: ["self:mode:favored-enemy"] },
      );
    }
  }

  // Quarry / Improved Quarry (Ranger L11+ / Slayer L14+, CRB p. 66 / ACG p. 55)
  if (items.some((i) => /\bquarry\b/i.test(String(i.name ?? "")) && i.type !== "spell") && hasOption("self:mode:quarry") && !hasCustomRuleFor("self:mode:quarry")) {
    const rangerLvl = getNormalizedClassLevel(classes, "ranger");
    const slayerLvl = getNormalizedClassLevel(classes, "slayer");
    const useSlayer = slayerLvl >= 14 && rangerLvl < 11;
    const quarryRes = evaluateTargetedScalingStance({
      kind: "quarry",
      classTag: useSlayer ? "slayer" : "ranger",
      classLevel: useSlayer ? slayerLvl : (rangerLvl || 11),
      improvedQuarry: items.some((i) => /\bimproved\s+quarry\b/i.test(String(i.name ?? ""))),
      targetIsDesignated: true,
    });
    if (quarryRes.active && quarryRes.attackBonus > 0) {
      rules.push(
        { key: "FlatModifier", selector: "attack", value: quarryRes.attackBonus, bonusType: quarryRes.bonusType, sourceTag: "class:quarry:atk", label: "Quarry", predicate: ["self:mode:quarry"] },
        { key: "CriticalSpec", selector: "attack", autoConfirm: true, sourceTag: "class:quarry:crit-confirm", label: "Quarry (Auto-Confirm Crit)", predicate: ["self:mode:quarry"] },
      );
    }
  }

  // Sneak Attack (Rogue / Unchained Rogue / Ninja / Slayer / Vivisectionist / Arcane Trickster / Assassin)
  if (items.some((i) => /sneak\s+attack/i.test(String(i.name ?? "")) && i.type !== "spell") && hasOption("self:mode:sneak-attack") && !hasCustomRuleFor("self:mode:sneak-attack")) {
    const fullSaLvl
      = getNormalizedClassLevel(classes, "rogue")
        + getNormalizedClassLevel(classes, "unchained_rogue")
        + getNormalizedClassLevel(classes, "ninja")
        + getNormalizedClassLevel(classes, "arcane_trickster")
        + getNormalizedClassLevel(classes, "assassin");
    const slayerSaLvl = getNormalizedClassLevel(classes, "slayer");
    const computedDice = Math.ceil(fullSaLvl / 2) + Math.floor(slayerSaLvl / 3);
    const saRes = evaluatePrecisionRiderDice({
      kind: "sneak-attack",
      classLevel: Math.max(1, fullSaLvl || slayerSaLvl || 1),
      diceCountOverride: computedDice > 0 ? computedDice : 1,
      targetDeniedDexOrFlanked: true,
    });
    if (saRes.active && saRes.diceCount > 0) {
      rules.push({
        key: "DamageDice",
        selector: ["damage", "melee-damage", "ranged-damage"],
        diceNumber: saRes.diceCount,
        dieSize: "d6",
        damageType: "precision",
        category: "precision",
        multiplyOnCrit: false,
        sourceTag: "class:sneak-attack:dice",
        label: "Sneak Attack",
        predicate: ["self:mode:sneak-attack"],
      });
    }
  }

  // Debilitating Injury (Unchained Rogue L4+, PU p. 21)
  if (items.some((i) => /debilitating\s+injury/i.test(String(i.name ?? ""))) && hasOption("self:mode:debilitating-injury") && !hasCustomRuleFor("self:mode:debilitating-injury")) {
    const ucRogueLvl = Math.max(4, getNormalizedClassLevel(classes, "unchained_rogue") || 4);
    const rawMode = String(stanceSuboptions?.["self:mode:debilitating-injury"] ?? "bewildered").toLowerCase();
    const modes = rawMode.split(",").map((m) => m.trim()).filter((m) => m === "bewildered" || m === "disoriented" || m === "hampered");
    const debil = evaluateDebilitatingInjury({
      unchainedRogueLevel: ucRogueLvl,
      modes: modes.length > 0 ? modes : ["bewildered"],
    });
    if (debil.unlocked && debil.activeModes.length > 0) {
      if (debil.acPenaltyVsRogue < 0) {
        rules.push({ key: "FlatModifier", selector: "target-ac", value: debil.acPenaltyVsRogue, bonusType: "penalty", sourceTag: "class:unchained-rogue:debilitating-injury:bewildered", label: "Debilitating Injury (Bewildered)", predicate: ["self:mode:debilitating-injury"] });
      }
      if (debil.attackPenaltyVsRogue < 0) {
        rules.push({ key: "FlatModifier", selector: "target-attack", value: debil.attackPenaltyVsRogue, bonusType: "penalty", sourceTag: "class:unchained-rogue:debilitating-injury:disoriented", label: "Debilitating Injury (Disoriented)", predicate: ["self:mode:debilitating-injury"] });
      }
    }
  }

  // Spellstrike (Magus, UM p. 10: deliver melee touch spell with weapon threat range & strict x2 spell crit cap)
  if (items.some((i) => /spellstrike/i.test(String(i.name ?? "")) && i.type !== "spell") && hasOption("self:mode:spellstrike") && !hasCustomRuleFor("self:mode:spellstrike")) {
    const spellCombatOn = hasOption("self:mode:spell-combat");
    const delivery = evaluateSpellWeaponDelivery({
      spellName: String(stanceSuboptions?.["self:mode:spellstrike"] ?? "Shocking Grasp"),
      isMeleeTouchSpell: true,
      weaponCritThreatMin: 18,
      weaponCritMultiplier: 2,
      spellCombatActive: spellCombatOn,
      spellDamageFormula: "1d6",
      spellDamageType: "electricity",
      weaponDamageFormula: "1d6",
      weaponDamageType: "slashing",
    });
    if (delivery.allowed) {
      rules.push({
        key: "FlatModifier",
        selector: "spellstrike-active",
        value: delivery.spellCritMultiplier,
        bonusType: "untyped",
        sourceTag: "class:magus:spellstrike:mode",
        label: "Spellstrike (x2 Spell Crit Cap)",
        predicate: ["self:mode:spellstrike"],
      });
    }
  }

  // Inspire Courage / Inspire Competence / Dirge of Doom (Bard, CRB pp. 36-38)
  const bardLvl = Math.max(1, getNormalizedClassLevel(classes, "bard") || 1);
  if (items.some((i) => /inspire\s+courage/i.test(String(i.name ?? ""))) && hasOption("self:mode:inspire-courage") && !hasCustomRuleFor("self:mode:inspire-courage")) {
    const perf = evaluateBardicPerformance({ mode: "inspire-courage", bardLevel: bardLvl });
    rules.push(
      { key: "FlatModifier", selector: "attack", value: perf.attackBonus, bonusType: "competence", sourceTag: "class:bard:inspire-courage:atk", label: "Inspire Courage", predicate: ["self:mode:inspire-courage"] },
      { key: "FlatModifier", selector: "damage", value: perf.damageBonus, bonusType: "competence", sourceTag: "class:bard:inspire-courage:dmg", label: "Inspire Courage", predicate: ["self:mode:inspire-courage"] },
      { key: "FlatModifier", selector: "all-saves", value: perf.saveVsCharmFearBonus, bonusType: "morale", sourceTag: "class:bard:inspire-courage:saves", label: "Inspire Courage (vs Charm/Fear)", predicate: ["self:mode:inspire-courage", { or: ["source:charm", "source:fear"] }] },
    );
  }
  if (items.some((i) => /inspire\s+competence/i.test(String(i.name ?? ""))) && hasOption("self:mode:inspire-competence") && !hasCustomRuleFor("self:mode:inspire-competence")) {
    const perf = evaluateBardicPerformance({ mode: "inspire-competence", bardLevel: bardLvl });
    if (perf.unlocked && perf.skillCompetenceBonus > 0) {
      rules.push({
        key: "FlatModifier",
        selector: "ally-skill-aura",
        value: perf.skillCompetenceBonus,
        bonusType: "competence",
        sourceTag: "class:bard:inspire-competence:skill",
        label: "Inspire Competence (Allies within 30 ft.)",
        predicate: ["self:mode:inspire-competence"],
      });
    }
  }
  if (items.some((i) => /dirge\s+of\s+doom/i.test(String(i.name ?? ""))) && hasOption("self:mode:dirge-of-doom") && !hasCustomRuleFor("self:mode:dirge-of-doom")) {
    const perf = evaluateBardicPerformance({ mode: "dirge-of-doom", bardLevel: bardLvl });
    if (perf.unlocked && perf.appliesShakenNoEscalation) {
      rules.push({
        key: "FlatModifier",
        selector: "dirge-of-doom-shaken-aura",
        value: 1,
        bonusType: "untyped",
        sourceTag: "class:bard:dirge-of-doom:aura",
        label: "Dirge of Doom (Shaken 30 ft., Non-Escalating)",
        predicate: ["self:mode:dirge-of-doom"],
      });
    }
  }

  // Skald Inspired Rage (ACG p. 49)
  if (items.some((i) => /inspired\s+rage|raging\s+song/i.test(String(i.name ?? "")) && i.type !== "spell") && hasOption("self:mode:inspired-rage") && !hasCustomRuleFor("self:mode:inspired-rage")) {
    const skaldLvl = Math.max(1, getNormalizedClassLevel(classes, "skald") || 1);
    const ir = evaluateSkaldInspiredRage({ skaldLevel: skaldLvl, allyAccepted: true, isSkaldSelf: true });
    if (ir.active) {
      rules.push(
        { key: "FlatModifier", selector: "str", value: ir.strBonus, bonusType: "morale", sourceTag: "class:skald:inspired-rage:str", label: "Inspired Rage", predicate: ["self:mode:inspired-rage"] },
        { key: "FlatModifier", selector: "con", value: ir.conBonus, bonusType: "morale", sourceTag: "class:skald:inspired-rage:con", label: "Inspired Rage", predicate: ["self:mode:inspired-rage"] },
        { key: "FlatModifier", selector: "will", value: ir.willSaveBonus, bonusType: "morale", sourceTag: "class:skald:inspired-rage:will", label: "Inspired Rage", predicate: ["self:mode:inspired-rage"] },
        { key: "FlatModifier", selector: "ac", value: ir.acPenalty, bonusType: "penalty", sourceTag: "class:skald:inspired-rage:ac", label: "Inspired Rage", predicate: ["self:mode:inspired-rage"] },
      );
    }
  }

  // Warpriest Sacred Weapon (ACG p. 60)
  if (items.some((i) => /sacred\s+weapon/i.test(String(i.name ?? "")) && i.type !== "spell") && hasOption("self:mode:sacred-weapon") && !hasCustomRuleFor("self:mode:sacred-weapon")) {
    const wpLvl = Math.max(1, getNormalizedClassLevel(classes, "warpriest") || 1);
    const sw = evaluateWarpriestSacredWeapon({ warpriestLevel: wpLvl, baseWeaponEnh: 0 });
    if (sw.enhancementUnlocked && sw.budgetResolution.addedNumericEnh > 0) {
      rules.push(
        { key: "FlatModifier", selector: "attack", value: sw.budgetResolution.addedNumericEnh, bonusType: "enhancement", sourceTag: "class:warpriest:sacred-weapon:atk", label: "Sacred Weapon", predicate: ["self:mode:sacred-weapon"] },
        { key: "FlatModifier", selector: "damage", value: sw.budgetResolution.addedNumericEnh, bonusType: "enhancement", sourceTag: "class:warpriest:sacred-weapon:dmg", label: "Sacred Weapon", predicate: ["self:mode:sacred-weapon"] },
      );
    }
  }

  // Inquisitor Judgment (APG pp. 38-40: all 9 Judgments, Evil=profane vs sacred, Second L8 / Third L16 multi-select!)
  if (items.some((i) => /\bjudgment\b/i.test(String(i.name ?? "")) && i.type !== "spell") && hasOption("self:mode:judgment") && !hasCustomRuleFor("self:mode:judgment")) {
    const inqLvl = Math.max(1, Number(classes.inquisitor ?? 1));
    const rawSub = stanceSuboptions?.["self:mode:judgment"];
    const requestedSubs = Array.isArray(rawSub)
      ? rawSub
      : String(rawSub ?? "destruction").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    const activeSubs = requestedSubs.filter((s) => ALL_INQUISITOR_JUDGMENTS.includes(s));
    const alignment = String(actor?.system?.details?.alignment ?? "");
    const energyChoice = String(stanceSuboptions?.["self:mode:judgment:energy"] ?? "fire").trim().toLowerCase();
    const res = evaluateInquisitorJudgments({
      inquisitorLevel: inqLvl,
      activeJudgments: activeSubs.length > 0 ? activeSubs : ["destruction"],
      alignment,
      resistanceEnergyType: ["acid", "cold", "electricity", "fire", "sonic"].includes(energyChoice) ? energyChoice : "fire",
    });
    if (res.damageBonus > 0) {
      rules.push({ key: "FlatModifier", selector: "damage", value: res.damageBonus, bonusType: res.bonusType, sourceTag: "class:inquisitor:judgment:destruction", label: "Judgment: Destruction", predicate: ["self:mode:judgment"] });
    }
    if (res.fastHealing > 0) {
      rules.push({ key: "FlatModifier", selector: "fast-healing", value: res.fastHealing, bonusType: "untyped", sourceTag: "class:inquisitor:judgment:healing", label: "Judgment: Healing", predicate: ["self:mode:judgment"] });
    }
    if (res.attackBonus > 0) {
      rules.push({ key: "FlatModifier", selector: "attack", value: res.attackBonus, bonusType: res.bonusType, sourceTag: "class:inquisitor:judgment:justice", label: "Judgment: Justice", predicate: ["self:mode:judgment"] });
    }
    if (res.critConfirmExtraBonus > 0) {
      rules.push({ key: "FlatModifier", selector: "crit-confirm", value: res.critConfirmExtraBonus, bonusType: res.bonusType, sourceTag: "class:inquisitor:judgment:justice:crit", label: "Judgment: Justice (L10+ Crit Confirm)", predicate: ["self:mode:judgment"] });
    }
    if (res.acBonus > 0) {
      rules.push({ key: "FlatModifier", selector: "ac", value: res.acBonus, bonusType: res.bonusType, sourceTag: "class:inquisitor:judgment:protection", label: "Judgment: Protection", predicate: ["self:mode:judgment"] });
    }
    if (res.saveBonus > 0) {
      rules.push({ key: "FlatModifier", selector: "all-saves", value: res.saveBonus, bonusType: res.bonusType, sourceTag: "class:inquisitor:judgment:purity", label: "Judgment: Purity", predicate: ["self:mode:judgment"] });
    }
    if (res.concentrationAndSrBonus > 0) {
      rules.push({ key: "FlatModifier", selector: ["concentration", "spell-penetration"], value: res.concentrationAndSrBonus, bonusType: res.bonusType, sourceTag: "class:inquisitor:judgment:piercing", label: "Judgment: Piercing", predicate: ["self:mode:judgment"] });
    }
    if (res.drValue > 0 && res.drBypassTrait) {
      rules.push({ key: "ResistanceDR", kind: "dr", value: res.drValue, bypass: { logic: "or", traits: [res.drBypassTrait] }, sourceTag: "class:inquisitor:judgment:resiliency", label: "Judgment: Resiliency", predicate: ["self:mode:judgment"] });
    }
    if (res.energyResistanceValue > 0 && res.energyResistanceType) {
      rules.push({ key: "ResistanceDR", kind: "energy-resistance", value: res.energyResistanceValue, energyTypes: [res.energyResistanceType], sourceTag: "class:inquisitor:judgment:resistance", label: "Judgment: Resistance", predicate: ["self:mode:judgment"] });
    }
    if (res.smitingDrBypassTraits.length > 0) {
      rules.push({ key: "FlatModifier", selector: "attack-dr-bypass-smiting", value: 1, bonusType: "untyped", sourceTag: "class:inquisitor:judgment:smiting", label: "Judgment: Smiting", predicate: ["self:mode:judgment"] });
    }
  }

  // Bane (Inquisitor, APG p. 40 / CRB p. 469): +2 EFFECTIVE enhancement (for atk, dmg, AND DR bypass; never
  // double-stacks with weapon Bane!) + 2d6/4d6 untyped weapon bonus damage (`multiplyOnCrit: false`).
  const baneOption = hasOption("self:mode:inquisitor-bane")
    ? "self:mode:inquisitor-bane"
    : (hasOption("self:mode:bane") ? "self:mode:bane" : null);
  if (
    baneOption
    && items.some((i) => /\bbane\b/i.test(String(i.name ?? "")) && i.type !== "spell")
    && !hasCustomRuleFor("self:mode:inquisitor-bane")
    && !hasCustomRuleFor("self:mode:bane")
  ) {
    const inqLvl = Math.max(1, getNormalizedClassLevel(classes, "inquisitor") || 1);
    const chosenBaneType = typeof stanceSuboptions?.[baneOption] === "string"
      ? stanceSuboptions[baneOption].trim().toLowerCase()
      : "";
    const activeWep = items.find((i) => i.type === "weapon" && i.system?.equipped !== false && !i.system?.disabled);
    const wepHasMatchingBane = Boolean(
      activeWep
      && /\bbane\b/i.test(String(activeWep.name ?? ""))
      && (!chosenBaneType || String(activeWep.name ?? "").toLowerCase().includes(chosenBaneType)),
    );
    const baneEval = evaluateInquisitorBane({
      inquisitorLevel: inqLvl,
      baseWeaponEnh: Number(activeWep?.system?.enh ?? 0) || 0,
      selectedBaneType: chosenBaneType || null,
      weaponAlreadyHasMatchingBane: wepHasMatchingBane,
    });
    const banePred = chosenBaneType
      ? [baneOption, { or: [`target:type:${chosenBaneType}`, `target:subtype:${chosenBaneType}`, { not: "target:has-type" }] }]
      : [baneOption];
    if (baneEval.addedEnhancementBonus > 0) {
      rules.push(
        { key: "FlatModifier", selector: "weapon-effective-enh-bane", value: baneEval.addedEnhancementBonus, bonusType: "untyped", sourceTag: "class:inquisitor:bane:enh", label: "Bane (+2 Effective Enhancement)", predicate: banePred },
      );
    }
    if (baneEval.bonusDiceCount > 0) {
      rules.push(
        { key: "DamageDice", selector: ["damage", "melee-damage", "ranged-damage"], diceNumber: baneEval.bonusDiceCount, dieSize: "d6", damageType: "untyped", category: "weapon-base", multiplyOnCrit: false, sourceTag: "class:inquisitor:bane:dice", label: "Bane", predicate: banePred },
      );
    }
  }

  // Challenge (Cavalier/Samurai, APG p. 32 / UC p. 19: +level melee damage, -2 AC vs non-challenged foes!)
  if (items.some((i) => /\bchallenge\b/i.test(String(i.name ?? ""))) && hasOption("self:mode:challenge") && !hasCustomRuleFor("self:mode:challenge")) {
    const samuraiLvl = getNormalizedClassLevel(classes, "samurai");
    const cavalierLvl = getNormalizedClassLevel(classes, "cavalier");
    const isSamurai = samuraiLvl > 0 && cavalierLvl === 0;
    const chalRes = evaluateChallenge({
      classTag: isSamurai ? "samurai" : "cavalier",
      classLevel: Math.max(1, isSamurai ? samuraiLvl : (cavalierLvl || 1)),
      isTargetChallenged: true,
      attackerIsChallengedTarget: false,
    });
    rules.push(
      { key: "FlatModifier", selector: "melee-damage", value: chalRes.meleeDamageBonus, bonusType: "untyped", sourceTag: "class:cavalier:challenge:dmg", label: "Challenge", predicate: ["self:mode:challenge"] },
      { key: "FlatModifier", selector: "ac", value: chalRes.acPenaltyVsNonChallenged, bonusType: "penalty", sourceTag: "class:cavalier:challenge:ac", label: "Challenge (-2 AC vs Non-Challenged)", predicate: ["self:mode:challenge", { not: "attacker:is-challenged-target" }] },
    );
  }

  // Arcane Pool (Magus, UM p. 10: +1..+5 numeric enhancement AND special weapon properties within +5 enh / +10 total cap)
  if (items.some((i) => /arcane\s+pool/i.test(String(i.name ?? ""))) && hasOption("self:mode:arcane-pool") && !hasCustomRuleFor("self:mode:arcane-pool")) {
    const magusLvl = Math.max(1, Number(classes.magus ?? 1));
    const budget = Math.min(5, 1 + Math.floor((magusLvl - 1) / 4));
    const equippedWeapons = items.filter(
      (i) => i?.type === "weapon" && i.system?.equipped !== false && i.system?.carried !== false,
    );
    const chosenId = typeof stanceSuboptions?.["self:mode:arcane-pool"] === "string"
      ? stanceSuboptions["self:mode:arcane-pool"].trim()
      : "";
    const chosenWeapon = chosenId
      ? (equippedWeapons.find((w) => String(w.id) === chosenId) ?? null)
      : null;
    const defaultMelee = equippedWeapons.find(
      (w) => w.system?.weaponSubtype !== "ranged" && w.system?.subType !== "ranged",
    ) ?? null;
    const resolvedWeapon = chosenWeapon ?? defaultMelee ?? equippedWeapons[0] ?? null;
    const targetWeaponId = chosenWeapon
      ? String(chosenWeapon.id)
      : (chosenId === "unarmed-strike"
          ? "unarmed-strike"
          : String(resolvedWeapon?.id ?? "unarmed-strike"));
    const rawProps = stanceSuboptions?.["self:mode:arcane-pool:properties"];
    const selectedProps = Array.isArray(rawProps)
      ? rawProps
      : (typeof rawProps === "string" && rawProps.trim()
          ? rawProps.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean)
          : []);
    const baseEnh = Number(resolvedWeapon?.system?.enh ?? 0) || 0;
    const budgetRes = evaluateWeaponEnhancementBudget({
      baseNumericEnh: baseEnh,
      pointBudget: budget,
      classLevel: magusLvl,
      selectedProperties: selectedProps,
    });
    const numericBonus = selectedProps.length > 0 && budgetRes.valid ? budgetRes.addedNumericEnh : budget;
    const poolPred = ["self:mode:arcane-pool", `weapon:id:${targetWeaponId}`];
    if (numericBonus > 0) {
      rules.push(
        { key: "FlatModifier", selector: "attack", value: numericBonus, bonusType: "enhancement", sourceTag: "class:magus:arcane-pool:atk", label: "Arcane Pool", predicate: poolPred },
        { key: "FlatModifier", selector: "damage", value: numericBonus, bonusType: "enhancement", sourceTag: "class:magus:arcane-pool:dmg", label: "Arcane Pool", predicate: poolPred },
      );
    }
    if (budgetRes.valid) {
      for (const prop of budgetRes.appliedProperties) {
        const spec = ARCANE_POOL_WEAPON_PROPERTIES[prop.key];
        if (spec?.extraDamageDice) {
          rules.push({
            key: "DamageDice",
            selector: ["damage", "melee-damage", "ranged-damage"],
            diceNumber: spec.extraDamageDice.diceNumber,
            dieSize: spec.extraDamageDice.dieSize,
            damageType: spec.extraDamageDice.damageType,
            category: "energy",
            multiplyOnCrit: false,
            sourceTag: `class:magus:arcane-pool:prop:${prop.key}`,
            label: `Arcane Pool (${spec.label})`,
            predicate: poolPred,
          });
        }
        if (spec?.grantsKeen) {
          rules.push({
            key: "CriticalSpec",
            selector: "attack",
            threatRangeDouble: true,
            sourceTag: "class:magus:arcane-pool:prop:keen",
            label: "Arcane Pool (Keen)",
            predicate: poolPred,
          });
        }
      }
    }
  }

  // Mutagen (Alchemist, APG p. 28: real +4/+6/+8 alchemical Str/Dex/Con, -2 mental penalty, +2/+4/+6 natural armor!)
  const mutagenItems = items.filter((i) => /\b(mutagen|cognatogen)\b/i.test(String(i.name ?? "")) && i.type !== "spell");
  if (mutagenItems.length > 0 && hasOption("self:mode:mutagen") && !hasCustomRuleFor("self:mode:mutagen")) {
    const rawSub = String(stanceSuboptions?.["self:mode:mutagen"] ?? "").toLowerCase();
    const mutNames = mutagenItems.map((i) => String(i.name ?? "").toLowerCase()).join(" ");
    const variant = rawSub.includes("dex") || /\b(dex|dexterity)\s+mutagen\b|\bmutagen\s*\(\s*dex/i.test(mutNames)
      ? "dex"
      : (rawSub.includes("con") || /\b(con|constitution)\s+mutagen\b|\bmutagen\s*\(\s*con/i.test(mutNames) ? "con" : "str");
    const tier = /\bgrand\s+mutagen\b/i.test(mutNames)
      ? "grand"
      : (/\bgreater\s+mutagen\b/i.test(mutNames) ? "greater" : "standard");
    const isCognatogen = rawSub.includes("cog") || (/\bcognatogen\b/i.test(mutNames) && !/\bmutagen\b/i.test(mutNames));
    const mutRes = evaluateAlchemistMutagen({ variant, tier, isCognatogen });
    const mutLabel = isCognatogen ? "Cognatogen" : `${variant.toUpperCase()} Mutagen`;
    for (const [ablKey, delta] of Object.entries(mutRes.abilityDeltas)) {
      if (!delta) continue;
      rules.push({
        key: "FlatModifier",
        selector: ablKey,
        value: delta,
        bonusType: delta > 0 ? "alchemical" : "penalty",
        sourceTag: `class:alchemist:mutagen:${ablKey}`,
        label: mutLabel,
        predicate: ["self:mode:mutagen"],
      });
    }
    rules.push({
      key: "FlatModifier",
      selector: "ac",
      value: mutRes.naturalArmorBonus,
      bonusType: "naturalArmor",
      sourceTag: "class:alchemist:mutagen:ac",
      label: mutLabel,
      predicate: ["self:mode:mutagen"],
    });
  }

  // Fighter Weapon Training (CRB p. 56 + Gloves of Dueling +2, UE p. 242)
  const fighterLvl = getNormalizedClassLevel(classes, "fighter");
  const wtItems = items.filter((i) => !i.system?.disabled && /\bweapon\s+training\b/i.test(String(i.name ?? "")) && i.type !== "spell");
  if (fighterLvl >= 5 && wtItems.length > 0 && !hasCustomRuleFor("class:fighter:weapon-training")) {
    const hasGloves = items.some((i) => !i.system?.disabled && i.system?.equipped !== false && /\bgloves\s+of\s+dueling\b/i.test(String(i.name ?? "")));
    const trainedGroups = [];
    for (const wti of wtItems) {
      const m = /\(([^)]+)\)/.exec(String(wti.name ?? ""));
      const explicit = wti.flags?.["pf1-next"]?.weaponTrainingGroup ?? m?.[1];
      if (explicit) {
        const g = String(explicit).trim().toLowerCase();
        if (g && !trainedGroups.includes(g)) trainedGroups.push(g);
      }
    }
    if (trainedGroups.length > 0) {
      for (const grp of trainedGroups) {
        const wtRes = evaluateFighterWeaponTraining({
          fighterLevel: fighterLvl,
          weaponGroups: [grp],
          trainedGroups,
          hasGlovesOfDueling: hasGloves,
        });
        if (wtRes.attackBonus > 0) {
          rules.push({
            key: "FlatModifier",
            selector: ["attack", "damage", "cmb", "cmd-disarm", "cmd-sunder"],
            value: wtRes.attackBonus,
            bonusType: "untyped",
            sourceTag: `class:fighter:weapon-training:${grp}`,
            label: wtRes.includesGlovesOfDueling ? `Weapon Training (${grp}, Gloves of Dueling)` : `Weapon Training (${grp})`,
            predicate: [`weapon:group:${grp}`],
          });
        }
      }
    }
  }

  // Fighter Armor Training (CRB p. 55: ACP reduction + Max Dex increase)
  const hasArmorTraining = items.some((i) => !i.system?.disabled && /\barmor\s+training\b/i.test(String(i.name ?? "")) && i.type !== "spell");
  if (fighterLvl >= 3 && hasArmorTraining && !hasCustomRuleFor("class:fighter:armor-training")) {
    const wornArmor = items.find((i) => i.type === "equipment" && i.system?.equipped !== false && !i.system?.disabled && String(i.system?.subType ?? "").toLowerCase() === "armor");
    if (wornArmor) {
      const armorCatRaw = String(wornArmor.system?.equipmentSubtype ?? wornArmor.system?.armor?.type ?? "medium").toLowerCase();
      const armorCategory = armorCatRaw.includes("heavy") ? "heavy" : (armorCatRaw.includes("light") ? "light" : "medium");
      const atRes = evaluateFighterArmorTraining({
        fighterLevel: fighterLvl,
        armorCategory,
        baseAcp: Number(wornArmor.system?.armor?.acp ?? 0) || 0,
        baseMaxDex: wornArmor.system?.armor?.dex ?? null,
        baseSpeedFt: Number(actor?.system?.movement?.land?.base ?? actor?.system?.attributes?.speed?.land?.base ?? 30) || 30,
      });
      if (atRes.acpReduction > 0) {
        rules.push({
          key: "FlatModifier",
          selector: "acp-reduction",
          value: atRes.acpReduction,
          bonusType: "untyped",
          sourceTag: "class:fighter:armor-training:acp",
          label: `Armor Training ${atRes.tier}`,
        });
      }
      if (atRes.maxDexIncrease > 0) {
        rules.push({
          key: "FlatModifier",
          selector: "max-dex-bonus",
          value: atRes.maxDexIncrease,
          bonusType: "untyped",
          sourceTag: "class:fighter:armor-training:max-dex",
          label: `Armor Training ${atRes.tier}`,
        });
      }
    }
  }

  // Gunslinger Gun Training (UC p. 11: +Dex mod to trained firearm damage at L5+)
  const gunslingerLvl = getNormalizedClassLevel(classes, "gunslinger");
  const gunTrainingItems = items.filter((i) => !i.system?.disabled && /\bgun\s+training\b/i.test(String(i.name ?? "")) && i.type !== "spell");
  if (gunslingerLvl >= 5 && gunTrainingItems.length > 0 && !hasCustomRuleFor("class:gunslinger:gun-training")) {
    const dexMod = Math.trunc(Number(actor?.system?.abilities?.dex?.mod ?? 0) || 0);
    const trainedFirearms = [];
    for (const gti of gunTrainingItems) {
      const m = /\(([^)]+)\)/.exec(String(gti.name ?? ""));
      const chosen = String(gti.flags?.["pf1-next"]?.trainedWeapon ?? m?.[1] ?? "").trim().toLowerCase();
      if (chosen && !trainedFirearms.includes(chosen)) trainedFirearms.push(chosen);
    }
    for (const firearmName of trainedFirearms) {
      const gtRes = evaluateWeaponClassDamageStat({
        classTag: "gunslinger",
        classLevel: gunslingerLvl,
        dexMod,
        weaponName: firearmName,
        trainedWeapons: trainedFirearms,
        grip: "ranged-firearm",
        isFirearm: true,
      });
      if (gtRes.applies && gtRes.damageBonus !== 0) {
        rules.push({
          key: "FlatModifier",
          selector: "ranged-damage",
          value: gtRes.damageBonus,
          bonusType: "untyped",
          sourceTag: `class:gunslinger:gun-training:${firearmName}`,
          label: `Gun Training (${firearmName})`,
          abilitySource: "dex",
          abilityDerivation: "untypedAbilityMod",
          predicate: [`weapon:base:${firearmName}`],
        });
      }
    }
  }

  // Fighting Defensively (-4 attack, +2 dodge AC, or +3 dodge AC with 3+ Acrobatics ranks; CRB p. 184)
  if (hasOption("self:mode:fighting-defensively") && !hasCustomRuleFor("self:mode:fighting-defensively")) {
    const acrRanks = Number(actor?.system?.skills?.acr?.rank ?? actor?.system?.skills?.acrobatics?.rank ?? 0) || 0;
    const dodgeAc = acrRanks >= 3 ? 3 : 2;
    rules.push(
      { key: "FlatModifier", selector: "ac", value: dodgeAc, bonusType: "dodge", sourceTag: "stance:fighting-defensively:ac", label: "Fighting Defensively", predicate: ["self:mode:fighting-defensively"] },
    );
  }

  // Lunge (-2 AC, +5 ft reach noted in tactical bridge)
  if (hasOption("self:mode:lunge") && !hasCustomRuleFor("self:mode:lunge")) {
    rules.push(
      { key: "FlatModifier", selector: "ac", value: -2, bonusType: "penalty", sourceTag: "feat:lunge:ac", label: "Lunge", predicate: ["self:mode:lunge"] },
    );
  }

  return rules;
}

/**
 * Build a reconciled `BonusLedger` for Modifier Popover & Build Inspector by combining
 * Stage-3 PF1e-Next rules with standard Foundry PF1 actor sources (armor, shield, DEX,
 * size, natural armor, base saves, ability mods, BAB, initiative, and PF1 item changes).
 *
 * @param actor
 * @param preparedActor
 * @param spatialOptions
 */
export function buildReconciledActorBonusLedger(actor, preparedActor, spatialOptions = {}) {
  const sys = actor?.system ?? {};
  const entries = [];
  // Track Stage-2/Stage-3 rule-driven entries that are NOT natively baked into raw Foundry `actor.system`
  // (excluding armor/shield equipment and conditions) so residual reconciliation never emits
  // synthetic negative penalties that cancel authored `system.rules` or active stances.
  const stage3RuleEntries = new WeakSet();
  const isNativeBakedStage3Source = (sourceTag) => {
    const s = String(sourceTag ?? "");
    return (
      s.startsWith("armor:")
      || s.startsWith("armor-enh:")
      || s.startsWith("shield:")
      || s.startsWith("shield-enh:")
      || s.startsWith("condition:")
    );
  };

  // 1. Pull ALL Stage-3 PF1e-Next ledger entries (including active predicated stances!)
  const stage3Ledger = preparedActor?.stage3?.ledger;
  let stage3Entries = [];
  if (Array.isArray(stage3Ledger?.entries)) {
    stage3Entries = stage3Ledger.entries;
  }
  else if (typeof stage3Ledger?.getEntries === "function") {
    stage3Entries = stage3Ledger.getEntries();
  }
  else if (typeof preparedActor?.stage3?._unconditionalLedger?.getEntries === "function") {
    stage3Entries = preparedActor.stage3._unconditionalLedger.getEntries();
  }

  const stage3Targets = new Set();
  for (const e of stage3Entries) {
    stage3Targets.add(`${e.target}:${e.sourceTag}`);
    const entry = {
      target: e.target,
      value: e.value,
      bonusType: e.bonusType,
      sourceTag: e.sourceTag,
      sourceLabel: e.sourceLabel,
      ...(e.abilitySource === undefined ? {} : { abilitySource: e.abilitySource }),
      ...(e.abilityDerivation === undefined ? {} : { abilityDerivation: e.abilityDerivation }),
    };
    if (!isNativeBakedStage3Source(e.sourceTag)) {
      stage3RuleEntries.add(entry);
    }
    entries.push(entry);
  }

  // 1b. Pull active Stage-2 ability FlatModifier entries (resolved in Stage 2, not Stage 3 ledger)
  // so authored ability-score rules (e.g. `+4 Enhancement STR` in `item.system.rules`) appear
  // accurately in Modifier Popovers and Stacking Audits without synthetic penalty cancellation.
  const ABILITY_TARGETS = new Set(["str", "dex", "con", "int", "wis", "cha"]);
  const survivingEnvelopes = Array.isArray(preparedActor?.stage2?._survivingEnvelopes)
    ? preparedActor.stage2._survivingEnvelopes
    : [];
  if (survivingEnvelopes.length > 0 && preparedActor?.stage3?._stage3Context && preparedActor?.stage3?._rollData) {
    const stage3Ctx = preparedActor.stage3._stage3Context;
    const stage3RollData = preparedActor.stage3._rollData;
    const rulesetVariant = preparedActor.stage1?.rulesetVariant ?? "paizo_1pp";
    for (let i = 0; i < survivingEnvelopes.length; i += 1) {
      const env = survivingEnvelopes[i];
      if (!env?.rule || env.rule.key !== "FlatModifier") continue;
      if (isDeferredFlatModifier(env.rule)) continue;
      const sels = Array.isArray(env.rule.selector) ? env.rule.selector : [env.rule.selector];
      if (!sels.some((s) => ABILITY_TARGETS.has(String(s ?? "").toLowerCase()))) continue;
      const evaluated = evaluateFlatModifier(env.rule, stage3Ctx, stage3RollData, {
        rulesetVariant,
        defaultSourceTag: env.itemTag ?? `stage2-ability:${i}`,
        defaultSourceLabel: env.itemName ?? env.rule.label ?? "Rule",
      });
      for (const ev of evaluated) {
        if (!ABILITY_TARGETS.has(ev.target)) continue;
        const key = `${ev.target}:${ev.sourceTag}`;
        if (stage3Targets.has(key)) continue;
        stage3Targets.add(key);
        const entry = {
          target: ev.target,
          value: ev.value,
          bonusType: ev.bonusType,
          sourceTag: ev.sourceTag,
          sourceLabel: ev.sourceLabel,
          ...(ev.abilitySource === undefined ? {} : { abilitySource: ev.abilitySource }),
          ...(ev.abilityDerivation === undefined ? {} : { abilityDerivation: ev.abilityDerivation }),
        };
        stage3RuleEntries.add(entry);
        entries.push(entry);
      }
    }
  }

  const projectedDeltas = actor?._pf1eNextProjectedDeltas ?? actor?.pf1eNext?.projectedDeltas ?? null;
  const projectedAblModDelta = (abl) => Number(projectedDeltas?.abilityMods?.[abl] ?? 0) || 0;

  const pushIfMissing = (entry) => {
    if (!Number.isFinite(entry.value) || entry.value === 0) return;
    if (stage3Targets.has(`${entry.target}:${entry.sourceTag}`)) return;
    entries.push(entry);
  };

  // 2. Inspect active native Foundry `item.system.changes` so equipped wondrous items, class features
  // (e.g. Divine Grace, Cloak of Resistance, Ring of Protection, Amulet of Natural Armor, Belt of Giant Strength)
  // and active buffs (e.g. Mage Armor, Barkskin, Bless, Heroism) surface with accurate labels & bonus types
  // in both the Modifier Popover and Build Inspector Stacking Audit.
  const CHANGE_TYPE_TO_LEDGER = {
    untyped: "untyped",
    untypedPerm: "untyped",
    base: "untyped",
    enh: "enhancement",
    enhancement: "enhancement",
    inherent: "inherent",
    resist: "resistance",
    resistance: "resistance",
    deflection: "deflection",
    dodge: "dodge",
    armor: "armor",
    shield: "shield",
    natural: "naturalArmor",
    naturalArmor: "naturalArmor",
    morale: "morale",
    luck: "luck",
    sacred: "sacred",
    profane: "profane",
    insight: "insight",
    competence: "competence",
    alchemical: "alchemical",
    circumstance: "circumstance",
    racial: "racial",
    size: "size",
    trait: "trait",
    penalty: "penalty",
  };
  const rollDataForChanges = typeof actor?.getRollData === "function" ? actor.getRollData() : null;
  const nativeAbilityEntries = { str: [], dex: [], con: [], int: [], wis: [], cha: [] };
  const nativeAcEntries = [];
  const nativeSaveEntries = { fort: [], ref: [], will: [] };
  const nativeInitEntries = [];
  const nativeCombatEntries = [];
  for (const item of Array.from(actor?.items ?? [])) {
    const itype = String(item?.type ?? "").toLowerCase();
    const isys = item?.system ?? {};
    if (isys.disabled) continue;
    if (itype === "buff" && isys.active !== true) continue;
    if ((itype === "equipment" || itype === "weapon") && isys.equipped !== true) continue;
    const rawChanges = isys.changes;
    const changeList = Array.isArray(rawChanges)
      ? rawChanges
      : (rawChanges && typeof rawChanges === "object" ? Object.values(rawChanges) : []);
    for (let cIdx = 0; cIdx < changeList.length; cIdx += 1) {
      const ch = changeList[cIdx];
      if (!ch || typeof ch !== "object") continue;
      let val = Number(ch.value);
      if (!Number.isFinite(val) && ch.formula !== undefined && ch.formula !== "") {
        const expanded = expandRollDataTokens(String(ch.formula), rollDataForChanges).trim();
        const num = Number(expanded);
        if (Number.isFinite(num)) val = num;
      }
      if (!Number.isFinite(val) || val === 0) continue;
      val = Math.trunc(val);
      const chTarget = String(ch.target ?? "").trim();
      const rawType = String(ch.type ?? "untyped").trim();
      let bonusType = CHANGE_TYPE_TO_LEDGER[rawType] ?? "untyped";
      if (val < 0 && bonusType === "untyped") bonusType = "penalty";
      const srcTag = `item-change:${item.id ?? item.name}:${chTarget}:${cIdx}`;
      const srcLabel = String(item.name ?? "Item");
      switch (chTarget) {
        case "str":
        case "dex":
        case "con":
        case "int":
        case "wis":
        case "cha":
          nativeAbilityEntries[chTarget].push({ target: chTarget, value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "ac":
        case "aac":
        case "sac":
        case "nac": {
          let acType = bonusType;
          if (chTarget === "aac" && (rawType === "base" || rawType === "untyped")) acType = "armor";
          else if (chTarget === "sac" && (rawType === "base" || rawType === "untyped")) acType = "shield";
          else if (chTarget === "nac") acType = rawType === "enh" || rawType === "enhancement" ? "naturalArmorEnhancement" : "naturalArmor";
          nativeAcEntries.push({ target: "ac", value: val, bonusType: acType, sourceTag: srcTag, sourceLabel: srcLabel });

          break;
        }
        case "allSavingThrows":
          for (const sk of ["fort", "ref", "will"]) {
            nativeSaveEntries[sk].push({ target: sk, value: val, bonusType, sourceTag: `${srcTag}:${sk}`, sourceLabel: srcLabel });
          }
          break;
        case "fort":
        case "ref":
        case "will":
          nativeSaveEntries[chTarget].push({ target: chTarget, value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });

          break;
        case "init":
          nativeInitEntries.push({ target: "init", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });

          break;
        case "attack":
          nativeCombatEntries.push({ target: "attack", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "mattack":
        case "melee-attack":
          nativeCombatEntries.push({ target: "melee-attack", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "rattack":
        case "ranged-attack":
          nativeCombatEntries.push({ target: "ranged-attack", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "damage":
        case "wdamage":
          nativeCombatEntries.push({ target: "damage", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "mdamage":
        case "melee-damage":
          nativeCombatEntries.push({ target: "melee-damage", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "rdamage":
        case "ranged-damage":
          nativeCombatEntries.push({ target: "ranged-damage", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "cmb":
          nativeCombatEntries.push({ target: "cmb", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "cmd":
          nativeCombatEntries.push({ target: "cmd", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
        case "cl":
        case "caster-level":
          nativeCombatEntries.push({ target: "cl", value: val, bonusType, sourceTag: srcTag, sourceLabel: srcLabel });
          break;
      // No default
      }
    }
  }

  for (const combatEntry of nativeCombatEntries) {
    pushIfMissing(combatEntry);
  }

  // 2b. Ability scores (str..cha) — in PF1, only `drain` reduces `ability.total`; null abilities (e.g. Undead Con —) are skipped.
  // Residual deltas are reconciled strictly against native (non-Stage-3-rule) entries and pre-projection totals
  // so authored `system.rules` ability boosts are never cancelled by synthetic penalties.
  for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
    const data = sys.abilities?.[ab];
    if (!data || data.total === null || data.value === null) continue;
    const baseVal = Number(data.value ?? 10);
    const totalVal = Number(data.total ?? baseVal);
    if (!Number.isFinite(baseVal) || !Number.isFinite(totalVal)) continue;
    pushIfMissing({ target: ab, value: baseVal, bonusType: "untyped", sourceTag: `ability:${ab}:base`, sourceLabel: "Base Score" });
    for (const abEntry of nativeAbilityEntries[ab]) {
      pushIfMissing(abEntry);
    }
    if (Number(data.drain ?? 0) > 0) {
      pushIfMissing({ target: ab, value: -Number(data.drain), bonusType: "penalty", sourceTag: `ability:${ab}:drain`, sourceLabel: "Ability Drain" });
    }
    const projectedAbl = Number(projectedDeltas?.abilities?.[ab] ?? 0) || 0;
    const nativeTargetAb = totalVal - projectedAbl;
    const nativeAbEntries = entries.filter((e) => e.target === ab && !stage3RuleEntries.has(e));
    const accountedAb = new BonusLedger(nativeAbEntries).resolve(ab).total;
    const bonusDelta = nativeTargetAb - accountedAb;
    if (bonusDelta !== 0) {
      pushIfMissing({
        target: ab,
        value: bonusDelta,
        bonusType: bonusDelta > 0 ? "untyped" : "penalty",
        sourceTag: `ability:${ab}:mod`,
        sourceLabel: "Items / Racial / Buffs",
      });
    }
  }

  // 3. AC components (Armor, Shield, DEX tagged with abilitySource: "dex" for Flat-Footed rejection, Size, Natural Armor, Stage-3, residual misc)
  const dexMod = Number(sys.abilities?.dex?.mod ?? 0);
  const maxDex = sys.attributes?.maxDexBonus;
  const effectiveDex = typeof maxDex === "number" && Number.isFinite(maxDex) ? Math.min(dexMod, maxDex) : dexMod;
  const nativeDexMod = dexMod - projectedAblModDelta("dex");
  const nativeEffectiveDex = typeof maxDex === "number" && Number.isFinite(maxDex) ? Math.min(nativeDexMod, maxDex) : nativeDexMod;
  const dexAcEntry = {
    target: "ac",
    value: effectiveDex,
    bonusType: "untyped",
    abilitySource: "dex",
    sourceTag: "ability:dex:ac",
    sourceLabel: "Dexterity",
  };
  pushIfMissing(dexAcEntry);

  let armorBonus = 0;
  let shieldBonus = 0;
  for (const item of Array.from(actor?.items ?? [])) {
    if (item.type !== "equipment" || !item.system?.equipped) continue;
    const sub = String(item.system?.subType ?? "").toLowerCase();
    const acVal = Number(item.system?.armor?.value ?? 0) + Number(item.system?.armor?.enh ?? 0);
    if (acVal <= 0) continue;
    if (sub === "armor") {
      armorBonus = Math.max(armorBonus, acVal);
      pushIfMissing({ target: "ac", value: acVal, bonusType: "armor", sourceTag: `item:${item.id}`, sourceLabel: String(item.name ?? "Armor") });
    }
    else if (sub === "shield") {
      shieldBonus = Math.max(shieldBonus, acVal);
      pushIfMissing({ target: "ac", value: acVal, bonusType: "shield", sourceTag: `item:${item.id}`, sourceLabel: String(item.name ?? "Shield") });
    }
  }

  const natAc = Number(sys.attributes?.naturalAC ?? 0);
  if (natAc !== 0) {
    pushIfMissing({ target: "ac", value: natAc, bonusType: "naturalArmor", sourceTag: "actor:natural-ac", sourceLabel: "Natural Armor" });
  }
  const sizeAcMap = { fine: 8, dim: 4, tiny: 2, sm: 1, med: 0, lg: -1, huge: -2, grg: -4, col: -8 };
  const sizeAc = sizeAcMap[normalizeSizeKey(sys.traits?.size)] ?? 0;
  if (sizeAc !== 0) {
    pushIfMissing({ target: "ac", value: sizeAc, bonusType: "size", sourceTag: "actor:size-ac", sourceLabel: "Size" });
  }
  for (const acEntry of nativeAcEntries) {
    pushIfMissing(acEntry);
  }

  // Reconcile native AC remainder strictly against native (non-Stage-3-rule, non-aura) entries
  // and pre-projection AC total so Stage-3 `system.rules` & active stances are never cancelled
  // by synthetic negative penalties.
  const activeAuraRuleList = Array.isArray(spatialOptions?.spatialState?.activeRules)
    ? spatialOptions.spatialState.activeRules
    : [];
  const auraSourceTags = new Set(activeAuraRuleList.map((r) => String(r?.sourceTag ?? "")).filter(Boolean));
  const acNormalTotal = Number(sys.attributes?.ac?.normal?.total ?? 10);
  const projectedAcDelta = Number(projectedDeltas?.ac?.normal ?? 0) || 0;
  const nativeAcTarget = acNormalTotal - projectedAcDelta;
  const nativeAcEntriesForDiff = entries
    .filter((e) => e.target === "ac" && !stage3RuleEntries.has(e) && !auraSourceTags.has(String(e?.sourceTag ?? "")))
    .map((e) => (e === dexAcEntry ? { ...e, value: nativeEffectiveDex } : e));
  const currentAcLedger = new BonusLedger(nativeAcEntriesForDiff).resolve("ac");
  const acAccounted = 10 + currentAcLedger.total;
  const acRemainder = nativeAcTarget - acAccounted;
  if (acRemainder !== 0) {
    pushIfMissing({
      target: "ac",
      value: acRemainder,
      bonusType: acRemainder > 0 ? "untyped" : "penalty",
      sourceTag: "actor:ac-other",
      sourceLabel: acRemainder > 0 ? "Other AC Bonuses (Deflection / Dodge / Misc)" : "AC Penalties",
    });
  }

  // 4. Saving Throws (Fort, Ref, Will) — respect `saveObj.ability` (e.g. Undead Fortitude uses CHA!)
  const defaultSaveAbilities = { fort: "con", ref: "dex", will: "wis" };
  for (const [saveKey, defaultAblKey] of Object.entries(defaultSaveAbilities)) {
    const saveObj = sys.attributes?.savingThrows?.[saveKey];
    if (!saveObj) continue;
    const ablKey = String(saveObj.ability || defaultAblKey).trim().toLowerCase();
    const base = Number(saveObj.base ?? 0);
    const ablMod = Number(sys.abilities?.[ablKey]?.mod ?? 0) || 0;
    const nativeSaveAblMod = ablMod - projectedAblModDelta(ablKey);
    const total = Number(saveObj.total ?? (base + ablMod));
    const projectedSave = Number(projectedDeltas?.saves?.[saveKey] ?? 0) || 0;
    const nativeSaveTarget = total - projectedSave;
    pushIfMissing({ target: saveKey, value: base, bonusType: "untyped", sourceTag: `save:${saveKey}:base`, sourceLabel: "Base Save" });
    const saveAblEntry = { target: saveKey, value: ablMod, bonusType: "untyped", sourceTag: `save:${saveKey}:ability`, sourceLabel: ablKey.toUpperCase() };
    pushIfMissing(saveAblEntry);
    for (const saveEntry of nativeSaveEntries[saveKey]) {
      pushIfMissing(saveEntry);
    }
    const nativeSaveEntriesForDiff = entries
      .filter((e) => e.target === saveKey && !stage3RuleEntries.has(e))
      .map((e) => (e === saveAblEntry ? { ...e, value: nativeSaveAblMod } : e));
    const accountedSave = new BonusLedger(nativeSaveEntriesForDiff).resolve(saveKey).total;
    const diff = nativeSaveTarget - accountedSave;
    if (diff !== 0) {
      pushIfMissing({
        target: saveKey,
        value: diff,
        bonusType: diff > 0 ? "untyped" : "penalty",
        sourceTag: `save:${saveKey}:other`,
        sourceLabel: diff > 0 ? "Class / Misc / Buffs" : "Save Penalties",
      });
    }
  }

  // 5. BAB & Initiative
  const babTotal = Number(sys.attributes?.bab?.total ?? 0);
  if (babTotal !== 0) {
    pushIfMissing({ target: "bab", value: babTotal, bonusType: "untyped", sourceTag: "actor:bab", sourceLabel: "Class BAB" });
  }
  const initTotal = Number(sys.attributes?.init?.total ?? dexMod);
  const projectedInit = Number(projectedDeltas?.init ?? 0) || 0;
  const nativeInitTarget = initTotal - projectedInit;
  const initDexEntry = { target: "init", value: dexMod, bonusType: "untyped", sourceTag: "init:dex", sourceLabel: "Dexterity" };
  pushIfMissing(initDexEntry);
  for (const initEntry of nativeInitEntries) {
    pushIfMissing(initEntry);
  }
  const nativeInitEntriesForDiff = entries
    .filter((e) => e.target === "init" && !stage3RuleEntries.has(e))
    .map((e) => (e === initDexEntry ? { ...e, value: nativeDexMod } : e));
  const accountedInit = new BonusLedger(nativeInitEntriesForDiff).resolve("init").total;
  const initOther = nativeInitTarget - accountedInit;
  if (initOther !== 0) {
    pushIfMissing({ target: "init", value: initOther, bonusType: initOther > 0 ? "untyped" : "penalty", sourceTag: "init:misc", sourceLabel: "Feats / Traits / Misc" });
  }

  return new BonusLedger(entries);
}

/**
 * Resolve configured ruleset variant (`paizo_1pp` or `eitr_2021`).
 * Registered under system scope `"pf1-next"` in `module/settings.mjs` (with legacy `"pf1"` fallback for unmigrated tests).
 */
export function resolveActiveRulesetVariant() {
  if (typeof game === "undefined" || typeof game.settings?.get !== "function") {
    return "paizo_1pp";
  }
  for (const scope of ["pf1-next", "pf1"]) {
    try {
      const setting = game.settings.get(scope, "rulesetVariant");
      if (setting === "eitr_2021") return "eitr_2021";
      if (setting === "paizo_1pp") return "paizo_1pp";
    }
    catch {
      // Setting not registered under this scope in headless tests
    }
  }
  return "paizo_1pp";
}

/**
 * Resolve the active Automatic Bonus Progression (ABP) world configuration from
 * `game.settings.get("pf1-next", "abpMode" | "abpScope" | "abpConfig")`.
 * Safely defaults to `"disabled"` when `game.settings` is absent in headless tests.
 */
export function resolveActiveAbpConfig() {
  if (typeof game === "undefined" || typeof game.settings?.get !== "function") {
    return DEFAULT_ABP_RULES_CONFIG;
  }

  const readSetting = (key) => {
    try {
      return game.settings.get("pf1-next", key);
    }
    catch {
      return;
    }
  };

  const rawMode = readSetting("abpMode");
  const rawScope = readSetting("abpScope");
  const rawConfig = readSetting("abpConfig");

  const cfgObj = rawConfig && typeof rawConfig === "object"
    ? (typeof rawConfig.toObject === "function" ? rawConfig.toObject() : rawConfig)
    : null;
  const nestedTweaks = rawConfig?.tweaks && typeof rawConfig.tweaks === "object"
    ? rawConfig.tweaks
    : (cfgObj?.tweaks && typeof cfgObj.tweaks === "object" ? cfgObj.tweaks : null);

  const flatTweaks = {};
  if (cfgObj) {
    for (const [k, v] of Object.entries(cfgObj)) {
      if (k !== "preset" && k !== "mode" && k !== "scope" && k !== "tweaks" && typeof v === "string") {
        flatTweaks[k] = v;
      }
    }
  }
  const mergedTweaks = { ...flatTweaks, ...nestedTweaks };
  const hasTweaks = Object.keys(mergedTweaks).length > 0;

  return normalizeAbpConfig({
    mode: typeof rawMode === "string" ? rawMode : (typeof cfgObj?.mode === "string" ? cfgObj.mode : "disabled"),
    scope: typeof rawScope === "string" ? rawScope : (typeof cfgObj?.scope === "string" ? cfgObj.scope : "pc"),
    preset: typeof cfgObj?.preset === "string" ? cfgObj.preset : "raw_unchained",
    ...(hasTweaks ? { tweaks: mergedTweaks } : {}),
  });
}

const COMPANION_SUBTYPE_PATTERN = /\b(?:companion|animal[_ -]?companion|eidolon|familiar|phantom|mount)\b/i;

/**
 * Classify a Foundry actor into canonical ABP `actorKind` (`"pc"` | `"companion"` | `"npc"`).
 *
 * @param actor
 */
export function resolveAbpActorKind(actor) {
  const nextFlags = actor?.flags?.["pf1-next"];
  const sys = actor?.system;
  const flagKind = typeof nextFlags?.actorKind === "string" ? nextFlags.actorKind.trim().toLowerCase() : "";
  const compType = typeof nextFlags?.companionType === "string" ? nextFlags.companionType.trim() : "";
  const sysSubType = String(sys?.details?.subType ?? sys?.subType ?? "").trim();

  if (
    actor?.type === "companion"
    || nextFlags?.isCompanion === true
    || flagKind === "companion"
    || compType.length > 0
    || sys?.details?.companion === true
    || COMPANION_SUBTYPE_PATTERN.test(sysSubType)
  ) {
    return "companion";
  }
  if (actor?.type === "npc" || flagKind === "npc") {
    return "npc";
  }
  if (actor?.type === "character" || flagKind === "pc") {
    return "pc";
  }
  return "pc";
}

function readActorAbpSelections(actor) {
  let raw = actor?.flags?.["pf1-next"]?.abp;
  if (raw === undefined && typeof actor?.getFlag === "function") {
    try {
      raw = actor.getFlag("pf1-next", "abp");
    }
    catch {
      raw = undefined;
    }
  }
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : undefined;
}

/**
 * Build complete PF1e-Next 5-stage pipeline input, reconciled `BonusLedger`, stance items,
 * and Unified Strikes from a Foundry actor.
 *
 * @param actor
 * @param activeStances
 * @param gripOverrides
 * @param stanceSuboptions
 * @param spatialOptions
 */
export function buildPipelineBundleFromActor(
  actor,
  activeStances = new Set(),
  gripOverrides = {},
  stanceSuboptions = {},
  spatialOptions = {},
) {
  const sys = actor?.system ?? {};
  const items = Array.from(actor?.items ?? []);
  const classes = {};
  const pipelineItems = [];
  const rules = [];
  const ownedStanceItems = [];
  const strikeItems = [];
  const equippedArmors = [];

  for (const item of items) {
    const rawKey = String(item.system?.tag || item.name || item.id);
    const tag = item.type === "class"
      ? normalizeClassTag(rawKey)
      : rawKey.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
    if (item.type === "class" && tag) {
      classes[tag] = (classes[tag] ?? 0) + Number(item.system?.level ?? 1);
    }

    const extracted = extractPipelineItemMetadata(item, actor);
    const enabled = extracted.enabled;

    pipelineItems.push(extracted.pipelineItem);

    if (item.type === "feat" || item.type === "buff" || item.type === "class") {
      ownedStanceItems.push({
        id: String(item.id),
        name: String(item.name ?? tag),
        tag,
        type: String(item.type),
        enabled,
      });
    }
    else if (item.type === "equipment" && enabled && item.system?.equipped !== false && /\bboots\s+of\s+speed\b/i.test(String(item.name ?? ""))) {
      ownedStanceItems.push({
        id: String(item.id),
        name: String(item.name ?? tag),
        tag: "boots_of_speed",
        type: "buff",
        enabled: true,
      });
    }
    else if (item.type === "weapon" && enabled && item.system?.carried !== false) {
      ownedStanceItems.push({
        id: String(item.id),
        name: String(item.name ?? tag),
        tag,
        type: "weapon",
        enabled: true,
        system: {
          equipped: true,
          carried: true,
          subType: String(item.system?.subType ?? ""),
          weaponSubtype: String(item.system?.weaponSubtype ?? item.system?.subType ?? ""),
        },
      });
    }
    else if (enabled && extracted.rules.some((r) => r?.key === "RollOption")) {
      // Include ANY active owned item carrying a RollOption rule (Wondrous Items `equipment`,
      // `race`, `implant`, `loot`, `attack`, etc.) so custom toggles surface in the Combat Dock.
      ownedStanceItems.push({
        id: String(item.id),
        name: String(item.name ?? tag),
        tag,
        type: String(item.type),
        enabled: true,
      });
    }

    if (extracted.equippedArmor) {
      equippedArmors.push(extracted.equippedArmor);
    }

    if (item.type === "weapon" || item.type === "attack") {
      const isEquipped = item.type === "weapon" ? Boolean(item.system?.equipped ?? false) : Boolean(item.system?.equipped ?? true);
      const firstAction = getFirstItemAction(item);
      const actType = String(firstAction?.actionType ?? "").trim().toLowerCase();
      const isNonAttackAbility = item.type === "attack" && (
        String(item.system?.subType ?? "").toLowerCase() === "ability"
        || actType === "save"
        || actType === "other"
        || actType === "heal"
        || actType === "util"
      );
      if (isEquipped && !isNonAttackAbility) {
        strikeItems.push(extractStrikeItemInput(item, sys, gripOverrides, actor));
      }
    }
    else if (item.type === "feat" && enabled && item.system?.showInCombat === true) {
      const firstAction = getFirstItemAction(item);
      const actType = String(firstAction?.actionType ?? "").trim().toLowerCase();
      if (actType === "mwak" || actType === "rwak" || actType === "twak" || actType === "msak" || actType === "rsak") {
        strikeItems.push(extractStrikeItemInput(item, sys, gripOverrides, actor));
      }
    }
    else if (
      item.type === "equipment"
      && enabled
      && item.system?.equipped !== false
      && String(item.system?.subType ?? "").toLowerCase() === "shield"
    ) {
      // Forward equipped shields so `resolveRoutineLimbBudget` tracks shield hand occupancy (Bestiary 1 p. 301).
      strikeItems.push({
        id: String(item.id),
        name: String(item.name ?? "Shield"),
        type: "equipment",
        subType: "shield",
        equipped: true,
        carried: Boolean(item.system?.carried ?? true),
        enabled: true,
      });
    }
  }

  const synthesizedRules = synthesizeActorStanceRules(items, activeStances, classes, stanceSuboptions, actor);
  rules.push(...synthesizedRules);

  // Master Spec v2.5 L2.6: resolve spatial aura rules & AMF strictly per token (NEVER actor-wide flags!)
  const spatialRegistry = spatialOptions?.spatialRegistry ?? DEFAULT_TOKEN_SPATIAL_REGISTRY;
  let resolvedSpatialState = spatialOptions?.spatialState ?? null;
  let spatialRefusalReason = null;
  if (!resolvedSpatialState) {
    const explicitTokenRef = spatialOptions?.tokenRef
      ?? (actor?.isToken && actor?.token?.id
        ? { sceneId: String(actor.token.parent?.id ?? "default-scene"), tokenId: String(actor.token.id) }
        : null);
    const actorKey = String(actor?.uuid ?? actor?.id ?? "");
    const hasRecords = actorKey ? spatialRegistry.getActorTokenRecords(actorKey).length > 0 : false;
    if (explicitTokenRef || hasRecords || spatialOptions?.isPlayerAction === true) {
      const lookup = spatialRegistry.resolveSpatialStateForActor({
        actorKey,
        tokenRef: explicitTokenRef,
        isPlayerAction: spatialOptions?.isPlayerAction === true,
      });
      if (lookup.ok) {
        resolvedSpatialState = lookup.state;
      }
      else if (lookup.reason === "ambiguous-linked-tokens" || lookup.reason === "authoritative-writer-unavailable") {
        spatialRefusalReason = lookup.reason;
      }
    }
  }

  const activeAuraRules = Array.isArray(resolvedSpatialState?.activeRules)
    ? resolvedSpatialState.activeRules
    : [];
  if (activeAuraRules.length > 0) {
    rules.push(...activeAuraRules);
  }

  // Wire actor conditions + spatial aura `appliedConditions` (respecting `nonEscalatingConditions` like Bard Dirge of Doom)
  const baseActorConditions = [];
  const rawActorStatuses = actor?.statuses instanceof Set
    ? Array.from(actor.statuses)
    : (Array.isArray(actor?.statuses) ? actor.statuses : []);
  for (const st of rawActorStatuses) {
    const canon = resolveConditionId(String(st));
    if (canon) baseActorConditions.push(canon);
  }
  const spatialApplied = Array.isArray(resolvedSpatialState?.appliedConditions)
    ? resolvedSpatialState.appliedConditions
    : [];
  const spatialNonEscalating = new Set(
    Array.isArray(resolvedSpatialState?.nonEscalatingConditions)
      ? resolvedSpatialState.nonEscalatingConditions.map((c) => resolveConditionId(String(c)) ?? String(c).toLowerCase())
      : [],
  );
  let effectivePipelineConditions = [...baseActorConditions];
  for (const cond of spatialApplied) {
    const canon = resolveConditionId(String(cond));
    if (!canon) continue;
    const escalated = escalateCondition(effectivePipelineConditions, canon, {
      allowFearEscalation: !spatialNonEscalating.has(canon),
      immunities: Array.isArray(resolvedSpatialState?.effectiveImmunities)
        ? resolvedSpatialState.effectiveImmunities
        : undefined,
      strippedImmunities: Array.isArray(resolvedSpatialState?.strippedImmunities)
        ? resolvedSpatialState.strippedImmunities
        : undefined,
    });
    effectivePipelineConditions = [...escalated.conditions];
  }

  const passiveFeatOptions = collectPassiveFeatOptions(items);
  const combinedOptions = new Set([...activeStances, ...passiveFeatOptions]);
  // Bridge Brawler's Flurry aliases into canonical flurry option
  if (combinedOptions.has("self:mode:brawler-s-flurry") || combinedOptions.has("self:ability:brawler-s-flurry")) {
    combinedOptions.add("self:mode:flurry-of-blows");
  }

  const rollOptionToggles = {};
  for (const key of activeStances) {
    rollOptionToggles[key] = stanceSuboptions?.[key] ?? true;
  }

  const rulesetVariant = resolveActiveRulesetVariant();
  const abpConfig = resolveActiveAbpConfig();
  const abpActorKind = resolveAbpActorKind(actor);
  const abpSelections = readActorAbpSelections(actor);
  const rawMasterLevel = Number(
    actor?.flags?.["pf1-next"]?.masterLevel ?? sys.details?.masterLevel,
  );
  const abpMasterLevel = abpActorKind === "companion" && Number.isFinite(rawMasterLevel) && rawMasterLevel > 0
    ? Math.trunc(rawMasterLevel)
    : undefined;
  const baseSize = normalizeSizeKey(sys.traits?.size);
  const stature = sys.traits?.stature === "long" ? "long" : "tall";
  const kiPoolRemaining = readActorKiPoolRemaining(items, actor);
  const baseRollValues = new Map();
  if (kiPoolRemaining !== undefined) {
    baseRollValues.set("pool:ki:remaining", kiPoolRemaining);
  }

  const effectiveAbpConfigForActor
    = abpActorKind === "companion" && abpConfig.tweaks.companionAbpMode === "none"
      ? DEFAULT_ABP_RULES_CONFIG
      : abpConfig;
  const storedChoices = {
    ...actor?.flags?.pf1?.choices,
    ...actor?.flags?.["pf1-next"]?.choices,
  };

  const pipelineInput = {
    actorId: String(actor?.id ?? "actor"),
    rulesetVariant,
    abp: {
      config: effectiveAbpConfigForActor,
      ...(abpSelections ? { selections: abpSelections } : {}),
      actorKind: abpActorKind,
      ...(abpMasterLevel === undefined ? {} : { masterLevel: abpMasterLevel }),
    },
    rules,
    baseRollContext: {
      options: combinedOptions,
      ...(baseRollValues.size > 0 ? { values: baseRollValues } : {}),
    },
    items: pipelineItems,
    baseAbilities: {
      str: Number(sys.abilities?.str?.total ?? sys.abilities?.str?.value ?? 10),
      dex: Number(sys.abilities?.dex?.total ?? sys.abilities?.dex?.value ?? 10),
      con: Number(sys.abilities?.con?.total ?? sys.abilities?.con?.value ?? 10),
      int: Number(sys.abilities?.int?.total ?? sys.abilities?.int?.value ?? 10),
      wis: Number(sys.abilities?.wis?.total ?? sys.abilities?.wis?.value ?? 10),
      cha: Number(sys.abilities?.cha?.total ?? sys.abilities?.cha?.value ?? 10),
    },
    abilityDamage: {
      str: Number(sys.abilities?.str?.damage ?? 0),
      dex: Number(sys.abilities?.dex?.damage ?? 0),
      con: Number(sys.abilities?.con?.damage ?? 0),
      int: Number(sys.abilities?.int?.damage ?? 0),
      wis: Number(sys.abilities?.wis?.damage ?? 0),
      cha: Number(sys.abilities?.cha?.damage ?? 0),
    },
    baseSize,
    stature,
    equippedArmors,
    level: Number(sys.details?.level?.value ?? 1),
    bab: Number(sys.attributes?.bab?.total ?? 0),
    baseSaves: {
      fort: Number(sys.attributes?.savingThrows?.fort?.base ?? 0),
      ref: Number(sys.attributes?.savingThrows?.ref?.base ?? 0),
      will: Number(sys.attributes?.savingThrows?.will?.base ?? 0),
    },
    classes,
    ...(effectivePipelineConditions.length > 0 ? { conditions: effectivePipelineConditions } : {}),
    inAntimagicField: Boolean(resolvedSpatialState?.inAntimagicField),
    rollOptionToggles,
    storedChoices,
  };

  const preparedActor = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare(pipelineInput);
  const canExposeTargetTypes = canExposeTargetCreatureTypes({
    targetToken: spatialOptions?.targetToken ?? null,
    isGM: spatialOptions?.isGM,
    gmPrivacyMode: spatialOptions?.gmPrivacyMode,
  });
  const targetCreatureOptions = canExposeTargetTypes
    ? collectTargetCreatureRollOptions(spatialOptions?.targetToken ?? null)
    : [];
  const actionModeTag = typeof spatialOptions?.actionModeTag === "string" && spatialOptions.actionModeTag.trim()
    ? spatialOptions.actionModeTag.trim()
    : null;
  const strikeRollOptions = {
    options: new Set([
      ...combinedOptions,
      ...preparedActor.stage1.rollOptions.filter((r) => r.enabled).map((r) => r.option),
      ...targetCreatureOptions,
      ...(actionModeTag ? [actionModeTag] : []),
    ]),
    gripOverrides,
  };

  // Monk / Unchained Monk / Brawler unarmed strike die scaling (CRB p. 57, ACG p. 25, Paizo May 2015 Size FAQ)
  const monkBrawlerLevel = getNormalizedClassLevel(classes, "monk")
    + getNormalizedClassLevel(classes, "unchained_monk")
    + getNormalizedClassLevel(classes, "brawler");
  let unarmedDamageDie;
  if (monkBrawlerLevel >= 1) {
    let medDie = "1d6";
    if (monkBrawlerLevel >= 20) medDie = "2d10";
    else if (monkBrawlerLevel >= 16) medDie = "2d8";
    else if (monkBrawlerLevel >= 12) medDie = "2d6";
    else if (monkBrawlerLevel >= 8) medDie = "1d10";
    else if (monkBrawlerLevel >= 4) medDie = "1d8";
    const sizeIdxDelta = SIZE_ORDER.indexOf(baseSize) - SIZE_ORDER.indexOf("med");
    unarmedDamageDie = sizeIdxDelta === 0 ? medDie : scaleDamageDieBySize(medDie, "med", sizeIdxDelta);
  }

  // Auto-surface Combat Maneuver chips for specialized maneuver feats (Improved/Greater Trip, Overrun, Sunder, Grapple, etc.)
  const enabledManeuversSet = new Set();
  const MANEUVER_FEAT_PATTERNS = [
    ["trip", /\b(?:improved|greater)\s+trip\b/i],
    ["overrun", /\b(?:improved|greater)\s+overrun\b/i],
    ["sunder", /\b(?:improved|greater)\s+sunder\b/i],
    ["grapple", /\b(?:improved|greater)\s+grapple\b|\bgrab\b/i],
    ["bull-rush", /\b(?:improved|greater)\s+bull\s+rush\b/i],
    ["disarm", /\b(?:improved|greater)\s+disarm\b/i],
    ["dirty-trick", /\b(?:improved|greater)\s+dirty\s+trick\b/i],
    ["drag", /\b(?:improved|greater)\s+drag\b/i],
    ["steal", /\b(?:improved|greater)\s+steal\b/i],
    ["reposition", /\b(?:improved|greater)\s+reposition\b/i],
    ["feint", /\b(?:improved|greater)\s+feint\b/i],
    ["aid-another", /\b(?:helpful|bodyguard|swift\s+aid)\b/i],
  ];
  for (const item of items) {
    if (item.system?.disabled) continue;
    if (item.type !== "feat" && item.type !== "attack") continue;
    const itemName = String(item.name ?? "");
    for (const [mId, pat] of MANEUVER_FEAT_PATTERNS) {
      if (pat.test(itemName)) enabledManeuversSet.add(mId);
    }
  }
  const enabledManeuvers = Array.from(enabledManeuversSet);
  const weaponChoices = extractFoundryWeaponChoiceFeats(items);
  const attackerAlignmentSubtypes = extractActorAlignmentSubtypes(actor);
  const hasEquippedShield = strikeItems.some((it) => it.type === "equipment" && it.subType === "shield" && it.equipped !== false);
  const wearingArmorOrShield = equippedArmors.some((a) => a.equipped !== false) || hasEquippedShield;
  // ACG p. 24: Brawler's Flurry allows light armor AND shields — ONLY medium or heavy armor blocks it!
  const wearingMediumOrHeavyArmorOrShield = items.some((it) => {
    if (it.type !== "equipment" || it.system?.equipped === false || it.system?.disabled) return false;
    const sub = String(it.system?.subType ?? "").toLowerCase();
    if (sub === "armor") {
      const armorCat = String(it.system?.equipmentSubtype ?? it.system?.armor?.type ?? "").toLowerCase();
      if (armorCat.includes("medium") || armorCat.includes("heavy")) return true;
      return !armorCat.includes("light") && Number(it.system?.armor?.value ?? 0) >= 5;
    }
    return false;
  });

  const bluffTotal = Number(sys.skills?.blf?.mod ?? sys.abilities?.cha?.mod ?? 0);
  const strikeActorInput = {
    preparedState: preparedActor,
    bab: preparedActor.stage1._inputSnapshot.bab,
    abilityMods: preparedActor.stage2.abilityMods,
    classes,
    bluffTotal: Number.isFinite(bluffTotal) ? Math.floor(bluffTotal) : 0,
    wearingArmorOrShield,
    wearingMediumOrHeavyArmorOrShield,
    ...(kiPoolRemaining === undefined ? {} : { kiPoolRemaining }),
    ...(attackerAlignmentSubtypes.length > 0 ? { attackerAlignmentSubtypes } : {}),
    weaponChoices,
    ...(unarmedDamageDie ? { unarmedDamageDie } : {}),
    ...(enabledManeuvers.length > 0 ? { enabledManeuvers } : {}),
  };
  const unifiedStrikes = buildUnifiedStrikes(strikeActorInput, strikeItems, strikeRollOptions);
  const naturalRoutine = buildCombinedFullAttackRoutine(strikeActorInput, strikeItems, strikeRollOptions, "natural");
  const mixedRoutine = buildCombinedFullAttackRoutine(strikeActorInput, strikeItems, strikeRollOptions, "mixed");
  const bonusLedger = buildReconciledActorBonusLedger(actor, preparedActor, {
    spatialState: resolvedSpatialState,
  });

  return {
    rulesetVariant,
    abpConfig,
    abpActorKind,
    abpSummary: preparedActor.stage4.abpSummary ?? null,
    pipelineInput,
    preparedActor,
    bonusLedger,
    ownedStanceItems,
    strikeItems,
    strikeActorInput,
    strikeRollOptions,
    unifiedStrikes,
    naturalRoutine,
    mixedRoutine,
    spatialState: resolvedSpatialState,
    inAntimagicField: Boolean(resolvedSpatialState?.inAntimagicField),
    spatialRefusalReason,
  };
}

/**
 * Convert a Foundry Token / TokenDocument into a `TacticalToken` for `tactical-overlays.ts`.
 * When `activeStrike` is supplied, reach / reach-weapon properties reflect ONLY that weapon.
 *
 * @param token
 * @param gridSizePx
 * @param activeStrike
 * @param activeStances
 */
export function adaptFoundryTokenToTactical(token, gridSizePx = 100, activeStrike = null, activeStances = null) {
  if (!token) return null;
  const doc = token.document ?? token;
  const actor = token.actor ?? doc.actor ?? null;
  const sys = actor?.system ?? {};
  const safeGrid = Number.isFinite(Number(gridSizePx)) && Number(gridSizePx) > 0 ? Number(gridSizePx) : 100;

  const pxX = Number(doc.x ?? token.x ?? 0);
  const pxY = Number(doc.y ?? token.y ?? 0);
  const gridX = Math.round(pxX / safeGrid);
  const gridY = Math.round(pxY / safeGrid);

  const size = normalizeSizeKey(sys.traits?.size ?? "med");
  const stature = sys.traits?.stature === "long" ? "long" : "tall";
  const dispNum = Number(doc.disposition ?? 0);
  // Foundry v14: FRIENDLY = 1, NEUTRAL = 0, HOSTILE = -1, SECRET = -2 (Traps & hidden-faction NPCs!)
  const disposition = dispNum >= 1 ? "friendly" : (dispNum === -1 ? "hostile" : "neutral");

  const items = Array.from(actor?.items ?? []);
  let hasOutflank = false;
  let hasPackFlanking = false;
  let hasSoloTactics = false;
  let allAroundVision = false;
  let cannotBeFlanked = false;
  let hasSnapShot = false;
  let hasImprovedSnapShot = false;
  let hasShortHaft = false;
  let hasArmorSpikes = false;
  let hasBite = false;
  let hasImprovedUnarmed = false;
  let hasMeleeWeapon = false;
  let anyReachWeapon = false;
  let anyReachMaxFt;

  for (const item of items) {
    if (item.system?.disabled) continue;
    const lowerName = String(item.name ?? "").toLowerCase();
    if (item.type === "feat" || item.type === "class") {
      if (lowerName.includes("outflank")) hasOutflank = true;
      if (lowerName.includes("pack flanking")) hasPackFlanking = true;
      if (lowerName.includes("solo tactics")) hasSoloTactics = true;
      if (lowerName.includes("all-around vision")) {
        allAroundVision = true;
        cannotBeFlanked = true;
      }
      if (lowerName.includes("improved uncanny dodge")) cannotBeFlanked = true;
      if (lowerName.includes("improved snap shot")) {
        hasSnapShot = true;
        hasImprovedSnapShot = true;
      }
      else if (lowerName.includes("snap shot")) {
        hasSnapShot = true;
      }
      if (lowerName.includes("short haft")) hasShortHaft = true;
      if (lowerName.includes("improved unarmed strike")) hasImprovedUnarmed = true;
    }
    if ((item.type === "weapon" || item.type === "attack") && (item.system?.equipped ?? (item.type === "attack"))) {
      const subtype = String(item.system?.weaponSubtype ?? "").toLowerCase();
      const firstAction = getFirstItemAction(item);
      const firstActionType = String(firstAction?.actionType ?? "").toLowerCase();
      const isRangedItem = subtype === "ranged" || firstActionType === "rwak" || firstActionType === "rsak";
      if (lowerName.includes("armor spikes")) hasArmorSpikes = true;
      if (lowerName.includes("bite") && item.system?.subType === "natural") hasBite = true;
      if (!isRangedItem) {
        hasMeleeWeapon = true;
        if (hasWeaponProperty(item.system?.properties, "rch", "reach")) {
          const naturalReach = Number(sys.traits?.reach?.total?.melee ?? 5);
          anyReachWeapon = true;
          anyReachMaxFt = Math.max(anyReachMaxFt ?? 0, naturalReach * 2);
        }
      }
    }
  }

  // Creature types/subtypes immune to flanking (Elemental, Ooze, Swarm) — checks both actor traits
  // AND embedded `race` items, plus `creatureSubtypes.includes("elemental")` (Bestiary 1 p. 308)!
  const creatureTypes = [...unwrapTraitList(sys.traits?.creatureTypes)];
  const creatureSubtypes = [...unwrapTraitList(sys.traits?.creatureSubtypes)];
  for (const item of items) {
    if (String(item?.type ?? "").toLowerCase() !== "race") continue;
    const rTypes = typeof item.system?.creatureTypes === "string"
      ? [item.system.creatureTypes.trim().toLowerCase()]
      : unwrapTraitList(item.system?.creatureTypes);
    const rSubs = typeof item.system?.creatureSubtypes === "string"
      ? item.system.creatureSubtypes.split(/[,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
      : unwrapTraitList(item.system?.creatureSubtypes);
    for (const t of rTypes) if (t && !creatureTypes.includes(t)) creatureTypes.push(t);
    for (const s of rSubs) if (s && !creatureSubtypes.includes(s)) creatureSubtypes.push(s);
  }
  const hasSwarmItem = items.some((i) => !i.system?.disabled && /\bswarm\s+traits\b/i.test(String(i.name ?? "")));
  if (
    creatureTypes.some((t) => t === "ooze" || t === "elemental" || t === "swarm")
    || creatureSubtypes.includes("swarm")
    || creatureSubtypes.includes("elemental")
    || hasSwarmItem
  ) {
    cannotBeFlanked = true;
  }

  const rawNaturalReach = sys.traits?.reach?.total?.melee;
  const parsedNaturalReach = Number(rawNaturalReach);
  const defaultNaturalReach = (size === "fine" || size === "dim" || size === "tiny") ? 0 : 5;
  const naturalReachFt = rawNaturalReach !== undefined && rawNaturalReach !== null && Number.isFinite(parsedNaturalReach) && parsedNaturalReach >= 0
    ? parsedNaturalReach
    : defaultNaturalReach;
  const lungeActive = Boolean(activeStances?.has?.("self:mode:lunge"));
  let isReachWeapon = anyReachWeapon;
  let maxReachFt = anyReachMaxFt;
  let rangedOnly = !hasMeleeWeapon && !hasImprovedUnarmed;

  // When evaluating the attacker for a SPECIFIC active strike, use ONLY that strike's reach/weapon profile!
  if (activeStrike) {
    const isRangedStrike = activeStrike.category === "ranged";
    const strikeTraits = Array.isArray(activeStrike.traits) ? activeStrike.traits : [];
    isReachWeapon = !isRangedStrike && strikeTraits.includes("reach");
    maxReachFt = activeStrike.reachFt ?? (isReachWeapon ? naturalReachFt * 2 : naturalReachFt);
    if (!isRangedStrike && lungeActive) {
      maxReachFt += 5;
    }
    rangedOnly = isRangedStrike;
  }
  else if (lungeActive && !rangedOnly) {
    maxReachFt = (maxReachFt ?? naturalReachFt) + 5;
  }

  const conditions = [];
  const rawStatuses = actor?.statuses instanceof Set ? Array.from(actor.statuses) : [];
  for (const s of rawStatuses) {
    const key = String(s).toLowerCase();
    if (INCAPACITATING_STATUS_KEYS.has(key)) conditions.push(key);
  }
  const pf1Conds = sys.attributes?.conditions ?? {};
  for (const [key, active] of Object.entries(pf1Conds)) {
    if (active && INCAPACITATING_STATUS_KEYS.has(key.toLowerCase()) && !conditions.includes(key.toLowerCase())) {
      conditions.push(key.toLowerCase());
    }
  }
  const hpVal = sys.attributes?.hp?.value;
  if (typeof hpVal === "number" && hpVal < 0 && !conditions.includes("unconscious")) {
    conditions.push("unconscious");
  }

  const docWidth = Number(doc.width ?? 0);
  const docHeight = Number(doc.height ?? 0);

  return {
    id: String(token.id ?? doc.id ?? actor?.id ?? "token"),
    name: String(token.name ?? doc.name ?? actor?.name ?? "Token"),
    x: gridX,
    y: gridY,
    size,
    stature,
    ...(docWidth > 0 ? { widthSquares: docWidth } : {}),
    ...(docHeight > 0 ? { heightSquares: docHeight } : {}),
    disposition,
    naturalReachFt,
    isReachWeapon,
    ...(maxReachFt ? { maxReachFt } : {}),
    ...(lungeActive ? { lunge: true } : {}),
    rangedOnly,
    hasSnapShot,
    hasImprovedSnapShot,
    hasShortHaft,
    hasArmorSpikes,
    hasBite,
    hasOutflank,
    hasPackFlanking,
    hasSoloTactics,
    cannotBeFlanked,
    allAroundVision,
    conditions,
  };
}

/**
 * Extract PF1 target defenses (`DR`, `ER`, `DI`, `DV`, `Hardness`, `Incorporeal`, `Mirror Image`,
 * `Fortification`, `Uncanny Dodge`) from a Foundry target actor via the shared pure-TS adapter.
 *
 * @param targetToken
 * @param overrides
 */
export function buildTargetCombatProfile(targetToken, overrides = {}) {
  return buildTargetCombatProfileFromToken(targetToken, overrides);
}

function humanizeFlankingReason(flankRes, { isMelee, hasTarget, distanceFt, effectiveReachFt, targetName, flankingAllies }) {
  if (!hasTarget) return "No target selected — press T on a token to auto-detect";
  if (!isMelee) return "Ranged attacks cannot flank (PF1e RAW)";
  if (flankRes.isFlanking) {
    const allies = flankingAllies.length > 0 ? flankingAllies.join(", ") : "an ally";
    return `Auto-detected: Flanking (+${flankRes.flankingBonus}) with ${allies}`;
  }
  if (flankRes.targetCannotBeFlanked || flankRes.ineligibilityReason === "target-cannot-be-flanked") {
    return `Auto: Not flanking — ${targetName} cannot be flanked`;
  }
  if (flankRes.ineligibilityReason === "attacker-out-of-reach" && distanceFt !== null) {
    return `Auto: Not flanking — target is ${distanceFt} ft. away (reach ${effectiveReachFt} ft.)`;
  }
  if (flankRes.ineligibilityReason === "attacker-incapacitated" || flankRes.ineligibilityReason === "attacker-zero-reach") {
    return `Auto: Not flanking — attacker does not threaten ${targetName}`;
  }
  return "Auto: Not flanking — no threatening ally on opposite side";
}

function classifyTokenDisposition(doc) {
  const dispNum = Number(doc?.disposition ?? 0);
  if (dispNum >= 1) return "friendly";
  const hostileConst = globalThis.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;
  if (dispNum === hostileConst) return "hostile";
  const secretConst = globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;
  if (dispNum <= secretConst) return "secret";
  return "neutral";
}

function isOpposingDispositionForAutoTarget(attackerDisp, candidateDisp) {
  // Never auto-target SECRET (-2, e.g. Traps / secret-faction NPCs) or Neutral bystanders!
  if (candidateDisp === "secret" || candidateDisp === "neutral") return false;
  if (attackerDisp === "friendly") return candidateDisp === "hostile";
  // Both Hostile (-1) and Secret (-2, e.g. ambush monsters/traps) oppose Friendly (+1) PCs.
  if (attackerDisp === "hostile" || attackerDisp === "secret") return candidateDisp === "friendly";
  // Neutral (0) attackers have no automatic opposing side and require explicit targeting.
  return false;
}

function resolveActorTokenDisposition(actor, explicitDisposition = null) {
  if (explicitDisposition !== null && explicitDisposition !== undefined) {
    if (typeof explicitDisposition === "string") {
      const normalized = explicitDisposition.trim().toLowerCase();
      if (normalized === "friendly" || normalized === "hostile" || normalized === "neutral" || normalized === "secret") {
        return normalized;
      }
    }
    if (typeof explicitDisposition === "number" && Number.isFinite(explicitDisposition)) {
      return classifyTokenDisposition({ disposition: explicitDisposition });
    }
  }
  const tokenDoc = actor?.token ?? actor?.getActiveTokens?.()?.[0]?.document ?? null;
  if (tokenDoc && tokenDoc.disposition !== undefined && tokenDoc.disposition !== null) {
    return classifyTokenDisposition(tokenDoc);
  }
  const protoDisp = actor?.prototypeToken?.disposition;
  if (protoDisp !== undefined && protoDisp !== null) {
    return classifyTokenDisposition({ disposition: protoDisp });
  }
  if (actor?.type === "npc" && actor?.hasPlayerOwner !== true) {
    return "hostile";
  }
  return "friendly";
}

/**
 * Zero-Wire-safe visibility guard for injecting target creature types/subtypes into
 * roll options for automatic `Bane` matching:
 * - Never leaks when `gmPrivacyMode` is `true` (even if invoked on a GM client simulating a player roll).
 * - Grants visibility to GM clients when `gmPrivacyMode !== true`.
 * - Grants visibility to non-GM clients strictly when `gmPrivacyMode === false` AND the target
 *   is neither hidden nor `SECRET` (`-2`) disposition.
 *
 * @param root0
 * @param root0.targetToken
 * @param root0.isGM
 * @param root0.gmPrivacyMode
 */
function canExposeTargetCreatureTypes({ targetToken, isGM, gmPrivacyMode }) {
  if (!targetToken) return false;
  if (gmPrivacyMode === true) return false;
  const viewerIsGM = Boolean(isGM ?? (typeof game !== "undefined" && game.user?.isGM));
  if (viewerIsGM) return true;
  if (gmPrivacyMode !== false) return false;
  const doc = targetToken.document ?? targetToken;
  if (doc?.hidden === true || targetToken.hidden === true) return false;
  if (classifyTokenDisposition(doc) === "secret") return false;
  return true;
}

function collectTargetAlignmentRollOptions(alignmentRaw) {
  const align = String(alignmentRaw ?? "").trim().toLowerCase();
  if (!align) return [];
  const opts = ["target:alignment:known"];
  if (align === "lg" || align === "ng" || align === "cg" || align.includes("good")) opts.push("target:alignment:good");
  if (align === "le" || align === "ne" || align === "ce" || align.includes("evil")) opts.push("target:alignment:evil");
  if (align === "lg" || align === "ln" || align === "le" || align.includes("lawful")) opts.push("target:alignment:lawful");
  if (align === "cg" || align === "cn" || align === "ce" || align.includes("chaotic")) opts.push("target:alignment:chaotic");
  if (align === "n" || align === "tn" || align === "neutral") opts.push("target:alignment:neutral");
  return opts;
}

function collectTargetCreatureRollOptions(targetToken) {
  if (!targetToken) return [];
  const profile = buildTargetCombatProfileFromToken(targetToken);
  if (!profile) return [];
  const opts = [];
  for (const t of profile.creatureTypes ?? []) {
    const norm = String(t).trim().toLowerCase();
    if (norm) opts.push(`target:type:${norm}`);
  }
  for (const s of profile.creatureSubtypes ?? []) {
    const norm = String(s).trim().toLowerCase();
    if (norm) opts.push(`target:subtype:${norm}`);
  }
  opts.push(...collectTargetAlignmentRollOptions(profile.alignment));
  return opts;
}

function isActorOrStrikeIncorporeal(actor, strike) {
  if (Array.isArray(strike?.traits) && strike.traits.some((t) => String(t).trim().toLowerCase() === "incorporeal")) {
    return true;
  }
  if (!actor || typeof actor !== "object") return false;
  if (extractActorDefenses(actor).incorporeal) return true;
  const subtypes = unwrapTraitList(actor.system?.traits?.creatureSubtypes);
  if (subtypes.includes("incorporeal")) return true;
  const types = unwrapTraitList(actor.system?.traits?.creatureTypes);
  if (types.includes("incorporeal")) return true;
  if (actor.system?.attributes?.conditions?.incorporeal) return true;
  if (actor.statuses instanceof Set && actor.statuses.has("incorporeal")) return true;
  if (actor.system?.traits?.incorporeal) return true;
  if (actor.flags?.["pf1-next"]?.defenses?.incorporeal) return true;
  for (const item of Array.from(actor.items ?? [])) {
    if (String(item?.type ?? "").toLowerCase() !== "race") continue;
    const rawSubtypes = item.system?.creatureSubtypes;
    const rawTypes = item.system?.creatureTypes;
    const raceSubtypes = typeof rawSubtypes === "string"
      ? [rawSubtypes.trim().toLowerCase()]
      : unwrapTraitList(rawSubtypes);
    const raceTypes = typeof rawTypes === "string"
      ? [rawTypes.trim().toLowerCase()]
      : unwrapTraitList(rawTypes);
    if (raceSubtypes.includes("incorporeal") || raceTypes.includes("incorporeal")) {
      return true;
    }
  }
  return false;
}

function getViewerSafeTokenName(token, isViewerGM, fallback = "an enemy", { publicAudience = false } = {}) {
  const doc = token?.document ?? token;
  const displayMode = doc?.displayName;
  // For persisted public chat HTML/flags (`publicAudience: true`), NEVER trust current-user `actor.isOwner`
  // (GMs own every actor, and an owner-only token must not leak its name to other players in public chat!).
  const isOwner = publicAudience ? false : Boolean(token?.actor?.isOwner ?? doc?.actor?.isOwner);
  const modes = globalThis.CONST?.TOKEN_DISPLAY_MODES ?? { NONE: 0, CONTROL: 10, OWNER_HOVER: 20, OWNER: 40 };
  const ownerOnlyModes = new Set([modes.NONE ?? 0, modes.CONTROL ?? 10, modes.OWNER_HOVER ?? 20, modes.OWNER ?? 40]);
  if ((!isViewerGM || publicAudience) && !isOwner && typeof displayMode === "number" && ownerOnlyModes.has(displayMode)) {
    return fallback;
  }
  return String(token?.name ?? doc?.name ?? token?.actor?.name ?? fallback);
}

function tokensShareSceneLevel(tokenA, tokenB) {
  const levelA = (tokenA?.document ?? tokenA)?.level;
  const levelB = (tokenB?.document ?? tokenB)?.level;
  if (levelA !== undefined && levelA !== null && levelB !== undefined && levelB !== null) {
    return levelA === levelB;
  }
  return true;
}

/**
 * Shared PF1e 3D distance + CRB p. 193 melee reach & dead-zone evaluator used identically
 * by both Closest-Enemy Auto-Targeting and explicit-target checks.
 * - Includes vertical elevation via PF1e 1-2-1-2 3D distance math.
 * - Uses `isSquareWithinReachFt` so 10-ft reach (Longspear, Enlarge Person, Large creatures)
 *   legally threatens 2 squares diagonally (`dx=2, dy=2`, CRB p. 193).
 * - Dead zone on reach weapons is bypassed ONLY by `Short Haft` (not Armor Spikes or Bite).
 *
 * @param attackerToken
 * @param targetToken
 * @param attackerTactical
 * @param targetTactical
 * @param root0
 * @param root0.isMelee
 * @param root0.effectiveReachFt
 * @param root0.gridDistanceFt
 */
function evaluateTokenSpatialRelation(attackerToken, targetToken, attackerTactical, targetTactical, { isMelee, effectiveReachFt, gridDistanceFt }) {
  const aDoc = attackerToken?.document ?? attackerToken;
  const tDoc = targetToken?.document ?? targetToken;
  const elevDiffFt = Math.abs(Number(aDoc?.elevation ?? 0) - Number(tDoc?.elevation ?? 0));
  const rawHoriz5Ft = measureTokenDistanceFt(attackerTactical, targetTactical);
  const horizFt = Math.round((rawHoriz5Ft / 5) * gridDistanceFt);
  let distanceFt = horizFt;
  if (elevDiffFt > 0) {
    const horizSq = rawHoriz5Ft / 5;
    const vertSq = elevDiffFt / gridDistanceFt;
    const maxAx = Math.max(horizSq, vertSq);
    const minAx = Math.min(horizSq, vertSq);
    distanceFt = Math.round((maxAx + Math.floor(minAx / 2)) * gridDistanceFt);
  }

  if (!isMelee) {
    return { distanceFt, elevDiffFt, inReach: true, inDeadZone: false, hasDeadZone: false, minReachFt: 0 };
  }

  const hasDeadZone = attackerTactical.isReachWeapon && !attackerTactical.hasShortHaft;
  const minReachFt = hasDeadZone
    ? Math.min(effectiveReachFt, Math.max(attackerTactical.naturalReachFt + 5, effectiveReachFt / 2))
    : 0;

  if (elevDiffFt > effectiveReachFt) {
    return { distanceFt, elevDiffFt, inReach: false, inDeadZone: false, hasDeadZone, minReachFt };
  }

  const deadZoneMaxFt = hasDeadZone ? Math.max(0, minReachFt - gridDistanceFt) : 0;

  const attackerBounds = getTokenFootprint(attackerTactical);
  const targetBounds = getTokenFootprint(targetTactical);
  const useCanonical5Ft2D = gridDistanceFt === 5 && elevDiffFt === 0;
  const vertSq = elevDiffFt / gridDistanceFt;

  let anyWithinMax = false;
  let anyLegal = false;
  for (let sx = targetBounds.minX; sx < targetBounds.maxX; sx += 1) {
    for (let sy = targetBounds.minY; sy < targetBounds.maxY; sy += 1) {
      const overlaps = sx >= attackerBounds.minX && sx < attackerBounds.maxX
        && sy >= attackerBounds.minY && sy < attackerBounds.maxY;
      let withinMax;
      let insideDeadZone;
      if (overlaps) {
        withinMax = elevDiffFt <= effectiveReachFt;
        insideDeadZone = hasDeadZone && elevDiffFt <= deadZoneMaxFt;
      }
      else if (useCanonical5Ft2D) {
        withinMax = isSquareWithinReachFt(attackerBounds, { x: sx, y: sy }, effectiveReachFt);
        insideDeadZone = hasDeadZone
          && deadZoneMaxFt > 0
          && isSquareWithinReachFt(attackerBounds, { x: sx, y: sy }, deadZoneMaxFt);
      }
      else {
        let dx = 0;
        if (sx < attackerBounds.minX) dx = attackerBounds.minX - sx;
        else if (sx >= attackerBounds.maxX) dx = sx - (attackerBounds.maxX - 1);
        let dy = 0;
        if (sy < attackerBounds.minY) dy = attackerBounds.minY - sy;
        else if (sy >= attackerBounds.maxY) dy = sy - (attackerBounds.maxY - 1);
        const horizSq = Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2);
        const sqDist3DFt = elevDiffFt > 0
          ? Math.round((Math.max(horizSq, vertSq) + Math.floor(Math.min(horizSq, vertSq) / 2)) * gridDistanceFt)
          : Math.round(horizSq * gridDistanceFt);
        withinMax = sqDist3DFt <= effectiveReachFt;
        insideDeadZone = hasDeadZone && deadZoneMaxFt > 0 && sqDist3DFt <= deadZoneMaxFt;
      }
      if (withinMax) {
        anyWithinMax = true;
        if (!insideDeadZone) anyLegal = true;
      }
    }
  }

  if (anyLegal) {
    const usedDiagonalReachException = useCanonical5Ft2D && effectiveReachFt === 10 && distanceFt > effectiveReachFt;
    return { distanceFt, elevDiffFt, inReach: true, inDeadZone: false, hasDeadZone, minReachFt, usedDiagonalReachException };
  }
  if (anyWithinMax && hasDeadZone) {
    return { distanceFt, elevDiffFt, inReach: false, inDeadZone: true, hasDeadZone, minReachFt, usedDiagonalReachException: false };
  }
  return { distanceFt, elevDiffFt, inReach: false, inDeadZone: false, hasDeadZone, minReachFt, usedDiagonalReachException: false };
}

function isTokenIncapacitated(candidate) {
  if (!candidate) return false;
  const doc = candidate.document ?? candidate;
  if (candidate.combatant?.defeated || doc.combatant?.defeated) return true;
  const cActor = candidate.actor ?? doc.actor ?? null;
  const statuses = cActor?.statuses instanceof Set ? cActor.statuses : new Set();
  const conds = cActor?.system?.attributes?.conditions ?? {};
  if (statuses.has("dead") || conds.dead || statuses.has("unconscious") || conds.unconscious) {
    return true;
  }
  const hpMax = cActor?.system?.attributes?.hp?.max;
  const hpVal = cActor?.system?.attributes?.hp?.value;
  return typeof hpMax === "number" && hpMax > 0 && typeof hpVal === "number" && Number.isFinite(hpVal) && hpVal < 0;
}

function isTokenVisiblyTargetable(candidate, attackerToken, isViewerGM) {
  if (!candidate || candidate.id === attackerToken?.id) return false;
  const doc = candidate.document ?? candidate;
  if (doc.hidden || candidate.visible === false) return false;
  if (!tokensShareSceneLevel(attackerToken, candidate)) return false;
  if (isTokenIncapacitated(candidate)) return false;

  const cActor = candidate.actor ?? doc.actor ?? null;
  const statuses = cActor?.statuses instanceof Set ? cActor.statuses : new Set();
  const conds = cActor?.system?.attributes?.conditions ?? {};
  if (!isViewerGM && (statuses.has("invisible") || conds.invisible)) {
    return false;
  }
  return true;
}

function isEnemyTokenEligibleForAutoTarget(candidate, attackerToken, attackerDisposition, isViewerGM) {
  if (!isTokenVisiblyTargetable(candidate, attackerToken, isViewerGM)) return false;
  const doc = candidate.document ?? candidate;
  const candDisp = classifyTokenDisposition(doc);
  return isOpposingDispositionForAutoTarget(attackerDisposition, candDisp);
}

/**
 * Inspect live canvas tokens & targets to compute 3D distance, CRB p. 193 diagonal reach,
 * closest-enemy auto-targeting (when no target is selected), melee no-enemy-in-reach blocking,
 * and automatic PF1e Flanking detection (excluding GM-hidden & SECRET tokens, honoring unlinked
 * NPC token identity, scene grid distance, thrown 5x cap, and reach-weapon dead zones).
 *
 * @param root0
 * @param root0.actor
 * @param root0.strike
 * @param root0.activeStances
 * @param root0.canvasObj
 * @param root0.userObj
 */
export function evaluateLiveTacticalSituation({ actor, strike, activeStances = null, canvasObj, userObj }) {
  const c = canvasObj ?? (typeof canvas === "undefined" ? null : canvas);
  const u = userObj ?? (typeof game === "undefined" ? null : game.user);
  const isViewerGM = Boolean(u?.isGM);
  const gridSizePx = Number(c?.grid?.size ?? c?.scene?.grid?.size ?? 100) || 100;
  const gridDistanceFt = Number(c?.grid?.distance ?? c?.scene?.grid?.distance ?? 5) || 5;
  const placeables = Array.from(c?.tokens?.placeables ?? []);
  const controlled = Array.from(c?.tokens?.controlled ?? []);

  // Unlinked token identity FIRST (`actor.token.object`), then controlled token.
  // For an unlinked sidebar NPC prototype (`actorLink === false`), do NOT guess an arbitrary uncontrolled copy across the map!
  let attackerToken = null;
  if (actor?.isToken && actor.token) {
    attackerToken = actor.token.object ?? placeables.find((t) => t.id === actor.token.id) ?? null;
  }
  if (!attackerToken) {
    const isUnlinkedPrototype = actor?.type === "npc"
      && !actor?.isToken
      && actor?.prototypeToken?.actorLink === false;
    attackerToken
      = controlled.find((t) => t.actor?.id === actor?.id && !t.actor?.isToken)
        ?? controlled.find((t) => t.actor?.id === actor?.id)
        ?? (isUnlinkedPrototype
          ? null
          : (placeables.find((t) => t.actor?.id === actor?.id && !t.actor?.isToken)
            ?? placeables.find((t) => t.actor?.id === actor?.id)
            ?? actor?.getActiveTokens?.()?.[0]
            ?? null));
  }

  const rawTargets = Array.from(u?.targets ?? []).filter((t) => t?.id !== attackerToken?.id);
  let targetToken = rawTargets[0] ?? null;
  let autoTargeted = false;
  let autoTargetTiedCount = 0;
  let multiTargetNote = rawTargets.length > 1
    ? `${rawTargets.length} tokens targeted — resolving against ${getViewerSafeTokenName(targetToken, isViewerGM, "first target")}.`
    : null;
  let publicMultiTargetNote = rawTargets.length > 1
    ? `${rawTargets.length} tokens targeted — resolving against ${getViewerSafeTokenName(targetToken, false, "first target", { publicAudience: true })}.`
    : null;

  const isMelee = strike?.category !== "ranged";
  const isThrown = strike?.grip === "thrown" || Boolean(strike?.traits?.includes?.("thrown"));
  const lungeBonusFt = isMelee && Boolean(activeStances?.has?.("self:mode:lunge")) ? 5 : 0;
  const effectiveReachFt = (Number(strike?.reachFt ?? actor?.system?.traits?.reach?.total?.melee ?? 5) || 5) + lungeBonusFt;
  const rangeIncrementFt = strike?.rangeIncrementFt ? Number(strike.rangeIncrementFt) : null;

  // Closest-enemy auto-targeting when no target is selected and attacker token is placed on scene
  let attackerTacticalPre = null;
  if (!targetToken && attackerToken) {
    attackerTacticalPre = adaptFoundryTokenToTactical(attackerToken, gridSizePx, strike, activeStances);
    const attackerExactDisp = classifyTokenDisposition(attackerToken.document ?? attackerToken);
    const firearmDecision = resolveFirearmRangeDecision({
      isFirearm: Boolean(strike?.isFirearm),
      firearmEra: strike?.firearmEra ?? null,
      distanceFt: 0,
      rangeIncrementFt,
    });
    const maxIncrements = strike?.isFirearm
      ? firearmDecision.maxIncrements
      : (isThrown ? 5 : 10);
    const maxRangedFt = !isMelee && rangeIncrementFt
      ? rangeIncrementFt * maxIncrements
      : Infinity;

    const candidates = placeables
      .filter((t) => isEnemyTokenEligibleForAutoTarget(t, attackerToken, attackerExactDisp, isViewerGM))
      .map((t) => {
        const candTact = adaptFoundryTokenToTactical(t, gridSizePx);
        const spatial = evaluateTokenSpatialRelation(attackerToken, t, attackerTacticalPre, candTact, {
          isMelee,
          effectiveReachFt,
          gridDistanceFt,
        });
        return {
          token: t,
          id: String(t.id ?? t.document?.id ?? ""),
          name: getViewerSafeTokenName(t, isViewerGM, "an enemy"),
          publicName: getViewerSafeTokenName(t, false, "an enemy", { publicAudience: true }),
          distFt: spatial.distanceFt,
          spatial,
        };
      })
      .sort((a, b) => (a.distFt - b.distFt) || a.id.localeCompare(b.id));

    const eligible = isMelee
      ? candidates.filter((cand) => cand.spatial.inReach)
      : candidates.filter((cand) => cand.distFt <= maxRangedFt);

    if (eligible.length > 0) {
      const closest = eligible[0];
      targetToken = closest.token;
      autoTargeted = true;
      autoTargetTiedCount = eligible.filter((cand) => cand.distFt === closest.distFt).length;
      if (autoTargetTiedCount > 1) {
        multiTargetNote = `${autoTargetTiedCount} enemies are equally close (${closest.distFt} ft.) — auto-targeted ${closest.name}. Press T on another token to switch.`;
        publicMultiTargetNote = `${autoTargetTiedCount} enemies are equally close (${closest.distFt} ft.) — auto-targeted ${closest.publicName}. Press T on another token to switch.`;
      }
    }
    else if (isMelee) {
      // Melee attack with no explicit target AND no eligible opposing enemy within legal reach -> blocked!
      // Evaluate viewer diagnostics AND public-audience diagnostics independently so GM-visible invisible
      // tokens NEVER leak into persisted public banners or public Out-of-Reach distance tags!
      const attackerDisp = attackerExactDisp;
      const isHostileOrSecretAttacker = attackerDisp === "hostile" || attackerDisp === "secret";

      const computeNoMeleeDiag = (viewerCanSeeInvisible, usePublicNames) => {
        const diagCandidates = viewerCanSeeInvisible === isViewerGM
          ? candidates
          : placeables
              .filter((t) => isEnemyTokenEligibleForAutoTarget(t, attackerToken, attackerDisp, viewerCanSeeInvisible))
              .map((t) => {
                const candTact = adaptFoundryTokenToTactical(t, gridSizePx);
                const spatial = evaluateTokenSpatialRelation(attackerToken, t, attackerTacticalPre, candTact, {
                  isMelee: true,
                  effectiveReachFt,
                  gridDistanceFt,
                });
                return {
                  token: t,
                  id: String(t.id ?? t.document?.id ?? ""),
                  name: getViewerSafeTokenName(t, viewerCanSeeInvisible, "an enemy"),
                  publicName: getViewerSafeTokenName(t, false, "an enemy", { publicAudience: true }),
                  distFt: spatial.distanceFt,
                  spatial,
                };
              })
              .sort((a, b) => (a.distFt - b.distFt) || a.id.localeCompare(b.id));

        const deadZoneEnemy = diagCandidates.find((cand) => cand.spatial.inDeadZone) ?? null;
        const nearestEnemy = diagCandidates[0] ?? null;

        let adjacentNeutral = null;
        let adjacentSameSide = null;
        let adjacentIncapacitated = null;
        let adjacentAnyForNeutral = null;
        let adjacentIncapacitatedAny = null;
        const quickTargets = [];

        if (!deadZoneEnemy) {
          for (const t of placeables) {
            if (!t || t.id === attackerToken?.id) continue;
            const tDoc = t.document ?? t;
            if (tDoc.hidden || t.visible === false || !tokensShareSceneLevel(attackerToken, t)) continue;
            const tDisp = classifyTokenDisposition(tDoc);
            if (tDisp === "secret") continue;
            const cActor = t.actor ?? tDoc.actor ?? null;
            const cStatuses = cActor?.statuses instanceof Set ? cActor.statuses : new Set();
            const cConds = cActor?.system?.attributes?.conditions ?? {};
            if (!viewerCanSeeInvisible && (cStatuses.has("invisible") || cConds.invisible)) continue;
            const nTact = adaptFoundryTokenToTactical(t, gridSizePx);
            const nSpatial = evaluateTokenSpatialRelation(attackerToken, t, attackerTacticalPre, nTact, {
              isMelee: true,
              effectiveReachFt,
              gridDistanceFt,
            });
            if (!nSpatial.inReach) continue;

            const tokId = String(t.id ?? tDoc.id ?? "");
            const dispLabel = tDisp === "friendly" ? "Friendly" : (tDisp === "hostile" ? "Hostile" : "Neutral");
            const incapacitated = isTokenIncapacitated(t);
            const safeViewerName = getViewerSafeTokenName(t, viewerCanSeeInvisible, "a creature");
            const safePublicName = getViewerSafeTokenName(t, false, "a creature", { publicAudience: true });

            if (!usePublicNames && tokId) {
              quickTargets.push({
                tokenId: tokId,
                name: safeViewerName,
                distFt: nSpatial.distanceFt,
                disposition: tDisp,
                dispositionLabel: dispLabel,
                incapacitated,
              });
            }

            if (incapacitated) {
              if (!adjacentIncapacitatedAny) {
                adjacentIncapacitatedAny = {
                  name: safeViewerName,
                  publicName: safePublicName,
                  distFt: nSpatial.distanceFt,
                };
              }
              if (isOpposingDispositionForAutoTarget(attackerDisp, tDisp) && !adjacentIncapacitated) {
                adjacentIncapacitated = {
                  name: safeViewerName,
                  publicName: safePublicName,
                  distFt: nSpatial.distanceFt,
                };
              }
              continue;
            }
            if (!isTokenVisiblyTargetable(t, attackerToken, viewerCanSeeInvisible)) continue;

            if (attackerDisp === "neutral") {
              if (!adjacentAnyForNeutral) {
                adjacentAnyForNeutral = {
                  name: safeViewerName,
                  publicName: safePublicName,
                  distFt: nSpatial.distanceFt,
                  dispositionLabel: dispLabel,
                };
              }
              continue;
            }

            if (tDisp === "neutral" && !adjacentNeutral) {
              adjacentNeutral = {
                name: getViewerSafeTokenName(t, viewerCanSeeInvisible, "a neutral creature"),
                publicName: getViewerSafeTokenName(t, false, "a neutral creature", { publicAudience: true }),
                distFt: nSpatial.distanceFt,
              };
            }
            else if ((tDisp === attackerDisp || (attackerDisp === "secret" && tDisp === "hostile")) && !adjacentSameSide) {
              const fallbackAlly = isHostileOrSecretAttacker ? "a hostile creature" : "a friendly token";
              adjacentSameSide = {
                name: getViewerSafeTokenName(t, viewerCanSeeInvisible, fallbackAlly),
                publicName: getViewerSafeTokenName(t, false, fallbackAlly, { publicAudience: true }),
                distFt: nSpatial.distanceFt,
              };
            }
          }
        }

        quickTargets.sort((a, b) => (Number(a.incapacitated) - Number(b.incapacitated)) || (a.distFt - b.distFt) || a.tokenId.localeCompare(b.tokenId));

        let message;
        if (deadZoneEnemy) {
          const dzName = usePublicNames ? deadZoneEnemy.publicName : deadZoneEnemy.name;
          message = `No enemy in reach — ${dzName} is adjacent (${deadZoneEnemy.distFt} ft.), inside your reach weapon's dead zone (threatens ${deadZoneEnemy.spatial.minReachFt}–${effectiveReachFt} ft.). Move or switch weapon.`;
        }
        else if (attackerDisp === "neutral") {
          if (adjacentAnyForNeutral) {
            const aName = usePublicNames ? adjacentAnyForNeutral.publicName : adjacentAnyForNeutral.name;
            message = `Attacker is marked Neutral (auto-targeting disabled) — ${aName} is within ${effectiveReachFt} ft. melee reach (${adjacentAnyForNeutral.distFt} ft.). Press T to target it or use Override.`;
          }
          else if (adjacentIncapacitatedAny) {
            const iName = usePublicNames ? adjacentIncapacitatedAny.publicName : adjacentIncapacitatedAny.name;
            message = `Attacker is marked Neutral (auto-targeting disabled) — ${iName} is adjacent (${adjacentIncapacitatedAny.distFt} ft.) but unconscious or defeated. Press T to target it or use Override.`;
          }
          else {
            message = `Attacker is marked Neutral (auto-targeting disabled) and no visible creature is within ${effectiveReachFt} ft. melee reach. Move closer and press T to target a token.`;
          }
        }
        else if (adjacentNeutral && nearestEnemy) {
          const nName = usePublicNames ? adjacentNeutral.publicName : adjacentNeutral.name;
          const hName = usePublicNames ? nearestEnemy.publicName : nearestEnemy.name;
          message = `No opposing enemy within ${effectiveReachFt} ft. melee reach — ${nName} is within reach (${adjacentNeutral.distFt} ft.) but marked Neutral, and nearest enemy is ${hName} (${nearestEnemy.distFt} ft. away). Press T to target it or use Override.`;
        }
        else if (adjacentNeutral) {
          const nName = usePublicNames ? adjacentNeutral.publicName : adjacentNeutral.name;
          message = `No opposing enemy within ${effectiveReachFt} ft. melee reach — ${nName} is within reach (${adjacentNeutral.distFt} ft.) but marked Neutral. Press T to target it or use Override.`;
        }
        else if (adjacentSameSide && nearestEnemy) {
          const fName = usePublicNames ? adjacentSameSide.publicName : adjacentSameSide.name;
          const hName = usePublicNames ? nearestEnemy.publicName : nearestEnemy.name;
          if (attackerDisp === "friendly") {
            message = `No opposing enemy within ${effectiveReachFt} ft. melee reach — ${fName} is adjacent (${adjacentSameSide.distFt} ft.) and also marked Friendly (same side), and nearest enemy is ${hName} (${nearestEnemy.distFt} ft. away). Press T to target it or set its token Disposition to Hostile.`;
          }
          else if (attackerDisp === "hostile") {
            message = `No opposing enemy within ${effectiveReachFt} ft. melee reach — ${fName} is adjacent (${adjacentSameSide.distFt} ft.) and also marked Hostile (same side), and nearest enemy is ${hName} (${nearestEnemy.distFt} ft. away). Press T to target it or use Override.`;
          }
          else {
            message = `No opposing enemy within ${effectiveReachFt} ft. melee reach — ${fName} is adjacent (${adjacentSameSide.distFt} ft.) and marked Hostile, and nearest enemy is ${hName} (${nearestEnemy.distFt} ft. away). Press T to target it or use Override.`;
          }
        }
        else if (adjacentSameSide) {
          const fName = usePublicNames ? adjacentSameSide.publicName : adjacentSameSide.name;
          if (attackerDisp === "friendly") {
            message = `No opposing enemy within ${effectiveReachFt} ft. melee reach — ${fName} is adjacent (${adjacentSameSide.distFt} ft.) and also marked Friendly (same side). Press T to target it, or set its token Disposition to Hostile for auto-targeting.`;
          }
          else if (attackerDisp === "hostile") {
            message = `No opposing enemy within ${effectiveReachFt} ft. melee reach — ${fName} is adjacent (${adjacentSameSide.distFt} ft.) and also marked Hostile (same side). Press T to target it or use Override.`;
          }
          else {
            message = `No opposing enemy within ${effectiveReachFt} ft. melee reach — ${fName} is adjacent (${adjacentSameSide.distFt} ft.) and marked Hostile. Press T to target it or use Override.`;
          }
        }
        else if (adjacentIncapacitated) {
          const iName = usePublicNames ? adjacentIncapacitated.publicName : adjacentIncapacitated.name;
          message = `No active enemy within ${effectiveReachFt} ft. melee reach — ${iName} is adjacent (${adjacentIncapacitated.distFt} ft.) but unconscious or defeated. Press T to target it or use Override.`;
        }
        else if (nearestEnemy) {
          const hName = usePublicNames ? nearestEnemy.publicName : nearestEnemy.name;
          message = `No enemy within ${effectiveReachFt} ft. melee reach — nearest enemy is ${hName} (${nearestEnemy.distFt} ft. away). Move closer to attack.`;
        }
        else {
          message = `No visible enemy within ${effectiveReachFt} ft. melee reach. Move adjacent to an enemy or press T to target a token.`;
        }

        const distFt = nearestEnemy?.distFt
          ?? adjacentAnyForNeutral?.distFt
          ?? adjacentNeutral?.distFt
          ?? adjacentSameSide?.distFt
          ?? adjacentIncapacitated?.distFt
          ?? adjacentIncapacitatedAny?.distFt
          ?? null;
        return { message, distFt, quickTargets: quickTargets.slice(0, 3) };
      };

      const viewerDiag = computeNoMeleeDiag(isViewerGM, false);
      const publicDiag = computeNoMeleeDiag(false, true);
      return {
        hasAttackerToken: true,
        hasTargetToken: false,
        autoTargeted: false,
        autoTargetTiedCount: 0,
        noMeleeEnemyInReach: true,
        quickTargetCandidates: viewerDiag.quickTargets,
        attackerToken,
        targetToken: null,
        targetName: null,
        targetTokenId: null,
        targetTokenUuid: null,
        targetIsEvil: null,
        multiTargetNote: null,
        publicMultiTargetNote: null,
        distanceFt: viewerDiag.distFt,
        publicDistanceFt: publicDiag.distFt,
        effectiveReachFt,
        rangeIncrementFt,
        inRange: false,
        rangeStatus: "no-melee-enemy-in-reach",
        rangeSeverity: "warning",
        rangePenalty: 0,
        rangeMessage: viewerDiag.message,
        publicRangeMessage: publicDiag.message,
        rangeMessageTemplate: null,
        autoFlanking: false,
        flankingBonus: 2,
        flankingAllies: [],
        autoFlankingReason: "Auto: No enemy within melee reach",
        targetProneAuto: false,
        autoConcealmentPercent: 0,
      };
    }
  }

  if (!targetToken) {
    const noTargetMsg = attackerToken && !isMelee && rangeIncrementFt
      ? `No target selected and no visible enemy within max ${isThrown ? "thrown " : ""}range (${rangeIncrementFt * (isThrown ? 5 : 10)} ft.) — press T on a token to target.`
      : "No target selected — hover a token and press T to check reach, AC, and flanking.";
    return {
      hasAttackerToken: Boolean(attackerToken),
      hasTargetToken: false,
      autoTargeted: false,
      autoTargetTiedCount: 0,
      noMeleeEnemyInReach: false,
      quickTargetCandidates: [],
      attackerToken,
      targetToken: null,
      targetName: null,
      targetTokenId: null,
      targetTokenUuid: null,
      targetIsEvil: null,
      multiTargetNote: null,
      publicMultiTargetNote: null,
      distanceFt: null,
      effectiveReachFt,
      rangeIncrementFt,
      inRange: true,
      rangeStatus: "no-target",
      rangeSeverity: "info",
      rangePenalty: 0,
      rangeMessage: noTargetMsg,
      publicRangeMessage: noTargetMsg,
      rangeMessageTemplate: null,
      autoFlanking: false,
      flankingBonus: 2,
      flankingAllies: [],
      autoFlankingReason: "Auto: No target selected (toggle below to override)",
      targetProneAuto: false,
      autoConcealmentPercent: 0,
    };
  }

  const targetName = getViewerSafeTokenName(targetToken, isViewerGM, "Target");
  const publicTargetName = getViewerSafeTokenName(targetToken, false, "Target", { publicAudience: true });
  const targetTokenId = String(targetToken.id ?? targetToken.document?.id ?? "");
  const targetTokenUuid = targetToken.document?.uuid ?? targetToken.uuid ?? null;
  const targetProfile = buildTargetCombatProfile(targetToken);

  if (!attackerToken) {
    const noAttackerTemplate = `Target: {target} (place ${actor?.name ?? "character"} token on scene to measure distance and flanking).`;
    return {
      hasAttackerToken: false,
      hasTargetToken: true,
      autoTargeted: false,
      autoTargetTiedCount: 0,
      noMeleeEnemyInReach: false,
      quickTargetCandidates: [],
      attackerToken: null,
      targetToken,
      targetName,
      targetTokenId,
      targetTokenUuid,
      targetIsEvil: targetProfile?.alignment ? targetProfile.isEvil : null,
      multiTargetNote,
      publicMultiTargetNote,
      distanceFt: null,
      effectiveReachFt,
      rangeIncrementFt,
      inRange: true,
      rangeStatus: "no-attacker-token",
      rangeSeverity: "info",
      rangePenalty: 0,
      rangeMessage: noAttackerTemplate.replace("{target}", () => targetName),
      publicRangeMessage: noAttackerTemplate.replace("{target}", () => publicTargetName),
      rangeMessageTemplate: noAttackerTemplate,
      autoFlanking: false,
      flankingBonus: 2,
      flankingAllies: [],
      autoFlankingReason: "Auto: Attacker token not on scene (toggle below to override)",
      targetProneAuto: Boolean(targetProfile?.isProne),
      autoConcealmentPercent: Number(targetProfile?.concealmentPercent ?? 0),
    };
  }

  const attackerTactical = attackerTacticalPre ?? adaptFoundryTokenToTactical(attackerToken, gridSizePx, strike, activeStances);
  const targetTactical = adaptFoundryTokenToTactical(targetToken, gridSizePx);
  const spatial = evaluateTokenSpatialRelation(attackerToken, targetToken, attackerTactical, targetTactical, {
    isMelee,
    effectiveReachFt,
    gridDistanceFt,
  });
  const distanceFt = spatial.distanceFt;

  let inRange = true;
  let rangeStatus = "in-reach";
  let rangeSeverity = "ok";
  let rangePenalty = 0;
  let rangeMessageTemplate;

  if (isMelee) {
    if (spatial.inDeadZone) {
      inRange = false;
      rangeStatus = "reach-dead-zone";
      rangeSeverity = "warning";
      rangeMessageTemplate = `{target} is adjacent (${distanceFt} ft.) — inside your reach weapon's dead zone (threatens ${spatial.minReachFt}–${effectiveReachFt} ft.).`;
    }
    else if (spatial.inReach) {
      const diagNote = spatial.usedDiagonalReachException ? " (10-ft diagonal reach, CRB p. 193)" : "";
      rangeMessageTemplate = `{target} is ${distanceFt} ft. away — within your ${effectiveReachFt} ft. melee reach${diagNote}.`;
    }
    else {
      inRange = false;
      rangeStatus = "out-of-reach";
      rangeSeverity = "warning";
      rangeMessageTemplate = `{target} is ${distanceFt} ft. away — exceeds your ${effectiveReachFt} ft. melee reach. Move adjacent (or roll anyway).`;
    }
  }
  else if (rangeIncrementFt) {
    const firearmDecision = resolveFirearmRangeDecision({
      isFirearm: Boolean(strike?.isFirearm),
      firearmEra: strike?.firearmEra ?? null,
      distanceFt,
      rangeIncrementFt,
    });
    const maxIncrements = isThrown ? 5 : (strike?.isFirearm ? firearmDecision.maxIncrements : 10);
    const maxRange = rangeIncrementFt * maxIncrements;
    const extraIncrements = Math.max(0, Math.ceil(distanceFt / rangeIncrementFt) - 1);
    rangePenalty = extraIncrements * -2;
    if (distanceFt > maxRange) {
      inRange = false;
      rangeStatus = "out-of-range";
      rangeSeverity = "warning";
      rangeMessageTemplate = `{target} is ${distanceFt} ft. away — beyond max ${isThrown ? "thrown " : ""}range (${maxRange} ft.).`;
    }
    else if (rangePenalty < 0) {
      rangeStatus = "range-penalty";
      rangeSeverity = "warning";
      rangeMessageTemplate = `{target} is ${distanceFt} ft. away (${extraIncrements + 1} increments: ${rangePenalty} attack penalty).`;
    }
    else {
      rangeStatus = "in-range";
      rangeMessageTemplate = `{target} is ${distanceFt} ft. away — within first range increment (${rangeIncrementFt} ft.).`;
    }
  }
  else {
    rangeStatus = "unknown-range";
    rangeSeverity = "info";
    rangeMessageTemplate = `{target} is ${distanceFt} ft. away (no range increment set on weapon — adjust misc penalty if needed).`;
  }

  if (autoTargeted) {
    rangeMessageTemplate = `Auto-targeted closest enemy: ${rangeMessageTemplate}`;
  }
  const rangeMessage = rangeMessageTemplate.replace("{target}", () => targetName);
  const publicRangeMessage = rangeMessageTemplate.replace("{target}", () => publicTargetName);

  // Filter allies: exclude self, target, neutral bystanders, SECRET (-2) tokens, different v14 scene levels,
  // out-of-vertical-reach elevations, and GM-hidden/invisible tokens for players!
  const targetElevFt = Number((targetToken.document ?? targetToken)?.elevation ?? 0);
  const allyEntries = (isMelee && spatial.inReach)
    ? placeables
        .filter((t) => {
          if (t.id === attackerToken.id || t.id === targetToken.id) return false;
          if (!isViewerGM && (t.document?.hidden || t.visible === false)) return false;
          if (!tokensShareSceneLevel(targetToken, t)) return false;
          const d = classifyTokenDisposition(t.document ?? t);
          if (d === "neutral" || d === "secret") return false;
          return true;
        })
        .map((t) => ({
          token: t,
          tactical: adaptFoundryTokenToTactical(t, gridSizePx),
          safeName: getViewerSafeTokenName(t, isViewerGM, "an ally"),
        }))
        .filter(({ token, tactical }) => {
          if (!tactical || tactical.disposition === "neutral" || tactical.disposition !== attackerTactical.disposition) {
            return false;
          }
          const allyElevFt = Number((token.document ?? token)?.elevation ?? 0);
          const allyReachFt = Math.max(
            Number(tactical.naturalReachFt ?? 5) || 5,
            Number(tactical.maxReachFt ?? 0) || 0,
          );
          return Math.abs(allyElevFt - targetElevFt) <= allyReachFt;
        })
    : [];
  const allyTacticals = allyEntries.map((e) => e.tactical);

  const flankRes = (isMelee && !spatial.inReach)
    ? { isFlanking: false, flankingBonus: 0, flankingAllyIds: [], ineligibilityReason: "attacker-out-of-reach" }
    : evaluateFlanking(attackerTactical, targetTactical, allyTacticals, {
        attackKind: isMelee ? "melee" : "ranged",
        gridSizePx,
      });

  // Manual flanking grants +4 ONLY if Outflank was actually verified with an Outflank ally; otherwise +2
  const flankingBonus = flankRes.isFlanking ? flankRes.flankingBonus : 2;
  const allyNameById = new Map(allyEntries.map((e) => [e.tactical.id, e.safeName]));
  const flankingAllies = (flankRes.flankingAllyIds ?? []).map((id) => allyNameById.get(id) ?? "an ally");
  const autoFlankingReason = humanizeFlankingReason(flankRes, {
    isMelee,
    hasTarget: true,
    distanceFt,
    effectiveReachFt,
    targetName,
    flankingAllies,
  });

  return {
    hasAttackerToken: true,
    hasTargetToken: true,
    autoTargeted,
    autoTargetTiedCount,
    noMeleeEnemyInReach: false,
    quickTargetCandidates: [],
    attackerToken,
    targetToken,
    targetName,
    targetTokenId,
    targetTokenUuid,
    targetIsEvil: targetProfile?.alignment ? targetProfile.isEvil : null,
    multiTargetNote,
    publicMultiTargetNote,
    distanceFt,
    effectiveReachFt,
    rangeIncrementFt,
    inRange,
    rangeStatus,
    rangeSeverity,
    rangePenalty,
    rangeMessage,
    publicRangeMessage,
    rangeMessageTemplate,
    autoFlanking: Boolean(flankRes.isFlanking),
    flankingBonus,
    flankingAllies,
    autoFlankingReason,
    targetProneAuto: Boolean(targetProfile?.isProne),
    autoConcealmentPercent: Number(targetProfile?.concealmentPercent ?? 0),
  };
}

/**
 * Canonical default form state shared identically by BOTH `AltAttackDialogPF` and `Shift+Click` fast-roll.
 *
 * @param actor
 */
function actorHasCanonicalStatus(actor, canonicalId) {
  const statuses = actor?.statuses;
  if (statuses instanceof Set) {
    for (const s of statuses) {
      if (resolveConditionId(String(s)) === canonicalId) return true;
    }
  }
  else if (Array.isArray(statuses)) {
    if (statuses.some((s) => resolveConditionId(String(s)) === canonicalId)) return true;
  }
  const condObj = actor?.system?.attributes?.conditions;
  if (condObj && typeof condObj === "object") {
    for (const [k, v] of Object.entries(condObj)) {
      if (v && resolveConditionId(k) === canonicalId) return true;
    }
  }
  return false;
}

export function isActorBlinded(actor) {
  return actorHasCanonicalStatus(actor, "blinded");
}

function isActorStaggered(actor) {
  return actorHasCanonicalStatus(actor, "staggered");
}

function canActorPounceOnCharge(actor) {
  if (!actor || !actorHasFeatOrFeature(actor, /\bpounce\b/i)) return false;
  const pounceRes = evaluateMonsterSpecialAttack({
    kind: "pounce",
    isCharging: true,
    isStaggered: isActorStaggered(actor),
  });
  return Boolean(pounceRes && pounceRes.kind === "pounce" && pounceRes.triggered);
}

/**
 * Extracts normalized `ObserverSensesInput` from an actor's `system.traits.senses` & flags
 * for the Wave 7B Special Senses Concealment Bridge (`evaluateSpecialSensesDetection`).
 *
 * @param {any} actor
 * @returns {import("../../combat-next/universal-monster-rules.ts").ObserverSensesInput}
 */
export function extractObserverSensesFromActor(actor) {
  const s = actor?.system?.traits?.senses ?? {};
  const flags = actor?.flags?.["pf1-next"] ?? {};
  const numVal = (v) => {
    const n = typeof v === "object" && v !== null ? Number(v.total ?? v.value ?? 0) : Number(v ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  const scentRaw = s.sc;
  const scentFt = typeof scentRaw === "boolean" ? (scentRaw ? 30 : 0) : numVal(scentRaw);
  const items = Array.from(actor?.items ?? []);
  const hasFeature = (re) => items.some((it) => it && !it.system?.disabled && re.test(String(it.name ?? "")));
  const actorFlying = actorHasCanonicalStatus(actor, "flying")
    || Boolean(actor?.statuses instanceof Set && (actor.statuses.has("fly") || actor.statuses.has("hover")))
    || Number(actor?.token?.elevation ?? 0) > 0;

  return {
    darkvisionFt: numVal(s.dv),
    lowLightVision: Boolean(s.ll?.enabled || s.ll === true),
    blindsightFt: numVal(s.bs),
    blindsenseFt: numVal(s.bse),
    tremorsenseFt: numVal(s.ts),
    lifesenseFt: numVal(s.ls),
    scentFt,
    hasScent: scentFt > 0 || Boolean(s.sc === true || hasFeature(/\bscent\b/i)),
    seeInDarkness: Boolean(s.sid || s.seeInDarkness || flags.seeInDarkness || hasFeature(/\bsee\s+in\s+darkness\b/i)),
    seeInvisibility: Boolean(s.si || s.seeInvisibility || flags.seeInvisibility),
    trueSeeingFt: numVal(s.tr),
    smokeVision: Boolean(s.smokeVision || flags.smokeVision || hasFeature(/\bsmoke\s+vision\b/i)),
    fogVision: Boolean(s.fogVision || flags.fogVision || hasFeature(/\bfog\s+vision\b|\bgaze\s+through\s+fog\b/i)),
    allAroundVision: Boolean(s.allAroundVision || flags.allAroundVision || hasFeature(/\ball[- ]around\s+vision\b/i)),
    observerIsBlinded: isActorBlinded(actor),
    observerIsTouchingGround: !actorFlying,
  };
}

/**
 * Extracts normalized `TargetSenseStateInput` from a target token/actor (strictly for GM-side
 * resolution or non-hidden visible targets).
 *
 * @param {any} targetToken
 * @returns {import("../../combat-next/universal-monster-rules.ts").TargetSenseStateInput}
 */
export function extractTargetSenseStateFromToken(targetToken) {
  const doc = targetToken?.document ?? targetToken;
  const actor = targetToken?.actor ?? doc?.actor ?? null;
  const types = new Set(unwrapTraitList(actor?.system?.traits?.creatureTypes).map((t) => String(t).toLowerCase()));
  const isUndead = types.has("undead");
  const isConstruct = types.has("construct");
  const isDead = actorHasCanonicalStatus(actor, "dead");
  const isInvisible = actorHasCanonicalStatus(actor, "invisible");
  const elevationFt = Number(doc?.elevation ?? 0);
  const flying = Boolean(
    actor?.statuses instanceof Set && (actor.statuses.has("fly") || actor.statuses.has("hover")),
  ) || elevationFt > 0;
  const envFlags = doc?.flags?.["pf1-next"] ?? actor?.flags?.["pf1-next"] ?? {};

  return {
    isInvisible,
    inMundaneDarkness: Boolean(envFlags.inMundaneDarkness),
    inMagicalDarkness: Boolean(envFlags.inMagicalDarkness),
    inDimLight: Boolean(envFlags.inDimLight),
    inSmoke: Boolean(envFlags.inSmoke),
    inFog: Boolean(envFlags.inFog),
    elevationFt: Number.isFinite(elevationFt) ? elevationFt : 0,
    isTouchingGround: !flying,
    isLiving: !isUndead && !isConstruct && !isDead,
    isUndead,
    isDead,
    hasLineOfEffect: envFlags.hasLineOfEffect !== false,
  };
}

/**
 * Extracts declarative Wave 7A UMR combat hooks (Grab, Constrict, Rend, Trip-on-hit, Energy Drain,
 * Frightful Presence, Pounce) from actor features & active strike metadata.
 *
 * @param {any} actor
 * @param {any} strike
 * @param {any} targetProfile
 * @param {boolean} isCharging
 */
export function extractActorCombatUmrHooks(actor, strike, targetProfile, isCharging = false) {
  if (!actor) return null;
  const items = Array.from(actor.items ?? []).filter((it) => it && !it.system?.disabled);
  const hasNamed = (re) => items.some((it) => re.test(String(it.name ?? "")));
  const hooks = {};
  const sizeKey = normalizeSizeKey(actor.system?.traits?.size);
  const attackerSizeRank = SIZE_RANK_ORDER[sizeKey] ?? SIZE_RANK_ORDER.med;
  const targetSizeRank = typeof targetProfile?.sizeRank === "number" ? targetProfile.sizeRank : SIZE_RANK_ORDER.med;
  const hd = Math.max(1, Number(actor.system?.attributes?.hd?.total ?? actor.system?.details?.level?.value ?? 1) || 1);
  const strMod = Number(actor.system?.abilities?.str?.mod ?? 0) || 0;
  const chaMod = Number(actor.system?.abilities?.cha?.mod ?? 0) || 0;

  if (isCharging && hasNamed(/\bpounce\b/i)) {
    hooks.pounce = { isCharging: true, isStaggered: isActorStaggered(actor) };
  }
  if (hasNamed(/\bgrab\b/i) && (strike?.category === "natural" || strike?.sourceType === "natural")) {
    hooks.grab = {
      attackerSizeRank,
      targetSizeRank,
      baseGrappleCmb: Number(actor.system?.attributes?.cmb?.total ?? 0) || 0,
    };
  }
  if (hasNamed(/\bconstrict\b/i)) {
    hooks.constrict = { grappleSucceeded: false, damageFormula: `1d6+${Math.max(0, strMod)}` };
  }
  if (hasNamed(/\brend\b/i)) {
    hooks.rend = { strMod, qualifyingAttackLabels: ["claw"] };
  }
  if (hasNamed(/\btrip\b/i) && (strike?.category === "natural" || strike?.sourceType === "natural")) {
    hooks.tripOnHit = {
      baseTripCmb: Number(actor.system?.attributes?.cmb?.total ?? 0) || 0,
      ...(typeof targetProfile?.cmd === "number" ? { targetCmd: targetProfile.cmd } : {}),
    };
  }
  if (hasNamed(/\benergy\s+drain\b/i)) {
    hooks.energyDrain = {
      monsterHd: hd,
      chaMod,
      targetHd: typeof targetProfile?.hitDice === "number" ? targetProfile.hitDice : 1,
    };
  }
  if (hasNamed(/\bfrightful\s+presence\b/i)) {
    hooks.frightfulPresence = {
      monsterHd: hd,
      chaMod,
      targetHd: typeof targetProfile?.hitDice === "number" ? targetProfile.hitDice : 1,
    };
  }

  return Object.keys(hooks).length > 0 ? hooks : null;
}

function sanitizeRecordedAttacksForPublicReplay(recordedAttacks) {
  if (!Array.isArray(recordedAttacks)) return [];
  return recordedAttacks.map((rec) => {
    if (!rec || typeof rec !== "object") return rec;
    // Privacy Seal (#56.W16.2): NEVER leak concealmentRolls, mirrorImageRoll, or fortificationRoll on public flags!
    const {
      concealmentRolls: _c,
      mirrorImageRoll: _m,
      fortificationRoll: _f,
      ...attackerSafe
    } = rec;
    return attackerSafe;
  });
}

function sanitizeRawDamageInstancesForPublicFlags(rawMap, isNpcAttacker, gmPrivacyMode) {
  if (!gmPrivacyMode || !isNpcAttacker || !rawMap || typeof rawMap !== "object") {
    return rawMap;
  }
  const redacted = {};
  for (const [key, list] of Object.entries(rawMap)) {
    if (!Array.isArray(list)) continue;
    redacted[key] = list.map((inst) => ({
      label: inst.label,
      damageType: inst.damageType,
      amount: inst.amount,
      ...(inst.nonlethal ? { nonlethal: true } : {}),
      ...(typeof inst.hitGroup === "number" && inst.hitGroup > 0 ? { hitGroup: inst.hitGroup } : {}),
    }));
  }
  return redacted;
}

function buildPublicGmReplayFlags({ gmPrivacyMode, viewerIsGM, publicActionInput, recordedAttacks, recordedValues, hadTarget }) {
  if (!gmPrivacyMode) return {};
  // Privacy Seal (#56.W16.2): GM-authored cards keep full snapshots strictly in GM-local `scope:"client"` storage — NEVER in public flags!
  if (viewerIsGM) return {};
  // Player-authored cards omit `targetOverrides` and strip defense-roll dice (`concealmentRolls`/`mirrorImageRoll`/`fortificationRoll`).
  const safeRecorded = sanitizeRecordedAttacksForPublicReplay(recordedAttacks);
  return {
    gmReplay: {
      actionInput: publicActionInput,
      recordedAttacks: safeRecorded,
      ...(safeRecorded.length > 0 ? {} : { recordedDice: recordedValues }),
      hadTarget: Boolean(hadTarget),
    },
  };
}

function computeEffectiveAutoConcealment(tactical, actor) {
  const baseAuto = Number(tactical?.autoConcealmentPercent ?? 0) || 0;
  const blinded = isActorBlinded(actor);
  if (!actor) return baseAuto;

  const senses = extractObserverSensesFromActor(actor);
  const hasSpecialSense = Boolean(
    senses.blindsightFt > 0
    || senses.lifesenseFt > 0
    || senses.seeInDarkness
    || senses.seeInvisibility
    || senses.trueSeeingFt > 0
    || senses.smokeVision
    || senses.fogVision
    || senses.darkvisionFt > 0
    || senses.lowLightVision
    || senses.blindsenseFt > 0
    || senses.tremorsenseFt > 0
    || senses.hasScent,
  );
  if (hasSpecialSense && tactical?.targetToken) {
    const doc = tactical.targetToken.document ?? tactical.targetToken;
    const isSecretOrHidden = Boolean(doc?.hidden || Number(doc?.disposition) === -2);
    if (!isSecretOrHidden) {
      const targetState = extractTargetSenseStateFromToken(tactical.targetToken);
      const dist = Number.isFinite(tactical.distanceFt) ? tactical.distanceFt : 5;
      const senseEval = evaluateSpecialSensesDetection({ senses, distanceFt: dist, target: targetState });
      if (senseEval.visualConcealmentNegated) {
        return 0;
      }
      return Math.max(baseAuto, senseEval.effectiveConcealmentPercent);
    }
  }
  return blinded ? Math.max(baseAuto, 50) : baseAuto;
}

export function buildDefaultAttackFormState(tactical, strike, actor, activeStances = new Set()) {
  const ownsPointBlankShot = actorHasFeatOrFeature(actor, /point[- ]blank\s+shot/i);
  const pbsAlreadyOnDock = activeStances.has("self:mode:point-blank-shot");
  const within30Ft = tactical?.distanceFt !== null && tactical?.distanceFt !== undefined && tactical.distanceFt <= 30;
  const effectiveAutoConcealment = computeEffectiveAutoConcealment(tactical, actor);

  return {
    /** Tri-state override: `null` follows live auto-detection, `true` forces ON, `false` forces OFF. */
    flankingOverride: null,
    higherGround: false,
    charge: false,
    targetProne: Boolean(tactical?.targetProneAuto),
    targetProneTouched: false,
    pointBlankShot: Boolean(strike?.category === "ranged" && ownsPointBlankShot && !pbsAlreadyOnDock && within30Ft),
    pointBlankShotTouched: false,
    ownsPointBlankShot,
    pbsAlreadyOnDock,
    applyRangePenalty: true,
    manualRangeOverride: false,
    cover: "none",
    concealmentPercent: effectiveAutoConcealment,
    concealmentTouched: false,
    miscAttack: 0,
    miscDamage: 0,
  };
}

/**
 * Refresh untouched auto-computed situational modifiers whenever target or positions change,
 * ensuring stale prone / Point-Blank Shot / concealment defaults never bleed onto a new target
 * while preserving attacker blindness 50% concealment identically across preview and submit.
 *
 * @param formState
 * @param tactical
 * @param strike
 * @param actor
 * @param activeStances
 */
export function refreshAutoAttackFormState(formState, tactical, strike, actor, activeStances = new Set()) {
  if (!formState || typeof formState !== "object") {
    return buildDefaultAttackFormState(tactical, strike, actor, activeStances);
  }
  const ownsPointBlankShot = actorHasFeatOrFeature(actor, /point[- ]blank\s+shot/i);
  const pbsAlreadyOnDock = activeStances.has("self:mode:point-blank-shot");
  const within30Ft = tactical?.distanceFt !== null && tactical?.distanceFt !== undefined && tactical.distanceFt <= 30;

  formState.ownsPointBlankShot = ownsPointBlankShot;
  formState.pbsAlreadyOnDock = pbsAlreadyOnDock;
  if (!formState.targetProneTouched) {
    formState.targetProne = Boolean(tactical?.targetProneAuto);
  }
  if (!formState.pointBlankShotTouched) {
    formState.pointBlankShot = Boolean(strike?.category === "ranged" && ownsPointBlankShot && !pbsAlreadyOnDock && within30Ft);
  }
  if (!formState.concealmentTouched) {
    formState.concealmentPercent = computeEffectiveAutoConcealment(tactical, actor);
  }
  if (tactical?.inRange !== false) {
    formState.manualRangeOverride = false;
  }
  return formState;
}

/**
 * Compute live Attack Dialog preview numbers using tri-state Flanking override and situational modifiers.
 *
 * @param root0
 * @param root0.strike
 * @param root0.mode
 * @param root0.attackIndex
 * @param root0.tactical
 * @param root0.formState
 * @param root0.activeStances
 * @param root0.actor
 * @param root0.skipAmmoPlan
 */
export function computeAttackDialogPreview({ strike, mode = "full", attackIndex = 0, tactical, formState, activeStances = new Set(), actor = null, skipAmmoPlan = false }) {
  const isMelee = strike?.category !== "ranged";
  const autoFlanking = Boolean(tactical?.autoFlanking);

  // Support both tri-state `flankingOverride` (preferred) and legacy boolean `flanking`
  let flankingActive = false;
  let flankingIsOverride = false;
  if (isMelee) {
    if (formState?.flankingOverride === true || formState?.flankingOverride === false) {
      flankingActive = formState.flankingOverride;
      flankingIsOverride = flankingActive !== autoFlanking;
    }
    else if (typeof formState?.flanking === "boolean") {
      flankingActive = formState.flanking;
      flankingIsOverride = flankingActive !== autoFlanking;
    }
    else {
      flankingActive = autoFlanking;
      flankingIsOverride = false;
    }
  }

  const flankingBonus = flankingActive
    ? (autoFlanking ? (Number(tactical?.flankingBonus ?? 2) || 2) : 2)
    : (Number(tactical?.flankingBonus ?? 2) || 2);

  const higherGround = isMelee && Boolean(formState?.higherGround);
  const charge = isMelee && Boolean(formState?.charge);
  const targetProne = Boolean(formState?.targetProne);
  const pointBlankShot = !isMelee && Boolean(formState?.pointBlankShot) && !formState?.pbsAlreadyOnDock;
  const applyRangePenalty = !isMelee && (formState?.applyRangePenalty !== false);
  const rangePenalty = applyRangePenalty ? Number(tactical?.rangePenalty ?? 0) : 0;
  const coverKey = formState?.cover in COVER_AC_BONUSES ? formState.cover : "none";
  const coverAcBonus = COVER_AC_BONUSES[coverKey];
  const concealmentPercent = Number(formState?.concealmentPercent ?? 0) || 0;
  const miscAttack = Number(formState?.miscAttack ?? 0) || 0;
  const miscDamage = Number(formState?.miscDamage ?? 0) || 0;

  let situationalAttackDelta = 0;
  let situationalDamageDelta = 0;
  const modifierTags = [];
  const advisoryWarnings = [];

  // Suppress Smite Evil bonus (atk, dmg, deflection AC, DR bypass) against non-evil targets without
  // leaking hidden NPC alignment under GM Privacy Mode (CRB p. 60).
  const smiteActiveNonEvil = Boolean(activeStances?.has?.("self:mode:smite-evil") && tactical?.hasTargetToken && tactical?.targetIsEvil === false);
  let smiteAtkAdjust = 0;
  let smiteDmgAdjust = 0;
  if (smiteActiveNonEvil) {
    const chaMod = Math.max(0, Number(actor?.system?.abilities?.cha?.mod ?? 0));
    const palClass = Array.from(actor?.items ?? []).find((i) => i.type === "class" && /paladin/i.test(String(i.system?.tag ?? i.name ?? "")));
    const palLvl = palClass ? Math.max(1, Number(palClass.system?.level ?? 1)) : 0;
    const targetPrivacyActive = (typeof game !== "undefined" && game.settings?.get?.("pf1-next", "gmPrivacyMode") !== false)
      && tactical?.targetToken?.actor?.hasPlayerOwner === false;
    const smiteEval = evaluateSmiteEvil({
      paladinLevel: Math.max(1, palLvl),
      chaMod,
      targetIsEvil: false,
      gmPrivacyMode: targetPrivacyActive,
      targetName: tactical.targetName,
    });
    smiteAtkAdjust = chaMod > 0 ? -chaMod : 0;
    smiteDmgAdjust = palLvl > 0 ? -palLvl : 0;
    situationalAttackDelta += smiteAtkAdjust;
    situationalDamageDelta += smiteDmgAdjust;
    if (smiteEval.warningMessage) {
      advisoryWarnings.push(smiteEval.warningMessage);
    }
  }

  const suppressTargetedHit = Boolean(tactical?.hasTargetToken && tactical.inRange === false && !formState?.manualRangeOverride);
  if (suppressTargetedHit) {
    advisoryWarnings.push("Target is outside legal reach/range — rolling untargeted unless Manual Range Override is checked.");
  }

  const bakedAtkTags = new Set(
    (strike?.breakdown?.attackModifiers ?? []).map((m) => String(m?.sourceTag ?? "").trim().toLowerCase()),
  );
  const flankingAlreadyBaked = bakedAtkTags.has("tactical:flanking") || bakedAtkTags.has("situation:flanking");
  const higherGroundAlreadyBaked = bakedAtkTags.has("tactical:higher-ground") || bakedAtkTags.has("situation:high-ground");
  const chargeAlreadyBaked = bakedAtkTags.has("tactical:charge") || bakedAtkTags.has("situation:charge");

  if (flankingActive) {
    if (!flankingAlreadyBaked) situationalAttackDelta += flankingBonus;
    modifierTags.push(`Flanking +${flankingBonus}${flankingIsOverride ? " (Manual)" : " (Auto)"}`);
  }
  else if (flankingIsOverride) {
    modifierTags.push("Flanking OFF (Manual)");
  }
  if (higherGround) {
    if (!higherGroundAlreadyBaked) situationalAttackDelta += 1;
    modifierTags.push("Higher Ground +1");
  }
  const hasPounce = canActorPounceOnCharge(actor);
  if (charge) {
    if (!chargeAlreadyBaked) situationalAttackDelta += 2;
    modifierTags.push("Charge +2 (−2 AC, 1 rd)");
    if (mode === "full" && (strike?.attacks?.length ?? 0) > 1 && !hasPounce) {
      advisoryWarnings.push("Charge allows one attack without Pounce — clamped to 1 attack. −2 AC applies for 1 round when rolled.");
    }
  }
  if (targetProne) {
    const proneMod = isMelee ? 4 : -4;
    situationalAttackDelta += proneMod;
    modifierTags.push(`Target Prone ${formatSignedBonus(proneMod)}`);
  }
  if (pointBlankShot) {
    situationalAttackDelta += 1;
    situationalDamageDelta += 1;
    modifierTags.push("Point-Blank Shot +1/+1");
  }
  if (rangePenalty !== 0) {
    situationalAttackDelta += rangePenalty;
    modifierTags.push(`Range ${rangePenalty}`);
  }
  if (miscAttack !== 0) {
    situationalAttackDelta += miscAttack;
    modifierTags.push(`Misc Atk ${formatSignedBonus(miscAttack)}`);
  }
  if (miscDamage !== 0) {
    situationalDamageDelta += miscDamage;
    modifierTags.push(`Misc Dmg ${formatSignedBonus(miscDamage)}`);
  }
  if (coverAcBonus > 0) {
    modifierTags.push(`Target ${COVER_LABELS[coverKey]}`);
  }
  if (concealmentPercent > 0) {
    modifierTags.push(`Concealment ${concealmentPercent}%`);
  }
  if (tactical?.multiTargetNote) {
    advisoryWarnings.push(tactical.multiTargetNote);
  }

  const allChips = Array.isArray(strike?.attacks) ? strike.attacks : [];
  let selectedChips;
  if (mode === "single") {
    const clampedIdx = Math.max(0, Math.min(allChips.length - 1, Number(attackIndex) || 0));
    selectedChips = allChips[clampedIdx] ? [allChips[clampedIdx]] : [{ index: 0, bonus: 0, formattedBonus: "+0", kind: "primary" }];
  }
  else if (charge && !hasPounce) {
    // CRB p. 198: Charge permits only a single attack unless the attacker has Pounce!
    selectedChips = allChips[0] ? [allChips[0]] : [{ index: 0, bonus: 0, formattedBonus: "+0", kind: "primary" }];
  }
  else {
    selectedChips = allChips.length > 0 ? allChips : [{ index: 0, bonus: 0, formattedBonus: "+0", kind: "primary" }];
  }

  // UC pp. 136-138: Cap firearm full-attack shots when reload action is NOT free!
  if (
    mode === "full"
    && selectedChips.length > 1
    && strike?.isFirearm
    && strike.firearmSpec
    && strike.firearmSpec.effectiveReloadAction !== "free"
  ) {
    const chamberCap = Math.max(1, Number(strike.firearmSpec.capacity ?? strike.ammo?.capacity ?? 1) || 1);
    if (selectedChips.length > chamberCap) {
      selectedChips = selectedChips.slice(0, chamberCap);
      advisoryWarnings.push(
        `Reload requires a ${strike.firearmSpec.effectiveReloadAction} action — capped to ${chamberCap} loaded shot(s) this full attack.`,
      );
    }
  }

  let perChipAmmoAtkDeltas = [];
  let ammoBlocked = false;
  let ammoBlockReason = null;
  let ammoWarning = null;
  let fittedChipCount = selectedChips.length;
  if (!skipAmmoPlan && actor && !isMelee && strike?.ammo && selectedChips.length > 0) {
    const previewSlots = selectedChips.map((chip) => ({
      isManyshot: Boolean(chip.manyshot),
    }));
    const previewAmmoPlan = planStrikeAmmunition(actor, strike, previewSlots);
    if (previewAmmoPlan.warning) {
      ammoWarning = previewAmmoPlan.warning;
      advisoryWarnings.push(previewAmmoPlan.warning);
    }
    if (previewAmmoPlan.blocked) {
      ammoBlocked = true;
      ammoBlockReason = previewAmmoPlan.blockReason ?? "out-of-ammo";
      fittedChipCount = 0;
    }
    else if (previewAmmoPlan.hasPerSlotAmmo && previewAmmoPlan.fittedSlots.length > 0) {
      fittedChipCount = previewAmmoPlan.fittedSlots.length;
      const weaponItemDoc = findStrikeSourceItem(actor, strike);
      const weaponSpec = resolveStrikeWeaponBypassSpec(strike, weaponItemDoc);
      const drawnSignatures = new Set();
      perChipAmmoAtkDeltas = previewAmmoPlan.fittedSlots.map((slot) => {
        const primaryBypass = resolveSlotAmmoBypass(weaponSpec, strike, slot.ammoMeta);
        drawnSignatures.add(computeAmmoMetaSignature(slot.ammoMeta));
        if (slot.isManyshot) {
          drawnSignatures.add(computeAmmoMetaSignature(slot.manyshotSecondaryAmmoMeta ?? slot.ammoMeta));
        }
        return primaryBypass.attackBonusDelta;
      });
      if (drawnSignatures.size > 1) {
        advisoryWarnings.push("Mixed ammunition across this volley — each shot resolves its own material and enhancement bonus.");
      }
    }
  }

  const previewChips = selectedChips.map((chip, idx) => {
    const chipAmmoDelta = Number(perChipAmmoAtkDeltas[idx] ?? 0) || 0;
    const total = Number(chip.bonus ?? 0) + situationalAttackDelta + chipAmmoDelta;
    return {
      ...chip,
      totalBonus: total,
      formattedTotal: formatSignedBonus(total),
    };
  });

  const displayChips = fittedChipCount > 0 && fittedChipCount < previewChips.length
    ? previewChips.slice(0, fittedChipCount)
    : previewChips;
  let attackPreviewSummary;
  if (ammoBlocked) {
    attackPreviewSummary = ammoBlockReason === "reload-required" ? "Reload required" : "Out of ammo";
  }
  else {
    attackPreviewSummary = displayChips.map((c) => c.formattedTotal).join(" / ");
  }

  let damagePreviewSummary = strike?.category === "maneuver" ? "" : (strike?.damageSummary ?? "");
  if (situationalDamageDelta !== 0 && damagePreviewSummary) {
    damagePreviewSummary = `${damagePreviewSummary} ${formatSignedBonus(situationalDamageDelta)}`;
  }

  return {
    isMelee,
    flankingActive,
    flankingIsOverride,
    flankingBonus,
    situationalAttackDelta,
    situationalDamageDelta,
    smiteAtkAdjust,
    smiteDmgAdjust,
    suppressTargetedHit,
    ammoBlocked,
    ammoBlockReason,
    fittedAttackCount: fittedChipCount,
    ammoWarning,
    coverKey,
    coverAcBonus,
    concealmentPercent,
    rangePenalty,
    modifierTags,
    advisoryWarnings,
    previewChips,
    attackPreviewSummary,
    damagePreviewSummary,
    coverOptions: Object.entries(COVER_LABELS).map(([value, label]) => ({
      value,
      label,
      selected: value === coverKey,
    })),
    concealmentOptions: Object.entries(CONCEALMENT_LABELS).map(([value, label]) => ({
      value: Number(value),
      label,
      selected: Number(value) === concealmentPercent,
    })),
  };
}

/**
 * Recording RNG: generates unbiased die results via Foundry's `MersenneTwister` (or `crypto`/Math)
 * while recording ONLY the exact `(sides, result)` sequence consumed by `resolveAction`,
 * so attached Foundry `Roll` objects match 1:1 with zero unused ghost dice!
 */
function createRecordingCombatRng() {
  const recorded = [];
  const recordedValues = [];
  const rng = {
    rollDie(sides) {
      const s = Math.max(1, Math.floor(sides));
      const twister = globalThis.CONFIG?.Dice?.randomUniform ?? Math.random;
      const result = Math.max(1, Math.min(s, Math.floor(twister() * s) + 1));
      recorded.push({ sides: s, result });
      recordedValues.push(result);
      return result;
    },
  };
  return { rng, recorded, recordedValues };
}

/**
 * Construct exact evaluated Foundry `Roll` records matching ONLY the dice actually rolled
 * during `resolveAction` (zero ghost dice, accurate Dice So Nice / audit trail).
 *
 * @param recorded
 */
async function buildExactFoundryRolls(recorded) {
  if (typeof Roll !== "function" || recorded.length === 0) return [];
  const grouped = new Map();
  for (const entry of recorded) {
    const list = grouped.get(entry.sides) ?? [];
    list.push(entry.result);
    grouped.set(entry.sides, list);
  }
  const rolls = [];
  for (const [sides, results] of grouped) {
    try {
      const r = new Roll(`${results.length}d${sides}`);
      await r.evaluate();
      const dieTerm = r.terms?.find((t) => Array.isArray(t.results));
      if (dieTerm && Array.isArray(dieTerm.results) && dieTerm.results.length === results.length) {
        let sum = 0;
        for (let i = 0; i < results.length; i += 1) {
          dieTerm.results[i].result = results[i];
          sum += results[i];
        }
        r._total = sum;
      }
      rolls.push(r);
    }
    catch {
      // Ignore headless Roll stubs that don't expose mutable terms
    }
  }
  return rolls;
}

function fitSlotsToAmmoBudget(slots, availableAmmo, perShot = 1) {
  const unitCost = Math.max(1, Math.floor(Number(perShot) || 1));
  let remaining = availableAmmo;
  const fittedSlots = [];
  let totalCost = 0;
  let downgradedManyshot = false;
  for (const slot of slots) {
    if (remaining < unitCost) break;
    if (slot.isManyshot) {
      const doubleCost = unitCost * 2;
      if (remaining >= doubleCost) {
        fittedSlots.push(slot);
        remaining -= doubleCost;
        totalCost += doubleCost;
      }
      else {
        fittedSlots.push({ ...slot, isManyshot: false });
        remaining -= unitCost;
        totalCost += unitCost;
        downgradedManyshot = true;
      }
    }
    else {
      fittedSlots.push(slot);
      remaining -= unitCost;
      totalCost += unitCost;
    }
  }
  return { fittedSlots, totalCost, downgradedManyshot };
}

export function mergeDrawnAmmoMetas(drawnMetas) {
  if (!drawnMetas || drawnMetas.length === 0) {
    return { material: null, traits: [], enh: 0, masterwork: false, isActualAdamantine: false };
  }
  if (drawnMetas.length === 1) {
    return drawnMetas[0];
  }
  const allAdamantine = drawnMetas.every((m) => m.isActualAdamantine);
  const firstMat = drawnMetas[0].material;
  const sharedMaterial = firstMat && drawnMetas.every((m) => m.material && m.material.toLowerCase() === firstMat.toLowerCase())
    ? firstMat
    : null;
  const sharedTraits = drawnMetas[0].traits.filter((t) =>
    drawnMetas.every((m) => m.traits.some((mt) => mt.toLowerCase() === t.toLowerCase())),
  );
  const minEnh = Math.min(...drawnMetas.map((m) => Number(m.enh ?? 0) || 0));
  const allMasterwork = drawnMetas.every((m) => m.masterwork || (Number(m.enh ?? 0) || 0) > 0);
  return {
    material: sharedMaterial,
    traits: sharedTraits,
    enh: minEnh,
    masterwork: allMasterwork,
    isActualAdamantine: allAdamantine,
  };
}

function findStrikeSourceItem(actor, strike) {
  if (!actor || !strike?.sourceItemId) return null;
  return actor.items?.get?.(strike.sourceItemId)
    ?? Array.from(actor.items ?? []).find((i) => String(i.id) === String(strike.sourceItemId))
    ?? null;
}

/**
 * Plan ammunition usage BEFORE rolling without mutating actor/weapon documents.
 * Accounts for `action.ammo.cost` (`perShot`), Manyshot (2× cost on first attack), `abundant`
 * stacks (zero debit for abundant units while honestly debiting any finite stacks drawn first),
 * tracked magazines (`flags["pf1-next"].loadedAmmo` + `loadedAmmoMeta`), and exact per-shot
 * ammunition material across depleting quiver stacks. Call `commit` ONLY AFTER chat creation succeeds!
 *
 * @param actor
 * @param strike
 * @param slots
 */
function planStrikeAmmunition(actor, strike, slots) {
  if (!actor || !strike || strike.category !== "ranged" || !strike.ammo) {
    return { fittedSlots: slots, blocked: false, blockReason: null, warning: null, commit: null, hasPerSlotAmmo: false };
  }
  const weaponItem = findStrikeSourceItem(actor, strike);
  if (!weaponItem) {
    return { fittedSlots: slots, blocked: false, blockReason: null, warning: null, commit: null, hasPerSlotAmmo: false };
  }

  const firstAction = getFirstItemAction(weaponItem);
  const rawCostVal = firstAction?.ammo?.cost ?? strike.ammo?.perShot;
  const hasExplicitPlanCost = rawCostVal !== undefined && rawCostVal !== null && rawCostVal !== "";
  const rawCost = hasExplicitPlanCost ? Number(rawCostVal) : 1;
  const perShot = Number.isFinite(rawCost) && rawCost >= 0 ? Math.floor(rawCost) : 1;
  if (perShot === 0) {
    return { fittedSlots: slots, blocked: false, blockReason: null, warning: null, commit: null, hasPerSlotAmmo: false };
  }
  const requestedAmmo = slots.reduce((sum, s) => sum + (s.isManyshot ? 2 * perShot : perShot), 0);

  if (hasTrackedMagazine(weaponItem)) {
    const loaded = getTrackedLoadedAmmo(weaponItem);
    if (loaded < perShot) {
      return {
        fittedSlots: [],
        blocked: true,
        blockReason: "reload-required",
        warning: `${strike.label}: insufficient loaded ammunition (${loaded} loaded, needs ${perShot}). Click Reload first.`,
        commit: null,
        hasPerSlotAmmo: true,
      };
    }
    const loadedMeta = getTrackedLoadedAmmoMeta(weaponItem) ?? { material: null, traits: [], enh: 0, isActualAdamantine: false };
    const { fittedSlots, totalCost, downgradedManyshot } = fitSlotsToAmmoBudget(slots, loaded, perShot);
    const annotatedSlots = fittedSlots.map((slot) => ({
      ...slot,
      ammoMeta: loadedMeta,
      ...(slot.isManyshot ? { manyshotSecondaryAmmoMeta: loadedMeta } : {}),
    }));
    const nextLoaded = Math.max(0, loaded - totalCost);
    const warning = totalCost < requestedAmmo
      ? `${strike.label}: only ${loaded} loaded ammo remaining — resolving ${fittedSlots.length} of ${slots.length} attack(s)${downgradedManyshot ? " (Manyshot downgraded to 1 arrow)" : ""}.`
      : null;
    const commit = async () => {
      if (totalCost <= 0) return;
      const patch = {};
      if (typeof weaponItem.system?.ammo?.quantity === "number") {
        patch["system.ammo.quantity"] = nextLoaded;
      }
      if (typeof weaponItem.update === "function") {
        patch[`flags.pf1-next.${LOADED_AMMO_FLAG_KEY}`] = nextLoaded;
        if (nextLoaded === 0) {
          patch[`flags.pf1-next.${LOADED_AMMO_META_FLAG_KEY}`] = null;
        }
        await weaponItem.update(patch);
      }
      else if (typeof weaponItem.setFlag === "function") {
        await weaponItem.setFlag("pf1-next", LOADED_AMMO_FLAG_KEY, nextLoaded);
        if (nextLoaded === 0) {
          await weaponItem.setFlag("pf1-next", LOADED_AMMO_META_FLAG_KEY, null);
        }
      }
    };
    return { fittedSlots: annotatedSlots, blocked: false, blockReason: null, warning, commit, hasPerSlotAmmo: true };
  }

  const { ammoType, stacks, totalStock, hasAbundant } = findActorCompatibleAmmo(actor, weaponItem);
  const simulatePerSlotDraw = (targetSlots) => {
    const pool = stacks.map((s) => ({
      id: s.id,
      abundant: Boolean(s.system?.abundant),
      initialQty: Math.max(0, Math.floor(Number(s.system?.quantity ?? 0))),
      qty: Math.max(0, Math.floor(Number(s.system?.quantity ?? 0))),
      meta: extractAmmoStackMeta(s),
    }));
    const drawUnits = (units) => {
      let need = units;
      const drawn = [];
      for (const entry of pool) {
        if (need <= 0) break;
        if (entry.abundant) {
          drawn.push(entry.meta);
          break;
        }
        if (entry.qty <= 0) continue;
        const take = Math.min(entry.qty, need);
        entry.qty -= take;
        need -= take;
        drawn.push(entry.meta);
      }
      return mergeDrawnAmmoMetas(drawn);
    };
    const annotated = targetSlots.map((slot) => {
      if (slot.isManyshot) {
        const primaryMeta = drawUnits(perShot);
        const secondaryMeta = drawUnits(perShot);
        return {
          ...slot,
          ammoMeta: primaryMeta,
          manyshotSecondaryAmmoMeta: secondaryMeta,
        };
      }
      return {
        ...slot,
        ammoMeta: drawUnits(perShot),
      };
    });
    const debits = pool
      .filter((entry) => !entry.abundant && entry.qty < entry.initialQty)
      .map((entry) => ({ _id: entry.id, "system.quantity": entry.qty }));
    return { annotated, debits };
  };

  if (hasAbundant) {
    const { annotated, debits } = simulatePerSlotDraw(slots);
    const commit = debits.length > 0
      ? async () => {
        if (typeof actor.updateEmbeddedDocuments === "function") {
          await actor.updateEmbeddedDocuments("Item", debits);
        }
      }
      : null;
    return { fittedSlots: annotated, blocked: false, blockReason: null, warning: null, commit, hasPerSlotAmmo: true };
  }
  const ammoLabel = ammoType || "ammunition";
  if (totalStock < perShot) {
    return {
      fittedSlots: [],
      blocked: true,
      blockReason: "out-of-ammo",
      warning: totalStock <= 0
        ? `${strike.label}: no compatible ${ammoLabel} remaining in inventory.`
        : `${strike.label}: only ${totalStock} ${ammoLabel} remaining (needs ${perShot} per shot).`,
      commit: null,
      hasPerSlotAmmo: true,
    };
  }
  const { fittedSlots, totalCost, downgradedManyshot } = fitSlotsToAmmoBudget(slots, totalStock, perShot);
  const { annotated: annotatedSlots, debits } = simulatePerSlotDraw(fittedSlots);
  const warning = totalCost < requestedAmmo
    ? `${strike.label}: only ${totalStock} ${ammoLabel} remaining — resolving ${fittedSlots.length} of ${slots.length} attack(s)${downgradedManyshot ? " (Manyshot downgraded to 1 arrow)" : ""}.`
    : null;
  const commit = debits.length > 0
    ? async () => {
      if (typeof actor.updateEmbeddedDocuments === "function") {
        await actor.updateEmbeddedDocuments("Item", debits);
      }
    }
    : null;
  return { fittedSlots: annotatedSlots, blocked: false, blockReason: null, warning, commit, hasPerSlotAmmo: true };
}

/**
 * Resolve the canonical launcher-only `StrikeWeaponBypassSpec` for per-slot ammunition bypass and
 * enhancement delta calculations. Prefers the factory-emitted `strike.weaponBypassSpec`.
 *
 * @param strike
 * @param weaponItemDoc
 */
function resolveStrikeWeaponBypassSpec(strike, weaponItemDoc) {
  if (strike?.weaponBypassSpec) return strike.weaponBypassSpec;
  const rawMaterial = typeof weaponItemDoc?.system?.material?.normal === "object"
    ? weaponItemDoc.system.material.normal?.value
    : weaponItemDoc?.system?.material?.normal;
  const weaponEnhancement = Number(weaponItemDoc?.system?.enh ?? 0) || 0;
  const fallbackAmmoEnh = Number(strike?.ammo?.enh ?? 0) || 0;
  const fallbackEffectiveEnh = Math.max(weaponEnhancement, fallbackAmmoEnh);
  const weaponMasterwork = Boolean(weaponItemDoc?.system?.masterwork);
  const fallbackMaterials = [];
  if (rawMaterial) fallbackMaterials.push(String(rawMaterial));
  const rawAddons = weaponItemDoc?.system?.material?.addon;
  const addonList = Array.isArray(rawAddons)
    ? rawAddons
    : (rawAddons instanceof Set ? Array.from(rawAddons) : []);
  for (const addon of addonList) {
    if (addon) fallbackMaterials.push(String(addon));
  }
  const fallbackAlignments = [];
  const rawAligns = weaponItemDoc?.system?.alignments;
  if (rawAligns && typeof rawAligns === "object") {
    for (const [k, enabled] of Object.entries(rawAligns)) {
      if (enabled) fallbackAlignments.push(k);
    }
  }
  return {
    damageTypes: strike?.damageParts?.[0]?.damageTypes ?? [],
    enh: weaponEnhancement,
    bakedAttackEnh: Math.max(fallbackEffectiveEnh, weaponMasterwork || strike?.ammo?.masterwork ? 1 : 0),
    bakedDamageEnh: fallbackEffectiveEnh,
    externalEnhAttack: 0,
    externalEnhDamage: 0,
    masterwork: weaponMasterwork,
    materials: fallbackMaterials,
    alignments: fallbackAlignments,
    specialQualities: extractMagicModQualities(weaponItemDoc?.system),
    isNaturalAttack: strike?.category === "natural",
    attackerDrTraits: [],
    attackerAlignmentSubtypes: Array.isArray(strike?.attackerAlignmentSubtypes) ? strike.attackerAlignmentSubtypes : [],
    isMagical: weaponEnhancement >= 1,
  };
}

/**
 * Compute per-arrow DR bypass traits, enhancement bonus, and exact ledger deltas relative to
 * the baked strike preview (respecting launcher enh, masterwork, and external enhancement buffs).
 *
 * @param weaponSpec
 * @param strike
 * @param ammoMeta
 */
function resolveSlotAmmoBypass(weaponSpec, strike, ammoMeta) {
  const bakedAttackEnh = Number(weaponSpec.bakedAttackEnh ?? weaponSpec.enh ?? 0) || 0;
  const bakedDamageEnh = Number(weaponSpec.bakedDamageEnh ?? weaponSpec.enh ?? 0) || 0;
  const externalEnhAttack = Number(weaponSpec.externalEnhAttack ?? 0) || 0;
  const externalEnhDamage = Number(weaponSpec.externalEnhDamage ?? 0) || 0;
  const externalMagicEnh = Math.min(externalEnhAttack, externalEnhDamage);
  const isExternallyMagical = Boolean(weaponSpec.isMagical) || externalMagicEnh >= 1;
  const weaponIsMasterwork = Boolean(weaponSpec.masterwork);
  const ammoIsMasterwork = Boolean(ammoMeta?.masterwork || (Number(ammoMeta?.enh ?? 0) || 0) > 0);

  const ammoInput = {
    name: strike?.ammo?.name ?? "ammo",
    remaining: 1,
    ...(ammoMeta?.material ? { material: ammoMeta.material } : {}),
    ...(ammoMeta?.traits?.length > 0 ? { traits: [...ammoMeta.traits] } : {}),
    ...(ammoMeta?.enh > 0 ? { enh: ammoMeta.enh } : {}),
    ...(ammoIsMasterwork ? { masterwork: true } : {}),
  };
  const slotEnh = Math.max(Number(weaponSpec.enh ?? 0) || 0, Number(ammoMeta?.enh ?? 0) || 0);
  const { drBypassTraits: slotTraits, isActualAdamantine: slotAdam } = collectDrBypassTraits({
    ...weaponSpec,
    ammo: ammoInput,
    isMagical: slotEnh >= 1 || isExternallyMagical,
  });
  const slotIsMagical = slotEnh >= 1 || isExternallyMagical || slotTraits.includes("magic");
  const slotAtkEnh = Math.max(slotEnh, weaponIsMasterwork || ammoIsMasterwork ? 1 : 0, externalEnhAttack);
  const slotDmgEnh = Math.max(slotEnh, externalEnhDamage);
  const attackBonusDelta = slotAtkEnh - bakedAttackEnh;
  const damageBonusDelta = slotDmgEnh - bakedDamageEnh;
  return {
    isActualAdamantine: slotAdam,
    traits: slotTraits,
    enhancementBonus: slotEnh,
    isMagical: slotIsMagical,
    attackBonusDelta,
    damageBonusDelta,
  };
}

/**
 * Stable signature for detecting whether a ranged volley draws from distinct ammunition profiles.
 *
 * @param ammoMeta
 */
function computeAmmoMetaSignature(ammoMeta) {
  const mat = String(ammoMeta?.material ?? "").trim().toLowerCase();
  const enh = Number(ammoMeta?.enh ?? 0) || 0;
  const mw = ammoMeta?.masterwork || enh > 0 ? "1" : "0";
  const adam = ammoMeta?.isActualAdamantine === true ? "1" : "0";
  const traits = Array.isArray(ammoMeta?.traits)
    ? [...ammoMeta.traits].map((t) => String(t).trim().toLowerCase()).sort((a, b) => a.localeCompare(b)).join(",")
    : "";
  return `${mat}|${enh}|${mw}|${adam}|${traits}`;
}

/**
 * Execute a Strike attack (single, full, or combat maneuver), enforce melee reach blocking
 * when no target is selected and no enemy is nearby, validate/commit ammo AFTER chat creation,
 * record exact Foundry dice, resolve target defenses without leaking secret GM data into public
 * chat flags, respect Foundry v14 `core.messageMode` (including Blind GM Rolls), and show accurate feedback.
 *
 * @param root0
 * @param root0.actor
 * @param root0.strike
 * @param root0.mode
 * @param root0.attackIndex
 * @param root0.tactical
 * @param root0.formState
 * @param root0.activeStances
 * @param root0.isGM
 * @param root0.gmPrivacyMode
 */
export async function executeStrikeAttackRoll({
  actor,
  strike,
  mode = "full",
  attackIndex = 0,
  tactical,
  formState = {},
  activeStances = new Set(),
  isGM,
  gmPrivacyMode = false,
}) {
  // Master Spec v2.5 L2.5: enforce Nauseated (move-only) & Staggered (no full-round; restricted Charge ok)
  const actorStatuses = actor?.statuses instanceof Set ? actor.statuses : null;
  if (actorStatuses && actorStatuses.size > 0) {
    const requestedActionCategory = formState?.charge
      ? "charge"
      : (mode === "full" && (strike?.attacks?.length ?? 1) > 1 ? "full" : "standard");
    const condCheck = evaluateActionConditionRestrictions(actorStatuses, requestedActionCategory);
    if (!condCheck.allowed) {
      const preview = computeAttackDialogPreview({ strike, mode, attackIndex, tactical, formState, activeStances, actor, skipAmmoPlan: true });
      const warning = condCheck.message || "Action blocked by active condition.";
      ui?.notifications?.warn?.(warning);
      return {
        blocked: true,
        reason: condCheck.reason,
        warning,
        resolution: null,
        cardContext: null,
        persistedCardContext: null,
        preview,
        rolls: [],
        chatMessage: null,
      };
    }
  }

  // Zero-Wire-safe automatic Bane matching when caller has authoritative target visibility
  let effectiveStrike = strike;
  const canExposeTargetTypes = canExposeTargetCreatureTypes({
    targetToken: tactical?.targetToken ?? null,
    isGM,
    gmPrivacyMode,
  });
  const targetCreatureRollOptions = canExposeTargetTypes
    ? collectTargetCreatureRollOptions(tactical?.targetToken ?? null)
    : [];
  const sourceWeaponDoc = findStrikeSourceItem(actor, strike);
  const hasActiveBaneDamagePart = (candidate) => (candidate?.damageParts ?? []).some(
    (p) => p?.category !== "weapon-base" && /^bane$/i.test(String(p?.label ?? "").trim()),
  );
  if (
    canExposeTargetTypes
    && targetCreatureRollOptions.length > 0
    && strike?.category !== "maneuver"
    && mode !== "maneuver"
    && sourceWeaponDoc
    && !hasActiveBaneDamagePart(strike)
    && extractMagicModQualities(sourceWeaponDoc.system).some((q) => /\bbane\b/i.test(q))
  ) {
    const matchedGripOverrides = strike?.sourceItemId && strike.grip
      ? { [strike.sourceItemId]: strike.grip }
      : {};
    const matchedBundle = buildPipelineBundleFromActor(
      actor,
      activeStances,
      matchedGripOverrides,
      {},
      { targetToken: tactical.targetToken, isGM, gmPrivacyMode },
    );
    const matchedStrike = matchedBundle.unifiedStrikes.find((s) => s.id === strike.id)
      ?? matchedBundle.unifiedStrikes.find((s) => s.sourceItemId === strike.sourceItemId);
    if (matchedStrike && hasActiveBaneDamagePart(matchedStrike)) {
      effectiveStrike = matchedStrike;
    }
  }

  // Block melee attacks when no target was selected and no enemy is within legal melee reach
  if (tactical?.noMeleeEnemyInReach && !formState?.manualRangeOverride) {
    const preview = computeAttackDialogPreview({ strike: effectiveStrike, mode, attackIndex, tactical, formState, activeStances, actor, skipAmmoPlan: true });
    const warning = tactical.rangeMessage || "No enemy within melee reach — move closer to attack.";
    ui?.notifications?.warn?.(warning);
    return {
      blocked: true,
      reason: "no-melee-target-in-reach",
      warning,
      resolution: null,
      cardContext: null,
      persistedCardContext: null,
      preview,
      rolls: [],
      chatMessage: null,
    };
  }

  const preview = computeAttackDialogPreview({ strike: effectiveStrike, mode, attackIndex, tactical, formState, activeStances, actor, skipAmmoPlan: true });

  const isMelee = preview.isMelee;
  const isManeuver = effectiveStrike.category === "maneuver" || mode === "maneuver";
  const firearmRange = resolveFirearmRangeDecision({
    isFirearm: Boolean(effectiveStrike.isFirearm),
    firearmEra: effectiveStrike.firearmEra ?? null,
    distanceFt: tactical?.distanceFt ?? null,
    rangeIncrementFt: effectiveStrike.rangeIncrementFt ?? null,
  });
  const isTouch = effectiveStrike.isFirearm ? firearmRange.isFirearmTouch : Boolean(effectiveStrike.isTouch);
  const strikeRollOptions = [];
  if (effectiveStrike.isFirearm && firearmRange.isFirearmTouch) {
    strikeRollOptions.push("attack:firearm-touch");
  }
  else if (isTouch) {
    strikeRollOptions.push("attack:touch");
  }
  if (formState?.charge) strikeRollOptions.push("action:charge");
  else if (mode === "full" && (preview.previewChips?.length ?? 1) > 1) strikeRollOptions.push("action:full-attack");
  else strikeRollOptions.push("action:standard-attack");
  if (targetCreatureRollOptions.length > 0) {
    strikeRollOptions.push(...targetCreatureRollOptions);
  }

  let attackKind = isMelee ? "melee" : "ranged";
  if (isManeuver) attackKind = "maneuver";
  else if (isTouch) attackKind = isMelee ? "melee-touch" : "ranged-touch";

  const defenseKind = isManeuver ? "cmd" : (isTouch ? "touch" : "ac");
  const attackLedgerTarget = isMelee ? "melee" : "ranged";

  const bakedStrikeAtkTags = new Set(
    (effectiveStrike?.breakdown?.attackModifiers ?? []).map((m) => String(m?.sourceTag ?? "").trim().toLowerCase()),
  );
  const strikeFlankingBaked = bakedStrikeAtkTags.has("tactical:flanking") || bakedStrikeAtkTags.has("situation:flanking");
  const strikeHigherGroundBaked = bakedStrikeAtkTags.has("tactical:higher-ground") || bakedStrikeAtkTags.has("situation:high-ground");
  const strikeChargeBaked = bakedStrikeAtkTags.has("tactical:charge") || bakedStrikeAtkTags.has("situation:charge");

  const attackModifiers = [];
  if (preview.smiteAtkAdjust !== 0) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "untyped",
      value: preview.smiteAtkAdjust,
      sourceTag: "tactical:smite-non-evil-suppress",
      sourceLabel: "Smite Evil (Non-Evil Target)",
    });
  }
  if (preview.flankingActive && !strikeFlankingBaked) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "circumstance",
      value: preview.flankingBonus,
      sourceTag: "tactical:flanking",
      sourceLabel: preview.flankingIsOverride ? "Flanking (Manual)" : "Flanking (Auto)",
    });
  }
  if (isMelee && formState.higherGround && !strikeHigherGroundBaked) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "circumstance",
      value: 1,
      sourceTag: "tactical:higher-ground",
      sourceLabel: "Higher Ground",
    });
  }
  if (isMelee && formState.charge && !strikeChargeBaked) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "untyped",
      value: 2,
      sourceTag: "tactical:charge",
      sourceLabel: "Charge",
    });
  }
  if (formState.targetProne) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: isMelee ? "untyped" : "penalty",
      value: isMelee ? 4 : -4,
      sourceTag: "tactical:target-prone",
      sourceLabel: "Target Prone",
    });
  }
  if (!isMelee && formState.pointBlankShot && !formState.pbsAlreadyOnDock) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "untyped",
      value: 1,
      sourceTag: "feat:point-blank-shot",
      sourceLabel: "Point-Blank Shot",
    });
  }
  if (preview.rangePenalty !== 0) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: "penalty",
      value: preview.rangePenalty,
      sourceTag: "tactical:range-increment",
      sourceLabel: "Range Increment",
    });
  }
  const miscAtk = Number(formState.miscAttack ?? 0) || 0;
  if (miscAtk !== 0) {
    attackModifiers.push({
      target: attackLedgerTarget,
      bonusType: miscAtk < 0 ? "penalty" : "untyped",
      value: miscAtk,
      sourceTag: "dialog:misc-attack",
      sourceLabel: "Situational Misc",
    });
  }

  const firstBaseBonus = Number(preview.previewChips[0]?.bonus ?? 0);
  let slots = preview.previewChips.map((chip, idx) => ({
    label: mode === "full" && preview.previewChips.length > 1
      ? `Attack ${idx + 1}${chip.tag ? ` (${chip.tag})` : ""}`
      : (isManeuver ? effectiveStrike.label : `Attack${chip.tag ? ` (${chip.tag})` : ""}`),
    iterativePenalty: Number(chip.bonus ?? 0) - firstBaseBonus,
    isManyshot: Boolean(chip.manyshot),
    isHaste: chip.kind === "haste",
    isRapidShot: chip.kind === "rapid-shot",
    ...(chip.damageDelta ? { damageBonusDelta: chip.damageDelta } : {}),
  }));

  // Plan ammunition BEFORE rolling (Manyshot = 2 arrows, abundant = 0 debit); debit AFTER ChatMessage succeeds!
  const ammoPlan = planStrikeAmmunition(actor, effectiveStrike, slots);
  if (ammoPlan.blocked) {
    ui?.notifications?.warn?.(ammoPlan.warning);
    return { blocked: true, reason: "out-of-ammo", warning: ammoPlan.warning, resolution: null, cardContext: null, persistedCardContext: null, preview, rolls: [], chatMessage: null };
  }
  slots = ammoPlan.fittedSlots;

  // Plan daily item uses debit for finite-use combat feats/attacks (e.g. Alchemist Bomb, Hand of the Apprentice)
  const preRollSourceItem = findStrikeSourceItem(actor, effectiveStrike);
  let usesDebitPlan = null;
  if (
    preRollSourceItem
    && (preRollSourceItem.type === "feat" || preRollSourceItem.type === "attack")
    && preRollSourceItem.system?.uses?.per
    && Number(preRollSourceItem.system?.uses?.max ?? 0) > 0
    && typeof preRollSourceItem.system?.uses?.value === "number"
  ) {
    const availUses = Math.max(0, Math.floor(preRollSourceItem.system.uses.value));
    if (availUses <= 0) {
      const warning = `${effectiveStrike.label} has 0 uses remaining.`;
      ui?.notifications?.warn?.(warning);
      return { blocked: true, reason: "out-of-uses", warning, resolution: null, cardContext: null, persistedCardContext: null, preview, rolls: [], chatMessage: null };
    }
    if (slots.length > availUses) {
      slots = slots.slice(0, availUses);
    }
    const costUses = slots.length;
    usesDebitPlan = {
      item: preRollSourceItem,
      cost: costUses,
      commit: async () => {
        const liveVal = Math.max(0, Math.floor(Number(preRollSourceItem.system?.uses?.value ?? availUses)));
        const nextVal = Math.max(0, liveVal - costUses);
        if (typeof preRollSourceItem.update === "function") {
          await preRollSourceItem.update({ "system.uses.value": nextVal });
        }
        else if (typeof actor?.updateEmbeddedDocuments === "function" && preRollSourceItem.id) {
          await actor.updateEmbeddedDocuments("Item", [{ _id: preRollSourceItem.id, "system.uses.value": nextVal }]);
        }
      },
    };
  }

  // Combat Maneuvers deal NO HP damage; forward Merciful (`nonlethal`) and Burst (`scaleWithCritMultiplier`) via shared converter
  const rawStrikeParts = effectiveStrike.damageParts ?? [];
  const damageInstances = isManeuver
    ? []
    : strikeDamagePartsToInstances(rawStrikeParts).map((inst, idx) => {
        const srcPart = rawStrikeParts[idx];
        const hasExplicitType = Array.isArray(srcPart?.damageTypes) && srcPart.damageTypes.length > 0;
        const adjustedFlat = Number(inst.flatBonus ?? 0) + (idx === 0 ? preview.situationalDamageDelta : 0);
        const formula = inst.formula || (adjustedFlat === 0 ? "1d6" : undefined);
        const nextInst = {
          ...inst,
          label: inst.label || effectiveStrike.label,
          damageType: hasExplicitType ? inst.damageType : "slashing",
          category: inst.category ?? "weapon-base",
          ...(formula ? { formula } : {}),
        };
        if (adjustedFlat === 0) {
          delete nextInst.flatBonus;
        }
        else {
          nextInst.flatBonus = adjustedFlat;
        }
        return nextInst;
      });

  // Only pass player-selected or attacker-condition (e.g. blinded 50%) overrides into target profile & GM replay (never store secret target stats!)
  const targetOverrides = {
    cover: preview.coverKey,
    targetProne: Boolean(formState.targetProne),
    ...(formState.concealmentTouched || (isActorBlinded(actor) && preview.concealmentPercent > 0)
      ? { concealmentOverride: preview.concealmentPercent }
      : {}),
  };

  // Suppress targeted resolution for known illegal reach/range unless Manual Range Override is enabled
  const rawTargetProfile = tactical?.targetToken && !preview.suppressTargetedHit
    ? buildTargetCombatProfile(tactical.targetToken, {
        ...targetOverrides,
        concealmentPercent: preview.concealmentPercent,
      })
    : null;
  // Attach authoritative target alignment tags onto targetProfile.rollOptions (never public actionInput!)
  // so Holy/Unholy/Axiomatic/Anarchic resolve accurately without leaking alignment to players!
  const targetAlignOpts = rawTargetProfile?.alignment
    ? collectTargetAlignmentRollOptions(rawTargetProfile.alignment)
    : [];
  const targetProfile = rawTargetProfile && targetAlignOpts.length > 0
    ? {
        ...rawTargetProfile,
        rollOptions: [...(rawTargetProfile.rollOptions ?? []), ...targetAlignOpts],
      }
    : rawTargetProfile;

  const clusteredShots = !isMelee && !isManeuver && mode === "full" && slots.length > 1
    && Boolean(effectiveStrike.clusteredShots || actorHasFeatOrFeature(actor, /clustered\s+shots/i));

  const weaponItemDoc = findStrikeSourceItem(actor, effectiveStrike);
  const rawMaterial = typeof weaponItemDoc?.system?.material?.normal === "object"
    ? weaponItemDoc.system.material.normal?.value
    : weaponItemDoc?.system?.material?.normal;
  const weaponEnhancement = Number(weaponItemDoc?.system?.enh ?? 0) || 0;
  const isMagicalStrike = weaponEnhancement >= 1
    || Boolean(effectiveStrike.weaponBypassSpec?.isMagical)
    || Boolean((effectiveStrike.drBypassTraits ?? []).includes("magic"));

  // For projectile weapons with per-slot ammo tracking, delegate EVERY drawn arrow to the canonical
  // `collectDrBypassTraits` from `strike-factory.ts` (preserving `holy`, `mithral`, `coldIron` addons,
  // `attackerDrTraits`, and CRB p. 468 launcher adamantine exclusion!).
  let volleyTraits = effectiveStrike.drBypassTraits ?? [];
  let volleyEnhancement = weaponEnhancement;
  let volleyIsMagical = isMagicalStrike;
  let isActualAdamantine = typeof effectiveStrike.isActualAdamantine === "boolean"
    ? effectiveStrike.isActualAdamantine
    : (!effectiveStrike.ammo && String(rawMaterial ?? "").toLowerCase() === "adamantine");
  if (ammoPlan.hasPerSlotAmmo) {
    const weaponSpec = resolveStrikeWeaponBypassSpec(effectiveStrike, weaponItemDoc);

    const allDrawnArrowBypasses = [];
    slots = slots.map((rawSlot) => {
      const { ammoMeta, manyshotSecondaryAmmoMeta, ...baseSlot } = rawSlot;
      const primaryBypass = resolveSlotAmmoBypass(weaponSpec, effectiveStrike, ammoMeta);
      allDrawnArrowBypasses.push(primaryBypass);
      const secondaryBypass = rawSlot.isManyshot
        ? resolveSlotAmmoBypass(weaponSpec, effectiveStrike, manyshotSecondaryAmmoMeta ?? ammoMeta)
        : null;
      if (secondaryBypass) {
        allDrawnArrowBypasses.push(secondaryBypass);
      }
      return {
        ...baseSlot,
        ...(primaryBypass.attackBonusDelta === 0 ? {} : { extraModifier: (baseSlot.extraModifier ?? 0) + primaryBypass.attackBonusDelta }),
        ...(primaryBypass.damageBonusDelta === 0 ? {} : { damageBonusDelta: primaryBypass.damageBonusDelta }),
        isActualAdamantine: primaryBypass.isActualAdamantine,
        traits: primaryBypass.traits,
        enhancementBonus: primaryBypass.enhancementBonus,
        isMagical: primaryBypass.isMagical,
        ...(secondaryBypass
          ? {
              manyshotSecondaryDamageBonusDelta: secondaryBypass.damageBonusDelta,
              manyshotSecondaryIsActualAdamantine: secondaryBypass.isActualAdamantine,
              manyshotSecondaryTraits: secondaryBypass.traits,
              manyshotSecondaryEnhancementBonus: secondaryBypass.enhancementBonus,
              manyshotSecondaryIsMagical: secondaryBypass.isMagical,
            }
          : {}),
      };
    });

    // Volley-level bypass (fallback when Clustered Shots has no per-hit overrides) takes strict intersection across all drawn arrows.
    if (allDrawnArrowBypasses.length > 0) {
      volleyTraits = allDrawnArrowBypasses[0].traits.filter((trait) =>
        allDrawnArrowBypasses.every((b) => b.traits.includes(trait)),
      );
      volleyEnhancement = Math.min(...allDrawnArrowBypasses.map((b) => b.enhancementBonus));
      isActualAdamantine = allDrawnArrowBypasses.every((b) => b.isActualAdamantine === true);
      volleyIsMagical = allDrawnArrowBypasses.every((b) => b.isMagical === true);
    }
  }

  const selfBacklashFormula = typeof effectiveStrike.selfBacklashFormula === "string" && effectiveStrike.selfBacklashFormula.trim()
    ? effectiveStrike.selfBacklashFormula.trim()
    : undefined;
  const isIncorporealAttack = isActorOrStrikeIncorporeal(actor, effectiveStrike);
  const attackerAlignmentSubtypes = Array.isArray(effectiveStrike.attackerAlignmentSubtypes) && effectiveStrike.attackerAlignmentSubtypes.length > 0
    ? effectiveStrike.attackerAlignmentSubtypes
    : extractActorAlignmentSubtypes(actor);
  const firearmActionSpec = effectiveStrike.firearmSpec
    ? {
        era: effectiveStrike.firearmSpec.era,
        baseMisfire: effectiveStrike.firearmSpec.baseMisfire,
        broken: Boolean(effectiveStrike.firearmSpec.broken),
        alchemicalCartridge: Boolean(effectiveStrike.firearmSpec.alchemicalCartridge),
        isScatter: Boolean(effectiveStrike.firearmSpec.isScatter),
        scatterConeFt: effectiveStrike.firearmSpec.scatterConeFt ?? null,
        explosionFormula: effectiveStrike.damageParts?.[0]?.dice ?? "1d8",
      }
    : null;
  const splashActionSpec = effectiveStrike.splashSpec
    ? {
        splashDamage: effectiveStrike.splashSpec.splashDamage,
        splashDamageType: effectiveStrike.splashSpec.splashDamageType,
        saveDc: effectiveStrike.splashSpec.saveDc ?? null,
        radiusFt: effectiveStrike.splashSpec.radiusFt,
        rangeIncrementsThrown: (tactical?.distanceFt && effectiveStrike.rangeIncrementFt)
          ? Math.max(1, Math.ceil(tactical.distanceFt / effectiveStrike.rangeIncrementFt))
          : 1,
      }
    : null;
  let effectiveCleaveMode = effectiveStrike.cleaveMode ?? null;
  if (!effectiveCleaveMode && isMelee && mode === "single") {
    if (activeStances?.has?.("self:mode:great-cleave")) effectiveCleaveMode = "great-cleave";
    else if (activeStances?.has?.("self:mode:cleave")) effectiveCleaveMode = "cleave";
  }

  const publicActionInput = {
    actionName: `${effectiveStrike.label}${mode === "full" && slots.length > 1 ? " (Full Attack)" : ""}`,
    attackerName: String(actor?.name ?? "Attacker"),
    attackerImg: effectiveStrike.img ?? actor?.img,
    attackKind,
    ...(isManeuver && effectiveStrike.maneuverId ? { maneuverType: effectiveStrike.maneuverId } : {}),
    defenseKind,
    weaponGrip: effectiveStrike.grip,
    baseAttackBonus: firstBaseBonus,
    fullAttack: mode === "full" && slots.length > 1,
    attacks: slots,
    critThreatMin: isManeuver ? 20 : (effectiveStrike.critThreatMin ?? 20),
    critMultiplier: effectiveStrike.critMultiplier ?? 2,
    critConfirmBonus: effectiveStrike.critConfirmBonus ?? 0,
    damageInstances,
    traits: volleyTraits,
    ...(volleyEnhancement > 0 ? { enhancementBonus: volleyEnhancement } : {}),
    isActualAdamantine,
    isNaturalAttack: effectiveStrike.category === "natural",
    ...(effectiveStrike.weaponBypassSpec?.attackerDrTraits?.length > 0
      ? { attackerDrTraits: effectiveStrike.weaponBypassSpec.attackerDrTraits }
      : {}),
    ...(attackerAlignmentSubtypes.length > 0 ? { attackerAlignmentSubtypes } : {}),
    isMagical: volleyIsMagical,
    ...(effectiveStrike.isSplash ? { isAreaEffect: true, isSplash: true } : {}),
    ...(firearmActionSpec ? { firearmSpec: firearmActionSpec } : {}),
    ...(splashActionSpec ? { splashSpec: splashActionSpec } : {}),
    ...(effectiveCleaveMode ? { cleaveMode: effectiveCleaveMode } : {}),
    ...(Array.isArray(effectiveStrike.onHitConditions) && effectiveStrike.onHitConditions.length > 0
      ? { onHitConditions: effectiveStrike.onHitConditions }
      : {}),
    ...(Array.isArray(effectiveStrike.onCritConditions) && effectiveStrike.onCritConditions.length > 0
      ? { onCritConditions: effectiveStrike.onCritConditions }
      : {}),
    ...(selfBacklashFormula ? { selfBacklashFormula } : {}),
    ...(effectiveStrike.ignoresArmorAndShieldAC ? { ignoresArmorAndShieldAC: true } : {}),
    ...(effectiveStrike.cannotHarmConstructsOrUndead ? { cannotHarmConstructsOrUndead: true } : {}),
    ...(effectiveStrike.ignoresDR && !(activeStances?.has?.("self:mode:smite-evil") && tactical?.targetIsEvil === false) ? { ignoresDR: true } : {}),
    ...(isIncorporealAttack ? { isIncorporealAttack: true } : {}),
    attackModifiers,
    rollOptions: strikeRollOptions,
    ...(clusteredShots ? { toggles: { clusteredShots: true } } : {}),
  };

  const { rng, recorded, recordedValues } = createRecordingCombatRng();
  const observerSenses = extractObserverSensesFromActor(actor);
  const targetSenseState = tactical?.targetToken ? extractTargetSenseStateFromToken(tactical.targetToken) : null;
  const umrHooks = extractActorCombatUmrHooks(actor, effectiveStrike, targetProfile, Boolean(formState.charge));
  const resolution = resolveAction({
    ...publicActionInput,
    target: targetProfile,
    attackerBlind: isActorBlinded(actor),
    observerSenses,
    targetDistanceFt: tactical?.distanceFt ?? null,
    ...(targetSenseState ? { targetSenseState } : {}),
    ...(umrHooks ? { umrHooks } : {}),
    gmPrivacyMode,
    rng,
  });
  const rolls = await buildExactFoundryRolls(recorded);

  const persistedIsGM = gmPrivacyMode ? false : Boolean(isGM ?? (typeof game !== "undefined" && game.user?.isGM));
  const viewerIsGM = Boolean(isGM ?? (typeof game !== "undefined" && game.user?.isGM));
  // Persisted public chat HTML/flags MUST evaluate public audience privacy (ignoring current-user GM ownership!)
  const persistedTargetName = targetProfile
    ? getViewerSafeTokenName(tactical?.targetToken, false, "Target", { publicAudience: true })
    : null;
  const viewerTargetName = targetProfile
    ? getViewerSafeTokenName(tactical?.targetToken, viewerIsGM, "Target")
    : null;

  const tacticalBanner = tactical && !tactical.inRange && tactical.rangeMessage
    ? { severity: "warning", message: tactical.rangeMessage }
    : null;
  const persistedBannerMessage = tactical?.publicRangeMessage ?? tactical?.rangeMessage ?? null;
  const persistedTacticalBanner = tactical && !tactical.inRange && persistedBannerMessage
    ? {
        severity: "warning",
        message: persistedBannerMessage,
        ...(tactical.rangeMessageTemplate ? { template: tactical.rangeMessageTemplate } : {}),
      }
    : null;

  const gmTacticalTags = [...preview.modifierTags];
  const persistedTacticalTags = [...preview.modifierTags];
  if (tactical?.autoTargeted && targetProfile) {
    gmTacticalTags.unshift(`Auto-Target: ${targetProfile.name}`);
    persistedTacticalTags.unshift(`Auto-Target: ${persistedTargetName}`);
  }
  if (tactical && !tactical.inRange) {
    if (tactical.distanceFt !== null) {
      gmTacticalTags.unshift(`Out of Reach (${tactical.distanceFt} ft.)`);
    }
    const pubDist = tactical.publicDistanceFt === undefined ? tactical.distanceFt : tactical.publicDistanceFt;
    if (pubDist !== null) {
      persistedTacticalTags.unshift(`Out of Reach (${pubDist} ft.)`);
    }
  }
  if (preview.suppressTargetedHit) {
    gmTacticalTags.push("Untargeted (Out of Range)");
    persistedTacticalTags.push("Untargeted (Out of Range)");
  }
  else if (formState.manualRangeOverride) {
    gmTacticalTags.push("Manual Range Override");
    persistedTacticalTags.push("Manual Range Override");
  }

  const targetHasPlayerOwner = Boolean(targetProfile && tactical?.targetToken?.actor?.hasPlayerOwner);
  const viewerOwnsTarget = Boolean(targetProfile && tactical?.targetToken?.actor?.isOwner === true);

  const persistedCardContext = buildAttackChatCardContext(resolution, {
    isGM: persistedIsGM,
    targetOwnedByViewer: targetHasPlayerOwner,
    targetTokenUuid: targetProfile ? (tactical?.targetTokenUuid ?? null) : null,
    targetNameOverride: persistedTargetName,
    tacticalBanner: persistedTacticalBanner,
    tacticalTags: persistedTacticalTags,
  });
  const cardContext = buildAttackChatCardContext(resolution, {
    isGM: viewerIsGM,
    targetOwnedByViewer: viewerOwnsTarget,
    targetTokenUuid: targetProfile ? (tactical?.targetTokenUuid ?? null) : null,
    targetNameOverride: viewerTargetName,
    tacticalBanner: viewerIsGM ? tacticalBanner : persistedTacticalBanner,
    tacticalTags: viewerIsGM ? gmTacticalTags : persistedTacticalTags,
  });

  // Collect attacker's raw rolled damage instances per attack (primary + Manyshot secondary with separate hitGroup + Clustered Shots!)
  // Project strictly attacker-side fields from full `auditLines` so `category` and `isPrecision` are preserved with ZERO target-defense leaks!
  const primaryTypes = effectiveStrike.damageParts?.[0]?.damageTypes ?? [];
  const primaryBaseType = String(primaryTypes[0] ?? "").toLowerCase();
  const primarySecondaryTypes = primaryTypes.slice(1);

  const mapAuditLineToInstance = (line, hitGroup = 0, overrides = null) => {
    const lineDmgType = String(line.damageType ?? "").toLowerCase();
    const isPrecisionLine = Boolean(line.isPrecision || line.category === "precision" || lineDmgType === "precision");
    const isNonPhysicalEnergy = ["fire", "cold", "electricity", "acid", "sonic", "force", "bleed"].includes(lineDmgType);
    const isWeaponPhysicalLine = !isNonPhysicalEnergy && (
      line.category === "weapon-base"
      || line.category === "vital-strike"
      || (primaryBaseType.length > 0 && lineDmgType === primaryBaseType)
    );
    let secondaryDamageTypes = [];
    if (Array.isArray(line.secondaryDamageTypes) && line.secondaryDamageTypes.length > 0) {
      secondaryDamageTypes = [...line.secondaryDamageTypes];
    }
    else if (isPrecisionLine && !isNonPhysicalEnergy) {
      secondaryDamageTypes = primaryTypes.filter((t) => String(t).toLowerCase() !== lineDmgType);
    }
    else if (isWeaponPhysicalLine && primarySecondaryTypes.length > 0) {
      secondaryDamageTypes = [...primarySecondaryTypes];
    }
    const instTraits = Array.isArray(line.hitTraits)
      ? line.hitTraits
      : (overrides?.traits ?? volleyTraits);
    const instEnh = typeof line.hitEnhancementBonus === "number"
      ? line.hitEnhancementBonus
      : (overrides?.enhancementBonus ?? volleyEnhancement);
    const instActualAdamantine = typeof line.hitIsActualAdamantine === "boolean"
      ? line.hitIsActualAdamantine
      : (typeof overrides?.isActualAdamantine === "boolean" ? overrides.isActualAdamantine : isActualAdamantine);
    const instMagical = typeof line.hitIsMagical === "boolean"
      ? line.hitIsMagical
      : (typeof overrides?.isMagical === "boolean" ? overrides.isMagical : volleyIsMagical);
    return {
      label: line.label,
      damageType: line.damageType,
      ...(secondaryDamageTypes.length > 0 ? { secondaryDamageTypes } : {}),
      ...(isPrecisionLine ? { isPrecision: true } : {}),
      amount: line.rawAmount,
      traits: instTraits,
      ...(instEnh > 0 ? { enhancementBonus: instEnh } : {}),
      isActualAdamantine: instActualAdamantine,
      isMagical: instMagical,
      ...(isMelee ? {} : { isRanged: true }),
      ...(line.isCritBonus ? { isCritBonus: true } : {}),
      ...(line.nonlethal ? { nonlethal: true } : {}),
      ...(typeof line.partGhostTouch === "boolean" ? { partGhostTouch: line.partGhostTouch } : {}),
      ...(typeof line.partMagical === "boolean" ? { partMagical: line.partMagical } : {}),
      ...(hitGroup > 0 ? { hitGroup } : {}),
    };
  };
  const rawDamageInstancesByAttack = {};
  for (const atk of resolution.attacks) {
    const slotMeta = slots[atk.index] ?? null;
    const primaryOverrides = slotMeta && typeof slotMeta.isActualAdamantine === "boolean"
      ? {
          traits: slotMeta.traits,
          enhancementBonus: slotMeta.enhancementBonus ?? 0,
          isActualAdamantine: slotMeta.isActualAdamantine,
          isMagical: slotMeta.isMagical,
        }
      : null;
    const secondaryOverrides = slotMeta && typeof slotMeta.manyshotSecondaryIsActualAdamantine === "boolean"
      ? {
          traits: slotMeta.manyshotSecondaryTraits ?? slotMeta.traits,
          enhancementBonus: slotMeta.manyshotSecondaryEnhancementBonus ?? slotMeta.enhancementBonus ?? 0,
          isActualAdamantine: slotMeta.manyshotSecondaryIsActualAdamantine,
          isMagical: slotMeta.manyshotSecondaryIsMagical ?? slotMeta.isMagical,
        }
      : primaryOverrides;
    const rawPrimaryLines = atk.damage?.auditLines ?? atk.damage?.playerView?.auditLines ?? [];
    const rawSecondaryLines = atk.manyshotSecondaryDamage?.auditLines ?? atk.manyshotSecondaryDamage?.playerView?.auditLines ?? [];
    const primaryParts = rawPrimaryLines.map((line) => mapAuditLineToInstance(line, 0, primaryOverrides));
    // Non-clustered Manyshot applies DR/ER separately to each arrow (CRB p. 130) via distinct `hitGroup: 1`!
    const secondaryParts = rawSecondaryLines.map((line) => mapAuditLineToInstance(line, 1, secondaryOverrides));
    const combined = [...primaryParts, ...secondaryParts];
    if (combined.length > 0) {
      rawDamageInstancesByAttack[String(atk.index)] = combined;
    }
  }
  if (
    resolution.clusteredShotsApplied
    && (resolution.clusteredDamage?.auditLines?.length || resolution.clusteredDamage?.playerView?.auditLines?.length)
  ) {
    // Intersect DR bypass traits strictly across arrows that ACTUALLY HIT (matching action-resolver.ts 1:1!)
    const hittingBypasses = [];
    for (const atk of resolution.attacks) {
      if (atk.hitStatus !== "hit" && atk.hitStatus !== "critical-hit") continue;
      const slotMeta = slots[atk.index] ?? null;
      if (slotMeta && typeof slotMeta.isActualAdamantine === "boolean") {
        hittingBypasses.push({
          traits: slotMeta.traits ?? volleyTraits,
          enhancementBonus: slotMeta.enhancementBonus ?? 0,
          isActualAdamantine: slotMeta.isActualAdamantine,
          isMagical: Boolean(slotMeta.isMagical),
        });
        if (atk.isManyshot) {
          hittingBypasses.push({
            traits: slotMeta.manyshotSecondaryTraits ?? slotMeta.traits ?? volleyTraits,
            enhancementBonus: slotMeta.manyshotSecondaryEnhancementBonus ?? slotMeta.enhancementBonus ?? 0,
            isActualAdamantine: slotMeta.manyshotSecondaryIsActualAdamantine ?? slotMeta.isActualAdamantine,
            isMagical: Boolean(slotMeta.manyshotSecondaryIsMagical ?? slotMeta.isMagical),
          });
        }
      }
    }
    const clusteredOverrides = hittingBypasses.length > 0
      ? {
          traits: hittingBypasses[0].traits.filter((t) => hittingBypasses.every((b) => b.traits.includes(t))),
          enhancementBonus: Math.min(...hittingBypasses.map((b) => b.enhancementBonus)),
          isActualAdamantine: hittingBypasses.every((b) => b.isActualAdamantine === true),
          isMagical: hittingBypasses.every((b) => b.isMagical === true),
        }
      : null;
    // Clustered Shots pools physical DR in hitGroup 0 while keeping each arrow's energy/non-physical part in its own hitGroup (emitted by damage-pipeline.ts).
    const clusteredParts = resolution.clusteredDamage.auditLines ?? resolution.clusteredDamage.playerView.auditLines;
    rawDamageInstancesByAttack.clustered = clusteredParts.map((line) => mapAuditLineToInstance(line, Number(line.hitGroup ?? 0), clusteredOverrides));
  }

  const { mode: messageMode, isBlind } = resolveFoundryMessageMode();
  const isBlindForViewer = isBlind && !viewerIsGM;

  let chatMessage = null;
  const renderTpl = globalThis.foundry?.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
  const expectsChat = typeof renderTpl === "function" && typeof ChatMessage !== "undefined";
  if (expectsChat) {
    const html = await renderTpl(ATTACK_CARD_TEMPLATE, persistedCardContext);
    const speaker = typeof ChatMessage.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor }) : { alias: actor?.name };

    // CRITICAL PRIVACY INVARIANT: When `gmPrivacyMode` is enabled, NEVER store unredacted `resolution`
    // (which contains targetDefenseValue, margin, DR/ER/DI/DV) in public ChatMessage flags!
    // Also redact hidden-displayName target names from public flags even when gmPrivacyMode is false!
    const publicSafeResolution = targetProfile && persistedTargetName !== resolution.targetName
      ? { ...resolution, targetName: persistedTargetName }
      : resolution;
    const isNpcAttacker = actor?.hasPlayerOwner === false || actor?.type === "npc";
    const publicRawDamageInstances = sanitizeRawDamageInstancesForPublicFlags(
      rawDamageInstancesByAttack,
      isNpcAttacker,
      gmPrivacyMode,
    );
    const pf1NextFlags = {
      type: "strike-attack",
      gmPrivacyMode: Boolean(gmPrivacyMode),
      attackerActorUuid: actor?.uuid ?? (actor?.id ? `Actor.${actor.id}` : null),
      ...(viewerIsGM ? { authoringGmSessionId: getLocalGmSessionId({ game: typeof game === "undefined" ? undefined : game }) } : {}),
      strikeId: strike.id,
      targetTokenId: targetProfile ? (tactical?.targetTokenId ?? null) : null,
      targetTokenUuid: targetProfile ? (tactical?.targetTokenUuid ?? null) : null,
      ...(!targetProfile && persistedTacticalBanner?.template && (tactical?.targetTokenId || tactical?.targetTokenUuid)
        ? {
            bannerTargetTokenId: tactical?.targetTokenId ?? null,
            bannerTargetTokenUuid: tactical?.targetTokenUuid ?? null,
          }
        : {}),
      outOfReach: Boolean(tactical && !tactical.inRange),
      flankingActive: preview.flankingActive,
      flankingOverride: preview.flankingIsOverride,
      tacticalBanner: persistedTacticalBanner,
      tacticalTags: [...(persistedCardContext.tacticalTags ?? [])],
      rawDamageInstancesByAttack: publicRawDamageInstances,
      ...(ammoPlan.commit ? { ammoCommitPending: true, ammoCommitPendingAt: Date.now() } : {}),
      ...(gmPrivacyMode
        ? buildPublicGmReplayFlags({
            gmPrivacyMode,
            viewerIsGM,
            publicActionInput,
            recordedAttacks: resolution.recordedAttacks ?? [],
            recordedValues,
            hadTarget: Boolean(targetProfile),
          })
        : { resolution: publicSafeResolution }),
    };

    const msgData = {
      speaker,
      content: html,
      rolls,
      flags: { "pf1-next": pf1NextFlags },
    };
    applyFoundryMessageMode(msgData, messageMode);
    chatMessage = await ChatMessage.create(msgData);
    // For GM-authored rolls, freeze AND persist the exact attack-time snapshot immediately at creation!
    if (viewerIsGM && chatMessage?.id) {
      cacheGmAttackSnapshot(
        String(chatMessage.id),
        resolution,
        gmTacticalTags,
        {
          systemId: "pf1-next",
          game: typeof game === "undefined" ? undefined : game,
          ChatMessage,
        },
        tacticalBanner,
      );
    }
  }

  // Commit ammunition debit ONLY after ChatMessage creation succeeds.
  // While debit is in flight, `ammoCommitPending: true` keeps Apply buttons inert so damage can never
  // be applied before debit finishes. Once debit succeeds, clear `ammoCommitPending` (retrying once on
  // transient failure); if debit fails, roll back the posted attack card and any GM snapshot!
  const persistAmmoStatusFlags = async (msg, patch) => {
    if (!msg) return true;
    const attemptUpdate = async () => {
      if (typeof msg.update === "function") {
        await msg.update(patch);
        return true;
      }
      if (typeof msg.setFlag === "function") {
        for (const [k, v] of Object.entries(patch)) {
          const shortKey = k.replace(/^flags\.pf1-next\./, "");
          await msg.setFlag("pf1-next", shortKey, v);
        }
        return true;
      }
      return false;
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const persisted = await attemptUpdate();
        if (persisted) return true;
      }
      catch {
        // Retry once via setFlag fallback if update failed
        if (attempt === 0 && typeof msg.setFlag === "function" && typeof msg.update === "function") {
          try {
            for (const [k, v] of Object.entries(patch)) {
              const shortKey = k.replace(/^flags\.pf1-next\./, "");
              await msg.setFlag("pf1-next", shortKey, v);
            }
            return true;
          }
          catch {
            // Fall through to retry / terminal warning
          }
        }
      }
    }
    if (msg.flags?.["pf1-next"]) {
      for (const [k, v] of Object.entries(patch)) {
        const shortKey = k.replace(/^flags\.pf1-next\./, "");
        msg.flags["pf1-next"][shortKey] = v;
      }
    }
    return false;
  };

  if (usesDebitPlan && (!expectsChat || chatMessage)) {
    try {
      await usesDebitPlan.commit();
    }
    catch {
      // Non-fatal fallback if item update fails in partial mock
    }
  }

  if (ammoPlan.commit && (!expectsChat || chatMessage)) {
    try {
      await ammoPlan.commit();
      if (chatMessage) {
        const synced = await persistAmmoStatusFlags(chatMessage, {
          "flags.pf1-next.ammoCommitPending": false,
        });
        if (!synced && (typeof chatMessage.update === "function" || typeof chatMessage.setFlag === "function")) {
          ui?.notifications?.warn?.(
            `${strike.label}: ammunition was debited, but the chat card status could not sync for other viewers. GM may override Apply after 30s.`,
          );
        }
      }
    }
    catch (ammoErr) {
      console.error("pf1-next | Ammunition debit failed after chat creation; rolling back attack card:", ammoErr);
      if (chatMessage?.id) {
        await discardGmAttackSnapshot(String(chatMessage.id), {
          systemId: "pf1-next",
          game: typeof game === "undefined" ? undefined : game,
          ChatMessage: typeof ChatMessage === "undefined" ? undefined : ChatMessage,
        });
      }
      let cardDeleted = false;
      if (chatMessage && typeof chatMessage.delete === "function") {
        try {
          await chatMessage.delete();
          cardDeleted = true;
        }
        catch (delErr) {
          console.error("pf1-next | Could not delete orphaned attack card after ammo failure:", delErr);
        }
      }
      let failSynced = true;
      if (!cardDeleted && chatMessage) {
        failSynced = await persistAmmoStatusFlags(chatMessage, {
          "flags.pf1-next.ammoCommitPending": false,
          "flags.pf1-next.ammoCommitFailed": true,
        });
      }
      const syncSuffix = !cardDeleted && !failSynced
        ? " Could not update the chat card for other viewers."
        : "";
      const warning = `${strike.label}: could not debit ammunition (${ammoErr?.message ?? "write failed"}). Attack cancelled.${syncSuffix}`;
      ui?.notifications?.warn?.(warning);
      return {
        blocked: true,
        reason: "ammo-commit-failed",
        warning,
        resolution: null,
        cardContext: null,
        persistedCardContext: null,
        preview,
        rolls: [],
        chatMessage: null,
      };
    }
  }
  if (ammoPlan.warning && (!expectsChat || chatMessage)) {
    ui?.notifications?.warn?.(ammoPlan.warning);
  }

  // UC pp. 136-137: Commit firearm broken / explosion state on misfire after chat creation!
  if ((resolution.firearmBecameBroken || resolution.firearmExploded) && weaponItemDoc && (!expectsChat || chatMessage)) {
    try {
      if (typeof weaponItemDoc.update === "function") {
        await weaponItemDoc.update({
          "system.broken": true,
          ...(resolution.firearmExploded ? { "system.hp.value": 0 } : {}),
        });
      }
    }
    catch (misfireErr) {
      console.error("pf1-next | Could not commit firearm misfire state:", misfireErr);
    }
    if (resolution.firearmExploded) {
      ui?.notifications?.warn?.(`${effectiveStrike.label} MISFIRED WHILE BROKEN AND EXPLODED (Ref DC 12 half, 5-ft burst)!`);
    }
    else {
      ui?.notifications?.warn?.(`${effectiveStrike.label} misfired and gained the Broken condition.`);
    }
  }

  // CRB pp. 120, 125: Auto-apply the 1-round Cleave (−2 AC until start of next turn) buff on the attacker!
  if (effectiveCleaveMode && actor && (!expectsChat || chatMessage)) {
    try {
      const cleaveDuration = { value: "1", units: "round", end: "turnStart" };
      const existingCleaveBuff = Array.from(actor.items ?? []).find(
        (i) => i.type === "buff" && (i.flags?.["pf1-next"]?.autoCleavePenalty === true || i.system?.tag === "pf1-next-cleave-ac-penalty"),
      );
      if (existingCleaveBuff && typeof existingCleaveBuff.update === "function") {
        await existingCleaveBuff.update(
          { "system.active": true, "system.duration": cleaveDuration },
          { pf1NextRefreshDuration: true },
        );
      }
      else if (typeof actor.createEmbeddedDocuments === "function") {
        await actor.createEmbeddedDocuments("Item", [{
          name: "Cleave (−2 AC)",
          type: "buff",
          img: "icons/svg/sword.svg",
          system: {
            subType: "temp",
            active: true,
            tag: "pf1-next-cleave-ac-penalty",
            duration: cleaveDuration,
            changes: {
              clvacpen: {
                _id: "clvacpen",
                formula: "-2",
                target: "ac",
                type: "untyped",
              },
            },
          },
          flags: {
            "pf1-next": { autoCleavePenalty: true },
          },
        }]);
      }
    }
    catch (cleaveErr) {
      console.error("pf1-next | Could not auto-apply Cleave −2 AC buff:", cleaveErr);
    }
  }

  // PF1e CRB p. 198: Auto-apply the 1-round Charge (−2 AC until start of next turn) buff on the attacker!
  if (isMelee && formState.charge && actor && (!expectsChat || chatMessage)) {
    try {
      const worldTime = typeof game !== "undefined" && Number.isFinite(game.time?.worldTime)
        ? game.time.worldTime
        : undefined;
      const chargeDuration = {
        value: "1",
        units: "round",
        end: "turnStart",
      };
      const existingChargeBuff = Array.from(actor.items ?? []).find(
        (i) => i.type === "buff" && (i.flags?.["pf1-next"]?.autoChargePenalty === true || i.system?.tag === "pf1-next-charge-ac-penalty"),
      );
      if (existingChargeBuff && typeof existingChargeBuff.update === "function") {
        await existingChargeBuff.update(
          {
            "system.active": true,
            "system.duration": chargeDuration,
          },
          { pf1NextRefreshDuration: true },
        );
        // Ensure live tracker ActiveEffect resets its start clock even in mocks that bypass BuffModel#_updateTrackingEffect
        const tracker = existingChargeBuff.effect ?? existingChargeBuff.system?.effect ?? null;
        if (tracker && typeof tracker.update === "function" && worldTime !== undefined && tracker.start?.time !== worldTime) {
          const combat = typeof game === "undefined" ? null : game.combat;
          await tracker.update({
            "start.time": worldTime,
            ...(combat && Number.isFinite(combat.initiative) ? { "start.initiative": combat.initiative } : {}),
          });
        }
      }
      else if (typeof actor.createEmbeddedDocuments === "function") {
        await actor.createEmbeddedDocuments("Item", [{
          name: "Charge (−2 AC)",
          type: "buff",
          img: "icons/svg/sword.svg",
          system: {
            subType: "temp",
            active: true,
            tag: "pf1-next-charge-ac-penalty",
            duration: chargeDuration,
            changes: {
              chgacpen: {
                _id: "chgacpen",
                formula: "-2",
                target: "ac",
                type: "untyped",
              },
            },
          },
          flags: {
            "pf1-next": { autoChargePenalty: true },
          },
        }]);
      }
    }
    catch (chargeErr) {
      console.error("pf1-next | Could not auto-apply Charge −2 AC buff:", chargeErr);
      ui?.notifications?.warn?.("Charge rolled, but could not auto-apply the −2 AC buff.");
    }
  }

  // Honest audience-safe toast feedback (respects Blind GM Roll mode AND token displayName privacy!)
  if (typeof ui !== "undefined" && ui.notifications) {
    if (isBlindForViewer) {
      ui.notifications.info(`${strike.label}: Blind GM Roll sent to GM.`);
    }
    else if (tactical && !tactical.inRange) {
      ui.notifications.warn(`${strike.label} rolled — note: ${tactical.rangeMessage}`);
    }
    else {
      const summaryText = targetProfile
        ? `${resolution.hitCount}/${resolution.attacks.length} hit vs ${viewerTargetName}`
        : `Rolled ${resolution.attacks.map((a) => a.totalAttack).join(" / ")}`;
      ui.notifications.info(`${strike.label}: ${summaryText}`);
    }
  }

  return { resolution, cardContext, persistedCardContext, preview, rolls, chatMessage };
}

/**
 * Execute a direct Damage-Only roll using an escaped Handlebars template (`damage-next-card.hbs`),
 * real Foundry `Roll` objects, v14 `ChatMessage.applyMode`, full secondary damage types,
 * and typed damage instances for DR/ER.
 *
 * @param root0
 * @param root0.actor
 * @param root0.strike
 * @param root0.tactical
 */
export async function executeStrikeDamageRoll({ actor, strike, tactical }) {
  const parts = Array.isArray(strike.damageParts) ? strike.damageParts : [];
  const rollData = typeof actor?.getRollData === "function" ? actor.getRollData() : null;
  const actorSize = normalizeSizeKey(actor?.system?.traits?.size ?? "med");

  const dmgWeaponDoc = findStrikeSourceItem(actor, strike);
  const dmgEnh = Number(dmgWeaponDoc?.system?.enh ?? 0) || 0;
  const dmgRawMat = typeof dmgWeaponDoc?.system?.material?.normal === "object"
    ? dmgWeaponDoc.system.material.normal?.value
    : dmgWeaponDoc?.system?.material?.normal;
  const dmgActualAdamantine = typeof strike.isActualAdamantine === "boolean"
    ? strike.isActualAdamantine
    : (!strike.ammo && String(dmgRawMat ?? "").toLowerCase() === "adamantine");
  const dmgIsRanged = strike.category === "ranged";
  const dmgIsMagical = dmgEnh >= 1
    || Boolean(strike.weaponBypassSpec?.isMagical)
    || Boolean((strike.drBypassTraits ?? []).includes("magic"));

  const formulaParts = parts.length > 0
    ? parts.map((p, idx) => {
        const flatPart = p.flat ? (p.flat > 0 ? `+${p.flat}` : String(p.flat)) : "";
        const rawF = String(p.formula || `${p.dice || "1d6"}${flatPart}`).trim();
        const expanded = expandRollDataTokens(rawF, rollData).trim();
        const safeF = resolveWeaponDamageFormula(rawF, actorSize, rollData);
        const finalFormula = /^[+-]?(?:\d+d\d+|\d+)(?:[+-](?:\d+d\d+|\d+))*$/i.test(expanded.replaceAll(/\s+/g, ""))
          ? expanded.replaceAll(/\s+/g, "").replace(/^\+/, "")
          : safeF;
        const allTypes = Array.isArray(p.damageTypes) && p.damageTypes.length > 0 ? p.damageTypes : ["slashing"];
        const isPrecision = Boolean(p.category === "precision" || allTypes.some((t) => String(t).toLowerCase() === "precision"));
        return {
          label: p.label || strike.label,
          formula: finalFormula,
          damageType: allTypes[0],
          secondaryDamageTypes: allTypes.slice(1),
          isPrimary: idx === 0,
          isPrecision,
        };
      })
    : [{
        label: strike.label,
        formula: resolveWeaponDamageFormula(strike.damageSummary ?? "1d6", actorSize, rollData),
        damageType: "slashing",
        secondaryDamageTypes: [],
        isPrimary: true,
        isPrecision: false,
      }];

  let grandTotal = 0;
  const rolls = [];
  const detailLines = [];
  const damageInstances = [];

  for (const part of formulaParts) {
    let total;
    let formulaText = part.formula;
    if (typeof Roll === "function") {
      try {
        const r = await new Roll(part.formula, rollData ?? {}).evaluate();
        const rawNum = Number(r.total);
        if (!Number.isFinite(rawNum)) {
          throw new TypeError(`Non-numeric roll total from "${part.formula}"`);
        }
        // Only primary weapon base enforces PF1e minimum 1; bonus parts may evaluate to 0
        total = part.isPrimary ? Math.max(1, Math.floor(rawNum)) : Math.max(0, Math.floor(rawNum));
        rolls.push(r);
        formulaText = `${r.formula} → ${r.result}`;
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        ui?.notifications?.warn?.(`Could not evaluate damage formula "${part.formula}": ${msg}`);
        return { grandTotal: 0, detailLines: [], chatMessage: null, error: msg };
      }
    }
    else {
      const flatNum = Number(part.formula);
      total = Number.isFinite(flatNum) ? Math.max(part.isPrimary ? 1 : 0, Math.floor(flatNum)) : (part.isPrimary ? 1 : 0);
    }
    grandTotal += total;
    const typeLabel = [part.damageType, ...part.secondaryDamageTypes].join("/");
    detailLines.push(`${part.label}: ${total} ${typeLabel} (${formulaText})`);
    damageInstances.push({
      label: part.label,
      damageType: part.damageType,
      ...(part.secondaryDamageTypes.length > 0 ? { secondaryDamageTypes: part.secondaryDamageTypes } : {}),
      ...(part.isPrecision ? { isPrecision: true } : {}),
      amount: total,
      traits: strike.drBypassTraits ?? [],
      ...(dmgEnh > 0 ? { enhancementBonus: dmgEnh } : {}),
      isActualAdamantine: dmgActualAdamantine,
      isMagical: dmgIsMagical,
      ...(dmgIsRanged ? { isRanged: true } : {}),
    });
  }

  // Use public-audience privacy for persisted damage card targetName & detailSummary (never leaks GM-owned hidden-displayName NPCs!)
  const persistedDamageTargetName = tactical?.targetToken
    ? getViewerSafeTokenName(tactical.targetToken, false, "Target", { publicAudience: true })
    : (tactical?.targetName ?? null);
  const rawTokenName = tactical?.targetToken?.name ?? tactical?.targetToken?.document?.name ?? null;
  const publicNote = tactical?.publicMultiTargetNote
    ?? (tactical?.multiTargetNote && rawTokenName && persistedDamageTargetName && rawTokenName !== persistedDamageTargetName
      ? tactical.multiTargetNote.replaceAll(rawTokenName, persistedDamageTargetName)
      : (tactical?.multiTargetNote ?? null));

  const primaryTypes = [formulaParts[0]?.damageType ?? "slashing", ...(formulaParts[0]?.secondaryDamageTypes ?? [])];
  const primaryType = primaryTypes.join("/");
  const detailSummary = [
    ...detailLines,
    ...(publicNote ? [publicNote] : []),
  ].join(" · ");

  const cardData = {
    strikeImg: strike.img ?? null,
    strikeLabel: strike.label,
    attackerName: String(actor?.name ?? "Attacker"),
    targetName: persistedDamageTargetName,
    targetTokenId: tactical?.targetTokenId ?? "",
    targetTokenUuid: tactical?.targetTokenUuid ?? "",
    grandTotal,
    damageHeadline: `${grandTotal} ${primaryType} damage`,
    detailSummary,
    damageInstancesJson: JSON.stringify(damageInstances),
  };

  const { mode: messageMode, isBlind } = resolveFoundryMessageMode();
  const isBlindForViewer = isBlind && !(typeof game !== "undefined" && game.user?.isGM);

  let chatMessage = null;
  const renderTpl = globalThis.foundry?.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
  if (typeof renderTpl === "function" && typeof ChatMessage !== "undefined") {
    const html = await renderTpl(DAMAGE_CARD_TEMPLATE, cardData);
    const speaker = typeof ChatMessage.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor }) : { alias: actor?.name };
    const msgData = {
      speaker,
      content: html,
      rolls,
      flags: {
        "pf1-next": {
          type: "strike-damage",
          strikeId: strike.id,
          targetTokenId: tactical?.targetTokenId ?? null,
          targetTokenUuid: tactical?.targetTokenUuid ?? null,
          damageInstances,
        },
      },
    };
    applyFoundryMessageMode(msgData, messageMode);
    chatMessage = await ChatMessage.create(msgData);
  }

  if (typeof ui !== "undefined" && ui.notifications) {
    if (isBlindForViewer) {
      ui.notifications.info(`${strike.label} Damage: Blind GM Roll sent to GM.`);
    }
    else {
      ui.notifications.info(`${strike.label} Damage: ${grandTotal} ${primaryType}`);
    }
  }

  return { grandTotal, detailLines, damageInstances, cardData, rolls, chatMessage };
}

/**
 * Compute Attack Dialog preview for a Tier-2 Combined Natural or Mixed Weapon+Natural Full Attack Routine.
 *
 * @param root0
 * @param root0.routine
 * @param root0.tactical
 * @param root0.formState
 * @param root0.activeStances
 * @param root0.actor
 */
export function computeCombinedRoutinePreview({ routine, tactical, formState, activeStances = new Set(), actor = null }) {
  const basePreview = computeAttackDialogPreview({
    strike: routine?.primaryStrike ?? null,
    mode: "full",
    attackIndex: 0,
    tactical,
    formState,
    activeStances,
    actor,
    skipAmmoPlan: true,
  });

  const hasPounce = canActorPounceOnCharge(actor);
  const chargeWithoutPounce = Boolean(formState?.charge && !hasPounce);
  const rawSlots = Array.isArray(routine?.routineSlots) ? routine.routineSlots : [];
  const effectiveSlots = chargeWithoutPounce && rawSlots.length > 0 ? [rawSlots[0]] : rawSlots;

  const previewChips = effectiveSlots.map((slot, idx) => {
    const total = Number(slot.attackBonus ?? 0) + basePreview.situationalAttackDelta;
    return {
      index: idx,
      bonus: slot.attackBonus,
      totalBonus: total,
      formattedTotal: formatSignedBonus(total),
      label: slot.label,
      kind: slot.kind,
      tag: slot.tag,
    };
  });

  const attackPreviewSummary = previewChips
    .map((c) => `${c.label} ${c.formattedTotal}`)
    .join(", ");

  return {
    ...basePreview,
    isMelee: true,
    previewChips,
    fittedAttackCount: previewChips.length,
    attackPreviewSummary,
    damagePreviewSummary: effectiveSlots.length > 0 ? `${effectiveSlots.length} attacks` : "",
  };
}

/**
 * Execute a Tier-2 Combined Natural or Mixed Weapon+Natural Full Attack Routine in a SINGLE
 * `resolveAction` call using heterogeneous `AttackSlotSpec[]`, posting ONE standard
 * `attack-next-card.hbs` card with sequential `Apply All Hits` and zero-leak `gmReplay` hydration!
 *
 * @param root0
 * @param root0.actor
 * @param root0.routine
 * @param root0.tactical
 * @param root0.formState
 * @param root0.activeStances
 * @param root0.isGM
 * @param root0.gmPrivacyMode
 */
export async function executeCombinedRoutineRoll({
  actor,
  routine,
  tactical,
  formState = {},
  activeStances = new Set(),
  isGM,
  gmPrivacyMode = false,
}) {
  if (!routine || !Array.isArray(routine.routineSlots) || routine.routineSlots.length === 0) {
    return { blocked: true, reason: "no-routine-slots", warning: "No attacks available in this combined routine.", resolution: null, cardContext: null, persistedCardContext: null, preview: null, rolls: [], chatMessage: null };
  }

  const actorStatuses = actor?.statuses instanceof Set ? actor.statuses : null;
  const hasPounce = canActorPounceOnCharge(actor);
  const chargeWithoutPounce = Boolean(formState?.charge && !hasPounce);
  if (actorStatuses && actorStatuses.size > 0) {
    const requestedActionCategory = formState?.charge ? "charge" : "full";
    const condCheck = evaluateActionConditionRestrictions(actorStatuses, requestedActionCategory);
    if (!condCheck.allowed) {
      const preview = computeCombinedRoutinePreview({ routine, tactical, formState, activeStances, actor });
      const warning = condCheck.message || "Action blocked by active condition.";
      ui?.notifications?.warn?.(warning);
      return { blocked: true, reason: condCheck.reason, warning, resolution: null, cardContext: null, persistedCardContext: null, preview, rolls: [], chatMessage: null };
    }
  }

  if (tactical?.noMeleeEnemyInReach && !formState?.manualRangeOverride) {
    const preview = computeCombinedRoutinePreview({ routine, tactical, formState, activeStances, actor });
    const warning = tactical.rangeMessage || "No enemy within melee reach — move closer to attack.";
    ui?.notifications?.warn?.(warning);
    return { blocked: true, reason: "no-melee-target-in-reach", warning, resolution: null, cardContext: null, persistedCardContext: null, preview, rolls: [], chatMessage: null };
  }

  const preview = computeCombinedRoutinePreview({ routine, tactical, formState, activeStances, actor });
  const chosenSlots = chargeWithoutPounce ? [routine.routineSlots[0]] : routine.routineSlots;

  const bakedAtkTags = new Set(
    (routine.primaryStrike?.breakdown?.attackModifiers ?? []).map((m) => String(m?.sourceTag ?? "").trim().toLowerCase()),
  );
  const attackModifiers = [];
  if (preview.smiteAtkAdjust !== 0) {
    attackModifiers.push({ target: "melee", bonusType: "untyped", value: preview.smiteAtkAdjust, sourceTag: "tactical:smite-non-evil-suppress", sourceLabel: "Smite Evil (Non-Evil Target)" });
  }
  if (preview.flankingActive && !bakedAtkTags.has("tactical:flanking") && !bakedAtkTags.has("situation:flanking")) {
    attackModifiers.push({ target: "melee", bonusType: "circumstance", value: preview.flankingBonus, sourceTag: "tactical:flanking", sourceLabel: preview.flankingIsOverride ? "Flanking (Manual)" : "Flanking (Auto)" });
  }
  if (formState.higherGround && !bakedAtkTags.has("tactical:higher-ground") && !bakedAtkTags.has("situation:high-ground")) {
    attackModifiers.push({ target: "melee", bonusType: "circumstance", value: 1, sourceTag: "tactical:higher-ground", sourceLabel: "Higher Ground" });
  }
  if (formState.charge && !bakedAtkTags.has("tactical:charge") && !bakedAtkTags.has("situation:charge")) {
    attackModifiers.push({ target: "melee", bonusType: "untyped", value: 2, sourceTag: "tactical:charge", sourceLabel: "Charge" });
  }
  if (formState.targetProne) {
    attackModifiers.push({ target: "melee", bonusType: "untyped", value: 4, sourceTag: "tactical:target-prone", sourceLabel: "Target Prone" });
  }
  const miscAtk = Number(formState.miscAttack ?? 0) || 0;
  if (miscAtk !== 0) {
    attackModifiers.push({ target: "melee", bonusType: miscAtk < 0 ? "penalty" : "untyped", value: miscAtk, sourceTag: "dialog:misc-attack", sourceLabel: "Situational Misc" });
  }

  const firstBaseBonus = Number(chosenSlots[0]?.attackBonus ?? 0);
  const heterogeneousSlots = chosenSlots.map((slot) => {
    const slotDamageInstances = strikeDamagePartsToInstances(slot.damageParts ?? []).map((inst, idx) => {
      const adjustedFlat = Number(inst.flatBonus ?? 0) + (idx === 0 ? preview.situationalDamageDelta : 0);
      const next = { ...inst, label: inst.label || slot.label };
      if (adjustedFlat === 0) delete next.flatBonus;
      else next.flatBonus = adjustedFlat;
      return next;
    });
    return {
      label: slot.label,
      iterativePenalty: Number(slot.attackBonus ?? 0) - firstBaseBonus,
      isManyshot: Boolean(slot.isManyshot),
      isHaste: slot.kind === "haste",
      damageInstances: slotDamageInstances,
      critThreatMin: slot.critThreatMin,
      critMultiplier: slot.critMultiplier,
      critConfirmBonus: slot.critConfirmBonus,
      isNaturalAttack: slot.isNaturalAttack,
      drBypassTraits: slot.drBypassTraits,
      isActualAdamantine: slot.isActualAdamantine,
      isMagical: slot.isMagical,
      enhancementBonus: slot.enhancementBonus,
      attackerDrTraits: slot.attackerDrTraits,
      attackerAlignmentSubtypes: slot.attackerAlignmentSubtypes,
      onHitConditions: slot.onHitConditions,
      onCritConditions: slot.onCritConditions,
      ...(slot.selfBacklashFormula ? { selfBacklashFormula: slot.selfBacklashFormula } : {}),
      ...(slot.ignoresArmorAndShieldAC ? { ignoresArmorAndShieldAC: true } : {}),
      ...(slot.cannotHarmConstructsOrUndead ? { cannotHarmConstructsOrUndead: true } : {}),
    };
  });

  const targetOverrides = {
    cover: preview.coverKey,
    targetProne: Boolean(formState.targetProne),
    ...(formState.concealmentTouched || (isActorBlinded(actor) && preview.concealmentPercent > 0)
      ? { concealmentOverride: preview.concealmentPercent }
      : {}),
  };
  const rawTargetProfile = tactical?.targetToken && !preview.suppressTargetedHit
    ? buildTargetCombatProfile(tactical.targetToken, {
        ...targetOverrides,
        concealmentPercent: preview.concealmentPercent,
      })
    : null;
  const targetAlignOpts = rawTargetProfile?.alignment
    ? collectTargetAlignmentRollOptions(rawTargetProfile.alignment)
    : [];
  const targetProfile = rawTargetProfile && targetAlignOpts.length > 0
    ? { ...rawTargetProfile, rollOptions: [...(rawTargetProfile.rollOptions ?? []), ...targetAlignOpts] }
    : rawTargetProfile;

  const firstSlot = heterogeneousSlots[0];
  const publicActionInput = {
    actionName: routine.label,
    attackerName: String(actor?.name ?? "Attacker"),
    attackerImg: routine.primaryStrike?.img ?? actor?.img,
    attackKind: "melee",
    defenseKind: "ac",
    weaponGrip: routine.primaryStrike?.grip ?? "natural",
    baseAttackBonus: firstBaseBonus,
    fullAttack: heterogeneousSlots.length > 1,
    attacks: heterogeneousSlots,
    critThreatMin: firstSlot?.critThreatMin ?? 20,
    critMultiplier: firstSlot?.critMultiplier ?? 2,
    critConfirmBonus: firstSlot?.critConfirmBonus ?? 0,
    damageInstances: firstSlot?.damageInstances ?? [],
    traits: firstSlot?.drBypassTraits ?? [],
    ...(firstSlot?.enhancementBonus > 0 ? { enhancementBonus: firstSlot.enhancementBonus } : {}),
    isActualAdamantine: Boolean(firstSlot?.isActualAdamantine),
    isNaturalAttack: Boolean(firstSlot?.isNaturalAttack),
    attackerDrTraits: firstSlot?.attackerDrTraits ?? [],
    attackerAlignmentSubtypes: firstSlot?.attackerAlignmentSubtypes ?? extractActorAlignmentSubtypes(actor),
    isMagical: Boolean(firstSlot?.isMagical),
    attackModifiers,
    rollOptions: [formState?.charge ? "action:charge" : "action:full-attack"],
  };

  const { rng, recorded, recordedValues } = createRecordingCombatRng();
  const observerSenses = extractObserverSensesFromActor(actor);
  const targetSenseState = tactical?.targetToken ? extractTargetSenseStateFromToken(tactical.targetToken) : null;
  const umrHooks = extractActorCombatUmrHooks(actor, routine.primaryStrike, targetProfile, Boolean(formState.charge));
  const resolution = resolveAction({
    ...publicActionInput,
    target: targetProfile,
    attackerBlind: isActorBlinded(actor),
    observerSenses,
    targetDistanceFt: tactical?.distanceFt ?? null,
    ...(targetSenseState ? { targetSenseState } : {}),
    ...(umrHooks ? { umrHooks } : {}),
    gmPrivacyMode,
    rng,
  });
  const rolls = await buildExactFoundryRolls(recorded);

  const persistedIsGM = gmPrivacyMode ? false : Boolean(isGM ?? (typeof game !== "undefined" && game.user?.isGM));
  const viewerIsGM = Boolean(isGM ?? (typeof game !== "undefined" && game.user?.isGM));
  const persistedTargetName = targetProfile
    ? getViewerSafeTokenName(tactical?.targetToken, false, "Target", { publicAudience: true })
    : null;
  const viewerTargetName = targetProfile
    ? getViewerSafeTokenName(tactical?.targetToken, viewerIsGM, "Target")
    : null;

  const targetHasPlayerOwner = Boolean(targetProfile && tactical?.targetToken?.actor?.hasPlayerOwner);
  const viewerOwnsTarget = Boolean(targetProfile && tactical?.targetToken?.actor?.isOwner === true);

  const persistedCardContext = buildAttackChatCardContext(resolution, {
    isGM: persistedIsGM,
    targetOwnedByViewer: targetHasPlayerOwner,
    targetTokenUuid: targetProfile ? (tactical?.targetTokenUuid ?? null) : null,
    targetNameOverride: persistedTargetName,
    tacticalTags: [...preview.modifierTags],
  });
  const cardContext = buildAttackChatCardContext(resolution, {
    isGM: viewerIsGM,
    targetOwnedByViewer: viewerOwnsTarget,
    targetTokenUuid: targetProfile ? (tactical?.targetTokenUuid ?? null) : null,
    targetNameOverride: viewerTargetName,
    tacticalTags: [...preview.modifierTags],
  });

  const rawDamageInstancesByAttack = {};
  for (const atk of resolution.attacks) {
    const slotMeta = heterogeneousSlots[atk.index];
    const lines = atk.damage?.auditLines ?? atk.damage?.playerView?.auditLines ?? [];
    if (lines.length > 0) {
      rawDamageInstancesByAttack[String(atk.index)] = lines.map((line) => ({
        label: line.label,
        damageType: line.damageType,
        ...(Array.isArray(line.secondaryDamageTypes) && line.secondaryDamageTypes.length > 0
          ? { secondaryDamageTypes: [...line.secondaryDamageTypes] }
          : {}),
        ...(line.isPrecision || line.category === "precision" ? { isPrecision: true } : {}),
        amount: line.rawAmount,
        traits: slotMeta?.drBypassTraits ?? [],
        ...(slotMeta?.enhancementBonus > 0 ? { enhancementBonus: slotMeta.enhancementBonus } : {}),
        isActualAdamantine: Boolean(slotMeta?.isActualAdamantine),
        isNaturalAttack: Boolean(slotMeta?.isNaturalAttack),
        isMagical: Boolean(slotMeta?.isMagical),
        ...(line.isCritBonus ? { isCritBonus: true } : {}),
        ...(line.nonlethal ? { nonlethal: true } : {}),
      }));
    }
  }

  const { mode: messageMode, isBlind } = resolveFoundryMessageMode();
  const isBlindForViewer = isBlind && !viewerIsGM;

  let chatMessage = null;
  const renderTpl = globalThis.foundry?.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
  if (typeof renderTpl === "function" && typeof ChatMessage !== "undefined") {
    const html = await renderTpl(ATTACK_CARD_TEMPLATE, persistedCardContext);
    const speaker = typeof ChatMessage.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor }) : { alias: actor?.name };
    const publicSafeResolution = targetProfile && persistedTargetName !== resolution.targetName
      ? { ...resolution, targetName: persistedTargetName }
      : resolution;
    const isNpcAttacker = actor?.hasPlayerOwner === false || actor?.type === "npc";
    const publicRawDamageInstances = sanitizeRawDamageInstancesForPublicFlags(
      rawDamageInstancesByAttack,
      isNpcAttacker,
      gmPrivacyMode,
    );
    const pf1NextFlags = {
      type: "strike-attack",
      gmPrivacyMode: Boolean(gmPrivacyMode),
      attackerActorUuid: actor?.uuid ?? (actor?.id ? `Actor.${actor.id}` : null),
      ...(viewerIsGM ? { authoringGmSessionId: getLocalGmSessionId({ game: typeof game === "undefined" ? undefined : game }) } : {}),
      strikeId: routine.id,
      routineMode: routine.mode,
      targetTokenId: targetProfile ? (tactical?.targetTokenId ?? null) : null,
      targetTokenUuid: targetProfile ? (tactical?.targetTokenUuid ?? null) : null,
      tacticalTags: [...(persistedCardContext.tacticalTags ?? [])],
      rawDamageInstancesByAttack: publicRawDamageInstances,
      ...(gmPrivacyMode
        ? buildPublicGmReplayFlags({
            gmPrivacyMode,
            viewerIsGM,
            publicActionInput,
            recordedAttacks: resolution.recordedAttacks ?? [],
            recordedValues,
            hadTarget: Boolean(targetProfile),
          })
        : { resolution: publicSafeResolution }),
    };
    const msgData = {
      speaker,
      content: html,
      rolls,
      flags: { "pf1-next": pf1NextFlags },
    };
    applyFoundryMessageMode(msgData, messageMode);
    chatMessage = await ChatMessage.create(msgData);
    if (viewerIsGM && chatMessage?.id) {
      cacheGmAttackSnapshot(
        String(chatMessage.id),
        resolution,
        [...preview.modifierTags],
        {
          systemId: "pf1-next",
          game: typeof game === "undefined" ? undefined : game,
          ChatMessage,
        },
        null,
      );
    }
  }

  if (typeof ui !== "undefined" && ui.notifications) {
    if (isBlindForViewer) {
      ui.notifications.info(`${routine.label}: Blind GM Roll sent to GM.`);
    }
    else {
      const summaryText = targetProfile
        ? `${resolution.hitCount}/${resolution.attacks.length} hit vs ${viewerTargetName}`
        : `Rolled ${resolution.attacks.map((a) => a.totalAttack).join(" / ")}`;
      ui.notifications.info(`${routine.label}: ${summaryText}`);
    }
  }

  return { resolution, cardContext, persistedCardContext, preview, rolls, chatMessage };
}

/**
 * Progressive-disclosure discovery of Wave-12 / Wave-A class actions relevant ONLY to this actor
 * (a Fighter never sees Channel Energy or Witch Hex; a Wizard never sees Stunning Fist or Smite Good).
 * Uses canonical `normalizeClassTag()` so all 4 Unchained camelCase classes match reliably.
 *
 * @param actor
 */
export function getAvailableClassActionsForActor(actor) {
  if (!actor) return [];
  const classes = buildNormalizedClassesMapFromActor(actor);
  const items = Array.from(actor.items ?? []).filter((i) => i && !i.system?.disabled);
  const hasFeature = (re) => items.some((i) => i.type !== "spell" && re.test(String(i.name ?? "")));
  const actions = [];
  const add = (kind, label, category) => {
    if (!actions.some((a) => a.kind === kind)) {
      actions.push({ kind, label, category });
    }
  };

  const clericLvl = classes.cleric ?? 0;
  const paladinLvl = classes.paladin ?? 0;
  const antipaladinLvl = classes.antipaladin ?? 0;
  const alchemistLvl = classes.alchemist ?? 0;
  const monkLvl = classes.monk ?? 0;
  const ucMonkLvl = classes.unchained_monk ?? 0;
  const fighterLvl = classes.fighter ?? 0;
  const inquisitorLvl = classes.inquisitor ?? 0;
  const magusLvl = classes.magus ?? 0;
  const warpriestLvl = classes.warpriest ?? 0;
  const skaldLvl = classes.skald ?? 0;
  const witchLvl = classes.witch ?? 0;
  const ucRogueLvl = classes.unchained_rogue ?? 0;
  const bardLvl = classes.bard ?? 0;
  const gunslingerLvl = classes.gunslinger ?? 0;
  const rangerLvl = classes.ranger ?? 0;
  const slayerLvl = classes.slayer ?? 0;
  const investigatorLvl = classes.investigator ?? 0;
  const cavalierLvl = classes.cavalier ?? 0;
  const samuraiLvl = classes.samurai ?? 0;

  if (clericLvl >= 1 || paladinLvl >= 4 || warpriestLvl >= 4 || hasFeature(/\bchannel\s+energy\b/i)) {
    add("channel-energy", "Channel Energy", "energy-burst");
  }
  if (paladinLvl >= 2 || hasFeature(/\blay\s+on\s+hands\b/i)) {
    add("lay-on-hands", "Lay on Hands", "energy-burst");
  }
  if (alchemistLvl >= 1 || hasFeature(/\bbomb\b/i)) {
    add("alchemist-bomb", "Alchemist Bomb", "energy-burst");
  }
  if (ucMonkLvl >= 3 || monkLvl >= 4 || hasFeature(/\bki\s+pool\b/i)) {
    add("ki-pool", "Ki Pool", "resource-pool");
  }
  if (ucMonkLvl >= 1 || monkLvl >= 1 || hasFeature(/\bstunning\s+fist\b/i)) {
    add("stunning-fist", "Stunning Fist", "combat-rider");
  }
  if (fighterLvl >= 3 && hasFeature(/\barmor\s+training\b/i)) {
    add("armor-training", "Armor Training", "passive");
  }
  if (inquisitorLvl >= 5 || hasFeature(/\binquisitor\s+bane\b/i)) {
    add("inquisitor-bane", "Inquisitor Bane", "weapon-budget");
  }
  if (magusLvl >= 2 || hasFeature(/\bspellstrike\b/i)) {
    add("spellstrike", "Spellstrike", "spell-delivery");
  }
  if (warpriestLvl >= 1 || hasFeature(/\bsacred\s+weapon\b/i)) {
    add("sacred-weapon", "Sacred Weapon", "weapon-budget");
  }
  if (warpriestLvl >= 2 || hasFeature(/\bfervor\b/i)) {
    add("fervor", "Fervor", "energy-burst");
  }
  if (skaldLvl >= 1 || hasFeature(/\binspired\s+rage\b|\braging\s+song\b/i)) {
    add("inspired-rage", "Inspired Rage", "class-mode");
  }
  if (witchLvl >= 1 || hasFeature(/\bhex\b/i)) {
    add("witch-hex", "Witch Hex", "hex");
  }
  if (ucRogueLvl >= 4 || hasFeature(/\bdebilitating\s+injury\b/i)) {
    add("debilitating-injury", "Debilitating Injury", "combat-rider");
  }
  if (bardLvl >= 2 || hasFeature(/\bversatile\s+performance\b/i)) {
    add("versatile-performance", "Versatile Performance", "skill");
  }
  if (ucRogueLvl >= 3 || hasFeature(/\bfinesse\s+training\b/i)) {
    add("finesse-training", "Finesse Training", "passive");
  }
  if (gunslingerLvl >= 5 || hasFeature(/\bgun\s+training\b/i)) {
    add("gun-training", "Gun Training", "passive");
  }
  if (rangerLvl >= 1 || hasFeature(/\bfavored\s+enemy\b/i)) {
    add("favored-enemy", "Favored Enemy", "targeted-stance");
  }
  if (slayerLvl >= 1 || hasFeature(/\bstudied\s+target\b/i)) {
    add("studied-target", "Studied Target", "targeted-stance");
  }
  if (investigatorLvl >= 4 || hasFeature(/\bstudied\s+combat\b/i)) {
    add("studied-combat", "Studied Combat", "targeted-stance");
  }
  if (rangerLvl >= 11 || slayerLvl >= 14 || hasFeature(/\bquarry\b/i)) {
    add("quarry", "Quarry", "targeted-stance");
  }
  if (cavalierLvl >= 1 || samuraiLvl >= 1 || hasFeature(/\bchallenge\b/i)) {
    add("challenge", "Challenge", "targeted-stance");
  }
  if (antipaladinLvl >= 1 || hasFeature(/\bsmite\s+good\b/i)) {
    add("smite-good", "Smite Good", "targeted-stance");
  }
  if (bardLvl >= 3 && hasFeature(/\binspire\s+competence\b/i)) {
    add("inspire-competence", "Inspire Competence", "class-mode");
  }
  if (bardLvl >= 8 && hasFeature(/\bdirge\s+of\s+doom\b/i)) {
    add("dirge-of-doom", "Dirge of Doom", "class-mode");
  }
  if (hasFeature(/\bdazzling\s+display\b/i)) {
    add("dazzling-display", "Dazzling Display", "area-demoralize");
  }
  if (hasFeature(/\bdreadful\s+carnage\b/i)) {
    add("dreadful-carnage", "Dreadful Carnage", "area-demoralize");
  }

  return actions;
}

/**
 * Returns basic universal combat actions available to any actor (such as Intimidate: Demoralize)
 * plus feat/spell/deed-gated Demoralize & Area-Demoralize actions (Dazzling Display, Dreadful
 * Carnage, Gory Finish, Violent Display, Blistering Invective, Cornugon Smash, Enforcer,
 * Menacing Swordplay, Intimidating Glare) when owned.
 *
 * @param actor
 */
export function getAvailableBasicActionsForActor(actor) {
  if (!actor) return [];
  const items = Array.from(actor.items ?? []).filter((i) => i && !i.system?.disabled);
  return getDemoralizeActionsForActorItems(items).map((spec) => ({
    kind: spec.mode,
    label: spec.label,
    category: spec.area ? "area-demoralize" : (spec.mode === "demoralize" ? "basic-action" : "demoralize-variant"),
    actionCost: spec.actionCost,
    rangeFt: spec.radiusFt,
    area: spec.area,
  }));
}

/**
 * Generalized Wave-12 / Wave-A class-action evaluator dispatcher for live actors.
 * Routes all 20+ canonical class actions directly to `class-actions-engine.ts` evaluators
 * using canonical `normalizeClassTag()`.
 *
 * @param actor
 * @param actionKind
 * @param params
 */
export function evaluateActorClassAction(actor, actionKind, params = {}) {
  if (!actor) return null;
  const classes = buildNormalizedClassesMapFromActor(actor);
  const items = Array.from(actor.items ?? []).filter((i) => i && !i.system?.disabled);
  const sys = actor.system ?? {};
  const ablMod = (k) => Math.trunc(Number(sys.abilities?.[k]?.mod ?? 0) || 0);
  const kind = String(actionKind ?? "").trim().toLowerCase();

  switch (kind) {
    case "channel-energy":
      return evaluateChannelEnergy({
        clericLevel: Number(params.clericLevel ?? (classes.cleric || classes.paladin || classes.warpriest || 1)),
        chaMod: Number(params.chaMod ?? ablMod("cha")),
        choice: params.choice ?? "positive-heal-living",
        rolledAmount: Number(params.rolledAmount ?? 0),
        hasSelectiveChanneling: params.hasSelectiveChanneling ?? items.some((i) => /\bselective\s+channeling\b/i.test(String(i.name ?? ""))),
        excludedTargetIds: params.excludedTargetIds ?? [],
        targets: params.targets ?? [],
      });

    case "lay-on-hands":
      return evaluateLayOnHands({
        paladinLevel: Number(params.paladinLevel ?? classes.paladin ?? 0),
        chaMod: Number(params.chaMod ?? ablMod("cha")),
        targetIsSelf: params.targetIsSelf !== false,
        targetIsUndead: Boolean(params.targetIsUndead),
        ownedMercies: params.ownedMercies ?? items
          .filter((i) => /\bmercy\b/i.test(String(i.name ?? "")))
          .map((i) => {
            const m = /\(([^)]+)\)/.exec(String(i.name ?? ""));
            return (m?.[1] ?? String(i.name ?? "")).trim().toLowerCase();
          }),
        targetActiveConditions: params.targetActiveConditions ?? [],
      });

    case "alchemist-bomb":
      return evaluateAlchemistBomb({
        alchemistLevel: Number(params.alchemistLevel ?? classes.alchemist ?? 1),
        intMod: Number(params.intMod ?? ablMod("int")),
        hasPreciseBombs: params.hasPreciseBombs ?? items.some((i) => /\bprecise\s+bombs?\b/i.test(String(i.name ?? ""))),
        hasFastBombs: params.hasFastBombs ?? items.some((i) => /\bfast\s+bombs?\b/i.test(String(i.name ?? ""))),
        hasThrowAnything: params.hasThrowAnything ?? true,
        requestedFullAttack: Boolean(params.requestedFullAttack),
        excludedTargetIds: params.excludedTargetIds ?? [],
      });

    case "ki-pool": {
      const ucMonkLvl = classes.unchained_monk ?? 0;
      const monkLvl = classes.monk ?? 0;
      const isUnchained = params.isUnchained ?? (ucMonkLvl > 0 && monkLvl === 0);
      const liveKi = readActorKiPoolRemaining(items, actor);
      return evaluateMonkKiPool({
        monkLevel: Number(params.monkLevel ?? (isUnchained ? ucMonkLvl : (monkLvl || ucMonkLvl))),
        abilityMod: Number(params.abilityMod ?? ablMod("wis")),
        currentKi: Number(params.currentKi ?? liveKi ?? 0),
        isUnchained,
        ...(params.classTag ? { classTag: params.classTag } : {}),
      });
    }

    case "stunning-fist": {
      const monkLvl = (classes.unchained_monk ?? 0) + (classes.monk ?? 0);
      const totalLevel = Number(params.totalCharacterLevel ?? sys.details?.level?.value ?? Math.max(1, monkLvl));
      return evaluateStunningFist({
        monkLevel: Number(params.monkLevel ?? monkLvl),
        totalCharacterLevel: totalLevel,
        wisMod: Number(params.wisMod ?? ablMod("wis")),
        usesRemaining: Number(params.usesRemaining ?? 1),
        usedThisRound: Boolean(params.usedThisRound),
        targetCreatureTypes: params.targetCreatureTypes ?? [],
        targetImmuneToCrits: Boolean(params.targetImmuneToCrits),
        targetIncorporeal: Boolean(params.targetIncorporeal),
      });
    }

    case "armor-training":
      return evaluateFighterArmorTraining({
        fighterLevel: Number(params.fighterLevel ?? classes.fighter ?? 0),
        armorCategory: params.armorCategory ?? "medium",
        baseAcp: Number(params.baseAcp ?? -4),
        baseMaxDex: params.baseMaxDex === undefined ? 3 : params.baseMaxDex,
        baseSpeedFt: Number(params.baseSpeedFt ?? sys.movement?.land?.base ?? 30),
        replacedByArchetype: Boolean(params.replacedByArchetype),
      });

    case "inquisitor-bane":
      return evaluateInquisitorBane({
        inquisitorLevel: Number(params.inquisitorLevel ?? classes.inquisitor ?? 1),
        baseWeaponEnh: Number(params.baseWeaponEnh ?? 0),
        selectedBaneType: params.selectedBaneType ?? null,
        targetCreatureTypes: params.targetCreatureTypes ?? [],
        targetCreatureSubtypes: params.targetCreatureSubtypes ?? [],
        weaponAlreadyHasMatchingBane: Boolean(params.weaponAlreadyHasMatchingBane),
      });

    case "spellstrike":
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

    case "sacred-weapon":
      return evaluateWarpriestSacredWeapon({
        warpriestLevel: Number(params.warpriestLevel ?? classes.warpriest ?? 1),
        size: params.size ?? "med",
        baseWeaponEnh: Number(params.baseWeaponEnh ?? 0),
        baseSpecialEquivalent: Number(params.baseSpecialEquivalent ?? 0),
        ...(params.allocatedNumericEnh === undefined ? {} : { allocatedNumericEnh: Number(params.allocatedNumericEnh) }),
        ...(params.selectedProperties ? { selectedProperties: params.selectedProperties } : {}),
      });

    case "fervor":
      return evaluateWarpriestFervor({
        warpriestLevel: Number(params.warpriestLevel ?? classes.warpriest ?? 0),
        wisMod: Number(params.wisMod ?? ablMod("wis")),
        mode: params.mode ?? "heal",
        targetIsSelf: params.targetIsSelf !== false,
        spellTargetsSelfOnly: params.spellTargetsSelfOnly !== false,
        spellCastingTimeExceedsOneRound: Boolean(params.spellCastingTimeExceedsOneRound),
      });

    case "inspired-rage":
      return evaluateSkaldInspiredRage({
        skaldLevel: Number(params.skaldLevel ?? classes.skald ?? 1),
        allyAccepted: params.allyAccepted !== false,
        isSkaldSelf: Boolean(params.isSkaldSelf),
        ...(params.allyOwnRageClassTag ? { allyOwnRageClassTag: params.allyOwnRageClassTag } : {}),
        ...(params.allyOwnRageLevel === undefined ? {} : { allyOwnRageLevel: Number(params.allyOwnRageLevel) }),
        allyUseOwnRageValues: params.allyUseOwnRageValues,
        allyHasMomentOfClarity: Boolean(params.allyHasMomentOfClarity),
      });

    case "witch-hex": {
      const hexId = String(params.hexId ?? "slumber").trim().toLowerCase();
      const lockouts = actor.flags?.["pf1-next"]?.witchHexLockouts ?? {};
      const nowSec = Number(params.worldTimeSeconds ?? Date.now() / 1_000);
      const lockedUntil = params.targetId ? Number(lockouts[`${hexId}:${params.targetId}`] ?? 0) : 0;
      const locked24h = Boolean(params.targetAlreadyTargetedWithin24h || (Number.isFinite(lockedUntil) && lockedUntil > nowSec));
      return evaluateWitchHex({
        witchLevel: Number(params.witchLevel ?? classes.witch ?? 1),
        intMod: Number(params.intMod ?? ablMod("int")),
        hexId,
        tier: params.tier ?? "base",
        bonusDc: Number(params.bonusDc ?? 0),
        targetAlreadyTargetedWithin24h: locked24h,
        exemptFrom24hLockout: Boolean(params.exemptFrom24hLockout),
        ...(params.currentDurationRounds === undefined ? {} : { currentDurationRounds: Number(params.currentDurationRounds) }),
        cackleUsedThisRound: Boolean(params.cackleUsedThisRound),
      });
    }

    case "debilitating-injury":
      return evaluateDebilitatingInjury({
        unchainedRogueLevel: Number(params.unchainedRogueLevel ?? classes.unchained_rogue ?? 0),
        modes: Array.isArray(params.modes) ? params.modes : [params.mode ?? "bewildered"],
      });

    case "versatile-performance":
      return evaluateVersatilePerformance({
        bardLevel: Number(params.bardLevel ?? classes.bard ?? 0),
        selectedCategories: params.selectedCategories ?? [],
        performTotals: params.performTotals ?? {},
        targetSkill: String(params.targetSkill ?? "bluff"),
        baseSkillTotal: Number(params.baseSkillTotal ?? 0),
      });

    case "finesse-training":
      return evaluateWeaponClassDamageStat({
        classTag: "unchained_rogue",
        classLevel: Number(params.classLevel ?? classes.unchained_rogue ?? 0),
        dexMod: Number(params.dexMod ?? ablMod("dex")),
        strMod: Number(params.strMod ?? ablMod("str")),
        weaponName: String(params.weaponName ?? "rapier"),
        trainedWeapons: params.trainedWeapons ?? [],
        grip: params.grip ?? "1h",
        isFinesseable: params.isFinesseable !== false,
        hasDoubleSlice: Boolean(params.hasDoubleSlice),
      });

    case "gun-training":
      return evaluateWeaponClassDamageStat({
        classTag: "gunslinger",
        classLevel: Number(params.classLevel ?? classes.gunslinger ?? 0),
        dexMod: Number(params.dexMod ?? ablMod("dex")),
        strMod: Number(params.strMod ?? ablMod("str")),
        weaponName: String(params.weaponName ?? "pistol"),
        trainedWeapons: params.trainedWeapons ?? [],
        grip: "ranged-firearm",
        isFirearm: true,
      });

    case "favored-enemy":
      return evaluateTargetedScalingStance({
        kind: "favored-enemy",
        classLevel: Number(params.classLevel ?? classes.ranger ?? 0),
        favoredEnemies: params.favoredEnemies ?? [],
        targetCreatureTypes: params.targetCreatureTypes ?? [],
        targetCreatureSubtypes: params.targetCreatureSubtypes ?? [],
        targetIsDesignated: params.targetIsDesignated !== false,
      });

    case "studied-target":
      return evaluateTargetedScalingStance({
        kind: "studied-target",
        classLevel: Number(params.classLevel ?? classes.slayer ?? 0),
        targetIsDesignated: params.targetIsDesignated !== false,
      });

    case "studied-combat":
      return evaluateTargetedScalingStance({
        kind: "studied-combat",
        classLevel: Number(params.classLevel ?? classes.investigator ?? 0),
        intMod: Number(params.intMod ?? ablMod("int")),
        hasQuickStudy: Boolean(params.hasQuickStudy),
        targetIsDesignated: params.targetIsDesignated !== false,
      });

    case "quarry": {
      const slayerLvl = classes.slayer ?? 0;
      const rangerLvl = classes.ranger ?? 0;
      const classTag = params.classTag
        ? normalizeClassTag(String(params.classTag))
        : (slayerLvl >= 14 && rangerLvl < 11 ? "slayer" : "ranger");
      return evaluateTargetedScalingStance({
        kind: "quarry",
        classTag,
        classLevel: Number(params.classLevel ?? (classTag === "slayer" ? slayerLvl : rangerLvl)),
        improvedQuarry: Boolean(params.improvedQuarry),
        targetIsDesignated: params.targetIsDesignated !== false,
      });
    }

    case "challenge": {
      const samuraiLvl = classes.samurai ?? 0;
      const cavalierLvl = classes.cavalier ?? 0;
      const classTag = params.classTag
        ? normalizeClassTag(String(params.classTag))
        : (samuraiLvl > 0 && cavalierLvl === 0 ? "samurai" : "cavalier");
      return evaluateChallenge({
        classTag,
        classLevel: Number(params.classLevel ?? (classTag === "samurai" ? samuraiLvl : cavalierLvl) ?? 1),
        isTargetChallenged: params.isTargetChallenged !== false,
        attackerIsChallengedTarget: Boolean(params.attackerIsChallengedTarget),
        ...(params.resolveMode ? { resolveMode: params.resolveMode } : {}),
        ...(params.resolveUsesRemaining === undefined ? {} : { resolveUsesRemaining: Number(params.resolveUsesRemaining) }),
      });
    }

    case "sneak-attack": {
      const fullSa = (classes.rogue ?? 0) + (classes.unchained_rogue ?? 0) + (classes.ninja ?? 0) + (classes.arcane_trickster ?? 0) + (classes.assassin ?? 0);
      const slayerSa = classes.slayer ?? 0;
      return evaluatePrecisionRiderDice({
        kind: "sneak-attack",
        classLevel: Number(params.classLevel ?? (fullSa || slayerSa || 1)),
        ...(params.classTag ? { classTag: params.classTag } : {}),
        ...(params.diceCountOverride === undefined ? {} : { diceCountOverride: Number(params.diceCountOverride) }),
        targetDeniedDexOrFlanked: params.targetDeniedDexOrFlanked !== false,
        targetImmuneToPrecision: Boolean(params.targetImmuneToPrecision),
        targetHasConcealment: Boolean(params.targetHasConcealment),
        ignoresConcealment: Boolean(params.ignoresConcealment),
      });
    }

    case "smite-good":
      return evaluateSmiteGood({
        antipaladinLevel: Number(params.antipaladinLevel ?? classes.antipaladin ?? 1),
        chaMod: Number(params.chaMod ?? ablMod("cha")),
        targetIsGood: params.targetIsGood ?? true,
        targetCreatureTypes: params.targetCreatureTypes ?? [],
        targetHasClericOrPaladinLevels: Boolean(params.targetHasClericOrPaladinLevels),
        isFirstHit: Boolean(params.isFirstHit),
        isSmitedTarget: params.isSmitedTarget !== false,
        gmPrivacyMode: Boolean(params.gmPrivacyMode),
        ...(params.targetName ? { targetName: String(params.targetName) } : {}),
      });

    case "inspire-competence":
      return evaluateBardicPerformance({
        mode: "inspire-competence",
        bardLevel: Number(params.bardLevel ?? classes.bard ?? 1),
      });

    case "dirge-of-doom":
      return evaluateBardicPerformance({
        mode: "dirge-of-doom",
        bardLevel: Number(params.bardLevel ?? classes.bard ?? 1),
      });

    case "demoralize":
    case "dazzling-display":
    case "dreadful-carnage":
    case "gory-finish":
    case "violent-display":
    case "blistering-invective":
    case "cornugon-smash":
    case "enforcer":
    case "menacing-swordplay":
    case "intimidating-glare":
    case "area-demoralize": {
      const detectedMods = detectActorDemoralizeModifiers(items, actor.flags);
      const actorToken = params.actorToken ?? {
        id: String(actor.id ?? "actor"),
        name: String(actor.name ?? "Actor"),
        x: Number(params.actorX ?? 0),
        y: Number(params.actorY ?? 0),
        elevationFt: Number(params.actorElevationFt ?? 0),
        levelId: params.levelId ?? null,
        disposition: resolveActorTokenDisposition(actor, params.actorDisposition),
      };
      const actorSize = normalizeSizeKey(params.actorSize ?? sys.traits?.size ?? "med");
      const checkTotal = Number(
        params.checkTotal
        ?? (Number(params.d20Roll ?? 10) + Number(sys.skills?.int?.mod ?? 0)),
      );
      const actorInput = {
        token: actorToken,
        size: actorSize,
        checkTotal,
        sizeModifierAlreadyApplied: Boolean(params.sizeModifierAlreadyApplied),
        bonusDurationRounds: Number(params.bonusDurationRounds ?? detectedMods.bonusDurationRounds),
        allowFearEscalation: params.allowFearEscalation === undefined
          ? detectedMods.allowFearEscalation
          : Boolean(params.allowFearEscalation),
        ...(params.nonlethalDamageDealt === undefined ? {} : { nonlethalDamageDealt: Number(params.nonlethalDamageDealt) }),
        ...(params.isCriticalHit === undefined ? {} : { isCriticalHit: Boolean(params.isCriticalHit) }),
        ...(params.frightenThresholdRounds === undefined
          ? (detectedMods.frightenThresholdRounds === null ? {} : { frightenThresholdRounds: detectedMods.frightenThresholdRounds })
          : { frightenThresholdRounds: params.frightenThresholdRounds }),
        mode: kind,
      };
      const applyDraconicMalice = (targetInput) => (
        detectedMods.hasDraconicMalice && targetInput && !targetInput.fearImmunitySuppressed
          ? { ...targetInput, fearImmunitySuppressed: true }
          : targetInput
      );
      const isSingleTargetMode
        = kind === "demoralize"
          || kind === "cornugon-smash"
          || kind === "enforcer"
          || kind === "menacing-swordplay"
          || kind === "intimidating-glare";
      if (isSingleTargetMode && params.target && !Array.isArray(params.candidates)) {
        return evaluateDemoralizeTarget(actorInput, applyDraconicMalice(params.target), {
          maxRangeFt: Number(params.radiusFt ?? params.maxRangeFt ?? 30),
          ...(Array.isArray(params.blockers) ? { blockers: params.blockers } : {}),
          ...(typeof params.checkLineOfEffect === "function" ? { checkLineOfEffect: params.checkLineOfEffect } : {}),
        });
      }
      const candidates = (Array.isArray(params.candidates) ? params.candidates : []).map(applyDraconicMalice);
      return evaluateAreaDemoralize(actorInput, candidates, {
        radiusFt: Number(params.radiusFt ?? params.maxRangeFt ?? 30),
        shape: params.shape === "cone" ? "cone" : "emanation",
        affects: params.affects ?? "enemies",
        ...(params.placedOrigin ? { placedOrigin: params.placedOrigin } : {}),
        ...(Array.isArray(params.blockers) ? { blockers: params.blockers } : {}),
        ...(typeof params.checkLineOfEffect === "function" ? { checkLineOfEffect: params.checkLineOfEffect } : {}),
      });
    }

    default:
      return null;
  }
}

// Re-export deterministic sequence helper for tests
export { createSequenceRng };
