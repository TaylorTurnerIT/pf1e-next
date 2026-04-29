/**
 * Shims for importing some system code in tooling.
 *
 * Primarily for the purpose of importing module/config.mjs
 */

globalThis.Color = class {
  static from() {
    return this;
  }

  static multiply() {
    return this;
  }
};

globalThis.Hooks = class {
  static on() {}
  static once() {}
};
