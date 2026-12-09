import { ActionItemSheetPF } from "./abstract/action-item-sheet.mjs";

/**
 * Sheet for `attack` type items.
 *
 * @hideconstructor
 */
export class AttackSheetPF extends ActionItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["attack"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-all-for-one",
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/attack-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/attack-sidebar.hbs",
      templates: [
        ...super.PARTS.sidebar.templates,
        "systems/pf1-next/templates/items/parts/item-sidebar-enhancement.hbs",
      ],
    },
    description: {
      ...super.PARTS.description,
      template: "systems/pf1-next/templates/items/tabs/immaterial-description.hbs",
      templates: [
        "systems/pf1-next/templates/items/description/attack-header.hbs",
        "systems/pf1-next/templates/items/parts/item-instructions.hbs",
      ],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/attack-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-actions.hbs",
        "systems/pf1-next/templates/items/parts/item-action-summary.hbs",
        "systems/pf1-next/templates/items/parts/item-notes.hbs",
        "systems/pf1-next/templates/items/parts/item-ammo.hbs",
        "systems/pf1-next/templates/items/parts/item-base-types.hbs",
        "systems/pf1-next/templates/items/parts/item-weapon-groups.hbs",
        "systems/pf1-next/templates/items/parts/item-materials.hbs",
        "systems/pf1-next/templates/items/parts/item-alignments.hbs",
        "systems/pf1-next/templates/items/parts/item-tags.hbs",
        "systems/pf1-next/templates/items/parts/item-tag.hbs",
        "systems/pf1-next/templates/items/parts/item-class-link.hbs",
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
    context.isAttack = true;

    const item = this.item;
    const system = item.system;

    const isWeaponLike = system.subType === "weapon";

    context.canMasterwork = ["attack", "item", "misc"].includes(system.subType);

    // Prepare categories for weapons
    if (isWeaponLike) {
      /*
      system.weapon ??= {};
      system.weapon.category ||= "simple";
      system.weapon.type ||= "1h";
      */
    }

    context.alignments = this._prepareAlignments();

    context.weaponProperties = [...system.properties].map((key) => ({
      id: key,
      label: pf1.config.weaponProperties[key] || key,
    }));

    return context;
  }
}
