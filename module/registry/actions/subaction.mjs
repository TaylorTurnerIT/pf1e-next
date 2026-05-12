import { RegistryEntry } from "../base-registry.mjs";

/**
 * Subaction data model
 *
 * @experimental
 * @abstract
 * @hideconstructor
 */
export class SubAction extends RegistryEntry {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;
    const optional = { required: false, initial: undefined };

    return {
      ...super.defineSchema(),
      baseDC: new fields.StringField({ ...optional, validate: (value) => Roll.validate(value) }),
      img: new fields.FilePathField({ blank: false, initial: undefined, categories: ["IMAGE"] }),
      journal: new fields.DocumentUUIDField({ ...optional }),
      ...pf1.models.fields.factory.activation({ required: false, initial: undefined }),
    };
  }

  /**
   * Given the current action and the given data it resolves the base DC for this action.
   *
   * @param {Record<string, any>} data - The data for formula resolution.
   * @returns {Roll | undefined} The resolved DC.
   */
  evaluateDC(data = {}) {
    if (!this.baseDC) return;

    const resolvedFormula = Roll.replaceFormulaData(this.baseDC, data);
    return new Roll(resolvedFormula).evaluateSync();
  }

  /**
   * Simple consistent selection ID
   *
   * This may lose accuracy if used in general.
   *
   * @experimental
   * @type {string}
   */
  get selectId() {
    return this.id;
  }
}
