import { ItemSheetPF } from "./abstract/item-sheet.mjs";

/**
 * Sheet for `race` type items.
 *
 * @hideconstructor
 */
export class RaceSheetPF extends ItemSheetPF {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["race"],
    makeDefault: true,
  };

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-children", // FIXME: Something more relating to race/species
    },
    actions: {
      editSpeeds: this._onEditSpeeds,
    },
  };

  static PARTS = {
    ...super.PARTS,
    header: {
      ...super.PARTS.header,
      templates: [...super.PARTS.header.templates, "systems/pf1-next/templates/items/headers/race-header.hbs"],
    },
    sidebar: {
      template: "systems/pf1-next/templates/items/sidebar/race-sidebar.hbs",
      templates: [...super.PARTS.sidebar.templates, "systems/pf1-next/templates/items/parts/item-sidebar-creatureTypes.hbs"],
    },
    description: {
      ...super.PARTS.description,
      template: "systems/pf1-next/templates/items/tabs/immaterial-description.hbs",
      templates: ["systems/pf1-next/templates/items/parts/item-instructions.hbs"],
    },
    details: {
      template: "systems/pf1-next/templates/items/tabs/race-details.hbs",
      templates: [
        "systems/pf1-next/templates/items/parts/item-creature-type.hbs",
        "systems/pf1-next/templates/items/parts/item-size.hbs",
        "systems/pf1-next/templates/items/parts/item-tags.hbs",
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
    context.isRace = true;

    const item = this.item;
    const system = item.system;

    // Speeds
    context.speeds = [];
    for (const key of pf1.const.movementKeys) {
      const value = system.speeds?.[key] ?? 0;
      if (value === 0) continue;
      let descriptor;
      if (key === "fly") {
        const fm = system.speeds.flyManeuverability || "average";
        descriptor = `PF1.Movement.FlyManeuverability.Quality.${fm}`;
      }
      context.speeds.push({
        value: pf1.utils.convertDistance(value)[0],
        mode: key,
        label: `PF1.Movement.Mode.${key}`,
        descriptor,
      });
    }

    return context;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    switch (partId) {
      case "changes":
        context.hideCreatureType = true; // Displayed on details tab
        break;
    }

    return context;
  }

  /**
   * Edit Movement Speeds
   *
   * @private
   * @this {RaceSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditSpeeds(event, target) {
    event.preventDefault();

    let app = Object.values(this.item.apps).find(
      (o) => o instanceof pf1.applications.SpeedEditor && o.document === this.item,
    );
    app ??= new pf1.applications.SpeedEditor({ document: this.item });
    app.render({ force: true, focus: true });
  }
}
