export {};

declare module "./health.mjs" {
  enum WoundThresholds {
    Disabled = 0,
    Enabled = 1,
    Gritty = 2,
  }

  type ActorHealthConfig = {
    classes: {
      base: {
        auto: boolean;
        rate: number;
        maximized: boolean;
      };
      racial: {
        auto: boolean;
        rate: number;
        maximized: boolean;
      };
      npc: {
        auto: boolean;
        rate: number;
        maximized: boolean;
      };
    };
    rules: {
      useWoundsAndVigor: boolean;
      /**
       * Use wound thresholds rule
       */
      useWoundThresholds: WoundThresholds;
    };
  };

  interface HealthConfigModel {
    pc: ActorHealthConfig;

    npc: ActorHealthConfig;
    /**
     * Number of maximized levels
     */
    maximized: number;
    /**
     * @defaultValue `up`
     */
    rounding: string;
    continuous: boolean;
  }
}
