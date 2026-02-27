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
}
