export {};

declare module "./item-base.mjs" {
  /**
   * All available subtypes for items.
   */
  type ItemSubtypes =
    | ConsumableType
    | FeatType
    | AmmoType
    | keyof typeof pf1.config.attackTypes
    | keyof typeof pf1.config.classTypes
    | keyof typeof pf1.config.weaponTypes
    | keyof typeof pf1.config.implantTypes
    | keyof typeof pf1.config.buffTypes;

  interface ItemBasePF<Model = pf1.models.item.abstract.BaseItemModel> {
    type: keyof typeof MODELS.ITEM;
    actions: Collection<string, pf1.components.Action>;
    changes: Collection<string, pf1.components.ItemChange>;
    scriptCalls: Collection<string, pf1.components.ItemScriptCall>;
    links: {
      charges: ItemPF | null;
    };
    system: Model;
  }
}
