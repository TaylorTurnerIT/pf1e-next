export {};

declare module "./module/utils/party.mjs" {
  type RestConfig = {
    actors: Array<pf1.documents.ActorPF>;
    watches: boolean;
    hours: null | number;
    restoreHealth: boolean;
    restoreUses: boolean;
    longTermCare: boolean;
    skipDialog: boolean;
    restOptions: object;
  };

  interface PartyRestConfig {
    constructor: typeof PartyRestConfig;
  }
}
