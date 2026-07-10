const { fields } = foundry.data;

export function resource() {
  return {
    uses: new fields.SchemaField(
      {
        value: new fields.NumberField({ min: 0, integer: true, required: false, initial: undefined }),
        per: new fields.StringField({ required: false }),
        cost: new pf1.models.fields.FormulaField(),
        maxFormula: new pf1.models.fields.FormulaField(),
        rechargeFormula: new pf1.models.fields.FormulaField(),
        source: new fields.StringField({ required: false }),
      },
      { required: false, initial: undefined },
    ),
  };
}

export function ammo() {
  return {
    ammo: new fields.SchemaField(
      {
        type: new fields.StringField({ required: false, initial: undefined }),
        default: new fields.DocumentIdField({ required: false, initial: undefined }),
        capacity: new fields.NumberField({ min: 0, integer: true, required: false, initial: undefined }),
        misfire: new fields.NumberField({ min: 0, integer: true, required: false, initial: undefined }),
        explode: new fields.NumberField({ min: 0, integer: true, required: false, initial: undefined }),
      },
      { required: false, initial: undefined },
    ),
  };
}

export function material() {
  return {
    material: new fields.SchemaField(
      {
        base: new fields.SchemaField(
          {
            value: new fields.StringField({ required: false, initial: undefined }),
            custom: new fields.BooleanField({ required: false, initial: undefined }),
          },
          { required: false, initial: undefined },
        ),
        normal: new fields.SchemaField(
          {
            value: new fields.StringField({ required: false, initial: undefined }),
            custom: new fields.BooleanField({ required: false, initial: undefined }),
          },
          { required: false, initial: undefined },
        ),
        addon: new fields.SetField(new fields.StringField({ required: true, blank: false })),
      },
      { required: false, initial: undefined },
    ),
    alignments: new fields.TypeDataField(new fields.BooleanField({ required: false, initial: undefined }), {
      required: false,
      initial: undefined,
    }),
  };
}
