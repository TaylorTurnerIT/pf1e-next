import * as PF1CONST from "../../const.mjs";
import { BaseCharacterSheetPF } from "./abstract/base-character-sheet.mjs";

/**
 * A sheet for `character` type actors.
 *
 * @hideconstructor
 */
export class CharacterSheetPF extends BaseCharacterSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1-next/templates/actors/limited-sheet.hbs"];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.PC",
    types: ["character"],
    makeDefault: false,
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

  static PARTS = {
    ...super.PARTS,
    main: {
      ...super.PARTS.main,
      template: "systems/pf1-next/templates/actors/character-sheet.hbs",
    },
  };

  /* --- RENDERING --- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isCharacter = true;

    const xpSettings = game.settings.get(PF1CONST.SYSTEM_ID, "experienceConfig");

    // Experience Tracking
    context.disableExperience = xpSettings.disable;
    context.showXpBar = !xpSettings.disable;
    if (!xpSettings.disable) {
      context.minimumExperience = this.actor.system.getLevelExp(
        Math.max(0, (this.actor.system.details.level.value ?? 1) - 1),
        {
          rollData: context.rollData,
        },
      );
    }

    context.hasClasses = this.actor.itemTypes.class.length > 0;

    if (!context.hasClasses) {
      context.notifications.push({
        id: "missing-classes",
        css: "charactermancer warning",
        text: _loc("PF1.Charactermancer.FirstClass.Missing"),
        // TODO: Click behaviour for launching some mini tutorial and focus summary tab?
      });
    }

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
    }
    else {
      context.levelUp = true;
    }

    // Prepare (interactive) labels
    if (this.actor.itemTypes.class.length === 0) {
      const dataFilters = `classType=base${this.actor.type === "npc" ? ",npc,racial" : ""}`;
      context.labels.firstClass = _loc("PF1.Charactermancer.FirstClass.Label", {
        browser: `<a data-action="browse" data-category="classes" data-filters="${dataFilters}" data-tooltip="PF1.CompendiumBrowser.Browse"><i class="fa-solid fa-search"></i> ${_loc(
          "PF1.Charactermancer.FirstClass.Compendium",
        )}</a>`,
        create: '<i class="fa-solid fa-plus"></i>',
      });
    }

    // Return data for rendering
    return context;
  }
}
