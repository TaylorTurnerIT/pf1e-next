export {};

declare module "./change.mjs" {
  interface ItemChange {
    _id: string;
    formula: string;
    operator: "add" | "set";
    target: BuffTarget;
    /**
     * Target category.
     */
    category: string;

    type: keyof typeof pf1.config.bonusTypes;
    priority: number;
    value?: number;
    flavor?: string;
    continuous?: boolean;
    /**
     * @category Document
     */
    parent?: ItemPF | ActorPF;
  }

  /**
   * Raw Change data.
   */
  type ChangeData = Partial<{
    /**
     * ID
     *
     * @defaultValue Randomized
     */
    _id: string;
    /**
     *
     */
    formula: string;
    /**
     * @defaultValue `add`
     */
    operator: "add" | "set";
    /**
     * Target
     */
    target: keyof typeof pf1.config.buffTargets;
    /**
     * Bonus type.
     *
     * @defaultValue `untyped`
     */
    type: keyof typeof pf1.config.bonusTypes;
    /**
     * @defaultValue `0`
     */
    priority: number;
    /**
     * Resolved value or description.
     *
     * @remarks - Not saved.
     */
    value: number | string;
    /**
     * Label.
     *
     * @remarks - Not saved.
     */
    flavor: string;
    /**
     * Is this continuously applied change.
     *
     * @remarks - Not saved.
     */
    continuous: boolean;
    /**
     * Is this built-in value (e.g. base value or something produced on fly).
     *
     * @remarks - Not saved.
     */
    builtIn: boolean;
  }>;
}
