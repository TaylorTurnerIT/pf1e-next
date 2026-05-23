import { ActionItemSheetPF } from "./abstract/action-item-sheet.mjs";

/**
 * Sheet for `feat` type items.
 *
 * @hideconstructor
 */
export class FeatureSheetPF extends ActionItemSheetPF {
  static PRELOAD_TEMPLATES = [
    "systems/pf1/templates/items/feat.hbs",
    "systems/pf1/templates/items/sidebar/feat-sidebar.hbs",
  ];

  static SHEET_CONFIG = {
    types: ["feat"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-magic-palm",
    },
  };

  /**
   * @override
   * @hidden
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isFeature = true;

    const item = this.item;
    const system = item.system;

    context.isClassFeature = system.subType === "classFeat";
    context.isTemplate = system.subType === "template";

    context.abilityTypes = Object.fromEntries(
      Object.entries(pf1.config.abilityTypes).map(([key, { short, long }]) => [key, `${long} (${short})`])
    );

    context.showInCombat = ["feat", "classFeat", "racial", "misc"].includes(system.subType);

    return context;
  }
}
