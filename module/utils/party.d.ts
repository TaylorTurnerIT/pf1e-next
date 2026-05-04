export {};

declare module "./party.mjs" {
  type RestConfig = {
    actors: [];
    watches: boolean;
    hours: null | number;
    restoreHealth: boolean;
    restoreUses: boolean;
    longTermCare: boolean;
    skipDialog: boolean;
    restOptions: {};
  };

  interface PartyRestConfig {
    constructor: typeof PartyRestConfig;
  }
}
