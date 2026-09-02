export {};

declare module "./roll.mjs" {
  interface RollPF {
    err?: Error;

    /**
     * @hidden
     * @category Foundry API
     */
    total: number;
  }
}
