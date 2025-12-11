import { ActorSheetPFNPC } from "./npc-sheet.mjs";

export class ActorSheetPFNPCLoot extends ActorSheetPFNPC {
  /**
   * Define default rendering options for the NPC sheet
   *
   * @hidden
   * @returns {object}
   */
  static get defaultOptions() {
    const options = super.defaultOptions;
    return {
      ...options,
      classes: [...options.classes, "loot"],
      tabs: [
        { navSelector: "nav.tabs", contentSelector: "section.primary-body", initial: "inventory", group: "primary" },
      ],
      width: 620,
      height: 420,
    };
  }

  get template() {
    return "systems/pf1/templates/actors/npc-sheet-loot.hbs";
  }

  get currentPrimaryTab() {
    return "inventory";
  }

  /**
   * @hidden
   * @override
   */
  async getData() {
    const context = await super.getData();

    context.isLootSheet = true;
    context.sellMultiplier = this.actor.getFlag("pf1", "sellMultiplier");

    const baseCurrency = this.actor.getTotalCurrency({ inLowestDenomination: true });

    // Get total value
    const cpValue = this.calculateTotalItemValue({ inLowestDenomination: true, recursive: true }) + baseCurrency;
    const cpSellValue = this.calculateSellItemValue({ inLowestDenomination: true, recursive: true }) + baseCurrency;

    context.totalValue = pf1.utils.currency.split(cpValue, { standard: true, pad: true });
    const inlineTotalValue = Object.entries(context.totalValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );
    context.sellValue = pf1.utils.currency.split(cpSellValue, { standard: true, pad: true });
    const inlineSellValue = Object.entries(context.sellValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );

    // Set labels
    context.labels ??= {};
    context.labels.totalValue = game.i18n.format("PF1.Containers.TotalValue", {
      currencies: pf1.utils.i18n.join(inlineTotalValue, "c", false),
    });
    context.labels.sellValue = game.i18n.format("PF1.Containers.SellValue", {
      currencies: pf1.utils.i18n.join(inlineSellValue, "c", false),
    });

    context.labels.currency = `PF1.Currency.Inline.${this.itemValueDenomination}`;

    return context;
  }

  /** @inheritDoc */
  _prepareSection(section) {
    super._prepareSection(section);

    // Alter inventory columns
    section.interface = { ...section.interface, value: true, actions: false, noEquip: true };
  }
}
