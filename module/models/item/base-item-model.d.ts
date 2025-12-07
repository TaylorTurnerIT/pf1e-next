export {};

declare module "./base-item-model.mjs" {
  interface BaseItemModel {
    tag?: string;
    subType?: string;

    description?: {
      value?: string;
      instructions?: string;
      summary?: string;
    };

    classSkills?: Set<string>;
    languages?: Set<string>;
    weaponProf?: Set<string>;
    armorProf?: Set<string>;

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
