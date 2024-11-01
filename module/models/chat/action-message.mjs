import { ItemMessageModel } from "./item-message.mjs";

/**
 * Data Model for action cards.
 */
export class ActionMessageModel extends ItemMessageModel {
  static defineSchema() {
    const fields = foundry.data.fields;
    const nonEmpty = { initial: undefined, blank: false, nullable: false }; // Either undefined or something, not something but nothing

    return {
      ...super.defineSchema(),
      config: new fields.SchemaField({
        critMult: new fields.NumberField({ initial: undefined, min: 1, step: 1, integer: true }),
      }),
      rolls: new fields.ObjectField(),
      targets: new fields.ArrayField(new fields.StringField({ ...nonEmpty })),
      action: new fields.SchemaField({
        id: new fields.StringField(), // Action ID
        name: new fields.StringField(),
        description: new fields.HTMLField(),
      }),
    };
  }

  static migrateData(source) {
    if (typeof source.action === "string") {
      source.action = { id: source.action };
    }

    return super.migrateData(source);
  }

  static pruneData(data) {
    super.pruneData(data);

    if (!data.rolls?.length) delete data.rolls;
    if (!data.targets?.length) delete data.targets;

    if (data.action) {
      if (!data.action.id) delete data.action.id;
      if (!data.action.description) delete data.action.description;
      if (!data.action.name) delete data.action.name;

      if (foundry.utils.isEmpty(data.action)) delete data.action;
    }
  }
}
