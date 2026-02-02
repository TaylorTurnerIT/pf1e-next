export {};

declare module "./base-item-model.mjs" {
  interface BaseItemModel {
    constructor: typeof BaseItemModel;

    tag?: string;
    subType?: string;

    description?: {
      value?: string;
      instructions?: string;
      summary?: string;
    };

    classSkills?: Set<string>;
    languages?: Set<string>;
    weaponProf?: pf1.documents.components.Trait<WeaponProficiencies>;
    armorProf?: pf1.documents.components.Trait<ArmorProficiencies>;

    changes?: Array<ItemChange>;
    changeFlags?: Set<ChangeFlags>;
    scriptCalls?: Array<ItemScriptCall>;
    contextNotes?: Array<ContextNote>;
    flags?: {
      boolean?: {};
      dictionary?: {};
    };
    links?: {
      children?: Array<pf1.models.components.LinkModel>;
      supplements?: Array<pf1.models.components.LinkModel>;
    };
    parent?: ItemPF;
  }
}
