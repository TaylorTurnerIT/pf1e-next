export {};

declare module "./entry-selector.mjs" {
  interface EntrySelectorOptions extends foundry.applications.api.ApplicationV2.Configuration {
    title?: string;
    flag?: boolean;
    boolean?: boolean;
    flat?: boolean;

    /**
     * The attribute on the document from where to retrieve auto-completion data.
     */
    choicesIdentifier?: string;

    /**
     * Custom options for auto-completion.
     */
    choices?: Record<string, string> | Array<string>;
  }
}
