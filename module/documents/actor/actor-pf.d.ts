export {};

declare module "./actor-pf.mjs" {
  interface ClassInfo {
    _id: string;
    level: number;
    unlevel: number;
    name: string;
    hd: number;
    hitDice: number;
    mythicTier: number;
    bab: number;
    hp: undefined;
    type: string;
    isBase: boolean;
    isMythic: boolean;
    savingThrows: {
      fort: number;
      ref: number;
      will: number;
    };
    casting: {
      type: string;
      progression: string;
      ability: string;
      spells: string;
      domain: number;
      offset: number;
      cantrips: boolean;
    };
    fc: {
      hp: number;
      skill: number;
      alt: number;
    };
  }

  interface ActorPF {
    classes: Record<string, ClassInfo>;
  }
}
