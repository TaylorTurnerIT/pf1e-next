/**
 * Context Note
 *
 * @hideconstructor
 * @extends foundry.abstract.DataModel<ContextNoteData>
 */
export class ContextNote extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      text: new fields.StringField({ initial: undefined, nullable: false, blank: true }),
      target: new fields.StringField({ initial: undefined, nullable: false, blank: true }),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source) {
    // Tuple to object
    // Since ???
    if (Array.isArray(source)) {
      source = { text: source[0], target: source[1], subTarget: source[2] };
    }

    if (source.subTarget) {
      // Transfer a special tuple format target
      if (source.target === "spell" && source.subTarget === "effect") {
        source.target = "spellEffect";
      }
      // Otherwise transfer subtarget to target
      else {
        source.target = source.subTarget;
      }
    }

    if (source.target) {
      // Replace targets with .subSkills. for ones without
      // @since PF1 v10
      if (/^skill\..+\.subSkills\..+$/.test(source.target)) {
        source.target = source.target.replace(".subSkills.", ".");
      }
    }

    return super.migrateData(source);
  }
}
