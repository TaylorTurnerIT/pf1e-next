import { NPCSheetPF } from "./npc-sheet.mjs";

/**
 * Lite sheet for `npc` type actors.
 *
 * @hideconstructor
 */
export class NPCLiteSheetPF extends NPCSheetPF {
  static PRELOAD_TEMPLATES = [
    "systems/pf1/templates/actors/npc-sheet-lite.hbs",
    "systems/pf1/templates/actors/limited-sheet.hbs",
  ];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.NPCLite",
    types: ["npc"],
    makeDefault: false,
  };

  /**
   * @override
   * @hidden
   */
  static DEFAULT_OPTIONS = {
    classes: ["lite"],
    window: {
      icon: "fa-solid fa-child",
    },
    position: {
      width: 420,
      height: 580,
    },
  };

  static PARTS = {
    form: {
      root: true,
      scrollable: [".item-groups-list"],
    },
  };

  static TABS = {
    primary: {
      initial: "summary",
      tabs: [
        { id: "summary", label: "PF1.Summary" },
        { id: "notes", label: "PF1.Notes" },
      ],
    },
  };

  /**
   * @override
   * @hidden
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    parts.form.template = "systems/pf1/templates/actors/npc-sheet-lite.hbs";

    if (!game.user.isGM && this.actor.limited) {
      parts.form.template = "systems/pf1/templates/actors/limited-sheet.hbs";
    }

    return parts;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    context.hasHD = false;

    return context;
  }

  _prepareItems(context) {
    super._prepareItems(context);

    const attackSections = Object.values(pf1.config.sheetSections.combatlite)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of context.items) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      } else {
        console.warn("Could not find a sheet section for", i.name);
      }
    }

    context.attacks = attackSections;
  }

  /** @inheritDoc */
  _focusTabByItem(item) {
    // Only one tab exists for items
    this.changeTab("summary", "primary");
  }
}
