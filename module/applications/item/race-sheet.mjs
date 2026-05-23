import { ItemSheetPF } from "./abstract/item-sheet.mjs";

/**
 * Sheet for `race` type items.
 *
 * @hideconstructor
 */
export class RaceSheetPF extends ItemSheetPF {
  static PRELOAD_TEMPLATES = [
    "systems/pf1/templates/items/race.hbs",
    "systems/pf1/templates/items/sidebar/race-sidebar.hbs",
  ];

  static SHEET_CONFIG = {
    types: ["race"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-children", // FIXME: Something more relating to race/species
    },
    actions: {
      editSpeeds: this._onEditSpeeds,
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
      (o) => o instanceof pf1.applications.SpeedEditor && o.document === this.item
    );
    app ??= new pf1.applications.SpeedEditor({ document: this.item });
    app.render({ force: true, focus: true });
  }
}
