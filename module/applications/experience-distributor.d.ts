export type ExperienceDistributorActor = {
  /**
   * Internal ID
   */
  id: string;

  /**
   * Actor instance
   */
  actor: pf1.documents.ActorPF;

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
