import { ActorSheetPFNPC } from "./npc-sheet.mjs";

export class ActorSheetPFNPCLoot extends ActorSheetPFNPC {
  /**
   * Define default rendering options for the NPC sheet
   *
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

  /** @type {CoinType} */
  get itemValueDenomination() {
    return "gp";
  }

  async getData() {
    const context = await super.getData();

    context.isLootSheet = true;
    context.sellMultiplier = this.actor.getFlag("pf1", "sellMultiplier");

    const baseCurrency = this.actor.getTotalCurrency({ inLowestDenomination: true });

    // Get total value
    const cpValue = this.calculateTotalItemValue({ inLowestDenomination: true, recursive: true }) + baseCurrency;
    const cpSellValue = this.calculateSellItemValue({ inLowestDenomination: true, recursive: true }) + baseCurrency;

    context.totalValue = pf1.utils.currency.split(cpValue, { pad: true });
    context.sellValue = pf1.utils.currency.split(cpSellValue, { pad: true });

    // Set labels
    context.labels ??= {};
    context.labels.totalValue = game.i18n.format("PF1.Containers.TotalValue", context.totalValue);
    context.labels.sellValue = game.i18n.format("PF1.Containers.SellValue", context.sellValue);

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
