import { ItemSheetPF } from "./abstract/item-sheet.mjs";

/**
 * Sheet for `class` type items.
 *
 * @hideconstructor
 */
export class ClassSheetPF extends ItemSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1/templates/items/class.hbs"];

  static SHEET_CONFIG = {
    types: ["class"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-graduation-cap",
    },
    actions: {
      createSpellbook: this._onCreateSpellbook,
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
   * @hidden
   * @override
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isClass = true;

    /** @type {ActorPF} */
    const actor = this.actor;

    /** @type {ItemPF} */
    const item = this.item;
    /** @type {pf1.models.item.ClassModel} */
    const system = item.system;

    context.isClass = true;

    // Add spellcasting configuration
    context.casting = {
      types: pf1.config.spellcasting.type,
      spells: pf1.config.spellcasting.spells,
      progression: {
        high: "PF1.High",
        med: "PF1.Medium",
        low: "PF1.Low",
      },
    };

    if (actor && system.casting.type) {
      context.missingSpellbook = !Object.values(actor.system.spells ?? {}).some(
        (book) => book.class?.length && book.class === system.tag
      );
    }

    // Add hit die size options for classes
    context.hitDieSizes = {};
    for (const size of context.config.hitDieSizes) {
      context.hitDieSizes[size] = game.i18n.format("PF1.DieSize", { size });
    }

    context.choices.hdProgressionTypes = {
      ...Object.fromEntries(Object.entries(pf1.config.hitDieProgression).map(([key, { label }]) => [key, label])),
      custom: game.i18n.localize("PF1.HDProgression.Types.custom"),
    };

    context.isMythic = this.item.subType === "mythic";

    if (system.wealth) {
      const context = { formula: system.wealth, item: this.item };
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

    for (const [a, s] of Object.entries(system.fc)) {
      s.label = pf1.config.favouredClassBonuses[a];
    }

    context.isBaselikeClass = pf1.config.favoredClassTypes.has(system.subType);
    context.isRacialHD = system.subType === "racial";
    context.isNPCClass = system.subType === "npc";
    context.isPCClass = !context.isNPCClass && !context.isRacialHD;

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get("pf1", "healthConfig");
    context.healthConfig = actor ? healthConfig.getClassHD(this.item, actor.type) : null;
    context.actorHealthConfig = healthConfig.getActorConfig(actor);

    return context;
  }

  /**
   * @this {ClassSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {void}
   */
  static async _onCreateSpellbook(event, target) {
    // Disable button.
    // No need to re-enable as the sheet should refresh on successful update.
    target.disabled = true;

    if (!this.actor) throw new Error(game.i18n.localize("PF1.Error.ItemNoOwner"));

    const item = this.item,
      system = item.system;

    const bookData = { ...system.casting, class: system.tag };

    await item.actor.createSpellbook(bookData);

    // HACK: The above does not re-render this item sheet for some reason
    this.render();
  }
}
