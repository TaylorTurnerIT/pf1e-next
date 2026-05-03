export {};

declare module "./base-character-sheet.mjs" {
  interface BaseCharacterSheetPF {
    constructor: typeof BaseCharacterSheetPF;
    actor: pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>;
    document: pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>;
  }
}
