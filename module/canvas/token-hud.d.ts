export {};

declare module "./token-hud.mjs" {
  interface TokenHUDPF {
    actor: pf1.documents.ActorPF;
    object: pf1.canvas.TokenPF;
    document: pf1.documents.TokenDocumentPF;
  }
}
