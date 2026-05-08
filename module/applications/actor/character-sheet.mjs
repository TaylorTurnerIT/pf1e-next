import { BaseCharacterSheetPF } from "./abstract/base-character-sheet.mjs";

/**
 * A sheet for `character` type actors.
 *
 * @hideconstructor
 */
export class CharacterSheetPF extends BaseCharacterSheetPF {
  static PRELOAD_TEMPLATES = [
    "systems/pf1/templates/actors/character-sheet.hbs",
    "systems/pf1/templates/actors/limited-sheet.hbs",
  ];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.PC",
    types: ["character"],
    makeDefault: true,
  };

  /**
   * @override
   * @hidden
   */
  static DEFAULT_OPTIONS = {
    classes: ["character"],
    position: {
      width: 800,
      height: 840,
    },
  };

  /**
   * @override
   * @hidden
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    parts.form.template = "systems/pf1/templates/actors/character-sheet.hbs";

    if (!game.user.isGM && this.actor.limited) {
      parts.form.template = "systems/pf1/templates/actors/limited-sheet.hbs";
    }

    return parts;
  }

  /* --- RENDERING --- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const xpSettings = game.settings.get("pf1", "experienceConfig");

    // Experience Tracking
    context.disableExperience = xpSettings.disable;
    context.showXpBar = !xpSettings.disable;
    if (!xpSettings.disable) {
      context.minimumExperience = this.actor.system.getLevelExp(
        Math.max(0, (this.actor.system.details.level.value ?? 1) - 1),
        {
          rollData: context.rollData,
        }
      );
    }

    context.hasClasses = this.actor.itemTypes.class.length > 0;

    if (!context.hasClasses) {
      context.notifications.push({
        id: "missing-classes",
        css: "charactermancer warning",
        text: game.i18n.localize("PF1.Charactermancer.FirstClass.Missing"),
        // TODO: Click behaviour for launching some mini tutorial and focus summary tab?
      });
    }

    context.notifications.push(
      {
        css: "error",
        text: "Shit happens",
      },
      {
        css: "warning",
        text: "Things looking grim",
      }
    );

    // Add level up buttons to classes
    if (xpSettings.disable !== true && context.hasClasses) {
      const xp = this.actor.system.details?.xp;
      if (xp && xp.value >= xp.max) {
        context.levelUp = true;

        // Max level check
        const levels = pf1.config.CHARACTER_EXP_LEVELS[xpSettings.track];
        const level = this.actor.system.details.level.value;
        if (levels?.length && level >= levels.length) {
          context.levelUp = false;
        }
      }
    } else {
      context.levelUp = true;
    }

    // Prepare (interactive) labels
    if (this.actor.itemTypes.class.length === 0) {
      const dataFilters = `classType=base${this.actor.type === "npc" ? ",npc,racial" : ""}`;
      context.labels.firstClass = game.i18n.format("PF1.Charactermancer.FirstClass.Label", {
        browser: `<a data-action="browse" data-category="classes" data-filters="${dataFilters}" data-tooltip="PF1.CompendiumBrowser.Browse"><i class="fa-solid fa-folder-plus"></i> ${game.i18n.localize(
          "PF1.Charactermancer.FirstClass.Compendium"
        )}</a>`,
        create: '<i class="fa-solid fa-plus"></i>',
      });
    }

    // Return data for rendering
    return context;
  }
}
