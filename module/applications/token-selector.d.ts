import { AbstractDocumentSelectorOptions } from "./abstract-document-selector.mjs";

export type TokenSelectorOptions = AbstractDocumentSelectorOptions & {
  /**
   * Token used as source for later disposition logic.
   */
  sourceToken?: TokenDocument;

  /**
   * Disposition filter for grouping logic.
   *
   * @param source - The source from which to compare dispositions.
   * @param t - The token to filter.
   * @param d - To which disposition filter.
   * @returns Whether it meets the disposition given the logic.
   */
  filter?: (source: TokenDocument, t: TokenDocument, d: TargetDisposition) => boolean;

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
