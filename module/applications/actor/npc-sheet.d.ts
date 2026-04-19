export {};

declare module "./npc-sheet.mjs" {
  interface NPCHistorySheetPF {
    actor: pf1.documents.actor.ActorPF<pf1.models.actor.NPCModel>;
  }
}
