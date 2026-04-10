import { BaseActorModel } from "./base-actor-model.mjs";

/**
 * Trap actor data model
 *
 * @hideconstructor
 */
export class TrapModel extends BaseActorModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      bypass: new fields.StringField({
        blank: true,
        choices: () => pf1.config.traps.bypass,
      }),
      cr: new fields.SchemaField({
        offset: new fields.NumberField({
          initial: 0,
          min: 0,
          nullable: false,
          integer: true,
        }),
      }),
      disarm: new fields.NumberField({
        initial: 0,
        integer: true,
        min: 0,
        nullable: false,
      }),
      duration: new fields.SchemaField({
        value: new fields.StringField(),
        units: new fields.StringField({
          blank: true,
          initial: "inst",
          choices: () => pf1.config.timePeriods,
        }),
      }),
      effect: new fields.HTMLField(),
      notes: new fields.HTMLField(),
      perception: new fields.NumberField({
        initial: 0,
        integer: true,
        min: 0,
        nullable: false,
      }),
      reset: new fields.SchemaField({
        type: new fields.StringField({
          blank: true,
          choices: () => pf1.config.traps.reset,
        }),
        value: new fields.StringField(),
        units: new fields.StringField({
          blank: true,
          initial: "inst",
          choices: () => pf1.config.timePeriods,
        }),
      }),
      trigger: new fields.SchemaField({
        type: new fields.StringField({
          blank: true,
          choices: () => pf1.config.traps.trigger,
        }),
        value: new fields.StringField(),
        vision: new fields.StringField({
          blank: true,
          choices: () => pf1.config.traps.vision,
        }),
        units: new fields.StringField({
          blank: true,
          initial: "inst",
          choices: () => pf1.config.timePeriods,
        }),
      }),
      type: new fields.StringField({
        initial: "mechanical",
      }),
      technology: new fields.BooleanField({
        initial: false,
      }),
    };
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    // CR
    if (source.cr?.base !== undefined && source.cr?.offset === undefined) {
      source.cr.offset = pf1.utils.CR.getStep(source.cr.base || 0);
    }

    if (!source.details) return;

    // Migrate CR
    if (source.details.cr) {
      source.cr ??= {};
      source.cr.offset ??= pf1.utils.CR.getStep(source.details.cr.base);
    }

    // Migrate flat fields
    for (const key of ["disarm", "effect", "perception"]) {
      if (source.details[key]) {
        source[key] ??= source.details[key];
      }
    }

    // Make sure the type is lowercase (actor breaks if type was "Magic" instead of "magic", for example)
    if (source.details.type) {
      const old = source.details.type;
      for (const [key, value] of Object.entries(pf1.config.traps.types)) {
        if (value === old) {
          source.type ??= key;
          break;
        }
      }
      source.type ??= old;
    }

    // Migrate Duration
    if (source.details.duration) {
      source.duration ??= {
        value: source.details.duration,
        units: "",
      };
    }

    // Migrate Reset
    if (source.details.reset) {
      source.reset ??= {
        type: "automatic",
        value: source.details.reset,
        units: "",
      };
    }

    // Migrate Trigger
    if (source.details.trigger) {
      source.duration ??= {
        type: "location",
        value: source.details.trigger,
        units: "",
      };
    }

    // Migrate Notes
    if (typeof source.details?.notes?.value === "string") {
      source.notes = source.details.notes.value;
    }

    // Clean up the Details
    delete source.details;

    return super.migrateData(source);
  }

  /**
   * Get challenge rating.
   *
   * @returns {number} - CR
   */
  getCR() {
    return this.cr?.total ?? 0;
  }

  /** @inheritDoc */
  getMovement(_type) {
    return { speed: 0, run: false, step: false };
  }

  /** @inheritDoc */
  _prepareChanges(changes) {
    // BAB
    changes.push(
      new pf1.components.ItemChange({
        _id: "_bab", // HACK: Force ID to be special
        formula: "@attributes.bab.total",
        operator: "add",
        target: "~attackCore",
        type: "untypedPerm",
        flavor: game.i18n.localize("PF1.BAB"),
        builtIn: true,
      })
    );
  }

  prepareBaseData() {
    super.prepareBaseData();

    this.#addShims();
  }

  /**
   * Add shims
   *
   * @todo - Remove the need for these
   * @internal
   */
  #addShims() {
    this.details = { xp: { value: 0 } };
  }

  /** @override */
  prepareDerivedData() {
    this._prepareCR();

    // Reset roll data cache again to include processed info
    this._rollData = null;
  }

  _prepareCR() {
    // Reset CR
    this.cr.total = pf1.utils.CR.fromStep(this.cr.offset);

    // Reset experience value
    this.details.xp.value = pf1.utils.CR.getXP(this.cr.total);
  }

  /* ----- Roll Data ----- */

  /** @inheritDoc */
  // eslint-disable-next-line unicorn/no-object-as-default-parameter
  getRollData(options = { refresh: false, cache: true }) {
    const cache = this._rollData?.deref();

    // Return cached data, if applicable
    const skipRefresh = !options.refresh && cache && options.cache;

    const result = { ...(skipRefresh ? cache : pf1.utils.deepClone(this)) };

    pf1.utils.rollData.addStatic(result);

    // Clear certain fields if not refreshing
    if (skipRefresh) {
      for (const key of pf1.config.temporaryRollDataFields.actor) {
        delete result[key];
      }
    }

    // Add combat round, if in combat
    if (game.combats?.viewed) {
      result.combat = {
        round: game.combat.round || 0,
      };
    }

    // Spoof size as Medium instead of letting it fail to Fine
    result.size = 4;

    // Spoof range as medium tall creature
    result.range = pf1.documents.actor.ActorPF.getReach();

    if (options.cache) {
      this._rollData = new WeakRef(result);
    }

    return result;
  }
}
