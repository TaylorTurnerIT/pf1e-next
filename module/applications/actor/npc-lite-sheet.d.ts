export {};

declare module "./npc-lite-sheet.mjs" {
  interface NPCLiteSheetPF {
    readonly actor: pf1.documents.ActorPF<pf1.models.actor.NPCModel>;
  }
}
