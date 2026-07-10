/**
 * Combatant extension.
 *
 * @hideconstructor
 */
export class CombatantPF extends Combatant {
  /**
   * Combat tracker resource update.
   *
   * Required to deal with 0 values disappearing with core implementation
   *
   * @override
   * @hidden
   * @category Foundry API
   * @returns {*} Resource value.
   *
   * Synchronized with Foundry 13.351
   */
  updateResource() {
    if (!this.actor || !this.combat) {
      this.resource = null;
    }
    else {
      this.resource = foundry.utils.getProperty(this.actor.system, this.parent.settings.resource) ?? null;
    }
    return this.resource;
  }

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
