export {};

declare module "./experience-distributor.mjs" {
  type ExperienceDistributorActor = {
    /**
     * Internal ID
     */
    readonly id: string;

    /**
     * Actor instance
     */
    readonly actor: pf1.documents.ActorPF;
    readonly combatant?: pf1.documents.CombatantPF;

    /**
     * Is this an NPC
     */
    readonly isNPC: boolean;

    /**
     * Is this a PC
     */
    readonly isPC: boolean;

    /**
     * Is selected
     */
    selected: boolean;

    disposition: number;

    cr: number;

    /**
     * Reward
     */
    xp: number;

    /**
     * Formatted XP value
     */
    xpLabel: string;

    readonly uuid: UUID;
  };

  interface ExperienceDistributor {
    constructor: typeof ExperienceDistributor;
  }
}
