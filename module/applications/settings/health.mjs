import { AbstractSettingsApplication } from "@root/applications/settings/abstract/abstract-settings.mjs";

/**
 * Data model for health settings
 *
 * @hideconstructor
 */
export class HealthConfigModel extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const classType = (max = false) =>
      new fields.SchemaField({
        auto: new fields.BooleanField({ initial: false }),
        rate: new fields.NumberField({ positive: true, initial: 0.5, max: 1, step: 0.01, min: 0.01 }),
        maximized: new fields.BooleanField({ initial: max }),
      });

    const variantRules = () =>
      new fields.SchemaField({
        useWoundsAndVigor: new fields.BooleanField({
          initial: false,
          label: "PF1.Application.Settings.Health.WoundsAndVigor.Label",
          hint: "PF1.Application.Settings.Health.WoundsAndVigor.Hint",
        }),
        useWoundThresholds: new fields.NumberField({
          initial: 0,
          choices: {
            0: "PF1.Application.Settings.Health.WoundThresholds.Disabled",
            1: "PF1.Application.Settings.Health.WoundThresholds.Normal",
            2: "PF1.Application.Settings.Health.WoundThresholds.Gritty",
          },
          label: "PF1.Application.Settings.Health.WoundThresholds.Label",
          hint: "PF1.Application.Settings.Health.WoundThresholds.Hint",
        }),
      });

    return {
      pc: new fields.SchemaField({
        classes: new fields.SchemaField({
          base: classType(true),
          racial: classType(),
          npc: classType(),
        }),
        rules: variantRules(),
        continuous: new fields.BooleanField({
          initial: true,
          label: "PF1.Application.Settings.Health.Continuity.Label",
          hint: "PF1.Application.Settings.Health.Continuity.Hint",
        }),
      }),
      npc: new fields.SchemaField({
        classes: new fields.SchemaField({
          base: classType(true),
          racial: classType(),
          npc: classType(),
        }),
        rules: variantRules(),
        continuous: new fields.BooleanField({
          initial: true,
          label: "PF1.Application.Settings.Health.Continuity.Label",
          hint: "PF1.Application.Settings.Health.Continuity.Hint",
        }),
      }),
      maximized: new fields.NumberField({
        integer: true,
        min: 0,
        initial: 1,
        step: 1,
        label: "PF1.Application.Settings.Health.MaximizedLimit",
      }),
      rounding: new fields.StringField({
        blank: false,
        nullable: false,
        initial: "down",
        label: "PF1.Application.Settings.Health.Rounding.Label",
        hint: "PF1.Application.Settings.Health.Rounding.Hint",
        choices: {
          up: "PF1.Application.Settings.Health.Rounding.up",
          nearest: "PF1.Application.Settings.Health.Rounding.nearest",
          down: "PF1.Application.Settings.Health.Rounding.down",
        },
      }),
    };
  }

  /**
   * Retrieve hit die configuration relevant to given class.
   *
   * @param {ItemClassPF} item - Class item
   * @param {string} [actorType] - Actor type. If not provided, will be retrieved from the item parent or fall back to `character`.
   * @returns {ClassTypeHealthConfig} - Health config for specific class type
   */
  getClassHD(item, actorType) {
    actorType ||= item.actor?.type || "character";

    const config = this.getActorConfig(actorType);

    switch (item.system.subType) {
      case "npc":
        return config.classes.npc;
      case "racial":
        return config.classes.racial;
      default:
        return config.classes.base;
    }
  }

  /**
   * Get actor type specific config
   *
   * @param {pf1.documents.ActorPF | ActorTypes} actor - Actor document or type string
   * @returns {ActorTypeHealthConfig}
   */
  getActorConfig(actor) {
    const type = actor?.type || actor;

    switch (type) {
      case "character":
        return this.pc;
      case "npc":
        return this.npc;
      default:
        return {
          rules: { useWoundThresholds: 0, useWoundsAndVigor: false },
          continuous: true,
        };
    }
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    if (source.continuity) {
      source.continuous ??= source.continuity === "continuous";
      delete source.continuity;
    }

    if (source.hitdice) {
      // PCs
      source.pc ??= {};
      source.pc.classes ??= {};
      source.pc.classes.base ??= source.hitdice.PC;
      source.pc.classes.npc ??= source.hitdice.NPC;
      source.pc.classes.racial ??= source.hitdice.Racial;

      // NPCs
      source.npc ??= {};
      source.npc.classes ??= {};
      source.npc.classes.base ??= source.hitdice.PC;
      source.npc.classes.npc ??= source.hitdice.NPC;
      source.npc.classes.racial ??= source.hitdice.Racial;

      delete source.hitdice;
    }

    if (source.variants) {
      source.pc ??= {};
      source.pc.rules ??= {};
      source.pc.rules.useWoundsAndVigor ??= source.variants.pc?.useWoundsAndVigor;
      source.pc.rules.useWoundThresholds ??= source.variants.pc?.useWoundThresholds;

      source.npc ??= {};
      source.npc.rules ??= {};
      source.npc.rules.useWoundsAndVigor ??= source.variants.npc?.useWoundsAndVigor;
      source.npc.rules.useWoundThresholds ??= source.variants.npc?.useWoundThresholds;

      delete source.variants;
    }

    if (source.continuous !== undefined) {
      source.pc ??= {};
      source.npc ??= {};

      source.pc.continuous ??= source.continuous;
      source.npc.continuous ??= true;
      delete source.continuous;
    }

    return super.migrateData(source, ...args);
  }

  get continuous() {
    foundry.utils.logCompatibilityWarning("continuous is now in pc.continuous and npc.continuous", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.pc.continuous;
  }
}

/**
 * Health Configuration App
 *
 * @hideconstructor
 */
export class HealthConfig extends AbstractSettingsApplication {
  static PRELOAD = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    configKey: "healthConfig",
    phraseKey: "PF1.Application.Settings.Health",
    model: HealthConfigModel,
    classes: ["health-config"],
    window: {
      icon: "fa-solid fa-heartbeat",
    },
    requiresReload: true,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/settings/health.hbs",
      templates: ["systems/pf1-next/templates/settings/health.hbs", "templates/generic/tab-navigation.hbs"],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  static TABS = {
    actor: {
      initial: "pc",
      tabs: [
        {
          id: "pc",
          icon: "fa-solid fa-heartbeat",
          label: "PF1.PCs",
        },
        {
          id: "npc",
          icon: "fa-solid fa-prescription-bottle-alt",
          label: "PF1.NPCs",
        },
      ],
    },
  };

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context) {
    context = await super._preparePartContext(partId, context);

    if (partId === "form") {
      Object.assign(context, {
        showWoundsVigorWarning: {
          pc: this.settings.pc.rules.useWoundsAndVigor && this.settings.pc.rules.useWoundThresholds !== 0,
          npc: this.settings.npc.rules.useWoundsAndVigor && this.settings.npc.rules.useWoundThresholds !== 0,
        },
      });

      for (const actorType of ["pc", "npc"]) {
        for (const [hdId, hdData] of Object.entries(context.settings[actorType].classes)) {
          hdData.label = `PF1.Application.Settings.Health.Class.${hdId}`;
          hdData.fields = context.fields[actorType].fields.classes.fields[hdId].fields;
        }
      }
    }

    return context;
  }
}
