export {};

declare module "./npc-loot-sheet.mjs" {
  interface NPCLootSheetPF {
    actor: pf1.documents.ActorPF<pf1.models.actor.NPCModel>;
  }
}
