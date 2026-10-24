export {};

declare module "./npc-sheet.mjs" {
  interface NPCHistorySheetPF {
    readonly actor: pf1.documents.ActorPF<pf1.models.actor.NPCModel>;
  }
}
