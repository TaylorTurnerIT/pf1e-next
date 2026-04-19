export {};

declare module "./character-sheet.mjs" {
  interface CharacterSheetPF {
    actor: pf1.documents.actor.ActorPF<pf1.models.actor.CharacterModel>;
  }
}
