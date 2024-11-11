import { AbstractSettingsApplication } from "@app/settings/abstract-settings.mjs";

export class HealthConfigModel extends foundry.abstract.DataModel {
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      hitdice: new fields.SchemaField({
        Racial: new fields.SchemaField({
          auto: new fields.BooleanField({ initial: false }),
          rate: new fields.NumberField({ positive: true, initial: 0.5, max: 1 }),
          maximized: new fields.BooleanField({ initial: false }),
        }),
        PC: new fields.SchemaField({
          auto: new fields.BooleanField({ initial: false }),
          rate: new fields.NumberField({ positive: true, initial: 0.5, max: 1 }),
          maximized: new fields.BooleanField({ initial: true }),
        }),
        NPC: new fields.SchemaField({
          auto: new fields.BooleanField({ initial: false }),
          rate: new fields.NumberField({ positive: true, initial: 0.5, max: 1 }),
          maximized: new fields.BooleanField({ initial: false }),
        }),
      }),
      maximized: new fields.NumberField({ integer: true, min: 0, initial: 1 }),
      rounding: new fields.StringField({ blank: false, nullable: false, initial: "up" }),
      continuous: new fields.BooleanField({ initial: false }),
      variants: new fields.SchemaField({
        pc: new fields.SchemaField({
          useWoundsAndVigor: new fields.BooleanField({ initial: false }),
          useWoundThresholds: new fields.NumberField({ initial: 0 }),
        }),
        npc: new fields.SchemaField({
          useWoundsAndVigor: new fields.BooleanField({ initial: false }),
          useWoundThresholds: new fields.NumberField({ initial: 0 }),
        }),
      }),
    };
  }

  /**
   * Retrieve hit die configuration relevant to given class.
   *
   * @param {ItemClassPF} item
   * @returns {object} -
   */
  getClassHD(item) {
    switch (item.system.subType) {
      case "npc":
        return this.hitdice.NPC;
      case "racial":
        return this.hitdice.Racial;
      default:
        return this.hitdice.PC;
    }
  }

  /**
   * Get actor type specific config
   *
   * @param {Actor} actor
   * @returns {{useWoundThresholds:boolean, useWoundsAndVigor:boolean}}
   */
  getActorConfig(actor) {
    switch (actor.type) {
      case "character":
        return this.variants.pc;
      case "npc":
        return this.variants.npc;
      default:
        return { useWoundThresholds: false, useWoundsAndVigor: false };
    }
  }

  static migrateData(source) {
    if (source.continuity) {
      source.continuous = source.continuity === "continuous";
    }

    return super.migrateData(source);
  }

  static get woundThresholdOptions() {
    return {
      0: game.i18n.localize("PF1.Application.Settings.Health.WoundThresholds.Disabled"),
      1: game.i18n.localize("PF1.Application.Settings.Health.WoundThresholds.Normal"),
      2: game.i18n.localize("PF1.Application.Settings.Health.WoundThresholds.Gritty"),
    };
  }

  static get healthRoundingOptions() {
    return {
      up: "PF1.Application.Settings.Health.RoundingUp",
      nearest: "PF1.Application.Settings.Health.RoundingNearest",
      down: "PF1.Application.Settings.Health.RoundingDown",
    };
  }

  static get healthContinuityOptions() {
    return {
      true: "PF1.Application.Settings.Health.Continuous",
      false: "PF1.Application.Settings.Health.Discrete",
    };
  }
}

export class HealthConfig extends AbstractSettingsApplication {
  static DEFAULT_OPTIONS = {
    configKey: "healthConfig",
    phraseKey: "PF1.Application.Settings.Health",
    model: HealthConfigModel,
    window: {
      icon: "fas fa-heartbeat",
    },
  };

  static PARTS = {
    tabs: {
      template: "templates/generic/tab-navigation.hbs",
    },
    form: {
      template: "systems/pf1/templates/settings/health.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  tabGroups = { primary: "base" };

  tabs = {
    primary: {
      base: {
        icon: "fas fa-heartbeat",
        label: "PF1.Application.Settings.Health.TabBase",
      },
      variant: {
        icon: "fas fa-prescription-bottle-alt",
        label: "PF1.Application.Settings.Health.TabVariant",
      },
    },
  };

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   * @internal
   * @param {string} partId
   * @param {ApplicationRenderContext} context
   * @returns {Promise<ApplicationRenderContext>}
   */
  async _preparePartContext(partId, context) {
    context = await super._preparePartContext(partId, context);
    if (partId !== "form") return context;

    Object.assign(context, {
      showWoundsVigorWarning: {
        pc: this.settings.variants.pc.useWoundsAndVigor && this.settings.variants.pc.useWoundThresholds !== 0,
        npc: this.settings.variants.npc.useWoundsAndVigor && this.settings.variants.npc.useWoundThresholds !== 0,
      },
    });

    for (const [hdId, hdData] of Object.entries(context.settings.hitdice)) {
      hdData.label = `PF1.Application.Settings.Health.Class.${hdId.toLowerCase()}`;
    }

    return context;
  }
}
