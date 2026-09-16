/**
 * Slug field.
 *
 * Validates the field contents are in form of a slug.
 *
 * @hideconstructor
 */
export class SlugField extends foundry.data.fields.StringField {
  constructor(options = {}, context) {
    if (options.choices) throw new Error("choices is not valid option for SlugField");
    super(options, context);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static get _defaults() {
    const options = super._defaults;
    options.camelCase = false;
    options.allowUpperCase = false;
    return options;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _validateType(value) {
    super._validateType(value);

    if (typeof value !== "string") return;

    const slug = this.conform(value);
    if (slug !== value) {
      throw new Error(`"${value}" is not valid slug (sanitation resulted in "${slug})"`);
    }
  }

  /**
   * Conform given value to field configuration
   *
   * @param {string} value
   * @returns {string} - Slug
   */
  conform(value) {
    const { camelCase, allowUpperCase } = this;
    return pf1.utils.createTag(value, { camelCase, allowUpperCase });
  }
}
