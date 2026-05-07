export {};

declare module "./action-item-sheet.mjs" {
  interface ActionItemSheetPF {
    constructor: typeof ActionItemSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>;
  }
}
