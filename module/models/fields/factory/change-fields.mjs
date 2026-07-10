export function changes() {
  const { fields } = foundry.data;

  return {
    // Changes tab
    changes: new fields.TypedObjectField(new fields.EmbeddedDataField(pf1.models.components.Change), {
      required: false,
    }),
    changeFlags: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }),
    contextNotes: new fields.TypedObjectField(new fields.EmbeddedDataField(pf1.models.components.ContextNote), {
      required: false,
    }),

    // Proficiencies
    classSkills: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }),
    languages: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }),
    weaponProf: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }),
    armorProf: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }),

    // Transformations
    creatureTypes: new fields.SetField(new fields.StringField({ required: true }), { required: false }),
    creatureSubtypes: new fields.SetField(new fields.StringField({ required: true }), { required: false }),

    // Alignment
    alignmentChange: new fields.SchemaField(
      {
        type: new fields.StringField({ choices: ["absolute", "relative"], required: false }),
        value: new fields.StringField({
          choices: ["l", "c", "g", "e", "lg", "ng", "cg", "ln", "tn", "cn", "le", "ne", "ce"],
          required: false,
        }),
        step: new fields.NumberField({ min: 1, max: 2, required: false }),
      },
      { required: false, nullable: true },
    ),

    // ER/DR
    ...pf1.models.fields.factory.resistances(),
    di: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }), // damage immunities
    dv: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }), // damage vulnerabilities
    ci: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }), // condition & effect immunities
  };
}
