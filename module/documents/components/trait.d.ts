export {};

declare module "./trait.mjs" {
  export interface Trait<T = string> {
    base: Set<T>;
    custom: Set<T>;
    standard: Set<T>;
  }
}
