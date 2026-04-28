export {};

declare module "./roll.mjs" {
  interface RollPF {
    err?: Error;

    total: number;
  }
}
