export {};

declare module "./spell-model.mjs" {
  interface SpellModel {
    learnedAt?: {
      class?: Record<string, number>;
      domain?: Record<string, number>;
      subDomain?: Record<string, number>;
      elementalSchool?: Record<string, number>;
      bloodline?: Record<string, number>;
    };
    level?: number;
    clOffset?: number;
    slOffset?: number;
    school?: string;
    subschool?: Set<string>;
    descriptors?: Set<string>;
    components?: {
      value?: string;
      verbal?: boolean;
      somatic?: boolean;
      thought?: boolean;
      emotion?: boolean;
      material?: boolean;
      focus?: boolean;
      divineFocus?: number;
    };
    materials?: {
      value?: string;
      focus?: string;
      gpValue?: number;
    };
    spellbook?: string;
    preparation?: {
      value?: number;
      max?: number;
    };
    uses?: {
      autoDeductChargesCost?: string;
    };
    atWill?: boolean;
    sr?: boolean;
    domain?: boolean;
    /**
     * @defaultValue `1`
     */
    slotCost?: number;
  }
}
