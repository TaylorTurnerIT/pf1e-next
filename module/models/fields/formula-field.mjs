/**
 * Formula Field
 *
 * @hideconstructor
 */
export class FormulaField extends foundry.data.fields.StringField {
  constructor(options = {}, context) {
    if (options.choices) throw new Error("choices is not valid option for FormulaField");
    super(options, context);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static get _defaults() {
    return Object.assign(super._defaults, { required: false, blank: true, initial: undefined });
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} config
   * @returns {HTMLInputElement}
   */
  _toInput(config) {
    /** @type {HTMLInputElement} */
    const input = super._toInput(config);

    input.classList.add("formula");

    /** @type {string | undefined} */
    const formula = config?.value;
    if (formula) {
      try {
        const r = Roll.create(formula);
        r.evaluateSync({ strict: false });
      }
      catch (err) {
        console.warn(err.message, { path: config.name, formula });
        input.classList.add("error");
      }
    }

    return input;
  }
}
