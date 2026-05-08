export {};

declare module "./item-migrationm.mjs" {
  type ItemMigrateDataResult = {
    document: object;
    effects: Array<object>;
  };
}
