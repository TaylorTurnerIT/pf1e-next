/**
 * TODO: Remove this
 *
 * @internal
 */
export class AttackInstance {
  /** @type {string | null} */
  type;

  /** @type {string} */
  label;

  /** @type {Array<{value:string}>} */
  bonuses = [];

  /**
   * Active Bonus Formulas
   *
   * @returns {Array<{value:string}>}
   */
  get activeBonuses() {
    return this.bonuses.filter((b) => b.value !== null).map((b) => b.value);
  }

  /** @type {boolean} */
  abstract;

  /** @type {pf1.components.AttackAmmo | null} */
  ammo = null;

  /** @type {number} */
  chargeCost = null;

  /** @type {pf1.components.ChatAttack | null} */
  chatAttack = null;

  /** @type {boolean} */
  get hasAmmo() {
    return !!this.ammo;
  }

  constructor(label, { bonuses = [], ammo = null, abstract = false, type = null } = {}) {
    this.label = label;

    this.bonuses = bonuses;

    this.ammo = ammo;
    this.abstract = abstract ?? false;
    this.type = type;

    this._resolveBonuses();
  }

  /**
   * @experimental
   * @internal
   */
  _resolveBonuses() {
    // TODO: Don't merge here yet so later evaluation can do it instead

    for (const bonus of this.bonuses) {
      bonus.result = this._resolveBonus(bonus.formula);
      // Non-zero
      if (bonus.result) {
        bonus.value = pf1.utils.formula.combineFlavor(`${bonus.result}`, bonus.flavor);
      }
      // False (non-deterministic)
      else if (bonus.result === false) {
        bonus.value = pf1.utils.formula.combineFlavor(bonus.formula, bonus.flavor);
      }
      // Zero
      else {
        bonus.value = null;
      }
    }
  }

  /**
   * @experimental
   * @internal
   * @param {string} formula
   * @returns {boolean | number} - Number if deterministic, false otherwise
   */
  _resolveBonus(formula) {
    // Ignore formulas with variables
    const baseFormula = pf1.utils.formula.unflair(formula);
    if (baseFormula.includes("@")) return false;

    const roll = Roll.create(formula);

    // Ignore bonuses with dice
    if (!roll.isDeterministic) return false;

    // Drop anything that resolves to zero
    return roll.evaluateSync().total;
  }

  /**
   * @deprecated
   * @category Deprecated
   * @type {string}
   */
  get attackBonus() {
    foundry.utils.logCompatibilityWarning(
      "AttackInstance#attackBonus is deprecated in favor of AttackInstance#bonuses and AttackInstance#activeBonuses",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    // Attempt to return what old code expected
    if (this.bonuses.length === 0) return "";
    if (this.bonuses.length > 1) return `(${this.activeBonuses.join(" + ")})`;
    return this.activeBonuses.at(-1);
  }

  /* ----- DEPRECATED ----- */

  /**
   * @deprecated
   * @category Deprecated
   * @returns {typeof this.shared.formData}
   */
  get formData() {
    foundry.utils.logCompatibilityWarning("ActionUse#formData is deprecated in favor of ActionUse#shared.formData", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.shared.formData;
  }
}
