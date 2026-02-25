export {};

declare module "./health.mjs" {
  enum WoundThresholds {
    Disabled = 0,
    Enabled = 1,
    Gritty = 2,
  }

  type ClassTypeHealthConfig = {
    auto: boolean;
    rate: number;
    maximized: boolean;
  };

  type ClassTypeHealthConfigs = {
    base: ClassTypeHealthConfig;
    racial: ClassTypeHealthConfig;
    npc: ClassTypeHealthConfig;
  };

  type HealthRules = {
    useWoundsAndVigor: boolean;
    /**
     * Use wound thresholds rule
     */
    useWoundThresholds: WoundThresholds;
  };

  type ActorTypeHealthConfig = {
    classes: ClassTypeHealthConfigs;
    rules: HealthRules;
  };

  type ActorHealthConfig = {
    classes: ClassTypeHealthConfigs;
    rules: HealthRules;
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
