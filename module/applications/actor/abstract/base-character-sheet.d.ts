export {};

declare module "./base-character-sheet.mjs" {
  interface BaseCharacterSheetPF {
    constructor: typeof BaseCharacterSheetPF;

    readonly actor: pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>;
    readonly document: pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>;
  }

  type NotificatonEntry = {
    icon: string;
    text: string;
    type: string;
  };

  type ContextSkills = {
    groups: number;
    sets: ReturnType<pf1.documents.ActorPF["getSkillTree"]>;
    background: boolean;
    consolidated: boolean;
    notifications: Array<NotificatonEntry>;
    ranks: ContextSkillRanks;
  };

  type ContextSkillRanks = {
    allowed: number;
    used: number;
    bg: {
      allowed: number;
      used: number;
    };
    transferred: number;
  };
}
