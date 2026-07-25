export {};

declare module "./physical-item-sheet.mjs" {
  interface PhysicalItemSheetPF {
    constructor: typeof PhysicalItemSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>;
  }
}
