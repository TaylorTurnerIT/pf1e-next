export {};

declare module "./skill-model.mjs" {
  interface SkillModel {
    /**
     * @hidden
     */
    constructor: typeof SkillModel;

    subSkills: Record<string, SkillData>;
  }

  interface SkillData {
    /**
     * @hidden
     */
    constructor: typeof SkillData;

    ability: AbilityId;
    rt: boolean;
    acp: boolean;
    rank: number;
    name?: FreeText;
    journal: UUID;
  }
}
