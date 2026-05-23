import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `equipment` type items.
 *
 * @hideconstructor
 */
export class EquipmentSheetPF extends PhysicalItemSheetPF {
  static PRELOAD_TEMPLATES = [
    ...super.PRELOAD_TEMPLATES,
    "systems/pf1/templates/items/equipment.hbs",
    "systems/pf1/templates/items/sidebar/equipment-sidebar.hbs",
  ];

  static SHEET_CONFIG = {
    types: ["equipment"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-battle-gear",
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
