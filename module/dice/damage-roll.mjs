import { RollPF } from "./roll.mjs";

/**
 * A specialized Roll class which is used to evaluate damage rolls.
 * Provides additional utility getters for data relevant to damage rolls (e.g. damage type).
 *
 * @hideconstructor
 */
export class DamageRoll extends RollPF {
  /**
   * @param {string} formula - The formula to parse.
   * @param {object} data - The data object against which to parse attributes within the formula.
   * @param {object} options - Additional options which customize the created Roll instance.
   */
  constructor(formula, data, options = {}) {
    super(formula, data, options);

    this.options.damageType ??= ["untyped"];
    if (this.options.damageType instanceof Set) this.options.damageType = [...this.options.damageType];

    // Add DSN dice styling based on type
    if (game.dice3d?.isEnabled() && game.dice3d?.constructor.CONFIG().enableFlavorColorset) {
      // FIXME: for now just randomization of the damage type since we cannot handle randomization of multiple damage types
      const rn = foundry.dice.MersenneTwister.random();
      const typeId = this.options.damageType[Math.floor(rn * this.options.damageType.length)];
      const type = pf1.registry.damageTypes.get(typeId);

      if (type?.diceSoNice) {
        this.options.appearance = { ...type.diceSoNice };
      }
    }
  }

  static CHAT_TEMPLATE = "systems/pf1-next/templates/chat/damage-roll.hbs";

  /**
   * Types of damage rolls with regard to their critical status.
   *
   * @type {{NON_CRITICAL: string, NORMAL: string, CRITICAL: string}}
   */
  static TYPES = {
    NORMAL: "normal",
    CRITICAL: "crit",
    NON_CRITICAL: "nonCrit",
  };

  /**
   * The damage type info of this damage roll.
   *
   * Returns damage part model to benefit from its auxiliary functionality.
   *
   * @type {pf1.models.action.DamagePartModel}
   */
  get damageType() {
    return new pf1.models.action.DamagePartModel({ types: this.options.damageType });
  }

  /**
   * The type of this damage roll.
   *
   * @see {@link DamageRoll.TYPES}
   * @type {"normal" | "crit" | "nonCrit"}
   */
  get type() {
    return this.options.type;
  }

  /**
   * Whether this damage roll is for a critical damage instance.
   *
   * @type {boolean}
   */
  get isCritical() {
    return this.type === this.constructor.TYPES.CRITICAL;
  }

  async render({ flavor, template = this.constructor.CHAT_TEMPLATE, isPrivate = false } = {}) {
    if (!this._evaluated) await this.evaluate({ allowInteractive: !isPrivate });

    const isHealing = this.options.healing ?? false;

    const templateData = {
      formula: isPrivate ? "???" : this.formula,
      flavor: isPrivate ? null : (flavor ?? this.options.flavor),
      user: game.user.id,
      details: isPrivate ? "" : await this.getTooltip(),
      get tooltip() {
        return this.details;
      },
      total: isPrivate ? "?" : pf1.utils.limitPrecision(this.total, 2),
      hasDetails: isPrivate ? false : true,
      value: {
        total: this.total * (isHealing ? -1 : 1),
        half: Math.floor(this.total / 2) * (isHealing ? -1 : 1),
      },
      isHealing: this.options.healing,
    };

    return foundry.applications.handlebars.renderTemplate(template, templateData);
  }
}
