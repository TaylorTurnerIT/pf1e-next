import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `loot` type items.
 *
 * @hideconstructor
 */
export class LootSheetPF extends PhysicalItemSheetPF {
  static PRELOAD_TEMPLATES = [
    ...super.PRELOAD_TEMPLATES,
    "systems/pf1/templates/items/loot.hbs",
    "systems/pf1/templates/items/sidebar/loot-sidebar.hbs",
  ];

  static SHEET_CONFIG = {
    types: ["loot"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-gem",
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
    context.isLoot = true;

    return context;
  }
}
