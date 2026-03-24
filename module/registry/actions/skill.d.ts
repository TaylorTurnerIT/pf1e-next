export {};

declare module "./skill.mjs" {
  interface SkillAction extends SubAction {
    /**
     * Base skill ID
     */
    skillId: SkillId;

    /**
     * Base action ID without skill prefix
     */
    actionId: string;
  }
}
