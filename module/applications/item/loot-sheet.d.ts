export {};

declare module "./loot-sheet.mjs" {
  interface LootSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.LootModel>;
  }
}
