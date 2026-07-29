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
      text: new fields.HTMLField({ initial: undefined, nullable: false, blank: true }),
      target: new fields.StringField({ initial: undefined, nullable: false, blank: true }),
    };
  }

  /**
   * @override
   * @hidden
   * @param {ContextNoteData} source
   */
  static migrateData(source, ...args) {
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

    return super.migrateData(source, ...args);
  }

  /**
   * Is this context note functional?
   *
   * Does note test for valid target, only that target is defined and that the note actually has content.
   *
   * @type {boolean}
   */
  get isActive() {
    return this.target?.length && this.text?.length;
  }

  /**
   * Parent document
   *
   * @category Document
   * @type {pf1.documents.ItemPF | void}
   */
  get document() {
    const parent = this.parent;
    if (parent instanceof foundry.abstract.TypeDataModel) return parent.parent;
    return parent;
  }
}
