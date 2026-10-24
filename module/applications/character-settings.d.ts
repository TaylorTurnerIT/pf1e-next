export {};

declare module "./character-settings.mjs" {
  interface CharacterSettingsPF {
    constructor: typeof CharacterSettingsPF;

    readonly document: pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>;
  }
}
