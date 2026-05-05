export {};

declare module "./conditional.mjs" {
  interface Conditional {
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
    modifiers: Collection<ItemConditionalModifier>;
    /**
     * @category Document
     */
    parent: ItemAction;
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
