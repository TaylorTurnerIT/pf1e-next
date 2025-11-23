export {};

declare module "./spell-model.mjs" {
  interface SpellModel {
    learnedAt: {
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
    components: {
      value?: string;
      verbal?: boolean;
      somatic?: boolean;
      thought?: boolean;
      emotion?: boolean;
      material?: boolean;
      focus?: boolean;
      divineFocus?: number;
    };
    materials: {
      value?: string;
      focus?: string;
      gpValue?: number;
    };
    spellbook: string | pf1.models.actor.components.SpellbookModel;
    preparation: {
      value?: number;
      max?: number;
    };
    uses: {
      autoDeductChargesCost?: string;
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
    slotCost?: number;
  }
}
