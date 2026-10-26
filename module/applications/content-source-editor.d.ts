export {};

declare module "./content-source-editor.mjs" {
  interface ContentSourceEditor {
    constructor: typeof ContentSourceEditor;

    document: pf1.documents.ItemPF;
  }
}
