export {};

declare module "./container-sheet.mjs" {
  interface ContainerSheetPF {
    constructor: typeof ContainerSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.ContainerModel>;
  }
}
