import { FormulaField } from "@datafields/formula-field.mjs";

/**
 * Generate fields for DR/ER usage
 *
 * @internal
 * @param {boolean} dr
 * @returns {foundry.data.fields.SchemaField}
 */
export function resistanceFields(dr = true) {
  const { fields } = foundry.data;

  return {
    dr: new fields.ArrayField(resistanceField(true), { required: false }),
    eres: new fields.ArrayField(resistanceField(false), { required: false }),
  };
}

/**
 * Called by {@link resistanceFields}
 *
 * @internal
 * @param {boolean} dr
 */
function resistanceField(dr = true) {
  const { fields } = foundry.data;

  const typeArrayOptions = {};
  if (!dr) typeArrayOptions.max = 1;

  return new fields.SchemaField({
    types: new fields.ArrayField(new fields.StringField({ blank: false }), typeArrayOptions), // TODO: Convert to Set
    formula: new FormulaField(),
  });
}
