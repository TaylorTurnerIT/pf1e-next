import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { FormulaField } from "../../fields/formula-field.mjs";

/**
 * Per-spell level configuration
 */
export class SpellLevelModel extends CompactingMixin(foundry.abstract.DataModel) {
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      value: new fields.NumberField({ min: 0, integer: true }),
      max: new fields.NumberField({ min: 0, integer: true }),
      casts: new fields.NumberField({
        min: 0,
        initial: undefined,
        required: false,
        integer: true,
        nullable: true,
      }),
      prepared: new fields.NumberField({
        min: 0,
        initial: undefined,
        required: false,
        integer: true,
        nullable: true,
      }),
      // Custom offset for how many casts this level has
      castsOffset: new FormulaField(),
      // Custom offset for per-level preparation
      preparedOffset: new FormulaField(),
    };
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.value === undefined) delete source.value;
    if (source.max === undefined) delete source.max;

    if (source.casts === undefined) delete source.casts;
    if (!source.castsOffset) delete source.castsOffset;

    if (source.prepared === undefined) delete source.prepared;
    if (!source.preparedOffset) delete source.preparedOffset;
  }
}
