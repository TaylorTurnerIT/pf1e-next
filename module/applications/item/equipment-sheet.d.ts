export {};

declare module "./equipment-sheet.mjs" {
  interface EquipmentSheetPF {
    constructor: typeof EquipmentSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.EquipmentModel>;
  }
}
