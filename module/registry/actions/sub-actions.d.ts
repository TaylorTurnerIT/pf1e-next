import { Activation } from "@models/fields/factory/fields";

export {};

declare module "./sub-actions.mjs" {
  interface SubAction extends Activation {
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
  }

  interface AbilityAction extends SubAction {
    /**
     * Base ability ID
     */
    abilityId: string;
    /**
     * Base action ID without ability prefix
     */
    actionId: string;
  }

  interface CombatManeuver extends SubAction {}

  interface SkillAction extends SubAction {
    /**
     * Base skill ID
     */
    skillId: string;
    /**
     * Base action ID without skill prefix
     */
    actionId: string;
  }

  interface ConcentrationAction extends SubAction {}
}
