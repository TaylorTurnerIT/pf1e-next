import { BaseCharacterModel } from "./abstract/base-character-model.mjs";

export {};

declare module "./npc-model.mjs" {
  interface NPCModel {
    /**
     * @hidden
     */
    constructor: typeof NPCModel;

    attributes: BaseCharacterModel["attributes"] & {
      bab: {
        value: number | null;
      };
      cmd: BaseCharacterModel["attributes"]["cmd"] & {
        value: number | null;
      };
      ac: BaseCharacterModel["attributes"]["ac"] & {
        normal: BaseCharacterModel["attributes"]["ac"]["normal"] & {
          value: number | null;
        };
      };
    };
    details: BaseCharacterModel["details"] & {
      cr: {
        base: number;
        offset: number;
        total: number;
      };
    };
  }
}
