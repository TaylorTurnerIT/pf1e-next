import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";
import {
  FORGE_PART_CONFIG,
  FORGE_SHEET_ACTIONS,
  attachForgeTabToConfig,
  bindForgeDomListeners,
  handleForgeNamelessChange,
  prepareForgePartContext,
} from "./weapon-sheet.mjs";

const FORGE_ELIGIBLE_EQUIPMENT_SUBTYPES = new Set(["armor", "shield"]);

/**
 * Determine whether an equipment item is eligible to display the Magic Item Forge tab.
 *
 * @param {object} item
 * @returns {boolean}
 */
export function isForgeEligibleEquipment(item) {
  return FORGE_ELIGIBLE_EQUIPMENT_SUBTYPES.has(item?.system?.subType);
}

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
    actions: {
      ...FORGE_SHEET_ACTIONS,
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
    forge: { ...FORGE_PART_CONFIG },
  };

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);
    if (group === "primary") {
      if (isForgeEligibleEquipment(this.item)) {
        attachForgeTabToConfig(this, config);
      }
      else {
        config.tabs = config.tabs.filter((t) => t.id !== "forge");
      }
    }
    return config;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    if (!isForgeEligibleEquipment(this.item) || this.item.system.showIdentified === false) {
      delete parts.forge;
    }
    return parts;
  }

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
    context.hasForge = isForgeEligibleEquipment(item);

    // Can be held in different ways
    context.variableHands = ["wondrous", "other"].includes(system.subType);

    return context;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @param {string} partId
   * @param {object} context
   * @param {object} options
   * @returns {Promise<object>}
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (partId === "forge" && isForgeEligibleEquipment(this.item)) {
      prepareForgePartContext(this, context);
    }
    return context;
  }

  /**
   * @override
   * @hidden
   */
  async _onRender(context, options) {
    await super._onRender(context, options);
    if (isForgeEligibleEquipment(this.item)) {
      bindForgeDomListeners(this, this.window?.content ?? this.element);
    }
  }

  /**
   * @override
   * @hidden
   */
  async _onChange(event, target) {
    if (isForgeEligibleEquipment(this.item) && await handleForgeNamelessChange(this, event, target)) {
      return true;
    }
    return super._onChange(event, target);
  }
}
