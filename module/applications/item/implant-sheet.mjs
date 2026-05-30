import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `implant` type items.
 *
 * @hideconstructor
 */
export class ImplantSheetPF extends PhysicalItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["implant"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-robot", // FIXME: Something more along the lines of tattoo, prosthetics, grafts, etc.
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1/templates/items/headers/implant-header.hbs"],
    },
    description: {
      ...super.PARTS.description,
      templates: [...super.PARTS.description.templates, "systems/pf1/templates/items/description/implant-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1/templates/items/sidebar/implant-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    details: {
      template: "systems/pf1/templates/items/tabs/implant-details.hbs",
      templates: [
        "systems/pf1/templates/items/parts/item-actions.hbs",
        "systems/pf1/templates/items/parts/item-action-summary.hbs",
        "systems/pf1/templates/items/parts/item-notes.hbs",
        "systems/pf1/templates/items/parts/item-size.hbs",
        "systems/pf1/templates/items/parts/item-aura.hbs",
        "systems/pf1/templates/items/parts/item-tags.hbs",
        "systems/pf1/templates/items/parts/item-tag.hbs",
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
    context.isImplant = true;

    const item = this.item;

    context.subTypes = pf1.config.implantTypes;

    context.isCybertech = item.subType === "cybertech";
    if (context.isCybertech) context.slots = pf1.config.implantSlots.cybertech;

    return context;
  }

  /** @inheritDoc */
  _addSidebarFields(context) {
    super._addSidebarFields(context);

    const inContainer = this.item.inContainer;

    // Implants have different toggle
    const implantedToggle = context.sidebarFields.find((a) => a.name === "system.equipped");
    implantedToggle.name = "system.implanted";
    implantedToggle.label = game.i18n.localize("PF1.Implanted");
    implantedToggle.value = this.item.system.implanted;
    implantedToggle.disabled = inContainer;
  }
}
