/**
 * Generate fields for DR/ER usage
 *
 * @internal
 * @param {boolean} dr
 * @returns {foundry.data.fields.SchemaField}
 */
export function resistances(dr = true) {
  const { fields } = foundry.data;

  return {
    dr: new fields.ArrayField(resistance(true), { required: false }),
    eres: new fields.ArrayField(resistance(false), { required: false }),
  };
}

/**
 * Called by {@link resistances}
 *
 * @internal
 * @param {boolean} dr
 * @returns {foundry.data.fields.SchemaField}
 */
function resistance(dr = true) {
  const { fields } = foundry.data;

  const typeArrayOptions = {};
  if (!dr) typeArrayOptions.max = 1;

  const schema = {
    types: new fields.SetField(new fields.StringField({ blank: false, required: true }), typeArrayOptions),
    formula: new pf1.models.fields.FormulaField(),
  };

  if (dr) {
    schema.operator = new fields.StringField({ choices: ["or", "and"], initial: "or", required: false });
  }

  return new fields.SchemaField(schema);
}
