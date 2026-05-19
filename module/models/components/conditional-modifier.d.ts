export {};

declare module "./conditional-modifier.mjs" {
  interface ConditionalModifier {
    /**
     * @hidden
     */
    constructor: typeof ConditionalModifier;

    _id: string;
    formula: Formula;
    target: string;
    subTarget?: string;
    type: string;
    damageType?: string;
    critical?: Change.Operator;
    /**
     * @category Document
     */
    parent: pf1.models.components.Conditional;
  }

  /**
   * Raw Modifier data
   */
  type ConditionalModifierData = Partial<{
    _id: string;
    formula: Formula;
    target: string;
    subTarget: string;
    type: ModifierType;
    damageType: Array<string>;
    critical: string;
  }>;
}
