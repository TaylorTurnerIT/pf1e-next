/**
 * PF1e-Next Foundry VTT v14 Live Spatial Canvas Aura Bridge.
 *
 * Pure-bridge architecture (zero hard globals; all Foundry runtime hooks are
 * injectable for deterministic Vitest testing). Synchronizes `AuraManager`
 * evaluations across scene tokens on GM-authoritative canvas/document hooks:
 * - Strict 2D/3D PF1e 1-2-1-2 diagonal distance & v14 `document.level` isolation
 * - Foundry wall Line-of-Effect (`CONFIG.Canvas.polygonBackends.move.testCollision`)
 * - Two-pass Antimagic Field suppression (`Su`/`Sp`/`spell`/`magic-item` vs `Ex`/`mundane`)
 * - Deterministic enter/exit cleanup via `flags.pf1-next.auraRules`,
 *   `flags.pf1-next.auraState`, and `flags.pf1-next.auraManaged` ActiveEffects
 * - Privacy-safe redaction for hidden / `SECRET` (-2) emitters
 *
 * Provenance: original_book_verified: false.
 */

import {
  AuraManager,
  DEFAULT_TOKEN_SPATIAL_REGISTRY,
  createAntimagicField,
  createAntipaladinAuraOfCowardice,
  createAntipaladinAuraOfDespair,
  createAuraOfDoom,
  createAuraOfHeroism,
  createAuraOfMenace,
  createAuraOfProtection,
  createBardicDirgeOfDoom,
  createBardicInspireCourage,
  createBardicInspireGreatness,
  createBardicInspireHeroics,
  createBlessAura,
  createCavalierBanner,
  createDeflectionAura,
  createDestructiveAura,
  createDraconicMaliceAura,
  createFearAura,
  createFlagbearerAura,
  createFrightfulPresenceAura,
  createGreatDespairAura,
  createHolyOrUnholyAura,
  createMagicCircleAgainstChaos,
  createMagicCircleAgainstEvil,
  createMagicCircleAgainstGood,
  createMagicCircleAgainstLaw,
  createMentalStaticAura,
  createPaladinAuraOfCourage,
  createPaladinAuraOfFaith,
  createPaladinAuraOfJustice,
  createPaladinAuraOfResolve,
  createPaladinAuraOfRighteousness,
  createPlacedCanvasAura,
  createPlacedZoneAuraFromPreset,
  createPoisonSporeCloudAura,
  createPrayerAura,
  createProtectiveWardAura,
  createSacrilegiousAura,
  createSkaldInspiredRage,
  createStenchAura,
  evaluateSpatialAuras,
} from "../../combat-next/aura-manager.ts";
import {
  DEMORALIZE_ACTION_SPECS,
  buildDemoralizeChatCardViewModel,
  createPlacedAreaEffectRegionData,
  detectActorDemoralizeModifiers,
  evaluateAreaDemoralize,
  evaluateDemoralizeTarget,
} from "../../combat-next/demoralize-and-area-effects.ts";

// Canonical slug equivalence map so Stage 4 `Aura` Rule Elements and built-in canonical
// emitters never double-stack on the same actor (e.g. `inspire-courage` vs `bard-inspire-courage`).
const CANONICAL_AURA_SLUG_ALIASES = Object.freeze({
  "inspire-courage": "bard-inspire-courage",
  "bard-inspire-courage": "bard-inspire-courage",
  "inspire-greatness": "bard-inspire-greatness",
  "bard-inspire-greatness": "bard-inspire-greatness",
  "inspire-heroics": "bard-inspire-heroics",
  "bard-inspire-heroics": "bard-inspire-heroics",
  "dirge-of-doom": "bard-dirge-of-doom",
  "bard-dirge-of-doom": "bard-dirge-of-doom",
  "inspired-rage": "skald-inspired-rage",
  "skald-inspired-rage": "skald-inspired-rage",
  banner: "cavalier-banner",
  "greater-banner": "cavalier-banner",
  "samurai-banner": "cavalier-banner",
  "cavalier-banner": "cavalier-banner",
  "feat-flagbearer": "flagbearer",
  flagbearer: "flagbearer",
  "aura-of-courage": "paladin-aura-of-courage",
  "paladin-aura-of-courage": "paladin-aura-of-courage",
  "aura-of-faith": "paladin-aura-of-faith",
  "paladin-aura-of-faith": "paladin-aura-of-faith",
  "aura-of-resolve": "paladin-aura-of-resolve",
  "paladin-aura-of-resolve": "paladin-aura-of-resolve",
  "aura-of-righteousness": "paladin-aura-of-righteousness",
  "paladin-aura-of-righteousness": "paladin-aura-of-righteousness",
  "aura-of-justice": "paladin-aura-of-justice",
  "paladin-aura-of-justice": "paladin-aura-of-justice",
  "aura-of-cowardice": "antipaladin-aura-of-cowardice",
  "antipaladin-aura-of-cowardice": "antipaladin-aura-of-cowardice",
  "aura-of-despair": "antipaladin-aura-of-despair",
  "antipaladin-aura-of-despair": "antipaladin-aura-of-despair",
  "aura-of-protection-domain-power": "aura-of-protection",
  "aura-of-protection-blessing": "aura-of-protection",
  "aura-of-protection": "aura-of-protection",
  "domain-destructive-aura": "destructive-aura",
  "destructive-aura": "destructive-aura",
  "subdomain-deflection-aura": "deflection-aura",
  "deflection-aura": "deflection-aura",
  "subdomain-aura-of-heroism": "aura-of-heroism",
  "aura-of-heroism": "aura-of-heroism",
  "wizard-protective-ward": "protective-ward",
  "protective-ward": "protective-ward",
});

/**
 * Canonical runtime aura handlers wired in `collectTokenAuraSources()` and
 * `createPlacedZoneAuraFromPreset()`, exported for automated catalog completeness audits.
 */
export const CANONICAL_RUNTIME_AURA_HANDLERS = Object.freeze([
  Object.freeze({ slug: "antimagic-field", kind: "token-aura", matchPattern: /\bantimagic\s+field\b/i }),
  Object.freeze({ slug: "magic-circle-against-evil", kind: "token-aura", matchPattern: /\bmagic\s+circle\s+against\s+evil\b/i }),
  Object.freeze({ slug: "magic-circle-against-good", kind: "token-aura", matchPattern: /\bmagic\s+circle\s+against\s+good\b/i }),
  Object.freeze({ slug: "magic-circle-against-law", kind: "token-aura", matchPattern: /\bmagic\s+circle\s+against\s+law\b/i }),
  Object.freeze({ slug: "magic-circle-against-chaos", kind: "token-aura", matchPattern: /\bmagic\s+circle\s+against\s+chaos\b/i }),
  Object.freeze({ slug: "paladin-aura-of-courage", kind: "token-aura", matchPattern: /\baura\s+of\s+courage\b/i }),
  Object.freeze({ slug: "paladin-aura-of-faith", kind: "token-aura", matchPattern: /\baura\s+of\s+faith\b/i }),
  Object.freeze({ slug: "paladin-aura-of-resolve", kind: "token-aura", matchPattern: /\baura\s+of\s+resolve\b/i }),
  Object.freeze({ slug: "paladin-aura-of-righteousness", kind: "token-aura", matchPattern: /\baura\s+of\s+righteousness\b/i }),
  Object.freeze({ slug: "paladin-aura-of-justice", kind: "token-aura", matchPattern: /\baura\s+of\s+justice\b/i }),
  Object.freeze({ slug: "antipaladin-aura-of-cowardice", kind: "token-aura", matchPattern: /\baura\s+of\s+cowardice\b/i }),
  Object.freeze({ slug: "antipaladin-aura-of-despair", kind: "token-aura", matchPattern: /\baura\s+of\s+despair\b/i }),
  Object.freeze({ slug: "draconic-malice", kind: "token-aura", matchPattern: /\bdraconic\s+malice\b/i }),
  Object.freeze({ slug: "holy-aura", kind: "token-aura", matchPattern: /\bholy\s+aura\b/i }),
  Object.freeze({ slug: "unholy-aura", kind: "token-aura", matchPattern: /\bunholy\s+aura\b/i }),
  Object.freeze({ slug: "bless", kind: "token-aura", matchPattern: /^bless$/i }),
  Object.freeze({ slug: "prayer", kind: "token-aura", matchPattern: /^prayer$/i }),
  Object.freeze({ slug: "aura-of-doom", kind: "token-aura", matchPattern: /\baura\s+of\s+doom\b/i }),
  Object.freeze({ slug: "destructive-aura", kind: "token-aura", matchPattern: /\bdestructive\s+aura\b/i }),
  Object.freeze({ slug: "deflection-aura", kind: "token-aura", matchPattern: /\bdeflection\s+aura\b/i }),
  Object.freeze({ slug: "aura-of-protection", kind: "token-aura", matchPattern: /\baura\s+of\s+protection\b/i }),
  Object.freeze({ slug: "aura-of-heroism", kind: "token-aura", matchPattern: /\baura\s+of\s+heroism\b/i }),
  Object.freeze({ slug: "aura-of-menace", kind: "token-aura", matchPattern: /\baura\s+of\s+menace\b/i }),
  Object.freeze({ slug: "protective-ward", kind: "token-aura", matchPattern: /\bprotective\s+ward\b/i }),
  Object.freeze({ slug: "flagbearer", kind: "token-aura", matchPattern: /\bflagbearer\b/i }),
  Object.freeze({ slug: "cavalier-banner", kind: "token-aura", matchPattern: /\b(?:greater\s+)?banner(?:\s*\(sam\))?$/i }),
  Object.freeze({ slug: "bard-inspire-courage", kind: "token-aura", matchPattern: /\binspire\s+courage\b/i }),
  Object.freeze({ slug: "bard-inspire-greatness", kind: "token-aura", matchPattern: /\binspire\s+greatness\b/i }),
  Object.freeze({ slug: "bard-inspire-heroics", kind: "token-aura", matchPattern: /\binspire\s+heroics\b/i }),
  Object.freeze({ slug: "bard-dirge-of-doom", kind: "token-aura", matchPattern: /\bdirge\s+of\s+doom\b/i }),
  Object.freeze({ slug: "skald-inspired-rage", kind: "token-aura", matchPattern: /\binspired\s+rage\b|^raging\s+song$/i }),
  Object.freeze({ slug: "fear-aura", kind: "token-aura", matchPattern: /\bfear\s+aura\b/i }),
  Object.freeze({ slug: "frightful-presence", kind: "token-aura", matchPattern: /\bfrightful\s+presence\b/i }),
  Object.freeze({ slug: "stench", kind: "token-aura", matchPattern: /^stench$/i }),
  Object.freeze({ slug: "mental-static-aura", kind: "token-aura", matchPattern: /\bmental\s+static\s+aura\b/i }),
  Object.freeze({ slug: "great-despair-aura", kind: "token-aura", matchPattern: /\bgreat\s+despair\s+aura\b/i }),
  Object.freeze({ slug: "sacrilegious-aura", kind: "token-aura", matchPattern: /\bsacrilegious\s+aura\b/i }),
  Object.freeze({ slug: "poison-spore-cloud", kind: "token-aura", matchPattern: /\bpoison\s+spore\s+cloud\b/i }),
  Object.freeze({ slug: "guarded-hearth", kind: "placed-zone", matchPattern: /\bguarded\s+hearth\b/i }),
  Object.freeze({ slug: "consecrate", kind: "placed-zone", matchPattern: /^consecrate$/i }),
  Object.freeze({ slug: "desecrate", kind: "placed-zone", matchPattern: /^desecrate$/i }),
  Object.freeze({ slug: "silence", kind: "placed-zone", matchPattern: /^silence$/i }),
  Object.freeze({ slug: "fog-cloud", kind: "placed-zone", matchPattern: /^fog\s+cloud$/i }),
  Object.freeze({ slug: "obscuring-mist", kind: "placed-zone", matchPattern: /^obscuring\s+mist$/i }),
  Object.freeze({ slug: "stinking-cloud", kind: "placed-zone", matchPattern: /^stinking\s+cloud$/i }),
  Object.freeze({ slug: "deeper-darkness", kind: "placed-zone", matchPattern: /^deeper\s+darkness$/i }),
  Object.freeze({ slug: "web", kind: "placed-zone", matchPattern: /^web$/i }),
  Object.freeze({ slug: "black-tentacles", kind: "placed-zone", matchPattern: /^black\s+tentacles$/i }),
  Object.freeze({ slug: "entangle", kind: "placed-zone", matchPattern: /^entangle$/i }),
  Object.freeze({ slug: "cloudkill", kind: "placed-zone", matchPattern: /^cloudkill$/i }),
]);

function canonicalizeAuraSlug(rawSlug) {
  const norm = String(rawSlug ?? "").trim().toLowerCase();
  return CANONICAL_AURA_SLUG_ALIASES[norm] ?? norm;
}

function collectActiveActorModeToggles(actor) {
  const active = new Set();
  const activeStances = actor?.flags?.["pf1-next"]?.activeStances;
  if (Array.isArray(activeStances)) {
    for (const entry of activeStances) {
      const key = String(entry ?? "").trim();
      if (key) active.add(key);
    }
  }
  const rollOptions = actor?.flags?.["pf1-next"]?.rollOptions ?? actor?.flags?.pf1?.rollOptions;
  if (rollOptions && typeof rollOptions === "object") {
    for (const [key, val] of Object.entries(rollOptions)) {
      const normKey = String(key ?? "").trim();
      if (!normKey || val === undefined || val === null) continue;
      if (val === false || val === "" || (Array.isArray(val) && val.length === 0)) active.delete(normKey);
      else if (val) active.add(normKey);
    }
  }
  return active;
}

function resolveInspireCourageBonusForActor(actor, items, bardLevel, explicitItem = null) {
  const candidateItems = explicitItem
    ? [explicitItem]
    : items.filter((i) => i && !i.system?.disabled && /\binspire\s+courage\b/i.test(String(i.name ?? "")));
  for (const item of candidateItems) {
    const explicitOverride = Number(item.flags?.["pf1-next"]?.inspireBonus);
    if (Number.isFinite(explicitOverride) && explicitOverride >= 1) {
      return Math.floor(explicitOverride);
    }
  }
  const actorOverride = Number(actor?.flags?.["pf1-next"]?.inspireBonus);
  if (Number.isFinite(actorOverride) && actorOverride >= 1) {
    return Math.floor(actorOverride);
  }
  const rawLevel = Number(explicitItem?.system?.level);
  const effectiveLvl = Number.isFinite(rawLevel) && rawLevel >= 1
    ? Math.floor(rawLevel)
    : Math.max(1, Math.floor(bardLevel));
  return 1 + Math.floor((effectiveLvl + 1) / 6);
}

// CRB p. 61: Conscious-only class auras drop when unconscious, dead, asleep, or dying
// (NOT when merely paralyzed/bound/helpless while conscious!).
const INCAPACITATING_STATUSES = new Set(["dead", "unconscious", "sleep", "dying"]);

function actorRemainsConsciousAtNegativeHp(actor) {
  const items = Array.from(actor?.items ?? []);
  return items.some((it) => {
    if (!it || it.system?.disabled) return false;
    const n = String(it.name ?? "").trim().toLowerCase();
    return /\bdiehard\b|\bferocity\b/.test(n);
  });
}

/**
 * Maps Foundry v14 numeric token dispositions (`-2..1`) to AuraManager dispositions.
 *
 * @param {number|string|undefined} raw
 * @returns {"friendly"|"neutral"|"hostile"|"secret"}
 */
export function mapFoundryDisposition(raw) {
  if (raw === "friendly" || raw === "neutral" || raw === "hostile" || raw === "secret") return raw;
  const n = Number(raw);
  if (n === 1) return "friendly";
  if (n === -1) return "hostile";
  if (n === -2) return "secret";
  return "neutral";
}

/**
 * Returns true if the actor is unconscious, dead, dying, helpless, or at negative HP.
 * Used to pause conscious-only class auras (CRB p. 61: Paladin Aura of Courage).
 *
 * @param {any} actor
 * @returns {boolean}
 */
export function isActorUnconsciousOrDead(actor) {
  if (!actor) return true;
  const statuses = actor.statuses instanceof Set
    ? actor.statuses
    : new Set(Array.isArray(actor.statuses) ? actor.statuses : []);
  const consciousAtNegHp = actorRemainsConsciousAtNegativeHp(actor);
  for (const st of statuses) {
    const norm = String(st).trim().toLowerCase();
    if (norm === "dying" && consciousAtNegHp) continue;
    if (INCAPACITATING_STATUSES.has(norm)) return true;
  }
  const hpVal = actor.system?.attributes?.hp?.value;
  if (typeof hpVal === "number" && Number.isFinite(hpVal) && hpVal < 0 && !consciousAtNegHp) return true;
  return false;
}

/**
 * Extracts base condition/effect immunities for a token's actor before aura resolution.
 *
 * @param {any} actor
 * @returns {string[]}
 */
export function extractActorBaseImmunities(actor) {
  const out = new Set();
  const stage4Imm = actor?.pf1eNext?.stage4?.derived?.defenses?.conditionImmunities;
  if (Array.isArray(stage4Imm)) {
    for (const entry of stage4Imm) {
      const s = String(entry ?? "").trim().toLowerCase();
      if (s) out.add(s);
    }
  }
  if (typeof actor?.getConditionImmunities === "function") {
    try {
      const native = actor.getConditionImmunities();
      if (native) {
        for (const entry of native) {
          const s = String(entry ?? "").trim().toLowerCase();
          if (s) out.add(s);
        }
      }
    }
    catch {
      // Ignore partial mock actors
    }
  }
  return [...out];
}

/**
 * Converts a Foundry Token placeable (or TokenDocument) into a `SpatialToken`.
 *
 * @param {any} tokenLike
 * @param {number} [gridSizePx=100]
 * @returns {import("../../combat-next/aura-manager.ts").SpatialToken}
 */
export function buildSpatialTokenFromPlaceable(tokenLike, gridSizePx = 100) {
  const doc = tokenLike?.document ?? tokenLike;
  const actor = tokenLike?.actor ?? doc?.actor ?? null;
  const px = Number.isFinite(gridSizePx) && gridSizePx > 0 ? gridSizePx : 100;
  const rawX = Number(doc?.x ?? tokenLike?.x ?? 0);
  const rawY = Number(doc?.y ?? tokenLike?.y ?? 0);
  const footprintSquares = Math.max(1, Math.round(Number(doc?.width ?? 1)));
  const footprintHeightSquares = Math.max(1, Math.round(Number(doc?.height ?? doc?.width ?? 1)));
  const rawLevel = doc?.level;
  const levelId = typeof rawLevel === "string" && rawLevel.trim().length > 0 ? rawLevel.trim() : null;
  const disp = mapFoundryDisposition(doc?.disposition);
  const rawRotation = Number(doc?.rotation ?? 0);
  // Foundry token rotation 0° faces South (+Y = 90° in standard atan2 coordinates)
  const facingDeg = (((rawRotation + 90) % 360) + 360) % 360;
  const faction = doc?.flags?.["pf1-next"]?.faction ?? actor?.flags?.["pf1-next"]?.faction;
  const statuses = actor?.statuses instanceof Set
    ? actor.statuses
    : new Set(Array.isArray(actor?.statuses) ? actor.statuses : []);
  const normStatuses = new Set(Array.from(statuses, (s) => String(s).trim().toLowerCase()));
  const rawHd = Number(actor?.system?.attributes?.hd?.total ?? actor?.system?.details?.level?.value);
  const hitDice = Number.isFinite(rawHd) && rawHd > 0 ? Math.floor(rawHd) : undefined;
  const explicitSecretHostile = doc?.flags?.["pf1-next"]?.secretHostile ?? actor?.flags?.["pf1-next"]?.secretHostile;
  const secretHostile = disp === "secret"
    ? (explicitSecretHostile === undefined ? !actor?.hasPlayerOwner : Boolean(explicitSecretHostile))
    : undefined;

  return {
    id: String(doc?.id ?? tokenLike?.id ?? ""),
    name: String(doc?.name ?? tokenLike?.name ?? actor?.name ?? "Token"),
    x: Math.round(rawX / px),
    y: Math.round(rawY / px),
    elevationFt: Number(doc?.elevation ?? 0),
    levelId,
    footprintSquares,
    footprintHeightSquares,
    disposition: disp,
    ...(typeof faction === "string" && faction.trim() ? { faction: faction.trim() } : {}),
    hidden: Boolean(doc?.hidden || disp === "secret"),
    ...(secretHostile === undefined ? {} : { secretHostile }),
    facingDeg,
    baseImmunities: extractActorBaseImmunities(actor),
    ...(hitDice === undefined ? {} : { hitDice }),
    ...(normStatuses.has("deaf") || normStatuses.has("deafened") ? { isDeafened: true } : {}),
    ...(normStatuses.has("blind") || normStatuses.has("blinded") ? { isBlinded: true } : {}),
  };
}

/**
 * Collects all active `SpatialAuraSource` emitters hosted by a token/actor.
 * Combines Rule-Element `Aura` rules (`stage4.derived.auras` + `flags.pf1-next.emittedAuras`)
 * with canonical PF1e class features and active buffs, deduplicating by slug.
 *
 * @param {any} tokenLike
 * @param {any} actor
 * @returns {import("../../combat-next/aura-manager.ts").SpatialAuraSource[]}
 */
export function collectTokenAuraSources(tokenLike, actor) {
  const doc = tokenLike?.document ?? tokenLike;
  const tokenId = String(doc?.id ?? tokenLike?.id ?? "");
  if (!tokenId || !actor) return [];

  const unconscious = isActorUnconsciousOrDead(actor);
  const isSecretOrHidden = Boolean(doc?.hidden || mapFoundryDisposition(doc?.disposition) === "secret");
  const sources = [];
  const seenSlugs = new Set();

  const pushSource = (src, requiresConscious = true) => {
    if (!src?.rule?.slug) return;
    if (requiresConscious && unconscious) return;
    const slug = canonicalizeAuraSlug(src.rule.slug);
    if (seenSlugs.has(slug)) return;
    seenSlugs.add(slug);
    const defaultShowToPlayers = !isSecretOrHidden && src.rule.visual?.showToPlayers !== false;
    sources.push({
      ...src,
      showToPlayers: isSecretOrHidden ? false : (src.showToPlayers ?? defaultShowToPlayers),
    });
  };

  // Pre-compute actor class levels & active Stance Dock / RollOption toggles so toggleable
  // canonical auras (Inspire Courage, Dirge of Doom, Aura of Justice) emit with full PF1e
  // sensory, scaling, and non-escalation metadata before generic Stage-4 fallback rules.
  const items = Array.from(actor.items ?? []);
  const chaMod = Number(actor.system?.abilities?.cha?.mod ?? 0);
  const paladinLevel = Number(
    actor.classes?.paladin?.level
    ?? items.find((i) => i.type === "class" && /paladin/i.test(String(i.name ?? "")))?.system?.level
    ?? actor.system?.details?.level?.value
    ?? 1,
  );
  const bardLevel = Number(
    actor.classes?.bard?.level
    ?? items.find((i) => i.type === "class" && /\bbard\b/i.test(String(i.name ?? "")))?.system?.level
    ?? 1,
  );
  const skaldLevel = Number(
    actor.classes?.skald?.level
    ?? items.find((i) => i.type === "class" && /\bskald\b/i.test(String(i.name ?? "")))?.system?.level
    ?? 1,
  );
  const bannerLevel = Number(
    actor.classes?.cavalier?.level
    ?? actor.classes?.samurai?.level
    ?? items.find((i) => i.type === "class" && /\b(?:cavalier|samurai)\b/i.test(String(i.name ?? "")))?.system?.level
    ?? actor.system?.details?.level?.value
    ?? 5,
  );
  const clericOrWarpriestLevel = Number(
    actor.classes?.cleric?.level
    ?? actor.classes?.warpriest?.level
    ?? actor.classes?.inquisitor?.level
    ?? items.find((i) => i.type === "class" && /\b(?:cleric|warpriest|inquisitor|druid)\b/i.test(String(i.name ?? "")))?.system?.level
    ?? actor.system?.details?.level?.value
    ?? 8,
  );
  const wizardLevel = Number(
    actor.classes?.wizard?.level
    ?? items.find((i) => i.type === "class" && /\bwizard\b/i.test(String(i.name ?? "")))?.system?.level
    ?? actor.system?.details?.level?.value
    ?? 1,
  );
  const hasGreaterBanner = items.some((i) => !i?.system?.disabled && /\bgreater\s+banner\b/i.test(String(i?.name ?? "")));
  const hasBannerOfAncientKings = items.some((i) => !i?.system?.disabled && /\bbanner\s+of\s+the\s+ancient\s+kings\b/i.test(String(i?.name ?? "")));
  const activeModes = collectActiveActorModeToggles(actor);

  // 0. Active Stance Dock / RollOption toggleable canonical auras
  if (activeModes.has("self:mode:inspire-courage")) {
    const bonus = resolveInspireCourageBonusForActor(actor, items, bardLevel);
    pushSource(createBardicInspireCourage(tokenId, bonus), true);
  }
  if (activeModes.has("self:mode:inspire-greatness")) {
    pushSource(createBardicInspireGreatness(tokenId), true);
  }
  if (activeModes.has("self:mode:inspire-heroics")) {
    pushSource(createBardicInspireHeroics(tokenId), true);
  }
  if (activeModes.has("self:mode:dirge-of-doom")) {
    pushSource(createBardicDirgeOfDoom(tokenId), true);
  }
  if (activeModes.has("self:mode:inspired-rage")) {
    pushSource(createSkaldInspiredRage(tokenId, skaldLevel), true);
  }
  if (activeModes.has("self:mode:banner")) {
    pushSource(createCavalierBanner(tokenId, bannerLevel, { greaterBanner: hasGreaterBanner }), true);
  }
  if (activeModes.has("self:mode:flagbearer")) {
    pushSource(createFlagbearerAura(tokenId, { bonus: hasBannerOfAncientKings ? 2 : 1 }), true);
  }
  if (activeModes.has("self:mode:aura-of-justice")) {
    pushSource(createPaladinAuraOfJustice(tokenId, { paladinChaMod: chaMod, paladinLevel }), true);
  }
  if (activeModes.has("self:ability:destructive-aura")) {
    pushSource(createDestructiveAura(tokenId, clericOrWarpriestLevel), true);
  }
  if (activeModes.has("self:ability:deflection-aura")) {
    pushSource(createDeflectionAura(tokenId), true);
  }
  if (activeModes.has("self:ability:aura-of-protection-domain-power") || activeModes.has("self:ability:aura-of-protection-blessing")) {
    pushSource(createAuraOfProtection(tokenId, clericOrWarpriestLevel), true);
  }
  if (activeModes.has("self:ability:aura-of-heroism")) {
    pushSource(createAuraOfHeroism(tokenId), true);
  }
  if (activeModes.has("self:ability:aura-of-menace")) {
    const wisMod = Number(actor.system?.abilities?.wis?.mod ?? 0);
    pushSource(createAuraOfMenace(tokenId, { saveDc: 10 + Math.floor(clericOrWarpriestLevel / 2) + wisMod }), true);
  }
  if (activeModes.has("self:ability:protective-ward")) {
    pushSource(createProtectiveWardAura(tokenId, wizardLevel), true);
  }

  // 1. Explicit PF1e-Next Rule Element `Aura` sources from Stage 4 or actor flags
  const stage4Auras = actor.pf1eNext?.stage4?.derived?.auras;
  if (Array.isArray(stage4Auras)) {
    for (const rule of stage4Auras) {
      if (!rule || rule.ignored) continue;
      const powerType = rule.powerType ?? (rule.suppressesMagic ? "spell" : "Su");
      const requiresConscious = powerType !== "spell" && powerType !== "magic-item";
      pushSource(
        {
          id: String(rule.id ?? `aura:${rule.slug}:${tokenId}`),
          emitterTokenId: tokenId,
          rule,
          powerType,
          resolvedRadiusFt: Number(rule.radiusFt),
          showToPlayers: !isSecretOrHidden && rule.visual?.showToPlayers !== false,
        },
        requiresConscious,
      );
    }
  }

  const flagAuras = actor.flags?.["pf1-next"]?.emittedAuras;
  if (Array.isArray(flagAuras)) {
    for (const entry of flagAuras) {
      if (!entry?.rule || entry.active === false) continue;
      const powerType = entry.powerType ?? "Su";
      const requiresConscious = powerType !== "spell" && powerType !== "magic-item";
      pushSource(
        {
          ...entry,
          id: String(entry.id ?? entry.rule.id ?? `aura:${entry.rule.slug}:${tokenId}`),
          emitterTokenId: tokenId,
          powerType,
        },
        requiresConscious,
      );
    }
  }

  // 2. Canonical PF1e class features and active buffs on `actor.items`
  for (const item of items) {
    if (!item) continue;
    const type = String(item.type ?? "");
    const name = String(item.name ?? "").trim().toLowerCase();
    const isBuff = type === "buff";
    const isFeature = type === "feat";
    if (!isBuff && !isFeature) continue;

    if (isBuff && !item.system?.active) continue;
    if (isFeature && item.system?.disabled) continue;

    const explicitlyActive = isBuff || Boolean(item.flags?.["pf1-next"]?.auraActive);

    if (name.includes("antimagic field") && explicitlyActive) {
      pushSource(createAntimagicField(tokenId), false);
    }
    else if (name.includes("magic circle against evil") && explicitlyActive) {
      pushSource(createMagicCircleAgainstEvil(tokenId), false);
    }
    else if (name.includes("magic circle against good") && explicitlyActive) {
      pushSource(createMagicCircleAgainstGood(tokenId), false);
    }
    else if (name.includes("magic circle against law") && explicitlyActive) {
      pushSource(createMagicCircleAgainstLaw(tokenId), false);
    }
    else if (name.includes("magic circle against chaos") && explicitlyActive) {
      pushSource(createMagicCircleAgainstChaos(tokenId), false);
    }
    else if (name.includes("aura of courage")) {
      pushSource(createPaladinAuraOfCourage(tokenId), true);
    }
    else if (name.includes("aura of faith")) {
      pushSource(createPaladinAuraOfFaith(tokenId), true);
    }
    else if (name.includes("aura of resolve")) {
      pushSource(createPaladinAuraOfResolve(tokenId), true);
    }
    else if (name.includes("aura of righteousness")) {
      pushSource(createPaladinAuraOfRighteousness(tokenId), true);
    }
    else if (name.includes("aura of justice") && explicitlyActive) {
      pushSource(createPaladinAuraOfJustice(tokenId, { paladinChaMod: chaMod, paladinLevel }), true);
    }
    else if (name.includes("aura of cowardice")) {
      pushSource(createAntipaladinAuraOfCowardice(tokenId), true);
    }
    else if (name.includes("aura of despair")) {
      pushSource(createAntipaladinAuraOfDespair(tokenId), true);
    }
    else if (name.includes("draconic malice") && explicitlyActive) {
      pushSource(createDraconicMaliceAura(tokenId), false);
    }
    else if (name.includes("holy aura") && explicitlyActive) {
      pushSource(createHolyOrUnholyAura(tokenId, "holy"), false);
    }
    else if (name.includes("unholy aura") && explicitlyActive) {
      pushSource(createHolyOrUnholyAura(tokenId, "unholy"), false);
    }
    else if (name === "bless" && explicitlyActive) {
      pushSource(createBlessAura(tokenId), false);
    }
    else if (name === "prayer" && explicitlyActive) {
      pushSource(createPrayerAura(tokenId), false);
    }
    else if (name.includes("aura of doom") && explicitlyActive) {
      const explicitDc = Number(item.flags?.["pf1-next"]?.saveDc);
      pushSource(createAuraOfDoom(tokenId, Number.isFinite(explicitDc) && explicitDc > 0 ? { saveDc: explicitDc } : {}), false);
    }
    else if (name.includes("destructive aura") && explicitlyActive) {
      pushSource(createDestructiveAura(tokenId, clericOrWarpriestLevel), true);
    }
    else if (name.includes("deflection aura") && explicitlyActive) {
      pushSource(createDeflectionAura(tokenId), true);
    }
    else if (name.includes("aura of protection") && explicitlyActive) {
      pushSource(createAuraOfProtection(tokenId, clericOrWarpriestLevel), true);
    }
    else if (name.includes("aura of heroism") && explicitlyActive) {
      pushSource(createAuraOfHeroism(tokenId), true);
    }
    else if (name.includes("aura of menace") && explicitlyActive) {
      const explicitDc = Number(item.flags?.["pf1-next"]?.saveDc);
      pushSource(createAuraOfMenace(tokenId, Number.isFinite(explicitDc) && explicitDc > 0 ? { saveDc: explicitDc } : {}), true);
    }
    else if (name.includes("protective ward") && explicitlyActive) {
      pushSource(createProtectiveWardAura(tokenId, wizardLevel), true);
    }
    else if (name.includes("flagbearer") && explicitlyActive) {
      pushSource(createFlagbearerAura(tokenId, { bonus: hasBannerOfAncientKings ? 2 : 1 }), true);
    }
    else if ((name === "banner" || name.includes("cavalier banner") || name.includes("samurai banner") || name.includes("greater banner")) && explicitlyActive) {
      pushSource(createCavalierBanner(tokenId, bannerLevel, { greaterBanner: hasGreaterBanner || name.includes("greater banner") }), true);
    }
    else if (name.includes("inspire greatness") && explicitlyActive) {
      pushSource(createBardicInspireGreatness(tokenId), true);
    }
    else if (name.includes("inspire heroics") && explicitlyActive) {
      pushSource(createBardicInspireHeroics(tokenId), true);
    }
    else if (name.includes("inspired rage") && explicitlyActive) {
      pushSource(createSkaldInspiredRage(tokenId, skaldLevel), true);
    }
    else if (name.includes("fear aura") && explicitlyActive) {
      const monsterHd = Number(actor.system?.attributes?.hd?.total ?? actor.system?.details?.level?.value ?? 1);
      const explicitDc = Number(item.flags?.["pf1-next"]?.saveDc);
      pushSource(createFearAura(tokenId, {
        monsterHd,
        chaMod,
        ...(Number.isFinite(explicitDc) && explicitDc > 0 ? { saveDc: explicitDc } : {}),
      }), true);
    }
    else if (name.includes("frightful presence") && explicitlyActive) {
      const monsterHd = Number(actor.system?.attributes?.hd?.total ?? actor.system?.details?.level?.value ?? 1);
      const explicitDc = Number(item.flags?.["pf1-next"]?.saveDc);
      pushSource(createFrightfulPresenceAura(tokenId, {
        monsterHd,
        chaMod,
        ...(Number.isFinite(explicitDc) && explicitDc > 0 ? { saveDc: explicitDc } : {}),
      }), true);
    }
    else if (name === "stench" && explicitlyActive) {
      const monsterHd = Number(actor.system?.attributes?.hd?.total ?? actor.system?.details?.level?.value ?? 1);
      const conMod = Number(actor.system?.abilities?.con?.mod ?? 0);
      const explicitDc = Number(item.flags?.["pf1-next"]?.saveDc);
      pushSource(createStenchAura(tokenId, {
        monsterHd,
        conMod,
        ...(Number.isFinite(explicitDc) && explicitDc > 0 ? { saveDc: explicitDc } : {}),
      }), true);
    }
    else if (name.includes("mental static aura") && explicitlyActive) {
      const monsterHd = Number(actor.system?.attributes?.hd?.total ?? actor.system?.details?.level?.value ?? 1);
      const explicitDc = Number(item.flags?.["pf1-next"]?.saveDc);
      pushSource(createMentalStaticAura(tokenId, {
        monsterHd,
        chaMod,
        ...(Number.isFinite(explicitDc) && explicitDc > 0 ? { saveDc: explicitDc } : {}),
      }), true);
    }
    else if (name.includes("great despair aura") && explicitlyActive) {
      const monsterHd = Number(actor.system?.attributes?.hd?.total ?? actor.system?.details?.level?.value ?? 1);
      const explicitDc = Number(item.flags?.["pf1-next"]?.saveDc);
      pushSource(createGreatDespairAura(tokenId, {
        monsterHd,
        chaMod,
        ...(Number.isFinite(explicitDc) && explicitDc > 0 ? { saveDc: explicitDc } : {}),
      }), true);
    }
    else if (name.includes("sacrilegious aura")) {
      pushSource(createSacrilegiousAura(tokenId), false);
    }
    else if (name.includes("poison spore cloud") && explicitlyActive) {
      const monsterHd = Number(actor.system?.attributes?.hd?.total ?? actor.system?.details?.level?.value ?? 1);
      const conMod = Number(actor.system?.abilities?.con?.mod ?? 0);
      const explicitDc = Number(item.flags?.["pf1-next"]?.saveDc);
      pushSource(createPoisonSporeCloudAura(tokenId, {
        monsterHd,
        conMod,
        ...(Number.isFinite(explicitDc) && explicitDc > 0 ? { saveDc: explicitDc } : {}),
      }), true);
    }
    else if (name.includes("inspire courage") && explicitlyActive) {
      const bonus = resolveInspireCourageBonusForActor(actor, items, bardLevel, item);
      pushSource(createBardicInspireCourage(tokenId, bonus), true);
    }
    else if (name.includes("dirge of doom") && explicitlyActive) {
      pushSource(createBardicDirgeOfDoom(tokenId), true);
    }
  }

  return sources;
}

/**
 * Collects stationary placed canvas aura/effect `RegionDocument` sources from a Foundry scene.
 * Any scene Region carrying `flags["pf1-next"].placedAura` (with `active !== false`) is turned
 * into a `SpatialAuraSource` with `originOverride`, allowing placed toggleable or duration-tracked
 * area effects to participate natively in `syncCanvasAuras()`.
 *
 * @param {any} scene
 * @param {number} [gridSizePx=100]
 * @param {number} [gridFeetPerSquare=5]
 * @returns {import("../../combat-next/aura-manager.ts").SpatialAuraSource[]}
 */
export function collectSceneRegionAuraSources(scene, gridSizePx = 100, gridFeetPerSquare = 5) {
  if (!scene?.regions) return [];
  let rawRegions = [];
  if (Array.isArray(scene.regions?.contents)) {
    rawRegions = scene.regions.contents;
  }
  else if (Array.isArray(scene.regions)) {
    rawRegions = scene.regions;
  }
  else if (scene.regions?.[Symbol.iterator]) {
    rawRegions = Array.from(scene.regions);
  }
  const px = Number.isFinite(gridSizePx) && gridSizePx > 0 ? gridSizePx : 100;
  const ftPerSq = Number.isFinite(gridFeetPerSquare) && gridFeetPerSquare > 0 ? gridFeetPerSquare : 5;
  const sources = [];

  for (const region of rawRegions) {
    if (!region) continue;
    const cfg = region.flags?.["pf1-next"]?.placedAura;
    if (!cfg || typeof cfg !== "object" || cfg.active === false) continue;

    const regionId = String(region.id ?? cfg.regionId ?? "").trim();
    if (!regionId) continue;

    const shapes = Array.isArray(region.shapes) ? region.shapes : [];
    const s0 = shapes[0] ?? null;

    let originPxX = Number(cfg.originPx?.x);
    let originPxY = Number(cfg.originPx?.y);
    if (!Number.isFinite(originPxX) || !Number.isFinite(originPxY)) {
      if (s0 && typeof s0.x === "number" && typeof s0.y === "number") {
        if (s0.type === "rectangle" && typeof s0.width === "number" && typeof s0.height === "number") {
          originPxX = s0.x + s0.width / 2;
          originPxY = s0.y + s0.height / 2;
        }
        else {
          originPxX = s0.x;
          originPxY = s0.y;
        }
      }
      else {
        originPxX = (Number(cfg.gridX ?? 0) + 0.5) * px;
        originPxY = (Number(cfg.gridY ?? 0) + 0.5) * px;
      }
    }

    const gridX = Number.isFinite(Number(cfg.gridX))
      ? Math.round(Number(cfg.gridX))
      : Math.floor(originPxX / px);
    const gridY = Number.isFinite(Number(cfg.gridY))
      ? Math.round(Number(cfg.gridY))
      : Math.floor(originPxY / px);

    let radiusFt = Number(cfg.radiusFt ?? cfg.rule?.radiusFt);
    if ((!Number.isFinite(radiusFt) || radiusFt <= 0) && s0) {
      const shapeRadiusPx = Number(s0.radius ?? s0.radiusX ?? s0.length ?? 0);
      if (Number.isFinite(shapeRadiusPx) && shapeRadiusPx > 0) {
        radiusFt = Math.round((shapeRadiusPx / px) * ftPerSq);
      }
    }
    if (!Number.isFinite(radiusFt) || radiusFt <= 0) continue;

    const rawLevels = region.levels ? Array.from(region.levels).filter(Boolean) : [];
    const levelId = typeof cfg.levelId === "string" && cfg.levelId.trim()
      ? cfg.levelId.trim()
      : (rawLevels.length > 0 ? String(rawLevels[0]) : null);
    let elevationFt = 0;
    if (Number.isFinite(Number(cfg.elevationFt))) {
      elevationFt = Number(cfg.elevationFt);
    }
    else if (Number.isFinite(Number(region.elevation?.bottom))) {
      elevationFt = Number(region.elevation.bottom);
    }
    const disposition = mapFoundryDisposition(cfg.disposition);
    const hidden = Boolean(cfg.hidden || region.visibility === 0 || disposition === "secret");

    if (cfg.rule && typeof cfg.rule === "object" && cfg.rule.key === "Aura") {
      sources.push({
        id: String(cfg.id ?? cfg.rule.id ?? `aura:placed:${cfg.rule.slug ?? "zone"}:${regionId}`),
        emitterTokenId: `region:${regionId}`,
        originOverride: {
          x: gridX,
          y: gridY,
          elevationFt,
          levelId,
          disposition,
          ...(typeof cfg.faction === "string" && cfg.faction.trim() ? { faction: cfg.faction.trim() } : {}),
          ...(Number.isFinite(Number(cfg.facingDeg)) ? { facingDeg: Number(cfg.facingDeg) } : {}),
          hidden,
          ...(cfg.secretHostile === undefined ? {} : { secretHostile: Boolean(cfg.secretHostile) }),
          name: String(region.name ?? cfg.label ?? cfg.rule.label ?? "Placed Aura"),
          originPx: { x: originPxX, y: originPxY },
        },
        rule: cfg.rule,
        powerType: cfg.powerType ?? cfg.rule.powerType ?? (cfg.rule.suppressesMagic ? "spell" : "Su"),
        resolvedRadiusFt: radiusFt,
        ...(Array.isArray(cfg.appliedConditions) ? { appliedConditions: cfg.appliedConditions } : {}),
        ...(Array.isArray(cfg.stripsImmunities) ? { stripsImmunities: cfg.stripsImmunities } : {}),
        ...(Array.isArray(cfg.grantedImmunities) ? { grantedImmunities: cfg.grantedImmunities } : {}),
        ...(cfg.allowFearEscalation === undefined ? {} : { allowFearEscalation: Boolean(cfg.allowFearEscalation) }),
        ...(cfg.mindAffecting === undefined ? {} : { mindAffecting: Boolean(cfg.mindAffecting) }),
        ...(cfg.requiresAudible === undefined ? {} : { requiresAudible: Boolean(cfg.requiresAudible) }),
        ...(cfg.requiresVisual === undefined ? {} : { requiresVisual: Boolean(cfg.requiresVisual) }),
        ...(Number.isFinite(Number(cfg.maxTargetHdExclusive)) ? { maxTargetHdExclusive: Number(cfg.maxTargetHdExclusive) } : {}),
        ...(Number.isFinite(Number(cfg.coneAngleDeg)) ? { coneAngleDeg: Number(cfg.coneAngleDeg) } : {}),
        showToPlayers: hidden ? false : (cfg.showToPlayers ?? cfg.rule.visual?.showToPlayers !== false),
      });
    }
    else {
      sources.push(createPlacedCanvasAura({
        ...(cfg.id ? { id: String(cfg.id) } : {}),
        regionId,
        slug: String(cfg.slug ?? region.name ?? "placed-effect").trim().toLowerCase().replaceAll(/[^a-z0-9-]+/g, "-"),
        label: String(cfg.label ?? region.name ?? "Placed Area Effect"),
        origin: {
          x: gridX,
          y: gridY,
          elevationFt,
          levelId,
          disposition,
          ...(typeof cfg.faction === "string" && cfg.faction.trim() ? { faction: cfg.faction.trim() } : {}),
          ...(Number.isFinite(Number(cfg.facingDeg)) ? { facingDeg: Number(cfg.facingDeg) } : {}),
          hidden,
          ...(cfg.secretHostile === undefined ? {} : { secretHostile: Boolean(cfg.secretHostile) }),
          name: String(region.name ?? cfg.label ?? "Placed Area Effect"),
          originPx: { x: originPxX, y: originPxY },
        },
        radiusFt,
        shape: cfg.shape === "cone" ? "cone" : "emanation",
        affects: cfg.affects ?? "all",
        requiresLineOfEffect: cfg.requiresLineOfEffect !== false,
        suppressesMagic: Boolean(cfg.suppressesMagic),
        powerType: cfg.powerType ?? (cfg.suppressesMagic ? "spell" : "Su"),
        ...(Array.isArray(cfg.inlineRules) ? { inlineRules: cfg.inlineRules } : {}),
        ...(Array.isArray(cfg.appliedConditions) ? { appliedConditions: cfg.appliedConditions } : {}),
        ...(Array.isArray(cfg.stripsImmunities) ? { stripsImmunities: cfg.stripsImmunities } : {}),
        ...(Array.isArray(cfg.grantedImmunities) ? { grantedImmunities: cfg.grantedImmunities } : {}),
        ...(cfg.allowFearEscalation === undefined ? {} : { allowFearEscalation: Boolean(cfg.allowFearEscalation) }),
        ...(cfg.mindAffecting === undefined ? {} : { mindAffecting: Boolean(cfg.mindAffecting) }),
        ...(cfg.requiresAudible === undefined ? {} : { requiresAudible: Boolean(cfg.requiresAudible) }),
        ...(cfg.requiresVisual === undefined ? {} : { requiresVisual: Boolean(cfg.requiresVisual) }),
        ...(Number.isFinite(Number(cfg.maxTargetHdExclusive)) ? { maxTargetHdExclusive: Number(cfg.maxTargetHdExclusive) } : {}),
        ...(Number.isFinite(Number(cfg.coneAngleDeg)) ? { coneAngleDeg: Number(cfg.coneAngleDeg) } : {}),
        showToPlayers: hidden ? false : (cfg.showToPlayers ?? true),
        ...(cfg.visual ? { visual: cfg.visual } : {}),
        ...(cfg.sourceTag ? { sourceTag: String(cfg.sourceTag) } : {}),
      }));
    }
  }

  return sources;
}

/**
 * Builds a Foundry v14 wall Line-of-Effect predicate backed by `polygonBackends.move.testCollision`.
 *
 * @param {Map<string, any>} placeablesById
 * @param {Record<string, any>} [runtime]
 * @returns {((emitter: any, target: any, aura: any) => boolean) | undefined}
 */
export function createFoundryAuraLoEPredicate(placeablesById, runtime = {}, placedOriginPxById = null) {
  const cfg = runtime.CONFIG ?? globalThis.CONFIG;
  const moveBackend = cfg?.Canvas?.polygonBackends?.move;
  if (typeof moveBackend?.testCollision !== "function") return;

  const gridSizePx = Number(
    (runtime.canvas ?? globalThis.canvas)?.scene?.grid?.size
    ?? (runtime.canvas ?? globalThis.canvas)?.grid?.size
    ?? 100,
  );
  const px = Number.isFinite(gridSizePx) && gridSizePx > 0 ? gridSizePx : 100;

  const getCenterPx = (spatialTok) => {
    const explicitOriginPx = placedOriginPxById?.get?.(spatialTok.id);
    if (explicitOriginPx && Number.isFinite(explicitOriginPx.x) && Number.isFinite(explicitOriginPx.y)) {
      return explicitOriginPx;
    }
    const placeable = placeablesById.get(spatialTok.id);
    if (placeable?.center && Number.isFinite(placeable.center.x) && Number.isFinite(placeable.center.y)) {
      return { x: placeable.center.x, y: placeable.center.y };
    }
    const doc = placeable?.document ?? placeable;
    if (doc && Number.isFinite(doc.x) && Number.isFinite(doc.y)) {
      const w = Math.max(1, Number(doc.width ?? 1)) * px;
      const h = Math.max(1, Number(doc.height ?? doc.width ?? 1)) * px;
      return { x: doc.x + w / 2, y: doc.y + h / 2 };
    }
    const fp = Math.max(1, Number(spatialTok.footprintSquares ?? 1));
    return { x: (spatialTok.x + fp / 2) * px, y: (spatialTok.y + fp / 2) * px };
  };

  return (emitter, target) => {
    if (emitter.id === target.id) return true;
    const p1 = getCenterPx(emitter);
    const p2 = getCenterPx(target);
    try {
      const blocked = moveBackend.testCollision(p1, p2, { type: "move", mode: "any" });
      return !blocked;
    }
    catch {
      return true;
    }
  };
}

function isEmitterHiddenOrSecret(emitter) {
  return !emitter || Boolean(emitter.hidden) || mapFoundryDisposition(emitter.disposition) === "secret";
}

const PUBLIC_HIDDEN_RULE_ALLOWED_KEYS = new Set([
  "key",
  "selector",
  "value",
  "bonusType",
  "deferred",
  "domain",
  "toggleable",
  "defaultValue",
  "placement",
  "priority",
  "damageType",
  "mode",
  "ability",
  "dieSize",
  "diceNumber",
]);

function sanitizeAuraRulesForActor(rules, emitterById, appList) {
  const hiddenRuleRefs = new Set();
  const visibleRuleRefs = new Set();
  const hiddenRuleIds = new Set();
  const hiddenRuleMetaByRef = new Map();
  for (const app of appList) {
    const emitter = emitterById.get(app.emitterTokenId);
    const hidden = isEmitterHiddenOrSecret(emitter);
    for (const r of app.rules) {
      if (!r || typeof r !== "object") continue;
      if (hidden) {
        hiddenRuleRefs.add(r);
        hiddenRuleMetaByRef.set(r, app.emitterTokenId);
        if (r.id) hiddenRuleIds.add(r.id);
      }
      else {
        visibleRuleRefs.add(r);
      }
    }
  }
  let hiddenRuleIdx = 0;
  const hiddenSourceTagMap = new Map();
  let hiddenSourceGroupIdx = 0;
  return rules.map((rule) => {
    const isHiddenRule = Boolean(
      (rule && typeof rule === "object" && hiddenRuleRefs.has(rule))
      || (!visibleRuleRefs.has(rule) && rule?.id && hiddenRuleIds.has(rule.id)),
    );
    if (!isHiddenRule) {
      return structuredClone(rule);
    }
    hiddenRuleIdx += 1;
    const emitterKey = hiddenRuleMetaByRef.get(rule) ?? "";
    const origSource = `${emitterKey}::${String(rule?.sourceTag ?? rule?.id ?? `anon-${hiddenRuleIdx}`)}`;
    let opaqueSource = hiddenSourceTagMap.get(origSource);
    if (!opaqueSource) {
      hiddenSourceGroupIdx += 1;
      opaqueSource = `aura:hidden:${hiddenSourceGroupIdx}`;
      hiddenSourceTagMap.set(origSource, opaqueSource);
    }
    const sanitized = {
      id: `aura:hidden:${hiddenRuleIdx}`,
      label: "Active Aura Effect",
      sourceTag: opaqueSource,
    };
    for (const [k, v] of Object.entries(rule)) {
      if (!PUBLIC_HIDDEN_RULE_ALLOWED_KEYS.has(k)) continue;
      sanitized[k] = structuredClone(v);
    }
    if (rule?.key === "RollOption" || "option" in rule) {
      sanitized.option = rule?.option === "self:in-antimagic-field"
        ? "self:in-antimagic-field"
        : `self:aura:hidden:${hiddenRuleIdx}`;
    }
    return sanitized;
  });
}

function sortStrings(arr) {
  return [...arr].sort((a, b) => a.localeCompare(b));
}

function buildPublicTokenSpatialProjection(sceneId, tokenState, emitterById) {
  const sanitizedRules = sanitizeAuraRulesForActor(
    tokenState.activeRules,
    emitterById,
    tokenState.activeAuras,
  );
  // Redact hidden / SECRET emitter aura IDs and deduplicate `"aura:hidden"` so neither
  // emitter identity, source class, nor exact hidden-emitter count leaks to players.
  const activeAuraIds = sortStrings(new Set(tokenState.activeAuras.map((a) => {
    const emitter = emitterById.get(a.emitterTokenId);
    if (isEmitterHiddenOrSecret(emitter)) {
      return "aura:hidden";
    }
    return a.auraId;
  })));
  const grantedImmunities = sortStrings(tokenState.grantedImmunities);
  const strippedImmunities = sortStrings(tokenState.strippedImmunities);
  const appliedConditions = sortStrings(tokenState.appliedConditions);
  const nonEscalatingConditions = sortStrings(tokenState.nonEscalatingConditions ?? []);

  return {
    sceneId,
    tokenId: tokenState.tokenId,
    activeAuraIds,
    activeRules: sanitizedRules,
    appliedConditions,
    nonEscalatingConditions,
    grantedImmunities,
    strippedImmunities,
    inAntimagicField: Boolean(tokenState.inAntimagicField),
  };
}

function projectionsEqual(existing, nextProjection) {
  if (!existing && !nextProjection) return true;
  if (!existing || !nextProjection) return false;
  return JSON.stringify(existing) === JSON.stringify(nextProjection);
}

/**
 * Idempotent GM migration (Master Spec v2.5 L2.6):
 * Removes pre-existing legacy `flags["pf1-next"].auraManaged` ActiveEffects and legacy
 * actor-wide `flags["pf1-next"].auraRules` / `auraState` flags while preserving every
 * ordinary ActiveEffect untouched.
 *
 * @param {Iterable<any>} actors
 * @param {Record<string, any>} [runtime]
 * @returns {Promise<{ migrated: boolean, cleanedActors: number, removedEffects: number, clearedFlags: number }>}
 */
export async function migrateLegacyAuraManagedEffects(actors, runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  const isActiveGM = runtime.skipGmCheck === true || Boolean(
    gameRef?.user?.isActiveGM
    ?? (gameRef?.user?.isGM && !runtime.requireExplicitActiveGM),
  );
  if (!isActiveGM) {
    return { migrated: false, cleanedActors: 0, removedEffects: 0, clearedFlags: 0 };
  }

  let cleanedActors = 0;
  let removedEffects = 0;
  let clearedFlags = 0;

  for (const actor of Array.from(actors ?? [])) {
    if (!actor) continue;
    let actorTouched = false;

    const legacyEffects = Array.from(actor.effects ?? []).filter(
      (ae) => ae?.flags?.["pf1-next"]?.auraManaged === true && ae.id,
    );
    if (legacyEffects.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
      const ids = legacyEffects.map((ae) => ae.id);
      await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
      removedEffects += ids.length;
      actorTouched = true;
    }

    const nextFlags = actor.flags?.["pf1-next"];
    const hasLegacyRules = nextFlags != null && Object.prototype.hasOwnProperty.call(nextFlags, "auraRules");
    const hasLegacyState = nextFlags != null && Object.prototype.hasOwnProperty.call(nextFlags, "auraState");
    if ((hasLegacyRules || hasLegacyState) && typeof actor.update === "function") {
      const patch = {};
      if (hasLegacyRules) {
        patch["flags.pf1-next.-=auraRules"] = null;
        clearedFlags += 1;
      }
      if (hasLegacyState) {
        patch["flags.pf1-next.-=auraState"] = null;
        clearedFlags += 1;
      }
      await actor.update(patch, { pf1NextAuraMigration: true });
      actorTouched = true;
    }

    if (actorTouched) cleanedActors += 1;
  }

  return { migrated: true, cleanedActors, removedEffects, clearedFlags };
}

/**
 * Evaluates all active canvas spatial auras and writes STRICTLY token-scoped state:
 * - Full GM-private per-token `TokenAuraState` records into `TokenSpatialRegistry` keyed by
 *   `{sceneId, tokenId}` (keeping hidden token keys and full emitter provenance GM-private).
 * - Allowlisted redacted `flags["pf1-next"].tokenSpatialProjection` ONLY onto visible
 *   (non-hidden, non-SECRET) TokenDocuments — ZERO actor-wide `auraRules`/`auraState` writes
 *   and ZERO `auraManaged` ActiveEffects (Master Spec v2.5 L2.6).
 * Strictly GM-authoritative (`game.user.isActiveGM === true`).
 *
 * @param {Record<string, any>} [runtime]
 * @returns {Promise<{ synced: boolean, sceneId: string, updatedTokens: number, updatedActors: number, evaluation: any, records: any[] }>}
 */
export async function syncCanvasAuras(runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  const canvasRef = runtime.canvas ?? globalThis.canvas;
  const registry = runtime.registry ?? DEFAULT_TOKEN_SPATIAL_REGISTRY;
  const sceneId = String(runtime.sceneId ?? canvasRef?.scene?.id ?? "default-scene");

  const isActiveGM = Boolean(
    gameRef?.user?.isActiveGM
    ?? (gameRef?.user?.isGM && !runtime.requireExplicitActiveGM),
  );
  if (!isActiveGM) {
    return { synced: false, sceneId, updatedTokens: 0, updatedActors: 0, evaluation: null, records: [] };
  }

  const placeables = Array.from(canvasRef?.tokens?.placeables ?? []);
  const gridSizePx = Number(canvasRef?.scene?.grid?.size ?? canvasRef?.grid?.size ?? 100);
  const gridFeetPerSquare = Number(canvasRef?.scene?.grid?.distance ?? canvasRef?.dimensions?.distance ?? 5) || 5;

  const placeablesById = new Map();
  const spatialTokens = [];
  const allAuras = [];

  for (const tok of placeables) {
    const spatial = buildSpatialTokenFromPlaceable(tok, gridSizePx);
    if (!spatial.id) continue;
    placeablesById.set(spatial.id, tok);
    spatialTokens.push(spatial);
    const actor = tok?.actor ?? tok?.document?.actor ?? null;
    if (actor) {
      const tokenAuras = collectTokenAuraSources(tok, actor);
      for (const a of tokenAuras) allAuras.push(a);
    }
  }

  const emitterById = new Map(spatialTokens.map((t) => [t.id, t]));
  const placedOriginPxById = new Map();
  const regionAuras = collectSceneRegionAuraSources(canvasRef?.scene, gridSizePx, gridFeetPerSquare);
  for (const regAura of regionAuras) {
    allAuras.push(regAura);
    if (regAura.originOverride) {
      emitterById.set(regAura.emitterTokenId, {
        id: regAura.emitterTokenId,
        name: regAura.originOverride.name ?? regAura.rule.label ?? regAura.rule.slug,
        x: regAura.originOverride.x,
        y: regAura.originOverride.y,
        elevationFt: regAura.originOverride.elevationFt ?? 0,
        levelId: regAura.originOverride.levelId ?? null,
        disposition: regAura.originOverride.disposition ?? "neutral",
        hidden: Boolean(regAura.originOverride.hidden),
      });
      if (regAura.originOverride.originPx) {
        placedOriginPxById.set(regAura.emitterTokenId, regAura.originOverride.originPx);
      }
    }
  }
  const checkLineOfEffect = runtime.checkLineOfEffect ?? createFoundryAuraLoEPredicate(placeablesById, runtime, placedOriginPxById);
  const manager = runtime.auraManager instanceof AuraManager ? runtime.auraManager : null;
  const evalOptions = {
    ...(Array.isArray(runtime.blockers) ? { blockers: runtime.blockers } : {}),
    ...(checkLineOfEffect ? { checkLineOfEffect } : {}),
    isImmuneToAuraSave: runtime.isImmuneToAuraSave ?? ((targetTokenId, emitterTokenId, auraSlug) => (
      typeof registry.hasAuraSaveImmunity === "function"
        ? registry.hasAuraSaveImmunity(`${sceneId}:${targetTokenId}`, emitterTokenId, auraSlug)
        : false
    )),
  };

  const evaluation = manager
    ? manager.sync(spatialTokens, allAuras, gridFeetPerSquare, evalOptions).evaluation
    : evaluateSpatialAuras(spatialTokens, allAuras, gridFeetPerSquare, evalOptions);

  const records = [];
  let updatedTokens = 0;

  for (const spatial of spatialTokens) {
    const placeable = placeablesById.get(spatial.id);
    const doc = placeable?.document ?? placeable;
    const actor = placeable?.actor ?? doc?.actor ?? null;
    const actorKey = String(actor?.uuid ?? actor?.id ?? doc?.actorId ?? "");
    const state = evaluation.byTokenId[spatial.id];
    if (!state) continue;

    const isHiddenToken = Boolean(spatial.hidden || spatial.disposition === "secret");
    const publicProjection = isHiddenToken
      ? null
      : buildPublicTokenSpatialProjection(sceneId, state, emitterById);

    records.push({
      sceneId,
      tokenId: spatial.id,
      actorKey,
      hidden: isHiddenToken,
      state,
      publicProjection,
    });

    // Write public projection ONLY onto visible TokenDocuments (never hidden/SECRET tokens, never Actor docs!).
    // Security (#56.W16.9): Clear any stale `tokenSpatialProjection` when a token becomes hidden or SECRET!
    if (doc && typeof doc.update === "function") {
      const existingProjection = doc.flags?.["pf1-next"]?.tokenSpatialProjection ?? null;
      if (isHiddenToken) {
        if (existingProjection !== null) {
          await doc.update(
            { "flags.pf1-next.-=tokenSpatialProjection": null },
            { pf1NextAuraSync: true },
          );
          updatedTokens += 1;
        }
      }
      else if (!projectionsEqual(existingProjection, publicProjection)) {
        await doc.update(
          { "flags.pf1-next.tokenSpatialProjection": publicProjection },
          { pf1NextAuraSync: true },
        );
        updatedTokens += 1;
      }
    }
  }

  registry.setSceneStates(sceneId, records);

  return { synced: true, sceneId, updatedTokens, updatedActors: 0, evaluation, records };
}

/**
 * Returns hover-preview aura ring descriptors for a token, enforcing viewer privacy:
 * hidden / `SECRET` (-2) emitters NEVER emit rings for non-GM viewers.
 *
 * @param {any} tokenLike
 * @param {Record<string, any>} [runtime]
 * @returns {Array<{ id: string, label: string, radiusFt: number, shape: string, coneAngleDeg: number, facingDeg: number, color: number, alpha: number }>}
 */
export function getVisibleHoverAurasForToken(tokenLike, runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  const isGM = Boolean(gameRef?.user?.isGM);
  const doc = tokenLike?.document ?? tokenLike;
  const actor = tokenLike?.actor ?? doc?.actor ?? null;
  if (!doc || !actor) return [];

  const isHiddenOrSecret = Boolean(doc.hidden || mapFoundryDisposition(doc.disposition) === "secret");
  if (!isGM && isHiddenOrSecret) return [];

  const spatial = buildSpatialTokenFromPlaceable(tokenLike);
  const sources = collectTokenAuraSources(tokenLike, actor);
  const rings = [];
  for (const src of sources) {
    if (!isGM && src.showToPlayers === false) continue;
    const radiusFt = Number(src.resolvedRadiusFt ?? src.rule.radiusFt ?? 0);
    if (!Number.isFinite(radiusFt) || radiusFt <= 0) continue;
    const rawColor = src.rule.visual?.color;
    let color = 0x5c8ab5; // Calm steel-blue slate accent
    if (typeof rawColor === "string" && /^#?[0-9a-f]{6}$/i.test(rawColor)) {
      color = Number.parseInt(rawColor.replace("#", ""), 16);
    }
    else if (src.rule.suppressesMagic) {
      color = 0x8b6bb5; // Muted arcane violet for Antimagic Field
    }
    else if (src.rule.affects === "enemies") {
      color = 0xb85c6a; // Muted crimson for hostile/enemy auras
    }
    const alpha = Math.min(0.28, Math.max(0.08, Number(src.rule.visual?.opacity ?? 0.16)));
    rings.push({
      id: src.id,
      label: src.rule.label ?? src.rule.slug,
      radiusFt,
      shape: src.rule.shape === "cone" ? "cone" : "emanation",
      coneAngleDeg: Number(src.coneAngleDeg ?? 90),
      facingDeg: spatial.facingDeg ?? 90,
      color,
      alpha,
    });
  }
  return rings;
}

/**
 * Registers debounced GM-authoritative canvas aura synchronization hooks.
 *
 * @param {Record<string, any>} [runtime]
 * @param {{ debounceMs?: number }} [options]
 * @returns {{ registered: boolean, flush: () => Promise<any>, dispose: () => void }}
 */
export function registerCanvasAuraBridge(runtime = {}, options = {}) {
  const hooksRef = runtime.Hooks ?? globalThis.Hooks;
  const debounceMs = Math.max(0, Number(options.debounceMs ?? 50));
  const auraManager = new AuraManager();

  let timerId = null;
  let activeSyncPromise = null;
  let resyncQueued = false;
  const hookRecords = [];

  const runSync = async () => {
    if (activeSyncPromise) {
      resyncQueued = true;
      await activeSyncPromise;
      if (activeSyncPromise) return await activeSyncPromise;
      return null;
    }
    const exec = (async () => {
      try {
        return await syncCanvasAuras({ ...runtime, auraManager });
      }
      catch (err) {
        console.error("pf1-next | Spatial canvas aura sync failed:", err);
        return null;
      }
      finally {
        activeSyncPromise = null;
        if (resyncQueued) {
          resyncQueued = false;
          scheduleSync();
        }
      }
    })();
    activeSyncPromise = exec;
    return await exec;
  };

  const flush = async () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    let lastResult = null;
    if (activeSyncPromise) {
      lastResult = await activeSyncPromise;
    }
    if (!activeSyncPromise) {
      lastResult = await runSync();
    }
    while (activeSyncPromise) {
      lastResult = await activeSyncPromise;
    }
    return lastResult;
  };

  const scheduleSync = () => {
    if (debounceMs === 0) {
      void runSync();
      return;
    }
    if (timerId !== null) clearTimeout(timerId);
    timerId = setTimeout(() => {
      timerId = null;
      void runSync();
    }, debounceMs);
  };

  const onHook = (event, fn) => {
    if (typeof hooksRef?.on !== "function") return;
    const id = hooksRef.on(event, fn);
    hookRecords.push([event, id ?? fn]);
  };

  onHook("canvasReady", () => scheduleSync());
  onHook("createToken", () => scheduleSync());
  onHook("deleteToken", () => scheduleSync());
  onHook("updateToken", (_doc, change) => {
    if (
      change
      && !("x" in change)
      && !("y" in change)
      && !("elevation" in change)
      && !("level" in change)
      && !("disposition" in change)
      && !("hidden" in change)
      && !("rotation" in change)
      && !("width" in change)
      && !("height" in change)
      && !(change.flags?.["pf1-next"] && ("faction" in change.flags["pf1-next"] || "secretHostile" in change.flags["pf1-next"]))
    ) {
      return;
    }
    scheduleSync();
  });
  onHook("createWall", () => scheduleSync());
  onHook("updateWall", () => scheduleSync());
  onHook("deleteWall", () => scheduleSync());
  onHook("createRegion", (region) => {
    if (region?.flags?.["pf1-next"]?.placedAura) scheduleSync();
  });
  onHook("updateRegion", (region, change) => {
    if (
      region?.flags?.["pf1-next"]?.placedAura
      || change?.flags?.["pf1-next"]?.placedAura !== undefined
      || (change?.flags?.["pf1-next"] && "-=placedAura" in change.flags["pf1-next"])
      || "shapes" in (change ?? {})
      || "elevation" in (change ?? {})
      || "levels" in (change ?? {})
      || "visibility" in (change ?? {})
    ) {
      scheduleSync();
    }
  });
  onHook("deleteRegion", (region) => {
    if (region?.flags?.["pf1-next"]?.placedAura) scheduleSync();
  });
  onHook("updateActor", (_actor, change, opts) => {
    if (opts?.pf1NextAuraSync) return;
    const nextFlags = change?.flags?.["pf1-next"];
    const legacyFlags = change?.flags?.pf1;
    if (
      change?.system?.attributes?.hp
      || nextFlags?.emittedAuras !== undefined
      || nextFlags?.faction !== undefined
      || nextFlags?.activeStances !== undefined
      || nextFlags?.rollOptions !== undefined
      || (nextFlags && ("-=activeStances" in nextFlags || "-=rollOptions" in nextFlags || "-=emittedAuras" in nextFlags))
      || legacyFlags?.rollOptions !== undefined
    ) {
      scheduleSync();
    }
  });
  onHook("createItem", () => scheduleSync());
  onHook("updateItem", () => scheduleSync());
  onHook("deleteItem", () => scheduleSync());
  onHook("createActiveEffect", (ae) => {
    if (ae?.flags?.["pf1-next"]?.auraManaged) return;
    scheduleSync();
  });
  onHook("updateActiveEffect", (ae) => {
    if (ae?.flags?.["pf1-next"]?.auraManaged) return;
    scheduleSync();
  });
  onHook("deleteActiveEffect", (ae) => {
    if (ae?.flags?.["pf1-next"]?.auraManaged) return;
    scheduleSync();
  });

  const dispose = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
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
    flush,
    dispose,
  };
}

/* -------------------------------------------------------------------------- */
/*  Live Foundry Placed Area-Effect Regions & Demoralize Execution            */
/* -------------------------------------------------------------------------- */

function isTokenInSilenceZone(tokenState) {
  if (!tokenState) return false;
  if (Array.isArray(tokenState.activeAuras) && tokenState.activeAuras.some((a) => String(a?.slug ?? "").toLowerCase() === "silence")) {
    return true;
  }
  if (Array.isArray(tokenState.activeRules) && tokenState.activeRules.some((r) => r?.key === "RollOption" && r?.option === "self:zone:silenced")) {
    return true;
  }
  return false;
}

const FOUNDRY_SIZE_INDEX_TO_KEY = Object.freeze({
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

function extractSizeKey(rawSize) {
  if (typeof rawSize === "string") {
    const trimmed = rawSize.trim();
    if (trimmed) {
      const asNum = Number(trimmed);
      if (Number.isInteger(asNum) && asNum in FOUNDRY_SIZE_INDEX_TO_KEY) {
        return FOUNDRY_SIZE_INDEX_TO_KEY[asNum];
      }
      return trimmed;
    }
  }
  if (typeof rawSize === "number" && Number.isInteger(rawSize) && rawSize in FOUNDRY_SIZE_INDEX_TO_KEY) {
    return FOUNDRY_SIZE_INDEX_TO_KEY[rawSize];
  }
  if (rawSize && typeof rawSize === "object") {
    return extractSizeKey(rawSize.value ?? rawSize.base ?? "med");
  }
  return "med";
}

function buildDemoralizeTargetFromPlaceable(tokenLike, gridSizePx, sceneId, registry, actorInSilenceZone = false) {
  const doc = tokenLike?.document ?? tokenLike;
  const actor = tokenLike?.actor ?? doc?.actor ?? null;
  const spatial = buildSpatialTokenFromPlaceable(tokenLike, gridSizePx);
  const rawHd = Number(actor?.system?.attributes?.hd?.total ?? actor?.system?.details?.level?.value ?? spatial.hitDice ?? 1);
  const hitDice = Number.isFinite(rawHd) && rawHd >= 0 ? Math.floor(rawHd) : 1;
  const rawWisMod = Number(actor?.system?.abilities?.wis?.mod ?? 0);
  const wisMod = Number.isFinite(rawWisMod) ? Math.trunc(rawWisMod) : 0;
  const size = extractSizeKey(actor?.system?.traits?.size);

  const tokenState = typeof registry?.getTokenState === "function"
    ? registry.getTokenState({ sceneId, tokenId: spatial.id })
    : null;
  const effectiveImmunities = Array.isArray(tokenState?.effectiveImmunities)
    ? tokenState.effectiveImmunities
    : undefined;
  const fearImmunitySuppressed = Array.isArray(tokenState?.strippedImmunities)
    && tokenState.strippedImmunities.some((s) => String(s).trim().toLowerCase() === "fear");

  const appliedConds = Array.isArray(tokenState?.appliedConditions)
    ? tokenState.appliedConditions.map((c) => String(c).trim().toLowerCase())
    : [];
  const isDeafened = Boolean(
    spatial.isDeafened
    || appliedConds.includes("deafened")
    || isTokenInSilenceZone(tokenState)
    || actorInSilenceZone,
  );
  const isBlinded = Boolean(spatial.isBlinded || appliedConds.includes("blinded"));

  const mergedSpatial = (isDeafened !== Boolean(spatial.isDeafened) || isBlinded !== Boolean(spatial.isBlinded))
    ? {
        ...spatial,
        ...(isDeafened ? { isDeafened: true } : {}),
        ...(isBlinded ? { isBlinded: true } : {}),
      }
    : spatial;

  return {
    token: mergedSpatial,
    hitDice,
    wisMod,
    size,
    ...(effectiveImmunities ? { effectiveImmunities } : {}),
    fearImmunitySuppressed,
  };
}

/**
 * Places a Foundry v14 `RegionDocument` representing a stationary toggleable canvas aura or
 * area-effect zone (e.g., placed fear/demoralize zone, consecrated ground, custom aura) and
 * immediately triggers `syncCanvasAuras()`.
 *
 * @param {Record<string, any>} options
 * @param {Record<string, any>} [runtime]
 * @returns {Promise<{ created: boolean, region: any, payload: any, syncResult: any }>}
 */
export async function placeCanvasAuraRegion(options, runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  const canvasRef = runtime.canvas ?? globalThis.canvas;
  const scene = options?.scene ?? canvasRef?.scene ?? null;
  const gridSizePx = Number(scene?.grid?.size ?? canvasRef?.grid?.size ?? 100) || 100;
  const gridFeetPerSquare = Number(scene?.grid?.distance ?? canvasRef?.dimensions?.distance ?? 5) || 5;

  const payload = createPlacedAreaEffectRegionData({
    ...options,
    kind: options?.kind ?? "persistent-aura",
    gridSizePx: options?.gridSizePx ?? gridSizePx,
    gridFeetPerSquare: options?.gridFeetPerSquare ?? gridFeetPerSquare,
    currentRound: options?.currentRound ?? Number(gameRef?.combat?.round ?? 0),
    worldTimeSeconds: options?.worldTimeSeconds ?? Number(gameRef?.time?.worldTime ?? 0),
  });

  if (!scene || typeof scene.createEmbeddedDocuments !== "function") {
    return { created: false, region: null, payload, syncResult: null };
  }

  const createdDocs = await scene.createEmbeddedDocuments("Region", [payload]);
  const region = Array.isArray(createdDocs) ? createdDocs[0] ?? null : createdDocs ?? null;
  const syncResult = payload.flags["pf1-next"].areaEffectKind === "persistent-aura"
    ? await syncCanvasAuras({ ...runtime, canvas: runtime.canvas ?? { ...canvasRef, scene } })
    : null;

  return { created: Boolean(region), region, payload, syncResult };
}

/**
 * Places a canonical preset stationary canvas zone (`guarded-hearth`, `consecrate`, `desecrate`,
 * `silence`, `fog-cloud`, `obscuring-mist`, `stinking-cloud`, `deeper-darkness`, `demoralize-zone`)
 * as a toggleable / duration-tracked Foundry v14 `RegionDocument` and syncs canvas auras.
 *
 * @param {import("../../combat-next/aura-manager.ts").PlacedZonePresetId} presetId
 * @param {Record<string, any>} options
 * @param {Record<string, any>} [runtime]
 * @returns {Promise<{ created: boolean, region: any, payload: any, syncResult: any }>}
 */
export async function placePresetCanvasZone(presetId, options, runtime = {}) {
  const scene = options?.scene ?? runtime.canvas?.scene ?? globalThis.canvas?.scene ?? null;
  const gridSizePx = Number(options?.gridSizePx ?? scene?.grid?.size ?? 100) || 100;
  const originPx = options?.originPx ?? { x: 50, y: 50 };
  const presetSource = createPlacedZoneAuraFromPreset(presetId, {
    regionId: "preview",
    origin: {
      x: Math.floor(Number(originPx.x) / gridSizePx),
      y: Math.floor(Number(originPx.y) / gridSizePx),
      elevationFt: Number(options?.elevationFt ?? 0),
      levelId: options?.levelId ?? null,
      disposition: options?.disposition ?? "friendly",
      ...(options?.faction ? { faction: String(options.faction) } : {}),
    },
    ...(options?.radiusFt === undefined ? {} : { radiusFt: Number(options.radiusFt) }),
    ...(options?.wisMod === undefined ? {} : { wisMod: Number(options.wisMod) }),
    ...(options?.saveDc === undefined ? {} : { saveDc: Number(options.saveDc) }),
    ...(options?.active === undefined ? {} : { active: Boolean(options.active) }),
  });

  const inlineRules = presetSource.rule.effects.flatMap((eff) => eff.inlineRules ?? []);
  return await placeCanvasAuraRegion(
    {
      ...options,
      kind: "persistent-aura",
      name: options?.name ?? presetSource.rule.label ?? presetId,
      slug: presetSource.rule.slug,
      originPx,
      radiusFt: Number(presetSource.resolvedRadiusFt ?? presetSource.rule.radiusFt ?? 20),
      affects: presetSource.rule.affects,
      requiresLineOfEffect: presetSource.rule.requiresLineOfEffect !== false,
      suppressesMagic: Boolean(presetSource.rule.suppressesMagic),
      powerType: presetSource.powerType,
      ...(inlineRules.length > 0 ? { inlineRules } : {}),
      ...(presetSource.appliedConditions ? { appliedConditions: presetSource.appliedConditions } : {}),
      ...(presetSource.allowFearEscalation === undefined ? {} : { allowFearEscalation: presetSource.allowFearEscalation }),
      ...(presetSource.mindAffecting === undefined ? {} : { mindAffecting: presetSource.mindAffecting }),
      ...(presetSource.requiresAudible === undefined ? {} : { requiresAudible: presetSource.requiresAudible }),
      ...(presetSource.requiresVisual === undefined ? {} : { requiresVisual: presetSource.requiresVisual }),
    },
    runtime,
  );
}

/**
 * Toggles a placed `RegionDocument` aura/effect zone on or off (`flags.pf1-next.placedAura.active`)
 * and immediately re-runs `syncCanvasAuras()` for enter/exit symmetry.
 *
 * @param {any} regionDoc
 * @param {boolean} [active]
 * @param {Record<string, any>} [runtime]
 * @returns {Promise<{ toggled: boolean, active: boolean, syncResult: any }>}
 */
export async function togglePlacedAuraRegion(regionDoc, active, runtime = {}) {
  const cfg = regionDoc?.flags?.["pf1-next"]?.placedAura;
  if (!regionDoc || !cfg || typeof regionDoc.update !== "function") {
    return { toggled: false, active: false, syncResult: null };
  }
  const nextActive = active === undefined ? cfg.active === false : Boolean(active);
  await regionDoc.update({ "flags.pf1-next.placedAura.active": nextActive });
  const syncResult = await syncCanvasAuras(runtime);
  return { toggled: true, active: nextActive, syncResult };
}

/**
 * Executes a live Foundry single-target Demoralize or Area Demoralize (Dazzling Display /
 * Dreadful Carnage / placed area effect) check against scene tokens, honoring:
 * - Exact PF1e 1-2-1-2 distance, v14 scene level isolation, and Foundry wall LoE
 * - `RegionDocumentPF.getTokensWithin()` when a `placedRegion` is supplied
 * - Live `TokenSpatialRegistry` immunities & Antipaladin Aura of Cowardice fear-immunity stripping
 * - Non-escalating `shaken` application (GM-authoritative when `applyConditions !== false`)
 * - Privacy-safe player & GM chat card view models.
 *
 * @param {Record<string, any>} options
 * @param {Record<string, any>} [runtime]
 */
export async function executeLiveDemoralize(options, runtime = {}) {
  const gameRef = runtime.game ?? globalThis.game;
  const canvasRef = runtime.canvas ?? globalThis.canvas;
  const registry = runtime.registry ?? DEFAULT_TOKEN_SPATIAL_REGISTRY;
  const scene = options?.scene ?? canvasRef?.scene ?? null;
  const sceneId = String(runtime.sceneId ?? scene?.id ?? "default-scene");
  const gridSizePx = Number(scene?.grid?.size ?? canvasRef?.grid?.size ?? 100) || 100;
  const gridFeetPerSquare = Number(scene?.grid?.distance ?? canvasRef?.dimensions?.distance ?? 5) || 5;

  const actorToken = options?.actorToken ?? null;
  const actor = options?.actor ?? actorToken?.actor ?? actorToken?.document?.actor ?? null;
  if (!actorToken && !actor) {
    throw new Error("executeLiveDemoralize requires an actor or actorToken.");
  }

  const fallbackActorDisposition = (() => {
    const rawDisp = actor?.token?.disposition ?? actor?.prototypeToken?.disposition;
    if (rawDisp !== undefined && rawDisp !== null) return mapFoundryDisposition(rawDisp);
    if (actor?.type === "npc" && actor?.hasPlayerOwner !== true) return "hostile";
    return "friendly";
  })();

  const spatialActorToken = actorToken
    ? buildSpatialTokenFromPlaceable(actorToken, gridSizePx)
    : {
        id: String(actor?.id ?? "actor"),
        name: String(actor?.name ?? "Actor"),
        x: 0,
        y: 0,
        elevationFt: 0,
        levelId: null,
        disposition: fallbackActorDisposition,
      };
  const actorSize = extractSizeKey(options?.actorSize ?? actor?.system?.traits?.size);

  const allPlaceables = Array.from(canvasRef?.tokens?.placeables ?? []);
  const placeablesById = new Map();
  for (const tok of allPlaceables) {
    const id = String(tok?.document?.id ?? tok?.id ?? "");
    if (id) placeablesById.set(id, tok);
  }
  if (actorToken) {
    const id = String(actorToken?.document?.id ?? actorToken?.id ?? "");
    if (id) placeablesById.set(id, actorToken);
  }

  const mode = options?.mode ?? (options?.placedRegion || options?.placedOriginPx || options?.areaMode ? "area-demoralize" : "demoralize");
  const radiusFt = Number(options?.radiusFt ?? 30) || 30;
  const shape = options?.shape === "cone" ? "cone" : "emanation";
  const affects = options?.affects ?? "enemies";

  // Resolve candidate tokens: explicit `targets`, placed `RegionDocumentPF.getTokensWithin`, or canvas placeables
  let rawTargetTokens;
  if (Array.isArray(options?.targets)) {
    rawTargetTokens = options.targets;
  }
  else if (options?.placedRegion && typeof options.placedRegion.getTokensWithin === "function") {
    rawTargetTokens = Array.from(options.placedRegion.getTokensWithin({
      checkElevation: true,
      checkLoE: options?.requiresLineOfEffect !== false,
      radiusFt,
      excludeHiddenForPlayers: false,
    }));
  }
  else {
    rawTargetTokens = allPlaceables;
  }

  for (const tok of rawTargetTokens) {
    const id = String(tok?.document?.id ?? tok?.id ?? "");
    if (id && !placeablesById.has(id)) placeablesById.set(id, tok);
  }

  let placedOrigin = options?.placedOrigin;
  const placedOriginPxById = new Map();
  if (!placedOrigin && options?.placedOriginPx) {
    placedOrigin = {
      x: Math.floor(Number(options.placedOriginPx.x) / gridSizePx),
      y: Math.floor(Number(options.placedOriginPx.y) / gridSizePx),
      elevationFt: Number(options?.elevationFt ?? spatialActorToken.elevationFt ?? 0),
      levelId: options?.levelId === undefined ? spatialActorToken.levelId : options.levelId,
      ...(Number.isFinite(Number(options?.facingDeg)) ? { facingDeg: Number(options.facingDeg) } : {}),
    };
    placedOriginPxById.set(`${spatialActorToken.id}:placed-origin`, {
      x: Number(options.placedOriginPx.x),
      y: Number(options.placedOriginPx.y),
    });
  }
  else if (!placedOrigin && options?.placedRegion?.shapes?.[0]) {
    const s0 = options.placedRegion.shapes[0];
    if (typeof s0.x === "number" && typeof s0.y === "number") {
      const ox = s0.type === "rectangle" && typeof s0.width === "number" ? s0.x + s0.width / 2 : s0.x;
      const oy = s0.type === "rectangle" && typeof s0.height === "number" ? s0.y + s0.height / 2 : s0.y;
      const rawLevels = options.placedRegion.levels ? Array.from(options.placedRegion.levels).filter(Boolean) : [];
      placedOrigin = {
        x: Math.floor(ox / gridSizePx),
        y: Math.floor(oy / gridSizePx),
        elevationFt: Number.isFinite(Number(options.placedRegion.elevation?.bottom))
          ? Number(options.placedRegion.elevation.bottom)
          : (spatialActorToken.elevationFt ?? 0),
        levelId: rawLevels.length > 0 ? String(rawLevels[0]) : (spatialActorToken.levelId ?? null),
      };
      placedOriginPxById.set(`${spatialActorToken.id}:placed-origin`, { x: ox, y: oy });
    }
  }

  const loePred = runtime.checkLineOfEffect
    ?? createFoundryAuraLoEPredicate(placeablesById, runtime, placedOriginPxById);
  const checkLineOfEffect = loePred ? (e, t) => loePred(e, t, { rule: { requiresLineOfEffect: true } }) : undefined;

  const detectedMods = actor
    ? detectActorDemoralizeModifiers(Array.from(actor.items ?? []), actor.flags)
    : null;

  const actorInput = {
    token: spatialActorToken,
    size: actorSize,
    checkTotal: Number(options?.checkTotal ?? 0),
    sizeModifierAlreadyApplied: Boolean(options?.sizeModifierAlreadyApplied),
    bonusDurationRounds: Number(options?.bonusDurationRounds ?? detectedMods?.bonusDurationRounds ?? 0),
    allowFearEscalation: options?.allowFearEscalation === undefined
      ? Boolean(detectedMods?.allowFearEscalation)
      : Boolean(options.allowFearEscalation),
    ...(options?.nonlethalDamageDealt === undefined ? {} : { nonlethalDamageDealt: Number(options.nonlethalDamageDealt) }),
    ...(options?.isCriticalHit === undefined ? {} : { isCriticalHit: Boolean(options.isCriticalHit) }),
    ...(options?.frightenThresholdRounds === undefined
      ? (detectedMods?.frightenThresholdRounds === null || detectedMods?.frightenThresholdRounds === undefined
          ? {}
          : { frightenThresholdRounds: detectedMods.frightenThresholdRounds })
      : { frightenThresholdRounds: options.frightenThresholdRounds }),
    ...(options?.conditionId ? { conditionId: options.conditionId } : {}),
    ...(options?.label ? { label: String(options.label) } : {}),
    mode,
  };

  const actorTokenState = typeof registry?.getTokenState === "function"
    ? registry.getTokenState({ sceneId, tokenId: spatialActorToken.id })
    : null;
  const actorInSilenceZone = isTokenInSilenceZone(actorTokenState);

  const candidates = rawTargetTokens
    .filter(Boolean)
    .map((tok) => {
      const targetInput = buildDemoralizeTargetFromPlaceable(tok, gridSizePx, sceneId, registry, actorInSilenceZone);
      if (detectedMods?.hasDraconicMalice && !targetInput.fearImmunitySuppressed) {
        return { ...targetInput, fearImmunitySuppressed: true };
      }
      return targetInput;
    });

  const isSingleTargetMode = DEMORALIZE_ACTION_SPECS[mode]?.area === false;

  let result;
  if (isSingleTargetMode && !placedOrigin && Array.isArray(options?.targets)) {
    const outcomes = candidates.map((cand) => evaluateDemoralizeTarget(actorInput, cand, {
      maxRangeFt: radiusFt,
      gridFeetPerSquare,
      requiresVisual: options?.requiresVisual ?? true,
      requiresAudible: options?.requiresAudible ?? true,
      requiresLineOfEffect: options?.requiresLineOfEffect ?? true,
      ...(Array.isArray(runtime.blockers) ? { blockers: runtime.blockers } : {}),
      ...(checkLineOfEffect ? { checkLineOfEffect } : {}),
    }));
    result = {
      mode,
      label: actorInput.label ?? DEMORALIZE_ACTION_SPECS[mode]?.label ?? "Demoralize (Intimidate)",
      sourceId: `action:${mode}:${spatialActorToken.id}`,
      emitterTokenId: spatialActorToken.id,
      radiusFt,
      shape: "emanation",
      affects,
      baseCheckTotal: Math.trunc(actorInput.checkTotal),
      isPlacedOrigin: false,
      targets: outcomes,
      affectedTargets: outcomes.filter((o) => o.applied),
      resistedTargets: outcomes.filter((o) => o.resisted),
      skippedTargets: outcomes.filter((o) => o.skippedReason !== null),
      citation: { book: "Core Rulebook", page: 99, originalBookVerified: false },
    };
  }
  else {
    result = evaluateAreaDemoralize(actorInput, candidates, {
      radiusFt,
      shape,
      affects,
      gridFeetPerSquare,
      requiresVisual: options?.requiresVisual ?? true,
      requiresAudible: options?.requiresAudible ?? true,
      requiresLineOfEffect: options?.requiresLineOfEffect ?? true,
      ...(Number.isFinite(Number(options?.coneAngleDeg)) ? { coneAngleDeg: Number(options.coneAngleDeg) } : {}),
      ...(placedOrigin ? { placedOrigin } : {}),
      ...(Array.isArray(runtime.blockers) ? { blockers: runtime.blockers } : {}),
      ...(checkLineOfEffect ? { checkLineOfEffect } : {}),
    });
  }

  const playerCard = buildDemoralizeChatCardViewModel(result, { viewer: "player" });
  const gmCard = buildDemoralizeChatCardViewModel(result, { viewer: "gm" });

  // GM-authoritative condition application (non-escalating shaken with rolled round duration)
  const isActiveGM = Boolean(
    gameRef?.user?.isActiveGM
    ?? (gameRef?.user?.isGM && !runtime.requireExplicitActiveGM),
  );
  const appliedTokenIds = [];
  if (options?.applyConditions !== false && (isActiveGM || typeof options?.applyCondition === "function")) {
    for (const action of gmCard.gmApplyActions) {
      const targetPlaceable = placeablesById.get(action.targetTokenId);
      const targetActor = targetPlaceable?.actor ?? targetPlaceable?.document?.actor ?? null;
      if (!targetActor) continue;

      if (typeof options?.applyCondition === "function") {
        await options.applyCondition(targetActor, action, targetPlaceable);
        appliedTokenIds.push(action.targetTokenId);
      }
      else if (typeof targetActor.setCondition === "function") {
        await targetActor.setCondition(action.conditionId, true, {
          duration: { rounds: action.durationRounds },
          allowFearEscalation: action.allowFearEscalation,
          sourceId: action.sourceId,
          flags: {
            "pf1-next": {
              allowFearEscalation: action.allowFearEscalation,
              sourceId: action.sourceId,
              demoralizeDurationRounds: action.durationRounds,
            },
          },
        });
        appliedTokenIds.push(action.targetTokenId);
      }
      else if (typeof targetActor.toggleStatusEffect === "function") {
        await targetActor.toggleStatusEffect(action.conditionId, { active: true });
        appliedTokenIds.push(action.targetTokenId);
      }
    }
  }

  return {
    result,
    playerCard,
    gmCard,
    appliedTokenIds,
  };
}
