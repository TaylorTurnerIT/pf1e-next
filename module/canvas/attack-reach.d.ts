/**
 * An object containing highlights belonging to a specific attack
 */
export type AttackReachHighlight = {
  /**
   * Highlight for normal range
   */
  normal: HighlightManager;
  /**
   * Additional highlights past first increment
   */
  extra: HighlightManager[];
};
