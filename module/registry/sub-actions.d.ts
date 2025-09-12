import { RegistryEntry } from "./base-registry.mjs";

export {};

declare module "./sub-actions.mjs" {
  interface SubAction extends RegistryEntry {
    /**
     * The action ID for the sub-action.
     */
    action: string;

    /**
     * The base DC if any.
     */
    baseDC?: string;

    /**
     * The image to show for the ActionUse if any.
     */
    img?: string;

    /**
     * The activation cost and type.
     */
    activation?: {
      cost?: number;
      type: AbilityActivationTypes;
      unchained?: {
        cost?: number;
        type: AbilityActivationTypesUnchained;
      };
    };
  }

  interface CombatManeuver extends SubAction {}

  interface SkillAction extends SubAction {}

  interface ConcentrationAction extends SubAction {}
}
