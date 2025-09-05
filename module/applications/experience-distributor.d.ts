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
    actor: ActorPF;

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
}
