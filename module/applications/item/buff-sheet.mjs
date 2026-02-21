import { ActionItemSheetPF } from "./abstract/action-item-sheet.mjs";

/**
 * Sheet for `buff` type items.
 *
 * @hideconstructor
 */
export class BuffSheetPF extends ActionItemSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1/templates/items/buff.hbs"];

  static SHEET_CONFIG = {
    types: ["buff"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-heart-pulse",
    },
  };

  /**
   * @hidden
   * @override
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isBuff = true;

    /** @type {ActorPF} */
    const actor = this.actor;

    const item = this.item;
    /** @type {pf1.models.item.BuffModel} */
    const system = item.system;

    context.noDurationTiming = !system.duration.units || ["turn", "combat"].includes(system.duration.units);

    return context;
  }
}
