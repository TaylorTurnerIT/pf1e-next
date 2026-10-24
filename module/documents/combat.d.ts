export {};

declare module "./combat.mjs" {
  interface CombatPF {
    readonly combatant?: pf1.documents.CombatantPF;
  }
}
