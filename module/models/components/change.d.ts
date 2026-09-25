export {};

declare module "./change.mjs" {
  interface Change {
    /**
     * @hidden
     */
    constructor: typeof Change;

    _id: string;
    formula: string;
    /**
     * @defaultValue `add`
     */
    operator: "add" | "set";
    /**
     * Target
     */
    target?: BuffTarget;
    /**
     * Target category.
     */
    category: string;

    /**
     * Bonus type.
     *
     * @defaultValue `untyped`
     */
    type: ModifierType;
    /**
     * Priority.
     *
     * Higher value means earlier evaluation. Negative values are valid.
     *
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
    flavor?: string;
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
    /**
     * @category Document
     */
    parent?: pf1.documents.ItemPF | pf1.documents.ActorPF;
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
  }>
  & Partial<
    Pick<
      Change,
        "formula" | "operator" | "target" | "type" | "priority" | "value" | "flavor" | "continuous" | "builtIn"
    >
  >;

  type ChangeTarget = {
    label: string;
    untyped: boolean;
    valid: boolean;
    category: keyof typeof pf1.config.buffTargetCategories;
  };
}
