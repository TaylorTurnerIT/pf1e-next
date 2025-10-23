const { fields } = foundry.data;

export function actions() {
  return {
    // TODO: Convert to TOF
    actions: new fields.ArrayField(new fields.EmbeddedDataField(pf1.components.ItemAction), { required: false }),
  };
}

export function notes() {
  // TODO: Convert to notes.effect and notes.footer
  return {
    effectNotes: new fields.ArrayField(new fields.HTMLField({ required: false, initial: undefined }), {
      required: false,
      initial: undefined,
    }),
    attackNotes: new fields.ArrayField(new fields.HTMLField({ required: false, initial: undefined }), {
      required: false,
      initial: undefined,
    }),
  };
}

export function resource() {
  return {
    uses: new fields.SchemaField(
      {
        value: new fields.NumberField({ min: 0, integer: true, required: false, initial: undefined }),
        per: new fields.StringField({ required: false }),
        autoDeductChargesCost: new pf1.models.fields.FormulaField(),
        maxFormula: new pf1.models.fields.FormulaField(),
        rechargeFormula: new pf1.models.fields.FormulaField(),
        source: new fields.StringField({ required: false }),
      },
      { required: false, initial: undefined }
    ),
  };
}
