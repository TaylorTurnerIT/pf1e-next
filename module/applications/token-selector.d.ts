import { AbstractDocumentSelectorOptions } from "./abstract-document-selector.mjs";

type Reference = {
  disposition: (typeof CONST.TOKEN_DISPOSITIONS)[keyof typeof CONST.TOKEN_DISPOSITIONS];
};

export type TokenSelectorOptions = AbstractDocumentSelectorOptions & {
  /**
   * Token used as source for later disposition logic.
   */
  reference?: Reference;

  /**
   * Disposition filter for grouping logic.
   *
   * @param source - The source from which to compare dispositions.
   * @param t - The token to filter.
   * @param d - To which disposition filter.
   * @returns Whether it meets the disposition given the logic.
   */
  filter?: (source: Reference, t: TokenDocument, d: TargetDisposition) => boolean;

  /**
   * List of tokens from where to select.
   */
  tokens: TokenDocument[];
};

declare module "./token-selector.mjs" {
  interface TokenSelector {
    options: TokenSelectorOptions;
  }
}
