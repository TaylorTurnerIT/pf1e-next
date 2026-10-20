import { BaseItemModel } from "./abstract/base-item-model.mjs";

/**
 * Race item data model
 *
 * @hideconstructor
 */
export class RaceModel extends BaseItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "race",
    label: "CONFIG.Item.typeLabels.race",
    passive: true,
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
        land: new fields.NumberField({ required: false, integer: true, min: 0 }),
        fly: new fields.NumberField({ required: false, integer: true, min: 0 }),
        flyManeuverability: new fields.StringField({ required: false }),
        swim: new fields.NumberField({ required: false, integer: true, min: 0 }),
        climb: new fields.NumberField({ required: false, integer: true, min: 0 }),
        burrow: new fields.NumberField({ required: false, integer: true, min: 0 }),
      }),
    };

    delete schema.subType; // Races lack subtypes unlike most other items

    return schema;
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    source = super.migrateData(source, ...args);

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
        }
        else {
          subtypes.push(subtype);
        }
      }
      source.creatureSubtypes = subtypes;
    }

    return source;
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (source.speeds) {
      if (!source.speeds.burrow) delete source.speeds.burrow;
      if (!source.speeds.climb) delete source.speeds.climb;
      if (!source.speeds.fly) {
        delete source.speeds.fly;
        delete source.speeds.flyManeuverability;
      }
      if (!source.speeds.land) delete source.speeds.land;
      if (!source.speeds.swim) delete source.speeds.swim;
    }
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    labels.size = pf1.config.actorSizes[this.size];

    return labels;
  }

  /* ----- CRUD ----- */

  /**
   * @override
   * @hidden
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
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff
    if (context.pf1?.action === "migration") return;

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

  /** @inheritDoc */
  _prepareChanges(changes) {
    super._prepareChanges(changes);

    for (const key of pf1.const.movementKeys) {
      const value = this.speeds[key];
      if (value) {
        changes.push(
          new pf1.models.components.MetaChange({
            formula: String(value),
            target: `${key}Speed`,
            flavor: this.parent.name,
            priority: 10,
            type: "base",
          }, { parent: this.parent }),
        );
      }
    }

    if (this.speeds.fly) {
      const idx = Object.keys(pf1.config.flyManeuverabilities).indexOf(this.speeds.flyManeuverability) - 2;

      changes.push(
        new pf1.models.components.MetaChange({
          formula: String(idx),
          target: "flyManeuverability",
          flavor: this.parent.name,
          priority: 10,
          type: "base",
          builtIn: true,
        }, { parent: this.parent }),
      );
    }
  }
}
