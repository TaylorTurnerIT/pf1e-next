export {};

declare module "./link-model.mjs" {
  interface LinkModel {
    /**
     * @hidden
     */
    constructor: typeof LinkModel;

    uuid: string;
    /**
     * Name of the linked item. Pruned if empty or undefined.
     */
    name?: string;
    /**
     * Level associated to the linked item. Pruned if 0 or undefined.
     */
    level?: number;
  }

  /**
   * Raw Link data
   */
  type LinkData = Prettify<{
    name?: string;
    uuid: UUID;
    level?: number;
  }>;
}
