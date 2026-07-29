/**
 * Active Effect extension for system properties.
 *
 * @template Model
 * @extends foundry.documents.ActiveEffect<Model>
 * @hideconstructor
 */
export class ActiveEffectPF extends foundry.documents.ActiveEffect {
  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} data - Creation data
   * @param {object} context - Creation context
   * @param {User} user - Triggering user
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    const actor = this.actor;
    if (!actor) return;

    // Record current initiative
    // But only if the current actor is in combat
    const combat = actor.getCombatants()[0]?.combat;
    if (combat) {
      // Set flag only if it doesn't exist in the data already
      const init = this.system.initiative ?? data.system?.initiative;
      if (init === undefined) {
        this.updateSource({ "system.initiative": combat.initiative });
      }
    }
  }

  /**
   * Parent actor
   *
   * @remarks
   * - Null if no parent exists.
   *
   * @internal
   * @type {pf1.documents.ActorPF | null}
   */
  get actor() {
    const parent = this.parent;
    if (parent instanceof Actor) return parent;
    else return parent?.actor || null;
  }

  /**
   * @remarks BUG: Foundry v11 and older controls visibility through this.
   * @override
   * @hidden
   * @category Foundry API
   * @type {boolean}
   */
  get isTemporary() {
    // Allow overlays to always show, no matter what else
    if (this.statuses.size && this.getFlag("core", "overlay")) return true;

    // Hide everything told to hide
    if (this.getFlag("pf1", "show") === false) return false;

    // Hide buffs if buff hiding option is enabled
    const isTracker = this.isTracker;
    if (isTracker) {
      // Hide based on parent item hide toggle
      if (this.parent?.system?.hideFromToken) return false;
      // Hide based on global setting
      if (game.settings.get("pf1", "hideTokenConditions")) return false;
    }

    return isTracker || super.isTemporary;
  }

  /**
   * Temporary solution until Foundry supports better solution to controlling visibility than isTemporary.
   *
   * @todo Foundry v14: `showIcon`: https://github.com/foundryvtt/foundryvtt/issues/5695
   *
   * @hidden
   * @internal
   * @returns {boolean} - Has duration
   */
  get _hasDuration() {
    const duration = this.duration.seconds ?? (this.duration.rounds || this.duration.turns);
    // Allow zero for single-turn duration effects to register correctly.
    return Number.isFinite(duration) && duration >= 0;
  }

  /**
   * Initiative counter
   *
   * Present only if the AE was started during combat
   *
   * @type {number | void}
   */
  get initiative() {
    return this.system.initiative;
  }

  /**
   * Tracking a buff
   *
   * @remarks
   * - There should be only one tracker per item.
   *
   * @internal
   * @type {boolean}
   */
  get isTracker() {
    return this.system.isTracker ?? false;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  get isSuppressed() {
    if (this.parent instanceof Item) return this.parent.isActive === false;
    return false;
  }

  /**
   * Has this expired?
   *
   * @param {keyof typeof pf1.config.durationEndEvents} event
   * @param {object} options
   * @param {pf1.documents.CombatPF} [options.combat]
   * @param {number | null} [options.initiative]
   * @param {number} options.worldTime
   * @returns
   */
  isExpired(event, { combat, initiative = null, worldTime } = {}) {
    if (!this.active) return false;

    if (event === "combat" && this.system.end === "combat") return true;

    const { seconds, startTime } = this.duration;

    // Ignore if no sensible duration exists.
    if (!Number.isFinite(seconds) || seconds < 0) return false;

    // Calculate remaining duration.
    const elapsed = worldTime - (startTime ?? 0);
    const remaining = seconds - elapsed;

    // Time still remaining
    if (remaining > 0) return false;

    const endTiming = this.system.end || "turnStart";

    switch (endTiming) {
      // Initiative based ending
      case "initiative":
        if (initiative !== null) {
          return initiative <= this.system.initiative;
        }
        // Anything not on initiative expires if they have negative time remaining
        return remaining < 0;
      // End on turn end, but we're not quite there yet
      case "turnEnd":
        if (remaining === 0 && event !== "turnEnd") return false;
        break;
      // End on turn start, but we're not there yet
      default: // "turnStart" and anything else
        if (remaining === 0 && !["turnStart", "turnEnd", "time"].includes(event)) return false;
        break;
    }

    // Otherwise end when time is out
    return remaining <= 0;
  }
}
