import { Formula } from "../fields/fields";

export {};

declare module "./class-model.mjs" {
  interface ClassModel {
    /**
     * @hidden
     */
    constructor: typeof ClassModel;

    subType: keyof typeof pf1.config.classTypes;
    level: number;
    hd: number;
    progression: "" | keyof typeof pf1.config.hitDieProgression;
    customHD: Formula;
    hp: number;
    bab: keyof typeof pf1.config.classBAB;
    babFormula: Formula;
    skillsPerLevel: number;
    savingThrows: {
      fort: {
        value: keyof typeof pf1.config.classSavingThrows;
        custom: Formula;
      };
      ref: {
        value: keyof typeof pf1.config.classSavingThrows;
        custom: Formula;
      };
      will: {
        value: keyof typeof pf1.config.classSavingThrows;
        custom: Formula;
      };
    };
    fc: {
      alt: {
        value: number;
        notes: FreeText;
      };
      hp: {
        value: number;
      };
      skill: {
        value: number;
      };
    };
    wealth: Formula;
    alignment: FreeText;
    links?: {
      children?: Array<pf1.models.components.LinkModel>;
      supplements?: Array<pf1.models.components.LinkModel>;
    };
    casting: {
      type: CasterType;
      progression: keyof typeof pf1.config.caster.progression;
      ability: AbilityId;
      spells: SpellKind;
      domain: number;
      offset: number;
      cantrips: boolean;
    };
  }
}
