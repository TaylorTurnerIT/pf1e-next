import * as PF1CONST from "../const.mjs";
import {
  expireSpellRegions,
  processActorCombatTurnEnd,
  processActorCombatTurnStart,
} from "../combat-next/foundry-clock-bridge.mjs";
import {
  buildAfkHoldParkFlag,
  buildDelayParkFlag,
  buildReadyParkFlag,
  computeActFromDelayPlan,
  computeRunHeldTurnPlan,
  computeTriggerReadyPlan,
  computeTurnStartStanceCleanup,
  getUnresolvedHeldCombatants,
  resolveNextTurnWithReturnPointer,
} from "../ux-next/apps/combat-tracker-state.ts";
import {
  hasActiveTurnParkGm,
  requestGmCombatTurnParkAction,
  withCombatTurnParkLock,
} from "../ux-next/combat-turn-park-socket.ts";

/**
 * Resolve a live `Combatant` document (with its `.actor` getter) from a scalar occurrence snapshot.
 * Never prefers a plain JSON-deserialized combatant object lacking `.actor` over the live collection entry.
 *
 * @param {object} combat
 * @param {object | null | undefined} ref
 * @returns {object | null}
 */
function resolveLiveCombatant(combat, ref) {
  if (!ref) return null;
  if (ref.combatantId) {
    return combat?.combatants?.get?.(ref.combatantId)
      ?? combat?.turns?.find?.((t) => t?.id === ref.combatantId)
      ?? (ref.combatant?.actor && ref.combatant?.id === ref.combatantId ? ref.combatant : null);
  }
  if (ref.combatant?.actor) return ref.combatant;
  if (typeof ref.turn === "number") return combat?.turns?.at?.(ref.turn) ?? null;
  return null;
}

/**
 * Build a Foundry v14-compatible flag deletion patch for `flags.pf1-next.<key>`.
 *
 * @param {string} flagKey
 * @returns {Record<string, unknown>}
 */
function buildClearPf1NextFlagPatch(flagKey) {
  const forcedDeletion = foundry?.data?.operators?.ForcedDeletion;
  return typeof forcedDeletion?.create === "function"
    ? { [`flags.pf1-next.${flagKey}`]: forcedDeletion.create() }
    : { [`flags.pf1-next.-=${flagKey}`]: null };
}

/**
 * Verify that `combat` is still active/live in `game.combats` and still contains `combatantId`.
 *
 * @param {object} combat
 * @param {string} combatantId
 * @returns {boolean}
 */
function isCombatTurnParkLive(combat, combatantId) {
  if (!combat || combat.started === false) return false;
  if (game.combats && typeof game.combats.get === "function" && combat.id) {
    if (game.combats.get(combat.id) !== combat) return false;
  }
  return Boolean(combat.combatants?.get?.(combatantId));
}

/**
 * Predict the post-sort index of `activeId` after applying `initOverrides` using the Combat's
 * comparator, so initiative mutations can pass `combatTurn` + `turnEvents: false` cleanly.
 *
 * @param {object} combat
 * @param {Map<string, number>} initOverrides
 * @param {string | null} activeId
 * @returns {number}
 */
function predictActiveTurnAfterInitiativeUpdates(combat, initOverrides, activeId) {
  if (!activeId || !Array.isArray(combat?.turns)) return -1;
  const predictedOrder = combat.turns.map((t) => (
    initOverrides.has(t.id)
      ? { id: t.id, initiative: initOverrides.get(t.id), name: t.name, tokenId: t.tokenId }
      : t
  ));
  const sortFn = typeof combat._sortCombatants === "function"
    ? (a, b) => combat._sortCombatants(a, b)
    : (a, b) => (Number(b.initiative ?? -Infinity) - Number(a.initiative ?? -Infinity)) || (a.id > b.id ? 1 : (a.id < b.id ? -1 : 0));
  predictedOrder.sort(sortFn);
  return predictedOrder.findIndex((t) => t.id === activeId);
}

/**
 * Apply the mover + tied-neighbor initiative update batch for Delay or Ready and return
 * `{ committed, partial }` where `committed` is `true` ONLY when every expected combatant
 * in the batch committed (rejecting partial hook-filtered batches).
 *
 * @param {object} combat
 * @param {object} combatant
 * @param {number} newInitiative
 * @param {Array<{ combatantId: string; newInitiative: number }>} tiedUpdates
 * @param {object} updateOpts
 * @returns {Promise<{ committed: boolean; partial: boolean }>}
 */
async function applyTurnParkInitiativeUpdates(combat, combatant, newInitiative, tiedUpdates, updateOpts) {
  const clearTurnParkPatch = buildClearPf1NextFlagPatch("turnPark");
  const moverFields = {
    initiative: newInitiative,
    "flags.pf1-next.hasActed": true,
    ...clearTurnParkPatch,
  };
  const expectedIds = [combatant.id, ...tiedUpdates.map((u) => u.combatantId)];
  const optsWithBatch = updateOpts?.pf1?.turnParkCheck
    ? {
        ...updateOpts,
        pf1: {
          ...updateOpts.pf1,
          turnParkCheck: {
            ...updateOpts.pf1.turnParkCheck,
            expectedBatchIds: expectedIds,
          },
        },
      }
    : updateOpts;

  let result;
  if (tiedUpdates.length > 0 && typeof combat.updateEmbeddedDocuments === "function") {
    result = await combat.updateEmbeddedDocuments(
      "Combatant",
      [
        { _id: combatant.id, ...moverFields },
        ...tiedUpdates.map((u) => ({ _id: u.combatantId, initiative: u.newInitiative })),
      ],
      optsWithBatch,
    );
    if (!Array.isArray(result)) {
      return { committed: Boolean(result), partial: false };
    }
    const returnedIds = new Set(result.map((d) => d?.id ?? d?._id).filter(Boolean));
    const allCommitted = expectedIds.every((id) => returnedIds.has(id));
    return { committed: allCommitted, partial: !allCommitted && result.length > 0 };
  }
  result = await combatant.update(moverFields, optsWithBatch);
  const moverCommitted = Array.isArray(result)
    ? result.some((d) => (d?.id ?? d?._id) === combatant.id)
    : (result !== undefined && result !== null && result !== false);
  if (!moverCommitted) return { committed: false, partial: false };
  for (const u of tiedUpdates) {
    const neighbor = combat.combatants.get(u.combatantId);
    if (neighbor) {
      const nRes = await neighbor.update({ initiative: u.newInitiative }, { turnEvents: false });
      if (nRes === undefined || nRes === null || nRes === false) {
        return { committed: false, partial: true };
      }
    }
  }
  return { committed: true, partial: false };
}

/**
 * Roll back a Delay/Ready mover (`initiative`, `hasActed`, `turnPark`) and any shifted tied
 * neighbors after an aborted/raced write while preserving independent newer initiative edits.
 *
 * @param {object} combat
 * @param {{ id: string; initiative: number | null; hasActed: unknown; turnPark: object }} priorMover
 * @param {number} plannedMoverInit
 * @param {Array<{ id: string; initiative: number | null }>} priorTied
 * @param {Map<string, number>} plannedTiedMap
 */
async function rollbackTurnParkInitiativeUpdates(combat, priorMover, plannedMoverInit, priorTied, plannedTiedMap) {
  const patches = [];
  const initOverrides = new Map();
  const liveMover = combat?.combatants?.get?.(priorMover.id);
  if (liveMover && liveMover.initiative === plannedMoverInit) {
    const currentPark = liveMover.getFlag?.("pf1-next", "turnPark") ?? liveMover.flags?.["pf1-next"]?.turnPark;
    const hasActedPatch = priorMover.hasActed === undefined
      ? buildClearPf1NextFlagPatch("hasActed")
      : { "flags.pf1-next.hasActed": priorMover.hasActed };
    patches.push({
      _id: liveMover.id,
      initiative: priorMover.initiative,
      ...hasActedPatch,
      ...(!currentPark && priorMover.turnPark ? { "flags.pf1-next.turnPark": { ...priorMover.turnPark } } : {}),
    });
    initOverrides.set(liveMover.id, priorMover.initiative);
  }
  for (const prev of priorTied) {
    const liveNeighbor = combat?.combatants?.get?.(prev.id);
    if (liveNeighbor && liveNeighbor.initiative === plannedTiedMap.get(prev.id)) {
      patches.push({ _id: liveNeighbor.id, initiative: prev.initiative });
      initOverrides.set(liveNeighbor.id, prev.initiative);
    }
  }
  if (patches.length === 0) return;

  const desiredActiveId = (
    combat?._pf1LastTurnState?.combatantId
    && Number(combat.round ?? 0) === combat._pf1LastTurnState.round
      ? combat._pf1LastTurnState.combatantId
      : combat?.combatant?.id ?? null
  );
  const restoredTurn = predictActiveTurnAfterInitiativeUpdates(combat, initOverrides, desiredActiveId);
  const rollbackOpts = {
    ...(restoredTurn === -1 ? {} : { combatTurn: restoredTurn }),
    turnEvents: false,
  };
  if (patches.length > 1 && typeof combat.updateEmbeddedDocuments === "function") {
    await combat.updateEmbeddedDocuments("Combatant", patches, rollbackOpts);
  }
  else {
    for (const p of patches) {
      const target = combat.combatants?.get?.(p._id);
      if (!target || typeof target.update !== "function") continue;
      const { _id: _unusedId, ...fields } = p;
      await target.update(fields, rollbackOpts);
    }
  }
}

/**
 * Check whether `(combatant, round)` is marked as an interrupted `"before"`-Delay occurrence.
 *
 * @param {object} combat
 * @param {object | null | undefined} combatant
 * @param {number} round
 * @returns {boolean}
 */
function isInterruptedBeforeDelay(combat, combatant, round) {
  if (!combatant?.id) return false;
  const key = `${Number(round)}:${combatant.id}`;
  if (combat?._pf1InterruptedDelayTurns?.has?.(key)) return true;
  const flagRound = Number(
    combatant.getFlag?.("pf1-next", "delayInterruptedRound")
    ?? combatant.flags?.["pf1-next"]?.delayInterruptedRound
    ?? -1,
  );
  return flagRound === Number(round);
}

/**
 * If an external turn advance committed while an embedded Delay/Ready initiative write was in flight
 * and Foundry's server `combatTurn` reverted `combat.turn` back to the older combatant, restore the
 * newer active combatant cleanly using `readyReindex: true` (zero duplicate turn events).
 *
 * @param {object} combat
 */
async function restoreOverwrittenExternalTurn(combat) {
  const target = combat?._pf1LastTurnState;
  if (!target?.combatantId || Number(combat.round ?? 0) !== target.round) return;
  const restoredIdx = (combat.turns ?? []).findIndex((t) => t.id === target.combatantId);
  if (restoredIdx !== -1 && combat.turn !== restoredIdx && typeof combat.update === "function") {
    await combat.update({ turn: restoredIdx }, { turnEvents: false, pf1: { readyReindex: true } });
  }
}

/**
 * Post a Delay/Ready chat notice while preventing hidden combatants from leaking into public chat.
 * If a combatant or its token is hidden and zero GM recipients exist, skip creating a public message.
 *
 * @param {object} combatant
 * @param {string} logMessage
 */
async function postTurnParkChatMessage(combatant, logMessage) {
  const isHidden = Boolean(combatant?.hidden || combatant?.token?.hidden);
  if (!isHidden) {
    await ChatMessage.create?.({ content: `<p>${logMessage}</p>` });
    return;
  }
  const rawRecipients = ChatMessage.getWhisperRecipients?.("GM");
  let gmRecipients = Array.isArray(rawRecipients)
    ? rawRecipients.map((u) => u?.id ?? u).filter((id) => typeof id === "string" && id.length > 0)
    : [];
  if (gmRecipients.length === 0 && game?.users) {
    const usersList = typeof game.users[Symbol.iterator] === "function"
      ? Array.from(game.users)
      : (Array.isArray(game.users.contents) ? game.users.contents : []);
    gmRecipients = usersList
      .filter((u) => u?.isGM && typeof u.id === "string" && u.id.length > 0)
      .map((u) => u.id);
  }
  if (gmRecipients.length === 0) return;
  await ChatMessage.create?.({
    content: `<p>${logMessage}</p>`,
    whisper: gmRecipients,
  });
}

/**
 * Format an actionable client warning when a GM-relayed Delay/Ready request fails.
 *
 * @param {string} fallbackMessage
 * @param {string | undefined} reason
 * @returns {string}
 */
function formatDelegatedTurnParkFailure(fallbackMessage, reason) {
  if (reason === "stale-turn") {
    return "Combat turn moved on before the active GM could apply that action.";
  }
  if (reason === "turn-park-consumed") {
    return "That Delay or Ready action was already consumed.";
  }
  return fallbackMessage;
}

/**
 * Duplicate Initiative context menu action handler
 *
 * @internal
 * @param {string} combatantId - Combatant ID
 * @returns {Promise<Combatant>} - Result of {@link pf1.documents.CombatantPF.duplicateWithData}
 */
async function duplicateCombatantInitiativeDialog(combatantId) {
  /** @type {pf1.documents.CombatantPF} */
  const combatant = game.combat.combatants.get(combatantId);
  if (!combatant) return void ui.notifications.warn(_loc("PF1.Warning.NoCombatantFound"));

  const offset = await pf1.utils.dialog.getNumber({
    title: `${_loc("PF1.Duplicate.Initiative")}: ${combatant.name}`,
    label: _loc("PF1.Initiative.Offset"),
    initial: 0,
    classes: ["duplicate-initiative"],
  });

  if (!Number.isFinite(offset)) return; // Cancelled

  return combatant.duplicateWithData({ initiative: (combatant.initiative ?? 0) + offset });
}

/**
 * Adds extra options to the combat tracker context menu.
 *
 * @param {foundry.applications.sidebar.tabs.CombatTracker} html - The combat tracker application
 * @param {object[]} entries - The context menu entries.
 */
function addCombatTrackerContextOptions(html, entries) {
  entries.push({
    label: "PF1.Duplicate.Initiative",
    icon: '<i class="fa-solid fa-dice-d20"></i>',
    visible: (/** @type {HTMLLIElement} */ li) => game.combat.combatants.get(li.dataset.combatantId)?.isOwner,
    onClick: (event, /** @type {HTMLLIElement} */ li) => {
      duplicateCombatantInitiativeDialog(li.dataset.combatantId);
    },
  });
}

Hooks.on("getCombatTrackerContextOptions", addCombatTrackerContextOptions);

/**
 * Combat document extension
 *
 * @hideconstructor
 */
export class CombatPF extends foundry.documents.Combat {
  /**
   * Combat tracker roll initiative function
   *
   * Intentionally does not support all same features as they interefere with system functionality
   *
   * Synced with Foundry v14.365
   *
   * @override
   * @hidden
   * @param {string[]} ids Combatant IDs to roll initiative for.
   * @param {object} [options] - Additional options
   * @param {string} [options.messageMode] - Message mode override.
   * @param {boolean} [options.updateTurn] - Adjust current turn if the new init would shift it
   * @param {object} [options.messageOptions={}] - Additional data for created chat message
   * @param {boolean} [options.skipDialog=null] - Skip roll dialog
   * @param {PointerEvent} [options.event] - Triggering event
   */
  async rollInitiative(
    ids,
    { event, skipDialog = null, updateTurn = true, messageMode = null, messageOptions = {}, ...deprecatedOptions } = {},
  ) {
    ids = Array.isArray(ids) ? ids : [ids];

    skipDialog ??= pf1.utils.internal.getSkipDialog("skipRollDialogs", event?.shiftKey);

    if (deprecatedOptions.rollMode) {
      foundry.utils.logCompatibilityWarning("rollMode parameter is deprecated in favor of messageMode", {
        since: "PF1 v12",
        until: "PF1 v13",
      });
      messageMode ??= Roll._mapLegacyRollMode(deprecatedOptions.rollMode);
    }

    messageOptions.messageMode = messageMode || game.settings.get("core", "messageMode");

    const updates = [];
    const messages = [];

    // Iterate over Combatants, performing an initiative roll for each
    for (const [i, id] of ids.entries()) {
      // Get Combatant data (non-strictly)
      /** @type {pf1.documents.CombatantPF} */
      const combatant = this.combatants.get(id);
      if (!combatant?.isOwner) continue;

      // TODO: Give basic d20 for combatants without actors?
      if (!combatant.actor) continue; // Ignore combatants without actors

      // Per-combatant roll mode
      const rollOptions = {
        createCombatants: false,
        rerollInitiative: false,
        skipDialog,
        token: combatant.token,
        combatant,
        chatMessage: false,
        messageMode: messageOptions.messageMode,
      };

      // Hide initiative rolls for hidden combatants, unless explicit roll mode was requested
      const isHidden = combatant.token?.hidden || combatant.hidden;
      if (isHidden && !messageMode && [pf1.const.messageMode.public].includes(rollOptions.messageMode)) {
        rollOptions.messageMode = pf1.const.messageMode.gm;
      }

      const result = await combatant.actor.rollInitiative(rollOptions);
      if (!result) continue;

      if (result.error) {
        // TODO: Better error delivery to user
        continue;
      }

      updates.push({ _id: id, initiative: result.roll.total });

      if (i > 0) result.message.sound = null;
      messages.push(result.message);
    }

    if (updates.length === 0) return this;

    // Update combatants and combat turn
    const updateOptions = { turnEvents: false };
    if (!updateTurn) updateOptions.combatTurn = this.turn;
    await this.updateEmbeddedDocuments("Combatant", updates, updateOptions);

    await ChatMessage.create(messages);
    return this;
  }

  /**
   * Suppress Foundry v14's native `#onStartTurn` (movement history reset, `turnStart` ActiveEffect refresh,
   * and `TOKEN_TURN_START` Region events) when resuming a combatant whose turn was already opened prior
   * to a `"before"`-placement Delay, while still firing native end-of-turn for the departing delayed combatant!
   *
   * @override
   */
  async _manageTurnEvents() {
    const suppressed = this._pf1PendingNativeResumeSuppression;
    if (!suppressed || !this.started) {
      return super._manageTurnEvents();
    }
    const { current, previous } = this;
    if (game.user?.isActiveGM && previous?.combatantId && previous.combatantId !== suppressed.combatantId) {
      const prior = this.combatants?.get?.(previous.combatantId);
      if (prior) {
        const endCtx = { round: previous.round, turn: previous.turn, skipped: false };
        await this._onEndTurn?.(prior, endCtx);
        await globalThis.ActiveEffect?.registry?.refresh?.("turnEnd", { ...endCtx, combat: this });
        const regionEv = globalThis.CONST?.REGION_EVENTS?.TOKEN_TURN_END;
        if (regionEv && prior.token?.regions) {
          await Promise.allSettled(
            Array.from(prior.token.regions, (region) => region._triggerEvent(regionEv, {
              token: prior.token,
              combatant: prior,
              combat: this,
              ...endCtx,
            })),
          );
        }
      }
    }
    Hooks.callAll("combatTurnChange", this, previous, current);
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Update data
   * @param {options} context - Context options
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    const isTurnTransition = "turn" in changed || "round" in changed || Boolean(context.pf1?.delayActNow);
    let incomingSnapshot = null;

    if (isTurnTransition) {
      context.pf1 ??= {};
      const incomingCombatant = this.combatant ?? null;
      const incomingRound = Number(this.round ?? 0);
      incomingSnapshot = {
        round: incomingRound,
        turn: this.turn,
        combatantId: incomingCombatant?.id ?? null,
        tokenId: incomingCombatant?.tokenId ?? incomingCombatant?.token?.id ?? null,
        actorUuid: incomingCombatant?.actor?.uuid ?? null,
      };
      context.pf1.incoming = incomingSnapshot;

      // Synchronously record `"before"`-placement Delay interruption BEFORE any async work or subsequent update!
      if (context.pf1.delayActNow && context.pf1.delayPlacement === "before") {
        const depId = context.pf1.departingCombatantId ?? context.pf1.from?.combatantId ?? null;
        const depRound = Number(context.pf1.departingRound ?? context.pf1.from?.round ?? incomingRound);
        if (depId && depId !== incomingSnapshot.combatantId) {
          this._pf1InterruptedDelayTurns ??= new Set();
          this._pf1InterruptedDelayTurns.add(`${depRound}:${depId}`);
        }
      }
      else if (
        !context.pf1.readyReindex
        && !context.pf1.delayActNow
        && !context.pf1.heldTurnRun
        && !context.pf1.resumeFromHeld
        && !context.pf1.holdPark
        && incomingCombatant?.id
      ) {
        const isForward = context.direction === 1
          || (context.pf1.from && typeof this._isForwardTime === "function" ? this._isForwardTime(changed, context) : true);
        if (isForward && isInterruptedBeforeDelay(this, incomingCombatant, incomingRound)) {
          context.pf1.resumingInterruptedDelay = true;
          this._pf1InterruptedDelayTurns?.delete?.(`${incomingRound}:${incomingCombatant.id}`);
          this._pf1PendingNativeResumeSuppression = {
            round: incomingRound,
            combatantId: incomingCombatant.id,
          };
        }
      }
    }

    try {
      super._onUpdate(changed, context, userId);
    }
    finally {
      this._pf1PendingNativeResumeSuppression = null;
    }

    if (isTurnTransition) {
      if (!context.pf1?.readyReindex) {
        this._pf1TurnEpoch = Number(this._pf1TurnEpoch ?? 0) + 1;
        this._pf1LastTurnState = {
          round: incomingSnapshot.round,
          combatantId: incomingSnapshot.combatantId,
        };
      }
      // Cache current world time in case it is repeatedly updated
      context.pf1.worldTime = game.time.worldTime;

      // Serialize async `_onNewTurn` lifecycle processing in strict update arrival order so an immediate
      // Next Turn cannot interleave with a pending flag write or deliver turn-start to the wrong combatant!
      const prevLifecycle = this._pf1TurnLifecycleQueue ?? Promise.resolve();
      this._pf1TurnLifecycleQueue = prevLifecycle
        .catch(() => {})
        .then(() => this._onNewTurn(changed, context, userId));
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    if ((context.diff === false || context.recursive === false) && !context.pf1?.delayActNow) return; // Don't diff if we were told not to diff

    if ("turn" in changed || "round" in changed || context.pf1?.delayActNow) {
      // Master Spec v2.5 L4.6: store ONLY JSON-serializable scalars in `context.pf1.from` so
      // Socket.IO round-tripping in Foundry v14 never degrades Document instances into plain objects lacking `.actor`!
      const departingCombatant = (
        context.pf1?.delayActNow && context.pf1.departingCombatantId
          ? this.combatants?.get?.(context.pf1.departingCombatantId)
          : null
      ) ?? this.turns?.at?.(this.turn) ?? this.combatant ?? null;
      const preUpdateTurns = Array.isArray(this.turns)
        ? this.turns.map((c) => ({
            combatantId: c?.id ?? null,
            tokenId: c?.tokenId ?? c?.token?.id ?? null,
            actorUuid: c?.actor?.uuid ?? null,
          }))
        : [];
      context.pf1 ??= {};
      context.pf1.from = {
        combatId: this.id ?? null,
        turn: context.pf1.delayActNow && context.pf1.departingTurn !== undefined ? context.pf1.departingTurn : this.turn,
        round: context.pf1.delayActNow && context.pf1.departingRound !== undefined ? context.pf1.departingRound : this.round,
        combatantId: departingCombatant?.id ?? null,
        tokenId: departingCombatant?.tokenId ?? departingCombatant?.token?.id ?? null,
        actorUuid: departingCombatant?.actor?.uuid ?? null,
        preUpdateTurns,
      };
    }
  }

  /**
   * New turn handling (Master Spec v2.5 L4.6 chronological occurrence dispatch).
   *
   * @internal
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  async _onNewTurn(changed, context, userId) {
    // Re-indexing `combat.turn` during Trigger Readied Action keeps the active combatant unchanged with zero spurious turn events!
    if (context.pf1?.readyReindex) {
      return;
    }
    // Explicit PF1e RAW Act Now from Delay (CRB p. 195):
    // Works reliably for same-index reorders, "before" jumps (nextIdx < turn), and remote GM broadcasts!
    if (context.pf1?.delayActNow) {
      const incomingId = context.pf1.incoming?.combatantId ?? this.combatant?.id ?? null;
      const departingId = context.pf1.departingCombatantId ?? context.pf1.from?.combatantId ?? null;
      const departingRound = context.pf1.departingRound ?? context.pf1.from?.round ?? context.pf1.incoming?.round ?? this.round;
      const departingTurn = context.pf1.departingTurn ?? context.pf1.from?.turn ?? context.pf1.incoming?.turn ?? this.turn;
      const departingCombatant = departingId ? resolveLiveCombatant(this, { combatantId: departingId }) : null;
      if (context.pf1.delayPlacement === "before") {
        // Persist the interrupted combatant's Round-R occurrence on the active GM (already recorded synchronously in `_onUpdate`).
        if (departingId && departingId !== incomingId) {
          if (game.user?.isActiveGM && departingCombatant && typeof departingCombatant.update === "function") {
            try {
              await departingCombatant.update({
                "flags.pf1-next.delayInterruptedRound": Number(departingRound),
                "flags.pf1-next.turnStartProcessedRound": Number(departingRound),
              });
            }
            catch (error) {
              console.error(error, departingCombatant);
            }
          }
        }
      }
      else if (departingId && departingId !== incomingId) {
        const from = {
          combatId: this.id ?? context.pf1.from?.combatId ?? null,
          turn: departingTurn,
          round: departingRound,
          combatantId: departingId,
          tokenId: context.pf1.from?.tokenId ?? departingCombatant?.tokenId ?? departingCombatant?.token?.id ?? null,
          actorUuid: context.pf1.from?.actorUuid ?? departingCombatant?.actor?.uuid ?? null,
        };
        await this._processEndTurn(from, context);
      }
      await this._processTurnStart(changed, context, userId);
      await this._processInitiative(context);
      return;
    }
    // Explicit AFK Hold / Run Held / Resume transitions (never double-process skipped turns or expire held 1-round buffs!)
    if (context.pf1?.heldTurnRun) {
      const incomingRound = Number(this.round ?? 0);
      const alreadyStartedRound = Number(this.combatant?.getFlag?.("pf1-next", "turnStartProcessedRound") ?? -1);
      if (context.pf1.runDeferredTurnStart !== false && alreadyStartedRound !== incomingRound) {
        await this._processTurnStart(changed, context, userId);
      }
      return;
    }
    if (context.pf1?.resumeFromHeld) {
      if (context.pf1.from) {
        await this._processEndTurn(context.pf1.from, context);
      }
      return;
    }
    if (context.pf1?.holdPark) {
      await this._processTurnStart(changed, context, userId);
      await this._processInitiative(context);
      return;
    }

    if (!this._isForwardTime(changed, context)) return;

    if (context.pf1?.from) {
      const from = context.pf1.from;
      // 1. Dispatch the departing occurrence ONCE using the pre-update snapshot (never suppressed by post-update turns!)
      await this._processEndTurn(from, context);

      // 2. Dispatch skipped occurrences strictly in chronological order, keyed by (combatId, round, combatantId)
      const skippedOccurrences = this._collectSkippedOccurrences(from, context);
      const skippedSet = new Set(skippedOccurrences.map((occ) => occ.combatant).filter(Boolean));
      if (skippedSet.size > 0) {
        pf1.utils.internal.callOldHook("pf1CombatTurnSkip", "pf1.combat.turnSkip", false, this, skippedSet, context);
        Hooks.callAll("pf1.combat.turnSkip", this, skippedSet, context);
        await this._handleSkippedTurns(skippedOccurrences, context);
      }
    }

    // If returning to a combatant whose Round-R turn was already opened before a `"before"`-placement Delay,
    // resume their turn WITHOUT replaying start-of-turn resource/effect ticks a second time in the same round!
    const incomingCombatant = (context.pf1?.incoming ? resolveLiveCombatant(this, context.pf1.incoming) : null)
      ?? this.combatant
      ?? null;
    const incomingRound = Number(context.pf1?.incoming?.round ?? this.round ?? 0);
    const interruptKey = incomingCombatant?.id ? `${incomingRound}:${incomingCombatant.id}` : null;
    const interruptedFlagRound = Number(
      incomingCombatant?.getFlag?.("pf1-next", "delayInterruptedRound")
      ?? incomingCombatant?.flags?.["pf1-next"]?.delayInterruptedRound
      ?? -1,
    );
    const resumingInterruptedDelay = Boolean(
      context.pf1?.resumingInterruptedDelay
      || (interruptKey && this._pf1InterruptedDelayTurns?.has?.(interruptKey))
      || (incomingCombatant?.id && interruptedFlagRound === incomingRound),
    );
    if (resumingInterruptedDelay) {
      if (interruptKey) this._pf1InterruptedDelayTurns?.delete?.(interruptKey);
      if (game.user?.isActiveGM && typeof incomingCombatant?.update === "function" && interruptedFlagRound === incomingRound) {
        try {
          await incomingCombatant.update(buildClearPf1NextFlagPatch("delayInterruptedRound"));
        }
        catch (error) {
          console.error(error, incomingCombatant);
        }
      }
    }
    else {
      await this._processTurnStart(changed, context, userId);
    }

    await this._processInitiative(context);
  }

  /**
   * Build chronological skipped occurrences between `(from.round, from.turn)` (exclusive) and
   * `(this.round, this.turn)` (exclusive), supporting multi-round jumps and round wraps where
   * the same linked combatant appears in multiple rounds.
   *
   * @internal
   * @param from
   * @param _context
   */
  _collectSkippedOccurrences(from = {}, _context = {}) {
    const startRound = Number(from.round ?? 0);
    const startTurn = Number(from.turn ?? 0);
    const endRound = Number(this.round ?? 0);
    const endTurn = Number(this.turn ?? 0);
    const turns = Array.isArray(this.turns) ? this.turns : [];
    const preTurns = Array.isArray(from.preUpdateTurns) && from.preUpdateTurns.length > 0
      ? from.preUpdateTurns
      : turns.map((c) => ({
          combatantId: c?.id ?? null,
          tokenId: c?.tokenId ?? c?.token?.id ?? null,
          actorUuid: c?.actor?.uuid ?? null,
          combatant: c,
        }));

    if (turns.length === 0 || endRound < startRound) return [];
    if (endRound === startRound && endTurn <= startTurn + 1) return [];

    const occurrences = [];
    const seenKeys = new Set();
    const combatId = this.id ?? from.combatId ?? null;
    const departingKey = from.combatantId ? `${combatId ?? ""}:${startRound}:${from.combatantId}` : null;

    const pushOccurrence = (entry, occRound) => {
      const liveCombatant = resolveLiveCombatant(this, entry);
      if (!liveCombatant) return;
      const cid = entry?.combatantId ?? liveCombatant.id ?? null;
      const key = `${combatId ?? ""}:${occRound}:${cid ?? ""}`;
      if (departingKey && key === departingKey) return;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      occurrences.push({
        combatId,
        round: occRound,
        combatantId: cid,
        tokenId: entry?.tokenId ?? liveCombatant.tokenId ?? liveCombatant.token?.id ?? null,
        actorUuid: entry?.actorUuid ?? liveCombatant.actor?.uuid ?? null,
        combatant: liveCombatant,
      });
    };

    if (endRound === startRound) {
      for (let idx = startTurn + 1; idx < endTurn && idx < turns.length; idx += 1) {
        const c = turns[idx];
        pushOccurrence({ combatantId: c?.id ?? null, tokenId: c?.tokenId ?? c?.token?.id ?? null, actorUuid: c?.actor?.uuid ?? null, combatant: c }, startRound);
      }
      return occurrences;
    }

    // Remainder of startRound using pre-update turn order
    for (let idx = startTurn + 1; idx < preTurns.length; idx += 1) {
      pushOccurrence(preTurns[idx], startRound);
    }
    // Any intermediate full rounds (capped safely for pathological jumps)
    const maxIntermediate = Math.min(endRound - 1, startRound + 100);
    for (let r = startRound + 1; r <= maxIntermediate; r += 1) {
      for (const c of turns) {
        pushOccurrence({ combatantId: c?.id ?? null, tokenId: c?.tokenId ?? c?.token?.id ?? null, actorUuid: c?.actor?.uuid ?? null, combatant: c }, r);
      }
    }
    // Leading turns of endRound before current turn
    for (let idx = 0; idx < endTurn && idx < turns.length; idx += 1) {
      const c = turns[idx];
      pushOccurrence({ combatantId: c?.id ?? null, tokenId: c?.tokenId ?? c?.token?.id ?? null, actorUuid: c?.actor?.uuid ?? null, combatant: c }, endRound);
    }

    return occurrences;
  }

  /**
   * Is turn cycling forward?
   *
   * @internal
   * @param {object} changed - Combat update data
   * @param {object} context - Combat update context
   * @returns {boolean}
   */
  _isForwardTime(changed, context) {
    // Use Foundry's marker if present
    if (context.direction === 1) return true;

    const { from } = context.pf1;

    // Non-UI turn progression does not have context.direction present to detect this otherwise
    const t0 = from.turn,
      r0 = from.round,
      t1 = changed.turn ?? t0,
      r1 = changed.round ?? r0,
      rd = r1 - r0, // round delta
      td = t1 - t0; // turn delta

    if (rd < 0) return false;
    else if (rd === 0 && td <= 0) return false;
    return true;
  }

  /**
   * Determine skipped turns
   *
   * Specifically combatants whose end of turn event may have not fired, which includes combatant the skip started from.
   *
   * @internal
   * @param {object} from - Origin combat time frame
   * @param {number} from.turn - From turn
   * @param {number} from.round - From round
   * @param {object} context - Update context
   * @returns {Set<Combatant>} - Set of combatant IDs whose turn was skipped
   */
  _detectSkippedTurns({ turn, round } = {}, context) {
    const roundChange = this.round !== round;

    const skipped = new Set();

    // No combatants skipped
    if (!roundChange && turn + 1 === this.turn) return skipped;

    // Determine skipped combatants
    for (const [index, combatant] of this.turns.entries()) {
      // Seeking first, not actually skipped
      if (!roundChange && index <= turn) continue;
      // Skipped
      else if (index < this.turn) skipped.add(combatant);
      // Skipped (usually via nextRound)
      else if (roundChange && index > turn) skipped.add(combatant);
    }

    pf1.utils.internal.callOldHook("pf1CombatTurnSkip", "pf1.combat.turnSkip", false, this, skipped, context);
    Hooks.callAll("pf1.combat.turnSkip", this, skipped, context);

    return skipped;
  }

  /**
   * Handle effects of skipped turns.
   *
   * @internal
   * @param {Set<Combatant>} skipped - Combatant IDs of those whose turn was skipped.
   * @param {object} context - Combat update context
   * @returns {Promise<void>}
   */
  async _handleSkippedTurns(skipped, context) {
    const occurrences = Array.isArray(skipped)
      ? skipped
      : Array.from(skipped ?? [], (combatant) => ({
          combatId: this.id ?? null,
          round: this.round,
          combatantId: combatant?.id ?? null,
          tokenId: combatant?.tokenId ?? combatant?.token?.id ?? null,
          actorUuid: combatant?.actor?.uuid ?? null,
          combatant,
        }));
    if (occurrences.length === 0) return;
    if (!game.user.isActiveGM) return;

    const currentRound = Number(this.round ?? 0);
    const { worldTime } = context.pf1 ?? { worldTime: game.time?.worldTime ?? 0 };
    const roundTime = Number(CONFIG?.time?.roundTime ?? 6) || 6;

    // Dispatch skipped occurrences sequentially in chronological order so round wraps
    // visiting the same linked combatant in two rounds process strictly in order!
    for (const occ of occurrences) {
      const combatant = resolveLiveCombatant(this, occ);
      const actor = combatant?.actor;
      if (!actor) continue;

      const occRound = Number(occ.round ?? currentRound);
      const timeOffset = (occRound - currentRound) * roundTime;
      const occSnapshot = {
        combat: this,
        worldTime,
        timeOffset,
        event: "turnEnd",
        departingRound: occRound,
        activeCombatantId: occ.combatantId ?? combatant.id ?? null,
        activeTokenId: occ.tokenId ?? combatant.tokenId ?? combatant.token?.id ?? null,
        activeActorUuid: occ.actorUuid ?? actor.uuid ?? null,
      };

      try {
        await processActorCombatTurnEnd(actor, {
          combat: this,
          worldTime: worldTime + timeOffset,
          departingRound: occRound,
          activeCombatantId: occSnapshot.activeCombatantId,
          activeTokenId: occSnapshot.activeTokenId,
          activeActorUuid: occSnapshot.activeActorUuid,
          gameObj: game,
          ChatMessageClass: ChatMessage,
        });
      }
      catch (error) {
        console.error(error, actor);
      }

      try {
        await actor.expireActiveEffects(occSnapshot);
      }
      catch (error) {
        console.error(error, actor);
      }
    }

    console.debug("PF1 | Handled", occurrences.length, "skipped occurrence(s)");
  }

  /**
   * Handle end of turn using the pre-update departing occurrence snapshot.
   *
   * @internal
   * @param {object} originTime - Pre-update departing occurrence snapshot
   * @param {object} context - Context
   */
  async _processEndTurn(originTime = {}, context = {}) {
    const previous = resolveLiveCombatant(this, originTime);
    const actor = previous?.actor;
    if (!actor) return;

    const departingRound = typeof originTime.round === "number" && Number.isFinite(originTime.round)
      ? originTime.round
      : this.round;
    const activeCombatantId = originTime.combatantId ?? previous?.id ?? null;
    if (activeCombatantId) {
      this._pf1InterruptedDelayTurns?.delete?.(`${Number(departingRound)}:${activeCombatantId}`);
    }
    const activeTokenId = originTime.tokenId ?? previous?.tokenId ?? previous?.token?.id ?? null;
    const activeActorUuid = originTime.actorUuid ?? actor.uuid ?? null;
    const worldTime = context.pf1?.worldTime ?? game.time?.worldTime ?? 0;

    if (game.user?.isActiveGM) {
      try {
        await processActorCombatTurnEnd(actor, {
          combat: this,
          worldTime,
          departingRound,
          activeCombatantId,
          activeTokenId,
          activeActorUuid,
          gameObj: game,
          ChatMessageClass: ChatMessage,
        });
      }
      catch (error) {
        console.error(error, actor);
      }
    }

    const owner = actor.activeOwner;
    if (!owner?.isSelf) return;

    try {
      await actor.expireActiveEffects({
        combat: this,
        worldTime,
        event: "turnEnd",
        departingRound,
        activeCombatantId,
        activeTokenId,
        activeActorUuid,
      });
    }
    catch (error) {
      console.error(error, actor);
    }
  }

  /**
   * Process current combatant: expire active effects & buffs and run PF1e-Next periodic turn ticks.
   *
   * @internal
   * @param {object} changed Update data
   * @param {options} context Context options
   */
  async _processTurnStart(changed, context) {
    const combatant = (context?.pf1?.incoming ? resolveLiveCombatant(this, context.pf1.incoming) : null)
      ?? this.combatant
      ?? null;
    const actor = combatant?.actor;
    if (!actor) return;

    const worldTime = context.pf1?.worldTime ?? game.time?.worldTime ?? 0;
    const incomingRound = context?.pf1?.incoming?.round ?? this.round;
    const activeCombatantId = combatant.id ?? null;
    const activeTokenId = combatant.tokenId ?? combatant.token?.id ?? null;
    const activeActorUuid = actor.uuid ?? null;

    if (game.user?.isActiveGM) {
      // Mark Round-1 hasActed, reset AoO usage, and clear prior Delay/Hold park flag (Phase B3)
      // Preserve an active same-round Delay park so Round-1 flat-footed stays intact until acting!
      try {
        if (typeof combatant.update === "function") {
          const curPark = combatant.getFlag?.("pf1-next", "turnPark");
          const isSameRoundDelay = curPark?.kind === "delay" && Number(curPark.round) === Number(incomingRound);
          if (isSameRoundDelay) {
            await combatant.update({
              "flags.pf1-next.turnStartProcessedRound": incomingRound,
            });
          }
          else {
            await combatant.update({
              "flags.pf1-next.hasActed": true,
              "flags.pf1-next.aoosUsed": 0,
              "flags.pf1-next.turnStartProcessedRound": incomingRound,
              "flags.pf1-next.-=turnPark": null,
            });
          }
        }
      }
      catch (error) {
        console.error(error, combatant);
      }

      try {
        await processActorCombatTurnStart(actor, {
          combat: this,
          worldTime,
          round: incomingRound,
          activeCombatantId,
          activeTokenId,
          activeActorUuid,
          gameObj: game,
          canvasObj: canvas,
          ChatMessageClass: ChatMessage,
        });
      }
      catch (error) {
        console.error(error, actor);
      }
    }

    // Attempt to perform expiration & 1-round stance cleanup on owning active user
    const owner = actor.activeOwner;
    if (!owner?.isSelf) return;

    try {
      // Phase A3: Clear 1-round stances (Charge, Lunge, Fighting Defensively, Total Defense)
      const activeStances = actor.getFlag?.("pf1-next", "activeStances");
      if (Array.isArray(activeStances) && activeStances.length > 0) {
        const cleanup = computeTurnStartStanceCleanup(activeStances);
        if (cleanup.clearedModes.length > 0 && typeof actor.setFlag === "function") {
          await actor.setFlag("pf1-next", "activeStances", [...cleanup.remainingModes]);
        }
      }
      const tokenDoc = combatant.token;
      if (tokenDoc?.getFlag?.("pf1-next", "armedCharge") && typeof tokenDoc.unsetFlag === "function") {
        await tokenDoc.unsetFlag("pf1-next", "armedCharge");
      }
    }
    catch (error) {
      console.error(error, actor);
    }

    try {
      await actor.expireActiveEffects({
        combat: this,
        worldTime,
        event: "turnStart",
        round: incomingRound,
        activeCombatantId,
        activeTokenId,
        activeActorUuid,
      });
    }
    catch (error) {
      console.error(error, actor);
    }

    try {
      await actor.rechargeItems?.({ period: "round", exact: true });
    }
    catch (error) {
      console.error(error, actor);
    }
  }

  /**
   * Process end of durations based on initiative.
   *
   * Only active GM processes these to avoid conflicts and logic bloat.
   *
   * @internal
   * @param {object} [context] - Update context
   */
  _processInitiative(context = {}) {
    if (!game.user.isActiveGM) return;

    const { worldTime } = context.pf1;

    const initiative = this.initiative;
    for (const combatant of this.combatants) {
      if (combatant.isDefeated) continue;
      const actor = combatant.actor;
      if (!actor) continue;

      actor.expireActiveEffects({ combat: this, initiative, worldTime, event: "initiative" });
    }
  }

  /**
   * @override
   * @hidden
   */
  _onDelete(options, userId) {
    super._onDelete(options, userId);

    // Active GM always expires combat-scoped spell regions, even if another user deleted the combat
    if (game.user?.isActiveGM) {
      void expireSpellRegions({
        combat: this,
        event: "combatEnd",
        gameObj: game,
        canvasObj: typeof canvas === "undefined" ? undefined : canvas,
        worldTime: Number(game.time?.worldTime ?? 0),
      });
    }

    if (game.user.id !== userId) return;

    // Remove End of combat effects
    const actors = new Set(this.combatants.map((c) => c.actor).filter(Boolean));
    for (const actor of actors) {
      actor.expireActiveEffects({ combat: this, event: "combat" });
    }

    // Show experience distributor after combat
    if (!this.started) return;
    const xpCfg = game.settings.get(PF1CONST.SYSTEM_ID, "experienceConfig");
    if (xpCfg.disable) return;

    const openUI = xpCfg.openDistributor;
    if (openUI) {
      pf1.applications.ExperienceDistributor.fromCombat(this);
    }
  }

  /**
   * @override
   * @hidden
   */
  async _onEnter(combatant) {
    await super._onEnter(combatant);

    /** @type {pf1.documents.ActorPF | null} */
    const actor = combatant.actor;
    if (!actor) return;
    if (this.combatants.some((t) => t.actor === actor)) return;

    // Recharge Per Combat uses
    try {
      await actor.rechargeItems?.({ period: "combat", exact: true });
    }
    catch (error) {
      console.error(error, actor);
    }
  }

  /**
   * @override
   * @hidden
   */
  async _onExit(combatant) {
    await super._onExit(combatant);

    /** @type {pf1.documents.ActorPF | null} */
    const actor = combatant.actor;
    if (!actor) return;

    // Avoid handling actors with duplicated initiative early
    if (this.combatants.some((t) => t.actor === actor)) return;

    // Remove End of combat effects (strictly on the active owner/GM to avoid multi-client conflicts)
    if (!actor.activeOwner?.isSelf) return;
    try {
      await actor.expireActiveEffects({ combat: this, event: "combat" });
    }
    catch (error) {
      console.error(error, actor);
    }
  }

  /**
   * Get current initiative.
   *
   * This is alias to `combat.combatant?.initiative`
   *
   * @private
   * @type {number | void}
   */
  get initiative() {
    return this.combatant?.initiative;
  }

  /**
   * Build a pure-TS snapshot of combatant states for Delay / AFK Hold / Round-1 FF helpers.
   *
   * @internal
   */
  _toTrackerSnapshot() {
    const turns = Array.isArray(this.turns) ? this.turns : [];
    return {
      started: Boolean(this.started),
      round: Number(this.round ?? 0),
      turn: Number(this.turn ?? 0),
      resumeAfterHeld: this.getFlag?.("pf1-next", "resumeAfterHeld") ?? null,
      combatants: turns.map((c) => ({
        id: String(c.id),
        name: String(c.name ?? c.actor?.name ?? "Combatant"),
        initiative: c.initiative ?? null,
        defeated: Boolean(c.isDefeated ?? c.defeated),
        hidden: Boolean(c.hidden || c.token?.hidden),
        isOwner: Boolean(c.isOwner),
        hasPlayerOwner: Boolean(c.actor?.hasPlayerOwner),
        hasActed: Boolean(c.getFlag?.("pf1-next", "hasActed")),
        surpriseOverrideCleared: Boolean(c.getFlag?.("pf1-next", "surpriseOverrideCleared")),
        aoosUsed: Number(c.getFlag?.("pf1-next", "aoosUsed") ?? 0),
        turnPark: c.getFlag?.("pf1-next", "turnPark") ?? null,
      })),
    };
  }

  /** @override */
  async startCombat() {
    if (game.user?.isActiveGM) {
      const updates = Array.from(this.combatants ?? [], (c) => ({
        _id: c.id,
        "flags.pf1-next.hasActed": false,
        "flags.pf1-next.aoosUsed": 0,
        "flags.pf1-next.surpriseOverrideCleared": false,
        "flags.pf1-next.-=turnPark": null,
      }));
      if (updates.length > 0 && typeof this.updateEmbeddedDocuments === "function") {
        await this.updateEmbeddedDocuments("Combatant", updates);
      }
      if (typeof this.unsetFlag === "function") {
        await this.unsetFlag("pf1-next", "resumeAfterHeld").catch(() => {});
      }
    }
    return super.startCombat();
  }

  /**
   * Prompt the GM outside `exec:` when unresolved held turns exist on a round wrap, then re-acquire
   * `exec:` and re-verify `(expectedRound, expectedTurn, expectedActiveId)` before advancing the round.
   *
   * @internal
   * @param {{ expectedRound: number; expectedTurn: number | null; expectedActiveId: string | null }} wrapCheck
   * @returns {Promise<CombatPF | null>}
   */
  async _confirmDeferredRoundWrap(wrapCheck) {
    const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
    const unresolved = getUnresolvedHeldCombatants(this._toTrackerSnapshot());
    if (game.user?.isGM && unresolved.length > 0 && typeof DialogV2?.confirm === "function") {
      const names = unresolved.map((c) => c.name).join(", ");
      const proceed = await DialogV2.confirm({
        window: { title: "Unresolved Held Turns" },
        content: `<p>${names} still ${unresolved.length === 1 ? "has" : "have"} a held turn from Round ${this.round}. Advance to Round ${this.round + 1} anyway?</p>`,
        yes: { label: "Skip Held & Advance" },
        no: { label: "Stay in Round" },
      });
      if (!proceed) return this;
    }
    const combatKey = this.id ?? "combat";
    return await withCombatTurnParkLock(`exec:${combatKey}`, async () => {
      if (
        Number(this.round ?? 0) !== wrapCheck.expectedRound
        || this.turn !== wrapCheck.expectedTurn
        || (this.combatant?.id ?? null) !== wrapCheck.expectedActiveId
      ) {
        return null;
      }
      return super.nextRound();
    });
  }

  /** @override */
  async nextTurn(options = {}) {
    if (this.round === 0) return this.nextRound();
    const combatKey = this.id ?? "combat";
    const isGm = Boolean(game.user?.isGM);

    // Route non-GM player End Turn through the active GM's single authoritative `exec:` lock so a player's
    // End Turn cannot race with a concurrent Delay/Ready write on the GM!
    if (!isGm && !options?._lockHeld && hasActiveTurnParkGm(game)) {
      const activeId = this.combatant?.id ?? null;
      if (activeId) {
        const delegated = await withCombatTurnParkLock(`relay:${combatKey}`, () => requestGmCombatTurnParkAction({
          action: "nextTurn",
          combatId: this.id,
          combatantId: activeId,
          expectedRound: Number(this.round ?? 0),
          expectedActiveCombatantId: activeId,
        }));
        if (delegated.delegated) {
          if (!delegated.ok && delegated.reason === "stale-turn") {
            globalThis.ui?.notifications?.warn?.("Combat turn moved on before End Turn could be applied.");
          }
          return this;
        }
      }
    }

    const runLockedNextTurn = async () => {
      if (options?.expectedRound !== undefined && Number(this.round ?? 0) !== options.expectedRound) {
        return null;
      }
      if (options?.expectedActiveCombatantId !== undefined && (this.combatant?.id ?? null) !== options.expectedActiveCombatantId) {
        return null;
      }
      const snapshot = this._toTrackerSnapshot();
      const resolution = resolveNextTurnWithReturnPointer(snapshot);
      if (resolution.action === "resume-held-pointer" && resolution.nextCombatantId) {
        const targetIdx = (this.turns ?? []).findIndex((c) => c.id === resolution.nextCombatantId);
        if (resolution.clearResumePointer && typeof this.unsetFlag === "function") {
          try {
            await this.unsetFlag("pf1-next", "resumeAfterHeld");
          }
          catch {
            // Non-fatal
          }
        }
        if (targetIdx !== -1) {
          return this.update({ turn: targetIdx }, { pf1: { resumeFromHeld: true } });
        }
      }
      else if (resolution.clearResumePointer && typeof this.unsetFlag === "function") {
        try {
          await this.unsetFlag("pf1-next", "resumeAfterHeld");
        }
        catch {
          // Non-fatal
        }
      }
      const turn = this.turn ?? -1;
      const turns = Array.isArray(this.turns) ? this.turns : [];
      let nextTurn = null;
      if (this.settings?.skipDefeated) {
        for (let i = turn + 1; i < turns.length; i += 1) {
          if (!turns[i]?.isDefeated) {
            nextTurn = i;
            break;
          }
        }
      }
      else {
        nextTurn = turn + 1;
      }
      if (nextTurn === null || nextTurn >= turns.length) {
        // Check if GM confirmation dialog is needed; if not, commit `super.nextRound()` ATOMICALLY under the same `exec:` lock!
        const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
        const needsConfirm = Boolean(
          game.user?.isGM
          && typeof DialogV2?.confirm === "function"
          && getUnresolvedHeldCombatants(snapshot).length > 0,
        );
        if (needsConfirm) {
          return {
            _needsConfirmRoundWrap: {
              expectedRound: Number(this.round ?? 0),
              expectedTurn: this.turn,
              expectedActiveId: this.combatant?.id ?? null,
            },
          };
        }
        return super.nextRound();
      }
      return super.nextTurn();
    };

    if (options?._lockHeld) {
      return runLockedNextTurn();
    }
    const outcome = await withCombatTurnParkLock(`exec:${combatKey}`, runLockedNextTurn);
    if (outcome && typeof outcome === "object" && outcome._needsConfirmRoundWrap) {
      return this._confirmDeferredRoundWrap(outcome._needsConfirmRoundWrap);
    }
    return outcome;
  }

  /** @override */
  async previousTurn() {
    if (this.round === 0) return this;
    const combatKey = this.id ?? "combat";
    return await withCombatTurnParkLock(`exec:${combatKey}`, async () => {
      if (this.turn === 0 || (this.turns?.length ?? 0) === 0) {
        return super.previousRound();
      }
      return super.previousTurn();
    });
  }

  /** @override */
  async nextRound() {
    if (game.user?.isGM) {
      const unresolved = getUnresolvedHeldCombatants(this._toTrackerSnapshot());
      if (unresolved.length > 0) {
        const names = unresolved.map((c) => c.name).join(", ");
        const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
        if (typeof DialogV2?.confirm === "function") {
          const capturedRound = Number(this.round ?? 0);
          const proceed = await DialogV2.confirm({
            window: { title: "Unresolved Held Turns" },
            content: `<p>${names} still ${unresolved.length === 1 ? "has" : "have"} a held turn from Round ${this.round}. Advance to Round ${this.round + 1} anyway?</p>`,
            yes: { label: "Skip Held & Advance" },
            no: { label: "Stay in Round" },
          });
          if (!proceed) return this;
          const combatKey = this.id ?? "combat";
          return await withCombatTurnParkLock(`exec:${combatKey}`, async () => {
            if (Number(this.round ?? 0) !== capturedRound) return this;
            return super.nextRound();
          });
        }
      }
    }
    const combatKey = this.id ?? "combat";
    return await withCombatTurnParkLock(`exec:${combatKey}`, () => super.nextRound());
  }

  /** @override */
  async previousRound() {
    if (this.round === 0) return this;
    const combatKey = this.id ?? "combat";
    return await withCombatTurnParkLock(`exec:${combatKey}`, () => super.previousRound());
  }

  /**
   * PF1e RAW Delay (CRB p. 203): voluntarily delay turn (GM or owning player). Preserves Round-1 flat-footed until acting.
   *
   * @param {string} combatantId
   * @returns {Promise<object | null>}
   */
  async delayCombatant(combatantId) {
    const c = this.combatants.get(combatantId);
    if (!c || (!c.isOwner && !game.user?.isGM)) return null;
    const entry = this._toTrackerSnapshot().combatants.find((x) => x.id === c.id);
    if (!entry) return null;
    const updates = {
      "flags.pf1-next.turnPark": buildDelayParkFlag(entry, this.round),
    };
    if (this.round <= 1) {
      // CRB p. 203: A character who delays in Round 1 before acting remains flat-footed until they act!
      updates["flags.pf1-next.hasActed"] = false;
    }
    await c.update(updates);
    if (this.combatant?.id === c.id) {
      await this.nextTurn();
    }
    return c;
  }

  /**
   * PF1e RAW Act Now from Delay (CRB p. 203): permanently updates initiative, clears flat-footed, & jumps turn to combatant.
   *
   * @param {string} combatantId
   * @param {"before" | "after"} placement
   * @param {object} options
   * @returns {Promise<object | null>}
   */
  async actFromDelay(combatantId, placement = "after", options = {}) {
    const normalizedPlacement = placement === "before" ? "before" : "after";
    const combatKey = this.id ?? "combat";

    const runExecution = async (allowGmDelegation = true) => {
      const c = this.combatants.get(combatantId);
      const isGm = Boolean(game.user?.isGM);
      if (!c || (!c.isOwner && !isGm) || !isCombatTurnParkLive(this, c.id)) return null;
      const parkFlag = c.getFlag?.("pf1-next", "turnPark") ?? c.flags?.["pf1-next"]?.turnPark;
      if (parkFlag?.kind !== "delay") return null;
      const initialRound = Number(this.round ?? 0);
      if (options?.expectedRound !== undefined && initialRound !== options.expectedRound) return null;
      const initialActiveId = this.combatant?.id ?? null;
      if (options?.expectedActiveCombatantId !== undefined && initialActiveId !== options.expectedActiveCombatantId) {
        return null;
      }
      const plan = computeActFromDelayPlan(this._toTrackerSnapshot(), c.id, normalizedPlacement);
      if (!plan) return null;
      const tiedUpdates = Array.isArray(plan.tiedNeighborUpdates) ? plan.tiedNeighborUpdates : [];
      const hasUnownedTied = !isGm && tiedUpdates.some((u) => !this.combatants.get(u.combatantId)?.isOwner);
      if (!isGm && hasUnownedTied) {
        return allowGmDelegation ? { _needsGmDelegation: true, _requiresGm: true } : null;
      }
      if (!isGm && allowGmDelegation && hasActiveTurnParkGm(game)) {
        return { _needsGmDelegation: true, _requiresGm: false };
      }
      const initialTurn = this.turn;
      const epochBeforeWrite = Number(this._pf1TurnEpoch ?? 0);
      const priorMoverState = {
        id: c.id,
        initiative: c.initiative,
        hasActed: c.getFlag?.("pf1-next", "hasActed") ?? c.flags?.["pf1-next"]?.hasActed,
        turnPark: { ...parkFlag },
      };
      const priorTiedStates = tiedUpdates
        .map((u) => {
          const n = this.combatants.get(u.combatantId);
          return n ? { id: n.id, initiative: n.initiative } : null;
        })
        .filter(Boolean);
      const plannedTiedMap = new Map(tiedUpdates.map((u) => [u.combatantId, u.newInitiative]));

      const initOverrides = new Map([[c.id, plan.newInitiative]]);
      for (const u of tiedUpdates) initOverrides.set(u.combatantId, u.newInitiative);
      const predictedActiveTurn = predictActiveTurnAfterInitiativeUpdates(this, initOverrides, initialActiveId);
      const delayInitUpdateOpts = {
        ...(predictedActiveTurn === -1 ? {} : { combatTurn: predictedActiveTurn }),
        turnEvents: false,
        pf1: {
          turnParkCheck: {
            expectedRound: initialRound,
            expectedActiveCombatantId: initialActiveId,
          },
        },
      };
      const writeStatus = await applyTurnParkInitiativeUpdates(this, c, plan.newInitiative, tiedUpdates, delayInitUpdateOpts);
      if (!writeStatus.committed) {
        if (writeStatus.partial) {
          await rollbackTurnParkInitiativeUpdates(this, priorMoverState, plan.newInitiative, priorTiedStates, plannedTiedMap);
        }
        return null;
      }

      // Detect any concurrent turn/round advance that committed while the embedded write was in flight,
      // even if Foundry's server `combatTurn` reverted `this.turn` back to `initialActiveId`!
      const epochChanged = Number(this._pf1TurnEpoch ?? 0) !== epochBeforeWrite;
      const tiedIds = new Set(tiedUpdates.map((u) => u.combatantId));
      const canJumpTurn = !epochChanged
        && isCombatTurnParkLive(this, c.id)
        && Number(this.round ?? 0) === initialRound
        && (
          this.combatant?.id === initialActiveId
          || (this.turn === initialTurn && (this.combatant?.id === c.id || tiedIds.has(this.combatant?.id)))
        );
      if (!canJumpTurn) {
        await rollbackTurnParkInitiativeUpdates(this, priorMoverState, plan.newInitiative, priorTiedStates, plannedTiedMap);
        if (epochChanged) {
          await restoreOverwrittenExternalTurn(this);
        }
        globalThis.ui?.notifications?.warn?.("Combat moved on while processing Act Now; Delay was preserved and turn order was not reverted.");
        return null;
      }

      const nextIdx = (this.turns ?? []).findIndex((t) => t.id === c.id);
      if (nextIdx !== -1) {
        const sameNumericTurn = nextIdx === this.turn;
        await this.update(
          { turn: nextIdx },
          {
            ...(sameNumericTurn ? { diff: false } : {}),
            direction: 1,
            pf1: {
              delayActNow: true,
              delayPlacement: normalizedPlacement,
              departingCombatantId: initialActiveId,
              departingRound: initialRound,
              departingTurn: initialTurn,
            },
          },
        );
      }
      await postTurnParkChatMessage(c, plan.logMessage);
      return plan;
    };

    const execResult = options?._lockHeld
      ? await runExecution()
      : await withCombatTurnParkLock(`exec:${combatKey}`, runExecution);
    if (!execResult || !execResult._needsGmDelegation) {
      return execResult;
    }

    // Route non-GM requests through the active GM's single authoritative `exec:` lock whenever an active GM
    // is connected (or when unowned tied neighbors require GM permission), serialized under a separate `relay:` lock.
    return await withCombatTurnParkLock(`relay:${combatKey}`, async () => {
      const c = this.combatants.get(combatantId);
      if (!c || !c.isOwner || !isCombatTurnParkLive(this, c.id)) return null;
      const parkFlag = c.getFlag?.("pf1-next", "turnPark") ?? c.flags?.["pf1-next"]?.turnPark;
      if (parkFlag?.kind !== "delay") return null;
      const delegated = await requestGmCombatTurnParkAction({
        action: "actFromDelay",
        combatId: this.id,
        combatantId: c.id,
        placement: normalizedPlacement,
        expectedRound: Number(this.round ?? 0),
        expectedActiveCombatantId: this.combatant?.id ?? null,
      });
      if (delegated.delegated) {
        if (!delegated.ok) {
          globalThis.ui?.notifications?.warn?.(
            formatDelegatedTurnParkFailure(
              "Could not complete Act Now from Delay through the active GM.",
              delegated.reason,
            ),
          );
        }
        return delegated.plan;
      }
      if (execResult._requiresGm) {
        globalThis.ui?.notifications?.warn?.(
          "An active GM is required to adjust tied or adjacent NPC initiatives.",
        );
        return null;
      }
      return await withCombatTurnParkLock(`exec:${combatKey}`, () => runExecution(false));
    });
  }

  /**
   * PF1e RAW Trigger Readied Action (CRB p. 203): interrupts BEFORE triggering creature while keeping `combat.combatant` unchanged!
   *
   * @param {string} combatantId
   * @param {object} options
   * @returns {Promise<object | null>}
   */
  async triggerReady(combatantId, options = {}) {
    const combatKey = this.id ?? "combat";

    const runExecution = async (allowGmDelegation = true) => {
      const c = this.combatants.get(combatantId);
      const isGm = Boolean(game.user?.isGM);
      if (!c || (!c.isOwner && !isGm) || !isCombatTurnParkLive(this, c.id)) return null;
      const parkFlag = c.getFlag?.("pf1-next", "turnPark") ?? c.flags?.["pf1-next"]?.turnPark;
      if (parkFlag?.kind !== "ready") return null;
      const initialRound = Number(this.round ?? 0);
      if (options?.expectedRound !== undefined && initialRound !== options.expectedRound) return null;
      const activeId = this.combatant?.id ?? null;
      if (options?.expectedActiveCombatantId !== undefined && activeId !== options.expectedActiveCombatantId) {
        return null;
      }
      const plan = computeTriggerReadyPlan(this._toTrackerSnapshot(), c.id);
      if (!plan) return null;

      const tiedUpdates = Array.isArray(plan.tiedNeighborUpdates) ? plan.tiedNeighborUpdates : [];
      const hasUnownedTied = !isGm && tiedUpdates.some((u) => !this.combatants.get(u.combatantId)?.isOwner);
      if (!isGm && hasUnownedTied) {
        return allowGmDelegation ? { _needsGmDelegation: true, _requiresGm: true } : null;
      }
      if (!isGm && allowGmDelegation && hasActiveTurnParkGm(game)) {
        return { _needsGmDelegation: true, _requiresGm: false };
      }
      const initialTurn = this.turn;
      const epochBeforeWrite = Number(this._pf1TurnEpoch ?? 0);
      const priorMoverState = {
        id: c.id,
        initiative: c.initiative,
        hasActed: c.getFlag?.("pf1-next", "hasActed") ?? c.flags?.["pf1-next"]?.hasActed,
        turnPark: { ...parkFlag },
      };
      const priorTiedStates = tiedUpdates
        .map((u) => {
          const n = this.combatants.get(u.combatantId);
          return n ? { id: n.id, initiative: n.initiative } : null;
        })
        .filter(Boolean);
      const plannedTiedMap = new Map(tiedUpdates.map((u) => [u.combatantId, u.newInitiative]));

      const initOverrides = new Map([[c.id, plan.newInitiative]]);
      for (const u of tiedUpdates) initOverrides.set(u.combatantId, u.newInitiative);
      const predictedActiveTurn = predictActiveTurnAfterInitiativeUpdates(this, initOverrides, activeId);
      const readyUpdateOpts = {
        ...(predictedActiveTurn === -1 ? {} : { combatTurn: predictedActiveTurn }),
        turnEvents: false,
        pf1: {
          turnParkCheck: {
            expectedRound: initialRound,
            expectedActiveCombatantId: activeId,
          },
        },
      };
      const writeStatus = await applyTurnParkInitiativeUpdates(this, c, plan.newInitiative, tiedUpdates, readyUpdateOpts);
      if (!writeStatus.committed) {
        if (writeStatus.partial) {
          await rollbackTurnParkInitiativeUpdates(this, priorMoverState, plan.newInitiative, priorTiedStates, plannedTiedMap);
        }
        return null;
      }

      // If an external turn advance committed during the awaited initiative write, roll back mover + tied
      // initiatives and restore that newer turn so Ready is preserved and the newer turn is never overwritten!
      const epochChanged = Number(this._pf1TurnEpoch ?? 0) !== epochBeforeWrite;
      if (epochChanged) {
        await rollbackTurnParkInitiativeUpdates(this, priorMoverState, plan.newInitiative, priorTiedStates, plannedTiedMap);
        await restoreOverwrittenExternalTurn(this);
        globalThis.ui?.notifications?.warn?.("Combat moved on while processing Readied Action; Ready was preserved and turn order was not reverted.");
        return null;
      }

      // Only apply fallback reindex when combat is still on the captured round & unshifted turn index
      // where the readier (or a tied neighbor) slid into the slot; never overwrite an external turn advance!
      const tiedIds = new Set(tiedUpdates.map((u) => u.combatantId));
      const actualActiveTurn = activeId ? (this.turns ?? []).findIndex((t) => t.id === activeId) : -1;
      const canFallbackReindex = isCombatTurnParkLive(this, c.id)
        && Number(this.round ?? 0) === initialRound
        && this.turn === initialTurn
        && (this.combatant?.id === c.id || this.combatant?.id === activeId || tiedIds.has(this.combatant?.id));
      if (canFallbackReindex && actualActiveTurn !== -1 && actualActiveTurn !== this.turn) {
        await this.update({ turn: actualActiveTurn }, { turnEvents: false, pf1: { readyReindex: true } });
      }

      await postTurnParkChatMessage(c, plan.logMessage);
      return plan;
    };

    const execResult = options?._lockHeld
      ? await runExecution()
      : await withCombatTurnParkLock(`exec:${combatKey}`, runExecution);
    if (!execResult || !execResult._needsGmDelegation) {
      return execResult;
    }

    // Route non-GM requests through the active GM's single authoritative `exec:` lock whenever an active GM
    // is connected (or when unowned tied neighbors require GM permission), serialized under a separate `relay:` lock.
    return await withCombatTurnParkLock(`relay:${combatKey}`, async () => {
      const c = this.combatants.get(combatantId);
      if (!c || !c.isOwner || !isCombatTurnParkLive(this, c.id)) return null;
      const parkFlag = c.getFlag?.("pf1-next", "turnPark") ?? c.flags?.["pf1-next"]?.turnPark;
      if (parkFlag?.kind !== "ready") return null;
      const delegated = await requestGmCombatTurnParkAction({
        action: "triggerReady",
        combatId: this.id,
        combatantId: c.id,
        expectedRound: Number(this.round ?? 0),
        expectedActiveCombatantId: this.combatant?.id ?? null,
      });
      if (delegated.delegated) {
        if (!delegated.ok) {
          globalThis.ui?.notifications?.warn?.(
            formatDelegatedTurnParkFailure(
              "Could not trigger Readied action through the active GM.",
              delegated.reason,
            ),
          );
        }
        return delegated.plan;
      }
      if (execResult._requiresGm) {
        globalThis.ui?.notifications?.warn?.(
          "An active GM is required to adjust tied or adjacent NPC initiatives.",
        );
        return null;
      }
      return await withCombatTurnParkLock(`exec:${combatKey}`, () => runExecution(false));
    });
  }

  /**
   * PF1e Ready Action parking (GM or owner, CRB p. 203).
   *
   * @param combatantId
   * @param triggerText
   */
  async readyCombatant(combatantId, triggerText = "") {
    const c = this.combatants.get(combatantId);
    if (!c || (!c.isOwner && !game.user?.isGM)) return null;
    const entry = this._toTrackerSnapshot().combatants.find((x) => x.id === c.id);
    if (!entry) return null;
    await c.setFlag("pf1-next", "turnPark", buildReadyParkFlag(entry, this.round, triggerText));
    if (this.combatant?.id === c.id) {
      await this.nextTurn();
    }
    return c;
  }

  /**
   * GM-only AFK Hold Turn: defers turn without changing initiative, firing end-of-turn buff expiry, or landing on defeated combatants.
   *
   * @param combatantId
   */
  async holdCombatant(combatantId) {
    if (!game.user?.isGM) return null;
    const c = this.combatants.get(combatantId);
    if (!c) return null;
    const entry = this._toTrackerSnapshot().combatants.find((x) => x.id === c.id);
    if (!entry) return null;
    const isCurrentlyActive = this.combatant?.id === c.id;
    const turnStartAlreadyProcessed = isCurrentlyActive
      || Number(c.getFlag?.("pf1-next", "turnStartProcessedRound") ?? -1) === Number(this.round);
    await c.setFlag("pf1-next", "turnPark", buildAfkHoldParkFlag(entry, this.round, { turnStartAlreadyProcessed }));
    if (isCurrentlyActive) {
      const turns = Array.isArray(this.turns) ? this.turns : [];
      const total = turns.length;
      const skipDefeated = Boolean(this.settings?.skipDefeated ?? true);
      const isRunnable = (comb) => Boolean(comb) && (!skipDefeated || (!comb.isDefeated && !comb.defeated));
      let nextIdx = -1;
      for (let idx = (this.turn ?? 0) + 1; idx < total; idx += 1) {
        if (isRunnable(turns[idx])) {
          nextIdx = idx;
          break;
        }
      }
      if (nextIdx >= 0 && nextIdx < total) {
        const delta = typeof this.getTimeDelta === "function"
          ? this.getTimeDelta(this.round, this.turn, this.round, nextIdx)
          : 0;
        const updateData = { round: this.round, turn: nextIdx };
        const updateOptions = {
          direction: 1,
          worldTime: { delta },
          pf1: { holdPark: true },
        };
        globalThis.Hooks?.callAll?.("combatTurn", this, updateData, updateOptions);
        await this.update(updateData, updateOptions);
      }
      else {
        // Holding the LAST runnable combatant wraps to next round using Foundry v14's exact
        // `worldTime: { delta }` + `combatRound` hook contract while STILL carrying `holdPark: true`!
        let firstIdx = turns.findIndex((t) => isRunnable(t));
        if (firstIdx < 0) firstIdx = 0;
        const nextRound = (this.round ?? 0) + 1;
        const delta = typeof this.getTimeDelta === "function"
          ? this.getTimeDelta(this.round, this.turn, nextRound, firstIdx)
          : (Number(CONFIG?.time?.roundTime ?? 6) || 6);
        const updateData = { round: nextRound, turn: firstIdx };
        const updateOptions = {
          direction: 1,
          worldTime: { delta },
          pf1: { holdPark: true },
        };
        globalThis.Hooks?.callAll?.("combatRound", this, updateData, updateOptions);
        await this.update(updateData, updateOptions);
      }
    }
    return c;
  }

  /**
   * GM-only Run Held Turn: records `resumeAfterHeld` pointer & jumps straight to returning combatant with deferred turn-start only.
   *
   * @param combatantId
   */
  async runHeldTurn(combatantId) {
    if (!game.user?.isGM) return null;
    const c = this.combatants.get(combatantId);
    if (!c) return null;
    const plan = computeRunHeldTurnPlan(this._toTrackerSnapshot(), c.id);
    if (!plan) return null;
    if (plan.resumeAfterHeld && typeof this.setFlag === "function") {
      await this.setFlag("pf1-next", "resumeAfterHeld", plan.resumeAfterHeld);
    }
    await c.unsetFlag("pf1-next", "turnPark");
    const targetIdx = (this.turns ?? []).findIndex((t) => t.id === c.id);
    if (targetIdx !== -1) {
      await this.update(
        { turn: targetIdx },
        { pf1: { heldTurnRun: true, runDeferredTurnStart: plan.runDeferredTurnStart } },
      );
    }
    return plan;
  }
}
