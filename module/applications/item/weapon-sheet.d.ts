export {};

declare module "./weapon-sheet.mjs" {
  interface WeaponSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.WeaponModel>;
  }
}
