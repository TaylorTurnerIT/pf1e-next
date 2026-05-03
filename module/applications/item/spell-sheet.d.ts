export {};

declare module "./spell-sheet.mjs" {
  interface SpellSheetPF {
    item: pf1.documents.ItemPF<pf1.models.item.SpellModel>;
  }
}
