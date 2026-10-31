export {};

declare module "./experience-distributor.mjs" {
  type ExperienceDistributorActor = {
    /**
     * Internal ID
     */
    id: string;

    /**
     * Actor instance
     */
    actor: pf1.documents.ActorPF;
    combatant: pf1.documents.CombatantPF;

    /**
     * IS this an NPC
     */
    isNPC: boolean;

    /**
     * Is selected
     */
    selected: boolean;

    /**
     * Reward
     */
    xp: number;

    /**
     * Formatted XP value
     */
    xpLabel: string;
  };

  interface ExperienceDistributor {
    constructor: typeof ExperienceDistributor;
  }
}
