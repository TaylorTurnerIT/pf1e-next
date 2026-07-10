/**
 * Main and Subskill common data
 *
 * @hideconstructor
 */
export class SkillData extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    const optional = { required: false, initial: undefined };

    return {
      ability: new fields.StringField({ ...optional, blank: true }),
      rt: new fields.BooleanField({ ...optional }),
      acp: new fields.BooleanField({ ...optional }),
      rank: new fields.NumberField({ min: 0, integer: true, required: false, initial: 0 }),
      // Custom skill fields
      name: new fields.StringField({ ...optional }),
      journal: new fields.DocumentUUIDField({ ...optional }),
    };
  }
}

/**
 * Skill entry data model
 *
 * @hideconstructor
 */
export class SkillModel extends SkillData {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    const optional = { required: false, initial: undefined };

    return {
      ...super.defineSchema(),
      subSkills: new fields.TypedObjectField(
        new fields.EmbeddedDataField(SkillData),
        {
          ...optional,
          validateKey: (key) => {
            if (!/^[a-z][a-z0-9]+$/i.test(key)) {
              throw new Error("Skill ID can only have alphanumeric symbols.");
            }
          },
        },
        { ...optional },
      ),
    };
  }
}
