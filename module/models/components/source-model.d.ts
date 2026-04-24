export {};

declare module "./source-model.mjs" {
  interface SourceModel {
    /**
     * @hidden
     */
    constructor: typeof SourceModel;
  }

  /**
   * Raw Source data
   */
  type SourceData = Partial<{
    title: string;
    id: string;
    pages: string;
    edition: number;
    errata: string;
    url: string;
    release: string;
    publisher: string;
  }>;
}
