export {};

declare module "./npc-loot-sheet.mjs" {
  interface NPCLootSheetPF {
    readonly actor: pf1.documents.ActorPF<pf1.models.actor.NPCModel>;
  }
}
