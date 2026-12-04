/**
 * TODO: Remove this
 *
 * @internal
 */
export class AttackInstance {
  /** @type {string} */
  label;

  /**
   * Total bonus, when resolved
   *
   * @type {number | void}
   */
  bonus;

  /** @type {Array<{value?:number,formula:string,result?:number,flavor?:string}>} */
  bonuses;

  /**
   * Special attack type
   *
   * @type {pf1.components.AttackType}
   */
  type;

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

  /**
   * Ammo used
   *
   * @type {pf1.components.AttackAmmo | null}
   */
  ammo = null;

  /** @type {number | null} */
  chargeCost = null;

  /** @type {pf1.components.ChatAttack | null} */
  chatAttack = null;

  index = null;

  /**
   * Index in the action's manual attack array.
   *
   * @type {number | null}
   */
  manualIndex = null;

  /** @type {pf1.components.AttackSelection} */
  selectionId;

  /**
   * Roll data overrides specific to this attack
   *
   * Usually includes `attackCount`, `attackSetCount`, and `formulaicAttack`
   *
   * @type {object | void}
   */
  rollData;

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
        bonus.value = pf1.utils.formula.combineFlavor(String(bonus.result), bonus.flavor);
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
   * @deprecated - In favor of {@link bonuses} and {@link activeBonuses}. To be removed with PF1 v13.
   * @category Deprecated
   * @type {string}
   */
  get attackBonus() {
    foundry.utils.logCompatibilityWarning(
      "AttackInstance#attackBonus is deprecated in favor of AttackInstance#bonuses and AttackInstance#activeBonuses",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    // Attempt to return what old code expected
    if (this.bonuses.length === 0) return "";
    if (this.bonuses.length > 1) return `(${this.activeBonuses.join(" + ")})`;
    return this.activeBonuses.at(-1);
  }

  /**
   * @deprecated - Use `bonus` instead.
   */
  set attackBonusTotal(v) {
    foundry.utils.logCompatibilityWarning(
      "AttackInstance#attackBonusTotal is deprecated in favor of AttackInstance#bonus",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    this.bonus = v;
  }

  /**
   * @deprecated - Use `bonus` instead.
   */
  get attackBonusTotal() {
    foundry.utils.logCompatibilityWarning(
      "AttackInstance#attackBonusTotal is deprecated in favor of AttackInstance#bonus",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.bonus;
  }

  get hasAttack() {
    return this.type !== "manyshot";
  }

  get selectable() {
    return this.hasAttack;
  }
}
