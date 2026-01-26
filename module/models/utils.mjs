/**
 * Fix injected data fields
 *
 * @internal
 * @param {foundry.data.fields.SchemaField} parent
 */
export function fixFields(parent) {
  if (!(parent instanceof foundry.data.fields.SchemaField)) throw new Error("Not a SchemaField");

  for (const [key, field] of Object.entries(parent.fields)) {
    if (field.name) continue;

    field.name = key;
    field.parent = parent;
  }
}
