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
    } else {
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

  /**
   * Get unevaluated initiative roll instance.
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {string} [formula] Initiative formula override
   * @param {string} [d20=null] D20 override. Non-standard option.
   * @param {number} [bonus=null] Bonus to initiative. Non-standard option.
   * @returns {pf1.dice.D20RollPF} Initiative roll instance
   *
   * Synchronized with Foundry VTT 12.331
   */
  getInitiativeRoll(formula, d20 = null, bonus = null) {
    const options = this.actor?.getInitiativeOptions() ?? {};

    formula ||= this._getInitiativeFormula(d20);
    const rollData = this.actor?.getRollData() || {};
    if (bonus) {
      rollData.bonus = bonus;
      formula += " + @bonus";
    }

    return new pf1.dice.D20RollPF(formula, rollData, options);
  }

  /**
   * Override the default Initiative formula to customize special behaviors of the game system.
   *
   * Apply tiebreaker if desired
   *
   * See Combat._getInitiativeFormula for more detail.
   *
   * @todo Build proper formula
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {string} [d20=pf1.dice.D20RollPF.standardRoll] Default check roll
   * @returns {string} Initiative formula
   *
   * Synchronized with Foundry 12.331
   */
  _getInitiativeFormula(d20) {
    const defaultParts = [];

    const options = this.actor?.getInitiativeOptions() ?? {};
    if (options.check !== false) {
      defaultParts.push(d20 || pf1.dice.D20RollPF.standardRoll);
    }
    defaultParts.push(`@attributes.init.total[${game.i18n.localize("PF1.Initiative.Label")}]`);

    const actor = this.actor;
    if (actor && game.settings.get("pf1", "initiativeTiebreaker")) {
      defaultParts.push(`(@attributes.init.total / 100)[${game.i18n.localize("PF1.Tiebreaker")}]`);
    }

    /** @type {string[]} */
    const parts = CONFIG.Combat.initiative.formula ? CONFIG.Combat.initiative.formula.split(/\s*\+\s*/) : defaultParts;
    if (!actor) return parts[0] || "0";

    return parts.filterJoin(" + ");
  }
}
