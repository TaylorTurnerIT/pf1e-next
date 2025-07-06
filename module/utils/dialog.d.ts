export {};

declare module "./dialog.mjs" {
  interface GetActorOptions extends ActorSelectorOptions {
    /**
     * Basic filter for actor type, unused if filterFunc is provided.
     */
    type: string;

    /**
     * Return document. If false, return document ID.
     */
    document: boolean;
  }

  interface GetItemOptions extends ItemSelectorOptions {
    /**
     * Basic filter for item type, unused if filterFunc is provided.
     */
    type: string;

    /**
     * Basic filter for item subtype, unused if filterFunc is provided.
     */
    subType: string;

    /**
     * Return document. If false, return document ID.
     */
    document: boolean;
  }
}
