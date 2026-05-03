export {};

declare module "./equipment-sheet.mjs" {
  interface EquipmentSheetPF {
    item: pf1.documents.ItemPF<pf1.models.item.EquipmentModel>;
  }
}
