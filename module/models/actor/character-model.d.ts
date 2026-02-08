export {};

declare module "./character-model.mjs" {
  interface CharacterModel {
    /**
     * @hidden
     */
    constructor: typeof CharacterModel;
  }
}
