export {};

declare module "./spellbook-model.mjs" {
  type SpellLevelData = {
    castPerDayOffsetFormula: Formula;
    preparedOffsetFormula: Formula;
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
       total:number;
       ability: number;
       remaining: number;
       excess: number
    };
  };

  interface SpellbookModel {
    constructor: typeof SpellbookModel;

    name: string;
    inUse: boolean;
    castPerDayAllOffsetFormula: Formula;
    preparedAllOffsetFormula: Formula;
    mode: keyof typeof pf1.config.caster.type;
    casterType: keyof typeof pf1.config.caster.progression;
    kind: string;
    class: string;
    cl: {
      formula: Formula;
      offsetFormula: string;
      total: number;
      class: number;
    };
    concentrationFormula: Formula;
    concentrationNotes: string;
    clNotes: string;
    ability: AbilityId;
    autoSlots: boolean;
    abilityScoreBonusSlots: boolean;
    arcaneSpellFailure: boolean;
    hasCantrips: boolean;
    baseDCFormula: Formula;
    spellPoints: {
      useSystem: boolean;
      value: number;
      maxFormula: Formula;
      restoreFormula: string;
    };
    levels: Record<string, SpellLevelInfo>;
    spellSlotAbilityBonusFormula: Formula;
    domainSlotValue: number;
    noAbilityLimit: boolean;

    restrictions: Set<SpellSchool | SpellSubschool | SpellDescriptor>;

    isSchool: boolean;
    minSpellLevel: number;
    maxSpellLevel: number;

    parent: pf1.models.actor.abstract.BaseCharacterModel;
  }

  /**
   * Raw data for spellbook
   */
  type SpellbookData = {
    name: string;
    inUse: boolean;
    castPerDayAllOffsetFormula: Formula;
    preparedAllOffsetFormula: Formula;
    casterType: string;
    kind: string;
    class: string;
    cl: {
      formula: Formula;
      offsetFormula: Formula;
    };
    concentrationFormula: Formula;
    concentrationNotes: string;
    clNotes: string;
    ability: string;
    autoSlots: boolean;
    abilityScoreBonusSlots: boolean;
    arcaneSpellFailure: boolean;
    hasCantrips: boolean;
    mode: string;
    baseDCFormula: Formula;
    spellPoints: {
      useSystem: boolean;
      value: number;
      maxFormula: Formula;
      restoreFormula: string;
    };
    levels: Record<string, SpellLevelData>;
    spellSlotAbilityBonusFormula: string;
    domainSlotValue: number;
    noAbilityLimit: boolean;

    restrictions: Array<SpellSchool | SpellSubschool | SpellDescriptor>;
  };
}
