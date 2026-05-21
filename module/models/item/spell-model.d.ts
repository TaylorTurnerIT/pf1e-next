export {};

declare module "./spell-model.mjs" {
  interface SpellModel {
    /**
     * @hidden
     */
    constructor: typeof SpellModel;

    learnedAt: {
      class?: Record<keyof typeof pf1.config.classCasterType, number>;
      domain?: Record<Slug, number>;
      subDomain?: Record<Slug, number>;
      elementalSchool?: Record<Slug, number>;
      bloodline?: Record<Slug, number>;
    };
    level: number;
    clOffset?: number;
    slOffset?: number;
    school: SpellSchool;
    subschool: Set<SpellSubschool>;
    descriptors: Set<SpellDescriptor>;
    components: {
      value?: FreeText;
      verbal?: boolean;
      somatic?: boolean;
      thought?: boolean;
      emotion?: boolean;
      material?: boolean;
      focus?: boolean;
      divineFocus?: number;
    };
    materials: {
      value?: FreeText;
      focus?: FreeText;
      gpValue?: number;
    };
    spellbook: Slug | pf1.models.actor.components.SpellbookModel;
    preparation: {
      value: number;
      max: number;
    };
    uses: {
      autoDeductChargesCost?: Formula;
    };
    atWill: boolean;
    sr: boolean;
    domain: boolean;
    /**
     * Number of slots the spell takes to prepare.
     *
     * Defaults to 1 if the data is not present, 0 if the spell is at-will.
     *
     * @defaultValue `1`
     */
    slotCost: number;
    /**
     * Does this spell count as restricted? Opposition school or similar.
     */
    restricted: boolean;
  }

  type SpellData = {
    learnedAt: {
      class?: Record<keyof typeof pf1.config.classCasterType, number>;
      domain?: Record<Slug, number>;
      subDomain?: Record<Slug, number>;
      elementalSchool?: Record<Slug, number>;
      bloodline?: Record<Slug, number>;
    };
    level: number;
    clOffset?: number;
    slOffset?: number;
    school: SpellSchool;
    subschool: Array<SpellSubschool>;
    descriptors: Array<SpellDescriptor>;
    components: {
      value?: FreeText;
      verbal?: boolean;
      somatic?: boolean;
      thought?: boolean;
      emotion?: boolean;
      material?: boolean;
      focus?: boolean;
      divineFocus?: number;
    };
    materials: {
      value?: FreeText;
      focus?: FreeText;
      gpValue?: number;
    };
    spellbook: Slug;
    preparation: {
      value: number;
      max: number;
    };
    uses: {
      autoDeductChargesCost?: Formula;
    };
    atWill: boolean;
    sr: boolean;
    domain: boolean;
    slotCost: number;
    restricted: boolean;
  };

  type ConsumableSpellData = Prettify<
    {
      type: "consumable";
    } & BaseDocumentData & {
        system: {
          subType: "wand" | "scroll" | "potion";
          spellType: SpellKind;
          description: {
            value: HTML;
          };
          identified: boolean;
          unidentified: {
            name: string;
          };
          cl: number;
          aura: { school: string };
          uses: {
            per: "single";
            value: number;
            maxFormula: Formula;
            pricePerUse: number;
          };
          price: number;
          hardness: number;
          hp: { value: number; max: number };
          actions: Record<string, object>;
          sources: Array<object>;
        };
      }
  >;
}
