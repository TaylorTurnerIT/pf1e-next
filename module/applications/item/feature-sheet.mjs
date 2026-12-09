import { ActionItemSheetPF } from "./abstract/action-item-sheet.mjs";

/**
 * Sheet for `feat` type items.
 *
 * @hideconstructor
 */
export class FeatureSheetPF extends ActionItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["feat"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "pf-icon pf-magic-palm",
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [
        ...super.PARTS.header.templates,
        "systems/pf1-next/templates/items/headers/feat-header.hbs",
        "systems/pf1-next/templates/items/parts/item-summary.hbs",
      ],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/feat-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates],
    },
    description: {
      ...super.PARTS.description,
      template: "systems/pf1-next/templates/items/tabs/immaterial-description.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-instructions.hbs",
        "systems/pf1-next/templates/items/description/effect-header.hbs",
        "systems/pf1-next/templates/items/description/template-header.hbs",
      ],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/feat-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-actions.hbs",
        "systems/pf1-next/templates/items/parts/item-action-summary.hbs",
        "systems/pf1-next/templates/items/parts/item-notes.hbs",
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
    context.isFeature = true;

    const item = this.item;
    const system = item.system;

    context.isClassFeature = system.subType === "classFeat";
    context.isTemplate = system.subType === "template";

    context.abilityTypes = Object.fromEntries(
      Object.entries(pf1.config.abilityTypes).map(([key, { short, long }]) => [key, `${long} (${short})`]),
    );

    context.showInCombat = ["feat", "classFeat", "racial", "misc"].includes(system.subType);

    return context;
  }
}
