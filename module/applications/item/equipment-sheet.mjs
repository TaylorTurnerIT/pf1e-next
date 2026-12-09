import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `equipment` type items.
 *
 * @hideconstructor
 */
export class EquipmentSheetPF extends PhysicalItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["equipment"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-battle-gear",
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/equipment-header.hbs"],
    },
    description: {
      ...super.PARTS.description,
      templates: [...super.PARTS.description.templates, "systems/pf1-next/templates/items/description/equipment-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/equipment-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/equipment-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-actions.hbs",
        "systems/pf1-next/templates/items/parts/item-action-summary.hbs",
        "systems/pf1-next/templates/items/parts/item-notes.hbs",
        "systems/pf1-next/templates/items/parts/item-modifications.hbs",
        "systems/pf1-next/templates/items/parts/item-size.hbs",
        "systems/pf1-next/templates/items/parts/item-base-types.hbs",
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
    context.isEquipment = true;

    const item = this.item;
    const system = item.system;

    // Prepare categories for equipment
    context.equipmentCategories = { types: {}, subTypes: {} };
    for (const [k, v] of Object.entries(pf1.config.equipmentTypes)) {
      context.equipmentCategories.types[k] = v._label;
    }
    const subType = system.subType;
    if (subType in pf1.config.equipmentTypes) {
      for (const [k, v] of Object.entries(pf1.config.equipmentTypes[subType])) {
        // Add static targets
        if (!k.startsWith("_")) context.equipmentCategories.subTypes[k] = v;
      }
    }

    // Prepare slots for equipment
    context.equipmentSlots = pf1.config.equipmentSlots.wondrous;

    // Whether the current equipment type has multiple slots
    context.hasMultipleSlots = system.hasSlots;

    context.hasSubCategory = system.isArmor;
    context.isArmorOrShield = system.isArmor;

    // Can be held in different ways
    context.variableHands = ["wondrous", "other"].includes(system.subType);

    return context;
  }
}
