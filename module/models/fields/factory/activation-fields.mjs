/**
 * @typedef {import("./fields.d.ts").Activation} Activation
 */

/**
 * Generate fields for activation.
 *
 * @param {foundry.data.fields.SchemaField["options"]} [options] - Options for the SchemaField
 * @returns {{activation: Activation}}
 */
export function activation(options = {}) {
  const { fields } = foundry.data;
  const optional = { required: false, initial: undefined };

  return {
    activation: new fields.SchemaField(
      {
        cost: new fields.NumberField({ ...optional, nullable: true, min: 1, integer: true }),
        type: new fields.StringField({ initial: "nonaction" }), // pf1.config.abilityActivationTypes
        unchained: new fields.SchemaField({
          cost: new fields.NumberField({ ...optional, nullable: true, min: 1, integer: true }),
          type: new fields.StringField({ initial: "nonaction" }), // pf1.config.abilityActivationTypes
        }),
      },
      { ...options },
    ),
  };
}
