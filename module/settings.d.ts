import { SystemOfUnits } from "./settings.mjs";

export {};

declare module "./settings.mjs" {
  /**
   * Settings cache
   */
  type SettingsCache = {
    /**
     * System vision
     */
    vision: boolean;
    /**
     * Performance settings
     */
    performance: pf1.applications.settings.PerformanceConfigModel;
    /**
     * Measure style
     *
     * `true` for system, `false` for Foundry
     */
    measure: boolean;
    /**
     * Weight system of units
     */
    weight: SystemOfUnits;
    /**
     * Distance system of units
     */
    distance: SystemOfUnits;
    /**
     * Alternate 10 ft diagonal reach
     */
    altReach: boolean;
    /**
     * Fractional bonuses
     */
    fractional: boolean;
    /**
     * NPC Proficiencies
     */
    npcProficiencies: boolean;
    /**
     * Overland movement precision
     *
     * `rounded` for default, `exact` for Spanish/French style
     */
    overlandVariant: "rounded" | "exact";
    /**
     * Hide conditions
     */
    hideConditions: boolean;
  };
}
