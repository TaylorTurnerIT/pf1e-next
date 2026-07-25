export {};

declare module "./feature-sheet.mjs" {
  interface FeatureSheetPF {
    constructor: typeof FeatureSheetPF;

    item: pf1.documents.ItemPF<pf1.models.item.FeatureModel>;
  }
}
