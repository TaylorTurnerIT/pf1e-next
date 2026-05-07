export {};

declare module "./item-creation-editor.mjs" {
  interface ItemCreationEditor {
    constructor: typeof ItemCreationEditor;

    item: pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>;
  }
}
