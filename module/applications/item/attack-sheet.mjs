import { ActionItemSheetPF } from "./abstract/action-item-sheet.mjs";

/**
 * Sheet for `attack` type items.
 *
 * @hideconstructor
 */
export class AttackSheetPF extends ActionItemSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1/templates/items/attack.hbs"];

  static SHEET_CONFIG = {
    types: ["attack"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-all-for-one",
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
    context.isAttack = true;

    const item = this.item;
    /** @type {pf1.models.item.AttackModel} */
    const system = item.system;

    const isWeaponLike = system.subType === "weapon";

    // Prepare categories for weapons
    if (isWeaponLike) {
      /*
      system.weapon ??= {};
      system.weapon.category ||= "simple";
      system.weapon.type ||= "1h";
      */
    }

    context.alignments = this._prepareAlignments();

    return context;
  }
}
