export {};

declare module "./config-wrapper.mjs" {
  interface ConfigWrapper {
    constructor: typeof ConfigWrapper;
  }
}
