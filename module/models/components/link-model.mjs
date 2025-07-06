import { CompactingMixin } from "../mixins/compacting-mixin.mjs";

export class LinkModel extends CompactingMixin(foundry.abstract.DataModel) {
  static defineSchema() {
    const { fields } = foundry.data;

    return {
      name: new fields.StringField(),
      uuid: new fields.StringField(),
      level: new fields.NumberField({ integer: true }),
    };
  }

  /** @inheritDoc */
  static pruneData(data) {
    if (!data.name) delete data.name;
    if (!data.level) delete data.level;
  }
}
