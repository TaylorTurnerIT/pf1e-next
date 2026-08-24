export {};

declare module "./concentration.mjs" {
  interface Concentration extends Registry<SubAction> {
    construcctor: typeof Concentration;
  }
}
