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
  createBardicDirgeOfDoom,
  createBardicInspireCourage,
  createFearAura,
  createFrightfulPresenceAura,
  createMagicCircleAgainstChaos,
  createMagicCircleAgainstEvil,
  createMagicCircleAgainstGood,
  createMagicCircleAgainstLaw,
  createPaladinAuraOfCourage,
  createPaladinAuraOfJustice,
  createPaladinAuraOfResolve,
  evaluateSpatialAuras,
} from "../../combat-next/aura-manager.ts";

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
  const isSecretOrHidden = Boolean(doc?.hidden || Number(doc?.disposition) === -2);
  const sources = [];
  const seenSlugs = new Set();

  const pushSource = (src, requiresConscious = true) => {
    if (!src?.rule?.slug) return;
    if (requiresConscious && unconscious) return;
    const slug = String(src.rule.slug).trim().toLowerCase();
    if (seenSlugs.has(slug)) return;
    seenSlugs.add(slug);
    const defaultShowToPlayers = !isSecretOrHidden && src.rule.visual?.showToPlayers !== false;
    sources.push({
      ...src,
      showToPlayers: src.showToPlayers ?? defaultShowToPlayers,
    });
  };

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
    ?? items.find((i) => i.type === "class" && /bard/i.test(String(i.name ?? "")))?.system?.level
    ?? 1,
  );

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
    else if (name.includes("aura of resolve")) {
      pushSource(createPaladinAuraOfResolve(tokenId), true);
    }
    else if (name.includes("aura of justice") && explicitlyActive) {
      pushSource(createPaladinAuraOfJustice(tokenId, { paladinChaMod: chaMod, paladinLevel }), true);
    }
    else if (name.includes("aura of cowardice")) {
      pushSource(createAntipaladinAuraOfCowardice(tokenId), true);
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
    else if (name.includes("inspire courage") && explicitlyActive) {
      // CRB p. 37: explicit flags["pf1-next"].inspireBonus override (supports +5/+6 Master Performer);
      // otherwise map item.system.level / bardLevel strictly through `1 + floor((lvl + 1) / 6)`.
      const explicitOverride = Number(item.flags?.["pf1-next"]?.inspireBonus);
      let bonus;
      if (Number.isFinite(explicitOverride) && explicitOverride >= 1) {
        bonus = Math.floor(explicitOverride);
      }
      else {
        const rawLevel = Number(item.system?.level);
        const effectiveLvl = Number.isFinite(rawLevel) && rawLevel >= 1
          ? Math.floor(rawLevel)
          : Math.max(1, Math.floor(bardLevel));
        bonus = 1 + Math.floor((effectiveLvl + 1) / 6);
      }
      pushSource(createBardicInspireCourage(tokenId, bonus), true);
    }
    else if (name.includes("dirge of doom") && explicitlyActive) {
      pushSource(createBardicDirgeOfDoom(tokenId), true);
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
export function createFoundryAuraLoEPredicate(placeablesById, runtime = {}) {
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

function sanitizeAuraRulesForActor(rules, emitterById, appList) {
  const hiddenRuleIds = new Set();
  for (const app of appList) {
    const emitter = emitterById.get(app.emitterTokenId);
    if (emitter?.hidden || emitter?.disposition === "secret") {
      for (const r of app.rules) {
        if (r?.id) hiddenRuleIds.add(r.id);
      }
    }
  }
  let hiddenRuleIdx = 0;
  const hiddenSourceTagMap = new Map();
  let hiddenSourceGroupIdx = 0;
  return rules.map((rule) => {
    const cloned = structuredClone(rule);
    if (cloned?.id && hiddenRuleIds.has(cloned.id)) {
      hiddenRuleIdx += 1;
      const origSource = String(cloned.sourceTag ?? cloned.id);
      let opaqueSource = hiddenSourceTagMap.get(origSource);
      if (!opaqueSource) {
        hiddenSourceGroupIdx += 1;
        opaqueSource = `aura:hidden:${hiddenSourceGroupIdx}`;
        hiddenSourceTagMap.set(origSource, opaqueSource);
      }
      cloned.id = `aura:hidden:${hiddenRuleIdx}`;
      cloned.label = "Active Aura Effect";
      cloned.sourceTag = opaqueSource;
    }
    return cloned;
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
  // Redact hidden / SECRET emitter aura IDs so neither emitter token ID nor source class leaks to players
  const activeAuraIds = sortStrings(tokenState.activeAuras.map((a) => {
    const emitter = emitterById.get(a.emitterTokenId);
    if (emitter && (emitter.hidden || emitter.disposition === "secret")) {
      return "aura:hidden";
    }
    return a.auraId;
  }));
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
  const checkLineOfEffect = runtime.checkLineOfEffect ?? createFoundryAuraLoEPredicate(placeablesById, runtime);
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

  const isHiddenOrSecret = Boolean(doc.hidden || Number(doc.disposition) === -2);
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
  let syncing = false;
  let resyncQueued = false;
  const hookRecords = [];

  const runSync = async () => {
    if (syncing) {
      resyncQueued = true;
      return null;
    }
    syncing = true;
    try {
      return await syncCanvasAuras({ ...runtime, auraManager });
    }
    catch (err) {
      console.error("pf1-next | Spatial canvas aura sync failed:", err);
      return null;
    }
    finally {
      syncing = false;
      if (resyncQueued) {
        resyncQueued = false;
        scheduleSync();
      }
    }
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
  onHook("updateActor", (_actor, change, opts) => {
    if (opts?.pf1NextAuraSync) return;
    if (
      change?.system?.attributes?.hp
      || change?.flags?.["pf1-next"]?.emittedAuras
      || change?.flags?.["pf1-next"]?.faction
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
    flush: runSync,
    dispose,
  };
}
