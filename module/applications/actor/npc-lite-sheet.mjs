import { NPCSheetPF } from "./npc-sheet.mjs";

/**
 * Lite sheet for `npc` type actors.
 *
 * @hideconstructor
 */
export class NPCLiteSheetPF extends NPCSheetPF {
  /** @inheritDoc */
  static PRELOAD_TEMPLATES = ["systems/pf1/templates/actors/limited-sheet.hbs"];

  /** @inheritDoc */
  static SHEET_CONFIG = {
    label: "PF1.Sheet.NPCLite",
    types: ["npc"],
    makeDefault: false,
  };

  /** @inheritDoc */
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

  /** @inheritDoc */
  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1/templates/actors/npc-sheet-lite.hbs",
    },
    header: {
      template: "systems/pf1/templates/actors/npc-lite/npc-lite-header.hbs",
      templates: ["systems/pf1/templates/internal/header-notifications.hbs"],
    },
    // Tabs
    summary: {
      template: "systems/pf1/templates/actors/npc-lite/npc-lite-summary.hbs",
      scrollable: [".item-groups-list"],
    },
    notes: {
      template: "systems/pf1/templates/actors/npc-lite/npc-lite-notes.hbs",
      templates: ["systems/pf1/templates/internal/table_magic-items.hbs"],
      scrollable: [""],
    },
  };

  /** @inheritDoc */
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

    if (this.actor.limited) {
      parts.main.template = "systems/pf1/templates/actors/limited-sheet.hbs";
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
      case "summary":
        this._prepareItems(context, options);
        break;
    }

    return context;
  }

  _prepareItems(context, options) {
    super._prepareItems(context);

    const attackSections = Object.values(pf1.config.sheetSections.combatlite)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of context.items) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      }
      else {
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
