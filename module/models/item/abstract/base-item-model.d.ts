export {};

declare module "./base-item-model.mjs" {
  interface BaseItemModel {
    /**
     * @hidden
     */
    constructor: typeof BaseItemModel;

    tag?: Slug;
    tags: Set<FreeText>;
    subType?: string;

    description: {
      value: HTML;
      instructions: HTML;
      summary: FreeText;
    };

    classSkills: Set<SkillId>;
    languages?: Set<Language>;
    weaponProf?: pf1.documents.components.Trait<WeaponProficiency>;
    armorProf?: pf1.documents.components.Trait<ArmorProficiency>;

    changes?: Record<string, pf1.models.components.Change>;
    changeFlags?: Set<ChangeFlag>;
    scriptCalls: Record<string, pf1.models.components.ScriptCall>;
    contextNotes?: Record<string, pf1.models.components.ContextNote>;
    flags: {
      boolean: Set<Slug>;
      dictionary: Record<Slug, FreeText | number>;
    };
    links: {
      children: Array<pf1.models.components.LinkModel>;
      supplements: Array<pf1.models.components.LinkModel>;
    };
    sources: Array<pf1.models.components.SourceModel>;

    /**
     * @hidden
     */
    parent: ItemPF;
  }
}
