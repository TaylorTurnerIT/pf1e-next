export {};

declare module "./consumable-sheet.mjs" {
  interface ConsumableSheetPF {
    constructor: typeof ConsumableSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.ConsumableModel>;
  }
}
