export {};

declare module "./weapon-sheet.mjs" {
  interface WeaponSheetPF {
    item: pf1.documents.ItemPF<pf1.models.item.WeaponModel>;
  }
}
