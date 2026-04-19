export {};

declare module "./consumable-sheet.mjs" {
  interface ConsumableSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.ConsumableModel>;
  }
}
