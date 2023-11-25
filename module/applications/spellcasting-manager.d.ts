export {};

declare module "./spellcasting-manager.mjs" {
  interface SpellcastingManager {
    constructor: typeof SpellcastingManager;
    document: pf1.documents.ActorPF;
  }
}
