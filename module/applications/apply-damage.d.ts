export {};

declare module "./apply-damage.mjs" {
  type DamageTypeChoice = {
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

  type DamageInstance = {
    immune: boolean;
    isEnergy: boolean;
    isPhysical: boolean;
    isUntyped: boolean;
    typeIds: Set<string>;
    types: Array<string>;
    value: number;
    total: number;
  };

  interface ApplyDamageTarget {
    uuid: string;
    actor: ActorPF;
    name: string;
    instances: Array<DamageInstance>;
    value: number;
    isToken: boolean;
    ratio: number;
    dr: Array<object>;
    activeDR: boolean;
    eres: Array<Object>;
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
  }

  interface ApplyDmage {
    targets: Collection<ApplyDamageTarget>;
  }
}
