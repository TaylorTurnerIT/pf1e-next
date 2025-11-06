import { BaseCharacterPF } from "./abstract/base-character.mjs";
import { RollPF } from "@dice/roll.mjs";

/**
 * Document type for `character` actor type
 *
 * @deprecated
 */
export class ActorCharacterPF extends BaseCharacterPF {
  /**
   * Amount of experience required to gain next level at specific character level.
   *
   * @example
   * ```js
   * getLevelExp(1); // -> 3000, the XP needed for level 2
   * ```
   *
   * @deprecated - Use .system.getLevelExp() instead
   * @param {number} level - Desired level to level-up.
   * @param {object} [options] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @returns {number} - The XP required for next level.
   * @throws {Error} - If invalid level is provided.
   */
  getLevelExp(level, options) {
    foundry.utils.logCompatibilityWarning(
      "ActorCharacterPF.getLevelExp() is deprecated in favor of CharacterModel.getLevelExp(), e.g. actor.system.getLevelExp()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.getLevelExp(level, options);
  }
}
