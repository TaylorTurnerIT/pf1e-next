export {};

declare module "./combat.mjs" {
  interface CombatPF {
    combatant?: pf1.documents.CombatantPF;
  }
}
