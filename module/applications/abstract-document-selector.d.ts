export {};

declare module "./abstract-document-selector.mjs" {
  type AbstractDocumentSelectorOptions = {
    selected?: string | string[];
    multiple?: boolean;
    maximum?: number;
    documents?: foundry.abstract.Document[];
    empty?: boolean;
  };

  interface AbstractDocumentSelector {
    options: AbstractDocumentSelectorOptions;
  }
}
