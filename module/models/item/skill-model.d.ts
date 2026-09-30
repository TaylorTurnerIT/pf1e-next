export {};

declare module "./skill-model.mjs" {
  interface SkillModel {
    constructor: typeof SkillModel;

    rank: number;
    identifier: string;
    grouping?: string;
    ability: AbilityId | void;
    sets: Set<keyof typeof pf1.config.skillSets>;
    acp: boolean;
    rt: boolean;
    reference: string;
    custom: boolean;
    parent: pf1.documents.ItemPF<SkillModel>;
  }

  /**
   * Skill data
   */
  type SkillData = {
    identifier: string;
    grouping: string;
    ability: AbilityId | void;
    acp: boolean;
    sets?: Array<keyof typeof pf1.config.skillSets>;
    custom?: boolean;
    reference?: string;
    rank: number;
    rt: boolean;
  };
}
