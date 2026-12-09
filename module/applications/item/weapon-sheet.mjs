import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `weapon` type items.
 *
 * @hideconstructor
 */
export class WeaponSheetPF extends PhysicalItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["weapon"],
    makeDefault: true,
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-gavel",
    },
    actions: {
      createLinkedAttack: this._onCreateLinkedAttack,
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/weapon-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/weapon-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    description: {
      ...super.PARTS.description,
      templates: [...super.PARTS.description.templates, "systems/pf1-next/templates/items/description/attack-header.hbs"],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/weapon-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-actions.hbs",
        "systems/pf1-next/templates/items/parts/item-action-summary.hbs",
        "systems/pf1-next/templates/items/parts/item-notes.hbs",
        "systems/pf1-next/templates/items/parts/item-size.hbs",
        "systems/pf1-next/templates/items/parts/item-ammo.hbs",
        "systems/pf1-next/templates/items/parts/item-base-types.hbs",
        "systems/pf1-next/templates/items/parts/item-weapon-groups.hbs",
        "systems/pf1-next/templates/items/parts/item-materials.hbs",
        "systems/pf1-next/templates/items/parts/item-aura.hbs",
        "systems/pf1-next/templates/items/parts/item-alignments.hbs",
        "systems/pf1-next/templates/items/parts/item-tags.hbs",
        "systems/pf1-next/templates/items/parts/item-tag.hbs",
      ],
      scrollable: [""],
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
    context.isWeapon = true;

    const item = this.item;
    const system = item.system;

    context.alignments = this._prepareAlignments();

    context.weaponProperties = [...system.properties].map((key) => ({
      id: key,
      label: pf1.config.weaponProperties[key] || key,
    }));

    return context;
  }

  /**
   * Create Linked Attack
   *
   * @private
   * @this {WeaponSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateLinkedAttack(event, target) {
    if (!this.actor) throw new Error(_loc("PF1.Error.ItemNoOwner"));

    const item = this.item;

    if (item.type !== "weapon") throw new Error("Only weapons can be created linked attacks from!");

    const attackItem = pf1.models.item.AttackModel.fromItem(item);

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
