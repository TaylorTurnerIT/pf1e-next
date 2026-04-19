export {};

declare module "./spellbook-manager.mjs" {
  interface SpellbookManager {
    constructor: typeof SpellbookManager;
    document: pf1.documents.actor.ActorPF;
  }
}
