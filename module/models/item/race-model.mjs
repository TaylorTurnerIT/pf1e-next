import { BaseItemModel } from "./base-item-model.mjs";

export class RaceModel extends BaseItemModel {
  /**
   * @category Document
   * @internal
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "race",
    label: "CONFIG.Item.typeLabels.race",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const schema = {
      ...super.defineSchema(),
      // Race specific
      size: new fields.StringField({ initial: "med", blank: false }),
      speeds: new fields.SchemaField({
        land: new fields.NumberField({ required: false }),
        fly: new fields.NumberField({ required: false }),
        flyManeuverability: new fields.StringField({ required: false }),
        swim: new fields.NumberField({ required: false }),
        climb: new fields.NumberField({ required: false }),
        burrow: new fields.NumberField({ required: false }),
      }),
    };

    delete schema.subType; // Races lack subtypes unlike most other items

    return schema;
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    source = super.migrateData(source);

    // Creature type to array
    // "humanoid" -> ["humanoid"]
    if (source.creatureType) {
      source.creatureTypes ??= [source.creatureType];
    }

    // [["humanoid"]] -> ["humanoid"]
    if (source.subTypes?.length) {
      if (typeof source.subTypes[0] !== "string") {
        source.subTypes = source.subTypes.flat();
      }
    }

    // Convert subTypes to the common creatureSubtypes
    if (Array.isArray(source.subTypes) && !source.creatureSubtypes) {
      const subtypes = [];
      const oldTypes = source.subTypes.flat();
      for (const subtype of oldTypes) {
        if (!subtype) continue; // Should not happen
        const lowerCaseKey = subtype.charAt(0).toLowerCase() + subtype.slice(1).replace(" ", "");
        if (lowerCaseKey in pf1.config.creatureSubtypes) {
          subtypes.push(lowerCaseKey);
        } else {
          subtypes.push(subtype);
        }
      }
      source.creatureSubtypes = subtypes;
    }

    return source;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (!source) return;

    if (!(source.babFormula?.length > 0)) delete source.babFormula;
    if (source.bab !== "custom") delete source.babFormula;
    if (!(source.customHD?.length > 0)) delete source.customHD;

    // FCB
    if (source.fc) {
      if (!source.fc.hp?.value) delete source.fc.hp?.value;
      if (foundry.utils.isEmpty(source.fc.hp)) delete source.fc.hp;

      if (!source.fc.skill?.value) delete source.fc.skill?.value;
      if (foundry.utils.isEmpty(source.fc.skill)) delete source.fc.skill;

      if (!source.fc.alt?.value) delete source.fc.alt?.value;
      if (!source.fc.alt?.notes) delete source.fc.alt?.notes;
      if (foundry.utils.isEmpty(source.fc.alt)) delete source.fc.alt;

      if (foundry.utils.isEmpty(source.fc)) delete source.fc;
    }

    if (source.savingThrows) {
      if (source.savingThrows.fort?.value !== "custom") delete source.savingThrows.fort?.custom;
      if (source.savingThrows.ref?.value !== "custom") delete source.savingThrows.ref?.custom;
      if (source.savingThrows.will?.value !== "custom") delete source.savingThrows.will?.custom;
    }

    // Casting
    if (source.casting) {
      if (!source.casting?.type) delete source.casting;
      if (source.casting?.domain === null) delete source.casting.domain;
      if (source.casting?.offset === null) delete source.casting.offset;

      if (foundry.utils.isEmpty(source.casting)) delete source.casting;
    }

    // Wealth & Alignment
    if (!source.wealth) delete source.wealth;
    if (!source.alignment) delete source.alignment;

    // Class associations
    if (source.links) {
      if (foundry.utils.isEmpty(source.links.classAssociations)) delete source.links.classAssociations;
    }

    if (source.sources?.length) {
      for (const src of source.sources) {
        pf1.models.components.SourceModel.pruneData(src);
      }
    }

    if (!(source.hp > 0)) delete source.hp;

    super.pruneData(source);
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    //
  }

  /**
   * @hidden
   * @override
   * @param {object} data - Creation data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    const actor = this.parent.actor;
    if (!actor) return;

    // Replace previous attached race on actor
    const oldRace = actor.itemTypes.race.find((r) => r !== this);
    if (oldRace) {
      await oldRace.delete();

      // Ensure actor size is updated to match the race, but only if it's same as old race
      const actorSize = actor.system.traits.size?.base;
      if (actorSize !== this.size) context._pf1SizeChanged = true;
    }
  }

  /**
   * @hidden
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    const actor = this.parent.actor;

    // Track size change
    const newSize = changed.system?.size;
    if (actor && newSize !== undefined) {
      const oldSize = actor.system.traits?.size?.base;
      if (this.size === oldSize && newSize !== oldSize) {
        context._pf1SizeChanged = true;
      }
    }
  }
}
