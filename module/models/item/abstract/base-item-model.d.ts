export {};

declare module "./base-item-model.mjs" {
  /**
   * Data required to render an item's summary or chat card, including descriptions and properties/tags/labels
   */
  type ChatData = object
    & Partial<{
      /**
       * The item's enriched description as appropriate for the current user
       */
      description: string;

      /**
       * The item's full enriched description when identified
       */
      identifiedDescription: string;

      /**
       * The item's enriched description when unidentified
       */
      unidentifiedDescription: string;

      /**
       * Additional header
       */
      headerDescription: string;

      /**
       * Additional footer
       */
      footerDescription: string;

      /**
       * The enriched description of a specific action
       */
      actionDescription?: string;

      /**
       * Additional label groups for the item and the action
       */
      properties: LabelGroup[];
    }>;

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
      /**
       * Items inheriting charges from this one.
       */
      charges: Array<object>;
    };
    sources: Array<pf1.models.components.SourceModel>;

    /**
     * @hidden
     */
    parent: pf1.documents.ItemPF;
  }
}
