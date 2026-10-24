export {};

declare module "./character-sheet.mjs" {
  interface CharacterSheetPF {
    readonly actor: pf1.documents.ActorPF<pf1.models.actor.CharacterModel>;
  }
}
