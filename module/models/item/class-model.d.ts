export {};

declare module "./class-model.mjs" {
  interface ClassModel {
    subType: keyof typeof pf1.config.classTypes;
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
    links: {
      children: Array<LinkModel>;
      classAssociations: Array<LinkModel>;
      supplements: Array<LinkModel>;
    };
  }
}
