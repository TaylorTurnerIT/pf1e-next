import { ActorPF } from "./actor-pf.mjs";
import { applyChanges } from "./utils/apply-changes.mjs";

/**
 * @deprecated
 */
export class ActorHauntPF extends ActorPF {
  /**
   * Aura strength as number from 0 to 4.
   *
   * @see {@link pf1.config.auraStrengths}
   *
   * @deprecated
   * @type {number}
   */
  get auraStrength() {
    foundry.utils.logCompatibilityWarning(
      "ActorHauntPF#auraStrength is deprecated in favor of HauntModel#auraStrength",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.auraStrength || 0;
  }
}
