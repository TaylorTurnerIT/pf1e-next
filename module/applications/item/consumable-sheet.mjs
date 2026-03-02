import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `consumable` type items.
 *
 * @hideconstructor
 */
export class ConsumableSheetPF extends PhysicalItemSheetPF {
  static PRELOAD_TEMPLATES = [...super.PRELOAD_TEMPLATES, "systems/pf1/templates/items/consumable.hbs"];

  static SHEET_CONFIG = {
    types: ["consumable"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-flask",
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
    context.isConsumable = true;

    /** @type {ActorPF} */
    const actor = this.actor;

    const item = this.item;
    /** @type {pf1.models.item.ConsumableModel} */
    const system = item.system;

    context.hasSpellType = pf1.const.spellLikeConsumables.has(item.subType);

    return context;
  }
}
