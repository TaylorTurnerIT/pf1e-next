/**
 * ID field.
 *
 * Validates the field contents are alphanumeric string as expected of document IDs.
 *
 * @hideconstructor
 */
export class IDField extends foundry.data.fields.StringField {
  constructor(options = {}, context) {
    if (options.choices) throw new Error("choices is not valid option for IDField");
    super(options, context);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static get _defaults() {
    const defaults = super._defaults;
    defaults.required = true;
    defaults.nullable = false;
    defaults.blank = false;
    defaults.readonly = true;
    defaults.initial = () => foundry.utils.randomID(16);
    return defaults;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _validateType(value) {
    if (typeof value !== "string") throw new Error(`must be a string, got ${value}`);
    if (!/^[a-z\d_-]+$/i.test(value)) throw new Error(`must be alphanumeric, got ${value}`);
  }
}
