export {};

declare module "./actor-base.mjs" {
  type MovementType = "walk" | "fly" | "prone" | "burrow" | "crawl";

  interface MovementInfo {
    speed: number;
    run: boolean;
  }

  interface ActorBasePF {
    /**
     * All changes from carried items and virtual ones.
     */
    changes: Collection<ItemChange>;
  }
}
