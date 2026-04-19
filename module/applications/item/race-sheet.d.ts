export {};

declare module "./race-sheet.mjs" {
  interface RaceSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.RaceModel>;
  }
}
