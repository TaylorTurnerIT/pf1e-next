import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

export class LinkModel extends CompactingMixin(foundry.abstract.DataModel) {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    return {
      name: new fields.StringField(),
      uuid: new fields.StringField(),
      level: new fields.NumberField({ integer: true }),
    };
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    if (!source) return;

    // @since Jan 2023
    if (source.dataType === "world") {
      // Reconstruct world item UUID
      source.uuid = source.id.replace(/^world\./, "Item.");
    } else if (source.dataType === "compendium") {
      // Reconstruct compendium UUID
      source.uuid = `Compendium.${source.id}`;
    }
    // Assume relative link to item
    if (source.id) {
      source.uuid ||= `.Item.${source.id}`;
    }

    // Moved content
    const moved = pf1.migrations.moved[source.uuid];
    if (moved) source.uuid = moved;

    return super.migrateData(source);
  }

  /** @inheritDoc */
  static pruneData(data) {
    if (!data.name) delete data.name;
    if (!data.level) delete data.level;
  }
}
