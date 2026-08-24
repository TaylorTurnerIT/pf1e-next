export {};

declare module "./damage-part-model.mjs" {
  interface DamagePartModel {
    /**
     * Damage formula
     */
    formula: Formula;
    /**
     * Damage type IDs
     *
     * Is an array in raw data instead.
     */
    types: Set<string>;
  }

  type DamagePartData = Partial<{
    formula: Formula;
    /**
     * Damage type IDs
     *
     * @defaultValue `[]`
     */
    types: Array<string>;
  }>;
}
