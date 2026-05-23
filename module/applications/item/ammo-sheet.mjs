import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `ammo` type items.
 *
 * @hideconstructor
 */
export class AmmoSheetPF extends PhysicalItemSheetPF {
  static PRELOAD_TEMPLATES = [
    ...super.PRELOAD_TEMPLATES,
    "systems/pf1/templates/items/ammo.hbs",
    "systems/pf1/templates/items/sidebar/ammo-sidebar.hbs",
  ];

  static SHEET_CONFIG = {
    types: ["ammo"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-spear-head",
    },
  };

  /**
   * @override
   * @hidden
   */
  static PARTS = {
    ...super.PARTS,
    sidebar: {
      ...super.PARTS.sidebar,
      template: "systems/pf1/templates/items/sidebar/ammo-sidebar.hbs",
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
    context.isAmmo = true;

    context.alignments = this._prepareAlignments();

    return context;
  }
}
