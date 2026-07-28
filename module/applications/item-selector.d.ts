import { AbstractDocumentSelectorOptions } from "./abstract-document-selector.mjs";

export type ItemSelectorOptions = AbstractDocumentSelectorOptions & {
  /**
   * Actor from which to get items from.
   */
  actor: pf1.documents.ActorPF;
  /**
   * Item list to get item from. Used only if actor is undefined.
   */
  items: pf1.documents.ItemPF[];
  /**
   * Filtering callback function.
   */
  filterFunc: function;
  /**
   * Allow empty selection.
   *
   * @defaultValue `true`
   */
  empty: boolean;
};
