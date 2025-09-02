export {};

declare module "./compendium-browser.mjs" {
  interface CompendiumBrowser {
    // Hack for VScode to resolve this.constructor correctly
    constructor: typeof CompendiumBrowser;
  }
}
