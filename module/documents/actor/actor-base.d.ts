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
     * Change flags
     */
    changeFlags: Record<string, boolean>;

    /**
     * Overrides applied by {@link pf1.components.ItemChange changes}
     */
    changeOverrides: Record<keyof typeof pf1.config.buffTargets, Record<"add" | "set", number>>;

    /**
     * Source info
     */
    sourceInfo: Record<string, SourceInfoGroup>;
  }
}
