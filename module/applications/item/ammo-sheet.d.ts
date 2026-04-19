export {};

declare module "./ammo-sheet.mjs" {
  interface AmmoSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.AmmoModel>;
  }
}
