export {};

declare module "./token.mjs" {
  interface TokenDocumentPF {
    constructor: typeof TokenDocumentPF;

    /**
     * @hidden
     * @category Foundry API
     */
    readonly actorId: string;

    /**
     * @hidden
     */
    _initializedSenses: boolean;

    /**
     * @hidden
     * @category Foundry API
     */
    readonly actor: pf1.documents.ActorPF;
  }
}
