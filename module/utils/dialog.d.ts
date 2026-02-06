import { ActorSelectorOptions } from "@root/applications/actor-selector";
import { ItemSelectorOptions } from "@root/applications/item-selector";
import { TokenSelectorOptions } from "@root/applications/token-selector";

export type GetActorOptions = ActorSelectorOptions & {
  /**
   * Basic filter for actor type, unused if filterFunc is provided.
   */
  type: string;

  /**
   * Return document. If false, return document ID.
   */
  document: boolean;
};

export type GetTargetOptions = Partial<TokenSelectorOptions>;

export type GetItemOptions = ItemSelectorOptions & {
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
};
