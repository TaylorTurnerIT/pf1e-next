export {};

declare module "./physical-item-sheet.mjs" {
  interface PhysicalItemSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.PhysicalItemModel>;
  }
}
