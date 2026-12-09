import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `consumable` type items.
 *
 * @hideconstructor
 */
export class ConsumableSheetPF extends PhysicalItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["consumable"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-flask",
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/consumable-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/consumable-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/consumable-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-actions.hbs",
        "systems/pf1-next/templates/items/parts/item-action-summary.hbs",
        "systems/pf1-next/templates/items/parts/item-notes.hbs",
        "systems/pf1-next/templates/items/parts/item-aura.hbs",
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
    context.isConsumable = true;

    context.hasSpellType = pf1.const.spellLikeConsumables.has(this.item.subType);

    return context;
  }
}
