import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

import { FormulaField } from "@datafields/formula-field.mjs";

/**
 * Manual Extra Attack data model
 */
export class ExtraAttackModel extends CompactingMixin(foundry.abstract.DataModel) {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      name: new fields.StringField(),
      formula: new FormulaField(),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // Convert very old tuple format
    if (Array.isArray(source)) {
      const [formula, name] = source;
      source = { formula, name };
    }

    return super.migrateData(source, ...args);
  }

  /**
   * @override
   * @hidden
   */
  static pruneData(data) {
    if (!data.formula) delete data.formula;
    if (!data.name) delete data.name;
  }
}
