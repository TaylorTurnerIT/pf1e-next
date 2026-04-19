export {};

declare module "./attack-sheet.mjs" {
  interface AttackSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.AttackModel>;
  }
}
