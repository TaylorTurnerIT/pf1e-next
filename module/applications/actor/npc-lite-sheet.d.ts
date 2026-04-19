export {};

declare module "./npc-lite-sheet.mjs" {
  interface NPCLiteSheetPF {
    actor: pf1.documents.actor.ActorPF<pf1.models.actor.NPCModel>;
  }
}
