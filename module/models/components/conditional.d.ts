export {};

declare module "./conditional.mjs" {
  interface Conditional extends foundry.abstract.DataModel<ConditionalData> {
    /**
     * @hidden
     */
    constructor: typeof Conditional;

    _id: string;
    name?: string;
    /**
     * @defaultValue `false`
     */
    default: boolean;
    modifiers: Collection<string, pf1.models.components.ConditionalModifier>;
    /**
     * @category Document
     */
    parent: pf1.models.components.Action;
  }

  /**
   * Raw Conditional data
   */
  type ConditionalData = Partial<{
    _id: string;
    name: string;
    default: boolean;
    modifiers: Array<pf1.models.components.ConditionalModifierData>;
  }>;
}
