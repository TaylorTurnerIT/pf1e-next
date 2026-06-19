export {};

declare module "./base-modification.mjs" {
  interface BaseModification {
    constructor: typeof BaseModification;
  }
}
