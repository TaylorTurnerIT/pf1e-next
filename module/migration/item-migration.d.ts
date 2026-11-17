export {};

declare module "./module/migration/item-migration.mjs" {
  type ItemMigrateDataResult = {
    document: object;
    effects: Array<object>;
  };

  type ItemMigrationOptions = Partial<{
    /**
     * Reserved document IDs that new documents may not use.
     */
    reservedIds: Set<string>;
  }>;

  type MutableMigrationOptions = Partial<{
    /**
     * Mutate documents directly.
     *
     * Only use when dealing with temporary documents.
     *
     * @defaultValue `false`
     */
    mutate: boolean;
  }>;
}
