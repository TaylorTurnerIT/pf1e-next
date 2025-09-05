export {};

declare module "./attack-reach.mjs" {
  /**
   * An object containing highlights belonging to a specific attack
   */
  type AttackReachHighlight = {
    /**
     * Highlight for normal range
     */
    normal: HighlightManager;
    /**
     * Additional highlights past first increment
     */
    extra: HighlightManager[];
  };
}
