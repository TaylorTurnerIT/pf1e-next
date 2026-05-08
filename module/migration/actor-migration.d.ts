export {};

declare module "./actor-migrationm.mjs" {
  type ActorMigrateDataResult = {
    document: object;
    effects: Array<object>;
  };
}
