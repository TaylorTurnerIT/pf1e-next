import * as PF1CONST from "../../const.mjs";
import { ItemSheetPF } from "./abstract/item-sheet.mjs";

/**
 * Sheet for `class` type items.
 *
 * @hideconstructor
 */
export class ClassSheetPF extends ItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["class"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-graduation-cap",
    },
    actions: {
      createProfile: this._onCreateProfile,
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [
        ...super.PARTS.header.templates,
        "systems/pf1-next/templates/items/headers/class-header.hbs",
        "systems/pf1-next/templates/items/parts/item-summary.hbs",
      ],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/class-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    description: {
      ...super.PARTS.description,
      template: "systems/pf1-next/templates/items/tabs/immaterial-description.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-instructions.hbs",
        "systems/pf1-next/templates/items/description/class-footer.hbs",
      ],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/class-details.hbs",
      templates: ["systems/pf1-next/templates/items/parts/item-tags.hbs", "systems/pf1-next/templates/items/parts/item-tag.hbs"],
      scrollable: [""],
    },
  };

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);

    switch (group) {
      case "links":
        config.initial = "supplements";
        break;
    }

    return config;
  }

  /**
   * @override
   * @hidden
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isClass = true;

    const actor = this.actor;
    const item = this.item;
    const system = item.system;

    context.startingClass = ["base", "npc"].includes(item.subType);

    context.isClass = true;

    // Add spellcasting configuration
    context.choices.casting = {
      types: Object.entries(pf1.config.spellcasting.type).map(([key, { label }]) => ({ value: key, label })),
      spells: Object.entries(pf1.config.spellcasting.kind).map(([key, { label }]) => ({ value: key, label })),
      scale: Object.entries(pf1.config.spellcasting.scale).map(([key, { label }]) => ({ value: key, label })),
    };

    // Add hit die size options for classes
    context.hitDieSizes = {};
    for (const size of context.config.hitDieSizes) {
      context.hitDieSizes[size] = _loc("PF1.DieSize", { size });
    }

    context.choices.hdProgressionTypes = {
      ...Object.fromEntries(Object.entries(pf1.config.hitDieProgression).map(([key, { label }]) => [key, label])),
      custom: _loc("PF1.HDProgression.Types.custom"),
    };

    context.isMythic = item.subType === "mythic";

    if (system.wealth) {
      const context = { formula: system.wealth, item };
      const max = Roll.defaultImplementation.safeRollSync(system.wealth, undefined, context, undefined, {
        maximize: true,
      })?.total;
      const min = Roll.defaultImplementation.safeRollSync(system.wealth, undefined, context, undefined, {
        minimize: true,
      })?.total;
      if (max > 0) {
        context.wealth ??= {};
        context.wealth.average = (max + min) / 2;
      }
    }

    context.isMythicPath = system.subType === "mythic";

    for (const [a, s] of Object.entries(system.savingThrows)) {
      const saveCfg = pf1.config.savingThrows[a];
      s.label = saveCfg.label;
      s.default = saveCfg.ability;
    }

    context.isBaselikeClass = pf1.config.favoredClassTypes.has(system.subType);
    context.isRacialHD = system.subType === "racial";
    context.isNPCClass = system.subType === "npc";
    context.isPCClass = !context.isNPCClass && !context.isRacialHD;

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");
    context.healthConfig = actor ? healthConfig.getClassHD(item, actor.type) : null;
    context.actorHealthConfig = healthConfig.getActorConfig(actor);

    context.spellcasting = actor?.itemTypes.spellcasting.find((scp) => scp.system.class === item.system.tag);
    if (actor && system.casting.type) {
      const profile = actor.itemTypes.spellcasting.find((s) => s.system.class === system.tag);
      context.allowCreateProfile = !profile;
    }

    return context;
  }

  /** @inheritDoc */
  _prepareDetails(context, options) {
    super._prepareDetails(context, options);

    // FCB
    context.fcb = [];
    for (const key of ["hp", "skill", "alt"]) {
      const field = context.fields.fc.fields[key].fields.value,
        value = context.system.fc[key].value;

      context.fcb.push({
        field,
        value,
        placeholder: "0",
        tooltip: `@classes.${context.system.tag}.fc.${field.parent.name}.${field.name} : ${context.system.fc[key].value || 0}`,
      });
    }
    context.fcb.push({
      field: context.fields.fc.fields.alt.fields.notes,
      value: context.system.fc.alt.notes,
    });
  }

  /**
   * @this {ClassSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onCreateProfile(event, target) {
    // Disable button.
    // No need to re-enable as the sheet should refresh on successful update.
    target.disabled = true;

    if (!this.actor) throw new Error(_loc("PF1.Error.ItemNoOwner"));

    const item = this.item;

    const profiles = this.actor.itemTypes.spellcasting;
    const existingIds = new Set(profiles.map((i) => i.system.identifier));

    const itemData = pf1.models.item.SpellcastingModel.fromClassData(item, existingIds);

    const profile = itemData.system.class
      ? profiles.find((book) => book.system.class === itemData.system.class)
      : null;

    if (profile) return profile;
    else await Item.create(itemData, { parent: this.actor, renderSheet: true });

    // HACK: The above does not re-render this item sheet for some reason
    this.render();
  }
}
