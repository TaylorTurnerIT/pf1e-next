export {};

declare module "./combatant.mjs" {
  interface CombatantPF {
    actor?: pf1.documents.ActorPF;

    token?: pf1.documents.TokenDocumentPF;
  }
}
