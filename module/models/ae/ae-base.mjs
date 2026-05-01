/**
 * Base model for Active Effects
 *
 * Active Effect type: `base` (the default when unspecified)
 */
export class AEBaseModel extends foundry.abstract.TypeDataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const schema = {
      // End timing
      end: new fields.StringField({
        required: false,
        blank: false,
        choices: () => ({ ...pf1.config.durationEndEvents, combat: pf1.config.effectDurations.combat }),
        label: "PF1.DurationEndTiming",
      }),
      // Initiative this AE was started on
      initiative: new fields.NumberField({
        required: false,
        initial: undefined, // HACK: Without unlinked actors start erroring about nulls
        nullable: false,
        label: "PF1.Initiative.Label",
      }),
      // Arbitrary level
      level: new fields.NumberField({
        required: false,
        initial: undefined, // HACK: Without unlinked actors start erroring about nulls
        integer: true,
        nullable: false,
        label: "PF1.Level",
      }),
    };

    // Foundry v14 requires AE changes are in system data
    if (game.release.generation >= 14) {
      schema.changes = foundry.data.ActiveEffectTypeDataModel.defineSchema().changes;
    }

    return schema;
  }

  /**
   * Retrieve parent item
   *
   * @type {pf1.documents.item.ItemPF | null}
   */
  get item() {
    const doc = this.parent?.parent;
    if (doc instanceof Item) return doc;
    return null;
  }
}
