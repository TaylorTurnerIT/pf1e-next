export {};

declare module "./token-hud.mjs" {
  interface TokenHUDPF {
    /**
     * @hidden
     * @category Foundry API
     */
    actor: pf1.documents.ActorPF;
    /**
     * @hidden
     * @category Foundry API
     */
    object: pf1.canvas.TokenPF;
    /**
     * @hidden
     * @category Foundry API
     */
    document: pf1.documents.TokenDocumentPF;
  }
}
