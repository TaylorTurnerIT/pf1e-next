export {};

declare module "./combatant.mjs" {
  interface CombatantPF {
    readonly actor?: pf1.documents.ActorPF;

    readonly token?: pf1.documents.TokenDocumentPF;
  }
}
