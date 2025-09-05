export {};

declare module "./help-browser.mjs" {
  type HistoryEntry = {
    /**
     * URL
     */
    url: string;

    /**
     * Scroll Position
     */
    scrollTop?: number;
  };
}
