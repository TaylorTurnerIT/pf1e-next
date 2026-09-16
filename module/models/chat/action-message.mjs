import { ItemMessageModel } from "./item-message.mjs";

/**
 * Data Model for action cards.
 */
export class ActionMessageModel extends ItemMessageModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;
    const nonEmpty = { initial: undefined, blank: false, nullable: false }; // Either undefined or something, not something but nothing

    return {
      ...super.defineSchema(),
      config: new fields.SchemaField({
        critMult: new fields.NumberField({ initial: undefined, min: 1, step: 1, integer: true }),
        nonlethal: new fields.BooleanField({ initial: false, required: false }),
        cl: new fields.NumberField({ initial: undefined, required: false, integer: true, min: 0 }),
        sl: new fields.NumberField({ initial: undefined, required: false, integer: true, min: 0 }),
        material: new fields.SetField(new fields.StringField({ required: true, blank: false })),
      }),
      rolls: new fields.ObjectField(),
      targets: new fields.ArrayField(new fields.StringField({ ...nonEmpty })),
      // Array rather than keyed by UUID: UUIDs contain dots, which break flatten/expand.
      targetProblems: new fields.ArrayField(
        new fields.SchemaField({
          uuid: new fields.StringField({ ...nonEmpty, required: true }),
          type: new fields.StringField({ ...nonEmpty, required: true }),
          distance: new fields.NumberField({ initial: undefined, required: false, nullable: true }),
          name: new fields.StringField({ initial: undefined, required: false }),
        }),
        { required: false, initial: undefined },
      ),
      action: new fields.SchemaField({
        id: new fields.StringField(), // Action ID
        name: new fields.StringField(),
        description: new fields.HTMLField(),
      }),
      save: new fields.SchemaField(
        {
          dc: new fields.NumberField({ initial: undefined, integer: true, nullable: false }),
          type: new fields.StringField(),
        },
        { initial: undefined, required: false },
      ),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // Old flag metadata
    if (typeof source.action === "string") {
      source.action = { id: source.action };
    }

    // PF1 v11.3
    if (source.action?.dc !== undefined) {
      source.save ??= {};
      source.save.dc ??= source.action?.dc;
    }

    return super.migrateData(source, ...args);
  }

  static pruneData(source) {
    if (source.rolls) {
      if (source.rolls.attacks?.length > 0) {
        for (const atk of source.rolls.attacks) {
          if (!atk.critConfirm) delete atk.critConfirm;
          if (!atk.critDamage?.length) delete atk.critDamage;
          if (!atk.damage?.length) delete atk.damage;
        }
      }
      else {
        delete source.rolls.attacks;
      }

      if (foundry.utils.isEmpty(source.rolls)) delete source.rolls;
    }

    if (!source.targets?.length) delete source.targets;
    if (!source.targetProblems?.length) delete source.targetProblems;

    if (source.config?.nonlethal === false) delete source.config?.nonlethal;
    if (!Number.isFinite(source.config?.sl)) delete source.config?.sl;
    if (!Number.isFinite(source.config?.cl)) delete source.config?.cl;

    if (source.action) {
      if (!source.action.id) delete source.action.id;
      if (!source.action.description) delete source.action.description;
      if (!source.action.name) delete source.action.name;
      if (!Number.isFinite(source.action.dc)) delete source.action.dc;

      if (foundry.utils.isEmpty(source.action)) delete source.action;
    }

    if (source.save?.dc === undefined) delete source.save;

    super.pruneData(source);
  }
}
