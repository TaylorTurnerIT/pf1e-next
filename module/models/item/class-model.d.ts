export {};

declare module "./class-model.mjs" {
  interface ClassModel {
    tag: string;
    subType: string;
    description: {
      value: string;
      instructions: string;
    };
    level: number;
    hd: number;
    customHD: string;
    hp: number;
    bab: string;
    babFormula: string;
    skillsPerLevel: number;
    savingThrows: {
      fort: {
        value: string;
        custom: string;
      };
      ref: {
        value: string;
        custom: string;
      };
      will: {
        value: string;
        custom: string;
      };
    };
    fc: {
      alt: {
        value: number;
        notes: string;
      };
      hp: {
        value: number;
      };
      skill: {
        value: number;
      };
    };
    wealth: string;
    alignment: string;
    classSkills: Set<string>;
    languages: Set<string>;
    weaponProf: Set<string>;
    armorProf: Set<string>;
    changes: Array<ItemChange>;
    changeFlags: Set<string>;
    scriptCalls: Array<ItemScriptCall>;
    contextNotes: Array<ContextNote>;
    flags: {
      boolean: {};
      dictionary: {};
    };
    links: {
      children: Array<LinkModel>;
      classAssociations: Array<LinkModel>;
    };
    parent: ItemPF;
  }
}
