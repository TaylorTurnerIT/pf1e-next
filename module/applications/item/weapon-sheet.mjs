import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `weapon` type items.
 *
 * @hideconstructor
 */
export class WeaponSheetPF extends PhysicalItemSheetPF {
  static PRELOAD_TEMPLATES = [...super.PRELOAD_TEMPLATES, "systems/pf1/templates/items/weapon.hbs"];

  static SHEET_CONFIG = {
    types: ["weapon"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-gavel",
    },
    actions: {
      createLinkedAttack: this._onCreateLinkedAttack,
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
    context.isWeapon = true;

    context.alignments = this._prepareAlignments();

    return context;
  }

  /**
   * Create Linked Attack
   *
   * @private
   * @this {ItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateLinkedAttack(event, target) {
    if (!this.actor) throw new Error(game.i18n.localize("PF1.Error.ItemNoOwner"));

    if (this.item.type !== "weapon") throw new Error("Only weapons can be created linked attacks from!");

    const item = this.item;

    const attackItem = pf1.documents.item.ItemAttackPF.fromItem(item);

    // Show in quickbar only if if the original item is there
    attackItem.system.showInQuickbar = item.system.showInQuickbar;

    // Create attack
    const newAttack = await Item.implementation.create(attackItem, { parent: this.actor });
    if (!newAttack) throw new Error("Failed to create attack from weapon");

    // Disable quick use of original weapon
    await item.update({ "system.showInQuickbar": false });

    // Create link
    await item.createItemLink("children", newAttack, undefined, { interactive: true });

    // Notify user
    ui.notifications.success("PF1.Notifications.CreatedAttack", { format: { item: item.name } });
  }
}
