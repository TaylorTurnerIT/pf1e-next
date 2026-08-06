/**
 * Combatant extension.
 *
 * @hideconstructor
 */
export class CombatantPF extends Combatant {
  /**
   * Duplicate combatant with added data.
   *
   * @internal
   * @param {object} data - Override data
   * @param {object} context - Creation context
   * @returns {Promise<Combatant>} - Created combatant
   */
  duplicateWithData(data = {}, context = {}) {
    console.debug("PF1 | Duplicating combatant:", this);
    context.parent ??= this.combat;
    return this.constructor.create(foundry.utils.mergeObject(this.toObject(), data), context);
  }
}
