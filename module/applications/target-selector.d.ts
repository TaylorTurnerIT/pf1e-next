type Reference = {
  disposition: (typeof CONST.TOKEN_DISPOSITIONS)[keyof typeof CONST.TOKEN_DISPOSITIONS];
};

declare module "./target-selector.mjs" {
  type TargetSelectorOptions = foundry.applications.types.ApplicationConfiguration
    & foundry.applications.types.ApplicationRenderOptions & {
      /**
       * Token to measure range and line of sight from, or `null` for no source to only measure between targets.
       *
       */
      source: TokenDocument | null;

      /**
       * Maximum range from the source, in the world's distance units.
       *
       * Omit or pass `Infinity` for unlimited. Has no effect without a `source`.
       */
      range?: number;
      /**
       * Maximum distance between any two targets, in the world's distance units.
       *
       * Omit or pass `Infinity` for unlimited.
       */
      spacing?: number;
      /**
       * Maximum number of targets.
       *
       * Omit or pass `Infinity` for no limit.
       */
      maxTargets?: number;
    };

  /**
   * A problem the selector found with one selected target.
   */
  type TargetSelectorProblem = {
    /**
     * ID of the token the problem applies to.
     */
    targetId: string;
    /**
     * ID of the other target the distance was measured against, for `distance` problems.
     */
    sourceId?: string;
    /**
     * Why the target was flagged.
     */
    problem: "range" | "sight" | "distance";
    /**
     * Measured distance, or `null` where none applies.
     */
    distance: number | null;
  };

  type TargetSelectorResponse = {
    valid: string[];
    invalid: string[];
    all: string[];
    /**
     * Why each invalid target was flagged. Callers are expected to use every target in `all`
     * regardless, and report these rather than filter on them.
     */
    problems: TargetSelectorProblem[];
  } | null;

  interface TargetSelector {
    options: TargetSelectorOptions;
  }
}
