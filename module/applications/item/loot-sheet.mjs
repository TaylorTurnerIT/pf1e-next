import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `loot` type items.
 *
 * @hideconstructor
 */
export class LootSheetPF extends PhysicalItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["loot"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-gem",
    },
  };

  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/loot-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/loot-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/loot-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-actions.hbs",
        "systems/pf1-next/templates/items/parts/item-action-summary.hbs",
        "systems/pf1-next/templates/items/parts/item-notes.hbs",
        "systems/pf1-next/templates/items/parts/item-size.hbs",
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
    context.isLoot = true;

    return context;
  }
}
