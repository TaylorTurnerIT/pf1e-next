export {};

declare module "./macro-wizard.mjs" {
  interface MacroDropData {
    type: string;
    uuid: string;

    /**
     * Skill ID
     */
    skill?: string;
    /**
     * Spellbook ID
     */
    bookId?: string;
    /**
     * Attack type
     */
    attack?: string;
    /**
     * Ability key
     */
    ability?: string;
  }
}
