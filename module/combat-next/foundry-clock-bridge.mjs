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

import {
  SECONDS_PER_ROUND,
  formatShortDurationLabel,
  getDurationRingMetadata,
} from "./buff-clock-manager.ts";
import { mergeBleedAmounts } from "./conditions-next.ts";

const defaultGame = () => (typeof game === "undefined" ? undefined : game);
const defaultCanvas = () => (typeof canvas === "undefined" ? undefined : canvas);
const defaultChatMessage = () => (typeof ChatMessage === "undefined" ? undefined : ChatMessage);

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

function resolveSimpleBuffFormulaValue(rawValue, buffDoc) {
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

function resolveBuffDurationSeconds(buffDoc) {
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
 * Check whether an ActiveEffect should expire on the current caster/target combat turn
 * (surviving Delay, Ready, and initiative ties by keying on `casterActorUuid`!).
 */
export function evaluateNextEffectTurnExpiry(effect, {
  event = "time",
  worldTime = 0,
  combat = null,
  activeActorUuid = null,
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

  const currentRound = Number(combat?.round ?? 0);
  const casterUuid = typeof nextFlags.casterActorUuid === "string" ? nextFlags.casterActorUuid : null;

  if (timing === "caster-turn-start") {
    if (event !== "turnStart" && event !== "casterTurnStart") return false;
    if (casterUuid && activeActorUuid && casterUuid !== activeActorUuid) return false;
    if (expiresOnRound !== null && currentRound > 0) {
      return currentRound >= expiresOnRound;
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
    if (targetUuid && activeActorUuid && targetUuid !== activeActorUuid) return false;
    if (expiresOnRound !== null && currentRound > 0) return currentRound >= expiresOnRound;
    if (expiresAtWorldTime !== null) return worldTime >= expiresAtWorldTime;
    return false;
  }

  if (timing === "target-turn-end") {
    if (event !== "turnEnd") return false;
    if (targetUuid && activeActorUuid && targetUuid !== activeActorUuid) return false;
    if (expiresOnRound !== null && currentRound > 0) return currentRound >= expiresOnRound;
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
  combat = null,
} = {}) {
  if (!gameObj?.user?.isActiveGM) return { checked: 0, expired: 0 };
  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);
  const activeCombat = combat ?? (gameObj?.combat?.started ? gameObj.combat : null);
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
    // During an active combat, combatant effects expire on combat turns rather than plain world-time ticks,
    // UNLESS the actor is NOT in the active combat (e.g. off-scene party member, familiar, or off-combat unlinked token!).
    const isInActiveCombat = Boolean(
      activeCombat
      && (
        (actor.uuid && combatActorUuids.has(actor.uuid))
        || (!actor.isToken && actor.id && combatLinkedActorIds.has(actor.id))
      ),
    );
    if (event === "time" && isInActiveCombat) continue;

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
} = {}) {
  if (!gameObj?.user?.isActiveGM || !casterActorUuid) return 0;
  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);
  const activeCombat = combat ?? (gameObj?.combat?.started ? gameObj.combat : null);

  const actors = collectAllWorldAndSceneActors({ gameObj, canvasObj });
  let expiredCount = 0;

  for (const actor of actors) {
    const toDelete = [];
    const buffsToDeactivate = new Set();
    for (const eff of collectApplicableEffects(actor)) {
      const nextFlags = eff?.flags?.["pf1-next"];
      if (!nextFlags || nextFlags.casterActorUuid !== casterActorUuid) continue;
      if (nextFlags.expiryTiming !== "caster-turn-start") continue;
      const shouldExpire = evaluateNextEffectTurnExpiry(eff, {
        event: "casterTurnStart",
        worldTime: resolvedWorldTime,
        combat: activeCombat,
        activeActorUuid: casterActorUuid,
      });
      if (!shouldExpire) continue;
      if (eff.parent && eff.parent !== actor && eff.parent.type === "buff" && eff.parent.id) {
        buffsToDeactivate.add(eff.parent.id);
      }
      else if (eff.id) {
        toDelete.push(eff.id);
      }
    }
    if (toDelete.length > 0 && typeof actor.deleteEmbeddedDocuments === "function") {
      try {
        await actor.deleteEmbeddedDocuments("ActiveEffect", toDelete);
        expiredCount += toDelete.length;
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
 * Auto-delete expired spell `RegionDocumentPF` documents on `canvas.scene` during
 * `updateWorldTime` or combat turn starts (strictly active GM only).
 */
export async function expireSpellRegions({
  gameObj = defaultGame(),
  canvasObj = defaultCanvas(),
  combat = null,
  activeCasterActorUuid = null,
  event = "time",
  worldTime,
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
  const currentRound = Number(combat?.round ?? gameObj?.combat?.round ?? 0);
  let totalDeleted = 0;

  for (const scene of scenes) {
    const toDelete = [];
    const fallbackDeleteRegions = [];

    for (const region of scene.regions) {
      const rawFlags = region?.flags?.["pf1-next"];
      if (!rawFlags || (!rawFlags.spellRegion && rawFlags.duration === undefined)) continue;
      const flags = rawFlags.spellRegion && typeof rawFlags.spellRegion === "object"
        ? { ...rawFlags, ...rawFlags.spellRegion }
        : rawFlags;

      // Instantaneous spell regions that somehow survived cast cleanup are deleted immediately
      if (flags.isInstantaneous === true) {
        if (region.id) toDelete.push(region.id);
        fallbackDeleteRegions.push(region);
        continue;
      }

      const expiresOnRound = typeof flags.expiresOnRound === "number" && Number.isFinite(flags.expiresOnRound)
        ? flags.expiresOnRound
        : null;
      const expiresAtWorldTime = typeof flags.expiresAtWorldTime === "number" && Number.isFinite(flags.expiresAtWorldTime)
        ? flags.expiresAtWorldTime
        : (typeof flags.created === "number" && typeof flags.duration === "number" && flags.duration > 0
            ? flags.created + flags.duration
            : null);

      let expired = false;
      const activeCombat = combat ?? gameObj?.combat ?? null;
      const regionCombatId = flags.combat ?? flags.combatId ?? null;
      const originatingCombatRunning = Boolean(
        regionCombatId
        && activeCombat?.started
        && activeCombat.id === regionCombatId,
      );
      if (event === "turnStart" && activeCasterActorUuid && flags.casterActorUuid === activeCasterActorUuid) {
        if (expiresOnRound !== null && currentRound > 0 && currentRound >= expiresOnRound) {
          expired = true;
        }
        else if (expiresAtWorldTime !== null && resolvedWorldTime >= expiresAtWorldTime) {
          expired = true;
        }
      }
      else if (event === "time" && !originatingCombatRunning && expiresAtWorldTime !== null && resolvedWorldTime >= expiresAtWorldTime) {
        expired = true;
      }

      if (expired) {
        if (region.id) toDelete.push(region.id);
        fallbackDeleteRegions.push(region);
      }
    }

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
  gameObj = defaultGame(),
  canvasObj = defaultCanvas(),
  ChatMessageClass = defaultChatMessage(),
} = {}) {
  if (!gameObj?.user?.isActiveGM || !actor) return { events: [] };

  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);

  // 1. Expire caster-turn-start effects & spell Regions anchored to this combatant
  if (actor.uuid) {
    await expireCasterAnchoredEffects(actor.uuid, {
      gameObj,
      canvasObj,
      combat,
      worldTime: resolvedWorldTime,
    });
    await expireSpellRegions({
      gameObj,
      canvasObj,
      combat,
      activeCasterActorUuid: actor.uuid,
      event: "turnStart",
      worldTime: resolvedWorldTime,
    });
  }

  const events = [];
  const lines = [];
  const actionsHtml = [];
  const hpObj = actor.system?.attributes?.hp ?? {};
  let currentHp = Number(hpObj.value ?? 0);
  const maxHp = Number(hpObj.max ?? currentHp);
  const conScore = Number(actor.system?.abilities?.con?.total ?? 10) || 10;
  const statuses = actor.statuses instanceof Set ? actor.statuses : new Set();
  const autoApply = Boolean(gameObj?.settings?.get?.("pf1", "autoApplyDamage"));
  const actorUuid = actor.uuid ?? "";
  const actorToken = typeof actor.getActiveTokens === "function" ? actor.getActiveTokens()[0] : null;
  const targetRefAttr = actorToken?.document?.uuid
    ? `data-target-uuid="${escapeTickHtml(actorToken.document.uuid)}"`
    : (actorToken?.id ? `data-target-id="${escapeTickHtml(actorToken.id)}"` : `data-target-uuid="${escapeTickHtml(actorUuid)}"`);

  // 2. Regeneration (CRB p. 303: suppressed for 1 turn after taking fire/acid/etc. damage; never heals the dead)
  const regenAmount = parseLeadingPositiveInt(
    actor.flags?.["pf1-next"]?.regeneration?.amount ?? actor.system?.traits?.regen,
  );
  if (regenAmount > 0 && !statuses.has("dead")) {
    const sup = actor.flags?.["pf1-next"]?.regenSuppressed;
    const supTurns = Number(sup?.turnsRemaining ?? 0);
    if (supTurns > 0) {
      const supBy = String(sup?.suppressedBy ?? "damage");
      const nextTurns = Math.max(0, supTurns - 1);
      if (typeof actor.update === "function") {
        await actor.update(
          nextTurns > 0
            ? { "flags.pf1-next.regenSuppressed.turnsRemaining": nextTurns }
            : { "flags.pf1-next.-=regenSuppressed": null },
        );
      }
      events.push({ kind: "regeneration-suppressed", actorId: actor.id, suppressedBy: supBy });
      lines.push(`Regeneration suppressed this turn (${escapeTickHtml(supBy)}).`);
    }
    else if (currentHp < maxHp) {
      const heal = Math.min(regenAmount, maxHp - currentHp);
      if (heal > 0) {
        if (typeof actor.applyDamage === "function") {
          await actor.applyDamage(-heal);
        }
        else if (typeof actor.update === "function") {
          await actor.update({ "system.attributes.hp.value": currentHp + heal });
        }
        currentHp += heal;
        events.push({ kind: "regeneration-tick", actorId: actor.id, amountHealed: heal });
        lines.push(`Regeneration heals +${heal} HP.`);
      }
    }
  }

  // 3. Fast Healing (CRB p. 300: only while alive, hp > -Con)
  const fastHealing = parseLeadingPositiveInt(
    actor.flags?.["pf1-next"]?.fastHealing ?? actor.system?.traits?.fastHealing,
  );
  if (fastHealing > 0 && currentHp > -conScore && currentHp < maxHp) {
    const heal = Math.min(fastHealing, maxHp - currentHp);
    if (heal > 0) {
      if (typeof actor.applyDamage === "function") {
        await actor.applyDamage(-heal);
      }
      else if (typeof actor.update === "function") {
        await actor.update({ "system.attributes.hp.value": currentHp + heal });
      }
      currentHp += heal;
      events.push({ kind: "fast-healing-tick", actorId: actor.id, amountHealed: heal });
      lines.push(`Fast Healing restores +${heal} HP.`);
    }
  }

  // 4. Bleed (CRB p. 565)
  const bleedAmount = parseLeadingPositiveInt(actor.flags?.["pf1-next"]?.bleedAmount)
    || (statuses.has("bleed") ? 1 : 0);
  if (statuses.has("bleed") && bleedAmount > 0) {
    if (autoApply && typeof actor.applyDamage === "function") {
      await actor.applyDamage(bleedAmount, { resolveDefenses: false });
      lines.push(`Bleed deals ${bleedAmount} damage.`);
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
    events.push({ kind: "bleed-tick", actorId: actor.id, damage: bleedAmount });
  }

  // 5. Burning (CRB p. 444: 1d6 fire at start of turn)
  if (statuses.has("burning")) {
    lines.push("Burning: takes 1d6 fire damage at start of turn.");
    actionsHtml.push(
      `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-damage" ${targetRefAttr} data-formula="1d6[fire]" data-damage-types="fire">Roll 1d6 Fire</button>`,
    );
    events.push({ kind: "burning-tick", actorId: actor.id });
  }

  // 6. Dying stabilization (CRB p. 566: DC 10 Con check with negative HP penalty)
  if ((statuses.has("dying") || (currentHp < 0 && !statuses.has("stable") && !statuses.has("dead"))) && currentHp > -conScore) {
    const dc = 10 + Math.abs(Math.min(0, currentHp));
    lines.push(`Dying: DC 10 Constitution check (penalty ${Math.min(0, currentHp)}, effective DC ${dc}) to stabilize.`);
    actionsHtml.push(
      `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-check" ${targetRefAttr} data-check-type="con" data-check-action="stabilize" data-dc="${dc}">Stabilize (DC ${dc})</button>`,
    );
    events.push({ kind: "dying-stabilize-prompt", actorId: actor.id, dc });
  }

  // 7. Confused (CRB p. 566: d% behavior table)
  if (statuses.has("confused")) {
    lines.push("Confused: roll d% (01–25 act normally, 26–50 babble, 51–75 hit self 1d8+Str, 76–100 attack nearest).");
    actionsHtml.push(
      `<button type="button" class="pf1-next-action-btn" data-action="pf1-next-confused" ${targetRefAttr}>Roll Confused (d%)</button>`,
    );
    events.push({ kind: "confused-prompt", actorId: actor.id });
  }

  // 8. Active Concentration maintenance reminder
  const activeConc = actor.flags?.["pf1-next"]?.concentration;
  if (activeConc && activeConc.active) {
    const actionCost = activeConc.actionCost === "swift" ? "Swift" : "Standard";
    lines.push(`Concentrating on ${escapeTickHtml(activeConc.spellName ?? "spell")} (${actionCost} action to maintain).`);
    events.push({ kind: "concentration-prompt", actorId: actor.id, spellName: activeConc.spellName ?? "spell" });
  }

  // Post ONE compact quiet turn-tick card only when there is an actionable turn-start event
  if (lines.length > 0 && ChatMessageClass && typeof ChatMessageClass.create === "function") {
    const isNpc = String(actor.type ?? "").toLowerCase() === "npc";
    const gmIds = isNpc && typeof ChatMessageClass.getWhisperRecipients === "function"
      ? ChatMessageClass.getWhisperRecipients("GM").map((u) => (typeof u === "string" ? u : u?.id)).filter(Boolean)
      : [];
    const content = [
      `<div class="pf1-next-card pf1-next-turn-tick">`,
      `<header class="card-header"><div class="spell-heading"><h3 class="spell-name">${escapeTickHtml(actor.name ?? "Combatant")} — Turn Start</h3></div></header>`,
      `<ul class="detail-lines">${lines.map((l) => `<li>${l}</li>`).join("")}</ul>`,
      actionsHtml.length > 0 ? `<div class="card-actions">${actionsHtml.join("")}</div>` : "",
      "</div>",
    ].join("");
    try {
      await ChatMessageClass.create({
        content,
        sound: null,
        ...(gmIds.length > 0 ? { whisper: gmIds } : {}),
        flags: { "pf1-next": { type: "turn-tick", actorUuid } },
      });
    }
    catch {
      // Non-fatal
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
  gameObj = defaultGame(),
  ChatMessageClass = defaultChatMessage(),
} = {}) {
  if (!gameObj?.user?.isActiveGM || !actor) return { events: [] };
  const resolvedWorldTime = typeof worldTime === "number" && Number.isFinite(worldTime)
    ? worldTime
    : Number(gameObj?.time?.worldTime ?? 0);

  // Expire target-turn-end effects on this actor (including item-owned Buff trackers)
  const toDelete = [];
  const buffsToDeactivate = new Set();
  for (const eff of collectApplicableEffects(actor)) {
    const shouldExpire = evaluateNextEffectTurnExpiry(eff, {
      event: "turnEnd",
      worldTime: resolvedWorldTime,
      combat,
      activeActorUuid: actor.uuid ?? null,
    });
    if (!shouldExpire) continue;
    if (eff.parent && eff.parent !== actor && eff.parent.type === "buff" && eff.parent.id) {
      buffsToDeactivate.add(eff.parent.id);
    }
    else if (eff.id) {
      toDelete.push(eff.id);
    }
  }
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
  if (statuses.has("burning")) {
    events.push({ kind: "burning-extinguish-prompt", actorId: actor.id, dc: 15 });
    if (ChatMessageClass && typeof ChatMessageClass.create === "function") {
      const actorUuid = actor.uuid ?? "";
      const actorToken = typeof actor.getActiveTokens === "function" ? actor.getActiveTokens()[0] : null;
      const targetRefAttr = actorToken?.document?.uuid
        ? `data-target-uuid="${escapeTickHtml(actorToken.document.uuid)}"`
        : (actorToken?.id ? `data-target-id="${escapeTickHtml(actorToken.id)}"` : `data-target-uuid="${escapeTickHtml(actorUuid)}"`);
      const isNpc = String(actor.type ?? "").toLowerCase() === "npc";
      const gmIds = isNpc && typeof ChatMessageClass.getWhisperRecipients === "function"
        ? ChatMessageClass.getWhisperRecipients("GM").map((u) => (typeof u === "string" ? u : u?.id)).filter(Boolean)
        : [];
      const content = [
        `<div class="pf1-next-card pf1-next-turn-tick">`,
        `<header class="card-header"><div class="spell-heading"><h3 class="spell-name">${escapeTickHtml(actor.name ?? "Combatant")} — Turn End</h3></div></header>`,
        `<ul class="detail-lines"><li>Burning: roll DC 15 Reflex save (+4 if rolling on ground) to extinguish flames.</li></ul>`,
        `<div class="card-actions"><button type="button" class="pf1-next-action-btn" data-action="pf1-next-check" ${targetRefAttr} data-check-type="ref" data-check-action="extinguish" data-dc="15">Extinguish (Ref DC 15)</button></div>`,
        "</div>",
      ].join("");
      try {
        await ChatMessageClass.create({
          content,
          sound: null,
          ...(gmIds.length > 0 ? { whisper: gmIds } : {}),
          flags: { "pf1-next": { type: "turn-tick", actorUuid: actor.uuid ?? "" } },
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
 * Applies or merges an HP Bleed value onto an actor per PF1e CRB p. 565:
 * overlapping HP bleed effects take the maximum value (`mergeBleedAmounts`) and NEVER stack.
 *
 * @param {any} actor
 * @param {number} incomingBleed
 * @param {{ setCondition?: boolean }} [options]
 * @returns {Promise<{ previousBleed: number, incomingBleed: number, effectiveBleed: number }>}
 */
export async function applyBleedToActor(actor, incomingBleed, { setCondition = true } = {}) {
  const safeIncoming = Math.max(0, Math.floor(Number(incomingBleed) || 0));
  const statuses = actor?.statuses instanceof Set ? actor.statuses : new Set();
  const previousBleed = parseLeadingPositiveInt(actor?.flags?.["pf1-next"]?.bleedAmount)
    || (statuses.has("bleed") ? 1 : 0);
  const effectiveBleed = mergeBleedAmounts(previousBleed, safeIncoming);

  if (actor && effectiveBleed > 0) {
    if (effectiveBleed !== previousBleed && typeof actor.update === "function") {
      await actor.update({ "flags.pf1-next.bleedAmount": effectiveBleed });
    }
    if (setCondition && !statuses.has("bleed") && typeof actor.setConditions === "function") {
      await actor.setConditions({ bleed: true });
    }
  }

  return {
    previousBleed,
    incomingBleed: safeIncoming,
    effectiveBleed,
  };
}
