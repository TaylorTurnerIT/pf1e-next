export {};

declare module "./token-hud.mjs" {
  interface TokenHUDPF {
    actor: ActorPF;
    object: TokenPF;
    document: TokenDocumentPF;
  }
}
