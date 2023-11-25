export {};

declare module "./spellcasting-model.mjs" {

  type SpellLevelData = {
    castsFormula: Formula;
    preparedFormula: Formula;
    base: number;
  };

  type SpellLevelInfo = SpellLevelData & {
    invalid: boolean;
    valid: boolean;

    /**
     * Remaining casts or unprepared slots
     */
    value: number;
    /**
     * Base slots
     */
    base: number | null;
    /**
     * Maximum any slots
     */
    max: number;

    casts: { unused: number; max: number };
    known: { unused: number; max: number };
    preparation: { unused: number; max: number; domain: number };
    domain: { unused: number; max: number; used: number; excess: number };
    slots: {
      /**
       * Normal slots used
       */
      used: number;
      /**
       * Normal slots
       */
      max: number;
      /**
       * Normal & Domain slots
       */
      total: number;
      ability: number;
      remaining: number;
      excess: number;
    };
  };

  /**
   * Raw data for a spellcasting profile
   */
  type SpellcastingData = {
    identifier: string;
    class?: string;
    classOffset?: Formula;
    kind?: SpellKind;
    type: keyof typeof pf1.config.spellcasting.type;
    scale: keyof typeof pf1.config.spellcasting.scale;
    cantrips?: {
      enabled: boolean;
      limited: boolean;
    };
    ability?: keyof typeof pf1.config.abilities;
    asf?: {
      enabled: boolean;
    };
    casts?: {
      formula: Formula;
    };
    preparation?: {
      formula: Formula;
    };
    slots?: {
      auto: boolean;
      ability: {
        auto: boolean;
        formula: Formula;
      };
      domain: {
        formula: Formula;
      };
    };
    cl?: {
      formula: Formula;
    };
    dc: {
      formula: Formula;
    };
    spellPoints: {
      enabled: boolean;
      offset: number;
      maxFormula: Formula;
      restore: Formula;
    };
    levels: Record<string, SpellLevelData>;
    noAbilityLimit: boolean;
    restrictions: Array<SpellSchool | SpellSubschool | SpellDescriptor>;
  };

  interface SpellcastingModel {
    constructor: typeof SpellcastingModel;

    identifier: string;
    class: string;
    classOffset?: Formula;
    kind: SpellKind;
    type: keyof typeof pf1.config.spellcasting.type;
    scale: keyof typeof pf1.config.spellcasting.scale;
    cantrips: {
      enabled: boolean;
      limited: boolean;
    };
    ability: keyof typeof pf1.config.abilities | "";
    asf: {
      enabled: boolean;
    };
    casts?: {
      formula: Formula;
    };
    preparation?: {
      formula: Formula;
    };
    slots: {
      auto: boolean;
      ability: {
        auto: boolean;
        formula: Formula;
      };
      domain: {
        formula: Formula;
      };
    };
    cl: {
      formula: Formula;
    };
    dc: {
      formula: Formula;
    };
    spellPoints: {
      enabled: boolean;
      value: number;
      maxFormula: Formula;
      restore: Formula;
    };
    levels: Record<string, SpellLevelInfo>;
    noAbilityLimit: boolean;
    restrictions: Set<SpellSchool | SpellSubschool | SpellDescriptor>;

    minSpellLevel: number;
    maxSpellLevel: number;

    /**
     * @hidden
     */
    parent: pf1.documents.ItemPF<SpellcastingModel>;
  }
}
