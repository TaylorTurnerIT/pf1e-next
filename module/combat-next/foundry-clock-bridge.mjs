/**
 * Live Foundry VTT v14 Global World-Time, Combat Turn-Start/End & Buff Clock Bridge
 * (`module/combat-next/foundry-clock-bridge.mjs`).
 *
 * Pure-bridge architecture (zero hard top-level Foundry globals) connecting
 * `buff-clock-manager.ts` to Foundry's `updateWorldTime`, `canvasReady`, `CombatPF`,
 * `ActiveEffectPF`, `RegionDocumentPF`, and Alt Sheet Buffs tab.
 *
 * Enforced PF1e RAW Invariants (original_book_verified: false):
 * - Fixes RE-020: scans BOTH world `game.actors` (including off-scene PCs, mounts,
 *   familiars) AND unlinked `canvas.scene.tokens` when world time advances.
 * - Executes all document mutations strictly on `game.user.isActiveGM`.
 * - Caster-turn-start expiration (CRB p. 178) keyed by `flags["pf1-next"].casterActorUuid`,
 *   resilient to Delay, Ready, and initiative ties.
 * - Auto-deletes expired spell `RegionDocumentPF`s on `updateCombat` / `updateWorldTime`.
 * - Fires quiet, concise turn-start / turn-end ticks for Regeneration (respecting fire/acid
 *   suppression), Fast Healing, Bleed (`Stop Bleed`), Burning, Dying, Confused, Concentration.
 */

import * as PF1CONST from "../const.mjs";
import {
  SECONDS_PER_ROUND,
  formatShortDurationLabel,
  getDurationRingMetadata,
} from "./buff-clock-manager.ts";
import { mergeBleedAmounts } from "./conditions-next.ts";
import {
  computeStabilizeCheckParams,
  evaluateHpStateTransition,
  extractActorLifeState,
  isActorDeadOrDestroyed,
} from "./hp-state-machine.ts";
import {
  evaluateFastHealingTick,
  evaluateRegenerationTick,
  evaluateTurnStartUmrTicks,
} from "./universal-monster-rules.ts";
import {
  evaluateTurnStartModeTicks,
  getCanonicalStanceResourceTransaction,
} from "./class-actions-engine.ts";
import { getActorLockKey, withActorLock } from "../ux-next/actor-lock.ts";

const defaultGame = () => (typeof game === "undefined" ? undefined : game);
const defaultCanvas = () => (typeof canvas === "undefined" ? undefined : canvas);
const defaultChatMessage = () => (typeof ChatMessage === "undefined" ? undefined : ChatMessage);

const TURN_TICK_UNDO_BUTTON_HTML = "<button type=\"button\" class=\"pf1-next-card__btn pf1-next-card__undo-btn\" data-action=\"undoTurnTick\" aria-label=\"Undo turn tick\" data-tooltip=\"Undo turn tick\"><i class=\"fa-solid fa-rotate-left\" aria-hidden=\"true\"></i></button>";

function resolveActorLifeStateWithMythic(actor) {
  const base = extractActorLifeState(actor);
  let mythicTier = Math.max(0, Math.floor(Number(base.mythicTier ?? 0) || 0));
  const hubTier = Number(actor?.flags?.["pf1-next"]?.subsystemsHub?.mythicTech?.mythicTier ?? 0);
  if (Number.isFinite(hubTier) && hubTier > mythicTier) mythicTier = Math.floor(hubTier);
  const classes = actor?.classes;
  if (classes && typeof classes === "object") {
    let classMythicSum = 0;
    for (const cls of Object.values(classes)) {
      if (cls?.isMythic && Number.isFinite(Number(cls.mythicTier ?? cls.level))) {
        classMythicSum += Math.max(0, Math.floor(Number(cls.mythicTier ?? cls.level)));
      }
    }
    if (classMythicSum > mythicTier) mythicTier = classMythicSum;
  }
  const hasHardToKill = Boolean(base.hasHardToKill || mythicTier >= 1);
  if (mythicTier === (base.mythicTier ?? 0) && hasHardToKill === Boolean(base.hasHardToKill)) {
    return base;
  }
  return Object.freeze({ ...base, mythicTier, hasHardToKill });
}

function resolveActorBurnState(actor) {
  const nextFlags = actor?.flags?.["pf1-next"] ?? {};
  const hub = nextFlags.subsystemsHub ?? {};
  const explicitFloorRaw = nextFlags.burnNonlethalFloor;
  const explicitFloor = Number.isFinite(Number(explicitFloorRaw))
    ? Math.max(0, Math.floor(Number(explicitFloorRaw)))
    : 0;

  const rawBurnPoints = nextFlags.burnPoints
    ?? hub.kineticist?.burn
    ?? hub.kineticist?.currentBurn
    ?? hub.occult?.kineticistCurrentBurn
    ?? nextFlags.kineticist?.burn
    ?? 0;
  const burnPoints = Number.isFinite(Number(rawBurnPoints))
    ? Math.max(0, Math.floor(Number(rawBurnPoints)))
    : 0;

  let charLevel = Number(
    actor?.system?.details?.level?.value
    ?? actor?.system?.attributes?.hd?.total
    ?? 0,
  );
  if (!Number.isFinite(charLevel) || charLevel <= 0) {
    const classes = actor?.classes;
    if (classes && typeof classes === "object") {
      charLevel = Object.values(classes).reduce((sum, cls) => {
        if (!cls || cls.isMythic) return sum;
        const lv = Number(cls.level ?? cls.hitDice ?? 0);
        return sum + (Number.isFinite(lv) && lv > 0 ? Math.floor(lv) : 0);
      }, 0);
    }
  }
  const characterLevel = Math.max(1, Number.isFinite(charLevel) && charLevel > 0 ? Math.floor(charLevel) : 1);
  const burnNonlethalFloor = Math.max(explicitFloor, burnPoints > 0 ? burnPoints * characterLevel : 0);
  return { burnPoints, characterLevel, burnNonlethalFloor };
}

function collectApplicableEffects(actor) {
  if (!actor) return [];
  if (typeof actor.allApplicableEffects === "function") {
    try {
      return Array.from(actor.allApplicableEffects());
    }
    catch {
      // Fall back to direct effects
    }
  }
  return Array.from(actor.effects ?? []);
}

export function resolveSimpleBuffFormulaValue(rawValue, buffDoc) {
  if (typeof rawValue === "number" && Number.isFinite(rawValue)) return rawValue;
  const raw = String(rawValue ?? "").trim();
  if (!raw) return NaN;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const buffLevel = Number(
    buffDoc?.system?.level
    ?? buffDoc?.actor?.system?.details?.level?.value
    ?? buffDoc?.parent?.system?.details?.level?.value
    ?? 1,
  ) || 1;
  const replaced = raw
    .replaceAll(/@item\.level\b/gi, String(buffLevel))
    .replaceAll(/@cl\b/gi, String(buffLevel))
    .replaceAll(/@attributes\.hd\.total\b/gi, String(buffLevel))
    .replaceAll(/\bmin\s*\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/gi, (_m, a, b) => {
      const av = Number(a);
      const bv = Number(b);
      return Number.isFinite(av) && Number.isFinite(bv) ? String(Math.min(av, bv)) : "0";
    })
    .replaceAll(/\bmax\s*\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/gi, (_m, a, b) => {
      const av = Number(a);
      const bv = Number(b);
      return Number.isFinite(av) && Number.isFinite(bv) ? String(Math.max(av, bv)) : "0";
    })
    .replaceAll(/\bfloor\s*\(\s*([^)]+)\s*\)/gi, (_m, expr) => {
      if (!/^[0-9+\-*/().\s]+$/.test(expr)) return "0";
      try {
        const v = new Function(`"use strict"; return (${expr});`)();
        return typeof v === "number" && Number.isFinite(v) ? String(Math.floor(v)) : "0";
      }
      catch {
        return "0";
      }
    });
  if (/^[0-9+\-*/().\s]+$/.test(replaced)) {
    try {
      const val = new Function(`"use strict"; return (${replaced});`)();
      if (typeof val === "number" && Number.isFinite(val)) return val;
    }
    catch {
      return NaN;
    }
  }
  return NaN;
}

export function resolveBuffDurationSeconds(buffDoc) {
  const dur = buffDoc?.system?.duration ?? {};
  const units = String(dur.units ?? "").trim().toLowerCase();
  if (!units || units === "perm" || units === "permanent" || units === "inst" || units === "conc" || units === "concentration") {
    return NaN;
  }
  const rawTotal = typeof dur.total === "number" && Number.isFinite(dur.total) ? dur.total : NaN;
  const rawVal = Number.isFinite(rawTotal) && rawTotal > 0
    ? rawTotal
    : resolveSimpleBuffFormulaValue(dur.value, buffDoc);
  if (!Number.isFinite(rawVal) || rawVal <= 0) return NaN;
  if (units.startsWith("round") || units === "turn") return rawVal * SECONDS_PER_ROUND;
  if (units === "tenmin" || units === "10min") return rawVal * 600;
  if (units.startsWith("min")) return rawVal * 60;
  if (units.startsWith("hour")) return rawVal * 3_600;
  if (units.startsWith("day")) return rawVal * 86_400;
  return NaN;
}

/**
 * Collect all unique actors across BOTH `game.actors` (including off-scene party members,
 * familiars, mounts) AND unlinked synthetic tokens on the active scene (fixing RE-020).
 */
export function collectAllWorldAndSceneActors({
  gameObj = defaultGame(),
  canvasObj = defaultCanvas(),
} = {}) {
  const seen = new Set();
  const actors = [];

  const addActor = (actor) => {
    if (!actor || typeof actor !== "object") return;
    const key = actor.uuid ?? (actor.isToken ? `tok:${actor.token?.id ?? actor.id}` : `act:${actor.id}`);
    if (!key || seen.has(key)) return;
    seen.add(key);
    actors.push(actor);
  };

  // 1. All world actors (off-scene PCs, familiars, companions, linked NPCs)
  const worldActors = gameObj?.actors;
  if (worldActors && typeof worldActors[Symbol.iterator] === "function") {
    for (const actor of worldActors) {
      addActor(actor);
    }
  }
  else if (Array.isArray(worldActors?.contents)) {
    for (const actor of worldActors.contents) {
      addActor(actor);
    }
  }

  // 2. Unlinked scene tokens across ALL scenes (`game.scenes` + active `canvas.scene.tokens` + `canvas.tokens.placeables`)
  const scenes = gameObj?.scenes;
  if (scenes && typeof scenes[Symbol.iterator] === "function") {
    for (const sc of scenes) {
      if (sc?.tokens && typeof sc.tokens[Symbol.iterator] === "function") {
        for (const tokDoc of sc.tokens) {
          if (tokDoc?.actor) addActor(tokDoc.actor);
        }
      }
    }
  }
  const sceneTokens = canvasObj?.scene?.tokens;
  if (sceneTokens && typeof sceneTokens[Symbol.iterator] === "function") {
    for (const tokDoc of sceneTokens) {
      if (tokDoc?.actor) addActor(tokDoc.actor);
    }
  }
  const placeables = canvasObj?.tokens?.placeables;
  if (Array.isArray(placeables)) {
    for (const tok of placeables) {
      if (tok?.actor) addActor(tok.actor);
    }
  }

  return actors;
}

/**
 * Build a structured combat identity anchor (`combatantId > tokenId > actorUuid`) per Master Spec v2.5 L4.6.
 */
export function buildCombatAnchor({ combatant = null, token = null, actor = null, combatantId = null, tokenId = null, actorUuid = null } = {}) {
  return {
    combatantId: combatantId ?? combatant?.id ?? null,
    tokenId: tokenId ?? token?.document?.id ?? token?.id ?? combatant?.tokenId ?? combatant?.token?.id ?? null,
    actorUuid: actorUuid ?? actor?.uuid ?? combatant?.actor?.uuid ?? token?.actor?.uuid ?? null,
  };
}

/**
 * Match the strongest stored identity tier on `anchor` (`combatantId` -> `tokenId` -> `actorUuid`),
 * or require two equal non-null actor UUIDs for legacy actor-only effects (Master Spec v2.5 L4.6).
 */
export function matchAnchorIdentity(anchor, legacyActorUuid, activeSnapshot) {
  if (!activeSnapshot || typeof activeSnapshot !== "object") return false;
  if (anchor && typeof anchor === "object") {
    if (typeof anchor.combatantId === "string" && anchor.combatantId.length > 0) {
      return typeof activeSnapshot.combatantId === "string" && activeSnapshot.combatantId === anchor.combatantId;
    }
    if (typeof anchor.tokenId === "string" && anchor.tokenId.length > 0) {
      return typeof activeSnapshot.tokenId === "string" && activeSnapshot.tokenId === anchor.tokenId;
    }
    if (typeof anchor.actorUuid === "string" && anchor.actorUuid.length > 0) {
      return typeof activeSnapshot.actorUuid === "string" && activeSnapshot.actorUuid === anchor.actorUuid;
    }
  }
  return typeof legacyActorUuid === "string"
    && legacyActorUuid.length > 0
    && typeof activeSnapshot.actorUuid === "string"
    && activeSnapshot.actorUuid.length > 0
    && legacyActorUuid === activeSnapshot.actorUuid;
}

function findRunningOriginCombat(originCombatId, { combat = null, gameObj = defaultGame() } = {}) {
  if (!originCombatId) return null;
  const candidates = [];
  if (combat) candidates.push(combat);
  if (gameObj?.combat && gameObj.combat !== combat) candidates.push(gameObj.combat);
  const allCombats = gameObj?.combats;
  if (allCombats && typeof allCombats[Symbol.iterator] === "function") {
    for (const c of allCombats) {
      if (c && !candidates.includes(c)) candidates.push(c);
    }
  }
  else if (Array.isArray(allCombats?.contents)) {
    for (const c of allCombats.contents) {
      if (c && !candidates.includes(c)) candidates.push(c);
    }
  }
  return candidates.find((c) => c?.id === originCombatId && c?.started === true) ?? null;
}

/**
 * Check whether an ActiveEffect should expire on the current caster/target combat turn
 * (Master Spec v2.5 L4.6: originCombatId matching, strongest-tier anchor identity
 * `combatantId > tokenId > actorUuid`, and explicit pre-update departing-round snapshots!).
 */
export function evaluateNextEffectTurnExpiry(effect, {
  event = "time",
  worldTime = 0,
  combat = null,
  activeActorUuid = null,
  activeCombatantId = null,
  activeTokenId = null,
  activeInitiative = null,
  departingRound = null,
  round = null,
} = {}) {
  const nextFlags = effect?.flags?.["pf1-next"];
  if (!nextFlags || typeof nextFlags !== "object") return null;

  const timing = nextFlags.expiryTiming;
  const expiresOnRound = typeof nextFlags.expiresOnRound === "number" && Number.isFinite(nextFlags.expiresOnRound)
    ? nextFlags.expiresOnRound
    : null;
  const expiresAtWorldTime = typeof nextFlags.expiresAtWorldTime === "number" && Number.isFinite(nextFlags.expiresAtWorldTime)
    ? nextFlags.expiresAtWorldTime
    : null;

  if (event === "time") {
    if (expiresAtWorldTime !== null) {
      return worldTime >= expiresAtWorldTime;
    }
    return null;
  }

  if (!timing) return null;

  const originInitiative = typeof nextFlags.originInitiative === "number" && Number.isFinite(nextFlags.originInitiative)
    ? nextFlags.originInitiative
    : null;

  const originCombatId = typeof nextFlags.originCombatId === "string" && nextFlags.originCombatId.length > 0
    ? nextFlags.originCombatId
    : (typeof nextFlags.combat === "string" && nextFlags.combat.length > 0 ? nextFlags.combat : null);

  if (originCombatId && combat?.id && combat.id !== originCombatId) {
    return false;
  }

  const hasStructuredAnchor = Boolean(nextFlags.casterAnchor || nextFlags.targetAnchor || originCombatId);
  const activeSnapshot = {
    combatantId: activeCombatantId ?? null,
    tokenId: activeTokenId ?? null,
    actorUuid: activeActorUuid ?? null,
  };

  if (timing === "caster-turn-start") {
    if (event !== "turnStart" && event !== "casterTurnStart") return false;
    const casterUuid = typeof nextFlags.casterActorUuid === "string" ? nextFlags.casterActorUuid : null;
    const effectiveRound = typeof round === "number" && Number.isFinite(round) ? round : Number(combat?.round ?? 0);
    let resolvedActiveInit = null;
    if (typeof activeInitiative === "number" && Number.isFinite(activeInitiative)) {
      resolvedActiveInit = activeInitiative;
    }
    else if (typeof combat?.combatant?.initiative === "number" && Number.isFinite(combat.combatant.initiative)) {
      resolvedActiveInit = combat.combatant.initiative;
    }

    // CRB p. 178: Round-measured effects end just before the originating initiative count
    // (resilient to Delay moving caster lower or Ready jumping ahead of active turn index).
    if (expiresOnRound !== null && effectiveRound > 0) {
      if (effectiveRound > expiresOnRound) {
        return true;
      }
      if (effectiveRound === expiresOnRound && originInitiative !== null && resolvedActiveInit !== null) {
        if (resolvedActiveInit < originInitiative) {
          return true;
        }
        if (resolvedActiveInit === originInitiative) {
          if (matchAnchorIdentity(nextFlags.casterAnchor, casterUuid, activeSnapshot)) return true;
          // If caster moved away from originInitiative, expire at the originating count
          const combatantList = Array.isArray(combat?.combatants?.contents)
            ? combat.combatants.contents
            : Array.from(combat?.combatants ?? []);
          const casterCombatant = combatantList.find((c) => matchAnchorIdentity(nextFlags.casterAnchor, casterUuid, {
            combatantId: c?.id ?? null,
            tokenId: c?.tokenId ?? c?.token?.id ?? null,
            actorUuid: c?.actor?.uuid ?? null,
          }));
          if (casterCombatant && typeof casterCombatant.initiative === "number" && casterCombatant.initiative !== originInitiative) {
            return true;
          }
          return false;
        }
        return false;
      }
    }

    if (nextFlags.casterAnchor || casterUuid) {
      if (!matchAnchorIdentity(nextFlags.casterAnchor, casterUuid, activeSnapshot)) return false;
    }
    if (expiresOnRound !== null && effectiveRound > 0) {
      return effectiveRound >= expiresOnRound;
    }
    if (expiresAtWorldTime !== null) {
      return worldTime >= expiresAtWorldTime;
    }
    return false;
  }

  const targetUuid = effect?.actor?.uuid
    ?? (effect?.parent?.documentName === "Actor" ? effect.parent.uuid : effect?.parent?.parent?.uuid)
    ?? effect?.parent?.uuid
    ?? null;

  if (timing === "target-turn-start") {
    if (event !== "turnStart") return false;
    if (nextFlags.targetAnchor || targetUuid) {
      if (!matchAnchorIdentity(nextFlags.targetAnchor, targetUuid, activeSnapshot)) return false;
    }
    const effectiveRound = typeof round === "number" && Number.isFinite(round) ? round : Number(combat?.round ?? 0);
    if (expiresOnRound !== null && effectiveRound > 0) return effectiveRound >= expiresOnRound;
    if (expiresAtWorldTime !== null) return worldTime >= expiresAtWorldTime;
    return false;
  }

  if (timing === "target-turn-end") {
    if (event !== "turnEnd") return false;
    // L4.6: A turn-end check without an explicit departing snapshot CANNOT expire an anchored effect!
    const hasDepartingSnapshot = (typeof departingRound === "number" && Number.isFinite(departingRound))
      || Boolean(activeCombatantId || activeTokenId || activeActorUuid);
    if (hasStructuredAnchor && !hasDepartingSnapshot) return false;
    if (nextFlags.targetAnchor && typeof departingRound !== "number") return false;
    if (nextFlags.targetAnchor || targetUuid) {
      if (!matchAnchorIdentity(nextFlags.targetAnchor, targetUuid, activeSnapshot)) return false;
    }
    const effectiveRound = typeof departingRound === "number" && Number.isFinite(departingRound)
      ? departingRound
      : Number(combat?.round ?? 0);
    if (expiresOnRound !== null && effectiveRound > 0) return effectiveRound >= expiresOnRound;
    if (expiresAtWorldTime !== null) return worldTime >= expiresAtWorldTime;
    return false;
  }

  return null;
}

/**
 * Expire all timed ActiveEffects across ALL world actors (including off-scene actors) AND
 * active scene tokens on `updateWorldTime` / `canvasReady` (strictly active GM only).
 */
export async function expireAllActorEffects({
  gameObj = defaultGame(),
  canvasObj = defaultCanvas(),
  event = "time",
  worldTime,
  worldTimeDelta = null,
  forceInCombat = false,
  combat = null,
} = {}) {
  if (!gameObj?.user?.isActiveGM) return { checked: 0, expired: 0 };
  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);
  const activeCombat = combat ?? (gameObj?.combat?.started ? gameObj.combat : null);
  const allowInCombatTimeJump = forceInCombat === true
    || (typeof worldTimeDelta === "number" && Number.isFinite(worldTimeDelta) && worldTimeDelta > SECONDS_PER_ROUND);
  const combatActorUuids = new Set();
  const combatLinkedActorIds = new Set();
  if (activeCombat) {
    for (const c of activeCombat.combatants ?? []) {
      if (c?.actor?.uuid) {
        combatActorUuids.add(c.actor.uuid);
      }
      else if (c?.actorId && !c?.tokenId) {
        combatLinkedActorIds.add(c.actorId);
      }
    }
  }

  const actors = collectAllWorldAndSceneActors({ gameObj, canvasObj });
  let checked = 0;
  let expired = 0;

  for (const actor of actors) {
    // During an active combat, combatant effects expire on combat turns rather than 1-round world-time ticks,
    // UNLESS the actor is NOT in the active combat OR the GM explicitly jumped world time by > 1 round (> 6s)!
    const isInActiveCombat = Boolean(
      activeCombat
      && (
        (actor.uuid && combatActorUuids.has(actor.uuid))
        || (!actor.isToken && actor.id && combatLinkedActorIds.has(actor.id))
      ),
    );
    if (event === "time" && isInActiveCombat && !allowInCombatTimeJump) continue;

    checked += 1;
    try {
      if (typeof actor.expireActiveEffects === "function") {
        await actor.expireActiveEffects({ event, worldTime: resolvedWorldTime });
      }
      // Also expire any PF1e-Next timed buffs/effects carrying explicit `expiresAtWorldTime`
      const expiredEffectIds = [];
      for (const eff of actor.effects ?? []) {
        const nextFlags = eff?.flags?.["pf1-next"];
        if (
          nextFlags
          && typeof nextFlags.expiresAtWorldTime === "number"
          && resolvedWorldTime >= nextFlags.expiresAtWorldTime
        ) {
          if (eff.id) expiredEffectIds.push(eff.id);
        }
      }
      if (expiredEffectIds.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
        await actor.deleteEmbeddedDocuments("ActiveEffect", expiredEffectIds);
        expired += expiredEffectIds.length;
      }

      // Expire active Buff items whose `flags["pf1-next"].expiresAtWorldTime` OR native `system.duration` elapsed (off-scene safe!)
      const expiredBuffUpdates = [];
      for (const buff of actor.itemTypes?.buff ?? []) {
        if (!buff?.system?.active) continue;
        const bFlags = buff.flags?.["pf1-next"];
        let buffExpired = false;
        if (
          bFlags
          && typeof bFlags.expiresAtWorldTime === "number"
          && resolvedWorldTime >= bFlags.expiresAtWorldTime
        ) {
          buffExpired = true;
        }
        else {
          const dur = buff.system?.duration ?? {};
          const startTime = Number(dur.start ?? NaN);
          const durSec = resolveBuffDurationSeconds(buff);
          if (Number.isFinite(startTime) && Number.isFinite(durSec) && resolvedWorldTime >= startTime + durSec) {
            buffExpired = true;
          }
        }
        if (buffExpired) {
          expiredBuffUpdates.push({ _id: buff.id, "system.active": false });
        }
      }
      if (expiredBuffUpdates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
        await actor.updateEmbeddedDocuments("Item", expiredBuffUpdates);
        expired += expiredBuffUpdates.length;
      }
    }
    catch (err) {
      console.error(`PF1e-Next | Failed to expire effects for actor ${actor.name ?? actor.id}:`, err);
    }
  }

  return { checked, expired };
}

/**
 * Expire all caster-turn-start effects across ALL actors anchored to `casterActorUuid`
 * (CRB p. 178: a 1-round spell cast by Ezren expires at the start of Ezren's next turn,
 * even if Ezren Delayed or Readied or tied initiative!).
 */
export async function expireCasterAnchoredEffects(casterActorUuid, {
  gameObj = defaultGame(),
  canvasObj = defaultCanvas(),
  combat = null,
  worldTime,
  activeCombatantId = null,
  activeTokenId = null,
  activeInitiative = null,
  round = null,
} = {}) {
  if (!gameObj?.user?.isActiveGM) return 0;
  const activeActorUuid = typeof casterActorUuid === "string"
    ? casterActorUuid
    : (casterActorUuid?.actorUuid ?? null);
  const resolvedCombatantId = activeCombatantId ?? (typeof casterActorUuid === "object" ? casterActorUuid?.combatantId ?? null : null);
  const resolvedTokenId = activeTokenId ?? (typeof casterActorUuid === "object" ? casterActorUuid?.tokenId ?? null : null);
  let resolvedInitiative = null;
  if (typeof activeInitiative === "number" && Number.isFinite(activeInitiative)) {
    resolvedInitiative = activeInitiative;
  }
  else if (typeof casterActorUuid === "object" && typeof casterActorUuid?.initiative === "number") {
    resolvedInitiative = casterActorUuid.initiative;
  }
  else if (typeof combat?.combatant?.initiative === "number") {
    resolvedInitiative = combat.combatant.initiative;
  }
  if (!activeActorUuid && !resolvedCombatantId && !resolvedTokenId && resolvedInitiative === null) return 0;
  const resolvedRound = round ?? (typeof casterActorUuid === "object" ? casterActorUuid?.round ?? null : null);

  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);
  const activeCombat = combat ?? (gameObj?.combat?.started ? gameObj.combat : null);

  const actors = collectAllWorldAndSceneActors({ gameObj, canvasObj });
  let expiredCount = 0;

  for (const actor of actors) {
    const toDelete = new Set();
    const buffsToDeactivate = new Set();
    for (const eff of collectApplicableEffects(actor)) {
      const nextFlags = eff?.flags?.["pf1-next"];
      if (!nextFlags || nextFlags.expiryTiming !== "caster-turn-start") continue;
      const shouldExpire = evaluateNextEffectTurnExpiry(eff, {
        event: "casterTurnStart",
        worldTime: resolvedWorldTime,
        combat: activeCombat,
        activeActorUuid,
        activeCombatantId: resolvedCombatantId,
        activeTokenId: resolvedTokenId,
        activeInitiative: resolvedInitiative,
        round: resolvedRound,
      });
      if (!shouldExpire) continue;
      if (eff.parent && eff.parent !== actor && eff.parent.type === "buff" && eff.parent.id) {
        if (eff.parent.system?.active !== false) {
          buffsToDeactivate.add(eff.parent.id);
        }
      }
      else if (eff.id) {
        toDelete.add(eff.id);
      }
    }
    const deleteIds = Array.from(toDelete);
    if (deleteIds.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
      try {
        await actor.deleteEmbeddedDocuments("ActiveEffect", deleteIds);
        expiredCount += deleteIds.length;
      }
      catch (err) {
        console.error(`PF1e-Next | Failed caster-turn-start expiry on ${actor.name}:`, err);
      }
    }
    if (buffsToDeactivate.size > 0 && typeof actor.updateEmbeddedDocuments === "function") {
      try {
        await actor.updateEmbeddedDocuments(
          "Item",
          Array.from(buffsToDeactivate, (id) => ({ _id: id, "system.active": false })),
        );
        expiredCount += buffsToDeactivate.size;
      }
      catch (err) {
        console.error(`PF1e-Next | Failed caster-turn-start buff expiry on ${actor.name}:`, err);
      }
    }
  }

  return expiredCount;
}

/**
 * Auto-delete expired spell `RegionDocumentPF` documents (including `spellRegion` and
 * placed-aura `spellClock` documents) across scenes during `updateWorldTime`, combat turn
 * starts, or combat end (strictly active GM only).
 */
export async function expireSpellRegions({
  gameObj = defaultGame(),
  canvasObj = defaultCanvas(),
  combat = null,
  activeCasterActorUuid = null,
  activeCombatantId = null,
  activeTokenId = null,
  activeInitiative = null,
  round = null,
  event = "time",
  worldTime,
  worldTimeDelta = null,
  forceInCombat = false,
} = {}) {
  if (!gameObj?.user?.isActiveGM) return 0;

  const scenes = [];
  const seenSceneIds = new Set();
  const addScene = (sc) => {
    if (!sc?.regions) return;
    const key = sc.id ?? sc.uuid ?? sc;
    if (seenSceneIds.has(key)) return;
    seenSceneIds.add(key);
    scenes.push(sc);
  };
  addScene(canvasObj?.scene);
  if (gameObj?.scenes) {
    for (const sc of gameObj.scenes) addScene(sc);
  }
  if (scenes.length === 0) return 0;

  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);
  const activeCombat = combat ?? (gameObj?.combat?.started ? gameObj.combat : null);
  const currentRound = typeof round === "number" && Number.isFinite(round)
    ? round
    : Number(activeCombat?.round ?? gameObj?.combat?.round ?? 0);
  let resolvedActiveInit = null;
  if (typeof activeInitiative === "number" && Number.isFinite(activeInitiative)) {
    resolvedActiveInit = activeInitiative;
  }
  else if (typeof activeCombat?.combatant?.initiative === "number" && Number.isFinite(activeCombat.combatant.initiative)) {
    resolvedActiveInit = activeCombat.combatant.initiative;
  }
  const allowInCombatTimeJump = forceInCombat === true
    || (typeof worldTimeDelta === "number" && Number.isFinite(worldTimeDelta) && worldTimeDelta > SECONDS_PER_ROUND);
  const activeSnapshot = {
    combatantId: activeCombatantId ?? null,
    tokenId: activeTokenId ?? null,
    actorUuid: activeCasterActorUuid ?? null,
  };
  const matchRegionCaster = (flags, snapshot) => {
    if (flags.casterAnchor) {
      return matchAnchorIdentity(flags.casterAnchor, flags.casterActorUuid ?? null, snapshot);
    }
    if (typeof flags.casterCombatantId === "string" && flags.casterCombatantId.length > 0 && snapshot.combatantId) {
      return snapshot.combatantId === flags.casterCombatantId;
    }
    if (typeof flags.casterTokenId === "string" && flags.casterTokenId.length > 0 && snapshot.tokenId) {
      return snapshot.tokenId === flags.casterTokenId;
    }
    return matchAnchorIdentity(null, flags.casterActorUuid ?? null, snapshot);
  };
  const getCombatantList = (cmb) => (Array.isArray(cmb?.combatants?.contents)
    ? cmb.combatants.contents
    : Array.from(cmb?.combatants ?? []));
  let totalDeleted = 0;

  for (const scene of scenes) {
    const toDeleteSet = new Set();
    const fallbackDeleteRegions = [];

    for (const region of scene.regions) {
      const rawFlags = region?.flags?.["pf1-next"];
      if (!rawFlags || (!rawFlags.spellRegion && !rawFlags.spellClock && rawFlags.duration === undefined)) continue;
      const flags = {
        ...rawFlags,
        ...(rawFlags.spellRegion && typeof rawFlags.spellRegion === "object" ? rawFlags.spellRegion : {}),
        ...(rawFlags.spellClock && typeof rawFlags.spellClock === "object" ? rawFlags.spellClock : {}),
      };

      // Instantaneous spell regions that somehow survived cast cleanup are deleted immediately
      if (flags.isInstantaneous === true) {
        if (region.id) toDeleteSet.add(region.id);
        fallbackDeleteRegions.push(region);
        continue;
      }

      const rawExpiresOnRound = flags.expiresOnRound ?? flags.expiresAtRound;
      const expiresOnRound = typeof rawExpiresOnRound === "number" && Number.isFinite(rawExpiresOnRound)
        ? rawExpiresOnRound
        : null;
      const expiresAtWorldTime = typeof flags.expiresAtWorldTime === "number" && Number.isFinite(flags.expiresAtWorldTime)
        ? flags.expiresAtWorldTime
        : (typeof flags.created === "number" && typeof flags.duration === "number" && flags.duration > 0
            ? flags.created + flags.duration
            : null);
      const originInitiative = typeof flags.originInitiative === "number" && Number.isFinite(flags.originInitiative)
        ? flags.originInitiative
        : null;

      let expired = false;
      const regionCombatId = flags.originCombatId ?? flags.combat ?? flags.combatId ?? null;
      let runningOriginCombat = findRunningOriginCombat(regionCombatId, { combat, gameObj });
      // Also check if a round-based `spellClock` without explicit `originCombatId` belongs to the active combat
      if (!runningOriginCombat && !regionCombatId && expiresOnRound !== null && activeCombat?.started === true) {
        const combatantList = getCombatantList(activeCombat);
        const casterInActiveCombat = combatantList.some((c) => matchRegionCaster(flags, {
          combatantId: c?.id ?? null,
          tokenId: c?.tokenId ?? c?.token?.id ?? null,
          actorUuid: c?.actor?.uuid ?? null,
        }));
        if (casterInActiveCombat) {
          runningOriginCombat = activeCombat;
        }
      }
      // Also check if anchor combatant was removed from running origin combat -> allow world-time fallback!
      let anchorRemovedFromCombat = false;
      if (runningOriginCombat && flags.casterAnchor?.combatantId) {
        const combatantList = getCombatantList(runningOriginCombat);
        if (combatantList.length > 0 && !combatantList.some((c) => c?.id === flags.casterAnchor.combatantId)) {
          anchorRemovedFromCombat = true;
        }
      }
      const deferWorldTime = Boolean(runningOriginCombat && !anchorRemovedFromCombat && !allowInCombatTimeJump);

      if (event === "turnStart") {
        const combatMatches = !regionCombatId || !combat?.id || combat.id === regionCombatId;
        if (combatMatches) {
          if (expiresOnRound !== null && currentRound > 0) {
            if (currentRound > expiresOnRound) {
              // Catches Ready jumps or skipped caster turns across a round wrap
              expired = true;
            }
            else if (currentRound === expiresOnRound) {
              if (originInitiative !== null && resolvedActiveInit !== null) {
                if (resolvedActiveInit < originInitiative) {
                  // Originating initiative count crossed after caster Delayed
                  expired = true;
                }
                else if (resolvedActiveInit === originInitiative) {
                  if (matchRegionCaster(flags, activeSnapshot)) {
                    expired = true;
                  }
                  else {
                    const combatantList = getCombatantList(activeCombat);
                    const casterCombatant = combatantList.find((c) => matchRegionCaster(flags, {
                      combatantId: c?.id ?? null,
                      tokenId: c?.tokenId ?? c?.token?.id ?? null,
                      actorUuid: c?.actor?.uuid ?? null,
                    }));
                    if (casterCombatant && typeof casterCombatant.initiative === "number" && casterCombatant.initiative !== originInitiative) {
                      expired = true;
                    }
                  }
                }
              }
              else if (matchRegionCaster(flags, activeSnapshot)) {
                expired = true;
              }
            }
          }
          else if (matchRegionCaster(flags, activeSnapshot) && expiresAtWorldTime !== null && resolvedWorldTime >= expiresAtWorldTime) {
            expired = true;
          }
        }
      }
      else if (event === "combatEnd") {
        const matchesEndedCombat = (regionCombatId && combat?.id === regionCombatId)
          || (!regionCombatId && expiresOnRound !== null);
        if (matchesEndedCombat && expiresAtWorldTime !== null && resolvedWorldTime >= expiresAtWorldTime) {
          expired = true;
        }
      }
      else if (event === "time" && !deferWorldTime && expiresAtWorldTime !== null && resolvedWorldTime >= expiresAtWorldTime) {
        expired = true;
      }

      if (expired) {
        if (region.id) toDeleteSet.add(region.id);
        fallbackDeleteRegions.push(region);
      }
    }

    const toDelete = Array.from(toDeleteSet);
    if (toDelete.length > 0 && typeof scene.deleteEmbeddedDocuments === "function") {
      try {
        await scene.deleteEmbeddedDocuments("Region", toDelete);
        totalDeleted += toDelete.length;
      }
      catch (err) {
        console.error("PF1e-Next | Failed to expire spell regions:", err);
      }
    }
    else if (fallbackDeleteRegions.length > 0) {
      for (const reg of fallbackDeleteRegions) {
        if (typeof reg.delete === "function") {
          try {
            await reg.delete();
            totalDeleted += 1;
          }
          catch (err) {
            console.error("PF1e-Next | Failed to delete expired spell region:", err);
          }
        }
      }
    }
  }

  return totalDeleted;
}

function parseLeadingPositiveInt(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.floor(raw));
  const m = /(\d+)/.exec(String(raw ?? ""));
  return m ? Math.max(0, Number(m[1])) : 0;
}

const BLEED_DICE_RE = /^\s*(\d+)\s*d\s*(\d+)(?:\s*([+-])\s*(\d+))?\s*$/i;

/**
 * Parses a bleed specification (numeric flat value OR dice formula like `"2d6"` or `"1d6+2"`).
 */
export function parseBleedSpec(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const flat = Math.max(0, Math.floor(raw));
    return {
      isDice: false,
      formula: flat > 0 ? String(flat) : "",
      flatAmount: flat,
      average: flat,
    };
  }
  const str = String(raw ?? "").trim();
  if (!str) {
    return { isDice: false, formula: "", flatAmount: 0, average: 0 };
  }
  const diceMatch = BLEED_DICE_RE.exec(str);
  if (diceMatch) {
    const count = Math.max(1, Number(diceMatch[1]));
    const sides = Math.max(1, Number(diceMatch[2]));
    const sign = diceMatch[3] === "-" ? -1 : 1;
    const bonus = diceMatch[4] ? Number(diceMatch[4]) * sign : 0;
    const normFormula = bonus === 0
      ? `${count}d${sides}`
      : `${count}d${sides}${bonus > 0 ? `+${bonus}` : bonus}`;
    const average = Math.max(0, count * ((sides + 1) / 2) + bonus);
    return {
      isDice: true,
      formula: normFormula,
      flatAmount: null,
      average,
    };
  }
  const flat = parseLeadingPositiveInt(str);
  return {
    isDice: false,
    formula: flat > 0 ? String(flat) : "",
    flatAmount: flat,
    average: flat,
  };
}

async function evaluateBleedFormulaRoll(formula) {
  const RollClass = typeof Roll === "undefined" ? null : Roll;
  if (typeof RollClass === "function") {
    try {
      const roll = await new RollClass(formula).evaluate();
      if (typeof roll?.total === "number" && Number.isFinite(roll.total)) {
        return Math.max(1, Math.floor(roll.total));
      }
    }
    catch {
      // Fall back to deterministic parser below
    }
  }
  const m = BLEED_DICE_RE.exec(String(formula ?? ""));
  if (!m) return parseLeadingPositiveInt(formula);
  const count = Math.max(1, Number(m[1]));
  const sides = Math.max(1, Number(m[2]));
  const sign = m[3] === "-" ? -1 : 1;
  const bonus = m[4] ? Number(m[4]) * sign : 0;
  let sum = bonus;
  for (let i = 0; i < count; i += 1) {
    sum += 1 + Math.floor(Math.random() * sides);
  }
  return Math.max(1, sum);
}

function escapeTickHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Process periodic turn-start mechanics for the incoming combatant (`game.user.isActiveGM` only):
 * 1. Caster-turn-start buff/effect & spell Region expirations anchored to `actor.uuid`.
 * 2. Regeneration (auto-heals unless suppressed by fire/acid; clears suppression after 1 turn!).
 * 3. Fast Healing (auto-heals while alive: `hp > -conScore`).
 * 4. Bleed (`Stop Bleed` button + damage prompt / auto-apply).
 * 5. Burning (1d6 fire turn-start damage prompt).
 * 6. Dying (DC 10 Con stabilization prompt).
 * 7. Confused (d% behavior prompt).
 * 8. Active Concentration maintenance reminder.
 */
export async function processActorCombatTurnStart(actor, {
  combat = null,
  worldTime,
  round = null,
  activeCombatantId = null,
  activeTokenId = null,
  activeActorUuid = null,
  activeInitiative = null,
  gameObj = defaultGame(),
  canvasObj = defaultCanvas(),
  ChatMessageClass = defaultChatMessage(),
} = {}) {
  if (!gameObj?.user?.isActiveGM || !actor) return { events: [] };

  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);
  const resolvedActorUuid = activeActorUuid ?? actor.uuid ?? null;
  const resolvedCombatantId = activeCombatantId ?? combat?.combatant?.id ?? null;
  const resolvedTokenId = activeTokenId ?? combat?.combatant?.tokenId ?? combat?.combatant?.token?.id ?? null;
  const resolvedRound = typeof round === "number" && Number.isFinite(round) ? round : (combat?.round ?? null);
  const resolvedInitiative = typeof activeInitiative === "number" && Number.isFinite(activeInitiative)
    ? activeInitiative
    : (typeof combat?.combatant?.initiative === "number" && Number.isFinite(combat.combatant.initiative)
        ? combat.combatant.initiative
        : null);

  // 1. Expire caster-turn-start effects & spell Regions anchored to this combatant
  if (resolvedActorUuid || resolvedCombatantId || resolvedTokenId || resolvedInitiative !== null) {
    await expireCasterAnchoredEffects(resolvedActorUuid, {
      gameObj,
      canvasObj,
      combat,
      worldTime: resolvedWorldTime,
      activeCombatantId: resolvedCombatantId,
      activeTokenId: resolvedTokenId,
      activeInitiative: resolvedInitiative,
      round: resolvedRound,
    });
    await expireSpellRegions({
      gameObj,
      canvasObj,
      combat,
      activeCasterActorUuid: resolvedActorUuid,
      activeCombatantId: resolvedCombatantId,
      activeTokenId: resolvedTokenId,
      activeInitiative: resolvedInitiative,
      round: resolvedRound,
      event: "turnStart",
      worldTime: resolvedWorldTime,
    });
  }

  const events = [];
  const lines = [];
  const actionsHtml = [];
  const turnToken = `${combat?.id ?? ""}:${resolvedRound ?? ""}:${resolvedCombatantId ?? actor.id ?? ""}`;
  const readCurrentTurnKinds = () => {
    const prevRec = actor.flags?.["pf1-next"]?.turnStartResolved;
    const out = {};
    if (!prevRec?.kinds || typeof prevRec.kinds !== "object") return out;
    for (const [k, v] of Object.entries(prevRec.kinds)) {
      if (typeof v === "string") {
        if (v === turnToken) out[k] = turnToken;
      }
      else if (
        v === true
        && prevRec.turnToken === undefined
        && prevRec.combatId === (combat?.id ?? null)
        && Number(prevRec.round) === Number(resolvedRound)
      ) {
        out[k] = turnToken;
      }
    }
    return out;
  };
  const isTurnStartKindResolved = (kind) => Object.prototype.hasOwnProperty.call(readCurrentTurnKinds(), kind);
  const buildTurnStartClaimValue = (nextKinds) => {
    const nextRecord = {
      combatId: combat?.id ?? null,
      round: resolvedRound,
      turnToken,
      kinds: nextKinds,
    };
    const forcedReplacement = globalThis.foundry?.data?.operators?.ForcedReplacement;
    const value = typeof forcedReplacement?.create === "function"
      ? forcedReplacement.create(nextRecord)
      : nextRecord;
    return { nextRecord, value };
  };
  const syncLocalTurnStartRecord = (nextRecord, kind, present) => {
    if (!actor.flags || typeof actor.flags !== "object") return;
    const cur = actor.flags["pf1-next"]?.turnStartResolved;
    const alreadySynced = cur?.turnToken === nextRecord.turnToken
      && (present
        ? cur?.kinds?.[kind] === nextRecord.turnToken
        : !Object.prototype.hasOwnProperty.call(cur?.kinds ?? {}, kind));
    if (!alreadySynced) {
      actor.flags["pf1-next"] ??= {};
      actor.flags["pf1-next"].turnStartResolved = nextRecord;
    }
  };
  const persistTurnStartClaim = async (kind, extraPatch = null) => {
    if (typeof actor.update !== "function") return false;
    const nextKinds = { ...readCurrentTurnKinds(), [kind]: turnToken };
    const { nextRecord, value } = buildTurnStartClaimValue(nextKinds);
    const patch = {
      ...extraPatch,
      "flags.pf1-next.turnStartResolved": value,
    };
    const updateRes = await actor.update(patch);
    const committed = (updateRes !== undefined && updateRes !== null && updateRes !== false)
      || actor.flags?.["pf1-next"]?.turnStartResolved?.kinds?.[kind] === turnToken;
    if (!committed) return false;
    syncLocalTurnStartRecord(nextRecord, kind, true);
    return true;
  };
  const rollbackTurnStartClaim = async (kind) => {
    if (typeof actor.update !== "function") return;
    const nextKinds = { ...readCurrentTurnKinds() };
    delete nextKinds[kind];
    const { nextRecord, value } = buildTurnStartClaimValue(nextKinds);
    try {
      const rbRes = await actor.update({ "flags.pf1-next.turnStartResolved": value });
      const rolledBack = (rbRes !== undefined && rbRes !== null && rbRes !== false)
        || !Object.prototype.hasOwnProperty.call(actor.flags?.["pf1-next"]?.turnStartResolved?.kinds ?? {}, kind);
      if (rolledBack) {
        syncLocalTurnStartRecord(nextRecord, kind, false);
      }
    }
    catch {
      // Best-effort rollback after failed HP write
    }
  };
  const readHpStateSnapshot = () => {
    const attrs = actor.system?.attributes ?? {};
    return {
      hp: Number(attrs.hp?.value ?? currentHp),
      temp: Number(attrs.hp?.temp ?? 0),
      nonlethal: Number(attrs.hp?.nonlethal ?? 0),
      vigor: Number(attrs.vigor?.value ?? 0),
      vigorTemp: Number(attrs.vigor?.temp ?? 0),
      wounds: Number(attrs.wounds?.value ?? 0),
    };
  };
  const hpStateChanged = (before, after) =>
    before.hp !== after.hp
    || before.temp !== after.temp
    || before.nonlethal !== after.nonlethal
    || before.vigor !== after.vigor
    || before.vigorTemp !== after.vigorTemp
    || before.wounds !== after.wounds;
  const applyClaimedTurnStartHpDelta = async (kind, deltaAmount, applyOpts) => {
    return withActorLock(getActorLockKey(actor), async () => {
      if (isTurnStartKindResolved(kind)) return false;
      // Require an updatable actor so turn-start claims are ALWAYS durably persisted before HP changes!
      if (typeof actor.update !== "function") return false;
      if (typeof actor.applyDamage === "function") {
        let claimed;
        try {
          claimed = await persistTurnStartClaim(kind);
        }
        catch {
          return false;
        }
        if (!claimed) return false;
        const hpBeforeApply = readHpStateSnapshot();
        try {
          const res = applyOpts ? await actor.applyDamage(deltaAmount, applyOpts) : await actor.applyDamage(deltaAmount);
          const hpAfterApply = readHpStateSnapshot();
          const didMutate = hpStateChanged(hpBeforeApply, hpAfterApply);
          // Foundry preUpdateActor cancellation resolves undefined/null/false without mutating HP pools.
          if (res === false || ((res === undefined || res === null) && !didMutate)) {
            if (!didMutate) {
              await rollbackTurnStartClaim(kind);
            }
            return false;
          }
          return true;
        }
        catch {
          // Only roll back the turn claim if NONE of the HP/temp/nonlethal/vigor/wounds pools mutated!
          const hpAfterApply = readHpStateSnapshot();
          if (!hpStateChanged(hpBeforeApply, hpAfterApply)) {
            await rollbackTurnStartClaim(kind);
          }
          return false;
        }
      }
      // Commit HP change and turn claim in a single atomic actor update when applyDamage is absent!
      try {
        const liveHp = Number(actor.system?.attributes?.hp?.value ?? currentHp);
        const liveMax = Number(actor.system?.attributes?.hp?.max ?? maxHp);
        const liveNonlethal = Math.max(0, Number(actor.system?.attributes?.hp?.nonlethal ?? 0) || 0);
        const hpPatch = {};
        if (deltaAmount < 0) {
          const healMag = Math.abs(deltaAmount);
          const nextHp = Math.min(liveMax, liveHp + healMag);
          if (nextHp !== liveHp) hpPatch["system.attributes.hp.value"] = nextHp;
          if (applyOpts?.dualHeal && liveNonlethal > 0) {
            const explicitFloor = Number.isFinite(Number(applyOpts?.burnNonlethalFloor))
              ? Math.max(0, Math.floor(Number(applyOpts.burnNonlethalFloor)))
              : resolveActorBurnState(actor).burnNonlethalFloor;
            const unhealableFloor = Math.min(liveNonlethal, explicitFloor);
            const nextNonlethal = Math.max(unhealableFloor, liveNonlethal - healMag);
            if (nextNonlethal !== liveNonlethal) {
              hpPatch["system.attributes.hp.nonlethal"] = nextNonlethal;
            }
          }
        }
        else {
          hpPatch["system.attributes.hp.value"] = liveHp - deltaAmount;
        }
        return await persistTurnStartClaim(kind, hpPatch);
      }
      catch {
        return false;
      }
    });
  };

  const hpObj = actor.system?.attributes?.hp ?? {};
  let currentHp = Number(hpObj.value ?? 0);
  const maxHp = Number(hpObj.max ?? currentHp);
  const lifeState = resolveActorLifeStateWithMythic(actor);
  const deathEval = isActorDeadOrDestroyed(currentHp, lifeState);
  const statuses = actor.statuses instanceof Set ? actor.statuses : new Set();

  // CRITICAL RAW GUARD (CRB pp. 189–191, Bestiary 1 pp. 303, 307, 316, MA p. 11):
  // If dead/destroyed (including Undead/Construct at <= 0 HP, Con === 0, energyDrain >= HD,
  // OR suppressed Regeneration at <= -Con / -2*Con with Mythic Hard to Kill), mark `dead`,
  // NEVER clear `regenSuppressed` to revive, and skip Regeneration, Fast Healing, Bleed, Burning, Stabilize, and Confused ticks!
  if (deathEval.isDead) {
    if (!statuses.has("dead")) {
      if (typeof actor.setConditions === "function") {
        await actor.setConditions({
          dead: true,
          dying: false,
          stable: false,
          disabled: false,
          unconscious: false,
        });
      }
      else if (typeof actor.setCondition === "function") {
        await actor.setCondition("dead", true);
      }
    }
    return { events };
  }

  const hpBefore = {
    value: currentHp,
    temp: Math.max(0, Number(hpObj.temp ?? 0) || 0),
    nonlethal: Math.max(0, Number(hpObj.nonlethal ?? 0) || 0),
  };
  const statusesBefore = new Set(statuses);
  const itemUsesBefore = {};
  let anyTickMutated = false;
  const burnState = resolveActorBurnState(actor);
  const effectiveConThreshold = Math.max(0, Math.abs(deathEval.deathThreshold));

  const autoApply = Boolean(gameObj?.settings?.get?.(PF1CONST.SYSTEM_ID, "autoApplyDamage"));
  const actorUuid = actor.uuid ?? "";
  const actorToken = typeof actor.getActiveTokens === "function" ? actor.getActiveTokens()[0] : null;
  const targetRefAttr = actorToken?.document?.uuid
    ? `data-target-uuid="${escapeTickHtml(actorToken.document.uuid)}"`
    : (actorToken?.id ? `data-target-id="${escapeTickHtml(actorToken.id)}"` : `data-target-uuid="${escapeTickHtml(actorUuid)}"`);

  // 2. Regeneration (Bestiary 1 p. 303, CRB p. 191: suppressed for the ENTIRE round following fire/acid damage;
  // never cleared at turn start while still in the suppressed round; clears at turn end or start of following round;
  // never heals the dead; prevents dying/death while active; heals full regenAmount to BOTH lethal & nonlethal)
  const regenAmount = parseLeadingPositiveInt(
    actor.flags?.["pf1-next"]?.regeneration?.amount ?? actor.system?.traits?.regen,
  );
  let hasActiveRegen = false;
  if (regenAmount > 0 && !statuses.has("dead")) {
    let sup = actor.flags?.["pf1-next"]?.regenSuppressed;
    let supTurns = Number(sup?.turnsRemaining ?? 0);

    // If suppression was already consumed on an earlier round (and turnEnd wasn't called),
    // decrement it now at the start of the new round before evaluating this turn.
    if (
      supTurns > 0
      && sup?.consumedOnRound !== undefined
      && sup?.consumedOnRound !== null
      && resolvedRound !== null
      && sup.consumedOnRound !== resolvedRound
    ) {
      const nextTurnsAfterPrev = Math.max(0, supTurns - 1);
      if (typeof actor.update === "function") {
        await actor.update(
          nextTurnsAfterPrev > 0
            ? {
                "flags.pf1-next.regenSuppressed": {
                  ...sup,
                  turnsRemaining: nextTurnsAfterPrev,
                  consumedOnRound: null,
                },
              }
            : { "flags.pf1-next.-=regenSuppressed": null },
        );
      }
      sup = nextTurnsAfterPrev > 0
        ? { ...sup, turnsRemaining: nextTurnsAfterPrev, consumedOnRound: null }
        : undefined;
      supTurns = nextTurnsAfterPrev;
    }

    if (supTurns > 0) {
      const supBy = String(sup?.suppressedBy ?? "damage");
      // Keep regenSuppressed ACTIVE (turnsRemaining >= 1) for the entire suppressed round
      // so death checks and Stabilize prompts see regeneration as suppressed until turn end!
      if (typeof actor.update === "function" && sup?.consumedOnRound !== resolvedRound) {
        await actor.update({
          "flags.pf1-next.regenSuppressed": {
            ...sup,
            suppressedBy: supBy,
            turnsRemaining: supTurns,
            consumedOnRound: resolvedRound ?? true,
          },
        });
      }
      events.push({ kind: "regeneration-suppressed", actorId: actor.id, suppressedBy: supBy });
      lines.push(`Regeneration suppressed this round (${escapeTickHtml(supBy)}).`);
    }
    else {
      hasActiveRegen = true;
      const currentNonlethal = Math.max(0, Number(actor.system?.attributes?.hp?.nonlethal ?? 0) || 0);
      const regenTick = evaluateRegenerationTick({
        currentHp,
        maxHp,
        conScore: effectiveConThreshold,
        regenerationAmount: regenAmount,
        suppressedBy: [],
        nonlethal: currentNonlethal,
        burnPoints: burnState.burnPoints,
        characterLevel: burnState.characterLevel,
        burnNonlethalFloor: burnState.burnNonlethalFloor,
      });
      if (regenTick.amountHealed > 0 || regenTick.nonlethalHealed > 0) {
        // Bestiary p. 303 & CRB p. 565: Regeneration is Extraordinary (Ex) — pass mundaneHealing: true so bleed is NEVER cleared!
        const applied = await applyClaimedTurnStartHpDelta("regeneration", -regenAmount, {
          dualHeal: true,
          mundaneHealing: true,
          burnNonlethalFloor: regenTick.burnNonlethalFloor,
        });
        if (applied) {
          anyTickMutated = true;
          currentHp = Number(actor.system?.attributes?.hp?.value ?? regenTick.hpAfter);
          const reportedHeal = Math.max(regenTick.amountHealed, regenTick.nonlethalHealed);
          events.push({
            kind: "regeneration-tick",
            actorId: actor.id,
            amountHealed: reportedHeal,
            nonlethalHealed: regenTick.nonlethalHealed,
            mundaneHealing: true,
          });
          lines.push(`Regeneration heals +${reportedHeal} HP.`);
        }
      }
    }
  }

  // 3. Fast Healing (Bestiary 1 p. 300, CRB p. 191, CRB p. 565: Extraordinary (Ex) ability — pass mundaneHealing: true
  // so bleed is NEVER cleared; triggers for missing lethal HP OR healable nonlethal above Kineticist Burn floor)
  const fastHealing = parseLeadingPositiveInt(
    actor.flags?.["pf1-next"]?.fastHealing ?? actor.system?.traits?.fastHealing,
  );
  const currentNonlethalAfterRegen = Math.max(0, Number(actor.system?.attributes?.hp?.nonlethal ?? 0) || 0);
  if (fastHealing > 0 && !deathEval.isDead && !statuses.has("dead")) {
    const fhTick = evaluateFastHealingTick({
      currentHp,
      maxHp,
      conScore: effectiveConThreshold,
      fastHealingAmount: fastHealing,
      isDead: deathEval.isDead,
      nonlethal: currentNonlethalAfterRegen,
      burnPoints: burnState.burnPoints,
      characterLevel: burnState.characterLevel,
      burnNonlethalFloor: burnState.burnNonlethalFloor,
    });
    if (!fhTick.stoppedBecauseDead && (fhTick.amountHealed > 0 || fhTick.nonlethalHealed > 0)) {
      const applied = await applyClaimedTurnStartHpDelta("fast-healing", -fastHealing, {
        dualHeal: true,
        mundaneHealing: true,
        burnNonlethalFloor: fhTick.burnNonlethalFloor,
      });
      if (applied) {
        anyTickMutated = true;
        currentHp = Number(actor.system?.attributes?.hp?.value ?? fhTick.hpAfter);
        const reportedHeal = Math.max(fhTick.amountHealed, fhTick.nonlethalHealed);
        events.push({
          kind: "fast-healing-tick",
          actorId: actor.id,
          amountHealed: reportedHeal,
          nonlethalHealed: fhTick.nonlethalHealed,
          mundaneHealing: true,
        });
        lines.push(`Fast Healing restores +${reportedHeal} HP.`);
      }
    }
  }

  // 4. Bleed (CRB p. 565: supports both flat integer amounts and dice formulas such as "2d6")
  const rawBleedVal = actor.flags?.["pf1-next"]?.bleedFormula ?? actor.flags?.["pf1-next"]?.bleedAmount;
  const hasRawBleed = rawBleedVal !== undefined && rawBleedVal !== null && String(rawBleedVal).trim() !== "";
  const bleedSpec = hasRawBleed
    ? parseBleedSpec(rawBleedVal)
    : (statuses.has("bleed") ? parseBleedSpec(1) : parseBleedSpec(0));
  if (statuses.has("bleed") && !statuses.has("dead") && bleedSpec.average > 0) {
    if (bleedSpec.isDice) {
      let rolledBleed = null;
      if (autoApply && typeof actor.applyDamage === "function") {
        rolledBleed = await evaluateBleedFormulaRoll(bleedSpec.formula);
        const applied = await applyClaimedTurnStartHpDelta("bleed", rolledBleed, { resolveDefenses: false });
        if (applied) {
          anyTickMutated = true;
          lines.push(`Bleed (${escapeTickHtml(bleedSpec.formula)}) deals ${rolledBleed} damage.`);
        }
      }
      else {
        lines.push(`Bleed: ${escapeTickHtml(bleedSpec.formula)} damage at start of turn.`);
        actionsHtml.push(
          `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-damage" ${targetRefAttr} data-formula="${escapeTickHtml(bleedSpec.formula)}[bleed]" data-damage-types="bleed">Roll ${escapeTickHtml(bleedSpec.formula)} Bleed</button>`,
        );
      }
      actionsHtml.push(
        `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-stop-bleed" ${targetRefAttr}>Stop Bleed</button>`,
      );
      events.push({
        kind: "bleed-tick",
        actorId: actor.id,
        formula: bleedSpec.formula,
        ...(rolledBleed === null ? {} : { damage: rolledBleed }),
      });
    }
    else {
      const bleedAmount = bleedSpec.flatAmount;
      if (autoApply && typeof actor.applyDamage === "function") {
        const applied = await applyClaimedTurnStartHpDelta("bleed", bleedAmount, { resolveDefenses: false });
        if (applied) {
          anyTickMutated = true;
          lines.push(`Bleed deals ${bleedAmount} damage.`);
        }
      }
      else {
        lines.push(`Bleed: ${bleedAmount} damage at start of turn.`);
        actionsHtml.push(
          `<button type="button" class="pf1-next-action-btn" data-action="applyDamageNext" ${targetRefAttr} data-value="${bleedAmount}" data-ratio="1">Apply ${bleedAmount} Bleed</button>`,
        );
      }
      actionsHtml.push(
        `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-stop-bleed" ${targetRefAttr}>Stop Bleed</button>`,
      );
      events.push({ kind: "bleed-tick", actorId: actor.id, damage: bleedAmount, formula: String(bleedAmount) });
    }
  }

  // 5. Burning (CRB p. 444: DC 15 Reflex save to extinguish runs FIRST each round;
  // success extinguishes the fire with NO 1d6 damage that round; failure deals 1d6 fire damage.)
  if (statuses.has("burning") && !statuses.has("dead")) {
    lines.push("Burning: roll DC 15 Reflex save first (+4 if rolling on ground) to extinguish; take 1d6 fire damage only on failure.");
    actionsHtml.push(
      `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-check" ${targetRefAttr} data-check-type="ref" data-check-action="extinguish" data-dc="15">Extinguish (Ref DC 15)</button>`,
      `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-damage" ${targetRefAttr} data-formula="1d6[fire]" data-damage-types="fire">Roll 1d6 Fire (on fail)</button>`,
    );
    events.push(
      { kind: "burning-extinguish-prompt", actorId: actor.id, dc: 15, preventDamageOnSuccess: true },
      { kind: "burning-tick", actorId: actor.id, formula: "1d6", onFailedSaveOnly: true },
    );
  }

  // 6. Dying stabilization (CRB pp. 190, 562; MA p. 11 Hard to Kill; CRB p. 122 Diehard; Bestiary p. 300 Ferocity; ARG p. 136 Orc Ferocity)
  // Skipped for Undead/Constructs, dead/destroyed actors, active Regeneration, Hard to Kill, Diehard, or active Orc Ferocity round.
  const liveHpNow = Number(actor.system?.attributes?.hp?.value ?? currentHp);
  const stabParams = computeStabilizeCheckParams(actor);
  if (!hasActiveRegen && !statuses.has("dead") && liveHpNow < 0 && (lifeState.hasDiehard || lifeState.hasHardToKill)) {
    if (lifeState.hasDiehard && (!statuses.has("stable") || statuses.has("dying") || !statuses.has("disabled"))) {
      if (typeof actor.setConditions === "function") {
        await actor.setConditions({ stable: true, disabled: true, staggered: true, dying: false, unconscious: false });
        anyTickMutated = true;
      }
      events.push({ kind: "diehard-auto-stabilized", actorId: actor.id });
    }
    else if (lifeState.hasHardToKill && (!statuses.has("stable") || statuses.has("dying"))) {
      if (typeof actor.setConditions === "function") {
        await actor.setConditions({ stable: true, dying: false });
        anyTickMutated = true;
      }
      events.push({ kind: "hard-to-kill-auto-stabilized", actorId: actor.id });
    }
  }
  else if (!hasActiveRegen && !lifeState.orcFerocityActiveThisRound && stabParams.eligible) {
    const dc = stabParams.dc;
    const drainNote = stabParams.energyDrainPenalty > 0 ? `, -${stabParams.energyDrainPenalty} negative level(s)` : "";
    const ferocityNote = lifeState.hasFerocity ? " (Ferocity: conscious and staggered while dying)" : "";
    lines.push(`Dying: DC 10 Constitution check (penalty -${stabParams.negHpPenalty}${drainNote}, effective DC ${dc}) to stabilize.${ferocityNote}`);
    actionsHtml.push(
      `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-check" ${targetRefAttr} data-check-type="con" data-check-action="stabilize" data-dc="${dc}">Stabilize (DC ${dc})</button>`,
    );
    events.push({ kind: "dying-stabilize-prompt", actorId: actor.id, dc });
  }

  // 7. Confused (CRB p. 566: d% behavior table)
  if (statuses.has("confused") && !statuses.has("dead")) {
    lines.push("Confused: roll d% (01–25 act normally, 26–50 babble, 51–75 hit self 1d8+Str, 76–100 attack nearest).");
    actionsHtml.push(
      `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-confused" ${targetRefAttr}>Roll Confused (d%)</button>`,
    );
    events.push({ kind: "confused-prompt", actorId: actor.id });
  }

  // 8. Active Concentration maintenance reminder (preserves "swift", "move", and "standard" action costs)
  const activeConc = actor.flags?.["pf1-next"]?.concentration;
  if (activeConc && activeConc.active) {
    const rawCost = String(activeConc.actionCost ?? "standard").trim().toLowerCase();
    const actionCostLabel = rawCost === "swift"
      ? "Swift"
      : (rawCost === "move" ? "Move" : "Standard");
    lines.push(`Concentrating on ${escapeTickHtml(activeConc.spellName ?? "spell")} (${actionCostLabel} action to maintain).`);
    events.push({
      kind: "concentration-prompt",
      actorId: actor.id,
      spellName: activeConc.spellName ?? "spell",
      actionCost: rawCost === "swift" || rawCost === "move" ? rawCost : "standard",
    });
  }

  // 8B. Wave 6+7 Universal Monster Rule turn-start ticks (Breath Weapon recharge decay, Swarm distraction, Afflictions)
  const umrFlag = actor.flags?.["pf1-next"]?.umrTurnTicks;
  if (umrFlag && typeof umrFlag === "object") {
    const normalizedUmrInput = {
      ...umrFlag,
      ...(umrFlag.breathWeapon
        ? { breathWeapon: { kind: "breath-weapon", ...umrFlag.breathWeapon } }
        : {}),
    };
    const umrTickRes = evaluateTurnStartUmrTicks(normalizedUmrInput);
    if (umrTickRes.breathWeapon) {
      events.push({ kind: "umr-breath-weapon-tick", actorId: actor.id, result: umrTickRes.breathWeapon });
      if (umrTickRes.breathWeapon.ready || umrTickRes.breathWeapon.rechargeRoundsAfterTick === 0) {
        lines.push(`Breath Weapon is recharged and ready (DC ${umrTickRes.breathWeapon.reflexDc}).`);
      }
      else if (umrTickRes.breathWeapon.rechargeRoundsAfterTick > 0) {
        lines.push(`Breath Weapon recharging (${umrTickRes.breathWeapon.rechargeRoundsAfterTick} round(s) remaining).`);
      }
    }
    if (umrTickRes.swarmAttack) {
      events.push({ kind: "umr-swarm-tick", actorId: actor.id, result: umrTickRes.swarmAttack });
      lines.push(`Swarm automatic damage (${umrTickRes.swarmAttack.damageFormula}; Distraction DC ${umrTickRes.swarmAttack.distractionDc}).`);
    }
    for (const affRes of umrTickRes.afflictions) {
      events.push({ kind: "umr-affliction-tick", actorId: actor.id, result: affRes });
      if (affRes.cured) {
        lines.push(`Affliction cured (${escapeTickHtml(affRes.afflictionName ?? "affliction")}).`);
      }
      else if (affRes.active) {
        lines.push(`Affliction tick: ${escapeTickHtml(affRes.afflictionName ?? "affliction")} (DC ${affRes.saveDc ?? "—"}).`);
      }
    }
  }

  // 8C. Wave 12 Per-round Resource-Backed Stance Maintenance Tick (Rage, Bloodrage, Bardic Performance, Raging Song, Bane)
  // Guarded by actor lock + durable `turnStartResolved["stance-resources"]` claim so re-running turn start
  // on the same combat/round/turn is strictly idempotent (zero double-decrement or mid-turn re-tick).
  const activeStancesRaw = actor.flags?.["pf1-next"]?.activeStances;
  const itemsArrForStances = Array.from(actor.items ?? []);
  const findPoolItemForTag = (poolTag) => {
    const isEligible = (i) => {
      if (!i || i.type === "spell" || i.type === "weapon" || i.system?.disabled) return false;
      const maxVal = Number(i.system?.uses?.max ?? 0);
      return Number.isFinite(maxVal) && maxVal > 0;
    };
    // 1. Prefer exact normalized tag match
    const byTag = itemsArrForStances.find((i) => {
      if (!isEligible(i)) return false;
      const tag = String(i.system?.tag ?? "").trim().toLowerCase().replaceAll(/[_\s]+/g, "-");
      return tag === poolTag;
    });
    if (byTag) return byTag;
    // 2. Fallback to word-boundary name match (avoids "Inspire Courage" / "Bloodrage" matching "rage")
    const phrase = poolTag.replaceAll("-", " ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRe = new RegExp(`\\b${phrase}\\b`, "i");
    return itemsArrForStances.find((i) => {
      if (!isEligible(i)) return false;
      const nm = String(i.name ?? "").trim().toLowerCase();
      if (poolTag === "rage" && (nm.includes("inspired rage") || nm.includes("raging song") || nm.includes("bloodrage"))) {
        return false;
      }
      return wordRe.test(nm);
    }) ?? null;
  };
  const hasAnyStanceTrackableState = (Array.isArray(activeStancesRaw) && activeStancesRaw.length > 0)
    || itemsArrForStances.some((i) => {
      if (!i || i.type === "spell" || i.type === "weapon" || i.system?.disabled) return false;
      const maxVal = Number(i.system?.uses?.max ?? 0);
      if (!Number.isFinite(maxVal) || maxVal <= 0) return false;
      const tag = String(i.system?.tag ?? "").trim().toLowerCase().replaceAll(/[_\s]+/g, "-");
      return tag === "rage"
        || tag === "bloodrage"
        || tag === "bardic-performance"
        || tag === "raging-song"
        || tag === "inquisitor-bane";
    });
  if (hasAnyStanceTrackableState) {
    await withActorLock(getActorLockKey(actor), async () => {
      if (isTurnStartKindResolved("stance-resources")) return;
      const liveStances = Array.isArray(actor.flags?.["pf1-next"]?.activeStances)
        ? actor.flags["pf1-next"].activeStances
        : [];
      const poolItemsByTag = new Map();
      const poolBalances = {};
      for (const opt of liveStances) {
        const tx = getCanonicalStanceResourceTransaction(opt);
        if (!tx || tx.tickOnTurnStart <= 0) continue;
        if (poolItemsByTag.has(tx.poolTag)) continue;
        const matched = findPoolItemForTag(tx.poolTag);
        if (matched) {
          poolItemsByTag.set(tx.poolTag, matched);
          poolBalances[tx.poolTag] = Number(matched.system?.uses?.value ?? 0);
        }
      }

      if (poolItemsByTag.size === 0) {
        // Still claim this turn so activating a stance mid-turn and re-dispatching turnStart on the same round never ticks it!
        if (typeof actor.update === "function") {
          try {
            await persistTurnStartClaim("stance-resources");
          }
          catch {
            // Non-fatal
          }
        }
        return;
      }

      const modeTick = evaluateTurnStartModeTicks({
        activeModes: liveStances,
        pools: poolBalances,
      });
      const itemUpdatesById = new Map();
      const pendingBeforeUses = {};
      let stanceMutated = false;

      for (const entry of modeTick.entries) {
        const poolDoc = poolItemsByTag.get(entry.poolTag);
        if (poolDoc) {
          const prevVal = Number(poolDoc.system?.uses?.value ?? 0);
          if (entry.debited > 0 || prevVal !== entry.remainingAfter) {
            if (poolDoc.id && !(poolDoc.id in pendingBeforeUses)) {
              pendingBeforeUses[poolDoc.id] = prevVal;
            }
            if (poolDoc.id) {
              itemUpdatesById.set(poolDoc.id, { _id: poolDoc.id, "system.uses.value": entry.remainingAfter });
            }
            stanceMutated = true;
          }
        }
      }

      const extraFlagPatch = {};
      if (modeTick.expiredModes.length > 0) {
        const expiredSet = new Set(modeTick.expiredModes);
        extraFlagPatch["flags.pf1-next.activeStances"] = liveStances.filter((s) => !expiredSet.has(s));
        stanceMutated = true;
      }
      const rageContinued = modeTick.entries.some(
        (e) => e.continued && (e.option === "self:mode:rage" || e.option === "self:mode:bloodrage"),
      );
      if (rageContinued) {
        const prevRounds = Math.max(1, Number(actor.flags?.["pf1-next"]?.rageRoundsActive ?? 1) || 1);
        extraFlagPatch["flags.pf1-next.rageRoundsActive"] = prevRounds + 1;
      }

      // Persist turn-start claim atomically with stance flag updates before debiting pool items (fail closed!)
      if (typeof actor.update === "function") {
        let claimed;
        try {
          claimed = await persistTurnStartClaim("stance-resources", extraFlagPatch);
        }
        catch {
          claimed = false;
        }
        if (!claimed) return;
      }

      const itemUpdates = Array.from(itemUpdatesById.values());
      if (itemUpdates.length > 0 && typeof actor.updateEmbeddedDocuments === "function") {
        try {
          await actor.updateEmbeddedDocuments("Item", itemUpdates);
        }
        catch {
          // Non-fatal
        }
      }

      for (const [id, prevVal] of Object.entries(pendingBeforeUses)) {
        if (!(id in itemUsesBefore)) itemUsesBefore[id] = prevVal;
      }
      if (stanceMutated) anyTickMutated = true;

      for (const entry of modeTick.entries) {
        events.push({
          kind: entry.expired ? "stance-resource-expired" : "stance-resource-tick",
          actorId: actor.id,
          option: entry.option,
          poolTag: entry.poolTag,
          debited: entry.debited,
          remainingAfter: entry.remainingAfter,
        });
        lines.push(
          entry.expired
            ? `${escapeTickHtml(entry.poolTag)} depleted (0 remaining) — stance ended.`
            : `${escapeTickHtml(entry.poolTag)}: -${entry.debited} round (${entry.remainingAfter} remaining).`,
        );
      }
    });
  }

  // Capture Turn-Tick Undo Snapshot whenever a turn-start tick mutated HP, nonlethal, conditions, or stance round pools.
  const statusesAfter = actor.statuses instanceof Set ? actor.statuses : new Set();
  const removedConditionIds = Array.from(statusesBefore).filter((s) => !statusesAfter.has(s));
  const addedConditionIds = Array.from(statusesAfter).filter((s) => !statusesBefore.has(s));
  const hasConditionDiff = removedConditionIds.length > 0 || addedConditionIds.length > 0;
  const hasItemUseDiff = Object.keys(itemUsesBefore).length > 0;
  const hpAfterObj = actor.system?.attributes?.hp ?? {};
  const hasHpDiff = Number(hpAfterObj.value ?? currentHp) !== hpBefore.value
    || Math.max(0, Number(hpAfterObj.temp ?? 0) || 0) !== hpBefore.temp
    || Math.max(0, Number(hpAfterObj.nonlethal ?? 0) || 0) !== hpBefore.nonlethal;

  const didMutateActor = anyTickMutated || hasHpDiff || hasItemUseDiff || hasConditionDiff;
  let turnTickUndoSnapshot = null;
  if (didMutateActor) {
    turnTickUndoSnapshot = {
      actorUuid,
      ...(resolvedRound === null ? {} : { round: resolvedRound }),
      ...(typeof combat?.turn === "number" ? { turn: combat.turn } : {}),
      undone: false,
      label: lines[0] ?? "Turn tick",
      hpBefore,
      ...(hasItemUseDiff ? { itemUsesBefore } : {}),
      ...(removedConditionIds.length > 0 ? { removedConditionIds } : {}),
      ...(addedConditionIds.length > 0 ? { addedConditionIds } : {}),
    };
    try {
      actor._pf1NextLastTurnTickUndo = turnTickUndoSnapshot;
    }
    catch {
      // Non-fatal on frozen mock actors
    }
  }

  // Post ONE compact quiet turn-tick card only when there is an actionable turn-start event.
  // Wave 16 #9 Privacy Hardening: gate on `!actor.hasPlayerOwner || isHidden` (NOT just `actor.type === "npc"`),
  // and FAIL CLOSED when a private actor has zero GM whisper recipients (never leak villain ticks publicly!).
  if (lines.length > 0 && ChatMessageClass && typeof ChatMessageClass.create === "function") {
    const isHiddenToken = Boolean(actorToken?.document?.hidden ?? actorToken?.hidden ?? false);
    const hasPlayerOwner = actor.hasPlayerOwner === undefined
      ? String(actor.type ?? "").toLowerCase() !== "npc"
      : Boolean(actor.hasPlayerOwner);
    const isPrivate = !hasPlayerOwner || isHiddenToken;
    const gmIds = isPrivate && typeof ChatMessageClass.getWhisperRecipients === "function"
      ? ChatMessageClass.getWhisperRecipients("GM").map((u) => (typeof u === "string" ? u : u?.id)).filter(Boolean)
      : [];
    if (!isPrivate || gmIds.length > 0) {
      const cardActions = turnTickUndoSnapshot
        ? [...actionsHtml, TURN_TICK_UNDO_BUTTON_HTML]
        : actionsHtml;
      const content = [
        `<div class="pf1-next-card pf1-next-turn-tick">`,
        `<header class="card-header"><div class="spell-heading"><h3 class="spell-name">${escapeTickHtml(actor.name ?? "Combatant")} — Turn Start</h3></div></header>`,
        `<ul class="detail-lines">${lines.map((l) => `<li>${l}</li>`).join("")}</ul>`,
        cardActions.length > 0 ? `<div class="card-actions">${cardActions.join("")}</div>` : "",
        "</div>",
      ].join("");
      try {
        await ChatMessageClass.create({
          content,
          sound: null,
          ...(isPrivate ? { whisper: gmIds } : {}),
          flags: {
            "pf1-next": {
              type: "turn-tick",
              actorUuid,
              ...(turnTickUndoSnapshot ? { turnTickUndoSnapshot } : {}),
            },
          },
        });
      }
      catch {
        // Non-fatal
      }
    }
  }

  return { events };
}

/**
 * Process turn-end mechanics for the departing combatant (`game.user.isActiveGM` only):
 * - Target-turn-end timed effects.
 * - Burning DC 15 Reflex extinguish prompt.
 */
export async function processActorCombatTurnEnd(actor, {
  combat = null,
  worldTime,
  departingRound = null,
  activeCombatantId = null,
  activeTokenId = null,
  activeActorUuid = null,
  gameObj = defaultGame(),
  ChatMessageClass = defaultChatMessage(),
} = {}) {
  if (!gameObj?.user?.isActiveGM || !actor) return { events: [] };
  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);
  const resolvedActorUuid = activeActorUuid ?? actor.uuid ?? null;

  // Expire target-turn-end effects on this actor (including item-owned Buff trackers)
  const toDeleteSet = new Set();
  const buffsToDeactivate = new Set();
  for (const eff of collectApplicableEffects(actor)) {
    const shouldExpire = evaluateNextEffectTurnExpiry(eff, {
      event: "turnEnd",
      worldTime: resolvedWorldTime,
      combat,
      departingRound,
      activeCombatantId,
      activeTokenId,
      activeActorUuid: resolvedActorUuid,
    });
    if (!shouldExpire) continue;
    if (eff.parent && eff.parent !== actor && eff.parent.type === "buff" && eff.parent.id) {
      if (eff.parent.system?.active !== false) {
        buffsToDeactivate.add(eff.parent.id);
      }
    }
    else if (eff.id) {
      toDeleteSet.add(eff.id);
    }
  }
  const toDelete = Array.from(toDeleteSet);
  if (toDelete.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
    try {
      await actor.deleteEmbeddedDocuments("ActiveEffect", toDelete);
    }
    catch {
      // Non-fatal
    }
  }
  if (buffsToDeactivate.size > 0 && typeof actor.updateEmbeddedDocuments === "function") {
    try {
      await actor.updateEmbeddedDocuments(
        "Item",
        Array.from(buffsToDeactivate, (id) => ({ _id: id, "system.active": false })),
      );
    }
    catch {
      // Non-fatal
    }
  }

  const events = [];
  const statuses = actor.statuses instanceof Set ? actor.statuses : new Set();

  // Bestiary p. 303: Clear Regeneration suppression at the end of the suppressed round (never if actor is dead!)
  if (!statuses.has("dead")) {
    const sup = actor.flags?.["pf1-next"]?.regenSuppressed;
    const supTurns = Number(sup?.turnsRemaining ?? 0);
    const endingRound = typeof departingRound === "number" && Number.isFinite(departingRound)
      ? departingRound
      : (combat?.round ?? null);
    const consumedThisTurn = sup?.consumedOnRound === true
      || (sup?.consumedOnRound !== undefined && sup?.consumedOnRound !== null
        && (endingRound === null || sup.consumedOnRound === endingRound));
    if (supTurns > 0 && consumedThisTurn && typeof actor.update === "function") {
      const nextTurns = Math.max(0, supTurns - 1);
      await actor.update(
        nextTurns > 0
          ? {
              "flags.pf1-next.regenSuppressed": {
                ...sup,
                turnsRemaining: nextTurns,
                consumedOnRound: null,
              },
            }
          : { "flags.pf1-next.-=regenSuppressed": null },
      );
      events.push({ kind: "regeneration-suppression-ended", actorId: actor.id });
    }

    // ARG p. 136: Orc Ferocity ends after 1 round at turn end; if still below 0 HP, fall unconscious and begin dying.
    if (actor.flags?.["pf1-next"]?.orcFerocityActiveThisRound === true) {
      if (typeof actor.update === "function") {
        await actor.update({ "flags.pf1-next.orcFerocityActiveThisRound": false });
      }
      const hpObjEnd = actor.system?.attributes?.hp ?? {};
      const endHp = Number(hpObjEnd.value ?? 0);
      if (endHp < 0 && typeof actor.setConditions === "function") {
        const endLifeState = resolveActorLifeStateWithMythic(actor);
        const endTransition = evaluateHpStateTransition(
          {
            hp: endHp,
            maxHp: Number(hpObjEnd.max ?? 0),
            tempHp: Math.max(0, Number(hpObjEnd.temp ?? 0) || 0),
            nonlethal: Math.max(0, Number(hpObjEnd.nonlethal ?? 0) || 0),
          },
          {
            hp: endHp,
            maxHp: Number(hpObjEnd.max ?? 0),
            tempHp: Math.max(0, Number(hpObjEnd.temp ?? 0) || 0),
            nonlethal: Math.max(0, Number(hpObjEnd.nonlethal ?? 0) || 0),
          },
          { ...endLifeState, orcFerocityUsedToday: true, orcFerocityActiveThisRound: false },
          { orcFerocityUsedToday: true, orcFerocityActiveThisRound: false },
        );
        if (Object.keys(endTransition.conditionPatch).length > 0) {
          await actor.setConditions(endTransition.conditionPatch);
        }
      }
      events.push({ kind: "orc-ferocity-ended", actorId: actor.id });
    }
  }

  return { events };
}

/**
 * Compute zero-clutter duration badge metadata (`"4r"`, `"8m"`, `"3h"`, `"C"`, `"∞"`)
 * for an Alt Sheet Buff row using `getDurationRingMetadata` from `buff-clock-manager.ts`.
 */
export function computeBuffDurationBadge(buffDoc, worldTimeSeconds = 0, currentRound = null) {
  if (!buffDoc || buffDoc.system?.active === false) return null;
  const dur = buffDoc.system?.duration ?? {};
  const units = String(dur.units ?? "").trim().toLowerCase();
  const isConcentration = units === "conc" || units === "concentration";
  const isPermanent = !units || units === "perm" || units === "permanent" || units === "inst";

  const activeTracker = buffDoc.effect ?? buffDoc.effects?.find?.((e) => e.isTracker || e.active) ?? null;
  const trackedSeconds = Number(activeTracker?.duration?.seconds ?? NaN);
  const startTime = Number(activeTracker?.start?.time ?? activeTracker?.duration?.startTime ?? NaN);

  if (Number.isFinite(trackedSeconds) && trackedSeconds > 0 && Number.isFinite(startTime)) {
    const meta = getDurationRingMetadata(
      {
        id: String(buffDoc.id ?? "buff"),
        name: String(buffDoc.name ?? "Buff"),
        targetId: String(buffDoc.actor?.id ?? ""),
        casterId: String(buffDoc.flags?.["pf1-next"]?.casterActorUuid ?? ""),
        sourceTag: `buff:${buffDoc.id ?? "buff"}`,
        durationKind: trackedSeconds < 60 ? "fixed-rounds" : "minute/level",
        expiryTiming: "caster-turn-start",
        startedAtSeconds: startTime,
        totalDurationSeconds: trackedSeconds,
        expiresAtSeconds: startTime + trackedSeconds,
        startedRound: null,
        expiresOnRound: null,
        concentrationState: isConcentration ? "active" : "none",
        concentrationPlusRounds: 0,
        concentrationActionCost: "standard",
        maxDurationSeconds: isConcentration ? trackedSeconds : null,
      },
      worldTimeSeconds,
      currentRound,
    );
    return meta;
  }

  // Fallback to static formula duration when tracker has not started yet
  if (isConcentration) {
    return {
      buffId: String(buffDoc.id ?? "buff"),
      name: String(buffDoc.name ?? "Buff"),
      fractionRemaining: 1,
      shortLabel: "C",
      remainingSeconds: null,
      remainingRounds: null,
      isExpiringSoon: false,
      isConcentration: true,
      isPermanent: false,
    };
  }
  const totalSeconds = resolveBuffDurationSeconds(buffDoc);
  if (isPermanent || !Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return {
      buffId: String(buffDoc.id ?? "buff"),
      name: String(buffDoc.name ?? "Buff"),
      fractionRemaining: 1,
      shortLabel: "∞",
      remainingSeconds: null,
      remainingRounds: null,
      isExpiringSoon: false,
      isConcentration: false,
      isPermanent: true,
    };
  }

  return {
    buffId: String(buffDoc.id ?? "buff"),
    name: String(buffDoc.name ?? "Buff"),
    fractionRemaining: 1,
    shortLabel: formatShortDurationLabel(totalSeconds),
    remainingSeconds: totalSeconds,
    remainingRounds: Math.ceil(totalSeconds / SECONDS_PER_ROUND),
    isExpiringSoon: totalSeconds <= SECONDS_PER_ROUND,
    isConcentration: false,
    isPermanent: false,
  };
}

/**
 * Applies or merges an HP Bleed value (numeric OR dice formula like `"2d6"`) onto an actor
 * per PF1e CRB p. 565: overlapping HP bleed effects take the higher value and NEVER stack.
 *
 * @param {any} actor
 * @param {number | string} incomingBleed
 * @param {{ setCondition?: boolean }} [options]
 * @returns {Promise<{ previousBleed: number | string, incomingBleed: number | string, effectiveBleed: number | string }>}
 */
export async function applyBleedToActor(actor, incomingBleed, { setCondition = true } = {}) {
  const incomingSpec = parseBleedSpec(incomingBleed);
  const statuses = actor?.statuses instanceof Set ? actor.statuses : new Set();
  const prevRaw = actor?.flags?.["pf1-next"]?.bleedAmount;
  const prevSpec = prevRaw !== undefined && prevRaw !== null && String(prevRaw).trim() !== ""
    ? parseBleedSpec(prevRaw)
    : (statuses.has("bleed") ? parseBleedSpec(1) : parseBleedSpec(0));

  let effectiveBleed;
  if (!prevSpec.isDice && !incomingSpec.isDice) {
    effectiveBleed = mergeBleedAmounts(prevSpec.flatAmount, incomingSpec.flatAmount);
  }
  else {
    const winner = incomingSpec.average >= prevSpec.average ? incomingSpec : prevSpec;
    effectiveBleed = winner.isDice ? winner.formula : winner.flatAmount;
  }

  const prevOut = prevSpec.isDice ? prevSpec.formula : prevSpec.flatAmount;
  const incomingOut = incomingSpec.isDice ? incomingSpec.formula : incomingSpec.flatAmount;
  const effectiveAvg = Math.max(prevSpec.average, incomingSpec.average);

  if (actor && effectiveAvg > 0) {
    if (effectiveBleed !== prevOut && typeof actor.update === "function") {
      await actor.update({ "flags.pf1-next.bleedAmount": effectiveBleed });
    }
    if (setCondition && !statuses.has("bleed") && typeof actor.setConditions === "function") {
      await actor.setConditions({ bleed: true });
    }
  }

  return {
    previousBleed: prevOut,
    incomingBleed: incomingOut,
    effectiveBleed,
  };
}
