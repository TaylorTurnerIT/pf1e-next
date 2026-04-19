export {};

declare module "./equipment-sheet.mjs" {
  interface EquipmentSheetPF {
    item: pf1.documents.item.ItemPF<pf1.models.item.EquipmentModel>;
  }
}
