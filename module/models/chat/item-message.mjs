import { BaseMessageModel } from "./base-message.mjs";

/**
 * Data Model for item cards.
 */
export class ItemMessageModel extends BaseMessageModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      actor: new fields.StringField(), // Actor UUID (is this actually ever different from card speaker?)
      templates: new fields.SetField(new fields.StringField({ required: true })), // Template UUID
      item: new fields.SchemaField({
        id: new fields.StringField(), // Item ID,
        name: new fields.StringField(),
        description: new fields.HTMLField(),
        identified: new fields.BooleanField({ initial: true }),
      }),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    if (typeof source.item === "string") {
      source.item = { id: source.item };
    }

    if (source.template) {
      source.templates ??= [source.template];
    }

    return super.migrateData(source, ...args);
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (!source.actor) delete source.actor;
    if (!source.template) delete source.template;

    if (source.item) {
      if (!source.item.id) delete source.item.id;
      if (source.item.identified) delete source.item.identified;
      if (!source.item.description) delete source.item.description;
      if (!source.item.name) delete source.item.name;

      if (foundry.utils.isEmpty(source.item)) delete source.item;
    }

    super.pruneData(source);
  }
}
