export type IndexEntry = {
  /**
   * ID
   */
  _id: string;

  /**
   * Name
   */
  name: string;
  __name:string;

  /**
   * Document type
   */
  type: string;

  /**
   * Image filepath
   */
  img: string;

  /**
   * The {@link CompendiumCollection} this entry is from
   */
  __pack: string;
  __packType: "world" | "system" | "module";
  __packTypeLabel: string;
  __packTypeIcon: string;

  /**
   * Pack label
   */
  __packLabel: string;

  /**
   *
   */
  uuid: string;

  details: Array<object>;
};

declare module "./compendium-browser.mjs" {
  interface CompendiumBrowser {
    /**
     * @hidden
     */
    constructor: typeof CompendiumBrowser;
  }
}
