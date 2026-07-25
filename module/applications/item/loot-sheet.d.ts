export {};

declare module "./loot-sheet.mjs" {
  interface LootSheetPF {
    constructor: typeof LootSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.LootModel>;
  }
}
