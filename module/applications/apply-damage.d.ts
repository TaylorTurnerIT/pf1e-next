export type DamageTypeChoice = {
  /**
   * Human-readable Label
   */
  name: string;
  /**
   * Internal ID
   */
  id: string;
  /**
   * Currently active
   */
  active: boolean;
  /**
   * Can be chosen?
   */
  disabled: boolean;
};

export type DamageInstance = {
  immune: boolean;
  isEnergy: boolean;
  isPhysical: boolean;
  isUntyped: boolean;
  typeIds: Set<string>;
  types: Array<string>;
  value: number;
  total: number;
};

export type ApplyDamageTarget = {
  uuid: string;
  actor: pf1.documents.ActorPF;
  name: string;
  instances: Array<DamageInstance>;
  value: number;
  isToken: boolean;
  ratio: number;
  dr: Array<object>;
  activeDR: boolean;
  eres: Array<object>;
  activeER: boolean;
  hardness: number;
  reduction: number;
  reductionChoices: number;
  reductions: {
    hardness: number;
  };
  di: Array<string>;
  dv: Array<string>;
  selected: boolean;

  haveDIV: boolean;
  haveDER: boolean;
};

declare module "./apply-damage.mjs" {
  interface ApplyDamage {
    constructor: typeof ApplyDamage;

    targets: Collection<ApplyDamageTarget>;
  }

  type EnrichedResistanceEntry = {
    types: Array<{ id: string; name: string; data?: object }>;
    amount: number;
    formula: string;
    label: string;
    isDR: boolean;
    isER: boolean;
    custom: boolean;
    hasGeneric: boolean;
    visible: boolean;
    active: boolean;
    typeIds: Array<string>;
    value: number;
  };
}
