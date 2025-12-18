import { ActorPF } from "./actor-pf.mjs";
import { applyChanges } from "./utils/apply-changes.mjs";

export class ActorHauntPF extends ActorPF {
  prepareBaseData() {
    super.prepareBaseData();

    this.system.attributes ??= {};
    this.system.attributes.attack ??= { general: 0, shared: 0 };

    // Handle Health
    this.system.attributes.hp.max = this.system.attributes.hp.base;
  }

  /**
   * @hidden
   * @override
   */
  // eslint-disable-next-line unicorn/no-object-as-default-parameter
  getRollData(options = { refresh: false, cache: true }) {
    const cache = this._rollData?.deref();

    // Return cached data, if applicable
    const skipRefresh = !options.refresh && cache && options.cache;

    const result = { ...(skipRefresh ? cache : pf1.utils.deepClone(this.system)) };

    pf1.utils.rollData.addStatic(result);

    // Clear certain fields if not refreshing
    if (skipRefresh) {
      for (const key of pf1.config.temporaryRollDataFields.actor) {
        delete result[key];
      }
    }

    /* ----------------------------- */
    /* Always add the following data
    /* ----------------------------- */

    // Add combat round, if in combat
    if (game.combats?.viewed) {
      result.combat = {
        round: game.combat.round || 0,
      };
    }

    // Alignment
    result.alignment = pf1.utils.Alignment.parse(this.system.details?.alignment);

    // Caster Level
    result.cl = result.details.cl;

    // Aura strength
    result.auraStrength = this.auraStrength;

    // Return cached data, if applicable
    if (skipRefresh) return result;

    /* ----------------------------- */
    /* Set the following data on a refresh
    /* ----------------------------- */

    // Spoof size as Medium instead of letting it fail to Fine
    result.size = 4;

    // Add item dictionary flags
    result.dFlags = this.itemFlags?.dictionary ?? {};

    // Add range info
    result.range = pf1.documents.actor.ActorPF.getReach(this.system.traits.size, this.system.traits.stature);

    // Wound Threshold isn't applicable
    result.attributes.woundThresholds = { level: 0 };

    // Haunts don't have ACP
    result.attributes.acp = { attackPenalty: 0 };

    // Call hook
    if (Hooks.events.pf1GetRollData?.length > 0) Hooks.callAll("pf1GetRollData", this, result);

    this._rollData = new WeakRef(result);
    return result;
  }

  /**
   * Aura strength as number from 0 to 4.
   *
   * @see {@link pf1.config.auraStrengths}
   *
   * @type {number}
   */
  get auraStrength() {
    const cl = this.system.details.cl || 0;
    if (cl < 1) {
      return 0;
    } else if (cl < 6) {
      return 1;
    } else if (cl < 12) {
      return 2;
    } else if (cl < 21) {
      return 3;
    }
    return 4;
  }

  /** @inheritDoc */
  getInitiativeOptions() {
    return {
      check: false,
    };
  }

  /**
   * Haunts do not adjust size automatically
   *
   * @override
   */
  async _updateTokenSize() {}
}
