export {};

declare module "./base-component.mjs" {
  interface BaseComponent {
    constructor: typeof BaseComponent;
  }
}
