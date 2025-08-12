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
    baseDC?: number;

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

  interface SkillAction extends SubAction {
    /**
     * The Skill ID for the sub-action.
     */
    action: keyof typeof pf1.config.skills;
  }
}
