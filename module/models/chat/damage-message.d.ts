export {};

declare module "./damage-message.mjs" {
  interface DamageMessageModel {
    types: Set<string>;
    healing: boolean;
  }
}
