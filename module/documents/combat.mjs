import { processActorCombatTurnEnd, processActorCombatTurnStart } from "../combat-next/foundry-clock-bridge.mjs";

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
   * @override
   * @hidden
   * @param {object} changed - Update data
   * @param {options} context - Context options
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    if ("turn" in changed || "round" in changed) {
      context.pf1 ??= {};
      // Cache current world time in case it is repeatedly updated
      context.pf1.worldTime = game.time.worldTime;

      this._onNewTurn(changed, context, userId);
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

    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    if ("turn" in changed || "round" in changed) {
      // Record origin turn and round
      context.pf1 ??= {};
      context.pf1.from = { turn: this.turn, round: this.round };
    }
  }

  /**
   * New turn handling.
   *
   * @internal
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  async _onNewTurn(changed, context, userId) {
    if (!this._isForwardTime(changed, context)) return;

    if (context.pf1?.from) {
      const skipped = this._detectSkippedTurns(context.pf1.from, context);
      await this._handleSkippedTurns(skipped, context);

      const previous = this.turns.at(this.turn - 1);
      if (!skipped.has(previous)) await this._processEndTurn(context.pf1?.from, context);
    }

    await this._processTurnStart(changed, context, userId);

    await this._processInitiative(context);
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
    if (skipped.size === 0) return;
    if (!game.user.isActiveGM) return;

    const currentTurn = this.turn;
    const event = "turnEnd";

    const { worldTime } = context.pf1;

    const promises = [];

    // Expire effects for skipped combatants
    for (const combatant of skipped) {
      const actor = combatant.actor;
      if (!actor) continue;

      // Adjust expiration time for those who come after in initiative (their expiration was for previous round)
      const turn = this.turns.indexOf(combatant);
      const timeOffset = turn > currentTurn ? -CONFIG.time.roundTime : 0;

      const p = actor.expireActiveEffects({ timeOffset, worldTime, combat: this, event });
      promises.push(p);
    }

    await Promise.all(promises);
    console.debug("PF1 | Handled", skipped.size, "skipped combatants(s)");
  }

  /**
   * Handle end of turn
   *
   * @internal
   * @param {object} originTime - Origin time frame
   * @param {number} originTime.turn - Turn that ended
   * @param {number} originTime.round - Round on which the turn ended
   * @param {object} context - Context
   */
  async _processEndTurn({ turn, round } = {}, context = {}) {
    const previous = this.turns.at(turn);
    const actor = previous?.actor;
    if (!actor) return;

    const worldTime = context.pf1?.worldTime ?? game.time?.worldTime ?? 0;

    if (game.user?.isActiveGM) {
      try {
        await processActorCombatTurnEnd(actor, { combat: this, worldTime, gameObj: game, ChatMessageClass: ChatMessage });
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
    const actor = this.combatant?.actor;
    if (!actor) return;

    const worldTime = context.pf1?.worldTime ?? game.time?.worldTime ?? 0;

    if (game.user?.isActiveGM) {
      try {
        await processActorCombatTurnStart(actor, {
          combat: this,
          worldTime,
          gameObj: game,
          canvasObj: canvas,
          ChatMessageClass: ChatMessage,
        });
      }
      catch (error) {
        console.error(error, actor);
      }
    }

    // Attempt to perform expiration on owning active user
    const owner = actor.activeOwner;
    if (!owner?.isSelf) return;

    try {
      await actor.expireActiveEffects({
        combat: this,
        worldTime,
        event: "turnStart",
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

    if (game.user.id !== userId) return;

    // Remove End of combat effects
    const actors = new Set(this.combatants.map((c) => c.actor).filter(Boolean));
    for (const actor of actors) {
      actor.expireActiveEffects({ combat: this, event: "combat" });
    }

    // Show experience distributor after combat
    if (!this.started) return;
    const xpCfg = game.settings.get("pf1", "experienceConfig");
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
}
