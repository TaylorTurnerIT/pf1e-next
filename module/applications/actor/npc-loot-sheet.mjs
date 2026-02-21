import { ActorSheetPF } from "./abstract/actor-sheet.mjs";

/**
 * Loot sheet for `npc` type actors.
 *
 * @hideconstructor
 */
export class LootSheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = [
    "systems/pf1/templates/actors/npc-sheet-loot.hbs",
    "systems/pf1/templates/actors/limited-sheet.hbs",
  ];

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

  /**
   * @hidden
   * @override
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
        { id: "inventory", label: "PF1.Inventory" },
        { id: "notes", label: "PF1.Notes" },
      ],
    },
  };

  /**
   * @hidden
   * @override
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    parts.form.template = "systems/pf1/templates/actors/npc-sheet-loot.hbs";

    if (!game.user.isGM && this.actor.limited) {
      parts.form.template = "systems/pf1/templates/actors/limited-sheet.hbs";
    }

    return parts;
  }

  get currentPrimaryTab() {
    return "inventory";
  }

  /**
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    context.isLootSheet = true;
    context.sellMultiplier = this.actor.getFlag("pf1", "sellMultiplier");

    const baseCurrency = this.actor.getTotalCurrency({ inLowestDenomination: true });

    // Get total value
    const cpValue = this.calculateTotalItemValue({ inLowestDenomination: true, recursive: true }) + baseCurrency;
    const cpSellValue = this.calculateSellItemValue({ inLowestDenomination: true, recursive: true }) + baseCurrency;

    context.totalValue = pf1.utils.currency.uniform(cpValue);
    const inlineTotalValue = Object.entries(context.totalValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );
    context.sellValue = pf1.utils.currency.uniform(cpSellValue);
    const inlineSellValue = Object.entries(context.sellValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );

    // Set labels
    context.labels ??= {};
    context.labels.totalValue = game.i18n.format("PF1.Containers.TotalValue", {
      currencies: pf1.utils.i18n.join(inlineTotalValue),
    });
    context.labels.sellValue = game.i18n.format("PF1.Containers.SellValue", {
      currencies: pf1.utils.i18n.join(inlineSellValue),
    });

    context.labels.currency = `PF1.Currency.Inline.${this.itemValueDenomination}`;

    // Enrich descriptions
    const notes = context.system.details?.notes?.value;
    if (notes?.length) {
      const enrichHTMLOptions = {
        secrets: context.isOwner,
        rollData: context.rollData,
        relativeTo: this.actor,
        evaluate: false,
      };
      context.notesHTML = await CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions);
    }

    return context;
  }

  /** @inheritDoc */
  _prepareSection(section) {
    super._prepareSection(section);

    // Alter inventory columns
    section.interface = { ...section.interface, value: true, actions: false, noEquip: true };
  }
}
