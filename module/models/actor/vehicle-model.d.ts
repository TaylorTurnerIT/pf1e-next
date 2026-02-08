export {};

declare module "./vehicle-model.mjs" {
  interface VehicleModel {
    /**
     * @hidden
     */
    constructor: typeof VehicleModel;

    attributes: {
      ac: {
        normal: {
          bonus: number;
        };
        touch: {
          bonus: number;
        };
        stopped: {
          bonus: number;
        };
      };
      hardness: {
        base: number;
        bonus: number;
      };
      hp: {
        bonus: number;
        offset: number;
      };
      init: {
        value: number;
      };
      savingThrows: {
        save: {
          base: number;
        };
      };
    };
    crew: {
      value: number;
      max: number;
      passengers: number;
    };
    currency: Record<CoinType, number>;
    material: {
      base: keyof typeof pf1.config.vehicleMaterials;
      magicallyHardened: boolean;
    };
    squares: number;
    traits: {
      size: keyof typeof pf1.config.vehicles.size;
      type: keyof typeof pf1.config.vehicles.type;
    };
    details: {
      acceleration: number;
      cost: number;
      currentSpeed: number;
      decks: number;
      description: HTML;
      drivingCheck: FreeText;
      drivingDevice: FreeText;
      drivingSpace: FreeText;
      forwardFacing: FreeText;
      maxSpeed: number;
      propulsion: FreeText;
      notes: HTML;
    };
    driver: {
      skill: "wis" | keyof typeof pf1.config.skills;
      uuid: UUID;
    };
  }
}
