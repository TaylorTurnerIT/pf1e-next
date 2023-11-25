export type MacroDropData = {
  type: string;
  uuid: string;

  /**
   * Skill ID
   */
  skill?: string;
  /**
   * Spellcasting Profile ID
   */
  profileId?: string;
  /**
   * Attack type
   */
  attack?: string;
  /**
   * Ability key
   */
  ability?: string;
};
