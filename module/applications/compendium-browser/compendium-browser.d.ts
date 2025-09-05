export {};

declare module "./compendium-browser.mjs" {
  interface CompendiumBrowser {
    // Hack for VScode to resolve this.constructor correctly
    constructor: typeof CompendiumBrowser;
  }

  type IndexEntry = {
    /**
     * ID
     */
    _id: string;

    /**
     * Name
     */
    name: string;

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

    /**
     * Pack label
     */
    __packLabel: string;

    /**
     *
     */
    uuid: string;
  };
}
