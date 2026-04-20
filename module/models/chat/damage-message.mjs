import { BaseMessageModel } from "./base-message.mjs";

/**
 * Data Model for basic damage cards.
 */
export class DamageMessageModel extends BaseMessageModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      types: new fields.SetField(new fields.StringField({ blank: false })),
      healing: new fields.BooleanField({ initial: false }),
    };
  }
}
