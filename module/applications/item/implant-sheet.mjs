import { PhysicalItemSheetPF } from "./abstract/physical-item-sheet.mjs";

/**
 * Sheet for `implant` type items.
 *
 * @hideconstructor
 */
export class ImplantSheetPF extends PhysicalItemSheetPF {
  static PRELOAD_TEMPLATES = [...super.PRELOAD_TEMPLATES, "systems/pf1/templates/items/implant.hbs"];

  static SHEET_CONFIG = {
    types: ["implant"],
    makeDefault: true,
  };

  static DEFAULT_OPTIONS = {
    window: {
      icon: "fa-solid fa-robot", // FIXME: Something more along the lines of tattoo, prosthetics, grafts, etc.
    },
  };

  /**
   * @hidden
   * @override
   * @param {object} options
   * @returns {object}
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isImplant = true;

    /** @type {ActorPF} */
    const actor = this.actor;

    const item = this.item;
    /** @type {pf1.models.item.ImplantModel} */
    const system = item.system;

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
