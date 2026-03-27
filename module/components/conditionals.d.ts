export {};

declare module "./conditionals.mjs" {
  interface ItemConditional {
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
    modifiers: Array<ConditionalModifierData>;
  }>;

  interface ItemConditionalModifier {
    _id: string;
    formula: Formula;
    target: string;
    subTarget?: string;
    type: string;
    damageType?: string;
    critical?: ItemChange.Operator;
    /**
     * @category Document
     */
    parent: ItemConditional;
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
