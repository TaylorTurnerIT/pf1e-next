export {};

declare module "./attack-sheet.mjs" {
  interface AttackSheetPF {
    constructor: typeof AttackSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.AttackModel>;
  }
}
