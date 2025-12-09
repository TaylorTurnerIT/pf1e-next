export {};

declare module "./skill.mjs" {
  interface SkillAction extends SubAction {
    /**
     * Base skill ID
     */
    skillId: string;
    /**
     * Base action ID without skill prefix
     */
    actionId: string;
  }
}
