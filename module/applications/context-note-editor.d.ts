export {};

declare module "./context-note-editor.mjs" {
  interface ContextNoteEditor {
    constructor: typeof ContextNoteEditor;
    document: pf1.documents.ItemPF;
  }
}
