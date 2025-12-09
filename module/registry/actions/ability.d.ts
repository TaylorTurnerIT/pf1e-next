export {};

declare module "./ability.mjs" {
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
}
