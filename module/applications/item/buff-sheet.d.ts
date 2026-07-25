export {};

declare module "./buff-sheet.mjs" {
  interface BuffSheetPF {
    constructor: typeof BuffSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.BuffModel>;
  }
}
