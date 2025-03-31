export {};

declare module "./apply-damage.mjs" {
  interface ApplyDamageTarget {
    uuid: string;
    actor: ActorPF;
    name: string;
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
}
