export {};

declare module "./ammo-sheet.mjs" {
  interface AmmoSheetPF {
    constructor: typeof AmmoSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.AmmoModel>;
  }
}
