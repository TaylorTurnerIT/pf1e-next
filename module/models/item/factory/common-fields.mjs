const { fields } = foundry.data;

export function actions() {
  return {
    // TODO: Convert to TOF
    actions: new fields.ArrayField(new fields.EmbeddedDataField(pf1.components.ItemAction)),
  };
}
