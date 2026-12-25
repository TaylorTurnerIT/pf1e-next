/**
 * PF1e-Next Live Polymorph & Wild Shape Manager UI (`ApplicationV2`).
 *
 * Wraps the pure TypeScript `module/engine/polymorph-engine.ts` and
 * `module/combat-next/polymorph-manager.ts` modules with safe, owner/GM-gated,
 * reversible live Foundry VTT actor mutations.
 *
 * Security & RAW Contracts:
 * - Strictly enforces owner/GM authorization (`game.user?.isGM === true || actor?.isOwner === true`)
 *   on `openPolymorphManager(actor)`, `applyLivePolymorphForm`, `revertLivePolymorphForm`,
 *   `_prepareContext`, `render`, header buttons, and every action handler.
 * - Serializes all apply/switch/revert mutations per actor via a FIFO async lock so
 *   concurrent double-clicks can never corrupt snapshots or leak duplicate items.
 * - Single-Polymorph Law (CRB p. 211): switching directly from Form A -> Form B
 *   replaces Form A's managed items while preserving the immutable original pre-polymorph
 *   snapshot (`flags["pf1-next"].polymorphState`).
 * - Size-Stacking Law (Paizo FAQ / CRB p. 212): detects and suppresses non-polymorph
 *   actual size spells (e.g., Enlarge Person, Reduce Person) while polymorphed and
 *   restores still-active suppressed effects upon revert.
 * - Preserves `original_book_verified: false` provenance.
 */

import {
  evaluatePolymorphState,
  itemHasWildEnchant,
  shiftSize,
  sizeStepsBetween,
} from "../../engine/polymorph-engine.ts";
import {
  NON_POLYMORPH_SIZE_SPELLS,
  PF1_SIZE_MODIFIERS,
  POLYMORPH_FORM_CATALOG,
  applyPolymorphForm,
  applySizeSpell,
  checkWildShapeEligibility,
  createPolymorphState,
  evaluatePolymorphSpellcastingRestrictions,
} from "../../combat-next/polymorph-manager.ts";
import { humanizeSlug, paginateItems } from "../../ux-next/formatters.ts";
import { ALT_SHEET_DEFAULT_THEME } from "../actor/alt-helpers.mjs";

export const POLYMORPH_FLAG_SCOPE = "pf1-next";
export const POLYMORPH_FLAG_KEY = "polymorphState";
export const POLYMORPH_MANAGED_FLAG = "polymorphManaged";
export const POLYMORPH_TEMPLATE = "systems/pf1-next/templates/ux-next/polymorph-manager.hbs";
export const POLYMORPH_APP_CONFIG = Object.freeze({
  id: "pf1-next-polymorph-manager",
  headerControlAction: "pf1-next-open-polymorph",
  headerControlLabel: "Polymorph",
  headerControlIcon: "fa-solid fa-paw",
});

/**
 * PF1e token dimensions matching `module/config.mjs` `tokenSizes`.
 */
export const POLYMORPH_TOKEN_SIZES = Object.freeze({
  fine: Object.freeze({ w: 1, h: 1, scale: 0.25 }),
  dim: Object.freeze({ w: 1, h: 1, scale: 0.4 }),
  tiny: Object.freeze({ w: 1, h: 1, scale: 0.55 }),
  sm: Object.freeze({ w: 1, h: 1, scale: 0.75 }),
  med: Object.freeze({ w: 1, h: 1, scale: 1 }),
  lg: Object.freeze({ w: 2, h: 2, scale: 1 }),
  huge: Object.freeze({ w: 3, h: 3, scale: 1 }),
  grg: Object.freeze({ w: 4, h: 4, scale: 1 }),
  col: Object.freeze({ w: 6, h: 6, scale: 1 }),
});

const SIZE_KEYS_BY_INDEX = Object.freeze([
  "fine",
  "dim",
  "tiny",
  "sm",
  "med",
  "lg",
  "huge",
  "grg",
  "col",
]);

const SIZE_LABELS = Object.freeze({
  fine: "Fine",
  dim: "Diminutive",
  tiny: "Tiny",
  sm: "Small",
  med: "Medium",
  lg: "Large",
  huge: "Huge",
  grg: "Gargantuan",
  col: "Colossal",
});

const FAMILY_GROUPS = Object.freeze([
  Object.freeze({ key: "all", label: "All Forms" }),
  Object.freeze({ key: "wild-shape", label: "Wild Shape" }),
  Object.freeze({ key: "beast-shape", label: "Beast Shape" }),
  Object.freeze({ key: "elemental-body", label: "Elemental Body" }),
  Object.freeze({ key: "plant-shape", label: "Plant Shape" }),
  Object.freeze({ key: "form-of-the-dragon", label: "Dragon Form" }),
  Object.freeze({ key: "giant-form", label: "Giant Form" }),
  Object.freeze({ key: "size-spell", label: "Size Spells" }),
]);

const ACTUAL_SIZE_SPELL_PATTERNS = Object.freeze([
  { id: "spell:enlarge-person", name: "Enlarge Person", delta: 1, pattern: /\benlarge\s+person\b/i },
  { id: "spell:reduce-person", name: "Reduce Person", delta: -1, pattern: /\breduce\s+person\b/i },
  { id: "spell:righteous-might", name: "Righteous Might", delta: 1, pattern: /\brighteous\s+might\b/i },
  { id: "spell:legendary-proportions", name: "Legendary Proportions", delta: 1, pattern: /\blegendary\s+proportions\b/i },
  { id: "spell:frightful-aspect", name: "Frightful Aspect", delta: 1, pattern: /\bfrightful\s+aspect\b/i },
  { id: "spell:animal-growth", name: "Animal Growth", delta: 1, pattern: /\banimal\s+growth\b/i },
]);

const EFFECTIVE_SIZE_SPELL_PATTERNS = Object.freeze([
  { id: "spell:strong-jaw", name: "Strong Jaw", delta: 2, pattern: /\bstrong\s+jaw\b/i },
  { id: "spell:lead-blades", name: "Lead Blades", delta: 1, pattern: /\blead\s+blades\b/i },
]);

const ABILITY_LABELS = Object.freeze({
  str: "STR",
  dex: "DEX",
  con: "CON",
  int: "INT",
  wis: "WIS",
  cha: "CHA",
});

const SPEED_LABELS = Object.freeze({
  land: "Land",
  fly: "Fly",
  swim: "Swim",
  climb: "Climb",
  burrow: "Burrow",
});

const SENSE_LABELS = Object.freeze({
  lowLightVision: "Low-Light Vision",
  darkvision: "Darkvision",
  scent: "Scent",
  blindsense: "Blindsense",
  blindsight: "Blindsight",
  tremorsense: "Tremorsense",
});

/* -------------------------------------------------------------------------- */
/*  Safe Base Class, Collection & Serialization Helpers                       */
/* -------------------------------------------------------------------------- */

const actorLocksByKey = new Map();
const actorLocksByRef = new WeakMap();
const singletonAppsByActor = new WeakMap();
const singletonAppsByKey = new Map();
const activeMutationActors = new WeakSet();

function resolveApplicationBase() {
  const api = globalThis.foundry?.applications?.api;
  if (typeof api?.HandlebarsApplicationMixin === "function" && typeof api?.ApplicationV2 === "function") {
    return api.HandlebarsApplicationMixin(api.ApplicationV2);
  }
  return class FallbackPolymorphBase {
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

function formatSigned(value) {
  const n = Math.trunc(toFiniteNumber(value, 0));
  return n >= 0 ? `+${n}` : String(n);
}

function getActorLockKey(actor) {
  if (typeof actor?.uuid === "string" && actor.uuid.length > 0) return `uuid:${actor.uuid}`;
  if (typeof actor?.id === "string" && actor.id.length > 0) return `id:${actor.id}`;
  return null;
}

/**
 * Serializes async mutations per actor in strict FIFO order so concurrent
 * double-apply or apply+revert calls cannot race or corrupt snapshots.
 */
export function withActorPolymorphLock(actor, task) {
  const key = getActorLockKey(actor);
  const previous = key
    ? (actorLocksByKey.get(key) ?? Promise.resolve())
    : (actor && typeof actor === "object" ? (actorLocksByRef.get(actor) ?? Promise.resolve()) : Promise.resolve());

  const runPromise = previous
    .catch(() => {})
    .then(async () => {
      if (actor && typeof actor === "object") activeMutationActors.add(actor);
      try {
        return await task();
      }
      finally {
        if (actor && typeof actor === "object") activeMutationActors.delete(actor);
      }
    });

  const queueTail = runPromise.then(() => {}, () => {});
  const releaseRef = queueTail;

  if (key) {
    actorLocksByKey.set(key, queueTail);
    queueTail.finally(() => {
      if (actorLocksByKey.get(key) === releaseRef) {
        actorLocksByKey.delete(key);
      }
    });
  }
  else if (actor && typeof actor === "object") {
    actorLocksByRef.set(actor, queueTail);
  }

  return runPromise;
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

async function deleteFlag(doc, scope, key) {
  if (!doc) return;
  if (typeof doc.unsetFlag === "function") {
    await doc.unsetFlag(scope, key);
    return;
  }
  if (typeof doc.update === "function") {
    await doc.update({ [`flags.${scope}.-=${key}`]: null });
    return;
  }
  if (doc.flags?.[scope]) {
    delete doc.flags[scope][key];
  }
}

function normalizeSizeKey(raw, { preferLive = false } = {}) {
  const resolveValue = (val) => {
    if (typeof val === "string") {
      if (val in PF1_SIZE_MODIFIERS) return val;
      if (/^[0-8]$/.test(val.trim())) return SIZE_KEYS_BY_INDEX[Number(val.trim())] ?? null;
      return null;
    }
    if (typeof val === "number" && Number.isInteger(val) && val >= 0 && val < SIZE_KEYS_BY_INDEX.length) {
      return SIZE_KEYS_BY_INDEX[val] ?? null;
    }
    return null;
  };

  const direct = resolveValue(raw);
  if (direct) return direct;

  if (raw && typeof raw === "object") {
    const order = preferLive
      ? [raw.value, raw.base, raw.id, raw.key]
      : [raw.base, raw.value, raw.id, raw.key];
    for (const candidate of order) {
      const resolved = resolveValue(candidate);
      if (resolved) return resolved;
    }
  }
  return "med";
}

function deepCloneJson(value) {
  if (value === null || value === undefined) return value;
  return structuredClone(value);
}

function getManagedPolymorphRole(item) {
  return readFlag(item, POLYMORPH_FLAG_SCOPE, "polymorphItemRole") ?? null;
}

function isManagedPolymorphItem(item) {
  return Boolean(readFlag(item, POLYMORPH_FLAG_SCOPE, POLYMORPH_MANAGED_FLAG));
}

function isManagedActualSizeSpellItem(item) {
  return isManagedPolymorphItem(item) && getManagedPolymorphRole(item) === "size-spell";
}

function resolveDocById(collection, id) {
  if (!collection || !id) return null;
  if (typeof collection.get === "function") return collection.get(id) ?? null;
  return iterateCollection(collection).find((doc) => doc?.id === id || doc?._id === id) ?? null;
}

function getActorActiveTokens(actor, runtime = globalThis) {
  const seen = new Set();
  const out = [];
  const pushToken = (tok) => {
    const doc = tok?.document ?? tok;
    if (!doc) return;
    const id = String(doc.id ?? doc._id ?? "");
    if (id && seen.has(id)) return;
    if (id) seen.add(id);
    out.push(doc);
  };

  if (typeof actor?.getActiveTokens === "function") {
    try {
      for (const tok of iterateCollection(actor.getActiveTokens(true, true))) {
        pushToken(tok);
      }
    }
    catch {
      // Fallback to scene tokens below when mock/canvas is incomplete.
    }
  }

  const sceneTokens = iterateCollection(runtime?.canvas?.scene?.tokens);
  const actorId = actor?.id ?? actor?._id;
  if (actorId) {
    for (const tok of sceneTokens) {
      const doc = tok?.document ?? tok;
      if (doc?.actorId === actorId || tok?.actor?.id === actorId) {
        pushToken(doc);
      }
    }
  }

  return out;
}

function snapshotTokenDimensions(tokenDoc) {
  if (!tokenDoc) return null;
  const width = toFiniteNumber(tokenDoc.width, 1);
  const height = toFiniteNumber(tokenDoc.height, 1);
  const scaleX = toFiniteNumber(tokenDoc.texture?.scaleX ?? tokenDoc.scale, 1);
  const scaleY = toFiniteNumber(tokenDoc.texture?.scaleY ?? tokenDoc.scale, scaleX);
  return {
    ...(tokenDoc.id || tokenDoc._id ? { id: String(tokenDoc.id ?? tokenDoc._id) } : {}),
    width,
    height,
    scaleX,
    scaleY,
  };
}

function isTokenDocAlive(tokenDoc, actor, runtime) {
  if (!tokenDoc?.id) return false;
  const current = getActorActiveTokens(actor, runtime);
  return current.find((doc) => String(doc.id ?? doc._id ?? "") === tokenDoc.id) ?? null;
}

async function applyTokenSizeToActor(actor, sizeKey, runtime) {
  const tokenSize = POLYMORPH_TOKEN_SIZES[sizeKey] ?? POLYMORPH_TOKEN_SIZES.med;
  const tokenPatch = {
    width: tokenSize.w,
    height: tokenSize.h,
    "texture.scaleX": tokenSize.scale,
    "texture.scaleY": tokenSize.scale,
  };

  if (actor?.prototypeToken && typeof actor.update === "function") {
    await actor.update({
      "system.traits.size": sizeKey,
      "prototypeToken.width": tokenSize.w,
      "prototypeToken.height": tokenSize.h,
      "prototypeToken.texture.scaleX": tokenSize.scale,
      "prototypeToken.texture.scaleY": tokenSize.scale,
    });
  }
  else if (typeof actor?.update === "function") {
    await actor.update({ "system.traits.size": sizeKey });
  }

  for (const tokenDoc of getActorActiveTokens(actor, runtime)) {
    if (typeof tokenDoc.update === "function") {
      await tokenDoc.update(tokenPatch);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Strict Authorization Guard                                                */
/* -------------------------------------------------------------------------- */

/**
 * Strictly checks whether the current user may view/mutate the target actor's polymorph state.
 * Only GM users (`game.user?.isGM === true`) or explicit actor owners (`actor?.isOwner === true`)
 * are permitted.
 */
export function isActorOwnerOrGm(actor, runtime = globalThis) {
  if (!actor) return false;
  if (runtime?.game?.user?.isGM === true) return true;
  if (actor.isOwner === true) return true;
  return false;
}

function notifyUnauthorized(runtime, actionLabel = "modify polymorph state") {
  runtime?.ui?.notifications?.warn?.(
    `Permission denied: only the actor owner or GM can ${actionLabel}.`,
  );
}

/* -------------------------------------------------------------------------- */
/*  Actor Snapshot, Size-Effect Detection & Catalog Normalization             */
/* -------------------------------------------------------------------------- */

function getActorDruidInfo(actor) {
  const items = iterateCollection(actor?.items);
  let druidLevel = 0;
  let archetype = "standard";

  for (const item of items) {
    if (item?.type === "class") {
      const name = String(item.name ?? "").toLowerCase();
      const tag = String(item.system?.tag ?? "").toLowerCase();
      if (tag === "druid" || /\bdruid\b/.test(name)) {
        druidLevel += Math.max(0, Math.trunc(toFiniteNumber(item.system?.level, 0)));
      }
    }
    const lowerName = String(item?.name ?? "").toLowerCase();
    if (/\bcave\s+druid\b/.test(lowerName)) {
      archetype = "cave-druid";
    }
  }

  const flaggedArchetype = readFlag(actor, POLYMORPH_FLAG_SCOPE, "archetype");
  if (typeof flaggedArchetype === "string" && flaggedArchetype.trim()) {
    archetype = flaggedArchetype.trim();
  }

  return { druidLevel, archetype };
}

function isBuffItemActive(item) {
  if (!item || item.type !== "buff") return false;
  if (item.system?.active === false) return false;
  return item.system?.active === true;
}

function isActiveEffectEnabled(effect) {
  if (!effect) return false;
  return effect.disabled !== true;
}

/**
 * Scans an actor's active buff items and active effects for non-polymorph size effects
 * (e.g., *Enlarge Person*, *Reduce Person*, *Strong Jaw*).
 * Excludes items created/managed by this Polymorph Manager.
 */
export function detectActiveSizeEffectsOnActor(actor) {
  const sizeEffects = [];
  const docRefs = [];
  const seenDocIds = new Set();

  const inspectDoc = (doc, docKind) => {
    if (!doc) return;
    if (isManagedPolymorphItem(doc) && !isManagedActualSizeSpellItem(doc)) return;
    const isActive = docKind === "item" ? isBuffItemActive(doc) : isActiveEffectEnabled(doc);
    if (!isActive) return;

    const label = String(doc.name ?? doc.label ?? "").trim();
    if (!label) return;
    const docId = String(doc.id ?? doc._id ?? label);

    for (const spec of ACTUAL_SIZE_SPELL_PATTERNS) {
      if (spec.pattern.test(label)) {
        sizeEffects.push({
          id: docId,
          name: label,
          sourceTag: `actor:${docKind}:${spec.id}`,
          kind: "actual",
          sizeStepDelta: spec.delta,
          isPolymorphSource: false,
        });
        if (!seenDocIds.has(docId)) {
          seenDocIds.add(docId);
          docRefs.push({
            id: docId,
            name: label,
            docKind,
            wasActive: true,
            sizeStepDelta: spec.delta,
            kind: "actual",
          });
        }
        return;
      }
    }

    for (const spec of EFFECTIVE_SIZE_SPELL_PATTERNS) {
      if (spec.pattern.test(label)) {
        sizeEffects.push({
          id: docId,
          name: label,
          sourceTag: `actor:${docKind}:${spec.id}`,
          kind: "effective",
          sizeStepDelta: spec.delta,
          isPolymorphSource: false,
        });
        return;
      }
    }
  };

  for (const item of iterateCollection(actor?.items)) {
    if (item?.type === "buff") inspectDoc(item, "item");
  }
  for (const effect of iterateCollection(actor?.effects)) {
    inspectDoc(effect, "effect");
  }

  return { sizeEffects, docRefs };
}

function getActorPolymorphFeats(actor) {
  let hasNaturalSpell = false;
  let hasEschewMaterials = false;
  for (const item of iterateCollection(actor?.items)) {
    if (!item || item.system?.disabled === true) continue;
    const lowerName = String(item.name ?? "").trim().toLowerCase();
    if (/\bnatural\s+spell\b/.test(lowerName)) hasNaturalSpell = true;
    if (/\beschew\s+materials\b/.test(lowerName)) hasEschewMaterials = true;
  }
  return { hasNaturalSpell, hasEschewMaterials };
}

function extractActorGear(actor) {
  const gear = [];
  for (const item of iterateCollection(actor?.items)) {
    if (!item || isManagedPolymorphItem(item)) continue;
    const equipped = item.system?.equipped;
    if (equipped === false) continue;

    if (item.type === "equipment") {
      const subType = String(item.system?.subType ?? "").toLowerCase();
      const slot = subType === "shield"
        ? "shield"
        : (subType === "armor" ? "armor" : (item.system?.slot || "slotless"));
      const name = String(item.name ?? "Item");
      const isArmorOrShield = slot === "armor" || slot === "shield";
      const armorBonus = toFiniteNumber(item.system?.armor?.value, 0);
      const enhancementBonus = toFiniteNumber(item.system?.armor?.enh, 0);
      const specialAbilities = Array.isArray(item.system?.specialAbilities)
        ? item.system.specialAbilities.map(String)
        : [];
      let explicitWild;
      if (typeof item.system?.armor?.wild === "boolean") {
        explicitWild = item.system.armor.wild;
      }
      else if (typeof item.flags?.["pf1-next"]?.hasWildEnchant === "boolean") {
        explicitWild = item.flags["pf1-next"].hasWildEnchant;
      }
      const wildProbe = {
        id: String(item.id ?? item._id ?? name),
        name,
        slot: isArmorOrShield ? slot : "slotless",
        activationMode: "constant",
        specialAbilities,
      };
      if (explicitWild !== undefined) wildProbe.hasWildEnchant = explicitWild;
      const hasWild = itemHasWildEnchant(wildProbe);
      const armorSubType = String(item.system?.armor?.subType ?? item.system?.subType ?? "").toLowerCase();
      const rawSpeedPen = item.system?.armor?.speedPenalty;
      const inferredSpeedPen = rawSpeedPen === undefined
        ? (slot === "armor" && (armorSubType === "medium" || armorSubType === "heavy") ? 10 : 0)
        : toFiniteNumber(rawSpeedPen, 0);
      gear.push({
        id: String(item.id ?? item._id ?? name),
        name,
        slot: ["armor", "shield", "weapon", "shoulders", "ring", "headband", "belt", "neck", "feet", "wrists", "hands", "head", "eyes", "chest", "body", "slotless"].includes(slot) ? slot : "slotless",
        activationMode: isArmorOrShield ? "constant" : (item.system?.actions?.length ? "activated" : "constant"),
        hasWildEnchant: hasWild,
        ...(isArmorOrShield
          ? {
              armorBonus,
              enhancementBonus,
              armorCheckPenalty: toFiniteNumber(item.system?.armor?.acp, 0),
              arcaneSpellFailure: toFiniteNumber(item.system?.spellFailure ?? item.system?.armor?.asf, 0),
              speedPenalty: inferredSpeedPen,
            }
          : {}),
      });
    }
    else if (item.type === "weapon" && equipped !== false) {
      gear.push({
        id: String(item.id ?? item._id ?? item.name ?? "weapon"),
        name: String(item.name ?? "Weapon"),
        slot: "weapon",
        activationMode: "held",
      });
    }
  }
  return gear;
}

/**
 * Extracts a pure `PolymorphActorBaseline` directly from a live Foundry actor.
 * When a `polymorphState` snapshot already exists, uses `snapshot.originalSize`
 * so previews always compute deltas against the true base form (not Form A!).
 */
export function extractActorPolymorphBaseline(actor) {
  const snapshot = readFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY);
  const sys = actor?.system ?? {};
  const abilities = {
    str: toFiniteNumber(sys.abilities?.str?.value ?? sys.abilities?.str?.total, 10),
    dex: toFiniteNumber(sys.abilities?.dex?.value ?? sys.abilities?.dex?.total, 10),
    con: toFiniteNumber(sys.abilities?.con?.value ?? sys.abilities?.con?.total, 10),
    int: toFiniteNumber(sys.abilities?.int?.value ?? sys.abilities?.int?.total, 10),
    wis: toFiniteNumber(sys.abilities?.wis?.value ?? sys.abilities?.wis?.total, 10),
    cha: toFiniteNumber(sys.abilities?.cha?.value ?? sys.abilities?.cha?.total, 10),
  };
  const baseSize = snapshot?.originalSize
    ? normalizeSizeKey(snapshot.originalSize)
    : normalizeSizeKey(sys.traits?.size);

  const detected = detectActiveSizeEffectsOnActor(actor);
  const sizeEffects = [...detected.sizeEffects];

  // Include previously suppressed actor size effects in preview evaluation so
  // switching Form A -> Form B still surfaces RAW suppression warnings.
  if (Array.isArray(snapshot?.suppressedSizeEffectItems)) {
    const existingIds = new Set(sizeEffects.map((e) => e.id));
    for (const sup of snapshot.suppressedSizeEffectItems) {
      if (!sup?.id || existingIds.has(sup.id)) continue;
      sizeEffects.push({
        id: String(sup.id),
        name: String(sup.name ?? "Size Spell"),
        sourceTag: `actor:suppressed:${sup.id}`,
        kind: sup.kind === "effective" ? "effective" : "actual",
        sizeStepDelta: toFiniteNumber(sup.sizeStepDelta, 1),
        isPolymorphSource: false,
      });
    }
  }

  const polyFeats = getActorPolymorphFeats(actor);

  return {
    actorId: String(actor?.id ?? actor?.uuid ?? actor?.name ?? "actor"),
    name: String(actor?.name ?? "Character"),
    baseSize,
    bab: Math.trunc(toFiniteNumber(sys.attributes?.bab?.total, 0)),
    abilities,
    naturalArmorBase: toFiniteNumber(sys.attributes?.naturalAC, 0),
    reachFt: PF1_SIZE_MODIFIERS[baseSize].defaultReachFt,
    speeds: {
      land: toFiniteNumber(sys.attributes?.speed?.land?.total ?? sys.attributes?.speed?.land?.base, 30),
      ...(toFiniteNumber(sys.attributes?.speed?.fly?.total, 0) > 0 ? { fly: toFiniteNumber(sys.attributes.speed.fly.total, 0) } : {}),
      ...(toFiniteNumber(sys.attributes?.speed?.swim?.total, 0) > 0 ? { swim: toFiniteNumber(sys.attributes.speed.swim.total, 0) } : {}),
      ...(toFiniteNumber(sys.attributes?.speed?.climb?.total, 0) > 0 ? { climb: toFiniteNumber(sys.attributes.speed.climb.total, 0) } : {}),
      ...(toFiniteNumber(sys.attributes?.speed?.burrow?.total, 0) > 0 ? { burrow: toFiniteNumber(sys.attributes.speed.burrow.total, 0) } : {}),
    },
    hasNaturalSpell: polyFeats.hasNaturalSpell,
    hasEschewMaterials: polyFeats.hasEschewMaterials,
    gear: extractActorGear(actor),
    sizeEffects,
  };
}

function resolveFamilyGroup(spellFamily) {
  if (spellFamily.startsWith("beast-shape")) return "beast-shape";
  if (spellFamily.startsWith("elemental-body")) return "elemental-body";
  if (spellFamily.startsWith("plant-shape")) return "plant-shape";
  if (spellFamily.startsWith("form-of-the-dragon")) return "form-of-the-dragon";
  if (spellFamily.startsWith("giant-form")) return "giant-form";
  return "size-spell";
}

function formatFamilyLabel(spellFamily) {
  const map = {
    "beast-shape-1": "Beast Shape I",
    "beast-shape-2": "Beast Shape II",
    "beast-shape-3": "Beast Shape III",
    "beast-shape-4": "Beast Shape IV",
    "elemental-body-1": "Elemental Body I",
    "elemental-body-2": "Elemental Body II",
    "elemental-body-3": "Elemental Body III",
    "elemental-body-4": "Elemental Body IV",
    "plant-shape-1": "Plant Shape I",
    "plant-shape-2": "Plant Shape II",
    "plant-shape-3": "Plant Shape III",
    "form-of-the-dragon-1": "Form of the Dragon I",
    "form-of-the-dragon-2": "Form of the Dragon II",
    "form-of-the-dragon-3": "Form of the Dragon III",
    "giant-form-1": "Giant Form I",
    "giant-form-2": "Giant Form II",
  };
  return map[spellFamily] ?? spellFamily;
}

function formatCitationLabel(citation, fallback = "Core Rulebook") {
  const book = citation?.book ?? citation?.source ?? fallback;
  return citation?.page ? `${book} p. ${citation.page}` : book;
}

/**
 * Lists all browseable polymorph forms and non-polymorph size spells with optional
 * Wild Shape eligibility annotation for Druid / Cave Druid actors.
 */
export function listPolymorphCatalogEntries(options = {}) {
  const familyFilter = options.family ?? "all";
  const query = String(options.query ?? "").trim().toLowerCase();
  const actor = options.actor ?? null;
  const druidInfo = actor ? getActorDruidInfo(actor) : { druidLevel: 0, archetype: "standard" };
  const snapshot = actor ? readFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY) : null;
  const activeFormId = snapshot?.activeFormId ?? null;

  const entries = [];

  for (const entry of Object.values(POLYMORPH_FORM_CATALOG)) {
    const familyGroup = resolveFamilyGroup(entry.spellFamily);
    const isWildShapeForm = entry.wildShapeMinEffectiveLevel !== null || typeof entry.caveDruidMinLevel === "number";
    const wildShapeEligibility = druidInfo.druidLevel > 0 && isWildShapeForm
      ? checkWildShapeEligibility({
          druidLevel: druidInfo.druidLevel,
          archetype: druidInfo.archetype,
          form: entry,
        })
      : null;

    entries.push({
      id: entry.id,
      kind: "polymorph",
      name: entry.name,
      spellFamily: entry.spellFamily,
      familyGroup,
      familyLabel: formatFamilyLabel(entry.spellFamily),
      spellLevel: entry.spellLevel,
      creatureCategory: entry.creatureCategory,
      targetSize: entry.rule.targetSize,
      targetSizeLabel: SIZE_LABELS[entry.rule.targetSize] ?? entry.rule.targetSize,
      isWildShapeForm,
      wildShapeMinLevel: entry.caveDruidMinLevel ?? entry.wildShapeMinEffectiveLevel,
      wildShapeEligible: wildShapeEligibility ? wildShapeEligibility.eligible : null,
      wildShapeReason: wildShapeEligibility ? wildShapeEligibility.reason : null,
      naturalArmorBonus: entry.rule.naturalArmorBonus ?? 0,
      isActive: entry.id === activeFormId,
      citationLabel: formatCitationLabel(entry.citation),
    });
  }

  for (const spell of Object.values(NON_POLYMORPH_SIZE_SPELLS)) {
    entries.push({
      id: spell.id,
      kind: "size-spell",
      name: spell.name,
      spellFamily: spell.id,
      familyGroup: "size-spell",
      familyLabel: spell.sizeEffect.kind === "effective" ? "Effective Size Spell" : "Actual Size Spell",
      spellLevel: spell.id === "strong-jaw" ? 3 : 1,
      creatureCategory: "size-spell",
      targetSize: null,
      targetSizeLabel: spell.sizeEffect.kind === "effective"
        ? `+${spell.sizeEffect.sizeStepDelta} eff. step`
        : `${formatSigned(spell.sizeEffect.sizeStepDelta)} step`,
      isWildShapeForm: false,
      wildShapeMinLevel: null,
      wildShapeEligible: null,
      wildShapeReason: null,
      naturalArmorBonus: 0,
      isActive: spell.id === activeFormId,
      citationLabel: formatCitationLabel(spell.citation),
    });
  }

  return entries.filter((entry) => {
    if (familyFilter !== "all") {
      if (familyFilter === "wild-shape") {
        if (!entry.isWildShapeForm) return false;
      }
      else if (entry.familyGroup !== familyFilter) {
        return false;
      }
    }
    if (query) {
      const hay = `${entry.name} ${entry.familyLabel} ${entry.creatureCategory} ${entry.targetSizeLabel}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

function formatAbilityDeltas(abilityBonuses, baseAbilities, nextAbilities) {
  const keys = ["str", "dex", "con", "int", "wis", "cha"];
  const rows = [];
  for (const key of keys) {
    const bonus = abilityBonuses?.[key];
    // Use net score delta (includes CRB p. 212 pre-polymorph base-size shift for non-Small/Medium creatures)
    const computedDelta = nextAbilities[key] - baseAbilities[key];
    const delta = computedDelta === 0 ? (bonus?.value ?? 0) : computedDelta;
    if (!delta) continue;
    rows.push({
      key,
      label: ABILITY_LABELS[key],
      delta,
      deltaFormatted: formatSigned(delta),
      bonusType: bonus?.bonusType ?? "size",
      baseScore: baseAbilities[key],
      newScore: nextAbilities[key],
    });
  }
  return rows;
}

function formatSpeedEntries(speeds, flyManeuverability) {
  const out = [];
  for (const [key, val] of Object.entries(speeds ?? {})) {
    if (!val || val <= 0) continue;
    const baseLabel = SPEED_LABELS[key] ?? humanizeSlug(key);
    const maneuver = key === "fly" && flyManeuverability ? ` (${humanizeSlug(flyManeuverability)})` : "";
    out.push({
      key,
      label: baseLabel,
      value: val,
      formatted: `${val} ft.${maneuver}`,
    });
  }
  return out;
}

function formatSenseEntries(senses) {
  const out = [];
  for (const [key, val] of Object.entries(senses ?? {})) {
    if (!val) continue;
    const label = SENSE_LABELS[key] ?? humanizeSlug(key);
    out.push({
      key,
      label,
      value: val,
      formatted: typeof val === "number" ? `${label} ${val} ft.` : label,
    });
  }
  return out;
}

function normalizeQualityBaseKey(raw) {
  return humanizeSlug(String(raw ?? ""))
    .toLowerCase()
    .replaceAll(/\b\d+\s*(?:ft\.?|feet)?\b/g, "")
    .replaceAll(/[^a-z0-9]+/g, "");
}

function formatSpecialQualities(rawQualities, senses, speeds) {
  const seenKeys = new Set();
  for (const s of senses ?? []) {
    const k1 = normalizeQualityBaseKey(s?.key);
    const k2 = normalizeQualityBaseKey(s?.label);
    if (k1) seenKeys.add(k1);
    if (k2) seenKeys.add(k2);
  }
  for (const sp of speeds ?? []) {
    const k1 = normalizeQualityBaseKey(sp?.key);
    const k2 = normalizeQualityBaseKey(sp?.label);
    if (k1) seenKeys.add(k1);
    if (k2) seenKeys.add(k2);
  }

  const out = [];
  for (const entry of rawQualities ?? []) {
    const formatted = humanizeSlug(String(entry ?? ""));
    if (!formatted) continue;
    const baseKey = normalizeQualityBaseKey(entry);
    if (baseKey && seenKeys.has(baseKey)) continue;
    if (baseKey) seenKeys.add(baseKey);
    out.push(formatted);
  }
  return out;
}

function buildSuppressionWarnings(evaluation, activeSizeSpellId = null, existingSnapshot = null) {
  const warnings = [];

  for (const status of evaluation.sizeEffectStatuses) {
    if (status.reason === "suppressed-by-polymorph") {
      warnings.push({
        code: "size-stacking-suppressed",
        effectId: status.id,
        effectName: status.name,
        severity: "warning",
        citation: "CRB p. 212 / Paizo Size-Stacking FAQ",
        message: `${status.name} is suppressed while under a polymorph effect (size effects do not stack).`,
      });
    }
    else if (status.reason === "shadowed-by-larger-size-effect") {
      warnings.push({
        code: "size-effect-shadowed",
        effectId: status.id,
        effectName: status.name,
        severity: "info",
        citation: "Paizo Size-Stacking FAQ",
        message: `${status.name} is shadowed by a larger size effect of the same category.`,
      });
    }
  }

  if (activeSizeSpellId && existingSnapshot?.activeFormType === "polymorph") {
    const spell = NON_POLYMORPH_SIZE_SPELLS[activeSizeSpellId];
    if (spell && spell.sizeEffect.kind === "actual") {
      warnings.push({
        code: "size-stacking-suppressed",
        effectId: spell.sizeEffect.id,
        effectName: spell.name,
        severity: "warning",
        citation: "CRB p. 212 / Paizo Size-Stacking FAQ",
        message: `${spell.name} cannot stack with active polymorph ${existingSnapshot.activeFormName}; it will be suppressed until you revert.`,
      });
    }
  }

  return warnings;
}

/**
 * Pure preview computation using `polymorph-engine.ts` and `polymorph-manager.ts`.
 * Produces exact math parity for ability modifiers, natural armor, size changes,
 * movement modes, senses, natural attacks, gear melding, and RAW suppression warnings.
 */
export function previewPolymorphForm(actor, formIdOrRule, options = {}) {
  const baseline = extractActorPolymorphBaseline(actor);
  const existingSnapshot = readFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY) ?? null;

  // Non-polymorph size spell preview path
  if (typeof formIdOrRule === "string" && formIdOrRule in NON_POLYMORPH_SIZE_SPELLS) {
    const spell = NON_POLYMORPH_SIZE_SPELLS[formIdOrRule];
    const baseState = createPolymorphState(baseline);
    const nextState = applySizeSpell(baseState, formIdOrRule);

    // Also evaluate against current polymorph if one is already active on actor
    const activePolyEntry = existingSnapshot?.activeFormType === "polymorph"
      ? POLYMORPH_FORM_CATALOG[existingSnapshot.activeFormId]
      : null;
    const evalInputSizeEffects = [
      ...(baseline.sizeEffects ?? []).filter((e) => e.id !== spell.sizeEffect.id),
      spell.sizeEffect,
    ];
    const evalResult = evaluatePolymorphState({
      baseSize: baseline.baseSize,
      forms: activePolyEntry ? [activePolyEntry.rule] : [],
      gear: baseline.gear,
      sizeEffects: evalInputSizeEffects,
    });

    const targetSize = evalResult.effectiveSize;
    const sizeMods = PF1_SIZE_MODIFIERS[targetSize];
    const spellSuppressedByPoly = Boolean(activePolyEntry && spell.sizeEffect.kind === "actual");

    return {
      formId: spell.id,
      kind: "size-spell",
      name: spell.name,
      familyLabel: spell.sizeEffect.kind === "effective" ? "Effective Size Spell" : "Actual Size Spell",
      citationLabel: formatCitationLabel(spell.citation),
      baseSize: baseline.baseSize,
      baseSizeLabel: SIZE_LABELS[baseline.baseSize] ?? baseline.baseSize,
      targetSize,
      targetSizeLabel: SIZE_LABELS[targetSize] ?? targetSize,
      sizeStepDelta: sizeStepsBetween(baseline.baseSize, targetSize),
      sizeStepFormatted: formatSigned(sizeStepsBetween(baseline.baseSize, targetSize)),
      sizeModifiers: {
        acAndAttack: formatSigned(sizeMods.acAndAttack),
        cmbAndCmd: formatSigned(sizeMods.cmbAndCmd),
        fly: formatSigned(sizeMods.fly),
        stealth: formatSigned(sizeMods.stealth),
        reachFt: sizeMods.defaultReachFt,
      },
      naturalArmorBonus: 0,
      abilityChanges: spellSuppressedByPoly
        ? []
        : formatAbilityDeltas(null, baseline.abilities, nextState.abilities),
      speeds: formatSpeedEntries(baseline.speeds, null),
      senses: formatSenseEntries(baseline.senses),
      naturalAttacks: [],
      specialQualities: [],
      gearSummary: {
        meldPolicy: "none",
        meldedCount: 0,
        suppressedCount: 0,
        retainedWildArmor: [],
        suppressedNames: [],
      },
      suppressedSizeEffects: Array.from(evalResult.suppressedSizeEffectIds),
      suppressionWarnings: buildSuppressionWarnings(evalResult, spell.id, existingSnapshot),
      isSuppressedByActivePolymorph: spellSuppressedByPoly,
      replacesActiveForm: false,
      activeFormName: existingSnapshot?.activeFormName ?? null,
      wildShapeNote: null,
      spellcastingRestrictions: evaluatePolymorphSpellcastingRestrictions(null, {
        hasNaturalSpell: baseline.hasNaturalSpell,
        hasEschewMaterials: baseline.hasEschewMaterials,
      }),
      rawState: nextState,
      rawEvaluation: evalResult,
      original_book_verified: false,
    };
  }

  // Standard polymorph form preview path
  const catalogEntry = typeof formIdOrRule === "string"
    ? (POLYMORPH_FORM_CATALOG[formIdOrRule] ?? null)
    : null;
  const formRule = catalogEntry?.rule ?? (typeof formIdOrRule === "object" ? formIdOrRule : null);
  if (!formRule) return null;

  const druidInfo = getActorDruidInfo(actor);
  let wildShapeNote = null;
  if (catalogEntry && druidInfo.druidLevel > 0) {
    const elig = checkWildShapeEligibility({
      druidLevel: druidInfo.druidLevel,
      archetype: druidInfo.archetype,
      form: catalogEntry,
    });
    wildShapeNote = {
      eligible: elig.eligible,
      reason: elig.reason,
      druidLevel: elig.druidLevel,
      effectiveLevel: elig.effectiveWildShapeLevel,
      requiredLevel: elig.requiredDruidLevel,
      archetype: elig.archetype,
    };
  }

  let activationSource = "spell";
  if (options.activationMode === "wild-shape") {
    activationSource = "wild-shape";
  }
  else if (options.activationMode === "spell") {
    activationSource = "spell";
  }
  else if (wildShapeNote?.eligible || formRule.subschoolTag === "wild-shape") {
    activationSource = "wild-shape";
  }

  const baseState = createPolymorphState(baseline);
  const applyRes = applyPolymorphForm(baseState, catalogEntry ? catalogEntry.id : formRule, {
    activationSource,
  });
  if (!applyRes.applied) return null;

  const nextState = applyRes.state;
  const evalResult = nextState.evaluation;
  const sizeMods = nextState.sizeModifiers;

  const suppressedNames = evalResult.gearStatuses
    .filter((g) => !g.active)
    .map((g) => g.itemName);
  const retainedWildArmor = evalResult.gearStatuses
    .filter((g) => g.reason === "wild-enchant-retains-ac")
    .map((g) => g.itemName);

  const naturalAttacks = nextState.naturalAttacks.map((atk) => ({
    name: atk.name,
    count: atk.count,
    primary: atk.primary,
    roleLabel: atk.primary ? "Primary" : "Secondary",
    attackBonus: atk.attackBonus,
    attackBonusFormatted: formatSigned(atk.attackBonus),
    damageFormula: atk.damageFormula,
    damageTypes: [...atk.damageTypes],
    traits: [...atk.traits],
    summary: `${atk.count}x ${atk.name} ${formatSigned(atk.attackBonus)} (${atk.damageFormula})`,
  }));

  const formId = catalogEntry?.id ?? formRule.id ?? formRule.formName;

  const speeds = formatSpeedEntries(nextState.speeds, formRule.flyManeuverability);
  const senses = formatSenseEntries(nextState.senses);
  const specialQualities = formatSpecialQualities(formRule.specialQualities, senses, speeds);

  return {
    formId,
    kind: "polymorph",
    name: catalogEntry?.name ?? formRule.formName,
    familyLabel: catalogEntry ? formatFamilyLabel(catalogEntry.spellFamily) : formRule.subschoolTag,
    citationLabel: formatCitationLabel(formRule.citation),
    baseSize: baseline.baseSize,
    baseSizeLabel: SIZE_LABELS[baseline.baseSize] ?? baseline.baseSize,
    targetSize: nextState.effectiveSize,
    targetSizeLabel: SIZE_LABELS[nextState.effectiveSize] ?? nextState.effectiveSize,
    sizeStepDelta: evalResult.polymorphSizeSteps,
    sizeStepFormatted: formatSigned(evalResult.polymorphSizeSteps),
    sizeModifiers: {
      acAndAttack: formatSigned(sizeMods.acAndAttack),
      cmbAndCmd: formatSigned(sizeMods.cmbAndCmd),
      fly: formatSigned(sizeMods.fly),
      stealth: formatSigned(sizeMods.stealth),
      reachFt: nextState.reachFt,
    },
    naturalArmorBonus: formRule.naturalArmorBonus ?? 0,
    abilityChanges: formatAbilityDeltas(formRule.abilityBonuses, baseline.abilities, nextState.abilities),
    speeds,
    senses,
    naturalAttacks,
    specialQualities,
    gearSummary: {
      meldPolicy: formRule.meldGearPolicy,
      meldedCount: evalResult.meldedItemIds.size,
      suppressedCount: evalResult.suppressedItemIds.size,
      retainedWildArmor,
      suppressedNames,
    },
    suppressedSizeEffects: Array.from(evalResult.suppressedSizeEffectIds),
    suppressionWarnings: buildSuppressionWarnings(evalResult, null, existingSnapshot),
    isSuppressedByActivePolymorph: false,
    replacesActiveForm: Boolean(existingSnapshot && existingSnapshot.activeFormId !== formId),
    activeFormName: existingSnapshot?.activeFormName ?? null,
    activationSource,
    wildShapeNote,
    spellcastingRestrictions: nextState.spellcastingRestrictions,
    rawState: nextState,
    rawEvaluation: evalResult,
    original_book_verified: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  Foundry Temporary Item Builders (Buff + Natural Attacks)                  */
/* -------------------------------------------------------------------------- */

function makePolymorphSubdocId(prefix, index) {
  const cleanPrefix = String(prefix ?? "pf").replaceAll(/[^a-zA-Z0-9]/g, "").slice(0, 4).padEnd(2, "p");
  const suffix = String(index + 1).replaceAll(/[^a-zA-Z0-9]/g, "").padStart(8 - cleanPrefix.length, "0");
  return `${cleanPrefix}${suffix}`.slice(0, 8);
}

function buildPolymorphBuffItemData(preview) {
  const changes = {};
  let changeIdx = 0;
  for (const abl of preview.abilityChanges) {
    const id = makePolymorphSubdocId("pch", changeIdx);
    changeIdx += 1;
    changes[id] = {
      _id: id,
      formula: String(abl.delta),
      target: abl.key,
      type: "size",
      operator: "add",
    };
  }
  // CRB p. 212: Polymorph natural armor replaces base/racial natural armor (does not stack with base NA).
  if (preview.kind === "polymorph") {
    const formNa = Math.max(0, Math.trunc(toFiniteNumber(preview.naturalArmorBonus, 0)));
    const baseNa = Math.max(0, Math.trunc(toFiniteNumber(preview.rawState?.originalSnapshot?.naturalArmorBase, 0)));
    if (formNa > 0 || baseNa > 0) {
      const id = makePolymorphSubdocId("pna", changeIdx);
      changes[id] = {
        _id: id,
        formula: String(formNa),
        target: "nac",
        type: "base",
        operator: "set",
      };
    }
  }

  const rawRule = preview.kind === "polymorph"
    ? (preview.rawState?.activeForm ?? POLYMORPH_FORM_CATALOG[preview.formId]?.rule ?? null)
    : null;
  const spellSpec = preview.kind === "size-spell"
    ? (NON_POLYMORPH_SIZE_SPELLS[preview.formId] ?? null)
    : null;
  const itemRole = preview.kind === "size-spell"
    ? (spellSpec?.sizeEffect.kind === "effective" ? "effective-size-spell" : "size-spell")
    : "buff";

  const effectiveSizeRules = preview.formId === "strong-jaw"
    ? [
        {
          key: "DamageDice",
          id: "spell:strong-jaw:dice",
          selector: ["melee-damage", "damage"],
          damageType: "untyped",
          category: "weapon-base",
          sizeStepDelta: { steps: 2, kind: "effective" },
          predicate: ["attack:natural"],
          label: "Strong Jaw",
          sourceTag: "spell:strong-jaw",
        },
      ]
    : null;

  const nextFlags = {
    [POLYMORPH_MANAGED_FLAG]: true,
    polymorphFormId: preview.formId,
    polymorphItemRole: itemRole,
    ...(preview.spellcastingRestrictions ? { spellcastingRestrictions: deepCloneJson(preview.spellcastingRestrictions) } : {}),
    ...(rawRule ? { rules: [deepCloneJson(rawRule)] } : {}),
    ...(effectiveSizeRules ? { rules: effectiveSizeRules } : {}),
  };

  return {
    name: preview.kind === "size-spell" ? preview.name : `${preview.name} [Polymorph]`,
    type: "buff",
    system: {
      subType: "spell",
      active: true,
      changes,
      description: {
        value: `<p>Managed by PF1e-Next Polymorph Manager (${preview.citationLabel}). Revert Form restores original size, token, gear, and suppressed size effects.</p>`,
      },
    },
    flags: {
      [POLYMORPH_FLAG_SCOPE]: nextFlags,
    },
  };
}

function buildNaturalAttackItemData(preview, atk, actionIndex = 0) {
  const attackCount = Math.max(1, Math.trunc(toFiniteNumber(atk.count, 1)));
  const extraAttacks = attackCount > 1
    ? {
        type: "custom",
        manual: Array.from({ length: attackCount - 1 }, (_, idx) => ({
          name: `${atk.name} #${idx + 2}`,
          formula: "",
        })),
      }
    : undefined;
  const actionId = makePolymorphSubdocId("pak", actionIndex);

  return {
    name: `${atk.name} (${preview.name})`,
    type: "attack",
    system: {
      subType: "natural",
      primaryAttack: atk.primary,
      actions: {
        [actionId]: {
          _id: actionId,
          name: atk.name,
          actionType: "mwak",
          naturalAttack: {
            primary: atk.primary,
          },
          ...(extraAttacks ? { extraAttacks } : {}),
          damage: {
            parts: [
              {
                formula: atk.dice ?? "1d6",
                types: [...atk.damageTypes],
              },
            ],
          },
          ability: {
            attack: "str",
            damage: "str",
            damageMult: atk.primary
              ? (preview.naturalAttacks.length === 1 && attackCount === 1 ? 1.5 : 1)
              : 0.5,
          },
        },
      },
    },
    flags: {
      [POLYMORPH_FLAG_SCOPE]: {
        [POLYMORPH_MANAGED_FLAG]: true,
        polymorphFormId: preview.formId,
        polymorphItemRole: "natural-attack",
      },
    },
  };
}

function buildPolymorphItemsToCreate(preview) {
  const items = [buildPolymorphBuffItemData(preview)];
  if (preview.kind === "polymorph") {
    const rawRule = POLYMORPH_FORM_CATALOG[preview.formId]?.rule;
    const rawDefs = rawRule?.naturalAttacks ?? [];
    for (let i = 0; i < preview.naturalAttacks.length; i += 1) {
      const atk = preview.naturalAttacks[i];
      const rawDef = rawDefs[i];
      items.push(buildNaturalAttackItemData(preview, {
        ...atk,
        dice: rawDef?.dice ?? "1d6",
      }, i));
    }
  }
  return items;
}

async function createManagedItems(actor, itemsData) {
  if (!itemsData.length) return [];
  if (typeof actor?.createEmbeddedDocuments !== "function") return [];
  const created = await actor.createEmbeddedDocuments("Item", itemsData);
  return iterateCollection(created)
    .map((doc) => doc?.id ?? doc?._id)
    .filter((id) => typeof id === "string" && id.length > 0);
}

async function deleteManagedItems(actor, itemIds) {
  const uniqueIds = Array.from(new Set(itemIds.filter((id) => typeof id === "string" && id.length > 0)));
  if (!uniqueIds.length) return;
  const existingIds = uniqueIds.filter((id) => resolveDocById(actor?.items, id));
  if (!existingIds.length) return;
  if (typeof actor?.deleteEmbeddedDocuments === "function") {
    await actor.deleteEmbeddedDocuments("Item", existingIds);
  }
}

async function disableActorSizeEffects(actor, docRefs) {
  const disabled = [];
  for (const ref of docRefs) {
    if (!ref?.id) continue;
    if (ref.docKind === "item") {
      const item = resolveDocById(actor?.items, ref.id);
      if (item && isBuffItemActive(item) && (!isManagedPolymorphItem(item) || isManagedActualSizeSpellItem(item))) {
        if (typeof item.update === "function") {
          await item.update({ "system.active": false });
        }
        disabled.push(ref);
      }
    }
    else if (ref.docKind === "effect") {
      const effect = resolveDocById(actor?.effects, ref.id);
      if (effect && isActiveEffectEnabled(effect)) {
        if (typeof effect.update === "function") {
          await effect.update({ disabled: true });
        }
        disabled.push(ref);
      }
    }
  }
  return disabled;
}

async function restoreSuppressedSizeEffects(actor, suppressedRefs) {
  const restoredIds = [];
  for (const ref of suppressedRefs ?? []) {
    if (!ref?.id || !ref.wasActive) continue;
    if (ref.docKind === "item") {
      const item = resolveDocById(actor?.items, ref.id);
      if (item && item.system?.active === false && typeof item.update === "function") {
        await item.update({ "system.active": true });
        restoredIds.push(ref.id);
      }
    }
    else if (ref.docKind === "effect") {
      const effect = resolveDocById(actor?.effects, ref.id);
      if (effect && effect.disabled === true && typeof effect.update === "function") {
        await effect.update({ disabled: false });
        restoredIds.push(ref.id);
      }
    }
  }
  return restoredIds;
}

/* -------------------------------------------------------------------------- */
/*  Live Apply & Revert (Serialized per Actor, Lossless Snapshot)             */
/* -------------------------------------------------------------------------- */

/**
 * Applies a polymorph form or non-polymorph size spell to a live Foundry actor.
 *
 * - Strictly enforces owner/GM authorization.
 * - Serializes concurrent calls per actor via FIFO lock.
 * - Preserves the original base snapshot when switching directly from Form A -> Form B.
 * - Suppresses active non-polymorph actual size spells while polymorphed (Paizo FAQ / CRB p. 212).
 */
export async function applyLivePolymorphForm(actor, formIdOrRule, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isActorOwnerOrGm(actor, runtime)) {
    notifyUnauthorized(runtime, "apply a polymorph form");
    return { applied: false, reason: "unauthorized" };
  }

  return withActorPolymorphLock(actor, async () => {
    const preview = previewPolymorphForm(actor, formIdOrRule, {
      activationMode: options.activationMode,
    });
    if (!preview) {
      return { applied: false, reason: "unknown-form" };
    }

    // Strict Wild Shape eligibility guard when explicitly activating via Wild Shape
    const catEntryForEligibility = typeof formIdOrRule === "string"
      ? (POLYMORPH_FORM_CATALOG[formIdOrRule] ?? null)
      : null;
    if (preview.kind === "polymorph" && options.activationMode === "wild-shape") {
      const druidInfo = getActorDruidInfo(actor);
      const wsCheck = catEntryForEligibility
        ? checkWildShapeEligibility({
            druidLevel: druidInfo.druidLevel,
            archetype: druidInfo.archetype,
            form: catEntryForEligibility,
          })
        : null;
      if (!wsCheck || !wsCheck.eligible) {
        return {
          applied: false,
          reason: "wild-shape-ineligible",
          eligibility: wsCheck,
        };
      }
    }

    const existingSnapshot = readFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY) ?? null;
    const sizeSpellSpec = preview.kind === "size-spell"
      ? (NON_POLYMORPH_SIZE_SPELLS[preview.formId] ?? null)
      : null;

    // Effective-size spells (e.g. Strong Jaw) NEVER alter actual creature/token size
    // and NEVER replace or delete an active polymorph form (CRB p. 212 / Paizo FAQ).
    if (sizeSpellSpec && sizeSpellSpec.sizeEffect.kind === "effective") {
      const itemsData = buildPolymorphItemsToCreate(preview);
      const createdItemIds = await createManagedItems(actor, itemsData);
      if (existingSnapshot) {
        const effIds = Array.isArray(existingSnapshot.effectiveSizeSpellItemIds)
          ? [...existingSnapshot.effectiveSizeSpellItemIds]
          : [];
        for (const cid of createdItemIds) {
          if (!effIds.includes(cid)) effIds.push(cid);
        }
        const updatedSnapshot = {
          ...existingSnapshot,
          effectiveSizeSpellItemIds: effIds,
        };
        await writeFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY, updatedSnapshot);
        return {
          applied: true,
          replaced: false,
          suppressed: false,
          effectiveOnly: true,
          createdItemIds,
          snapshot: updatedSnapshot,
          preview,
        };
      }
      return {
        applied: true,
        replaced: false,
        suppressed: false,
        effectiveOnly: true,
        createdItemIds,
        snapshot: null,
        preview,
      };
    }

    // Non-polymorph actual size spells cast while polymorphed are suppressed (never overwrite polymorph!)
    if (preview.kind === "size-spell" && preview.isSuppressedByActivePolymorph && existingSnapshot) {
      const suppressedSpells = Array.isArray(existingSnapshot.suppressedSizeSpells)
        ? [...existingSnapshot.suppressedSizeSpells]
        : [];
      if (!suppressedSpells.some((s) => s.id === preview.formId)) {
        suppressedSpells.push({
          id: preview.formId,
          name: preview.name,
          reason: "suppressed-by-polymorph",
        });
      }
      const updatedSnapshot = {
        ...existingSnapshot,
        suppressedSizeSpells: suppressedSpells,
      };
      await writeFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY, updatedSnapshot);
      return {
        applied: true,
        suppressed: true,
        reason: "suppressed-by-polymorph",
        snapshot: updatedSnapshot,
        preview,
      };
    }

    // Capture immutable base snapshot ONLY when transitioning from un-polymorphed -> polymorphed.
    // Switching Form A -> Form B strictly preserves the original base snapshot!
    const isReplacing = Boolean(existingSnapshot);
    const replacingSizeSpellWithPolymorph = isReplacing
      && existingSnapshot.activeFormType === "size-spell"
      && preview.kind === "polymorph";
    const originalSize = isReplacing
      ? normalizeSizeKey(existingSnapshot.originalSize)
      : normalizeSizeKey(actor?.system?.traits?.size);

    const originalPrototypeToken = isReplacing
      ? deepCloneJson(existingSnapshot.originalPrototypeToken ?? null)
      : snapshotTokenDimensions(actor?.prototypeToken);

    const originalTokens = isReplacing
      ? deepCloneJson(existingSnapshot.originalTokens ?? [])
      : getActorActiveTokens(actor, runtime)
          .map(snapshotTokenDimensions)
          .filter((t) => Boolean(t?.id));

    const prevSuppressedRefs = isReplacing
      ? deepCloneJson(existingSnapshot.suppressedSizeEffectItems ?? [])
      : [];

    // Pre-mutation state saved strictly for atomic best-effort rollback on failure.
    const rollbackSizeKey = normalizeSizeKey(actor?.system?.traits?.size, { preferLive: true });
    const rollbackProto = snapshotTokenDimensions(actor?.prototypeToken);
    const rollbackTokens = getActorActiveTokens(actor, runtime)
      .map(snapshotTokenDimensions)
      .filter((t) => Boolean(t?.id));

    const mergedSuppressedRefs = [...prevSuppressedRefs];
    let disabledDuringCall = [];
    let createdItemIds = [];
    let sizeMutated = false;

    try {
      // 1. Detect and suppress any active non-polymorph actual size effects when applying a polymorph form.
      //    Includes manager-applied actual size spells (e.g. Enlarge Person) when entering polymorph!
      if (preview.kind === "polymorph") {
        const detected = detectActiveSizeEffectsOnActor(actor);
        disabledDuringCall = await disableActorSizeEffects(actor, detected.docRefs);
        const existingSupIds = new Set(mergedSuppressedRefs.map((r) => r.id));
        for (const ref of disabledDuringCall) {
          if (!existingSupIds.has(ref.id)) {
            existingSupIds.add(ref.id);
            mergedSuppressedRefs.push(ref);
          }
        }
      }

      // 2. Apply new size + token dimensions.
      const targetSize = preview.kind === "polymorph"
        ? preview.targetSize
        : shiftSize(originalSize, sizeSpellSpec?.sizeEffect.sizeStepDelta ?? 0);
      await applyTokenSizeToActor(actor, targetSize, runtime);
      sizeMutated = true;

      // 3. Create new temporary buff + natural attack items BEFORE deleting prior polymorph items
      //    so Form A stays intact if item creation fails!
      const itemsData = buildPolymorphItemsToCreate(preview);
      createdItemIds = await createManagedItems(actor, itemsData);

      // 4. Delete prior polymorph-managed created items when replacing Form A -> Form B.
      //    When transitioning from a manager-applied actual size spell -> polymorph, preserve
      //    the size spell buff so it stays suppressed and restores cleanly on revert!
      if (isReplacing && !replacingSizeSpellWithPolymorph && Array.isArray(existingSnapshot.createdItemIds)) {
        await deleteManagedItems(actor, existingSnapshot.createdItemIds);
      }

      const suppressedSizeSpells = isReplacing && Array.isArray(existingSnapshot.suppressedSizeSpells)
        ? deepCloneJson(existingSnapshot.suppressedSizeSpells)
        : [];
      for (const warn of preview.suppressionWarnings) {
        if (warn.code === "size-stacking-suppressed" && !suppressedSizeSpells.some((s) => s.id === warn.effectId)) {
          suppressedSizeSpells.push({
            id: warn.effectId,
            name: warn.effectName,
            reason: "suppressed-by-polymorph",
          });
        }
      }

      const previousManagedSizeSpell = replacingSizeSpellWithPolymorph
        ? {
            formId: existingSnapshot.activeFormId,
            formName: existingSnapshot.activeFormName,
            targetSize: existingSnapshot.targetSize,
            createdItemIds: deepCloneJson(existingSnapshot.createdItemIds ?? []),
          }
        : (isReplacing && existingSnapshot.previousManagedSizeSpell
            ? deepCloneJson(existingSnapshot.previousManagedSizeSpell)
            : null);

      const nextSnapshot = {
        version: 1,
        activeFormId: preview.formId,
        activeFormName: preview.name,
        activeFormType: preview.kind,
        activationSource: preview.activationSource ?? (preview.kind === "polymorph" ? "spell" : null),
        appliedAt: Date.now(),
        originalSize,
        targetSize,
        originalPrototypeToken,
        originalTokens,
        createdItemIds,
        effectiveSizeSpellItemIds: isReplacing && Array.isArray(existingSnapshot.effectiveSizeSpellItemIds)
          ? deepCloneJson(existingSnapshot.effectiveSizeSpellItemIds)
          : [],
        suppressedSizeEffectIds: mergedSuppressedRefs.map((r) => r.id),
        suppressedSizeEffectItems: mergedSuppressedRefs,
        suppressedSizeSpells,
        previousManagedSizeSpell,
        previousActiveFormId: isReplacing ? existingSnapshot.activeFormId : null,
        spellcastingRestrictions: preview.spellcastingRestrictions ? deepCloneJson(preview.spellcastingRestrictions) : null,
        original_book_verified: false,
      };

      await writeFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY, nextSnapshot);

      // Debit 1 Wild Shape daily use ONLY when entering an eligible Wild Shape form (and never on spell-only forms!).
      if (
        preview.kind === "polymorph"
        && options.spendWildShapeUse !== false
        && options.activationMode !== "spell"
      ) {
        const wsItem = iterateCollection(actor?.items).find(
          (i) => i?.type === "feat"
            && !i.system?.disabled
            && /\bwild\s+shape\b/i.test(String(i.name ?? ""))
            && typeof i.system?.uses?.value === "number"
            && i.system.uses.value > 0,
        );
        const catEntry = POLYMORPH_FORM_CATALOG[preview.formId];
        const isWildShapeForm = Boolean(
          catEntry
          && (catEntry.wildShapeMinEffectiveLevel !== null || typeof catEntry.caveDruidMinLevel === "number"),
        );
        const druidInfo = getActorDruidInfo(actor);
        const wsEligible = isWildShapeForm && druidInfo.druidLevel > 0
          ? checkWildShapeEligibility({
            druidLevel: druidInfo.druidLevel,
            archetype: druidInfo.archetype,
            form: catEntry,
          }).eligible
          : false;
        if (wsItem && wsEligible) {
          const nextUses = Math.max(0, Math.floor(wsItem.system.uses.value) - 1);
          try {
            if (typeof wsItem.update === "function") {
              await wsItem.update({ "system.uses.value": nextUses });
            }
            else if (typeof actor?.updateEmbeddedDocuments === "function" && wsItem.id) {
              await actor.updateEmbeddedDocuments("Item", [{ _id: wsItem.id, "system.uses.value": nextUses }]);
            }
          }
          catch {
            // Non-fatal in minimal mock actors
          }
        }
      }

      return {
        applied: true,
        replaced: isReplacing,
        suppressed: false,
        snapshot: nextSnapshot,
        preview,
      };
    }
    catch (error) {
      // Best-effort atomic rollback so mid-flight failures never leave dead flags or corrupted size.
      try {
        if (createdItemIds.length > 0) {
          await deleteManagedItems(actor, createdItemIds);
        }
      }
      catch { /* preserve primary error */ }
      try {
        if (sizeMutated) {
          const restorePatch = { "system.traits.size": rollbackSizeKey };
          if (rollbackProto) {
            restorePatch["prototypeToken.width"] = rollbackProto.width;
            restorePatch["prototypeToken.height"] = rollbackProto.height;
            restorePatch["prototypeToken.texture.scaleX"] = rollbackProto.scaleX;
            restorePatch["prototypeToken.texture.scaleY"] = rollbackProto.scaleY;
          }
          if (typeof actor?.update === "function") {
            await actor.update(restorePatch);
          }
          for (const savedTok of rollbackTokens) {
            const liveTok = isTokenDocAlive(savedTok, actor, runtime);
            if (liveTok && typeof liveTok.update === "function") {
              await liveTok.update({
                width: savedTok.width,
                height: savedTok.height,
                "texture.scaleX": savedTok.scaleX,
                "texture.scaleY": savedTok.scaleY,
              });
            }
          }
        }
      }
      catch { /* preserve primary error */ }
      try {
        if (disabledDuringCall.length > 0) {
          await restoreSuppressedSizeEffects(actor, disabledDuringCall);
        }
      }
      catch { /* preserve primary error */ }
      return {
        applied: false,
        reason: "mutation-failed",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

/**
 * Losslessly reverts an active polymorph state on a live Foundry actor.
 *
 * Restores original size, prototype/active token dimensions, deletes only
 * polymorph-managed created items, re-enables previously suppressed size effects
 * if still present, and clears `flags["pf1-next"].polymorphState`.
 */
export async function revertLivePolymorphForm(actor, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isActorOwnerOrGm(actor, runtime)) {
    notifyUnauthorized(runtime, "revert a polymorph form");
    return { reverted: false, reason: "unauthorized" };
  }

  return withActorPolymorphLock(actor, async () => {
    const snapshot = readFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY);
    if (!snapshot) {
      return { reverted: false, reason: "not-polymorphed" };
    }

    // 1. Remove only polymorph-managed created items recorded in snapshot.
    if (Array.isArray(snapshot.createdItemIds) && snapshot.createdItemIds.length > 0) {
      await deleteManagedItems(actor, snapshot.createdItemIds);
    }

    // 2. Restore original actor size and prototype token dimensions.
    const originalSize = normalizeSizeKey(snapshot.originalSize);
    const actorPatch = { "system.traits.size": originalSize };
    if (snapshot.originalPrototypeToken) {
      actorPatch["prototypeToken.width"] = snapshot.originalPrototypeToken.width;
      actorPatch["prototypeToken.height"] = snapshot.originalPrototypeToken.height;
      actorPatch["prototypeToken.texture.scaleX"] = snapshot.originalPrototypeToken.scaleX;
      actorPatch["prototypeToken.texture.scaleY"] = snapshot.originalPrototypeToken.scaleY;
    }
    if (typeof actor?.update === "function") {
      await actor.update(actorPatch);
    }

    // 3. Restore original dimensions for each tracked active token that still exists.
    for (const savedToken of snapshot.originalTokens ?? []) {
      const liveToken = isTokenDocAlive(savedToken, actor, runtime);
      if (liveToken && typeof liveToken.update === "function") {
        await liveToken.update({
          width: savedToken.width,
          height: savedToken.height,
          "texture.scaleX": savedToken.scaleX,
          "texture.scaleY": savedToken.scaleY,
        });
      }
    }

    // 4. Re-enable previously suppressed size-effect items/effects if still present.
    const restoredEffectIds = await restoreSuppressedSizeEffects(
      actor,
      snapshot.suppressedSizeEffectItems ?? [],
    );

    // 5. If a manager-applied actual size spell (e.g. Enlarge Person) was suppressed by this
    //    polymorph and just restored, re-apply its target size and preserve its snapshot so it
    //    is never orphaned at Medium size!
    const prevSizeSpell = snapshot.previousManagedSizeSpell;
    const restoredManagedSizeSpellActive = Boolean(
      prevSizeSpell
      && Array.isArray(prevSizeSpell.createdItemIds)
      && prevSizeSpell.createdItemIds.some((id) => restoredEffectIds.includes(id)),
    );
    if (restoredManagedSizeSpellActive && prevSizeSpell?.targetSize) {
      const restoredSpellSize = normalizeSizeKey(prevSizeSpell.targetSize);
      await applyTokenSizeToActor(actor, restoredSpellSize, runtime);
      const restoredSizeSpellSnapshot = {
        version: 1,
        activeFormId: prevSizeSpell.formId,
        activeFormName: prevSizeSpell.formName,
        activeFormType: "size-spell",
        appliedAt: Date.now(),
        originalSize,
        targetSize: restoredSpellSize,
        originalPrototypeToken: deepCloneJson(snapshot.originalPrototypeToken ?? null),
        originalTokens: deepCloneJson(snapshot.originalTokens ?? []),
        createdItemIds: deepCloneJson(prevSizeSpell.createdItemIds),
        effectiveSizeSpellItemIds: deepCloneJson(snapshot.effectiveSizeSpellItemIds ?? []),
        suppressedSizeEffectIds: [],
        suppressedSizeEffectItems: [],
        suppressedSizeSpells: [],
        previousActiveFormId: null,
        original_book_verified: false,
      };
      await writeFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY, restoredSizeSpellSnapshot);
      return {
        reverted: true,
        restoredSize: restoredSpellSize,
        restoredManagedSizeSpellId: prevSizeSpell.formId,
        removedItemIds: [...(snapshot.createdItemIds ?? [])],
        restoredEffectIds,
      };
    }

    // 6. Clear polymorph state flag cleanly.
    await deleteFlag(actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY);

    return {
      reverted: true,
      restoredSize: originalSize,
      removedItemIds: [...(snapshot.createdItemIds ?? [])],
      restoredEffectIds,
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  Live ApplicationV2 Window                                                 */
/* -------------------------------------------------------------------------- */

const BaseApplication = resolveApplicationBase();

export class AltPolymorphAppPF extends BaseApplication {
  #actor;
  #runtime;
  #familyFilter = "all";
  #searchQuery = "";
  #selectedFormId = "beast-shape-1-wolf";
  #catalogPage = 1;
  #previewTab = "stats";
  #renderAbortController = null;
  #restoreSearchSelection = null;
  #onCloseCallback = null;

  constructor(options = {}) {
    super({
      ...options,
      id: options.id ?? (options.actor?.id ? `${POLYMORPH_APP_CONFIG.id}-${options.actor.id}` : POLYMORPH_APP_CONFIG.id),
    });
    this.#actor = options.actor ?? null;
    this.#runtime = options.runtime ?? globalThis;
    this.#onCloseCallback = typeof options.onClose === "function" ? options.onClose : null;
    const snap = readFlag(this.#actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY);
    if (snap?.activeFormId) {
      this.#selectedFormId = snap.activeFormId;
    }
  }

  static DEFAULT_OPTIONS = {
    id: POLYMORPH_APP_CONFIG.id,
    classes: [
      "pf1n-app",
      "is-shell-managed",
      "pf1-next-polymorph-window",
      ALT_SHEET_DEFAULT_THEME,
    ],
    window: {
      title: "Polymorph & Wild Shape",
      resizable: true,
    },
    position: {
      width: 960,
      height: "auto",
    },
    actions: {
      "select-form": AltPolymorphAppPF.#onAction,
      "filter-family": AltPolymorphAppPF.#onAction,
      "apply-form": AltPolymorphAppPF.#onAction,
      "revert-form": AltPolymorphAppPF.#onAction,
      "clear-search": AltPolymorphAppPF.#onAction,
      "set-catalog-page": AltPolymorphAppPF.#onAction,
      "switch-preview-tab": AltPolymorphAppPF.#onAction,
    },
  };

  static PARTS = {
    body: {
      template: POLYMORPH_TEMPLATE,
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

  get selectedFormId() {
    return this.#selectedFormId;
  }

  get familyFilter() {
    return this.#familyFilter;
  }

  get searchQuery() {
    return this.#searchQuery;
  }

  async dispatchAction(actionName, _event = {}, target = {}) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      notifyUnauthorized(this.#runtime);
      return null;
    }

    switch (actionName) {
      case "select-form": {
        const formId = target?.dataset?.formId;
        if (formId) await this.selectForm(formId);
        return this.#selectedFormId;
      }
      case "filter-family": {
        const family = target?.dataset?.family ?? "all";
        await this.setFamilyFilter(family);
        return this.#familyFilter;
      }
      case "clear-search":
        await this.setSearchQuery("");
        return "";
      case "apply-form":
        return this.applySelectedForm(target?.dataset?.formId ?? this.#selectedFormId);
      case "revert-form":
        return this.revertCurrentForm();
      case "set-catalog-page": {
        const delta = Number(target?.dataset?.delta ?? 0);
        if (Number.isFinite(delta) && delta !== 0) {
          this.#catalogPage = Math.max(1, this.#catalogPage + Math.trunc(delta));
          await this.render({ force: true });
        }
        return this.#catalogPage;
      }
      case "switch-preview-tab": {
        const tab = target?.dataset?.tab;
        if (tab === "stats" || tab === "qualities") {
          this.#previewTab = tab;
          await this.render({ force: true });
        }
        return this.#previewTab;
      }
      default:
        return null;
    }
  }

  async render(options = {}, _options = {}) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      notifyUnauthorized(this.#runtime, "open the Polymorph Manager");
      return this;
    }
    return super.render(options, _options);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#renderAbortController?.abort();
    this.#renderAbortController = new AbortController();
    const { signal } = this.#renderAbortController;

    const searchInput = this.element?.querySelector?.('[data-role="polymorph-search"]');
    if (searchInput) {
      if (this.#restoreSearchSelection) {
        const { start, end } = this.#restoreSearchSelection;
        this.#restoreSearchSelection = null;
        searchInput.focus?.();
        if (typeof searchInput.setSelectionRange === "function" && typeof start === "number" && typeof end === "number") {
          try {
            searchInput.setSelectionRange(start, end);
          }
          catch { /* input type may not support selection range */ }
        }
      }
      if (typeof searchInput.addEventListener === "function") {
        searchInput.addEventListener("input", (ev) => {
          const inputEl = ev?.target;
          this.#searchQuery = String(inputEl?.value ?? "");
          this.#catalogPage = 1;
          this.#restoreSearchSelection = {
            start: inputEl?.selectionStart ?? this.#searchQuery.length,
            end: inputEl?.selectionEnd ?? this.#searchQuery.length,
          };
          this.render({ force: true });
        }, { signal });
      }
    }
  }

  _onClose(options) {
    this.#renderAbortController?.abort();
    this.#renderAbortController = null;
    this.#restoreSearchSelection = null;
    if (this.#actor) storeApp(this.#actor, null);
    this.#onCloseCallback?.(this);
    super._onClose?.(options);
  }

  async selectForm(formId) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) return false;
    if (typeof formId !== "string" || (!POLYMORPH_FORM_CATALOG[formId] && !(formId in NON_POLYMORPH_SIZE_SPELLS))) {
      return false;
    }
    this.#selectedFormId = formId;
    await this.render({ force: true });
    return true;
  }

  async setFamilyFilter(family) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) return;
    if (!FAMILY_GROUPS.some((g) => g.key === family)) return;
    this.#familyFilter = family;
    this.#catalogPage = 1;
    await this.render({ force: true });
  }

  async setSearchQuery(query) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) return;
    this.#searchQuery = String(query ?? "");
    this.#catalogPage = 1;
    await this.render({ force: true });
  }

  async applySelectedForm(formId = this.#selectedFormId) {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      notifyUnauthorized(this.#runtime, "apply a polymorph form");
      return { applied: false, reason: "unauthorized" };
    }
    const result = await applyLivePolymorphForm(this.#actor, formId, { runtime: this.#runtime });
    if (result.applied) {
      this.#selectedFormId = result.snapshot?.activeFormId ?? formId;
      const allEntries = listPolymorphCatalogEntries({
        actor: this.#actor,
        family: this.#familyFilter,
        query: this.#searchQuery,
      });
      const hitIdx = allEntries.findIndex((e) => e.id === this.#selectedFormId);
      if (hitIdx !== -1) {
        this.#catalogPage = Math.floor(hitIdx / 6) + 1;
      }
      await this.render({ force: true });
    }
    return result;
  }

  async revertCurrentForm() {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      notifyUnauthorized(this.#runtime, "revert a polymorph form");
      return { reverted: false, reason: "unauthorized" };
    }
    const result = await revertLivePolymorphForm(this.#actor, { runtime: this.#runtime });
    if (result.reverted) {
      await this.render({ force: true });
    }
    return result;
  }

  async _prepareContext() {
    if (!isActorOwnerOrGm(this.#actor, this.#runtime)) {
      return {
        authorized: false,
        actorName: "",
        isPolymorphed: false,
        activeFormName: null,
        originalSizeLabel: "",
        currentSizeLabel: "",
        families: [],
        forms: [],
        hasForms: false,
        preview: null,
        hasPreview: false,
        searchQuery: "",
        original_book_verified: false,
      };
    }

    const snapshot = readFlag(this.#actor, POLYMORPH_FLAG_SCOPE, POLYMORPH_FLAG_KEY) ?? null;
    const originalSize = snapshot?.originalSize
      ? normalizeSizeKey(snapshot.originalSize)
      : normalizeSizeKey(this.#actor?.system?.traits?.size);
    const liveSize = normalizeSizeKey(this.#actor?.system?.traits?.size, { preferLive: true });
    const snapshotTargetSize = snapshot?.targetSize
      ? normalizeSizeKey(snapshot.targetSize)
      : (snapshot?.activeFormType === "polymorph" && snapshot?.activeFormId
          ? (POLYMORPH_FORM_CATALOG[snapshot.activeFormId]?.rule?.targetSize ?? null)
          : null);
    const currentSize = snapshot && liveSize === originalSize && snapshotTargetSize && snapshotTargetSize !== originalSize
      ? snapshotTargetSize
      : liveSize;
    const forms = listPolymorphCatalogEntries({
      actor: this.#actor,
      family: this.#familyFilter,
      query: this.#searchQuery,
    }).map((entry) => ({
      ...entry,
      isSelected: entry.id === this.#selectedFormId,
    }));
    const pagedForms = paginateItems(forms, this.#catalogPage, 6, "forms");
    this.#catalogPage = pagedForms.page;

    const preview = previewPolymorphForm(this.#actor, this.#selectedFormId);
    const isPreviewActiveForm = Boolean(snapshot && preview && snapshot.activeFormId === preview.formId);
    let applyButtonLabel = "Apply Form";
    if (isPreviewActiveForm) {
      applyButtonLabel = "Current Form";
    }
    else if (preview?.kind === "size-spell") {
      applyButtonLabel = "Apply Size Spell";
    }
    else if (snapshot) {
      applyButtonLabel = "Switch Form";
    }

    return {
      authorized: true,
      actorName: String(this.#actor?.name ?? "Character"),
      isPolymorphed: Boolean(snapshot),
      activeFormId: snapshot?.activeFormId ?? null,
      activeFormName: snapshot?.activeFormName ?? null,
      activeFormType: snapshot?.activeFormType ?? null,
      suppressedEffectCount: Array.isArray(snapshot?.suppressedSizeEffectItems) ? snapshot.suppressedSizeEffectItems.length : 0,
      originalSize,
      originalSizeLabel: SIZE_LABELS[originalSize] ?? originalSize,
      currentSize,
      currentSizeLabel: SIZE_LABELS[currentSize] ?? currentSize,
      families: FAMILY_GROUPS.map((group) => ({
        ...group,
        isActive: group.key === this.#familyFilter,
      })),
      forms,
      pagedForms,
      hasForms: forms.length > 0,
      previewTab: this.#previewTab,
      isPreviewTabStats: this.#previewTab === "stats",
      isPreviewTabQualities: this.#previewTab === "qualities",
      searchQuery: this.#searchQuery,
      preview,
      hasPreview: Boolean(preview),
      isPreviewActiveForm,
      hasAbilityChanges: Boolean(preview?.abilityChanges?.length),
      hasSpeeds: Boolean(preview?.speeds?.length),
      hasSenses: Boolean(preview?.senses?.length),
      hasNaturalAttacks: Boolean(preview?.naturalAttacks?.length),
      hasSuppressionWarnings: Boolean(preview?.suppressionWarnings?.length),
      hasSpecialQualities: Boolean(preview?.specialQualities?.length),
      hasGearSuppressed: Boolean(preview?.gearSummary?.suppressedNames?.length),
      hasWildArmorRetained: Boolean(preview?.gearSummary?.retainedWildArmor?.length),
      applyButtonLabel,
      applyButtonDisabledReason: isPreviewActiveForm ? "This form is currently active." : "",
      original_book_verified: false,
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  Launcher, Header Button Integration & `init`-Safe Registration            */
/* -------------------------------------------------------------------------- */

function getExistingApp(actor) {
  if (!actor || typeof actor !== "object") return null;
  const key = getActorLockKey(actor);
  return singletonAppsByActor.get(actor) ?? (key ? singletonAppsByKey.get(key) : null) ?? null;
}

function storeApp(actor, app) {
  if (!actor || typeof actor !== "object") return;
  const key = getActorLockKey(actor);
  if (app) {
    singletonAppsByActor.set(actor, app);
    if (key) singletonAppsByKey.set(key, app);
  }
  else {
    singletonAppsByActor.delete(actor);
    if (key) singletonAppsByKey.delete(key);
  }
}

/**
 * Opens or focuses the Polymorph & Wild Shape Manager for `actor`.
 * Strictly returns `null` when invoked by a non-owner, non-GM user.
 */
export function openPolymorphManager(actor, options = {}) {
  const runtime = options.runtime ?? globalThis;
  if (!isActorOwnerOrGm(actor, runtime)) {
    notifyUnauthorized(runtime, "open the Polymorph Manager");
    return null;
  }

  let app = getExistingApp(actor);
  if (!app || options.freshInstance) {
    app = new AltPolymorphAppPF({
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
 * Adds a Polymorph header button to Foundry v14 `ApplicationV2` actor sheets
 * (`getHeaderControlsApplicationV2`) or legacy actor sheets (`getActorSheetHeaderButtons`).
 * Strictly skips actors the current user does not own (unless GM).
 */
export function attachPolymorphHeaderControl(sheet, controls, options = {}) {
  if (!sheet || !Array.isArray(controls)) return false;
  if (sheet instanceof AltPolymorphAppPF) return false;
  const doc = sheet.document ?? null;
  if (!doc || doc.documentName !== "Actor") return false;
  const runtime = options.runtime ?? globalThis;
  const actor = doc;
  if (!isActorOwnerOrGm(actor, runtime)) return false;

  const alreadyPresent = controls.some((c) => c?.action === POLYMORPH_APP_CONFIG.headerControlAction || c?.class === "pf1-polymorph-header-btn");
  if (alreadyPresent) return true;

  const openFn = options.onOpen ?? (() => openPolymorphManager(actor, { runtime }));
  if (options.legacy === true) {
    controls.unshift({
      label: POLYMORPH_APP_CONFIG.headerControlLabel,
      class: "pf1-polymorph-header-btn",
      icon: POLYMORPH_APP_CONFIG.headerControlIcon,
      onclick: () => openFn(),
    });
  }
  else {
    controls.push({
      action: POLYMORPH_APP_CONFIG.headerControlAction,
      icon: POLYMORPH_APP_CONFIG.headerControlIcon,
      label: POLYMORPH_APP_CONFIG.headerControlLabel,
      onClick: () => openFn(),
    });
  }
  return true;
}

/**
 * Registers `init`-safe hooks for Polymorph header buttons, live actor refresh,
 * and API exposure (`pf1.applications.polymorphUI`). Returns a controller with
 * clean `teardown()`.
 */
export function registerPolymorphUI(runtime = globalThis) {
  let tornDown = false;
  const registeredHooks = [];
  const openApps = new Set();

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
    const app = openPolymorphManager(actor, {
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
    return attachPolymorphHeaderControl(sheet, controls, {
      runtime,
      legacy: false,
      onOpen: () => open(sheet?.document),
    });
  };

  const handleActorSheetHeaderButtons = (sheet, buttons) => {
    if (tornDown) return false;
    return attachPolymorphHeaderControl(sheet, buttons, {
      runtime,
      legacy: true,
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

  const onItemChange = (item) => {
    const parent = item?.parent ?? item?.actor ?? null;
    if (parent) onActorChange(parent);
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
  registerHook("getActorSheetHeaderButtons", handleActorSheetHeaderButtons);
  registerHook("updateActor", onActorChange);
  registerHook("createItem", onItemChange);
  registerHook("updateItem", onItemChange);
  registerHook("deleteItem", onItemChange);

  const controller = {
    get isRegistered() {
      return !tornDown;
    },
    open,
    close,
    getApp: (actor) => getExistingApp(actor),
    applyForm: (actor, formId, options = {}) => applyLivePolymorphForm(actor, formId, { ...options, runtime }),
    revertForm: (actor, options = {}) => revertLivePolymorphForm(actor, { ...options, runtime }),
    handleHeaderControls,
    handleActorSheetHeaderButtons,
    teardown,
  };

  return controller;
}
