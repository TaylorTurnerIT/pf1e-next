export {};

declare module "./health.mjs" {
  interface HealthConfigModel {
    hitdice: {
      Racial: {
        auto: boolean;
        rate: number;
        maximized: boolean;
      };
      PC: {
        auto: boolean;
        rate: number;
        maximized: boolean;
      };
      NPC: {
        auto: boolean;
        rate: number;
        maximized: boolean;
      };
    };
    maximized: number;
    /**
     * @defaultValue `up`
     */
    rounding: string;
    continuous: boolean;
    variants: {
      pc: {
        useWoundsAndVigor: boolean;
        useWoundThresholds: number;
      };
      npc: {
        useWoundsAndVigor: boolean;
        useWoundThresholds: number;
      };
    };
  }
}
