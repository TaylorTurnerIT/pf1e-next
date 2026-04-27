export {};

declare module "./spellbook-model.mjs" {
  interface SpellbookModel {
    name: string;
    inUse: boolean;
    castPerDayAllOffsetFormula: string;
    preparedAllOffsetFormula: string;
    casterType: string;
    kind: string;
    class: string;
    cl: {
      formula: string;
      offsetFormula: string;
    };
    concentrationFormula: string;
    concentrationNotes: string;
    clNotes: string;
    ability: string;
    autoSlots: boolean;
    abilityScoreBonusSlots: boolean;
    arcaneSpellFailure: boolean;
    hasCantrips: boolean;
    mode: string;
    baseDCFormula: string;
    spellPoints: {
      useSystem: boolean;
      value: number;
      maxFormula: string;
      restoreFormula: string;
    };
    levels: Record<
      string,
      {
        castPerDayOffsetFormula: string;
        preparedOffsetFormula: string;
        base: number;
      }
    >;
    spellSlotAbilityBonusFormula: string;
    domainSlotValue: number;
    noAbilityLimit: boolean;

    restrictions: Set<SpellSchool | SpellSubschool | SpellDescriptor>;

    parent: pf1.models.actor.BaseCharacterModel;
  }

  /**
   * Raw data for spellbook
   */
  type SpellbookData = {
    name: string;
    inUse: boolean;
    castPerDayAllOffsetFormula: string;
    preparedAllOffsetFormula: string;
    casterType: string;
    kind: string;
    class: string;
    cl: {
      formula: string;
      offsetFormula: string;
    };
    concentrationFormula: string;
    concentrationNotes: string;
    clNotes: string;
    ability: string;
    autoSlots: boolean;
    abilityScoreBonusSlots: boolean;
    arcaneSpellFailure: boolean;
    hasCantrips: boolean;
    mode: string;
    baseDCFormula: string;
    spellPoints: {
      useSystem: boolean;
      value: number;
      maxFormula: string;
      restoreFormula: string;
    };
    levels: Record<
      string,
      {
        castPerDayOffsetFormula: string;
        preparedOffsetFormula: string;
        base: number;
      }
    >;
    spellSlotAbilityBonusFormula: string;
    domainSlotValue: number;
    noAbilityLimit: boolean;

    restrictions: Array<SpellSchool | SpellSubschool | SpellDescriptor>;
  };
}
