export {};

declare module "./spell-sheet.mjs" {
  interface SpellSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.SpellModel>;
  }
}
