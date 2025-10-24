export {};

declare module "./loot-model.mjs" {
  interface LootModel {
    extraType?: string;
    abundant?: boolean;
    /**
     * Chance to recover
     *
     * @defaultValue `50`
     */
    recoverChange?: number;
  }
}
