export {};

declare module "./token.mjs" {
  interface TokenPF {
    constructor: typeof TokenPF;

    document: pf1.documents.TokenDocumentPF;
  }
}
