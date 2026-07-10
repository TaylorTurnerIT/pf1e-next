import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { PreparedModel } from "@models/abstract/prepared-model.mjs";

import { FormulaField } from "@datafields/formula-field.mjs";

export class DamagePartModel extends CompactingMixin(PreparedModel) {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      formula: new FormulaField(),
      types: new fields.SetField(new fields.StringField({ blank: false, nullable: false, required: true }), {
        required: false,
        initial: undefined,
      }),
    };
  }

  /** @inheritDoc */
  prepareData() {
    this.types ??= [];
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // Since v9, convert old array format of [formula, types] tuple into object
    if (Array.isArray(source)) {
      const [formula, type] = source;
      source = { formula, type };
    }

    // Since v11, merge standard and custom type IDs into single array.
    if (!source.types && source.type) {
      source.types = source.type?.values ?? [];

      if (typeof source.type?.custom === "string" && source.type.custom.length > 0) {
        source.types.push(source.type.custom.split(";").map((t) => t.trim()));
      }
    }

    return super.migrateData(source, ...args);
  }

  /**
   * Prune data
   *
   * @param {object} source - Damage part data
   */
  static pruneData(source) {
    if (!source.formula) delete source.formula;
    source.types = source.types?.map((t) => t.trim()).filter((t) => !!t);
    if (!source.types?.length) delete source.types;
  }

  /**
   * Parsed types
   *
   * @type {{standard:Set<pf1.registry.DamageType>,custom:Set<string>}}
   */
  get parsed() {
    // TODO: Cache this?

    const result = {
      standard: new Set(),
      custom: new Set(),
      get all() {
        return [...this.standard, ...this.custom];
      },
    };
    for (const type of this.types) {
      const d = pf1.registry.damageTypes.get(type);
      if (d) {
        result.standard.add(d);
      }
      else {
        result.custom.add(type);
      }
    }
    return result;
  }

  /**
   * Parsed names of all types
   *
   * @type {Array<string>}
   */
  get names() {
    return this.parsed.all.map((dt) => dt.name || dt);
  }

  /**
   * Standard types
   *
   * @type {Set<pf1.registry.DamageType>}
   */
  get standard() {
    return this.parsed.standard;
  }

  /**
   * Custom types
   *
   * @type {Set<string>}
   */
  get custom() {
    return this.parsed.custom;
  }
}
