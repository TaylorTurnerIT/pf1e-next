export {};

declare module "./token.mjs" {
  interface TokenDocumentPF {
    /**
     * @hidden
     * @category Foundry API
     */
    actorId: string;

    /**
     * @hidden
     */
    _initializedSenses: boolean;

    /**
     * @hidden
     * @category Foundry API
     */
    actor: pf1.documents.ActorPF;
  }
}
