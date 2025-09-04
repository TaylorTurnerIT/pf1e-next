export {};

declare module "./actor-base.mjs" {
  type MovementType = "walk" | "fly" | "prone" | "burrow" | "crawl";

  interface MovementInfo {
    speed: number;
    run: boolean;
  }

  interface SourceInfoGroup {
    negative: SourceInfo[];
    positive: SourceInfo[];
  }

  interface ActorBasePF {
    /**
     * All changes from carried items and virtual ones.
     */
    changes: Collection<ItemChange>;

    /**
     * Source info
     *
     * Partial duplicate of {@link changes} and manual adjustments.
     *
     * @todo This structure should be removed in favor of storing the info in changes.
     */
    sourceInfo: Record<string, SourceInfoGroup>;

    /**
     * Change flags
     */
    changeFlags: Record<string, boolean>;

    /**
     * Overrides applied by {@link pf1.components.ItemChange changes}
     */
    changeOverrides: Record<keyof typeof pf1.config.buffTargets, Record<"add" | "set", any>>;

    /**
     * Item dictionary and boolean flags
     */
    itemFlags: {
      boolean: Record<string, { sources: Array<ItemPF> }>;
      dictionary: Record<string, Record<any>>;
    };
  }
}
