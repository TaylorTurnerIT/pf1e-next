export {};

declare module "./base-registry.mjs" {
  interface RegistryEntry {
    /**
     * Raw ID
     */
    _id: string;
    /**
     * Name
     */
    name: string;
    /**
     * Freeform data
     */
    flags: object;
    /**
     * Source package ID
     */
    namespace: string;
  }

  interface Registry<Model extends RegistryEntry = RegistryEntry> extends foundry.utils.Collection<string, Model> {
    constructor: typeof Registry;
  }
}
