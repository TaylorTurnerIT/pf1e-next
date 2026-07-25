export {};

declare module "./class-sheet.mjs" {
  interface ClassSheetPF {
    constructor: typeof ClassSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.ClassModel>;
  }
}
