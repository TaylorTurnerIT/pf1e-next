import { ActorSheetPF } from "./abstract/actor-sheet.mjs";

/**
 * Loot sheet for `npc` type actors.
 *
 * @hideconstructor
 */
export class LootSheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1-next/templates/actors/limited-sheet.hbs"];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.NPCLoot",
    types: ["npc"],
    makeDefault: false,
    canBeDefault: false,
  };

  /**
   * Define default rendering options for the NPC sheet
   *
   * @hidden
   * @returns {object}
   */
  static DEFAULT_OPTIONS = {
    classes: ["loot"],
    window: {
      icon: "fa-solid fa-box",
    },
    tabs: [
      { navSelector: "nav.tabs", contentSelector: "section.primary-body", initial: "inventory", group: "primary" },
    ],
    position: {
      width: 620,
      height: 420,
    },
  };

  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1-next/templates/actors/npc-sheet-loot.hbs",
    },
    header: {
      template: "systems/pf1-next/templates/actors/npc-loot/npc-loot-header.hbs",
    },
    inventory: {
      template: "systems/pf1-next/templates/actors/npc-loot/npc-loot-inventory.hbs",
      templates: [
        "systems/pf1-next/templates/actors/parts/actor-inventory-contents.hbs",
        "systems/pf1-next/templates/tooltips/item-weight-tooltip.hbs",
        "systems/pf1-next/templates/actors/parts/actor-currency.hbs",
      ],
      scrollable: [".item-groups-list"],
    },
    notes: {
      template: "systems/pf1-next/templates/actors/npc-loot/npc-loot-notes.hbs",
      templates: ["systems/pf1-next/templates/internal/table_magic-items.hbs"],
      scrollable: [".editor-content"],
    },
  };

  /**
   * @override
   * @hidden
   */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    controls.findSplice((c) => c.action === "rest");
    controls.findSplice((c) => c.action === "defensesCard");
    return controls;
  }

  static TABS = {
    primary: {
      initial: "inventory",
      tabs: [
        { id: "inventory", label: "PF1.Inventory.Label" },
        { id: "notes", label: "PF1.Notes" },
      ],
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderParts(options) {
    if (this.limited) {
      return {
        limited: {
          // TODO: Custom limited sheet
          template: "systems/pf1-next/templates/actors/limited-sheet.hbs",
        },
      };
    }

    return super._configureRenderParts(options);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderOptions(options) {
    if (this.limited) {
      options.position ??= {};
      Object.assign(options.position, {
        width: 480,
        height: "auto",
      });
    }

    return super._configureRenderOptions(options);
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    context.isLootSheet = true;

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
      case "header":
        context.sellMultiplier = this.actor.getFlag("pf1-next", "sellMultiplier");
        context.defaultSellMultiplier = pf1.config.saleRatios.default ?? 1;
        break;
      case "inventory": {
        this._prepareInventory(context);
        const baseCurrency = this.actor.system.getCurrency({ pool: "all" });
        this._addItemsValue(context, baseCurrency);
        this._prepareEncumbrance(context);
        break;
      }
      case "notes":
        await this._prepareNotes(context);
        break;
    }

    return context;
  }

  /**
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   */
  async _prepareNotes(context) {
    const enrichOptions = {
      secrets: context.isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    const notes = context.system.details?.notes?.value;
    if (notes) {
      context.notesHTML = await CONFIG.ux.TextEditor.enrichHTML(notes, enrichOptions);
    }
    else {
      const noDesc = "<p class='placeholder'>" + _loc("PF1.NoNotes") + "</p>";
      context.notesHTML = noDesc;
    }
  }

  /** @inheritDoc */
  _prepareSection(section) {
    super._prepareSection(section);

    // Alter inventory columns
    section.interface = { ...section.interface, value: true, actions: false, noEquip: true };
  }

  _prepareEncumbrance(context) {
    /** @type {pf1.models.actor.abstract.BaseCharacterModel} */
    const system = this.actor.system;
    const { encumbrance } = system.attributes;
    const carriedWeight = encumbrance.carriedWeight;

    context.encumbrance = {
      value: encumbrance.carriedWeight,
      carryLabel: pf1.settings.weight.metric
        ? _loc("PF1.CarryLabelKg", { kg: carriedWeight })
        : _loc("PF1.Carry.Label", { lbs: carriedWeight }),
    };
  }
}
