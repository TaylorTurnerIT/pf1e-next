import { ActionItemSheetPF } from "./abstract/action-item-sheet.mjs";

/**
 * Sheet for `buff` type items.
 *
 * @hideconstructor
 */
export class BuffSheetPF extends ActionItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["buff"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-heart-pulse",
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/buff-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/buff-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates, "systems/pf1-next/templates/items/parts/item-sidebar-conditions.hbs"],
    },
    description: {
      ...super.PARTS.description,
      template: "systems/pf1-next/templates/items/tabs/immaterial-description.hbs",
      templates: ["systems/pf1-next/templates/items/parts/item-instructions.hbs"],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/buff-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-actions.hbs",
        "systems/pf1-next/templates/items/parts/item-action-summary.hbs",
        "systems/pf1-next/templates/items/parts/item-notes.hbs",
        "systems/pf1-next/templates/items/parts/item-conditions.hbs",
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
    context.isBuff = true;

    const item = this.item,
      system = item.system;

    context.noDurationTiming = !system.duration.units || ["turn", "combat"].includes(system.duration.units);

    return context;
  }

  _prepareDetails(context, options) {
    context.choices.effectDurations = {
      ...pf1.config.effectDurations,
    };

    for (const key of Object.keys(context.choices.effectDurations)) {
      context.choices.effectDurations[key] = `PF1.Time.Period.${key}.Label`;
    }
  }
}
