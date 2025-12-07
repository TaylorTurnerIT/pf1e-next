export {};

declare module "./link-model.mjs" {
  interface LinkModel {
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
}
