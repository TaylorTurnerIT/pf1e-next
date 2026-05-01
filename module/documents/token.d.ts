export {};

declare module "./token.mjs" {
  interface TokenDocumentPF {
    /**
     * @hidden
     */
    _initializedSenses: boolean;

    actor?: pf1.documents.actor.ActorPF;
  }
}
