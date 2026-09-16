/**
 * This is a placeholder for the PF1 system data model. Right now it allows
 * for any arbitrary data to be stored in the system document but it is meant
 * to have a more specific data model supporting all our models.
 */
export type SystemData = pf1.documents.ItemBasePF["system"]
  & pf1.documents.ItemLootPF["system"]
  & pf1.documents.ItemAmmunitionPF["system"];

export interface ItemData {
  flags?: {
    pf1?: object & {
      abundant: boolean;
      pendingMigration?: {
        classAssociations?: pf1.models.components.LinkModel[];
      };
    };
  };
  type: ItemTypes;
  system?: SystemData;
}

export interface UpdateData {
  flags?: { pf1?: object & { abundant: boolean } };
  type: ItemTypes;
  system?: SystemData;
}

declare module "./migration.mjs" {
  type MigrationOptions = Partial<{
    /**
     * Add migration marker.
     *
     * Found in `flags.pf1.migrated`
     *
     * @defaultValue `true`
     */
    marker: boolean;
    /**
     * Do potentially harmful legacy conversions.
     *
     * @defaultValue `false`
     */
    legacy: boolean;
    /**
     * Prune data, removing excess default values or empty values.
     *
     * This causes a larger update with hopes of reducing redundant backend data.
     *
     * @defaultValue `false`
     */
    prune: boolean;

  }>;

  type MigrationDatabaseOptions = Partial<{
    /**
     * Commit the changes to backend database.
     *
     * If false, update data is returned instead of updated documents.
     *
     * @defaultValue `true`
     */
    commit: boolean;
    /**
     * Do a dry run update test before proceeding.
     *
     * @internal
     *
     * @defaultValue `false` - Disabled due to upstream bugs.
     */
    _dryRun: boolean;
  }>;
}
