export {};

declare module "./action-message.mjs" {
  interface ActionConfigData {
    /**
     * Critical Multiplier
     */
    critMult?: number;
  }

  /**
   * Action Data in chat message
   */
  interface ActionMessageData {
    /**
     * Action ID
     */
    id: string;
    /**
     * Action Name
     */
    name?: string;
    /**
     * Action Description
     */
    description?: string;
    /**
     * Save DC
     */
    dc?: number;
  }

  /**
   * A problem the target selector reported for one target when the action was used.
   */
  interface TargetProblemData {
    /**
     * UUID of the token the problem applies to
     */
    uuid: string;
    /**
     * Why the target was flagged: `range`, `sight` or `distance`
     */
    type: string;
    /**
     * Measured distance, for the problems that have one
     */
    distance?: number | null;
    /**
     * Name of the other target a `distance` problem was measured against
     */
    name?: string;
  }

  interface ActionMessageModel extends ItemMessageModel {
    config: ActionConfigData;
    rolls?: object;
    targets: Array<string>;
    /**
     * Targets that were selected despite the target selector taking issue with them.
     */
    targetProblems: Array<TargetProblemData>;
    action: ActionMessageData;
  }
}
