export {};

declare module "./html-editor" {
  type HTMLEditorConstructorOpts = {
    document: foundry.abstract.Document | object;
    path: string;
  };

  interface HTMLEditor {
    constructor: typeof HTMLEditor;
  }
}
