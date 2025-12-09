import { BaseMessageModel } from "./base-message.mjs";

/**
 * Data Model for basic check cards.
 */
export class CheckMessageModel extends BaseMessageModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      dc: new fields.NumberField({ initial: undefined, nullable: false, integer: true }),
      journal: new fields.DocumentUUIDField({ initial: undefined }),
    };
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (typeof source.dc !== "number") delete source.dc;
    if (!source.journal) delete source.journal;

    super.pruneData(source);
  }
}
