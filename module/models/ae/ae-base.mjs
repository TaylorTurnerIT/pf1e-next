/**
 * Base model for Active Effects
 *
 * Active Effect type: `base` (the default when unspecified)
 */
export class AEBaseModel extends foundry.data.ActiveEffectTypeDataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const schema = {
      ...super.defineSchema(),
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

    return schema;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} data - Creation data
   * @param {object} context - Creation context
   * @param {User} user - Triggering user
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    // Record current initiative
    // But only if the current actor is in combat
    const actor = this.parent.actor;
    const combat = actor?.getCombatants()[0]?.combat;
    if (combat) {
      // Set flag only if it doesn't exist in the data already
      const init = this.initiative ?? data.system?.initiative;
      if (init === undefined) {
        this.updateSource({ initiative: combat.initiative });
      }
    }
  }

  /**
   * Retrieve parent item
   *
   * @type {pf1.documents.ItemPF | null}
   */
  get item() {
    const doc = this.parent?.parent;
    if (doc instanceof Item) return doc;
    return null;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  get isSuppressed() {
    const item = this.parent.parent;
    if (item instanceof pf1.documents.ItemPF) return item.isActive === false;
  }
}
