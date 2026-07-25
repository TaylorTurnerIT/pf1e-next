export {};

declare module "./implant-sheet.mjs" {
  interface ImplantSheetPF {
    constructor: typeof ImplantSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.ImplantModel>;
  }
}
