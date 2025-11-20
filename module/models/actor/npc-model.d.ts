export {};

declare module "./npc-model.mjs" {
  interface NPCModel {
    details: {
      cr: {
        base: number;
        offset: number;
      };
    };
  }
}
