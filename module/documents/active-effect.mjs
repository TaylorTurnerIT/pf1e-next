import { evaluateNextEffectTurnExpiry } from "../combat-next/foundry-clock-bridge.mjs";

/**
 * Active Effect extension for system properties.
 *
 * @hideconstructor
 */
export class ActiveEffectPF extends foundry.documents.ActiveEffect {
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
   * Has this expired?
   *
   * @param {keyof typeof pf1.config.durationEndEvents} event
   * @param {object} options
   * @param {pf1.documents.CombatPF} [options.combat]
   * @param {number | null} [options.initiative]
   * @param {number} options.worldTime
   * @returns
   */
  isExpired(
    event,
    {
      combat,
      initiative = null,
      worldTime,
      activeActorUuid = null,
      activeCombatantId = null,
      activeTokenId = null,
      departingRound = null,
      round = null,
    } = {},
  ) {
    if (!this.active) return false;

    if (event === "combat" && this.system.end === "combat") return true;

    // PF1e-Next caster-turn-start / target-turn-end expiration (CRB p. 178, Delay/Ready/tie-safe, pre-update snapshot)
    const fallbackActorUuid = event === "turnEnd" ? null : (combat?.combatant?.actor?.uuid ?? null);
    const fallbackCombatantId = event === "turnEnd" ? null : (combat?.combatant?.id ?? null);
    const fallbackTokenId = event === "turnEnd" ? null : (combat?.combatant?.tokenId ?? combat?.combatant?.token?.id ?? null);
    const nextExpired = evaluateNextEffectTurnExpiry(this, {
      event,
      worldTime,
      combat,
      activeActorUuid: activeActorUuid ?? fallbackActorUuid,
      activeCombatantId: activeCombatantId ?? fallbackCombatantId,
      activeTokenId: activeTokenId ?? fallbackTokenId,
      departingRound,
      round,
    });
    if (typeof nextExpired === "boolean") return nextExpired;

    const { seconds } = this.duration;

    // Ignore if no sensible duration exists.
    if (!Number.isFinite(seconds) || seconds < 0) return false;

    // Calculate remaining duration.
    const elapsed = worldTime - this.start.time;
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

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static applyChangeField(targetDoc, change, options) {
    // Convert light distance from imperial to metric
    // TODO: Consider if this is better in prepareBaseData
    if (pf1.utils.getDistanceSystem() === "metric") {
      switch (change.key) {
        case "light.bright":
        case "light.dim":
          if (typeof change.value === "number") {
            // Without copy the below modification is applied multiple times under certain circumstances
            change = { ...change };
            change.value = pf1.utils.convertDistance(change.value, "ft")[0];
          }
          break;
      }
    }

    return super.applyChangeField(targetDoc, change, options);
  }
}
