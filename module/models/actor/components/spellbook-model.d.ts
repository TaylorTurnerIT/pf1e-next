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
    autoSpellLevelCalculation: boolean;
    autoSpellLevels: boolean;
    psychic: boolean;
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

    parent: pf1.models.actor.BaseCharacterModel;
  }
}
