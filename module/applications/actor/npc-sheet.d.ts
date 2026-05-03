export {};

declare module "./npc-sheet.mjs" {
  interface NPCHistorySheetPF {
    actor: pf1.documents.ActorPF<pf1.models.actor.NPCModel>;
  }
}
