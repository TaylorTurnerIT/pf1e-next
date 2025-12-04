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
      children?: Array<LinkModel>;
      supplements?: Array<LinkModel>;
    };
    parent?: ItemPF;
  }
}
