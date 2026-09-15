import { BaseActorModel } from "./abstract/base-actor-model.mjs";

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
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // CR
    if (source.cr?.base !== undefined && source.cr?.offset === undefined) {
      source.cr.offset = pf1.utils.CR.getStep(source.cr.base || 0);
    }

    if (source.details) {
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
    }

    return super.migrateData(source, ...args);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    // Set dispositon to secret if creation data doesn't say otherwise
    if (data.prototypeToken?.disposition === undefined) {
      this.parent.updateSource({ "prototypeToken.disposition": CONST.TOKEN_DISPOSITIONS.SECRET });
    }
  }

  /**
   * Get challenge rating.
   *
   * @param {boolean} [step] - Get step instead of actual value
   * @returns {number} - CR
   */
  getCR({ step = false } = {}) {
    if (step) return pf1.utils.CR.getStep(this.cr.total);
    return this.cr.total;
  }

  /** @inheritDoc */
  getMovement(_type) {
    return { speed: 0, run: false, step: false };
  }

  /** @inheritDoc */
  _prepareChanges(changes) {
    // BAB
    changes.push(
      new pf1.models.components.MetaChange({
        _id: "_bab", // HACK: Force ID to be special
        formula: "@attributes.bab.total",
        operator: "add",
        target: "~attackCore",
        type: "untypedPerm",
        flavor: _loc("PF1.BAB.Label"),
        builtIn: true,
      }),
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
  }

  _prepareCR() {
    // Reset CR
    this.cr.total = pf1.utils.CR.fromStep(this.cr.offset);

    // Reset experience value
    this.details.xp.value = pf1.utils.CR.getXP(this.cr.total);
  }

  /* ----- Roll Data ----- */

  /** @inheritDoc */
  getRollData(options) {
    const result = super.getRollData(options);

    // Alignment
    result.alignment = pf1.utils.Alignment.parse(this.parent.alignment);

    // Add combat round, if in combat
    if (game.combats?.viewed) {
      result.combat = {
        round: game.combat.round || 0,
      };
    }

    // Spoof size as Medium instead of letting it fail to Fine
    result.size = 4;

    // Spoof range as medium tall creature
    result.range = pf1.documents.ActorPF.getReach();

    return result;
  }

  /* ----- Utility ----- */

  /**
   * Get the perception modifier for the trap to detect triggers
   *
   * @internal
   * @category Internal
   * @returns {number} The perception modifier for the trap
   */
  getPerceptionModifier() {
    const { type } = this.trigger;

    if (type === "visual") {
      return pf1.config.trapPerceptionModifiers.vision[this.trigger.vision] ?? 0;
    }
    else {
      return pf1.config.trapPerceptionModifiers[type] ?? 0;
    }
  }

  /**
   * Roll a perception check for the trap
   *
   * @param {pf1.documents.ActorRollOptions} options Options for the roll
   * @returns {Promise<pf1.documents.ChatMessagePF | object | void>} - The chat message if one was created, or its data if not. `void` if the roll was cancelled.
   */
  async rollPerception(options = {}) {
    const actor = this.parent;
    if (!actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }

    const rollData = actor.getRollData();
    const token = options.token ?? actor.token;

    // FIXME: Missing notes

    // Add metadata about the skill
    const metadata = { rank: 0 };

    const rollOptions = {
      ...options,
      parts: [`(${this.getPerceptionModifier()})[${_loc("PF1.Skills.per")}]`],
      rollData,
      flavor: _loc("PF1.Check", { type: pf1.config.skills.per.label }),
      compendium: { entry: pf1.config.skills.per.journal, type: "JournalEntry" },
      subject: { skill: "per" },
      speaker: ChatMessage.getSpeaker({ actor, token }),
      messageData: {
        system: {
          subject: { skill: "per" },
          config: metadata,
        },
      },
    };

    if (pf1.utils.internal.callOldHook("pf1PreActorRollPerception", "pf1.roll.skill", true, this, rollOptions, "per") === false) return;
    if (Hooks.call("pf1.roll.skill.configure", this, "per", rollOptions) === false) return;

    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) {
      pf1.utils.internal.callOldHook("pf1ActorRollSkill", "pf1.roll.skill", false, this, result.message, "per");
      Hooks.callAll("pf1.roll.skill", this, "per", result);
    }

    return result;
  }

  /**
   * Generate cacheable data for compendium browser
   *
   * @returns {object}
   */
  _getCompendiumCache() {
    const cr = pf1.utils.CR.getStep(this.cr.total);
    if (!(cr > 0)) return null;

    return {
      cr,
    };
  }
}
